# SolsticeOS — Quality 1 Plan Review (pre-build)

Reviewer: Quality 1 of 18. Reviewed: `PLAN.md` in full, 2026-12-30 night EST.
Deadline ~03:18 EST Dec 31, 2026 (~7 hours from review).

## Verdict: APPROVE WITH CHANGES

The concept, the Round 1 lessons, and the ship gate are right. "One sky,"
single-tap-opens-everything, classic scripts with no build step, exclusive
file ownership, and real-Chromium click-through are all correct calls.

**But the contracts in §2 are not yet sufficient for 18 agents who only share
this plan.** As written, agents will each invent incompatible answers to the
same questions (return types, async-ness, who owns dock state, how a file
opens in an app, what a confirm dialog is, what selectors the testers click),
and the incompatibilities will surface at integration — i.e. at the deadline,
with the Lead as the only person allowed to fix cross-file issues. That is
exactly how Round 1 quality died, just one level up.

Condition: the P0 items below (1–10) must land as a short **contract addendum**
in PLAN.md (or a CONTRACTS.md every agent is told to read) **before** parallel
app coding starts. This is ~30–45 minutes of Lead writing that saves hours of
integration. If that addendum cannot happen, my verdict flips to **BLOCK** —
do not start 13 parallel writers against §2 as-is.

P1 items (11–20) must be settled before integration/verification, not
necessarily before first code.

---

## What is already good (keep, do not relitigate)

- §0 teardown is honest and the derived rules are the right ones.
- No ES modules / no build step / `file://` must work (§2) — correct for this
  team size and deadline.
- Exclusive file ownership (§5) and "only the contracts below" (§2).
- Zero external assets with offline fallbacks (§2, §7).
- DPR cap, rAF pause on hidden tab, reduced-motion (§1) — right instincts,
  needs tightening (item 9).
- Calculator "safe parser (no eval)" (§4 #14), chess legality non-negotiable
  (§7), cut rule exists (§4).
- Real-browser gate, DOM-stub tests explicitly disqualified (§6).

---

## MUST-FIX

### P0 — before parallel coding starts

**1. Bootstrapping is broken as specified (§2 load order).**
`js/core.js` loads **last** and owns Settings + shell, but `apps-a.js` …
`games.js` load before it and "call `Sol.registerApp` at load." Who defines
`window.Sol` and `Sol.registerApp`? Nobody in the load order before the app
files. Same problem: app files may read `Sol.Settings`/`Sol.FS` at
registration time, before those exist or before a user is logged in.
Fix, explicitly, in the addendum:
- A tiny bootstrap (inline script in `index.html` before the deferred scripts,
  or first lines of `js/icons.js` — pick one, name the owner) defines
  `window.Sol = {}`, `Sol.registerApp` (pushes onto `Sol._apps` queue),
  `Sol.esc`, and any other shared utils (item 6).
- Rule: **registration is declarative only.** No app file touches FS, Settings,
  Auth, Sky, Audio, or the DOM at load time; everything happens inside
  `create(ctx)`. Core drains the registry at init.
- Duplicate `id` registration: define behavior (throw in console = gate
  failure is fine, but say so; silent overwrite hides a missing app).
- One script throwing/404ing must not white-screen the OS: core init wraps
  per-app `create()` in try/catch → toast + no orphan window (see item 3).
  A syntax error in one app file still kills that file only — acceptable, and
  the gate catches it, but say the failure mode out loud.

**2. There is no DOM contract. Testers and designers will guess (§2, §3, §5, §6).**
PLAN.md never names the shell's element IDs/classes. Lead (core.js),
Designer 1 (os.css), Frontend 1 (window-manager), and all three testers will
invent different selectors; Tester 1's harness (§6) is unwritable until this
exists, and will be rewritten if written before it.
Fix: addendum lists the exact shell DOM: IDs for sky canvas, boot, login,
desktop, topbar, dock, launcher, window layer, toast layer, menu layer;
z-index ladder (sky < desktop icons < windows < dock/topbar < launcher <
menus < toasts < login/boot — or whatever Lead chooses, but written down);
and a **test-selector convention**: every interactive element gets
`data-testid` or at minimum `data-app="<id>"` / `data-action="<verb>"`.
Text-content clicking breaks the first time a label changes. Also specify
cascade order of `css/os.css` vs `css/apps.css` in `index.html` (item 8).

**3. App lifecycle contract is half-defined (§2 registerApp / ctx).**
Unanswered questions every frontend agent will answer differently:
- `create(ctx)` sync only, or may it return a Promise? (Files/Photos/Weather
  will want async.) Pick sync-with-internal-async and say so.
- `singleton: true` + `openApp(id, args)` while already open: focus only, or
  deliver new args? Files → Editor "open this file" while Editor is open with
  tabs **requires** args delivery. Define `onArgs(args)` in the returned
  handle, or define that core calls `create` again — pick one.
- Returned handle: which of `onClose/onFocus/onResize` are optional, what
  arguments they get (`onResize(w,h)`? body size or window size?), and is
  there `onMinimize/onRestore`? Music/DAW/games need pause-on-minimize/close
  or audio/timers leak after the window is gone. **Cleanup obligation** must
  be stated: every interval/rAF/listener/AudioNode an app creates, the app
  kills in `onClose`. The gate should open→close→reopen every app twice.
- **Close veto is impossible as specified**: Text Editor needs an unsaved
  guard (§4 #2) but `onClose` is a notification, not a veto. Add
  `canClose() → bool|Promise<bool>` (or `onClose` returning `false` vetoes)
  to the WM contract, and define what the WM does on veto (nothing; app shows
  its own confirm).
- `ctx.win.setTitle/close/focus` vs the WM handle `{setTitle, close, …}` —
  two overlapping APIs for the same window. State that ctx.win **is** a
  restricted view of the WM handle, who constructs it (core), and that apps
  never call `Sol.WM` directly (or explicitly allow it — but one rule).
- Registration metadata gaps: `minWidth/minHeight` (DAW/Chess/Spreadsheet at
  390px wide will be unusable or clipped — Round 1's exact wound),
  `category` enum (launcher categories §2 vs Store categories §4 #8 vs the
  table — one list, written down), unknown `icon` name fallback, unknown
  `openApp(id)` behavior (toast, not throw).
- Window content sizing: does `el` fill the window body (`height:100%`,
  own scrolling) or does the WM scroll it? Every app must know. State:
  body is a flex column, app root `flex:1; min-height:0; overflow:auto`
  unless the app manages its own panes.

**4. Auth contract hides an async landmine and undefined semantics (§2 Auth).**
`crypto.subtle` is **asynchronous**; `login(name, pass) → {ok, user|error}`
reads synchronous. Backend 1 will write Promises; Lead's login UI, written
against the plan, may not `await`. Define every Auth method as returning a
Promise (or explicitly sync-with-FNV-only — no, use Promises), and the exact
result shapes for `createUser`/`deleteUser`/`currentUser` (user object
fields: `{name}` only? created date?).
Also undefined: username rules (charset/length/case-sensitivity — this is
also an XSS and localStorage-key-collision surface, item 12), password
minimum, duplicate-user error, wrong-password vs no-such-user error text,
what "session persists" stores (username in localStorage is editable by
anyone with devtools — fine for a local toy OS, but the plan must state the
threat model plainly so nobody markets this as secure accounts, and the FNV
fallback must not be described as hashing security).
`deleteUser` coordination: who deletes that user's FS tree, Settings, mail,
dock pins, high scores? If Auth only deletes the credential record, orphaned
data + a re-created same-name account inheriting a stranger's files. Assign:
core orchestrates deletion across namespaces, or Auth owns a key registry.
**Lock vs logout** (§2 shell) are listed but never defined: lock = session
kept, windows stay, password to return? Logout = close all windows, stop
audio, `FS.init` reset? Guest: does guest data persist across reloads or
reset each login? Decide now; Files/Settings/Store behavior depends on it.

**5. FS contract: inconsistent returns, no change events, no seed spec (§2 FS).**
- Return types: quota errors return `{ok:false,error}` — so do successful
  `createFile/write/rename/remove/move` return `{ok:true, node}` or the node
  or nothing? `read(id)` on a folder/missing id? `children(id)` on a file?
  One convention for all mutators + all failure modes, in the addendum.
- Collision/cycle rules: create/rename to an existing sibling name (error?
  auto-"(2)"?), `move` into own descendant (must reject), `remove` root or
  non-empty folder (recursive?), `rename` root. Terminal `rm`/`mkdir` (§4 #5)
  and Files (§4 #1) must surface the **same** errors.
- **Seeded tree is unspecified** but at least five apps depend on it: exact
  folder names/paths (Documents? Pictures? Music? Downloads?), starter file
  names/contents, and who writes the starter content. Photos reads
  "FS Pictures," Paint saves "to Pictures," Editor/Notes autosave somewhere —
  if F2/F4 guess different folder names, integration breaks silently.
  Specify the seed tree verbatim, plus stable well-known lookup (e.g.
  `FS.byPath('/Pictures')`) or seeded node IDs.
- **No change notification.** Terminal `touch`, Editor save, Paint save →
  Files/Photos/Desktop won't refresh. Add `FS.onChange(fn)` (payload: what
  changed, or just "invalidate") and the same signature discipline for
  `Settings.onChange` (key, value? or whole object?) and `Sky.onChange`
  (payload + throttle — see item 9). Include unsubscribe or state
  "subscriptions live for the session, apps must guard against closed-window
  callbacks" — otherwise closed apps keep receiving events and throw.
- `usageBytes()` definition (UTF-16 code units ×2? JSON length?) — Settings
  storage display (§4 #6) and quota warnings need one number.
- Whole-tree JSON in one localStorage key means every keystroke-autosave
  (Notes §4 #3) re-serializes the entire tree including Paint PNG dataURLs.
  State the size budget per user and the write strategy (debounce autosave;
  content size cap per file with a real error to the user). See item 13.

**6. Missing shared UI/util APIs — every agent will invent their own (§2, §4).**
The plan has `ctx.notify` and nothing else. Apps need, and will otherwise
each hand-roll incompatibly (or worse, use `window.confirm/prompt`, which is
ugly, blocks the tester harness, and behaves differently in the sandbox):
- `Sol.UI.confirm({title, body, danger}) → Promise<bool>` and
  `Sol.UI.prompt(...) → Promise<string|null>` (rename/new folder/delete/
  reset/unsaved-guard all need these; Tester 1 needs **one** known DOM shape
  to accept confirms, §6).
- Context-menu API (dock right-click, Files right-click, desktop right-click
  are all in §2/§4 with no owner): `Sol.UI.menu(x, y, items)` with item
  shape `{label, icon, danger, disabled, action}`.
- `Sol.esc(str)` HTML-escaping (item 12) and a stated rule for its use.
- Download helper (Paint PNG, Spreadsheet CSV, DAW WAV, Files download):
  one `Sol.download(name, blobOrDataUrl)` so iOS quirks are handled once.
- Formatters: bytes, dates/times (24h setting §4 #6 affects topbar, login,
  Clock, Files, Mail — one formatter reading Settings, or each app diverges).
Assign an owner (Lead, in core.js or a small `js/ui.js` added to load order)
**now**, or accept five incompatible confirm dialogs.

**7. Cross-app routing and shared state ownership are unassigned (§2, §4).**
- **Open-with routing**: Files double… single-click on a `.txt/.png/.html/
  .csv/.json` opens which app with what `args` shape? Define the table
  (extension/mime → appId) and the args contract (`{fileId}` — and Editor,
  Photos, Paint, Code, Spreadsheet, DAW project-load all consume exactly
  that). Without this, F2's Files and F4/F5's apps cannot integrate.
- **Dock/desktop pins**: Store pin/unpin (§4 #8), dock rendering (§2),
  desktop icons (§2), Settings dock size/position (§4 #6) — who owns the
  persisted pin list, under what key, with what default set? If Store and
  core both write it, last-writer wins and pins vanish. One owner (core),
  Store calls an API (`Sol.Shell.setPinned(id, where, bool)` or similar).
- Default pinned/desktop app set and launcher category order: product
  decisions, needed by Lead + F3 + Designer 1 before they build.
- Settings defaults table (accent, glass opacity, dock size/position, 24h,
  volume, sky override/speed): F3 builds the Settings UI, Lead owns
  `Sol.Settings`, Designer 1 consumes variables, Backend 3/4 consume
  sky/volume. Defaults + key names + value ranges belong in the addendum.
  **Dock position** (bottom/left/right?) is a major shell-layout feature
  hiding in a settings row — either spec all positions' layout impact on
  WM safe-area/cascade, or cut position and keep size only. Recommend cut.
- **CSS variable ownership clash**: Sky writes `--accent`/`--glass` (§1);
  Settings lets the user set accent + glass opacity (§4 #6). Who wins, and
  how do they compose (user accent overrides sky accent? glass opacity
  multiplies sky glass alpha)? Define precedence or the two agents will
  fight over `:root` every animation frame.

**8. Design system is a class-name list, not a contract (§3).**
`.btn`, `.toolbar`, `.sidebar`, `.card`, `.menu`… with no HTML patterns,
variants, or states. Two designers split `os.css`/`apps.css` with overlapping
territory (toolbar/sidebar/card/menu are both shell and app components) and
unspecified stylesheet order — specificity wars are guaranteed, and six
frontend agents will each invent markup for the same components.
Fix: addendum (or Designer 1's first deliverable, **before** frontend agents
write markup) gives copy-paste HTML patterns for: button variants + disabled/
danger/active states, toolbar, sidebar+list-row (selected state), card,
menu, field+label+error, segmented, switch, slider, empty state, dialog,
toast; the full CSS variable list (missing today: `--ink-dim`, `--danger`,
`--success`, `--warning`, shadow tokens, `--topbar-h`, dock height, radius
tokens, font stacks, spacing scale); which file owns which classes; and
scrollbar styling. Frontend agents blocked on this should build logic with
semantic markup and restyle — say that sequencing out loud so nobody waits
idle or builds throwaway CSS.
Contrast (§1/§3): flipping `--ink` by phase is **not sufficient** — glass is
translucent over a moving sky; text sits over bright cloud/sun/horizon glow
at dawn/dusk, the worst cases, not over the average palette. Require a
minimum glass opacity/scrim behind text-bearing surfaces and contrast checks
against worst-case sky pixels (sun disc behind a window), all four phases,
for `--ink` **and** `--ink-dim` (secondary text is where this will fail).

**9. Sky + backdrop-blur performance will melt phones (§1, §3, §7).**
A full-screen canvas repainting via rAF **under** `blur(18px) saturate(1.3)`
glass on every window/dock/topbar means the compositor re-blurs constantly.
On desktop Chromium: fine. On a phone (Safari especially): jank, heat,
battery — and "dead-feeling" is the exact complaint that killed Round 1.
§7's "blur radius reduced ≤720px" is not enough. Require:
- Sky frame-rate cap (clouds/sun move slowly: 10–15 fps is visually
  identical; twinkle can be cheap or dropped on mobile), static frame under
  reduced-motion (not just "respects"), pause when tab hidden (already §1)
  **and** when login/desktop not visible.
- DPR cap 1.5 desktop / 1.0 mobile; resize/orientation handling specified
  (debounced, canvas backing store, no layout thrash).
- `-webkit-backdrop-filter` prefix + `@supports` fallback to more opaque
  glass where backdrop-filter is unavailable — otherwise Safari gets
  near-transparent windows with unreadable text.
- Sky API precision: `phase` enum values (dawn/day/dusk/night — exact
  strings, F3 Settings + F5 Weather/Maps + topbar pill all branch on it),
  `palette` object shape, `setOverride(hour)` fractional hours + persistence
  owner (Sky or Settings? — Settings UI scrubs it, topbar pill displays it,
  reload must restore it; one owner), `setSpeed` semantics (×real-time?
  wrap at 24h? does override+speed compose?), `onChange` throttle (a scrub
  slider firing palette writes + CSS var writes per input event is fine;
  firing app callbacks per frame is not).
- Determinism for screenshots (§6): override hour must fully determine the
  frame (seeded stars/clouds, shooting star suppressed or seeded), or
  day/night screenshots are unreviewable noise.

**10. Audio/DAW contract cannot support WAV export as written (§2 Audio, §4 #21).**
`Sol.Audio.note/drum` are bound to the live AudioContext; `OfflineAudioContext`
export needs the **same synth voices rendered into a different context**.
If `note()` doesn't take a target context/destination, Backend 4 will either
duplicate the synth inside daw.js (divergent sound) or discover this at
export time. Fix in addendum: voice functions accept `{ctx, dest}` (default
live master), `note` param validation + midi→freq ownership, `time` base
defined (AudioContext time, seconds), drum type enum exact strings.
Also missing: `stopAll()`/cancel-scheduled (closing DAW/Music or logging out
must silence scheduled notes), scheduler ownership (lookahead timer — DAW
and Music must not both run transports; define global now-playing/pause
behavior when both open), `setVolume` range (0–1 vs 0–100) + persistence
owner, `ensure()` returning a Promise and iOS Safari unlock discipline
(create/resume inside the gesture handler; handle `interrupted` state).
DAW project file format + preset storage location (FS file? localStorage
key?) and piano-roll data model are Backend 4-internal — fine — but the
**file extension + open-with routing** (item 7) is not.

### P1 — before integration / verification

**11. App scope vs. staffing is unrealistic; cut rule has no trigger (§4, §5, §7).**
Frontend 5 alone owns **seven** apps including Maps (pan/zoom/search/routes),
Code Editor (run + console capture), Spreadsheet (formula parser), Mail,
Weather, Clock, Calculator. Frontend 2 owns Files+Editor+Notes+Tasks.
At the stated depth, F5's list is not buildable by one agent in the window,
and §4's cut rule ("cut and replaced") has no decision point, owner, or
timebox — a replacement app started late is worse than a cut. Fix:
- Tier the 24: **must-ship 18** (named) vs **stretch 6** (named), so cuts
  are pre-decided, not negotiated at 02:00. DAW + Chess are owner-required;
  protect them by cutting elsewhere first.
- Scope fences per risky app, in the addendum: Chess legality set (castling,
  en passant, promotion, stalemate — repetition/50-move optional? say so;
  AI depth/time cap so minimax never freezes the UI thread — depth 3 with
  move ordering or a time budget, and it runs on the main thread: state the
  max think time); Terminal exact command list + error message style;
  Spreadsheet formula set + error values (`#DIV/0!` etc.) + circular-ref
  handling; Maps place dataset (invented places must not pretend to be real
  geodata); Mail seeded content owner.
- **Browser app honesty** (§4 #10): cross-origin iframe history is
  unreadable and many sites send `X-Frame-Options`/CSP frame-ancestors.
  Back/forward can only be the app's own typed-URL stack, and blocked-site
  detection is unreliable (load event fires for error pages in some
  browsers). Spec best-effort behavior + the blocked message trigger, or
  Tester 1 will file it as broken buttons.
- **Weather** (§4 #16): name the Open-Meteo endpoints (geocoding + forecast),
  timeout, cache key/TTL, units (°F/°C + setting?), no geolocation prompt
  without user action, and simulated fallback must be **labeled simulated**
  in UI — fake weather presented as real is a trust bug. Sandbox harness has
  no network (§6): the fetch path will be untested unless stubbed (item 16).

**12. XSS: no escaping contract anywhere (§2, §4).**
User-controlled strings flow into DOM in nearly every app: usernames, file/
folder names, note titles, task text, mail subjects/bodies, terminal
`echo`/`cat` output, bookmarks, spreadsheet cells, weather city names,
store/launcher search echo. Six frontend agents writing template-literal
`innerHTML` **will** ship stored XSS against the user's own session (and
against other local users' data via shared rendering paths) unless the rule
is mechanical: `Sol.esc()` exists (item 6), **all** interpolated user strings
go through it or through `textContent`, no inline `onclick` with interpolated
names, no `innerHTML` for mail/file content preview.
Specifics: Code Editor Run (§4 #19) iframe must be
`sandbox="allow-scripts"` **without** `allow-same-origin` (both together =
no sandbox for same-origin content), `srcdoc` assembled so user code
containing `</script>`/quotes can't break out, console capture via
`postMessage` with origin `'null'` validation + message-shape checks (any
iframe can postMessage the shell). Browser app iframe sandbox flags: decide
and document the tradeoff. Photos/Paint opening user SVG/HTML files: never
render as live DOM; `<img src=data:>` only. External links:
`rel="noopener"`. Add an XSS payload test to Tester 2's list (item 16):
create file/note/task/user named `<img src=x onerror=alert(1)>`, open every
surface that renders it, assert no execution, no console error.

**13. localStorage: limits, schema, corruption, multi-tab (§2).**
"All state in localStorage, namespaced `solstice:`" is the whole plan.
Missing: key inventory (owner per key — Auth, FS, Settings, pins, mail,
bookmarks, weather cache, high scores, DAW presets…), schema versioning
(`solstice:v1:…`) so a mid-night format change doesn't brick existing users,
per-user key derivation (username encoding — item 4), and a **total size
budget**: localStorage is ~5MB per origin; one Paint PNG dataURL can be
1–3MB, Photos sky snapshots similar, DAW projects + mail + FS tree share the
same pot. Quota failure must reach the user as a real message on **every**
save path (Notes/Editor autosave failing silently = data loss that reads as
"buttons don't work"). Safari private mode throws on `setItem`; `file://`
localStorage persistence varies by browser. Corrupt JSON on load: fallback
to seed + preserve the corrupt blob under a backup key, never white-screen.
Multi-tab: two tabs = last-writer-wins data loss; either listen to `storage`
events for FS/Settings or explicitly declare single-tab and warn on second
tab. Settings "reset" (§4 #6) scope: current user vs all users, confirm
copy, reload behavior. Recommend a storage-usage warning threshold in
Settings before the wall, not after.

**14. Mobile/Safari pitfalls beyond viewport width (§3, §6).**
The gate is Chromium-only; the owner will very likely open this on an iPhone.
Unaddressed: `100vh` vs `100dvh` (address-bar resize), safe-area insets
(notch/home indicator vs dock/topbar), iOS input auto-zoom (inputs <16px
font), virtual keyboard shrinking the visual viewport over sheets,
overscroll/rubber-banding, `touch-action` scoping (drag handles `none`,
scroll areas untouched — getting this wrong makes windows unscrollable or
undraggable), sticky hover (dock magnification), long-press equivalents for
**every** right-click (dock menu, Files menu, Minesweeper flags §4 #24 —
long-press also triggers text selection/callout without
`-webkit-touch-callout:none` + `user-select:none` on those surfaces),
HTML5 drag-and-drop doesn't exist on touch (Files move needs a menu path),
download attribute behavior on iOS, `crypto.subtle` secure-context limits
(already noted §2 — good), and non-standard APIs that must be
feature-detected, never assumed: `navigator.getBattery`,
`performance.memory`, `navigator.hardwareConcurrency` (Monitor §4 #7 must
degrade per-stat, with "not exposed by this browser" states — a Monitor full
of `undefined` is a beginner-app tell). Touch targets ≥40px (§3) is below
Apple's 44px guidance; bump to 44 where layout allows. Either add a WebKit
pass to the gate or record "Safari unverified" as an explicit accepted risk
in AGENT-LOG — not silence.

**15. Accessibility is asserted, not specified (§2, §3, §5 Tester 3).**
"Real `<button>`s with aria-labels" is the floor, not the plan. Missing:
focus management (login→desktop, window open focuses window, close returns
focus to invoker, launcher/menus/dialogs trap focus + Esc + arrow-key
navigation + return focus), roles (`dialog`, `menu`/`menuitem`, `listbox`
where apt), `aria-live` for toasts, keyboard-only window move/resize
alternative (at minimum maximize/restore + snap shortcuts), roving tabindex
or plain tab order decision for dock/desktop icons, canvas apps' text
alternatives (sky is decorative `aria-hidden`; chess board, minesweeper
grid, paint canvas, maps need labels/keyboard operability — chess and
minesweeper are fully keyboard-playable if built as buttons/grid; decide),
color-only signals (running dots, note colors, task priority, weather
states need text/icon redundancy), 200% zoom behavior (windows clamp, dock
scrolls), reduced-transparency respect alongside reduced-motion. Tester 3's
"contrast" check needs a method: computed styles over a known sky override
hour, worst-case phase (item 8), not eyeballing screenshots.

**16. Verification gate (§6) can pass dead buttons — the Round 1 failure.**
"Click every visible enabled button… zero console errors" proves buttons
don't crash; a button wired to nothing passes. Round 1's icons didn't error
either. Strengthen:
- **Effect assertions**: per app, a short manifest of actions with expected
  observable state change (window opens, row appears, value changes, file
  exists in FS). Tester 1 clicks; the manifest says what must be true after.
  App owners supply their manifest lines (they know the intended effects) —
  assign this in the addendum or testers must reverse-engineer intent.
- **Stateful/destructive ordering**: "close buttons last, confirms accepted"
  is not a plan for delete-account, reset, logout, remove-file, DAW record,
  timer alarm, downloads, external navigation. Classify actions
  safe/destructive/external in the manifest; destructive ones run in a
  throwaway user; downloads and iframe navigation are stubbed/asserted, not
  followed.
- **Dynamic controls** (menus, dialogs, chess promotion picker, DAW step
  grid, spreadsheet cells, calculator keys, paint tools, launcher results)
  only exist after actions — the harness needs scripted flows per app, not a
  flat button sweep. Budget tester time accordingly; this is the biggest
  harness cost and §6 currently waves at it.
- **Zero-console-errors needs an allowlist policy**: favicon 404 (serve one),
  Weather fetch failure offline, blocked iframe messages, AudioContext
  autoplay warnings. Decide: stub network deterministically (route
  interception already planned — stub Open-Meteo responses too, so the
  online path is actually tested), and any allowlisted error is listed in
  AGENT-LOG with a reason. Silent allowlisting = gate theater.
- **Coverage additions**: wrong-password/duplicate-user/guest flows,
  multi-user isolation (user B cannot see user A's files/settings),
  persistence assertions per app (create data → reload → data present, not
  just "reload and confirm persistence" in general), XSS payloads (item 12),
  keyboard-only pass (Tab/Enter/Esc/Alt+Tab/Ctrl+K), sky phase matrix
  (override 0/6.5/12/18.5 screenshots + contrast), reduced-motion,
  `file://` load smoke test (promised in §2, untested in §6), GitHub Pages
  subpath load (relative paths only — one absolute `/js/…` breaks the live
  site while passing locally), performance smoke (sky fps + long-task check
  with several windows open on mobile viewport).
- Screenshots (§6) need a human/design review step with criteria (Quality 2),
  including **every app** at desktop + a mobile subset — seven beauty shots
  won't catch a clipped DAW.

**17. Integration cadence: big-bang at the deadline (§5, §6).**
13 writers + Lead integrating + verifying + pushing, with no checkpoints.
Lead is also shell/settings author — the bottleneck and the integrator are
the same person. Require: (a) **skeleton first** — index.html + bootstrap +
stub registry + one dummy app opening in a real window, click-tested in
Chromium within the first hour, before app agents go deep; (b) named
integration checkpoints (e.g. T+2h shell+auth+fs+sky+WM together; T+4h all
apps registered and opening; feature freeze time after which only fixes);
(c) handoff format per agent (files touched, contract deviations, known
gaps) in AGENT-LOG; (d) who may fix a cross-file bug when the owner is done
(Lead, but then Lead's own shell work slips — name a deputy or accept it);
(e) contract-change protocol: addendum changes after coding starts get
broadcast to all agents, not edited silently. Shared-file contention:
`index.html`, PLAN.md, AGENT-LOG.md — single-writer rule per file applies to
these too; state it.

**18. Window manager edge cases that will read as "broken" (§2 WM).**
Cascade algorithm bounds relative to topbar **and dock** (Round 1 clipped
under topbar; don't clip under dock instead), snap zones/thresholds and
unsnap behavior, maximize restore geometry, minimize animation target,
focus/MRU order for Alt+Tab (core or WM owns the switcher UI?), Esc closes
what first (menu > launcher > dialog > window — define the stack), dragging
over iframes (Browser/Code preview swallow pointer events — need a
transparent drag shield or pointer capture on the titlebar; classic bug,
will happen), resize handles vs window scrollbars vs touch targets, mobile
sheet mode: drag/resize disabled or partial, close/minimize still reachable
with keyboard open, multiple windows on mobile (stacked sheets? one visible
+ dock switch?). `list()`/`get(appId)` return shapes; `closeAll()` on
logout must run each app's `canClose`/cleanup (item 3) — or explicitly
force-close on logout and accept unsaved loss with a warning.

**19. Shell/product decisions still open (§2 shell, §4).**
Boot splash duration + skip (a splash that delays login on every reload
will annoy; skippable by click is stated — also any key, and cap ~1s);
login clock/sky behind glass contrast; create-account validation messages;
topbar active-app name source (focused window title — WM must expose focus
changes to core: callback in `WM.init(layerEl, callbacks)` — **callbacks
shape is unspecified**, define `onFocusChange/onWindowsChange` for dock
running dots + topbar); clock click → Clock app, sky pill → Settings sky
section (deep-link args shape: `openApp('settings', {section:'sky'})` —
define section ids); Ctrl+K launcher vs browser/OS conflicts; Alt+Tab
browser conflicts (may be intercepted by OS — provide fallback shortcut);
context menus on desktop (New Folder? Change sky? — decide items or cut);
toasts: duration, stacking, action buttons?, aria-live (item 15).

**20. Ship/push specifics (§6).**
Repo `MESKONE0722/Browser-os-` — exact name/case confirmed? Pages source
(branch + root path) enabled before the deadline crunch, `.nojekyll` if
needed, relative asset paths only (item 16), version marker location
(`data-version` on `<html>`? value format — tester/live check reads it),
Round 1 stale-file removal method and fallback reporting (stated — good),
scrub rule for anything pushed (no personal names/handles in code, seed
content, or commit messages), cache-busting on live verify (Pages CDN lag
can serve Round 1 after push — verify with cache-bypass and say how long to
wait before declaring failure), rollback = previous commit hash recorded in
AGENT-LOG before push.

---

## Nice-to-haves (only after must-fix; do not let these eat the deadline)

- Export/import user data (JSON backup) — also the quota/corruption escape
  hatch (item 13). Cheap once key inventory exists.
- Trash/recycle bin in Files instead of permanent delete; undo toast.
- Device file upload into FS (`<input type=file>`) + per-file download —
  makes Files/Paint/Photos feel real; watch size caps (item 13).
- PWA manifest (installable, icon, theme-color following sky) — **without**
  a service worker, or with a strictly versioned one; a stale-cache SW at
  deadline is a self-own.
- Sky snapshot → Photos is already implied (§4 #12 "set as… (sky
  snapshot)"); define it as save-PNG-to-Pictures or cut the wording.
- Launcher actions (calculator result, "lock", "sky: dusk") beyond app search.
- EN/ES toggle for shell strings — owner is bilingual; only if string
  externalization is free, which at this deadline it is not. Skip unless
  trivial.
- Achievements/high-score sharing between Snake/Minesweeper/Chess in Store
  or Help. Cosmetic; last.

## Bottom line for the Lead

Write the contract addendum (items 1–10) first — bootstrap + registry queue,
DOM/test selectors, lifecycle + close-veto, Auth async + semantics, FS
returns/seeds/events, shared UI/esc/download/formatters, open-with routing +
pin/settings ownership + variable precedence, design patterns + contrast
rule, sky perf caps + API precision, audio voice-context + stopAll. Tier the
apps and fence the risky scopes (item 11). Then let 13 writers run. The
concept will carry the design; only the contracts can carry the integration.
