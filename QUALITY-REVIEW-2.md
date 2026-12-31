# SolsticeOS — Quality Review 2 (adversarial second pass)

Scope: shipped tree as read 2026-12-31 ~02:10–02:20 UTC — `index.html`,
`css/os.css` (2,297 lines), `css/apps.css` (1,098), `js/*.js` (13 files,
~13,000 lines). CSS was being edited by another agent earlier in the pass;
line numbers below were rechecked against the 02:10 UTC CSS snapshot, which
was stable through the end of the review. The green gate
(clickthrough 42/42, logic 20/20, mobile 51/51) and commit `860ab703` are
parent-supplied; this directory is not a git checkout, so neither was
independently verified here. **No code was edited.** Two findings were
verified by execution (chess depth-3 timing, contrast math); the rest are
code-path proofs with concrete triggers. One item (P0-4c) is explicitly
flagged as needing a real-browser confirmation.

Severity: **P0** = data loss / cross-user leak / hard freeze or crash on a
plausible user path. **P1** = broken feature, dead control, a11y failure, or
silent wrong behavior a user will hit. **P2** = edge case, polish, latent
hazard.

## Executive summary — fix these first

1. **Session lifecycle is not sequenced** (P0-1). Logout / user switch /
   delete / reset fire `closeAll(true)` without awaiting, force-close past
   `canClose`, and leave in-memory FS + Settings alive. Result: unsaved work
   silently discarded, deleted data resurrects, and a Mail auto-reply can
   land in the *next* user's mailbox.
2. **FS saves can fail silently and tabs overwrite each other** (P0-2).
   Whole-tree JSON, no `storage` listener, quota rollback only above
   4.5M chars, and nobody listens for `save-error`.
3. **DAW clap at volume 0 throws and wedges the scheduler** (P0-3a);
   DAW + Music schedulers burst-schedule every missed step after timer
   throttling (P0-3b).
4. **Spreadsheet can overwrite Notes/Tasks/Mail data** (P0-4a) and its
   recalc is exponential on layered `SUM` ranges (P0-4b).
5. **Files breadcrumbs + Up are dead** (P1-1), **Reduce Motion toggle does
   nothing** (P1-2), **glass alpha is applied twice** so dawn/dim text is
   ~3.3:1 and the slider minimum is ~1.9:1 (P1-3), and **every user accent
   fails primary-button contrast in daytime** (1.05–2.72:1, P1-3).

---

## P0 — data loss, leaks, freezes

### P0-1. Logout / switch / delete / reset: unsequenced lifecycle, resurrection, cross-user leak

- **Force-close discards guarded work.** `js/core.js:427-431` `logout()` and
  `js/core.js:395-396` `enterDesktop()` call `wm.closeAll(true)` and do not
  await the returned promise. Force mode skips `canClose`
  (`js/window-manager.js:521-522`), so the Editor's unsaved-changes guard
  (`js/apps-a.js:1576`) never runs on logout. Trigger: type in Editor, log
  out from the top bar → work gone, no prompt, despite the guard existing.
- **A pending close defeats force-close.** `js/window-manager.js:519`:
  `if (win.closing) return Promise.resolve(false)`. If a normal close is
  waiting on a `canClose` confirm dialog and the user then logs out, the
  force close is refused and that window (with the previous user's content)
  can survive into the login screen / next session. The window also stays
  interactive while `canClose()` is pending.
- **Async `onClose` writes into the next user.** `enterDesktop()` starts
  `Sol.Settings.init` + `Sol.FS.init` (`js/core.js:398-399`) immediately,
  while the previous user's windows are still closing. Notes/Tasks persist
  in `onClose` (`js/apps-a.js:1892`, `js/apps-a.js:2367`), and
  `saveJsonStore()` recreates a missing store file — so the previous user's
  notes can be written into the *new* user's FS, or resurrect after
  delete/reset.
- **Mail auto-reply crosses users.** `js/apps-d.js:940-951` schedules the
  reply 4 s after send; `onClose` at `js/apps-d.js:963` deliberately lets it
  "still land in the FS + notify". `persist()` writes to whichever FS is
  currently initialized. Trigger: send mail, log out, log in as someone else
  within 4 s → the reply lands in the other user's `Documents/Mail.json` and
  a "New mail" toast appears in their session.
- **Delete/reset don't clear memory.** `js/auth.js:565-567` removes the FS
  and settings keys, but `settingsData` (`js/core.js:116`) and the FS tree
  stay in memory; the next `Settings.set()` rewrites the whole old settings
  object, and the next FS mutation recreates `solstice:fs:<user>`. Reset
  (`js/apps-b.js:1093-1112`) has the same flaw, doesn't close open apps
  holding old data, and its key regex `^solstice:(fs|settings):(.+)$` with
  an exact-name check never matches `:corrupt` keys, so corrupt backups
  survive a "reset". Its advice ("log out and back in") then triggers the
  resurrecting `onClose` persists above.
- **Fix:** make logout/switch/delete/reset one sequenced operation: stop
  audio/timers → await non-force close (or one explicit "discard unsaved
  work?" confirm) → flush only to the owning user → bump a session
  generation token that every async app callback (Mail reply, loads,
  persists) captures and checks before writing → clear in-memory FS/Settings
  → then switch/delete. `close()` must let a force close supersede a
  pending non-force close instead of returning `false`.

### P0-2. FS: silent save failure, cross-tab clobber, seed-overwrite on read error

All in `js/fs.js` unless noted.

- **Quota failure below the threshold is invisible.** `commit()`
  (`js/fs.js:470-495`) only saves synchronously (with rollback) when the
  payload exceeds `IMMEDIATE_SAVE_CHARS = 4,500,000` (`js/fs.js:48`).
  Smaller payloads debounce (`js/fs.js:211-218`) and emit `save-error` —
  which **nothing in the tree listens for** (grep: only the emit site and
  its doc comment). A payload under 4.5M chars still fails quota when other
  users' trees/settings/auth/corrupt backups fill the origin. Mutation
  returns `{ok:true}`, UI says saved, reload loses it.
- **Cross-tab last-writer-wins.** The whole per-user tree is one JSON value;
  there is no `storage` event handling anywhere in `js/*.js`. Two tabs on
  the same user: the stale tab's next mutation overwrites the other tab's
  newer files wholesale. Same for Settings (`js/core.js:133-139`).
- **Read error → seed overwrite.** `init()` (`js/fs.js:417-449`): if
  `storage.getItem()` throws, `raw` becomes `null`, which is
  indistinguishable from "new user", so it seeds and calls `saveNow()` —
  overwriting an existing FS if the write succeeds. Seed/reseed save
  failures are ignored, and the previous user's pending `flush()` result is
  ignored before switching (`js/fs.js:411`).
- **Validation gaps in stored trees** (`validateTree`, `js/fs.js:354-380`):
  no depth limit (deeply nested tree stack-overflows validation/rebuild/
  search); duplicate sibling names accepted; names containing `/` or `\`
  accepted (paths become ambiguous); root id need not be `root`;
  `seenIds`/`byId` are plain `{}` so an id of `__proto__` corrupts the
  index and duplicate `__proto__` ids pass the check; Unicode-normalization
  twins (NFC vs NFD) visually duplicate despite the case-insensitive
  collision rule. Corrupt backup overwrites the previous `:corrupt` value
  (`js/fs.js:437`), destroying the older recovery copy.
- **Fix:** surface every save failure to the mutating caller or a persistent
  shell banner (wire `save-error`); add a version/generation field +
  `storage` listener (reload or merge, never blind-overwrite); treat
  getItem-throw as "storage broken, run read-only/memory", never seed;
  validate depth ≤ ~32, reject `/\` in names, use `Object.create(null)` /
  `Map` for indexes, timestamp corrupt backups instead of overwriting.

### P0-3. Audio scheduler: clap-at-zero wedge + catch-up burst

- **(a) Clap throws at gain 0.** `js/audio.js:219-224` ramps
  `exponentialRampToValueAtTime(0.5 * g, …)` etc. with no floor; other drum
  paths clamp to `0.0002`, clap doesn't. DAW track volume goes to 0
  (`js/daw.js:330-332`). Trigger: drums volume 0, click a clap step →
  `RangeError`. Worse in playback: `schedulerTick()` (`js/daw.js:522-544`)
  has no try/catch around `scheduleStep`, so the throw happens *before*
  `nextTime`/`nextStep` advance; the 25 ms interval retries the same step
  forever — playback wedges with repeated console errors.
- **(b) Missed-step burst.** DAW schedules `while (nextTime < now + 0.12)`
  (`js/daw.js:525`); Music `while (nextTime < horizon)` with a 0.28 s
  horizon (`js/apps-c.js:1383-1390`). Background/minimized tabs throttle
  intervals to ≥1 s (far longer under intensive throttling) while
  `AudioContext.currentTime` keeps running. On the next tick both loops
  schedule *every* missed step in the past — hundreds/thousands of
  notes/drums at once, plus a draw `setTimeout` per missed DAW step
  (`js/daw.js:536-539`). CPU/audio-graph spike, possible tab freeze, loud
  burst. Music catches per-step errors (`js/apps-c.js:1380`) but not the
  volume of work.
- **Fix:** clamp every exponential-ramp target to ≥ `0.0001` (or skip
  zero-gain hits); wrap `scheduleStep` so state advances even on throw; in
  both schedulers, if `nextTime < now - 0.25`, resync
  (`nextTime = now + 0.06`, skip missed steps) instead of catching up.

### P0-4. Spreadsheet: overwrites other apps' data; exponential recalc

- **(a) Load list includes app stores.** `refreshLoad()`
  (`js/apps-d.js:1552-1558`) lists every `.json`/`.csv` in Documents —
  including `Notes.json`, `Tasks.json`, `Mail.json`. `loadData()`
  (`js/apps-d.js:1525-1534`) finds no valid cell refs, shows an empty sheet,
  sets the name input to e.g. `Notes.json` (`js/apps-d.js:1587`), and
  pressing Save (`js/apps-d.js:1560-1567`) overwrites the Notes store with
  sheet JSON. No schema check, no overwrite confirm. Same shape in Code
  Editor: open list includes all Projects files; Save silently overwrites.
- **(b) Exponential dependency evaluation.** `evaluate()`
  (`js/apps-d.js:1466-1493`) recursively evaluates dependencies with copied
  `seen` objects and no memoization; `recalc()` (`js/apps-d.js:1500-1508`)
  does this for all 312 cells on every edit. Layered ranges blow up:
  `A1=1`, `An =SUM(A1:A(n-1))` costs 2^(n-1) evaluations (verified by
  simulation: n=20 → 524,288 calls; n=22 → 2,097,152), and recalc repeats
  it per cell. A 26-row sheet of cumulative sums freezes the tab on every
  keystroke-commit. Range `SUM` also throws `#VALUE!` on text cells
  (`numericValue`, `js/apps-d.js:1456-1465`) instead of skipping text.
  The shared arithmetic parser recurses without a depth cap, so deeply
  nested parentheses/unary minus stack-overflow (Calculator shares it).
- **(c) Needs browser confirmation:** Enter/ArrowDown handler
  (`js/apps-d.js:1440-1446`) calls `setCell()`, which rewrites the input to
  the *computed* value (`js/apps-d.js:1513`), then focuses the next cell.
  If the browser then fires `change` on blur (dirty-flag semantics), the
  `change` handler (`js/apps-d.js:1439`) calls `setCell(ref, computedValue)`
  and the formula is destroyed. Verify in Chrome/Safari; if confirmed this
  is P0 on its own. Fix regardless: suppress the trailing `change` after a
  keydown commit (flag or compare against `data[ref]`).
- **Fix:** namespace sheet files (e.g. require `{v:1,cells:{…}}` schema on
  load, exclude known store names, confirm overwrite on schema mismatch);
  memoize evaluation per recalc pass (dependency graph + topological order,
  cycle detection); cap parser depth/formula length.

---

## P1 — broken features, dead controls, a11y failures

### P1-1. Files breadcrumbs and Up are dead; first segment mislabeled "Home"

`FS.pathOf(id)` returns a string like `/Documents/Welcome.txt` with no root
segment (`js/fs.js:19`, `js/fs.js:671`). `fsPath()` (`js/apps-a.js:277-305`)
splits it and assigns `id: null` to every ancestor, `id: fileId` only to the
last segment. Breadcrumb buttons (`js/apps-a.js:885-891`) therefore have no
target for ancestors — clicking them does nothing — and segment 0
(e.g. Documents) is relabeled "Home" (`js/apps-a.js:887`), so the crumb
trail lies. `goUp()` (`js/apps-a.js:720-727`) looks for a parent id or
`node.parentId`; FS nodes expose neither, so Up is dead. Editor status path
has the same mislabel (`js/apps-a.js:1232`). `applyArgs({fileId})` can't
navigate to the file's parent folder either.
**Fix:** add `FS.ancestorsOf(id)` / `FS.parentOf(id)` returning real nodes;
rebuild crumbs/Up/Editor path from it.

### P1-2. Settings "Reduce Motion" is a dead toggle

`js/apps-b.js:936-942` only writes the `reduceMotion` setting and refreshes
the switch. Nothing calls `Sol.Sky.setReducedMotion()` (`js/sky.js:738`)
outside `js/sky.js`, `applySettings()` (`js/core.js:163-171`) doesn't apply
it, and nobody sets the `reduce-motion` class / `data-reduce-motion`
attribute the CSS waits for (`css/os.css:2025-2035`). Sky keeps animating;
CSS animations keep running. (OS-level `prefers-reduced-motion` is honored
by CSS at `css/os.css:2013-2024` — the in-app toggle is the broken part.)
**Fix:** in `applySettings()`: `Sol.Sky.setReducedMotion(v)` +
`document.documentElement.dataset.reduceMotion = String(v)`; applies on
login/switch automatically since `applySettings` runs there.

### P1-3. Contrast: glass alpha applied twice; user accents fail by day

`js/sky.js:229-231` emits `--glass: rgba(…, var(--glass-alpha))`, then CSS
mixes it again: `color-mix(in srgb, var(--glass) calc(var(--glass-alpha) *
100%), transparent)` (`css/os.css:177-187`, repeated for topbar/dock/
launcher/menu/toast/login/dialog). Effective alpha is ~alpha² plus the
scrim layer: default 0.55 → **0.479**; slider minimum 0.25 → **0.170**,
nearly transparent — despite the comment at `css/os.css:164-169` promising
a ≥4.5:1 floor. Computed worst cases (glass-strong over horizon color,
ink / `--ink-dim` at 81%):

| Case | ink | ink-dim |
|---|---|---|
| Dawn 06:30, default glass, over `#ffb877` | 4.18:1 | **3.34:1** |
| Dawn, slider min | **2.16:1** | **1.89:1** |
| Dusk 18:30, default, over `#ff9a5c` | 4.56:1 | **3.60:1** |
| Dusk, slider min | **2.54:1** | **2.16:1** |

Secondary text using `opacity:.6–.75` (throughout `js/apps-a.js` injected
styles, e.g. `:418`, `:437`, `:487-488`) is worse than ink-dim. Separately,
`--on-accent` is sky-driven (white by day) and never adapts to a Settings
accent override (`js/core.js:167` sets `--accent` only), so **every**
user accent fails on primary buttons in daytime: `#f8fafc` 1.05:1,
`#7bd88f` 1.74:1, `#f5b942` 1.76:1, `#4cc9f0` 1.92:1, `#ff7a59` 2.57:1,
`#f472b6` 2.65:1, `#a78bfa` 2.72:1 (all vs white). Also: previous user's
accent leaks into the next session because `applySettings()` sets
`--accent` when present but never removes it when the new user's accent is
`null` (`js/core.js:167`), and Sky then treats the leftover as a deliberate
override (`js/sky.js:240-245`).
**Fix:** apply alpha once (emit opaque `--glass` rgb from sky, let CSS mix,
or vice versa); enforce a minimum effective scrim for text surfaces
regardless of slider; derive `--on-accent` from the chosen accent's
luminance; `removeProperty('--accent')` when accent is null.

### P1-4. Browser chrome desyncs from in-frame navigation

`js/apps-c.js:363-365`, `442-486`: the stack/`current` track only
navigations started from SolsticeOS chrome. Clicking a link inside the
iframe (including start-page quick-link cards, `js/apps-c.js:260-263`)
changes the real page but not the URL field, back/forward stack, star
target, reload target, or Open-externally target. Reload throws away your
place and returns to the original URL; Back jumps past in-frame history.
Sandbox `allow-scripts allow-forms` (`js/apps-c.js:335`) makes
`target=_blank` links, downloads, and modals dead inside framed sites —
defensible security, undisclosed UX. Repeated navigate/home pushes
duplicate stack entries (`js/apps-c.js:442-447`); bookmark delete has no
confirm (`js/apps-c.js:398-405`); `normalizeUrl` (`js/apps-c.js:246-255`)
preserves userinfo phishing (`https://trusted@evil.example` shows host
`evil.example` in status but the trusted-looking URL in the field).
Framing-blocked pages fire `load`, clear the 9 s banner timer
(`js/apps-c.js:463-472`), and leave only status text hinting at blankness.
**Fix:** label reload/external/bookmark as acting on the "original address"
or intercept what can be intercepted; dedupe stack pushes; confirm bookmark
delete; strip/flag userinfo in the URL field.

### P1-5. Paint: undo memory, no dirty guard, load races

`js/apps-c.js:517` canvas is 1280×800 (~4 MB uncompressed per snapshot);
undo allows 30 (`js/apps-c.js:660-662`) plus redo + shape base → well over
120 MB of canvas backing store; mobile Safari tab-crash territory. A
snapshot is pushed on every pointerdown (`js/apps-c.js:783`, `:830`),
including no-op clicks. No `canClose` dirty guard — close/logout loses the
painting. Save always creates a new/`(2)` file instead of overwriting the
opened one. Image load is unsequenced (`js/apps-c.js:842-858`): open A then
B, slower A overwrites B; drawing during load is wiped by `onload`; loaded
image is letterboxed but marked clean. Second touch pointer overwrites
stroke state; first pointerup ends the stroke. Flood-fill tolerance 48
leaks through gradients/anti-aliased strokes, ignores alpha, and stacks
duplicate pixels. Eraser paints white, damaging loaded photos.
**Fix:** cap undo by bytes / dirty-rect snapshots; dirty `canClose`;
generation-token image loads; track active `pointerId`; overwrite-on-save
for the opened file.

### P1-6. Settings storage validation: corrupt values crash or silently mute

`js/core.js:118-144`: corrupt JSON → `{}` with no `:corrupt` backup, next
`set()` overwrites the original. `parsed.data` isn't checked to be a plain
object — if it's a string, `'key' in settingsData` in `get()` throws
TypeError. Pins aren't validated as arrays of known unique app ids: a
string/object `pins.dock` can crash `buildDesktop()`, duplicates create
duplicate dock/desktop buttons. Accent/glass/volume/sky values aren't
range/type checked (glass `NaN` → invalid `--glass-alpha`; volume `NaN` →
`setVolume` coerces to 0, silent mute, `js/audio.js:48-49`). Quota failure
on settings save is swallowed (`js/core.js:136`). `Settings.set()` before
init writes `solstice:settings:null`.
**Fix:** validate shape per key on init (plain object, pin arrays filtered
to known ids + deduped, numeric clamps), back up corrupt payloads, surface
save failure.

### P1-7. Dialogs focus the dangerous button; no trap, no restore

`js/core.js:48-49` focuses `input, button.btn-primary, button` — for a
confirm dialog that's the OK button, including `btn-danger` confirms
(delete account, reset, clear sheet). Pressing Enter/Space right after the
dialog opens confirms the destructive action. No focus trap, no focus
restoration on close, multiple dialogs can stack, and Escape also bubbles
to the shell handler (hiding launcher/menus). Delete-account password
prompt doesn't pass `password:true` (`js/apps-b.js:1041` vs
`js/core.js:70-72`), so the password is typed in clear text.
**Fix:** focus Cancel for danger confirms (or the dialog itself), trap Tab,
restore focus to invoker, `stopPropagation` on Escape, pass
`password:true`.

### P1-8. Lock screen doesn't stop anything

`js/core.js:426`: `lock()` hides the desktop and shows login. DAW/Music
keep playing audibly on the lock screen; Snake/Minesweeper/Monitor timers
keep running; the welcome toast repeats on every unlock
(`js/core.js:418`). A "lock" that leaves audio playing and games running
is cosmetic.
**Fix:** on lock, suspend audio (`Audio.stopAll()` + context suspend) and
broadcast a lock event apps can pause on; resume on unlock.

### P1-9. Singleton apps drop args; async create can double-instance

`openApp()` (`js/core.js:208-261`) forwards args only if the instance
provides `onArgs`. Weather, Mail, Maps, Code, Spreadsheet, Help, Monitor,
Terminal don't — open one HTML file in Code, then another from Files: the
existing window focuses and ignores the new file. Spreadsheet likewise
ignores a second CSV/JSON. Also, the singleton check happens before async
`create()` resolves, so double-clicking an async singleton creates two
instances; if `create()` registers timers/listeners then throws, cleanup is
lost; if `wm.open()` throws after create, `onClose` never runs. Dock click
on the focused app restores/focuses instead of toggling minimize, and
non-singleton apps can't get a second instance from the dock.
**Fix:** give every file-opening app `onArgs`; track in-flight creates per
app id; wrap `wm.open` failure to call `instance.onClose`.

### P1-10. `wireSky()` leaks listeners on every login

`js/core.js:172-184` adds a Settings listener and a Sky listener per call;
it's called at init (`js/core.js:485`) and on every `enterDesktop()`
(`js/core.js:408`), never removed. Repeated lock/login/switch accumulates
duplicate work and stale closures. Same pattern to audit in apps that
subscribe to FS/Settings without unsubscribing in `onClose`.
**Fix:** wire once (guard flag) or return an unsubscribe and call it on
logout.

### P1-11. Clock timer only alarms if you stay on the Timer tab

`showTab()` clears all tab timers (`js/apps-d.js:602-603`); the timer alarm
interval lives only in the Timer tab, so switching to World/Calendar/
Stopwatch (or closing Clock) means the alarm fires late on return or never.
Stopwatch interval runs every 31 ms even paused. World clock constructs 12
`Intl.DateTimeFormat` objects every second (`js/apps-d.js:459-460`).
`hour12` is captured at creation; changing Settings while Clock is open
doesn't update it. Timer labels aren't programmatically associated with
inputs.
**Fix:** run the alarm countdown outside tab lifecycle (app-level timer +
notify), cache formatters, read `clock24` live.

### P1-12. Weather: timezone math wrong for other cities; search race

Open-Meteo is fetched with `timezone=auto` (`js/apps-d.js:742`), returning
naive local times for the searched city; `new Date(t)`
(`js/apps-d.js:745`, `:753`) parses them in the *viewer's* timezone, so
"next hours" indexing/labels are wrong for any city in another timezone
(and across DST). Overlapping searches aren't sequenced — slow city A can
overwrite city B. City-not-found and malformed responses silently fall back
to simulated weather (labeled, but a typo is never reported as not found);
response shape isn't validated before nested array access. Unit defaults
to °C and isn't persisted.
**Fix:** use the API's `utc_offset_seconds` / `current.time` to anchor
indices; generation-token searches; distinguish not-found from offline.

### P1-13. Mail identity is "you"; corrupt store reseeded without backup

Core passes `ctx.user` as a string (`js/core.js:225`); Mail expects an
object, so `userName` is always `'you'` — seed mail addressed to "you",
sent mail from "you", replies greet "you". Corrupt/wrong-shape `Mail.json`
is reseeded and overwritten with no backup (same pattern as
`loadJsonStore`, `js/apps-a.js:330`: corrupt JSON returns fallback but
keeps the fileId, next autosave overwrites the original). Message records
aren't validated: missing `body` crashes render, duplicate ids / unknown
folders / bad timestamps make messages invisible or broken. Discard doesn't
delete an existing draft or confirm losing compose text. Auto-reply fires
for every recipient including yourself. Mobile: folders 118 px + list
190 px leaves ~82 px for the reading pane at 390 px — effectively unusable
(recheck `css/apps.css` mail rules).
**Fix:** pass a user object (or read the string) consistently; validate +
back up stores; single-pane mobile mail with back navigation.

### P1-14. Mobile Safari / small-screen issues

- Window geometry uses `innerHeight`, not `visualViewport`
  (`js/window-manager.js` work-area code): iOS toolbar collapse and the
  software keyboard can misplace sheets. Mobile maximize button is dead —
  `maximizeToggle()` returns immediately on mobile while the button still
  renders. Resize handles are 8 px edges / 18 px corners (hidden on mobile
  via `css/os.css:1953`, but exposed on small tablets).
- `color-mix()` is used pervasively with no fallback (`css/os.css:32-48`
  tokens onward); the only `@supports` fallback covers backdrop-filter
  (`css/os.css:190-195`). On Safari < 16.2 every derived token is invalid →
  transparent surfaces/borders. `data-phase` is never set by JS (grep:
  only CSS references, `css/os.css:85-89`), so `color-scheme` stays dark
  and native controls/scrollbars never follow the day phase.
- Context menus rely on `contextmenu` (`js/core.js:292`, `:323`, `:521`;
  `js/apps-a.js:943`, `:1769`, `:2100`) with no explicit long-press
  implementation outside Minesweeper, while Help promises "Right-click /
  long-press" (`js/apps-b.js:1497`). iOS Safari long-press behavior +
  `-webkit-touch-callout` need a real-device check; assume broken until
  proven.
- Touch targets: DAW 16 steps across 390 px ≈ 17 px-wide cells, roll cells
  ~17×24 px (`js/daw.js:84`, `:90`, `:106`); pan slider remains in the 86 px
  mobile track header while volume hides — overflow. Minesweeper expert
  board ~900 px, intermediate ~512 px (horizontal scroll; cells 28–40 px).
  Paint swatches 26 px (`js/apps-c.js:195`), Notes color chips 26 px
  (`js/apps-a.js:494`), editor tab-close 24 px (`js/apps-a.js:466`),
  breadcrumbs 30 px tall (`js/apps-a.js:426`). Topbar clock is
  `display:none` ≤480 px (`css/os.css:2295-2297`) — dead control on phones
  (sky pill remains, but the clock/calendar entry point vanishes).
- Input font sizes are mostly ≥16 px (good: `css/os.css:121`,
  `js/apps-a.js:452-453`, `js/apps-d.js:130`, `:205`), but verify DAW name
  input / load select and any `css/apps.css` overrides on device; iOS zooms
  on focus below 16 px and doesn't zoom back.
- Audio: `ensure()` resumes only `suspended`, not iOS `interrupted` or
  `closed` (`js/audio.js:40-43`); `note()`/`drum()` auto-create the context
  via `resolveCtxDest()` (`js/audio.js:73-…`) even from non-gesture
  scheduler paths, scheduling against a frozen clock while UI says
  "playing".

### P1-15. Dead / fake / misleading controls inventory

- Topbar Wi-Fi/battery icons are static decoration (`js/core.js:414`,
  `aria-hidden`) that never reflect state.
- Alt+Tab picks `wins[0]` (bottommost), not MRU previous
  (`js/core.js:536-540`); Help claims normal switching
  (`js/apps-b.js:1494`). Launcher has no arrow-key navigation; Escape
  doesn't restore focus. Boot splash: click skips, keypress doesn't.
- Store "Refresh" often has no observable effect; pin toggle rebuild loses
  focus; pinning every app overflows the dock on desktop (`overflow:
  visible`, `css/os.css:879-882` — scrolls only ≤720 px).
- Monitor rAF FPS loop runs while minimized; storage meter denominator
  assumes 5 MB and counts only the current user's FS
  (`js/apps-b.js:1088-1092`), excluding other users/settings/auth/corrupt
  backups — the bar understates real usage. Sky slider writes settings
  twice per input event (storage write + listeners + `applySettings` +
  clock tick each), scrub jank; volume test at volume 0 gives no feedback.
- Change-password UI is dead code (`Sol.Auth.changePassword` doesn't
  exist; hidden by feature check, `js/apps-b.js` account section).
- Files: no routing for `.mp3`/`.wav`/`.svg`/`.js`/`.css` despite
  Music/Code existing; disabled toolbar buttons don't explain why; rename
  can change extension/routing silently. Photos opened from Downloads via
  Files: Photos only searches top-level Pictures, so the viewer id is
  discarded and the grid shows instead. Music volume slider isn't
  persisted and overrides Settings volume; pause/seek/track-change don't
  stop already-scheduled notes (pads ring seconds into the next track).

---

## P2 — edge cases, latent hazards, polish

### Shell / window manager

- Close removes DOM before `onClose` (`js/window-manager.js:535-538`);
  handlers measuring DOM get detached/zero values. `onClose` exceptions are
  swallowed by `safeCall`. Drag/resize global listeners survive if the
  window closes mid-gesture (keyboard/logout) until pointerup/blur; blur
  hides the shield but doesn't cancel the gesture; multi-touch can start
  competing drags. Resize clamp (`js/window-manager.js:451-459`) doesn't
  actually enforce `minW/minH` after work-area clamping — windows can end
  below minimum at screen edges. Floating dock isn't reserved in the work
  area; windows slide under it. Opening a window doesn't consistently move
  DOM focus in; closing/minimizing the focused window doesn't restore focus
  to the next window/invoker. `reportResize` rAF can fire after close and
  call `onResize` on a dead instance. `WM.init()` returns `undefined`;
  core compensates with `|| Sol.WM` (`js/core.js:404`) — brittle contract.
- Context menus: no keyboard navigation/focus management; positioning
  assumes fixed 240 px width / 40 px rows (`js/core.js:100-101`). Login
  user list is `role=listbox` containing interactive `role=option` buttons
  (`index.html:54`, `js/core.js:443`) — invalid ARIA pattern. No CSP meta in
  `index.html`; the inline bootstrap script (`index.html:12-23`) blocks a
  strict CSP without hashes. No `theme-color`.
- Username initial via `slice(0,1)` (`js/core.js:411`, `:444`) can split
  surrogate pairs (username regex mostly prevents it). Login has no
  in-flight guard against double submit. `Sol.download()` revokes the
  object URL after 4 s (`js/core.js:31`) — large WAV on slow Safari may
  fail; filename isn't sanitized centrally (same 4 s pattern at
  `js/apps-c.js:166`, `js/daw.js:844`).

### Auth / storage

- Corrupt backup overwrites prior `:corrupt` (auth and FS). If storage
  initially throws, `storageBroken` is sticky (`js/auth.js:92-143`) and
  existing localStorage data is ignored for memory. Quota write returns
  false with no memory fallback for the account DB (session has a mirror,
  account creation doesn't). Session has no expiry; lock is visual only
  (P1-8). Username list is public on the login screen by design, so generic
  login errors give no enumeration protection. Salted SHA-256/FNV fallback
  is documented toy security — fine as long as UI never implies real
  security; SHA-256 accounts can't log in without `crypto.subtle`
  (non-secure context), error explains this. No cross-tab account-change
  UI refresh (race window is small; writes re-read first).

### Audio

- Input validation: NaN/negative/infinite frequency, duration, gain, time,
  or invalid oscillator type can throw or produce invalid automation;
  `clamp(NaN)` stays NaN (`js/audio.js:16`). Notes scheduled in the past
  are truncated/clicky instead of dropped. `track()` overwrites
  `src.onended` (`js/audio.js:69-72`) — a caller assigning `onended`
  defeats live-source cleanup. Sources connect through
  filter/envelope/panner to master and are never explicitly disconnected
  (DAW panner-per-note; Music `master → analyser`,
  `js/apps-c.js:1512-1515`, where close calls `analyser.disconnect()`,
  `js/apps-c.js:1585`, which doesn't remove master's connection to it —
  reopening accumulates analysers). `stopAll()` stops with no fade
  (clicks) and is global: closing Music kills DAW and vice versa; DAW
  stop/close doesn't call it, so scheduled notes ring after stop/close/
  logout. Offline WAV export bypasses master volume/compressor, fixed
  gain, hard-clamped in the encoder.

### Files / Editor / Notes / Tasks

- Every FS change re-renders Files fully; render serializes the whole FS
  for usage, folder cards clone children, search clones matched subtrees
  (`js/fs.js` `root()`/`children()`/`search()` deep-clone, including data
  URLs). A large Pictures folder makes Files/Photos/Paint repeatedly
  clone/decode full images; Photos grid uses full-resolution data URLs as
  thumbnails and re-renders on *any* FS change (scroll/focus/viewer/zoom
  reset, sort-by-modified can change current index). Whole-tree
  snapshot+serialize per mutation makes autosaves O(tree) repeatedly.
- Files: Backspace deletes the selected item when focus is on a button
  (confirm follows, still accident-prone); Enter on a focused file button
  can double-fire (app keydown + native click); render rebuild loses
  focus; deleted-folder history updates index before checking the target
  exists (`js/apps-a.js:705-718`), desyncing history; deleting a folder
  containing an open Editor/Code/Sheet file leaves stale ids.
- Editor: tab is a `<button>` containing a nested close `<button>`
  (invalid interactive nesting); Save As silently overwrites; no FS-change
  subscription (external edits stale, save clobbers — cross-tab too);
  deleted-file save errors with no Save-As recovery; renamed tab title
  stale; find/replace lowercasing can change string length (Unicode) and
  misalign indices, overlapping matches skipped; every keystroke rebuilds
  tabs/gutter/status/counts (large files feel O(n²)); Tab traps focus;
  `applyArgs({content})` marks imported content saved, so it closes without
  warning; text files literally starting `data:` are rejected as non-text.
- Notes/Tasks: duplicate record ids in stored data aren't deduped
  (delete/edit can hit the wrong/multiple records); orphan `listId` shows
  as Inbox but belongs to no list, edit-save can write `listId: ''`;
  invalid due dates render "Invalid Date"; rename-list allows duplicates
  (add-list checks); render-per-keystroke; checkbox toggle rebuild loses
  keyboard focus; task edit row `setTimeout` focus on every render can
  steal focus or target a detached node after close; progress bar lacks
  ARIA progress semantics; deleting the store file externally → recreated
  on save/close (see P0-1).

### Terminal / Monitor / Store / Help

- Terminal CWD is a stale cloned snapshot: deleting CWD/ancestor elsewhere
  leaves prompt/`ls`/`mkdir` inconsistent; `rm -r` of an ancestor doesn't
  reset CWD unless it's the exact CWD. Path resolution is case-sensitive
  while FS collisions are case-insensitive (`cd documents` fails). Tab
  completion inserts unquoted names with spaces; echo redirect target can't
  contain spaces; tokenizer has no escapes (unmatched quotes, `>` inside
  quoted echo misparsed). `rm -r` deletes children one by one though FS
  folder removal is recursive — many whole-tree saves/renders, partial
  failure leaves a half-deleted tree. Files starting with `-` unreachable
  in `rm` (no `--`). `cat` dumps huge content into one DOM node;
  scrollback unbounded. Ctrl+C blocks copying selected text.
  `userName()` fallback treats the `Auth.currentUser()` Promise as a user
  object → guest. `ls` uses `flatMap` (older Safari check).
- Monitor: refresh on every resize + 1 s interval, computed-style queries
  + graph redraw each second; graph canvas resize checks width only
  (height-only change distorts); x-axis assumes 60 points from the start;
  FPS assumes the interval is exactly 1 s; storage estimate uses browser
  origin quota (misleading vs localStorage); uptime is `performance.now()`
  since navigation. Battery promise after close is guarded — good.
- Store: search/render rebuilds chips/cards per keystroke; duplicate/
  corrupt pins not normalized. Help: shortcut claims vs reality (P1-14/15).

### Browser / Paint / Photos / Music (beyond P1)

- Photos: subfolder images ignored; zoom is width-% only, no pinch/pan;
  arrow keys step photos even when the zoom slider is focused (both
  actions fire); prev/next share one chevron (next rotated); download of
  non-base64 data URLs (SVG text) can fail in `atob`; window title not
  reset after delete/grid. Paint flood-fill/eraser issues in P1-5.
- Music: position derives from next scheduled step, so pause/resume can
  skip/repeat up to the lookahead; visualizer rAF calls
  `getComputedStyle()` every frame; track row is a `<div>` inside a
  `<button>`; end-of-track pads ring into the next track.

### Calculator / Clock / Weather / Mail / Maps / Code / Spreadsheet

- Calculator: `fmtNum()` emits scientific notation the parser can't read
  (equals-again errors); rounding to 1e10 alters large results; implicit
  multiplication `2(3)` errors; percent applies to the whole expression
  (`200+10%` → 2.1); Escape clears and bubbles to shell; focus timeout can
  steal focus after close; history not persisted.
- Maps: no pinch zoom (second touch overwrites drag state); wheel zoom not
  cursor-centered; canvas not keyboard-focusable (no keyboard pan/zoom/pin
  select); full redraw per pointermove; empty search matches the first
  place (`indexOf('') >= 0`) and Go jumps to Central Station; route
  recomputes from current selects, not displayed endpoints; Manhattan
  route can backtrack on midpoint rounding; `roundRect` needs newer
  Safari (fallback exists in one place — verify all); sky timer redraws
  every minute even minimized.
- Code Editor: auto-runs the hello example on open; changing example/
  opening a file overwrites unsaved code without confirm; async arg load
  can overwrite edits made while loading; Save silently overwrites;
  console-hook injection regex `<head[^>]*>` also matches `<header>` and
  `<head>` inside comments/strings (`js/apps-d.js:1302` area); console
  flooding — user code logging in a tight loop appends unbounded DOM nodes
  + aria-live updates (`js/apps-d.js:1289`), message text not
  type/length-validated beyond source/type; sandbox `allow-scripts` only
  (good security; examples shouldn't imply full web platform); line-number
  sync O(lines) per keystroke; Tab traps focus.
- Spreadsheet: CSV export formula injection — text cells starting `+`,
  `-`, `@`, tab export raw (`csvEscape`, `js/apps-d.js:1381-1384`, only
  handles comma/quote/newline); opening in Excel/Sheets can execute them
  as formulas. CSV parser treats a quote anywhere as quoted mode (`a"b`
  swallows commas/newlines). Loading array/string JSON silently empties
  the sheet while status says loaded. Focused cell shows raw formula;
  blur without change can leave it displayed. ArrowLeft/Right don't move
  cells. Table min-width ~1,072 px (mobile horizontal scroll). Sample
  overwrites unsaved sheet without confirm (Clear confirms).

### DAW (beyond P0-3)

- Preset load overwrites all four patterns/BPM/swing with no confirm/undo;
  Clear/Randomize likewise. Pattern switch during playback changes the
  audible pattern mid-bar (fine if intended, undisclosed). Load project:
  `JSON.parse('null')`/arrays/strings can throw on field access; missing
  pattern slots retain old material; bass/lead volume UI, song-mode
  button text/aria, mute/pan controls can diverge from state. Save:
  existing-file match is case-sensitive (`beat` vs `Beat.json` hits FS
  collision instead of overwrite); long name + `.json` can exceed FS name
  limit; load list includes non-DAW JSON in Projects. Export: aria-label
  says two bars, song mode exports eight; no compressor (hard clipping);
  master volume ignored. Live recording quantizes to the highlighted step
  (lags audio scheduling), records while lead is muted, octave-folds
  silently. Keyboard: Space handler intercepts Space on focused buttons
  (breaks button activation, toggles playback); A–K notes fire while focus
  is on controls; root pointerdown steals focus from controls.

### Games

- Chess engine is substantially legal (castling transit, en-passant pin,
  promotion, mate/stalemate, insufficient material, repetition, fifty-move
  all implemented). Depth-3 measured here at 24 ms (initial) / 98 ms
  (middlegame) on desktop Node — synchronous on the UI thread
  (`js/games.js:619-622`), so expect ~3–5× on a phone; noticeable, not a
  freeze. Real issues: `bestMove()` adds `Math.random() * 6` jitter to the
  score and feeds the jittered value into the alpha window
  (`js/games.js:370-373`), causing incorrect pruning bounds;
  `positionKey()` always includes the en-passant square
  (`js/games.js:291-294`) even when no legal en-passant capture exists, so
  threefold repetition can be missed; fifty-move is automatic at 100
  halfmoves (no claim distinction); render rebuilds all 64 square buttons
  per move (keyboard focus lost); captured list replays all prior states
  per render, O(n²); drag has no piece-following visual, 350 ms
  suppress-click race (`js/games.js:582`, `:596`), touch drag can scroll,
  no `pointercancel` handler (stale drag state); promotion overlay has no
  Escape/focus trap; mode buttons lack `aria-pressed`; Flip in AI mode
  doesn't change human color (confusing); sound helper param named `midi`
  but passed frequencies. Container-query units (`9.2cqw`,
  `js/games.js:22`) need Safari 16+; clamp fallback precedes it — good.
- Snake: self-collision checks the tail cell that would vacate this tick
  (`js/games.js:787-797`) — moving into the tail tip falsely dies;
  `placeFood()` infinite-loops on a full board, no win state
  (`js/games.js:721-726`); pressing Left from ready/game-over starts the
  game but the reverse guard rejects left, snake goes right
  (`js/games.js:778-785`); Pause is dead in ready/game-over; game runs
  while minimized (throttled interval can still kill you); high score not
  fully validated, settings write per food; canvas fixed 440×440 backing
  store (blurry on retina); swipe recognized only on touchend (latency);
  focus timeout can steal focus.
- Minesweeper: full cell rebuild + listener rebind per action (expert =
  480 buttons, keyboard focus lost); long-press flag re-renders and
  removes the pressed button, so click may never fire and global
  `longPressed` stays true — the *next* legitimate click is swallowed
  (`js/games.js:928`, `:992-995`, `:1070`); shared press timer breaks
  multi-touch; flagging before first click allowed, counter can go
  negative but `pad3` clamps display to `000`, hiding overflagging; timer
  drifts and runs while minimized/hidden. Emoji face/flag/bomb icons
  (also Weather/Mail-compose emoji) vs the design system.

### Design / contrast (beyond P1-3)

- Sky keyframes themselves are fine (night/day ink-glass pairs are strong);
  the failure is effective alpha over bright horizon/sun + secondary-text
  opacity, worst at dawn/dusk. Pressed-state styles hardcoding dark text
  on accent should be checked against every accent choice × phase.
  `--ink-faint` (63%) is below 4.5:1 in most phases — restrict to
  large/decorative text. Focus ring is accent-colored; with the white
  accent (`#f8fafc`) focus visibility on glass nearly vanishes.

---

## XSS / security — what was checked

No straightforward stored-XSS execution path found in the main user-data
surfaces. Files/Notes/Tasks/Mail/Terminal/Store/Help use `textContent` or
`esc()`; Browser start page escapes quick-link title/URL/host
(`js/apps-c.js:260-263`); `Sol.icon()` only interpolates a validated name
from a fixed table and a clamped integer size (`js/icons.js:95-104`);
Code preview iframe is `sandbox="allow-scripts"` without
`allow-same-origin`, console parent checks `e.source === frame.contentWindow`
+ message type; Browser iframe has an opaque origin; no `eval` /
`new Function` in the tree; Calculator/Spreadsheet use a hand-written
parser; SVG via `<img>` doesn't execute script.

Unsafe-by-design sinks (not currently exploitable; fix before they are):

- Window Manager string `content` → `bodyEl.innerHTML` and string icon →
  HTML (`js/window-manager.js:637`, `:661`). Current callers pass elements
  and trusted icons. Type the API to elements only, or sanitize.
- `rootEl(cls, html)` innerHTML helper (`js/apps-b.js:220`); current
  interpolations are escaped/static. Same for Store card template (escaped
  metadata, trusted icon HTML) and Settings template (escaped username).
- Browser URL normalization should be fuzzed for scheme/userinfo cases
  (P1-4). Download filenames and CSV formula injection (P2) are the
  export-safety gaps. Code-console flood is DoS, not XSS.

## Suggested fix order + regression tests

1. **Session lifecycle (P0-1)** — sequenced logout/switch/delete/reset +
   generation tokens. Tests: send mail → logout → login as B within 4 s
   (B's Mail.json unchanged, no toast); unsaved Editor → logout prompts;
   delete account → close Notes → storage keys stay deleted; pending
   canClose dialog → logout still closes everything.
2. **FS durability (P0-2)** — wire `save-error` to UI, `storage` listener,
   no seed-on-read-error. Tests: fill origin with other users, mutate,
   assert visible error + rollback; two tabs edit, assert no silent
   clobber; getItem throws once, assert tree intact.
3. **Audio (P0-3)** — clamp clap, scheduler resync + throw-safety. Tests:
   drums vol 0 + clap step in playback (no throw, steps advance); fake
   clock jump +60 s mid-play (≤ a few notes scheduled, no burst).
4. **Spreadsheet (P0-4)** — schema-gated load, memoized recalc, change-
   suppression. Tests: Notes.json absent from load list / load refused;
   cumulative-SUM sheet 26 rows recalcs < 50 ms; type `=1+2`, Enter,
   formula survives (confirm P0-4c in a real browser first).
5. **Dead controls + contrast (P1-1/2/3)** — ancestors API, reduce-motion
   wiring, single-alpha glass + accent-derived `--on-accent`. Tests:
   breadcrumb click navigates; toggle stops sky loop + CSS animation;
   contrast matrix dawn/dusk/day/night × slider min/default/max × every
   accent, ink and ink-dim ≥ 4.5:1, primary button ≥ 4.5:1.
6. **Browser/Paint/dialogs/lock (P1-4/5/7/8)**, then P1-9…P1-15, then P2
   by app. Add a mobile-Safari device pass for: long-press menus,
   visualViewport/keyboard sheets, `interrupted` audio resume, input-zoom
   audit, DAW/Minesweeper touch targets.

No code was edited in this pass; this file is the only artifact.
