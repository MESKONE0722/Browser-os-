/**
 * fs.js — TidalOS per-user persistent filesystem
 * ==============================================
 *
 * Plain ES module, no build step. Import as:
 *   import { FS } from './fs.js';   // or: import FS from './fs.js';
 *
 * Storage: one JSON tree per user in localStorage under
 *   `tidalOS.fs.<username>.v1`
 * If localStorage is unavailable or the quota is exceeded, the tree is
 * kept in memory for the page session (mutations still succeed and report
 * `persisted: false` + a `warning`), so the OS never crashes on a full disk.
 *
 * Node shape:
 *   { id, name, type: 'folder' | 'file',
 *     content?: string,        // files only
 *     mime?: string,           // files only
 *     children?: Node[],       // folders only
 *     createdAt, modifiedAt }  // epoch milliseconds
 * The root folder is named 'Home'.
 *
 * Return conventions (consistent across the API):
 *   - Mutations & init/import return { ok, node?, root?, error?, persisted?, warning? }.
 *   - Getters return the value directly: getRoot()/getNode() -> Node|null,
 *     list()/findByName() -> Node[], pathOf() -> string[], readFile() -> string|null,
 *     storageUsage() -> number (bytes), exportJSON() -> string.
 *   - Returned nodes are LIVE references into the tree: read them freely,
 *     but mutate only through FS methods (so changes persist + emit events).
 *
 * API summary:
 *   FS.init(username)                 -> { ok, root, username, persisted }
 *                                        Loads the user's tree, seeding defaults
 *                                        (Desktop, Documents, Downloads, Music,
 *                                        Pictures + Desktop/Welcome.txt +
 *                                        Documents/README.md) when empty.
 *                                        Call again on user switch; the previous
 *                                        user's tree is saved first.
 *   FS.currentUsername()              -> string | null
 *   FS.getRoot()                      -> Node | null
 *   FS.list(pathArrayOrId?)           -> Node[]  Children of a folder, folders
 *                                        first then A–Z. Accepts a folder id,
 *                                        a path array like ['Documents'] or
 *                                        ['Home', 'Documents'], or nothing (root).
 *   FS.getNode(id)                    -> Node | null
 *   FS.getParent(id)                  -> Node | null
 *   FS.readFile(id)                   -> string | null
 *   FS.createFolder(parentId, name)   -> { ok, node?, error? }
 *   FS.createFile(parentId, name, content = '', mime?) -> { ok, node?, error? }
 *                                        mime is inferred from the extension
 *                                        when omitted.
 *   FS.writeFile(id, content)         -> { ok, node?, error? }
 *   FS.rename(id, name)               -> { ok, node?, error? }
 *   FS.remove(id)                     -> { ok, node? (removed), error? }  recursive
 *   FS.move(id, newParentId)          -> { ok, node?, error? }
 *   FS.findByName(query)              -> Node[]  case-insensitive substring match
 *   FS.pathOf(id)                     -> string[]  e.g. ['Home', 'Documents', 'a.txt']
 *   FS.storageUsage()                 -> number  approx. bytes of the stored JSON
 *   FS.exportJSON()                   -> string  the whole tree as JSON
 *   FS.importJSON(json)               -> { ok, root?, error? }  string or object;
 *                                        validated/normalized before replacing
 *   FS.onChange(cb)                   -> unsubscribe fn; cb({ type, nodeId, username })
 *                                        type: 'init'|'create'|'write'|'rename'|
 *                                              'remove'|'move'|'import'
 *
 * Naming rules: names are trimmed, may not be empty or contain / \ : * ? " < > |,
 * and must be unique within their folder (case-insensitive) — collisions get
 * an auto-suffix: 'notes.txt' -> 'notes (2).txt' -> 'notes (3).txt'.
 * The root folder cannot be renamed, moved, or removed.
 */

const keyFor = (username) => `tidalOS.fs.${username}.v1`;
const DEFAULT_FOLDERS = ['Desktop', 'Documents', 'Downloads', 'Music', 'Pictures'];
const INVALID_NAME_CHARS = /[/\\:*?"<>|\u0000-\u001f]/;

const MIME_BY_EXTENSION = {
  txt: 'text/plain', md: 'text/markdown', html: 'text/html', css: 'text/css',
  js: 'text/javascript', json: 'application/json', csv: 'text/csv',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', mp3: 'audio/mpeg', wav: 'audio/wav',
  mp4: 'video/mp4', pdf: 'application/pdf',
};

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

let username = null;
let root = null;
/** username -> serialized tree, for when localStorage can't hold it. */
const memoryTrees = new Map();
const listeners = new Set();

function emit(type, nodeId) {
  const event = { type, nodeId: nodeId ?? null, username };
  for (const cb of [...listeners]) {
    try {
      cb(event);
    } catch {
      /* a broken listener must not break the filesystem */
    }
  }
}

/* ------------------------------------------------------------------ */
/* Node helpers                                                        */
/* ------------------------------------------------------------------ */

let idCounter = 0;
function newId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  idCounter += 1;
  return `node-${Date.now().toString(36)}-${idCounter}-${Math.random().toString(36).slice(2, 10)}`;
}

function makeFolder(name) {
  const now = Date.now();
  return { id: newId(), name, type: 'folder', children: [], createdAt: now, modifiedAt: now };
}

function makeFile(name, content = '', mime) {
  const now = Date.now();
  return {
    id: newId(),
    name,
    type: 'file',
    content: String(content ?? ''),
    mime: mime || mimeForName(name),
    createdAt: now,
    modifiedAt: now,
  };
}

function mimeForName(name) {
  const ext = String(name).split('.').pop()?.toLowerCase();
  return MIME_BY_EXTENSION[ext] || 'text/plain';
}

/** @returns {string|null} an error message, or null if the name is valid. */
function validateName(name) {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) return 'Name cannot be empty.';
  if (trimmed.length > 255) return 'Name is too long (255 characters max).';
  if (INVALID_NAME_CHARS.test(trimmed)) return 'Name contains characters that are not allowed.';
  if (trimmed === '.' || trimmed === '..') return 'That name is not allowed.';
  return null;
}

/**
 * Make `name` unique among `siblings` (case-insensitive) by appending
 * ' (2)', ' (3)', ... before the extension. `ignoreId` excludes one node
 * (used by rename/move so a node doesn't collide with itself).
 */
function uniqueName(siblings, name, ignoreId = null) {
  const taken = new Set(
    siblings.filter((n) => n.id !== ignoreId).map((n) => n.name.toLowerCase()),
  );
  if (!taken.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf('.');
  const hasExt = dot > 0;
  const base = hasExt ? name.slice(0, dot) : name;
  const ext = hasExt ? name.slice(dot) : '';
  for (let i = 2; ; i++) {
    const candidate = `${base} (${i})${ext}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/** Depth-first search. Returns { node, parent } or null. */
function locate(id, node = root, parent = null) {
  if (!node) return null;
  if (node.id === id) return { node, parent };
  if (node.type === 'folder') {
    for (const child of node.children) {
      const hit = locate(id, child, node);
      if (hit) return hit;
    }
  }
  return null;
}

function isDescendantOf(candidate, ancestor) {
  if (ancestor.type !== 'folder') return false;
  return ancestor.children.some(
    (child) => child.id === candidate.id || isDescendantOf(candidate, child),
  );
}

function touch(node) {
  node.modifiedAt = Date.now();
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

/**
 * Serialize + store the current tree.
 * @returns {{persisted: boolean, warning?: string}}
 */
function save() {
  if (!username || !root) return { persisted: false, warning: 'Filesystem not initialized.' };
  const json = JSON.stringify(root);
  try {
    globalThis.localStorage.setItem(keyFor(username), json);
    memoryTrees.delete(username);
    return { persisted: true };
  } catch {
    // Quota exceeded / storage disabled: keep the tree alive in memory.
    memoryTrees.set(username, json);
    return {
      persisted: false,
      warning: 'Storage is full or unavailable — changes are kept in memory for this session only.',
    };
  }
}

function loadRaw(name) {
  if (memoryTrees.has(name)) return memoryTrees.get(name);
  try {
    return globalThis.localStorage?.getItem(keyFor(name)) ?? null;
  } catch {
    return null;
  }
}

/**
 * Validate/normalize an untrusted tree (from storage or importJSON).
 * Returns a clean root folder, or null if the shape is unusable.
 * Duplicate/missing ids are regenerated so lookups stay unambiguous.
 */
function normalizeTree(input) {
  const seenIds = new Set();
  const clean = (node, isRoot = false) => {
    if (!node || typeof node !== 'object') return null;
    const type = node.type === 'folder' ? 'folder' : node.type === 'file' ? 'file' : null;
    if (!type) return null;
    const name = typeof node.name === 'string' && node.name.trim() ? node.name.trim() : null;
    if (!name && !isRoot) return null;

    let id = typeof node.id === 'string' && node.id ? node.id : newId();
    if (seenIds.has(id)) id = newId();
    seenIds.add(id);

    const now = Date.now();
    const base = {
      id,
      name: isRoot ? 'Home' : name,
      type: isRoot ? 'folder' : type,
      createdAt: Number.isFinite(node.createdAt) ? node.createdAt : now,
      modifiedAt: Number.isFinite(node.modifiedAt) ? node.modifiedAt : now,
    };
    if (base.type === 'folder') {
      const children = Array.isArray(node.children) ? node.children : [];
      base.children = children.map((child) => clean(child)).filter(Boolean);
      // Enforce per-folder name uniqueness on the way in.
      const placed = [];
      for (const child of base.children) {
        child.name = uniqueName(placed, child.name);
        placed.push(child);
      }
    } else {
      base.content = typeof node.content === 'string' ? node.content : String(node.content ?? '');
      base.mime = typeof node.mime === 'string' && node.mime ? node.mime : mimeForName(base.name);
    }
    return base;
  };
  if (!input || typeof input !== 'object' || input.type !== 'folder') return null;
  const cleaned = clean(input, true);
  return cleaned && cleaned.type === 'folder' ? cleaned : null;
}

function seedTree(displayName) {
  const home = makeFolder('Home');
  const byName = {};
  for (const folderName of DEFAULT_FOLDERS) {
    const folder = makeFolder(folderName);
    byName[folderName] = folder;
    home.children.push(folder);
  }
  byName.Desktop.children.push(
    makeFile(
      'Welcome.txt',
      `Welcome to TidalOS${displayName ? `, ${displayName}` : ''}!\n\n` +
        'This is your personal space. Your files live right here in your\n' +
        'browser and are still here when you come back.\n\n' +
        'A few places to start:\n' +
        '  • Documents — notes and writing\n' +
        '  • Pictures  — images\n' +
        '  • Music     — songs\n' +
        '  • Downloads — things you save\n' +
        '  • Desktop   — what you see on your home screen\n\n' +
        'Open the Files app to look around. Have fun!\n',
      'text/plain',
    ),
  );
  byName.Documents.children.push(
    makeFile(
      'README.md',
      '# TidalOS\n\n' +
        'Your files are stored locally in your browser, per user account.\n' +
        'Nothing leaves this device.\n\n' +
        '- Create folders and files from the Files app.\n' +
        '- Duplicate names are auto-renamed, e.g. `notes (2).txt`.\n' +
        '- Deleting a folder deletes everything inside it.\n',
      'text/markdown',
    ),
  );
  return home;
}

function notReady() {
  return { ok: false, error: 'Filesystem not initialized. Call FS.init(username) first.' };
}

/** Wrap a mutation result with persistence info + change event. */
function commit(type, node) {
  const { persisted, warning } = save();
  emit(type, node?.id);
  return { ok: true, node, persisted, ...(warning ? { warning } : {}) };
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

export const FS = {
  /**
   * Load (or seed) `name`'s filesystem. Safe to call again when switching
   * users — the outgoing tree is saved before the new one loads.
   */
  init(name) {
    const nextUser = String(name ?? '').trim();
    if (!nextUser) return { ok: false, error: 'A username is required.' };
    if (root && username && username !== nextUser) save();

    username = nextUser;
    root = null;

    const raw = loadRaw(username);
    if (raw) {
      try {
        root = normalizeTree(JSON.parse(raw));
      } catch {
        root = null; // corrupt blob -> reseed below rather than crash
      }
    }
    const seeded = !root;
    if (seeded) root = seedTree(username);

    const { persisted, warning } = save();
    emit('init', root.id);
    return { ok: true, root, username, seeded, persisted, ...(warning ? { warning } : {}) };
  },

  currentUsername() {
    return username;
  },

  getRoot() {
    return root;
  },

  getNode(id) {
    return locate(id)?.node ?? null;
  },

  getParent(id) {
    return locate(id)?.parent ?? null;
  },

  /**
   * Children of a folder (folders first, then alphabetical).
   * @param {string|string[]} [pathOrId] folder id, path array
   *   (['Documents'] or ['Home', 'Documents']), or omitted for root.
   * @returns {object[]} [] if the folder doesn't exist or isn't a folder.
   */
  list(pathOrId) {
    let folder = null;
    if (pathOrId === undefined || pathOrId === null) {
      folder = root;
    } else if (Array.isArray(pathOrId)) {
      folder = root;
      const parts = pathOrId.filter((p) => typeof p === 'string' && p.length > 0);
      if (parts[0]?.toLowerCase() === 'home') parts.shift();
      for (const part of parts) {
        if (!folder || folder.type !== 'folder') return [];
        folder = folder.children.find((c) => c.name.toLowerCase() === part.toLowerCase()) ?? null;
      }
    } else {
      folder = locate(pathOrId)?.node ?? null;
    }
    if (!folder || folder.type !== 'folder') return [];
    return folder.children.slice().sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
  },

  createFolder(parentId, name) {
    if (!root) return notReady();
    const parent = locate(parentId)?.node;
    if (!parent) return { ok: false, error: 'Parent folder not found.' };
    if (parent.type !== 'folder') return { ok: false, error: 'Parent is not a folder.' };
    const trimmed = String(name ?? '').trim();
    const nameError = validateName(trimmed);
    if (nameError) return { ok: false, error: nameError };

    const node = makeFolder(uniqueName(parent.children, trimmed));
    parent.children.push(node);
    touch(parent);
    return commit('create', node);
  },

  createFile(parentId, name, content = '', mime) {
    if (!root) return notReady();
    const parent = locate(parentId)?.node;
    if (!parent) return { ok: false, error: 'Parent folder not found.' };
    if (parent.type !== 'folder') return { ok: false, error: 'Parent is not a folder.' };
    const trimmed = String(name ?? '').trim();
    const nameError = validateName(trimmed);
    if (nameError) return { ok: false, error: nameError };

    const node = makeFile(uniqueName(parent.children, trimmed), content, mime);
    parent.children.push(node);
    touch(parent);
    return commit('create', node);
  },

  /** File contents, or null if missing / not a file. */
  readFile(id) {
    const node = locate(id)?.node;
    return node && node.type === 'file' ? node.content : null;
  },

  writeFile(id, content) {
    if (!root) return notReady();
    const node = locate(id)?.node;
    if (!node) return { ok: false, error: 'File not found.' };
    if (node.type !== 'file') return { ok: false, error: 'That is a folder, not a file.' };
    node.content = String(content ?? '');
    touch(node);
    return commit('write', node);
  },

  rename(id, name) {
    if (!root) return notReady();
    const found = locate(id);
    if (!found) return { ok: false, error: 'Item not found.' };
    if (!found.parent) return { ok: false, error: 'The Home folder cannot be renamed.' };
    const trimmed = String(name ?? '').trim();
    const nameError = validateName(trimmed);
    if (nameError) return { ok: false, error: nameError };

    found.node.name = uniqueName(found.parent.children, trimmed, found.node.id);
    touch(found.node);
    touch(found.parent);
    return commit('rename', found.node);
  },

  /** Remove a file or folder (folders recursively). */
  remove(id) {
    if (!root) return notReady();
    const found = locate(id);
    if (!found) return { ok: false, error: 'Item not found.' };
    if (!found.parent) return { ok: false, error: 'The Home folder cannot be deleted.' };
    found.parent.children = found.parent.children.filter((c) => c.id !== id);
    touch(found.parent);
    return commit('remove', found.node);
  },

  move(id, newParentId) {
    if (!root) return notReady();
    const found = locate(id);
    if (!found) return { ok: false, error: 'Item not found.' };
    if (!found.parent) return { ok: false, error: 'The Home folder cannot be moved.' };
    const newParent = locate(newParentId)?.node;
    if (!newParent) return { ok: false, error: 'Destination folder not found.' };
    if (newParent.type !== 'folder') return { ok: false, error: 'Destination is not a folder.' };
    if (newParent.id === found.node.id || isDescendantOf(newParent, found.node)) {
      return { ok: false, error: 'A folder cannot be moved into itself.' };
    }
    if (newParent.id === found.parent.id) {
      return { ok: true, node: found.node, persisted: true }; // already there
    }

    found.parent.children = found.parent.children.filter((c) => c.id !== id);
    found.node.name = uniqueName(newParent.children, found.node.name, found.node.id);
    newParent.children.push(found.node);
    touch(found.node);
    touch(found.parent);
    touch(newParent);
    return commit('move', found.node);
  },

  /** All nodes whose name contains `query` (case-insensitive), root excluded. */
  findByName(query) {
    const needle = String(query ?? '').trim().toLowerCase();
    if (!root || !needle) return [];
    const matches = [];
    const walk = (node) => {
      for (const child of node.children ?? []) {
        if (child.name.toLowerCase().includes(needle)) matches.push(child);
        if (child.type === 'folder') walk(child);
      }
    };
    walk(root);
    return matches;
  },

  /** Names from the root down to the node, e.g. ['Home', 'Documents', 'a.txt']. */
  pathOf(id) {
    if (!root) return [];
    const trail = [];
    const walk = (node) => {
      trail.push(node.name);
      if (node.id === id) return true;
      if (node.type === 'folder') {
        for (const child of node.children) {
          if (walk(child)) return true;
        }
      }
      trail.pop();
      return false;
    };
    return walk(root) ? trail.slice() : [];
  },

  /** Approximate size of the stored tree, in bytes (UTF-8 JSON). */
  storageUsage() {
    if (!root) return 0;
    return new TextEncoder().encode(JSON.stringify(root)).length;
  },

  /** The whole tree as a JSON string (for backup/download). */
  exportJSON() {
    return root ? JSON.stringify(root, null, 2) : 'null';
  },

  /**
   * Replace the current user's tree from a JSON string or parsed object.
   * The input is validated/normalized first; on failure the existing
   * tree is left untouched.
   */
  importJSON(json) {
    if (!root) return notReady();
    let parsed = json;
    if (typeof json === 'string') {
      try {
        parsed = JSON.parse(json);
      } catch {
        return { ok: false, error: 'That is not valid JSON.' };
      }
    }
    const normalized = normalizeTree(parsed);
    if (!normalized) return { ok: false, error: 'That JSON is not a TidalOS filesystem.' };
    root = normalized;
    const { persisted, warning } = save();
    emit('import', root.id);
    return { ok: true, root, persisted, ...(warning ? { warning } : {}) };
  },

  /** Subscribe to filesystem changes. Returns an unsubscribe function. */
  onChange(cb) {
    if (typeof cb === 'function') listeners.add(cb);
    return () => listeners.delete(cb);
  },
};

export default FS;
