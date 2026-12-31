/**
 * auth.js — TidalOS user accounts & session
 * =========================================
 *
 * Plain ES module, no build step. Import as:
 *   import { Auth } from './auth.js';   // or: import Auth from './auth.js';
 *
 * Storage (localStorage):
 *   'tidalOS.users.v1'   -> JSON { version: 1, users: [ UserRecord, ... ] }
 *   'tidalOS.session.v1' -> JSON { name, loggedInAt }   (absent = logged out)
 *
 * UserRecord (internal, never returned whole):
 *   { name, avatarColor, createdAt, salt, hash, algo }
 *   Passwords are NEVER stored in plaintext. `hash` is SHA-256(salt + ':' + pw)
 *   via crypto.subtle when available ('sha256'), otherwise a salted iterated
 *   FNV-1a fallback ('fnv1a') for non-secure contexts. Verification uses the
 *   algo recorded on the record, so records stay verifiable either way.
 *
 * API summary (return conventions):
 *   Auth.listUsers()                          -> [{ name, avatarColor, createdAt }]  (sync)
 *   Auth.createUser(name, password)           -> Promise<{ ok, user?, error? }>
 *   Auth.login(name, password)                -> Promise<{ ok, user?, error? }>
 *   Auth.logout()                             -> { ok: true }            (sync)
 *   Auth.clearSession()                       -> { ok: true }            (sync, alias of logout)
 *   Auth.currentUser()                        -> name string | null      (sync)
 *   Auth.currentUserInfo()                    -> { name, avatarColor, createdAt } | null (sync)
 *   Auth.deleteUser(name, password)           -> Promise<{ ok, error? }>
 *   Auth.renameUser(oldName, newName, pw)     -> Promise<{ ok, user?, error? }>
 *   Auth.changePassword(name, oldPw, newPw)   -> Promise<{ ok, error? }>
 *   Auth.onChange(cb)                         -> unsubscribe function; cb({ type, name })
 *                                                type: 'create'|'login'|'logout'|'delete'|'rename'
 *
 * Notes:
 *   - Usernames are unique case-insensitively; the display casing given at
 *     creation is preserved and returned by currentUser()/listUsers().
 *   - The session persists across reloads (localStorage) until logout().
 *   - If localStorage is unavailable or full, data falls back to in-memory
 *     storage for the lifetime of the page instead of throwing.
 *   - deleteUser also removes that user's filesystem blob
 *     ('tidalOS.fs.<username>.v1'); renameUser migrates it to the new name.
 */

const USERS_KEY = 'tidalOS.users.v1';
const SESSION_KEY = 'tidalOS.session.v1';

/** Avatar palette — pleasant, distinct hues for login-screen tiles. */
const AVATAR_COLORS = [
  '#2dd4bf', '#38bdf8', '#818cf8', '#e879f9', '#fb7185',
  '#fbbf24', '#34d399', '#f472b6', '#60a5fa', '#a3e635',
];

/* ------------------------------------------------------------------ */
/* Storage layer (localStorage with in-memory fallback)                */
/* ------------------------------------------------------------------ */

const memoryStore = new Map();
let storageBroken = false;

function storageGet(key) {
  if (!storageBroken) {
    try {
      const value = globalThis.localStorage?.getItem(key);
      if (value !== null && value !== undefined) return value;
      // Fall through to memory: a previous quota failure may have put it there.
    } catch {
      storageBroken = true;
    }
  }
  return memoryStore.has(key) ? memoryStore.get(key) : null;
}

/** @returns {boolean} true if persisted to localStorage, false if memory-only. */
function storageSet(key, value) {
  if (!storageBroken) {
    try {
      globalThis.localStorage.setItem(key, value);
      memoryStore.delete(key);
      return true;
    } catch {
      // Quota exceeded or storage disabled — keep working in memory.
      storageBroken = true;
    }
  }
  memoryStore.set(key, value);
  return false;
}

function storageRemove(key) {
  memoryStore.delete(key);
  try {
    globalThis.localStorage?.removeItem(key);
  } catch {
    /* already broken; memory copy is gone, which is what matters */
  }
}

/* ------------------------------------------------------------------ */
/* Password hashing                                                    */
/* ------------------------------------------------------------------ */

function randomSalt() {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(text) {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Salted, iterated FNV-1a — only for contexts without crypto.subtle. */
function fnv1aHex(text) {
  let out = '';
  for (let round = 0; round < 4; round++) {
    let hash = 0x811c9dc5 ^ round;
    const input = `${round}:${text}`;
    for (let i = 0; i < input.length; i++) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    out += (hash >>> 0).toString(16).padStart(8, '0');
  }
  return out;
}

/** @returns {Promise<{hash: string, algo: 'sha256'|'fnv1a'}>} */
async function hashPassword(password, salt, forceAlgo) {
  const material = `${salt}:${password}`;
  const canSha = Boolean(globalThis.crypto?.subtle?.digest);
  if (canSha && forceAlgo !== 'fnv1a') {
    try {
      return { hash: await sha256Hex(material), algo: 'sha256' };
    } catch {
      if (forceAlgo === 'sha256') throw new Error('SHA-256 unavailable');
      /* fall through to fallback */
    }
  }
  if (forceAlgo === 'sha256') throw new Error('SHA-256 unavailable');
  return { hash: fnv1aHex(material), algo: 'fnv1a' };
}

/** Length-checked constant-work comparison for hex strings. */
function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifyPassword(record, password) {
  try {
    const { hash } = await hashPassword(password, record.salt, record.algo);
    return safeEqual(hash, record.hash);
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* User records                                                        */
/* ------------------------------------------------------------------ */

function loadUsers() {
  try {
    const raw = storageGet(USERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const users = Array.isArray(parsed) ? parsed : parsed?.users;
    if (!Array.isArray(users)) return [];
    return users.filter(
      (u) => u && typeof u.name === 'string' && typeof u.hash === 'string' && typeof u.salt === 'string',
    );
  } catch {
    return [];
  }
}

/** @returns {boolean} persisted to localStorage (false = memory fallback). */
function saveUsers(users) {
  return storageSet(USERS_KEY, JSON.stringify({ version: 1, users }));
}

function findUser(users, name) {
  const wanted = String(name ?? '').trim().toLowerCase();
  return users.find((u) => u.name.toLowerCase() === wanted) || null;
}

function publicUser(record) {
  return { name: record.name, avatarColor: record.avatarColor, createdAt: record.createdAt };
}

function colorForName(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (Math.imul(hash, 31) + name.charCodeAt(i)) | 0;
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

/** @returns {string|null} an error message, or null if the name is valid. */
function validateName(name) {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) return 'Please enter a name.';
  if (trimmed.length > 32) return 'Name must be 32 characters or fewer.';
  if (/[/\\:*?"<>|\u0000-\u001f]/.test(trimmed)) return 'Name contains characters that are not allowed.';
  if (trimmed === '.' || trimmed === '..') return 'That name is not allowed.';
  return null;
}

function validatePassword(password) {
  if (typeof password !== 'string' || password.length === 0) return 'Please enter a password.';
  return null;
}

/* ------------------------------------------------------------------ */
/* Change events                                                       */
/* ------------------------------------------------------------------ */

const listeners = new Set();

function emit(type, name) {
  for (const cb of [...listeners]) {
    try {
      cb({ type, name });
    } catch {
      /* a broken listener must not break auth */
    }
  }
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

export const Auth = {
  /** All accounts, oldest first. Never includes salts/hashes. */
  listUsers() {
    return loadUsers()
      .slice()
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
      .map(publicUser);
  },

  /**
   * Create an account. Does NOT log the new user in — call login() after,
   * so the UI controls the transition (e.g. show the login screen first).
   */
  async createUser(name, password) {
    const displayName = String(name ?? '').trim();
    const nameError = validateName(displayName);
    if (nameError) return { ok: false, error: nameError };
    const passwordError = validatePassword(password);
    if (passwordError) return { ok: false, error: passwordError };

    const users = loadUsers();
    if (findUser(users, displayName)) {
      return { ok: false, error: 'That name is already taken.' };
    }

    const salt = randomSalt();
    const { hash, algo } = await hashPassword(password, salt);
    const record = {
      name: displayName,
      avatarColor: colorForName(displayName.toLowerCase()),
      createdAt: Date.now(),
      salt,
      hash,
      algo,
    };
    users.push(record);
    const persisted = saveUsers(users);
    emit('create', record.name);
    return { ok: true, user: publicUser(record), persisted };
  },

  /** Verify credentials and start a persistent session. */
  async login(name, password) {
    const users = loadUsers();
    const record = findUser(users, name);
    // Same message either way — don't reveal whether the account exists.
    if (!record || !(await verifyPassword(record, String(password ?? '')))) {
      return { ok: false, error: 'Incorrect name or password.' };
    }
    storageSet(SESSION_KEY, JSON.stringify({ name: record.name, loggedInAt: Date.now() }));
    emit('login', record.name);
    return { ok: true, user: publicUser(record) };
  },

  /** End the session. The account and its files are untouched. */
  logout() {
    const name = Auth.currentUser();
    storageRemove(SESSION_KEY);
    if (name) emit('logout', name);
    return { ok: true };
  },

  /** Alias for logout(), for callers that think in session terms. */
  clearSession() {
    return Auth.logout();
  },

  /** Logged-in username (display casing), or null. Survives reload. */
  currentUser() {
    try {
      const raw = storageGet(SESSION_KEY);
      if (!raw) return null;
      const session = JSON.parse(raw);
      if (!session?.name) return null;
      const record = findUser(loadUsers(), session.name);
      if (!record) {
        storageRemove(SESSION_KEY); // stale session for a deleted account
        return null;
      }
      return record.name;
    } catch {
      return null;
    }
  },

  /** Like currentUser(), but with avatar color / creation date. */
  currentUserInfo() {
    const name = Auth.currentUser();
    if (!name) return null;
    const record = findUser(loadUsers(), name);
    return record ? publicUser(record) : null;
  },

  /**
   * Delete an account (password required). Also deletes the user's
   * filesystem blob and clears the session if they were logged in.
   */
  async deleteUser(name, password) {
    const users = loadUsers();
    const record = findUser(users, name);
    if (!record || !(await verifyPassword(record, String(password ?? '')))) {
      return { ok: false, error: 'Incorrect name or password.' };
    }
    saveUsers(users.filter((u) => u !== record));
    storageRemove(`tidalOS.fs.${record.name}.v1`);
    if (Auth.currentUser() === null) storageRemove(SESSION_KEY);
    emit('delete', record.name);
    return { ok: true };
  },

  /**
   * Rename an account (password required). Migrates the filesystem blob
   * and the live session to the new name.
   */
  async renameUser(oldName, newName, password) {
    const displayName = String(newName ?? '').trim();
    const nameError = validateName(displayName);
    if (nameError) return { ok: false, error: nameError };

    const users = loadUsers();
    const record = findUser(users, oldName);
    if (!record || !(await verifyPassword(record, String(password ?? '')))) {
      return { ok: false, error: 'Incorrect name or password.' };
    }
    const clash = findUser(users, displayName);
    if (clash && clash !== record) return { ok: false, error: 'That name is already taken.' };

    const previousName = record.name;
    record.name = displayName;
    saveUsers(users);

    const fsBlob = storageGet(`tidalOS.fs.${previousName}.v1`);
    if (fsBlob !== null) {
      storageSet(`tidalOS.fs.${displayName}.v1`, fsBlob);
      if (displayName !== previousName) storageRemove(`tidalOS.fs.${previousName}.v1`);
    }
    const rawSession = storageGet(SESSION_KEY);
    if (rawSession) {
      try {
        const session = JSON.parse(rawSession);
        if (session?.name?.toLowerCase() === previousName.toLowerCase()) {
          storageSet(SESSION_KEY, JSON.stringify({ ...session, name: displayName }));
        }
      } catch { /* ignore malformed session */ }
    }
    emit('rename', displayName);
    return { ok: true, user: publicUser(record) };
  },

  /** Change a password (current password required). */
  async changePassword(name, oldPassword, newPassword) {
    const passwordError = validatePassword(newPassword);
    if (passwordError) return { ok: false, error: passwordError };
    const users = loadUsers();
    const record = findUser(users, name);
    if (!record || !(await verifyPassword(record, String(oldPassword ?? '')))) {
      return { ok: false, error: 'Incorrect name or password.' };
    }
    record.salt = randomSalt();
    const { hash, algo } = await hashPassword(newPassword, record.salt);
    record.hash = hash;
    record.algo = algo;
    saveUsers(users);
    return { ok: true };
  },

  /** Subscribe to auth events. Returns an unsubscribe function. */
  onChange(cb) {
    if (typeof cb === 'function') listeners.add(cb);
    return () => listeners.delete(cb);
  },
};

export default Auth;
