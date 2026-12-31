/* SolsticeOS — One Sky engine (js/sky.js, Backend 3)
 *
 * There is exactly one sky: a full-screen canvas behind everything plus a set
 * of CSS variables on :root that tint every glass surface, so the same sky
 * shows through every window. Storage-free — Lead wires Settings to this API.
 *
 * API (PLAN.md §2/§8):
 *   Sol.Sky.init(canvas)          attach, size, render, start loop
 *   Sol.Sky.setOverride(hour)     scrub to an hour 0–24 (wraps); null = real clock
 *   Sol.Sky.setSpeed(mult)        time multiplier (1 = real time; 0 = frozen)
 *   Sol.Sky.now()                 -> { hour, phase, palette }
 *   Sol.Sky.onChange(fn)          fn({hour,phase,palette}); throttled to 4/s
 *                                 (trailing edge, so the final scrub value is
 *                                 never dropped), plus immediately on phase
 *                                 change and on explicit frame()/init().
 *                                 Returns an unsubscribe function.
 *   Sol.Sky.frame()               render one frame synchronously (screenshots:
 *                                 setOverride(h); frame();) — also writes vars
 *   Sol.Sky.setScrubbing(bool)    raise fps cap 15 -> 30 while scrubbing
 *   Sol.Sky.setReducedMotion(b)   Settings toggle; ORs with prefers-reduced-motion
 *   Sol.Sky.setWeather(w)         'auto'|'clear'|'cloudy'|'rain'|'snow'
 *                                 (invalid values ignored). Lead wires the
 *                                 Settings key 'sky.weather' (default 'auto')
 *                                 to this; sky.js itself stays storage-free.
 *                                 'auto' = seasonal mood, seeded by local
 *                                 date so it is stable all day and changes
 *                                 at midnight (N-hemisphere seasons).
 *   Sol.Sky.getWeather()          -> { setting, effective, season }
 *   Sol.Sky.weathers              ['auto','clear','cloudy','rain','snow']
 *   Sol.Sky.setAurora(b|null)     force aurora on/off; null/'auto' = occasional
 *                                 clear nights, seeded by the night's date.
 * now()/frame()/onChange payloads additively carry:
 *   { weather, weatherSetting, season, aurora, auroraTonight,
 *     moon: { age, phase, illumination, name } }   (age in days, phase 0..1)
 * Moon phase is computed from the real date (synodic month from the
 * 2000-01-06 new moon), so the lit limb/terminator track the calendar even
 * while the hour is scrubbed. Birds cross at dawn/day (suppressed in
 * rain/snow); aurora only on clear nights.
 * Weather NEVER touches ink/glass/onAccent/accent — it desaturates/darkens
 * sky, sun, clouds and hills and dims stars/glow — so text contrast over
 * glass is identical in every mood at a given hour.
 *
 * Phases: night h<5 or h>=20 · dawn 5–8 · day 8–17.5 · dusk 17.5–20.
 * Palette: {top,mid,horizon,sun,ink,accent,glass} — all hex strings,
 * interpolated between keyframes at 0/5/6.5/8/12/17/18.5/20/24h.
 *
 * CSS vars written on :root (written before onChange fires):
 *   --sky-top --sky-mid --sky-horizon --sun --ink --accent   (hex)
 *   --glass        rgba tint whose alpha is var(--glass-alpha, 0.55), so the
 *                  Settings glass slider (which owns --glass-alpha) drives it
 *                  live; do NOT apply --glass-alpha a second time in CSS.
 *   --glass-border rgba derived from ink (extra convenience var)
 *   --on-accent    readable text color ON an accent background (extra var;
 *                  flips with phase — white by day, near-black at night/dawn/
 *                  dusk — because accent luminance flips too)
 * Accent override: if --accent on :root holds a value the sky did not write
 * (Settings accent picker), the sky yields and stops writing --accent until
 * that value is removed, then resumes. Sky-driven accent needs no wiring.
 *
 * Time model: auto = real clock (speed multiplies elapsed real time from the
 * moment it was set; setSpeed(1) in auto re-syncs to the real clock).
 * Override at speed 1 is frozen at the scrubbed hour (deterministic
 * screenshots, a sunset you can admire); override at any other speed advances
 * from the scrubbed hour at that rate. setOverride(null) returns to auto.
 *
 * Ink/glass flip: dark ink + pale glass by day, light ink + deep glass at
 * night/dawn/dusk. The flip is sharpened (smoothstep over the middle of the
 * dawn/dusk segments) so the unavoidable equal-luminance crossing lasts
 * minutes of sky-time, not an hour; dawn/dusk glass stays deep plum/navy so
 * light ink keeps contrast over the bright horizon band.
 *
 * Perf: fps cap 15 (30 scrubbing), DPR 1.0 on coarse-pointer/<=720px else
 * min(devicePixelRatio,1.5), loop pauses while document.hidden, CSS vars only
 * rewritten when their values actually change, reduced-motion = static frame
 * re-rendered on override/speed/resize. No DOM access at load; classic script.
 * Determinism: frame() (and any non-loop render) uses a fixed animation
 * phase, so setOverride(h) + setWeather(w) + frame() is pixel-stable for
 * screenshots (birds mid-crossing, precip spread, aurora ribbons fixed);
 * only the live loop advances clouds/twinkle/precip/birds/aurora, and the
 * shooting star is still loop-only. Date-seeded auto weather/aurora and the
 * calendar moon phase are the only date inputs.
 */
(function () {
  'use strict';
  var root = typeof window !== 'undefined' ? window : globalThis;
  root.Sol = root.Sol || {};

  /* ---------------- color helpers ---------------- */
  function hexRgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgbHex(c) {
    function p(v) {
      v = Math.max(0, Math.min(255, Math.round(v)));
      return (v < 16 ? '0' : '') + v.toString(16);
    }
    return '#' + p(c[0]) + p(c[1]) + p(c[2]);
  }
  function mix(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  }
  function rgba(c, a) {
    return 'rgba(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ',' + a + ')';
  }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function smoothstep(lo, hi, x) {
    var t = clamp((x - lo) / (hi - lo), 0, 1);
    return t * t * (3 - 2 * t);
  }
  function wrap24(h) { return ((h % 24) + 24) % 24; }

  /* ---------------- keyframes ----------------
   * top/mid/horizon/sun/ink/accent/glass are the exported palette.
   * cloud/cloudA/star/glow/hillFar/hillNear are internal render channels. */
  var KF = [
    { h: 0,    top: '#050a20', mid: '#0e1838', horizon: '#1c2a52', sun: '#e9edff', ink: '#eef1ff', accent: '#8fb7ff', onAccent: '#0c1330', glass: '#0c1330', cloud: '#33406e', cloudA: 0.50, star: 1.00, glow: 0.00, hillFar: '#16224a', hillNear: '#0a1128' },
    { h: 5,    top: '#0a1230', mid: '#1c2752', horizon: '#47406b', sun: '#e6ebff', ink: '#eef1ff', accent: '#9db8ff', onAccent: '#111838', glass: '#111838', cloud: '#3d4a7d', cloudA: 0.55, star: 0.90, glow: 0.12, hillFar: '#1d2a55', hillNear: '#0d1531' },
    { h: 6.5,  top: '#3d6196', mid: '#bf7057', horizon: '#ffb877', sun: '#ffcf87', ink: '#fff6ea', accent: '#ffb26b', onAccent: '#2a1a08', glass: '#241e40', cloud: '#ffb59a', cloudA: 0.85, star: 0.22, glow: 1.00, hillFar: '#6b5570', hillNear: '#3c2f4d' },
    { h: 8,    top: '#3d8fd1', mid: '#8ec9ee', horizon: '#ffe7bd', sun: '#ffd76e', ink: '#10263a', accent: '#0a66c2', onAccent: '#ffffff', glass: '#eaf4ff', cloud: '#ffffff', cloudA: 0.90, star: 0.00, glow: 0.35, hillFar: '#6fa287', hillNear: '#3f6d54' },
    { h: 12,   top: '#2b74c9', mid: '#79bcec', horizon: '#dff3ff', sun: '#ffdf6b', ink: '#0e2233', accent: '#0a5fb4', onAccent: '#ffffff', glass: '#f2f8ff', cloud: '#ffffff', cloudA: 0.95, star: 0.00, glow: 0.18, hillFar: '#5f9779', hillNear: '#35634b' },
    { h: 17,   top: '#3a7fc4', mid: '#8fc3e8', horizon: '#ffe0ae', sun: '#ffcf5e', ink: '#12263a', accent: '#0a66c2', onAccent: '#ffffff', glass: '#eef6ff', cloud: '#fff4e0', cloudA: 0.90, star: 0.00, glow: 0.40, hillFar: '#67917a', hillNear: '#3d6a50' },
    { h: 18.5, top: '#35477e', mid: '#b85c6e', horizon: '#ff9a5c', sun: '#ff8f4d', ink: '#fff3e4', accent: '#ffa25e', onAccent: '#2a1408', glass: '#2c2348', cloud: '#ffab8a', cloudA: 0.85, star: 0.30, glow: 1.00, hillFar: '#5d4a68', hillNear: '#332845' },
    { h: 20,   top: '#0a1233', mid: '#18224d', horizon: '#43355e', sun: '#e8ecff', ink: '#eef1ff', accent: '#93b4ff', onAccent: '#101736', glass: '#101736', cloud: '#36436f', cloudA: 0.55, star: 0.95, glow: 0.08, hillFar: '#1a2650', hillNear: '#0b122e' },
    { h: 24,   top: '#050a20', mid: '#0e1838', horizon: '#1c2a52', sun: '#e9edff', ink: '#eef1ff', accent: '#8fb7ff', onAccent: '#0c1330', glass: '#0c1330', cloud: '#33406e', cloudA: 0.50, star: 1.00, glow: 0.00, hillFar: '#16224a', hillNear: '#0a1128' }
  ];
  var COLOR_KEYS = ['top', 'mid', 'horizon', 'sun', 'ink', 'accent', 'onAccent', 'glass', 'cloud', 'hillFar', 'hillNear'];
  KF.forEach(function (k) {
    k.rgb = {};
    COLOR_KEYS.forEach(function (key) { k.rgb[key] = hexRgb(k[key]); });
  });

  // Interpolate every channel at hour h. Ink+glass use a sharpened t so the
  // light<->dark flip crosses quickly; accent slightly sharpened to avoid mud.
  function sample(h) {
    h = wrap24(h);
    var i = 0;
    while (i < KF.length - 2 && h >= KF[i + 1].h) i++;
    var a = KF[i], b = KF[i + 1];
    var t = clamp((h - a.h) / (b.h - a.h), 0, 1);
    var tFlip = smoothstep(0.43, 0.57, t);
    var tAccent = smoothstep(0.25, 0.75, t);
    var out = { rgb: {} };
    COLOR_KEYS.forEach(function (key) {
      var tt = (key === 'ink' || key === 'glass' || key === 'onAccent') ? tFlip : key === 'accent' ? tAccent : t;
      out.rgb[key] = mix(a.rgb[key], b.rgb[key], tt);
      out[key] = rgbHex(out.rgb[key]);
    });
    out.cloudA = a.cloudA + (b.cloudA - a.cloudA) * t;
    out.star = a.star + (b.star - a.star) * t;
    out.glow = a.glow + (b.glow - a.glow) * t;
    return out;
  }
  function paletteOf(s) {
    return { top: s.top, mid: s.mid, horizon: s.horizon, sun: s.sun, ink: s.ink, accent: s.accent, glass: s.glass };
  }
  function phaseOf(h) {
    h = wrap24(h);
    if (h < 5 || h >= 20) return 'night';
    if (h < 8) return 'dawn';
    if (h < 17.5) return 'day';
    return 'dusk';
  }

  /* ---------------- weather moods, season, moon, aurora ---------------- */
  var WEATHERS = ['auto', 'clear', 'cloudy', 'rain', 'snow'];
  // Mood transforms. ink/glass/onAccent/accent are deliberately absent:
  // contrast over glass must not move when the weather does.
  var WEATHER_PARAMS = {
    clear:  { desat: 0.00, darken: 0.00, lighten: 0.00, cloudMul: 1.00, cloudDark: 0.00, starMul: 1.00, glowMul: 1.00, hillWhite: 0.00 },
    cloudy: { desat: 0.45, darken: 0.10, lighten: 0.00, cloudMul: 1.55, cloudDark: 0.16, starMul: 0.28, glowMul: 0.45, hillWhite: 0.00 },
    rain:   { desat: 0.62, darken: 0.20, lighten: 0.00, cloudMul: 1.85, cloudDark: 0.28, starMul: 0.08, glowMul: 0.30, hillWhite: 0.00 },
    snow:   { desat: 0.38, darken: 0.00, lighten: 0.10, cloudMul: 1.60, cloudDark: 0.06, starMul: 0.20, glowMul: 0.50, hillWhite: 0.52 }
  };
  // Auto mood weights per season: [clear, cloudy, rain, snow].
  var SEASON_WEIGHTS = {
    winter: [0.30, 0.30, 0.10, 0.30],
    spring: [0.40, 0.25, 0.30, 0.05],
    summer: [0.65, 0.20, 0.15, 0.00],
    autumn: [0.35, 0.35, 0.30, 0.00]
  };
  function seasonOf(d) {
    var m = d.getMonth();                       // 0 = Jan; N hemisphere
    if (m === 11 || m <= 1) return 'winter';
    if (m <= 4) return 'spring';
    if (m <= 7) return 'summer';
    return 'autumn';
  }
  function hash01(str) {                        // FNV-1a -> [0,1), stable
    var h = 0x811c9dc5, i;
    for (i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0) / 4294967296;
  }
  function dateKey(d) {
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }
  function autoWeather(d) {
    var w = SEASON_WEIGHTS[seasonOf(d)];
    var r = hash01('weather|' + dateKey(d)), acc = 0, i;
    var names = ['clear', 'cloudy', 'rain', 'snow'];
    for (i = 0; i < 4; i++) { acc += w[i]; if (r < acc) return names[i]; }
    return 'clear';
  }
  function desat(c, amt) {
    var lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return mix(c, [lum, lum, lum], amt);
  }
  function applyWeather(s, eff) {
    var p = WEATHER_PARAMS[eff] || WEATHER_PARAMS.clear;
    if (eff === 'clear') return s;              // baseline palette untouched
    ['top', 'mid', 'horizon', 'sun', 'cloud', 'hillFar', 'hillNear'].forEach(function (key) {
      var c = desat(s.rgb[key], p.desat);
      if (p.darken) c = [c[0] * (1 - p.darken), c[1] * (1 - p.darken), c[2] * (1 - p.darken)];
      if (p.lighten) c = mix(c, [255, 255, 255], p.lighten);
      if (key === 'cloud' && p.cloudDark) {
        c = [c[0] * (1 - p.cloudDark), c[1] * (1 - p.cloudDark), c[2] * (1 - p.cloudDark)];
      }
      if ((key === 'hillFar' || key === 'hillNear') && p.hillWhite) {
        c = mix(c, [242, 246, 252], p.hillWhite * (key === 'hillFar' ? 1 : 0.85));
      }
      s.rgb[key] = c;
      s[key] = rgbHex(c);
    });
    s.cloudA = clamp(s.cloudA * p.cloudMul, 0, 1);
    s.star *= p.starMul;
    s.glow *= p.glowMul;
    return s;
  }

  var SYNODIC_DAYS = 29.530588853;
  var NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14);   // known new moon
  var MOON_NAMES = ['new', 'waxing crescent', 'first quarter', 'waxing gibbous',
                    'full', 'waning gibbous', 'last quarter', 'waning crescent'];
  function moonInfo(nowMs) {
    var age = ((nowMs - NEW_MOON_MS) / 86400000) % SYNODIC_DAYS;
    if (age < 0) age += SYNODIC_DAYS;
    var phase = age / SYNODIC_DAYS;             // 0 new, 0.5 full
    return {
      age: Math.round(age * 100) / 100,
      phase: phase,
      illumination: Math.round(((1 - Math.cos(phase * Math.PI * 2)) / 2) * 1000) / 1000,
      name: MOON_NAMES[Math.floor(((phase + 1 / 16) % 1) * 8)]
    };
  }
  // Aurora: ~38% of nights, keyed to the date the night began (so it does
  // not flip at midnight), clear skies only, deep-night envelope.
  function auroraInfo(h, eff, nowDate) {
    var d = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
    if (h < 12) d.setDate(d.getDate() - 1);     // after midnight = last night
    var tonight = auroraOverride !== null
      ? auroraOverride
      : hash01('aurora|' + dateKey(d)) < 0.38;
    var hAdj = h < 12 ? h + 24 : h;             // 19.8..29.5 window
    var intensity = (tonight && eff === 'clear')
      ? smoothstep(19.8, 21.8, hAdj) * (1 - smoothstep(27.5, 29.5, hAdj))
      : 0;
    return { tonight: tonight, intensity: intensity };
  }

  /* ---------------- seeded scenery (stable across reloads/screenshots) ---- */
  function rng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) >>> 0;
      var z = s;
      z = Math.imul(z ^ (z >>> 15), z | 1);
      z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
      return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
    };
  }
  var STARS = (function () {
    var r = rng(20261230), arr = [], i;
    for (i = 0; i < 260; i++) {
      arr.push({
        x: r(), y: Math.pow(r(), 1.35) * 0.78,       // denser toward zenith
        rad: 0.5 + r() * 1.2, phase: r() * Math.PI * 2,
        speed: 0.6 + r() * 2.2, warm: r()
      });
    }
    return arr;
  })();
  // Ridge height (fraction of H above its base) as layered sines.
  function ridge(seed) {
    var r = rng(seed);
    var waves = [0, 1, 2].map(function (_, i) {
      return { freq: (i + 1) * (1.4 + r() * 1.6), phase: r() * Math.PI * 2, amp: 1 / (i + 1.6) };
    });
    return function (x) {
      var y = 0;
      waves.forEach(function (w) { y += Math.sin(x * Math.PI * 2 * w.freq + w.phase) * w.amp; });
      return y; // roughly -1.4..1.4
    };
  }
  var ridgeFar = ridge(7717), ridgeNear = ridge(4102);
  var TREES = (function () {
    var r = rng(9911), arr = [], i;
    for (i = 0; i < 46; i++) arr.push({ x: r(), size: 0.55 + r() * 0.9 });
    return arr;
  })();
  var LIGHTS = (function () {
    var r = rng(5150), arr = [], i;
    for (i = 0; i < 64; i++) arr.push({ x: r(), depth: 0.15 + r() * 0.75, phase: r() * Math.PI * 2 });
    return arr;
  })();
  // Rain/snow particles: seeded positions, motion is a pure function of the
  // animation clock, so a fixed-phase frame() spreads them deterministically.
  var PRECIP = (function () {
    var r = rng(271828), arr = [], i;
    for (i = 0; i < 190; i++) {
      arr.push({ x: r(), y: r(), speed: 0.45 + r() * 0.75, size: r(), phase: r() * Math.PI * 2 });
    }
    return arr;
  })();

  /* ---------------- state ---------------- */
  var canvas = null, ctx = null;
  var W = 0, H = 0, dpr = 1;
  var override = null;            // null = auto (real clock)
  var speed = 1;
  var anchorHour = realHour(), anchorMs = Date.now();
  var scrubbing = false;
  var weatherSetting = 'auto';    // Lead overrides from Settings 'sky.weather'
  var auroraOverride = null;      // null = occasional (date-seeded)
  var FRAME_T = 13.5;             // fixed anim phase for frame()/static renders
  var reducedMedia = false, reducedManual = false;
  var listeners = [];
  var rafId = 0, lastTickMs = 0, lastRenderMs = 0;
  var animT = 0;                  // seconds of *visible* animation (clouds/twinkle)
  var lastNotifyMs = 0, lastPhase = null, lastNotifiedHour = null, notifyTimer = 0;
  var lastNotifiedWeather = null;
  var lastVars = {};              // var name -> last written value
  var lastVarWriteMs = 0;
  var shooting = null;            // {x,y,vx,vy,age,life}
  var cloudSprites = null, cloudScratch = null, moonSprite = null;
  var resizeQueued = false;
  var boundResize = null, boundVis = null, mediaQuery = null, boundMedia = null;

  function realHour() {
    var d = new Date();
    return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600 + d.getMilliseconds() / 3600000;
  }
  function currentHour() {
    if (override !== null && speed === 1) return override;      // frozen scrub
    return wrap24(anchorHour + (Date.now() - anchorMs) / 3600000 * speed);
  }
  function reduced() { return reducedMedia || reducedManual; }
  function snapshot() {
    var h = currentHour(), s = sample(h);
    var nowDate = new Date();
    var season = seasonOf(nowDate);
    var eff = weatherSetting === 'auto' ? autoWeather(nowDate) : weatherSetting;
    applyWeather(s, eff);
    s.weather = eff;
    s.season = season;
    var aur = auroraInfo(h, eff, nowDate);
    return {
      hour: h, phase: phaseOf(h), palette: paletteOf(s), _s: s,
      weather: eff, weatherSetting: weatherSetting, season: season,
      aurora: aur.intensity > 0.02, auroraTonight: aur.tonight,
      _auroraIntensity: aur.intensity,
      moon: moonInfo(nowDate.getTime())
    };
  }
  function payloadOf(snap) {
    return {
      hour: snap.hour, phase: snap.phase, palette: snap.palette,
      weather: snap.weather, weatherSetting: snap.weatherSetting,
      season: snap.season, aurora: snap.aurora,
      auroraTonight: snap.auroraTonight, moon: snap.moon
    };
  }

  /* ---------------- CSS vars + notification ---------------- */
  function writeVars(s, force) {
    if (typeof document === 'undefined' || !document.documentElement) return;
    var nowMs = Date.now();
    if (!force && nowMs - lastVarWriteMs < 33) return;          // <=30/s scrubbing
    var vars = {
      '--sky-top': s.top,
      '--sky-mid': s.mid,
      '--sky-horizon': s.horizon,
      '--sun': s.sun,
      '--ink': s.ink,
      '--on-accent': s.onAccent,
      // Alpha rides on Settings' --glass-alpha (default 0.55) — see header.
      '--glass': 'rgba(' + Math.round(s.rgb.glass[0]) + ',' + Math.round(s.rgb.glass[1]) + ',' +
                 Math.round(s.rgb.glass[2]) + ',var(--glass-alpha,0.55))',
      '--glass-border': rgba(s.rgb.ink, 0.16),
      '--sky-weather': s.weather || 'clear',
      '--sky-season': s.season || 'winter'
    };
    var style = document.documentElement.style, changed = false, k;
    for (k in vars) {
      if (lastVars[k] !== vars[k]) { style.setProperty(k, vars[k]); lastVars[k] = vars[k]; changed = true; }
    }
    // --accent: yield to a Settings override (a value we did not write);
    // resume writing once it is removed. Checked against the live DOM value
    // every call so clearing the override takes effect on the next frame.
    var domAccent = '';
    try { domAccent = (style.getPropertyValue('--accent') || '').trim(); } catch (e) { /* noop */ }
    var foreignAccent = domAccent !== '' && domAccent !== lastVars['--accent'];
    if (!foreignAccent && domAccent !== s.accent) {
      style.setProperty('--accent', s.accent);
      lastVars['--accent'] = s.accent;
      changed = true;
    }
    if (changed) lastVarWriteMs = nowMs;
  }
  function notify(snap, force) {
    var nowMs = Date.now();
    var phaseChanged = snap.phase !== lastPhase;
    var weatherChanged = snap.weather !== lastNotifiedWeather;
    var hourMoved = lastNotifiedHour === null || Math.abs(snap.hour - lastNotifiedHour) > 0.0005;
    if (!force && !phaseChanged && !weatherChanged) {
      if (!hourMoved) return;
      if (nowMs - lastNotifyMs < 250) {                         // 4/s cap…
        if (!notifyTimer && typeof setTimeout !== 'undefined') {
          notifyTimer = setTimeout(function () {                // …trailing edge
            notifyTimer = 0;
            publish(false);
          }, 260);
        }
        return;
      }
    }
    if (notifyTimer && typeof clearTimeout !== 'undefined') {
      clearTimeout(notifyTimer);
      notifyTimer = 0;
    }
    lastNotifyMs = nowMs;
    lastPhase = snap.phase;
    lastNotifiedHour = snap.hour;
    lastNotifiedWeather = snap.weather;
    var payload = payloadOf(snap);
    listeners.slice().forEach(function (fn) {
      try { fn(payload); } catch (e) { /* a listener must never kill the sky */ }
    });
  }
  // Push current palette to CSS + listeners. Vars first, so a Lead onChange
  // handler can re-apply its accent override after ours.
  function publish(force) {
    var snap = snapshot();
    writeVars(snap._s, force);
    notify(snap, force);
    return snap;
  }

  /* ---------------- sprites (built in init; no DOM at load) ---------------- */
  function makeCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }
  function buildCloudSprite(seed) {
    var c = makeCanvas(640, 280), g = c.getContext('2d'), r = rng(seed), i;
    for (i = 0; i < 34; i++) {
      var cx = 70 + r() * 500;
      var cy = 140 + (r() - 0.5) * 90 - Math.sin((cx - 70) / 500 * Math.PI) * 34;
      var rad = 34 + r() * 78;
      var grad = g.createRadialGradient(cx, cy, 0, cx, cy, rad);
      grad.addColorStop(0, 'rgba(255,255,255,0.50)');
      grad.addColorStop(0.55, 'rgba(255,255,255,0.22)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.beginPath(); g.arc(cx, cy, rad, 0, Math.PI * 2); g.fill();
    }
    // Flatten the underside a little so clouds sit, not float as balls.
    g.globalCompositeOperation = 'destination-out';
    var cut = g.createLinearGradient(0, 185, 0, 280);
    cut.addColorStop(0, 'rgba(0,0,0,0)');
    cut.addColorStop(1, 'rgba(0,0,0,0.85)');
    g.fillStyle = cut;
    g.fillRect(0, 185, 640, 95);
    g.globalCompositeOperation = 'source-over';
    return c;
  }
  function buildMoonSprite() {
    var c = makeCanvas(160, 160), g = c.getContext('2d');
    var grad = g.createRadialGradient(66, 62, 8, 80, 80, 62);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.7, '#e8ecff');
    grad.addColorStop(1, '#c3cbec');
    g.fillStyle = grad;
    g.beginPath(); g.arc(80, 80, 58, 0, Math.PI * 2); g.fill();
    // Craters.
    var r = rng(31415), i;
    g.fillStyle = 'rgba(150,160,200,0.35)';
    for (i = 0; i < 9; i++) {
      var a = r() * Math.PI * 2, d = r() * 38;
      g.beginPath();
      g.arc(80 + Math.cos(a) * d, 80 + Math.sin(a) * d, 3 + r() * 8, 0, Math.PI * 2);
      g.fill();
    }
    // Full disc; the calendar phase mask is clipped over it when drawn, so
    // one sprite serves new -> full -> new.
    return c;
  }

  /* ---------------- sizing ---------------- */
  function computeDpr() {
    var coarse = false;
    try { coarse = root.matchMedia && root.matchMedia('(pointer: coarse)').matches; } catch (e) { /* noop */ }
    if (coarse || W <= 720) return 1.0;
    return Math.min(root.devicePixelRatio || 1, 1.5);
  }
  function resize() {
    if (!canvas) return;
    var w = canvas.clientWidth || root.innerWidth || 0;
    var h = canvas.clientHeight || root.innerHeight || 0;
    if (!w || !h) return;
    W = w; H = h;
    dpr = computeDpr();
    var pw = Math.round(W * dpr), ph = Math.round(H * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
  }

  /* ---------------- rendering ---------------- */
  var CLOUD_LAYERS = [
    { y: 0.04, wFrac: 1.15, speed: 4,  alpha: 0.34, lighten: 0.38, phase: 0.13 },
    { y: 0.15, wFrac: 1.35, speed: 9,  alpha: 0.48, lighten: 0.14, phase: 0.57 },
    { y: 0.28, wFrac: 1.70, speed: 16, alpha: 0.60, lighten: -0.16, phase: 0.81 }
  ];

  function drawClouds(s, t) {
    if (!cloudSprites) return;
    var scale = clamp(W / 1400, 0.55, 1.3);
    CLOUD_LAYERS.forEach(function (layer, li) {
      var dw = W * layer.wFrac, dh = dw * (280 / 640);
      var tint = layer.lighten >= 0
        ? mix(s.rgb.cloud, [255, 255, 255], layer.lighten)
        : mix(s.rgb.cloud, s.rgb.top, -layer.lighten);
      // Tint the white sprite into the scratch canvas, then tile it drifting.
      var sc = cloudScratch[li], sg = sc.getContext('2d');
      sg.clearRect(0, 0, sc.width, sc.height);
      sg.globalCompositeOperation = 'source-over';
      sg.drawImage(cloudSprites[li], 0, 0);
      sg.globalCompositeOperation = 'source-in';
      sg.fillStyle = rgbHex(tint);
      sg.fillRect(0, 0, sc.width, sc.height);
      sg.globalCompositeOperation = 'source-over';

      var drift = s.weather === 'rain' ? 1.7 : s.weather === 'snow' ? 0.55 : 1;
      var travel = (t * layer.speed * drift * scale + layer.phase * dw) % dw;
      var y = H * layer.y - dh * 0.18;
      // Cloudy/rain/snow: a second offset pass closes the gaps between
      // cloud banks (overcast), clear keeps the original single pass.
      var passes = s.weather === 'clear' ? [0] : [0, 0.5];
      passes.forEach(function (off, pi) {
        ctx.globalAlpha = clamp(layer.alpha * s.cloudA * (pi ? 0.72 : 1), 0, 0.96);
        for (var x = travel - dw + off * dw; x < W; x += dw) {
          ctx.drawImage(sc, x, y + (pi ? dh * 0.10 : 0), dw, dh);
        }
      });
      ctx.globalAlpha = 1;
    });
  }

  function drawHills(s, t) {
    var horizonY = H * 0.84;
    function ridgePath(ridgeFn, base, amp) {
      ctx.beginPath();
      ctx.moveTo(-4, H + 4);
      for (var i = 0; i <= 60; i++) {
        var x = i / 60;
        ctx.lineTo(x * W, base + ridgeFn(x) * amp);
      }
      ctx.lineTo(W + 4, H + 4);
      ctx.closePath();
    }
    ctx.fillStyle = rgba(s.rgb.hillFar, 0.88);
    ridgePath(ridgeFar, horizonY + H * 0.015, H * 0.030);
    ctx.fill();

    var nearBase = H * 0.905, nearAmp = H * 0.034;
    ctx.fillStyle = s.hillNear;
    ridgePath(ridgeNear, nearBase, nearAmp);
    ctx.fill();

    // Pine silhouettes along the near ridge.
    var treeCol = rgba(mix(s.rgb.hillNear, [0, 0, 0], 0.35), 0.9);
    ctx.fillStyle = treeCol;
    var unit = clamp(H / 900, 0.5, 1.25);
    TREES.forEach(function (t) {
      var x = t.x * W;
      var y = nearBase + ridgeNear(t.x) * nearAmp + 2;
      var th = 22 * t.size * unit, tw = th * 0.42;
      ctx.beginPath();
      ctx.moveTo(x, y - th);
      ctx.lineTo(x - tw / 2, y);
      ctx.lineTo(x + tw / 2, y);
      ctx.closePath(); ctx.fill();
      ctx.fillRect(x - 1, y - 2, 2, 4);
    });

    // Village lights on the near slope, fading in with the stars.
    if (s.star > 0.03) {
      LIGHTS.forEach(function (l) {
        var ridgeY = nearBase + ridgeNear(l.x) * nearAmp;
        var y = ridgeY + (H - ridgeY) * l.depth;
        var tw = 0.65 + 0.35 * Math.sin(t * 0.9 + l.phase);
        ctx.fillStyle = 'rgba(255,214,150,' + (0.75 * s.star * tw).toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(l.x * W, y, 1.4, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }

  // Aurora ribbons: additive sine curtains in the upper sky. Pure function
  // of t, so frame() freezes a representative wave.
  function drawAurora(intensity, t) {
    if (intensity <= 0.02) return;
    var breathe = 0.78 + 0.22 * Math.sin(t * 0.35);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (var i = 0; i < 3; i++) {
      var baseY = H * (0.07 + i * 0.075);
      var amp = H * (0.035 + i * 0.012);
      var drop = H * (0.20 - i * 0.035);
      var speed = 0.22 + i * 0.07, phase = i * 2.1;
      function edgeY(x, dy) {
        return baseY + dy +
          Math.sin(x * 4.4 + t * speed + phase) * amp +
          Math.sin(x * 9.7 - t * speed * 1.6 + phase * 2) * amp * 0.38;
      }
      var grad = ctx.createLinearGradient(0, baseY - amp, 0, baseY + drop);
      var a = intensity * breathe * (0.30 - i * 0.07);
      grad.addColorStop(0, 'rgba(90,255,180,' + a.toFixed(3) + ')');
      grad.addColorStop(0.45, 'rgba(60,220,210,' + (a * 0.55).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(140,90,255,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      var seg = 44, j, x;
      for (j = 0; j <= seg; j++) {
        x = j / seg;
        if (j === 0) ctx.moveTo(x * W, edgeY(x, 0));
        else ctx.lineTo(x * W, edgeY(x, 0));
      }
      for (j = seg; j >= 0; j--) {
        x = j / seg;
        ctx.lineTo(x * W, edgeY(x, drop) + Math.sin(x * 13 + t * 0.5 + phase) * amp * 0.5);
      }
      ctx.closePath();
      ctx.fill();
      // Faint vertical rays hanging from the top edge of the lead ribbon.
      if (i === 0) {
        ctx.strokeStyle = 'rgba(140,255,205,' + (a * 0.35).toFixed(3) + ')';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (j = 0; j <= 30; j++) {
          x = j / 30;
          var ray = drop * (0.55 + 0.45 * Math.sin(x * 21 + t * 0.8));
          ctx.moveTo(x * W, edgeY(x, 0));
          ctx.lineTo(x * W + W * 0.012, edgeY(x, 0) + ray);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Birds: one V flock crosses every ~64s at dawn/day (28s crossing),
  // silhouetted, wings flapping. Suppressed in rain/snow, thinner in cloud.
  function drawBirds(s, h, t) {
    if (s.weather === 'rain' || s.weather === 'snow') return;
    var alpha = smoothstep(5.0, 6.2, h) * (1 - smoothstep(16.8, 17.5, h));
    if (alpha <= 0.01) return;
    if (s.weather === 'cloudy') alpha *= 0.6;
    var cycle = 64, cross = 28, bt = t % cycle;
    if (bt > cross) return;
    var prog = bt / cross;
    var scale = clamp(Math.min(W, H) / 820, 0.55, 1.2);
    function flock(cx, cy, n, size, aMul) {
      for (var i = 0; i < n; i++) {
        var side = i === 0 ? 0 : (i % 2 ? 1 : -1);
        var rank = Math.ceil(i / 2);
        var bx = cx - rank * 30 * scale * size;
        var by = cy + side * rank * 16 * scale * size + Math.sin(t * 1.7 + i) * 2;
        var span = 19 * scale * size * (1 - rank * 0.06);
        var flap = Math.sin(t * 7.5 + i * 1.35) * span * 0.42;
        ctx.strokeStyle = 'rgba(16,26,42,' + (alpha * aMul).toFixed(3) + ')';
        ctx.lineWidth = Math.max(1.2, 2.1 * scale * size);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(bx - span / 2, by - flap);
        ctx.quadraticCurveTo(bx - span * 0.22, by - span * 0.16, bx, by);
        ctx.quadraticCurveTo(bx + span * 0.22, by - span * 0.16, bx + span / 2, by - flap);
        ctx.stroke();
      }
    }
    flock((-0.06 + 1.14 * prog) * W, H * (0.24 - 0.05 * Math.sin(prog * Math.PI)), 9, 1, 0.62);
    flock((-0.20 + 1.14 * prog) * W, H * 0.15, 5, 0.62, 0.40);
  }

  // Precipitation: batched into one path each. Positions are pure functions
  // of t (seeded field), so frame() is stable and the loop just advances t.
  function drawPrecip(s, t) {
    var unit = clamp(H / 900, 0.55, 1.25), i, p, x, y;
    if (s.weather === 'rain') {
      ctx.strokeStyle = s.star > 0.45 ? 'rgba(185,212,255,0.34)' : 'rgba(64,96,138,0.36)';
      ctx.lineWidth = 1.2 * unit;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (i = 0; i < 150; i++) {
        p = PRECIP[i];
        y = ((p.y + t * (0.55 + 0.5 * p.speed)) % 1) * (H + 48) - 24;
        x = ((p.x + t * 0.018) % 1) * (W + 48) - 24;
        var len = (13 + p.speed * 17) * unit;
        ctx.moveTo(x, y);
        ctx.lineTo(x - len * 0.22, y + len);
      }
      ctx.stroke();
      // Low rain veil over the hills.
      var veil = ctx.createLinearGradient(0, H * 0.55, 0, H);
      veil.addColorStop(0, 'rgba(150,175,205,0)');
      veil.addColorStop(1, 'rgba(150,175,205,0.13)');
      ctx.fillStyle = veil;
      ctx.fillRect(0, H * 0.55, W, H * 0.45);
    } else if (s.weather === 'snow') {
      ctx.fillStyle = 'rgba(255,255,255,0.82)';
      ctx.beginPath();
      for (i = 0; i < PRECIP.length; i++) {
        p = PRECIP[i];
        y = ((p.y + t * (0.035 + 0.05 * p.speed)) % 1) * (H + 24) - 12;
        x = p.x * W + Math.sin(t * (0.6 + p.speed * 0.5) + p.phase) * 14 * unit;
        var r = (0.9 + p.size * 2.3) * unit;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }

  // Lit-limb path for the calendar moon phase: outer semicircle on the lit
  // side plus the elliptical terminator (bulge flips at the quarters).
  function moonLitPath(cx, cy, r, phase) {
    var waxing = phase < 0.5;
    var k = Math.cos(phase * Math.PI * 2);      // 1 new, -1 full
    var rx = Math.max(0.001, Math.abs(k) * r);
    ctx.beginPath();
    if (waxing) ctx.arc(cx, cy, r, -Math.PI / 2, Math.PI / 2, false);
    else ctx.arc(cx, cy, r, -Math.PI / 2, Math.PI / 2, true);
    ctx.ellipse(cx, cy, rx, r, 0, Math.PI / 2, -Math.PI / 2,
                waxing ? k > 0 : k < 0);
    ctx.closePath();
  }

  function render(dtMs, fromLoop, forceVars) {
    if (!ctx || !W || !H) return;
    var snap = snapshot(), s = snap._s, h = snap.hour;
    var t = fromLoop ? animT : FRAME_T;   // deterministic frame()/static sky
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var horizonY = H * 0.84;

    // Sky gradient.
    var grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, s.top);
    grad.addColorStop(0.45, s.mid);
    grad.addColorStop(0.80, s.horizon);
    grad.addColorStop(1, rgbHex(mix(s.rgb.horizon, s.rgb.hillNear, 0.55)));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Stars (twinkle, fade out in daylight).
    if (s.star > 0.01) {
      STARS.forEach(function (st) {
        var tw = reduced() ? 0.85 : 0.55 + 0.45 * Math.sin(t * st.speed + st.phase);
        var a = s.star * tw * (1 - st.y * 0.55);
        if (a <= 0.01) return;
        ctx.fillStyle = st.warm > 0.78
          ? 'rgba(255,236,200,' + a.toFixed(3) + ')'
          : 'rgba(230,238,255,' + a.toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(st.x * W, st.y * H, st.rad, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    drawAurora(snap._auroraIntensity, t);

    // Sun arc: rises ~06:00 left, sets ~19:00 right. Moon: ~19:00 -> 06:00.
    var sunF = (h - 6) / 13;
    var sunX = (0.07 + 0.86 * clamp(sunF, -0.06, 1.06)) * W;
    var sunElev = Math.sin(Math.PI * clamp(sunF, -0.12, 1.12));
    var sunY = horizonY - sunElev * H * 0.60;
    var moonF = wrap24(h - 19) / 11;
    var moonX = (0.10 + 0.80 * clamp(moonF, 0, 1)) * W;
    var moonY = horizonY - Math.sin(Math.PI * clamp(moonF, 0, 1)) * H * 0.56;

    // Dawn/dusk glow around the sun (even just below the horizon).
    if (s.glow > 0.01) {
      var gr = Math.max(W, H) * 0.62;
      var glow = ctx.createRadialGradient(sunX, Math.min(sunY, horizonY), 0, sunX, Math.min(sunY, horizonY), gr);
      glow.addColorStop(0, rgba(s.rgb.sun, 0.50 * s.glow));
      glow.addColorStop(0.35, rgba(s.rgb.horizon, 0.28 * s.glow));
      glow.addColorStop(1, rgba(s.rgb.horizon, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);
    }

    // Moon: calendar phase (lit limb + terminator), alpha follows star
    // visibility so cloud/rain/snow dim it with the stars. The dark limb
    // stays as a faint disc (earthshine) so new moon still reads.
    if (s.star > 0.02 && moonSprite && moonF >= 0 && moonF <= 1) {
      var mr = clamp(Math.min(W, H) * 0.045, 20, 44);
      var illum = snap.moon.illumination;
      var halo = ctx.createRadialGradient(moonX, moonY, mr * 0.4, moonX, moonY, mr * 3.2);
      halo.addColorStop(0, 'rgba(220,228,255,' + (0.30 * s.star * (0.25 + 0.75 * illum)).toFixed(3) + ')');
      halo.addColorStop(1, 'rgba(220,228,255,0)');
      ctx.fillStyle = halo;
      ctx.fillRect(moonX - mr * 3.2, moonY - mr * 3.2, mr * 6.4, mr * 6.4);
      ctx.fillStyle = 'rgba(165,178,220,' + (0.10 * clamp(s.star * 1.15, 0, 1)).toFixed(3) + ')';
      ctx.beginPath(); ctx.arc(moonX, moonY, mr, 0, Math.PI * 2); ctx.fill();
      ctx.save();
      moonLitPath(moonX, moonY, mr, snap.moon.phase);
      ctx.clip();
      ctx.globalAlpha = clamp(s.star * 1.15, 0, 1);
      // Sprite disc is 116/160 of its canvas; scale so it fills mr exactly.
      var mSize = mr * 2 * (160 / 116);
      ctx.drawImage(moonSprite, moonX - mSize / 2, moonY - mSize / 2, mSize, mSize);
      ctx.restore();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(210,220,255,' + (0.18 * clamp(s.star * 1.15, 0, 1)).toFixed(3) + ')';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(moonX, moonY, mr, 0, Math.PI * 2); ctx.stroke();
    }

    // Sun disc + halo (drawn before hills so it sets behind them).
    if (sunF > -0.04 && sunF < 1.04) {
      var sr = clamp(Math.min(W, H) * 0.038, 18, 40);
      var haloR = sr * (4.2 + s.glow * 2.4);
      var sunHalo = ctx.createRadialGradient(sunX, sunY, sr * 0.5, sunX, sunY, haloR);
      sunHalo.addColorStop(0, rgba(s.rgb.sun, 0.55));
      sunHalo.addColorStop(0.4, rgba(s.rgb.sun, 0.18));
      sunHalo.addColorStop(1, rgba(s.rgb.sun, 0));
      ctx.fillStyle = sunHalo;
      ctx.fillRect(sunX - haloR, sunY - haloR, haloR * 2, haloR * 2);
      var disc = ctx.createRadialGradient(sunX - sr * 0.3, sunY - sr * 0.3, sr * 0.1, sunX, sunY, sr);
      disc.addColorStop(0, '#fffdf4');
      disc.addColorStop(0.55, rgbHex(mix(s.rgb.sun, [255, 255, 255], 0.45)));
      disc.addColorStop(1, s.sun);
      ctx.fillStyle = disc;
      ctx.beginPath(); ctx.arc(sunX, sunY, sr, 0, Math.PI * 2); ctx.fill();
    }

    // Shooting star: spawned only by the live loop at night (never by a
    // synchronous frame(), so screenshots stay deterministic).
    if (fromLoop && !shooting && s.star > 0.55 && Math.random() < dtMs / 9000) {
      var sx = W * (0.15 + Math.random() * 0.7), sy = H * (0.06 + Math.random() * 0.3);
      var dir = Math.random() < 0.5 ? -1 : 1;
      shooting = {
        x: sx, y: sy,
        vx: dir * (340 + Math.random() * 260), vy: 170 + Math.random() * 130,
        age: 0, life: 0.75 + Math.random() * 0.4
      };
    }
    if (shooting) {
      if (fromLoop) {
        shooting.age += dtMs / 1000;
        shooting.x += shooting.vx * dtMs / 1000;
        shooting.y += shooting.vy * dtMs / 1000;
      }
      var lf = shooting.age / shooting.life;
      if (lf >= 1) {
        shooting = null;
      } else {
        var fade = Math.sin(Math.PI * lf);
        var tailX = shooting.x - shooting.vx * 0.32, tailY = shooting.y - shooting.vy * 0.32;
        var trail = ctx.createLinearGradient(shooting.x, shooting.y, tailX, tailY);
        trail.addColorStop(0, 'rgba(255,255,255,' + (0.9 * fade).toFixed(3) + ')');
        trail.addColorStop(1, 'rgba(180,200,255,0)');
        ctx.strokeStyle = trail;
        ctx.lineWidth = 2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(shooting.x, shooting.y);
        ctx.lineTo(tailX, tailY);
        ctx.stroke();
      }
    }

    drawClouds(s, t);
    drawBirds(s, h, t);
    drawHills(s, t);
    drawPrecip(s, t);

    // Gentle vignette for depth (lighter by day so chrome stays bright).
    var vg = ctx.createRadialGradient(W / 2, H * 0.42, Math.min(W, H) * 0.35, W / 2, H * 0.5, Math.max(W, H) * 0.85);
    vg.addColorStop(0, 'rgba(4,6,20,0)');
    vg.addColorStop(1, 'rgba(4,6,20,' + (0.10 + 0.10 * s.star).toFixed(3) + ')');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);

    writeVars(s, !!forceVars);
    notify(snap, false);
  }

  /* ---------------- loop ---------------- */
  function loopWanted() {
    return !!ctx && !reduced() && !(typeof document !== 'undefined' && document.hidden);
  }
  function tick(nowMs) {
    rafId = 0;
    if (!loopWanted()) return;
    rafId = root.requestAnimationFrame(tick);
    var capMs = 1000 / (scrubbing ? 30 : 15);
    if (nowMs - lastRenderMs < capMs - 1) return;
    var dt = lastTickMs ? Math.min(nowMs - lastTickMs, 250) : capMs;
    lastTickMs = nowMs;
    lastRenderMs = nowMs;
    animT += dt / 1000;
    render(dt, true);
  }
  function startLoop() {
    if (!rafId && loopWanted() && root.requestAnimationFrame) {
      lastTickMs = 0;
      lastRenderMs = 0;
      rafId = root.requestAnimationFrame(tick);
    }
  }
  function stopLoop() {
    if (rafId && root.cancelAnimationFrame) root.cancelAnimationFrame(rafId);
    rafId = 0;
  }
  function syncLoop() {
    if (loopWanted()) startLoop();
    else { stopLoop(); if (ctx) render(0, false, true); }  // settle static
  }

  /* ---------------- public API ---------------- */
  var Sky = {
    init: function (canvasEl) {
      if (!canvasEl || typeof canvasEl.getContext !== 'function') return Sky;
      // Re-init safe: drop previous listeners/loop first.
      if (boundResize && root.removeEventListener) {
        root.removeEventListener('resize', boundResize);
        root.removeEventListener('orientationchange', boundResize);
      }
      if (boundVis && typeof document !== 'undefined') document.removeEventListener('visibilitychange', boundVis);
      if (mediaQuery && boundMedia) {
        if (mediaQuery.removeEventListener) mediaQuery.removeEventListener('change', boundMedia);
        else if (mediaQuery.removeListener) mediaQuery.removeListener(boundMedia);
      }
      stopLoop();

      canvas = canvasEl;
      ctx = canvas.getContext('2d');
      if (!ctx) return Sky;
      cloudSprites = [buildCloudSprite(1201), buildCloudSprite(2402), buildCloudSprite(3603)];
      cloudScratch = cloudSprites.map(function (sp) { return makeCanvas(sp.width, sp.height); });
      moonSprite = buildMoonSprite();

      try {
        mediaQuery = root.matchMedia ? root.matchMedia('(prefers-reduced-motion: reduce)') : null;
      } catch (e) { mediaQuery = null; }
      reducedMedia = !!(mediaQuery && mediaQuery.matches);
      boundMedia = function (ev) { reducedMedia = !!ev.matches; syncLoop(); };
      if (mediaQuery) {
        if (mediaQuery.addEventListener) mediaQuery.addEventListener('change', boundMedia);
        else if (mediaQuery.addListener) mediaQuery.addListener(boundMedia);
      }

      boundResize = function () {
        if (resizeQueued) return;
        resizeQueued = true;
        var done = function () {
          resizeQueued = false;
          resize();
          render(0, false);
        };
        if (root.requestAnimationFrame) root.requestAnimationFrame(done);
        else done();
      };
      if (root.addEventListener) {
        root.addEventListener('resize', boundResize);
        root.addEventListener('orientationchange', boundResize);
      }
      boundVis = function () {
        if (document.hidden) stopLoop();
        else { publish(false); startLoop(); if (reduced()) render(0, false, true); }
      };
      if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('visibilitychange', boundVis);
      }

      resize();
      render(0, false);
      publish(true);
      startLoop();
      return Sky;
    },

    setOverride: function (hour) {
      if (hour === null || hour === undefined) {
        override = null;
        anchorHour = realHour();            // back to the real clock
        anchorMs = Date.now();
      } else {
        var h = Number(hour);
        if (!isFinite(h)) return Sky;
        override = wrap24(h);
        anchorHour = override;              // speed != 1 advances from here
        anchorMs = Date.now();
      }
      publish(false);                       // 4/s throttle + trailing edge
      if (ctx && (reduced() || (typeof document !== 'undefined' && document.hidden))) {
        render(0, false, true);             // static sky still tracks the scrub
      }
      return Sky;
    },

    setSpeed: function (mult) {
      var m = Number(mult);
      if (!isFinite(m)) return Sky;
      var h = currentHour();                // re-anchor so time never jumps
      speed = clamp(m, 0, 100000);
      if (override === null && speed === 1) {
        anchorHour = realHour();            // auto + 1x = the real clock
      } else {
        anchorHour = h;
      }
      anchorMs = Date.now();
      publish(false);
      if (ctx && reduced()) render(0, false, true);
      return Sky;
    },

    now: function () {
      return payloadOf(snapshot());
    },

    // Weather mood. Lead: Sol.Sky.setWeather(Sol.Settings.get('sky.weather','auto'))
    // in applySkySettings (core's sky.* onChange already routes changes here).
    setWeather: function (w) {
      var v = typeof w === 'string' ? w.toLowerCase() : '';
      if (WEATHERS.indexOf(v) < 0) return Sky;   // invalid: keep current mood
      weatherSetting = v;
      publish(true);                             // vars + listeners at once
      if (ctx && (reduced() || (typeof document !== 'undefined' && document.hidden))) {
        render(0, false, true);                  // static sky tracks the mood
      }
      return Sky;
    },

    getWeather: function () {
      var snap = snapshot();
      return { setting: snap.weatherSetting, effective: snap.weather, season: snap.season };
    },

    weathers: WEATHERS.slice(),

    // true/false force the aurora (Settings/testing); null/'auto' restores
    // the occasional date-seeded clear nights.
    setAurora: function (b) {
      auroraOverride = (b === null || b === undefined || b === 'auto') ? null : !!b;
      publish(true);
      if (ctx && (reduced() || (typeof document !== 'undefined' && document.hidden))) {
        render(0, false, true);
      }
      return Sky;
    },

    onChange: function (fn) {
      if (typeof fn !== 'function') return function () {};
      listeners.push(fn);
      return function () {
        var i = listeners.indexOf(fn);
        if (i >= 0) listeners.splice(i, 1);
      };
    },

    frame: function () {
      var snap = publish(true);             // vars + listeners, synchronously
      if (ctx) {
        if (!W || !H) resize();
        render(0, false, true);
      }
      return payloadOf(snap);
    },

    setScrubbing: function (bool) {
      scrubbing = !!bool;
      if (scrubbing) startLoop();
      return Sky;
    },

    setReducedMotion: function (bool) {
      reducedManual = !!bool;
      syncLoop();
      return Sky;
    }
  };

  root.Sol.Sky = Sky;
})();
