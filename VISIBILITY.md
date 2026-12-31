# App visibility — independent verification

The bug: only ~8 of the apps were visible on the desktop; the rest existed
but had to be discovered. The fix (Frontend 8, `js/core.js` + `css/os.css`):
the desktop grid shows **every** registered app (scrollable on phone), the
dock has a big labeled **Apps** button that opens the launcher, the launcher
shows a live app count and a close button, and a one-time first-run hint
explains where the apps live. Counts are dynamic (`Sol.apps.length`), so a
newly registered app appears everywhere with no code change.

This file is the independent check of that fix, done in real Chromium with
screenshots judged the way a first-time phone user would see them.

## Verdict

**Pass.** In every scenario — phone and desktop, fresh profile and returning
user with the old 8-app pins saved — all 25 registered apps are on the
desktop grid and in the launcher, the dock Apps button is obvious and
labeled, two previously-hidden apps opened from a single tap on the phone
grid, and there were **zero console errors/warnings/pageerrors**.

A first-time phone user can find every app in under 5 seconds: the first
screen already shows 20 labeled icons under an "All apps · 25 apps" header,
the hint banner says to scroll or tap **Apps**, and the Apps button is the
biggest, only labeled button in the dock. The remaining nits below are
polish, not discoverability blockers.

## Counts

| Scenario | Viewport | Registered | Desktop grid | On first screen (no scroll) | Launcher | Dock |
|---|---|---|---|---|---|---|
| Mobile, fresh profile | 390×844 touch | 25 | 25 | 20 fully visible (24 by rect; last row sits behind the hint banner) | 25 ("25 apps" pill) | Apps button + 8 pinned |
| Mobile, returning (old 8-app pins) | 390×844 touch | 25 | 25 | 20 fully visible (24 by rect) | 25 | Apps button + 8 pinned |
| Desktop, fresh profile | 1400×900 | 25 | 25 | 25 (no scroll needed) | 25 | Apps button + 8 pinned |
| Desktop, returning (old 8-app pins) | 1400×900 | 25 | 25 | 25 | 25 | Apps button + 8 pinned |

Desktop order in all scenarios: the 8 pinned apps first (pin dot shown),
then every other app A–Z — App Store, Browser, Calculator, Clock, Code
Editor, Help, Mail, Maps, Minesweeper, Music, Snake, Spreadsheet, System
Monitor, Tasks, Terminal, Weather, Whiteboard. Stale pins change order
only; they can no longer hide anything. Launcher categories: Create,
Explore, Games, Media, System, Tools.

Previously-hidden apps tapped on the mobile grid (single tap, fresh
profile): **Spreadsheet** and **Minesweeper** — both opened their windows.
Launcher closed cleanly via its close button in every scenario. No
horizontal overflow at either viewport. Dock Apps button measures 99×48 px
and is fully in view in all scenarios.

## Method

- Real headless Chromium via the bundled Playwright
  (`/opt/muse/assets/spaces/ts-runtime/dist/node_modules/playwright/index.mjs`)
  with the sandbox launch options from `playwright-audit.js`
  (`buildLaunchOptions`).
- The OS was route-intercepted as `http://os.test/**` → this repo directory;
  all other requests aborted. No localhost server, no internet.
- Fresh profile: new browser context, guest login. Returning user: same,
  but `localStorage` seeded before load with the old pin shape verified in
  `js/core.js` —
  `solstice:settings:guest` = `{v:1, data:{'pins.desktop':[8 old ids],
  'pins.dock':[8 old ids]}}`.
- Counts read from the live DOM (`window.Sol.apps`, `#desktop-icons
  .desktop-icon`, `#launcher-grid .launcher-app`, `#dock .dock-btn`), plus
  bounding-rect visibility, label wrap/truncation, hint/dock overlap, and
  console/pageerror capture throughout.
- Note on timing: the Whiteboard app (#25) landed while the first pass was
  running, so that pass straddled 24 → 25. The numbers above are from a
  full re-run after it landed; all four scenarios read 25.

## Screenshots

In `/tmp` (ephemeral; re-run the check to regenerate):

- `/tmp/visibility2-mobile-fresh-desktop.png` — phone first screen + hint
- `/tmp/visibility2-mobile-fresh-desktop-scrolled.png` — grid scrolled to bottom
- `/tmp/visibility2-mobile-fresh-launcher.png` — launcher open, count + close
- `/tmp/visibility2-mobile-returning-desktop.png` / `-desktop-scrolled.png` / `-launcher.png`
- `/tmp/visibility2-desktop-fresh-desktop.png` / `-desktop-scrolled.png` / `-launcher.png`
- `/tmp/visibility2-desktop-returning-desktop.png` / `-desktop-scrolled.png` / `-launcher.png`
- `/tmp/visibility2-mobile-tap-spreadsheet.png`, `/tmp/visibility2-mobile-tap-minesweeper.png`

## Judgment, looking at the screenshots

- **Phone first screen:** immediately reads as "all my apps are here" —
  "All apps · 25 apps" header, 5 rows of big labeled icons, hint banner
  naming the two ways to see the rest, fat labeled **Apps** button in the
  dock. Nobody needs a hidden gesture anymore.
- **Dock:** the Apps button is unmissable (filled pill, grid icon + word).
  Pinned icons to its right are unlabeled, which is fine — they're
  shortcuts, not the only way in.
- **Launcher:** search field, "25 apps" count pill, close ✕, and category
  sections are all clear. It scrolls for the lower categories.
- **Desktop:** all 25 on one screen, header hint text fully visible, hint
  banner floats above the dock without covering any icon.
- **Hint banner (phone):** sits above the dock (no dock overlap) but covers
  the grid's last row — including Whiteboard, the very last icon — until
  dismissed, even after scrolling to the bottom. It says the right thing,
  so this costs a tap on "Got it", not a lost app.
- **Labels:** nothing truncated. On phone, Code Editor / System Monitor
  wrap cleanly to two lines; Minesweeper and Spreadsheet break mid-word
  ("Minesweep er", "Spreadshe et").

## Remaining discoverability nits, ranked

1. **Whiteboard is the last icon on the phone grid** (A–Z after pins, "W")
   and starts below the fold, behind the hint banner. The newest app is
   the hardest to spot on first run. Consider pinning new/featured apps to
   the desktop top by default, or a "New" badge.
2. **Hint banner covers the last grid row on phone** until dismissed, even
   scrolled to the bottom. Add bottom padding to the grid while the hint
   is up, or auto-dismiss on scroll.
3. **Mid-word label breaks** on phone: "Minesweep er", "Spreadshe et".
   Slightly smaller label font or `word-break` tuning would fix it.
4. **Launcher panel is translucent** — desktop icons ghost through behind
   the categories, which muddies readability (visible in the launcher
   screenshots). A more opaque panel background would help.
5. **Desktop header hint text is hidden on phone** (only "All apps · 25
   apps" shows; the "scroll, or tap Apps" line is desktop-only). The hint
   banner covers this on first run, but after it's dismissed the phone
   header alone doesn't say the grid scrolls. A cut-off row peeking at the
   bottom does most of that job today.
6. **Pin dots are unexplained** — the small dot on pinned icons has no
   legend. Harmless, but a first-timer may read it as a notification badge.
