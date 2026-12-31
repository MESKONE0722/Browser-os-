# SolsticeOS — Round 2 Plan (PLAN PLAN, before code)

Date: 2026-12-30 night EST. Deadline ~03:18 EST Dec 31.
Owner direction: Round 1 (TidalOS) scrapped entirely at the owner's word — dead-feeling
buttons, garbage design/apps, beginner level. This is a from-scratch rebuild.
Final spec: 18 agents, "One sky" concept, DAW + chess required, 18–24 real
apps, every button real-browser verified, zero console errors, then push to
MESKONE0722/Browser-os-.

## 0. Round 1 teardown findings (so Round 2 does not repeat them)

Verified in real headless Chromium (Playwright + sandbox Chromium, files served
via route interception as HTTP, desktop 1400×900 + mobile 390×844 touch):
- Dock/launcher clicks DID open windows in Chromium; no JS console errors.
- **Desktop icons were dead on single tap by design**: single click only
  selected, opening required double-click/double-tap (`dblclick` + touchend
  timing). On a phone that reads as "none of the buttons work."
- Windows cascaded clipped under the topbar (titlebars half-hidden).
- Design/apps were judged beginner/garbage by the owner; DOM-stub tests
  (159/159) never exercised real clicks, so none of this was caught.
Round 2 rules derived: **single tap/click opens everything, everywhere**;
windows always fully reachable; real-browser click-through of every button is
the ship gate, not unit tests.

## 1. Concept — "One sky"

SolsticeOS. There is exactly one sky. It lives on a full-screen canvas behind
everything: gradient, sun/moon on an arc, stars, drifting clouds, horizon glow,
all driven by time of day (real clock by default; user can scrub/override in
Settings and from the topbar sky pill). The desktop IS the sky. Every window is
glass: translucent, backdrop-blurred, tinted by the current sky palette, so the
same continuous sky shows through every window — move a window and different
parts of the one sky show through it (true parallax, because the sky is behind,
not painted per-window). Dock, launcher, login, menus use the same glass +
palette. CSS variables (`--sky-top`, `--sky-mid`, `--sky-horizon`, `--glass`,
`--glass-border`, `--ink`, `--accent`, `--sun`) are updated by the sky engine
as time passes; chrome follows dawn/day/dusk/night automatically. Text ink
flips for contrast (dark ink on bright day sky, light ink at night) — contrast
checked at all four phases.

Sky engine (Backend 3, `js/sky.js`): canvas render loop (rAF, pauses when tab
hidden, respects reduced-motion), keyframed palettes at 0/5/6.5/8/12/17/18.5/
20/24h interpolated, sun/moon position on arc, star field with twinkle fading
by daylight, 3 cloud layers (soft radial blobs) drifting at different speeds,
shooting star occasionally at night, horizon silhouette (distant hills/rooftops
line) for depth. API below. Performance: one canvas, devicePixelRatio capped
at 1.5, no per-window canvases.

## 2. Architecture

Static site, **no build step, no ES modules** (Round 1 lesson: modules add
failure modes; classic scripts with one global namespace load everywhere,
including `file://`). Zero external assets/requests except user-initiated
(Browser app iframe, Weather fetch with offline fallback). All state in
localStorage, namespaced `solstice:`.

Script load order in `index.html` (all `defer`, order preserved):
`js/icons.js` → `js/auth.js` → `js/fs.js` → `js/sky.js` → `js/audio.js` →
`js/window-manager.js` → `js/apps-a.js` → `js/apps-b.js` → `js/apps-c.js` →
`js/apps-d.js` → `js/daw.js` → `js/games.js` → `js/core.js` (init last).

Global namespace: `window.Sol = {}`. Every module attaches to it. No module
may assume another app file's internals; only the contracts below.

### Contracts (binding on all agents)

App registration (frontend agents call this at load):
```js
Sol.registerApp({
  id: 'files', title: 'Files', icon: 'folder', category: 'System',
  keywords: 'browse documents',           // launcher search
  width: 860, height: 560,                // default window size (clamped)
  singleton: true,                        // optional, default true
  create(ctx) { return { el, onClose, onFocus, onResize }; } // el required
});
```
`ctx`: `{ user, fs, settings, notify(title, body), openApp(id, args),
audio, sky, args, win: { setTitle(t), close(), focus() } }`.

- **Auth** (`Sol.Auth`, Backend 1): `listUsers()`, `createUser(name, pass)`,
  `login(name, pass)` → `{ok, user|error}`, `logout()`, `currentUser()`,
  `deleteUser(name, pass)`. Salted SHA-256 via crypto.subtle with synchronous
  FNV fallback (file:// / non-secure contexts must still work). Built-in
  `guest` (no password). Session persists across reload.
- **FS** (`Sol.FS`, Backend 2): per-user tree in localStorage.
  `init(user)`, `root()`, `get(id)`, `children(id)`, `createFolder(parentId,name)`,
  `createFile(parentId,name,content)`, `write(id,content)`, `read(id)`,
  `rename(id,name)`, `remove(id)`, `move(id,newParentId)`, `search(query)`,
  `pathOf(id)`, `usageBytes()`. Node: `{id,name,type:'folder'|'file',content?,
  mime?,created,modified,children?}`. Seeded folders + starter files per user.
  Quota errors return `{ok:false,error}` — never throw into UI.
- **Settings** (Lead, in core): `Sol.Settings.get(key,fallback)`,
  `set(key,value)`, `onChange(fn)`; per-user persisted.
- **Sky** (`Sol.Sky`, Backend 3): `init(canvas)`, `setOverride(hour|null)`,
  `setSpeed(multiplier)`, `now()` → `{hour, phase, palette}`,
  `onChange(fn)`. Writes CSS vars on `:root`.
- **Audio** (`Sol.Audio`, Backend 4): lazy AudioContext (created on first user
  gesture only). `ensure()`, `master` gain, `note({freq|midi, time, dur, type,
  gain, cutoff})`, `drum(type, time, gain)` (kick/snare/hat/clap via noise+
  osc), `setVolume(v)`. Shared by DAW + Music.
- **WindowManager** (`Sol.WM`, Frontend 1): `init(layerEl, callbacks)`,
  `open({appId,title,icon,content,width,height,onClose,onFocus})` → win handle
  `{id, el, bodyEl, close, minimize, restore, maximizeToggle, focus, setTitle}`,
  `list()`, `get(appId)`, `closeAll()`. Drag (pointer events, touch ok),
  8-edge resize, minimize/maximize/close buttons (real `<button>`s,
  aria-labels), snap to edges/top, cascade that never goes under topbar or
  off-screen, mobile: windows full-bleed sheet style. Focus raises z.
- **Icons** (`Sol.icon(name,size)`, Designer 2): inline SVG strings, consistent
  24px grid, stroke style. Names needed: folder, file, text, terminal, globe,
  paint, image, music, calculator, clock, weather, note, task, mail, map,
  code, sheet, monitor, store, settings, help, daw, chess, snake, mine, grid,
  search, plus, trash, download, play, pause, stop, record, save, chevron,
  sun, moon, star, cloud, wifi, battery, user, lock, logout, x, minus, square,
  arrow-left, arrow-right, refresh, home, heart, bolt, wave.

### Shell (Lead, `index.html` + `js/core.js`)
Boot splash (brief, skippable by click) → login (user cards, create account,
guest, clock, sky behind) → desktop: sky canvas, topbar (logo/launcher, active
app, sky pill showing phase+time — click opens Settings sky section, clock —
click opens Clock, user menu), desktop icons (**single click/tap opens**),
dock (launcher + pinned + running dots, single click opens/focuses, right-click
menu), launcher overlay (search, categories, keyboard), context menus, toasts,
Alt+Tab / Ctrl+K, lock/logout. Every control a real button with aria-label.

## 3. Design system (Designers 1–2)

- Identity: glass over one sky. No purple-gradient AI slop, no flat gray boxes.
- Type: system stack with strong hierarchy; display serif for OS name/login
  clock only. Sizes: 12/13/14/16/20/28.
- Glass: `backdrop-filter: blur(18px) saturate(1.3)`, tint from `--glass`,
  1px `--glass-border`, radius 16 windows / 12 cards / 10 controls, layered
  shadows, focus ring `--accent`.
- Buttons: `.btn`, `.btn-primary`, `.btn-ghost`, `.btn-icon`, `.chip`,
  `.field input`, `.toolbar`, `.sidebar`, `.list-row`, `.card`, `.menu`,
  `.seg` (segmented), `.switch`, `.slider` — defined in `css/os.css`
  (Designer 1: shell+system) and `css/apps.css` (Designer 2: app interiors).
  Apps use these classes; app-specific classes prefixed per app (`.files-…`).
- Motion: 160–240ms ease, window open scale/fade, dock magnification subtle,
  reduced-motion respected.
- Responsive: ≤720px windows become sheets, dock shrinks/scrolls, desktop
  icons grid 4-col, touch targets ≥40px.
- Contrast: ink variables flip by sky phase; checked dawn/day/dusk/night.

## 4. Apps — 24, all real, no placeholders, no dead controls

| # | App | Owner | Real depth required |
|---|-----|-------|---------------------|
| 1 | Files | F2 | sidebar places, grid/list, search, sort, rename/delete/new folder/file, preview pane, path breadcrumb, open-with routing |
| 2 | Text Editor | F2 | tabs, open/save to FS, find/replace, word count, line numbers, unsaved guard |
| 3 | Notes | F2 | note list, pin, search, autosave to FS, colors |
| 4 | Tasks | F2 | lists, add/check/delete, due dates, filters, persisted |
| 5 | Terminal | F3 | real FS commands (ls/cd/cat/echo/mkdir/touch/rm/pwd/clear/help/neofetch), history ↑↓, tab-complete |
| 6 | Settings | F3 | sky time scrub + auto, speed, accent, glass opacity, dock size/position, clock 24h, volume, account, storage usage, reset |
| 7 | System Monitor | F3 | real browser stats: cores, memory (if exposed), storage estimate, FPS meter, uptime, battery (if exposed), live graphs |
| 8 | App Store | F3 | catalog of all apps, pin/unpin to dock+desktop, install = adds shortcut (persisted), categories, search |
| 9 | Help / About | F3 | shortcuts, about, sky explanation, version |
| 10 | Browser | F4 | URL bar, back/forward/reload, bookmarks persisted, sandboxed iframe, blocked-site message |
| 11 | Paint | F4 | brush/pencil/eraser/fill/shapes, color+size, undo/redo, save PNG to Pictures, open from FS |
| 12 | Photos | F4 | gallery from FS Pictures + generated sky photos, viewer, zoom, delete, set as… (sky snapshot) |
| 13 | Music | F4 | WebAudio generative tracks + playlist, play/pause/seek-ish, visualizer canvas, volume |
| 14 | Calculator | F5 | full keypad + keyboard, history tape, %/±/√/x², safe parser (no eval) |
| 15 | Clock | F5 | world clock, calendar month view, stopwatch, timer with alarm |
| 16 | Weather | F5 | Open-Meteo fetch if online (city search), simulated fallback offline, hourly+daily, sky-synced backdrop note |
| 17 | Mail | F5 | local inbox simulation: folders, read/compose/send-to-self/drafts, persisted, seeded messages |
| 18 | Maps | F5 | canvas-drawn stylized city map, pan/zoom, search places, pins, routes (drawn path), day/night follows sky |
| 19 | Code Editor | F5 | edit HTML/CSS/JS, Run preview iframe, console capture, save to FS, examples |
| 20 | Spreadsheet | F5 | grid, formulas (=SUM/AVG/cell refs), format, save/load FS, CSV export |
| 21 | Studio (DAW) | B4+F4* | step sequencer 16 steps × drum tracks, piano roll (1 octave+, synth), tempo/swing, play/record (live keys), presets, export WAV (OfflineAudioContext) + save project to FS |
| 22 | Chess | F6 | legal moves only, vs simple AI (minimax depth 2–3) + 2-player, captures, check/checkmate/stalemate, move list, undo, flip, promotion |
| 23 | Snake | F6 | canvas, keyboard+touch, score/high score persisted, speed levels |
| 24 | Minesweeper | F6 | difficulties, flags (right-click/long-press), timer, win/lose, first-click safe |

*DAW: Backend 4 owns `js/audio.js` + `js/daw.js` (engine+app); F4 owns other
media apps. Cut rule (owner): any app that cannot be made fully working is cut
and replaced; final count stays 18–24 working apps.

## 5. Agent assignments (18 total)

1. **Lead** (me): PLAN.md, index.html, js/core.js shell, settings, integration,
   AGENT-LOG.md, verification runs, GitHub push.
2. **Backend 1**: js/auth.js
3. **Backend 2**: js/fs.js
4. **Backend 3**: js/sky.js (One Sky engine)
5. **Backend 4**: js/audio.js + js/daw.js (Studio DAW)
6. **Frontend 1**: js/window-manager.js
7. **Frontend 2**: js/apps-a.js (Files, Editor, Notes, Tasks)
8. **Frontend 3**: js/apps-b.js (Terminal, Settings, Monitor, Store, Help)
9. **Frontend 4**: js/apps-c.js (Browser, Paint, Photos, Music)
10. **Frontend 5**: js/apps-d.js (Calculator, Clock, Weather, Mail, Maps, Code, Spreadsheet)
11. **Frontend 6**: js/games.js (Chess, Snake, Minesweeper)
12. **Designer 1**: css/os.css (design system + shell + windows + dock/launcher/login)
13. **Designer 2**: js/icons.js + css/apps.css (app interior components)
14. **Tester 1**: tests/clickthrough.mjs (real Chromium, every button/app)
15. **Tester 2**: tests/logic.mjs (auth/fs/chess/calc/sheet/terminal logic in browser)
16. **Tester 3**: tests/mobile-a11y.mjs (mobile viewport taps, contrast, console errors, screenshots)
17. **Quality 1**: plan review BEFORE build; then code review pass
18. **Quality 2**: design/UX review + final polish checklist (QUALITY.md)

File ownership is exclusive: no agent edits another's file. Contracts above are
the interface. Lead integrates and fixes cross-file issues.

## 6. Verification gate (non-negotiable)

Real Chromium via bundled Playwright (`/opt/muse/assets/spaces/ts-runtime/...`)
+ sandbox Chromium launch options from playwright-audit.js; files served to the
browser via route interception as HTTP (sandbox has no direct network/localhost).
Harness must: boot → create account → login → guest login → open every app from
dock/launcher/desktop (single click) → click every visible enabled button in
every app window (with safe handling: close buttons last, destructive confirms
accepted) → type in inputs → drag/resize/minimize/maximize/close windows →
logout/lock → reload and confirm persistence. **Zero console errors, zero
pageerrors.** Screenshots: login, desktop day, desktop night, launcher, DAW,
chess, mobile desktop. DOM-stub tests do not count.
Then push to MESKONE0722/Browser-os- main (snapshot push; stale Round 1 files
removed if tool allows, else overwritten + leftovers reported), verify live URL
serves new version marker (`SolsticeOS` + `data-version`), update AGENT-LOG.md.

## 7. Risks / cut lines

- DAW WAV export + piano roll is the biggest single app; if export slips, ship
  sequencer+synth+presets+project save (still real), note it.
- Weather/Map/Browser depend on network in real use; all must degrade
  gracefully offline with working simulated/local behavior.
- Chess AI depth capped for speed; legality is non-negotiable, strength is not.
- backdrop-filter cost on phones: blur radius reduced ≤720px.

## 8. Contract addendum (Quality 1 review, binding — supersedes §2 where conflict)

Full review: QUALITY-PLAN-REVIEW.md. Verdict approve-with-changes; these P0s land before coding.

**Bootstrap**: `index.html` inline script (Lead) defines `window.Sol={apps:[],registerApp(d){this.apps.push(d)}}` BEFORE any module. Registration is declarative only — no DOM/localStorage access at load. Duplicate id: later registration ignored + console.warn (harness treats warn as failure, so don't). `create(ctx)` may return object or Promise; Lead wraps in try/catch — a throwing app shows error window, never kills shell.

**DOM contract**: IDs: #sky-canvas #boot #login #desktop #topbar #desktop-icons #window-layer #dock #launcher #toasts #context-menu. Stylesheets: css/os.css then css/apps.css. Z-ladder: sky 0, icons 1, windows 10+, launcher 500, topbar 600, dock 600, menus 700, toasts 800, login 900, boot 1000. Selectors: dock/desktop/launcher buttons carry `data-app="<id>"`; every button has aria-label or visible text; destructive buttons carry `data-destructive="1"`.

**Lifecycle**: create returns `{el, onClose?, canClose?()->bool|Promise<bool>, onFocus?, onMinimize?, onRestore?, onResize?(w,h), onArgs?(args)}`. Singleton re-open with args calls onArgs. Close flow: WM asks canClose; false vetoes. Apps MUST clean intervals/listeners/audio in onClose. ctx.win = {setTitle, close, focus, minimize}. Min window 300×220 desktop; content area `overflow:auto` unless app sets `fill:true`. Categories enum: System, Create, Media, Tools, Games, Explore.

**Auth async**: all Auth methods return Promises. Results `{ok:true,user}` / `{ok:false,error}`. Username 2–24 chars `[a-zA-Z0-9 _-]`, case-insensitive unique, display case kept. Password ≥4 chars (guest exempt, guest data persists like others). Lock = back to login, windows kept, session kept; Logout = close all windows + clear session. Delete user (Settings, own account only, password confirm) removes that user's FS/settings/pins keys.

**FS**: all mutations return `{ok:true,node?}` / `{ok:false,error}`; reads return node/null. Name collision → error (caller renames). No moving folder into itself/descendant. Root cannot be renamed/deleted. `Sol.FS.onChange(fn)` fires after any mutation. Seeded tree (exact names): Desktop/, Documents/ (Welcome.txt, Ideas.txt), Pictures/ (3 generated sky PNG data-URLs seeded by Lead at first login if absent), Music/, Downloads/, Projects/ (hello.html). Whole-tree JSON save debounced 250ms.

**Shared UI (Lead, core.js)**: `Sol.esc(s)`, `Sol.fmtBytes(n)`, `Sol.fmtDate(ts)`, `Sol.UI.confirm({title,body,danger})->Promise<bool>`, `Sol.UI.prompt({title,label,value})->Promise<string|null>`, `Sol.UI.menu(x,y,items)`, `Sol.download(name, blobOrText, mime)`. NEVER window.confirm/prompt/alert. Escape ALL user strings (usernames, file names, mail, terminal output, cells) via Sol.esc or textContent.

**Routing/pins/settings**: openApp args for files: `{fileId}`. Open-with: .txt/.md→editor, .png/.jpg→photos (paint if args.edit), .html→code, .csv→spreadsheet, .json→editor. Pins owned by Lead shell, stored in Settings `pins.dock`/`pins.desktop` (arrays of app ids); Store app edits via ctx.settings. Default dock: files, editor, browser, paint, music, daw, terminal, settings. Default desktop: files, editor, notes, paint, photos, daw, chess, settings. Settings keys/defaults: sky.mode='auto'|'manual', sky.hour=12, sky.speed=1, accent=null (sky-driven), glass=0.55 opacity, dock.size='m', clock24=false, volume=0.8, reduceMotion=false. Sky owns --sky-*/--ink/--glass tint; Settings accent overrides --accent only; glass slider sets --glass-alpha only. Dock position: CUT (bottom only).

**Design**: Designer 1 owns shell/window/dock/launcher/login/menu/toast CSS; Designer 2 owns app-interior components; no overlap — shared primitives (.btn/.field/.toolbar/.sidebar/.list-row/.card/.chip/.seg/.switch/.slider) defined ONCE in os.css, apps.css only composes them. Glass min opacity: windows get scrim so text contrast ≥4.5:1 at dawn/dusk worst case; Tester 3 verifies all 4 phases. `-webkit-backdrop-filter` + `@supports` opaque fallback.

**Sky perf**: fps cap 15 (30 during scrub), mobile DPR 1.0 / desktop 1.5, pause hidden tab + when login covered? (sky visible at login too). Phase enum: night|dawn|day|dusk. Palette `{top,mid,horizon,sun,ink,accent,glass}` hex. onChange throttled to 4/s + on phase change. Override persistence via Settings (Lead wires sky↔settings; sky.js itself storage-free). Deterministic: `Sky.setOverride(h)` + `Sky.frame()` renders one frame synchronously for screenshots.

**Audio**: `note({midi|freq,time,dur,type,gain,cutoff,ctx,dest})` and `drum(type,time,gain,ctx,dest)` — ctx/dest default live; DAW export passes OfflineAudioContext. `Sol.Audio.stopAll()`, `now()` (ctx.currentTime), volume 0–1. Context created/resumed only inside user-gesture handlers.

**Scope tiers**: Must-ship 18: Files, Editor, Notes, Tasks, Terminal, Settings, Monitor, Store, Help, Browser, Paint, Photos, Music, Calculator, Clock, DAW, Chess, Snake. Stretch 6 (ship if working, else cut+replace per the owner): Weather, Mail, Maps, Code, Spreadsheet, Minesweeper. Fences: Browser history = own stack (iframe history unreadable cross-origin; blocked sites show message + open-external button); Weather simulated data labeled "simulated" when offline; Maps is stylized canvas, labeled as such; Spreadsheet formulas: +−*/(), refs, SUM/AVG/MIN/MAX only; Chess AI depth ≤3 alpha-beta.

**Storage**: keys `solstice:auth`, `solstice:session`, `solstice:fs:<user>`, `solstice:settings:<user>`, each `{v:1,data}`. Corrupt JSON → backup to `<key>:corrupt` + reseed, never crash. Paint saves JPEG quality .85 max 1280px to respect ~5MB. Reset (Settings) clears only current user keys after confirm.

**Mobile/Safari**: 100dvh, safe-area insets, inputs font-size ≥16px (no iOS zoom), every right-click action also long-press or visible button, feature-detect battery/memory. Single tap opens — no dblclick anywhere.

**A11y**: focus visible, launcher/menu Esc closes + focus returns, aria-live toasts, windows role=dialog aria-label, canvas apps have text status, no color-only state.

**Gate**: clickthrough asserts EFFECTS (window count/title change, app state), not just no-errors. Destructive buttons clicked only in scripted flows with confirm handling. Error allowlist: none for console.error/pageerror; network failures only for Browser/Weather external fetches. Also: multi-user isolation, XSS payload in filename/username renders inert, keyboard-only open/close, relative paths only (Pages subpath), file:// boot smoke.

**Integration**: Lead skeleton (shell+WM+1 app) click-tested first; agents deliver file + summary of exports/deviations; contract changes only via Lead editing this addendum + noting in AGENT-LOG. Feature freeze 02:30 EST, then verification+push. Version marker: `<meta name="solstice-version" content="2.0.0">` + `document.title` contains SolsticeOS.
