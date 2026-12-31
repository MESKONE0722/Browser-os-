// TidalOS — per-user settings, persisted to localStorage.
// Key: tidalOS.settings.<username>.v1   Plain ES module, no build step.
import { loadJSON, saveJSON, debounce } from './store.js';

/**
 * Wallpaper scenes. `css` is a complete `background` value:
 * layered radial light + linear depth, ready for
 *   el.style.background = wallpaper.css;
 * (pair with background-size: cover / background-attachment: fixed if wanted).
 */
export const WALLPAPERS = [
  {
    id: 'lagoon',
    name: 'Lagoon',
    // Deep teal water, sun glitter from upper right, dark floor below.
    css: [
      'radial-gradient(ellipse 90% 55% at 78% -10%, rgba(125, 240, 216, 0.55) 0%, rgba(45, 190, 175, 0.22) 38%, rgba(0, 0, 0, 0) 68%)',
      'radial-gradient(ellipse 60% 45% at 12% 88%, rgba(16, 120, 130, 0.50) 0%, rgba(0, 0, 0, 0) 70%)',
      'radial-gradient(ellipse 42% 30% at 55% 62%, rgba(94, 234, 212, 0.16) 0%, rgba(0, 0, 0, 0) 72%)',
      'linear-gradient(168deg, #0b5563 0%, #083f4d 30%, #062e3a 58%, #041e28 82%, #03161e 100%)',
    ].join(', '),
  },
  {
    id: 'dusk',
    name: 'Dusk',
    // Warm amber horizon sinking into burnt sienna and deep brown-black.
    css: [
      'radial-gradient(ellipse 85% 52% at 50% 108%, rgba(255, 176, 84, 0.85) 0%, rgba(240, 116, 52, 0.42) 34%, rgba(0, 0, 0, 0) 68%)',
      'radial-gradient(ellipse 46% 30% at 50% 96%, rgba(255, 214, 140, 0.75) 0%, rgba(0, 0, 0, 0) 70%)',
      'radial-gradient(ellipse 70% 40% at 88% 6%, rgba(120, 53, 36, 0.45) 0%, rgba(0, 0, 0, 0) 70%)',
      'linear-gradient(180deg, #1c1210 0%, #331a14 34%, #5c2a1a 62%, #8a4423 84%, #b4652f 100%)',
    ].join(', '),
  },
  {
    id: 'forest',
    name: 'Forest',
    // Canopy light shafts over deep green, mossy floor glow.
    css: [
      'radial-gradient(ellipse 65% 48% at 24% -8%, rgba(190, 242, 160, 0.42) 0%, rgba(101, 190, 110, 0.18) 42%, rgba(0, 0, 0, 0) 70%)',
      'radial-gradient(ellipse 55% 40% at 86% 96%, rgba(74, 160, 90, 0.38) 0%, rgba(0, 0, 0, 0) 70%)',
      'radial-gradient(ellipse 38% 28% at 68% 38%, rgba(220, 252, 190, 0.12) 0%, rgba(0, 0, 0, 0) 72%)',
      'linear-gradient(165deg, #173d26 0%, #102e1e 36%, #0a2116 64%, #06160e 100%)',
    ].join(', '),
  },
  {
    id: 'sand',
    name: 'Sand',
    // Warm cream daylight, soft dune shadows — the light scene.
    css: [
      'radial-gradient(ellipse 90% 60% at 82% -12%, rgba(255, 252, 238, 0.95) 0%, rgba(250, 230, 190, 0.45) 44%, rgba(0, 0, 0, 0) 72%)',
      'radial-gradient(ellipse 75% 52% at 6% 108%, rgba(214, 164, 106, 0.55) 0%, rgba(0, 0, 0, 0) 70%)',
      'radial-gradient(ellipse 50% 34% at 58% 74%, rgba(238, 205, 155, 0.45) 0%, rgba(0, 0, 0, 0) 72%)',
      'linear-gradient(172deg, #f7ecd4 0%, #f0dcb8 38%, #e4c793 72%, #d3ab72 100%)',
    ].join(', '),
  },
  {
    id: 'midnight',
    name: 'Midnight',
    // Near-black blue, faint moon glow, cold depth at the edges.
    css: [
      'radial-gradient(ellipse 52% 38% at 84% 4%, rgba(186, 214, 245, 0.34) 0%, rgba(110, 150, 200, 0.12) 42%, rgba(0, 0, 0, 0) 70%)',
      'radial-gradient(ellipse 70% 50% at 10% 102%, rgba(24, 52, 92, 0.55) 0%, rgba(0, 0, 0, 0) 72%)',
      'radial-gradient(ellipse 40% 28% at 44% 52%, rgba(90, 130, 180, 0.10) 0%, rgba(0, 0, 0, 0) 72%)',
      'linear-gradient(180deg, #0a1424 0%, #070f1c 42%, #04090f 78%, #02050a 100%)',
    ].join(', '),
  },
];

export function getWallpaper(id) {
  return WALLPAPERS.find((w) => w.id === id) || WALLPAPERS[0];
}

const AVATAR_PALETTE = ['#0e7c86', '#b4652f', '#2e7d4f', '#a03d3d', '#8a6d1f', '#38618c', '#6b7c2e', '#96502e'];

function avatarColorFor(username) {
  let h = 0;
  for (const ch of String(username || 'guest')) h = ((h << 5) - h + ch.charCodeAt(0)) | 0;
  return AVATAR_PALETTE[Math.abs(h) % AVATAR_PALETTE.length];
}

export const DEFAULTS = Object.freeze({
  wallpaper: 'lagoon',      // lagoon | dusk | forest | sand | midnight
  accent: '#0e7c86',        // teal
  theme: 'dark',            // 'dark' | 'light'
  clock24: false,
  dockSize: 'medium',       // 'small' | 'medium' | 'large'
  reduceMotion: false,
  soundOn: true,
  musicVolume: 0.7,
  displayName: '',          // filled from username on init
  avatarColor: '#0e7c86',   // derived from username on init if unset
});

const VALID = {
  wallpaper: (v) => WALLPAPERS.some((w) => w.id === v),
  theme: (v) => v === 'dark' || v === 'light',
  dockSize: (v) => v === 'small' || v === 'medium' || v === 'large',
  accent: (v) => typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v.trim()),
  avatarColor: (v) => typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v.trim()),
  clock24: (v) => typeof v === 'boolean',
  reduceMotion: (v) => typeof v === 'boolean',
  soundOn: (v) => typeof v === 'boolean',
  musicVolume: (v) => typeof v === 'number' && v >= 0 && v <= 1,
  displayName: (v) => typeof v === 'string',
};

let username = 'guest';
let state = { ...DEFAULTS };
const listeners = new Set();

const storageKey = () => `tidalOS.settings.${encodeURIComponent(username)}.v1`;
const persist = debounce(() => saveJSON(storageKey(), state), 120);

function sanitize(input, base) {
  const out = { ...base };
  if (input && typeof input === 'object') {
    for (const [k, v] of Object.entries(input)) {
      if (k in DEFAULTS && (!VALID[k] || VALID[k](v))) out[k] = v;
    }
  }
  return out;
}

function notify(key, value) {
  const snapshot = { ...state, username };
  for (const cb of [...listeners]) {
    try { cb(key, value, snapshot); } catch (e) { console.error('[settings] listener error', e); }
  }
}

/** Reflect settings onto <html> for CSS: data-theme, data-reduce-motion,
 *  --tidal-accent, --tidal-wallpaper. No-op outside a browser. */
function apply() {
  try {
    const root = globalThis.document?.documentElement;
    if (!root) return;
    root.dataset.theme = state.theme;
    root.dataset.reduceMotion = String(state.reduceMotion);
    root.dataset.dockSize = state.dockSize;
    root.style.setProperty('--tidal-accent', state.accent);
    root.style.setProperty('--tidal-wallpaper', getWallpaper(state.wallpaper).css);
  } catch { /* non-browser environment */ }
}

export const Settings = {
  /** Load (or create) settings for a user. Returns all settings. */
  init(name) {
    username = String(name || 'guest').trim() || 'guest';
    const base = { ...DEFAULTS, displayName: username, avatarColor: avatarColorFor(username) };
    state = sanitize(loadJSON(storageKey(), null), base);
    if (!state.displayName) state.displayName = username;
    apply();
    notify('init', { ...state, username });
    return this.all();
  },

  /** get(key, defaultValue) — defaultValue used only if key is unset. */
  get(key, defaultValue) {
    if (key === 'username') return username;
    return state[key] !== undefined ? state[key] : defaultValue;
  },

  /** Set one setting; validates known keys, persists, notifies.
   *  Returns the stored value, or undefined if the value was rejected. */
  set(key, value) {
    if (key === 'username') return undefined; // switch users via init()
    if (key in VALID && !VALID[key](value)) return undefined;
    if (Object.is(state[key], value)) return value;
    state = { ...state, [key]: value };
    persist();
    apply();
    notify(key, value);
    return value;
  },

  /** Snapshot of all settings, including username. */
  all() {
    return { ...state, username };
  },

  /** onChange(cb) -> unsubscribe. cb(key, value, allSettings). */
  onChange(cb) {
    if (typeof cb !== 'function') return () => {};
    listeners.add(cb);
    return () => listeners.delete(cb);
  },

  /** Restore defaults for the current user (keeps username). Returns all(). */
  reset() {
    state = { ...DEFAULTS, displayName: username, avatarColor: avatarColorFor(username) };
    persist.flush?.();
    saveJSON(storageKey(), state);
    apply();
    notify('reset', this.all());
    return this.all();
  },

  apply,
  wallpaper: () => getWallpaper(state.wallpaper),
};

export default Settings;
