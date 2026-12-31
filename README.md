# SolsticeOS — One Sky

A complete operating system in your browser, built by an 18-agent team.

There is exactly one sky. It follows the real time of day — dawn, day, dusk,
night, sun and moon on their arcs, stars, drifting clouds — and every window
is glass, so the same continuous sky shows through everything. Scrub time in
Settings and watch the whole OS change light.

**Live:** https://meskone0722.github.io/Browser-os-/

## What's inside

- User accounts (create / log in / lock / guest), per-user files + settings,
  persistent across sessions (localStorage only — nothing uploaded)
- Glass windows: drag, resize, snap, minimize/maximize, single tap opens
- Every app is on the desktop: the grid shows all of them (scrollable on
  phone, pinned apps first), and the dock's labeled **Apps** button opens a
  searchable launcher with a live count — nothing is hidden behind a gesture
- 25 working apps: Files, Text Editor, Notes, Tasks, Terminal, Settings,
  System Monitor, App Store, Help, Browser, Paint, Photos, Music,
  Calculator, Clock, Weather, Mail, Maps, Code Editor, Spreadsheet,
  **Whiteboard** (pen, marker, highlighter, eraser, shapes, sticky notes,
  pan/zoom, save + PNG export),
  **Studio** (DAW: step sequencer, piano roll, patterns + playlist, synth +
  drums, mixer with pan, swing, WAV export),
  **Chess** (full legal moves incl. castling/promotion, vs AI or 2-player),
  **Snake** (swipe or keys), **Minesweeper** (flagging, difficulty levels)

## Run locally

Any static server, or just open `index.html` — no build step, no modules.
Log in as **guest** (no password) to look around.

## How it was built

Round 1 (TidalOS) was scrapped by the owner for dead-feeling buttons and
beginner design. Round 2: plan first (`PLAN.md`), Quality review, then
18 agents with exclusive file ownership (Lead, 4 Backend, 6 Frontend,
2 Designers, 3 Testers, 2 Quality), then real-browser click-through of
every app/button with zero console errors before push. Full record in
`AGENT-LOG.md`.
