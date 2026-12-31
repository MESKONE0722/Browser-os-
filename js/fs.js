/*
 * SolsticeOS — Sol.FS (Backend 2)
 *
 * Per-user virtual filesystem persisted as one JSON tree in localStorage:
 *   key   "solstice:fs:<lowercased-user>"
 *   value JSON.stringify({ v: 1, data: <root node> })
 *
 * Node shape: { id, name, type: 'folder'|'file', content?, mime?,
 *               created, modified, children? }
 * Folder children are arrays of child nodes (a nested tree). Every read
 * returns a deep clone, so callers can never mutate the live tree, create
 * cycles, or corrupt persisted state by holding onto a returned node.
 *
 * Contract (PLAN.md §2 + §8 addendum):
 *   init(user) -> Promise<{ok:true,user,root}|{ok:false,error}>
 *   root() / get(id) -> node|null
 *   children(id) / search(query) -> node[]
 *   read(id) -> string|null        (file content)
 *   pathOf(id) -> string|null      ("/Documents/Welcome.txt", root "/")
 *   usageBytes() -> number         (UTF-8 bytes of the stored payload)
 *   mutations -> {ok:true,node} | {ok:false,error}   (never throw)
 *   onChange(fn) -> unsubscribe    (fn receives {type,id,parentId?,node?})
 *   flush() -> {ok:true}|{ok:false,error}   (extra: force the debounced save)
 *
 * Optional lightweight listing (backward compatible): root({light:true}),
 * get(id,{light:true}), children(id,{light:true}) and
 * search(query,{light:true}) return shallow nodes with no file `content`
 * and no nested `children`; folders carry `childCount`, files carry
 * `sizeChars`, and every light node carries `light:true`. Without the
 * option every read is the full deep clone it always was.
 *
 * Name collisions (case-insensitive, per folder) are errors; the caller
 * renames. A folder cannot be moved into itself or a descendant. The root
 * cannot be renamed, removed, or moved. Saves are debounced 250ms;
 * corrupt stored data is backed up to "<key>:corrupt" and reseeded (if
 * the backup itself cannot be written, the corrupt bytes are left in
 * place and persistence stays blocked until the backup succeeds — the
 * original is never overwritten blind).
 *
 * Save-failure semantics (never silent divergence): a mutation whose
 * payload is very large, or that is made while a previous save is still
 * failing, is saved synchronously; on failure it is rolled back and the
 * mutation returns {ok:false,error}. Any other mutation is debounced;
 * if that save fails (quota from other keys counts, at any size) the
 * tree stays in memory marked dirty, one {type:'save-error',error,
 * dirty:true} event fires per failure episode, and the save retries
 * with backoff (1s, 2s, 5s, 10s, then every 30s) until it lands, when
 * {type:'save-recovered'} fires. flush() forces an attempt and returns
 * its result. Switching users with a failing save stashes that user's
 * payload and keeps retrying it under its own key.
 *
 * Cross-tab semantics: a `storage` event for the current user's key is
 * never blind-overwritten. The stored envelope carries rev/baseRev/
 * writer metadata: a write based on a revision older than this tab's
 * last save is stale-based (that tab had not seen our latest work) and
 * is merged against its ancestor even if this tab is clean, so a
 * just-saved file cannot be clobbered by a lagging tab. Otherwise a
 * clean tab adopts the other tab's tree and
 * emits {type:'external',merged:false,conflicts:0,node}. A tab with
 * unsaved (debounced or save-failed) changes three-way merges
 * base (last persisted here) / local / remote by node id: disjoint
 * creates, edits, moves and deletes from both tabs all survive; the
 * merged tree is then persisted by this tab and
 * {type:'external',merged:true,conflicts:<n>,node} fires. Same-node
 * conflicts resolve last-persisted-writer-wins per field, except a
 * conflicting file body is preserved as a "<name> (conflict copy)"
 * sibling, delete-vs-modify keeps the modified node, and a name clash
 * created by the merge renames the incoming local node with " (2)" —
 * unsaved work is not silently dropped. An external delete reseeds a
 * clean tab in memory without rewriting the key; a dirty tab keeps and
 * re-persists its unsaved work. Unreadable external data is ignored
 * (local tree kept) and reported via {type:'save-error',external:true}.
 *
 * Read-failure semantics: if getItem throws at init (privacy mode,
 * blocked storage, quota), that is NOT treated as a new user. init
 * resolves {ok:false,error,user,root} with a seeded in-memory tree,
 * persistence is blocked so nothing can overwrite the unread data, a
 * {type:'save-error'} event follows, and every save/flush first retries
 * the read: once it succeeds, existing data is adopted (or merged with
 * any changes made meanwhile) before anything is written.
 *
 * Classic script, no DOM access at load. Attaches to window.Sol (created
 * if the bootstrap has not run yet, preserved if it has).
 */
(function () {
  'use strict';

  var rootObj = typeof window !== 'undefined' ? window : globalThis;
  rootObj.Sol = rootObj.Sol || {};

  var SAVE_DEBOUNCE_MS = 250;
  /* Above this payload size, save synchronously inside the mutation so a
   * quota failure can be returned (and rolled back) instead of surfacing
   * later from the debounced save. ~4.5M chars stays under the common
   * ~5MB localStorage quota while leaving room for other solstice keys. */
  var IMMEDIATE_SAVE_CHARS = 4500000;
  var MAX_NAME_LENGTH = 255;

  var MIME_BY_EXT = {
    txt: 'text/plain', md: 'text/markdown', html: 'text/html',
    htm: 'text/html', css: 'text/css', js: 'text/javascript',
    json: 'application/json', csv: 'text/csv', xml: 'text/xml',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
    gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
    mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg',
    pdf: 'application/pdf'
  };

  /* ---- state ---------------------------------------------------------- */
  var currentUser = null;   // display name as passed to init()
  var storageKey = null;    // solstice:fs:<lower>
  var tree = null;          // root node (live, never handed out directly)
  var byId = Object.create(null);     // id -> node (null-proto: "__proto__" ids are safe)
  var parentOf = Object.create(null); // id -> parent id (root -> null)
  var listeners = [];
  var saveTimer = null;
  var retryTimer = null;
  var retryDelayMs = 0;
  var lastSaveError = null;
  var idCounter = 0;
  var lifecycleHooked = false;
  /* Persistence bookkeeping. `dirty` means memory != storage and is the
   * single source of truth for "not yet saved"; it is only cleared by a
   * successful write (or adopting an external tree wholesale).
   * `lastPersistedPayload` is the exact string last known in storage for
   * this user (null = nothing known stored / read blocked) and doubles
   * as the merge base and the clean-state rollback snapshot.
   * `hasUnsavedChanges` distinguishes real mutations from a merely
   * unpersisted seed, so an external delete / late read can adopt
   * stored data instead of merging a seed over it. */
  var dirty = false;
  var hasUnsavedChanges = false;
  var lastPersistedPayload = null;
  var baseTreeOverride = null; // merge base when no payload is known (blocked read / stash)
  var blockedReadError = null; // getItem threw at init; writes blocked until a read succeeds
  var pendingCorruptRaw = null; // corrupt bytes not yet backed up; writes blocked until backup lands
  var storageUnavailable = false; // no localStorage at all: memory-only, by design
  var saveErrorEpisode = false; // a save-error event already fired for this failure run
  var pendingByKey = Object.create(null); // key -> {payload, basePayload} stashed on user switch
  /* Revision metadata in the stored envelope {v:1,rev,baseRev,
   * baseWriter,writer,data} (older payloads read as rev 0; older code
   * ignores the extra fields). It lets a tab tell a genuinely newer
   * external write (its base includes our last save) from a stale tab
   * persisting over our just-saved tree (its base predates our save):
   * the stale write is merged against its ancestor instead of adopted
   * wholesale, so a file saved here is never clobbered by a tab that
   * had not seen it yet. */
  var writerId = 'w' + Math.random().toString(36).slice(2, 10);
  var lastPersistedRev = 0;
  var lastPersistedWriter = null;
  var saveRev = 1;        // rev the next write will carry
  var saveBaseRev = 0;    // rev that write is based on
  var saveBaseWriter = null;
  var historyByRev = Object.create(null); // "writer:rev" -> payload (merge ancestors, capped)

  /* ---- small helpers -------------------------------------------------- */

  function now() { return Date.now(); }

  function clone(node) {
    if (!node) return null;
    return JSON.parse(JSON.stringify(node));
  }

  function isLight(opts) {
    return opts === true || !!(opts && opts.light);
  }

  /* Shallow listing node: identity/metadata only, never file bodies or
   * nested children, so listing a folder of huge files stays cheap. */
  function lightClone(node) {
    if (!node) return null;
    var out = {
      id: node.id, name: node.name, type: node.type,
      created: node.created, modified: node.modified, light: true
    };
    if (node.type === 'folder') {
      out.childCount = Array.isArray(node.children) ? node.children.length : 0;
    } else {
      out.mime = node.mime;
      out.sizeChars = typeof node.content === 'string' ? node.content.length : 0;
    }
    return out;
  }

  function present(node, opts) {
    return isLight(opts) ? lightClone(node) : clone(node);
  }

  function err(message) { return { ok: false, error: message }; }

  /* {storage} on success, {storage:null,error} when access itself throws
   * (privacy/blocked), {storage:null} when there is simply no
   * localStorage in this environment. The distinction matters: a throw
   * may mean existing data we must not overwrite. */
  function getStorageResult() {
    try {
      if (rootObj && rootObj.localStorage) return { storage: rootObj.localStorage };
    } catch (e) { return { storage: null, error: e }; }
    try {
      if (typeof localStorage !== 'undefined' && localStorage) {
        return { storage: localStorage };
      }
    } catch (e) { return { storage: null, error: e }; }
    return { storage: null };
  }

  function getStorage() { return getStorageResult().storage; }

  function inferMime(name) {
    var dot = String(name).lastIndexOf('.');
    if (dot > 0) {
      var ext = String(name).slice(dot + 1).toLowerCase();
      if (MIME_BY_EXT[ext]) return MIME_BY_EXT[ext];
    }
    return 'text/plain';
  }

  function newId() {
    var id;
    do {
      idCounter += 1;
      id = 'n' + now().toString(36) + idCounter.toString(36) +
        Math.random().toString(36).slice(2, 9);
    } while (byId[id]);
    return id;
  }

  function rebuildIndex() {
    byId = Object.create(null);
    parentOf = Object.create(null);
    if (!tree) return;
    (function walk(node, parentId) {
      byId[node.id] = node;
      parentOf[node.id] = parentId;
      if (node.type === 'folder' && Array.isArray(node.children)) {
        for (var i = 0; i < node.children.length; i++) {
          walk(node.children[i], node.id);
        }
      }
    })(tree, null);
  }

  function emit(event) {
    var snapshot = listeners.slice();
    for (var i = 0; i < snapshot.length; i++) {
      try { snapshot[i](event); } catch (e) { /* a listener must not break FS */ }
    }
  }

  function byteLength(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str).length;
    }
    /* UTF-8 byte count without TextEncoder. */
    return unescape(encodeURIComponent(str)).length;
  }

  /* ---- name validation ------------------------------------------------ */

  /* Returns {ok:true,name} with the trimmed name, or {ok:false,error}. */
  function validateName(name) {
    if (typeof name !== 'string') return err('Name must be text.');
    var trimmed = name.trim();
    if (!trimmed) return err('Name cannot be empty.');
    if (trimmed === '.' || trimmed === '..') {
      return err('"' + trimmed + '" is not a valid name.');
    }
    if (/[\/\\\0]/.test(trimmed)) {
      return err('Names cannot contain / or \\.');
    }
    if (trimmed.length > MAX_NAME_LENGTH) {
      return err('Name is too long (max ' + MAX_NAME_LENGTH + ' characters).');
    }
    return { ok: true, name: trimmed };
  }

  function hasCollision(parentNode, name, excludeId) {
    var wanted = name.toLowerCase();
    var kids = parentNode.children || [];
    for (var i = 0; i < kids.length; i++) {
      if (kids[i].id !== excludeId &&
          String(kids[i].name).toLowerCase() === wanted) {
        return true;
      }
    }
    return false;
  }

  /* ---- persistence ---------------------------------------------------- */

  function serialize() {
    return JSON.stringify({
      v: 1, rev: saveRev, baseRev: saveBaseRev, baseWriter: saveBaseWriter,
      writer: writerId, data: tree
    });
  }

  function ensureSaveRev() {
    if (saveRev <= lastPersistedRev) {
      saveRev = lastPersistedRev + 1;
      saveBaseRev = lastPersistedRev;
      saveBaseWriter = lastPersistedWriter;
    }
  }

  function rememberPayload(writer, rev, payload) {
    if (!payload || payload.length > 1000000) return; /* ancestor cache stays bounded */
    historyByRev[(writer || '') + ':' + (rev || 0)] = payload;
    var keys = Object.keys(historyByRev);
    while (keys.length > 16) delete historyByRev[keys.shift()];
  }

  function notePersisted(payload, rev, writer) {
    lastPersistedPayload = payload;
    lastPersistedRev = rev || 0;
    lastPersistedWriter = writer || null;
    rememberPayload(writer, rev, payload);
  }

  function isQuotaError(e) {
    if (!e) return false;
    return e.name === 'QuotaExceededError' ||
      e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      e.code === 22 || e.code === 1014 ||
      /quota/i.test(String(e.message || ''));
  }

  function describeStorageError(e, verb) {
    if (isQuotaError(e)) {
      return 'Storage is full. Delete some files and try again.';
    }
    if (e && (e.name === 'SecurityError' || e.code === 18)) {
      return 'Storage is blocked (privacy settings). Your files are ' +
        'kept in memory only until storage is allowed again.';
    }
    return 'Could not ' + verb + ' your files: ' +
      (e && e.message ? e.message : 'unknown error');
  }

  function parseEnvelope(raw) {
    try {
      var parsed = JSON.parse(raw);
      if (parsed && parsed.v === 1 && validateTree(parsed.data, Object.create(null), true, 0)) {
        return {
          tree: parsed.data,
          rev: typeof parsed.rev === 'number' ? parsed.rev : 0,
          baseRev: typeof parsed.baseRev === 'number' ? parsed.baseRev : 0,
          baseWriter: parsed.baseWriter || null,
          writer: parsed.writer || null
        };
      }
    } catch (e) { /* fall through */ }
    return null;
  }

  function parsePayload(raw) {
    var envelope = parseEnvelope(raw);
    return envelope ? envelope.tree : null;
  }

  function clearSaveTimers() {
    if (saveTimer !== null) { clearTimeout(saveTimer); saveTimer = null; }
    if (retryTimer !== null) { clearTimeout(retryTimer); retryTimer = null; }
  }

  /* One save-error event per failure episode: the shell toasts it, and
   * retrying every few seconds must not spam the owner. */
  function reportSaveError(message, extra) {
    lastSaveError = message;
    if (!saveErrorEpisode) {
      saveErrorEpisode = true;
      var event = { type: 'save-error', error: message, dirty: true };
      if (extra) for (var k in extra) event[k] = extra[k];
      emit(event);
    }
  }

  function markSaved(payload) {
    dirty = false;
    hasUnsavedChanges = false;
    notePersisted(payload, saveRev, writerId);
    baseTreeOverride = null;
    lastSaveError = null;
    retryDelayMs = 0;
    if (saveErrorEpisode) {
      saveErrorEpisode = false;
      emit({ type: 'save-recovered', id: tree ? tree.id : null });
    }
  }

  function scheduleRetry() {
    if (retryTimer !== null) return;
    retryDelayMs = retryDelayMs === 0 ? 1000
      : retryDelayMs < 2000 ? 2000
      : retryDelayMs < 5000 ? 5000
      : retryDelayMs < 10000 ? 10000 : 30000;
    retryTimer = setTimeout(function () {
      retryTimer = null;
      if (!tree || !dirty) return;
      var result = attemptSave();
      if (!result.ok) scheduleRetry();
    }, retryDelayMs);
    /* In Node harnesses a pending retry must not hold the process open;
     * in the browser setTimeout returns a number and this is a no-op. */
    if (retryTimer && typeof retryTimer.unref === 'function') retryTimer.unref();
  }

  /* If the initial read threw, nothing may be written until a read
   * succeeds: the stored tree (if any) is adopted, or merged with
   * changes made while blocked, before the pending save proceeds.
   * Returns {ok:true} when writes are unblocked, else {ok:false,error}. */
  function tryUnblockRead(storage) {
    var raw;
    try {
      raw = storage.getItem(storageKey);
    } catch (e) {
      return err(describeStorageError(e, 'read'));
    }
    blockedReadError = null;
    if (raw === null || raw === undefined) {
      /* Confirmed new user after all: the in-memory tree may persist. */
      lastPersistedPayload = null;
      lastPersistedRev = 0;
      lastPersistedWriter = null;
      return { ok: true };
    }
    var envelope = parseEnvelope(raw);
    var remote = envelope ? envelope.tree : null;
    if (!remote) {
      /* Existing bytes are corrupt: hand them to the corrupt path so
       * they are backed up before anything overwrites them. */
      pendingCorruptRaw = String(raw);
      return { ok: true };
    }
    if (!hasUnsavedChanges) {
      tree = remote;
      rebuildIndex();
      notePersisted(String(raw), envelope.rev, envelope.writer);
      baseTreeOverride = null;
      dirty = false;
      emit({ type: 'external', id: tree.id, merged: false, conflicts: 0, node: clone(tree) });
    } else {
      var merged = mergeTrees(baseTreeOverride, tree, remote);
      tree = merged.tree;
      rebuildIndex();
      notePersisted(String(raw), envelope.rev, envelope.writer);
      saveRev = envelope.rev + 1;
      saveBaseRev = envelope.rev;
      saveBaseWriter = envelope.writer;
      baseTreeOverride = null;
      emit({ type: 'external', id: tree.id, merged: true, conflicts: merged.conflicts, node: clone(tree) });
    }
    return { ok: true };
  }

  /* Corrupt bytes must reach the backup key before the live key is
   * overwritten. Returns {ok:true} once backed up (or already gone). */
  function tryBackupCorrupt(storage) {
    if (pendingCorruptRaw === null) return { ok: true };
    try {
      var backupKey = storageKey + ':corrupt';
      var existing = null;
      try { existing = storage.getItem(backupKey); } catch (e) { existing = null; }
      if (existing !== null && existing !== undefined && existing !== pendingCorruptRaw) {
        backupKey = backupKey + ':' + now().toString(36);
      }
      storage.setItem(backupKey, pendingCorruptRaw);
      pendingCorruptRaw = null;
      return { ok: true };
    } catch (e) {
      return err(describeStorageError(e, 'back up'));
    }
  }

  /*
   * One synchronous save attempt for the current tree.
   * Returns {ok:true,persisted} or {ok:false,error}. On failure the
   * tree stays dirty (memory is the newest copy) — callers decide
   * whether to roll a mutation back or let the retry loop carry it.
   */
  function attemptSave(payload) {
    if (!tree || !storageKey) return err('Filesystem is not initialized.');
    var found = getStorageResult();
    if (!found.storage) {
      if (found.error) {
        /* Access throws: existing data may exist, never write blind. */
        blockedReadError = blockedReadError || describeStorageError(found.error, 'read');
        dirty = true;
        return err(blockedReadError);
      }
      /* No localStorage in this environment at all: memory-only. */
      storageUnavailable = true;
      markSaved(payload || serialize());
      return { ok: true, persisted: false };
    }
    var storage = found.storage;
    if (blockedReadError) {
      var unblocked = tryUnblockRead(storage);
      if (!unblocked.ok) { dirty = true; return unblocked; }
      payload = null; /* tree may have been adopted/merged; re-serialize */
    }
    if (pendingCorruptRaw !== null) {
      var backed = tryBackupCorrupt(storage);
      if (!backed.ok) { dirty = true; return backed; }
    }
    if (!dirty) {
      return { ok: true, persisted: true }; /* already stored; don't rewrite */
    }
    ensureSaveRev();
    var body = payload || serialize();
    try {
      storage.setItem(storageKey, body);
    } catch (e) {
      dirty = true;
      return err(describeStorageError(e, 'save'));
    }
    if (pendingByKey[storageKey]) delete pendingByKey[storageKey];
    markSaved(body);
    return { ok: true, persisted: true };
  }

  /* Debounced save: on failure mark dirty, surface once, keep retrying. */
  function scheduleSave() {
    dirty = true;
    ensureSaveRev();
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      saveTimer = null;
      if (!tree || !dirty) return;
      var result = attemptSave();
      if (!result.ok) {
        reportSaveError(result.error);
        scheduleRetry();
      }
    }, SAVE_DEBOUNCE_MS);
  }

  function flush() {
    if (!tree) return err('Filesystem is not initialized.');
    clearSaveTimers();
    if (!dirty && !blockedReadError && pendingCorruptRaw === null) {
      return { ok: true, persisted: !storageUnavailable };
    }
    var result = attemptSave();
    if (!result.ok) {
      reportSaveError(result.error);
      scheduleRetry();
    }
    return result;
  }

  /* Stashed payloads (previous user, save failing at switch time) keep
   * retrying under their own key. If that user becomes current again,
   * init merges the stash instead and this loop stands down. */
  function retryPending(key) {
    var pending = pendingByKey[key];
    if (!pending) return;
    if (key === storageKey && tree) return; /* init owns it now */
    var storage = getStorage();
    if (storage) {
      try {
        /* Only write if nobody else has saved newer data meanwhile. */
        var current = storage.getItem(key);
        if (current === pending.basePayload || current === null ||
            current === undefined || current === pending.payload) {
          storage.setItem(key, pending.payload);
          delete pendingByKey[key];
          return;
        }
        /* A newer stored tree exists: merge the stash into it rather
         * than dropping either side. Unreadable bytes are left alone
         * and the stash keeps retrying. */
        var currentTree = parsePayload(current);
        var stashTree = parsePayload(pending.payload);
        if (currentTree && stashTree) {
          var stashBase = pending.basePayload ? parsePayload(pending.basePayload) : null;
          var merged = mergeTrees(stashBase, stashTree, currentTree);
          var currentEnv = parseEnvelope(current);
          var stashEnv = parseEnvelope(pending.payload);
          storage.setItem(key, JSON.stringify({
            v: 1,
            rev: Math.max(currentEnv ? currentEnv.rev : 0, stashEnv ? stashEnv.rev : 0) + 1,
            baseRev: currentEnv ? currentEnv.rev : 0,
            baseWriter: currentEnv ? currentEnv.writer : null,
            writer: writerId,
            data: merged.tree
          }));
          delete pendingByKey[key];
          return;
        }
      } catch (e) { /* keep retrying below */ }
    }
    var timer = setTimeout(function () { retryPending(key); }, 5000);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  /* ---- three-way merge (cross-tab / blocked-read recovery) ------------ */

  function flattenTree(t, rootAlias) {
    var map = Object.create(null);
    var order = [];
    if (!t) return { map: map, order: order, rootId: null };
    (function walk(node, parentId, index) {
      var id = node.id;
      var pid = parentId;
      if (rootAlias && id === rootAlias.from) id = rootAlias.to;
      if (rootAlias && pid === rootAlias.from) pid = rootAlias.to;
      map[id] = {
        id: id, name: node.name, type: node.type,
        content: node.type === 'file' ? (node.content || '') : undefined,
        mime: node.type === 'file' ? node.mime : undefined,
        created: node.created, modified: node.modified,
        parentId: pid, index: index
      };
      order.push(id);
      if (node.type === 'folder' && Array.isArray(node.children)) {
        for (var i = 0; i < node.children.length; i++) {
          walk(node.children[i], node.id, i);
        }
      }
    })(t, null, 0);
    var rootId = rootAlias && t.id === rootAlias.from ? rootAlias.to : t.id;
    return { map: map, order: order, rootId: rootId };
  }

  var MERGE_FIELDS = ['name', 'parentId', 'content', 'mime', 'type'];

  function fieldsDiffer(a, b) {
    for (var i = 0; i < MERGE_FIELDS.length; i++) {
      if (a[MERGE_FIELDS[i]] !== b[MERGE_FIELDS[i]]) return true;
    }
    return false;
  }

  /*
   * Merge base/local/remote by node id. `modified` never counts as a
   * change by itself (creating a file bumps its folder on both sides).
   * See the header for the conflict rules. Returns {tree, conflicts}.
   */
  function mergeTrees(base, local, remote) {
    var alias = null;
    if (remote && local && local.id !== remote.id) {
      alias = { from: local.id, to: remote.id };
    }
    var b = flattenTree(base, alias && base && base.id === alias.from ? alias : null);
    var l = flattenTree(local, alias);
    var r = flattenTree(remote, null);
    var rootId = r.rootId || l.rootId;
    var merged = Object.create(null);
    var conflicts = 0;
    var conflictCopies = [];

    var ids = Object.create(null);
    [b, l, r].forEach(function (side) {
      side.order.forEach(function (id) { ids[id] = true; });
    });

    Object.keys(ids).forEach(function (id) {
      var be = b.map[id], le = l.map[id], re = r.map[id];
      var chosen = null;
      if (id === rootId) {
        chosen = re || le || be;
      } else if (le && re && be) {
        var lChanged = fieldsDiffer(le, be);
        var rChanged = fieldsDiffer(re, be);
        if (!lChanged) chosen = re;
        else if (!rChanged) chosen = le;
        else if (!fieldsDiffer(le, re)) chosen = le;
        else {
          /* Per-field last-persisted-writer-wins; disjoint field
           * changes (move vs edit) both survive. */
          chosen = {};
          MERGE_FIELDS.forEach(function (f) {
            if (le[f] === be[f]) chosen[f] = re[f];
            else if (re[f] === be[f]) chosen[f] = le[f];
            else if (le[f] === re[f]) chosen[f] = le[f];
            else { chosen[f] = re[f]; conflicts += 1; }
          });
          chosen.id = id;
          chosen.created = be.created;
          chosen.index = re.index;
          if (le.type === 'file' && re.type === 'file' &&
              le.content !== be.content && re.content !== be.content &&
              le.content !== re.content) {
            conflictCopies.push(le); /* preserve the losing body */
          }
        }
      } else if (le && re) {
        /* Created independently on both sides under one id (seeds). */
        if (!fieldsDiffer(le, re)) chosen = le;
        else {
          chosen = re;
          conflicts += 1;
          if (le.type === 'file' && re.type === 'file' && le.content !== re.content) {
            conflictCopies.push(le);
          }
        }
      } else if (le && be) {
        /* Deleted remotely: only a local modification survives it. */
        if (fieldsDiffer(le, be)) { chosen = le; conflicts += 1; }
      } else if (re && be) {
        /* Deleted locally: only a remote modification survives it. */
        if (fieldsDiffer(re, be)) { chosen = re; conflicts += 1; }
      } else if (le) {
        chosen = le; /* local-only create */
      } else if (re) {
        chosen = re; /* remote-only create */
      }
      if (!chosen) return;
      var entry = {
        id: id, name: chosen.name, type: chosen.type,
        content: chosen.content, mime: chosen.mime,
        created: chosen.created,
        modified: Math.max(le ? le.modified || 0 : 0,
          re ? re.modified || 0 : 0, be ? be.modified || 0 : 0) || chosen.modified,
        parentId: id === rootId ? null : chosen.parentId,
        /* Remote order first, then local-only nodes in local order. */
        sortRank: re ? 0 : 1,
        index: (re || le || be).index || 0
      };
      merged[id] = entry;
    });

    /* Preserve losing conflicting file bodies as siblings. */
    conflictCopies.forEach(function (le) {
      var copyId;
      do { copyId = newId(); } while (merged[copyId]);
      merged[copyId] = {
        id: copyId, name: le.name + ' (conflict copy)', type: 'file',
        content: le.content, mime: le.mime,
        created: le.created, modified: le.modified,
        parentId: le.parentId, sortRank: 1, index: 1000000
      };
    });

    /* Repair parents: missing/deleted/non-folder/self parents and
     * move-cycles reparent to the root rather than dropping nodes. */
    Object.keys(merged).forEach(function (id) {
      if (id === rootId) return;
      var entry = merged[id];
      var parent = merged[entry.parentId];
      if (!parent || parent.type !== 'folder' || entry.parentId === id) {
        entry.parentId = rootId;
        conflicts += 1;
      }
    });
    Object.keys(merged).forEach(function (id) {
      var seen = Object.create(null);
      var cursor = merged[id];
      while (cursor && cursor.id !== rootId) {
        if (seen[cursor.id]) {
          merged[id].parentId = rootId; /* break the cycle at this node */
          conflicts += 1;
          break;
        }
        seen[cursor.id] = true;
        cursor = merged[cursor.parentId];
      }
    });

    /* Name clashes the merge itself created: keep both, rename the
     * later (local-side) one. */
    var byParent = Object.create(null);
    Object.keys(merged).forEach(function (id) {
      if (id === rootId) return;
      var pid = merged[id].parentId;
      (byParent[pid] = byParent[pid] || []).push(merged[id]);
    });
    Object.keys(byParent).forEach(function (pid) {
      var siblings = byParent[pid].sort(function (x, y) {
        return x.sortRank - y.sortRank || x.index - y.index;
      });
      var taken = Object.create(null);
      siblings.forEach(function (entry) {
        var name = entry.name;
        var n = 2;
        while (taken[name.toLowerCase()]) {
          name = entry.name + ' (' + n + ')';
          n += 1;
        }
        if (name !== entry.name) { entry.name = name; conflicts += 1; }
        taken[name.toLowerCase()] = true;
      });
    });

    /* Build the nested tree. */
    var nodes = Object.create(null);
    Object.keys(merged).forEach(function (id) {
      var e = merged[id];
      var node = e.type === 'folder'
        ? { id: e.id, name: e.name, type: 'folder', created: e.created, modified: e.modified, children: [] }
        : { id: e.id, name: e.name, type: 'file', content: e.content || '', mime: e.mime || inferMime(e.name), created: e.created, modified: e.modified };
      nodes[id] = node;
    });
    Object.keys(merged)
      .filter(function (id) { return id !== rootId; })
      .sort(function (x, y) {
        return merged[x].sortRank - merged[y].sortRank ||
          merged[x].index - merged[y].index;
      })
      .forEach(function (id) {
        nodes[merged[id].parentId].children.push(nodes[id]);
      });
    return { tree: nodes[rootId], conflicts: conflicts };
  }

  /* ---- cross-tab sync --------------------------------------------------- */

  function onStorageEvent(event) {
    if (!tree || !storageKey || !event) return;
    /* key === null means clear() in another tab: our key went too. */
    if (event.key !== null && event.key !== storageKey) return;
    var newValue = event.key === null ? null : event.newValue;

    if (newValue === null || newValue === undefined) {
      /* External delete/reset. */
      if (!hasUnsavedChanges) {
        clearSaveTimers();
        tree = seedTree(currentUser);
        rebuildIndex();
        dirty = false;
        lastPersistedPayload = null;
        lastPersistedRev = 0;
        lastPersistedWriter = null;
        baseTreeOverride = null;
        blockedReadError = null;
        pendingCorruptRaw = null;
        emit({ type: 'external', id: tree.id, merged: false, conflicts: 0, deleted: true, node: clone(tree) });
      } else {
        /* Unsaved work wins over the delete; re-persist it. */
        lastPersistedPayload = null;
        lastPersistedRev = 0;
        lastPersistedWriter = null;
        blockedReadError = null;
        emit({ type: 'external', id: tree.id, merged: true, conflicts: 1, deleted: true, node: clone(tree) });
        scheduleSave();
      }
      return;
    }

    if (newValue === lastPersistedPayload) return; /* echo / no-op */
    var envelope = parseEnvelope(newValue);
    if (!envelope) {
      reportSaveError(
        'Another tab saved unreadable filesystem data; keeping this tab\'s copy.',
        { external: true });
      return;
    }
    if (envelope.writer === writerId && envelope.rev <= lastPersistedRev) return;
    var remote = envelope.tree;
    blockedReadError = null; /* a readable external write unblocks reads */

    /* Stale-based write: the other tab saved from a base that predates
     * our last save, so its tree is missing work we already persisted.
     * Adopting it would clobber that work even though this tab is
     * clean — merge instead, against the ancestor it was based on
     * (kept in the rev history; if that ancestor is gone, a null base
     * still preserves both sides' nodes, at worst resurrecting a
     * delete rather than losing a create). */
    var staleBased = envelope.baseRev < lastPersistedRev ||
      (envelope.baseRev === lastPersistedRev &&
       envelope.baseWriter !== lastPersistedWriter &&
       lastPersistedRev > 0);
    if (!dirty && !hasUnsavedChanges && !staleBased) {
      clearSaveTimers();
      tree = remote;
      rebuildIndex();
      notePersisted(String(newValue), envelope.rev, envelope.writer);
      baseTreeOverride = null;
      dirty = false;
      emit({ type: 'external', id: tree.id, merged: false, conflicts: 0, node: clone(tree) });
      return;
    }
    var base = baseTreeOverride;
    if (!base && staleBased) {
      var ancestor = historyByRev[(envelope.baseWriter || '') + ':' + envelope.baseRev];
      base = ancestor ? parsePayload(ancestor) : null;
    }
    if (!base && !staleBased && lastPersistedPayload) {
      base = parsePayload(lastPersistedPayload);
    }
    var merged = mergeTrees(base, tree, remote);
    tree = merged.tree;
    rebuildIndex();
    notePersisted(String(newValue), envelope.rev, envelope.writer);
    baseTreeOverride = null;
    if (JSON.stringify(tree) === JSON.stringify(remote)) {
      dirty = false;
      hasUnsavedChanges = false;
      clearSaveTimers();
    } else {
      saveRev = Math.max(lastPersistedRev, envelope.rev) + 1;
      saveBaseRev = envelope.rev;
      saveBaseWriter = envelope.writer;
      hasUnsavedChanges = true;
      scheduleSave(); /* persist the merge; stays dirty until it lands */
    }
    emit({ type: 'external', id: tree.id, merged: true, conflicts: merged.conflicts, node: clone(tree) });
  }

  /* Flush on pagehide / tab-hidden so a mutation made <250ms before a
   * reload or logout is not lost, and listen for other tabs' writes.
   * Registered from init(), never at load. */
  function hookLifecycle() {
    if (lifecycleHooked) return;
    lifecycleHooked = true;
    try {
      if (rootObj && typeof rootObj.addEventListener === 'function') {
        rootObj.addEventListener('pagehide', function () { flush(); });
        rootObj.addEventListener('storage', onStorageEvent);
        if (typeof document !== 'undefined' &&
            typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'hidden') flush();
          });
        }
      }
    } catch (e) { /* lifecycle hooks are best-effort only */ }
  }

  /* ---- seeding -------------------------------------------------------- */

  function folder(id, name, ts, children) {
    return {
      id: id, name: name, type: 'folder',
      created: ts, modified: ts, children: children || []
    };
  }

  function file(id, name, ts, content, mime) {
    return {
      id: id, name: name, type: 'file', content: content,
      mime: mime || inferMime(name), created: ts, modified: ts
    };
  }

  function seedTree(displayName) {
    var ts = now();
    var who = displayName ? ', ' + displayName : '';
    var welcome = [
      'Welcome to SolsticeOS' + who + '!',
      '',
      'There is exactly one sky here, and it is yours. The light behind',
      'every window is the same sky, turning from dawn to day to dusk to',
      'night with the real clock. Scrub the time in Settings (or tap the',
      'sky pill up top) and watch the whole desktop change its mood.',
      '',
      'A few good first steps:',
      '  - Open Files to look around. This note lives in Documents.',
      '  - Try the Studio to make a beat, then Chess for a quiet game.',
      '  - Open Projects/hello.html in the Code Editor and press Run.',
      '  - Everything you make is saved on this device, per user.',
      '',
      'Make yourself at home. The sky will keep the time.',
      ''
    ].join('\n');

    var ideas = [
      'Ideas',
      '-----',
      '',
      '- A playlist for golden hour',
      '- Sketch the skyline at dusk in Paint',
      '- Beat idea: slow tempo, lots of space, one bright synth line',
      '- Weekend project: finish hello.html and make it sing',
      '',
      'Write yours below. Notes and the Text Editor both save right here.',
      ''
    ].join('\n');

    var hello = [
      '<!DOCTYPE html>',
      '<html lang="en">',
      '<head>',
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<title>Hello from SolsticeOS</title>',
      '<style>',
      '  body { font-family: system-ui, sans-serif; margin: 0; min-height: 100vh;',
      '         display: grid; place-items: center; text-align: center;',
      '         background: linear-gradient(#2b4a73, #e8a56b); color: #fff8ee; }',
      '  h1 { font-size: 2.2rem; margin: 0 0 .4rem; }',
      '  p { opacity: .9; }',
      '  button { font: inherit; padding: .6rem 1.2rem; border: 0; cursor: pointer;',
      '           border-radius: 999px; background: #fff8ee; color: #2b4a73; }',
      '</style>',
      '</head>',
      '<body>',
      '  <main>',
      '    <h1 id="msg">Hello from SolsticeOS</h1>',
      '    <p>One sky, one small page. Edit me in the Code Editor.</p>',
      '    <button id="btn" type="button">Chase the sun</button>',
      '  </main>',
      '  <script>',
      '    var lines = ["Hello from SolsticeOS", "Dawn is a good look on you.",',
      '                 "Golden hour, all hours.", "See you at dusk."];',
      '    var i = 0;',
      '    document.getElementById("btn").addEventListener("click", function () {',
      '      i = (i + 1) % lines.length;',
      '      document.getElementById("msg").textContent = lines[i];',
      '    });',
      '  <\/script>',
      '</body>',
      '</html>',
      ''
    ].join('\n');

    return folder('root', 'Home', ts, [
      folder('desktop', 'Desktop', ts),
      folder('documents', 'Documents', ts, [
        file('welcome-txt', 'Welcome.txt', ts, welcome, 'text/plain'),
        file('ideas-txt', 'Ideas.txt', ts, ideas, 'text/plain')
      ]),
      folder('pictures', 'Pictures', ts),
      folder('music', 'Music', ts),
      folder('downloads', 'Downloads', ts),
      folder('projects', 'Projects', ts, [
        file('hello-html', 'hello.html', ts, hello, 'text/html')
      ])
    ]);
  }

  /* ---- stored-tree validation ----------------------------------------- */

  /* Normalizes a parsed tree in place; returns true if it is a usable
   * tree, false if it is corrupt (caller backs it up and reseeds). */
  function validateTree(node, seenIds, isRoot, depth) {
    if ((depth || 0) > 100) return false; /* pathological nesting: corrupt, not a stack overflow */
    if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
    if (typeof node.id !== 'string' || !node.id) return false;
    if (seenIds[node.id]) return false;
    seenIds[node.id] = true;
    if (typeof node.name !== 'string' || !node.name) return false;
    if (node.type !== 'folder' && node.type !== 'file') return false;
    if (isRoot && node.type !== 'folder') return false;
    var ts = now();
    if (typeof node.created !== 'number' || !isFinite(node.created)) node.created = ts;
    if (typeof node.modified !== 'number' || !isFinite(node.modified)) node.modified = node.created;
    if (node.type === 'folder') {
      if (!Array.isArray(node.children)) return false;
      delete node.content;
      delete node.mime;
      for (var i = 0; i < node.children.length; i++) {
        if (!validateTree(node.children[i], seenIds, false, (depth || 0) + 1)) return false;
      }
    } else {
      if (typeof node.content !== 'string') {
        if (node.content === undefined || node.content === null) node.content = '';
        else return false;
      }
      if (typeof node.mime !== 'string' || !node.mime) node.mime = inferMime(node.name);
      delete node.children;
    }
    return true;
  }

  /* ---- init ----------------------------------------------------------- */

  function userDisplayName(user) {
    if (typeof user === 'string') return user.trim();
    if (user && typeof user === 'object') {
      var name = user.name || user.username || user.displayName || user.id;
      if (typeof name === 'string') return name.trim();
      if (name !== undefined && name !== null) return String(name).trim();
    }
    return '';
  }

  /* Blocked-read init tree: a stashed unsaved payload for this user
   * (save failing at switch-away) becomes the live tree, with its own
   * base for the recovery merge; otherwise a plain seed. */
  function blockedInitTree(displayName) {
    var pending = pendingByKey[storageKey];
    var stashTree = pending ? parsePayload(pending.payload) : null;
    if (stashTree) {
      tree = stashTree;
      baseTreeOverride = pending.basePayload
        ? parsePayload(pending.basePayload) : seedTree(displayName);
      hasUnsavedChanges = true;
    } else {
      tree = seedTree(displayName);
      baseTreeOverride = clone(tree);
    }
    rebuildIndex();
  }

  function init(user) {
    /* Never rejects: failures resolve {ok:false,error} so the shell can
     * show a message instead of dying on an unhandled rejection. */
    try {
      var displayName = userDisplayName(user);
      if (!displayName) {
        return Promise.resolve(err('A user is required to open the filesystem.'));
      }
      var nextKey = 'solstice:fs:' + displayName.toLowerCase();

      /* Persist the previous user's pending save before switching
       * trees, so no mutation is lost or leaked across users. If it
       * still fails, stash the payload under its own key and keep
       * retrying it there; re-entering that user merges the stash. */
      if (tree && storageKey && storageKey !== nextKey && (dirty || saveTimer !== null)) {
        var prevKey = storageKey;
        var prevPayload = serialize();
        var prevBase = lastPersistedPayload;
        var flushed = flush();
        if (!flushed.ok) {
          pendingByKey[prevKey] = { payload: prevPayload, basePayload: prevBase };
          var stashTimer = setTimeout(function () { retryPending(prevKey); }, 1000);
          if (stashTimer && typeof stashTimer.unref === 'function') stashTimer.unref();
        }
      } else if (tree && storageKey === nextKey && (dirty || saveTimer !== null)) {
        /* Same user re-init: land pending work before re-reading. If
         * it cannot land, keep the live tree — re-seeding here would
         * silently drop unsaved changes. */
        var sameFlush = flush();
        if (!sameFlush.ok && hasUnsavedChanges) {
          return Promise.resolve({
            ok: false, error: sameFlush.error, user: currentUser, root: clone(tree)
          });
        }
      }
      clearSaveTimers();

      currentUser = displayName;
      storageKey = nextKey;
      tree = null;
      byId = Object.create(null);
      parentOf = Object.create(null);
      lastSaveError = null;
      dirty = false;
      hasUnsavedChanges = false;
      lastPersistedPayload = null;
      lastPersistedRev = 0;
      lastPersistedWriter = null;
      saveRev = 1;
      saveBaseRev = 0;
      saveBaseWriter = null;
      historyByRev = Object.create(null);
      baseTreeOverride = null;
      blockedReadError = null;
      pendingCorruptRaw = null;
      storageUnavailable = false;
      saveErrorEpisode = false;
      retryDelayMs = 0;
      hookLifecycle();

      var found = getStorageResult();
      if (!found.storage && found.error) {
        /* Storage access itself throws (privacy/blocked): existing
         * data may exist. Seed in memory only, block all writes until
         * a read succeeds, and say so — never reseed over the owner. */
        blockedInitTree(displayName);
        blockedReadError = describeStorageError(found.error, 'read');
        dirty = true;
        emit({ type: 'init', id: tree.id, node: clone(tree) });
        deferSaveError(blockedReadError);
        scheduleRetry();
        return Promise.resolve({
          ok: false, error: blockedReadError, user: currentUser, root: clone(tree)
        });
      }
      if (!found.storage) {
        /* No localStorage in this environment: memory-only by design. */
        storageUnavailable = true;
        tree = seedTree(displayName);
        rebuildIndex();
        emit({ type: 'init', id: tree.id, node: clone(tree) });
        return Promise.resolve({ ok: true, user: currentUser, root: clone(tree) });
      }
      var storage = found.storage;

      var raw = null;
      try {
        raw = storage.getItem(storageKey);
      } catch (e) {
        /* A throwing read is not a new user. Same blocked path as
         * above: in-memory seed, no writes until a read succeeds. */
        blockedInitTree(displayName);
        blockedReadError = describeStorageError(e, 'read');
        dirty = true;
        emit({ type: 'init', id: tree.id, node: clone(tree) });
        deferSaveError(blockedReadError);
        scheduleRetry();
        return Promise.resolve({
          ok: false, error: blockedReadError, user: currentUser, root: clone(tree)
        });
      }

      var initSaveError = null;
      if (raw !== null && raw !== undefined) {
        var storedEnv = parseEnvelope(raw);
        var stored = storedEnv ? storedEnv.tree : null;
        if (stored) {
          tree = stored;
          notePersisted(String(raw), storedEnv.rev, storedEnv.writer);
          rebuildIndex();
          /* Validation may have normalized fields; persist that. */
          if (JSON.stringify(tree) !== JSON.stringify(parsePayload(raw))) scheduleSave();
        } else {
          /* Corrupt JSON / wrong version / broken tree: back the raw
           * bytes up, then reseed. If the backup cannot be written,
           * the corrupt bytes stay put and writes block until it can. */
          pendingCorruptRaw = String(raw);
          tree = seedTree(displayName);
          rebuildIndex();
          dirty = true;
          var attempt = attemptSave();
          if (!attempt.ok) {
            initSaveError = attempt.error;
            deferSaveError(attempt.error);
            scheduleRetry();
          }
        }
      } else {
        tree = seedTree(displayName);
        rebuildIndex();
        dirty = true;
        var seeded = attemptSave();
        if (!seeded.ok) {
          /* Seed could not persist (quota): usable in memory, dirty,
           * retrying, and reported — not silently "saved". */
          initSaveError = seeded.error;
          deferSaveError(seeded.error);
          scheduleRetry();
        }
      }

      /* A stashed unsaved payload for this user (save was failing at
       * switch-away) merges back in rather than being dropped. */
      var pending = pendingByKey[storageKey];
      if (pending) {
        var stashTree = parsePayload(pending.payload);
        if (stashTree && pending.payload !== lastPersistedPayload) {
          var stashBase = pending.basePayload ? parsePayload(pending.basePayload) : null;
          var mergedStash = mergeTrees(stashBase, stashTree, tree);
          tree = mergedStash.tree;
          rebuildIndex();
          hasUnsavedChanges = true;
          var stashEnv = parseEnvelope(pending.payload);
          saveRev = Math.max(lastPersistedRev, stashEnv ? stashEnv.rev : 0) + 1;
          saveBaseRev = lastPersistedRev;
          saveBaseWriter = lastPersistedWriter;
          scheduleSave();
        } else {
          delete pendingByKey[storageKey];
        }
      }

      rebuildIndex();
      emit({ type: 'init', id: tree.id, node: clone(tree) });
      var result = { ok: true, user: currentUser, root: clone(tree) };
      if (initSaveError) result.saveError = initSaveError;
      return Promise.resolve(result);
    } catch (e) {
      return Promise.resolve(err(
        'Could not open the filesystem: ' +
        (e && e.message ? e.message : 'unknown error')));
    }
  }

  /* The shell wires onChange after init resolves, so an init-time
   * save-error is deferred a tick to reach that listener. */
  function deferSaveError(message) {
    setTimeout(function () { reportSaveError(message); }, 0);
  }

  /* ---- mutation plumbing ---------------------------------------------- */

  function requireTree() {
    return tree ? null : err('Filesystem is not initialized.');
  }

  /*
   * Runs after a mutation has been applied to the live tree.
   * snapshot: pre-mutation state from snapshotTree() (for rollback).
   * node: the affected live node to hand back (cloned), or null.
   *
   * A mutation is saved synchronously — and rolled back with
   * {ok:false,error} if that save fails and the mutation grew the
   * payload — when the payload is very large or a previous save is
   * already failing, so quota errors reach the caller instead of
   * surfacing later. Shrinking mutations (deletes, truncating writes)
   * are never rolled back: they are exactly how the owner frees
   * space, so they stay dirty and retry. Everything else debounces;
   * a failed debounced save marks dirty, fires save-error once, and
   * retries with backoff. Memory and storage therefore never diverge
   * silently: either they agree, or dirty+save-error says they don't.
   */
  function commit(type, node, parentId, snapshot) {
    rebuildIndex();
    hasUnsavedChanges = true;
    ensureSaveRev();
    var payload = serialize();
    /* While a read is blocked or a corrupt backup is pending, writes
     * cannot land at all: accept the mutation in memory (dirty +
     * retrying) and merge it when storage recovers, instead of
     * rolling back work the owner just did. */
    var writesBlocked = !!blockedReadError || pendingCorruptRaw !== null;
    var mustTryNow = !writesBlocked &&
      (payload.length > IMMEDIATE_SAVE_CHARS || saveErrorEpisode);
    if (mustTryNow && !storageUnavailable) {
      dirty = true;
      var result = attemptSave(payload);
      if (!result.ok) {
        if (payload.length > snapshot.prevPayloadLength) {
          /* Roll back this mutation only; earlier unsaved changes
           * (snapshot.dirty) stay dirty and keep retrying. */
          tree = snapshot.json ? JSON.parse(snapshot.json)
            : parsePayload(lastPersistedPayload);
          rebuildIndex();
          dirty = snapshot.dirty;
          hasUnsavedChanges = snapshot.hasUnsavedChanges;
          if (dirty) { reportSaveError(result.error); scheduleRetry(); }
          return result;
        }
        reportSaveError(result.error);
        scheduleRetry();
      } else {
        clearSaveTimers();
      }
    } else {
      scheduleSave();
    }
    var liveNode = node ? (byId[node.id] || node) : null;
    var outNode = liveNode ? clone(liveNode) : null;
    emit({ type: type, id: node ? node.id : null, parentId: parentId || null, node: outNode });
    return { ok: true, node: outNode };
  }

  function snapshotTree() {
    /* When clean, the persisted payload already is the pre-mutation
     * tree, so rollback needs no extra whole-tree stringify. Only a
     * dirty/blocked tree (no accurate persisted copy) snapshots. */
    var cleanBase = !dirty && lastPersistedPayload !== null;
    var json = cleanBase || storageUnavailable ? null : JSON.stringify(tree);
    return {
      json: json,
      dirty: dirty,
      hasUnsavedChanges: hasUnsavedChanges,
      prevPayloadLength: json !== null ? json.length + 15
        : lastPersistedPayload !== null ? lastPersistedPayload.length
        : (tree ? serialize().length : 0)
    };
  }

  function resolveParent(parentId) {
    /* null/undefined parent means the root, a convenience for callers
     * that have not looked the root id up yet. */
    if (parentId === null || parentId === undefined) return tree;
    return byId[parentId] || null;
  }

  /* ---- public API ----------------------------------------------------- */

  function root(opts) {
    return tree ? present(tree, opts) : null;
  }

  function get(id, opts) {
    if (!tree || typeof id !== 'string') return null;
    var node = byId[id];
    return node ? present(node, opts) : null;
  }

  function children(id, opts) {
    if (!tree) return [];
    var node = (id === null || id === undefined) ? tree : byId[id];
    if (!node || node.type !== 'folder') return [];
    var kids = node.children || [];
    return isLight(opts) ? kids.map(lightClone) : kids.map(clone);
  }

  function createFolder(parentId, name) {
    var bad = requireTree(); if (bad) return bad;
    var parent = resolveParent(parentId);
    if (!parent) return err('Parent folder not found.');
    if (parent.type !== 'folder') return err('"' + parent.name + '" is not a folder.');
    var checked = validateName(name);
    if (!checked.ok) return checked;
    if (hasCollision(parent, checked.name, null)) {
      return err('"' + checked.name + '" already exists in ' + parent.name + '.');
    }
    var snapshot = snapshotTree();
    var ts = now();
    var node = folder(newId(), checked.name, ts);
    parent.children.push(node);
    parent.modified = ts;
    return commit('create', node, parent.id, snapshot);
  }

  function createFile(parentId, name, content, mime) {
    var bad = requireTree(); if (bad) return bad;
    var parent = resolveParent(parentId);
    if (!parent) return err('Parent folder not found.');
    if (parent.type !== 'folder') return err('"' + parent.name + '" is not a folder.');
    var checked = validateName(name);
    if (!checked.ok) return checked;
    if (hasCollision(parent, checked.name, null)) {
      return err('"' + checked.name + '" already exists in ' + parent.name + '.');
    }
    var snapshot = snapshotTree();
    var ts = now();
    var text = content === undefined || content === null ? '' : String(content);
    var node = file(newId(), checked.name, ts, text,
      typeof mime === 'string' && mime ? mime : inferMime(checked.name));
    parent.children.push(node);
    parent.modified = ts;
    return commit('create', node, parent.id, snapshot);
  }

  function write(id, content) {
    var bad = requireTree(); if (bad) return bad;
    var node = byId[id];
    if (!node) return err('File not found.');
    if (node.type !== 'file') return err('"' + node.name + '" is a folder, not a file.');
    var snapshot = snapshotTree();
    node.content = content === undefined || content === null ? '' : String(content);
    node.modified = now();
    return commit('write', node, parentOf[id], snapshot);
  }

  function read(id) {
    if (!tree) return null;
    var node = byId[id];
    if (!node || node.type !== 'file') return null;
    return typeof node.content === 'string' ? node.content : '';
  }

  function rename(id, name) {
    var bad = requireTree(); if (bad) return bad;
    var node = byId[id];
    if (!node) return err('Item not found.');
    if (node === tree) return err('The home folder cannot be renamed.');
    var checked = validateName(name);
    if (!checked.ok) return checked;
    var parent = byId[parentOf[id]];
    if (parent && hasCollision(parent, checked.name, id)) {
      return err('"' + checked.name + '" already exists in ' + parent.name + '.');
    }
    var snapshot = snapshotTree();
    node.name = checked.name;
    node.modified = now();
    return commit('rename', node, parentOf[id], snapshot);
  }

  function remove(id) {
    var bad = requireTree(); if (bad) return bad;
    var node = byId[id];
    if (!node) return err('Item not found.');
    if (node === tree) return err('The home folder cannot be deleted.');
    var parent = byId[parentOf[id]];
    if (!parent) return err('Item not found.');
    var snapshot = snapshotTree();
    var removed = clone(node);
    parent.children = parent.children.filter(function (child) {
      return child.id !== id;
    });
    parent.modified = now();
    var result = commit('remove', null, parent.id, snapshot);
    if (result.ok) result.node = removed;
    return result;
  }

  function move(id, newParentId) {
    var bad = requireTree(); if (bad) return bad;
    var node = byId[id];
    if (!node) return err('Item not found.');
    if (node === tree) return err('The home folder cannot be moved.');
    var dest = resolveParent(newParentId);
    if (!dest) return err('Destination folder not found.');
    if (dest.type !== 'folder') return err('"' + dest.name + '" is not a folder.');

    /* No cycles: dest may not be the node itself or inside it. Walk
     * dest's ancestor chain; meeting `id` means a cycle. */
    var cursor = dest;
    while (cursor) {
      if (cursor.id === id) {
        return err('A folder cannot be moved into itself or its own subfolder.');
      }
      cursor = parentOf[cursor.id] ? byId[parentOf[cursor.id]] : null;
    }

    if (parentOf[id] === dest.id) {
      return { ok: true, node: clone(node) }; /* already there: no-op */
    }
    if (hasCollision(dest, node.name, id)) {
      return err('"' + node.name + '" already exists in ' + dest.name + '.');
    }

    var snapshot = snapshotTree();
    var oldParent = byId[parentOf[id]];
    if (oldParent) {
      oldParent.children = oldParent.children.filter(function (child) {
        return child.id !== id;
      });
      oldParent.modified = now();
    }
    dest.children.push(node);
    dest.modified = now();
    node.modified = now();
    return commit('move', node, dest.id, snapshot);
  }

  function search(query, opts) {
    if (!tree || typeof query !== 'string') return [];
    var needle = query.trim().toLowerCase();
    if (!needle) return [];
    var results = [];
    (function walk(node, isRoot) {
      if (!isRoot && node.name.toLowerCase().indexOf(needle) !== -1) {
        results.push(present(node, opts));
      }
      if (node.type === 'folder') {
        (node.children || []).forEach(function (child) { walk(child, false); });
      }
    })(tree, true);
    return results;
  }

  function pathOf(id) {
    if (!tree) return null;
    var node = byId[id];
    if (!node) return null;
    if (node === tree) return '/';
    var parts = [];
    var cursor = node;
    while (cursor && cursor !== tree) {
      parts.unshift(cursor.name);
      cursor = parentOf[cursor.id] ? byId[parentOf[cursor.id]] : null;
    }
    return '/' + parts.join('/');
  }

  function usageBytes() {
    if (!tree) return 0;
    try {
      return byteLength(serialize());
    } catch (e) {
      return 0;
    }
  }

  function onChange(fn) {
    if (typeof fn !== 'function') return function () {};
    listeners.push(fn);
    return function unsubscribe() {
      listeners = listeners.filter(function (listener) { return listener !== fn; });
    };
  }

  rootObj.Sol.FS = {
    init: init,
    root: root,
    get: get,
    children: children,
    createFolder: createFolder,
    createFile: createFile,
    write: write,
    read: read,
    rename: rename,
    remove: remove,
    move: move,
    search: search,
    pathOf: pathOf,
    usageBytes: usageBytes,
    onChange: onChange,
    /* Extra (not in contract): force the debounced save now, e.g. on
     * logout. Returns {ok:true}|{ok:false,error}. */
    flush: flush
  };
})();
