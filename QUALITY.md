# TidalOS — Quality Review

Quality Agent, 2026-12-30. Scope owned: this file, plus one clearly marked
append-only polish section at the end of `css/os.css` (exact CSS in the
appendix). No other code was edited. Method: waited for modules to land
(`apps-core.js` arrived mid-review and is included), read every module,
grepped for `innerHTML`/iframe/storage/animation patterns, computed WCAG
contrast ratios from the CSS tokens, `node --check` on all JS (all pass).
No live browser was available to this agent, so anything needing real
rendering/pointer behaviour is listed under "Pending verification" — the
Test Agent's report (`tests/TEST-REPORT.md`, 158/159 unit tests) corroborates
several findings below and is cross-referenced where relevant.

## Verdict

Strong bones: zero external assets/fonts, no framework, ~319 KB total
(~86 KB gzipped concatenated), user data rendered via `textContent`/`esc()`
almost everywhere, salted password hashes, quota-aware storage fallbacks,
reduced-motion support, and a coherent teal/sand identity. The risks are
integration seams, not architecture: a broken first-run guest path, a
dropped `onClose` contract, class-name mismatches between shell/WM and CSS
(mostly bridged by the polish append), and a handful of keyboard/touch dead
ends. Fix the P0/P1 list and this is shippable as a local browser OS.

## Snapshot (bytes, at review time)

| File | Bytes | Note |
|---|---:|---|
| `index.html` | 5,754 | integrated, semantic landmarks, good aria on shell controls |
| `css/os.css` | 42,812 → 50,3xx | +7.4 KB Quality polish append (see appendix) |
| `js/main.js` | 17,080 | shell/boot/login/desktop |
| `js/apps-extra.js` | 89,448 | largest file; 7 apps, heavy inline styles |
| `js/apps-core.js` | 78,594 | Files/Editor/Terminal |
| `js/window-manager.js` | 28,608 | pointer drag/resize, Alt+Tab |
| `js/fs.js` | 21,346 | per-user JSON tree in localStorage |
| `js/auth.js` | 14,908 | salted SHA-256, generic errors |
| `js/settings.js` + `js/store.js` | 13,588 | validated setters, quota-aware save |
| `assets/icons.js` | 7,231 | ~70 inline stroke SVGs, `aria-hidden` baked in |

No images, fonts, or CDN requests anywhere (only `data:` favicon/grain and
the Browser app's user-chosen URLs). That is the single best performance
decision in the project — keep it.

## Findings, ranked

### P0 — fix before calling it done

1. **Guest login can never succeed** (`js/main.js:283` vs `auth.js`
   `validatePassword`). The login screen advertises "log in as **guest**
   with no password", but `Auth.createUser('guest','')` is rejected for the
   empty password (result ignored), then `Auth.login('guest','')` fails
   with "Incorrect name or password." Deterministic on the exact first-run
   path a new visitor tries. (Test Bug 1, the one failing unit test.)
   Fix: fixed internal guest password in main.js, check the `createUser`
   result, and reserve the name `guest` in the create-account path so a
   real account can't squat it.
2. **Per-window `onClose` is silently dropped** (`js/main.js:106` passes it;
   `window-manager.js` `open()` never reads it). Consequences: closing a
   dirty Text Editor discards work with no confirm (the veto in
   apps-core never fires), and **Music keeps playing after its window
   closes** (`apps-extra.js:1842` `onClose: stopAll` never runs; no
   `isConnected` self-guard, unlike Clock/Files/Editor). Reopening Music
   layers a second stream over the orphaned one with no way to stop the
   first short of reload. Fix in WM: store `options.onClose`, call before
   removal, abort close if it returns `false` (~5 lines; Test Bug 3).
3. **Lock screen leaks across users** (`js/main.js:248`). `lock()` only
   hides the desktop; the session persists, so a reload auto-enters past
   the lock, and logging in as a *different* user after lock leaves the
   previous user's windows open over the new user's filesystem. Fix:
   `locked` flag in sessionStorage checked at boot + `wm.closeAll()` in
   `enterDesktop` when the username changes. (Test Bug 7.)
4. **Login casing splits filesystems** (`js/main.js` `enterDesktop(name)`
   uses the typed name; FS/settings keys are case-sensitive). Create
   `Marina`, log in as `marina` → empty seeded Home; looks like data loss.
   Fix: `enterDesktop(r.user.name)` everywhere. (Test Bug 2.)

### P1 — should fix

5. **Browser iframe sandbox is self-defeating** (`apps-extra.js:1227`):
   `sandbox="allow-scripts allow-same-origin allow-forms allow-popups
   allow-popups-to-escape-sandbox"`. `allow-scripts` + `allow-same-origin`
   together let a same-origin framed page reach into the parent and strip
   its own sandbox; `allow-popups-to-escape-sandbox` lets popups out
   entirely. Combined with `normaliseBrowserUrl` (`apps-extra.js:1202`)
   passing `data:` URLs through, a pasted `data:text/html,…` link is a
   script-execution vector inside the OS chrome. It's the user's own
   browser, so severity is bounded — but the sandbox attribute currently
   promises protection it doesn't provide. Recommend:
   `sandbox="allow-scripts allow-forms allow-popups"` (drop
   `allow-same-origin` and `…-to-escape-sandbox`; some sites will lose
   cookies/login, which is the correct trade for an embedded browser),
   reject `data:` (allow only `https:`/`http:`/`about:blank`), and add
   `referrerpolicy="no-referrer"`. The existing "some sites refuse to be
   embedded" note is good honest UX — keep it.
6. **Keyboard users can't open desktop icons** (`js/main.js:134`):
   activation is `dblclick` + double-tap only; Enter/Space on the focused
   `<button>` fires `click`, which only selects. Same pattern in Files
   (`apps-core.js` item `dblclick`), though Files at least handles Enter
   explicitly. Fix: Enter keydown opens (desktop), and on coarse pointers
   a second tap on the already-selected icon/file opens it. Dock and
   launcher are single-click and fine, so this is a parity gap, not a
   total block — but desktop icons are the most OS-like surface.
7. **Class-name contract mismatches** (shell/WM vs CSS). Design styled
   `.dock-item`, `#notifications`, `.menu-item`, `.tos-win.inactive`,
   `.resize-handle`; the code emits `dock-btn`, `#toasts`, `.menu`,
   `.tos-win--inactive`, `.tos-resize-handle--se`, `tos-snap-preview`,
   `login-card`, `boot-name`, etc. Worst cases pre-polish: resize handles
   had no geometry (0-size, unusable), context/user menus were
   unpositioned, toasts stacked in flow, traffic-light buttons had no
   colours. **Mitigated** by the polish append (alias bridge, appendix);
   Leader should still decide the canonical names and delete the dead
   aliases eventually, or the next agent will add a third spelling.
   Related: apps emit ~110 `tos-app-*` classes that CSS barely styles;
   they survive on inline styles, which is why apps look plainer than the
   shell. Styling those (or deleting the inline styles once styled) is
   the biggest remaining visual-polish lever.
8. **Quota failures are swallowed by callers.** FS/auth/settings all
   degrade gracefully and report `persisted:false` + `warning` — then
   almost nobody surfaces it (`main.js` desktop-menu create, Paint save,
   Editor save via `unwrap` checks `ok` only). A user can fill the ~5 MB
   localStorage quota with a few Paint PNGs (stored as dataURLs inside
   the single JSON tree), keep "saving" into memory, and lose everything
   on reload with no warning. Fix: one `notify()` path for
   `warning`/`persisted:false` in main.js + Paint/Editor; show storage
   usage with a headroom hint in Settings (usage already computed).
   Also `musicVolume` is written but dropped by `settings.js` sanitize on
   reload (Test Bug 8) — add it to `DEFAULTS` with a 0–1 validator.
9. **Singleton re-open leaks discarded instances** (`main.js` `openApp`
   runs the factory, WM returns the existing window and drops the new
   element). Each dock click on an open Clock spawns a 100 ms interval
   (`apps-extra.js:2193`) whose element never connects, so its cleanup
   guard never trips; intervals accumulate and a phantom timer can beep.
   Fix: if singleton and `wm.get(id)` exists, restore and return before
   calling the factory. (Test Bug 6.)

### P2 — polish / robustness

10. **Boot has no failure path.** If any module import fails (e.g.
    `apps-core.js` missing, as it was for the first minutes of this
    review), the boot screen hangs forever — `boot().catch` never runs
    because the failure is at import time, and the progress bar is
    decorative (fixed 170 ms steps, CSS `tos-boot` animation fighting the
    JS-set width). Add a plain inline fallback script in `index.html`:
    if `#boot` is still visible after ~6 s, swap the hint to an error
    with a reload button. Also honour `prefers-reduced-motion` for the
    artificial delay (skip straight to login).
11. **Editor/Terminal scale poorly.** `syncStats()` (`apps-core.js:1250`)
    splits the whole document and rebuilds the line-number gutter on
    every keystroke/keyup/click — O(n) per key, janky past a few thousand
    lines. Debounce to `requestAnimationFrame`, only rebuild the gutter
    when line count changes. Terminal output grows unbounded DOM nodes;
    cap at ~500 lines. FS `save()` (`fs.js:200`) `JSON.stringify`s the
    entire tree synchronously on every mutation — fine now, painful once
    Paint images accumulate; debounce writes like settings does.
12. **Focus management gaps.** Launcher (`role="dialog"`) takes focus on
    open but doesn't trap or return it; Escape drops focus to `<body>`.
    User menu `aria-expanded` isn't reset on outside-click/Escape/action.
    Context menus have `role="menu"` but no arrow-key navigation or
    initial focus. Files' in-app dialogs lack `role="dialog"`/
    `aria-modal`/labelled input and don't restore focus. Login user list
    is `role="listbox"` with `role="option"` buttons but no
    `aria-selected` management — either implement it or drop the roles
    and let them be plain buttons (simpler, honest).
13. **Dead / inconsistent controls.** Dock-size setting wrote
    `data-size` that no CSS consumed (fixed in polish append). Settings
    writes alias keys (`clock24h`, `accentColor`, `soundEnabled`) that
    sanitize drops on reload — harmless because canonical keys are also
    written, but it's noise; pick one spelling. Login username
    `maxlength=24` vs auth allowing 32. `Settings.apply()` sets
    `--tidal-accent`/`--tidal-wallpaper` that CSS never reads (main.js
    sets `--accent`/background directly) — one applier should win.
14. **Empty/error states are mostly good** — launcher "No apps match",
    Files empty-folder actions, Browser embed note, generic login error,
    app-crash toast in `openApp`. Gaps: Photos delete has no undo/confirm
    parity with Files; toasts aren't dismissible and error toasts vanish
    in 4.2 s (screen-reader users get `aria-live="polite"` on `#toasts`,
    good, but no way to re-read); `notify` exposes raw `e.message` —
    fine locally, keep it friendly.

### P3 — nice to have

15. Lazy-load apps: `main.js` statically imports both app bundles
    (~168 KB of the 319 KB). `import()` per app on first open would cut
    initial parse roughly in half on low-end phones; the boot screen
    already masks latency. Only worth it if mobile load time matters.
16. `backdrop-filter: blur(18–26px)` on 11 surfaces (every window, dock,
    topbar, menus, toasts, login cards). Beautiful, and the main GPU
    cost: dragging a window re-blurs everything beneath it. Polish
    append already drops window blur to 14 px ≤720 px and honours
    `prefers-reduced-transparency`; consider `will-change` restraint
    (currently none — good) and testing drag FPS with 4+ windows open.
17. Animations are otherwise cheap (transform/opacity, 0.14–0.25 s, one
    shared `--ease`), radius/spacing tokens are consistent
    (10/11/14/15/16/18/22 px radii read as one family), and
    `prefers-reduced-motion` + a manual reduce-motion setting both exist.
    The infinite `tos-float` on boot/album art is the only perpetual
    animation — acceptable, and covered by reduced-motion.

## Accessibility detail

Contrast computed from tokens (panel is translucent over wallpaper, so
treat as approximate; `--panel-solid` used as the backdrop):

| Pair | Ratio | Verdict |
|---|---:|---|
| Dark `--ink` on panel | 11.23:1 | AAA |
| Dark `--ink-2` on panel | 7.73:1 | AAA |
| Dark `--ink-3` on panel | 4.48:1 → **4.96:1** after polish | was just under AA for small text |
| Sand on teal-900 (boot/login) | 8.99:1 | AAA |
| Seafoam on teal-900 | 7.65:1 | AAA |
| Accent-ink on `--accent` (primary btn) | 4.76:1 | AA |
| Link `--accent-2` on panel | 4.04:1 → seafoam **7.72:1** after polish | was under AA |
| Light `--ink` / `--ink-2` on panel | 12.53 / 6.75:1 | AAA / AA |
| Light `--ink-3` on panel | 3.41:1 → **4.91:1** after polish | was failing AA |
| Danger text (both themes) | 7.26 / 5.54:1 | AA+ |

Good already: global `:focus-visible` outline, icon buttons in WM/Files/
extra apps carry `aria-label` + `title`, icons are `aria-hidden`, inputs
in Browser/Calculator/Editor/Terminal are labelled, calculator display is
`aria-live`, photos have `alt` + lazy loading, Alt+Tab window cycling,
Escape closes menus/launcher, Ctrl/Cmd+K opens launcher.
Gaps: P1-6 (desktop-icon keyboard), P2-12 (focus trap/return, menu
keyboard, dialog roles), traffic-light buttons are 14 px targets
(→22 px on coarse pointers in polish; still small — consider 28 px hit
area with 14 px visual dot), `.tos-icon-btn` 34 px (→40 px coarse),
paint swatches 28 px, no skip link (low value in an OS shell), desktop
icon labels rely on text-shadow over arbitrary wallpaper (sand wallpaper
+ white label in dark theme is the weak case — the polish art tile helps,
the label could use a subtle pill background).

## Robustness / security detail

- **XSS via names: well defended.** Usernames and file names forbid
  `<>"` etc. at creation; `main.js` escapes every interpolation
  (`esc()` covers `&<>"'`); apps-core `innerHTML` is only ever
  `icon(name)` (fixed internal SVG, unknown names fall back); apps-extra
  builds DOM with `textContent` throughout; terminal/calculator parse,
  never `eval`. Residual: `fs.js` `importJSON` normalization doesn't
  re-validate names, so an imported tree can contain `<img onerror>`
  names — safe today because renderers escape/use textContent, but it's
  one future `innerHTML` away from stored XSS. Validate on import too.
  `window-manager.js` accepts string `contentEl` as raw HTML — no current
  caller passes user data; document it as trusted-only or drop it.
  Avatar/accent colours interpolated into `style="background:…"` are
  hex-validated by settings/auth palettes, so CSS injection is closed.
- **Storage:** keys are namespaced `tidalOS.*.v1`; corrupt JSON falls
  back cleanly; quota path keeps an in-memory tree (but see P1-8 on
  surfacing it). Passwords salted SHA-256 (fast hash, but this is a
  local toy account system — the login note honestly says data lives in
  the browser; don't oversell it as security). Session persists across
  reload by design; combined with P0-3 the lock screen is cosmetic
  until fixed.
- **Mobile/touch:** viewport + `viewport-fit=cover` set; windows go
  near-fullscreen ≤720 px; dock scrolls horizontally; sidebar collapses
  to icons; Paint uses pointer events + `touch-action:none`; WM drag/
  resize are pointer-event based (polish adds the missing
  `touch-action:none` on titlebar/handles so touch-drag doesn't scroll).
  Remaining: double-tap-to-open reliability (P1-6), context menus are
  right-click only (no long-press) in shell and Files, topbar can crowd
  on narrow screens (app name + clock + user), inputs <16 px caused iOS
  focus zoom (fixed ≤720 px in polish).

## Quick wins applied (css/os.css append only)

One append-only, clearly marked section at the end of `css/os.css`
(+7,397 bytes, braces balanced 475/475). Nothing above it was touched.
It contains, in order:

1. Contrast bumps: `--ink-3` dark `#7fa39b→#86aca3`, light
   `#6f8b8d→#4f6b6e`; links seafoam (dark) / teal-600 (light).
2. Boot/login styles for emitted classes: `.boot-name`, `.boot-hint`,
   `.login-card`, `.login-brand`, `.login-tag`, `.login-note`, `.field`,
   `.btn-small`, `.login-clock-time`, smaller login avatars.
3. Shell bridge: `#window-layer` positioning + pointer-events,
   `.desktop-icon-art`, `.dock-btn`/`.dock-launcher`/`.dock-dot`
   (+ `data-size` small/large so the dock-size setting works),
   `.launcher-art`/`.launcher-empty`/`.launcher-foot`, `.avatar-dot`,
   `.topbar-userwrap`, `.menu` + `#user-menu`/`#context-menu`
   positioning and item styles, `#toasts` container + toast text layout.
4. Window-manager bridge: `.tos-win--inactive/--minimized/--maximized/
   --dragging`, `.tos-win-icon`, traffic colours
   `.tos-win-btn--close/--minimize/--maximize`, full
   `.tos-resize-handle--*` geometry, `.tos-snap-preview`,
   `touch-action:none` on titlebar/handles.
5. Touch/perf: coarse-pointer targets (icon buttons 40 px, traffic
   22 px, menu rows, dock 52 px); ≤720 px input font 16 px (no iOS
   zoom), window blur 24→14 px, `#desktop-icons` small grid, full-width
   toasts; `prefers-reduced-transparency` solid panels.

Exact appended CSS is reproduced verbatim in the appendix.

## Recommendations for the Leader (in order)

1. Fix P0-1…P0-4 (guest, `onClose`, lock/user-switch, casing) — all
   small, all in main.js/WM; re-run `node tests/run-tests.mjs` (guest
   test should flip to 159/159).
2. Tighten the Browser sandbox + URL allowlist (P1-5); surface storage
   `warning`s via toast (P1-8); singleton early-return (P1-9).
3. Keyboard/touch parity for desktop icons and Files (P1-6); focus
   return for launcher/menus/dialogs (P2-12).
4. Decide canonical class names; fold the polish alias bridge into the
   base sheet (or rename in JS) and delete dead aliases; style the
   `tos-app-*` classes so apps match the shell and inline styles can go.
5. Boot failure fallback + reduced-motion boot skip (P2-10); editor
   stats debounce, terminal cap, FS write debounce (P2-11).
6. Real-browser smoke test (below), then ship.

## Pending verification (needs a real browser)

- Boot → login → desktop flow visually; guest path after P0-1 fix.
- Window drag/resize/snap pointer math, touch drag without scrolling,
  drag FPS with several blurred windows (low-end Android especially).
- Music actually stops on close after P0-2; editor dirty-close prompt.
- Light theme + sand wallpaper: desktop label and topbar legibility.
- Launcher/menu focus behaviour with keyboard only; screen-reader pass
  (VoiceOver/NVDA) over login, dock, launcher, one window.
- localStorage quota behaviour with several Paint saves; reload loss
  warning (P1-8).
- iOS Safari: `100dvh` window sizing, dock overflow, input zoom fix.

## Appendix — exact CSS appended to css/os.css

```css
/* ============================================================
   QUALITY POLISH (appended by Quality Agent — see QUALITY.md)
   Alias bridge for class names emitted by index.html / main.js /
   window-manager.js that the base sheet styled under other names,
   plus contrast + touch-target fixes. No base rules rewritten.
   ============================================================ */
/* Contrast: --ink-3 was 4.48:1 (dark) / 3.41:1 (light) on panel-solid */
:root{--ink-3:#86aca3}
[data-theme="light"]{--ink-3:#4f6b6e}
a{color:var(--seafoam)}
[data-theme="light"] a{color:var(--teal-600)}

/* Boot / login pieces emitted by index.html */
.boot-name{font-family:var(--serif);font-size:clamp(40px,7vw,64px);line-height:1;color:var(--sand)}
.boot-name span{font-style:italic;color:var(--seafoam)}
.boot-hint{color:var(--ink-2);font-size:13px;letter-spacing:.14em;text-transform:uppercase}
.boot-bar-fill{transition:width .18s var(--ease)}
.login-card{display:flex;flex-direction:column;align-items:center;gap:22px;width:min(680px,94vw)}
.login-brand{text-align:center;color:var(--sand)}
.login-brand h1{font-family:var(--serif);font-weight:400;font-size:clamp(36px,6vw,52px);line-height:1.05}
.login-brand h1 span{font-style:italic;color:var(--seafoam)}
.login-tag{color:var(--ink-2);margin-top:6px}
.login-note{color:var(--ink-3);font-size:12.5px;line-height:1.55;margin-top:14px}
.field{display:block;margin-bottom:12px;text-align:left}
.field>span{display:block;font-size:12.5px;font-weight:600;color:var(--ink-2);margin-bottom:6px}
.login-actions .btn{flex:1}
.btn-small{padding:5px 11px;font-size:12.5px;border-radius:9px}
.login-clock{text-align:center}
.login-clock-time{font-family:var(--serif);font-size:clamp(30px,5vw,44px);color:var(--sand);line-height:1.1}
.login-user .avatar{width:56px;height:56px;font-size:24px;color:#fff}

/* Shell pieces emitted by main.js */
#window-layer{position:absolute;inset:0;pointer-events:none}
#window-layer>*{pointer-events:auto}
.desktop-icon-art{width:52px;height:52px;border-radius:15px;display:flex;align-items:center;justify-content:center;flex:none;color:#eafffb;
  background:linear-gradient(155deg,color-mix(in srgb,var(--accent) 72%,#fff),var(--teal-800));
  box-shadow:0 8px 20px rgba(0,0,0,.30),inset 0 1px 0 rgba(255,255,255,.35)}
.dock-btn{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;
  width:50px;height:50px;padding:2px;border-radius:14px;flex:none;color:var(--ink);transition:transform .16s var(--ease),background .15s}
.dock-btn:hover{transform:translateY(-5px) scale(1.07);background:var(--surface-2)}
.dock-launcher{background:linear-gradient(155deg,var(--teal-600),var(--teal-900));color:var(--seafoam);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.3),0 8px 20px rgba(0,0,0,.3)}
.dock-dot{width:5px;height:5px;border-radius:50%;background:transparent}
.dock-btn.running .dock-dot{background:var(--seafoam)}
[data-theme="light"] .dock-btn.running .dock-dot{background:var(--teal-600)}
.launcher-art{width:52px;height:52px;border-radius:15px;display:flex;align-items:center;justify-content:center;color:#eafffb;
  background:linear-gradient(155deg,color-mix(in srgb,var(--accent) 72%,#fff),var(--teal-800))}
.launcher-app small{color:var(--ink-3);font-size:11px}
.launcher-empty{grid-column:1/-1;text-align:center;color:var(--ink-3);padding:28px 12px}
.launcher-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:18px;padding-top:16px;border-top:1px solid var(--border);color:var(--ink-2);font-size:13px}
#dock[data-size="small"] .dock-btn{width:42px;height:42px}
#dock[data-size="large"] .dock-btn{width:60px;height:60px}
.avatar-dot{width:26px;height:26px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;flex:none;
  font-size:13px;font-weight:700;color:#fff}
.topbar-userwrap{position:relative}
#user-menu{position:absolute;top:calc(100% + 8px);right:0;z-index:700;min-width:210px}
.menu{padding:6px;background:var(--panel);border:1px solid var(--border);border-radius:14px;box-shadow:var(--shadow);
  backdrop-filter:blur(22px) saturate(1.35);-webkit-backdrop-filter:blur(22px) saturate(1.35);animation:tos-pop .14s var(--ease)}
.menu>button{display:flex;align-items:center;gap:10px;width:100%;padding:9px 11px;border-radius:10px;text-align:left;font-size:13.5px;color:var(--ink)}
.menu>button:hover,.menu>button:focus-visible{background:var(--surface-2)}
.menu>hr{height:1px;border:0;background:var(--border);margin:6px 4px}
#context-menu{position:fixed;z-index:800;min-width:220px}
#toasts{position:fixed;top:calc(var(--topbar-h) + 12px);right:14px;z-index:850;display:flex;flex-direction:column;gap:10px;width:min(360px,calc(100vw - 28px));pointer-events:none}
#toasts .toast{flex-direction:column;gap:2px;pointer-events:auto}
#toasts .toast strong{font-size:13.5px}
#toasts .toast span{color:var(--ink-2);font-size:13px}

/* Window-manager state classes (tos-win--*) + resize/snap geometry */
.tos-titlebar{touch-action:none;user-select:none}
.tos-win--inactive{box-shadow:var(--shadow-sm);border-color:var(--border)}
.tos-win--inactive .tos-titlebar{opacity:.72}
.tos-win--inactive .tos-win-btn{background:var(--surface-3)}
.tos-win--minimized{display:none}
.tos-win--maximized{left:0!important;top:var(--topbar-h)!important;width:100%!important;height:calc(100% - var(--topbar-h))!important;border-radius:0;border-left:0;border-right:0}
.tos-win--maximized .tos-resize-handle{display:none}
.tos-win--dragging .tos-titlebar{cursor:grabbing}
.tos-win-icon{display:inline-flex;align-items:center;flex:none}
.tos-win-btn--close{background:#e0655a}
.tos-win-btn--minimize{background:#e0a458}
.tos-win-btn--maximize{background:#5fbf9a}
.tos-resize-handle{position:absolute;z-index:5;touch-action:none}
.tos-resize-handle--n{top:-4px;left:10px;right:10px;height:8px;cursor:ns-resize}
.tos-resize-handle--s{bottom:-4px;left:10px;right:10px;height:8px;cursor:ns-resize}
.tos-resize-handle--e{right:-4px;top:10px;bottom:10px;width:8px;cursor:ew-resize}
.tos-resize-handle--w{left:-4px;top:10px;bottom:10px;width:8px;cursor:ew-resize}
.tos-resize-handle--ne{top:-5px;right:-5px;width:14px;height:14px;cursor:nesw-resize}
.tos-resize-handle--nw{top:-5px;left:-5px;width:14px;height:14px;cursor:nwse-resize}
.tos-resize-handle--se{bottom:-5px;right:-5px;width:16px;height:16px;cursor:nwse-resize}
.tos-resize-handle--sw{bottom:-5px;left:-5px;width:14px;height:14px;cursor:nesw-resize}
.tos-snap-preview{position:absolute;z-index:9998;pointer-events:none;border-radius:18px;
  border:2px solid color-mix(in srgb,var(--accent) 70%,transparent);
  background:color-mix(in srgb,var(--accent) 18%,transparent)}

/* Touch: bigger targets, no iOS focus-zoom, cheaper glass on small screens */
@media (pointer:coarse){
  .tos-icon-btn,.icon-btn{width:40px;height:40px}
  .traffic button,.win-btn,.tos-win-btn{width:22px;height:22px;font-size:12px}
  .menu>button{padding:12px}
  .dock-btn{width:52px;height:52px}
}
@media (max-width:720px){
  input,textarea,select{font-size:16px}
  .tos-win,.window{backdrop-filter:blur(14px) saturate(1.2);-webkit-backdrop-filter:blur(14px) saturate(1.2)}
  #desktop-icons{grid-template-columns:repeat(auto-fill,80px);grid-auto-rows:96px}
  #toasts{left:14px;width:auto}
}
@media (prefers-reduced-transparency:reduce){
  .tos-win,.window,#topbar,#dock,#launcher,.menu,.toast,.login-form,.user-card,.login-user{background:var(--panel-solid);backdrop-filter:none;-webkit-backdrop-filter:none}
}
```
