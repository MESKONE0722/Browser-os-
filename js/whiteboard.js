/* SolsticeOS — Whiteboard (app #25, Frontend 7).
   Infinite-canvas board: pen/marker/highlighter, stroke-object eraser,
   shapes, text, sticky notes, select/move, pan/zoom (wheel, pinch, space),
   undo/redo, named boards + autosaved draft in the per-user FS, PNG export.
   Boards live as JSON in a "Whiteboards" folder at the FS root:
     <Board name>.whiteboard.json   {app,version,name,objects,view,savedAt}
     __draft__.whiteboard.json      autosaved work-in-progress (hidden in list)
   Classic script, no modules, no DOM/localStorage access at load. */
(function () {
  'use strict';
  var Sol = (window.Sol = window.Sol || { apps: [], registerApp: function (d) { this.apps.push(d); } });

  var EXT = '.whiteboard.json';
  var DRAFT_NAME = '__draft__' + EXT;
  var BOARD_BG = '#fbfaf6';
  var PALETTE = ['#1c1e26', '#e5484d', '#f76b15', '#ffb224', '#46a758', '#12a594',
    '#0091ff', '#6e56cf', '#d6409f', '#8e4ec6', '#ad7f58', '#ffffff'];
  var NOTE_TINTS = { '#1c1e26': '#ffe58a' };
  var TOOLS = [
    { id: 'select', label: 'Select', key: 'V', icon: '<path d="M6 3.5 18 11l-6.8 1.6L8.6 19z"/><path d="M11.2 12.6 15 18"/>' },
    { id: 'pan', label: 'Pan', key: 'H', icon: '<path d="M8.5 12V6.2a1.6 1.6 0 0 1 3.2 0V11m0-5.6a1.6 1.6 0 0 1 3.2 0V11m0-4.4a1.6 1.6 0 0 1 3.2 0v5.2c0 4.4-2.6 7.7-6.6 7.7-3.4 0-5-1.7-6.8-5.2L3.6 12c-.5-1.1.9-2.1 1.9-1.3l3 2.3"/>' },
    { id: 'pen', label: 'Pen', key: 'P', icon: '<path d="M15.6 4.6a2.3 2.3 0 0 1 3.3 0l.5.5a2.3 2.3 0 0 1 0 3.3L8.6 19.2a2 2 0 0 1-1 .5l-3.2.8.8-3.2a2 2 0 0 1 .5-1z"/><path d="m13.8 6.4 3.8 3.8"/>' },
    { id: 'marker', label: 'Marker', key: 'M', icon: '<path d="m13 4 7 7-8.5 8.5H5V13z"/><path d="m10.5 6.5 7 7"/><path d="M3 21h9"/>' },
    { id: 'highlighter', label: 'Highlight', key: 'G', icon: '<path d="m9 11 6-6 4 4-6 6H9z"/><path d="m13 5 4 4"/><path d="M4 21h16" stroke-width="3"/>' },
    { id: 'eraser', label: 'Eraser', key: 'E', icon: '<path d="m7 20-3.5-3.5a2 2 0 0 1 0-2.8L13 4.2a2 2 0 0 1 2.8 0l4 4a2 2 0 0 1 0 2.8L13.5 20z"/><path d="M7 20h13"/><path d="m9 11 6.5 6.5"/>' },
    { id: 'line', label: 'Line', key: 'L', icon: '<path d="M5 19 19 5"/><circle cx="5" cy="19" r="1.4"/><circle cx="19" cy="5" r="1.4"/>' },
    { id: 'arrow', label: 'Arrow', key: 'A', icon: '<path d="M4.5 19.5 18 6"/><path d="M10 5.5h8.5V14"/>' },
    { id: 'rect', label: 'Box', key: 'R', icon: '<rect x="4" y="6" width="16" height="12" rx="1.5"/>' },
    { id: 'ellipse', label: 'Oval', key: 'O', icon: '<ellipse cx="12" cy="12" rx="8.5" ry="6.5"/>' },
    { id: 'text', label: 'Text', key: 'T', icon: '<path d="M5 6V4.5h14V6M12 4.5V20M9 20h6"/>' },
    { id: 'note', label: 'Sticky', key: 'N', icon: '<path d="M6 3.5h12a.5.5 0 0 1 .5.5v11L13 20.5H6a.5.5 0 0 1-.5-.5V4A.5.5 0 0 1 6 3.5z"/><path d="M18.5 15H13v5.5"/>' }
  ];
  var TOOL_LABEL = {};
  TOOLS.forEach(function (t) { TOOL_LABEL[t.id] = t.label; });

  function esc(s) {
    if (typeof Sol.esc === 'function') return Sol.esc(s);
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function uid() { return 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function validColor(c, fallback) {
    return (typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)) ? c : fallback;
  }
  function hexRgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function tint(hex, amount) { // mix toward white: amount 0..1 of white
    var rgb = hexRgb(validColor(hex, '#ffb224'));
    var out = rgb.map(function (v) { return Math.round(v + (255 - v) * amount); });
    return '#' + out.map(function (v) { return ('0' + v.toString(16)).slice(-2); }).join('');
  }
  function noteColorFor(hex) {
    if (NOTE_TINTS[hex]) return NOTE_TINTS[hex];
    if (hex === '#ffffff') return '#ffe58a';
    return tint(hex, 0.62);
  }
  function distToSegment(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1, dy = y2 - y1;
    var len2 = dx * dx + dy * dy;
    var t = len2 ? clamp(((px - x1) * dx + (py - y1) * dy) / len2, 0, 1) : 0;
    var cx = x1 + dx * t, cy = y1 + dy * t;
    return Math.hypot(px - cx, py - cy);
  }

  /* Sanitize one loaded object; returns null for anything unrecognized so a
     corrupt or foreign board file can never crash or poison the canvas. */
  function sanitizeObject(o) {
    if (!o || typeof o !== 'object') return null;
    var base = { id: typeof o.id === 'string' && o.id ? o.id.slice(0, 40) : uid() };
    if (o.type === 'stroke') {
      if (!Array.isArray(o.points) || !o.points.length) return null;
      var pts = [];
      for (var i = 0; i < o.points.length && pts.length < 6000; i++) {
        var p = o.points[i];
        if (Array.isArray(p) && isNum(p[0]) && isNum(p[1])) pts.push([clamp(p[0], -1e6, 1e6), clamp(p[1], -1e6, 1e6)]);
      }
      if (!pts.length) return null;
      base.type = 'stroke';
      base.tool = ['pen', 'marker', 'highlighter'].indexOf(o.tool) >= 0 ? o.tool : 'pen';
      base.color = validColor(o.color, '#1c1e26');
      base.size = clamp(isNum(o.size) ? o.size : 4, 0.5, 80);
      base.opacity = clamp(isNum(o.opacity) ? o.opacity : 1, 0.05, 1);
      base.points = pts;
      return base;
    }
    if (o.type === 'shape') {
      if (['line', 'arrow', 'rect', 'ellipse'].indexOf(o.kind) < 0) return null;
      if (!isNum(o.x1) || !isNum(o.y1) || !isNum(o.x2) || !isNum(o.y2)) return null;
      base.type = 'shape'; base.kind = o.kind;
      base.x1 = clamp(o.x1, -1e6, 1e6); base.y1 = clamp(o.y1, -1e6, 1e6);
      base.x2 = clamp(o.x2, -1e6, 1e6); base.y2 = clamp(o.y2, -1e6, 1e6);
      base.color = validColor(o.color, '#1c1e26');
      base.size = clamp(isNum(o.size) ? o.size : 4, 0.5, 80);
      base.opacity = clamp(isNum(o.opacity) ? o.opacity : 1, 0.05, 1);
      base.fill = !!o.fill;
      base.fillColor = validColor(o.fillColor, base.color);
      return base;
    }
    if (o.type === 'text') {
      if (!isNum(o.x) || !isNum(o.y) || typeof o.text !== 'string' || !o.text) return null;
      base.type = 'text';
      base.x = clamp(o.x, -1e6, 1e6); base.y = clamp(o.y, -1e6, 1e6);
      base.text = o.text.slice(0, 2000);
      base.color = validColor(o.color, '#1c1e26');
      base.font = clamp(isNum(o.font) ? o.font : 24, 10, 160);
      base.opacity = clamp(isNum(o.opacity) ? o.opacity : 1, 0.05, 1);
      return base;
    }
    if (o.type === 'note') {
      if (!isNum(o.x) || !isNum(o.y)) return null;
      base.type = 'note';
      base.x = clamp(o.x, -1e6, 1e6); base.y = clamp(o.y, -1e6, 1e6);
      base.w = clamp(isNum(o.w) ? o.w : 200, 90, 900);
      base.h = clamp(isNum(o.h) ? o.h : 150, 70, 900);
      base.text = typeof o.text === 'string' ? o.text.slice(0, 4000) : '';
      base.color = validColor(o.color, '#ffe58a');
      return base;
    }
    return null;
  }
  function sanitizeBoard(data) {
    if (!data || typeof data !== 'object' || !Array.isArray(data.objects)) return null;
    var objects = [];
    for (var i = 0; i < data.objects.length && objects.length < 3000; i++) {
      var o = sanitizeObject(data.objects[i]);
      if (o) objects.push(o);
    }
    var view = null;
    if (data.view && isNum(data.view.tx) && isNum(data.view.ty) && isNum(data.view.scale)) {
      view = { tx: clamp(data.view.tx, -1e6, 1e6), ty: clamp(data.view.ty, -1e6, 1e6), scale: clamp(data.view.scale, 0.1, 4) };
    }
    return {
      name: typeof data.name === 'string' && data.name.trim() ? data.name.trim().slice(0, 80) : 'Untitled board',
      objects: objects,
      view: view
    };
  }

  var CSS = [
    '.wb-root{height:100%;min-height:0;display:flex;flex-direction:column;color:var(--ink,#eef4ff);position:relative;overflow:hidden}',
    '.wb-root button{min-height:40px}',
    '.wb-bar{display:flex;align-items:center;gap:6px;padding:8px 10px;flex-wrap:wrap;border-bottom:1px solid var(--line,rgba(127,140,160,.3));flex:none}',
    '.wb-bar .btn{padding:8px 12px}',
    '.wb-boardname{font-weight:700;font-size:15px;max-width:230px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.wb-dirty{width:9px;height:9px;border-radius:50%;background:var(--accent,#ffb454);flex:none;visibility:hidden}',
    '.wb-dirty.on{visibility:visible}',
    '.wb-sep{width:1px;align-self:stretch;margin:3px 2px;background:var(--line,rgba(127,140,160,.35))}',
    '.wb-spacer{flex:1}',
    '.wb-main{flex:1;min-height:0;display:flex}',
    '.wb-rail{flex:none;width:74px;display:flex;flex-direction:column;gap:4px;padding:8px 6px;overflow-y:auto;border-right:1px solid var(--line,rgba(127,140,160,.3))}',
    '.wb-tool{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:52px;padding:6px 2px;border-radius:10px;border:1px solid transparent;background:transparent;color:inherit;font-size:11px;font-weight:600;cursor:pointer}',
    '.wb-tool:hover{background:rgba(127,140,160,.16)}',
    '.wb-tool[aria-pressed="true"]{background:var(--accent,#ffb454);color:#1c1305;border-color:rgba(0,0,0,.15)}',
    '.wb-stage{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}',
    '.wb-stylebar{display:flex;align-items:center;gap:8px;padding:7px 10px;flex-wrap:wrap;border-bottom:1px solid var(--line,rgba(127,140,160,.25));flex:none}',
    '.wb-palette{display:flex;gap:5px;flex-wrap:wrap;align-items:center}',
    '.wb-swatch{width:30px;height:30px;min-height:30px;border-radius:9px;border:2px solid rgba(127,140,160,.55);padding:0;cursor:pointer;flex:none}',
    '.wb-swatch[aria-pressed="true"]{border-color:var(--accent,#ffb454);box-shadow:0 0 0 2px var(--accent,#ffb454);transform:scale(1.1)}',
    '.wb-custom{width:42px;height:40px;padding:2px;border:1px solid var(--glass-border,rgba(255,255,255,.3));border-radius:9px;background:transparent;cursor:pointer;flex:none}',
    '.wb-sizewrap{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:600}',
    '.wb-sizewrap input[type=range]{width:104px;accent-color:var(--accent,#ffb454);min-height:40px}',
    '.wb-preset{min-width:40px;padding:8px 6px}',
    '.wb-preset[aria-pressed="true"],.wb-toggle[aria-pressed="true"]{background:var(--accent,#ffb454)!important;color:#1c1305!important}',
    '.wb-wrap{flex:1;min-height:180px;position:relative;overflow:hidden;background:' + BOARD_BG + '}',
    '.wb-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:crosshair}',
    '.wb-canvas.wb-pan{cursor:grab}.wb-canvas.wb-panning{cursor:grabbing}.wb-canvas.wb-select{cursor:default}',
    '.wb-status{display:flex;align-items:center;gap:8px;padding:6px 10px;font-size:13px;flex-wrap:wrap;border-top:1px solid var(--line,rgba(127,140,160,.3));flex:none}',
    '.wb-status .btn{padding:6px 11px}',
    '.wb-zoom{min-width:58px;text-align:center;font-weight:700;font-variant-numeric:tabular-nums}',
    '.wb-panel{position:absolute;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(10,14,24,.45)}',
    '.wb-card{background:var(--glass-strong,rgba(28,34,48,.96));color:var(--ink,#eef4ff);border:1px solid var(--glass-border,rgba(255,255,255,.25));border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,.45);width:min(560px,100%);max-height:100%;display:flex;flex-direction:column;overflow:hidden}',
    '.wb-card-head{display:flex;align-items:center;gap:8px;padding:14px 16px;border-bottom:1px solid var(--line,rgba(127,140,160,.3))}',
    '.wb-card-head h3{margin:0;font-size:17px;flex:1}',
    '.wb-card-body{overflow-y:auto;padding:10px 14px 14px}',
    '.wb-row{display:flex;align-items:center;gap:8px;padding:9px 4px;border-bottom:1px solid var(--line,rgba(127,140,160,.22));flex-wrap:wrap}',
    '.wb-row:last-child{border-bottom:none}',
    '.wb-row-main{flex:1;min-width:150px}',
    '.wb-row-name{font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.wb-row-meta{font-size:12.5px;opacity:.75}',
    '.wb-empty{padding:22px 8px;text-align:center;opacity:.85}',
    '.wb-help{font-size:14px;line-height:1.55}',
    '.wb-help table{border-collapse:collapse;width:100%}',
    '.wb-help td{padding:4px 8px 4px 0;vertical-align:top}',
    '.wb-help td:first-child{font-weight:700;white-space:nowrap;width:150px}',
    '.wb-editor{position:absolute;z-index:20;display:flex;flex-direction:column;gap:6px;padding:8px;border-radius:12px;background:rgba(255,255,252,.97);box-shadow:0 14px 38px rgba(20,24,40,.35);border:2px solid var(--accent,#ffb454)}',
    '.wb-editor textarea{font-size:16px;font-family:inherit;border:none;outline:none;resize:none;background:transparent;color:#1c1e26;min-width:180px;min-height:64px}',
    '.wb-editor-row{display:flex;gap:6px;justify-content:flex-end}',
    '.wb-editor .btn{color:#1c1e26}',
    '@media (max-width:720px){.wb-rail{width:60px;padding:6px 4px}.wb-boardname{max-width:110px}.wb-sizewrap input[type=range]{width:70px}.wb-bar,.wb-stylebar{gap:4px;padding:6px 8px}.wb-bar .btn,.wb-stylebar .btn{padding:8px 9px}.wb-swatch{width:28px;height:28px;min-height:28px}}'
  ].join('\n');

  function createWhiteboard(ctx) {
    var fs = ctx.fs;
    var styleEl = document.createElement('style');
    styleEl.textContent = CSS;
    document.head.appendChild(styleEl);

    var root = document.createElement('div');
    root.className = 'wb-root';
    root.tabIndex = -1;
    root.setAttribute('aria-label', 'Whiteboard');

    function el(tag, cls, text) {
      var n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    }
    function btn(cls, label, title, onClick) {
      var b = el('button', cls || 'btn btn-ghost');
      b.type = 'button';
      b.textContent = label;
      if (title) { b.title = title; b.setAttribute('aria-label', title); }
      if (onClick) b.addEventListener('click', onClick);
      return b;
    }
    function svgIcon(paths, size) {
      return '<svg width="' + (size || 21) + '" height="' + (size || 21) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
    }

    /* ---------- state ---------- */
    var objects = [];
    var view = { tx: 48, ty: 48, scale: 1 };
    var tool = 'pen';
    var color = '#1c1e26';
    var size = 4;
    var opacity = 1;
    var fillShapes = false;
    var selectedId = null;
    var boardName = 'Untitled board';
    var boardFileId = null;
    var dirty = false;
    var undoStack = [], redoStack = [];
    var folderId = null, draftId = null;
    var spaceDown = false;
    var editing = null; // {obj, isNew, recorded}
    var closed = false;
    var draftTimer = null, rafId = 0, needsRender = false;
    var sliderRecorded = false;

    /* ---------- chrome ---------- */
    var bar = el('div', 'wb-bar');
    var nameBtn = btn('btn btn-ghost wb-boardname', boardName, 'Rename board', function () { renameBoard(); });
    var dirtyDot = el('span', 'wb-dirty');
    dirtyDot.title = 'Unsaved changes';
    var newBtn = btn('btn btn-ghost', 'New', 'New board (Ctrl+N)', function () { newBoard(); });
    var openBtn = btn('btn btn-ghost', 'Open', 'Open a saved board (Ctrl+O)', function () { showOpenPanel(); });
    var saveBtn = btn('btn btn-primary', 'Save', 'Save board (Ctrl+S)', function () { saveBoard(false); });
    var saveAsBtn = btn('btn btn-ghost', 'Save as', 'Save under a new name', function () { saveBoard(true); });
    var exportBtn = btn('btn btn-ghost', 'Export PNG', 'Download this board as a PNG image', function () { exportPng(); });
    var undoBtn = btn('btn btn-ghost', 'Undo', 'Undo (Ctrl+Z)', function () { undo(); });
    var redoBtn = btn('btn btn-ghost', 'Redo', 'Redo (Shift+Ctrl+Z)', function () { redo(); });
    var clearBtn = btn('btn btn-ghost', 'Clear', 'Clear the whole board', function () { clearBoard(); });
    clearBtn.dataset.destructive = '1';
    var helpBtn = btn('btn btn-ghost', '?', 'Keyboard shortcuts and help', function () { showHelp(); });
    bar.appendChild(nameBtn); bar.appendChild(dirtyDot);
    bar.appendChild(newBtn); bar.appendChild(openBtn);
    bar.appendChild(saveBtn); bar.appendChild(saveAsBtn);
    bar.appendChild(el('span', 'wb-sep'));
    bar.appendChild(undoBtn); bar.appendChild(redoBtn); bar.appendChild(clearBtn);
    bar.appendChild(el('span', 'wb-spacer'));
    bar.appendChild(exportBtn); bar.appendChild(helpBtn);
    root.appendChild(bar);

    var main = el('div', 'wb-main');
    var rail = el('div', 'wb-rail');
    rail.setAttribute('role', 'toolbar');
    rail.setAttribute('aria-label', 'Whiteboard tools');
    var toolBtns = {};
    TOOLS.forEach(function (t) {
      var b = el('button', 'wb-tool');
      b.type = 'button';
      b.innerHTML = svgIcon(t.icon) + '<span>' + esc(t.label) + '</span>';
      b.title = t.label + ' (' + t.key + ')';
      b.setAttribute('aria-label', t.label + ' tool');
      b.setAttribute('aria-pressed', t.id === tool ? 'true' : 'false');
      b.dataset.tool = t.id;
      b.addEventListener('click', function () { setTool(t.id); });
      toolBtns[t.id] = b;
      rail.appendChild(b);
    });
    main.appendChild(rail);

    var stage = el('div', 'wb-stage');
    var stylebar = el('div', 'wb-stylebar');
    var palette = el('div', 'wb-palette');
    palette.setAttribute('aria-label', 'Ink color');
    var swatchBtns = {};
    PALETTE.forEach(function (c) {
      var b = el('button', 'wb-swatch');
      b.type = 'button';
      b.style.background = c;
      b.title = 'Color ' + c;
      b.setAttribute('aria-label', 'Ink color ' + c);
      b.setAttribute('aria-pressed', c === color ? 'true' : 'false');
      b.addEventListener('click', function () { setColor(c); });
      swatchBtns[c] = b;
      palette.appendChild(b);
    });
    var customColor = document.createElement('input');
    customColor.type = 'color';
    customColor.className = 'wb-custom';
    customColor.value = color;
    customColor.title = 'Custom color';
    customColor.setAttribute('aria-label', 'Custom ink color');
    customColor.addEventListener('input', function () {
      if (selected() && !sliderRecorded) { record(); sliderRecorded = true; }
      setColor(customColor.value, true);
    });
    palette.appendChild(customColor);
    stylebar.appendChild(palette);
    stylebar.appendChild(el('span', 'wb-sep'));

    var sizeWrap = el('label', 'wb-sizewrap');
    sizeWrap.appendChild(el('span', null, 'Size'));
    var sizeSlider = document.createElement('input');
    sizeSlider.type = 'range'; sizeSlider.min = '1'; sizeSlider.max = '40'; sizeSlider.step = '1';
    sizeSlider.value = String(size);
    sizeSlider.setAttribute('aria-label', 'Stroke size');
    var sizeVal = el('span', null, String(size));
    sizeSlider.addEventListener('input', function () { setSize(Number(sizeSlider.value), true); });
    sizeSlider.addEventListener('change', function () { sliderRecorded = false; });
    sizeWrap.appendChild(sizeSlider); sizeWrap.appendChild(sizeVal);
    stylebar.appendChild(sizeWrap);
    var presetBtns = [];
    [2, 4, 8, 16].forEach(function (p) {
      var b = btn('btn btn-ghost wb-preset', String(p), 'Stroke size ' + p, function () { setSize(p, false); });
      b.setAttribute('aria-pressed', p === size ? 'true' : 'false');
      presetBtns.push({ v: p, b: b });
      stylebar.appendChild(b);
    });
    stylebar.appendChild(el('span', 'wb-sep'));
    var fillBtn = btn('btn btn-ghost wb-toggle', 'Fill', 'Fill shapes with color', function () { setFill(!fillShapes); });
    fillBtn.setAttribute('aria-pressed', 'false');
    stylebar.appendChild(fillBtn);
    var opWrap = el('label', 'wb-sizewrap');
    opWrap.appendChild(el('span', null, 'Opacity'));
    var opSlider = document.createElement('input');
    opSlider.type = 'range'; opSlider.min = '20'; opSlider.max = '100'; opSlider.step = '5';
    opSlider.value = '100';
    opSlider.setAttribute('aria-label', 'Ink opacity');
    var opVal = el('span', null, '100%');
    opSlider.addEventListener('input', function () {
      if (selected() && !sliderRecorded) { record(); sliderRecorded = true; }
      opacity = Number(opSlider.value) / 100;
      opVal.textContent = opSlider.value + '%';
      applyStyleToSelection('opacity');
    });
    opSlider.addEventListener('change', function () { sliderRecorded = false; });
    opWrap.appendChild(opSlider); opWrap.appendChild(opVal);
    stylebar.appendChild(opWrap);
    stylebar.appendChild(el('span', 'wb-spacer'));
    var editBtn = btn('btn btn-ghost', 'Edit text', 'Edit the selected text or sticky note', function () {
      var o = selected();
      if (o && (o.type === 'text' || o.type === 'note')) openEditor(o, false);
    });
    var dupBtn = btn('btn btn-ghost', 'Duplicate', 'Duplicate the selected object', function () { duplicateSelected(); });
    var delBtn = btn('btn btn-ghost', 'Delete', 'Delete the selected object (Delete key)', function () { deleteSelected(); });
    delBtn.dataset.destructive = '1';
    stylebar.appendChild(editBtn); stylebar.appendChild(dupBtn); stylebar.appendChild(delBtn);
    stage.appendChild(stylebar);

    var wrap = el('div', 'wb-wrap');
    var canvas = document.createElement('canvas');
    canvas.className = 'wb-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Whiteboard canvas. Draw with mouse, touch, or pen. Press question mark for shortcuts.');
    wrap.appendChild(canvas);
    stage.appendChild(wrap);

    var status = el('div', 'wb-status');
    var statusText = el('span', null, '');
    statusText.setAttribute('aria-live', 'polite');
    var zoomOutBtn = btn('btn btn-ghost', '−', 'Zoom out', function () { zoomStep(1 / 1.25); });
    var zoomLabel = el('span', 'wb-zoom', '100%');
    var zoomInBtn = btn('btn btn-ghost', '+', 'Zoom in', function () { zoomStep(1.25); });
    var fitBtn = btn('btn btn-ghost', 'Fit', 'Fit all content in view (F)', function () { fitContent(); });
    var resetBtn = btn('btn btn-ghost', 'Reset view', 'Reset pan and zoom (0)', function () { resetView(); });
    status.appendChild(statusText);
    status.appendChild(el('span', 'wb-spacer'));
    status.appendChild(zoomOutBtn); status.appendChild(zoomLabel); status.appendChild(zoomInBtn);
    status.appendChild(fitBtn); status.appendChild(resetBtn);
    stage.appendChild(status);

    main.appendChild(stage);
    root.appendChild(main);

    var g = canvas.getContext('2d');
    var cssW = 800, cssH = 500;

    /* ---------- helpers ---------- */
    function notify(msg) {
      if (ctx.notify) ctx.notify('Whiteboard', msg);
    }
    function selected() {
      for (var i = 0; i < objects.length; i++) if (objects[i].id === selectedId) return objects[i];
      return null;
    }
    function snapshot() { return JSON.stringify(objects); }
    function record() {
      undoStack.push(snapshot());
      if (undoStack.length > 80) undoStack.shift();
      redoStack = [];
      refreshChrome();
    }
    function markDirty() {
      dirty = true;
      scheduleDraft();
      refreshChrome();
    }
    function refreshChrome() {
      nameBtn.textContent = boardName;
      dirtyDot.className = 'wb-dirty' + (dirty ? ' on' : '');
      undoBtn.disabled = !undoStack.length;
      redoBtn.disabled = !redoStack.length;
      var sel = selected();
      editBtn.disabled = !(sel && (sel.type === 'text' || sel.type === 'note'));
      dupBtn.disabled = !sel;
      delBtn.disabled = !sel;
      zoomLabel.textContent = Math.round(view.scale * 100) + '%';
      statusText.textContent = TOOL_LABEL[tool] + ' · ' + objects.length +
        (objects.length === 1 ? ' object' : ' objects') + ' · ' +
        (dirty ? 'Unsaved changes (draft autosaved)' : (boardFileId ? 'Saved' : 'Draft autosaved'));
      if (ctx.win && ctx.win.setTitle) {
        ctx.win.setTitle('Whiteboard — ' + boardName + (dirty ? ' •' : ''));
      }
    }
    function setTool(t) {
      tool = t;
      TOOLS.forEach(function (x) { toolBtns[x.id].setAttribute('aria-pressed', x.id === t ? 'true' : 'false'); });
      canvas.className = 'wb-canvas' + (t === 'pan' ? ' wb-pan' : t === 'select' ? ' wb-select' : '');
      refreshChrome();
    }
    function setColor(c, fromCustom) {
      color = validColor(c, color);
      PALETTE.forEach(function (p) { swatchBtns[p].setAttribute('aria-pressed', p === color ? 'true' : 'false'); });
      if (!fromCustom) customColor.value = color;
      applyStyleToSelection('color');
    }
    function setSize(v, fromSlider) {
      size = clamp(Math.round(v) || 4, 1, 40);
      sizeSlider.value = String(size);
      sizeVal.textContent = String(size);
      presetBtns.forEach(function (p) { p.b.setAttribute('aria-pressed', p.v === size ? 'true' : 'false'); });
      applyStyleToSelection('size');
      if (!fromSlider) sliderRecorded = false;
    }
    function setFill(v) {
      fillShapes = !!v;
      fillBtn.setAttribute('aria-pressed', fillShapes ? 'true' : 'false');
      applyStyleToSelection('fill');
    }
    /* Style controls restyle the selection too, so they never feel dead. */
    function applyStyleToSelection(what) {
      var o = selected();
      if (!o) return;
      var changed = false;
      if (what === 'color') {
        if (o.type === 'note') { if (o.color !== noteColorFor(color)) { o.color = noteColorFor(color); changed = true; } }
        else if (o.color !== color) { o.color = color; if (o.type === 'shape') o.fillColor = color; changed = true; }
      } else if (what === 'size') {
        if ((o.type === 'stroke' || o.type === 'shape') && o.size !== size) { o.size = size; changed = true; }
        if (o.type === 'text') { var f = clamp(12 + size * 3, 14, 72); if (o.font !== f) { o.font = f; changed = true; } }
      } else if (what === 'fill') {
        if (o.type === 'shape' && (o.kind === 'rect' || o.kind === 'ellipse') && o.fill !== fillShapes) {
          o.fill = fillShapes; o.fillColor = color; changed = true;
        }
      } else if (what === 'opacity') {
        if (o.opacity != null && o.opacity !== opacity) { o.opacity = opacity; changed = true; }
      }
      if (changed) {
        markDirty();
        requestRender();
      }
    }
    /* Record-before-mutate wrapper for discrete style changes: callers that
       know a selection exists snapshot first via this helper. */
    function styleChange(fn) {
      var had = !!selected();
      var before = had ? snapshot() : null;
      fn();
      if (had && snapshot() !== before) {
        undoStack.push(before);
        if (undoStack.length > 80) undoStack.shift();
        redoStack = [];
        refreshChrome();
      }
    }

    /* ---------- geometry / rendering ---------- */
    function toWorld(sx, sy) { return { x: (sx - view.tx) / view.scale, y: (sy - view.ty) / view.scale }; }
    function toScreen(wx, wy) { return { x: wx * view.scale + view.tx, y: wy * view.scale + view.ty }; }

    function textLines(o) { return String(o.text || '').split('\n'); }
    function objectBounds(o) {
      var i, minX, minY, maxX, maxY;
      if (o.type === 'stroke') {
        minX = minY = Infinity; maxX = maxY = -Infinity;
        for (i = 0; i < o.points.length; i++) {
          minX = Math.min(minX, o.points[i][0]); maxX = Math.max(maxX, o.points[i][0]);
          minY = Math.min(minY, o.points[i][1]); maxY = Math.max(maxY, o.points[i][1]);
        }
        var pad = strokeWidth(o) / 2 + 2;
        return { x: minX - pad, y: minY - pad, w: (maxX - minX) + pad * 2, h: (maxY - minY) + pad * 2 };
      }
      if (o.type === 'shape') {
        var p2 = o.size / 2 + 4;
        return {
          x: Math.min(o.x1, o.x2) - p2, y: Math.min(o.y1, o.y2) - p2,
          w: Math.abs(o.x2 - o.x1) + p2 * 2, h: Math.abs(o.y2 - o.y1) + p2 * 2
        };
      }
      if (o.type === 'note') return { x: o.x, y: o.y, w: o.w, h: o.h };
      // text
      g.save();
      g.font = '600 ' + o.font + 'px system-ui, sans-serif';
      var w = 0, lines = textLines(o);
      for (i = 0; i < lines.length; i++) w = Math.max(w, g.measureText(lines[i] || ' ').width);
      g.restore();
      return { x: o.x - 4, y: o.y - 4, w: w + 8, h: lines.length * o.font * 1.25 + 8 };
    }
    function contentBounds() {
      if (!objects.length) return null;
      var b = null;
      objects.forEach(function (o) {
        var ob = objectBounds(o);
        if (!b) b = { x: ob.x, y: ob.y, x2: ob.x + ob.w, y2: ob.y + ob.h };
        else {
          b.x = Math.min(b.x, ob.x); b.y = Math.min(b.y, ob.y);
          b.x2 = Math.max(b.x2, ob.x + ob.w); b.y2 = Math.max(b.y2, ob.y + ob.h);
        }
      });
      return { x: b.x, y: b.y, w: b.x2 - b.x, h: b.y2 - b.y };
    }
    function strokeWidth(o) {
      if (o.tool === 'marker') return o.size * 2.4;
      if (o.tool === 'highlighter') return o.size * 4.5;
      return o.size;
    }
    function wrapText(text, maxW, font) {
      g.font = font;
      var out = [];
      String(text || '').split('\n').forEach(function (para) {
        if (!para) { out.push(''); return; }
        var words = para.split(/\s+/), line = '';
        words.forEach(function (word) {
          var trial = line ? line + ' ' + word : word;
          if (g.measureText(trial).width > maxW && line) { out.push(line); line = word; }
          else line = trial;
        });
        out.push(line);
      });
      return out;
    }

    function drawObject(c, o) {
      c.save();
      if (o.type === 'stroke') {
        var alpha = (o.opacity == null ? 1 : o.opacity) *
          (o.tool === 'marker' ? 0.78 : o.tool === 'highlighter' ? 0.38 : 1);
        c.globalAlpha = alpha;
        if (o.tool === 'highlighter') c.globalCompositeOperation = 'multiply';
        c.strokeStyle = o.color;
        c.fillStyle = o.color;
        c.lineWidth = strokeWidth(o);
        c.lineCap = 'round'; c.lineJoin = 'round';
        var pts = o.points;
        if (pts.length === 1) {
          c.beginPath();
          c.arc(pts[0][0], pts[0][1], strokeWidth(o) / 2, 0, Math.PI * 2);
          c.fill();
        } else {
          c.beginPath();
          c.moveTo(pts[0][0], pts[0][1]);
          for (var i = 1; i < pts.length - 1; i++) {
            var mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
            c.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
          }
          c.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
          c.stroke();
        }
      } else if (o.type === 'shape') {
        c.globalAlpha = o.opacity == null ? 1 : o.opacity;
        c.strokeStyle = o.color;
        c.lineWidth = o.size;
        c.lineCap = 'round'; c.lineJoin = 'round';
        var x = Math.min(o.x1, o.x2), y = Math.min(o.y1, o.y2);
        var w = Math.abs(o.x2 - o.x1), h = Math.abs(o.y2 - o.y1);
        if (o.kind === 'rect' || o.kind === 'ellipse') {
          c.beginPath();
          if (o.kind === 'rect') c.rect(x, y, w, h);
          else c.ellipse(x + w / 2, y + h / 2, Math.max(w / 2, 0.1), Math.max(h / 2, 0.1), 0, 0, Math.PI * 2);
          if (o.fill) {
            c.save();
            c.globalAlpha *= 0.32;
            c.fillStyle = o.fillColor || o.color;
            c.fill();
            c.restore();
          }
          c.stroke();
        } else {
          c.beginPath();
          c.moveTo(o.x1, o.y1);
          c.lineTo(o.x2, o.y2);
          c.stroke();
          if (o.kind === 'arrow') {
            var ang = Math.atan2(o.y2 - o.y1, o.x2 - o.x1);
            var head = Math.max(12, o.size * 3.2);
            c.fillStyle = o.color;
            c.beginPath();
            c.moveTo(o.x2, o.y2);
            c.lineTo(o.x2 - head * Math.cos(ang - 0.45), o.y2 - head * Math.sin(ang - 0.45));
            c.lineTo(o.x2 - head * Math.cos(ang + 0.45), o.y2 - head * Math.sin(ang + 0.45));
            c.closePath();
            c.fill();
          }
        }
      } else if (o.type === 'text') {
        c.globalAlpha = o.opacity == null ? 1 : o.opacity;
        c.fillStyle = o.color;
        c.font = '600 ' + o.font + 'px system-ui, sans-serif';
        c.textBaseline = 'top';
        var lines = textLines(o);
        for (var j = 0; j < lines.length; j++) c.fillText(lines[j], o.x, o.y + j * o.font * 1.25);
      } else if (o.type === 'note') {
        c.shadowColor = 'rgba(30,32,50,.28)';
        c.shadowBlur = 14; c.shadowOffsetY = 5;
        c.fillStyle = o.color;
        c.beginPath();
        c.rect(o.x, o.y, o.w, o.h);
        c.fill();
        c.shadowColor = 'transparent'; c.shadowBlur = 0; c.shadowOffsetY = 0;
        // folded corner
        c.fillStyle = 'rgba(0,0,0,.14)';
        c.beginPath();
        c.moveTo(o.x + o.w - 22, o.y + o.h);
        c.lineTo(o.x + o.w, o.y + o.h - 22);
        c.lineTo(o.x + o.w, o.y + o.h);
        c.closePath(); c.fill();
        c.fillStyle = 'rgba(255,255,255,.35)';
        c.beginPath();
        c.moveTo(o.x + o.w - 22, o.y + o.h);
        c.lineTo(o.x + o.w, o.y + o.h - 22);
        c.lineTo(o.x + o.w - 22, o.y + o.h - 22);
        c.closePath(); c.fill();
        c.fillStyle = '#23242c';
        c.font = '500 16px system-ui, sans-serif';
        c.textBaseline = 'top';
        c.save();
        c.beginPath(); c.rect(o.x + 6, o.y + 6, o.w - 12, o.h - 12); c.clip();
        var wrapped = wrapText(o.text, o.w - 26, c.font);
        for (var k = 0; k < wrapped.length; k++) c.fillText(wrapped[k], o.x + 13, o.y + 12 + k * 22);
        c.restore();
      }
      c.restore();
    }

    var preview = null;   // object being drawn
    var eraserPos = null; // world point for eraser ring

    function render() {
      needsRender = false;
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = BOARD_BG;
      g.fillRect(0, 0, cssW, cssH);
      // dot grid in world space
      var spacing = 28;
      while (spacing * view.scale < 14) spacing *= 2;
      while (spacing * view.scale > 56) spacing /= 2;
      var tl = toWorld(0, 0), br = toWorld(cssW, cssH);
      g.fillStyle = 'rgba(90,100,130,.30)';
      var startX = Math.floor(tl.x / spacing) * spacing;
      var startY = Math.floor(tl.y / spacing) * spacing;
      for (var wx = startX; wx <= br.x; wx += spacing) {
        for (var wy = startY; wy <= br.y; wy += spacing) {
          var s = toScreen(wx, wy);
          g.beginPath();
          g.arc(s.x, s.y, 1.4, 0, Math.PI * 2);
          g.fill();
        }
      }
      g.save();
      g.translate(view.tx, view.ty);
      g.scale(view.scale, view.scale);
      objects.forEach(function (o) { if (!editing || editing.obj.id !== o.id || o.type === 'note') drawObject(g, o); });
      if (preview) drawObject(g, preview);
      var sel = selected();
      if (sel) {
        var b = objectBounds(sel);
        g.save();
        g.strokeStyle = '#0091ff';
        g.lineWidth = 1.6 / view.scale;
        g.setLineDash([6 / view.scale, 4 / view.scale]);
        g.strokeRect(b.x - 5 / view.scale, b.y - 5 / view.scale, b.w + 10 / view.scale, b.h + 10 / view.scale);
        g.restore();
      }
      if (eraserPos && tool === 'eraser') {
        g.save();
        g.strokeStyle = 'rgba(229,72,77,.9)';
        g.lineWidth = 1.6 / view.scale;
        g.beginPath();
        g.arc(eraserPos.x, eraserPos.y, 16 / view.scale, 0, Math.PI * 2);
        g.stroke();
        g.restore();
      }
      g.restore();
    }
    function requestRender() {
      if (needsRender || closed) return;
      needsRender = true;
      rafId = requestAnimationFrame(render);
    }
    function resizeCanvas() {
      var w = wrap.clientWidth || cssW, h = wrap.clientHeight || cssH;
      if (w < 10 || h < 10) return;
      cssW = w; cssH = h;
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      requestRender();
    }
    var ro = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(resizeCanvas);
      ro.observe(wrap);
    }

    /* ---------- hit testing ---------- */
    function hitTest(wx, wy, slack) {
      slack = slack == null ? 6 / view.scale : slack;
      for (var i = objects.length - 1; i >= 0; i--) {
        var o = objects[i];
        if (o.type === 'note' || o.type === 'text') {
          var b = objectBounds(o);
          if (wx >= b.x - slack && wx <= b.x + b.w + slack && wy >= b.y - slack && wy <= b.y + b.h + slack) return o;
        } else if (o.type === 'stroke') {
          var tol = strokeWidth(o) / 2 + slack;
          if (o.points.length === 1) {
            if (Math.hypot(wx - o.points[0][0], wy - o.points[0][1]) <= tol) return o;
          } else {
            for (var j = 1; j < o.points.length; j++) {
              if (distToSegment(wx, wy, o.points[j - 1][0], o.points[j - 1][1], o.points[j][0], o.points[j][1]) <= tol) return o;
            }
          }
        } else if (o.type === 'shape') {
          var tol2 = o.size / 2 + slack;
          if (o.kind === 'line' || o.kind === 'arrow') {
            if (distToSegment(wx, wy, o.x1, o.y1, o.x2, o.y2) <= tol2) return o;
          } else {
            var bx = Math.min(o.x1, o.x2), by = Math.min(o.y1, o.y2);
            var bw = Math.abs(o.x2 - o.x1), bh = Math.abs(o.y2 - o.y1);
            var inside = wx >= bx && wx <= bx + bw && wy >= by && wy <= by + bh;
            if (o.fill && inside) return o;
            var nearEdge = inside &&
              (wx - bx <= tol2 || bx + bw - wx <= tol2 || wy - by <= tol2 || by + bh - wy <= tol2);
            var nearOutside = !inside && wx >= bx - tol2 && wx <= bx + bw + tol2 && wy >= by - tol2 && wy <= by + bh + tol2;
            if (nearEdge || nearOutside) return o;
          }
        }
      }
      return null;
    }
    function moveObject(o, dx, dy) {
      if (o.type === 'stroke') o.points = o.points.map(function (p) { return [p[0] + dx, p[1] + dy]; });
      else if (o.type === 'shape') { o.x1 += dx; o.y1 += dy; o.x2 += dx; o.y2 += dy; }
      else { o.x += dx; o.y += dy; }
    }

    /* ---------- pointer handling ---------- */
    var pointers = new Map();
    var gesture = null;
    // gesture: {mode, startScreen, startWorld, lastWorld, obj, recorded, wasSelected, pinch:{...}}

    function canvasPos(e) {
      var r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    function eraseAt(wx, wy) {
      var radius = 16 / view.scale;
      var removed = 0;
      for (var i = objects.length - 1; i >= 0; i--) {
        var o = objects[i];
        // reuse hitTest logic per-object by temporarily checking distance
        var hit = false;
        if (o.type === 'note' || o.type === 'text') {
          var b = objectBounds(o);
          hit = wx >= b.x - radius && wx <= b.x + b.w + radius && wy >= b.y - radius && wy <= b.y + b.h + radius;
        } else if (o.type === 'stroke') {
          var tol = strokeWidth(o) / 2 + radius;
          if (o.points.length === 1) hit = Math.hypot(wx - o.points[0][0], wy - o.points[0][1]) <= tol;
          else for (var j = 1; j < o.points.length && !hit; j++) {
            hit = distToSegment(wx, wy, o.points[j - 1][0], o.points[j - 1][1], o.points[j][0], o.points[j][1]) <= tol;
          }
        } else if (o.type === 'shape') {
          var tol2 = o.size / 2 + radius;
          if (o.kind === 'line' || o.kind === 'arrow') hit = distToSegment(wx, wy, o.x1, o.y1, o.x2, o.y2) <= tol2;
          else {
            var bx = Math.min(o.x1, o.x2), by = Math.min(o.y1, o.y2);
            var bw = Math.abs(o.x2 - o.x1), bh = Math.abs(o.y2 - o.y1);
            hit = wx >= bx - tol2 && wx <= bx + bw + tol2 && wy >= by - tol2 && wy <= by + bh + tol2 &&
              (o.fill || wx - bx <= tol2 || bx + bw - wx <= tol2 || wy - by <= tol2 || by + bh - wy <= tol2 ||
               wx < bx || wx > bx + bw || wy < by || wy > by + bh);
          }
        }
        if (hit) {
          if (selectedId === o.id) selectedId = null;
          objects.splice(i, 1);
          removed++;
        }
      }
      return removed;
    }

    canvas.addEventListener('pointerdown', function (e) {
      if (editing) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      var pos = canvasPos(e);
      pointers.set(e.pointerId, pos);
      if (pointers.size === 2) {
        // start pinch; abandon any in-progress draw preview
        preview = null;
        var pts = Array.from(pointers.values());
        gesture = {
          mode: 'pinch',
          startDist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
          startMid: { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 },
          startView: { tx: view.tx, ty: view.ty, scale: view.scale }
        };
        requestRender();
        return;
      }
      if (pointers.size > 2) return;
      var w = toWorld(pos.x, pos.y);
      var wantPan = tool === 'pan' || spaceDown || e.button === 1;
      if (wantPan) {
        gesture = { mode: 'pan', startScreen: pos, startView: { tx: view.tx, ty: view.ty } };
        canvas.classList.add('wb-panning');
        return;
      }
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (tool === 'pen' || tool === 'marker' || tool === 'highlighter') {
        preview = {
          id: uid(), type: 'stroke', tool: tool, color: color, size: size,
          opacity: opacity, points: [[w.x, w.y]]
        };
        gesture = { mode: 'draw', lastWorld: w };
      } else if (tool === 'line' || tool === 'arrow' || tool === 'rect' || tool === 'ellipse') {
        preview = {
          id: uid(), type: 'shape', kind: tool, x1: w.x, y1: w.y, x2: w.x, y2: w.y,
          color: color, size: size, opacity: opacity, fill: fillShapes, fillColor: color
        };
        gesture = { mode: 'shape', startWorld: w };
      } else if (tool === 'eraser') {
        record();
        var n = eraseAt(w.x, w.y);
        gesture = { mode: 'erase', lastWorld: w, erased: n };
        eraserPos = w;
        if (n) markDirty();
        requestRender();
      } else if (tool === 'select') {
        var hit = hitTest(w.x, w.y);
        var wasSelected = !!(hit && hit.id === selectedId);
        selectedId = hit ? hit.id : null;
        gesture = {
          mode: hit ? 'move' : 'maybe-pan', obj: hit, lastWorld: w,
          startScreen: pos, startView: { tx: view.tx, ty: view.ty },
          recorded: false, moved: false, wasSelected: wasSelected
        };
        refreshChrome();
        requestRender();
      } else if (tool === 'text' || tool === 'note') {
        gesture = { mode: 'place', startWorld: w, startScreen: pos };
      }
    });

    canvas.addEventListener('pointermove', function (e) {
      var pos = canvasPos(e);
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, pos);
      if (!gesture) {
        if (tool === 'eraser' && e.pointerType === 'mouse') {
          eraserPos = toWorld(pos.x, pos.y);
          requestRender();
        }
        return;
      }
      e.preventDefault();
      var w = toWorld(pos.x, pos.y);
      if (gesture.mode === 'pinch') {
        var pts = Array.from(pointers.values());
        if (pts.length < 2) return;
        var dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        var mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        var sv = gesture.startView;
        var scale = clamp(sv.scale * dist / gesture.startDist, 0.1, 4);
        var anchorWorld = { x: (gesture.startMid.x - sv.tx) / sv.scale, y: (gesture.startMid.y - sv.ty) / sv.scale };
        view.scale = scale;
        view.tx = mid.x - anchorWorld.x * scale;
        view.ty = mid.y - anchorWorld.y * scale;
        refreshChrome();
        requestRender();
      } else if (gesture.mode === 'pan' || gesture.mode === 'maybe-pan') {
        var dx = pos.x - gesture.startScreen.x, dy = pos.y - gesture.startScreen.y;
        if (gesture.mode === 'maybe-pan' && Math.hypot(dx, dy) < 4) return;
        view.tx = gesture.startView.tx + dx;
        view.ty = gesture.startView.ty + dy;
        requestRender();
      } else if (gesture.mode === 'draw' && preview) {
        var last = preview.points[preview.points.length - 1];
        if (Math.hypot(w.x - last[0], w.y - last[1]) >= 1.2 / view.scale) {
          preview.points.push([w.x, w.y]);
          requestRender();
        }
      } else if (gesture.mode === 'shape' && preview) {
        var x2 = w.x, y2 = w.y;
        if (e.shiftKey) {
          if (preview.kind === 'line' || preview.kind === 'arrow') {
            var ang = Math.atan2(y2 - preview.y1, x2 - preview.x1);
            var snapped = Math.round(ang / (Math.PI / 4)) * (Math.PI / 4);
            var len = Math.hypot(x2 - preview.x1, y2 - preview.y1);
            x2 = preview.x1 + len * Math.cos(snapped);
            y2 = preview.y1 + len * Math.sin(snapped);
          } else {
            var side = Math.max(Math.abs(x2 - preview.x1), Math.abs(y2 - preview.y1));
            x2 = preview.x1 + side * Math.sign(x2 - preview.x1 || 1);
            y2 = preview.y1 + side * Math.sign(y2 - preview.y1 || 1);
          }
        }
        preview.x2 = x2; preview.y2 = y2;
        requestRender();
      } else if (gesture.mode === 'erase') {
        var steps = Math.max(1, Math.ceil(Math.hypot(w.x - gesture.lastWorld.x, w.y - gesture.lastWorld.y) / (8 / view.scale)));
        var removed = 0;
        for (var i = 1; i <= steps; i++) {
          removed += eraseAt(
            gesture.lastWorld.x + (w.x - gesture.lastWorld.x) * i / steps,
            gesture.lastWorld.y + (w.y - gesture.lastWorld.y) * i / steps);
        }
        gesture.erased += removed;
        gesture.lastWorld = w;
        eraserPos = w;
        if (removed) markDirty();
        requestRender();
      } else if (gesture.mode === 'move' && gesture.obj) {
        var mdx = w.x - gesture.lastWorld.x, mdy = w.y - gesture.lastWorld.y;
        if (!gesture.moved && Math.hypot(pos.x - gesture.startScreen.x, pos.y - gesture.startScreen.y) < 3) return;
        if (!gesture.recorded) { record(); gesture.recorded = true; }
        gesture.moved = true;
        moveObject(gesture.obj, mdx, mdy);
        gesture.lastWorld = w;
        markDirty();
        requestRender();
      }
    });

    function endPointer(e) {
      var wasPinch = gesture && gesture.mode === 'pinch';
      pointers.delete(e.pointerId);
      if (wasPinch) {
        if (pointers.size < 2) { gesture = null; scheduleDraft(); }
        return;
      }
      if (!gesture) return;
      var pos = canvasPos(e);
      var w = toWorld(pos.x, pos.y);
      var gm = gesture.mode;
      if (gm === 'draw' && preview) {
        record();
        objects.push(preview);
        selectedId = null;
        preview = null;
        markDirty();
      } else if (gm === 'shape' && preview) {
        var tiny = Math.abs(preview.x2 - preview.x1) < 2 && Math.abs(preview.y2 - preview.y1) < 2;
        if (!tiny) {
          record();
          objects.push(preview);
          selectedId = preview.id;
          markDirty();
        }
        preview = null;
      } else if (gm === 'erase') {
        if (!gesture.erased) undoStack.pop(); // nothing erased: drop the snapshot
        eraserPos = null;
        refreshChrome();
      } else if (gm === 'place') {
        var movedDist = Math.hypot(pos.x - gesture.startScreen.x, pos.y - gesture.startScreen.y);
        if (movedDist < 24) placeTextOrNote(gesture.startWorld);
      } else if (gm === 'move' && gesture.obj && !gesture.moved && gesture.wasSelected &&
                 (gesture.obj.type === 'text' || gesture.obj.type === 'note')) {
        var obj = gesture.obj;
        gesture = null;
        canvas.classList.remove('wb-panning');
        openEditor(obj, false);
        requestRender();
        return;
      } else if (gm === 'pan' || gm === 'maybe-pan') {
        scheduleDraft();
      }
      gesture = null;
      canvas.classList.remove('wb-panning');
      refreshChrome();
      requestRender();
    }
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('pointerleave', function () {
      if (tool === 'eraser' && !gesture) { eraserPos = null; requestRender(); }
    });
    canvas.addEventListener('wheel', function (e) {
      e.preventDefault();
      var pos = canvasPos(e);
      if (e.ctrlKey || e.metaKey) {
        var factor = Math.exp(-e.deltaY * 0.0016);
        zoomAt(pos.x, pos.y, view.scale * factor);
      } else {
        view.tx -= e.shiftKey ? e.deltaY : e.deltaX;
        view.ty -= e.shiftKey ? 0 : e.deltaY;
        requestRender();
        scheduleDraft();
      }
    }, { passive: false });
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    function placeTextOrNote(w) {
      record();
      var obj;
      if (tool === 'note') {
        obj = { id: uid(), type: 'note', x: w.x, y: w.y, w: 200, h: 150, text: '', color: noteColorFor(color) };
      } else {
        obj = {
          id: uid(), type: 'text', x: w.x, y: w.y, text: '',
          color: color === '#ffffff' ? '#1c1e26' : color,
          font: clamp(12 + size * 3, 16, 72), opacity: opacity
        };
      }
      objects.push(obj);
      selectedId = obj.id;
      markDirty();
      requestRender();
      openEditor(obj, true);
    }

    /* ---------- inline text / note editor ---------- */
    var editorEl = null;
    function openEditor(obj, isNew) {
      closeEditor(false);
      editing = { obj: obj, isNew: isNew, before: snapshot() };
      var b = objectBounds(obj);
      var s = toScreen(b.x, b.y);
      editorEl = el('div', 'wb-editor');
      var ta = document.createElement('textarea');
      ta.value = obj.text || '';
      ta.placeholder = obj.type === 'note' ? 'Write on the sticky…' : 'Type text…';
      ta.setAttribute('aria-label', obj.type === 'note' ? 'Sticky note text' : 'Text');
      ta.rows = obj.type === 'note' ? 5 : 3;
      var row = el('div', 'wb-editor-row');
      var cancelBtn = btn('btn btn-ghost', 'Cancel', 'Cancel editing (Esc)', function () { closeEditor(false); });
      var doneBtn = btn('btn btn-primary', 'Done', 'Finish editing (Ctrl+Enter)', function () { closeEditor(true); });
      row.appendChild(cancelBtn); row.appendChild(doneBtn);
      editorEl.appendChild(ta); editorEl.appendChild(row);
      editorEl.style.left = clamp(s.x, 6, Math.max(6, cssW - 270)) + 'px';
      editorEl.style.top = clamp(s.y, 6, Math.max(6, cssH - 190)) + 'px';
      if (obj.type === 'note') {
        editorEl.style.background = obj.color;
        ta.style.width = Math.max(190, Math.min(320, obj.w * view.scale - 16)) + 'px';
      } else {
        ta.style.width = '240px';
        ta.style.color = obj.color === '#ffffff' ? '#1c1e26' : obj.color;
        ta.style.fontSize = clamp(obj.font * view.scale, 16, 40) + 'px';
        ta.style.fontWeight = '600';
      }
      ta.addEventListener('keydown', function (e) {
        e.stopPropagation();
        if (e.key === 'Escape') closeEditor(false);
        else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) closeEditor(true);
      });
      wrap.appendChild(editorEl);
      requestRender();
      setTimeout(function () { ta.focus(); ta.select(); }, 30);
    }
    function closeEditor(commit) {
      if (!editing) return;
      var obj = editing.obj, isNew = editing.isNew;
      var ta = editorEl ? editorEl.querySelector('textarea') : null;
      var value = ta ? ta.value : obj.text;
      if (editorEl) editorEl.remove();
      editorEl = null;
      editing = null;
      if (commit) {
        obj.text = value.slice(0, obj.type === 'note' ? 4000 : 2000);
        if (!obj.text.trim()) {
          objects = objects.filter(function (o) { return o.id !== obj.id; });
          if (selectedId === obj.id) selectedId = null;
          if (isNew) undoStack.pop();
        }
        markDirty();
      } else if (isNew) {
        objects = objects.filter(function (o) { return o.id !== obj.id; });
        if (selectedId === obj.id) selectedId = null;
        undoStack.pop();
        markDirty();
      }
      refreshChrome();
      requestRender();
    }

    /* ---------- view controls ---------- */
    function zoomAt(sx, sy, scale) {
      scale = clamp(scale, 0.1, 4);
      var w = toWorld(sx, sy);
      view.scale = scale;
      view.tx = sx - w.x * scale;
      view.ty = sy - w.y * scale;
      refreshChrome();
      requestRender();
      scheduleDraft();
    }
    function zoomStep(factor) { zoomAt(cssW / 2, cssH / 2, view.scale * factor); }
    function resetView() {
      view = { tx: 48, ty: 48, scale: 1 };
      refreshChrome();
      requestRender();
      scheduleDraft();
    }
    function fitContent() {
      var b = contentBounds();
      if (!b) { resetView(); notify('Board is empty — view reset.'); return; }
      var scale = clamp(Math.min(cssW / (b.w + 80), cssH / (b.h + 80)), 0.1, 2);
      view.scale = scale;
      view.tx = cssW / 2 - (b.x + b.w / 2) * scale;
      view.ty = cssH / 2 - (b.y + b.h / 2) * scale;
      refreshChrome();
      requestRender();
      scheduleDraft();
    }

    /* ---------- edit operations ---------- */
    function restoreState(json) {
      try {
        var arr = JSON.parse(json);
        var clean = [];
        if (Array.isArray(arr)) arr.forEach(function (o) { var s = sanitizeObject(o); if (s) clean.push(s); });
        objects = clean;
      } catch (err) { objects = []; }
      if (selectedId && !selected()) selectedId = null;
      markDirty();
      requestRender();
    }
    function undo() {
      if (!undoStack.length) return;
      redoStack.push(snapshot());
      restoreState(undoStack.pop());
      refreshChrome();
    }
    function redo() {
      if (!redoStack.length) return;
      undoStack.push(snapshot());
      restoreState(redoStack.pop());
      refreshChrome();
    }
    function deleteSelected() {
      var o = selected();
      if (!o) return;
      record();
      objects = objects.filter(function (x) { return x.id !== o.id; });
      selectedId = null;
      markDirty();
      requestRender();
    }
    function duplicateSelected() {
      var o = selected();
      if (!o) return;
      record();
      var copy = JSON.parse(JSON.stringify(o));
      copy.id = uid();
      moveObject(copy, 24, 24);
      objects.push(copy);
      selectedId = copy.id;
      markDirty();
      requestRender();
    }
    function clearBoard() {
      if (!objects.length) { notify('Board is already empty.'); return; }
      Sol.UI.confirm({
        title: 'Clear board?',
        body: 'Remove all ' + objects.length + ' objects from “' + boardName + '”? You can undo this.',
        okLabel: 'Clear board', danger: true
      }).then(function (ok) {
        if (!ok || closed) return;
        record();
        objects = [];
        selectedId = null;
        markDirty();
        requestRender();
      });
    }

    /* ---------- FS: boards + draft ---------- */
    function ensureFolder() {
      if (folderId) return folderId;
      var rootNode = fs.root();
      if (!rootNode) return null;
      var kids = rootNode.children || [];
      for (var i = 0; i < kids.length; i++) {
        if (kids[i].type === 'folder' && kids[i].name.toLowerCase() === 'whiteboards') {
          folderId = kids[i].id;
          return folderId;
        }
      }
      var res = fs.createFolder(rootNode.id, 'Whiteboards');
      if (res && res.ok && res.node) { folderId = res.node.id; return folderId; }
      // A file named Whiteboards (or a race): fall back to Documents, then root.
      for (var j = 0; j < kids.length; j++) {
        if (kids[j].type === 'folder' && kids[j].name.toLowerCase() === 'documents') {
          folderId = kids[j].id;
          return folderId;
        }
      }
      folderId = rootNode.id;
      return folderId;
    }
    function boardPayload() {
      return JSON.stringify({
        app: 'solstice-whiteboard', version: 1, name: boardName,
        objects: objects, view: view, savedAt: Date.now()
      });
    }
    function listBoards() {
      var fid = ensureFolder();
      if (!fid) return [];
      return fs.children(fid).filter(function (n) {
        return n.type === 'file' && n.name !== DRAFT_NAME &&
          n.name.toLowerCase().slice(-EXT.length) === EXT;
      }).sort(function (a, b) { return (b.modified || 0) - (a.modified || 0); });
    }
    function displayName(fileName) {
      return fileName.slice(0, fileName.length - EXT.length) || 'Untitled board';
    }
    function findBoardFile(name) {
      var target = (name + EXT).toLowerCase();
      var boards = listBoards();
      for (var i = 0; i < boards.length; i++) {
        if (boards[i].name.toLowerCase() === target) return boards[i];
      }
      return null;
    }
    function scheduleDraft() {
      if (closed) return;
      clearTimeout(draftTimer);
      draftTimer = setTimeout(writeDraft, 600);
    }
    function writeDraft() {
      if (closed && !draftTimer) { /* still allow final flush below */ }
      clearTimeout(draftTimer);
      draftTimer = null;
      var fid = ensureFolder();
      if (!fid) return;
      var payload = JSON.stringify({
        app: 'solstice-whiteboard', version: 1, name: boardName,
        boardFileId: boardFileId, dirty: dirty,
        objects: objects, view: view, savedAt: Date.now()
      });
      if (draftId) {
        var res = fs.write(draftId, payload);
        if (res && res.ok) return;
        draftId = null; // deleted underneath us: recreate
      }
      var kids = fs.children(fid);
      for (var i = 0; i < kids.length; i++) {
        if (kids[i].type === 'file' && kids[i].name === DRAFT_NAME) {
          draftId = kids[i].id;
          fs.write(draftId, payload);
          return;
        }
      }
      var created = fs.createFile(fid, DRAFT_NAME, payload, 'application/json');
      if (created && created.ok && created.node) draftId = created.node.id;
    }
    function loadDraft() {
      var fid = ensureFolder();
      if (!fid) return false;
      var kids = fs.children(fid);
      for (var i = 0; i < kids.length; i++) {
        if (kids[i].type === 'file' && kids[i].name === DRAFT_NAME) {
          draftId = kids[i].id;
          var raw = fs.read(draftId);
          if (!raw) return false;
          var data;
          try { data = JSON.parse(raw); } catch (err) { return false; }
          var clean = sanitizeBoard(data);
          if (!clean) return false;
          objects = clean.objects;
          boardName = clean.name;
          if (clean.view) view = clean.view;
          boardFileId = typeof data.boardFileId === 'string' ? data.boardFileId : null;
          dirty = !!data.dirty;
          return true;
        }
      }
      return false;
    }
    function applyBoard(clean, fileId) {
      objects = clean.objects;
      boardName = clean.name;
      boardFileId = fileId || null;
      if (clean.view) view = clean.view; else view = { tx: 48, ty: 48, scale: 1 };
      selectedId = null;
      undoStack = []; redoStack = [];
      dirty = false;
      refreshChrome();
      requestRender();
      writeDraft();
    }
    function confirmDiscard(actionLabel) {
      if (!dirty) return Promise.resolve(true);
      return Sol.UI.confirm({
        title: 'Unsaved changes',
        body: '“' + boardName + '” has unsaved changes. ' + actionLabel + ' anyway? The autosaved draft will be replaced.',
        okLabel: actionLabel, danger: true
      });
    }
    function newBoard() {
      confirmDiscard('Start a new board').then(function (ok) {
        if (!ok || closed) return;
        applyBoard({ name: 'Untitled board', objects: [], view: null }, null);
        notify('New board. Pick a tool and draw.');
      });
    }
    function cleanBoardName(name) {
      return String(name || '').replace(/[\\/:*?"<>|]/g, '-').trim().slice(0, 80);
    }
    function saveBoard(saveAs) {
      if (boardFileId && !saveAs) {
        var res = fs.write(boardFileId, boardPayload());
        if (res && res.ok) {
          dirty = false;
          refreshChrome();
          writeDraft();
          notify('Saved “' + boardName + '” to Whiteboards.');
          return;
        }
        boardFileId = null; // file vanished: fall through to named save
      }
      Sol.UI.prompt({
        title: saveAs ? 'Save board as' : 'Save board',
        label: 'Board name', value: boardName
      }).then(function (name) {
        if (name == null || closed) return;
        name = cleanBoardName(name);
        if (!name) { notify('Give the board a name first.'); return; }
        var existing = findBoardFile(name);
        if (existing && existing.id !== boardFileId) {
          Sol.UI.confirm({
            title: 'Board already exists',
            body: 'A board named “' + name + '” already exists. Replace it with this one?',
            okLabel: 'Replace', danger: true
          }).then(function (ok) {
            if (!ok || closed) return;
            boardName = name;
            boardFileId = existing.id;
            finishSave(fs.write(boardFileId, boardPayload()));
          });
          return;
        }
        boardName = name;
        var fid = ensureFolder();
        if (!fid) { notify('Could not open the Whiteboards folder.'); return; }
        var created = fs.createFile(fid, name + EXT, boardPayload(), 'application/json');
        if (created && created.ok && created.node) {
          boardFileId = created.node.id;
          finishSave(created);
        } else {
          notify('Save failed: ' + ((created && created.error) || 'unknown error'));
          refreshChrome();
        }
      });
      function finishSave(res) {
        if (res && res.ok) {
          dirty = false;
          refreshChrome();
          writeDraft();
          notify('Saved “' + boardName + '” to Whiteboards.');
        } else {
          notify('Save failed: ' + ((res && res.error) || 'unknown error'));
          refreshChrome();
        }
      }
    }
    function renameBoard() {
      Sol.UI.prompt({ title: 'Rename board', label: 'Board name', value: boardName }).then(function (name) {
        if (name == null || closed) return;
        name = cleanBoardName(name);
        if (!name || name === boardName) return;
        if (boardFileId) {
          var res = fs.rename(boardFileId, name + EXT);
          if (!res || !res.ok) {
            notify('Rename failed: ' + ((res && res.error) || 'name already in use'));
            return;
          }
        }
        boardName = name;
        markDirty();
        refreshChrome();
        notify('Renamed to “' + name + '”.');
      });
    }
    function openBoardFile(node) {
      var raw = fs.read(node.id);
      var data = null;
      try { data = raw ? JSON.parse(raw) : null; } catch (err) { data = null; }
      var clean = sanitizeBoard(data);
      if (!clean) {
        notify('“' + displayName(node.name) + '” is not a readable whiteboard file.');
        return false;
      }
      clean.name = displayName(node.name);
      applyBoard(clean, node.id);
      notify('Opened “' + clean.name + '”.');
      return true;
    }

    /* ---------- panels (Open / Help) ---------- */
    var panelEl = null;
    function closePanel() {
      if (panelEl) { panelEl.remove(); panelEl = null; }
    }
    function showPanel(title, buildBody) {
      closePanel();
      panelEl = el('div', 'wb-panel');
      var card = el('div', 'wb-card');
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-label', title);
      var head = el('div', 'wb-card-head');
      head.appendChild(el('h3', null, title));
      var closeBtn = btn('btn btn-ghost', 'Close', 'Close panel (Esc)', closePanel);
      head.appendChild(closeBtn);
      var body = el('div', 'wb-card-body');
      buildBody(body);
      card.appendChild(head); card.appendChild(body);
      panelEl.appendChild(card);
      panelEl.addEventListener('pointerdown', function (e) { if (e.target === panelEl) closePanel(); });
      root.appendChild(panelEl);
      closeBtn.focus();
    }
    function showOpenPanel() {
      showPanel('Open board', function (body) {
        var boards = listBoards();
        if (!boards.length) {
          body.appendChild(el('p', 'wb-empty', 'No saved boards yet. Draw something, then tap Save — boards live in the Whiteboards folder in Files.'));
        }
        boards.forEach(function (node) {
          var row = el('div', 'wb-row');
          var mainCol = el('div', 'wb-row-main');
          mainCol.appendChild(el('div', 'wb-row-name', displayName(node.name)));
          var when = node.modified
            ? (Sol.fmtDate ? Sol.fmtDate(node.modified) : new Date(node.modified).toLocaleString())
            : '';
          var kb = node.content ? Math.max(1, Math.round(node.content.length / 1024)) + ' KB' : '';
          mainCol.appendChild(el('div', 'wb-row-meta',
            [when, kb, node.id === boardFileId ? 'currently open' : ''].filter(Boolean).join(' · ')));
          row.appendChild(mainCol);
          row.appendChild(btn('btn btn-primary', 'Open', 'Open “' + displayName(node.name) + '”', function () {
            confirmDiscard('Open another board').then(function (ok) {
              if (!ok || closed) return;
              if (openBoardFile(node)) closePanel();
            });
          }));
          row.appendChild(btn('btn btn-ghost', 'Rename', 'Rename “' + displayName(node.name) + '”', function () {
            Sol.UI.prompt({ title: 'Rename board', label: 'Board name', value: displayName(node.name) }).then(function (name) {
              if (name == null || closed) return;
              name = cleanBoardName(name);
              if (!name) return;
              var res = fs.rename(node.id, name + EXT);
              if (!res || !res.ok) { notify('Rename failed: ' + ((res && res.error) || 'name already in use')); return; }
              if (node.id === boardFileId) { boardName = name; refreshChrome(); writeDraft(); }
              showOpenPanel();
            });
          }));
          var del = btn('btn btn-ghost', 'Delete', 'Delete “' + displayName(node.name) + '”', function () {
            Sol.UI.confirm({
              title: 'Delete board?',
              body: 'Delete “' + displayName(node.name) + '” from Whiteboards? This cannot be undone.',
              okLabel: 'Delete board', danger: true
            }).then(function (ok) {
              if (!ok || closed) return;
              var res = fs.remove(node.id);
              if (!res || !res.ok) { notify('Delete failed: ' + ((res && res.error) || 'unknown error')); return; }
              if (node.id === boardFileId) { boardFileId = null; dirty = true; refreshChrome(); writeDraft(); }
              notify('Deleted “' + displayName(node.name) + '”.');
              showOpenPanel();
            });
          });
          del.dataset.destructive = '1';
          row.appendChild(del);
          body.appendChild(row);
        });
        var foot = el('div', 'wb-row');
        foot.appendChild(btn('btn btn-ghost', 'New board', 'Start a fresh board', function () {
          closePanel();
          newBoard();
        }));
        body.appendChild(foot);
      });
    }
    function showHelp() {
      showPanel('Whiteboard help', function (body) {
        var div = el('div', 'wb-help');
        div.innerHTML =
          '<p>Draw with mouse, touch, or pen. Two fingers pan and pinch-zoom; ' +
          'scroll pans, Ctrl+scroll zooms. Boards save to the <strong>Whiteboards</strong> ' +
          'folder in Files, and your work-in-progress draft is autosaved so reopening ' +
          'Whiteboard restores it.</p>' +
          '<table>' +
          '<tr><td>V / H</td><td>Select &amp; move / Pan (or hold Space and drag)</td></tr>' +
          '<tr><td>P / M / G</td><td>Pen / Marker / Highlighter</td></tr>' +
          '<tr><td>E</td><td>Eraser — wipes whole strokes, shapes, text, stickies it touches</td></tr>' +
          '<tr><td>L / A / R / O</td><td>Line / Arrow / Box / Oval (Shift keeps it square or 45°)</td></tr>' +
          '<tr><td>T / N</td><td>Text / Sticky note — tap the board, type, Done. Tap a selected note again to edit it.</td></tr>' +
          '<tr><td>Ctrl+Z / Shift+Ctrl+Z</td><td>Undo / Redo</td></tr>' +
          '<tr><td>Ctrl+S / Ctrl+O / Ctrl+N</td><td>Save / Open / New board</td></tr>' +
          '<tr><td>+ / − / F / 0</td><td>Zoom in / out / Fit content / Reset view</td></tr>' +
          '<tr><td>Delete</td><td>Delete selected object</td></tr>' +
          '<tr><td>Esc</td><td>Close panel, cancel editing, or clear selection</td></tr>' +
          '</table>' +
          '<p>Color, size, fill, and opacity also restyle the selected object. ' +
          'Export PNG downloads the whole board fitted to its content.</p>';
        body.appendChild(div);
      });
    }

    /* ---------- PNG export ---------- */
    function exportPng() {
      var b = contentBounds();
      if (!b) { notify('Nothing to export yet — draw something first.'); return; }
      var pad = 48;
      var w = b.w + pad * 2, h = b.h + pad * 2;
      var scale = clamp(2200 / Math.max(w, h), 0.25, 3);
      var off = document.createElement('canvas');
      off.width = Math.max(2, Math.round(w * scale));
      off.height = Math.max(2, Math.round(h * scale));
      var c = off.getContext('2d');
      c.fillStyle = BOARD_BG;
      c.fillRect(0, 0, off.width, off.height);
      c.save();
      c.scale(scale, scale);
      c.translate(-b.x + pad, -b.y + pad);
      // dot grid
      var spacing = 28;
      c.fillStyle = 'rgba(90,100,130,.30)';
      for (var wx = Math.floor((b.x - pad) / spacing) * spacing; wx <= b.x + b.w + pad; wx += spacing) {
        for (var wy = Math.floor((b.y - pad) / spacing) * spacing; wy <= b.y + b.h + pad; wy += spacing) {
          c.beginPath();
          c.arc(wx, wy, 1.4, 0, Math.PI * 2);
          c.fill();
        }
      }
      objects.forEach(function (o) { drawObject(c, o); });
      c.restore();
      var fileName = cleanBoardName(boardName) || 'whiteboard';
      if (off.toBlob) {
        off.toBlob(function (blob) {
          if (blob) { Sol.download(fileName + '.png', blob, 'image/png'); notify('Exported ' + fileName + '.png'); }
          else notify('PNG export failed in this browser.');
        }, 'image/png');
      } else {
        Sol.download(fileName + '.png', off.toDataURL('image/png'), 'image/png');
      }
    }

    /* ---------- keyboard ---------- */
    function onKeyDown(e) {
      if (closed) return;
      var target = e.target;
      var inRoot = root.contains(target);
      if (!inRoot && target !== document.body) return;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' || target.isContentEditable)) return;
      if (document.querySelector('.dialog-backdrop')) return;
      var mod = e.ctrlKey || e.metaKey;
      var key = e.key;
      if (mod && (key === 'z' || key === 'Z')) {
        e.preventDefault();
        if (e.shiftKey) redo(); else undo();
        return;
      }
      if (mod && (key === 'y' || key === 'Y')) { e.preventDefault(); redo(); return; }
      if (mod && (key === 's' || key === 'S')) { e.preventDefault(); saveBoard(false); return; }
      if (mod && (key === 'o' || key === 'O')) { e.preventDefault(); showOpenPanel(); return; }
      if (mod && (key === 'n' || key === 'N')) { e.preventDefault(); newBoard(); return; }
      if (mod || e.altKey) return;
      if (key === 'Escape') {
        if (panelEl) closePanel();
        else if (editing) closeEditor(false);
        else { selectedId = null; refreshChrome(); requestRender(); }
        return;
      }
      if (key === ' ' && (target === canvas || target === root)) {
        e.preventDefault();
        if (!spaceDown) { spaceDown = true; canvas.classList.add('wb-pan'); }
        return;
      }
      if (key === 'Delete' || key === 'Backspace') {
        if (selectedId) { e.preventDefault(); deleteSelected(); }
        return;
      }
      if (key === '+' || key === '=') { zoomStep(1.25); return; }
      if (key === '-' || key === '_') { zoomStep(1 / 1.25); return; }
      if (key === '0') { resetView(); return; }
      if (key === '?') { showHelp(); return; }
      var upper = key.length === 1 ? key.toUpperCase() : '';
      if (upper === 'F') { fitContent(); return; }
      for (var i = 0; i < TOOLS.length; i++) {
        if (TOOLS[i].key === upper) { setTool(TOOLS[i].id); return; }
      }
    }
    function onKeyUp(e) {
      if (e.key === ' ' && spaceDown) {
        spaceDown = false;
        if (tool !== 'pan') canvas.classList.remove('wb-pan');
      }
    }
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);

    /* Style controls: snapshot before discrete changes so undo is exact.
       The setters above are referenced by the button handlers through the
       closure binding, so wrapping them here wraps every control. */
    var rawSetColor = setColor, rawSetFill = setFill;
    setColor = function (c, fromCustom) {
      if (fromCustom) { rawSetColor(c, fromCustom); return; }
      styleChange(function () { rawSetColor(c, fromCustom); });
    };
    setFill = function (v) { styleChange(function () { rawSetFill(v); }); };
    var rawSetSize = setSize;
    setSize = function (v, fromSlider) {
      if (fromSlider) {
        if (selected() && !sliderRecorded) { record(); sliderRecorded = true; }
        rawSetSize(v, fromSlider);
      } else {
        styleChange(function () { rawSetSize(v, fromSlider); });
      }
    };
    opSlider.addEventListener('pointerdown', function () {
      if (selected() && !sliderRecorded) { record(); sliderRecorded = true; }
    });
    customColor.addEventListener('pointerdown', function () {
      if (selected() && !sliderRecorded) { record(); sliderRecorded = true; }
    });
    customColor.addEventListener('change', function () { sliderRecorded = false; });

    /* ---------- boot ---------- */
    loadDraft();
    setTool('pen');
    refreshChrome();
    requestAnimationFrame(resizeCanvas);

    return {
      el: root,
      canClose: function () { return true; }, // draft autosave preserves work
      onResize: function () { resizeCanvas(); },
      onArgs: function (args) {
        if (args && args.fileId) {
          var node = fs.get ? fs.get(args.fileId) : null;
          if (node && node.type === 'file') openBoardFile(node);
        }
      },
      onClose: function () {
        writeDraft();
        closed = true;
        clearTimeout(draftTimer);
        if (rafId) cancelAnimationFrame(rafId);
        if (ro) ro.disconnect();
        document.removeEventListener('keydown', onKeyDown);
        document.removeEventListener('keyup', onKeyUp);
        styleEl.remove();
      }
    };
  }

  Sol.registerApp({
    id: 'whiteboard', title: 'Whiteboard', icon: 'whiteboard', category: 'Create',
    keywords: 'whiteboard draw sketch board sticky notes brainstorm diagram',
    width: 1000, height: 680, singleton: true, fill: true,
    create: createWhiteboard
  });
})();
