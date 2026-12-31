// TidalOS — tiny reactive store + persistence helpers. Plain ES module, no build step.

const PREFIX = 'tidalOS.';

/** Load JSON from localStorage. Returns fallback on missing/corrupt/unavailable. */
export function loadJSON(key, fallback = null) {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (raw == null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * Save JSON to localStorage. Returns true on success, false on failure
 * (quota exceeded, serialization error, storage unavailable).
 * On quota errors, makes one best-effort attempt to free space by
 * removing stale tidalOS keys that look like caches, then retries once.
 */
export function saveJSON(key, value) {
  let raw;
  try {
    raw = JSON.stringify(value);
  } catch {
    return false;
  }
  try {
    globalThis.localStorage?.setItem(key, raw);
    return !!globalThis.localStorage;
  } catch (err) {
    const quota = err && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err.code === 22 || err.code === 1014);
    if (!quota) return false;
    // Best-effort cleanup: drop our own cache/tmp keys (never the target key).
    try {
      const ls = globalThis.localStorage;
      const doomed = [];
      for (let i = 0; i < ls.length; i++) {
        const k = ls.key(i);
        if (k && k !== key && k.startsWith(PREFIX) && /(cache|tmp|temp)/i.test(k)) doomed.push(k);
      }
      doomed.forEach((k) => ls.removeItem(k));
      ls.setItem(key, raw);
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Create a tiny reactive store.
 * @param {object} initial initial state object
 * @param {string} [persistKey] if given, state is loaded from / saved to
 *   localStorage under this key (merged over `initial` on load).
 * @returns {{get:Function, set:Function, subscribe:Function}}
 *   get() -> shallow copy of state; get(key) -> single value
 *   set(partial) or set(state => partial) — shallow merge, notifies subscribers
 *   subscribe(cb) -> unsubscribe fn; cb(state, changedKeys)
 */
export function createStore(initial = {}, persistKey = null) {
  let state = { ...initial };
  if (persistKey) {
    const saved = loadJSON(persistKey, null);
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      state = { ...state, ...saved };
    }
  }
  const subs = new Set();
  const persist = debounce(() => { if (persistKey) saveJSON(persistKey, state); }, 150);

  return {
    get(key) {
      return key === undefined ? { ...state } : state[key];
    },
    set(partialOrFn) {
      const partial = typeof partialOrFn === 'function' ? partialOrFn({ ...state }) : partialOrFn;
      if (!partial || typeof partial !== 'object') return { ...state };
      const changed = Object.keys(partial).filter((k) => !Object.is(state[k], partial[k]));
      if (!changed.length) return { ...state };
      state = { ...state, ...partial };
      persist();
      const snapshot = { ...state };
      for (const cb of [...subs]) {
        try { cb(snapshot, changed); } catch (e) { console.error('[store] subscriber error', e); }
      }
      return snapshot;
    },
    subscribe(cb) {
      if (typeof cb !== 'function') return () => {};
      subs.add(cb);
      return () => subs.delete(cb);
    },
  };
}

let uidCounter = 0;
/** Short unique id, e.g. uid('win') -> 'win_lx3k9a2f_1' */
export function uid(prefix = 'id') {
  uidCounter = (uidCounter + 1) % 0xffffff;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}${rand}_${uidCounter.toString(36)}`;
}

/** Trailing-edge debounce. Returned fn has .cancel() and .flush(). */
export function debounce(fn, ms = 200) {
  let timer = null;
  let lastArgs = null;
  const wrapped = (...args) => {
    lastArgs = args;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; const a = lastArgs; lastArgs = null; fn(...a); }, ms);
  };
  wrapped.cancel = () => { clearTimeout(timer); timer = null; lastArgs = null; };
  wrapped.flush = () => {
    if (timer == null) return;
    clearTimeout(timer); timer = null;
    const a = lastArgs; lastArgs = null;
    fn(...a);
  };
  return wrapped;
}

/** Human-readable byte size: 0 B, 512 B, 1.5 KB, 3.2 MB, ... */
export function formatBytes(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num < 0) return '0 B';
  if (num < 1024) return `${Math.round(num)} B`;
  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let v = num / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  const text = v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2);
  return `${text.replace(/\.?0+$/, '')} ${units[i]}`;
}

/**
 * Friendly date/time for a timestamp (ms since epoch, Date, or date string).
 * Same day -> "2:34 PM"; yesterday -> "Yesterday 2:34 PM";
 * same year -> "Dec 30, 2:34 PM"; older -> "Dec 30, 2025".
 */
export function formatDate(ts) {
  const d = ts instanceof Date ? ts : new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return time;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday ${time}`;
  const opts = d.getFullYear() === now.getFullYear()
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' };
  const date = d.toLocaleDateString([], opts);
  return d.getFullYear() === now.getFullYear() ? `${date}, ${time}` : date;
}
