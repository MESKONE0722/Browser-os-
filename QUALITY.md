# SolsticeOS — Quality Bar, Design Review & Final Punch-List

Owner: Quality 2 of 18. Living document — Lead updates the checkboxes as
verification runs land; Quality 2 owns the criteria. Sources: `PLAN.md`
(incl. §8 contract addendum, binding) and `QUALITY-PLAN-REVIEW.md`.
Deadline ~03:18 EST Dec 31, 2026. Feature freeze 02:30 EST (PLAN §8).

**The bar in one sentence:** The owner taps anything once, on their phone or PC, and
it visibly does the real thing — no dead buttons, no beginner look, no console
errors — or it does not ship. Round 1 died on exactly this. A button that
clicks without erroring but does nothing is a **failure**, not a pass
(QUALITY-PLAN-REVIEW item 16).

**Sign-off rule:** every P0 box in §1 checked with evidence (harness run,
screenshot, or file:line), every P0 item in §4 cleared or explicitly waived
by Lead in `AGENT-LOG.md` with a reason. "Mostly works" is not a state this
document recognizes.

---

## 1. Ship checklist (derived from PLAN.md — all P0 unless marked P1)

### 1.1 Single-tap / dead-button rule (PLAN §0, §2, §8) — the Round 1 killer
- [ ] Single click/tap opens **everything**: desktop icons, dock icons,
      launcher rows, topbar clock, topbar sky pill, user menu items.
      No `dblclick` handler anywhere in the tree (grep must return zero).
- [ ] Every visible enabled control in every app produces an **observable
      effect** when clicked in real Chromium (window opens, row appears,
      value changes, file exists in FS, sound state changes). Effect
      assertions, not just "no error" (PLAN §8 Gate).
- [ ] Disabled controls look disabled and say why (tooltip/title or adjacent
      text) — a grey button with no explanation reads as dead.
- [ ] No control depends on hover to be discoverable; every right-click
      action (dock menu, Files menu, Minesweeper flag) also has a long-press
      or visible-button path (PLAN §8 Mobile/Safari).
- [ ] Destructive buttons carry `data-destructive="1"`, confirm via
      `Sol.UI.confirm`, and are exercised only in scripted throwaway-user
      flows. Zero `window.confirm/prompt/alert` in the tree (grep).
- [ ] Open→close→reopen every app twice: no leaked intervals, rAF loops,
      listeners, or audio after close; second open behaves like the first.

### 1.2 Zero console errors (PLAN §6, §8 Gate)
- [ ] Full clickthrough in real Chromium: boot → create account → login →
      guest → open every app from dock, launcher, **and** desktop → click
      every button → type in every input → drag/resize/minimize/maximize/
      close → lock → logout → reload. **Zero `console.error`, zero
      pageerrors, zero `console.warn`** (duplicate app id warns — that means
      an app is missing; treat as failure).
- [ ] Error allowlist is empty except external-fetch failures inside
      Browser/Weather. Any allowlisted error is named in `AGENT-LOG.md`
      with a reason. Silent allowlisting = gate theater.
- [ ] One app throwing in `create()` shows an error window; shell survives.
      One script 404/syntax error kills only that file's apps, never a
      white screen.
- [ ] Favicon served (no 404 noise). No external requests on boot/login/
      desktop (zero-asset rule, PLAN §2) — network panel clean until user
      opens Browser/Weather.

### 1.3 App count and depth (PLAN §4, §8 Scope tiers)
- [ ] **18–24 working apps** registered and opening. Must-ship 18 present:
      Files, Editor, Notes, Tasks, Terminal, Settings, Monitor, Store,
      Help, Browser, Paint, Photos, Music, Calculator, Clock, DAW, Chess,
      Snake. Stretch 6 (Weather, Mail, Maps, Code, Spreadsheet,
      Minesweeper) ship only if fully working — a half-broken stretch app
      is cut, not shipped (owner's cut rule). Count is of *working* apps,
      verified by opening each, not of registrations.
- [ ] No placeholder screens, no "coming soon", no lorem ipsum, no seeded
      fake data presented as real (Weather offline data labeled
      "simulated"; Maps labeled stylized).
- [ ] Per-app depth spot-checks (each is a pass/fail, not a vibe):
  - Files: create/rename/delete folder+file, search, sort, breadcrumb,
    preview, open-with routes .txt/.md→Editor, .png/.jpg→Photos,
    .html→Code, .csv→Spreadsheet, .json→Editor (PLAN §8 routing).
  - Editor: tabs, save to FS, find/replace, word count, unsaved-changes
    guard actually vetoes close (`canClose`).
  - Terminal: ls/cd/cat/echo/mkdir/touch/rm/pwd/clear/help/neofetch work
    against the real FS; a file created in Terminal appears in Files
    without reload (`FS.onChange`); history ↑↓, tab-complete.
  - Settings: every control changes something visible immediately (sky
    scrub, accent, glass, dock size, 24h, volume) and persists per user.
  - Monitor: real values or an honest "not exposed by this browser" —
    never `undefined`/`NaN` on screen.
  - Calculator: safe parser, no `eval` (grep); keyboard input; history.
  - Paint: brush/eraser/fill/shapes, undo/redo, save to Pictures (JPEG
    ≤1280px, PLAN §8), reopen from Files/Photos.
  - Browser: own back/forward stack, bookmarks persist, blocked site shows
    message + open-external, sandbox without `allow-same-origin`.
  - Clock: stopwatch, timer alarm fires, world clock, calendar.
  - Store: pin/unpin actually changes dock + desktop and persists.

### 1.4 DAW depth (PLAN §4 #21, §7) — owner-required, protect it
- [ ] 16-step sequencer × drum tracks, play/stop, tempo, swing; playhead
      visibly advances in sync with audible hits.
- [ ] Piano roll ≥1 octave, notes place/remove by tap, synth sounds on
      placement and on playback; live keyboard/record works.
- [ ] Presets load and audibly differ; project save to FS and reload
      restores the exact pattern.
- [ ] WAV export via OfflineAudioContext produces a playable file whose
      content matches the pattern (duration ≈ bars × tempo). If export
      slips: sequencer+synth+presets+save still ship and the cut is noted
      in `AGENT-LOG.md` (PLAN §7) — silent absence is a fail.
- [ ] Closing DAW (or logout) silences all scheduled notes
      (`Sol.Audio.stopAll()`); reopening does not double-schedule.
- [ ] AudioContext created/resumed only inside user gestures — no autoplay
      console warning on boot, login, or app open.

### 1.5 Chess depth (PLAN §4 #22, §7) — legality non-negotiable
- [ ] Legal moves only: castling (incl. through-check rules), en passant,
      promotion picker, check/checkmate/stalemate detection, captures tray,
      move list, undo, flip, 2-player mode.
- [ ] AI (minimax depth 2–3, alpha-beta) replies in reasonable time and
      never freezes the UI thread (state max think time; depth ≤3).
- [ ] Illegal-move attempts give feedback (shake/highlight), not silence.
- [ ] Board fully usable by tap on 390px width; pieces legible at mobile
      sheet size; keyboard operability or text status present (a11y §8).

### 1.6 One Sky at four phases (PLAN §1, §8 Sky/Design)
- [ ] Exactly one sky canvas behind everything; windows are glass over it —
      dragging a window shows different sky through it (true parallax, no
      per-window painted backgrounds).
- [ ] Screenshots at override hours for **night, dawn, day, dusk**
      (e.g. 0 / 6.5 / 12 / 18.5) using deterministic `Sky.setOverride(h)` +
      `Sky.frame()`; sun/moon arc, stars fade by daylight, clouds drift,
      horizon silhouette present.
- [ ] Chrome (topbar, dock, launcher, login, menus, toasts) follows the
      palette via CSS vars at all four phases; ink flips for contrast.
- [ ] Sky pill shows phase + time and opens Settings sky section; scrub in
      Settings moves the actual sky; override persists across reload.
- [ ] Perf caps honored: fps cap 15 (30 scrubbing), DPR 1.5 desktop / 1.0
      mobile, pauses when tab hidden, static frame under reduced-motion.
      No visible jank dragging a window over the sky on mobile viewport.

### 1.7 Contrast (PLAN §3, §8 Design) — where glass usually fails
- [ ] Text contrast ≥4.5:1 at **all four phases**, measured from computed
      styles over a known sky override — including `--ink-dim` secondary
      text, which is where this will fail first.
- [ ] Worst case tested, not average: bright sun disc / horizon glow behind
      a window at dawn and dusk. Glass has a scrim/minimum opacity so text
      survives it.
- [ ] `-webkit-backdrop-filter` present; `@supports` opaque fallback where
      backdrop-filter is unavailable (no near-transparent unreadable
      windows on Safari).
- [ ] Focus ring visible at every phase; selected/active states not
      color-only (running dots, note colors, task states have a second cue).

### 1.8 Mobile sheet (PLAN §3, §8 Mobile/Safari)
- [ ] ≤720px: windows are full-bleed sheets; close/minimize reachable;
      dock shrinks/scrolls; desktop icons 4-col grid; touch targets ≥40px
      (44px where layout allows).
- [ ] 390×844 touch pass: tap-open every dock/desktop app, use DAW grid,
      chess board, Files, Settings sliders — no clipped titlebars, nothing
      under topbar or dock (Round 1 wound), no horizontal page scroll.
- [ ] `100dvh`, safe-area insets (dock/topbar clear notch + home
      indicator), input font-size ≥16px (no iOS focus zoom), overscroll
      contained, `touch-action` scoped so windows drag and content scrolls.
- [ ] Long-press works without text-selection/callout hijack
      (`-webkit-touch-callout:none`, `user-select:none` on those surfaces).
- [ ] Safari/WebKit either tested or recorded in `AGENT-LOG.md` as an
      explicitly accepted risk — not silence (review item 14). Owner will
      very likely open this on an iPhone.

### 1.9 Persistence, users, storage (PLAN §8 Auth/FS/Storage)
- [ ] Reload persistence asserted **per app**: create data → reload → data
      present (files, notes, tasks, pins, settings, bookmarks, high
      scores, DAW project, mail drafts).
- [ ] Session persists across reload; lock keeps windows+session, logout
      closes all windows, stops audio, clears session.
- [ ] Multi-user isolation: user B sees none of user A's files, settings,
      pins, or scores. Case-insensitive username uniqueness (`Marina` =
      `marina`), display case kept. Wrong-password and duplicate-user
      errors are clear, not silent.
- [ ] Guest works with no password and guest data persists like others.
- [ ] Delete user (own account, password confirm) removes that user's FS/
      settings/pins keys — re-creating the name does not inherit files.
- [ ] Corrupt localStorage JSON → reseed + backup to `<key>:corrupt`,
      never a crash. Quota errors surface as a real message on every save
      path (silent autosave failure = data loss that reads as dead
      buttons). Keys namespaced `solstice:` with `{v:1,data}` envelope.
- [ ] Settings reset clears only the current user, after confirm.

### 1.10 XSS inert (PLAN §8 Shared UI; review item 12)
- [ ] Payload test: user, file, folder, note, task, mail, and bookmark
      named `<img src=x onerror=alert(1)>` (and a `</script>` variant)
      render as inert text on **every** surface that shows them — Files,
      desktop, launcher search echo, Terminal `ls`/`cat`, mail list,
      spreadsheet cell, store search. No execution, no console error.
- [ ] All interpolated user strings go through `Sol.esc()` or
      `textContent`; no inline `onclick` with interpolated names; no
      `innerHTML` for file/mail content preview.
- [ ] Code Editor Run iframe: `sandbox="allow-scripts"` **without**
      `allow-same-origin`; user code containing `</script>` cannot break
      out of `srcdoc`; console capture validates postMessage shape/origin.
- [ ] User SVG/HTML files never render as live DOM (`<img src=data:>`
      only). External links `rel="noopener"`.

### 1.11 Shell, keyboard, a11y (PLAN §2, §8 A11y)
- [ ] Boot splash brief (~1s cap), skippable by click **and** any key.
- [ ] Launcher: search filters, categories (System/Create/Media/Tools/
      Games/Explore), keyboard navigation, Esc closes and focus returns
      to invoker. Ctrl+K opens it; Alt+Tab (or documented fallback)
      switches windows in MRU order.
- [ ] Esc stack order defined and honored: menu > launcher > dialog >
      window. Menus/dialogs trap focus; toasts are `aria-live`.
- [ ] Windows `role=dialog` + aria-label; canvas apps expose text status;
      sky canvas `aria-hidden`. Keyboard-only pass: open, use, and close
      an app without a pointer.
- [ ] Cascade never places a window under the topbar or dock or
      off-screen; snap/maximize/restore geometry correct; dragging over
      Browser/Code iframes does not stall (drag shield / pointer capture).
- [ ] DOM contract honored: IDs `#sky-canvas #boot #login #desktop
      #topbar #desktop-icons #window-layer #dock #launcher #toasts
      #context-menu`; z-ladder sky 0 < icons 1 < windows 10+ < launcher
      500 < topbar/dock 600 < menus 700 < toasts 800 < login 900 < boot
      1000; `data-app="<id>"` on dock/desktop/launcher buttons; every
      button has aria-label or visible text.

### 1.12 Ship mechanics (PLAN §6, §8 Gate/Integration)
- [ ] `file://` boot smoke passes (classic scripts, no modules, FNV auth
      fallback works non-secure).
- [ ] Relative paths only — loads under the GitHub Pages subpath (one
      absolute `/js/…` breaks live while passing locally; grep for it).
- [ ] Version marker present: `<meta name="solstice-version"
      content="2.0.0">` and `document.title` contains `SolsticeOS`.
- [ ] Screenshots reviewed by a human against §2 below: login, desktop
      day, desktop night, launcher, DAW, chess, mobile desktop — **plus
      every app** at desktop and a mobile subset. Seven beauty shots will
      not catch a clipped DAW.
- [ ] Personal-info scrub before push: no names/handles/family/address/
      health/financial info in code, seed content, or commit messages.
- [ ] Push to `MESKONE0722/Browser-os-` main; stale Round 1 files removed
      or leftovers reported; previous commit hash recorded in
      `AGENT-LOG.md` before push (rollback); live URL verified with
      cache-bypass serving the new version marker (Pages CDN lag is not a
      failure — wait, then verify, then declare).

---

## 2. Design review criteria — what "pro, not beginner" means concretely

The owner's Round 1 verdict was "garbage design, beginner level." These are the
measurable tells. A screenshot that violates three or more of these reads as
beginner regardless of how much code is under it.

### 2.1 Spacing & alignment
- One spacing scale (4/8/12/16/24). No magic 7px/13px/19px gaps. Content
  padding inside windows ≥12px; nothing touches a window edge except
  toolbars/sidebars designed to.
- Everything aligns to a grid: toolbar controls share a baseline and height;
  list rows share left padding; icon+label pairs share icon size and gap.
  One misaligned row in a list is the loudest beginner tell there is.
- Density is deliberate: sidebar 200–240px, list rows 36–44px, toolbar
  44–52px. Cramped (controls kissing) and cavernous (three controls lost in
  a 900px window) both fail.

### 2.2 Type hierarchy
- Sizes only from the scale 12/13/14/16/20/28 (PLAN §3). Window titles
  14 semibold; body 13–14; secondary/meta 12 in `--ink-dim`; app hero
  numbers (clock, calculator, DAW tempo) 20–28. Display serif **only** for
  OS name / login clock — serif leaking into app UI is an instant fail.
- Weight does the hierarchy work (400 body / 500–600 labels+titles), not
  size inflation. No all-bold screens, no 10px text anywhere.
- Numbers that change (timers, FPS, tempo, scores, spreadsheet) use tabular
  figures so they don't jitter. Long names truncate with ellipsis + title
  tooltip, never wrap a toolbar into two lines or overflow the window.

### 2.3 Glass & color
- One glass recipe everywhere: `blur(18px) saturate(1.3)`, `--glass` tint,
  1px `--glass-border`, radius 16 windows / 12 cards / 10 controls, layered
  shadow (contact + ambient), top-edge highlight. If dock, windows, and
  menus each have a different blur/tint/radius, it reads as three projects
  glued together.
- Color comes from the sky palette + one accent. No purple-gradient AI
  slop, no flat gray boxes, no rainbow app interiors. App-specific color
  (note colors, DAW track colors, chess board) is muted and harmonizes
  with the palette at all four phases — check dawn/dusk, not just day.
- Inactive windows recede (slightly dimmer/flatter), focused window is
  unmistakable. Running dots, selected rows, active tool: one accent
  language across shell and apps.

### 2.4 Icons
- One set: 24px grid, consistent stroke width, rounded joins, optical
  sizing (`Sol.icon(name,size)`, PLAN §2 list). No emoji as icons, no mixed
  filled/outline styles, no stretched SVGs, no icon that is a different
  visual weight from its neighbors in the dock.
- Every registered app's icon name exists in the set; unknown icon falls
  back to a designed generic, never a broken-image glyph or blank tile.
- Dock/desktop tiles: icon centered, label (desktop) 12px, legible over
  bright sky (text shadow or scrim), hover/press state visible.

### 2.5 Motion
- 160–240ms ease on window open (scale 0.96→1 + fade), close, minimize,
  launcher, menus. Nothing teleports; nothing bounces like a toy. Dock
  magnification subtle or absent — sticky-hover magnification on touch is
  a bug.
- Motion never blocks input: a window is draggable/clickable during its
  open animation; rapid open/close doesn't queue animations.
- `prefers-reduced-motion` and Settings reduceMotion: animations off, sky
  static frame. Pressed states respond in <100ms — perceived latency is
  what "dead-feeling" actually was.

### 2.6 Component states (the beginner gap)
Every interactive element has designed **hover, active/pressed, focus-
visible, disabled, and selected** states — from the shared primitives
(`.btn/.btn-primary/.btn-ghost/.btn-icon/.chip/.field/.toolbar/.sidebar/
.list-row/.card/.menu/.seg/.switch/.slider`, defined once in `os.css`;
`apps.css` composes, never redefines). Fail signs: default browser buttons,
unstyled checkboxes/range inputs, focus outline removed with nothing in its
place, selected row indistinguishable from hover, switch that doesn't
animate, scrollbar that is the chunky OS default inside glass (style it
thin/translucent, both stylesheets consistent).

### 2.7 Empty, loading, and error states
- Every list/gallery/inbox has a designed empty state: icon, one line of
  plain text, and the action that fills it ("No notes yet — New note").
  A blank white/gray rectangle is a fail.
- Loading (Weather fetch, Photos decode) shows a skeleton or spinner with
  text; failure shows the fallback + why, never a stuck spinner or raw
  error string. Quota/permission errors are sentences a person can act on.
- First-run seeded content (Welcome.txt, Ideas.txt, hello.html, seeded
  mail) reads like a product wrote it — no placeholder text, no dev notes,
  no personal info.

### 2.8 App-interior tells
- DAW: step grid cells uniform, beat grouping visible (every 4), playhead
  column highlighted, track labels aligned, piano keys proportional
  (black keys narrower/shorter, correctly offset). A DAW that looks like a
  spreadsheet with colors fails even if it sounds right.
- Chess: board square at every window size, coordinates optional but
  consistent, last-move + legal-move indicators, captured pieces sized
  down in the tray. Stretched board = instant beginner read.
- Files/Editor/Terminal: monospace only where content is code/text;
  terminal has real padding and line-height, not text glued to the edge.
- Calculator/Clock/Spreadsheet: keys/cells uniform grid, display right-
  aligned, history tape secondary. Spreadsheet gridlines subtle, header
  row distinct, selected cell ring in accent.
- Login: user cards centered, clock legible over sky, create-account and
  guest paths obvious, validation errors inline (not toast-only). Boot
  splash is a brand moment, not a spinner on black.

### 2.9 The screenshot test
At arm's length, day and night: one sky, glass chrome, consistent icons,
clear hierarchy, nothing clipped, nothing default-styled, nothing purple.
If a screenshot could be mistaken for a tutorial project, it fails §2 even
if §1 passes. Both must pass.

---

## 3. Code inspection — findings at run time

**Inspected: 2026-12-30 ~20:11 EST** (Quality 2 first pass; builders in
parallel). Tree contents at inspection:

| Path | State |
|---|---|
| `PLAN.md` (261 lines), `QUALITY-PLAN-REVIEW.md` (522), `AGENT-LOG.md` (197) | present; §8 addendum already landed in PLAN.md ✔ |
| `js/audio.js` (251 lines) | **only code file landed** — reviewed below |
| `index.html`, `js/core.js`, `js/auth.js`, `js/fs.js`, `js/sky.js`, `js/window-manager.js`, `js/apps-a.js`…`apps-d.js`, `js/daw.js`, `js/games.js`, `js/icons.js` | **not yet built** |
| `css/os.css`, `css/apps.css` | **not yet built** (`css/` empty) |
| `tests/` (clickthrough / logic / mobile-a11y) | **not yet built** (`tests/` empty) |

Everything in §1/§2 is therefore **unverified, not failed** — except the
audio findings below. Do not let anyone quote this section later as "Quality
checked the apps." Quality checked one file because one file existed.
Re-inspection required at feature freeze (02:30) and after the harness runs.

### 3.1 `js/audio.js` — what is right (keep)
- Lazy context: created only in `ensure()`, resume rejection caught
  (`js/audio.js:24-47`). Compressor on master chain (`:31-42`) — DAW won't
  clip itself into mush.
- `note()`/`drum()` accept explicit `{ctx, dest}` (`:79-84`, `:138-155`),
  so WAV export renders the *same* voices into an OfflineAudioContext —
  exactly the §8 Audio contract. This was the plan's biggest DAW trap and
  it is already avoided.
- `stopAll()` tracks live sources from creation, so already-scheduled
  future notes are stoppable (`:60-76`). ADSR envelopes (`:106-121`),
  per-context cached noise buffer via WeakMap (`:86-103`), clap as three
  bursts + tail (`:203-220`), beater click on kick (`:180`). This is
  pro-level synth code, not beginner beeps.
- Drum enum: `kick, snare, hat/closedhat, openhat, clap, tom` (`:176-230`).
  DAW/Music must use these exact strings — unknown type returns `null`
  silently (`:228-229`), i.e. a typo is a dead pad with no error. Gate must
  click every pad and assert sound-state, per §1.1.

### 3.2 `js/audio.js` — concrete defects / risks for Lead
1. **Implicit context creation violates the gesture rule.**
   `resolveCtxDest()` calls `ensure()` when no live context exists
   (`js/audio.js:80`). Any `note()`/`drum()` call outside a user gesture
   (DAW scheduler tick, Music autoplay-on-open, timer alarm) creates a
   suspended AudioContext and risks the autoplay console warning §1.4
   forbids. Fix: if no explicit `ctx` and no live context, return `null`;
   creation stays in gesture handlers only (PLAN §8: "Context
   created/resumed only inside user-gesture handlers").
2. **`interrupted` state unhandled.** `ensure()` resumes only
   `state === 'suspended'` (`:43`). iOS Safari parks contexts in
   `'interrupted'` (call, Siri, backgrounding) — DAW/Music go silent until
   reload. Fix: resume on any non-`'running'` state inside gestures.
3. **`Sol.Audio.master` is `null` until first `ensure()`** (getter,
   `:243`). PLAN §2 promises a `master` gain; any app reading it at
   `create()` time gets `null` and may throw or wire to nothing. Contract
   note for DAW/Music: call `ensure()` in the gesture first, never cache
   `master`/`ctx` at create time.
4. **No input clamping on pitch.** `note()` passes `freq`/`midi` through
   unclamped (`:132-134`); absurd values (midi 1000, negative freq from a
   buggy piano-roll) can throw or produce ultrasonic garbage. Clamp freq
   to ~10–18000 Hz / midi 0–127 at this boundary — one place, all callers
   protected.
5. **`setVolume` silently mutes on bad input.** `clamp(Number(v) || 0, …)`
   (`:52`) turns `undefined`/`NaN`/typo into volume 0 — a Settings wiring
   bug presents as "sound is broken," the hardest failure to diagnose.
   Prefer ignoring non-finite input. Also: default volume 0.8 (`:13`)
   matches Settings default, but nothing wires Settings→`setVolume` yet;
   Lead must apply persisted volume on login and on change, or the slider
   lies (§1.3 Settings).
6. **`stopAll()` hard-stops sources** (`src.stop(t)`, `:63`) — audible
   click/pop on close/logout, and behavior for sources scheduled in the
   future should be verified in the harness (assert silence after close,
   §1.4). A 10–20ms master-gain ramp would be cleaner; at minimum verify.
7. **`track()` overwrites `src.onended`** (`:73`); if a caller sets its own
   `onended` on the returned oscillator (`:155`), the source leaks in
   `liveSources` until `stopAll`. Minor; document or chain handlers.
8. **Offline export is non-deterministic** — noise buffer uses
   `Math.random()` (`:92`), so two WAV exports of the same pattern differ
   slightly. Acceptable, but don't write a test that byte-compares exports.
9. Drum gain clamps to 1.5 (`:147`) with kick peak `0.95*g` (`:179`) —
   peaks >1.0 into the compressor by design; verify DAW default pattern
   doesn't pump/distort at volume 0.8 before calling it done.

### 3.3 Not yet built at first inspection — explicit list (no guessing)
Shell/bootstrap, Auth, FS, Sky, WindowManager, all 24 apps, DAW UI, games,
icons, both stylesheets, and all three test harnesses **did not exist** at
first inspection. Consequently unverified then: single-tap behavior,
contrast at four phases, mobile sheets, persistence, XSS inertness, chess
legality, DAW export, zero-console-errors. The §8 addendum landing before
parallel coding is the one structural risk already retired — credit where due.

### 3.4 Second snapshot, minutes later (~20:12–20:14 EST) — tree is moving fast
Builders landed a wave while §3.1–3.3 were being written. At second look:
`index.html` (125 lines), `js/core.js` (567), `js/auth.js` (591),
`js/fs.js` (722), `js/icons.js` (106), `js/apps-a.js`, `js/apps-c.js`,
`js/apps-d.js`, `js/daw.js` (723), `js/games.js` (654),
`tests/mobile-a11y.mjs` (582), `README.md` existed; `js/sky.js` and
`js/window-manager.js` landed during the look itself. Still missing at
second look: `js/apps-b.js` (Terminal/Settings/Monitor/Store/Help),
`css/os.css`, `css/apps.css`, `tests/clickthrough.mjs`, `tests/logic.mjs`.
`index.html` already references the missing files (`index.html:10-11`
stylesheets, `:118` apps-b) and carries the version marker + title
(`index.html:6-7`) ✔, relative paths ✔, load order per PLAN §2 ✔.
`js/apps-a.js` grew 1103→1588 lines during inspection and apps-a/c/d were
mid-write (syntax-incomplete at EOF) — **not defects**, just proof that any
line numbers below may shift; re-verify at freeze. Concrete findings from
the snapshot:

1. **P0 — Files still requires double-click to open.**
   `js/apps-a.js:936-940`: single click only selects + previews;
   `dblclick` opens, with the comment "Open button / Enter / double-click
   opens" and preview copy teaching double-click. This directly violates
   PLAN §8 ("Single tap opens — no dblclick anywhere") and recreates the
   exact Round 1 dead-feeling inside Files: on a phone, tapping a folder
   does not enter it. Fix: single tap/click opens (folder navigates, file
   routes open-with); keep preview via selection state on the same tap or
   a dedicated preview affordance — but tap must open. Grep gate §4 P0 #2
   exists to catch precisely this.
2. **Registration not yet visible in apps-a/c/d.** At snapshot, only
   `js/daw.js:721` and `js/games.js` called `Sol.registerApp`; apps-a/c/d
   had no registration call (files still landing). Verify at integration
   that every app file registers exactly once with unique ids — an
   unregistered app is a missing app (§1.3 count audit).
3. **Icons look right.** `js/icons.js:1-11`: one 24px grid, 1.8 stroke,
   round caps/joins, `currentColor`, unknown name → generic square, never
   throws. Matches §2.4 on inspection; visual audit still required (§4
   P1 #14).
4. **Escaping present but unverified.** `Sol.esc`/`esc(` appears in
   core/apps-a/apps-c/apps-d/daw; `innerHTML` appears in core (18),
   apps-a (6), apps-c (3). Counts prove nothing — the §1.10 payload pass
   is the only evidence that counts.
5. No `window.confirm/prompt/alert` calls, no `eval(`, no absolute asset
   paths found in the snapshot greps (only comments mentioning the rule).
   Re-run at freeze (§4 P0 #2).

---

## 4. Final polish punch-list — Lead must clear before push

### P0 (push blockers)
0. Fix Files double-click-to-open (`js/apps-a.js:936-940`, §3.4 #1):
   single tap opens folders and files. This is the Round 1 bug wearing a
   new coat; it blocks push by itself.
1. Fix `audio.js` gesture violation (§3.2 #1) and `interrupted` resume
   (#2); wire Settings volume → `Sol.Audio.setVolume` on login + change
   (#5). Verify DAW close/logout = silence, no click-pop complaint (#6).
2. Grep gates, all must return clean: `dblclick`, `window.confirm`,
   `window.prompt`, `window.alert`, `eval(`, absolute asset paths
   (`src="/`, `href="/`), `console.log` leftovers in shipped code.
3. Run the full §1.2 clickthrough with effect assertions; publish the run
   summary (apps opened, controls clicked, errors = 0) in `AGENT-LOG.md`.
   A harness that only proves "no crash" does not clear this item.
4. Four-phase sky screenshots + contrast numbers (§1.6/§1.7), including
   dawn/dusk worst case and `--ink-dim`. Numbers in the log, not "looks
   fine."
5. Mobile 390×844 touch pass (§1.8) with screenshots: desktop, Files,
   DAW, chess, Settings. Nothing clipped under topbar/dock; sheets close
   with the keyboard open.
6. XSS payload pass (§1.10) across every rendering surface; Code/Browser
   iframe sandbox flags inspected in the shipped markup.
7. Persistence + isolation pass (§1.9): per-app reload assertions,
   two-user isolation, delete-user cleanup, corrupt-JSON reseed.
8. App count audit: list the 18–24 shipped apps in `AGENT-LOG.md` with
   must-ship/stretch status; every cut named with its reason. No silent
   missing app (duplicate-id warn = missing app, §1.2).
9. DAW + chess depth evidence (§1.4/§1.5): exported WAV exists and plays;
   chess legality cases (castle through check rejected, en passant,
   promotion, stalemate) exercised in `tests/logic.mjs`.
10. `file://` smoke + Pages-subpath load + version marker + scrub +
    rollback hash + live-URL cache-bypass verification (§1.12), in that
    order. Record Safari tested-or-accepted-risk (§1.8).

### P1 (clear if time; log if not)
11. Empty/loading/error state sweep (§2.7) — screenshot every app's empty
    state; fix blank rectangles.
12. State sweep (§2.6): hover/active/focus/disabled/selected on shared
    primitives; styled scrollbars; no default-styled form controls.
13. Motion pass (§2.5): open/close/minimize timings, reduced-motion,
    rapid open/close, dock magnification off on touch.
14. Icon audit (§2.4): every app icon exists, one stroke weight, dock row
    optically even at day and night.
15. Seeded-content proofread (§2.7): Welcome/Ideas/hello.html/mail read
    like a product; zero personal info.
16. Perf smoke: several windows open over animated sky on mobile viewport
    — fps + long-task check; blur radius reduced ≤720px confirmed in CSS.

### Explicitly not required (do not gold-plate past freeze)
Dock position options (cut in §8), EN/ES toggle, PWA/service worker,
export/import backup, trash bin, achievements. Anything here that appears
after 02:30 freeze at the expense of a P0 item is a quality regression,
however nice it is.

---

## 5. Top risks (Quality 2 view, at first inspection)

1. **Integration big-bang.** At ~20:11 EST only `audio.js` exists; 12+
   files land in parallel against §8 contracts with Lead as sole
   integrator *and* shell author. The addendum retired the contract risk;
   the schedule risk is untouched. Skeleton-first click-test and the 02:30
   freeze are the only mitigations — enforce both.
2. **Glass-over-sky contrast at dawn/dusk** (§1.7). This is the design's
   signature and its most likely visual failure; it cannot be judged from
   a day screenshot. Measure it early, while palette/scrim changes are
   cheap.
3. **Backdrop-blur performance on a phone** (§1.6/§1.8). Full-screen canvas
   + `blur(18px)` on every surface is exactly how "dead-feeling" returns.
   FPS caps are specified; whether builders honored them is unverified.
4. **F5 overload / stretch-app quality** (review item 11). Seven apps on
   one agent is where half-broken stretch apps come from. The cut rule
   only works if Lead actually cuts — a broken Maps hurts more than no
   Maps.
5. **Gate theater.** The harness can pass dead buttons if effect
   assertions (§1.1/§1.2) get squeezed at the deadline. That is Round 1
   repeating with better paperwork. Protect tester time in the schedule
   like it is a feature, because it is the feature the owner asked for.
