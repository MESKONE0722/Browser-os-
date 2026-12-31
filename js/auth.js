/* ============================================================================
 * SolsticeOS — js/auth.js  (Backend 1)
 * ----------------------------------------------------------------------------
 * Accounts + session for a local, single-browser OS.
 *
 * Contract (PLAN.md §2 + §8 addendum — binding):
 *   Every method returns a Promise and NEVER throws / rejects. Failures come
 *   back as { ok:false, error:"<human-readable message>" }.
 *
 *   Sol.Auth.listUsers()            -> { ok:true, users:[user, ...] }
 *   Sol.Auth.createUser(name, pass) -> { ok:true, user }   (does NOT log in)
 *   Sol.Auth.login(name, pass)      -> { ok:true, user }
 *   Sol.Auth.logout()               -> { ok:true, user }   (who was logged
 *                                      out, or null; idempotent)
 *   Sol.Auth.currentUser()          -> { ok:true, user }   (user may be null)
 *   Sol.Auth.deleteUser(name, pass) -> { ok:true, user }   (the deleted user)
 *
 *   user = { name:"DisplayCase", guest:false, created:<ms epoch> }
 *   The built-in guest is { name:"guest", guest:true, created:null } and is
 *   always present in listUsers() (first entry) so the login screen can
 *   render it or filter on `guest` and draw its own button.
 *
 * Rules:
 *   - Username: 2–24 chars, [A-Za-z0-9 _-], at least one letter/digit,
 *     surrounding whitespace trimmed. Unique case-insensitively; the case
 *     typed at creation is kept for display and returned by login even if
 *     the user signs in with different casing (so per-user storage keys,
 *     derived from the lower-cased name, never split by casing).
 *   - Password: 4–128 chars, never trimmed (spaces are significant).
 *     Guest is exempt: login("guest", "") works, any password is refused.
 *   - "guest" (any casing) is reserved: it cannot be created or deleted.
 *   - Login/delete failures are deliberately generic ("Incorrect username
 *     or password.") so the API does not reveal which usernames exist.
 *   - createUser does not start a session; call login() next (the shell
 *     already holds the password the user just typed).
 *   - deleteUser also removes solstice:fs:<lower> and
 *     solstice:settings:<lower>, and clears the session if it belonged to
 *     the deleted user, so a re-created same-name account starts clean.
 *
 * Storage (all values JSON, wrapped { v:1, data }):
 *   solstice:auth     data = { users:[{ name, salt, hash, algo,
 *                                        created, lastLogin }] }
 *                     Guest is synthesized, never stored.
 *   solstice:session  data = { name, loginAt } | null   (survives reload)
 *   Corrupt / wrong-shape JSON is backed up verbatim to "<key>:corrupt"
 *   and the key is reseeded; reads never crash the shell. If localStorage
 *   itself is unavailable (blocked cookies, some file:// setups) an
 *   in-memory store keeps the OS usable for the life of the page.
 *
 * Password storage / threat model — read this before trusting it:
 *   Passwords are never stored in plaintext. Each account gets a random
 *   128-bit salt; the stored hash is SHA-256(salt + ":" + password) via
 *   crypto.subtle. Where subtle is unavailable (file://, non-secure
 *   contexts) a synchronous, iterated FNV-1a fallback is used instead and
 *   the record is tagged algo:"fnv1a"; it is transparently upgraded to
 *   SHA-256 on the next successful login in a secure context. The FNV
 *   path is obfuscation-grade only, and even salted SHA-256 is not a
 *   password KDF. This is a local toy OS: anyone with devtools access to
 *   this browser profile can read/edit localStorage and bypass login
 *   entirely. Accounts here separate desktops, they do not secure them.
 *
 * Load behaviour: classic script, no DOM / storage / crypto access at load
 * time — it only attaches Sol.Auth to the bootstrap namespace.
 * ==========================================================================*/
(function () {
  'use strict';

  var root = (typeof window !== 'undefined') ? window : globalThis;
  var Sol = root.Sol || (root.Sol = {});

  /* ------------------------------------------------------------ constants */

  var AUTH_KEY = 'solstice:auth';
  var SESSION_KEY = 'solstice:session';
  var GUEST_NAME = 'guest';

  var USERNAME_RE = /^[A-Za-z0-9 _-]{2,24}$/;
  var HAS_ALNUM_RE = /[A-Za-z0-9]/;
  var MIN_PASSWORD = 4;
  var MAX_PASSWORD = 128;
  var FNV_ROUNDS = 1000; // stretching for the fallback path only

  var ERR_CREDENTIALS = 'Incorrect username or password.';
  var ERR_STORAGE_FULL = 'Storage is full, so that could not be saved. ' +
    'Delete some files or accounts and try again.';
  var ERR_UNEXPECTED = 'Something went wrong with accounts. Please try again.';

  /* ------------------------------------------------- storage (lazy, safe) */
  // Nothing touches localStorage until the first Auth call.

  var memoryStore = Object.create(null); // fallback when localStorage throws
  var storageBroken = false;             // localStorage present but unusable

  function ls() {
    try { return root.localStorage || null; } catch (e) { return null; }
  }

  function isQuotaError(e) {
    return !!e && (e.name === 'QuotaExceededError' ||
                   e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
                   e.code === 22 || e.code === 1014);
  }

  function readRaw(key) {
    if (!storageBroken) {
      var store = ls();
      if (store) {
        try { return store.getItem(key); }
        catch (e) { storageBroken = true; }
      } else {
        storageBroken = true;
      }
    }
    return Object.prototype.hasOwnProperty.call(memoryStore, key)
      ? memoryStore[key] : null;
  }

  // Returns true when the value is durably (or, in fallback mode, at least
  // for this page) stored. False only on quota exhaustion.
  function writeRaw(key, value) {
    if (!storageBroken) {
      var store = ls();
      if (store) {
        try { store.setItem(key, value); return true; }
        catch (e) {
          if (isQuotaError(e)) return false;
          storageBroken = true; // fall through to memory
        }
      } else {
        storageBroken = true;
      }
    }
    memoryStore[key] = value;
    return true;
  }

  function removeRaw(key) {
    delete memoryStore[key];
    if (!storageBroken) {
      var store = ls();
      if (store) {
        try { store.removeItem(key); }
        catch (e) { storageBroken = true; }
      }
    }
  }

  /* ------------------------------------------------------- wrapped values */
  // Every key holds { v:1, data }. `validate(data)` decides whether the
  // payload is usable; anything else is backed up to "<key>:corrupt"
  // verbatim and reseeded with `seed()` — never thrown into the UI.

  function readWrapped(key, validate, seed) {
    var raw = readRaw(key);
    if (raw === null || raw === undefined) return seed();
    var parsed = null;
    try { parsed = JSON.parse(raw); } catch (e) { parsed = null; }
    if (parsed && parsed.v === 1 && validate(parsed.data)) return parsed.data;
    writeRaw(key + ':corrupt', String(raw)); // best effort; may itself fail
    var fresh = seed();
    writeWrapped(key, fresh);
    return fresh;
  }

  function writeWrapped(key, data) {
    return writeRaw(key, JSON.stringify({ v: 1, data: data }));
  }

  /* ------------------------------------------------------------ user db */

  function isValidRecord(r) {
    return !!r && typeof r === 'object' &&
      typeof r.name === 'string' && USERNAME_RE.test(r.name) &&
      r.name.toLowerCase() !== GUEST_NAME &&
      typeof r.salt === 'string' && r.salt.length > 0 &&
      typeof r.hash === 'string' && r.hash.length > 0 &&
      (r.algo === 'sha256' || r.algo === 'fnv1a');
  }

  function emptyDb() { return { users: [] }; }

  function loadDb() {
    var db = readWrapped(AUTH_KEY, function (data) {
      return !!data && typeof data === 'object' && Array.isArray(data.users);
    }, emptyDb);
    // Drop individually damaged / duplicate records rather than nuking
    // every account because one entry went bad.
    var seen = Object.create(null);
    db.users = db.users.filter(function (r) {
      if (!isValidRecord(r)) return false;
      var lower = r.name.toLowerCase();
      if (seen[lower]) return false;
      seen[lower] = true;
      return true;
    });
    return db;
  }

  function saveDb(db) { return writeWrapped(AUTH_KEY, db); }

  function findRecord(db, lower) {
    for (var i = 0; i < db.users.length; i++) {
      if (db.users[i].name.toLowerCase() === lower) return db.users[i];
    }
    return null;
  }

  function publicUser(record) {
    return {
      name: record.name,
      guest: false,
      created: (typeof record.created === 'number') ? record.created : null
    };
  }

  function guestUser() {
    return { name: GUEST_NAME, guest: true, created: null };
  }

  /* -------------------------------------------------------------- session */
  // Session persists across reload via solstice:session. If that write
  // fails (quota), an in-memory mirror keeps currentUser() honest for the
  // life of the page instead of bouncing the user back to the login screen.

  var memorySession = null;      // { name, loginAt } when persistence failed
  var sessionPersisted = true;

  function loadSession() {
    var data = readWrapped(SESSION_KEY, function (d) {
      return d === null ||
        (!!d && typeof d === 'object' && typeof d.name === 'string' &&
         d.name.length > 0);
    }, function () { return null; });
    if (data) return data;
    if (!sessionPersisted && memorySession) return memorySession;
    return null;
  }

  function saveSession(name) {
    var data = { name: name, loginAt: Date.now() };
    sessionPersisted = writeWrapped(SESSION_KEY, data);
    memorySession = sessionPersisted ? null : data;
  }

  function clearSession() {
    memorySession = null;
    sessionPersisted = true;
    removeRaw(SESSION_KEY);
  }

  // Resolve the stored session to a public user, self-healing if the
  // account it points at no longer exists.
  function sessionUser() {
    var session = loadSession();
    if (!session) return null;
    var lower = session.name.toLowerCase();
    if (lower === GUEST_NAME) return guestUser();
    var record = findRecord(loadDb(), lower);
    if (!record) { clearSession(); return null; }
    return publicUser(record);
  }

  /* --------------------------------------------------------------- crypto */

  function subtle() {
    try {
      var c = root.crypto;
      return (c && c.subtle && typeof c.subtle.digest === 'function')
        ? c.subtle : null;
    } catch (e) { return null; }
  }

  function randomSalt() {
    var bytes = new Uint8Array(16);
    var c = null;
    try { c = root.crypto; } catch (e) { c = null; }
    if (c && typeof c.getRandomValues === 'function') {
      c.getRandomValues(bytes);
    } else {
      for (var i = 0; i < bytes.length; i++) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    var hex = '';
    for (var j = 0; j < bytes.length; j++) {
      hex += ('0' + bytes[j].toString(16)).slice(-2);
    }
    return hex;
  }

  function utf8(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    var encoded = unescape(encodeURIComponent(str)); // legacy fallback
    var bytes = new Uint8Array(encoded.length);
    for (var i = 0; i < encoded.length; i++) bytes[i] = encoded.charCodeAt(i);
    return bytes;
  }

  function toHex(buffer) {
    var bytes = new Uint8Array(buffer);
    var hex = '';
    for (var i = 0; i < bytes.length; i++) {
      hex += ('0' + bytes[i].toString(16)).slice(-2);
    }
    return hex;
  }

  // Synchronous FNV-1a (64-bit where BigInt exists, else 32-bit), salted
  // and iterated. Fallback for contexts without crypto.subtle only —
  // obfuscation-grade, not password security (see header).
  function fnv1a(salt, password) {
    var bytes = utf8(salt + ':' + password);
    var round, i;
    if (typeof BigInt !== 'undefined') {
      var hash = BigInt('0xcbf29ce484222325');
      var prime = BigInt('0x100000001b3');
      var mask = BigInt('0xffffffffffffffff');
      for (round = 0; round < FNV_ROUNDS; round++) {
        for (i = 0; i < bytes.length; i++) {
          hash ^= BigInt(bytes[i]);
          hash = (hash * prime) & mask;
        }
        hash ^= BigInt(round & 0xff);
        hash = (hash * prime) & mask;
      }
      var hex64 = hash.toString(16);
      while (hex64.length < 16) hex64 = '0' + hex64;
      return hex64;
    }
    var h = 0x811c9dc5;
    for (round = 0; round < FNV_ROUNDS; round++) {
      for (i = 0; i < bytes.length; i++) {
        h ^= bytes[i];
        h = Math.imul(h, 0x01000193);
      }
      h ^= round & 0xff;
      h = Math.imul(h, 0x01000193);
    }
    var hex32 = (h >>> 0).toString(16);
    while (hex32.length < 8) hex32 = '0' + hex32;
    return hex32;
  }

  // Hash with the strongest algorithm this context offers.
  // -> Promise<{ algo, hash }>
  function hashPassword(salt, password) {
    var sub = subtle();
    if (!sub) {
      return Promise.resolve({ algo: 'fnv1a', hash: fnv1a(salt, password) });
    }
    return sub.digest('SHA-256', utf8(salt + ':' + password)).then(
      function (digest) { return { algo: 'sha256', hash: toHex(digest) }; },
      function () { // subtle present but refused: degrade, don't dead-end
        return { algo: 'fnv1a', hash: fnv1a(salt, password) };
      }
    );
  }

  function hashesEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
      return false;
    }
    var diff = 0;
    for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }

  // Verify against a stored record using ITS algorithm, so accounts made
  // on file:// still sign in over https and vice versa (where possible).
  // -> Promise<true|false|null>  null = cannot verify in this context
  //    (record is SHA-256 but crypto.subtle is unavailable here).
  function verifyPassword(record, password) {
    if (record.algo === 'fnv1a') {
      return Promise.resolve(
        hashesEqual(fnv1a(record.salt, password), record.hash));
    }
    var sub = subtle();
    if (!sub) return Promise.resolve(null);
    return sub.digest('SHA-256', utf8(record.salt + ':' + password)).then(
      function (digest) { return hashesEqual(toHex(digest), record.hash); },
      function () { return null; }
    );
  }

  /* ----------------------------------------------------------- validation */

  function normalizeName(name) {
    return (typeof name === 'string') ? name.trim() : '';
  }

  // Returns an error string, or null when the name is acceptable.
  function usernameError(name) {
    if (name.length < 2) return 'Username must be at least 2 characters.';
    if (name.length > 24) return 'Username must be 24 characters or fewer.';
    if (!USERNAME_RE.test(name) || !HAS_ALNUM_RE.test(name)) {
      return 'Username can only use letters, numbers, spaces, ' +
             'underscores and hyphens.';
    }
    return null;
  }

  function passwordError(password) {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
      return 'Password must be at least ' + MIN_PASSWORD + ' characters.';
    }
    if (password.length > MAX_PASSWORD) {
      return 'Password must be ' + MAX_PASSWORD + ' characters or fewer.';
    }
    return null;
  }

  function fail(error) { return { ok: false, error: error }; }

  /* ------------------------------------------------------------ public API */

  function listUsers() {
    try {
      var users = [guestUser()];
      loadDb().users.forEach(function (r) { users.push(publicUser(r)); });
      return Promise.resolve({ ok: true, users: users });
    } catch (e) {
      return Promise.resolve(fail(ERR_UNEXPECTED));
    }
  }

  function createUser(name, password) {
    var display = normalizeName(name);
    var nameErr = usernameError(display);
    if (nameErr) return Promise.resolve(fail(nameErr));
    var passErr = passwordError(password);
    if (passErr) return Promise.resolve(fail(passErr));

    var lower = display.toLowerCase();
    if (lower === GUEST_NAME) {
      return Promise.resolve(fail(
        '"guest" is reserved — pick a different username.'));
    }
    if (findRecord(loadDb(), lower)) {
      return Promise.resolve(fail('That username is already taken.'));
    }

    var salt = randomSalt();
    return hashPassword(salt, password).then(function (hashed) {
      // Re-read before writing: another tab (or a double-submit) may have
      // claimed the name while hashing was in flight.
      var db = loadDb();
      if (findRecord(db, lower)) return fail('That username is already taken.');
      var record = {
        name: display,
        salt: salt,
        hash: hashed.hash,
        algo: hashed.algo,
        created: Date.now(),
        lastLogin: null
      };
      db.users.push(record);
      if (!saveDb(db)) return fail(ERR_STORAGE_FULL);
      return { ok: true, user: publicUser(record) };
    }).catch(function () { return fail(ERR_UNEXPECTED); });
  }

  function login(name, password) {
    var display = normalizeName(name);
    var lower = display.toLowerCase();
    var pass = (typeof password === 'string') ? password : '';

    if (lower === GUEST_NAME) {
      if (pass !== '') {
        return Promise.resolve(fail(
          'Guest has no password — leave the password blank.'));
      }
      saveSession(GUEST_NAME);
      return Promise.resolve({ ok: true, user: guestUser() });
    }
    if (!display || pass === '') {
      return Promise.resolve(fail(ERR_CREDENTIALS));
    }

    var record = findRecord(loadDb(), lower);
    if (!record) return Promise.resolve(fail(ERR_CREDENTIALS));

    return verifyPassword(record, pass).then(function (verified) {
      if (verified === null) {
        return fail('This browser context cannot verify that account\'s ' +
                    'password. Open SolsticeOS over https or localhost.');
      }
      if (!verified) return fail(ERR_CREDENTIALS);

      // Book-keeping + opportunistic FNV -> SHA-256 upgrade. Best effort:
      // a failed write here must never block a correct sign-in.
      var needsUpgrade = record.algo === 'fnv1a' && !!subtle();
      var finish = function () {
        saveSession(record.name);
        return { ok: true, user: publicUser(record) };
      };
      var touch = function (upgrade) {
        var db = loadDb();
        var fresh = findRecord(db, lower);
        if (fresh) {
          fresh.lastLogin = Date.now();
          if (upgrade) {
            fresh.salt = upgrade.salt;
            fresh.hash = upgrade.hash;
            fresh.algo = upgrade.algo;
          }
          saveDb(db);
        }
        return finish();
      };
      if (!needsUpgrade) return touch(null);
      var newSalt = randomSalt();
      return hashPassword(newSalt, pass).then(function (hashed) {
        return touch(hashed.algo === 'sha256'
          ? { salt: newSalt, hash: hashed.hash, algo: hashed.algo }
          : null);
      }, function () { return touch(null); });
    }).catch(function () { return fail(ERR_UNEXPECTED); });
  }

  function logout() {
    try {
      var user = sessionUser();
      clearSession();
      return Promise.resolve({ ok: true, user: user });
    } catch (e) {
      try { clearSession(); } catch (ignored) { /* never throw */ }
      return Promise.resolve({ ok: true, user: null });
    }
  }

  function currentUser() {
    try {
      return Promise.resolve({ ok: true, user: sessionUser() });
    } catch (e) {
      return Promise.resolve(fail(ERR_UNEXPECTED));
    }
  }

  function deleteUser(name, password) {
    var display = normalizeName(name);
    var lower = display.toLowerCase();
    var pass = (typeof password === 'string') ? password : '';

    if (lower === GUEST_NAME) {
      return Promise.resolve(fail('The guest account cannot be deleted.'));
    }
    var record = findRecord(loadDb(), lower);
    if (!record || pass === '') {
      return Promise.resolve(fail(ERR_CREDENTIALS));
    }

    return verifyPassword(record, pass).then(function (verified) {
      if (verified === null) {
        return fail('This browser context cannot verify that account\'s ' +
                    'password. Open SolsticeOS over https or localhost.');
      }
      if (!verified) return fail(ERR_CREDENTIALS);

      // Re-read, then remove the credential first: if that save fails we
      // abort with the account (and its data) still intact.
      var db = loadDb();
      var fresh = findRecord(db, lower);
      if (!fresh) return fail(ERR_CREDENTIALS);
      var deleted = publicUser(fresh);
      db.users = db.users.filter(function (r) {
        return r.name.toLowerCase() !== lower;
      });
      if (!saveDb(db)) return fail(ERR_STORAGE_FULL);

      // Cascade: the user's files and settings (pins live in settings),
      // so a future same-name account inherits nothing.
      removeRaw('solstice:fs:' + lower);
      removeRaw('solstice:settings:' + lower);

      var session = loadSession();
      if (session && session.name.toLowerCase() === lower) clearSession();

      return { ok: true, user: deleted };
    }).catch(function () { return fail(ERR_UNEXPECTED); });
  }

  Sol.Auth = {
    listUsers: listUsers,
    createUser: createUser,
    login: login,
    logout: logout,
    currentUser: currentUser,
    deleteUser: deleteUser,
    GUEST_NAME: GUEST_NAME
  };
})();
