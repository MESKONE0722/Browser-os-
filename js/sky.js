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
 *   Sol.Sky.setScrubbing(bool)    raise fps cap to 30 while scrubbing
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
 * Perf: fps tiers — 30 scrubbing/easing/weather-crossfade, 15 steady
 * precip/aurora, 8 idle, 2 while a maximized window covers the desktop or
 * a window is being dragged/resized (read-only DOM check, throttled; the
 * 30fps transition tier always wins so scrubbing behind glass stays
 * smooth). Hills/pines/village pre-render to an offscreen band keyed by
 * quantized palette+size (frame()/static renders paint direct, exact).
 * DPR 1.0 on coarse-pointer/<=720px else min(devicePixelRatio,1.5), x0.75
 * render scale on large viewports (>1.15MP CSS px — the scene is soft
 * gradients/sprites, so the upscale is invisible), ~3.4MP backing-store
 * cap, loop pauses while document.hidden, CSS vars only rewritten when
 * their values actually change, cloud tints/gradients cached,
 * reduced-motion = static frame re-rendered on override/speed/resize.
 * No DOM access at load; classic script.
 * Polish-2: sky/sun/cloud/hill/accent interpolate in Oklab (ink/glass/
 * onAccent stay sRGB-linear so the contrast flip is unchanged), the sky
 * gradient is a 17-stop smootherstep ramp under a faint dither tile (no
 * banding), scrubbing auto-detects rapid setOverride calls (Settings slider
 * never calls setScrubbing) and eases the displayed hour ~80ms time-constant
 * so time never jumps — frame() always snaps, keeping screenshots exact.
 * Weather changes crossfade their mood params + precip over ~700ms in the
 * live loop (frame()/reduced-motion snap); ink/glass still never move.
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
  function smoother(t) { t = clamp(t, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); }

  /* Oklab interpolation for the sky channels: sRGB-linear mixes go muddy and
   * step visibly through dawn/dusk (blue->orange passes through grey-brown);
   * Oklab keeps the hue path clean and the luminance ramp even, so scrubbing
   * reads as one continuous sky. Ink/glass/onAccent deliberately stay on the
   * old sRGB mix — their contrast flip must not move. */
  function srgbToLin(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  function linToSrgb(v) {
    v = clamp(v, 0, 1);
    return 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
  }
  function rgbToLab(c) {
    var r = srgbToLin(c[0]), g = srgbToLin(c[1]), b = srgbToLin(c[2]);
    var l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    var m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    var s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    ];
  }
  function labToRgb(lab) {
    var l = lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2];
    var m = lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2];
    var s = lab[0] - 0.0894841775 * lab[1] - 1.2914855480 * lab[2];
    l = l * l * l; m = m * m * m; s = s * s * s;
    return [
      linToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      linToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      linToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)
    ];
  }
  function mixLab(aLab, bLab, t) {
    return labToRgb([
      aLab[0] + (bLab[0] - aLab[0]) * t,
      aLab[1] + (bLab[1] - aLab[1]) * t,
      aLab[2] + (bLab[2] - aLab[2]) * t
    ]);
  }
  // Mix two rgb triples perceptually (gradient stops, glow tints).
  function mixRgbLab(a, b, t) { return mixLab(rgbToLab(a), rgbToLab(b), t); }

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
  // Channels mixed in Oklab; ink/glass/onAccent stay sRGB (contrast contract).
  var LAB_KEYS = { top: 1, mid: 1, horizon: 1, sun: 1, accent: 1, cloud: 1, hillFar: 1, hillNear: 1 };
  KF.forEach(function (k) {
    k.rgb = {}; k.lab = {};
    COLOR_KEYS.forEach(function (key) {
      k.rgb[key] = hexRgb(k[key]);
      if (LAB_KEYS[key]) k.lab[key] = rgbToLab(k.rgb[key]);
    });
  });

  // Interpolate every channel at hour h. Ink+glass use a sharpened t so the
  // light<->dark flip crosses quickly; accent slightly sharpened to avoid mud.
  // Sky channels get a mild smootherstep blend so dawn/dusk ease in/out of
  // each keyframe instead of changing speed abruptly at the joins.
  function sample(h) {
    h = wrap24(h);
    var i = 0;
    while (i < KF.length - 2 && h >= KF[i + 1].h) i++;
    var a = KF[i], b = KF[i + 1];
    var t = clamp((h - a.h) / (b.h - a.h), 0, 1);
    var tFlip = smoothstep(0.43, 0.57, t);
    var tAccent = smoothstep(0.25, 0.75, t);
    var tSky = t + (smoother(t) - t) * 0.45;
    var out = { rgb: {} };
    COLOR_KEYS.forEach(function (key) {
      if (LAB_KEYS[key]) {
        out.rgb[key] = mixLab(a.lab[key], b.lab[key], key === 'accent' ? tAccent : tSky);
      } else {
        out.rgb[key] = mix(a.rgb[key], b.rgb[key], tFlip);
      }
      out[key] = rgbHex(out.rgb[key]);
    });
    out.cloudA = a.cloudA + (b.cloudA - a.cloudA) * tSky;
    out.star = a.star + (b.star - a.star) * tSky;
    out.glow = a.glow + (b.glow - a.glow) * tSky;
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
  // Live-loop weather crossfade: params + precip alphas lerp over ~700ms so
  // clear->rain (or the auto mood flipping at midnight) melts instead of
  // popping. frame()/reduced-motion/hidden snap (blend cleared there).
  // Params never include ink/glass/onAccent/accent, so contrast is untouched
  // at every point of the blend, not just at the endpoints.
  var weatherBlend = null;   // {fromP,toP,fromRain,fromSnow,toEff,startMs}
  function blendedWeather(eff) {
    var target = WEATHER_PARAMS[eff] || WEATHER_PARAMS.clear;
    var rain = eff === 'rain' ? 1 : 0, snow = eff === 'snow' ? 1 : 0;
    if (!weatherBlend || weatherBlend.toEff !== eff) {
      return { params: target, rain: rain, snow: snow, active: false };
    }
    var k = clamp((Date.now() - weatherBlend.startMs) / 700, 0, 1);
    k = smoother(k);
    if (k >= 1) { weatherBlend = null; return { params: target, rain: rain, snow: snow, active: false }; }
    var p = {}, key;
    for (key in target) p[key] = weatherBlend.fromP[key] + (target[key] - weatherBlend.fromP[key]) * k;
    return {
      params: p,
      rain: weatherBlend.fromRain + (rain - weatherBlend.fromRain) * k,
      snow: weatherBlend.fromSnow + (snow - weatherBlend.fromSnow) * k,
      active: true
    };
  }
  function startWeatherBlend(fromEff, toEff) {
    if (fromEff === toEff) return;
    var cur = blendedWeather(fromEff);          // capture mid-blend state
    weatherBlend = {
      fromP: cur.params, fromRain: cur.rain, fromSnow: cur.snow,
      toEff: toEff, startMs: Date.now()
    };
  }
  function applyWeather(s, eff, p) {
    p = p || WEATHER_PARAMS[eff] || WEATHER_PARAMS.clear;
    if (!weatherBlend && eff === 'clear') return s;   // baseline untouched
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
  var displayHour = null;         // eased hour actually rendered (live loop)
  var easeUntilMs = 0;            // ease displayHour toward target until then
  var autoScrubUntilMs = 0;       // rapid setOverride burst = scrubbing (30fps)
  var lastOverrideMs = 0;
  var lastRenderEff = null;       // effective weather last rendered (auto flip)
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
  var cloudTintKeys = [];         // per-layer quantized tint (skip re-tint)
  var ditherPattern = null, flakeSprite = null, glowDotSprite = null;
  var skyGradCache = { key: '', grad: null }, vignetteCache = { key: '', grad: null };
  var hillsCache = { key: '', canvas: null };   // offscreen hills/pines/village band
  var lastPrecipActive = false, lastAuroraActive = false;  // steady-motion fps tier
  var coveredOrDrag = false, coveredCheckMs = 0;  // maximized-cover / drag-class, throttled
  var pointerDrag = false;                      // pointer down on a titlebar/resize grip
  var resizeQueued = false;
  var boundResize = null, boundVis = null, mediaQuery = null, boundMedia = null;
  var boundPointerDown = null, boundPointerUp = null;
  var resizeObserver = null, boundVisualViewport = null;

  function realHour() {
    var d = new Date();
    return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600 + d.getMilliseconds() / 3600000;
  }
  function currentHour() {
    if (override !== null && speed === 1) return override;      // frozen scrub
    return wrap24(anchorHour + (Date.now() - anchorMs) / 3600000 * speed);
  }
  function reduced() { return reducedMedia || reducedManual; }
  function snapshot(hourArg) {
    var h = hourArg === undefined ? currentHour() : wrap24(hourArg);
    var s = sample(h);
    var nowDate = new Date();
    var season = seasonOf(nowDate);
    var eff = weatherSetting === 'auto' ? autoWeather(nowDate) : weatherSetting;
    var blend = blendedWeather(eff);
    applyWeather(s, eff, blend.params);
    s.weather = eff;
    s.season = season;
    s.precipRain = blend.rain;                  // crossfade alphas (0..1)
    s.precipSnow = blend.snow;
    var aur = auroraInfo(h, blend.active ? 'clear' : eff, nowDate);
    // Aurora is clear-sky only at rest (starMul<=0.28 in every other mood);
    // mid-crossfade it fades with the incoming cloud cover instead of popping.
    aur.intensity *= clamp((blend.params.starMul - 0.28) / 0.72, 0, 1);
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
            publish(false, Date.now() < easeUntilMs && loopWanted());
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
  function publish(force, skipVars) {
    var snap = snapshot();
    // While the live loop is easing the displayed hour toward a scrub target,
    // the render owns the vars (glass follows the visible sky, no pop-then-
    // catch-up); listeners still hear the target hour immediately.
    if (!skipVars) writeVars(snap._s, force);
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
  // Ordered-noise dither tile: drawn over the sky gradient at low alpha in
  // 'overlay' so 8-bit gradient banding (worst in dawn/dusk blues) breaks up
  // into invisible grain. Seeded, so frame() stays pixel-stable.
  function buildDitherPattern(g) {
    var c = makeCanvas(128, 128), cg = c.getContext('2d');
    var img = cg.createImageData(128, 128), r = rng(424242), i, v;
    for (i = 0; i < img.data.length; i += 4) {
      v = 104 + Math.floor(r() * 48);           // around overlay-neutral 128
      img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v; img.data[i + 3] = 255;
    }
    cg.putImageData(img, 0, 0);
    return g.createPattern(c, 'repeat');
  }
  function buildSoftDot(size, stops) {
    var c = makeCanvas(size, size), g = c.getContext('2d');
    var grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    stops.forEach(function (st) { grad.addColorStop(st[0], st[1]); });
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    return c;
  }

  /* ---------------- sizing ---------------- */
  function computeDpr() {
    var coarse = false;
    try { coarse = root.matchMedia && root.matchMedia('(pointer: coarse)').matches; } catch (e) { /* noop */ }
    var d = (coarse || W <= 720) ? 1.0 : Math.min(root.devicePixelRatio || 1, 1.5);
    // 0.75x render scale on large viewports: the sky is soft gradients,
    // blurred sprites and silhouettes under glass, so the CSS upscale is
    // visually indistinguishable while raster area (the idle cost driver,
    // PERF.md) drops ~44%. Small/coarse viewports keep full resolution —
    // there the pixels are few and stars/pines are proportionally bigger.
    if (W * H > 1150000) d *= 0.75;
    // Cap the backing store (~3.4MP): a 4K/ultrawide window at 1.5x would
    // otherwise repaint 8MP+ of gradient/clouds every frame for a backdrop.
    if (W * H * d * d > 3400000) d = Math.max(0.5, Math.sqrt(3400000 / (W * H)));
    return d;
  }
  // Returns true when the backing store actually changed size.
  function resize() {
    if (!canvas) return false;
    var w = canvas.clientWidth || root.innerWidth || 0;
    var h = canvas.clientHeight || root.innerHeight || 0;
    if (!w || !h) return false;
    W = w; H = h;
    var nextDpr = computeDpr();
    // RO fires once on observe; also catches same-CSS-size DPR changes
    // (window dragged to another monitor) via the dpr comparison.
    if (canvas.width === Math.round(W * nextDpr) &&
        canvas.height === Math.round(H * nextDpr) && dpr === nextDpr) return false;
    dpr = nextDpr;
    var pw = Math.round(W * dpr), ph = Math.round(H * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    skyGradCache.key = ''; vignetteCache.key = '';
    return true;
  }

  /* ---------------- rendering ---------------- */
  // Four parallax depths: a high wispy sheet barely moves, the near bank
  // drifts fastest and darkest — the speed/size/alpha spread is the depth.
  var CLOUD_LAYERS = [
    { y: -0.02, wFrac: 0.95, speed: 2,  alpha: 0.20, lighten: 0.52, phase: 0.31 },
    { y: 0.04,  wFrac: 1.15, speed: 4,  alpha: 0.34, lighten: 0.38, phase: 0.13 },
    { y: 0.15,  wFrac: 1.35, speed: 9,  alpha: 0.48, lighten: 0.14, phase: 0.57 },
    { y: 0.28,  wFrac: 1.70, speed: 16, alpha: 0.60, lighten: -0.16, phase: 0.81 }
  ];

  function drawClouds(s, t) {
    if (!cloudSprites) return;
    var scale = clamp(W / 1400, 0.55, 1.3);
    CLOUD_LAYERS.forEach(function (layer, li) {
      var dw = W * layer.wFrac, dh = dw * (280 / 640);
      var tint = layer.lighten >= 0
        ? mixRgbLab(s.rgb.cloud, [255, 255, 255], layer.lighten)
        : mixRgbLab(s.rgb.cloud, s.rgb.top, -layer.lighten);
      // Tint the white sprite into the scratch canvas, then tile it drifting.
      // Tint is quantized and cached: at a steady hour the tint is identical
      // frame after frame, so idle frames skip 4 full sprite re-tints.
      var sc = cloudScratch[li];
      var tintKey = (Math.round(tint[0] / 3) << 16) |
                    (Math.round(tint[1] / 3) << 8) | Math.round(tint[2] / 3);
      if (cloudTintKeys[li] !== tintKey) {
        cloudTintKeys[li] = tintKey;
        var sg = sc.getContext('2d');
        sg.clearRect(0, 0, sc.width, sc.height);
        sg.globalCompositeOperation = 'source-over';
        sg.drawImage(cloudSprites[li], 0, 0);
        sg.globalCompositeOperation = 'source-in';
        sg.fillStyle = rgbHex(tint);
        sg.fillRect(0, 0, sc.width, sc.height);
        // Baked underside shading (source-atop): crowns catch light, bases
        // sit in shadow — free at draw time because it rides the tint cache.
        sg.globalCompositeOperation = 'source-atop';
        var shade = sg.createLinearGradient(0, 0, 0, sc.height);
        shade.addColorStop(0, 'rgba(255,255,255,0.16)');
        shade.addColorStop(0.55, 'rgba(255,255,255,0)');
        shade.addColorStop(1, 'rgba(10,14,34,0.30)');
        sg.fillStyle = shade;
        sg.fillRect(0, 0, sc.width, sc.height);
        sg.globalCompositeOperation = 'source-over';
      }

      var drift = s.weather === 'rain' ? 1.7 : s.weather === 'snow' ? 0.55 : 1;
      var travel = (t * layer.speed * drift * scale + layer.phase * dw) % dw;
      // Barely-there vertical bob, slower on far layers (parallax in y too).
      var y = H * layer.y - dh * 0.18 +
              Math.sin(t * (0.045 + li * 0.02) + li * 1.7) * 3.5 * scale;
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

  // Hills + pine rows + village lights: everything in this band is a pure
  // function of palette + size (village flicker is frozen at FRAME_T phase
  // per lamp, preserving the per-lamp variation frame() always showed), so
  // the live loop pre-renders it once to an offscreen band and drawImages
  // it per frame. paintHills draws in CSS-pixel coords into any context
  // whose transform maps them (the band context offsets by -top).
  function paintHills(g, s) {
    var horizonY = H * 0.84;
    // Smooth ridge: quadratic through segment midpoints (no polyline facets
    // catching light along the silhouette).
    function ridgePath(ridgeFn, base, amp) {
      var seg = 72, i, x, y, px, py;
      g.beginPath();
      g.moveTo(-4, H + 4);
      px = -4; py = base + ridgeFn(0) * amp;
      g.lineTo(px, py);
      for (i = 1; i <= seg; i++) {
        x = i / seg * W; y = base + ridgeFn(i / seg) * amp;
        g.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
        px = x; py = y;
      }
      g.lineTo(W + 4, py);
      g.lineTo(W + 4, H + 4);
      g.closePath();
    }
    // Atmospheric haze pooling above the far ridge.
    var haze = g.createLinearGradient(0, horizonY - H * 0.10, 0, horizonY + H * 0.05);
    haze.addColorStop(0, rgba(s.rgb.horizon, 0));
    haze.addColorStop(1, rgba(s.rgb.horizon, 0.20));
    g.fillStyle = haze;
    g.fillRect(0, horizonY - H * 0.10, W, H * 0.15);

    // Gradient faces: crest catches sky light, slope falls into shadow.
    var farBase = horizonY + H * 0.015, farAmp = H * 0.030;
    var farGrad = g.createLinearGradient(0, farBase - farAmp * 1.5, 0, H);
    farGrad.addColorStop(0, rgba(mixRgbLab(s.rgb.hillFar, s.rgb.horizon, 0.30), 0.90));
    farGrad.addColorStop(0.45, rgba(s.rgb.hillFar, 0.92));
    farGrad.addColorStop(1, rgba(mix(s.rgb.hillFar, s.rgb.hillNear, 0.55), 0.96));
    g.fillStyle = farGrad;
    ridgePath(ridgeFar, farBase, farAmp);
    g.fill();

    var nearBase = H * 0.905, nearAmp = H * 0.034;
    var nearGrad = g.createLinearGradient(0, nearBase - nearAmp * 1.5, 0, H);
    nearGrad.addColorStop(0, rgbHex(mixRgbLab(s.rgb.hillNear, s.rgb.horizon, 0.16)));
    nearGrad.addColorStop(0.5, s.hillNear);
    nearGrad.addColorStop(1, rgbHex(mix(s.rgb.hillNear, [0, 0, 0], 0.38)));
    g.fillStyle = nearGrad;
    ridgePath(ridgeNear, nearBase, nearAmp);
    g.fill();

    // Pine silhouettes: a small pale row on the far ridge, then the near
    // row — each batched into a single path/fill.
    var unit = clamp(H / 900, 0.5, 1.25);
    function treeRow(ridgeFn, base, amp, sizeMul, stride, offset) {
      g.beginPath();
      for (var i = offset; i < TREES.length; i += stride) {
        var tr = TREES[i];
        var x = tr.x * W;
        var y = base + ridgeFn(tr.x) * amp + 2;
        var th = 22 * tr.size * unit * sizeMul, tw = th * 0.42;
        g.moveTo(x, y - th);
        g.lineTo(x - tw / 2, y);
        g.lineTo(x + tw / 2, y);
        g.closePath();
        g.rect(x - 1, y - 2, 2, 4);
      }
      g.fill();
    }
    g.fillStyle = rgba(mix(s.rgb.hillFar, [0, 0, 0], 0.22), 0.75);
    treeRow(ridgeFar, farBase, farAmp, 0.55, 2, 1);
    g.fillStyle = rgba(mix(s.rgb.hillNear, [0, 0, 0], 0.35), 0.9);
    treeRow(ridgeNear, nearBase, nearAmp, 1, 1, 0);

    // Village lights on the near slope, fading in with the stars: a soft
    // halo sprite under every third lamp, cores batched by flicker bucket.
    if (s.star > 0.03) {
      var buckets = [[], [], []];
      LIGHTS.forEach(function (l, i) {
        var ridgeY = nearBase + ridgeNear(l.x) * nearAmp;
        var y = ridgeY + (H - ridgeY) * l.depth;
        var tw = 0.80 + 0.20 * Math.sin(FRAME_T * 0.9 + l.phase);  // frozen per-lamp phase (cacheable)
        if (glowDotSprite && i % 3 === 0) {
          var gs = 15 * unit * (0.8 + 0.4 * l.depth);
          g.globalAlpha = 0.55 * s.star * tw;
          g.drawImage(glowDotSprite, l.x * W - gs / 2, y - gs / 2, gs, gs);
          g.globalAlpha = 1;
        }
        buckets[Math.min(2, Math.floor(tw * 3))].push([l.x * W, y]);
      });
      buckets.forEach(function (pts, bi) {
        if (!pts.length) return;
        g.fillStyle = 'rgba(255,214,150,' +
          (0.75 * s.star * (0.72 + bi * 0.14)).toFixed(3) + ')';
        g.beginPath();
        pts.forEach(function (p) {
          g.moveTo(p[0] + 1.4, p[1]);
          g.arc(p[0], p[1], 1.4, 0, Math.PI * 2);
        });
        g.fill();
      });
    }
  }

  function drawHills(s, exact) {
    // frame()/reduced-motion/static: paint direct — one-off renders stay
    // pixel-exact, no quantized-cache reuse.
    if (exact || typeof document === 'undefined') { paintHills(ctx, s); return; }
    var top = Math.max(0, Math.floor(H * 0.74) - 2);   // haze starts at 0.74H
    var bandH = H - top;
    // Keyed by size + quantized palette: at a steady hour every frame hits;
    // real-time palette drift rebuilds only when a channel moves >=4/255
    // (hills lagging the sky by <4/255 is invisible), and a scrub rebuild
    // repaints only this ~26%-height band, not the full screen.
    function q(c) { return (c[0] >> 2) + ',' + (c[1] >> 2) + ',' + (c[2] >> 2); }
    var key = W + 'x' + H + '@' + dpr + '|' + q(s.rgb.horizon) + '|' +
              q(s.rgb.hillFar) + '|' + q(s.rgb.hillNear) + '|' +
              Math.round(s.star * 48);
    if (hillsCache.key !== key || !hillsCache.canvas) {
      var pw = Math.max(1, Math.round(W * dpr));
      var ph = Math.max(1, Math.round(bandH * dpr));
      if (!hillsCache.canvas) hillsCache.canvas = makeCanvas(pw, ph);
      else if (hillsCache.canvas.width !== pw || hillsCache.canvas.height !== ph) {
        hillsCache.canvas.width = pw; hillsCache.canvas.height = ph;
      }
      var g = hillsCache.canvas.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, -top * dpr);
      g.clearRect(0, top, W, bandH);
      paintHills(g, s);
      hillsCache.key = key;
    }
    ctx.drawImage(hillsCache.canvas, 0, top, W, bandH);
  }

  // Aurora ribbons: additive sine curtains in the upper sky. Pure function
  // of t, so frame() freezes a representative wave.
  function drawAurora(intensity, t) {
    if (intensity <= 0.02) return;
    var breathe = 0.80 + 0.20 * Math.sin(t * 0.35);
    // Slow hue drift green <-> teal so the curtain feels alive, not printed.
    var hueK = 0.5 + 0.5 * Math.sin(t * 0.11);
    var topCol = mix([90, 255, 180], [70, 240, 215], hueK);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (var i = 0; i < 3; i++) {
      var baseY = H * (0.07 + i * 0.075);
      var amp = H * (0.035 + i * 0.012);
      var drop = H * (0.20 - i * 0.035);
      var speed = 0.22 + i * 0.07, phase = i * 2.1;
      var edgeY = (function (baseY, amp, speed, phase) {
        return function (x, dy) {
          return baseY + dy +
            Math.sin(x * 4.4 + t * speed + phase) * amp +
            Math.sin(x * 9.7 - t * speed * 1.6 + phase * 2) * amp * 0.38;
        };
      })(baseY, amp, speed, phase);
      var grad = ctx.createLinearGradient(0, baseY - amp, 0, baseY + drop);
      var a = intensity * breathe * (0.30 - i * 0.07);
      grad.addColorStop(0, rgba(topCol, a));
      grad.addColorStop(0.45, 'rgba(60,220,210,' + (a * 0.55).toFixed(3) + ')');
      grad.addColorStop(1, 'rgba(140,90,255,0)');
      ctx.fillStyle = grad;
      // Segmented fill with a sin^1.5 envelope: the curtain tapers to
      // nothing at both screen edges instead of being guillotined by them,
      // and brightness ripples along its length like real ray structure.
      var seg = 48, j, x0, x1, env;
      for (j = 0; j < seg; j++) {
        x0 = j / seg; x1 = (j + 1.02) / seg;      // hair overlap, no seams/stripes
        env = Math.pow(Math.sin(Math.PI * (j + 0.5) / seg), 1.5) *
              (0.86 + 0.14 * Math.sin((j / seg) * 17 + t * 0.6 + phase));
        ctx.globalAlpha = clamp(env, 0, 1);
        ctx.beginPath();
        ctx.moveTo(x0 * W, edgeY(x0, 0));
        ctx.lineTo(x1 * W, edgeY(x1, 0));
        ctx.lineTo(x1 * W, edgeY(x1, drop) + Math.sin(x1 * 13 + t * 0.5 + phase) * amp * 0.5);
        ctx.lineTo(x0 * W, edgeY(x0, drop) + Math.sin(x0 * 13 + t * 0.5 + phase) * amp * 0.5);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      // Bright rim along the lead ribbon's top edge — the sharp lower border
      // is the most recognisable aurora feature.
      if (i === 0) {
        ctx.strokeStyle = rgba(topCol, a * 0.55);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (j = 0; j <= 44; j++) {
          var xr = j / 44;
          if (j === 0) ctx.moveTo(xr * W, edgeY(xr, 0));
          else ctx.lineTo(xr * W, edgeY(xr, 0));
        }
        ctx.stroke();
        // Vertical rays hanging from the rim, alpha-bucketed into 3 strokes.
        var rayBuckets = [[], [], []];
        for (j = 0; j <= 46; j++) {
          var x = j / 46;
          var rayA = Math.pow(Math.sin(Math.PI * x), 1.5) *
                     (0.5 + 0.5 * Math.sin(x * 29 + t * 0.9));
          rayBuckets[Math.min(2, Math.floor(rayA * 3))].push(x);
        }
        rayBuckets.forEach(function (xs, bi) {
          if (!xs.length) return;
          ctx.strokeStyle = 'rgba(140,255,205,' + (a * (0.02 + bi * 0.03)).toFixed(3) + ')';
          ctx.lineWidth = 3;
          ctx.beginPath();
          xs.forEach(function (x) {
            var ray = drop * (0.55 + 0.45 * Math.sin(x * 21 + t * 0.8));
            ctx.moveTo(x * W, edgeY(x, 0));
            ctx.lineTo(x * W + W * 0.012, edgeY(x, 0) + ray);
          });
          ctx.stroke();
        });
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
    // Particle count scales with viewport area (sqrt, so phones still read
    // as weather but don't pay desktop particle counts).
    var areaK = clamp(Math.sqrt((W * H) / (1400 * 900)), 0.45, 1.1);
    var rainA = s.precipRain === undefined ? (s.weather === 'rain' ? 1 : 0) : s.precipRain;
    var snowA = s.precipSnow === undefined ? (s.weather === 'snow' ? 1 : 0) : s.precipSnow;
    if (rainA > 0.01) {
      // Two depth layers + a slow gust that bends the slant: far drops are
      // short/faint/slow, near drops long/bright/fast.
      var gust = 0.16 + 0.10 * Math.sin(t * 0.45) + 0.05 * Math.sin(t * 1.3);
      var night = s.star > 0.45;
      var count = Math.round(165 * areaK);
      [[0.55, 0.85, 0.45], [1, 1.25, 1]].forEach(function (layer) {
        var frac = layer[0], widthMul = layer[1], alphaMul = layer[2];
        ctx.strokeStyle = night
          ? 'rgba(185,212,255,' + (0.36 * rainA * alphaMul).toFixed(3) + ')'
          : 'rgba(64,96,138,' + (0.38 * rainA * alphaMul).toFixed(3) + ')';
        ctx.lineWidth = 1.15 * unit * widthMul;
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (i = 0; i < count; i++) {
          p = PRECIP[i % PRECIP.length];
          if ((p.size < 0.55) !== (frac < 1)) continue;   // depth by seed
          y = ((p.y + t * (0.55 + 0.5 * p.speed) * (frac < 1 ? 0.8 : 1.1)) % 1) * (H + 48) - 24;
          x = ((p.x + t * 0.018 + p.y * gust * 0.12) % 1) * (W + 48) - 24;
          var len = (11 + p.speed * 18) * unit * (frac < 1 ? 0.7 : 1.15);
          ctx.moveTo(x, y);
          ctx.lineTo(x - len * gust, y + len);
        }
        ctx.stroke();
      });
      // Low rain veil over the hills.
      var veil = ctx.createLinearGradient(0, H * 0.55, 0, H);
      veil.addColorStop(0, 'rgba(150,175,205,0)');
      veil.addColorStop(1, 'rgba(150,175,205,' + (0.13 * rainA).toFixed(3) + ')');
      ctx.fillStyle = veil;
      ctx.fillRect(0, H * 0.55, W, H * 0.45);
    }
    if (snowA > 0.01) {
      // Three depth buckets; the largest flakes are soft sprites (out of
      // focus, near camera), the rest batched arcs at bucket alpha.
      var snowCount = Math.round(PRECIP.length * areaK);
      var buckets = [[], [], []];
      for (i = 0; i < snowCount; i++) {
        p = PRECIP[i % PRECIP.length];
        y = ((p.y + t * (0.035 + 0.05 * p.speed)) % 1) * (H + 24) - 12;
        x = p.x * W + Math.sin(t * (0.6 + p.speed * 0.5) + p.phase) * 14 * unit +
            Math.sin(t * 0.3 + p.phase * 2) * 6 * unit;
        buckets[p.size < 0.45 ? 0 : p.size < 0.8 ? 1 : 2]
          .push([x, y, (0.8 + p.size * 2.4) * unit]);
      }
      buckets.forEach(function (pts, bi) {
        if (bi === 2 && flakeSprite) {
          ctx.globalAlpha = 0.85 * snowA;
          pts.forEach(function (pt) {
            var d = pt[2] * 3.4;
            ctx.drawImage(flakeSprite, pt[0] - d / 2, pt[1] - d / 2, d, d);
          });
          ctx.globalAlpha = 1;
          return;
        }
        ctx.fillStyle = 'rgba(255,255,255,' +
          ((bi === 0 ? 0.45 : 0.68) * snowA).toFixed(3) + ')';
        ctx.beginPath();
        pts.forEach(function (pt) {
          ctx.moveTo(pt[0] + pt[2], pt[1]);
          ctx.arc(pt[0], pt[1], pt[2], 0, Math.PI * 2);
        });
        ctx.fill();
      });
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

  // Multi-stop glow falloff (near-exponential): a 2-stop radial gradient
  // shows a visible disc edge; these stops melt into the sky.
  function glowStops(grad, rgb, peak) {
    grad.addColorStop(0, rgba(rgb, peak));
    grad.addColorStop(0.18, rgba(rgb, peak * 0.55));
    grad.addColorStop(0.38, rgba(rgb, peak * 0.28));
    grad.addColorStop(0.62, rgba(rgb, peak * 0.10));
    grad.addColorStop(1, rgba(rgb, 0));
    return grad;
  }

  function render(dtMs, fromLoop, forceVars) {
    if (!ctx || !W || !H) return;
    // Eased displayed hour (live loop only): scrub targets are approached
    // with an ~80ms time constant along the shortest wrap path, so dragging
    // the Settings slider — or jumping auto<->manual — glides instead of
    // stepping at the fps cap. frame()/static renders snap (deterministic).
    var targetHour = currentHour();
    if (fromLoop && displayHour !== null &&
        (scrubbing || Date.now() < easeUntilMs)) {
      var delta = ((targetHour - displayHour + 36) % 24) - 12;
      if (Math.abs(delta) < 0.0015) {
        displayHour = targetHour;
      } else {
        displayHour = wrap24(displayHour +
          delta * (1 - Math.exp(-Math.max(dtMs, 1) / 80)));
      }
    } else {
      displayHour = targetHour;
    }
    var snap = snapshot(displayHour), s = snap._s, h = snap.hour;
    // Auto-weather midnight flip crossfades like a manual change.
    if (fromLoop && lastRenderEff !== null && snap.weather !== lastRenderEff &&
        !weatherBlend) {
      startWeatherBlend(lastRenderEff, snap.weather);
      snap = snapshot(displayHour); s = snap._s; h = snap.hour;
    }
    lastRenderEff = snap.weather;
    var t = fromLoop ? animT : FRAME_T;   // deterministic frame()/static sky
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var horizonY = H * 0.84;

    // Sky gradient: 17 smootherstep-spaced stops (no kink at the old
    // 0.45/0.80 joins, no luminance steps), cached by palette+height, then
    // a faint dither pass to break up 8-bit banding.
    var below = mixRgbLab(s.rgb.horizon, s.rgb.hillNear, 0.55);
    var gradKey = s.top + s.mid + s.horizon + rgbHex(below) + '|' + H;
    if (skyGradCache.key !== gradKey) {
      skyGradCache.key = gradKey;
      var grad = ctx.createLinearGradient(0, 0, 0, H);
      for (var gi = 0; gi <= 16; gi++) {
        var gy = gi / 16, gc;
        if (gy < 0.45) gc = mixRgbLab(s.rgb.top, s.rgb.mid, smoother(gy / 0.45));
        else if (gy < 0.80) gc = mixRgbLab(s.rgb.mid, s.rgb.horizon, smoother((gy - 0.45) / 0.35));
        else gc = mixRgbLab(s.rgb.horizon, below, (gy - 0.80) / 0.20);
        grad.addColorStop(gy, rgbHex(gc));
      }
      skyGradCache.grad = grad;
    }
    ctx.fillStyle = skyGradCache.grad;
    ctx.fillRect(0, 0, W, H);
    if (ditherPattern) {
      ctx.save();
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = 0.14;
      ctx.fillStyle = ditherPattern;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    // Stars: subtle twinkle (never fully off — blinking stars read as
    // noise), batched into alpha buckets x warm/cool = <=8 fills, plus a
    // faint cross sparkle on the few brightest.
    if (s.star > 0.01) {
      var starBuckets = {};
      var sparkles = [];
      STARS.forEach(function (st) {
        var tw = reduced() ? 0.88
          : 0.80 + 0.14 * Math.sin(t * st.speed + st.phase) +
            0.06 * Math.sin(t * st.speed * 2.7 + st.phase * 1.7);
        var a = s.star * tw * (1 - st.y * 0.55) * (0.55 + st.rad * 0.32);
        if (a <= 0.015) return;
        var bk = (st.warm > 0.78 ? 'w' : 'c') + Math.min(3, Math.floor(a * 4));
        (starBuckets[bk] = starBuckets[bk] || []).push(st);
        if (st.rad > 1.55 && a > 0.65) sparkles.push([st, a]);
      });
      Object.keys(starBuckets).forEach(function (bk) {
        var alpha = (parseInt(bk.slice(1), 10) + 0.5) / 4;
        ctx.fillStyle = bk[0] === 'w'
          ? 'rgba(255,236,200,' + alpha.toFixed(3) + ')'
          : 'rgba(230,238,255,' + alpha.toFixed(3) + ')';
        ctx.beginPath();
        starBuckets[bk].forEach(function (st) {
          ctx.moveTo(st.x * W + st.rad, st.y * H);
          ctx.arc(st.x * W, st.y * H, st.rad, 0, Math.PI * 2);
        });
        ctx.fill();
      });
      if (sparkles.length) {
        ctx.strokeStyle = 'rgba(235,242,255,' + (0.22 * s.star).toFixed(3) + ')';
        ctx.lineWidth = 1;
        ctx.beginPath();
        sparkles.forEach(function (sp) {
          var st = sp[0], len = st.rad * 2.5;
          ctx.moveTo(st.x * W - len, st.y * H);
          ctx.lineTo(st.x * W + len, st.y * H);
          ctx.moveTo(st.x * W, st.y * H - len);
          ctx.lineTo(st.x * W, st.y * H + len);
        });
        ctx.stroke();
      }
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

    // Dawn/dusk glow around the sun (even just below the horizon): an
    // elliptical wash hugging the horizon under a rounder core — real
    // twilight spreads sideways along the horizon, not in a circle.
    if (s.glow > 0.01) {
      var gy2 = Math.min(sunY, horizonY);
      var gr = Math.max(W, H) * 0.62;
      ctx.save();
      ctx.translate(sunX, gy2);
      ctx.scale(1, 0.52);
      var glow = ctx.createRadialGradient(0, 0, 0, 0, 0, gr);
      glow.addColorStop(0, rgba(s.rgb.sun, 0.46 * s.glow));
      glow.addColorStop(0.22, rgba(mixRgbLab(s.rgb.sun, s.rgb.horizon, 0.5), 0.30 * s.glow));
      glow.addColorStop(0.5, rgba(s.rgb.horizon, 0.15 * s.glow));
      glow.addColorStop(0.78, rgba(s.rgb.horizon, 0.05 * s.glow));
      glow.addColorStop(1, rgba(s.rgb.horizon, 0));
      ctx.fillStyle = glow;
      ctx.fillRect(-gr, -gr, gr * 2, gr * 2);
      ctx.restore();
    }

    // Moon: calendar phase (lit limb + terminator), alpha follows star
    // visibility so cloud/rain/snow dim it with the stars. The dark limb
    // stays as a faint disc (earthshine) so new moon still reads.
    if (s.star > 0.02 && moonSprite && moonF >= 0 && moonF <= 1) {
      var mr = clamp(Math.min(W, H) * 0.045, 20, 44);
      var illum = snap.moon.illumination;
      var halo = glowStops(
        ctx.createRadialGradient(moonX, moonY, mr * 0.4, moonX, moonY, mr * 3.4),
        [220, 228, 255], 0.30 * s.star * (0.25 + 0.75 * illum));
      ctx.fillStyle = halo;
      ctx.fillRect(moonX - mr * 3.4, moonY - mr * 3.4, mr * 6.8, mr * 6.8);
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
      // Soft terminator: two faint strokes along the lit-limb path take the
      // razor edge off the clip (a real terminator is a gradient, not a cut).
      ctx.strokeStyle = 'rgba(210,220,255,' + (0.10 * clamp(s.star * 1.15, 0, 1)).toFixed(3) + ')';
      ctx.lineWidth = 2.4;
      moonLitPath(moonX, moonY, mr, snap.moon.phase);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(210,220,255,' + (0.18 * clamp(s.star * 1.15, 0, 1)).toFixed(3) + ')';
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(moonX, moonY, mr, 0, Math.PI * 2); ctx.stroke();
    }

    // Sun disc + halo (drawn before hills so it sets behind them).
    if (sunF > -0.04 && sunF < 1.04) {
      var sr = clamp(Math.min(W, H) * 0.038, 18, 40);
      var haloR = sr * (4.2 + s.glow * 2.4);
      var sunHalo = glowStops(
        ctx.createRadialGradient(sunX, sunY, sr * 0.5, sunX, sunY, haloR),
        s.rgb.sun, 0.55);
      ctx.fillStyle = sunHalo;
      ctx.fillRect(sunX - haloR, sunY - haloR, haloR * 2, haloR * 2);
      // Soft limb: an outer gradient ring feathers the disc edge into the
      // halo instead of a hard circle stamped on the sky.
      var limb = ctx.createRadialGradient(sunX, sunY, sr * 0.82, sunX, sunY, sr * 1.22);
      limb.addColorStop(0, rgba(s.rgb.sun, 0.85));
      limb.addColorStop(1, rgba(s.rgb.sun, 0));
      ctx.fillStyle = limb;
      ctx.beginPath(); ctx.arc(sunX, sunY, sr * 1.22, 0, Math.PI * 2); ctx.fill();
      var disc = ctx.createRadialGradient(sunX - sr * 0.3, sunY - sr * 0.3, sr * 0.1, sunX, sunY, sr);
      disc.addColorStop(0, '#fffdf4');
      disc.addColorStop(0.55, rgbHex(mixRgbLab(s.rgb.sun, [255, 255, 255], 0.45)));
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

    // Steady-motion flags for the loop's fps tier (next tick reads these).
    lastPrecipActive = s.precipRain > 0.01 || s.precipSnow > 0.01;
    lastAuroraActive = snap._auroraIntensity > 0.02;

    drawClouds(s, t);
    drawBirds(s, h, t);
    drawHills(s, !fromLoop);
    drawPrecip(s, t);

    // Gentle vignette for depth (lighter by day so chrome stays bright),
    // cached by size + quantized star level.
    var vgKey = W + 'x' + H + '|' + Math.round(s.star * 20);
    if (vignetteCache.key !== vgKey) {
      vignetteCache.key = vgKey;
      var vg = ctx.createRadialGradient(W / 2, H * 0.42, Math.min(W, H) * 0.35, W / 2, H * 0.5, Math.max(W, H) * 0.85);
      vg.addColorStop(0, 'rgba(4,6,20,0)');
      vg.addColorStop(1, 'rgba(4,6,20,' + (0.10 + 0.10 * s.star).toFixed(3) + ')');
      vignetteCache.grad = vg;
    }
    ctx.fillStyle = vignetteCache.grad;
    ctx.fillRect(0, 0, W, H);

    writeVars(s, !!forceVars);
    notify(snap, false);
  }

  /* ---------------- loop ---------------- */
  function loopWanted() {
    return !!ctx && !reduced() && !(typeof document !== 'undefined' && document.hidden);
  }
  // Is the desktop effectively covered — a maximized window spanning the
  // viewport (below the topbar), or a window mid-drag/resize by class?
  // Read-only DOM peek, throttled to 5/s and only on the non-transition
  // path: querySelector is cheap, and getBoundingClientRect only forces
  // layout if something already dirtied it. No coupling to the WM — class
  // names + geometry only, and a miss just means the idle tier.
  function refreshCovered(wallNow) {
    if (wallNow - coveredCheckMs < 200) return coveredOrDrag;
    coveredCheckMs = wallNow;
    coveredOrDrag = false;
    if (typeof document === 'undefined' || !document.querySelector) return coveredOrDrag;
    try {
      if (document.querySelector(
            '.win.win-dragging, .win.win-resizing, .win.dragging, .win.resizing')) {
        coveredOrDrag = true;
        return coveredOrDrag;
      }
      var el = document.querySelector('.win.maximized, .win.is-maximized, .win.win-maximized');
      if (el && root.innerWidth && root.innerHeight) {
        var r = el.getBoundingClientRect();
        // Tolerances absorb the window open/maximize scale animation
        // (a mid-animation maximized window sits inset a few %); a
        // snapped half-window (50% wide) never passes.
        coveredOrDrag = r.left <= root.innerWidth * 0.03 &&
                        r.width >= root.innerWidth * 0.94 &&
                        r.height >= root.innerHeight * 0.78 &&
                        r.bottom >= root.innerHeight * 0.94;
      }
    } catch (e) { coveredOrDrag = false; }
    return coveredOrDrag;
  }
  function tick(nowMs) {
    rafId = 0;
    if (!loopWanted()) return;
    rafId = root.requestAnimationFrame(tick);
    // Fps tiers: 30 while scrubbing (explicit or auto-detected), easing to
    // a scrub target, or crossfading weather — transitions stay smooth
    // even behind a maximized window. Else 2 while covered/dragging (the
    // sky is at most a blurred tint then, and drag gets the main thread),
    // 15 for steady precip/aurora motion (unchanged from before), 8 idle
    // (cloud drift/twinkle don't read the difference; battery does).
    var wallNow = Date.now();   // ease/scrub deadlines are wall-clock ms
    var busy = scrubbing || wallNow < autoScrubUntilMs ||
               wallNow < easeUntilMs || !!weatherBlend;
    var fps = busy ? 30
      : (pointerDrag || refreshCovered(wallNow)) ? 2
      : (lastPrecipActive || lastAuroraActive) ? 15
      : 8;
    var capMs = 1000 / fps;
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
      if (resizeObserver) { resizeObserver.disconnect(); resizeObserver = null; }
      if (boundVisualViewport && root.visualViewport) {
        root.visualViewport.removeEventListener('resize', boundVisualViewport);
        boundVisualViewport = null;
      }
      if (mediaQuery && boundMedia) {
        if (mediaQuery.removeEventListener) mediaQuery.removeEventListener('change', boundMedia);
        else if (mediaQuery.removeListener) mediaQuery.removeListener(boundMedia);
      }
      if (boundPointerDown && typeof document !== 'undefined' && document.removeEventListener) {
        document.removeEventListener('pointerdown', boundPointerDown, true);
      }
      if (boundPointerUp && root.removeEventListener) {
        root.removeEventListener('pointerup', boundPointerUp, true);
        root.removeEventListener('pointercancel', boundPointerUp, true);
        root.removeEventListener('blur', boundPointerUp);
      }
      pointerDrag = false;
      coveredOrDrag = false;
      coveredCheckMs = 0;
      stopLoop();

      canvas = canvasEl;
      ctx = canvas.getContext('2d');
      if (!ctx) return Sky;
      cloudSprites = [buildCloudSprite(601), buildCloudSprite(1201),
                      buildCloudSprite(2402), buildCloudSprite(3603)];
      cloudScratch = cloudSprites.map(function (sp) { return makeCanvas(sp.width, sp.height); });
      cloudTintKeys = [];
      moonSprite = buildMoonSprite();
      ditherPattern = buildDitherPattern(ctx);
      flakeSprite = buildSoftDot(32, [[0, 'rgba(255,255,255,0.95)'],
                                      [0.55, 'rgba(255,255,255,0.55)'],
                                      [1, 'rgba(255,255,255,0)']]);
      glowDotSprite = buildSoftDot(48, [[0, 'rgba(255,214,150,0.85)'],
                                        [0.35, 'rgba(255,196,120,0.32)'],
                                        [1, 'rgba(255,196,120,0)']]);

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
          // Only repaint when the backing store really changed; a drag-
          // resize still repaints per rAF, spurious events cost nothing.
          if (resize()) render(0, false);
        };
        if (root.requestAnimationFrame) root.requestAnimationFrame(done);
        else done();
      };
      if (root.addEventListener) {
        root.addEventListener('resize', boundResize);
        root.addEventListener('orientationchange', boundResize);
      }
      // Canvas-box changes that don't resize the window (layout shifts,
      // browser chrome collapsing on mobile) via ResizeObserver +
      // visualViewport; both funnel into the same rAF-coalesced handler.
      if (typeof ResizeObserver !== 'undefined') {
        try {
          resizeObserver = new ResizeObserver(boundResize);
          resizeObserver.observe(canvas);
        } catch (e) { resizeObserver = null; }
      }
      if (root.visualViewport && root.visualViewport.addEventListener) {
        boundVisualViewport = boundResize;
        root.visualViewport.addEventListener('resize', boundVisualViewport);
      }
      boundVis = function () {
        if (document.hidden) stopLoop();
        else { publish(false); startLoop(); if (reduced()) render(0, false, true); }
      };
      if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('visibilitychange', boundVis);
      }
      // Drag heuristic (read-only, passive): a pointer down on a window
      // titlebar or resize grip — not on its buttons/inputs — drops the
      // sky to 2fps until pointerup/cancel/blur, so dragging a glass
      // window over the canvas stops paying sky+blur repaint per move.
      // The .win-dragging class check in refreshCovered is the backstop.
      boundPointerDown = function (e) {
        var t = e && e.target;
        if (!t || typeof t.closest !== 'function') return;
        if (t.closest('button, input, select, textarea, a, [data-no-drag]')) return;
        if (t.closest('.win-titlebar, .win-resize')) pointerDrag = true;
      };
      boundPointerUp = function () { pointerDrag = false; };
      if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('pointerdown', boundPointerDown,
                                  { capture: true, passive: true });
      }
      if (root.addEventListener) {
        root.addEventListener('pointerup', boundPointerUp,
                              { capture: true, passive: true });
        root.addEventListener('pointercancel', boundPointerUp,
                              { capture: true, passive: true });
        root.addEventListener('blur', boundPointerUp);
      }
      hillsCache.key = '';
      lastPrecipActive = false;
      lastAuroraActive = false;

      displayHour = currentHour();
      weatherBlend = null;
      lastRenderEff = null;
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
      // Scrub smoothness: rapid successive overrides (the Settings slider
      // fires these; nothing calls setScrubbing) auto-raise the fps cap, and
      // the live loop eases the displayed hour to the target. Vars are owned
      // by the easing render meanwhile so glass tracks the visible sky.
      var nowMs = Date.now();
      if (nowMs - lastOverrideMs < 300) autoScrubUntilMs = nowMs + 700;
      lastOverrideMs = nowMs;
      if (ctx && loopWanted()) {
        easeUntilMs = nowMs + 900;
        publish(false, true);               // notify target; render owns vars
        startLoop();
      } else {
        publish(false);                     // 4/s throttle + trailing edge
        displayHour = currentHour();
        if (ctx) render(0, false, true);    // static sky still tracks scrub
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
      var prevEff = snapshot().weather;
      weatherSetting = v;
      var nextEff = snapshot().weather;
      if (ctx && loopWanted() && prevEff !== nextEff) {
        startWeatherBlend(prevEff, nextEff);     // ~700ms crossfade in loop
        publish(true, true);                     // listeners now, vars via render
        startLoop();
      } else {
        weatherBlend = null;
        publish(true);                           // vars + listeners at once
        if (ctx && (reduced() || (typeof document !== 'undefined' && document.hidden))) {
          render(0, false, true);                // static sky tracks the mood
        }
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
      // Snap every transition: frame() is the deterministic screenshot path.
      displayHour = currentHour();
      easeUntilMs = 0;
      weatherBlend = null;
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
