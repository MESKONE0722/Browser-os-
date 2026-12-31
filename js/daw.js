/* SolsticeOS — Studio (DAW), Backend 4.
   16-step sequencer: 4 drum tracks + bass + lead piano-roll (C4–C5),
   lookahead scheduler, presets, live keyboard play/record, project
   save/load to FS Projects/, WAV export via OfflineAudioContext. */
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
    }
  };

  /* Scoped fallback styles for .daw-* layout (apps.css composes the
     shared .btn/.toolbar/.chip/.slider primitives; these rules only
     cover the sequencer grids so the app is playable standalone). */
  var DAW_CSS = [
    '.daw-root{display:flex;flex-direction:column;gap:10px;padding:12px;overflow:auto;height:100%;box-sizing:border-box;outline:none}',
    '.daw-toolbar{flex-wrap:wrap;gap:8px;align-items:center}',
    '.daw-group{display:flex;align-items:center;gap:6px}',
    '.daw-label{font-size:12px;opacity:.85;white-space:nowrap}',
    '.daw-bpm{font-variant-numeric:tabular-nums;min-width:64px;font-size:13px}',
    '.daw-status{font-size:12px;opacity:.85;min-height:16px}',
    '.daw-section{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;opacity:.75;margin-top:2px}',
    '.daw-row{display:grid;grid-template-columns:118px repeat(16,1fr);gap:3px;align-items:center}',
    '.daw-trackhead{display:flex;align-items:center;gap:4px;min-width:0}',
    '.daw-trackname{font-size:12px;font-weight:600;width:38px;flex:none}',
    '.daw-mute{padding:2px 6px;font-size:11px;flex:none}',
    '.daw-mute[aria-pressed="true"]{background:#c0392b;color:#fff}',
    '.daw-vol{width:44px;min-width:0}',
    '.daw-step{height:34px;border-radius:6px;border:1px solid var(--glass-border,rgba(128,128,128,.4));background:rgba(128,128,128,.14);cursor:pointer;padding:0;font-size:9px;color:inherit}',
    '.daw-step.daw-beat{background:rgba(128,128,128,.28)}',
    '.daw-step[aria-pressed="true"]{background:var(--accent,#e8a33d);color:#1a1206;border-color:transparent}',
    '.daw-step.daw-now{box-shadow:inset 0 0 0 2px var(--ink,#fff)}',
    '.daw-roll{display:grid;grid-template-columns:118px repeat(16,1fr);gap:2px}',
    '.daw-rolllabel{font-size:10px;display:flex;align-items:center;justify-content:flex-end;padding-right:6px;opacity:.8}',
    '.daw-cell{height:20px;border-radius:4px;border:1px solid var(--glass-border,rgba(128,128,128,.35));background:rgba(128,128,128,.10);cursor:pointer;padding:0}',
    '.daw-cell.daw-black{background:rgba(0,0,0,.28)}',
    '.daw-cell.daw-beat{border-left-width:2px}',
    '.daw-cell[aria-pressed="true"]{background:var(--accent,#e8a33d);border-color:transparent}',
    '.daw-cell.daw-now{box-shadow:inset 0 0 0 2px var(--ink,#fff)}',
    '.daw-keys{display:flex;gap:2px}',
    '.daw-key{flex:1;height:56px;border-radius:0 0 6px 6px;border:1px solid var(--glass-border,rgba(128,128,128,.4));background:rgba(255,255,255,.82);color:#222;cursor:pointer;font-size:10px;padding:0;display:flex;align-items:flex-end;justify-content:center;padding-bottom:4px}',
    '.daw-key.daw-blackkey{background:#222;color:#eee;height:56px}',
    '.daw-key:active{background:var(--accent,#e8a33d)}',
    '.daw-name{min-width:130px}',
    '.daw-select{max-width:170px}',
    '.daw-pan{width:52px}.daw-pattern-on{background:var(--accent,#2f7fd0);color:#fff}',
    '.daw-playlist{display:flex;flex-direction:column;gap:4px;margin:4px 0 10px}',
    '.daw-playlist-row{display:grid;grid-template-columns:86px repeat(8,1fr);gap:4px;align-items:center}',
    '.daw-playlist-cell{height:30px;border-radius:6px;border:1px solid var(--glass-border,rgba(255,255,255,.25));background:rgba(127,127,127,.12);color:inherit;font-weight:700;cursor:pointer}',
    '.daw-playlist-on{background:var(--accent,#2f7fd0);color:#fff}',
    '@media (max-width:720px){.daw-row,.daw-roll{grid-template-columns:86px repeat(16,1fr)}.daw-trackname{width:30px}.daw-vol{display:none}.daw-step{height:40px}.daw-cell{height:24px}}'
  ].join('\n');

  function create(ctx) {
    var Audio = (ctx && ctx.audio) || Sol.Audio;
    var fs = (ctx && ctx.fs) || Sol.FS;

    /* ---- state ---- */
    function emptyPattern() {
      var p = { drums: {}, bass: notes([]), lead: notes([]) };
      DRUM_TRACKS.forEach(function (t) { p.drums[t.id] = pat('................'); });
      return p;
    }
    var state = {
      bpm: 124, swing: 0.04, playing: false, recording: false,
      patterns: [emptyPattern(), emptyPattern(), emptyPattern(), emptyPattern()],
      patternIndex: 0, playlist: [0, 0, 1, 0, 2, 0, 1, 3], songMode: false,
      drums: {}, bass: notes([]), lead: notes([]),
      mute: {}, vol: { bass: 0.8, lead: 0.8 }, pan: { bass: 0, lead: 0 },
      name: 'Untitled beat'
    };
    DRUM_TRACKS.forEach(function (t) {
      state.mute[t.id] = false; state.vol[t.id] = t.vol; state.pan[t.id] = 0;
    });
    state.mute.bass = false; state.mute.lead = false;
    function bindPattern(i) {
      state.patternIndex = i;
      var p = state.patterns[i];
      state.drums = p.drums; state.bass = p.bass; state.lead = p.lead;
    }
    bindPattern(0);
    function syncPattern() {
      var p = state.patterns[state.patternIndex];
      p.drums = state.drums; p.bass = state.bass; p.lead = state.lead;
    }

    var schedTimer = null, nextStep = 0, nextTime = 0, currentStep = -1, nextBar = 0;
    var drawTimers = [], tapTimes = [], octaveShift = 0, cursorStep = 0;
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
      b.addEventListener('click', onClick);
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
    root.appendChild(toolbar);

    /* ---- presets / edit toolbar ---- */
    var bar2 = h('div', 'toolbar daw-toolbar');
    bar2.appendChild(h('span', 'daw-label', 'Presets'));
    Object.keys(PRESETS).forEach(function (name) {
      bar2.appendChild(btn('btn chip', name, 'Load ' + name + ' preset', function () {
        loadPreset(name);
      }));
    });
    bar2.appendChild(btn('btn chip', 'Clear', 'Clear all steps', function () {
      DRUM_TRACKS.forEach(function (t) { state.drums[t.id] = pat('................'); });
      state.bass = notes([]); state.lead = notes([]); syncPattern();
      refresh(); say('Cleared pattern ' + (state.patternIndex + 1) + '.');
    }));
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
    bar3.appendChild(btn('btn', 'Export WAV', 'Export two bars as a WAV file', exportWav));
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
    patBar.appendChild(btn('btn chip', 'Copy pattern → next', 'Copy current pattern to the next pattern slot', function () {
      var src = state.patterns[state.patternIndex];
      var dst = state.patterns[(state.patternIndex + 1) % 4];
      DRUM_TRACKS.forEach(function (t) { dst.drums[t.id] = src.drums[t.id].slice(); });
      dst.bass = src.bass.slice(); dst.lead = src.lead.slice();
      say('Pattern ' + (state.patternIndex + 1) + ' copied to pattern ' + (((state.patternIndex + 1) % 4) + 1) + '.');
    }));
    var modeBtn = btn('btn chip daw-mode', 'Mode: Pattern', 'Toggle pattern loop or song playlist playback', function () {
      state.songMode = !state.songMode;
      modeBtn.textContent = state.songMode ? 'Mode: Song (playlist)' : 'Mode: Pattern';
      modeBtn.setAttribute('aria-pressed', String(state.songMode));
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
    root.appendChild(playlistEl);
    function refreshPlaylist() {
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
      var vol = h('input', 'slider daw-vol');
      vol.type = 'range'; vol.min = '0'; vol.max = '100'; vol.value = String(Math.round(state.vol[id] * 100));
      vol.setAttribute('aria-label', label + ' volume');
      vol.addEventListener('input', function () { state.vol[id] = Number(vol.value) / 100; });
      head.appendChild(vol);
      var pan = h('input', 'slider daw-pan');
      pan.type = 'range'; pan.min = '-50'; pan.max = '50'; pan.value = '0';
      pan.setAttribute('aria-label', label + ' pan');
      pan.title = label + ' pan (mixer)';
      pan.addEventListener('input', function () { state.pan[id] = Number(pan.value) / 50; });
      pan.dataset.track = id;
      head.appendChild(pan);
      return head;
    }

    root.appendChild(h('div', 'daw-section', 'Drums & bass'));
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
          row.appendChild(b);
          drumBtns[track.id].push(b);
          columnCells[step].push(b);
        })(i);
      }
      root.appendChild(row);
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
        bassRow.appendChild(b);
        bassBtns.push(b);
        columnCells[step].push(b);
      })(bi);
    }
    root.appendChild(bassRow);
    root.appendChild(h('div', 'daw-label',
      'Bass: click a step to add a note, keep clicking to cycle C2→Eb2→F2→G2→Bb2→C3, then off.'));

    /* ---- lead piano roll ---- */
    var leadHead = h('div', 'daw-row');
    leadHead.appendChild(trackHead('lead', 'Lead'));
    root.appendChild(h('div', 'daw-section', 'Lead piano roll (C4–C5)'));
    root.appendChild(leadHead);
    var roll = h('div', 'daw-roll');
    var leadCells = {}; // midi -> [btn x16]
    for (var midi = LEAD_TOP; midi >= LEAD_BOTTOM; midi--) {
      (function (m) {
        roll.appendChild(h('div', 'daw-rolllabel', noteName(m)));
        leadCells[m] = [];
        for (var i = 0; i < STEPS; i++) {
          (function (step) {
            var cls = 'daw-cell' + (isBlack(m) ? ' daw-black' : '') + (step % 4 === 0 ? ' daw-beat' : '');
            var b = btn(cls, '', 'Lead ' + noteName(m) + ' at step ' + (step + 1), function () {
              state.lead[step] = (state.lead[step] === m) ? null : m;
              refreshLeadColumn(step);
              if (state.lead[step] != null) previewNote(m, 'sawtooth', 3200, 0.22);
            });
            b.setAttribute('aria-pressed', 'false');
            roll.appendChild(b);
            leadCells[m].push(b);
            columnCells[step].push(b);
          })(i);
        }
      })(midi);
    }
    root.appendChild(roll);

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
    root.appendChild(keys);

    /* ---- refresh helpers ---- */
    function refreshStep(trackId, step) {
      drumBtns[trackId][step].setAttribute('aria-pressed', String(!!state.drums[trackId][step]));
    }
    function refreshBass(step) {
      var v = state.bass[step];
      bassBtns[step].setAttribute('aria-pressed', String(v != null));
      bassBtns[step].textContent = v != null ? noteName(v) : '';
    }
    function refreshLeadColumn(step) {
      for (var m = LEAD_BOTTOM; m <= LEAD_TOP; m++) {
        leadCells[m][step].setAttribute('aria-pressed', String(state.lead[step] === m));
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
      if (typeof refreshPlaylist === 'function') refreshPlaylist();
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
    function scheduleStep(step, time, audioCtx, dest, patData) {
      var data = patData || state;
      var stepDur = 60 / state.bpm / 4;
      DRUM_TRACKS.forEach(function (t) {
        if (data.drums[t.id][step] && !state.mute[t.id]) {
          Audio.drum(t.id, time, state.vol[t.id], audioCtx, trackDest(t.id, audioCtx, dest));
        }
      });
      if (data.bass[step] != null && !state.mute.bass) {
        Audio.note({ midi: data.bass[step], time: time, dur: stepDur * 0.95,
          type: 'square', cutoff: 750, gain: 0.30 * state.vol.bass, ctx: audioCtx, dest: trackDest('bass', audioCtx, dest) });
      }
      if (data.lead[step] != null && !state.mute.lead) {
        Audio.note({ midi: data.lead[step], time: time, dur: stepDur * 1.9,
          type: 'sawtooth', cutoff: 3200, gain: 0.20 * state.vol.lead, ctx: audioCtx, dest: trackDest('lead', audioCtx, dest) });
      }
    }

    /* Lookahead scheduler: a 25 ms timer schedules steps up to 0.12 s
       ahead on the audio clock; swing delays odd 16ths. */
    function schedulerTick() {
      if (!Audio) return;
      var stepDur = 60 / state.bpm / 4;
      while (nextTime < Audio.now() + 0.12) {
        var when = nextTime + (nextStep % 2 === 1 ? state.swing * stepDur : 0);
        var patData = state;
        if (state.songMode) {
          var pIdx = state.playlist[nextBar % 8];
          patData = pIdx >= 0 ? state.patterns[pIdx] : null;
        }
        if (patData) scheduleStep(nextStep, when, undefined, undefined, patData);
        (function (step, at) {
          var delay = Math.max(0, (at - Audio.now()) * 1000);
          drawTimers.push(setTimeout(function () { highlight(step); }, delay));
        })(nextStep, when);
        nextTime += stepDur;
        nextStep = (nextStep + 1) % STEPS;
        if (nextStep === 0) nextBar = (nextBar + 1) % 8;
      }
    }
    function highlight(step) {
      if (currentStep >= 0) {
        columnCells[currentStep].forEach(function (el) { el.classList.remove('daw-now'); });
      }
      currentStep = step;
      columnCells[step].forEach(function (el) { el.classList.add('daw-now'); });
    }
    function play() {
      if (!Audio || !Audio.ensure()) { say('Audio is not available in this browser.'); return; }
      state.playing = true;
      playBtn.textContent = '■ Stop';
      nextStep = 0; nextBar = 0;
      nextTime = Audio.now() + 0.06;
      schedulerTick();
      schedTimer = setInterval(schedulerTick, 25);
      say('Playing at ' + state.bpm + ' BPM.');
      root.focus();
    }
    function stop() {
      state.playing = false;
      playBtn.textContent = '▶ Play';
      if (schedTimer) { clearInterval(schedTimer); schedTimer = null; }
      drawTimers.forEach(clearTimeout); drawTimers = [];
      if (currentStep >= 0) {
        columnCells[currentStep].forEach(function (el) { el.classList.remove('daw-now'); });
        currentStep = -1;
      }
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
      var step = state.playing && currentStep >= 0 ? currentStep : cursorStep;
      state.lead[step] = folded;
      refreshLeadColumn(step);
      say('Recorded ' + noteName(folded) + ' at step ' + (step + 1) + '.');
      if (!state.playing) cursorStep = (cursorStep + 1) % STEPS;
    }
    function onKeyDown(ev) {
      if (closed || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      var target = ev.target;
      var tag = target && target.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (!root.isConnected || !root.contains(document.activeElement)) return;
      var key = String(ev.key || '').toLowerCase();
      if (key === ' ') { ev.preventDefault(); state.playing ? stop() : play(); return; }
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
      state.bass = p.bass.slice(); state.lead = p.lead.slice(); syncPattern();
      // Fill other pattern slots with variations so the playlist has material.
      for (var vi = 0; vi < 4; vi++) {
        if (vi === state.patternIndex) continue;
        var vp = state.patterns[vi];
        DRUM_TRACKS.forEach(function (t) {
          vp.drums[t.id] = p.drums[t.id].map(function (on, i) {
            return vi === 1 ? on && i % 8 !== 4 : (vi === 2 ? on || i % 4 === 2 : on && i % 2 === 0);
          });
        });
        vp.bass = p.bass.slice();
        vp.lead = vi === 3 ? notes([]) : p.lead.slice();
      }
      refresh();
      say(name + ' preset loaded — ' + p.bpm + ' BPM. Press Play.');
    }
    function randomize() {
      var scale = [60, 63, 65, 67, 70, 72];
      for (var i = 0; i < STEPS; i++) {
        state.drums.kick[i] = i % 4 === 0 || Math.random() < 0.12;
        state.drums.snare[i] = i === 4 || i === 12;
        state.drums.hat[i] = Math.random() < 0.55;
        state.drums.clap[i] = i === 12 && Math.random() < 0.6;
        state.bass[i] = Math.random() < 0.4
          ? BASS_SCALE[Math.floor(Math.random() * 4)] : null;
        state.lead[i] = Math.random() < 0.32
          ? scale[Math.floor(Math.random() * scale.length)] : null;
      }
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
      return JSON.stringify({
        app: 'solstice-studio', version: 1, name: nameInput.value || 'Untitled beat',
        bpm: state.bpm, swing: state.swing,
        drums: state.drums, bass: state.bass, lead: state.lead,
        patterns: state.patterns, patternIndex: state.patternIndex,
        playlist: state.playlist, songMode: state.songMode,
        mute: state.mute, vol: state.vol, pan: state.pan
      }, null, 2);
    }
    function saveProject() {
      var folder = projectsFolder();
      if (!folder) { say('Projects folder is not available.'); return; }
      var base = (nameInput.value || 'Untitled beat').trim().replace(/[\\/:*?"<>|]/g, '-') || 'Untitled beat';
      var fileName = base + '.json';
      var existing = null;
      projectFiles().forEach(function (f) { if (f.name === fileName) existing = f; });
      var result;
      if (existing && typeof fs.write === 'function') result = fs.write(existing.id, serialize());
      else result = fs.createFile(folder.id, fileName, serialize());
      if (result && result.ok === false) {
        say('Save failed: ' + (result.error || 'storage error'));
        return;
      }
      state.name = base;
      refreshLoadList();
      say('Saved “' + base + '” to Projects/' + fileName + '.');
      notify('Studio', 'Project saved to Projects/' + fileName);
    }
    function sanitizeNotes(arr, lo, hi) {
      var out = [];
      for (var i = 0; i < STEPS; i++) {
        var v = arr && arr[i];
        out.push(typeof v === 'number' && v >= lo && v <= hi ? Math.round(v) : null);
      }
      return out;
    }
    function loadProject() {
      var id = loadSelect.value;
      if (!id) { say('No saved project selected.'); return; }
      var node = (typeof fs.get === 'function') ? fs.get(id) : null;
      var content = node && node.content != null ? node.content
        : (typeof fs.read === 'function' ? fs.read(id) : null);
      if (content && typeof content === 'object') content = content.content;
      if (typeof content !== 'string') { say('Could not read that project file.'); return; }
      var data;
      try { data = JSON.parse(content); } catch (e) { say('That file is not a valid Studio project.'); return; }
      state.bpm = clamp(Math.round(data.bpm) || 120, 50, 200);
      state.swing = clamp(Number(data.swing) || 0, 0, 0.5);
      DRUM_TRACKS.forEach(function (t) {
        var arr = data.drums && data.drums[t.id];
        state.drums[t.id] = [];
        for (var i = 0; i < STEPS; i++) state.drums[t.id].push(!!(arr && arr[i]));
        if (data.mute) state.mute[t.id] = !!data.mute[t.id];
        if (data.vol && typeof data.vol[t.id] === 'number') state.vol[t.id] = clamp(data.vol[t.id], 0, 1);
      });
      state.bass = sanitizeNotes(data.bass, 24, 60);
      state.lead = sanitizeNotes(data.lead, LEAD_BOTTOM, LEAD_TOP);
      if (Array.isArray(data.patterns)) {
        for (var li = 0; li < 4; li++) {
          var lp = data.patterns[li]; if (!lp) continue;
          var tp = state.patterns[li];
          DRUM_TRACKS.forEach(function (t) {
            var arr = lp.drums && lp.drums[t.id];
            tp.drums[t.id] = [];
            for (var lj = 0; lj < STEPS; lj++) tp.drums[t.id].push(!!(arr && arr[lj]));
          });
          tp.bass = sanitizeNotes(lp.bass, 24, 60);
          tp.lead = sanitizeNotes(lp.lead, LEAD_BOTTOM, LEAD_TOP);
        }
        bindPattern(clamp(Math.round(data.patternIndex) || 0, 0, 3));
      } else {
        // old single-pattern project: it is already in current pattern refs
        state.patterns[state.patternIndex].drums = state.drums;
        state.patterns[state.patternIndex].bass = state.bass;
        state.patterns[state.patternIndex].lead = state.lead;
      }
      if (Array.isArray(data.playlist)) {
        state.playlist = data.playlist.slice(0, 8).map(function (v) {
          return typeof v === 'number' && v >= 0 && v < 4 ? Math.round(v) : -1;
        });
        while (state.playlist.length < 8) state.playlist.push(-1);
      }
      state.songMode = !!data.songMode;
      if (data.pan) Object.keys(state.pan).forEach(function (k) {
        if (typeof data.pan[k] === 'number') state.pan[k] = clamp(data.pan[k], -1, 1);
      });
      root.querySelectorAll('.daw-pan').forEach(function (el) {
        el.value = String(Math.round((state.pan[el.dataset.track] || 0) * 50));
      });
      if (data.mute) { state.mute.bass = !!data.mute.bass; state.mute.lead = !!data.mute.lead; }
      if (typeof data.name === 'string' && data.name) nameInput.value = data.name;
      refresh();
      say('Loaded “' + (nameInput.value || 'project') + '” — ' + state.bpm + ' BPM.');
    }

    /* ---- WAV export (OfflineAudioContext, 2 bars) ---- */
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
    function exportWav() {
      var Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!Offline || !Audio) { say('WAV export is not supported in this browser.'); return; }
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
      say('Rendering WAV…');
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
        say('Exported ' + name + ' (' + bars + ' bars at ' + state.bpm + ' BPM).');
        notify('Studio', 'Exported ' + name);
      }).catch(function () {
        say('WAV export failed in this browser.');
      });
    }

    /* ---- init ---- */
    loadPreset('House');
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
