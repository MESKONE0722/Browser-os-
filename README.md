# TidalOS 🌊

A complete operating system that runs in your browser — user accounts, windows,
a dock and launcher, 11 working apps, and a persistent file system that
survives reloads. Built by a 9-agent team (see [AGENT-LOG.md](AGENT-LOG.md)).

Coastal identity: deep teal, warm sand, seafoam, serif display type, soft glass.
No build step, no dependencies, no external assets. Everything is stored
locally in your browser — nothing is uploaded anywhere.

## Run it

Serve the folder over http(s) (ES modules need it in some browsers):

```bash
cd browser-os
python3 -m http.server 8000
# open http://localhost:8000
```

Or deploy the folder as-is to any static host (GitHub Pages works).

First visit: create an account, or log in as **guest** (no password) to look around.

## What's inside

- **Accounts** — create / log in / log out / lock; salted SHA-256 passwords
  (never plaintext); each user gets their own files and settings.
- **Windows** — drag, resize from any edge, minimize, maximize (double-click
  titlebar or drag to top edge), snap preview, Alt+Tab, touch support.
- **Desktop** — icons (double-click / Enter), right-click menu, top bar with
  clock + user menu, glass dock with running indicators, searchable launcher
  (Ctrl/Cmd+K), toast notifications.
- **Persistent file system** — per-user tree in localStorage, seeded with
  Desktop/Documents/Downloads/Music/Pictures; quota errors degrade gracefully.
- **Settings** — 5 wallpapers (lagoon, dusk, forest, sand, midnight), accent
  colors, dark/light theme, 24h clock, dock size, reduce motion, sound.

### Apps (11)

| App | What it does |
|---|---|
| Files | Browse/search/create/rename/delete, grid+list, breadcrumbs, storage meter |
| Text Editor | Line numbers, Ctrl+S, Save As, dirty indicator, unsaved-changes guard |
| Terminal | `ls cd cat echo mkdir touch rm open neofetch …` on the real FS, history + tab completion |
| Browser | Address bar + search, history, quick links, sandboxed iframe (some sites block embedding) |
| Paint | Brush/eraser/fill/undo, saves PNGs into Pictures |
| Photos | Your saved images + generated sample scenes, viewer, delete |
| Music | Four WebAudio-generated ambient moods, visualizer, volume |
| Calculator | Safe expression parser (no `eval`), history tape, keyboard |
| Clock | Live clock, month calendar, stopwatch with laps, timer with alarm |
| Settings | Wallpaper/accent/theme/accessibility, about + storage |
| Tide Snake | The game. Arrow keys / WASD / swipe, per-user high score |

## Structure

```
index.html            boot / login / desktop shell
css/os.css            design system (dark + light, responsive, reduced motion)
assets/icons.js       71 inline SVG icons
js/main.js            shell: boot, session, dock, launcher, menus, toasts
js/auth.js            accounts + sessions
js/fs.js              persistent per-user file system
js/settings.js        per-user settings + wallpapers
js/store.js           reactive store + persistence helpers
js/window-manager.js  windows: drag/resize/min/max/snap/Alt+Tab
js/apps-core.js       Files, Text Editor, Terminal
js/apps-extra.js      Calculator, Settings, Paint, Browser, Photos, Music, Clock
js/apps-games.js      Tide Snake
tests/                node tests/run-tests.mjs  (159 tests)
AGENT-LOG.md          how the 9-agent team built this
QUALITY.md            quality/accessibility/security review
```

## Tests

```bash
node tests/run-tests.mjs
```

159 unit/integration checks (auth, FS, settings, store, calculator parser,
URL handling, exports) with localStorage stubbed. See
[tests/TEST-REPORT.md](tests/TEST-REPORT.md).

## Known limits

- Data lives in one browser's localStorage (~5 MB) — clearing site data
  deletes accounts/files. Paint PNGs are the biggest space users.
- The Browser app can't show sites that send `X-Frame-Options`/CSP frame
  blockers (many big sites do); quick links are chosen to embed well.
- Lock screen is a UI lock, not encryption: anyone with the browser profile
  can read localStorage. Don't store secrets in TidalOS files.
- No live-browser visual test was available to the build team; drag/resize
  and rendering were verified by unit/DOM-stub tests and code review.
