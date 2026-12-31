/* SolsticeOS — Studio (DAW), Backend 4.
   16-step sequencer: 4 drum tracks + bass + lead piano-roll (C4–C5)
   with drag-move notes, per-note velocity + humanize timing offsets,
   scale highlight/snap, metronome + count-in record, pattern
   duplicate to any slot, lookahead scheduler, presets, live keyboard
   play/record, project save/load (v3; v1/v2 migrate) to FS Projects/,
   WAV export via OfflineAudioContext honoring velocity/length/offset. */
(function () {
  'use strict';
  var Sol = (window.Sol = window.Sol || {});

  var STEPS = 16;
  var NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  function noteName(midi) { return NOTE_NAMES[midi % 12] + (Math.floor(midi / 12) - 1); }
  function isBlack(midi) { return [1, 3, 6, 8, 10].indexOf(midi % 12) >= 0; }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
  /* All user strings (project names) go through textContent — never innerHTML. */

  var DRUM_TRACKS = [
    { id: 'kick', label: 'Kick', vol: 0.95 },
    { id: 'snare', label: 'Snare', vol: 0.8 },
    { id: 'hat', label: 'Hat', vol: 0.65 },
    { id: 'clap', label: 'Clap', vol: 0.7 }
  ];
  var BASS_SCALE = [36, 39, 41, 43, 46, 48]; // C2 Eb2 F2 G2 Bb2 C3 — click cycles
  var LEAD_TOP = 72, LEAD_BOTTOM = 60;       // C5 down to C4 (13 rows)
  var SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
  function fill16(v) { var a = []; for (var i = 0; i < STEPS; i++) a.push(v); return a; }

  function pat(str) { // "x...x..." -> bool[16]
    var out = [];
    for (var i = 0; i < STEPS; i++) out.push(str.charAt(i) === 'x');
    return out;
  }
  function notes(arr) { // midi numbers, 0 = rest -> (midi|null)[16]
    var out = [];
    for (var i = 0; i < STEPS; i++) out.push(arr[i] ? arr[i] : null);
    return out;
  }

  var PRESETS = {
    House: {
      bpm: 124, swing: 0.04,
      drums: { kick: pat('x...x...x...x...'), snare: pat('................'),
               hat: pat('..x...x...x...x.'), clap: pat('....x.......x...') },
      bass: notes([0, 0, 41, 0, 0, 0, 41, 0, 0, 0, 39, 0, 0, 0, 43, 0]),
      lead: notes([65, 0, 0, 68, 0, 0, 65, 0, 63, 0, 0, 65, 0, 0, 0, 0])
    },
    'Hip-Hop': {
      bpm: 86, swing: 0.18,
      drums: { kick: pat('x.....x..x......'), snare: pat('....x.......x...'),
               hat: pat('x.x.x.x.x.x.x.xx'), clap: pat('................') },
      bass: notes([36, 0, 0, 0, 0, 0, 36, 0, 0, 39, 0, 0, 41, 0, 0, 0]),
      lead: notes([0, 0, 63, 0, 0, 65, 0, 0, 0, 0, 60, 0, 63, 0, 0, 0])
    },
    Techno: {
      bpm: 132, swing: 0,
      drums: { kick: pat('x...x...x...x...'), snare: pat('................'),
               hat: pat('..x...x...x...x.'), clap: pat('....x.......x..x') },
      bass: notes([36, 36, 36, 36, 36, 36, 36, 36, 36, 36, 36, 36, 39, 39, 41, 41]),
      lead: notes([0, 0, 72, 0, 0, 0, 68, 0, 0, 0, 72, 0, 0, 70, 0, 0])
    },
    'Lo-Fi': {
      bpm: 74, swing: 0.24,
      drums: { kick: pat('x......x..x.....'), snare: pat('....x.......x...'),
               hat: pat('x..x..x.x..x..x.'), clap: pat('................') },
      bass: notes([41, 0, 0, 0, 0, 0, 43, 0, 39, 0, 0, 0, 0, 0, 36, 0]),
      lead: notes([69, 0, 0, 0, 67, 0, 65, 0, 0, 0, 63, 0, 65, 0, 0, 0])
    },
    Funk: { // C minor 7 pocket: kick answers the snare, bass walks 1-b3-4-5
      bpm: 98, swing: 0.12,
      drums: { kick: pat('x......x..x.....'), snare: pat('....x.......x..x'),
               hat: pat('x.xxx.x.x.xxx.x.'), clap: pat('................') },
      bass: notes([36, 0, 0, 36, 0, 0, 39, 0, 41, 0, 0, 43, 0, 39, 0, 0]),
      lead: notes([0, 0, 67, 0, 63, 0, 0, 65, 0, 0, 63, 0, 60, 0, 0, 0])
    },
    DnB: { // two-step at 174: kick 1 + the 'and' of 3, snare 2 + 4
      bpm: 174, swing: 0,
      drums: { kick: pat('x.........x.....'), snare: pat('....x.......x...'),
               hat: pat('x.x.x.x.x.x.x.x.'), clap: pat('................') },
      bass: notes([36, 0, 0, 0, 0, 0, 0, 0, 36, 0, 0, 39, 0, 0, 41, 0]),
      lead: notes([72, 0, 0, 0, 0, 0, 70, 0, 0, 0, 67, 0, 0, 0, 63, 0])
    }
  };

  /* Scoped fallback styles for .daw-* layout (apps.css composes the
     shared .btn/.toolbar/.chip/.slider primitives; these rules only
     cover the sequencer grids so the app is playable standalone). */
  var DAW_CSS = [
    '.daw-root{display:flex;flex-direction:column;gap:10px;padding:12px;overflow:auto;height:100%;box-sizing:border-box;outline:none}',
    '.daw-root .btn{min-height:40px}.daw-root input[type=text],.daw-root select{min-height:40px}',
    '.daw-toolbar{flex-wrap:wrap;gap:8px;align-items:center}',
    '.daw-group{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
    '.daw-label{font-size:12px;opacity:.85}',
    '.daw-bpm{font-variant-numeric:tabular-nums;min-width:64px;font-size:13px}',
    '.daw-status{font-size:12px;opacity:.9;min-height:16px}',
    '.daw-section{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;opacity:.75;margin-top:2px}',
    '.daw-scroll{overflow-x:auto;overflow-y:hidden;padding-bottom:6px;-webkit-overflow-scrolling:touch;max-width:100%;min-width:0}',
    '.daw-grid{min-width:900px;width:100%;display:flex;flex-direction:column;gap:3px}',
    '.daw-row{display:grid;grid-template-columns:184px repeat(16,minmax(0,1fr));gap:3px;align-items:stretch}',
    '.daw-trackhead{display:grid;grid-template-columns:auto 40px 40px minmax(14px,1fr);align-items:center;gap:3px 4px;min-width:0}',
    '.daw-leadhead{max-width:400px}',
    '.daw-trackname{font-size:12px;font-weight:600;flex:none}',
    '.daw-mute,.daw-solo{padding:2px 7px;font-size:11px;flex:none;min-height:40px;min-width:40px}',
    '.daw-mute[aria-pressed="true"]{background:#c0392b;color:#fff}',
    '.daw-solo[aria-pressed="true"]{background:#d4a017;color:#1a1206}',
    '.daw-meter{height:8px;border-radius:4px;background:rgba(128,128,128,.25);overflow:hidden;min-width:14px}',
    '.daw-meter-fill{display:block;height:100%;width:0;background:linear-gradient(90deg,#37c978,#e8c33d,#e05252);transition:width .28s ease-out}',
    '.daw-sliderwrap{display:flex;align-items:center;gap:2px;font-size:10px;opacity:.9;grid-column:span 2;min-width:0}',
    '.daw-vol,.daw-pan{flex:1 1 auto;width:auto;min-width:0;height:40px}',
    '.daw-step{min-height:42px;height:auto;min-width:0;position:relative;border-radius:6px;border:1px solid var(--glass-border,rgba(128,128,128,.4));background:rgba(128,128,128,.14);cursor:pointer;padding:0;font-size:9px;color:inherit;touch-action:pan-y;user-select:none;-webkit-user-select:none}',
    '.daw-step.daw-beat{background:rgba(128,128,128,.28)}',
    '.daw-step[aria-pressed="true"]{background:var(--accent,#e8a33d);color:#1a1206;border-color:transparent}',
    '.daw-step.daw-now,.daw-cell.daw-now{box-shadow:inset 0 0 0 2px var(--ink,#fff)}',
    '.daw-roll{display:grid;grid-template-columns:44px repeat(16,minmax(0,1fr));gap:2px;min-width:820px;width:100%}',
    '.daw-rolllabel{font-size:10px;display:flex;align-items:center;justify-content:flex-end;padding-right:6px;opacity:.8;min-width:0}',
    '.daw-rolllabel.daw-rootlabel{opacity:1;font-weight:700;color:var(--accent,#e8a33d)}',
    '.daw-cell{height:40px;min-width:0;position:relative;border-radius:4px;border:1px solid var(--glass-border,rgba(128,128,128,.35));background:rgba(128,128,128,.10);cursor:pointer;padding:0;touch-action:pan-y;user-select:none;-webkit-user-select:none}',
    '.daw-cell.daw-black{background:rgba(0,0,0,.28)}',
    '.daw-cell.daw-inscale{background:rgba(90,160,255,.16)}',
    '.daw-cell.daw-black.daw-inscale{background:rgba(90,160,255,.30)}',
    '.daw-cell.daw-rootnote{box-shadow:inset 0 0 0 1px var(--accent,#e8a33d)}',
    '.daw-cell.daw-selected{box-shadow:inset 0 0 0 3px var(--ink,#fff);z-index:1}',
    '.daw-velbar{position:absolute;left:2px;bottom:2px;height:4px;border-radius:2px;background:rgba(0,0,0,.55);pointer-events:none;display:none}',
    '.daw-cell.daw-beat{border-left-width:2px}',
    '.daw-cell[aria-pressed="true"]{background:var(--accent,#e8a33d);border-color:transparent}',
    '.daw-cell[aria-pressed="true"]{touch-action:none;cursor:grab}',
    '.daw-cell.daw-sustain{background:color-mix(in srgb,var(--accent,#e8a33d) 45%,transparent);border-color:transparent}',
    '.daw-keys{display:flex;gap:2px;min-width:560px}',
    '.daw-key{flex:1;min-width:0;height:64px;border-radius:0 0 6px 6px;border:1px solid var(--glass-border,rgba(128,128,128,.4));background:rgba(255,255,255,.82);color:#222;cursor:pointer;font-size:10px;padding:0;display:flex;align-items:flex-end;justify-content:center;padding-bottom:4px;touch-action:manipulation}',
    '.daw-key.daw-blackkey{background:#222;color:#eee}',
    '.daw-key:active{background:var(--accent,#e8a33d)}',
    '.daw-name{min-width:0;flex:1 1 130px;max-width:100%}',
    '.daw-vel{width:120px;max-width:40vw;height:40px}',
    '.daw-toolbar select,.daw-toolbar input{max-width:100%}',
    '.daw-select{max-width:190px;flex:1 1 140px}',
    '.daw-pattern-on{background:var(--accent,#2f7fd0);color:#fff}',
    '.daw-playlist{display:flex;flex-direction:column;gap:4px;margin:4px 0 10px;min-width:640px}',
    '.daw-playlist-row{display:grid;grid-template-columns:52px repeat(8,minmax(0,1fr));gap:4px;align-items:center}',
    '.daw-playlist-cell{height:42px;min-width:0;border-radius:6px;border:1px solid var(--glass-border,rgba(255,255,255,.25));background:rgba(127,127,127,.12);color:inherit;font-weight:700;cursor:pointer;touch-action:manipulation}',
    '.daw-playlist-cell.daw-now{box-shadow:inset 0 0 0 2px var(--ink,#fff)}',
    '.daw-playlist-on{background:var(--accent,#2f7fd0);color:#fff}',
    '.daw-progress{height:6px;border-radius:3px;background:rgba(128,128,128,.25);overflow:hidden}',
    '.daw-progress-fill{display:block;height:100%;width:0;background:var(--accent,#e8a33d)}',
    '.daw-help{font-size:12px;line-height:1.7;opacity:.92}.daw-help summary{cursor:pointer;min-height:40px;display:flex;align-items:center;font-weight:600}',
    /* apps.css scopes .daw-root rules that shrink cells/selects below
       touch size; doubled class wins from this file alone. */
    '.daw-root.daw-root .daw-cell{height:40px;min-height:40px}',
    '.daw-root.daw-root .daw-cell.daw-inscale{background:rgba(90,160,255,.16)}',
    '.daw-root.daw-root .daw-cell.daw-black.daw-inscale{background:rgba(90,160,255,.30)}',
    '.daw-root.daw-root .daw-cell.daw-rootnote{box-shadow:inset 0 0 0 1px var(--accent,#e8a33d)}',
    '.daw-root.daw-root .daw-cell.daw-selected{box-shadow:inset 0 0 0 3px var(--ink,#fff)}',
    '.daw-root.daw-root .daw-playlist-cell{height:42px;min-height:42px}',
    '.daw-root.daw-root .daw-step{height:auto;min-height:42px;aspect-ratio:auto}',
    '.daw-root.daw-root .daw-narrow{flex:0 1 150px;max-width:150px}',
    '.daw-root.daw-root .daw-mute,.daw-root.daw-root .daw-solo{min-height:40px;min-width:40px}',
    '.daw-root.daw-root select,.daw-root.daw-root input[type=text]{min-height:42px;height:42px}',
    '@media (max-width:720px){.daw-root{padding:8px}.daw-grid{min-width:880px}.daw-roll{min-width:800px}.daw-row{grid-template-columns:172px repeat(16,minmax(0,1fr))}.daw-cell{height:40px}.daw-vel{width:96px}}'
  ].join('\n');

  function create(ctx) {
    var Audio = (ctx && ctx.audio) || Sol.Audio;
    var fs = (ctx && ctx.fs) || Sol.FS;

    /* ---- state ---- */
    function emptyPattern() {
      var p = { drums: {}, bass: notes([]), lead: notes([]), leadLen: fill16(1),
                leadVel: fill16(1), leadOff: fill16(0) };
      DRUM_TRACKS.forEach(function (t) { p.drums[t.id] = pat('................'); });
      return p;
    }
    var state = {
      bpm: 124, swing: 0.04, playing: false, recording: false,
      patterns: [emptyPattern(), emptyPattern(), emptyPattern(), emptyPattern()],
      patternIndex: 0, playlist: [0, 0, 1, 0, 2, 0, 1, 3], songMode: false,
      drums: {}, bass: notes([]), lead: notes([]),
      mute: {}, solo: { bass: false, lead: false }, noteLen: 2,
      scaleRoot: 0, scaleMode: 'minor', snap: false,
      metronome: false, countIn: false, velDefault: 0.9, selectedStep: -1,
      vol: { bass: 0.8, lead: 0.8 }, pan: { bass: 0, lead: 0 },
      name: 'Untitled beat'
    };
    DRUM_TRACKS.forEach(function (t) {
      state.mute[t.id] = false; state.solo[t.id] = false; state.vol[t.id] = t.vol; state.pan[t.id] = 0;
    });
    state.mute.bass = false; state.mute.lead = false;
    function bindPattern(i) {
      state.patternIndex = i;
      var p = state.patterns[i];
      if (!Array.isArray(p.leadLen) || p.leadLen.length !== STEPS) p.leadLen = fill16(1);
      if (!Array.isArray(p.leadVel) || p.leadVel.length !== STEPS) p.leadVel = fill16(1);
      if (!Array.isArray(p.leadOff) || p.leadOff.length !== STEPS) p.leadOff = fill16(0);
      state.drums = p.drums; state.bass = p.bass; state.lead = p.lead; state.leadLen = p.leadLen;
      state.leadVel = p.leadVel; state.leadOff = p.leadOff;
      state.selectedStep = -1;
    }
    function inScale(midi) {
      if (!SCALES[state.scaleMode]) return false;
      return SCALES[state.scaleMode].indexOf(((midi - state.scaleRoot) % 12 + 12) % 12) >= 0;
    }
    function snapMidi(midi) {
      if (!state.snap || !SCALES[state.scaleMode] || inScale(midi)) return midi;
      for (var d = 1; d <= 6; d++) {
        if (midi - d >= LEAD_BOTTOM && inScale(midi - d)) return midi - d;
        if (midi + d <= LEAD_TOP && inScale(midi + d)) return midi + d;
      }
      return midi;
    }
    bindPattern(0);
    function syncPattern() {
      var p = state.patterns[state.patternIndex];
      p.drums = state.drums; p.bass = state.bass; p.lead = state.lead; p.leadLen = state.leadLen;
      p.leadVel = state.leadVel; p.leadOff = state.leadOff;
    }

    var schedTimer = null, nextStep = 0, nextTime = 0, currentStep = -1, nextBar = 0;
    var drawQueue = [], rafId = null, lastStepTime = 0, lastBar = 0,
      tapTimes = [], octaveShift = 0, cursorStep = 0;
    var closed = false;

    /* ---- DOM helpers ---- */
    function h(tag, cls, text) {
      var el = document.createElement(tag);
      if (cls) el.className = cls;
      if (text != null) el.textContent = text;
      return el;
    }
    function btn(cls, label, aria, onClick) {
      var b = h('button', cls, label);
      b.type = 'button';
      b.setAttribute('aria-label', aria || label);
      b.addEventListener('click', function (ev) {
        if (b._dawSuppress) { b._dawSuppress = false; return; }
        onClick(ev);
      });
      return b;
    }

    var root = h('div', 'daw-root');
    root.tabIndex = 0;
    root.setAttribute('aria-label', 'Studio step sequencer. Press play, click steps, or play notes with keys A to K.');
    var style = h('style'); style.textContent = DAW_CSS; root.appendChild(style);

    var status = h('div', 'daw-status');
    status.setAttribute('aria-live', 'polite');
    function say(msg) { status.textContent = msg; }
    function notify(title, body) {
      if (ctx && typeof ctx.notify === 'function') ctx.notify(title, body);
    }
    function confirmDialog(title, body) {
      if (Sol.UI && typeof Sol.UI.confirm === 'function') {
        return Promise.resolve(Sol.UI.confirm({ title: title, body: body, danger: true }))
          .then(function (v) { return v === true; }, function () { return false; });
      }
      return Promise.resolve(true);
    }
    /* Undo snapshots for destructive edits (clear / randomize / preset / copy). */
    var undoStack = [];
    function snapshot() {
      syncPattern();
      return JSON.stringify({ patterns: state.patterns, patternIndex: state.patternIndex,
        playlist: state.playlist, bpm: state.bpm, swing: state.swing, songMode: state.songMode,
        scaleRoot: state.scaleRoot, scaleMode: state.scaleMode, snap: state.snap });
    }
    function pushUndo(label) {
      undoStack.push({ label: label, data: snapshot() });
      if (undoStack.length > 20) undoStack.shift();
    }
    function doUndo() {
      var item = undoStack.pop();
      if (!item) { say('Nothing to undo.'); return; }
      var d = JSON.parse(item.data);
      state.patterns = d.patterns; state.playlist = d.playlist;
      state.bpm = d.bpm; state.swing = d.swing; state.songMode = d.songMode;
      if (d.scaleMode) { state.scaleRoot = d.scaleRoot; state.scaleMode = d.scaleMode; state.snap = !!d.snap; }
      bindPattern(clamp(d.patternIndex, 0, 3));
      modeBtn.textContent = state.songMode ? 'Mode: Song (playlist)' : 'Mode: Pattern';
      refresh(); refreshPlaylist(); updateExportLabel();
      say('Undid: ' + item.label + '.');
    }
    function patternHasNotes(patData) {
      var any = false;
      DRUM_TRACKS.forEach(function (t) { if (patData.drums[t.id].some(Boolean)) any = true; });
      return any || patData.bass.some(function (v) { return v != null; }) ||
        patData.lead.some(function (v) { return v != null; });
    }
    /* Drag-paint: pointerdown applies + arms a paint value; entering
       sibling cells with the button held paints the same value. */
    var paint = null;
    var suppressedEls = [];
    function suppressClick(el) {
      el._dawSuppress = true;
      if (suppressedEls.indexOf(el) < 0) suppressedEls.push(el);
    }
    window.addEventListener('pointerup', function () {
      paint = null;
      // The click that ends this gesture fires right after pointerup and
      // consumes its flag; clear any leftovers (release outside a cell)
      // shortly after so the next genuine click is never eaten.
      var els = suppressedEls; suppressedEls = [];
      setTimeout(function () {
        els.forEach(function (el) { el._dawSuppress = false; });
      }, 400);
    });
    /* Touch drags get implicit pointer capture, so pointerenter never
       fires on sibling cells — resolve the cell under the finger instead. */
    window.addEventListener('pointermove', function (ev) {
      if (!paint || !(ev.buttons & 1)) return;
      var el = document.elementFromPoint(ev.clientX, ev.clientY);
      var cell = el && el.closest ? el.closest('.daw-step,.daw-cell') : null;
      if (cell && cell._dawPaint && cell._dawPaint.kind === paint.kind) {
        suppressClick(cell);
        cell._dawPaint.apply(paint.value);
      }
    });
    window.addEventListener('pointercancel', function () { paint = null; });
    function paintable(el, kind, applyFirst, applyPaint) {
      el.addEventListener('pointerdown', function (ev) {
        if (ev.button != null && ev.button !== 0) return;
        suppressClick(el);
        var value = applyFirst(ev);
        if (value !== undefined) paint = { kind: kind, value: value };
      });
      el._dawPaint = { kind: kind, apply: applyPaint };
      el.addEventListener('pointerenter', function (ev) {
        if (paint && paint.kind === kind && (ev.buttons & 1)) {
          suppressClick(el);
          applyPaint(paint.value);
        }
      });
    }

    /* ---- transport toolbar ---- */
    var toolbar = h('div', 'toolbar daw-toolbar');
    var playBtn = btn('btn btn-primary', '▶ Play', 'Play or stop the sequencer', function () {
      state.playing ? stop() : play();
    });
    toolbar.appendChild(playBtn);

    var bpmGroup = h('div', 'daw-group');
    bpmGroup.appendChild(h('span', 'daw-label', 'Tempo'));
    var bpmSlider = h('input', 'slider');
    bpmSlider.type = 'range'; bpmSlider.min = '50'; bpmSlider.max = '200'; bpmSlider.step = '1';
    bpmSlider.setAttribute('aria-label', 'Tempo in beats per minute');
    var bpmVal = h('span', 'daw-bpm');
    bpmSlider.addEventListener('input', function () { setBpm(Number(bpmSlider.value)); });
    bpmGroup.appendChild(bpmSlider); bpmGroup.appendChild(bpmVal);
    bpmGroup.appendChild(btn('btn chip', 'Tap', 'Tap tempo', tapTempo));
    toolbar.appendChild(bpmGroup);

    var swingGroup = h('div', 'daw-group');
    swingGroup.appendChild(h('span', 'daw-label', 'Swing'));
    var swingSlider = h('input', 'slider');
    swingSlider.type = 'range'; swingSlider.min = '0'; swingSlider.max = '50'; swingSlider.step = '1';
    swingSlider.setAttribute('aria-label', 'Swing amount percent');
    var swingVal = h('span', 'daw-label');
    swingSlider.addEventListener('input', function () {
      state.swing = Number(swingSlider.value) / 100;
      swingVal.textContent = swingSlider.value + '%';
    });
    swingGroup.appendChild(swingSlider); swingGroup.appendChild(swingVal);
    toolbar.appendChild(swingGroup);

    var recBtn = btn('btn chip', '● Rec', 'Toggle recording live keyboard notes into the lead track', function () {
      state.recording = !state.recording;
      recBtn.setAttribute('aria-pressed', String(state.recording));
      recBtn.textContent = state.recording ? '● Recording' : '● Rec';
      say(state.recording
        ? 'Recording: play keys A–K (or the piano below); notes land on the lead steps.'
        : 'Recording off.');
      root.focus();
    });
    recBtn.setAttribute('aria-pressed', 'false');
    toolbar.appendChild(recBtn);
    var metroBtn = btn('btn chip', 'Metronome', 'Toggle metronome click on every beat while playing', function () {
      state.metronome = !state.metronome;
      metroBtn.setAttribute('aria-pressed', String(state.metronome));
      metroBtn.classList.toggle('daw-pattern-on', state.metronome);
      say(state.metronome ? 'Metronome on — click on every beat (accent on beat 1). Not in WAV export.'
        : 'Metronome off.');
    });
    metroBtn.setAttribute('aria-pressed', 'false');
    toolbar.appendChild(metroBtn);
    var countInBtn = btn('btn chip', 'Count-in', 'Toggle one-bar count-in before recording starts', function () {
      state.countIn = !state.countIn;
      countInBtn.setAttribute('aria-pressed', String(state.countIn));
      countInBtn.classList.toggle('daw-pattern-on', state.countIn);
      say(state.countIn
        ? 'Count-in on: with Rec armed, Play gives one bar of clicks before the pattern starts.'
        : 'Count-in off.');
    });
    countInBtn.setAttribute('aria-pressed', 'false');
    toolbar.appendChild(countInBtn);
    root.appendChild(toolbar);
    var progress = h('div', 'daw-progress');
    progress.setAttribute('aria-hidden', 'true');
    var progressFill = h('span', 'daw-progress-fill');
    progress.appendChild(progressFill);
    root.appendChild(progress);

    /* ---- presets / edit toolbar ---- */
    var bar2 = h('div', 'toolbar daw-toolbar');
    bar2.appendChild(h('span', 'daw-label', 'Presets'));
    Object.keys(PRESETS).forEach(function (name) {
      bar2.appendChild(btn('btn chip', name, 'Load ' + name + ' preset', function () {
        pushUndo(name + ' preset');
        loadPreset(name);
      }));
    });
    bar2.appendChild(btn('btn chip', 'Clear', 'Clear all steps in this pattern', function () {
      if (!patternHasNotes(state.patterns[state.patternIndex])) { say('Pattern ' + (state.patternIndex + 1) + ' is already empty.'); return; }
      confirmDialog('Clear pattern ' + (state.patternIndex + 1) + '?',
        'All drum, bass and lead steps in this pattern will be emptied. Undo can bring them back.')
        .then(function (ok) {
          if (!ok) return;
          pushUndo('clear pattern');
          DRUM_TRACKS.forEach(function (t) { state.drums[t.id] = pat('................'); });
          state.bass = notes([]); state.lead = notes([]);
          state.leadLen = fill16(1); state.leadVel = fill16(1); state.leadOff = fill16(0);
          state.selectedStep = -1;
          syncPattern();
          refresh(); say('Cleared pattern ' + (state.patternIndex + 1) + '.');
        });
    }));
    bar2.appendChild(btn('btn chip', 'Undo', 'Undo the last clear, preset, randomize or copy', doUndo));
    bar2.appendChild(btn('btn chip', 'Randomize', 'Randomize a musical pattern', randomize));
    root.appendChild(bar2);

    /* ---- project toolbar ---- */
    var bar3 = h('div', 'toolbar daw-toolbar');
    var nameInput = h('input', 'daw-name');
    nameInput.type = 'text'; nameInput.value = state.name;
    nameInput.setAttribute('aria-label', 'Project name');
    bar3.appendChild(nameInput);
    bar3.appendChild(btn('btn', 'Save project', 'Save project JSON to the Projects folder', saveProject));
    var loadSelect = h('select', 'daw-select');
    loadSelect.setAttribute('aria-label', 'Saved projects in the Projects folder');
    bar3.appendChild(loadSelect);
    bar3.appendChild(btn('btn', 'Load', 'Load the selected project', loadProject));
    var exportBtn = btn('btn', 'Export WAV (2 bars)', 'Export the pattern (2 bars) or song playlist (8 bars) as a WAV file', exportWav);
    bar3.appendChild(exportBtn);
    function updateExportLabel() {
      exportBtn.textContent = state.songMode ? 'Export WAV (8-bar song)' : 'Export WAV (2 bars)';
    }
    root.appendChild(bar3);
    root.appendChild(status);

    /* ---- FL-style patterns + playlist ---- */
    var patBar = h('div', 'toolbar daw-toolbar');
    patBar.appendChild(h('span', 'daw-label', 'Pattern'));
    var patBtns = [];
    for (var pi = 0; pi < 4; pi++) {
      (function (idx) {
        var b = btn('btn chip daw-pattern', String(idx + 1), 'Edit pattern ' + (idx + 1), function () {
          bindPattern(idx); refresh(); refreshPlaylist();
          say('Editing pattern ' + (idx + 1) + ' (channel rack + piano roll).');
        });
        patBtns.push(b); patBar.appendChild(b);
      })(pi);
    }
    var dupSelect = h('select', 'daw-select daw-narrow');
    dupSelect.setAttribute('aria-label', 'Duplicate current pattern to pattern slot');
    for (var di = 0; di < 4; di++) {
      var dupOpt = h('option', '', 'to pattern ' + (di + 1));
      dupOpt.value = String(di);
      dupSelect.appendChild(dupOpt);
    }
    dupSelect.value = '1';
    patBar.appendChild(dupSelect);
    patBar.appendChild(btn('btn chip', 'Duplicate', 'Duplicate current pattern to the chosen pattern slot', function () {
      var dstIdx = clamp(Number(dupSelect.value) || 0, 0, 3);
      if (dstIdx === state.patternIndex) {
        say('Pick a different slot — pattern ' + (dstIdx + 1) + ' is the one you are editing.');
        return;
      }
      var doCopy = function () {
        pushUndo('duplicate pattern');
        syncPattern();
        var src = state.patterns[state.patternIndex];
        var dst = state.patterns[dstIdx];
        DRUM_TRACKS.forEach(function (t) { dst.drums[t.id] = src.drums[t.id].slice(); });
        dst.bass = src.bass.slice(); dst.lead = src.lead.slice();
        dst.leadLen = (src.leadLen || fill16(1)).slice();
        dst.leadVel = (src.leadVel || fill16(1)).slice();
        dst.leadOff = (src.leadOff || fill16(0)).slice();
        say('Pattern ' + (state.patternIndex + 1) + ' duplicated to pattern ' + (dstIdx + 1) +
          ' (notes, lengths, velocities).');
      };
      if (patternHasNotes(state.patterns[dstIdx])) {
        confirmDialog('Overwrite pattern ' + (dstIdx + 1) + '?',
          'Pattern ' + (dstIdx + 1) + ' already has notes. Duplicating replaces them (Undo can restore).')
          .then(function (ok) { if (ok) doCopy(); });
      } else doCopy();
    }));
    var modeBtn = btn('btn chip daw-mode', 'Mode: Pattern', 'Toggle pattern loop or song playlist playback', function () {
      state.songMode = !state.songMode;
      modeBtn.textContent = state.songMode ? 'Mode: Song (playlist)' : 'Mode: Pattern';
      modeBtn.setAttribute('aria-pressed', String(state.songMode));
      updateExportLabel();
      say(state.songMode ? 'Song mode: playlist plays 8 bars, then loops.' : 'Pattern mode: current pattern loops.');
    });
    modeBtn.setAttribute('aria-pressed', 'false');
    patBar.appendChild(modeBtn);
    root.appendChild(patBar);

    root.appendChild(h('div', 'daw-section', 'Playlist — click a cell to place that pattern in that bar'));
    var playlistEl = h('div', 'daw-playlist');
    var playlistBtns = [];
    for (var pr = 0; pr < 4; pr++) {
      var prow = h('div', 'daw-playlist-row');
      prow.appendChild(h('span', 'daw-trackname', 'P' + (pr + 1)));
      playlistBtns.push([]);
      for (var bar = 0; bar < 8; bar++) {
        (function (rowIdx, barIdx) {
          var cell = btn('daw-playlist-cell', '', 'Bar ' + (barIdx + 1) + ' pattern ' + (rowIdx + 1), function () {
            state.playlist[barIdx] = state.playlist[barIdx] === rowIdx ? -1 : rowIdx;
            refreshPlaylist();
            say('Bar ' + (barIdx + 1) + ': ' + (state.playlist[barIdx] < 0 ? 'empty' : 'pattern ' + (rowIdx + 1)) + '.');
          });
          playlistBtns[rowIdx].push(cell);
          prow.appendChild(cell);
        })(pr, bar);
      }
      playlistEl.appendChild(prow);
    }
    var playlistScroll = h('div', 'daw-scroll');
    playlistScroll.appendChild(playlistEl);
    root.appendChild(playlistScroll);
    var lastDupPattern = -1;
    function refreshPlaylist() {
      if (lastDupPattern !== state.patternIndex) {
        lastDupPattern = state.patternIndex;
        dupSelect.value = String((state.patternIndex + 1) % 4);
      }
      patBtns.forEach(function (b, i) {
        b.setAttribute('aria-pressed', String(i === state.patternIndex));
        b.classList.toggle('daw-pattern-on', i === state.patternIndex);
      });
      playlistBtns.forEach(function (row, r) {
        row.forEach(function (cell, barIdx) {
          var on = state.playlist[barIdx] === r;
          cell.setAttribute('aria-pressed', String(on));
          cell.textContent = on ? 'P' + (r + 1) : '';
          cell.classList.toggle('daw-playlist-on', on);
        });
      });
    }

    /* ---- step grids ---- */
    var columnCells = []; // [step] -> [elements] for playhead highlight
    for (var s = 0; s < STEPS; s++) columnCells.push([]);

    var meterFills = {};
    function trackHead(id, label) {
      var head = h('div', 'daw-trackhead');
      head.appendChild(h('span', 'daw-trackname', label));
      var mute = btn('btn chip daw-mute', 'M', 'Mute ' + label, function () {
        state.mute[id] = !state.mute[id];
        mute.setAttribute('aria-pressed', String(state.mute[id]));
        say(label + (state.mute[id] ? ' muted.' : ' unmuted.'));
      });
      mute.setAttribute('aria-pressed', 'false');
      mute.dataset.track = id;
      head.appendChild(mute);
      var solo = btn('btn chip daw-solo', 'S', 'Solo ' + label, function () {
        state.solo[id] = !state.solo[id];
        solo.setAttribute('aria-pressed', String(state.solo[id]));
        say(label + (state.solo[id] ? ' soloed — other tracks are silent.' : ' solo off.'));
      });
      solo.setAttribute('aria-pressed', 'false');
      solo.dataset.track = id;
      head.appendChild(solo);
      var meter = h('span', 'daw-meter');
      meter.setAttribute('aria-hidden', 'true');
      var fill = h('span', 'daw-meter-fill');
      meter.appendChild(fill);
      meterFills[id] = fill;
      head.appendChild(meter);
      var vol = h('input', 'slider daw-vol');
      vol.type = 'range'; vol.min = '0'; vol.max = '100'; vol.value = String(Math.round(state.vol[id] * 100));
      vol.setAttribute('aria-label', label + ' volume');
      vol.addEventListener('input', function () { state.vol[id] = Number(vol.value) / 100; });
      vol.dataset.track = id;
      var volWrap = h('label', 'daw-sliderwrap', 'Vol');
      volWrap.appendChild(vol);
      head.appendChild(volWrap);
      var pan = h('input', 'slider daw-pan');
      pan.type = 'range'; pan.min = '-50'; pan.max = '50'; pan.value = '0';
      pan.setAttribute('aria-label', label + ' pan');
      pan.title = label + ' pan (mixer)';
      pan.addEventListener('input', function () { state.pan[id] = Number(pan.value) / 50; });
      pan.dataset.track = id;
      var panWrap = h('label', 'daw-sliderwrap', 'Pan');
      panWrap.appendChild(pan);
      head.appendChild(panWrap);
      return head;
    }

    root.appendChild(h('div', 'daw-section', 'Drums & bass — click or drag to paint steps'));
    var rackScroll = h('div', 'daw-scroll');
    var rackGrid = h('div', 'daw-grid');
    rackScroll.appendChild(rackGrid);
    root.appendChild(rackScroll);
    var drumBtns = {};
    DRUM_TRACKS.forEach(function (track) {
      var row = h('div', 'daw-row');
      row.appendChild(trackHead(track.id, track.label));
      drumBtns[track.id] = [];
      for (var i = 0; i < STEPS; i++) {
        (function (step) {
          var b = btn('daw-step' + (step % 4 === 0 ? ' daw-beat' : ''), '',
            track.label + ' step ' + (step + 1), function () {
              state.drums[track.id][step] = !state.drums[track.id][step];
              refreshStep(track.id, step);
              if (state.drums[track.id][step]) previewDrum(track.id);
            });
          b.setAttribute('aria-pressed', 'false');
          paintable(b, 'drum-' + track.id, function () {
            state.drums[track.id][step] = !state.drums[track.id][step];
            refreshStep(track.id, step);
            if (state.drums[track.id][step]) previewDrum(track.id);
            return state.drums[track.id][step];
          }, function (value) {
            if (state.drums[track.id][step] === value) return;
            state.drums[track.id][step] = value;
            refreshStep(track.id, step);
            if (value) previewDrum(track.id);
          });
          row.appendChild(b);
          drumBtns[track.id].push(b);
          columnCells[step].push(b);
        })(i);
      }
      rackGrid.appendChild(row);
    });

    // Bass row: click adds C2, further clicks cycle the scale, then off.
    var bassRow = h('div', 'daw-row');
    bassRow.appendChild(trackHead('bass', 'Bass'));
    var bassBtns = [];
    for (var bi = 0; bi < STEPS; bi++) {
      (function (step) {
        var b = btn('daw-step' + (step % 4 === 0 ? ' daw-beat' : ''), '',
          'Bass step ' + (step + 1) + ' (click cycles pitch)', function () {
            var cur = state.bass[step];
            if (cur == null) state.bass[step] = BASS_SCALE[0];
            else {
              var idx = BASS_SCALE.indexOf(cur);
              state.bass[step] = (idx >= 0 && idx < BASS_SCALE.length - 1)
                ? BASS_SCALE[idx + 1] : null;
            }
            refreshBass(step);
            if (state.bass[step] != null) previewNote(state.bass[step], 'square', 700, 0.3);
          });
        b.setAttribute('aria-pressed', 'false');
        paintable(b, 'bass', function () {
          var cur = state.bass[step];
          if (cur == null) state.bass[step] = BASS_SCALE[0];
          else {
            var idx2 = BASS_SCALE.indexOf(cur);
            state.bass[step] = (idx2 >= 0 && idx2 < BASS_SCALE.length - 1)
              ? BASS_SCALE[idx2 + 1] : null;
          }
          refreshBass(step);
          if (state.bass[step] != null) previewNote(state.bass[step], 'square', 700, 0.3);
          return state.bass[step];
        }, function (value) {
          if (state.bass[step] === value) return;
          state.bass[step] = value;
          refreshBass(step);
          if (value != null) previewNote(value, 'square', 700, 0.3);
        });
        bassRow.appendChild(b);
        bassBtns.push(b);
        columnCells[step].push(b);
      })(bi);
    }
    rackGrid.appendChild(bassRow);
    root.appendChild(h('div', 'daw-label',
      'Bass: click cycles C2→Eb2→F2→G2→Bb2→C3→off; drag paints that pitch across steps. Mixer: M mute, S solo, Vol/Pan per track.'));

    /* ---- lead piano roll ---- */
    var leadHead = h('div', 'daw-leadhead');
    leadHead.appendChild(trackHead('lead', 'Lead'));
    root.appendChild(h('div', 'daw-section',
      'Lead piano roll (C4–C5) — drag empty cells to paint, drag a note to move it, click a note to select'));
    var lenBar = h('div', 'toolbar daw-toolbar');
    lenBar.appendChild(h('span', 'daw-label', 'Note length'));
    var lenBtns = [];
    [1, 2, 4].forEach(function (len) {
      var lb = btn('btn chip daw-len', len + (len === 1 ? ' step' : ' steps'),
        'New lead notes last ' + len + ' steps', function () {
          state.noteLen = len;
          lenBtns.forEach(function (x) {
            x.setAttribute('aria-pressed', String(Number(x.dataset.len) === len));
            x.classList.toggle('daw-pattern-on', Number(x.dataset.len) === len);
          });
          say('New lead notes will last ' + len + ' step' + (len === 1 ? '' : 's') + '.');
        });
      lb.dataset.len = String(len);
      lb.setAttribute('aria-pressed', String(len === state.noteLen));
      if (len === state.noteLen) lb.classList.add('daw-pattern-on');
      lenBtns.push(lb); lenBar.appendChild(lb);
    });
    lenBar.appendChild(h('span', 'daw-label', 'Velocity'));
    var velSlider = h('input', 'slider daw-vel');
    velSlider.type = 'range'; velSlider.min = '10'; velSlider.max = '100'; velSlider.step = '1';
    velSlider.setAttribute('aria-label', 'Velocity of the selected lead note, or of new notes');
    var velVal = h('span', 'daw-label');
    function syncVelUI() {
      var sel = state.selectedStep;
      var v = (sel >= 0 && state.lead[sel] != null) ? state.leadVel[sel] : state.velDefault;
      velSlider.value = String(Math.round(clamp(v, 0.1, 1) * 100));
      velVal.textContent = Math.round(clamp(v, 0.1, 1) * 100) + '%' +
        ((sel >= 0 && state.lead[sel] != null)
          ? ' (' + noteName(state.lead[sel]) + ' step ' + (sel + 1) + ')' : ' (new notes)');
    }
    velSlider.addEventListener('input', function () {
      var v = Number(velSlider.value) / 100;
      var sel = state.selectedStep;
      if (sel >= 0 && state.lead[sel] != null) {
        state.leadVel[sel] = v;
        refreshLeadColumn(sel);
      } else state.velDefault = v;
      syncVelUI();
    });
    velSlider.addEventListener('change', function () {
      var sel = state.selectedStep;
      if (sel >= 0 && state.lead[sel] != null) {
        say(noteName(state.lead[sel]) + ' at step ' + (sel + 1) + ' velocity ' +
          Math.round(state.leadVel[sel] * 100) + '%.');
        previewNote(state.lead[sel], 'sawtooth', 3200, 0.22 * state.leadVel[sel]);
      } else say('New lead notes will play at velocity ' + Math.round(state.velDefault * 100) + '%.');
    });
    lenBar.appendChild(velSlider); lenBar.appendChild(velVal);
    lenBar.appendChild(btn('btn chip', 'Delete note', 'Delete the selected lead note', function () {
      deleteSelectedNote();
    }));
    root.appendChild(lenBar);

    /* Scale highlight / snap + humanize / quantize */
    var scaleBar = h('div', 'toolbar daw-toolbar');
    scaleBar.appendChild(h('span', 'daw-label', 'Key'));
    var rootSelect = h('select', 'daw-select daw-narrow');
    rootSelect.setAttribute('aria-label', 'Scale root note');
    NOTE_NAMES.forEach(function (name, pc) {
      var opt = h('option', '', name); opt.value = String(pc); rootSelect.appendChild(opt);
    });
    var modeSelect = h('select', 'daw-select daw-narrow');
    modeSelect.setAttribute('aria-label', 'Scale type');
    [['minor', 'Minor'], ['major', 'Major'], ['off', 'Off']].forEach(function (pair) {
      var opt = h('option', '', pair[1]); opt.value = pair[0]; modeSelect.appendChild(opt);
    });
    function scaleChanged() {
      state.scaleRoot = clamp(Number(rootSelect.value) || 0, 0, 11);
      state.scaleMode = modeSelect.value;
      refreshScale();
      say(state.scaleMode === 'off' ? 'Scale highlight off.'
        : 'Key: ' + NOTE_NAMES[state.scaleRoot] + ' ' + state.scaleMode +
          ' — in-scale rows are tinted, root row outlined.');
    }
    rootSelect.addEventListener('change', scaleChanged);
    modeSelect.addEventListener('change', scaleChanged);
    scaleBar.appendChild(rootSelect); scaleBar.appendChild(modeSelect);
    var snapBtn = btn('btn chip', 'Snap to scale', 'Snap placed and moved lead notes to the selected scale', function () {
      state.snap = !state.snap;
      snapBtn.setAttribute('aria-pressed', String(state.snap));
      snapBtn.classList.toggle('daw-pattern-on', state.snap);
      say(state.snap ? 'Snap on: new and moved lead notes land in ' +
          NOTE_NAMES[state.scaleRoot] + ' ' + state.scaleMode + '.'
        : 'Snap off: lead notes can be any pitch.');
    });
    snapBtn.setAttribute('aria-pressed', 'false');
    scaleBar.appendChild(snapBtn);
    scaleBar.appendChild(btn('btn chip', 'Humanize', 'Humanize lead velocities and timing slightly', function () {
      if (!state.lead.some(function (v) { return v != null; })) {
        say('No lead notes to humanize in this pattern.'); return;
      }
      pushUndo('humanize');
      for (var i = 0; i < STEPS; i++) {
        if (state.lead[i] == null) continue;
        state.leadVel[i] = clamp(state.leadVel[i] * (0.85 + Math.random() * 0.3), 0.1, 1);
        state.leadOff[i] = (Math.random() * 2 - 1) * 0.07;
        refreshLeadColumn(i);
      }
      syncVelUI();
      say('Humanized: lead velocities varied ±15%, timing nudged up to 7% of a step. Quantize undoes the timing.');
    }));
    scaleBar.appendChild(btn('btn chip', 'Quantize', 'Remove humanize timing offsets from lead notes', function () {
      if (!state.leadOff.some(function (v) { return v !== 0; })) {
        say('Lead timing is already quantized.'); return;
      }
      pushUndo('quantize');
      state.leadOff = fill16(0);
      syncPattern();
      say('Quantized: lead notes are back exactly on the grid (velocities kept).');
    }));
    root.appendChild(scaleBar);

    function refreshLeadAll() { for (var i = 0; i < STEPS; i++) refreshLeadColumn(i); }
    function selectNote(step) {
      state.selectedStep = step;
      refreshLeadAll();
      syncVelUI();
    }
    function deleteSelectedNote() {
      var sel = state.selectedStep;
      if (sel < 0 || state.lead[sel] == null) { say('No lead note selected — click a note first.'); return; }
      var name = noteName(state.lead[sel]);
      state.lead[sel] = null; state.leadLen[sel] = 1;
      state.leadVel[sel] = 1; state.leadOff[sel] = 0;
      state.selectedStep = -1;
      refreshLeadAll(); syncVelUI();
      say('Deleted ' + name + ' at step ' + (sel + 1) + '.');
    }
    function setLeadAt(step, value) {
      state.lead[step] = value;
      state.leadLen[step] = value == null ? 1 : state.noteLen;
      state.leadVel[step] = value == null ? 1 : state.velDefault;
      state.leadOff[step] = 0;
      state.selectedStep = value == null ? -1 : step;
      refreshLeadAll(); syncVelUI();
      if (value != null) previewNote(value, 'sawtooth', 3200, 0.22 * state.velDefault);
    }

    var leadScroll = h('div', 'daw-scroll');
    var leadGrid = h('div', 'daw-grid');
    leadGrid.appendChild(leadHead);
    leadScroll.appendChild(leadGrid);
    root.appendChild(leadScroll);
    var roll = h('div', 'daw-roll');
    var leadCells = {}; // midi -> [btn x16]
    var rollLabels = {}; // midi -> label el
    var leadDrag = null; // active note move / velocity drag
    function refreshScale() {
      for (var m = LEAD_BOTTOM; m <= LEAD_TOP; m++) {
        var on = !!SCALES[state.scaleMode] && inScale(m);
        var isRoot = !!SCALES[state.scaleMode] && ((m % 12) + 12) % 12 === state.scaleRoot;
        if (rollLabels[m]) rollLabels[m].classList.toggle('daw-rootlabel', isRoot);
        (leadCells[m] || []).forEach(function (cell) {
          cell.classList.toggle('daw-inscale', on);
          cell.classList.toggle('daw-rootnote', isRoot);
        });
      }
    }
    window.addEventListener('pointermove', function (ev) {
      if (!leadDrag || !(ev.buttons & 1)) return;
      if (leadDrag.mode === 'vel') {
        var v = clamp(leadDrag.startVel + (leadDrag.startY - ev.clientY) / 120, 0.1, 1);
        state.leadVel[leadDrag.step] = v;
        refreshLeadColumn(leadDrag.step); syncVelUI();
        return;
      }
      var el = document.elementFromPoint(ev.clientX, ev.clientY);
      var cell = el && el.closest ? el.closest('.daw-cell') : null;
      if (!cell || cell.dataset.step == null) return;
      var tStep = Number(cell.dataset.step);
      var tMidi = snapMidi(Number(cell.dataset.midi));
      if (tStep === leadDrag.curStep && tMidi === leadDrag.curMidi) return;
      if (tStep !== leadDrag.curStep && state.lead[tStep] != null) return; // occupied: don't clobber
      if (!leadDrag.moved) {
        undoStack.push({ label: 'move note', data: leadDrag.snapData });
        if (undoStack.length > 20) undoStack.shift();
        leadDrag.moved = true;
      }
      state.lead[leadDrag.curStep] = null;
      state.leadLen[leadDrag.curStep] = 1;
      state.leadVel[leadDrag.curStep] = 1;
      state.leadOff[leadDrag.curStep] = 0;
      state.lead[tStep] = tMidi;
      state.leadLen[tStep] = leadDrag.len;
      state.leadVel[tStep] = leadDrag.vel;
      state.leadOff[tStep] = leadDrag.off;
      leadDrag.curStep = tStep; leadDrag.curMidi = tMidi;
      state.selectedStep = tStep;
      refreshLeadAll(); syncVelUI();
    });
    window.addEventListener('pointerup', function () {
      if (!leadDrag) return;
      var drag = leadDrag; leadDrag = null;
      if (drag.mode === 'vel') {
        say(noteName(state.lead[drag.step]) + ' velocity ' +
          Math.round(state.leadVel[drag.step] * 100) + '%.');
        previewNote(state.lead[drag.step], 'sawtooth', 3200, 0.22 * state.leadVel[drag.step]);
      } else if (drag.moved) {
        say('Moved ' + noteName(drag.curMidi) + ' to step ' + (drag.curStep + 1) +
          ' (length and velocity kept).');
        previewNote(drag.curMidi, 'sawtooth', 3200, 0.22 * drag.vel);
      } else if (drag.wasSelected) {
        deleteSelectedNote(); // second click on the selected note deletes it
      } else {
        say('Selected ' + noteName(drag.curMidi) + ' at step ' + (drag.curStep + 1) +
          ' — velocity ' + Math.round(drag.vel * 100) + '%, length ' + drag.len +
          '. Drag to move, Alt-drag for velocity, Shift-click for length.');
      }
    });
    window.addEventListener('pointercancel', function () { leadDrag = null; });

    for (var midi = LEAD_TOP; midi >= LEAD_BOTTOM; midi--) {
      (function (m) {
        var label = h('div', 'daw-rolllabel', noteName(m));
        rollLabels[m] = label;
        roll.appendChild(label);
        leadCells[m] = [];
        for (var i = 0; i < STEPS; i++) {
          (function (step) {
            var cls = 'daw-cell' + (isBlack(m) ? ' daw-black' : '') + (step % 4 === 0 ? ' daw-beat' : '');
            var b = btn(cls, '', 'Lead ' + noteName(m) + ' at step ' + (step + 1), function (ev) {
              if (ev && ev.detail > 0) return; // pointer handled below; this is keyboard activation
              if (state.lead[step] === m) {
                if (state.selectedStep === step) deleteSelectedNote();
                else selectNote(step);
              } else setLeadAt(step, snapMidi(m));
            });
            b.setAttribute('aria-pressed', 'false');
            b.dataset.step = String(step);
            b.dataset.midi = String(m);
            var velBar = h('span', 'daw-velbar');
            velBar.setAttribute('aria-hidden', 'true');
            b.appendChild(velBar);
            b._dawVelBar = velBar;
            b._dawPaint = { kind: 'lead', apply: function (value) {
              if (state.lead[step] === value) return;
              setLeadAt(step, value);
            } };
            b.addEventListener('contextmenu', function (ev) {
              ev.preventDefault();
              if (state.lead[step] === m) { state.selectedStep = step; deleteSelectedNote(); }
            });
            b.addEventListener('pointerdown', function (ev) {
              if (ev.button != null && ev.button !== 0) return;
              suppressClick(b);
              if (state.lead[step] === m) {
                if (ev.shiftKey) { selectNote(step); cycleLeadLen(step); return; }
                var wasSelected = state.selectedStep === step;
                selectNote(step);
                if (ev.altKey) {
                  leadDrag = { mode: 'vel', step: step, startY: ev.clientY,
                    startVel: state.leadVel[step] };
                } else {
                  leadDrag = { mode: 'move', curStep: step, curMidi: m,
                    len: state.leadLen[step] || 1, vel: state.leadVel[step],
                    off: state.leadOff[step] || 0, wasSelected: wasSelected,
                    moved: false, snapData: snapshot() };
                }
              } else {
                var value = snapMidi(m);
                setLeadAt(step, value);
                if (value !== m) {
                  say('Snapped to ' + noteName(value) + ' (' +
                    NOTE_NAMES[state.scaleRoot] + ' ' + state.scaleMode + ').');
                }
                paint = { kind: 'lead', value: value };
              }
            });
            roll.appendChild(b);
            leadCells[m].push(b);
            columnCells[step].push(b);
          })(i);
        }
      })(midi);
    }
    leadGrid.appendChild(roll);

    /* ---- on-screen piano (live play + record) ---- */
    root.appendChild(h('div', 'daw-section', 'Play live — keys A W S E D F T G Y H U J K · Z/X octave'));
    var keys = h('div', 'daw-keys');
    for (var k = 60; k <= 72; k++) {
      (function (m) {
        var b = btn('daw-key' + (isBlack(m) ? ' daw-blackkey' : ''), noteName(m),
          'Play ' + noteName(m), function () { liveNote(m); root.focus(); });
        keys.appendChild(b);
      })(k);
    }
    var keysScroll = h('div', 'daw-scroll');
    keysScroll.appendChild(keys);
    root.appendChild(keysScroll);
    var help = h('details', 'daw-help');
    var helpSummary = h('summary', '', 'Keyboard shortcuts & tips');
    help.appendChild(helpSummary);
    help.appendChild(h('div', '',
      'Space play/stop · A W S E D F T G Y H U J K play lead (Z/X octave) · ' +
      '1–4 switch pattern · R record arm · M metronome · Ctrl/⌘+Z undo. ' +
      'Drag across drum, bass or empty piano-roll steps to paint them. ' +
      'Drag a lead note to move it in time/pitch; click it to select, click again (or Delete) to remove. ' +
      'Velocity slider (or Alt-drag a note) sets how hard it plays; Shift-click cycles length 1→2→4. ' +
      'Key selector tints in-scale rows; Snap keeps new/moved notes in key. ' +
      'Humanize loosens lead velocity/timing, Quantize re-grids timing. ' +
      'Count-in gives a bar of clicks before recording when Rec is armed. ' +
      'Song mode plays the 8-bar playlist; Pattern mode loops the current pattern. ' +
      'WAV export renders 2 bars in Pattern mode, the full 8 bars in Song mode.'));
    root.appendChild(help);

    /* ---- refresh helpers ---- */
    function refreshStep(trackId, step) {
      drumBtns[trackId][step].setAttribute('aria-pressed', String(!!state.drums[trackId][step]));
    }
    function refreshBass(step) {
      var v = state.bass[step];
      bassBtns[step].setAttribute('aria-pressed', String(v != null));
      bassBtns[step].textContent = v != null ? noteName(v) : '';
    }
    function cycleLeadLen(step) {
      var cur = state.leadLen[step] || 1;
      state.leadLen[step] = cur >= 4 ? 1 : cur * 2;
      for (var c = step; c < STEPS; c++) refreshLeadColumn(c);
      say(noteName(state.lead[step]) + ' at step ' + (step + 1) +
        ' now lasts ' + state.leadLen[step] + ' step' + (state.leadLen[step] === 1 ? '' : 's') + '.');
      previewNote(state.lead[step], 'sawtooth', 3200, 0.22 * (state.leadVel[step] || 1));
    }
    function refreshLeadColumn(step) {
      var sustainMidi = null;
      for (var back = step - 1; back >= 0; back--) {
        if (state.lead[back] != null && back + (state.leadLen[back] || 1) > step) {
          sustainMidi = state.lead[back]; break;
        }
        if (state.lead[back] != null) break;
      }
      var vel = clamp(state.leadVel[step] == null ? 1 : state.leadVel[step], 0.1, 1);
      for (var m = LEAD_BOTTOM; m <= LEAD_TOP; m++) {
        var cell = leadCells[m][step];
        var isNote = state.lead[step] === m;
        cell.setAttribute('aria-pressed', String(isNote));
        cell.classList.toggle('daw-sustain',
          state.lead[step] == null && sustainMidi === m);
        cell.classList.toggle('daw-selected', isNote && state.selectedStep === step);
        cell.style.background = isNote
          ? 'color-mix(in srgb, var(--accent,#e8a33d) ' + Math.round(35 + 65 * vel) + '%, transparent)'
          : '';
        if (cell._dawVelBar) {
          cell._dawVelBar.style.display = isNote ? 'block' : 'none';
          cell._dawVelBar.style.width = isNote ? 'calc(' + Math.round(vel * 100) + '% - 4px)' : '0';
        }
        cell.setAttribute('aria-label', isNote
          ? 'Lead ' + noteName(m) + ' at step ' + (step + 1) + ', velocity ' +
            Math.round(vel * 100) + ' percent. Drag to move.'
          : 'Lead ' + noteName(m) + ' at step ' + (step + 1));
      }
    }
    function refresh() {
      DRUM_TRACKS.forEach(function (t) {
        for (var i = 0; i < STEPS; i++) refreshStep(t.id, i);
      });
      for (var i = 0; i < STEPS; i++) { refreshBass(i); refreshLeadColumn(i); }
      bpmSlider.value = String(state.bpm);
      bpmVal.textContent = state.bpm + ' BPM';
      swingSlider.value = String(Math.round(state.swing * 100));
      swingVal.textContent = Math.round(state.swing * 100) + '%';
      root.querySelectorAll('.daw-mute').forEach(function (m) {
        m.setAttribute('aria-pressed', String(!!state.mute[m.dataset.track]));
      });
      root.querySelectorAll('.daw-solo').forEach(function (m) {
        m.setAttribute('aria-pressed', String(!!state.solo[m.dataset.track]));
      });
      root.querySelectorAll('.daw-vol').forEach(function (el) {
        el.value = String(Math.round((state.vol[el.dataset.track] || 0) * 100));
      });
      root.querySelectorAll('.daw-pan').forEach(function (el) {
        el.value = String(Math.round((state.pan[el.dataset.track] || 0) * 50));
      });
      if (typeof refreshPlaylist === 'function') refreshPlaylist();
      rootSelect.value = String(state.scaleRoot);
      modeSelect.value = state.scaleMode;
      snapBtn.setAttribute('aria-pressed', String(state.snap));
      snapBtn.classList.toggle('daw-pattern-on', state.snap);
      metroBtn.setAttribute('aria-pressed', String(state.metronome));
      metroBtn.classList.toggle('daw-pattern-on', state.metronome);
      countInBtn.setAttribute('aria-pressed', String(state.countIn));
      countInBtn.classList.toggle('daw-pattern-on', state.countIn);
      refreshScale();
      syncVelUI();
    }
    function setBpm(v) {
      state.bpm = clamp(Math.round(v) || 120, 50, 200);
      bpmSlider.value = String(state.bpm);
      bpmVal.textContent = state.bpm + ' BPM';
    }
    function tapTempo() {
      var t = performance.now();
      tapTimes = tapTimes.filter(function (x) { return t - x < 2500; });
      tapTimes.push(t);
      if (tapTimes.length >= 2) {
        var span = tapTimes[tapTimes.length - 1] - tapTimes[0];
        setBpm(60000 / (span / (tapTimes.length - 1)));
        say('Tap tempo: ' + state.bpm + ' BPM.');
      } else say('Tap again to set the tempo…');
    }

    /* ---- sound ---- */
    function previewDrum(id) {
      if (!Audio) return;
      Audio.ensure();
      Audio.drum(id, Audio.now(), state.vol[id]);
    }
    function previewNote(midi, type, cutoff, gain) {
      if (!Audio) return;
      Audio.ensure();
      Audio.note({ midi: midi, time: Audio.now(), dur: 0.35, type: type, cutoff: cutoff, gain: gain });
    }

    function trackDest(id, audioCtx, dest) {
      var pan = state.pan[id] || 0;
      if (!pan) return dest;
      var ac = audioCtx || (Audio && Audio.ctx);
      if (!ac || !ac.createStereoPanner) return dest;
      var p = ac.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      p.connect(dest || Audio.master || ac.destination);
      return p;
    }
    function audible(id) {
      if (state.mute[id]) return false;
      var anySolo = Object.keys(state.solo).some(function (k) { return state.solo[k]; });
      return !anySolo || !!state.solo[id];
    }
    function scheduleStep(step, time, audioCtx, dest, patData) {
      var data = patData || state;
      var stepDur = 60 / state.bpm / 4;
      var hits = {};
      DRUM_TRACKS.forEach(function (t) {
        if (data.drums[t.id][step] && audible(t.id)) {
          Audio.drum(t.id, time, state.vol[t.id], audioCtx, trackDest(t.id, audioCtx, dest));
          hits[t.id] = state.vol[t.id];
        }
      });
      if (data.bass[step] != null && audible('bass')) {
        Audio.note({ midi: data.bass[step], time: time, dur: stepDur * 0.95,
          type: 'square', cutoff: 750, gain: 0.30 * state.vol.bass, ctx: audioCtx, dest: trackDest('bass', audioCtx, dest) });
        hits.bass = state.vol.bass;
      }
      if (data.lead[step] != null && audible('lead')) {
        var len = clamp(Math.round((data.leadLen && data.leadLen[step]) || 1), 1, STEPS - step);
        var vel = clamp((data.leadVel && data.leadVel[step] != null) ? data.leadVel[step] : 1, 0.1, 1);
        var off = clamp((data.leadOff && data.leadOff[step]) || 0, -0.25, 0.25) * stepDur;
        Audio.note({ midi: data.lead[step], time: time + off,
          dur: len === 1 ? stepDur * 1.9 : stepDur * len * 0.95,
          type: 'sawtooth', cutoff: 3200, gain: 0.20 * state.vol.lead * vel, ctx: audioCtx, dest: trackDest('lead', audioCtx, dest) });
        hits.lead = state.vol.lead * vel;
      }
      return hits;
    }

    /* Lookahead scheduler: a 25 ms timer schedules steps up to 0.12 s
       ahead on the audio clock; swing delays odd 16ths.
       Background-tab resync: timers are throttled to ~1/min in hidden
       tabs while the audio clock keeps running, so on the next tick
       nextTime can be far in the past. The old loop then burst-scheduled
       every missed step at past times (all firing at once / steps lost).
       Instead, when we are more than a beat behind, skip the missed
       steps in O(1) — advancing step/bar by the missed count so musical
       phase is preserved — and resume scheduling just ahead of now.
       The playhead is driven by rAF off the audio clock (not per-step
       setTimeouts), so highlight + meters + progress stay in sync and
       stale draw work is dropped, never queued up. */
    var LOOKAHEAD = 0.12;
    function advanceSteps(count) {
      var total = nextStep + count;
      nextBar = (nextBar + Math.floor(total / STEPS)) % 8;
      nextStep = total % STEPS;
    }
    function schedulerTick() {
      if (!Audio || !state.playing) return;
      var stepDur = 60 / state.bpm / 4;
      var now = Audio.now();
      if (nextTime < now - Math.max(0.25, stepDur * 2)) {
        var missed = Math.ceil((now + 0.06 - nextTime) / stepDur);
        advanceSteps(missed);
        nextTime += missed * stepDur;
        drawQueue = drawQueue.filter(function (q) { return q.time >= now; });
      }
      var guard = 0;
      while (nextTime < now + LOOKAHEAD && guard++ < 64) {
        var when = nextTime + (nextStep % 2 === 1 ? state.swing * stepDur : 0);
        if (when < now) when = now + 0.001; // small jitter: never schedule in the past
        var patData = state;
        var barNow = nextBar;
        if (state.songMode) {
          var pIdx = state.playlist[nextBar % 8];
          patData = pIdx >= 0 ? state.patterns[pIdx] : null;
        }
        var hits = patData ? scheduleStep(nextStep, when, undefined, undefined, patData) : {};
        if (state.metronome && nextStep % 4 === 0) {
          Audio.note({ midi: nextStep === 0 ? 88 : 79, time: when, dur: 0.05,
            type: 'sine', cutoff: 7000, gain: nextStep === 0 ? 0.16 : 0.10 });
        }
        drawQueue.push({ step: nextStep, bar: barNow, time: when, hits: hits });
        nextTime += stepDur;
        advanceSteps(1);
      }
    }
    function highlight(step, bar) {
      if (currentStep >= 0) {
        columnCells[currentStep].forEach(function (el) { el.classList.remove('daw-now'); });
      }
      currentStep = step;
      columnCells[step].forEach(function (el) { el.classList.add('daw-now'); });
      playlistBtns.forEach(function (row, rowIdx) {
        row.forEach(function (cell, barIdx) {
          cell.classList.toggle('daw-now',
            state.songMode && barIdx === bar && state.playlist[barIdx] === rowIdx);
        });
      });
    }
    function flashMeters(hits) {
      Object.keys(meterFills).forEach(function (id) {
        var fill = meterFills[id];
        if (!fill) return;
        if (hits && hits[id] != null) {
          fill.style.transition = 'none';
          fill.style.width = Math.round(clamp(hits[id], 0, 1) * 100) + '%';
          void fill.offsetWidth; // restart the decay transition
          fill.style.transition = '';
          fill.style.width = '0%';
        }
      });
    }
    function drawLoop() {
      if (!state.playing || closed) { rafId = null; return; }
      var now = Audio ? Audio.now() : 0;
      var stepDur = 60 / state.bpm / 4;
      var latest = null;
      while (drawQueue.length && drawQueue[0].time <= now) latest = drawQueue.shift();
      if (latest) {
        highlight(latest.step, latest.bar);
        flashMeters(latest.hits);
        lastStepTime = latest.time;
        lastBar = latest.bar;
      }
      if (currentStep >= 0) {
        var frac = clamp((now - lastStepTime) / stepDur, 0, 1);
        var totalSteps = state.songMode ? STEPS * 8 : STEPS;
        var pos = state.songMode
          ? (lastBar * STEPS + currentStep + frac) / totalSteps
          : (currentStep + frac) / totalSteps;
        progressFill.style.width = (clamp(pos, 0, 1) * 100).toFixed(1) + '%';
      }
      rafId = requestAnimationFrame(drawLoop);
    }
    function onVisibility() {
      // Returning to the tab: resync immediately instead of waiting for
      // the throttled interval to fire.
      if (!document.hidden && state.playing) schedulerTick();
    }
    document.addEventListener('visibilitychange', onVisibility);
    function play() {
      if (!Audio || !Audio.ensure()) { say('Audio is not available in this browser.'); return; }
      state.playing = true;
      playBtn.textContent = '■ Stop';
      nextStep = 0; nextBar = 0; drawQueue = [];
      nextTime = Audio.now() + 0.06;
      var countingIn = state.countIn && state.recording;
      if (countingIn) {
        var beatDur = 60 / state.bpm;
        for (var ci = 0; ci < 4; ci++) {
          Audio.note({ midi: ci === 0 ? 88 : 79, time: nextTime + ci * beatDur,
            dur: 0.06, type: 'sine', cutoff: 7000, gain: ci === 0 ? 0.18 : 0.12 });
        }
        nextTime += beatDur * 4;
      }
      schedulerTick();
      if (schedTimer) clearInterval(schedTimer);
      schedTimer = setInterval(schedulerTick, 25);
      if (rafId == null) rafId = requestAnimationFrame(drawLoop);
      say(countingIn
        ? 'Count-in: 4 clicks, then recording starts on the pattern.'
        : state.songMode
          ? 'Playing song (8-bar playlist) at ' + state.bpm + ' BPM.'
          : 'Playing pattern ' + (state.patternIndex + 1) + ' at ' + state.bpm + ' BPM.');
      root.focus();
    }
    function stop() {
      var wasPlaying = state.playing;
      state.playing = false;
      playBtn.textContent = '▶ Play';
      if (schedTimer) { clearInterval(schedTimer); schedTimer = null; }
      if (rafId != null) { cancelAnimationFrame(rafId); rafId = null; }
      drawQueue = [];
      progressFill.style.width = '0%';
      flashMeters({});
      Object.keys(meterFills).forEach(function (id) { meterFills[id].style.width = '0%'; });
      if (currentStep >= 0) {
        columnCells[currentStep].forEach(function (el) { el.classList.remove('daw-now'); });
        currentStep = -1;
      }
      playlistBtns.forEach(function (row) {
        row.forEach(function (cell) { cell.classList.remove('daw-now'); });
      });
      if (wasPlaying && Audio && typeof Audio.stopAll === 'function') Audio.stopAll();
      say('Stopped.');
    }

    /* ---- live keyboard ---- */
    var KEYMAP = { a: 60, w: 61, s: 62, e: 63, d: 64, f: 65, t: 66, g: 67,
                   y: 68, h: 69, u: 70, j: 71, k: 72, o: 73, l: 74 };
    function liveNote(midi) {
      previewNote(midi, 'sawtooth', 3200, 0.22);
      if (!state.recording) return;
      var folded = midi;
      while (folded > LEAD_TOP) folded -= 12;
      while (folded < LEAD_BOTTOM) folded += 12;
      folded = snapMidi(folded);
      var step = state.playing && currentStep >= 0 ? currentStep : cursorStep;
      state.lead[step] = folded;
      state.leadLen[step] = state.noteLen;
      state.leadVel[step] = state.velDefault;
      state.leadOff[step] = 0;
      state.selectedStep = step;
      refreshLeadAll(); syncVelUI();
      say('Recorded ' + noteName(folded) + ' at step ' + (step + 1) + '.');
      if (!state.playing) cursorStep = (cursorStep + 1) % STEPS;
    }
    function onKeyDown(ev) {
      if (closed) return;
      var tag0 = ev.target && ev.target.tagName;
      if ((ev.metaKey || ev.ctrlKey) && String(ev.key || '').toLowerCase() === 'z' &&
          tag0 !== 'INPUT' && tag0 !== 'TEXTAREA' &&
          root.isConnected && root.contains(document.activeElement)) {
        ev.preventDefault(); doUndo(); return;
      }
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
      var target = ev.target;
      var tag = target && target.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (!root.isConnected || !root.contains(document.activeElement)) return;
      var key = String(ev.key || '').toLowerCase();
      if (key === ' ') { ev.preventDefault(); state.playing ? stop() : play(); return; }
      if (key >= '1' && key <= '4') {
        bindPattern(Number(key) - 1); refresh(); refreshPlaylist();
        say('Editing pattern ' + key + '.'); return;
      }
      if (key === 'r' && !ev.repeat) { recBtn.click(); return; }
      if (key === 'm' && !ev.repeat) { metroBtn.click(); return; }
      if ((key === 'delete' || key === 'backspace') && !ev.repeat) {
        ev.preventDefault(); deleteSelectedNote(); return;
      }
      if (key === 'z') { octaveShift = clamp(octaveShift - 12, -12, 12); say('Keyboard octave ' + (octaveShift / 12) + '.'); return; }
      if (key === 'x') { octaveShift = clamp(octaveShift + 12, -12, 12); say('Keyboard octave +' + (octaveShift / 12) + '.'); return; }
      if (ev.repeat) return;
      if (KEYMAP[key] != null) liveNote(KEYMAP[key] + octaveShift);
    }
    document.addEventListener('keydown', onKeyDown);
    root.addEventListener('pointerdown', function (ev) {
      var tag = ev.target && ev.target.tagName;
      if (tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') root.focus();
    });

    /* ---- presets / randomize ---- */
    function loadPreset(name) {
      var p = PRESETS[name];
      if (!p) return;
      state.bpm = p.bpm; state.swing = p.swing;
      DRUM_TRACKS.forEach(function (t) { state.drums[t.id] = p.drums[t.id].slice(); });
      state.bass = p.bass.slice(); state.lead = p.lead.slice();
      state.leadLen = p.lead.map(function (v, i) {
        if (v == null) return 1;
        var next = p.lead.slice(i + 1).findIndex(function (x) { return x != null; });
        var gap = next < 0 ? STEPS - i : next + 1;
        return gap >= 4 ? 4 : (gap >= 2 ? 2 : 1);
      });
      state.leadVel = p.lead.map(function (v, i) {
        return v == null ? 1 : (i % 4 === 0 ? 1 : (i % 2 === 0 ? 0.85 : 0.72));
      });
      state.leadOff = fill16(0);
      state.selectedStep = -1;
      syncPattern();
      // Fill other pattern slots with variations so the playlist has material.
      for (var vi = 0; vi < 4; vi++) {
        if (vi === state.patternIndex) continue;
        var vp = state.patterns[vi];
        DRUM_TRACKS.forEach(function (t) {
          vp.drums[t.id] = p.drums[t.id].map(function (on, i) {
            if (vi === 1) return t.id === 'clap' ? false : on; // verse: no clap
            if (vi === 2) { // fill bar: extra hat/clap pickups at the end
              return on || ((t.id === 'hat' || t.id === 'clap') && i >= 14);
            }
            // breakdown: kick + sparse hat only
            return (t.id === 'kick' && on) || (t.id === 'hat' && on && i % 4 === 2);
          });
        });
        vp.bass = vi === 3 ? p.bass.map(function (v, i) { return i % 8 === 0 ? v : null; }) : p.bass.slice();
        vp.lead = vi === 3 ? notes([]) : p.lead.slice();
        vp.leadLen = state.leadLen.slice();
        vp.leadVel = state.leadVel.slice();
        vp.leadOff = fill16(0);
      }
      refresh();
      say(name + ' preset loaded — ' + p.bpm + ' BPM. Press Play.');
    }
    function randomize() {
      pushUndo('randomize');
      var scale = [60, 63, 65, 67, 70, 72]; // C minor pentatonic + octave
      for (var i = 0; i < STEPS; i++) {
        state.drums.kick[i] = i % 4 === 0 || Math.random() < 0.12;
        state.drums.snare[i] = i === 4 || i === 12;
        state.drums.hat[i] = Math.random() < 0.55;
        state.drums.clap[i] = i === 12 && Math.random() < 0.6;
        state.bass[i] = Math.random() < 0.4
          ? BASS_SCALE[Math.floor(Math.random() * 4)] : null;
        state.lead[i] = Math.random() < 0.32
          ? scale[Math.floor(Math.random() * scale.length)] : null;
        state.leadLen[i] = state.lead[i] != null && i % 4 === 0 ? 2 : 1;
        state.leadVel[i] = state.lead[i] != null ? 0.65 + Math.random() * 0.35 : 1;
        state.leadOff[i] = 0;
      }
      state.selectedStep = -1;
      syncPattern();
      refresh();
      say('Random pattern generated. Press Play, or randomize again.');
    }

    /* ---- FS project save/load (Projects/) ---- */
    function projectsFolder() {
      if (!fs || typeof fs.root !== 'function') return null;
      var rootNode = fs.root();
      if (!rootNode) return null;
      var kids = (typeof fs.children === 'function' && rootNode.id)
        ? (fs.children(rootNode.id) || [])
        : (rootNode.children || []);
      for (var i = 0; i < kids.length; i++) {
        if (kids[i] && kids[i].type === 'folder' && kids[i].name === 'Projects') return kids[i];
      }
      if (typeof fs.createFolder === 'function' && rootNode.id) {
        var made = fs.createFolder(rootNode.id, 'Projects');
        return (made && made.node) || made || null;
      }
      return null;
    }
    function projectFiles() {
      var folder = projectsFolder();
      if (!folder) return [];
      var kids = (typeof fs.children === 'function')
        ? (fs.children(folder.id) || []) : (folder.children || []);
      return kids.filter(function (n) {
        return n && n.type === 'file' && /\.json$/i.test(n.name || '');
      });
    }
    function refreshLoadList() {
      var files = [];
      try { files = projectFiles(); } catch (e) { files = []; }
      loadSelect.textContent = '';
      if (!files.length) {
        var none = h('option', '', 'No saved projects');
        none.value = '';
        loadSelect.appendChild(none);
        return;
      }
      files.forEach(function (f) {
        var opt = h('option', '', f.name); // textContent — name stays inert
        opt.value = f.id;
        loadSelect.appendChild(opt);
      });
    }
    function serialize() {
      syncPattern();
      return JSON.stringify({
        app: 'solstice-studio', version: 3, name: nameInput.value || 'Untitled beat',
        bpm: state.bpm, swing: state.swing,
        drums: state.drums, bass: state.bass, lead: state.lead, leadLen: state.leadLen,
        leadVel: state.leadVel, leadOff: state.leadOff,
        patterns: state.patterns, patternIndex: state.patternIndex,
        playlist: state.playlist, songMode: state.songMode,
        scaleRoot: state.scaleRoot, scaleMode: state.scaleMode, snap: state.snap,
        metronome: state.metronome, countIn: state.countIn, velDefault: state.velDefault,
        mute: state.mute, solo: state.solo, vol: state.vol, pan: state.pan
      }, null, 2);
    }
    function saveProject() {
      var folder;
      try { folder = projectsFolder(); } catch (e) { folder = null; }
      if (!folder) { say('Projects folder is not available.'); return; }
      var base = (nameInput.value || 'Untitled beat').trim()
        .replace(/[\\/:*?"<>|]/g, '-').slice(0, 80) || 'Untitled beat';
      var fileName = base + '.json';
      var existing = null;
      try {
        projectFiles().forEach(function (f) { if (f.name === fileName) existing = f; });
      } catch (e) { existing = null; }
      var doSave = function () {
        var result;
        try {
          if (existing && typeof fs.write === 'function') result = fs.write(existing.id, serialize());
          else result = fs.createFile(folder.id, fileName, serialize());
        } catch (e) {
          say('Save failed: storage error.'); return;
        }
        if (result && result.ok === false) {
          say('Save failed: ' + (result.error || 'storage error'));
          return;
        }
        state.name = base;
        refreshLoadList();
        say('Saved \u201c' + base + '\u201d to Projects/' + fileName + '.');
        notify('Studio', 'Project saved to Projects/' + fileName);
      };
      if (existing) {
        confirmDialog('Overwrite ' + fileName + '?',
          'A project with this name already exists in Projects/. Saving replaces it.')
          .then(function (ok) { if (ok) doSave(); else say('Save cancelled.'); });
      } else doSave();
    }
    function sanitizeNotes(arr, lo, hi) {
      var out = [];
      for (var i = 0; i < STEPS; i++) {
        var v = Array.isArray(arr) ? arr[i] : null;
        out.push(typeof v === 'number' && isFinite(v) && v >= lo && v <= hi
          ? Math.round(v) : null);
      }
      return out;
    }
    function sanitizeLengths(arr) {
      var out = [];
      for (var i = 0; i < STEPS; i++) {
        var v = Array.isArray(arr) ? arr[i] : null;
        out.push(typeof v === 'number' && isFinite(v) ? clamp(Math.round(v), 1, 8) : 1);
      }
      return out;
    }
    function sanitizeVelocities(arr) {
      var out = [];
      for (var i = 0; i < STEPS; i++) {
        var v = Array.isArray(arr) ? arr[i] : null;
        out.push(typeof v === 'number' && isFinite(v) ? clamp(v, 0.1, 1) : 1);
      }
      return out;
    }
    function sanitizeOffsets(arr) {
      var out = [];
      for (var i = 0; i < STEPS; i++) {
        var v = Array.isArray(arr) ? arr[i] : null;
        out.push(typeof v === 'number' && isFinite(v) ? clamp(v, -0.25, 0.25) : 0);
      }
      return out;
    }
    function sanitizePattern(raw) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
      var out = emptyPattern();
      DRUM_TRACKS.forEach(function (t) {
        var arr = raw.drums && typeof raw.drums === 'object' ? raw.drums[t.id] : null;
        out.drums[t.id] = [];
        for (var i = 0; i < STEPS; i++) {
          out.drums[t.id].push(!!(Array.isArray(arr) && arr[i] === true));
        }
      });
      out.bass = sanitizeNotes(raw.bass, 24, 60);
      out.lead = sanitizeNotes(raw.lead, LEAD_BOTTOM, LEAD_TOP);
      out.leadLen = sanitizeLengths(raw.leadLen);
      out.leadVel = sanitizeVelocities(raw.leadVel);
      out.leadOff = sanitizeOffsets(raw.leadOff);
      return out;
    }
    function finiteOr(v, fallback) {
      return typeof v === 'number' && isFinite(v) ? v : fallback;
    }
    function loadProject() {
      var id = loadSelect.value;
      if (!id) { say('No saved project selected.'); return; }
      var content = null;
      try {
        var node = (typeof fs.get === 'function') ? fs.get(id) : null;
        content = node && node.content != null ? node.content
          : (typeof fs.read === 'function' ? fs.read(id) : null);
        if (content && typeof content === 'object') content = content.content;
      } catch (e) { content = null; }
      if (typeof content !== 'string' || !content.trim()) {
        say('Could not read that project file.'); return;
      }
      var data;
      try { data = JSON.parse(content); } catch (e) {
        say('That file is not a valid Studio project (bad JSON).'); return;
      }
      /* Validate the whole shape BEFORE touching live state, so a
         malformed file can never half-load over the current beat. */
      if (!data || typeof data !== 'object' || Array.isArray(data) ||
          (data.app != null && data.app !== 'solstice-studio') ||
          (!Array.isArray(data.patterns) && !data.drums && !data.bass && !data.lead)) {
        say('That file is not a Studio project.'); return;
      }
      var newPatterns = [emptyPattern(), emptyPattern(), emptyPattern(), emptyPattern()];
      if (Array.isArray(data.patterns)) {
        for (var li = 0; li < 4; li++) {
          var sp = sanitizePattern(data.patterns[li]);
          if (sp) newPatterns[li] = sp;
        }
      } else {
        var single = sanitizePattern(data); // legacy v1 single-pattern file
        if (!single) { say('That file is not a Studio project.'); return; }
        newPatterns[0] = single;
      }
      var trackIds = DRUM_TRACKS.map(function (t) { return t.id; }).concat(['bass', 'lead']);
      var newMute = {}, newSolo = {}, newVol = {}, newPan = {};
      trackIds.forEach(function (tid) {
        newMute[tid] = !!(data.mute && typeof data.mute === 'object' && data.mute[tid] === true);
        newSolo[tid] = !!(data.solo && typeof data.solo === 'object' && data.solo[tid] === true);
        newVol[tid] = clamp(finiteOr(data.vol && data.vol[tid], state.vol[tid]), 0, 1);
        newPan[tid] = clamp(finiteOr(data.pan && data.pan[tid], 0), -1, 1);
      });
      var newPlaylist = [0, 0, 1, 0, 2, 0, 1, 3];
      if (Array.isArray(data.playlist)) {
        newPlaylist = [];
        for (var pi2 = 0; pi2 < 8; pi2++) {
          var pv = data.playlist[pi2];
          newPlaylist.push(typeof pv === 'number' && isFinite(pv) && pv >= 0 && pv < 4
            ? Math.round(pv) : -1);
        }
      }
      pushUndo('load project');
      state.patterns = newPatterns;
      state.bpm = clamp(Math.round(finiteOr(data.bpm, 120)), 50, 200);
      state.swing = clamp(finiteOr(data.swing, 0), 0, 0.5);
      state.playlist = newPlaylist;
      state.songMode = data.songMode === true;
      state.scaleRoot = clamp(Math.round(finiteOr(data.scaleRoot, 0)), 0, 11);
      state.scaleMode = (data.scaleMode === 'major' || data.scaleMode === 'off')
        ? data.scaleMode : 'minor';
      state.snap = data.snap === true;
      state.metronome = data.metronome === true;
      state.countIn = data.countIn === true;
      state.velDefault = clamp(finiteOr(data.velDefault, 0.9), 0.1, 1);
      state.mute = newMute; state.solo = newSolo; state.vol = newVol; state.pan = newPan;
      bindPattern(clamp(Math.round(finiteOr(data.patternIndex, 0)), 0, 3));
      modeBtn.textContent = state.songMode ? 'Mode: Song (playlist)' : 'Mode: Pattern';
      modeBtn.setAttribute('aria-pressed', String(state.songMode));
      updateExportLabel();
      if (typeof data.name === 'string' && data.name.trim()) {
        nameInput.value = data.name.trim().slice(0, 80);
      }
      refresh(); refreshPlaylist();
      say('Loaded \u201c' + (nameInput.value || 'project') + '\u201d \u2014 ' + state.bpm + ' BPM.');
    }

    /* ---- WAV export: 2 bars in Pattern mode, 8-bar playlist in Song mode ---- */
    function encodeWav(buffer) {
      var channels = Math.min(2, buffer.numberOfChannels);
      var rate = buffer.sampleRate;
      var frames = buffer.length;
      var bytes = 44 + frames * channels * 2;
      var ab = new ArrayBuffer(bytes);
      var view = new DataView(ab);
      function writeStr(off, s) {
        for (var i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
      }
      writeStr(0, 'RIFF'); view.setUint32(4, bytes - 8, true);
      writeStr(8, 'WAVE'); writeStr(12, 'fmt ');
      view.setUint32(16, 16, true); view.setUint16(20, 1, true);
      view.setUint16(22, channels, true); view.setUint32(24, rate, true);
      view.setUint32(28, rate * channels * 2, true);
      view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true);
      writeStr(36, 'data'); view.setUint32(40, frames * channels * 2, true);
      var chans = [];
      for (var c = 0; c < channels; c++) chans.push(buffer.getChannelData(c));
      var off = 44;
      for (var i = 0; i < frames; i++) {
        for (var ch = 0; ch < channels; ch++) {
          var sample = clamp(chans[ch][i], -1, 1);
          view.setInt16(off, sample < 0 ? sample * 0x8000 : sample * 0x7FFF, true);
          off += 2;
        }
      }
      return new Blob([ab], { type: 'audio/wav' });
    }
    var exporting = false;
    function exportWav() {
      if (exporting) { say('A WAV export is already rendering\u2026'); return; }
      var Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!Offline || !Audio) { say('WAV export is not supported in this browser.'); return; }
      exporting = true;
      exportBtn.disabled = true;
      var bars = state.songMode ? 8 : 2;
      var stepDur = 60 / state.bpm / 4;
      var duration = stepDur * STEPS * bars + 0.6; // tail for release/open hat
      var rate = 44100;
      var offline = new Offline(2, Math.ceil(duration * rate), rate);
      var masterGain = offline.createGain();
      masterGain.gain.value = 0.9;
      masterGain.connect(offline.destination);
      for (var bar = 0; bar < bars; bar++) {
        for (var step = 0; step < STEPS; step++) {
          var t = (bar * STEPS + step) * stepDur + 0.02 +
            (step % 2 === 1 ? state.swing * stepDur : 0);
          var expPat = state.songMode
            ? (state.playlist[bar] >= 0 ? state.patterns[state.playlist[bar]] : null)
            : state;
          if (expPat) scheduleStep(step, t, offline, masterGain, expPat);
        }
      }
      say('Rendering WAV (' + bars + ' bars, ' + duration.toFixed(1) + 's)\u2026');
      offline.startRendering().then(function (buffer) {
        var name = ((nameInput.value || 'studio-beat').trim()
          .replace(/[\\/:*?"<>|]/g, '-') || 'studio-beat') + '.wav';
        var blob = encodeWav(buffer);
        if (typeof Sol.download === 'function') Sol.download(name, blob, 'audio/wav');
        else {
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url; a.download = name;
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        }
        var size = blob.size >= 1048576
          ? (blob.size / 1048576).toFixed(2) + ' MB'
          : Math.round(blob.size / 1024) + ' KB';
        say('Exported ' + name + ' \u2014 ' + bars + ' bars at ' + state.bpm +
          ' BPM, ' + buffer.duration.toFixed(1) + 's, ' + size + '.');
        notify('Studio', 'Exported ' + name);
      }).catch(function () {
        say('WAV export failed in this browser.');
      }).then(function () {
        exporting = false;
        exportBtn.disabled = false;
      });
    }

    /* ---- init ---- */
    loadSelect.addEventListener('focus', refreshLoadList);
    loadPreset('House');
    updateExportLabel();
    refreshLoadList();
    say('House preset loaded. Press Play, click steps to edit, or pick another preset.');

    return {
      el: root,
      onFocus: function () {
        var ae = document.activeElement;
        if (!ae || ae === document.body) root.focus();
      },
      onClose: function () {
        closed = true;
        stop();
        document.removeEventListener('keydown', onKeyDown);
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }

  var def = {
    id: 'daw', title: 'Studio', icon: 'daw', category: 'Create',
    keywords: 'music beat sequencer drum synth piano roll record export wav',
    width: 980, height: 640, singleton: true,
    create: create
  };
  if (typeof Sol.registerApp === 'function') Sol.registerApp(def);
  else (Sol.apps = Sol.apps || []).push(def);
})();
