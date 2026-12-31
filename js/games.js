/* SolsticeOS — Games: Chess, Snake, Minesweeper (Frontend 6)
   Classic script, no modules. Registers 3 apps via Sol.registerApp.
   Chess engine is fully legal: pseudo-legal generation filtered by
   applying the move and testing own-king safety (handles pins, check
   evasion, en-passant pins), plus explicit castling transit checks. */
(function () {
  'use strict';
  window.Sol = window.Sol || { apps: [], registerApp: function (d) { this.apps.push(d); } };

  /* ---------- shared style (injected once; uses sky CSS vars) ---------- */
  function injectStyle() {
    if (document.getElementById('sol-games-style')) return;
    var s = document.createElement('style');
    s.id = 'sol-games-style';
    s.textContent = [
      '.chess-root,.snake-root,.mine-root{height:100%;box-sizing:border-box;color:var(--ink,#e8eef4);font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;padding:14px;overflow:auto}',
      '.chess-root *,.snake-root *,.mine-root *{box-sizing:border-box}',
      '.chess-layout{display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start;justify-content:center}',
      '.chess-boardwrap{position:relative;flex:0 1 560px;min-width:280px;width:min(560px,100%);container-type:inline-size}',
      '.chess-frame{padding:12px;border-radius:14px;background:linear-gradient(145deg,#6d4a2f,#4a2f1d 55%,#5d3d27);box-shadow:0 14px 34px rgba(0,0,0,.38),inset 0 1px 0 rgba(255,235,200,.35)}',
      '.chess-board{display:grid;grid-template-columns:repeat(8,1fr);grid-template-rows:repeat(8,1fr);aspect-ratio:1;border-radius:6px;overflow:hidden;box-shadow:inset 0 0 0 1px rgba(0,0,0,.35)}',
      '.chess-sq{position:relative;border:0;padding:0;margin:0;cursor:pointer;display:flex;align-items:center;justify-content:center;font-size:clamp(24px,7vw,46px);font-size:10.4cqw;line-height:1;user-select:none;-webkit-user-select:none;touch-action:none;-webkit-touch-callout:none;transition:box-shadow .15s ease}',
      '.chess-board{touch-action:none;-webkit-touch-callout:none}',
      '.chess-sq.light{background:linear-gradient(145deg,#f2ddba,#ecd3a8)}',
      '.chess-sq.dark{background:linear-gradient(145deg,#b98a5e,#a6784e)}',
      '.chess-sq:focus-visible{outline:3px solid var(--accent,#4da3ff);outline-offset:-3px;z-index:2}',
      '.chess-piece{pointer-events:none;text-shadow:0 2px 3px rgba(0,0,0,.45);will-change:transform}',
      '.chess-piece.w{-webkit-text-stroke:1.5px rgba(74,58,38,.85)}',
      '.chess-piece.b{-webkit-text-stroke:1px rgba(255,246,224,.35)}',
      '.chess-ghost{position:fixed;z-index:9999;pointer-events:none;transform:translate(-50%,-58%);filter:drop-shadow(0 8px 10px rgba(0,0,0,.5))}',
      '@keyframes chess-pop{from{transform:scale(.3);opacity:0}to{transform:scale(1);opacity:1}}',
      '.chess-dot,.chess-ring{animation:chess-pop .16s ease-out}',
      '.chess-boardwrap.thinking .chess-frame{box-shadow:0 0 0 3px var(--sun,#ffd166),0 14px 34px rgba(0,0,0,.38)}',
      '@media (prefers-reduced-motion:reduce){.chess-dot,.chess-ring,.chess-thinking{animation:none}.chess-evalfill{transition:none}}',
      '.chess-piece.w{color:#fdfdf8;text-shadow:0 1px 0 #8a7a5f,0 2px 4px rgba(0,0,0,.55)}',
      '.chess-piece.b{color:#17130f;text-shadow:0 1px 0 rgba(255,255,255,.25),0 2px 4px rgba(0,0,0,.5)}',
      '.chess-coord{position:absolute;font-size:11px;font-size:max(10px,2.7cqw);font-weight:700;pointer-events:none;opacity:.85}',
      '.chess-coord.file{right:3px;bottom:2px}.chess-coord.rank{left:3px;top:2px}',
      '.chess-sq.light .chess-coord{color:#a6784e}.chess-sq.dark .chess-coord{color:#f2ddba}',
      '.chess-sq.sel{box-shadow:inset 0 0 0 4px var(--accent,#4da3ff)}',
      '.chess-sq.last::before{content:"";position:absolute;inset:0;background:rgba(255,205,60,.42)}',
      '.chess-sq.check::before{content:"";position:absolute;inset:0;background:radial-gradient(circle,rgba(255,60,40,.85),rgba(255,60,40,.15) 72%)}',
      '.chess-dot{position:absolute;width:27%;height:27%;border-radius:50%;background:rgba(30,90,40,.42);pointer-events:none;z-index:1}',
      '.chess-ring{position:absolute;inset:3%;border-radius:50%;border:5px solid rgba(30,90,40,.5);pointer-events:none;z-index:1}',
      '.chess-side{flex:1 1 240px;min-width:230px;max-width:330px;display:flex;flex-direction:column;gap:10px}',
      '.chess-status{font-size:17px;font-weight:700;min-height:26px}',
      '.chess-sub{opacity:.78;font-size:13px;min-height:19px}',
      '.chess-captured{min-height:34px;font-size:25px;line-height:1.2;letter-spacing:1px;background:rgba(20,16,12,.28);border:1px solid var(--glass-border,rgba(255,255,255,.18));border-radius:10px;padding:3px 8px;display:flex;align-items:center;flex-wrap:wrap}',
      '.chess-matdiff{font-size:14px;font-weight:800;margin-left:6px;background:var(--accent,#4da3ff);color:#fff;border-radius:999px;padding:1px 8px}',
      '.chess-captured .cap-w{color:#fdfdf8;text-shadow:0 1px 2px rgba(0,0,0,.7)}',
      '.chess-captured .cap-b{color:#17130f;text-shadow:0 1px 1px rgba(255,255,255,.35)}',
      '.chess-caplabel{font-size:11px;text-transform:uppercase;letter-spacing:.08em;opacity:.65}',
      '.chess-moves{background:var(--glass,rgba(255,255,255,.1));border:1px solid var(--glass-border,rgba(255,255,255,.22));border-radius:12px;padding:8px 12px;height:190px;overflow:auto;font-variant-numeric:tabular-nums}',
      '.chess-moves table{border-collapse:collapse;width:100%}',
      '.chess-moves td{padding:2px 6px}.chess-moves td:first-child{opacity:.6;width:38px}',
      '.chess-moves tr.cur td{background:rgba(127,180,255,.18);border-radius:4px}',
      '.chess-controls,.snake-controls,.mine-controls{display:flex;gap:8px;flex-wrap:wrap;align-items:center}',
      '.chess-root .btn,.snake-root .btn,.mine-root .btn{cursor:pointer}',
      '.chess-seg{display:inline-flex;border:1px solid var(--glass-border,rgba(255,255,255,.3));border-radius:10px;overflow:hidden}',
      '.chess-seg button{border:0;background:transparent;color:inherit;padding:7px 12px;min-height:42px;cursor:pointer;font:inherit;font-weight:600}',
      '.chess-seg button.on{background:var(--accent,#4da3ff);color:var(--on-accent,#fff)}',
      '.chess-promo{position:absolute;inset:0;background:rgba(10,14,20,.55);display:flex;align-items:center;justify-content:center;z-index:5;border-radius:14px}',
      '.chess-promo-box{background:var(--glass,rgba(30,38,48,.92));border:1px solid var(--glass-border,rgba(255,255,255,.3));border-radius:14px;padding:16px;text-align:center;box-shadow:0 16px 40px rgba(0,0,0,.45)}',
      '.chess-promo-box h3{margin:0 0 10px;font-size:15px}',
      '.chess-promo-row{display:flex;gap:8px}',
      '.chess-promo-row button{width:64px;height:72px;font-size:42px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:0;border-radius:12px;border:1px solid var(--glass-border,rgba(255,255,255,.3));background:linear-gradient(145deg,#f2ddba,#d9b982);cursor:pointer;line-height:1}',
      '.chess-promo-row button small{font-size:11px;font-weight:700;letter-spacing:.04em}',
      '.chess-promo-hint{opacity:.7;font-size:12px;margin-top:8px}',
      '.chess-promo-row button:hover{outline:3px solid var(--accent,#4da3ff)}',
      '.chess-thinking{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--sun,#ffd166);margin-right:7px;animation:chess-pulse 1s ease-in-out infinite}',
      '.chess-diff{display:inline-flex;border:1px solid var(--glass-border,rgba(255,255,255,.3));border-radius:10px;overflow:hidden}',
      '.chess-diff button{border:0;background:transparent;color:inherit;padding:7px 10px;min-height:42px;cursor:pointer;font:inherit;font-weight:600}',
      '.chess-diff button.on{background:var(--accent,#4da3ff);color:var(--on-accent,#fff)}',
      '.chess-diff-label{font-size:11px;text-transform:uppercase;letter-spacing:.08em;opacity:.65;margin-right:2px}',
      '.chess-evalwrap{display:flex;flex-direction:column;gap:4px}',
      '.chess-evallabel{display:flex;justify-content:space-between;font-size:12px;font-weight:700;font-variant-numeric:tabular-nums}',
      '.chess-evallabel .who{opacity:.65;font-weight:600;text-transform:uppercase;letter-spacing:.07em;font-size:11px}',
      '.chess-evalbar{position:relative;height:14px;border-radius:7px;background:#26221e;box-shadow:inset 0 0 0 1px rgba(255,255,255,.25);overflow:hidden}',
      '.chess-evalfill{position:absolute;left:0;top:0;bottom:0;background:linear-gradient(180deg,#ffffff,#e8e2d4);transition:width .45s ease}',
      '.chess-evalmid{position:absolute;left:50%;top:0;bottom:0;width:2px;margin-left:-1px;background:rgba(230,80,60,.85)}',
      '@keyframes chess-pulse{0%,100%{opacity:.25;transform:scale(.8)}50%{opacity:1;transform:scale(1.15)}}',
      '@media (max-width:560px){.chess-root,.snake-root,.mine-root{padding:8px}.chess-frame{padding:6px;border-radius:10px}.chess-layout{gap:10px}.chess-side{min-width:0;max-width:none;flex-basis:100%}.chess-moves{height:120px}.chess-promo-row button{width:60px;height:68px}.mine-board{padding:4px;gap:1px;width:calc(100% + 16px);max-width:none}.snake-controls{justify-content:center}}',
      /* snake */
      '.snake-wrap{display:flex;flex-direction:column;align-items:center;gap:12px}',
      '.snake-hud{display:flex;gap:18px;flex-wrap:wrap;justify-content:center;font-size:16px;font-weight:700;font-variant-numeric:tabular-nums}',
      '.snake-hud span{opacity:.75;font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.07em;margin-right:5px}',
      '.snake-stage{position:relative;width:min(400px,100%);touch-action:none;-webkit-touch-callout:none;user-select:none;-webkit-user-select:none}',
      '.snake-overlay{touch-action:none}',
      '.snake-queued{position:absolute;right:10px;top:10px;background:rgba(8,20,14,.72);color:#b8f4c0;font-weight:800;font-size:20px;width:38px;height:38px;border-radius:50%;display:none;align-items:center;justify-content:center;pointer-events:none}',
      '.snake-canvas{display:block;width:100%;aspect-ratio:1;border-radius:14px;background:linear-gradient(160deg,rgba(16,42,34,.92),rgba(10,26,32,.94));box-shadow:0 14px 34px rgba(0,0,0,.38),inset 0 0 0 1px var(--glass-border,rgba(255,255,255,.22));touch-action:none}',
      '.snake-overlay{position:absolute;inset:0;display:flex;flex-direction:column;gap:10px;align-items:center;justify-content:center;background:rgba(8,14,18,.55);border-radius:14px;text-align:center;padding:16px;color:#f2f7f4}',
      '.snake-overlay h2{margin:0;font-size:26px}.snake-overlay p{margin:0;opacity:.85}',
      '.snake-dpad{display:grid;grid-template-columns:repeat(3,58px);grid-template-rows:repeat(3,58px);gap:6px;justify-content:center}',
      '.snake-dpad button{font-size:24px;min-width:58px;min-height:58px;touch-action:none;-webkit-touch-callout:none;user-select:none;-webkit-user-select:none;border-radius:14px;border:1px solid var(--glass-border,rgba(255,255,255,.3));background:var(--glass,rgba(255,255,255,.12));color:inherit;cursor:pointer}',
      '.snake-dpad button:active{background:var(--accent,#4da3ff);color:#fff}',
      '.snake-root select,.mine-root select{font:inherit;color:inherit;background:var(--glass,rgba(255,255,255,.12));border:1px solid var(--glass-border,rgba(255,255,255,.3));border-radius:9px;padding:7px 9px}',
      '.snake-hint{opacity:.7;font-size:12.5px;text-align:center}',
      '.snake-banner{position:absolute;top:14px;left:50%;transform:translateX(-50%);background:rgba(10,24,18,.85);color:#b8f4c0;font-weight:800;font-size:18px;padding:6px 16px;border-radius:999px;pointer-events:none;box-shadow:0 6px 18px rgba(0,0,0,.4);white-space:nowrap}',
      '.snake-walls.on{background:var(--accent,#4da3ff)!important;color:#fff!important}',
      /* minesweeper */
      '.mine-wrap{display:flex;flex-direction:column;align-items:center;gap:12px;container-type:inline-size;width:100%}',
      '.mine-board.flagmode{outline:3px solid var(--accent,#4da3ff);outline-offset:2px}',
      '.mine-flagbtn{min-height:42px}',
      '@keyframes mine-pop{0%{transform:scale(.4);opacity:0}60%{transform:scale(1.25)}100%{transform:scale(1);opacity:1}}',
      '.mine-cell.endpop{animation:mine-pop .45s ease-out both}',
      '.mine-cell.pressing{filter:brightness(1.35);transform:scale(.93)}',
      '.mine-cell.wrongflag{background:#f3b8b8!important}',
      '.mine-hud{display:flex;gap:16px;align-items:center;flex-wrap:wrap;justify-content:center}',
      '.mine-counter{background:#101418;color:#ff5347;font:700 26px/1 ui-monospace,Menlo,monospace;padding:7px 10px;border-radius:8px;min-width:74px;text-align:center;letter-spacing:2px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.14)}',
      '.mine-face{width:52px;height:52px;font-size:30px;border-radius:50%;border:1px solid var(--glass-border,rgba(255,255,255,.35));background:linear-gradient(145deg,#ffe9a8,#f5c95c);cursor:pointer;line-height:1;box-shadow:0 4px 12px rgba(0,0,0,.3)}',
      '.mine-face:active{transform:scale(.94)}',
      '.mine-board{display:grid;gap:2px;padding:8px;border-radius:12px;background:rgba(20,28,36,.55);box-shadow:0 14px 34px rgba(0,0,0,.35),inset 0 0 0 1px var(--glass-border,rgba(255,255,255,.2));max-width:96vw;overflow:auto}',
      '.mine-cell{border:0;padding:0;aspect-ratio:1;display:flex;align-items:center;justify-content:center;font-weight:800;cursor:pointer;border-radius:4px;user-select:none;-webkit-user-select:none;touch-action:manipulation;-webkit-touch-callout:none;line-height:1;transition:transform .08s ease,filter .08s ease}',
      '.mine-cell.covered{background:linear-gradient(145deg,#9db8c9,#6f8fa8);box-shadow:inset 0 2px 0 rgba(255,255,255,.55),inset 0 -2px 0 rgba(0,0,0,.28)}',
      '.mine-cell.covered:hover{filter:brightness(1.12)}',
      '.mine-cell.open{background:rgba(232,238,242,.92);box-shadow:inset 0 0 0 1px rgba(0,0,0,.08);cursor:default}',
      '.mine-cell.boom{background:#e5484d!important}',
      '.mine-cell:focus-visible{outline:3px solid var(--accent,#4da3ff);outline-offset:-2px;z-index:1}',
      '.mine-n1{color:#2456c8}.mine-n2{color:#1d7a33}.mine-n3{color:#d92d20}.mine-n4{color:#1b2a8f}',
      '.mine-n5{color:#8f1d1d}.mine-n6{color:#0e7c86}.mine-n7{color:#222}.mine-n8{color:#666}',
      '.mine-status{font-size:16px;font-weight:700;min-height:24px;text-align:center}',
      '.mine-flagbtn.on{background:var(--accent,#4da3ff)!important;color:#fff!important}',
      '.mine-best{font-size:13px;font-weight:700;opacity:.85;font-variant-numeric:tabular-nums}',
      '.mine-chordhint{font-size:13px;min-height:19px;text-align:center;color:var(--sun,#ffd166);font-weight:600}',
      '.mine-cell.hintflash{outline:3px solid var(--sun,#ffd166);outline-offset:-3px;z-index:1}'
    ].join('\n');
    document.head.appendChild(s);
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function btn(cls, label, aria) {
    var b = el('button', cls || 'btn', label);
    b.type = 'button';
    if (aria) b.setAttribute('aria-label', aria);
    return b;
  }
  /* Move/UI sounds. Call sites pass frequencies in Hz (523, 880, …), NOT
     MIDI note numbers — the old helper named the parameter `midi`, which
     invited a "fix" to {midi: 523} (an inaudible ~10^15 Hz). It also never
     called audio.ensure(), so a context created outside a user gesture
     stayed suspended and notes scheduled on it were silently swallowed
     (e.g. the AI's reply move, played from a setTimeout). ensure() here
     creates/resumes the context; the human move that precedes any AI
     reply is a gesture, so by then it can actually run. */
  /* Sounds are deferred one macrotask: the first audio.ensure() (creating
     the AudioContext) can block the main thread for hundreds of ms, and it
     used to run synchronously inside tap/swipe handlers — that WAS input
     lag (measured ~650ms in Chromium on Snake's first swipe). A 0ms defer
     is still inside the transient user-activation window, so the context
     is allowed to start, but steering/moves register first. */
  function defer(fn) { setTimeout(fn, 0); }
  /* Pay AudioContext creation on idle when a game opens (it may start
     suspended — that's fine, the first real sound resumes it cheaply),
     so the first swipe/tap never eats the creation cost. */
  function warmAudio(ctx) {
    try {
      if (!ctx || !ctx.audio || !ctx.audio.ensure) return;
      var run = function () { try { ctx.audio.ensure(); } catch (e) {} };
      if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 1500 });
      else setTimeout(run, 400);
    } catch (e) { /* audio optional */ }
  }
  function sound(ctx, freqHz, dur) {
    defer(function () {
      try {
        if (!ctx || !ctx.audio || !ctx.audio.note) return;
        if (ctx.audio.ensure) ctx.audio.ensure();
        ctx.audio.note({ freq: freqHz, dur: dur || 0.12, gain: 0.18, type: 'triangle' });
      } catch (e) { /* audio optional */ }
    });
  }
  /* Short multi-note cue: [[freqHz, offsetSec, durSec], …] */
  function soundSeq(ctx, notes) {
    defer(function () {
      try {
        if (!ctx || !ctx.audio || !ctx.audio.note) return;
        if (ctx.audio.ensure) ctx.audio.ensure();
        var t0 = ctx.audio.now ? ctx.audio.now() : 0;
        notes.forEach(function (n) {
          ctx.audio.note({ freq: n[0], time: t0 + (n[1] || 0), dur: n[2] || 0.12, gain: 0.18, type: 'triangle' });
        });
      } catch (e) { /* audio optional */ }
    });
  }
  function settingGet(ctx, key, fallback) {
    try {
      var v = ctx && ctx.settings && ctx.settings.get(key, fallback);
      return v == null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function settingSet(ctx, key, value) {
    try { if (ctx && ctx.settings) ctx.settings.set(key, value); } catch (e) { /* persistence optional */ }
  }

  /* ================= CHESS ENGINE ================= */
  var GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
  var VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
  /* Piece-square tables, white perspective, a8..h1 order. */
  var PST = {
    p: [0,0,0,0,0,0,0,0, 50,50,50,50,50,50,50,50, 10,10,20,30,30,20,10,10, 5,5,10,25,25,10,5,5, 0,0,0,20,20,0,0,0, 5,-5,-10,0,0,-10,-5,5, 5,10,10,-20,-20,10,10,5, 0,0,0,0,0,0,0,0],
    n: [-50,-40,-30,-30,-30,-30,-40,-50, -40,-20,0,0,0,0,-20,-40, -30,0,10,15,15,10,0,-30, -30,5,15,20,20,15,5,-30, -30,0,15,20,20,15,0,-30, -30,5,10,15,15,10,5,-30, -40,-20,0,5,5,0,-20,-40, -50,-40,-30,-30,-30,-30,-40,-50],
    b: [-20,-10,-10,-10,-10,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,10,10,5,0,-10, -10,5,5,10,10,5,5,-10, -10,0,10,10,10,10,0,-10, -10,10,10,10,10,10,10,-10, -10,5,0,0,0,0,5,-10, -20,-10,-10,-10,-10,-10,-10,-20],
    r: [0,0,0,0,0,0,0,0, 5,10,10,10,10,10,10,5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, -5,0,0,0,0,0,0,-5, 0,0,0,5,5,0,0,0],
    q: [-20,-10,-10,-5,-5,-10,-10,-20, -10,0,0,0,0,0,0,-10, -10,0,5,5,5,5,0,-10, -5,0,5,5,5,5,0,-5, 0,0,5,5,5,5,0,-5, -10,5,5,5,5,5,0,-10, -10,0,5,0,0,0,0,-10, -20,-10,-10,-5,-5,-10,-10,-20],
    k: [-30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -30,-40,-40,-50,-50,-40,-40,-30, -20,-30,-30,-40,-40,-30,-30,-20, -10,-20,-20,-20,-20,-20,-20,-10, 20,20,0,0,0,0,20,20, 20,30,10,0,0,10,30,20]
  };
  /* Square index: 0=a8 … 63=h1. file=i%8, rankFromTop=(i/8)|0 (0=rank8). */
  function sqName(i) { return 'abcdefgh'[i % 8] + (8 - ((i / 8) | 0)); }
  function colorOf(p) { return p === p.toUpperCase() ? 'w' : 'b'; }
  function opp(c) { return c === 'w' ? 'b' : 'w'; }

  function initialState() {
    var back = 'rnbqkbnr', board = new Array(64).fill(null), i;
    for (i = 0; i < 8; i++) {
      board[i] = back[i]; board[8 + i] = 'p';
      board[48 + i] = 'P'; board[56 + i] = back[i].toUpperCase();
    }
    return { board: board, turn: 'w', castling: { K: true, Q: true, k: true, q: true }, ep: -1, half: 0, full: 1 };
  }
  function cloneState(s) {
    return { board: s.board.slice(), turn: s.turn, castling: { K: s.castling.K, Q: s.castling.Q, k: s.castling.k, q: s.castling.q }, ep: s.ep, half: s.half, full: s.full };
  }
  function kingSq(board, c) { var t = c === 'w' ? 'K' : 'k'; for (var i = 0; i < 64; i++) if (board[i] === t) return i; return -1; }

  function isAttacked(board, sq, by) {
    var f = sq % 8, r = (sq / 8) | 0, i, df, dr, nf, nr, p;
    /* pawns: a white pawn attacks upward (decreasing r), so attacker sits at r+1 */
    var pr = by === 'w' ? r + 1 : r - 1;
    if (pr >= 0 && pr < 8) for (i = -1; i <= 1; i += 2) {
      nf = f + i; if (nf < 0 || nf > 7) continue;
      p = board[pr * 8 + nf]; if (p && p.toLowerCase() === 'p' && colorOf(p) === by) return true;
    }
    var kn = [[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]];
    for (i = 0; i < 8; i++) {
      nf = f + kn[i][0]; nr = r + kn[i][1];
      if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
      p = board[nr * 8 + nf]; if (p && p.toLowerCase() === 'n' && colorOf(p) === by) return true;
    }
    for (df = -1; df <= 1; df++) for (dr = -1; dr <= 1; dr++) {
      if (!df && !dr) continue;
      nf = f + df; nr = r + dr;
      if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
      p = board[nr * 8 + nf]; if (p && p.toLowerCase() === 'k' && colorOf(p) === by) return true;
    }
    var dirs = [[1,0,'rq'],[-1,0,'rq'],[0,1,'rq'],[0,-1,'rq'],[1,1,'bq'],[1,-1,'bq'],[-1,1,'bq'],[-1,-1,'bq']];
    for (i = 0; i < 8; i++) {
      nf = f; nr = r;
      for (;;) {
        nf += dirs[i][0]; nr += dirs[i][1];
        if (nf < 0 || nf > 7 || nr < 0 || nr > 7) break;
        p = board[nr * 8 + nf];
        if (p) {
          if (colorOf(p) === by && dirs[i][2].indexOf(p.toLowerCase()) >= 0) return true;
          break;
        }
      }
    }
    return false;
  }
  function inCheck(state, c) { return isAttacked(state.board, kingSq(state.board, c || state.turn), opp(c || state.turn)); }

  function pseudoMoves(state) {
    var board = state.board, turn = state.turn, moves = [], i;
    function add(from, to, extra) {
      var m = { from: from, to: to, piece: board[from], captured: board[to] || null, promo: null, castle: null, epCap: false, dbl: false };
      if (extra) for (var k in extra) m[k] = extra[k];
      moves.push(m);
    }
    for (i = 0; i < 64; i++) {
      var p = board[i]; if (!p || colorOf(p) !== turn) continue;
      var t = p.toLowerCase(), f = i % 8, r = (i / 8) | 0, df, dr, nf, nr, to, q;
      if (t === 'p') {
        var dir = turn === 'w' ? -1 : 1, startR = turn === 'w' ? 6 : 1, promoR = turn === 'w' ? 0 : 7;
        nr = r + dir; to = nr * 8 + f;
        if (nr >= 0 && nr < 8 && !board[to]) {
          if (nr === promoR) ['q','r','b','n'].forEach(function (pr) { add(i, to, { promo: pr }); });
          else {
            add(i, to);
            if (r === startR) { var to2 = (r + 2 * dir) * 8 + f; if (!board[to2]) add(i, to2, { dbl: true }); }
          }
        }
        for (df = -1; df <= 1; df += 2) {
          nf = f + df; nr = r + dir;
          if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
          to = nr * 8 + nf; q = board[to];
          if (q && colorOf(q) !== turn) {
            if (nr === promoR) ['q','r','b','n'].forEach(function (pr) { add(i, to, { promo: pr }); });
            else add(i, to);
          } else if (!q && to === state.ep) {
            add(i, to, { epCap: true, captured: turn === 'w' ? 'p' : 'P' });
          }
        }
      } else if (t === 'n' || t === 'k') {
        var steps = t === 'n' ? [[1,2],[2,1],[-1,2],[-2,1],[1,-2],[2,-1],[-1,-2],[-2,-1]]
                              : [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
        for (var s = 0; s < steps.length; s++) {
          nf = f + steps[s][0]; nr = r + steps[s][1];
          if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
          to = nr * 8 + nf; q = board[to];
          if (!q || colorOf(q) !== turn) add(i, to);
        }
        if (t === 'k') {
          var home = turn === 'w' ? 60 : 4, enemy = opp(turn);
          if (i === home && !isAttacked(board, home, enemy)) {
            var ks = turn === 'w' ? 'K' : 'k', qs = turn === 'w' ? 'Q' : 'q';
            if (state.castling[ks] && board[home + 3] === (turn === 'w' ? 'R' : 'r') &&
                !board[home + 1] && !board[home + 2] &&
                !isAttacked(board, home + 1, enemy) && !isAttacked(board, home + 2, enemy))
              add(i, home + 2, { castle: 'K' });
            if (state.castling[qs] && board[home - 4] === (turn === 'w' ? 'R' : 'r') &&
                !board[home - 1] && !board[home - 2] && !board[home - 3] &&
                !isAttacked(board, home - 1, enemy) && !isAttacked(board, home - 2, enemy))
              add(i, home - 2, { castle: 'Q' });
          }
        }
      } else {
        var slide = t === 'b' ? [[1,1],[1,-1],[-1,1],[-1,-1]]
                  : t === 'r' ? [[1,0],[-1,0],[0,1],[0,-1]]
                  : [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
        for (var d = 0; d < slide.length; d++) {
          nf = f; nr = r;
          for (;;) {
            nf += slide[d][0]; nr += slide[d][1];
            if (nf < 0 || nf > 7 || nr < 0 || nr > 7) break;
            to = nr * 8 + nf; q = board[to];
            if (!q) add(i, to);
            else { if (colorOf(q) !== turn) add(i, to); break; }
          }
        }
      }
    }
    return moves;
  }

  function applyMove(state, m) {
    var s = cloneState(state), b = s.board, turn = state.turn;
    b[m.from] = null;
    if (m.epCap) b[m.to + (turn === 'w' ? 8 : -8)] = null;
    b[m.to] = m.promo ? (turn === 'w' ? m.promo.toUpperCase() : m.promo) : m.piece;
    if (m.castle === 'K') { b[m.from + 1] = b[m.from + 3]; b[m.from + 3] = null; }
    if (m.castle === 'Q') { b[m.from - 1] = b[m.from - 4]; b[m.from - 4] = null; }
    if (m.piece === 'K') { s.castling.K = false; s.castling.Q = false; }
    if (m.piece === 'k') { s.castling.k = false; s.castling.q = false; }
    /* rook moved from / captured on its home square kills that right */
    [[63,'K'],[56,'Q'],[7,'k'],[0,'q']].forEach(function (pair) {
      if (m.from === pair[0] || m.to === pair[0]) s.castling[pair[1]] = false;
    });
    s.ep = m.dbl ? (m.from + m.to) / 2 : -1;
    s.half = (m.piece.toLowerCase() === 'p' || m.captured) ? 0 : state.half + 1;
    if (turn === 'b') s.full = state.full + 1;
    s.turn = opp(turn);
    return s;
  }

  function legalMoves(state) {
    return pseudoMoves(state).filter(function (m) {
      var next = applyMove(state, m);
      return !isAttacked(next.board, kingSq(next.board, state.turn), opp(state.turn));
    });
  }

  function insufficientMaterial(board) {
    var minors = [];
    for (var i = 0; i < 64; i++) {
      var p = board[i]; if (!p) continue;
      var t = p.toLowerCase();
      if (t === 'p' || t === 'r' || t === 'q') return false;
      if (t === 'b' || t === 'n') minors.push({ t: t, c: colorOf(p), sqColor: ((i % 8) + ((i / 8) | 0)) % 2 });
    }
    if (minors.length <= 1) return true;
    /* K+B vs K+B, bishops on same colour: dead draw */
    return minors.length === 2 && minors[0].t === 'b' && minors[1].t === 'b' &&
           minors[0].c !== minors[1].c && minors[0].sqColor === minors[1].sqColor;
  }
  function positionKey(s) {
    return s.board.map(function (p) { return p || '.'; }).join('') + s.turn +
      (s.castling.K ? 'K' : '') + (s.castling.Q ? 'Q' : '') + (s.castling.k ? 'k' : '') + (s.castling.q ? 'q' : '') + s.ep;
  }
  /* status: {over, result:'1-0'|'0-1'|'1/2-1/2'|null, reason, check, legal} */
  function gameStatus(state, repeatCount) {
    var legal = legalMoves(state), check = inCheck(state);
    if (!legal.length) {
      if (check) return { over: true, result: state.turn === 'w' ? '0-1' : '1-0', reason: 'checkmate', check: true, legal: legal };
      return { over: true, result: '1/2-1/2', reason: 'stalemate', check: false, legal: legal };
    }
    if (state.half >= 100) return { over: true, result: '1/2-1/2', reason: 'fifty-move rule', check: check, legal: legal };
    if (insufficientMaterial(state.board)) return { over: true, result: '1/2-1/2', reason: 'insufficient material', check: check, legal: legal };
    if (repeatCount >= 3) return { over: true, result: '1/2-1/2', reason: 'threefold repetition', check: check, legal: legal };
    return { over: false, result: null, reason: null, check: check, legal: legal };
  }

  function toSAN(state, m, legal) {
    if (m.castle) var base = m.castle === 'K' ? 'O-O' : 'O-O-O';
    else {
      var t = m.piece.toLowerCase();
      if (t === 'p') {
        base = (m.captured ? 'abcdefgh'[m.from % 8] + 'x' : '') + sqName(m.to) + (m.promo ? '=' + m.promo.toUpperCase() : '');
      } else {
        var others = legal.filter(function (x) { return x.to === m.to && x.from !== m.from && x.piece === m.piece; });
        var dis = '';
        if (others.length) {
          var sameFile = others.some(function (x) { return x.from % 8 === m.from % 8; });
          var sameRank = others.some(function (x) { return ((x.from / 8) | 0) === ((m.from / 8) | 0); });
          if (!sameFile) dis = 'abcdefgh'[m.from % 8];
          else if (!sameRank) dis = String(8 - ((m.from / 8) | 0));
          else dis = sqName(m.from);
        }
        base = t.toUpperCase() + dis + (m.captured ? 'x' : '') + sqName(m.to);
      }
    }
    var next = applyMove(state, m);
    if (inCheck(next)) base += legalMoves(next).length ? '+' : '#';
    return base;
  }

  function evaluate(state) { /* centipawns, White perspective */
    var score = 0;
    for (var i = 0; i < 64; i++) {
      var p = state.board[i]; if (!p) continue;
      var t = p.toLowerCase();
      var pstIdx = colorOf(p) === 'w' ? i : (7 - ((i / 8) | 0)) * 8 + (i % 8);
      var v = VAL[t] + PST[t][pstIdx];
      score += colorOf(p) === 'w' ? v : -v;
    }
    return score;
  }
  function orderMoves(moves) {
    moves.forEach(function (m) {
      m._ord = (m.captured ? 10 * VAL[m.captured.toLowerCase()] - VAL[m.piece.toLowerCase()] / 10 : 0) + (m.promo ? 900 : 0);
    });
    moves.sort(function (a, b) { return b._ord - a._ord; });
    return moves;
  }
  function negamax(state, depth, alpha, beta, ply) {
    if (state.half >= 100 || insufficientMaterial(state.board)) return 0;
    var legal = legalMoves(state);
    if (!legal.length) return inCheck(state) ? -100000 + ply : 0;
    if (depth === 0) return (state.turn === 'w' ? 1 : -1) * evaluate(state);
    orderMoves(legal);
    var best = -Infinity;
    for (var i = 0; i < legal.length; i++) {
      var sc = -negamax(applyMove(state, legal[i]), depth - 1, -beta, -alpha, ply + 1);
      if (sc > best) best = sc;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }
  function bestMove(state, depth) {
    var legal = orderMoves(legalMoves(state));
    if (!legal.length) return null;
    var best = null, bestScore = -Infinity, alpha = -Infinity;
    for (var i = 0; i < legal.length; i++) {
      var sc = -negamax(applyMove(state, legal[i]), depth - 1, -Infinity, -alpha, 1) + Math.random() * 6;
      if (sc > bestScore) { bestScore = sc; best = legal[i]; }
      if (sc > alpha) alpha = sc;
    }
    return best;
  }
  /* exposed for logic tests */
  Sol.ChessEngine = { initialState: initialState, legalMoves: legalMoves, applyMove: applyMove,
    gameStatus: gameStatus, toSAN: toSAN, bestMove: bestMove, inCheck: inCheck, evaluate: evaluate };

  /* ================= CHESS APP ================= */
  function createChess(ctx) {
    injectStyle(); warmAudio(ctx);
    var root = el('div', 'chess-root');
    var layout = el('div', 'chess-layout');
    var boardWrap = el('div', 'chess-boardwrap');
    var frame = el('div', 'chess-frame');
    var boardEl = el('div', 'chess-board');
    boardEl.setAttribute('role', 'grid');
    boardEl.setAttribute('aria-label', 'Chess board');
    frame.appendChild(boardEl);
    boardWrap.appendChild(frame);

    var side = el('div', 'chess-side');
    var statusEl = el('div', 'chess-status');
    statusEl.setAttribute('aria-live', 'polite');
    var subEl = el('div', 'chess-sub');
    var capTopLabel = el('div', 'chess-caplabel', 'Captured by Black');
    var capTop = el('div', 'chess-captured');
    var capBotLabel = el('div', 'chess-caplabel', 'Captured by White');
    var capBot = el('div', 'chess-captured');
    var movesEl = el('div', 'chess-moves');
    movesEl.setAttribute('aria-label', 'Move list');

    var seg = el('div', 'chess-seg');
    seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Game mode');
    var segAI = btn('', 'Vs AI', 'Play against the computer as White');
    var seg2P = btn('', '2 Players', 'Two players on this device');
    seg.appendChild(segAI); seg.appendChild(seg2P);
    /* AI difficulty = search depth 1/2/3 */
    var DIFFS = [
      { depth: 1, label: 'Easy', aria: 'Easy difficulty, AI search depth 1' },
      { depth: 2, label: 'Medium', aria: 'Medium difficulty, AI search depth 2' },
      { depth: 3, label: 'Hard', aria: 'Hard difficulty, AI search depth 3' }
    ];
    var diffRow = el('div', 'chess-controls');
    diffRow.appendChild(el('span', 'chess-diff-label', 'AI level'));
    var diffSeg = el('div', 'chess-diff');
    diffSeg.setAttribute('role', 'group'); diffSeg.setAttribute('aria-label', 'AI difficulty');
    var diffBtns = DIFFS.map(function (d) {
      var b = btn('', d.label, d.aria);
      b.dataset.depth = d.depth;
      b.addEventListener('click', function () { setDepth(d.depth); });
      diffSeg.appendChild(b);
      return b;
    });
    diffRow.appendChild(diffSeg);
    /* analysis eval bar (depth-2 search, cached per position) */
    var evalWrap = el('div', 'chess-evalwrap');
    var evalLabel = el('div', 'chess-evallabel');
    var evalWho = el('span', 'who', 'Eval');
    var evalScore = el('span', '', '0.0');
    evalLabel.appendChild(evalWho); evalLabel.appendChild(evalScore);
    var evalBar = el('div', 'chess-evalbar');
    evalBar.setAttribute('role', 'meter');
    evalBar.setAttribute('aria-label', 'Position evaluation, White share');
    evalBar.setAttribute('aria-valuemin', '0');
    evalBar.setAttribute('aria-valuemax', '100');
    var evalFill = el('div', 'chess-evalfill');
    evalBar.appendChild(evalFill);
    evalBar.appendChild(el('div', 'chess-evalmid'));
    evalWrap.appendChild(evalLabel); evalWrap.appendChild(evalBar);
    var controls = el('div', 'chess-controls');
    var newBtn = btn('btn btn-primary', 'New game');
    var undoBtn = btn('btn', 'Undo');
    var flipBtn = btn('btn', 'Flip board');
    var pgnBtn = btn('btn', 'Copy PGN', 'Copy the game score in PGN format');
    var resignBtn = btn('btn', 'Resign', 'Resign this game');
    var drawBtn = btn('btn', 'Offer draw', 'Offer a draw');
    controls.appendChild(newBtn); controls.appendChild(undoBtn); controls.appendChild(flipBtn);
    controls.appendChild(pgnBtn); controls.appendChild(drawBtn); controls.appendChild(resignBtn);
    side.appendChild(statusEl); side.appendChild(subEl); side.appendChild(seg);
    side.appendChild(diffRow); side.appendChild(evalWrap);
    side.appendChild(capTopLabel); side.appendChild(capTop);
    side.appendChild(movesEl);
    side.appendChild(capBotLabel); side.appendChild(capBot);
    side.appendChild(controls);
    layout.appendChild(boardWrap); layout.appendChild(side);
    root.appendChild(layout);

    var state, states, sans, selected, legal, lastMove, orientation = 'w',
        mode = 'ai', thinking = false, over = false, aiToken = 0, aiTimer = null,
        suppressClick = false, dragFrom = -1, copyTimer = null, manualEnd = null, ghost = null,
        depth = [1, 2, 3].indexOf(settingGet(ctx, 'chess.depth', 3)) >= 0
          ? settingGet(ctx, 'chess.depth', 3) : 3,
        evalCache = { key: null, cp: 0 };

    function setDepth(d) {
      if (d === depth) { render(); return; }
      depth = d;
      settingSet(ctx, 'chess.depth', d);
      sound(ctx, 440 + d * 110, 0.07);
      /* if the AI is mid-think, restart its search at the new depth */
      if (thinking && mode === 'ai' && !over && state.turn === 'b') {
        aiToken++; if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
        thinking = false; scheduleAI();
      } else render();
    }
    /* Depth-2 analysis score in centipawns, White perspective.
       Cached by position so selection re-renders don't re-search. */
    function analysisCp(st) {
      if (st.over && st.reason === 'checkmate') return st.result === '1-0' ? 100000 : -100000;
      if (st.over) return 0;
      var key = positionKey(state);
      if (evalCache.key === key) return evalCache.cp;
      var cp = (state.turn === 'w' ? 1 : -1) * negamax(state, 2, -Infinity, Infinity, 0);
      evalCache = { key: key, cp: cp };
      return cp;
    }
    function renderEval(st) {
      if (manualEnd) {
        var share0 = manualEnd.result === '1-0' ? 100 : manualEnd.result === '0-1' ? 0 : 50;
        evalFill.style.width = share0 + '%';
        evalScore.textContent = manualEnd.text;
        evalBar.setAttribute('aria-valuenow', String(share0));
        evalBar.setAttribute('aria-valuetext', manualEnd.text);
        return;
      }
      var cp = analysisCp(st);
      var mate = Math.abs(cp) > 90000;
      /* standard sigmoid: centipawns -> White win share */
      var share = mate ? (cp > 0 ? 100 : 0)
        : 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
      evalFill.style.width = share.toFixed(1) + '%';
      evalBar.setAttribute('aria-valuenow', String(Math.round(share)));
      var text;
      if (mate) {
        var mateIn = Math.max(1, Math.ceil((100000 - Math.abs(cp)) / 2));
        text = (cp > 0 ? 'White mates in ' : 'Black mates in ') + mateIn;
        if (st.over) text = cp > 0 ? 'White wins' : 'Black wins';
      } else if (Math.abs(cp) < 15) text = 'Even · 0.0';
      else text = (cp > 0 ? 'White +' : 'Black +') + (Math.abs(cp) / 100).toFixed(1);
      evalScore.textContent = text;
      evalBar.setAttribute('aria-valuetext', text);
    }
    function buildPGN() {
      var st = gameStatus(state, repeatCount());
      var result = manualEnd ? manualEnd.result : st.over ? st.result : '*';
      var d = new Date();
      var date = d.getFullYear() + '.' + ('0' + (d.getMonth() + 1)).slice(-2) + '.' + ('0' + d.getDate()).slice(-2);
      var diffLabel = DIFFS.filter(function (x) { return x.depth === depth; })[0].label;
      var headers = [
        '[Event "SolsticeOS Chess"]',
        '[Site "SolsticeOS"]',
        '[Date "' + date + '"]',
        '[White "' + (mode === 'ai' ? 'You' : 'Player 1') + '"]',
        '[Black "' + (mode === 'ai' ? 'SolsticeOS AI (' + diffLabel + ', depth ' + depth + ')' : 'Player 2') + '"]',
        '[Result "' + result + '"]'
      ];
      var parts = [];
      for (var i = 0; i < sans.length; i += 2)
        parts.push((i / 2 + 1) + '. ' + sans[i] + (sans[i + 1] ? ' ' + sans[i + 1] : ''));
      parts.push(result);
      /* wrap movetext at ~78 cols like real PGN exports */
      var lines = [], cur = '';
      parts.join(' ').split(' ').forEach(function (w) {
        if (cur && cur.length + 1 + w.length > 78) { lines.push(cur); cur = w; }
        else cur = cur ? cur + ' ' + w : w;
      });
      if (cur) lines.push(cur);
      return headers.join('\n') + '\n\n' + lines.join('\n') + '\n';
    }
    function copyPGN() {
      var pgn = buildPGN();
      function done(ok) {
        pgnBtn.textContent = ok ? 'Copied!' : 'Copy failed';
        if (copyTimer) clearTimeout(copyTimer);
        copyTimer = setTimeout(function () { pgnBtn.textContent = 'Copy PGN'; copyTimer = null; }, 1600);
        if (ok) soundSeq(ctx, [[659, 0, 0.09], [880, 0.09, 0.12]]);
        else if (ctx.notify) ctx.notify('Chess', 'Clipboard unavailable — PGN not copied.');
      }
      function fallback() {
        try {
          var ta = el('textarea');
          ta.value = pgn;
          ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          var ok = document.execCommand && document.execCommand('copy');
          ta.remove();
          done(!!ok);
        } catch (e) { done(false); }
      }
      try {
        if (navigator.clipboard && navigator.clipboard.writeText)
          navigator.clipboard.writeText(pgn).then(function () { done(true); }, fallback);
        else fallback();
      } catch (e) { fallback(); }
    }
    pgnBtn.addEventListener('click', copyPGN);

    function repeatCount() {
      var key = positionKey(state), n = 0;
      states.forEach(function (s) { if (positionKey(s) === key) n++; });
      return n;
    }
    function reset() {
      aiToken++; if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
      state = initialState(); states = [state]; sans = [];
      selected = -1; lastMove = null; thinking = false; over = false; manualEnd = null; removeGhost();
      legal = legalMoves(state);
      removePromo(); render();
    }
    function capturedLists() {
      var byWhite = [], byBlack = [];
      /* replay captures from state diffs is fragile with promotion; track via sans history states */
      for (var i = 1; i < states.length; i++) {
        var prev = states[i - 1].board, cur = states[i].board;
        var mover = states[i - 1].turn;
        var prevCount = {}, curCount = {};
        prev.forEach(function (p) { if (p) prevCount[p] = (prevCount[p] || 0) + 1; });
        cur.forEach(function (p) { if (p) curCount[p] = (curCount[p] || 0) + 1; });
        Object.keys(prevCount).forEach(function (p) {
          var lost = prevCount[p] - (curCount[p] || 0);
          /* promotion: mover's pawn "lost" is not a capture */
          if (lost > 0 && colorOf(p) !== mover)
            for (var j = 0; j < lost; j++) (mover === 'w' ? byWhite : byBlack).push(p.toLowerCase());
        });
      }
      var sortFn = function (a, b) { return VAL[b] - VAL[a]; };
      byWhite.sort(sortFn); byBlack.sort(sortFn);
      return { byWhite: byWhite, byBlack: byBlack };
    }
    function renderCaptured() {
      var caps = capturedLists();
      var matW = caps.byWhite.reduce(function (s, t) { return s + VAL[t]; }, 0);
      var matB = caps.byBlack.reduce(function (s, t) { return s + VAL[t]; }, 0);
      var diff = Math.round((matW - matB) / 100);
      function fill(elm, list, cls, showDiff) {
        elm.textContent = '';
        list.forEach(function (t) { var sp = el('span', cls, GLYPH[t]); elm.appendChild(sp); });
        if (showDiff) elm.appendChild(el('span', 'chess-matdiff', '+' + Math.abs(diff)));
        if (!list.length && !showDiff) { var dash = el('span', '', '—'); dash.style.opacity = '.4'; elm.appendChild(dash); }
      }
      /* top tray = the side at the top of the board, whichever way it's flipped */
      var topIsBlack = orientation === 'w';
      capTopLabel.textContent = topIsBlack ? 'Captured by Black' : 'Captured by White';
      capBotLabel.textContent = topIsBlack ? 'Captured by White' : 'Captured by Black';
      fill(capTop, topIsBlack ? caps.byBlack : caps.byWhite, topIsBlack ? 'cap-w' : 'cap-b',
           topIsBlack ? diff < 0 : diff > 0);
      fill(capBot, topIsBlack ? caps.byWhite : caps.byBlack, topIsBlack ? 'cap-b' : 'cap-w',
           topIsBlack ? diff > 0 : diff < 0);
    }
    function renderMoves() {
      movesEl.textContent = '';
      if (!sans.length) { movesEl.appendChild(el('div', '', 'No moves yet. White to play.')).style.opacity = '.65'; return; }
      var table = el('table'), tbody = el('tbody');
      for (var i = 0; i < sans.length; i += 2) {
        var tr = el('tr', i + 2 >= sans.length ? 'cur' : '');
        tr.appendChild(el('td', '', (i / 2 + 1) + '.'));
        tr.appendChild(el('td', '', sans[i]));
        tr.appendChild(el('td', '', sans[i + 1] || ''));
        tbody.appendChild(tr);
      }
      table.appendChild(tbody); movesEl.appendChild(table);
      movesEl.scrollTop = movesEl.scrollHeight;
    }
    function statusText(st) {
      if (manualEnd) return manualEnd.text + ' ' + manualEnd.result;
      if (st.over) {
        if (st.reason === 'checkmate') return 'Checkmate — ' + (st.result === '1-0' ? 'White' : 'Black') + ' wins ' + st.result;
        return 'Draw — ' + st.reason + ' ' + st.result;
      }
      var who = state.turn === 'w' ? 'White' : 'Black';
      return who + ' to move' + (st.check ? ' — check!' : '');
    }
    function render() {
      var st = gameStatus(state, repeatCount());
      legal = st.legal; over = st.over || !!manualEnd;
      boardWrap.classList.toggle('thinking', thinking);
      boardEl.setAttribute('aria-busy', String(thinking));
      statusEl.textContent = '';
      if (thinking) statusEl.appendChild(el('span', 'chess-thinking'));
      statusEl.appendChild(document.createTextNode(thinking ? 'AI is thinking…' : statusText(st)));
      var diffLabel = DIFFS.filter(function (x) { return x.depth === depth; })[0].label;
      subEl.textContent = mode === 'ai'
        ? 'You play White · AI plays Black (' + diffLabel + ', depth ' + depth + ')'
        : 'Two players, same device';
      segAI.className = mode === 'ai' ? 'on' : '';
      seg2P.className = mode === '2p' ? 'on' : '';
      segAI.setAttribute('aria-pressed', String(mode === 'ai'));
      seg2P.setAttribute('aria-pressed', String(mode === '2p'));
      diffBtns.forEach(function (b) {
        var on = +b.dataset.depth === depth;
        b.className = on ? 'on' : '';
        b.setAttribute('aria-pressed', String(on));
      });
      diffRow.style.opacity = mode === 'ai' ? '' : '.45';
      undoBtn.disabled = !sans.length;
      resignBtn.disabled = over || !sans.length;
      drawBtn.disabled = over;
      renderEval(st);

      boardEl.textContent = '';
      var targets = {};
      if (selected >= 0) legal.forEach(function (m) { if (m.from === selected) targets[m.to] = m; });
      var checkSq = st.check ? kingSq(state.board, state.turn) : -1;
      var order = [];
      for (var r = 0; r < 8; r++) for (var f = 0; f < 8; f++)
        order.push(orientation === 'w' ? r * 8 + f : (7 - r) * 8 + (7 - f));
      order.forEach(function (i, pos) {
        var p = state.board[i];
        var light = (((i % 8) + ((i / 8) | 0)) % 2) === 0;
        var sq = btn('chess-sq ' + (light ? 'light' : 'dark'));
        sq.dataset.sq = i;
        sq.setAttribute('aria-label', sqName(i) + (p ? ' ' + (colorOf(p) === 'w' ? 'white ' : 'black ') +
          ({ k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' })[p.toLowerCase()] : ' empty'));
        if (lastMove && (lastMove.from === i || lastMove.to === i)) sq.classList.add('last');
        if (i === checkSq) sq.classList.add('check');
        if (i === selected) sq.classList.add('sel');
        if (pos % 8 === 0) sq.appendChild(el('span', 'chess-coord rank', String(8 - ((i / 8) | 0))));
        if (pos >= 56) sq.appendChild(el('span', 'chess-coord file', 'abcdefgh'[i % 8]));
        if (targets[i]) sq.appendChild(el('span', targets[i].captured ? 'chess-ring' : 'chess-dot'));
        if (p) sq.appendChild(el('span', 'chess-piece ' + colorOf(p), GLYPH[p.toLowerCase()]));
        sq.addEventListener('click', function () { onSquare(i); });
        boardEl.appendChild(sq);
      });
      renderCaptured(); renderMoves();
    }

    function removePromo() {
      var old = boardWrap.querySelector('.chess-promo');
      if (old) old.remove();
    }
    function showPromo(moves) {
      removePromo();
      var overlay = el('div', 'chess-promo');
      var box = el('div', 'chess-promo-box');
      box.appendChild(el('h3', '', 'Promote to'));
      var row = el('div', 'chess-promo-row');
      var names = { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' };
      moves.forEach(function (m) {
        var b = btn('', '', 'Promote to ' + names[m.promo] + ' (key ' + m.promo.toUpperCase() + ')');
        b.appendChild(el('span', '', GLYPH[m.promo]));
        var lab = el('small', '', names[m.promo]);
        lab.style.color = '#3a2a18'; lab.style.textShadow = 'none';
        b.appendChild(lab);
        b.style.color = state.turn === 'w' ? '#fdfdf8' : '#17130f';
        b.style.textShadow = state.turn === 'w' ? '0 1px 2px rgba(0,0,0,.65)' : 'none';
        b.addEventListener('click', function () { removePromo(); doMove(m); });
        row.appendChild(b);
      });
      box.appendChild(el('div', 'chess-promo-hint', 'Tap a piece, or press Q / R / B / N · Esc cancels'));
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-label', 'Choose promotion piece');
      overlay.addEventListener('keydown', function (e) {
        var k = e.key.toLowerCase();
        if (k === 'escape') { removePromo(); selected = -1; render(); return; }
        var m = moves.filter(function (x) { return x.promo === k; })[0];
        if (m) { removePromo(); doMove(m); }
      });
      var cancel = btn('btn btn-ghost', 'Cancel');
      cancel.style.marginTop = '10px';
      cancel.addEventListener('click', function () { removePromo(); selected = -1; render(); });
      box.appendChild(row); box.appendChild(cancel);
      overlay.appendChild(box);
      boardWrap.appendChild(overlay);
      var first = row.querySelector('button'); if (first) first.focus();
    }

    function humanTurn() { return !over && !thinking && (mode === '2p' || state.turn === 'w'); }
    function onSquare(i) {
      if (suppressClick) { suppressClick = false; return; }
      if (!humanTurn()) return;
      if (selected >= 0) {
        var opts = legal.filter(function (m) { return m.from === selected && m.to === i; });
        if (opts.length > 1) { showPromo(opts); return; }
        if (opts.length === 1) { doMove(opts[0]); return; }
      }
      var p = state.board[i];
      selected = (p && colorOf(p) === state.turn && selected !== i) ? i : -1;
      render();
    }
    function removeGhost() { if (ghost) { ghost.remove(); ghost = null; } }
    /* drag: press on own piece, release on a legal target. Board has
       touch-action:none so the window/page can't scroll-steal the drag;
       a ghost piece follows the finger so the drag reads clearly. */
    boardEl.addEventListener('pointerdown', function (e) {
      /* capture on the board (which persists): selecting re-renders and
         destroys the pressed square, and without capture the matching
         pointerup can be lost with it — a dropped drag-release */
      try { boardEl.setPointerCapture(e.pointerId); } catch (err) {}
      var sq = e.target.closest ? e.target.closest('.chess-sq') : null;
      dragFrom = sq ? +sq.dataset.sq : -1;
      if (dragFrom >= 0 && humanTurn()) {
        var p = state.board[dragFrom];
        if (p && colorOf(p) === state.turn && selected !== dragFrom) {
          selected = dragFrom; render();
          removeGhost();
          ghost = el('span', 'chess-piece chess-ghost ' + colorOf(p), GLYPH[p.toLowerCase()]);
          var sqEl = boardEl.querySelector('[data-sq="' + dragFrom + '"]');
          ghost.style.fontSize = sqEl ? getComputedStyle(sqEl).fontSize : '40px';
          ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px';
          document.body.appendChild(ghost);
          /* the click that follows this press would deselect; swallow it */
          suppressClick = true;
          setTimeout(function () { suppressClick = false; }, 350);
        }
      }
    });
    boardEl.addEventListener('pointermove', function (e) {
      if (ghost) { ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px'; }
    });
    boardEl.addEventListener('pointercancel', function () { dragFrom = -1; removeGhost(); });
    /* keyboard play: arrows move square focus (orientation-aware), Enter/Space selects/moves */
    boardEl.addEventListener('keydown', function (e) {
      var dirs = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
      if (!dirs[e.key]) return;
      var cur = document.activeElement;
      if (!cur || !cur.dataset || cur.dataset.sq == null) return;
      e.preventDefault();
      var i = +cur.dataset.sq, f = i % 8, r = (i / 8) | 0, sgn = orientation === 'w' ? 1 : -1;
      f = Math.max(0, Math.min(7, f + dirs[e.key][1] * sgn));
      r = Math.max(0, Math.min(7, r + dirs[e.key][0] * sgn));
      var next = boardEl.querySelector('[data-sq="' + (r * 8 + f) + '"]');
      if (next) next.focus();
    });
    boardEl.addEventListener('pointerup', function (e) {
      removeGhost();
      if (dragFrom < 0 || !humanTurn()) { dragFrom = -1; return; }
      var t = document.elementFromPoint(e.clientX, e.clientY);
      var sq = t && t.closest ? t.closest('.chess-sq') : null;
      var to = sq ? +sq.dataset.sq : -1;
      var from = dragFrom; dragFrom = -1;
      if (to >= 0 && to !== from) {
        var opts = legal.filter(function (m) { return m.from === from && m.to === to; });
        if (opts.length) {
          suppressClick = true;
          setTimeout(function () { suppressClick = false; }, 350);
          if (opts.length > 1) showPromo(opts); else doMove(opts[0]);
        }
      }
    });

    function animateMove(m) {
      try {
        if (settingGet(ctx, 'reduceMotion', false)) return;
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        var toEl = boardEl.querySelector('[data-sq="' + m.to + '"] .chess-piece');
        var fromEl = boardEl.querySelector('[data-sq="' + m.from + '"]');
        var destEl = boardEl.querySelector('[data-sq="' + m.to + '"]');
        if (!toEl || !fromEl || !destEl || !toEl.animate) return;
        var a = fromEl.getBoundingClientRect(), b = destEl.getBoundingClientRect();
        toEl.animate([
          { transform: 'translate(' + (a.left - b.left) + 'px,' + (a.top - b.top) + 'px) scale(1.12)' },
          { transform: 'translate(0,0) scale(1)' }
        ], { duration: 230, easing: 'cubic-bezier(.2,.8,.3,1)' });
      } catch (e) { /* animation is decoration */ }
    }
    function endManually(result, text) {
      manualEnd = { result: result, text: text };
      aiToken++; if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
      thinking = false; selected = -1; removePromo(); removeGhost();
      render();
      if (ctx.notify) ctx.notify('Chess', text + ' ' + result);
    }
    function confirmDlg(opts) {
      if (window.Sol && Sol.UI && Sol.UI.confirm) return Sol.UI.confirm(opts);
      return Promise.resolve(true);
    }
    resignBtn.addEventListener('click', function () {
      if (over || !sans.length) return;
      var loser = mode === 'ai' ? 'You' : (state.turn === 'w' ? 'White' : 'Black');
      confirmDlg({ title: 'Resign?', body: loser + ' resign' + (mode === 'ai' ? '' : 's') +
        '. The game ends immediately (Undo can take it back).', okLabel: 'Resign', danger: true })
        .then(function (yes) {
          if (!yes || over) return;
          var whiteLoses = mode === 'ai' ? true : state.turn === 'w';
          soundSeq(ctx, [[392, 0, 0.16], [311, 0.15, 0.16], [196, 0.3, 0.4]]);
          endManually(whiteLoses ? '0-1' : '1-0',
            mode === 'ai' ? 'You resigned — Black wins' : (whiteLoses ? 'White resigned — Black wins' : 'Black resigned — White wins'));
        });
    });
    drawBtn.addEventListener('click', function () {
      if (over) return;
      if (mode === '2p') {
        confirmDlg({ title: 'Draw offer', body: (state.turn === 'w' ? 'White' : 'Black') +
          ' offers a draw. Does the other player accept?', okLabel: 'Accept draw' })
          .then(function (yes) { if (yes && !over) endManually('1/2-1/2', 'Draw agreed'); });
        return;
      }
      /* AI accepts unless it is clearly winning (eval is White-perspective;
         AI is Black, so a strongly negative score means it plays on) */
      var cp = analysisCp(gameStatus(state, repeatCount()));
      if (cp > -90) {
        soundSeq(ctx, [[440, 0, 0.14], [659, 0.13, 0.22]]);
        endManually('1/2-1/2', 'Draw — AI accepted your offer');
      } else {
        subEl.textContent = 'AI declines the draw — it likes its position. Play on.';
        sound(ctx, 330, 0.1);
        if (ctx.notify) ctx.notify('Chess', 'AI declined your draw offer.');
      }
    });
    function doMove(m) {
      var san = toSAN(state, m, legal);
      state = applyMove(state, m);
      states.push(state); sans.push(san);
      lastMove = m; selected = -1;
      var st = gameStatus(state, repeatCount());
      /* distinct cues: mate/draw sting, check ping, capture thock,
         castle two-step, promotion rise, plain move click */
      if (st.over && st.reason === 'checkmate')
        soundSeq(ctx, [[523, 0, 0.14], [659, 0.13, 0.14], [784, 0.26, 0.3]]);
      else if (st.over) soundSeq(ctx, [[440, 0, 0.16], [440, 0.2, 0.24]]);
      else if (st.check) soundSeq(ctx, [[988, 0, 0.1], [988, 0.13, 0.16]]);
      else if (m.captured) soundSeq(ctx, [[196, 0, 0.08], [330, 0.05, 0.12]]);
      else if (m.castle) soundSeq(ctx, [[392, 0, 0.09], [523, 0.1, 0.13]]);
      else if (m.promo) soundSeq(ctx, [[523, 0, 0.09], [659, 0.09, 0.09], [784, 0.18, 0.16]]);
      else sound(ctx, 523, 0.1);
      render();
      animateMove(m);
      if (st.over) {
        if (ctx.notify) ctx.notify('Chess', statusText(st));
        return;
      }
      if (mode === 'ai' && state.turn === 'b') scheduleAI();
    }
    function scheduleAI() {
      thinking = true; render();
      var token = ++aiToken;
      /* defer so the thinking indicator paints; depth<=3 search is fast (<~300ms typical) */
      aiTimer = setTimeout(function () {
        if (token !== aiToken) return;
        var m = bestMove(state, depth);
        thinking = false;
        if (m && token === aiToken) doMove(m); else render();
      }, 60);
    }

    newBtn.addEventListener('click', function () { reset(); sound(ctx, 659); });
    flipBtn.addEventListener('click', function () { orientation = opp(orientation); render(); });
    undoBtn.addEventListener('click', function () {
      if (!sans.length) return;
      aiToken++; if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
      thinking = false; removePromo(); manualEnd = null;
      var n = (mode === 'ai' && sans.length >= 2) ? 2 : 1;
      /* if AI hasn't replied yet (thinking), one ply is enough */
      if (mode === 'ai' && state.turn === 'b') n = 1;
      for (var i = 0; i < n && sans.length; i++) { sans.pop(); states.pop(); }
      state = states[states.length - 1];
      lastMove = null; selected = -1;
      render();
    });
    segAI.addEventListener('click', function () {
      if (mode === 'ai') return;
      mode = 'ai'; render();
      if (!over && state.turn === 'b') scheduleAI();
    });
    seg2P.addEventListener('click', function () {
      if (mode === '2p') return;
      mode = '2p'; aiToken++; thinking = false;
      if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
      render();
    });

    reset();
    return {
      el: root,
      onClose: function () {
        aiToken++; removeGhost();
        if (aiTimer) clearTimeout(aiTimer);
        if (copyTimer) clearTimeout(copyTimer);
      }
    };
  }

  /* ================= SNAKE ================= */
  function createSnake(ctx) {
    injectStyle(); warmAudio(ctx);
    var GRID = 20, CELL = 22, SIZE = GRID * CELL;
    var root = el('div', 'snake-root');
    root.tabIndex = 0;
    root.setAttribute('aria-label', 'Snake game. Use arrow keys or WASD to steer.');
    var wrap = el('div', 'snake-wrap');
    var hud = el('div', 'snake-hud');
    var scoreEl = el('div'); var highEl = el('div'); var lenEl = el('div'); var lvlEl = el('div');
    hud.appendChild(scoreEl); hud.appendChild(lvlEl); hud.appendChild(highEl); hud.appendChild(lenEl);
    var stage = el('div', 'snake-stage');
    var canvas = el('canvas', 'snake-canvas');
    canvas.width = SIZE; canvas.height = SIZE;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Snake playfield');
    var overlay = el('div', 'snake-overlay');
    var banner = el('div', 'snake-banner');
    banner.style.display = 'none';
    banner.setAttribute('aria-live', 'polite');
    var queuedEl = el('div', 'snake-queued');
    queuedEl.setAttribute('aria-hidden', 'true');
    stage.appendChild(canvas); stage.appendChild(banner); stage.appendChild(queuedEl); stage.appendChild(overlay);
    var controls = el('div', 'snake-controls');
    var startBtn = btn('btn btn-primary', 'Start');
    var pauseBtn = btn('btn', 'Pause');
    var wallsBtn = btn('btn snake-walls', 'Walls: On', 'Toggle walls. On: hitting a wall ends the game. Off: the snake wraps around.');
    wallsBtn.setAttribute('aria-pressed', 'true');
    var levelSel = el('select');
    levelSel.setAttribute('aria-label', 'Starting level and speed');
    [['Level 1 · Slow', 190], ['Level 2 · Normal', 135], ['Level 3 · Fast', 95], ['Level 4 · Turbo', 65]].forEach(function (lv, i) {
      var o = el('option', '', lv[0]); o.value = lv[1]; o.dataset.level = i + 1;
      if (i === 1) o.selected = true;
      levelSel.appendChild(o);
    });
    var levelLabel = el('label', '', 'Start ');
    levelLabel.appendChild(levelSel);
    controls.appendChild(startBtn); controls.appendChild(pauseBtn);
    controls.appendChild(wallsBtn); controls.appendChild(levelLabel);
    var dpad = el('div', 'snake-dpad');
    dpad.setAttribute('aria-label', 'Direction pad');
    var padSpec = [null, ['▲', 0, -1, 'Up'], null, ['◀', -1, 0, 'Left'], ['●', 0, 0, 'Pause or resume'], ['▶', 1, 0, 'Right'], null, ['▼', 0, 1, 'Down'], null];
    padSpec.forEach(function (spec) {
      if (!spec) { dpad.appendChild(el('span')); return; }
      var b = btn('', spec[0], spec[3]);
      var act = function () {
        if (spec[1] === 0 && spec[2] === 0) togglePause(); else setDir(spec[1], spec[2]);
        try { root.focus({ preventScroll: true }); } catch (e) { root.focus(); }
      };
      var actedAt = 0;
      b.addEventListener('pointerdown', function (e) {
        e.preventDefault(); actedAt = Date.now(); act();
      });
      b.addEventListener('click', function () {
        if (Date.now() - actedAt < 500) return; /* already handled on pointerdown */
        act();
      });
      dpad.appendChild(b);
    });
    var hint = el('div', 'snake-hint', 'Swipe on the board (chain swipes to queue turns) · arrow keys / WASD · Space pauses · 5 apples = next level');
    wrap.appendChild(hud); wrap.appendChild(stage); wrap.appendChild(controls);
    wrap.appendChild(dpad); wrap.appendChild(hint);
    root.appendChild(wrap);

    var g = canvas.getContext('2d');
    /* HiDPI backing store: crisp on phones, draw() still uses SIZE coords */
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = SIZE * dpr; canvas.height = SIZE * dpr;
    var snake, dir, queue, food, score, apples = 0, high = 0, phase = 'ready',
        timer = null, baseMs = 135, startLevel = 2,
        walls = settingGet(ctx, 'snake.walls', true) !== false,
        bannerTimer = null, focusTimer = null, nextAt = 0, bgCanvas = null;
    var savedHigh = settingGet(ctx, 'snake.high', 0);
    if (typeof savedHigh === 'number') high = savedHigh;
    /* every 5 apples = +1 level (and a speed step) on top of start level */
    function level() { return startLevel + Math.floor(apples / 5); }

    function saveHigh() {
      if (score > high) {
        high = score;
        settingSet(ctx, 'snake.high', high);
      }
    }
    function showBanner(text) {
      banner.textContent = text;
      banner.style.display = 'block';
      if (bannerTimer) clearTimeout(bannerTimer);
      bannerTimer = setTimeout(function () { banner.style.display = 'none'; bannerTimer = null; }, 1400);
    }
    function renderWallsBtn() {
      wallsBtn.textContent = walls ? 'Walls: On' : 'Walls: Off (wrap)';
      wallsBtn.classList.toggle('on', walls);
      wallsBtn.setAttribute('aria-pressed', String(walls));
    }
    function placeFood() {
      for (;;) {
        var f = { x: (Math.random() * GRID) | 0, y: (Math.random() * GRID) | 0 };
        if (!snake.some(function (s) { return s.x === f.x && s.y === f.y; })) { food = f; return; }
      }
    }
    function reset() {
      snake = [{ x: 9, y: 10 }, { x: 8, y: 10 }, { x: 7, y: 10 }];
      dir = { x: 1, y: 0 }; queue = []; score = 0; apples = 0;
      banner.style.display = 'none';
      placeFood(); draw(); hudUpdate();
    }
    var hudVals = null;
    function hudUpdate() {
      if (!hudVals) {
        hudVals = {};
        [['score', scoreEl, 'Score'], ['lvl', lvlEl, 'Level'],
         ['high', highEl, 'Best'], ['len', lenEl, 'Length']].forEach(function (spec) {
          spec[1].appendChild(el('span', '', spec[2]));
          hudVals[spec[0]] = el('b', '', '0');
          spec[1].appendChild(hudVals[spec[0]]);
        });
      }
      hudVals.score.textContent = String(score);
      hudVals.lvl.textContent = String(level());
      hudVals.high.textContent = String(Math.max(high, score));
      hudVals.len.textContent = String(snake ? snake.length : 3);
      if (snake && snake[0]) {
        var dn = dir.x === 1 ? 'right' : dir.x === -1 ? 'left' : dir.y === 1 ? 'down' : 'up';
        canvas.setAttribute('aria-label', 'Snake playfield. Head at column ' + (snake[0].x + 1) +
          ', row ' + (snake[0].y + 1) + ', moving ' + dn + '. Score ' + score + '.');
        var headKey = snake[0].x + ',' + snake[0].y;
        if (canvas.dataset.head !== headKey) canvas.dataset.head = headKey;
        if (canvas.dataset.dir !== dn) canvas.dataset.dir = dn;
      }
      pauseBtn.textContent = phase === 'paused' ? 'Resume' : 'Pause';
      startBtn.textContent = phase === 'running' || phase === 'paused' ? 'Restart' : 'Start';
      renderWallsBtn();
    }
    function showOverlay(title, body, btnLabel, handler) {
      overlay.textContent = '';
      overlay.appendChild(el('h2', '', title));
      if (body) overlay.appendChild(el('p', '', body));
      var b = btn('btn btn-primary', btnLabel);
      b.addEventListener('click', function () { (handler || start)(); try { root.focus({ preventScroll: true }); } catch (e) { root.focus(); } });
      overlay.appendChild(b);
      overlay.style.display = 'flex';
    }
    function hideOverlay() { overlay.style.display = 'none'; }
    function intervalMs() {
      /* start-level base, -14ms per level gained, plus a gentle per-apple ramp */
      return Math.max(45, baseMs - Math.floor(apples / 5) * 14 - apples * 1.2);
    }
    function loop() {
      stopTimer();
      nextAt = Date.now() + intervalMs();
      timer = setTimeout(tick, intervalMs());
    }
    function scheduleNext() {
      if (phase !== 'running') return;
      nextAt += intervalMs();
      var delay = nextAt - Date.now();
      if (delay < 0) { delay = 0; nextAt = Date.now(); } /* fell behind: resync, don't burst */
      timer = setTimeout(tick, delay);
    }
    function stopTimer() { if (timer) { clearTimeout(timer); timer = null; } }
    function start() {
      reset(); phase = 'running'; hideOverlay(); hudUpdate(); loop();
      sound(ctx, 659);
    }
    function autoPause() {
      if (phase !== 'running') return;
      phase = 'paused'; stopTimer();
      showOverlay('Paused', 'Score ' + score + ' — swipe, tap Resume, or press Space.', 'Resume', function () {
        phase = 'running'; hideOverlay(); hudUpdate(); loop();
      });
      hudUpdate();
    }
    function onBlur() { autoPause(); }
    function onVis() { if (document.hidden) autoPause(); }
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVis);
    function togglePause() {
      if (phase === 'running') {
        phase = 'paused'; stopTimer();
        showOverlay('Paused', 'Score ' + score, 'Resume', function () {
          phase = 'running'; hideOverlay(); hudUpdate(); loop();
        });
      } else if (phase === 'paused') {
        phase = 'running'; hideOverlay(); loop();
      }
      hudUpdate();
    }
    function gameOver() {
      phase = 'over'; stopTimer(); saveHigh(); draw(); hudUpdate();
      soundSeq(ctx, [[392, 0, 0.16], [311, 0.15, 0.16], [196, 0.3, 0.4]]);
      showOverlay('Game over', 'Score ' + score + ' · Level ' + level() + ' · Best ' + high, 'Play again');
      if (ctx.notify) ctx.notify('Snake', 'Game over — score ' + score + ', level ' + level());
    }
    function showQueued() {
      var q = queue.length ? queue[queue.length - 1] : null;
      if (!q || phase !== 'running') { queuedEl.style.display = 'none'; return; }
      queuedEl.textContent = q.x === 1 ? '▶' : q.x === -1 ? '◀' : q.y === 1 ? '▼' : '▲';
      queuedEl.style.display = 'flex';
    }
    function setDir(x, y) {
      if (phase === 'ready' || phase === 'over') { start(); }
      else if (phase === 'paused') { phase = 'running'; hideOverlay(); hudUpdate(); loop(); }
      if (phase !== 'running') return false;
      /* validate against the last QUEUED turn, not the current heading:
         up-then-left within one tick is legal, a 180 into yourself is not */
      var last = queue.length ? queue[queue.length - 1] : dir;
      if ((last.x === -x && last.y === -y) || (last.x === x && last.y === y)) return false;
      if (queue.length >= 3) return false;
      queue.push({ x: x, y: y });
      showQueued(); /* instant feedback; heading itself changes next tick */
      return true;
    }
    function tick() {
      if (queue.length) dir = queue.shift();
      var head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
      if (walls) {
        if (head.x < 0 || head.y < 0 || head.x >= GRID || head.y >= GRID) { gameOver(); return; }
      } else {
        head.x = (head.x + GRID) % GRID;
        head.y = (head.y + GRID) % GRID;
      }
      var eating = head.x === food.x && head.y === food.y;
      /* the tail cell vacates this tick unless growing — chasing your own
         tail into its old square is legal and must not kill you */
      var body = eating ? snake : snake.slice(0, -1);
      if (body.some(function (s) { return s.x === head.x && s.y === head.y; })) {
        gameOver(); return;
      }
      snake.unshift(head);
      if (eating) {
        var before = level();
        score += 10; apples++; saveHigh(); placeFood();
        if (level() > before) {
          showBanner('Level ' + level() + '!');
          soundSeq(ctx, [[659, 0, 0.09], [784, 0.09, 0.09], [1047, 0.18, 0.16]]);
        } else sound(ctx, 880, 0.08); /* faster interval applies from next schedule */
      } else {
        snake.pop();
      }
      draw(); hudUpdate(); showQueued(); scheduleNext();
    }
    function roundRect(x, y, w, h, r) {
      g.beginPath();
      g.moveTo(x + r, y);
      g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
      g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r);
      g.closePath();
    }
    function buildBg() {
      bgCanvas = document.createElement('canvas');
      bgCanvas.width = SIZE * dpr; bgCanvas.height = SIZE * dpr;
      var b = bgCanvas.getContext('2d');
      b.setTransform(dpr, 0, 0, dpr, 0, 0);
      var grad = b.createLinearGradient(0, 0, SIZE, SIZE);
      grad.addColorStop(0, 'rgba(46,120,90,.28)'); grad.addColorStop(1, 'rgba(24,70,110,.28)');
      b.fillStyle = grad; b.fillRect(0, 0, SIZE, SIZE);
      b.strokeStyle = 'rgba(255,255,255,.055)'; b.lineWidth = 1;
      for (var i = 1; i < GRID; i++) {
        b.beginPath(); b.moveTo(i * CELL, 0); b.lineTo(i * CELL, SIZE); b.stroke();
        b.beginPath(); b.moveTo(0, i * CELL); b.lineTo(SIZE, i * CELL); b.stroke();
      }
      /* boundary: solid frame = lethal walls, dashed = wrap-around */
      b.lineWidth = walls ? 6 : 2;
      b.strokeStyle = walls ? 'rgba(232,120,80,.9)' : 'rgba(140,220,255,.55)';
      if (!walls && b.setLineDash) b.setLineDash([8, 7]);
      b.strokeRect(walls ? 3 : 1, walls ? 3 : 1, SIZE - (walls ? 6 : 2), SIZE - (walls ? 6 : 2));
      if (b.setLineDash) b.setLineDash([]);
    }
    function draw() {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!bgCanvas) buildBg();
      g.clearRect(0, 0, SIZE, SIZE);
      g.drawImage(bgCanvas, 0, 0, SIZE, SIZE);
      /* food */
      var fx = food.x * CELL + CELL / 2, fy = food.y * CELL + CELL / 2;
      g.fillStyle = '#e5484d';
      g.beginPath(); g.arc(fx, fy + 1, CELL * 0.34, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(255,255,255,.75)';
      g.beginPath(); g.arc(fx - 3, fy - 3, 3, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#7a4a21'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(fx, fy - CELL * 0.3); g.quadraticCurveTo(fx + 2, fy - CELL * 0.5, fx + 5, fy - CELL * 0.52); g.stroke();
      g.fillStyle = '#3fae5a';
      g.beginPath(); g.ellipse(fx + 6, fy - CELL * 0.42, 5, 2.6, -0.5, 0, Math.PI * 2); g.fill();
      /* connected spine under the segments so turns read as one body */
      if (snake.length > 1) {
        g.strokeStyle = 'hsl(118,58%,44%)'; g.lineWidth = CELL * 0.72;
        g.lineJoin = 'round'; g.lineCap = 'round';
        g.beginPath();
        snake.forEach(function (seg, idx) {
          var cx = seg.x * CELL + CELL / 2, cy = seg.y * CELL + CELL / 2;
          /* skip the spine across a wrap jump */
          if (idx === 0 || Math.abs(seg.x - snake[idx - 1].x) + Math.abs(seg.y - snake[idx - 1].y) > 1) g.moveTo(cx, cy);
          else g.lineTo(cx, cy);
        });
        g.stroke();
      }
      /* snake, tail to head */
      for (var s = snake.length - 1; s >= 0; s--) {
        var seg = snake[s], t = snake.length <= 1 ? 0 : s / (snake.length - 1);
        var pad = 1.5 + t * 3.5;
        g.fillStyle = s === 0 ? '#8fe388' : 'hsl(' + (128 - t * 34) + ',62%,' + (52 - t * 16) + '%)';
        roundRect(seg.x * CELL + pad, seg.y * CELL + pad, CELL - pad * 2, CELL - pad * 2, 6);
        g.fill();
      }
      /* eyes on head, facing dir */
      var hx = snake[0].x * CELL + CELL / 2, hy = snake[0].y * CELL + CELL / 2;
      var ex = dir.x * 3.4, ey = dir.y * 3.4, px = dir.y * 4.4, py = dir.x * 4.4;
      [[hx + ex + px, hy + ey + py], [hx + ex - px, hy + ey - py]].forEach(function (eye) {
        g.fillStyle = '#fff'; g.beginPath(); g.arc(eye[0], eye[1], 3.4, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#14201a'; g.beginPath(); g.arc(eye[0] + dir.x * 1.4, eye[1] + dir.y * 1.4, 1.8, 0, Math.PI * 2); g.fill();
      });
      if (phase === 'over') { g.fillStyle = 'rgba(200,40,40,.18)'; g.fillRect(0, 0, SIZE, SIZE); }
    }

    startBtn.addEventListener('click', function () { start(); try { root.focus({ preventScroll: true }); } catch (e) { root.focus(); } });
    pauseBtn.addEventListener('click', function () { togglePause(); try { root.focus({ preventScroll: true }); } catch (e) { root.focus(); } });
    wallsBtn.addEventListener('click', function () {
      walls = !walls; bgCanvas = null;
      settingSet(ctx, 'snake.walls', walls);
      sound(ctx, walls ? 587 : 440, 0.07);
      draw(); hudUpdate();
      if (phase === 'ready')
        showOverlay('Snake', walls
          ? 'Eat the apples. Don’t bite yourself or the walls. Every 5 apples levels you up.'
          : 'Eat the apples. Walls wrap around — only biting yourself ends it. Every 5 apples levels you up.',
          'Start');
      try { root.focus({ preventScroll: true }); } catch (e) { root.focus(); }
    });
    levelSel.addEventListener('change', function () {
      baseMs = +levelSel.value;
      var opt = levelSel.options[levelSel.selectedIndex];
      startLevel = opt && opt.dataset.level ? +opt.dataset.level : 2;
      if (phase === 'running') loop();
      hudUpdate();
      try { root.focus({ preventScroll: true }); } catch (e) { root.focus(); }
    });
    root.addEventListener('keydown', function (e) {
      var k = e.key.toLowerCase();
      /* let focused buttons/selects handle Space/Enter natively (no double toggle) */
      if ((k === ' ' || k === 'enter') && e.target !== root &&
          (e.target.tagName === 'BUTTON' || e.target.tagName === 'SELECT')) return;
      var map = { arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1],
                  arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0] };
      if (map[k]) { e.preventDefault(); setDir(map[k][0], map[k][1]); }
      else if (k === ' ' || k === 'p') {
        e.preventDefault();
        if (phase === 'ready' || phase === 'over') start(); else togglePause();
      } else if (k === 'enter' && (phase === 'ready' || phase === 'over')) start();
    });
    /* Swipe steering — the fix for "doesn't move when swiping":
       direction registers on touchMOVE the moment an 18px threshold is
       crossed (not on touchend, which added a whole finger-lift of lag),
       the origin then resets to the current point so a chained second
       swipe (up then left, one finger stroke) queues immediately.
       Handlers live on the stage, not just the canvas, so the ready/
       paused overlay can't swallow the gesture; buttons are exempt so
       Start/Resume taps still click. touch-action:none (CSS) plus
       preventDefault here stop scroll / window-drag stealing the move. */
    var swipe = null; /* {id, x, y, fired} */
    function swipeMove(x, y) {
      if (!swipe) return;
      var dx = x - swipe.x, dy = y - swipe.y;
      var ax = Math.abs(dx), ay = Math.abs(dy), max = Math.max(ax, ay), min = Math.min(ax, ay);
      if (max < 18) return;
      if (min > max * 0.75 && max < 36) return; /* diagonal: wait for a clearer axis */
      if (ax > ay) setDir(dx > 0 ? 1 : -1, 0); else setDir(0, dy > 0 ? 1 : -1);
      swipe.x = x; swipe.y = y; swipe.fired = true;
    }
    function swipeStart(id, x, y) { swipe = { id: id, x: x, y: y, fired: false }; }
    function swipeEnd(x, y) {
      if (!swipe) return;
      /* a fast flick may deliver no touchmove past threshold: honour it */
      if (!swipe.fired) swipeMove(x, y);
      swipe = null;
    }
    function onBtn(e) { return e.target && e.target.closest && e.target.closest('button,select'); }
    stage.addEventListener('touchstart', function (e) {
      if (onBtn(e)) return;
      e.preventDefault();
      var t = e.changedTouches[0];
      swipeStart(t.identifier, t.clientX, t.clientY);
    }, { passive: false });
    stage.addEventListener('touchmove', function (e) {
      if (!swipe) return;
      e.preventDefault();
      for (var i = 0; i < e.changedTouches.length; i++) {
        var t = e.changedTouches[i];
        if (t.identifier === swipe.id) swipeMove(t.clientX, t.clientY);
      }
    }, { passive: false });
    ['touchend', 'touchcancel'].forEach(function (ev) {
      stage.addEventListener(ev, function (e) {
        if (!swipe) return;
        e.preventDefault();
        var t = e.changedTouches[0];
        if (t) swipeEnd(t.clientX, t.clientY); else swipe = null;
      }, { passive: false });
    });
    /* mouse/pen drag steers the same way (touch uses the handlers above) */
    stage.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'touch' || onBtn(e)) return;
      swipeStart(e.pointerId, e.clientX, e.clientY);
    });
    stage.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch' || !swipe || e.pointerId !== swipe.id) return;
      swipeMove(e.clientX, e.clientY);
    });
    ['pointerup', 'pointercancel'].forEach(function (ev) {
      stage.addEventListener(ev, function (e) {
        if (e.pointerType === 'touch' || !swipe || e.pointerId !== swipe.id) return;
        swipeEnd(e.clientX, e.clientY);
      });
    });
    canvas.addEventListener('click', function () { try { root.focus({ preventScroll: true }); } catch (e) { root.focus(); } });

    reset();
    showOverlay('Snake', walls
      ? 'Eat the apples. Don’t bite yourself or the walls. Every 5 apples levels you up.'
      : 'Eat the apples. Walls wrap around — only biting yourself ends it. Every 5 apples levels you up.',
      'Start');
    focusTimer = setTimeout(function () { try { root.focus({ preventScroll: true }); } catch (e) { try { root.focus({ preventScroll: true }); } catch (e) { root.focus(); } } }, 60);
    return {
      el: root,
      onMinimize: function () { autoPause(); },
      onClose: function () {
        stopTimer();
        window.removeEventListener('blur', onBlur);
        document.removeEventListener('visibilitychange', onVis);
        if (bannerTimer) clearTimeout(bannerTimer);
        if (focusTimer) clearTimeout(focusTimer);
      }
    };
  }

  /* ================= MINESWEEPER ================= */
  function createMinesweeper(ctx) {
    injectStyle(); warmAudio(ctx);
    var LEVELS = {
      beginner: { label: 'Beginner 9×9 · 10 mines', cols: 9, rows: 9, mines: 10, cell: 40 },
      intermediate: { label: 'Intermediate 16×16 · 40 mines', cols: 16, rows: 16, mines: 40, cell: 32 },
      expert: { label: 'Expert 30×16 · 99 mines', cols: 30, rows: 16, mines: 99, cell: 28 }
    };
    var root = el('div', 'mine-root');
    var wrap = el('div', 'mine-wrap');
    var controls = el('div', 'mine-controls');
    var levelSel = el('select');
    levelSel.setAttribute('aria-label', 'Difficulty');
    Object.keys(LEVELS).forEach(function (key) {
      var o = el('option', '', LEVELS[key].label); o.value = key;
      levelSel.appendChild(o);
    });
    var flagBtn = btn('btn mine-flagbtn', '🚩 Flag mode', 'Toggle flag mode for tap-to-flag');
    flagBtn.setAttribute('aria-pressed', 'false');
    var newBtn = btn('btn', 'New game');
    controls.appendChild(levelSel); controls.appendChild(flagBtn); controls.appendChild(newBtn);
    var hud = el('div', 'mine-hud');
    var mineCounter = el('div', 'mine-counter', '010');
    mineCounter.setAttribute('aria-label', 'Mines remaining');
    var faceBtn = btn('mine-face', '🙂', 'New game');
    var timerEl = el('div', 'mine-counter', '000');
    timerEl.setAttribute('aria-label', 'Elapsed seconds');
    hud.appendChild(mineCounter); hud.appendChild(faceBtn); hud.appendChild(timerEl);
    var statusEl = el('div', 'mine-status');
    statusEl.setAttribute('aria-live', 'polite');
    var bestEl = el('div', 'mine-best');
    var chordHintEl = el('div', 'mine-chordhint');
    chordHintEl.setAttribute('aria-live', 'polite');
    var boardEl = el('div', 'mine-board');
    boardEl.setAttribute('role', 'grid');
    boardEl.setAttribute('aria-label', 'Minesweeper board');
    var hint = el('div', 'snake-hint', 'Tap reveals · long-press or Flag mode flags · tap a number whose flags are all placed to chord-open the rest · first tap is always safe');
    wrap.appendChild(controls); wrap.appendChild(hud); wrap.appendChild(statusEl);
    wrap.appendChild(bestEl); wrap.appendChild(chordHintEl); /* above board: visible without scrolling */
    wrap.appendChild(boardEl); wrap.appendChild(hint);
    root.appendChild(wrap);

    var cfg, cells, started, over, won, revealed, flags, seconds, timer = null,
        flagMode = false, pressTimer = null, longPressed = false,
        startStamp = 0, hintCells = {}, hintTimer = null, endIdx = -1;

    /* best clear time per difficulty, persisted in OS settings */
    function bestKey() { return 'minesweeper.best.' + levelSel.value; }
    function bestTime() {
      var v = settingGet(ctx, bestKey(), null);
      return (typeof v === 'number' && v > 0) ? v : null;
    }
    function renderBest(extra) {
      var b = bestTime();
      var name = levelSel.value.charAt(0).toUpperCase() + levelSel.value.slice(1);
      bestEl.textContent = (b ? '🏆 Best (' + name + '): ' + b + 's' : '🏆 No best time yet (' + name + ') — clear it to set one')
        + (extra ? ' · ' + extra : '');
    }
    function flashHint(indices, message) {
      chordHintEl.textContent = message || '';
      hintCells = {};
      (indices || []).forEach(function (i) { hintCells[i] = true; });
      if (hintTimer) clearTimeout(hintTimer);
      if (indices && indices.length) {
        hintTimer = setTimeout(function () { hintCells = {}; hintTimer = null; render(); }, 1100);
        render();
      }
    }
    /* After a flag change, point out any number that is ready to chord. */
    function updateChordHint() {
      if (over || !started) { chordHintEl.textContent = ''; return; }
      for (var i = 0; i < cells.length; i++) {
        var cell = cells[i];
        if (!cell.open || cell.n === 0) continue;
        var around = neighbors(i);
        var flagCount = around.filter(function (j) { return cells[j].flag; }).length;
        var covered = around.filter(function (j) { return !cells[j].open && !cells[j].flag; });
        if (flagCount === cell.n && covered.length) {
          flashHint(covered, 'Chord ready: click the ' + cell.n + ' to open its ' +
            covered.length + ' remaining square' + (covered.length === 1 ? '' : 's') + '.');
          return;
        }
      }
      chordHintEl.textContent = '';
    }

    function neighbors(i) {
      var c = i % cfg.cols, r = (i / cfg.cols) | 0, out = [];
      for (var dr = -1; dr <= 1; dr++) for (var dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        var nc = c + dc, nr = r + dr;
        if (nc >= 0 && nc < cfg.cols && nr >= 0 && nr < cfg.rows) out.push(nr * cfg.cols + nc);
      }
      return out;
    }
    function pad3(n) { return ('00' + Math.max(0, Math.min(999, n))).slice(-3); }
    function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }
    function reset() {
      cfg = LEVELS[levelSel.value] || LEVELS.beginner;
      cells = [];
      for (var i = 0; i < cfg.cols * cfg.rows; i++)
        cells.push({ mine: false, open: false, flag: false, n: 0, boom: false, wrong: false });
      started = false; over = false; won = false; revealed = 0; flags = 0; seconds = 0; endIdx = -1;
      startStamp = 0; hintCells = {};
      if (hintTimer) { clearTimeout(hintTimer); hintTimer = null; }
      chordHintEl.textContent = '';
      stopTimer();
      faceBtn.textContent = '🙂';
      statusEl.textContent = 'Click any square — the first click is always safe.';
      renderBest();
      render();
    }
    function plantMines(safe) {
      var banned = {}; banned[safe] = true;
      neighbors(safe).forEach(function (i) { banned[i] = true; });
      var pool = cells.map(function (_, i) { return i; }).filter(function (i) { return !banned[i]; });
      for (var k = 0; k < cfg.mines; k++) {
        var j = k + ((Math.random() * (pool.length - k)) | 0);
        var tmp = pool[k]; pool[k] = pool[j]; pool[j] = tmp;
        cells[pool[k]].mine = true;
      }
      cells.forEach(function (cell, i) {
        cell.n = neighbors(i).filter(function (j) { return cells[j].mine; }).length;
      });
    }
    function render() {
      mineCounter.textContent = pad3(cfg.mines - flags);
      timerEl.textContent = pad3(seconds);
      boardEl.classList.toggle('flagmode', flagMode);
      var floorPx = cfg.cols > 16 ? 26 : 30;
      boardEl.style.gridTemplateColumns = 'repeat(' + cfg.cols + ', minmax(' + floorPx +
        'px, min(' + cfg.cell + 'px, calc((100cqw - 4px) / ' + cfg.cols + '))))';
      boardEl.textContent = '';
      cells.forEach(function (cell, i) {
        var b = btn('mine-cell');
        b.style.width = '100%';
        b.style.height = 'auto'; /* aspect-ratio keeps it square at any column width */
        b.style.minHeight = floorPx + 'px';
        b.style.fontSize = 'min(' + Math.round(cfg.cell * 0.55) + 'px, calc(52cqw / ' + cfg.cols + '))';
        var label = 'Row ' + (((i / cfg.cols) | 0) + 1) + ' column ' + ((i % cfg.cols) + 1);
        if (cell.open) {
          b.classList.add('open');
          if (cell.boom) b.classList.add('boom');
          if (cell.mine) { b.textContent = '💣'; label += ' mine'; }
          else if (cell.n > 0) { b.textContent = cell.n; b.classList.add('mine-n' + cell.n); label += ' ' + cell.n; }
          else label += ' empty';
        } else {
          b.classList.add('covered'); /* NOT 'hidden': os.css .hidden{display:none!important} */
          if (cell.flag) { b.textContent = cell.wrong ? '🚩✕' : '🚩'; label += cell.wrong ? ' wrong flag' : ' flagged'; }
          else if (over && cell.mine && !won) { b.textContent = '💣'; label += ' mine'; }
          else label += ' covered';
        }
        if (hintCells[i]) b.classList.add('hintflash');
        if (cell.wrong) b.classList.add('wrongflag');
        if (over && (cell.mine || cell.wrong)) {
          b.classList.add('endpop');
          var ec = endIdx >= 0 ? endIdx % cfg.cols : cfg.cols / 2;
          var er = endIdx >= 0 ? (endIdx / cfg.cols) | 0 : cfg.rows / 2;
          var dist = Math.abs((i % cfg.cols) - ec) + Math.abs(((i / cfg.cols) | 0) - er);
          b.style.animationDelay = Math.min(600, dist * 45) + 'ms';
        }
        b.setAttribute('aria-label', label);
        b.addEventListener('click', function () { onCell(i); });
        b.addEventListener('contextmenu', function (e) { e.preventDefault(); toggleFlag(i); });
        b.addEventListener('pointerdown', function (e) {
          if (e.pointerType === 'mouse') return;
          longPressed = false;
          var px = e.clientX, py = e.clientY;
          b.classList.add('pressing');
          pressTimer = setTimeout(function () {
            longPressed = true; b.classList.remove('pressing');
            if (navigator.vibrate) { try { navigator.vibrate(25); } catch (err) {} }
            toggleFlag(i);
          }, 380);
          b._pressMove = function (ev) {
            if (Math.abs(ev.clientX - px) + Math.abs(ev.clientY - py) > 14) {
              if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
              b.classList.remove('pressing');
            }
          };
          b.addEventListener('pointermove', b._pressMove);
        });
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
          b.addEventListener(ev, function () {
            if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
            b.classList.remove('pressing');
            if (b._pressMove) { b.removeEventListener('pointermove', b._pressMove); b._pressMove = null; }
          });
        });
        boardEl.appendChild(b);
      });
    }
    function toggleFlag(i) {
      if (over || cells[i].open) return;
      cells[i].flag = !cells[i].flag;
      flags += cells[i].flag ? 1 : -1;
      sound(ctx, cells[i].flag ? 740 : 587, 0.06);
      render();
      updateChordHint();
    }
    function reveal(i) { /* iterative flood fill */
      var stack = [i];
      while (stack.length) {
        var cur = stack.pop(), cell = cells[cur];
        if (cell.open || cell.flag) continue;
        cell.open = true; revealed++;
        if (cell.n === 0 && !cell.mine)
          neighbors(cur).forEach(function (j) { if (!cells[j].open) stack.push(j); });
      }
    }
    function endGame(win, boomIdx) {
      over = true; won = win; endIdx = boomIdx; stopTimer();
      chordHintEl.textContent = ''; hintCells = {};
      if (hintTimer) { clearTimeout(hintTimer); hintTimer = null; }
      if (win) {
        cells.forEach(function (cell) { if (cell.mine && !cell.flag) { cell.flag = true; flags++; } });
        /* real elapsed time (the 1s counter can still read 0 on a fast clear) */
        var elapsed = startStamp ? Math.max(1, Math.round((Date.now() - startStamp) / 1000)) : Math.max(1, seconds);
        seconds = elapsed;
        var prevBest = bestTime();
        var isBest = prevBest == null || elapsed < prevBest;
        if (isBest) settingSet(ctx, bestKey(), elapsed);
        faceBtn.textContent = '😎';
        statusEl.textContent = 'You win! Cleared in ' + elapsed + 's.' + (isBest ? ' New best time! 🏆' : '');
        renderBest(isBest ? 'just set!' : null);
        soundSeq(ctx, [[784, 0, 0.12], [988, 0.11, 0.12], [1319, 0.22, 0.3]]);
        if (ctx.notify) ctx.notify('Minesweeper', 'Cleared in ' + elapsed + ' seconds.' + (isBest ? ' New best time!' : ''));
      } else {
        cells[boomIdx].boom = true;
        cells.forEach(function (cell) { if (cell.flag && !cell.mine) cell.wrong = true; });
        faceBtn.textContent = '💀';
        statusEl.textContent = 'Boom — that was a mine. New game?';
        sound(ctx, 130, 0.45);
      }
      render();
    }
    function checkWin() {
      if (revealed === cfg.cols * cfg.rows - cfg.mines) endGame(true, -1);
    }
    function openCell(i) {
      var cell = cells[i];
      if (cell.flag || cell.open) return;
      if (!started) {
        started = true; startStamp = Date.now(); plantMines(i);
        statusEl.textContent = 'Good luck — ' + cfg.mines + ' mines hidden.';
        timer = setInterval(function () {
          seconds = Math.min(999, seconds + 1);
          timerEl.textContent = pad3(seconds);
        }, 1000);
      }
      if (cell.mine) { cell.open = true; endGame(false, i); return; }
      reveal(i);
      sound(ctx, 523, 0.05);
      render(); checkWin();
    }
    function chord(i) {
      var cell = cells[i];
      var around = neighbors(i);
      var flagCount = around.filter(function (j) { return cells[j].flag; }).length;
      var covered = around.filter(function (j) { return !cells[j].open && !cells[j].flag; });
      if (flagCount !== cell.n) {
        /* chord hint: say exactly what's missing and flash the squares */
        if (flagCount < cell.n) {
          var need = cell.n - flagCount;
          flashHint(covered, 'Chord hint: this ' + cell.n + ' needs ' + need + ' more flag' +
            (need === 1 ? '' : 's') + ' around it (' + flagCount + ' placed) — then click it to open the rest.');
        } else {
          flashHint(around.filter(function (j) { return cells[j].flag; }),
            'Chord hint: too many flags around this ' + cell.n + ' (' + flagCount + ' placed) — one of them is wrong.');
        }
        sound(ctx, 330, 0.07);
        return;
      }
      if (!covered.length) {
        chordHintEl.textContent = 'Nothing left to chord around this ' + cell.n + '.';
        return;
      }
      for (var k = 0; k < around.length; k++) {
        var j = around[k];
        if (!cells[j].open && !cells[j].flag) {
          if (cells[j].mine) { cells[j].open = true; endGame(false, j); return; }
          reveal(j);
        }
      }
      chordHintEl.textContent = '';
      soundSeq(ctx, [[587, 0, 0.06], [880, 0.06, 0.09]]);
      render(); checkWin();
    }
    function onCell(i) {
      if (over) return;
      if (longPressed) { longPressed = false; return; }
      if (cells[i].open) { if (cells[i].n > 0) chord(i); return; }
      if (flagMode) { toggleFlag(i); return; }
      openCell(i);
    }

    levelSel.addEventListener('change', reset);
    newBtn.addEventListener('click', reset);
    faceBtn.addEventListener('click', reset);
    flagBtn.addEventListener('click', function () {
      flagMode = !flagMode;
      flagBtn.classList.toggle('on', flagMode);
      flagBtn.setAttribute('aria-pressed', String(flagMode));
      flagBtn.textContent = flagMode ? '🚩 Flag mode: ON' : '🚩 Flag mode';
      statusEl.textContent = flagMode
        ? 'Flag mode ON — tap covered squares to flag, tap a number to chord.'
        : 'Flag mode off — tap to reveal, long-press to flag.';
      render();
    });
    /* keyboard: arrows move cell focus, F flags the focused cell */
    boardEl.addEventListener('keydown', function (e) {
      var cur = document.activeElement;
      if (!cur || !boardEl.contains(cur)) return;
      var idx = Array.prototype.indexOf.call(boardEl.children, cur);
      if (idx < 0) return;
      if (e.key.toLowerCase() === 'f') { e.preventDefault(); toggleFlag(idx); return; }
      var dc = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      var dr = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
      if (!dc && !dr) return;
      e.preventDefault();
      var c = Math.max(0, Math.min(cfg.cols - 1, (idx % cfg.cols) + dc));
      var r = Math.max(0, Math.min(cfg.rows - 1, ((idx / cfg.cols) | 0) + dr));
      var next = boardEl.children[r * cfg.cols + c];
      if (next) next.focus();
    });

    reset();
    return {
      el: root,
      onClose: function () {
        stopTimer();
        if (pressTimer) clearTimeout(pressTimer);
        if (hintTimer) clearTimeout(hintTimer);
      }
    };
  }

  /* ================= REGISTRATION ================= */
  Sol.registerApp({
    id: 'chess', title: 'Chess', icon: 'chess', category: 'Games',
    keywords: 'chess board ai grandmaster checkmate',
    width: 920, height: 640, singleton: true, fill: true,
    create: createChess
  });
  Sol.registerApp({
    id: 'snake', title: 'Snake', icon: 'snake', category: 'Games',
    keywords: 'snake arcade game apple',
    width: 640, height: 640, singleton: true, fill: true,
    create: createSnake
  });
  Sol.registerApp({
    id: 'minesweeper', title: 'Minesweeper', icon: 'mine', category: 'Games',
    keywords: 'minesweeper mines bomb puzzle',
    width: 720, height: 640, singleton: true, fill: true,
    create: createMinesweeper
  });
})();
