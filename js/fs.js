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
 * Name collisions (case-insensitive, per folder) are errors; the caller
 * renames. A folder cannot be moved into itself or a descendant. The root
 * cannot be renamed, removed, or moved. Saves are debounced 250ms;
 * corrupt stored data is backed up to "<key>:corrupt" and reseeded.
 * Quota failures are returned as {ok:false,error}, never thrown: very
 * large payloads are saved immediately so the failing mutation itself can
 * report (and roll back); smaller ones surface via flush()/onChange
 * {type:'save-error'} if the debounced save hits the quota.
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
  var byId = {};            // id -> node
  var parentOf = {};        // id -> parent id (root -> null)
  var listeners = [];
  var saveTimer = null;
  var lastSaveError = null;
  var idCounter = 0;
  var lifecycleHooked = false;

  /* ---- small helpers -------------------------------------------------- */

  function now() { return Date.now(); }

  function clone(node) {
    if (!node) return null;
    return JSON.parse(JSON.stringify(node));
  }

  function err(message) { return { ok: false, error: message }; }

  function getStorage() {
    try {
      if (rootObj && rootObj.localStorage) return rootObj.localStorage;
    } catch (e) { /* access itself can throw in locked-down contexts */ }
    try {
      if (typeof localStorage !== 'undefined') return localStorage;
    } catch (e) { /* ignore */ }
    return null;
  }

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
    byId = {};
    parentOf = {};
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
    return JSON.stringify({ v: 1, data: tree });
  }

  function isQuotaError(e) {
    if (!e) return false;
    return e.name === 'QuotaExceededError' ||
      e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      e.code === 22 || e.code === 1014 ||
      /quota/i.test(String(e.message || ''));
  }

  /* Synchronous save attempt. Returns {ok:true} or {ok:false,error}. */
  function saveNow(payload) {
    if (!tree || !storageKey) return err('Filesystem is not initialized.');
    var storage = getStorage();
    if (!storage) {
      /* No localStorage (rare locked-down context): keep working in
       * memory rather than failing every mutation. */
      lastSaveError = null;
      return { ok: true, persisted: false };
    }
    try {
      storage.setItem(storageKey, payload || serialize());
      lastSaveError = null;
      return { ok: true, persisted: true };
    } catch (e) {
      var message = isQuotaError(e)
        ? 'Storage is full. Delete some files and try again.'
        : 'Could not save your files: ' + (e && e.message ? e.message : 'unknown error');
      lastSaveError = message;
      return err(message);
    }
  }

  function scheduleSave() {
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      saveTimer = null;
      var result = saveNow();
      if (!result.ok) emit({ type: 'save-error', error: result.error });
    }, SAVE_DEBOUNCE_MS);
  }

  function flush() {
    if (!tree) return err('Filesystem is not initialized.');
    if (saveTimer !== null) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    return saveNow();
  }

  /* Flush on pagehide / tab-hidden so a mutation made <250ms before a
   * reload or logout is not lost. Registered from init(), never at load. */
  function hookLifecycle() {
    if (lifecycleHooked) return;
    lifecycleHooked = true;
    try {
      if (rootObj && typeof rootObj.addEventListener === 'function') {
        rootObj.addEventListener('pagehide', function () { flush(); });
        if (typeof document !== 'undefined' &&
            typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'hidden') flush();
          });
        }
      }
    } catch (e) { /* lifecycle flush is best-effort only */ }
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
  function validateTree(node, seenIds, isRoot) {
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
        if (!validateTree(node.children[i], seenIds, false)) return false;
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

  function init(user) {
    /* Never rejects: failures resolve {ok:false,error} so the shell can
     * show a message instead of dying on an unhandled rejection. */
    try {
      var displayName = userDisplayName(user);
      if (!displayName) {
        return Promise.resolve(err('A user is required to open the filesystem.'));
      }

      /* Persist the previous user's pending debounced save before
       * switching trees, so no mutation is lost or leaked across users. */
      if (tree && saveTimer !== null) flush();

      currentUser = displayName;
      storageKey = 'solstice:fs:' + displayName.toLowerCase();
      tree = null;
      byId = {};
      parentOf = {};
      lastSaveError = null;

      var storage = getStorage();
      var raw = null;
      if (storage) {
        try { raw = storage.getItem(storageKey); } catch (e) { raw = null; }
      }

      if (raw !== null && raw !== undefined) {
        var parsed = null;
        var valid = false;
        try {
          parsed = JSON.parse(raw);
          valid = !!parsed && parsed.v === 1 &&
            validateTree(parsed.data, {}, true);
        } catch (e) {
          valid = false;
        }
        if (valid) {
          tree = parsed.data;
        } else {
          /* Corrupt JSON / wrong version / broken tree: keep the raw
           * bytes for recovery, then reseed. Never crash. */
          if (storage) {
            try { storage.setItem(storageKey + ':corrupt', String(raw)); }
            catch (e) { /* backup is best-effort (quota may be why) */ }
          }
          tree = seedTree(displayName);
          rebuildIndex();
          saveNow();
        }
      } else {
        tree = seedTree(displayName);
        rebuildIndex();
        saveNow();
      }

      rebuildIndex();
      hookLifecycle();
      emit({ type: 'init', id: tree.id, node: clone(tree) });
      return Promise.resolve({ ok: true, user: currentUser, root: clone(tree) });
    } catch (e) {
      return Promise.resolve(err(
        'Could not open the filesystem: ' +
        (e && e.message ? e.message : 'unknown error')));
    }
  }

  /* ---- mutation plumbing ---------------------------------------------- */

  function requireTree() {
    return tree ? null : err('Filesystem is not initialized.');
  }

  /*
   * Runs after a mutation has been applied to the live tree.
   * snapshot: JSON of the tree before the mutation (for quota rollback).
   * node: the affected live node to hand back (cloned), or null.
   */
  function commit(type, node, parentId, snapshot) {
    rebuildIndex();
    var payload = serialize();
    if (payload.length > IMMEDIATE_SAVE_CHARS) {
      var result = saveNow(payload);
      if (!result.ok) {
        /* Roll back so memory and storage stay in agreement, and the
         * caller sees the quota error from the mutation itself. */
        try {
          tree = JSON.parse(snapshot);
          rebuildIndex();
        } catch (e) { /* snapshot came from serialize(); cannot fail */ }
        return result;
      }
      if (saveTimer !== null) { clearTimeout(saveTimer); saveTimer = null; }
    } else {
      scheduleSave();
    }
    var outNode = node ? clone(node) : null;
    emit({ type: type, id: node ? node.id : null, parentId: parentId || null, node: outNode });
    return { ok: true, node: outNode };
  }

  function snapshotTree() {
    return JSON.stringify(tree);
  }

  function resolveParent(parentId) {
    /* null/undefined parent means the root, a convenience for callers
     * that have not looked the root id up yet. */
    if (parentId === null || parentId === undefined) return tree;
    return byId[parentId] || null;
  }

  /* ---- public API ----------------------------------------------------- */

  function root() {
    return tree ? clone(tree) : null;
  }

  function get(id) {
    if (!tree || typeof id !== 'string') return null;
    var node = byId[id];
    return node ? clone(node) : null;
  }

  function children(id) {
    if (!tree) return [];
    var node = (id === null || id === undefined) ? tree : byId[id];
    if (!node || node.type !== 'folder') return [];
    return (node.children || []).map(clone);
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

  function search(query) {
    if (!tree || typeof query !== 'string') return [];
    var needle = query.trim().toLowerCase();
    if (!needle) return [];
    var results = [];
    (function walk(node, isRoot) {
      if (!isRoot && node.name.toLowerCase().indexOf(needle) !== -1) {
        results.push(clone(node));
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
