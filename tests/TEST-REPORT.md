# TidalOS — Test Report

Test Agent, 2026-12-30 ~19:16–19:25 EST. Scope owned: `tests/` only; no app
code was edited. Re-run everything with:

```sh
node tests/run-tests.mjs        # unit tests (localStorage stubbed)
python3 -m http.server 8000     # then open http://localhost:8000
```

**Headline: 158/159 unit tests pass. One high-severity bug — guest login is
broken as wired. Everything else functional at module level; the remaining
findings are integration/CSS-contract mismatches for the Leader's pass.**

## 1. File inventory (at test time)

| File | Bytes | Owner (per AGENT-LOG) |
|---|---:|---|
| `index.html` | 5,754 | Leader |
| `js/main.js` | 17,080 | Leader |
| `js/auth.js` | 14,908 | Backend 1 |
| `js/fs.js` | 21,346 | Backend 1 |
| `js/settings.js` | 7,888 | Backend 2 |
| `js/store.js` | 5,700 | Backend 2 |
| `js/window-manager.js` | 28,608 | Frontend 1 |
| `js/apps-core.js` | 78,594 | Frontend 2 |
| `js/apps-extra.js` | 89,448 | Frontend 3 |
| `css/os.css` | 42,812 | Design |
| `assets/icons.js` | 7,231 | Design |
| `AGENT-LOG.md` | 5,527 | Leader |
| `tests/run-tests.mjs` | 17,006 | Test (this agent) |

Not present at test time: `README.md`, `QUALITY.md` (Quality agent still
working). `apps-core.js` landed during testing and was included.

## 2. Results table

| Check | Result | Detail |
|---|---|---|
| JS syntax (`node --check`, `.mjs` copies) | ✅ PASS | All 9 app `.js` files + test file |
| Unit tests `tests/run-tests.mjs` | ⚠️ 158/159 | Only guest-login test fails (Bug 1) |
| — store helpers | ✅ 26/26 | load/save/corrupt/circular, createStore notify/no-op/persist/reload, uid, debounce flush/cancel, formatBytes, formatDate |
| — auth | ✅ 23/24 | create, duplicate (case-insensitive), invalid name, wrong password, generic unknown-user error, session persist, logout, changePassword old/new |
| — fs | ✅ 43/43 | seed folders + Welcome.txt/README.md, create/write/rename/move/remove, unique-name suffixes `(2)`/`(3)` case-insensitive, root protections, move-into-descendant rejected, findByName, pathOf, export/import round-trip, persistence, per-user isolation |
| — auth+fs integration | ✅ 8/8 | rename migrates fs blob, delete removes it, wrong-password guards |
| — settings | ✅ 23/23 | defaults, validated setters (invalid rejected, value unchanged), onChange, debounced persist, re-init reload, per-user isolation, reset |
| — icons | ✅ 17/17 | `icon()` SVG + fallback, all 13 names main.js uses exist |
| — apps-extra pure helpers | ✅ 15/15 | calculator parser (precedence, parens, `^`, injection throws), `normaliseBrowserUrl`, all 7 factory exports main.js registers |
| HTTP serving (`python3 -m http.server` + curl) | ✅ PASS | `/`, `index.html`, `css/os.css`, all 8 `js/*.js`, `assets/icons.js` → **200**; bogus path → 404; `main.js` served `text/javascript` |
| Import graph | ✅ PASS | All 10 relative imports resolve to existing files; no bare specifiers |
| Duplicate IDs in `index.html` | ✅ PASS | 31 IDs, no duplicates; all 30 `$('#…')` IDs used by main.js exist in the HTML |
| CSS class coverage (spot check) | ⚠️ GAPS | See Bugs 4–5; CSS braces balanced (395/395), 332 classes defined |
| Real-browser interaction (drag/resize/apps) | ⏳ NOT RUN | No live browser in this agent; needs Leader/user smoke test |

## 3. Bugs found

### Bug 1 — HIGH: Guest login can never succeed
- **Where:** `js/main.js:280-286` vs `js/auth.js` `validatePassword()`
  (auth.js ~line 210: empty password → `'Please enter a password.'`).
- **Repro:** Fresh browser → login screen promises *"log in as guest with no
  password"* → type `guest`, leave password blank, Log in → error
  **"Incorrect name or password."** Deterministic, first-run path.
  Unit repro: `tests/run-tests.mjs` "guest login with no password works"
  FAILs with `login returned {"ok":false,"error":"Incorrect name or password."}`.
- **Cause:** main.js does `Auth.createUser('guest','')` (silently rejected —
  return value ignored) then `Auth.login('guest','')` (no such record).
- **Fix (pick one):** (a) main.js uses a fixed internal guest password, e.g.
  `createUser('guest','guest')` + `login('guest','guest')`; or (b) auth.js
  grows an explicit `allowEmptyPassword` option used only for guest. (a) is
  one line and keeps auth strict. Also check the `createUser` result instead
  of ignoring it. Note: if a user first *creates* an account named `guest`
  with a real password, the guest path then fails for everyone — consider
  reserving the name in the create path.

### Bug 2 — MEDIUM: Login casing splits one account into multiple filesystems
- **Where:** `js/main.js:295-300` — `enterDesktop(name)` uses the *typed*
  name; `Auth.login` returns canonical `r.user.name` but it's ignored.
  `fs.js`/`settings.js` keys are case-sensitive (`tidalOS.fs.<name>.v1`).
- **Repro:** Create `Marina`, add files, log out, log in as `marina`
  (auth accepts, case-insensitive) → brand-new seeded Home, empty settings.
  Files aren't lost, just under the other casing — looks like data loss.
- **Fix:** `enterDesktop(r.user.name)` in both login and create paths
  (same for guest). One-line each.

### Bug 3 — MEDIUM: Per-window `onClose` is never called by WindowManager
- **Where:** `js/main.js:111` passes `onClose: made.onClose` to `wm.open()`;
  `js/window-manager.js` `open()` (line ~186) doesn't read `options.onClose`
  — only the constructor callback fires, after removal (`_closeRecord`).
  (apps-core.js header already flags this.)
- **Impact:** Editor's unsaved-changes veto never prompts — closing a dirty
  editor silently discards work. Music's `stopAll` and Clock's cleanup rely
  on self-guarding instead.
- **Fix:** WM stores `options.onClose`; in `_closeRecord`, call it *before*
  removal and abort if it returns `false`. ~5 lines.

### Bug 4 — MEDIUM (visual): Shell classes main.js emits aren't in os.css
- **Where:** `js/main.js` vs `css/os.css`. Design styled `.dock-item`,
  `#notifications`, `.launcher-footer`, `.menu-item`; main.js emits
  `dock-btn`, `dock-dot`, `dock-launcher`, `#toasts` container, `toast show`,
  `launcher-foot`, `menu`, `avatar-dot`, `desktop-icon-art`, `launcher-art`,
  `launcher-empty`, `login-clock-time`, `btn-small` — none defined.
- **Impact:** Dock buttons/running dots, toast positioning, user/context
  menus, and bits of login/launcher render unstyled (functional, ugly).
  Same pattern in index.html: `login-card`, `login-brand`, `field`,
  `boot-name`, `boot-hint`, `topbar-item`, `topbar-userwrap`, `menu` undefined
  (some shell parts are styled by ID, so it partially holds together).
- **Fix:** Leader/Design reconciliation pass — either add alias rules in
  os.css for the emitted names (Design already alias-covers elsewhere) or
  rename in main.js/index.html. Alias rules are safer.

### Bug 5 — MEDIUM (visual): Window state classes use BEM names CSS doesn't define
- **Where:** `js/window-manager.js` toggles `tos-win--active/--inactive/
  --maximized/--minimized/--dragging/--resizing/--resizable/--opening`,
  `tos-win-btn--close/--minimize/--maximize`, `tos-win-icon`,
  `tos-resize-handle(--n…)`, `tos-snap-preview`; `css/os.css` defines
  `.tos-win.inactive`, `.tos-win.minimized`, `.tos-win.maximized`,
  `.resize-handle` instead.
- **Impact:** Function survives (minimize uses `hidden`, maximize sets inline
  rect), but focused/unfocused chrome, maximized corner/radius treatment,
  resize-handle and snap-preview styling don't apply.
- **Fix:** Add BEM alias selectors in os.css (`.tos-win--inactive` next to
  `.tos-win.inactive`, etc.) — no JS change needed.
- **Related:** apps-core/apps-extra emit ~110 `tos-app-*` classes, almost
  none in os.css. Both files carry inline functional styles, so apps work,
  but they won't match the shell's visual identity until Design styles them.

### Bug 6 — LOW: Re-opening a singleton app leaks the discarded instance
- **Where:** `js/main.js:92-113` `openApp()` always runs the factory, then
  WM returns the existing singleton window and drops the new `contentEl`.
- **Impact:** Each dock/launcher click on an already-open Clock starts a
  100 ms interval (`apps-extra.js:2193`) whose element never connects, so
  its self-guard (`wasConnected`) never trips — intervals accumulate
  forever; a phantom timer could even beep/notify. Files/Terminal guard
  themselves; extra apps mostly don't.
- **Fix:** In `openApp`, if `def.singleton !== false` and `wm.get(id)`
  exists, `wm.restore(id)` and return before calling the factory.

### Bug 7 — LOW: Lock screen is cosmetic; user switch keeps old windows
- **Where:** `js/main.js:248-252` `lock()` hides desktop, keeps session.
  Reloading the page auto-enters the desktop (`boot()` → `currentUser()`),
  bypassing the lock. Logging in as a *different* user after lock leaves the
  previous user's windows open on the new user's desktop (FS already
  switched underneath them).
- **Fix:** Track a `locked` flag (sessionStorage) checked in `boot()`, and
  close all windows in `enterDesktop` when the username changes.

### Bug 8 — LOW: `musicVolume` setting doesn't survive reload
- **Where:** `js/apps-extra.js:1810` writes `musicVolume` via
  `Settings.set`; settings.js `sanitize()` drops keys not in `DEFAULTS` on
  `init`, so volume resets every login. Alias keys written alongside
  (`accentColor`, `clock24h`, `soundEnabled`) are likewise dropped — harmless.
- **Fix:** Add `musicVolume: 0.7` (+ validator) to settings `DEFAULTS`.

### Bug 9 — LOW (note): Browser app passes `data:` URLs through
- **Where:** `js/apps-extra.js` `normaliseBrowserUrl` (~line 1199) allows
  `data:` (and `about:`) URLs into the iframe. Self-XSS only in a local OS,
  but `javascript:` is correctly not allowed. Consider dropping `data:`.

### Checked and OK (no bug)
- Passwords salted SHA-256, never plaintext in storage; generic login errors.
- FS unique-name, descendant-move, root-protection, quota/memory fallbacks.
- Settings validation rejects bad theme/wallpaper/accent/clock24 values.
- Calculator is a real parser — `process.exit()` throws, no `eval`.
- No duplicate HTML IDs; every main.js DOM lookup target exists.
- All imports resolve; all assets serve 200 with correct MIME.

## 4. Not covered / needs a real browser
Drag/resize/snap pointer math, Alt+Tab, app rendering against os.css,
Paint/Browser iframe/Music audio, touch behaviour, and the full
boot→login→desktop flow visually. Recommend Leader smoke-tests after fixing
Bugs 1–5, then re-runs `node tests/run-tests.mjs` (guest test should flip
to pass; suite exits 1 until then).
