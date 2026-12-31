# SolsticeOS — Performance Audit (report only, no code changed)

Snapshot: 2026-12-31 ~04:00 UTC. Files were being edited by parallel agents during
the audit (total grew ~946 KB → ~1,137 KB raw between 03:26 and 04:00 UTC as
whiteboard.js was wired in and sky/games/css grew), so re-run the size table
before quoting it later. Nothing here edits code; every fix names the owning
file:line for the Lead / file owners to apply.

## Headline

- **Transfer (GitHub Pages, gzip): ~286 KB** for everything index.html loads
  (1,137 KB raw). No single file exceeds 100 KB gzip; the top 4 JS files are
  26–32 KB gzip each. JS is 78% of gzip weight, CSS 15%.
- **Time to login is dominated by an artificial 900 ms boot timer**
  (`js/core.js:747`), not by download or parse. Login interactive measured
  (median, contended headless — see caveat) 3.10 s desktop / 2.20 s mobile;
  DOMContentLoaded 1.59 s / 1.20 s. Removing/shortening the splash is the
  single biggest perceived-load win available.
- **Worst runtime hotspot: the sky canvas repaint × backdrop-blur.**
  Idle desktop (1400×900, headless software raster): main-thread TaskDuration
  **3,108 ms per 2,500 ms wall** (>100% — saturated, 5.6 fps rAF) with the sky
  visible, vs **53 ms** with the canvas hidden. Script time is only ~93 ms of
  that; it is paint/raster. 30 backdrop-blur layers sit over the repainting
  canvas (25 desktop icon tiles alone), each forcing a backdrop snapshot +
  blur on every sky frame. Real GPUs will do far better than headless
  software raster, but the cost structure (full-screen repaint at 15 fps
  under 30 blur layers) is the thing to fix, and it is also a battery cost on
  the owner's phone.
- App-open synchronous cost (median desktop): Files 26 ms, Studio (DAW)
  290 ms, Chess 513 ms (163–511 ms across repeat opens; first open pays JIT).
  Chess/Studio create() blocks the main thread — worth a loading state or
  deferred build.
- Guest → desktop grid: 773 ms median desktop / 467 ms mobile (includes FS
  seed + 3 generated JPEG data-URLs + grid/dock/launcher build).

## 1. Load inventory

`index.html` (128 lines) loads, in order:

- Head, render-blocking: `css/os.css` (line 10), `css/apps.css` (line 11).
  One inline bootstrap script (registry stub, lines 13–24), one inline
  boot-failure timer (lines 103–111), favicon is a data-URI SVG (no request).
- End of body, all `defer`, executed in document order before
  DOMContentLoaded (lines 113–126): icons, auth, fs, sky, audio,
  window-manager, apps-a, apps-b, apps-c, apps-d, daw, games, whiteboard,
  core. core.js must stay last (it boots); everything else only registers
  apps / defines namespaces, so order among app files is not load-bearing
  beyond "before core".
- No external requests at all: no fonts, no CDN, no images. 17 requests
  total (HTML + 2 CSS + 14 JS), all same-origin.

Sizes at snapshot (raw / gzip -6, the level Pages-class servers approximate):

| file | raw B | gzip B | lines | % of gzip |
|---|---:|---:|---:|---:|
| js/apps-d.js | 120,854 | 32,389 | 2,299 | 11.3 |
| js/apps-b.js | 124,794 | 31,017 | 2,400 | 10.8 |
| js/apps-a.js | 137,175 | 30,919 | 3,192 | 10.8 |
| js/games.js | 97,145 | 26,457 | 1,825 | 9.3 |
| js/sky.js | 70,847 | 22,563 | 1,553 | 7.9 |
| js/apps-c.js | 88,904 | 22,439 | 2,154 | 7.8 |
| css/apps.css | 115,409 | 21,430 | 1,629 | 7.5 |
| css/os.css | 104,049 | 20,683 | 2,928 | 7.2 |
| js/whiteboard.js | 75,494 | 19,287 | 1,693 | 6.7 |
| js/daw.js | 63,284 | 17,070 | 1,344 | 6.0 |
| js/core.js | 34,874 | 9,919 | 753 | 3.5 |
| js/window-manager.js | 29,764 | 8,219 | 797 | 2.9 |
| js/fs.js | 25,338 | 7,611 | 722 | 2.7 |
| js/auth.js | 21,534 | 6,570 | 591 | 2.3 |
| js/icons.js | 11,014 | 3,908 | 106 | 1.4 |
| js/audio.js | 9,221 | 3,042 | 251 | 1.1 |
| index.html | 7,253 | 2,377 | 128 | 0.8 |
| **Total** | **1,136,953** | **285,900** | | 100 |

- JS subtotal: 909,241 raw / 241,410 gzip. CSS: 219,458 raw / 42,113 gzip.
- Nothing >100 KB gzip. Flag threshold instead: 9 files >15 KB gzip.
- Transfer estimate on GitHub Pages: ~286 KB + ~17 × response headers
  (~0.3 KB each) ≈ **~291 KB cold**. At 1.6 Mbps (Slow 4G) that is ~1.43 s
  of pure transfer; at 10 Mbps ~0.23 s. Repeat visits: Pages serves
  `cache-control: max-age=600` with ETag revalidation, so warm loads within
  10 min transfer ~0; after that, 17 conditional requests. There are no
  hashed filenames, so no immutable caching is possible — a service worker
  or versioned filenames would be needed for true offline/instant repeat
  loads (see recommendations).
- Parse/execute: ~909 KB of classic JS must parse before DOMContentLoaded
  (defer). That, not transfer, is the DCL floor on a phone. 25 apps are
  registered; a guest who opens 2 apps still paid parse for all 25.

## 2. Chromium timing

Method: bundled Playwright Chromium (headless, sandbox launcher), route
intercept `http://os.test/**` → this directory, fresh context per run,
performance.now marks via init-script poller + PerformanceObserver
(longtask, paint). 3 runs per config, median reported. Guest login, then
Files → Studio → Chess opened from desktop icons (synchronous click-handler
cost). Local route serves raw bytes (gzip fulfill breaks in this Chromium
build), so transfer time is *not* in these numbers except the Slow-4G run,
where throughput was scaled ×3.97 (raw/gzip ratio) to simulate gzipped
bytes at 1.6 Mbps / 150 ms RTT.

**Caveat — read before quoting:** the VM was heavily contended by parallel
agents (load average 5–23 on shared cores) and headless Chromium rasters in
software (no GPU). Absolute times are inflated, desktop more than mobile
(bigger canvas/blur area). Treat absolutes as upper bounds and the
*comparisons* (sky on/off, blur on/off, config deltas) as the signal.
Re-run on the owner's phone / a quiet machine for true numbers.

Median of 3 (ms from navigation start):

| metric | desktop 1400×900 | mobile 390×844 | desktop 4× CPU | Slow 4G (1 run) |
|---|---:|---:|---:|---:|
| First contentful paint | 1,308 | 784 | 1,712 | 968 |
| DOMContentLoaded | 1,586 | 1,199 | 3,430 | 1,873 |
| Login interactive (boot gone) | 3,098 | 2,200 | 7,195 | 3,375 |
| Guest click → desktop grid | 773 | 467 | 1,770 | 495 |
| Open Files (sync) | 26 | 106 | 368 | 82 |
| Open Studio/DAW (sync) | 290 | 211 | 906 | 196 |
| Open Chess (sync) | 513 | 221 | 1,810 | 229 |
| Longtasks to desktop+3 apps | 9 (max 585, Σ3,705) | 13 (max 405, Σ1,876) | 16 (max 1,526, Σ9,849) | 9 (max 709) |
| DOM nodes at desktop | 563 | 563 | 563 | — |
| JS heap at desktop | 3.9 MB | 3.5 MB | 3.9 MB | — |

Notes:

- Login − DCL ≈ 1.0–1.5 s: the 900 ms boot timer (`js/core.js:747`) plus
  timer starvation from sky longtasks. On an uncontended machine expect
  login ≈ DCL + 900 ms almost exactly — the splash *is* the wait.
- FCP is gated by the two render-blocking stylesheets (219 KB raw /
  42 KB gzip). Nothing paints until both arrive and parse.
- Longtasks recur every ~300–600 ms from first paint onward, including on
  the login screen — that is the sky frame + blur repaint, not app code
  (see §3). They delay the boot timer, clicks, and typing.
- No page errors in any run. 25 apps registered; 25 desktop icons,
  9 dock buttons, 31 launcher items, 264 SVG nodes at desktop.
- Slow-4G single run landed inside the desktop noise band: at this bundle
  size, CPU/paint — not bandwidth — is the bottleneck except on genuinely
  slow links, where 286 KB gzip ≈ 1.4 s at 1.6 Mbps.

## 3. Runtime hotspots

Idle measurements: 2.5 s windows on the guest desktop, CDP
Performance.getMetrics deltas + rAF sampling (headless software raster —
see caveat; ratios matter, absolutes don't).

| state | rAF fps | frame p50 | TaskDuration / 2.5 s | ScriptDuration |
|---|---:|---:|---:|---:|
| Desktop idle, sky on | 5.6 | 200 ms | **3,108 ms** | 93 ms |
| Desktop idle, sky canvas hidden | 7.2 | 183 ms | **53 ms** | 32 ms |
| 3 windows open (Files/Studio/Chess) | 2.4 | 617 ms | 2,632 ms | 518 ms |
| 3 windows, backdrop-filter forced off | 5.6 | 183 ms | 2,685 ms | — |
| Mobile 390×844 idle, sky on | 51.6 | 16.7 ms | 932 ms | 122 ms |

Interpretation:

- **Sky repaint is ~98% of idle main-thread cost** at desktop size
  (3,108 → 53 ms when hidden). Script is trivial (93 ms); the cost is
  rasterizing a full-screen 1400×900 canvas (gradients, stars, clouds,
  hills, vignette — `js/sky.js` render(), ~line 754+) at the 15 fps cap
  (`js/sky.js:1308`, 30 fps while scrubbing) *and* re-blurring every
  backdrop-filter layer above it each frame. Layout/style recalc is ~0
  (2 events) — this is pure paint.
- **Backdrop-blur census: 30 layers at idle desktop, 32 with 3 windows.**
  25 × `.desktop-icon-art` blur(12px) (one per app icon, `css/os.css:2164`),
  `.desktop-head` blur(12px), topbar + dock blur(18px), toast, apps-hint,
  and each `.win` blur(18px) saturate(1.3) (`css/os.css:661`, `--blur:18px`
  at `css/os.css:77`) over 520K–627K px² per window. Forcing blur off with
  3 windows doubled fps (2.4 → 5.6) in software raster; on GPU the win is
  smaller but still real, and every layer re-blurs whenever the sky moves.
- **Desktop grid:** 25 icons is not a DOM problem (563 nodes total, heap
  3.9 MB). It is a *blur-layer* problem: 25 tiny glass tiles over an
  animated canvas. Removing blur from icon tiles (keep the tint) deletes
  25 of 30 layers at zero visual cost over a busy sky.
- **Window drag:** scripted 40-step drag of Files, longtask observer on:
  desktop p50 frame 283 ms, 93/93 frames >50 ms, ~70 longtasks of
  110–570 ms during the drag; 4× CPU p50 600 ms. Almost all of that is the
  same sky+blur repaint (dragging a blur(18px) window over a repainting
  canvas re-blurs the window's whole backdrop every move), compounded by
  `applyGeometry` writing left/top/width/height per pointermove
  (`js/window-manager.js:166`) — layout-affecting properties instead of
  transform. In headless this looks catastrophic; on GPU it will feel
  merely heavy. Both fixes (pause/slow sky during drag; transform-based
  drag) are cheap.
- **Open/close cycle:** Chess open+close ×5: 511/399/171/167/163 ms sync
  (first-open JIT + create cost, then ~165 ms steady). Studio window is
  509 DOM nodes; Files 180; Chess 178. DOM total with 3 windows: ~1,440.
- **localStorage after guest login:** 38,181 chars total (~76 KB UTF-16):
  `solstice:fs:guest` 38,050 chars, of which **34,225 chars are 3 seeded
  JPEG data-URLs** (640×400 sky photos generated in `seedSkyPhotos`,
  `js/core.js:530`, stored by `js/fs.js`). Session/settings keys are
  negligible (131 chars). No quota risk now, but every FS save re-serializes
  the whole tree including those data-URLs, and the seed runs on the
  guest→desktop path. Seeded FS itself is 6 files, no other data-URLs.
- Canvas backing store: 1400×900 desktop (dpr 1 here; capped 1.5,
  `js/sky.js:641`), 390×844 mobile (coarse pointer → dpr 1.0). Mobile idle
  is comparatively healthy (51.6 fps) precisely because the canvas is
  3.8× fewer pixels — confirming pixel count × blur is the cost driver.

## 4. Recommendations, ranked by impact / effort

For the Lead (index.html) and file owners. No preload/preconnect advice:
everything is same-origin on Pages, the browser's preload scanner already
finds all 16 subresources from index.html, and preconnect to your own
origin saves nothing. `modulepreload` does not apply (classic scripts).

1. **Cut the boot splash** — `js/core.js:747` (900 ms → ~250 ms, or skip
   entirely when a session exists / on repeat visit). Impact: −650–900 ms
   to login, the largest single perceived-load win. Effort: one line.
2. **Stop paying sky+blur cost when nobody can see it** — `js/sky.js:1308`
   and the loop: drop cap 15 → 8 fps idle (sky motion is slow; clouds/
   twinkle won't notice), pause or 2 fps while a maximized window covers
   the desktop and during window drag/resize, keep 30 fps only while
   scrubbing. Impact: idle main-thread cost roughly halves per halving;
   drag smoothness. Effort: small, sky owner.
3. **Delete backdrop-blur from the 25 icon tiles** (keep tint/border) —
   `css/os.css:2164` `.desktop-icon-art`; consider the same for
   `.desktop-head`. 30 → 4 blur layers at idle. Impact: large paint win
   over animated sky, esp. software raster / low-end GPU. Effort: CSS only.
4. **Pre-render static sky layers** — `js/sky.js` render(): gradient,
   hills, vignette, star field change only with time-of-day bucket /
   resize; cache them to an offscreen canvas and drawImage + dynamic
   bits (clouds, birds, sun/moon, precip) per frame. Or render the whole
   sky at 0.5× backing resolution and upscale (it's a soft gradient scene;
   CSS already stretches it). Impact: biggest raw frame-cost cut.
   Effort: medium, sky owner.
5. **Reduce window blur radius** — `--blur: 18px` (`css/os.css:77`) →
   10–12px; blur cost scales with radius and area, windows are the largest
   layers (0.5M+ px²). Visual difference over a sky is minimal.
   Effort: one variable. (Pairs with #3.)
6. **Lazy-load app bundles** — feasible with the classic-script registry:
   keep icons/auth/fs/sky/audio/window-manager/core eager (~92 KB gzip,
   login+desktop shell), move apps-a…d/daw/games/whiteboard (~165 KB gzip,
   58% of transfer and most of parse) behind a stub: core's openApp
   (`js/core.js:216`) already centralizes launching, and registerApp
   (`index.html:17`) already dedupes by id — a manifest mapping app id →
   script file + a `loadScript()` promise in openApp, with desktop icons
   rendered from manifest metadata (id/title/icon/category) instead of
   Sol.apps, is a contained change. First open of an app then pays
   ~17–32 KB gzip fetch+parse (show the window shell immediately).
   Impact: DCL/login parse roughly halves; cold transfer to login
   ~286 → ~120 KB gzip. Effort: medium (core + index.html + manifest);
   do it after #1–#3, and only if DCL on a real phone still hurts.
   Cheaper halfway step: `fetchpriority`/order — move core.js earlier is
   not possible (it boots), but nothing else in index.html order matters.
7. **Chess/Studio create() blocking** — `js/games.js:470` createChess
   (~165–513 ms sync), `js/daw.js` create (~290 ms, 509 nodes). Open the
   window shell first, build content in a rAF/idle callback, or split
   engine/board construction. Impact: click feedback feels instant.
   Effort: small–medium per app owner.
8. **Transform-based window drag** — `js/window-manager.js:166`
   applyGeometry: during drag, write `transform: translate()` and commit
   left/top on drop. Avoids layout per pointermove. Effort: small–medium,
   WM owner. (Blur repaint during drag is the bigger term — see #2.)
9. **Seeded photos** — `js/core.js:530`: generate at 480×300 / quality
   0.75 (≈half the 34 KB data-URL weight), or defer seeding to idle after
   desktop renders so guest→grid doesn't pay canvas JPEG encodes.
   Effort: small.
10. **Repeat-visit caching** — Pages max-age=600 + unhashed names means
    revalidation of 17 files every 10 min. A tiny service worker
    (cache-first for css/js, network-first for index.html, version bump
    in the SW file) makes repeat loads instant and offline-capable;
    must be careful with stale-code risk during active development —
    gate it behind the version string already in index.html line 6.
    Effort: medium. Defer until the build stabilizes.
11. **CSS weight** — 42 KB gzip render-blocking. Splitting apps.css to
    load after first paint (media=print onload trick or JS inject post-
    login) risks unstyled windows; better: audit for dead rules as the
    design settles. Low priority; FCP is timer/paint-bound, not CSS-bound,
    on broadband.
12. **Minification** — no build step exists; a minify pass would save
    roughly 25–35% of JS/CSS gzip (~70–90 KB) but breaks the
    edit-and-push workflow and line-level debugging for 18 parallel
    agents. Not recommended now; revisit if lazy-loading (#6) is rejected
    and phone DCL still hurts.

### What is already good

- Zero external requests, zero webfonts, data-URI favicon, inline SVG icons.
- All scripts `defer`, registry stub inline, core last — correct order.
- Sky already caps fps, pauses when hidden, caps dpr, respects
  reduced-motion; mobile dpr forced to 1.0.
- Heap 3.9 MB, DOM 563 nodes at desktop — no bloat there.
- localStorage footprint tiny apart from seeded photos; FS quota handling
  exists in js/fs.js.

### Reproduce

Playwright (bundled) + route-intercept `http://os.test/**` →
`~/workspace/browser-os`, fresh context per run, marks for boot-gone /
login-interactive / grid-rendered, PerformanceObserver longtask+paint,
CDP Performance.getMetrics for idle TaskDuration, Emulation
setCPUThrottlingRate(4) and Network.emulateNetworkConditions for the
throttled runs. Sizes: `stat` + `gzip -6 -c | wc -c` per file.
