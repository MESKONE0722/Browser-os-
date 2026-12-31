/* SolsticeOS — apps-d.js (Frontend 5)
   Calculator, Clock, Weather, Mail, Maps, Code Editor, Spreadsheet.
   Contracts: PLAN.md §2/§8. No eval anywhere; all user strings escaped
   via textContent or Sol.esc. */
(function () {
  'use strict';

  /* ---------- shared helpers ---------- */
  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function btn(cls, label, aria) {
    var b = h('button', cls, label);
    b.type = 'button';
    if (aria) b.setAttribute('aria-label', aria);
    return b;
  }
  function esc(s) {
    if (window.Sol && Sol.esc) return Sol.esc(String(s == null ? '' : s));
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function uid(p) { return (p || 'id') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }
  function fmtNum(n) {
    if (!isFinite(n)) return 'Error';
    if (Object.is(n, -0)) n = 0;
    var a = Math.abs(n);
    if (a !== 0 && (a >= 1e15 || a < 1e-9)) return String(n); /* scientific; parser reads it back */
    var r = Math.round(n * 1e10) / 1e10;
    return String(r);
  }

  /* FS helpers — tolerate sync or Promise returns, node-or-string reads. */
  function fsOf(ctx) { return (ctx && ctx.fs) || (window.Sol && Sol.FS) || null; }
  async function fsChildren(fs, id) {
    if (!fs || !fs.children) return [];
    var list = await fs.children(id);
    if (!Array.isArray(list)) return [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (typeof c === 'string') { var n = fs.get ? await fs.get(c) : null; if (n) out.push(n); }
      else if (c) out.push(c);
    }
    return out;
  }
  async function fsRoot(fs) {
    if (!fs) return null;
    if (fs.root) { var r = await fs.root(); if (r) return r; }
    if (fs.get) { var g = await fs.get('root'); if (g) return g; }
    return null;
  }
  async function fsFindFolder(ctx, name) {
    var fs = fsOf(ctx); if (!fs) return null;
    var root = await fsRoot(fs); if (!root) return null;
    var kids = await fsChildren(fs, root.id);
    for (var i = 0; i < kids.length; i++)
      if (kids[i].type === 'folder' && kids[i].name.toLowerCase() === name.toLowerCase()) return kids[i];
    return null;
  }
  async function fsEnsureFolder(ctx, name) {
    var fs = fsOf(ctx); if (!fs) return null;
    var found = await fsFindFolder(ctx, name);
    if (found) return found;
    var root = await fsRoot(fs); if (!root || !fs.createFolder) return null;
    var res = await fs.createFolder(root.id, name);
    if (res && res.node) return res.node;
    return fsFindFolder(ctx, name);
  }
  async function fsFindFile(ctx, folderName, fileName) {
    var fs = fsOf(ctx); if (!fs) return null;
    var folder = await fsFindFolder(ctx, folderName); if (!folder) return null;
    var kids = await fsChildren(fs, folder.id);
    for (var i = 0; i < kids.length; i++)
      if (kids[i].type !== 'folder' && kids[i].name.toLowerCase() === fileName.toLowerCase()) return kids[i];
    return null;
  }
  async function fsReadNode(ctx, node) {
    var fs = fsOf(ctx); if (!node) return null;
    if (fs && fs.read) {
      var r = await fs.read(node.id);
      if (typeof r === 'string') return r;
      if (r && typeof r.content === 'string') return r.content;
    }
    return typeof node.content === 'string' ? node.content : null;
  }
  async function fsReadFile(ctx, folderName, fileName) {
    var node = await fsFindFile(ctx, folderName, fileName);
    return node ? fsReadNode(ctx, node) : null;
  }
  async function fsWriteFile(ctx, folderName, fileName, content) {
    var fs = fsOf(ctx);
    if (!fs) return { ok: false, error: 'Filesystem unavailable' };
    try {
      var existing = await fsFindFile(ctx, folderName, fileName);
      if (existing && fs.write) {
        var w = await fs.write(existing.id, content);
        if (w && w.ok === false) return w;
        return { ok: true, node: existing };
      }
      var folder = await fsEnsureFolder(ctx, folderName);
      if (!folder) return { ok: false, error: 'Folder unavailable' };
      var res = await fs.createFile(folder.id, fileName, content);
      if (res && res.ok === false) return res;
      return { ok: true, node: res && res.node };
    } catch (e) { return { ok: false, error: String(e && e.message || e) }; }
  }
  async function fsListFiles(ctx, folderName) {
    var folder = await fsFindFolder(ctx, folderName);
    if (!folder) return [];
    var kids = await fsChildren(fsOf(ctx), folder.id);
    return kids.filter(function (n) { return n.type !== 'folder'; });
  }

  /* ---------- scoped styles (prefixed; shared .btn/.field etc. still used) ---------- */
  function injectStyle() {
    if (document.getElementById('sol-apps-d-style')) return;
    var s = document.createElement('style');
    s.id = 'sol-apps-d-style';
    s.textContent = [
      '.ad-root{display:flex;flex-direction:column;height:100%;min-height:0;color:var(--ink,#eee);font-size:14px;container-type:inline-size}',
      '.ad-root *{box-sizing:border-box}',
      '.ad-scroll{flex:1;min-height:0;overflow:auto;padding:14px}',
      '.ad-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
      '.ad-grow{flex:1;min-width:0}',
      '.ad-muted{opacity:.72;font-size:12px}',
      '.ad-card{border:1px solid var(--glass-border,rgba(255,255,255,.25));border-radius:12px;padding:12px;background:rgba(255,255,255,.06)}',
      '.ad-input{background:rgba(0,0,0,.18);color:inherit;border:1px solid var(--glass-border,rgba(255,255,255,.3));border-radius:10px;padding:8px 10px;font-size:16px;min-height:40px}',
      '.ad-input:focus{outline:2px solid var(--accent,#7fd4ff);outline-offset:1px}',
      'select.ad-input option{color:#111}',
      '.ad-seg{display:inline-flex;gap:4px;flex-wrap:wrap}',
      '.ad-seg button{border:1px solid var(--glass-border,rgba(255,255,255,.3));background:rgba(255,255,255,.06);color:inherit;border-radius:999px;padding:7px 14px;cursor:pointer;min-height:36px;font-size:13px}',
      '.ad-seg button[aria-pressed="true"]{background:var(--accent,#7fd4ff);color:#10222e;font-weight:700}',
      /* calculator */
      '.calc-display{text-align:right;padding:16px 14px 10px;border-radius:12px;background:rgba(0,0,0,.22);border:1px solid var(--glass-border,rgba(255,255,255,.25));min-height:92px}',
      '.calc-expr{font-size:15px;opacity:.75;min-height:20px;word-break:break-all}',
      '.calc-val{font-size:38px;font-weight:700;word-break:break-all;line-height:1.15}',
      '.calc-val.calc-err{color:#ff8a7a}',
      '.calc-keys{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-top:12px}',
      '.calc-key{min-height:47px;border-radius:12px;border:1px solid var(--glass-border,rgba(255,255,255,.25));background:rgba(255,255,255,.07);color:inherit;font-size:18px;cursor:pointer}',
      '.calc-key:hover{background:rgba(255,255,255,.16)}',
      '.calc-key:active{transform:scale(.97)}',
      '.calc-op{background:rgba(127,212,255,.16);font-weight:700}',
      '.calc-eq{background:var(--accent,#7fd4ff);color:#10222e;font-weight:800}',
      '.calc-tape{margin-top:12px;max-height:120px;overflow:auto;font-size:13px}',
      '.calc-tape div{display:flex;justify-content:space-between;gap:10px;padding:5px 2px;border-bottom:1px solid rgba(255,255,255,.12);cursor:pointer;background:none;border-left:0;border-right:0;border-top:0;color:inherit;width:100%;text-align:left}',
      /* clock */
      '.clock-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px}',
      '.clock-city{font-size:15px;font-weight:700}.clock-time{font-size:30px;font-weight:700;font-variant-numeric:tabular-nums}',
      '.clock-cal{display:grid;grid-template-columns:repeat(7,1fr);gap:5px}',
      '.clock-cal div,.clock-cal button{text-align:center;padding:9px 0;border-radius:9px;background:rgba(255,255,255,.05);font-variant-numeric:tabular-nums;color:inherit;border:0;font-size:14px;min-height:38px}',
      '.clock-cal button{cursor:pointer}.clock-cal button:hover{background:rgba(127,212,255,.25)}',
      '.clock-cal button.clock-sel{outline:2px solid var(--accent,#7fd4ff);outline-offset:-2px}',
      '.clock-cal .clock-dow{background:none;font-weight:700;opacity:.75;font-size:12px}',
      '.clock-cal .clock-today{background:var(--accent,#7fd4ff);color:#10222e;font-weight:800}',
      '.clock-cal .clock-dim{opacity:.35}',
      '.clock-big{font-size:52px;font-weight:800;text-align:center;font-variant-numeric:tabular-nums;padding:18px 0}',
      /* weather */
      '.wx-hero{display:flex;gap:18px;align-items:center;flex-wrap:wrap}',
      '.wx-temp{font-size:60px;font-weight:800;line-height:1}',
      '.wx-strip{display:flex;gap:8px;overflow-x:auto;padding:4px 0}',
      '.wx-hour{min-width:76px;text-align:center}',
      '.wx-days{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px}',
      /* mail */
      '.mail-layout{display:flex;flex:1;min-height:0}',
      '.mail-folders{width:170px;flex:none;border-right:1px solid var(--glass-border,rgba(255,255,255,.2));padding:12px;display:flex;flex-direction:column;gap:5px;overflow:auto}',
      '.mail-folder{display:flex;justify-content:space-between;align-items:center;gap:6px;width:100%;text-align:left;background:none;border:0;color:inherit;padding:9px 10px;border-radius:9px;cursor:pointer;font-size:14px;min-height:40px}',
      '.mail-folder[aria-pressed="true"]{background:rgba(127,212,255,.2);font-weight:700}',
      '.mail-badge{background:var(--accent,#7fd4ff);color:#10222e;border-radius:999px;padding:0 8px;font-size:12px;font-weight:800}',
      '.mail-list{width:300px;flex:none;border-right:1px solid var(--glass-border,rgba(255,255,255,.2));display:flex;flex-direction:column;min-height:0}',
      '.mail-item{display:block;width:100%;text-align:left;background:none;border:0;border-bottom:1px solid rgba(255,255,255,.12);color:inherit;padding:11px 13px;cursor:pointer}',
      '.mail-item[aria-pressed="true"]{background:rgba(127,212,255,.16)}',
      '.mail-item .mail-subj{font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.mail-item.mail-unread .mail-subj::before{content:"● ";color:var(--accent,#7fd4ff)}',
      '.mail-snip{opacity:.7;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.mail-pane{flex:1;min-width:0;overflow:auto;padding:16px}',
      '.mail-body{white-space:pre-wrap;word-break:break-word;line-height:1.55;margin-top:12px}',
      '.mail-field{width:100%;margin-bottom:9px}',
      'textarea.mail-field{min-height:180px;resize:vertical;font-family:inherit}',
      '.mail-back{display:none}',
      '.mail-listhead{display:none}',
      /* single-pane mail when the window (or viewport) is narrow: one pane at a time, back buttons navigate */
      '@container (max-width:680px){.mail-layout{position:relative}.mail-folders,.mail-list,.mail-pane{width:100%;flex:1 1 auto;border-right:0}.mail-layout[data-view="folders"] .mail-list,.mail-layout[data-view="folders"] .mail-pane,.mail-layout[data-view="list"] .mail-folders,.mail-layout[data-view="list"] .mail-pane,.mail-layout[data-view="pane"] .mail-folders,.mail-layout[data-view="pane"] .mail-list{display:none}.mail-back{display:inline-flex}.mail-listhead{display:flex}}',
      '@media(max-width:680px){.mail-folders,.mail-list,.mail-pane{width:100%;flex:1 1 auto;border-right:0}.mail-layout[data-view="folders"] .mail-list,.mail-layout[data-view="folders"] .mail-pane,.mail-layout[data-view="list"] .mail-folders,.mail-layout[data-view="list"] .mail-pane,.mail-layout[data-view="pane"] .mail-folders,.mail-layout[data-view="pane"] .mail-list{display:none}.mail-back{display:inline-flex}.mail-listhead{display:flex}}',
      /* maps */
      '.maps-wrap{position:relative;flex:1;min-height:0;overflow:hidden;border-radius:0 0 12px 12px}',
      '.maps-canvas{position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:grab}',
      '.maps-canvas:active{cursor:grabbing}',
      '.maps-zoom{position:absolute;right:12px;top:12px;display:flex;flex-direction:column;gap:6px}',
      '.maps-zoom button{width:42px;height:42px;border-radius:11px;border:1px solid rgba(0,0,0,.25);background:rgba(255,255,255,.92);color:#17303f;font-size:20px;cursor:pointer;font-weight:700}',
      '.maps-card{position:absolute;left:12px;bottom:12px;max-width:300px;background:rgba(255,255,255,.95);color:#17303f;border-radius:13px;padding:13px;box-shadow:0 8px 28px rgba(0,0,0,.3)}',
      '.maps-label{position:absolute;left:12px;top:12px;background:rgba(0,0,0,.45);color:#fff;border-radius:999px;padding:4px 11px;font-size:12px}',
      '.maps-saved{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:0 14px 10px}',
      '.maps-chip{border:1px solid var(--glass-border,rgba(255,255,255,.3));background:rgba(255,255,255,.08);color:inherit;border-radius:999px;padding:6px 12px;cursor:pointer;min-height:34px;font-size:13px}',
      /* code */
      '.code-tabs{display:flex;gap:4px;align-items:center;flex-wrap:wrap;padding:0 14px 8px}',
      '.code-tab{display:inline-flex;align-items:center;gap:2px;border:1px solid var(--glass-border,rgba(255,255,255,.25));border-radius:9px 9px 0 0;background:rgba(255,255,255,.05)}',
      '.code-tab[aria-selected="true"]{background:rgba(127,212,255,.22);font-weight:700}',
      '.code-tab button{background:none;border:0;color:inherit;cursor:pointer;padding:7px 6px;min-height:34px;font-size:13px}',
      '.code-main{display:flex;flex:1;min-height:0}',
      '.code-edit{display:flex;flex:1.15;min-width:0;border-right:1px solid var(--glass-border,rgba(255,255,255,.2))}',
      '.code-lines{padding:12px 8px;text-align:right;opacity:.55;font:13px/1.5 ui-monospace,Menlo,Consolas,monospace;overflow:hidden;min-width:44px;user-select:none}',
      '.code-area{flex:1;min-width:0;background:rgba(0,0,0,.25);color:inherit;border:0;resize:none;padding:12px;font:13px/1.5 ui-monospace,Menlo,Consolas,monospace;font-size:16px;outline:none}',
      '.code-right{display:flex;flex-direction:column;flex:1;min-width:0}',
      '.code-frame{flex:1;min-height:120px;border:0;background:#fff;width:100%}',
      '.code-console{height:130px;overflow:auto;padding:9px 12px;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;background:rgba(0,0,0,.3);white-space:pre-wrap;word-break:break-word}',
      '.code-console .code-err{color:#ff9a8a}',
      '@media(max-width:720px){.code-main{flex-direction:column}.code-edit{border-right:0;border-bottom:1px solid rgba(255,255,255,.2)}}',
      /* sheet */
      '.sheet-wrap{flex:1;min-height:0;overflow:auto}',
      '.sheet-table{border-collapse:collapse;font-size:13px}',
      '.sheet-table th,.sheet-table td{border:1px solid rgba(255,255,255,.18);padding:0;min-width:86px}',
      '.sheet-table th{background:rgba(255,255,255,.1);padding:6px;text-align:center;position:sticky;top:0;z-index:1}',
      '.sheet-table th.sheet-rowh{left:0;min-width:40px}',
      '.sheet-cell{width:100%;border:0;background:transparent;color:inherit;padding:7px 8px;font-size:16px;outline:none}',
      '.sheet-cell:focus{background:rgba(127,212,255,.18);box-shadow:inset 0 0 0 2px var(--accent,#7fd4ff)}',
      '.sheet-num{text-align:right;font-variant-numeric:tabular-nums}'
    ].join('\n');
    document.head.appendChild(s);
  }

  /* ---------- safe arithmetic parser (shared: calculator + spreadsheet) ----------
     Grammar: expr := term (('+'|'-') term)* ; term := factor (('*'|'/'|'%') factor)*
     factor := ('-'|'+') factor | primary ('%' postfix handled by caller for calc)
     primary := number | '(' expr ')' | ident | FUNC '(' args ')'
     resolveIdent(name) -> number (throws on error); resolveRange(a,b) -> [numbers] */
  function parseArithmetic(src, resolveIdent, resolveRange) {
    var s = String(src), i = 0, depth = 0;
    if (s.length > 2000) throw new Error('Syntax');
    function peek() { while (i < s.length && /\s/.test(s[i])) i++; return s[i]; }
    function err(m) { throw new Error(m || 'Syntax'); }
    function expr() {
      var v = term();
      for (;;) { var c = peek(); if (c === '+') { i++; v += term(); } else if (c === '-') { i++; v -= term(); } else return v; }
    }
    function term() {
      var v = factor();
      for (;;) {
        var c = peek();
        if (c === '*') { i++; v *= factor(); }
        else if (c === '/') { i++; var d = factor(); if (d === 0) err('#DIV/0!'); v /= d; }
        else if (c === '%') { i++; var m = factor(); if (m === 0) err('#DIV/0!'); v %= m; }
        else if (c === '(') { v *= factor(); } /* implicit multiplication: 2(3+1) */
        else return v;
      }
    }
    function factor() {
      if (++depth > 120) { depth--; err('Syntax'); } /* nested parens/unary cannot overflow the stack */
      try {
        var c = peek();
        if (c === '-') { i++; return -factor(); }
        if (c === '+') { i++; return factor(); }
        return primary();
      } finally { depth--; }
    }
    function primary() {
      var c = peek();
      if (c === '(') { i++; var v = expr(); if (peek() !== ')') err('Missing )'); i++; return v; }
      if (c != null && /[0-9.]/.test(c)) {
        var m = /^[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?/.exec(s.slice(i));
        if (!m) err('Bad number');
        i += m[0].length; return parseFloat(m[0]);
      }
      if (c != null && /[A-Za-z_]/.test(c)) {
        var idm = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
        var name = idm[0].toUpperCase(); i += idm[0].length;
        if (peek() === '(') {
          i++;
          var vals = [];
          if (peek() !== ')') {
            for (;;) {
              /* range A1:A5 only inside functions */
              var save = i;
              var rm = /^\s*([A-Za-z]+\d+)\s*:\s*([A-Za-z]+\d+)/.exec(s.slice(i));
              if (rm && resolveRange) { i += rm[0].length; vals = vals.concat(resolveRange(rm[1].toUpperCase(), rm[2].toUpperCase())); }
              else { i = save; vals.push(expr()); }
              if (peek() === ',') { i++; continue; }
              break;
            }
          }
          if (peek() !== ')') err('Missing )'); i++;
          if (!vals.length) err('#VALUE!');
          if (name === 'SUM') return vals.reduce(function (a, b) { return a + b; }, 0);
          if (name === 'AVG' || name === 'AVERAGE') return vals.reduce(function (a, b) { return a + b; }, 0) / vals.length;
          if (name === 'MIN') return Math.min.apply(null, vals);
          if (name === 'MAX') return Math.max.apply(null, vals);
          if (name === 'COUNT') return vals.length;
          if (name === 'ABS') return Math.abs(vals[0]);
          if (name === 'SQRT') { if (vals[0] < 0) err('#VALUE!'); return Math.sqrt(vals[0]); }
          if (name === 'ROUND') {
            var places = vals.length > 1 ? Math.max(-6, Math.min(10, Math.round(vals[1]))) : 0;
            var f = Math.pow(10, places);
            return Math.round(vals[0] * f) / f;
          }
          err('#NAME?');
        }
        if (!resolveIdent) err('#NAME?');
        return resolveIdent(name);
      }
      err('Syntax');
    }
    var out = expr();
    if (peek() != null) err('Syntax');
    if (typeof out !== 'number' || isNaN(out)) err('#VALUE!');
    return out;
  }

  /* ================= 1) Calculator ================= */
  function createCalculator(ctx) {
    injectStyle();
    var el = h('div', 'ad-root');
    el.tabIndex = 0;
    el.setAttribute('aria-label', 'Calculator. Type numbers and operators, Enter equals.');
    var wrap = h('div', 'ad-scroll');
    var disp = h('div', 'calc-display');
    var exprEl = h('div', 'calc-expr', '');
    var valEl = h('div', 'calc-val', '0');
    valEl.setAttribute('aria-live', 'polite');
    disp.append(exprEl, valEl);
    var keys = h('div', 'calc-keys');
    var tapeTitle = h('div', 'ad-row');
    var memEl = h('span', 'ad-muted', '');
    tapeTitle.append(h('strong', '', 'History'), h('span', 'ad-muted ad-grow', 'tap an entry to reuse its result'), memEl);
    var clearTape = btn('btn btn-ghost', 'Clear history');
    tapeTitle.append(clearTape);
    var tape = h('div', 'calc-tape');
    tape.style.marginTop = '12px';
    wrap.append(disp, keys, tapeTitle, tape);
    el.append(wrap);

    var expr = '', justEvaled = false, history = [], memory = 0, alive = true;
    function settingGet(key, fallback) {
      try { return ctx.settings && ctx.settings.get ? ctx.settings.get(key, fallback) : fallback; }
      catch (e) { return fallback; }
    }
    function settingSet(key, value) {
      try { if (ctx.settings && ctx.settings.set) ctx.settings.set(key, value); } catch (e) {}
    }
    var savedHistory = settingGet('calculator.history', []);
    if (Array.isArray(savedHistory)) {
      history = savedHistory.filter(function (it) {
        return it && typeof it.e === 'string' && typeof it.v === 'number' && isFinite(it.v);
      }).slice(0, 30);
    }
    var savedMemory = settingGet('calculator.memory', 0);
    if (typeof savedMemory === 'number' && isFinite(savedMemory)) memory = savedMemory;
    function paintMemory() { memEl.textContent = memory !== 0 ? 'M = ' + fmtNum(memory) : ''; }
    function show(main, sub, isErr) {
      valEl.textContent = main;
      valEl.classList.toggle('calc-err', !!isErr);
      exprEl.textContent = sub || '';
    }
    function render() { show(expr === '' ? '0' : expr.replace(/\*/g, '×').replace(/\//g, '÷').replace(/-/g, '−'), justEvaled ? exprEl.textContent : ''); }
    function currentValue() {
      if (!expr) return 0;
      return parseArithmetic(expr, null, null);
    }
    function renderTape() {
      tape.textContent = '';
      history.forEach(function (item) {
        var row = btn('', '', 'Reuse result ' + fmtNum(item.v));
        var a = h('span', '', item.e.replace(/\*/g, '×').replace(/\//g, '÷'));
        var b = h('strong', '', '= ' + fmtNum(item.v));
        row.append(a, b);
        row.addEventListener('click', function () { expr = fmtNum(item.v); justEvaled = false; render(); el.focus(); });
        tape.append(row);
      });
    }
    function pushHistory(e, v) {
      history.unshift({ e: e, v: v });
      if (history.length > 30) history.pop();
      settingSet('calculator.history', history);
      renderTape();
    }
    clearTape.addEventListener('click', function () {
      history = []; settingSet('calculator.history', []); renderTape();
    });
    renderTape(); paintMemory();

    function inputDigit(d) {
      if (expr.length > 500) return;
      if (justEvaled) { expr = ''; justEvaled = false; }
      if (d === '.') {
        var tail = expr.split(/[+\-*/()]/).pop();
        if (tail.indexOf('.') >= 0) return;
        if (!tail) expr += '0';
      }
      expr += d; render();
    }
    function inputOp(op) {
      justEvaled = false;
      if (!expr && op !== '-') expr = '0';
      if (/[+\-*/]$/.test(expr) && op !== '-') expr = expr.slice(0, -1);
      expr += op; render();
    }
    function equals() {
      if (!expr) return;
      try {
        var v = currentValue();
        if (!isFinite(v)) throw new Error('Overflow');
        pushHistory(expr, v);
        exprEl.textContent = expr.replace(/\*/g, '×').replace(/\//g, '÷') + ' =';
        expr = fmtNum(v); justEvaled = true;
        show(fmtNum(v), exprEl.textContent);
      } catch (e) {
        show('Error', e.message === '#DIV/0!' ? 'Cannot divide by zero' : 'Invalid expression', true);
        expr = ''; justEvaled = false;
      }
    }
    function unary(fn, label) {
      try {
        var v = currentValue();
        var r = fn(v);
        if (!isFinite(r) || isNaN(r)) throw new Error('Domain');
        pushHistory(label.replace('x', '(' + fmtNum(v) + ')'), r);
        expr = fmtNum(r); justEvaled = true;
        show(fmtNum(r), label.replace('x', fmtNum(v)));
      } catch (e) { show('Error', 'Invalid for this value', true); expr = ''; }
    }
    function percent() {
      /* 200+10% = 220, 200-10% = 180, 50% = 0.5, 200*10% = 20 */
      if (/e[+-]/i.test(expr)) { unary(function (v) { return v / 100; }, 'x%'); return; }
      var m = /^(.*?)([+\-])(\d+(?:\.\d*)?|\.\d+)$/.exec(expr);
      if (m && m[1] && !/[+\-*/(]$/.test(m[1])) {
        try {
          var base = parseArithmetic(m[1], null, null);
          var part = base * parseFloat(m[3]) / 100;
          expr = m[1] + m[2] + fmtNum(part); justEvaled = false; render(); return;
        } catch (e) { /* fall through */ }
      }
      var tail = /(\d+(?:\.\d*)?|\.\d+)$/.exec(expr);
      if (tail) {
        expr = expr.slice(0, expr.length - tail[1].length) + fmtNum(parseFloat(tail[1]) / 100);
        justEvaled = false; render(); return;
      }
      unary(function (v) { return v / 100; }, 'x%');
    }
    function memoryAct(a) {
      try {
        if (a === 'mc') memory = 0;
        else if (a === 'mr') {
          var v = fmtNum(memory);
          if (justEvaled || !expr) expr = v;
          else if (/[+\-*/(]$/.test(expr)) expr += v;
          else expr = v;
          justEvaled = false; render();
        }
        else if (a === 'mplus') memory += currentValue();
        else if (a === 'mminus') memory -= currentValue();
        if (!isFinite(memory)) throw new Error('Overflow');
        settingSet('calculator.memory', memory); paintMemory();
        if (a !== 'mr') show(expr === '' ? '0' : expr.replace(/\*/g, '×').replace(/\//g, '÷'),
          memory !== 0 ? 'Memory = ' + fmtNum(memory) : 'Memory cleared');
      } catch (e) { show('Error', 'Invalid for this value', true); }
    }
    function act(a) {
      if (/^[0-9.]$/.test(a)) return inputDigit(a);
      if ('+-*/'.indexOf(a) >= 0) return inputOp(a);
      switch (a) {
        case '=': equals(); break;
        case 'C': expr = ''; justEvaled = false; show('0', ''); break;
        case 'CE': expr = expr.replace(/([0-9.]+)$/, ''); render(); break;
        case 'back': expr = expr.slice(0, -1); justEvaled = false; render(); break;
        case '(': if (justEvaled) { expr = ''; justEvaled = false; } expr += '('; render(); break;
        case ')': expr += ')'; render(); break;
        case '%': percent(); break;
        case 'mc': case 'mr': case 'mplus': case 'mminus': memoryAct(a); break;
        case 'pi':
          if (justEvaled) { expr = ''; justEvaled = false; }
          if (/[0-9.)]$/.test(expr)) expr += '*';
          expr += String(Math.PI); render(); break;
        case 'neg': unary(function (v) { return -v; }, '−(x)'); break;
        case 'sqrt': unary(function (v) { if (v < 0) throw new Error('Domain'); return Math.sqrt(v); }, '√x'); break;
        case 'sq': unary(function (v) { return v * v; }, 'x²'); break;
        case 'inv': unary(function (v) { if (v === 0) throw new Error('Domain'); return 1 / v; }, '1/x'); break;
      }
    }
    var layout = [
      ['C', 'C', 'op'], ['CE', 'CE', 'op'], ['⌫', 'back', 'op'], ['(', '(', 'op'], [')', ')', 'op'],
      ['√', 'sqrt', 'op'], ['x²', 'sq', 'op'], ['1/x', 'inv', 'op'], ['%', '%', 'op'], ['÷', '/', 'op'],
      ['7', '7'], ['8', '8'], ['9', '9'], ['±', 'neg', 'op'], ['×', '*', 'op'],
      ['4', '4'], ['5', '5'], ['6', '6'], ['−', '-', 'op'], ['+', '+', 'op'],
      ['1', '1'], ['2', '2'], ['3', '3'], ['0', '0'], ['.', '.'],
      ['MC', 'mc', 'op'], ['MR', 'mr', 'op'], ['M+', 'mplus', 'op'], ['M−', 'mminus', 'op'], ['π', 'pi', 'op'],
      ['=', '=', 'eq']
    ];
    layout.forEach(function (k) {
      var b = btn('calc-key' + (k[2] === 'op' ? ' calc-op' : k[2] === 'eq' ? ' calc-eq' : ''), k[0], 'Calculator ' + k[0]);
      if (k[1] === '=') b.style.gridColumn = 'span 5';
      b.addEventListener('click', function () { act(k[1]); el.focus(); });
      keys.append(b);
    });
    function onKey(e) {
      var k = e.key, handled = true;
      if (/^[0-9.]$/.test(k) || '+-*/()'.indexOf(k) >= 0) act(k);
      else if (k === 'Enter' || k === '=') act('=');
      else if (k === 'Backspace') act('back');
      else if (k === 'Escape') act('C'); /* clear here; do not bubble to the shell */
      else if (k === '%') act('%');
      else handled = false;
      if (handled) { e.preventDefault(); e.stopPropagation(); }
    }
    el.addEventListener('keydown', onKey);
    el.addEventListener('pointerdown', function () { el.focus(); });
    setTimeout(function () { if (alive && el.isConnected) { try { el.focus(); } catch (e) {} } }, 50);
    return { el: el, onClose: function () { alive = false; el.removeEventListener('keydown', onKey); } };
  }

  /* ================= 2) Clock ================= */
  function createClock(ctx) {
    injectStyle();
    var el = h('div', 'ad-root');
    var bar = h('div', 'toolbar ad-row'); bar.style.padding = '10px 14px 0';
    var seg = h('div', 'ad-seg seg'); seg.setAttribute('role', 'tablist');
    bar.append(seg);
    var body = h('div', 'ad-scroll');
    el.append(bar, body);
    var timers = [], tab = 'world';
    function hour12() { /* read live: Settings may change while Clock is open */
      try { return !(ctx.settings && ctx.settings.get && ctx.settings.get('clock24', false)); }
      catch (e) { return true; }
    }
    var fmtCache = {};
    function formatter(tz, kind) {
      var key = tz + '|' + kind + '|' + hour12();
      if (!fmtCache[key]) {
        fmtCache[key] = kind === 'time'
          ? new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: hour12(), timeZone: tz })
          : new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz });
      }
      return fmtCache[key];
    }
    function every(ms, fn) { fn(); var id = setInterval(fn, ms); timers.push(id); return id; }
    function clearTimers() { timers.forEach(clearInterval); timers = []; }

    var tabs = [['world', 'World'], ['calendar', 'Calendar'], ['stopwatch', 'Stopwatch'], ['timer', 'Timer']];
    var tabBtns = {};
    tabs.forEach(function (t) {
      var b = btn('', t[1]); b.setAttribute('role', 'tab');
      b.addEventListener('click', function () { showTab(t[0]); });
      tabBtns[t[0]] = b; seg.append(b);
    });

    function showWorld() {
      var localTz = 'UTC';
      try { localTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) {}
      var cities = [
        ['You (' + localTz.replace(/_/g, ' ') + ')', localTz],
        ['Boston', 'America/New_York'], ['San Juan', 'America/Puerto_Rico'],
        ['Santo Domingo', 'America/Santo_Domingo'], ['London', 'Europe/London'],
        ['Tokyo', 'Asia/Tokyo'], ['Sydney', 'Australia/Sydney']
      ];
      var grid = h('div', 'clock-grid');
      var refs = cities.map(function (c) {
        var card = h('div', 'ad-card card');
        var name = h('div', 'clock-city', c[0]);
        var time = h('div', 'clock-time', '--:--');
        var date = h('div', 'ad-muted', '');
        card.append(name, time, date); grid.append(card);
        return { tz: c[1], time: time, date: date };
      });
      body.append(grid);
      every(1000, function () {
        var now = new Date();
        refs.forEach(function (r) {
          try {
            r.time.textContent = formatter(r.tz, 'time').format(now);
            r.date.textContent = formatter(r.tz, 'date').format(now);
          } catch (e) { r.time.textContent = now.toLocaleTimeString(); }
        });
      });
    }

    function showCalendar() {
      var cursor = new Date(); cursor.setDate(1);
      var head = h('div', 'ad-row');
      var prev = btn('btn', '‹ Prev', 'Previous month');
      var next = btn('btn', 'Next ›', 'Next month');
      var todayBtn = btn('btn btn-ghost', 'Today');
      var title = h('strong', 'ad-grow', ''); title.style.textAlign = 'center'; title.style.fontSize = '18px';
      head.append(prev, title, todayBtn, next);
      var grid = h('div', 'clock-cal'); grid.style.marginTop = '12px';
      var detail = h('p', 'ad-muted', 'Tap a day for details.');
      detail.setAttribute('aria-live', 'polite');
      body.append(head, grid, detail);
      function render() {
        var y = cursor.getFullYear(), m = cursor.getMonth();
        title.textContent = cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
        grid.textContent = '';
        ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].forEach(function (d) { grid.append(h('div', 'clock-dow', d)); });
        var first = new Date(y, m, 1).getDay();
        var days = new Date(y, m + 1, 0).getDate();
        var prevDays = new Date(y, m, 0).getDate();
        var now = new Date();
        for (var i = first - 1; i >= 0; i--) grid.append(h('div', 'clock-dim', String(prevDays - i)));
        for (var d = 1; d <= days; d++) {
          (function (day) {
            var isToday = day === now.getDate() && m === now.getMonth() && y === now.getFullYear();
            var cell = btn(isToday ? 'clock-today' : '', String(day), 'Select day ' + day);
            cell.title = new Date(y, m, day).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
            cell.addEventListener('click', function () {
              grid.querySelectorAll('.clock-sel').forEach(function (n) { n.classList.remove('clock-sel'); });
              cell.classList.add('clock-sel');
              var picked = new Date(y, m, day);
              var startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
              var diff = Math.round((picked - startToday) / 86400000);
              detail.textContent = picked.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) +
                (diff === 0 ? ' — today.' : diff > 0 ? ' — in ' + diff + (diff === 1 ? ' day.' : ' days.')
                  : ' — ' + (-diff) + (diff === -1 ? ' day ago.' : ' days ago.'));
            });
            grid.append(cell);
          })(d);
        }
        var total = first + days, tail = (7 - (total % 7)) % 7;
        for (var t = 1; t <= tail; t++) grid.append(h('div', 'clock-dim', String(t)));
      }
      prev.addEventListener('click', function () { cursor.setMonth(cursor.getMonth() - 1); render(); });
      next.addEventListener('click', function () { cursor.setMonth(cursor.getMonth() + 1); render(); });
      todayBtn.addEventListener('click', function () { cursor = new Date(); cursor.setDate(1); render(); });
      render();
    }

    /* stopwatch state survives tab switches within the window */
    var sw = { running: false, startAt: 0, elapsed: 0, laps: [] };
    function fmtSw(ms) {
      var t = Math.floor(ms / 10), cs = t % 100, s = Math.floor(t / 100) % 60, m = Math.floor(t / 6000);
      return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(cs).padStart(2, '0');
    }
    function showStopwatch() {
      var big = h('div', 'clock-big', fmtSw(sw.elapsed));
      var row = h('div', 'ad-row'); row.style.justifyContent = 'center';
      var startBtn = btn('btn btn-primary', sw.running ? 'Pause' : 'Start');
      var lapBtn = btn('btn', 'Lap');
      var resetBtn = btn('btn btn-ghost', 'Reset');
      row.append(startBtn, lapBtn, resetBtn);
      var lapList = h('div', ''); lapList.style.marginTop = '14px';
      body.append(big, row, lapList);
      function renderLaps() {
        lapList.textContent = '';
        sw.laps.forEach(function (lap, idx) {
          var r = h('div', 'ad-row ad-card'); r.style.marginBottom = '6px';
          r.append(h('span', 'ad-grow', 'Lap ' + (idx + 1)), h('strong', '', fmtSw(lap)));
          lapList.append(r);
        });
      }
      renderLaps();
      var swInt = null;
      function swPaint() {
        big.textContent = fmtSw(sw.elapsed + (sw.running ? performance.now() - sw.startAt : 0));
      }
      function swSyncInterval() { /* no 31ms wakeups while paused */
        if (sw.running && !swInt) { swInt = setInterval(swPaint, 31); timers.push(swInt); }
        if (!sw.running && swInt) { clearInterval(swInt); swInt = null; }
      }
      swPaint(); swSyncInterval();
      startBtn.addEventListener('click', function () {
        if (sw.running) { sw.elapsed += performance.now() - sw.startAt; sw.running = false; startBtn.textContent = 'Start'; }
        else { sw.startAt = performance.now(); sw.running = true; startBtn.textContent = 'Pause'; }
        swPaint(); swSyncInterval();
      });
      lapBtn.addEventListener('click', function () {
        sw.laps.push(sw.elapsed + (sw.running ? performance.now() - sw.startAt : 0)); renderLaps();
      });
      resetBtn.addEventListener('click', function () {
        sw = { running: false, startAt: 0, elapsed: 0, laps: [] };
        startBtn.textContent = 'Start'; swSyncInterval(); swPaint(); renderLaps();
      });
    }

    var tm = { running: false, endAt: 0, remain: 0, total: 0, alarmId: null, done: false };
    var timerPaint = null; /* set while the Timer tab is visible */
    function cancelAlarm() { if (tm.alarmId) { clearTimeout(tm.alarmId); tm.alarmId = null; } }
    function fireTimer() {
      if (!tm.running) return;
      tm.running = false; tm.remain = 0; tm.done = true; tm.alarmId = null;
      beep();
      if (timerPaint) timerPaint();
    }
    function scheduleAlarm() {
      cancelAlarm();
      if (tm.running) tm.alarmId = setTimeout(fireTimer, Math.max(0, tm.endAt - Date.now()));
    }
    function beep() {
      try {
        var audio = ctx.audio || (window.Sol && Sol.Audio);
        if (audio) {
          if (audio.ensure) audio.ensure();
          var t0 = audio.now ? audio.now() : 0;
          [0, 0.35, 0.7].forEach(function (off) {
            audio.note({ freq: 880, time: t0 + off, dur: 0.28, type: 'sine', gain: 0.25 });
          });
        }
      } catch (e) { /* alarm still notifies */ }
      if (ctx.notify) ctx.notify('Timer done', 'Your SolsticeOS timer finished.');
    }
    function showTimer() {
      var big = h('div', 'clock-big', '00:00');
      var setRow = h('div', 'ad-row'); setRow.style.justifyContent = 'center';
      var mm = h('input', 'ad-input field'); mm.type = 'number'; mm.min = '0'; mm.max = '999'; mm.value = '5';
      mm.style.width = '90px'; mm.setAttribute('aria-label', 'Timer minutes'); mm.id = uid('timer-min');
      var ss = h('input', 'ad-input field'); ss.type = 'number'; ss.min = '0'; ss.max = '59'; ss.value = '0';
      ss.style.width = '90px'; ss.setAttribute('aria-label', 'Timer seconds'); ss.id = uid('timer-sec');
      var mmLabel = h('label', '', 'Minutes'); mmLabel.htmlFor = mm.id;
      var ssLabel = h('label', '', 'Seconds'); ssLabel.htmlFor = ss.id;
      setRow.append(mmLabel, mm, ssLabel, ss);
      var presetRow = h('div', 'ad-seg seg'); presetRow.style.justifyContent = 'center';
      presetRow.style.display = 'flex'; presetRow.style.marginTop = '10px';
      [1, 5, 10, 25].forEach(function (mins) {
        var pb = btn('', mins + ' min', 'Set timer to ' + mins + ' minutes');
        pb.addEventListener('click', function () {
          if (tm.running) return;
          mm.value = String(mins); ss.value = '0';
          tm.remain = 0; tm.done = false;
          status.textContent = 'Timer set to ' + mins + ' minute' + (mins === 1 ? '' : 's') + ' — press Start timer.';
          paint();
        });
        presetRow.append(pb);
      });
      var row = h('div', 'ad-row'); row.style.justifyContent = 'center'; row.style.marginTop = '12px';
      var startBtn = btn('btn btn-primary', tm.running ? 'Pause' : tm.remain > 0 ? 'Resume' : 'Start timer');
      var resetBtn = btn('btn btn-ghost', 'Reset');
      row.append(startBtn, resetBtn);
      var status = h('p', 'ad-muted', 'Set minutes and seconds, then Start. The alarm keeps running if you switch tabs or close Clock, and beeps with a notification at zero.');
      status.style.textAlign = 'center';
      body.append(big, setRow, presetRow, row, status);
      function fmt(ms) {
        var s = Math.max(0, Math.ceil(ms / 1000));
        return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
      }
      function paint() {
        var remain = tm.running ? tm.endAt - Date.now() : tm.remain;
        big.textContent = fmt(remain);
        if (tm.done) { startBtn.textContent = 'Start timer'; status.textContent = 'Time up!'; }
        else if (tm.running) { startBtn.textContent = 'Pause'; }
        if (tm.running && remain <= 0) fireTimer();
      }
      timerPaint = paint;
      every(200, paint);
      startBtn.addEventListener('click', function () {
        if (tm.running) {
          tm.remain = Math.max(0, tm.endAt - Date.now()); tm.running = false;
          cancelAlarm(); startBtn.textContent = 'Resume'; status.textContent = 'Timer paused.'; return;
        }
        if (tm.remain <= 0) {
          var mins = Math.max(0, Math.min(999, parseInt(mm.value, 10) || 0));
          var secs = Math.max(0, Math.min(59, parseInt(ss.value, 10) || 0));
          tm.remain = (mins * 60 + secs) * 1000; tm.total = tm.remain;
          if (tm.remain <= 0) { status.textContent = 'Set a time above zero first.'; return; }
        }
        tm.endAt = Date.now() + tm.remain; tm.running = true; tm.done = false;
        scheduleAlarm(); /* app-level: fires even off the Timer tab */
        startBtn.textContent = 'Pause'; status.textContent = 'Timer running…';
        try { var a = ctx.audio || Sol.Audio; if (a && a.ensure) a.ensure(); } catch (e) {}
        paint();
      });
      resetBtn.addEventListener('click', function () {
        cancelAlarm();
        tm.running = false; tm.endAt = 0; tm.remain = 0; tm.total = 0; tm.done = false;
        startBtn.textContent = 'Start timer'; status.textContent = 'Timer reset.'; paint();
      });
      paint();
    }

    function showTab(name) {
      tab = name; clearTimers(); timerPaint = null; body.textContent = '';
      tabs.forEach(function (t) { tabBtns[t[0]].setAttribute('aria-pressed', String(t[0] === name)); });
      if (name === 'world') showWorld();
      else if (name === 'calendar') showCalendar();
      else if (name === 'stopwatch') showStopwatch();
      else showTimer();
    }
    showTab(ctx.args && ctx.args.tab && tabBtns[ctx.args.tab] ? ctx.args.tab : 'world');
    return {
      el: el,
      /* tab intervals die with the window; a running timer alarm deliberately
         survives so it still beeps + notifies (like Mail's auto-reply) */
      onClose: function () { clearTimers(); timerPaint = null; },
      onArgs: function (args) { if (args && args.tab && tabBtns[args.tab]) showTab(args.tab); }
    };
  }

  /* ================= 3) Weather ================= */
  var WX_CODES = {
    0: ['Clear sky', '☀'], 1: ['Mainly clear', '🌤'], 2: ['Partly cloudy', '⛅'], 3: ['Overcast', '☁'],
    45: ['Fog', '🌫'], 48: ['Rime fog', '🌫'], 51: ['Light drizzle', '🌦'], 53: ['Drizzle', '🌦'],
    55: ['Dense drizzle', '🌦'], 56: ['Freezing drizzle', '🌦'], 57: ['Freezing drizzle', '🌦'],
    61: ['Light rain', '🌧'], 63: ['Rain', '🌧'], 65: ['Heavy rain', '🌧'], 66: ['Freezing rain', '🌧'],
    67: ['Freezing rain', '🌧'], 71: ['Light snow', '🌨'], 73: ['Snow', '🌨'], 75: ['Heavy snow', '❄'],
    77: ['Snow grains', '🌨'], 80: ['Light showers', '🌦'], 81: ['Showers', '🌧'], 82: ['Violent showers', '⛈'],
    85: ['Snow showers', '🌨'], 86: ['Snow showers', '🌨'], 95: ['Thunderstorm', '⛈'],
    96: ['Thunderstorm, hail', '⛈'], 99: ['Thunderstorm, hail', '⛈']
  };
  function wxLabel(code) { return WX_CODES[code] || ['Unknown', '🌡']; }

  /* Weather times are kept as the searched city's wall-clock labels, never
     parsed as viewer-local Dates: Open-Meteo (timezone=auto) returns naive
     local ISO strings, so slicing the hour/date fields is the only correct
     reading for a city in another timezone (and across DST). */
  function hourLabel(hour, hour12) {
    if (!hour12) return String(hour).padStart(2, '0') + ':00';
    var suffix = hour < 12 ? 'AM' : 'PM';
    var h12 = hour % 12; if (h12 === 0) h12 = 12;
    return h12 + ' ' + suffix;
  }
  function weekdayLabel(y, m, d) {
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short' });
  }

  function simulatedWeather(city) {
    var seed = 0;
    for (var i = 0; i < city.length; i++) seed = (seed * 31 + city.charCodeAt(i)) >>> 0;
    function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
    var base = 8 + rnd() * 18, now = new Date(), hourly = [], daily = [];
    for (var k = 0; k < 12; k++) {
      var t = new Date(now.getTime() + k * 3600000);
      hourly.push({ hour: t.getHours(), temp: base + Math.sin((t.getHours() - 9) / 24 * Math.PI * 2) * 5 + rnd() * 2, code: [0, 1, 2, 3, 61][Math.floor(rnd() * 5)] });
    }
    for (var d = 0; d < 5; d++) {
      var day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d);
      var hi = base + 4 + rnd() * 6;
      daily.push({ y: day.getFullYear(), m: day.getMonth() + 1, d: day.getDate(), hi: hi, lo: hi - 7 - rnd() * 4, code: [0, 1, 2, 3, 61, 80][Math.floor(rnd() * 6)] });
    }
    return {
      simulated: true, city: city, query: city, temp: hourly[0].temp, feels: hourly[0].temp - 1.5,
      humidity: Math.round(45 + rnd() * 40), windKmh: Math.round(4 + rnd() * 22),
      code: hourly[0].code, hourly: hourly, daily: daily,
      localTime: String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0'),
      timezone: 'your timezone'
    };
  }

  function fetchJSON(url, ms) {
    return new Promise(function (resolve, reject) {
      var ctrl = ('AbortController' in window) ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctrl) ctrl.abort(); reject(new Error('timeout')); }, ms || 6000);
      fetch(url, ctrl ? { signal: ctrl.signal } : undefined)
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (j) { clearTimeout(timer); resolve(j); })
        .catch(function (e) { clearTimeout(timer); reject(e); });
    });
  }

  function createWeather(ctx) {
    injectStyle();
    var el = h('div', 'ad-root');
    function settingGet(key, fallback) {
      try { return ctx.settings && ctx.settings.get ? ctx.settings.get(key, fallback) : fallback; }
      catch (e) { return fallback; }
    }
    function settingSet(key, value) {
      try { if (ctx.settings && ctx.settings.set) ctx.settings.set(key, value); } catch (e) {}
    }
    var bar = h('div', 'toolbar ad-row'); bar.style.padding = '12px 14px 0';
    var input = h('input', 'ad-input field ad-grow');
    input.type = 'search'; input.placeholder = 'Search a city…';
    input.setAttribute('aria-label', 'City search');
    var searchBtn = btn('btn btn-primary', 'Search');
    var refreshBtn = btn('btn btn-ghost', 'Refresh', 'Refresh weather');
    var unitSeg = h('div', 'ad-seg seg');
    var cBtn = btn('', '°C', 'Celsius'); var fBtn = btn('', '°F', 'Fahrenheit');
    unitSeg.append(cBtn, fBtn);
    bar.append(input, searchBtn, refreshBtn, unitSeg);
    var body = h('div', 'ad-scroll');
    el.append(bar, body);

    var unit = settingGet('weather.unit', 'C') === 'F' ? 'F' : 'C';
    var data = null, alive = true, loadSeq = 0, notice = '';
    var startCity = (ctx.args && ctx.args.city) || settingGet('weather.city', 'Boston') || 'Boston';
    input.value = startCity;
    function conv(c) { return unit === 'C' ? Math.round(c) : Math.round(c * 9 / 5 + 32); }
    function deg(c) { return conv(c) + '°' + unit; }
    function windLabel(kmh) {
      return unit === 'C' ? Math.round(kmh) + ' km/h' : Math.round(kmh * 0.621371) + ' mph';
    }

    function render() {
      cBtn.setAttribute('aria-pressed', String(unit === 'C'));
      fBtn.setAttribute('aria-pressed', String(unit === 'F'));
      body.textContent = '';
      if (notice) body.append(h('p', 'ad-muted', notice));
      if (!data) { if (!notice) body.append(h('p', 'ad-muted', 'Loading weather…')); return; }
      var hour12 = true;
      try { hour12 = !(ctx.settings && ctx.settings.get && ctx.settings.get('clock24', false)); } catch (e) {}
      var lab = wxLabel(data.code);
      var hero = h('div', 'ad-card card wx-hero');
      var left = h('div', 'ad-grow');
      left.append(h('div', '', data.city));
      var cityEl = left.firstChild; cityEl.style.fontSize = '22px'; cityEl.style.fontWeight = '700';
      left.append(h('div', 'ad-muted', lab[0] + (data.simulated ? ' · Simulated (offline)' : ' · Live from Open-Meteo')));
      left.append(h('div', 'ad-muted', 'Local time ' + data.localTime + ' · ' + data.timezone));
      left.append(h('div', 'ad-muted', 'Feels like ' + deg(data.feels) + ' · Humidity ' + data.humidity + '% · Wind ' + windLabel(data.windKmh)));
      var big = h('div', 'wx-temp', lab[1] + ' ' + deg(data.temp));
      hero.append(left, big);
      body.append(hero);
      if (data.simulated) {
        body.append(h('p', 'ad-muted', 'Simulated (offline) — live weather could not be reached, so this is sample data for ' + data.city + ', not a real forecast.'));
      }
      body.append(h('h3', '', 'Next hours (city local time)'));
      var strip = h('div', 'wx-strip');
      data.hourly.forEach(function (hr, idx) {
        var card = h('div', 'ad-card card wx-hour');
        card.append(
          h('div', 'ad-muted', idx === 0 ? 'Now' : hourLabel(hr.hour, hour12)),
          h('div', '', wxLabel(hr.code)[1]),
          h('strong', '', deg(hr.temp))
        );
        strip.append(card);
      });
      body.append(strip, h('h3', '', '5-day forecast'));
      var days = h('div', 'wx-days');
      data.daily.forEach(function (d, idx) {
        var card = h('div', 'ad-card card');
        card.style.textAlign = 'center';
        card.append(
          h('div', '', idx === 0 ? 'Today' : weekdayLabel(d.y, d.m, d.d)),
          h('div', '', wxLabel(d.code)[1] + ' ' + wxLabel(d.code)[0]),
          h('strong', '', deg(d.hi)),
          h('div', 'ad-muted', 'Low ' + deg(d.lo))
        );
        days.append(card);
      });
      body.append(days);
      body.append(h('p', 'ad-muted', 'The sky behind this window follows your local time of day — weather here is for the searched city, in that city\'s timezone.'));
    }

    async function load(city) {
      city = (city || '').trim() || 'Boston';
      var seq = ++loadSeq; /* only the newest search may land */
      notice = '';
      body.textContent = ''; body.append(h('p', 'ad-muted', 'Loading weather for ' + city + '…'));
      try {
        var geo = await fetchJSON('https://geocoding-api.open-meteo.com/v1/search?name=' +
          encodeURIComponent(city) + '&count=1&language=en&format=json', 6000);
        if (!alive || seq !== loadSeq) return;
        if (!geo || !Array.isArray(geo.results)) throw new Error('bad geocoding response');
        if (!geo.results.length) {
          notice = 'No city matches “' + city + '”. Check the spelling and search again.';
          render();
          return;
        }
        var place = geo.results[0];
        var fc = await fetchJSON('https://api.open-meteo.com/v1/forecast?latitude=' + place.latitude +
          '&longitude=' + place.longitude +
          '&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m' +
          '&hourly=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min' +
          '&forecast_days=6&timezone=auto', 6000);
        if (!alive || seq !== loadSeq) return;
        if (!fc || !fc.current || !fc.hourly || !Array.isArray(fc.hourly.time) ||
            !Array.isArray(fc.hourly.temperature_2m) || !fc.daily || !Array.isArray(fc.daily.time)) {
          throw new Error('bad forecast response');
        }
        /* Anchor "now" in the city's own wall clock: current.time and
           hourly.time share the same naive local format, so a lexicographic
           comparison picks the right hour in any viewer timezone. */
        var nowLocal = String(fc.current.time || '');
        var nowIdx = 0;
        fc.hourly.time.forEach(function (t, i) { if (String(t) <= nowLocal) nowIdx = i; });
        var todayLocal = nowLocal.slice(0, 10);
        var daily = [];
        fc.daily.time.forEach(function (t, i) {
          var ds = String(t).slice(0, 10);
          if (ds < todayLocal || daily.length >= 5) return;
          daily.push({
            y: parseInt(ds.slice(0, 4), 10), m: parseInt(ds.slice(5, 7), 10), d: parseInt(ds.slice(8, 10), 10),
            hi: fc.daily.temperature_2m_max[i], lo: fc.daily.temperature_2m_min[i], code: fc.daily.weather_code[i]
          });
        });
        data = {
          simulated: false, query: city,
          city: place.name + (place.admin1 ? ', ' + place.admin1 : '') + (place.country ? ', ' + place.country : ''),
          temp: fc.current.temperature_2m, feels: fc.current.apparent_temperature,
          humidity: Math.round(fc.current.relative_humidity_2m), windKmh: fc.current.wind_speed_10m,
          code: fc.current.weather_code,
          localTime: nowLocal.slice(11, 16) || '--:--',
          timezone: String(fc.timezone || place.timezone || 'local').replace(/_/g, ' '),
          hourly: fc.hourly.time.slice(nowIdx, nowIdx + 12).map(function (t, i) {
            return {
              hour: parseInt(String(t).slice(11, 13), 10) || 0,
              temp: fc.hourly.temperature_2m[nowIdx + i], code: fc.hourly.weather_code[nowIdx + i]
            };
          }),
          daily: daily
        };
        settingSet('weather.city', city);
      } catch (e) {
        if (!alive || seq !== loadSeq) return;
        data = simulatedWeather(city);
      }
      render();
    }
    searchBtn.addEventListener('click', function () { load(input.value); });
    refreshBtn.addEventListener('click', function () { load((data && data.query) || input.value); });
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') load(input.value); });
    cBtn.addEventListener('click', function () { unit = 'C'; settingSet('weather.unit', unit); render(); });
    fBtn.addEventListener('click', function () { unit = 'F'; settingSet('weather.unit', unit); render(); });
    load(startCity);
    return {
      el: el,
      onClose: function () { alive = false; loadSeq++; },
      onArgs: function (args) {
        if (args && args.city) { input.value = args.city; load(args.city); }
      }
    };
  }

  /* ================= 4) Mail ================= */
  function mailSeed(userName) {
    var now = Date.now();
    return [
      { id: uid('m'), folder: 'Inbox', from: 'SolsticeOS Team', to: userName, subject: 'Welcome to SolsticeOS',
        body: 'Welcome aboard!\n\nThis Mail app is a local simulation — everything stays on this device in Documents/Mail.json. Compose a message, send it, and watch for an automatic reply.\n\n— The SolsticeOS Team',
        ts: now - 3600000 * 5, read: false },
      { id: uid('m'), folder: 'Inbox', from: 'Sky Watch', to: userName, subject: 'Tonight: clear skies at dusk',
        body: 'The one sky over your desktop turns amber around sunset tonight. Open Settings to scrub the time of day and watch every window change tint.\n\n— Sky Watch',
        ts: now - 3600000 * 26, read: false },
      { id: uid('m'), folder: 'Inbox', from: 'Studio Notes', to: userName, subject: 'Try the Studio step sequencer',
        body: 'Tip: open Studio, press play, and toggle steps on the drum rows. You can export your loop as a WAV file when it grooves.',
        ts: now - 3600000 * 50, read: true },
      { id: uid('m'), folder: 'Inbox', from: 'Files', to: userName, subject: 'Your documents are backed up locally',
        body: 'Documents, Pictures and Projects live in your per-user filesystem. Mail you send is saved to Sent, drafts stay in Drafts until you send them.',
        ts: now - 3600000 * 74, read: true }
    ];
  }

  function createMail(ctx) {
    injectStyle();
    var el = h('div', 'ad-root');
    /* core passes ctx.user as the username string; tolerate an object too */
    var userName = (typeof ctx.user === 'string' && ctx.user) ||
      (ctx.user && (ctx.user.name || ctx.user.username)) || 'you';
    var identity = userName + '@solstice.local';
    var bar = h('div', 'toolbar ad-row'); bar.style.padding = '10px 14px';
    var composeBtn = btn('btn btn-primary', '✎ Compose');
    var search = h('input', 'ad-input field ad-grow');
    search.type = 'search'; search.placeholder = 'Search this folder…'; search.setAttribute('aria-label', 'Search mail');
    bar.append(composeBtn, search);
    var layout = h('div', 'mail-layout');
    layout.dataset.view = 'list'; /* narrow windows show one pane at a time */
    var foldersEl = h('div', 'mail-folders sidebar');
    var listWrap = h('div', 'mail-list');
    var listHead = h('div', 'mail-listhead ad-row');
    listHead.style.padding = '10px 12px 0';
    var foldersBackBtn = btn('btn btn-ghost mail-back', '‹ Folders');
    listHead.append(foldersBackBtn);
    var listEl = h('div', '');
    listEl.style.overflow = 'auto'; listEl.style.flex = '1'; listEl.style.minHeight = '0';
    listWrap.append(listHead, listEl);
    var pane = h('div', 'mail-pane');
    layout.append(foldersEl, listWrap, pane);
    function setView(v) { layout.dataset.view = v; }
    foldersBackBtn.addEventListener('click', function () { setView('folders'); });
    function backBtn() {
      var b = btn('btn btn-ghost mail-back', '‹ Messages');
      b.style.marginBottom = '10px';
      b.addEventListener('click', function () { setView('list'); });
      return b;
    }
    function showPaneMessage(text) {
      pane.textContent = '';
      pane.append(backBtn(), h('p', 'ad-muted', text));
    }
    el.append(bar, layout);

    var FOLDERS = ['Inbox', 'Sent', 'Drafts', 'Trash'];
    var messages = [], folder = 'Inbox', selectedId = null, alive = true, replyTimers = [];

    async function persist() {
      var res = await fsWriteFile(ctx, 'Documents', 'Mail.json', JSON.stringify({ v: 1, messages: messages }, null, 2));
      if (res && res.ok === false && ctx.notify) ctx.notify('Mail', 'Could not save: ' + (res.error || 'storage error'));
    }
    function sanitize(list) {
      var seenIds = {}, out = [];
      list.forEach(function (m) {
        if (!m || typeof m !== 'object') return;
        var id = typeof m.id === 'string' && m.id && !seenIds[m.id] ? m.id : uid('m');
        seenIds[id] = true;
        out.push({
          id: id,
          folder: FOLDERS.indexOf(m.folder) >= 0 ? m.folder : 'Inbox',
          from: String(m.from == null ? '' : m.from),
          to: String(m.to == null ? '' : m.to),
          subject: String(m.subject == null ? '' : m.subject),
          body: String(m.body == null ? '' : m.body),
          ts: typeof m.ts === 'number' && isFinite(m.ts) ? m.ts : Date.now(),
          read: !!m.read
        });
      });
      return out;
    }
    async function load() {
      var raw = await fsReadFile(ctx, 'Documents', 'Mail.json');
      if (raw) {
        try {
          var parsed = JSON.parse(raw);
          if (parsed && Array.isArray(parsed.messages)) { messages = sanitize(parsed.messages); return; }
          throw new Error('unexpected shape');
        } catch (e) {
          /* never silently destroy a corrupt store: keep a backup copy */
          await fsWriteFile(ctx, 'Documents', 'Mail.backup.json', raw);
          if (ctx.notify) ctx.notify('Mail', 'Mail.json was unreadable; backed up to Documents/Mail.backup.json.');
        }
      }
      messages = mailSeed(userName);
      await persist();
    }
    function inFolder(f) {
      var q = search.value.trim().toLowerCase();
      return messages.filter(function (m) {
        if (m.folder !== f) return false;
        if (!q) return true;
        return (m.from + ' ' + m.to + ' ' + m.subject + ' ' + m.body).toLowerCase().indexOf(q) >= 0;
      }).sort(function (a, b) { return b.ts - a.ts; });
    }
    function unread(f) { return messages.filter(function (m) { return m.folder === f && !m.read; }).length; }

    function renderFolders() {
      foldersEl.textContent = '';
      FOLDERS.forEach(function (f) {
        var b = btn('mail-folder', '', f + ' folder');
        b.setAttribute('aria-pressed', String(folder === f));
        b.append(h('span', '', f));
        var n = unread(f);
        if (n) b.append(h('span', 'mail-badge', String(n)));
        b.addEventListener('click', function () { folder = f; selectedId = null; render(); setView('list'); });
        foldersEl.append(b);
      });
      var markReadBtn = btn('btn btn-ghost', 'Mark folder read');
      markReadBtn.addEventListener('click', async function () {
        var changed = false;
        messages.forEach(function (m) { if (m.folder === folder && !m.read) { m.read = true; changed = true; } });
        if (changed) await persist();
        render();
      });
      foldersEl.append(markReadBtn);
      var note = h('p', 'ad-muted', 'Signed in as ' + identity + '. Local simulation — saved to Documents/Mail.json.');
      foldersEl.append(note);
    }
    function renderList() {
      listEl.textContent = '';
      var items = inFolder(folder);
      if (!items.length) { listEl.append(h('p', 'ad-muted', 'No messages here.')); listEl.firstChild.style.padding = '14px'; return; }
      items.forEach(function (m) {
        var b = btn('mail-item' + (m.read ? '' : ' mail-unread'), '', 'Open message: ' + m.subject);
        b.setAttribute('aria-pressed', String(selectedId === m.id));
        var top = h('div', 'ad-row');
        top.append(h('strong', 'ad-grow', folder === 'Sent' || folder === 'Drafts' ? ('To: ' + (m.to || '—')) : m.from),
          h('span', 'ad-muted', new Date(m.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })));
        b.append(top, h('div', 'mail-subj', m.subject || '(no subject)'), h('div', 'mail-snip', m.body.replace(/\s+/g, ' ').slice(0, 90)));
        b.addEventListener('click', function () { openMessage(m); });
        listEl.append(b);
      });
    }
    function render() { renderFolders(); renderList(); }

    function openMessage(m) {
      selectedId = m.id;
      setView('pane');
      if (m.folder === 'Drafts') { showCompose(m); render(); return; }
      if (!m.read) { m.read = true; persist(); }
      render();
      pane.textContent = '';
      pane.append(backBtn());
      var subj = h('h2', '', m.subject || '(no subject)'); subj.style.margin = '0 0 6px';
      pane.append(subj);
      pane.append(h('div', 'ad-muted', 'From: ' + m.from + '  ·  To: ' + m.to));
      pane.append(h('div', 'ad-muted', new Date(m.ts).toLocaleString()));
      var actions = h('div', 'ad-row'); actions.style.marginTop = '12px';
      var replyBtn = btn('btn', 'Reply');
      var unreadBtn = btn('btn btn-ghost', 'Mark unread');
      var delBtn = btn('btn btn-ghost', m.folder === 'Trash' ? 'Delete forever' : 'Move to Trash');
      if (m.folder === 'Trash') delBtn.setAttribute('data-destructive', '1');
      actions.append(replyBtn, unreadBtn, delBtn);
      pane.append(actions, h('div', 'mail-body', m.body));
      replyBtn.addEventListener('click', function () {
        showCompose(null, { to: m.from, subject: /^re:/i.test(m.subject) ? m.subject : 'Re: ' + m.subject,
          body: '\n\n— On ' + new Date(m.ts).toLocaleString() + ', ' + m.from + ' wrote:\n' + m.body.split('\n').map(function (l) { return '> ' + l; }).join('\n') });
      });
      unreadBtn.addEventListener('click', function () { m.read = false; persist(); render(); });
      delBtn.addEventListener('click', async function () {
        if (m.folder === 'Trash') {
          if (window.Sol && Sol.UI && Sol.UI.confirm) {
            var ok = await Sol.UI.confirm({ title: 'Delete forever?', body: 'This message will be permanently deleted.', danger: true });
            if (!ok) return;
          }
          messages = messages.filter(function (x) { return x.id !== m.id; });
        } else { m.folder = 'Trash'; }
        selectedId = null; await persist(); render();
        showPaneMessage('Message deleted.');
        setView('list');
      });
    }

    function showCompose(draft, prefill) {
      setView('pane');
      pane.textContent = '';
      pane.append(backBtn());
      pane.append(h('h2', '', draft ? 'Edit draft' : 'New message'));
      pane.append(h('p', 'ad-muted', 'From: ' + identity));
      var to = h('input', 'ad-input field mail-field'); to.placeholder = 'To'; to.setAttribute('aria-label', 'Recipient');
      to.value = draft ? draft.to : (prefill && prefill.to) || '';
      var subj = h('input', 'ad-input field mail-field'); subj.placeholder = 'Subject'; subj.setAttribute('aria-label', 'Subject');
      subj.value = draft ? draft.subject : (prefill && prefill.subject) || '';
      var bodyTa = h('textarea', 'ad-input field mail-field'); bodyTa.placeholder = 'Write your message…';
      bodyTa.setAttribute('aria-label', 'Message body');
      bodyTa.value = draft ? draft.body : (prefill && prefill.body) || '';
      var actions = h('div', 'ad-row');
      var sendBtn = btn('btn btn-primary', 'Send');
      var draftBtn = btn('btn', 'Save draft');
      var discardBtn = btn('btn btn-ghost', 'Discard');
      actions.append(sendBtn, draftBtn, discardBtn);
      var status = h('p', 'ad-muted', '');
      pane.append(to, subj, bodyTa, actions, status);
      to.focus();

      draftBtn.addEventListener('click', async function () {
        if (draft) { draft.to = to.value; draft.subject = subj.value; draft.body = bodyTa.value; draft.ts = Date.now(); }
        else messages.unshift({ id: uid('m'), folder: 'Drafts', from: userName, to: to.value, subject: subj.value, body: bodyTa.value, ts: Date.now(), read: true });
        await persist(); folder = 'Drafts'; selectedId = null; render();
        showPaneMessage('Draft saved.');
        setView('list');
      });
      discardBtn.addEventListener('click', async function () {
        var dirty = to.value.trim() || subj.value.trim() || bodyTa.value.trim();
        if (dirty && window.Sol && Sol.UI && Sol.UI.confirm) {
          var ok = await Sol.UI.confirm({
            title: draft ? 'Discard this draft?' : 'Discard this message?',
            body: draft ? 'The saved draft will be deleted.' : 'Your unsent text will be lost.',
            danger: true
          });
          if (!ok) return;
        }
        if (draft) {
          messages = messages.filter(function (x) { return x.id !== draft.id; });
          await persist(); render();
        }
        showPaneMessage('Compose discarded. Select a message to read it.');
        setView('list');
      });
      sendBtn.addEventListener('click', async function () {
        var recipient = to.value.trim();
        if (!recipient) { status.textContent = 'Add a recipient first.'; to.focus(); return; }
        var subject = subj.value.trim() || '(no subject)';
        if (draft) messages = messages.filter(function (x) { return x.id !== draft.id; });
        messages.unshift({ id: uid('m'), folder: 'Sent', from: userName, to: recipient, subject: subject, body: bodyTa.value, ts: Date.now(), read: true });
        await persist();
        folder = 'Sent'; selectedId = null; render();
        var toSelf = recipient.toLowerCase() === userName.toLowerCase() ||
          recipient.toLowerCase() === identity.toLowerCase();
        showPaneMessage('Message sent to ' + recipient + '.' +
          (toSelf ? ' (That is you, so no auto-reply.)' : ' A reply may arrive shortly…'));
        setView('list');
        if (ctx.notify) ctx.notify('Mail sent', 'To ' + recipient + ': ' + subject);
        if (toSelf) return;
        var timer = setTimeout(async function () {
          messages.unshift({
            id: uid('m'), folder: 'Inbox', from: recipient, to: userName,
            subject: /^re:/i.test(subject) ? subject : 'Re: ' + subject,
            body: 'Hi ' + userName + ',\n\nThanks for your message — got it! (This is an automatic simulated reply.)\n\n— ' + recipient,
            ts: Date.now(), read: false
          });
          await persist();
          if (alive) render();
          if (ctx.notify) ctx.notify('New mail', recipient + ' replied: ' + subject);
        }, 4000);
        replyTimers.push(timer);
      });
    }
    composeBtn.addEventListener('click', function () { showCompose(null); });
    search.addEventListener('input', renderList);
    pane.append(h('p', 'ad-muted', 'Loading mail…'));
    load().then(function () {
      if (!alive) return;
      render();
      showPaneMessage('Select a message to read it, or compose a new one.');
      if (ctx.args && ctx.args.compose) showCompose(null, ctx.args);
    });
    return {
      el: el,
      onClose: function () { alive = false; /* pending auto-replies still land in the FS + notify */ },
      onArgs: function (args) {
        if (!args) return;
        if (args.folder && FOLDERS.indexOf(args.folder) >= 0) { folder = args.folder; selectedId = null; render(); setView('list'); }
        if (args.compose) showCompose(null, args);
      }
    };
  }

  /* ================= 5) Maps ================= */
  var MAP_PLACES = [
    { name: 'Central Station', x: 500, y: 360, kind: 'Transit', desc: 'Main rail and bus hub under the clock tower.' },
    { name: 'Harbor Pier', x: 880, y: 560, kind: 'Waterfront', desc: 'Ferries, seafood stalls and sunset views.' },
    { name: 'City Museum', x: 380, y: 250, kind: 'Culture', desc: 'Local history, art and the sky gallery.' },
    { name: 'Public Library', x: 620, y: 220, kind: 'Culture', desc: 'Reading rooms and the rooftop garden.' },
    { name: 'Market Square', x: 460, y: 470, kind: 'Shopping', desc: 'Open-air market, open every day.' },
    { name: 'University', x: 240, y: 150, kind: 'Education', desc: 'Old campus around the elm quad.' },
    { name: 'Stadium', x: 760, y: 140, kind: 'Sport', desc: 'Home ground, 30,000 seats.' },
    { name: 'Botanical Garden', x: 170, y: 520, kind: 'Park', desc: 'Glasshouses and the rose walk.' },
    { name: 'Old Town Hall', x: 540, y: 300, kind: 'Landmark', desc: 'Built 1892, bell rings on the hour.' },
    { name: 'Riverside Park', x: 300, y: 620, kind: 'Park', desc: 'Lawns and paths along the river bend.' }
  ];
  var MAP_PALETTES = {
    day:   { land: '#e9e4d2', block: '#ddd3ba', park: '#a8cf96', water: '#7fb8d8', road: '#ffffff', roadEdge: '#c9bfa4', label: '#3c4a3a', pin: '#d64541' },
    dawn:  { land: '#e8d9c8', block: '#dbc3ab', park: '#9db98d', water: '#8fb4cc', road: '#fdf3e3', roadEdge: '#c4a98d', label: '#4a3c34', pin: '#d64541' },
    dusk:  { land: '#8d7d8c', block: '#7c6a80', park: '#5d7a63', water: '#5d7fa3', road: '#e8dcc8', roadEdge: '#6b5a70', label: '#f2e8dc', pin: '#ff7a6b' },
    night: { land: '#232c3d', block: '#2c3750', park: '#274435', water: '#1d3a55', road: '#4a5878', roadEdge: '#1a2233', label: '#dbe6f5', pin: '#ff8a7a' }
  };

  function createMaps(ctx) {
    injectStyle();
    var el = h('div', 'ad-root');
    var bar = h('div', 'toolbar ad-row'); bar.style.padding = '10px 14px';
    var search = h('input', 'ad-input field'); search.type = 'search';
    search.placeholder = 'Search places…'; search.setAttribute('aria-label', 'Search places');
    var listId = uid('maps-place-list');
    search.setAttribute('list', listId);
    var datalist = h('datalist'); datalist.id = listId;
    MAP_PLACES.forEach(function (p) { var o = h('option'); o.value = p.name; datalist.append(o); });
    var goBtn = btn('btn btn-primary', 'Go');
    var fromSel = h('select', 'ad-input field'); fromSel.setAttribute('aria-label', 'Route from');
    var toSel = h('select', 'ad-input field'); toSel.setAttribute('aria-label', 'Route to');
    MAP_PLACES.forEach(function (p) {
      var a = h('option', '', p.name); a.value = p.name; fromSel.append(a);
      var b = h('option', '', p.name); b.value = p.name; toSel.append(b);
    });
    fromSel.value = 'Central Station'; toSel.value = 'Harbor Pier';
    var modeSeg = h('div', 'ad-seg seg');
    var modes = [['Walk', 5], ['Bike', 15], ['Drive', 32]];
    var mode = modes[0], modeBtns = {};
    modes.forEach(function (m) {
      var b = btn('', m[0]);
      b.addEventListener('click', function () {
        mode = m;
        modes.forEach(function (x) { modeBtns[x[0]].setAttribute('aria-pressed', String(x === m)); });
        if (route) drawRoute(false);
      });
      modeBtns[m[0]] = b; modeSeg.append(b);
    });
    modeBtns.Walk.setAttribute('aria-pressed', 'true');
    var routeBtn = btn('btn', 'Route');
    var swapBtn = btn('btn btn-ghost', 'Swap', 'Swap route start and destination');
    var clearBtn = btn('btn btn-ghost', 'Clear route');
    bar.append(search, datalist, goBtn, h('span', 'ad-muted', 'From'), fromSel,
      h('span', 'ad-muted', 'To'), toSel, modeSeg, routeBtn, swapBtn, clearBtn);
    var savedBar = h('div', 'maps-saved');
    var wrap = h('div', 'maps-wrap');
    var canvas = h('canvas', 'maps-canvas');
    canvas.setAttribute('role', 'img');
    canvas.tabIndex = 0;
    canvas.setAttribute('aria-label', 'Stylized city map. Drag to pan, scroll or pinch to zoom, tap a pin for details. Arrow keys pan, plus and minus zoom, Enter selects the nearest place.');
    var label = h('div', 'maps-label', 'Stylized map — not to scale');
    var zoomBox = h('div', 'maps-zoom');
    var zin = btn('', '+', 'Zoom in'), zout = btn('', '−', 'Zoom out'), zhome = btn('', '⌂', 'Reset view');
    zoomBox.append(zin, zout, zhome);
    var card = h('div', 'maps-card'); card.style.display = 'none';
    wrap.append(canvas, label, zoomBox, card);
    var status = h('div', 'ad-muted', 'Drag to pan · scroll or use +/− to zoom · tap a pin for details.');
    status.style.padding = '8px 14px';
    status.setAttribute('aria-live', 'polite');
    el.append(bar, savedBar, wrap, status);

    var view = { cx: 500, cy: 360, scale: 0.9 }; /* world 1000x720 */
    var selected = null, route = null, alive = true;
    /* saved places persist per user in Settings */
    var saved = [];
    try {
      var rawSaved = ctx.settings && ctx.settings.get ? ctx.settings.get('maps.saved', []) : [];
      if (Array.isArray(rawSaved)) {
        saved = rawSaved.filter(function (name, idx) {
          return MAP_PLACES.some(function (pl) { return pl.name === name; }) && rawSaved.indexOf(name) === idx;
        });
      }
    } catch (e) { saved = []; }
    function persistSaved() {
      try { if (ctx.settings && ctx.settings.set) ctx.settings.set('maps.saved', saved.slice()); } catch (e) {}
    }
    function isSaved(name) { return saved.indexOf(name) >= 0; }
    function renderSaved() {
      savedBar.textContent = '';
      savedBar.append(h('strong', '', '★ Saved'));
      if (!saved.length) {
        savedBar.append(h('span', 'ad-muted', 'No saved places yet — tap a pin, then “Save place”.'));
        return;
      }
      saved.forEach(function (name) {
        var chip = btn('maps-chip', '★ ' + name, 'Go to saved place ' + name);
        chip.addEventListener('click', function () {
          var place = findPlace(name);
          if (!place) return;
          view.cx = place.x; view.cy = place.y; view.scale = Math.max(view.scale, 1.2); clampView();
          showCard(place);
        });
        var remove = btn('maps-chip', '×', 'Remove saved place ' + name);
        remove.addEventListener('click', function () {
          saved = saved.filter(function (n) { return n !== name; });
          persistSaved(); renderSaved();
          if (selected && selected.name === name) showCard(selected);
          status.textContent = name + ' removed from saved places.';
          draw();
        });
        savedBar.append(chip, remove);
      });
    }
    function phase() {
      try {
        var sky = ctx.sky || (window.Sol && Sol.Sky);
        var now = sky && sky.now ? sky.now() : null;
        if (now && MAP_PALETTES[now.phase]) return now.phase;
        if (now && typeof now.hour === 'number') {
          var hr = now.hour;
          return hr < 5.5 || hr >= 20 ? 'night' : hr < 8 ? 'dawn' : hr < 17.5 ? 'day' : 'dusk';
        }
      } catch (e) {}
      var hNow = new Date().getHours();
      return hNow < 6 || hNow >= 20 ? 'night' : hNow < 8 ? 'dawn' : hNow < 18 ? 'day' : 'dusk';
    }
    function seededRand(seed) { return function () { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }; }

    function draw() {
      var w = wrap.clientWidth, hgt = wrap.clientHeight;
      if (!w || !hgt) return;
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) {
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr);
      }
      var g = canvas.getContext('2d');
      var pal = MAP_PALETTES[phase()];
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = pal.land; g.fillRect(0, 0, w, hgt);
      g.translate(w / 2, hgt / 2); g.scale(view.scale, view.scale); g.translate(-view.cx, -view.cy);
      var lw = 1 / view.scale;
      /* city blocks */
      var rnd = seededRand(42);
      g.fillStyle = pal.block;
      for (var bx = 20; bx < 980; bx += 80) for (var by = 20; by < 700; by += 80) {
        if (rnd() > 0.25) g.fillRect(bx + 6, by + 6, 68, 68);
      }
      /* parks */
      g.fillStyle = pal.park;
      [[120, 470, 150, 120], [250, 570, 170, 110], [640, 420, 130, 100], [90, 90, 120, 90], [800, 300, 140, 110]].forEach(function (p) {
        g.beginPath(); g.roundRect ? g.roundRect(p[0], p[1], p[2], p[3], 18) : g.rect(p[0], p[1], p[2], p[3]); g.fill();
      });
      /* river */
      g.strokeStyle = pal.water; g.lineCap = 'round';
      g.lineWidth = 46;
      g.beginPath(); g.moveTo(-40, 660);
      g.bezierCurveTo(220, 600, 340, 700, 560, 630);
      g.bezierCurveTo(760, 570, 860, 640, 1040, 560); g.stroke();
      g.lineWidth = 30;
      g.beginPath(); g.moveTo(830, -40); g.bezierCurveTo(800, 220, 900, 380, 880, 580); g.stroke();
      /* streets: grid + diagonals */
      function road(x1, y1, x2, y2, width) {
        g.strokeStyle = pal.roadEdge; g.lineWidth = width + 3 * lw;
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
        g.strokeStyle = pal.road; g.lineWidth = width;
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      }
      for (var x = 0; x <= 1000; x += 80) road(x, 0, x, 720, x % 240 === 0 ? 13 : 8);
      for (var y = 0; y <= 720; y += 80) road(0, y, 1000, y, y % 240 === 0 ? 13 : 8);
      road(0, 720, 1000, 60, 15); road(60, 0, 940, 720, 12); road(0, 300, 1000, 420, 12);
      /* route */
      if (route) {
        g.strokeStyle = '#2f7fe0'; g.lineWidth = 7; g.lineJoin = 'round'; g.lineCap = 'round';
        g.setLineDash([16, 9]);
        g.beginPath();
        route.points.forEach(function (p, i) { if (i === 0) g.moveTo(p.x, p.y); else g.lineTo(p.x, p.y); });
        g.stroke(); g.setLineDash([]);
      }
      /* pins + labels */
      g.textAlign = 'center';
      MAP_PLACES.forEach(function (p) {
        var isSel = selected && selected.name === p.name;
        g.fillStyle = isSel ? '#2f7fe0' : isSaved(p.name) ? '#e8a020' : pal.pin;
        g.beginPath(); g.arc(p.x, p.y - 14, isSel ? 13 : 10, 0, Math.PI * 2); g.fill();
        g.beginPath(); g.moveTo(p.x - 8, p.y - 8); g.lineTo(p.x + 8, p.y - 8); g.lineTo(p.x, p.y + 6); g.closePath(); g.fill();
        g.fillStyle = '#fff'; g.beginPath(); g.arc(p.x, p.y - 14, 4.5, 0, Math.PI * 2); g.fill();
        g.font = '600 ' + Math.max(11, 13 / Math.max(view.scale, 0.55)) + 'px system-ui, sans-serif';
        g.fillStyle = pal.label;
        g.fillText((isSaved(p.name) ? '★ ' : '') + p.name, p.x, p.y + 24);
      });
    }
    function toWorld(clientX, clientY) {
      var r = canvas.getBoundingClientRect();
      return {
        x: view.cx + (clientX - r.left - r.width / 2) / view.scale,
        y: view.cy + (clientY - r.top - r.height / 2) / view.scale
      };
    }
    function clampView() {
      view.scale = Math.max(0.35, Math.min(3.2, view.scale));
      view.cx = Math.max(-100, Math.min(1100, view.cx));
      view.cy = Math.max(-80, Math.min(800, view.cy));
    }
    function showCard(p) {
      selected = p;
      card.textContent = ''; card.style.display = 'block';
      var title = h('strong', '', p.name); title.style.fontSize = '16px';
      card.append(title, h('div', '', p.kind), h('p', '', p.desc));
      card.children[1].style.opacity = '.65'; card.children[1].style.fontSize = '12px';
      card.children[2].style.margin = '6px 0 10px';
      var row = h('div', 'ad-row');
      var fromBtn = btn('btn', 'Route from here');
      var toBtn = btn('btn', 'Route to here');
      var saveBtn = btn('btn', isSaved(p.name) ? '★ Saved' : 'Save place',
        isSaved(p.name) ? p.name + ' is saved' : 'Save ' + p.name);
      saveBtn.setAttribute('aria-pressed', String(isSaved(p.name)));
      var closeBtn = btn('btn btn-ghost', 'Close');
      row.append(fromBtn, toBtn, saveBtn, closeBtn); card.append(row);
      saveBtn.addEventListener('click', function () {
        if (isSaved(p.name)) {
          status.textContent = p.name + ' is in your ★ Saved row — use its × there to remove it.';
          return;
        }
        saved.push(p.name);
        persistSaved(); renderSaved(); showCard(p);
        status.textContent = p.name + ' saved — find it in the ★ Saved row.';
      });
      fromBtn.addEventListener('click', function () { fromSel.value = p.name; drawRoute(true); });
      toBtn.addEventListener('click', function () { toSel.value = p.name; drawRoute(true); });
      closeBtn.addEventListener('click', function () { card.style.display = 'none'; selected = null; draw(); });
      status.textContent = p.name + ' — ' + p.desc;
      draw();
    }
    function findPlace(name) {
      name = (name || '').trim().toLowerCase();
      if (!name) return null; /* empty search must not jump to the first place */
      return MAP_PLACES.find(function (p) { return p.name.toLowerCase() === name; }) ||
        MAP_PLACES.find(function (p) { return p.name.toLowerCase().indexOf(name) === 0; }) ||
        MAP_PLACES.find(function (p) { return p.name.toLowerCase().indexOf(name) >= 0; }) || null;
    }
    function goSearch() {
      if (!search.value.trim()) {
        status.textContent = 'Type a place name, then Go. Places: ' +
          MAP_PLACES.map(function (x) { return x.name; }).join(', ') + '.';
        search.focus();
        return;
      }
      var p = findPlace(search.value);
      if (!p) { status.textContent = 'No place matches “' + search.value + '”. Try: ' + MAP_PLACES.map(function (x) { return x.name; }).join(', ') + '.'; return; }
      view.cx = p.x; view.cy = p.y; view.scale = Math.max(view.scale, 1.2); clampView();
      showCard(p);
    }
    function drawRoute(announce) {
      var a = findPlace(fromSel.value), b = findPlace(toSel.value);
      if (!a || !b) return;
      if (a.name === b.name) { status.textContent = 'Pick two different places for a route.'; route = null; draw(); return; }
      /* street-grid path: horizontal leg, vertical leg, horizontal leg */
      var midX = Math.round((a.x + b.x) / 2 / 80) * 80;
      var points = [{ x: a.x, y: a.y }, { x: midX, y: a.y }, { x: midX, y: b.y }, { x: b.x, y: b.y }];
      var distWorld = 0;
      for (var i = 1; i < points.length; i++)
        distWorld += Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y);
      var km = distWorld * 0.012; /* 1 world unit ≈ 12 m */
      var mins = Math.max(1, Math.round(km / mode[1] * 60));
      route = { points: points, km: km, mins: mins };
      status.textContent = a.name + ' → ' + b.name + ': ' + km.toFixed(1) + ' km, about ' + mins +
        ' min by ' + mode[0].toLowerCase() + ' (stylized estimate).';
      if (announce) { view.cx = (a.x + b.x) / 2; view.cy = (a.y + b.y) / 2; clampView(); }
      draw();
    }
    goBtn.addEventListener('click', goSearch);
    search.addEventListener('keydown', function (e) { if (e.key === 'Enter') goSearch(); });
    routeBtn.addEventListener('click', function () { drawRoute(true); });
    swapBtn.addEventListener('click', function () {
      var tmp = fromSel.value; fromSel.value = toSel.value; toSel.value = tmp;
      if (route) drawRoute(false);
      else status.textContent = 'Route endpoints swapped: ' + fromSel.value + ' → ' + toSel.value + '.';
    });
    clearBtn.addEventListener('click', function () { route = null; status.textContent = 'Route cleared.'; draw(); });
    zin.addEventListener('click', function () { view.scale *= 1.25; clampView(); draw(); });
    zout.addEventListener('click', function () { view.scale /= 1.25; clampView(); draw(); });
    zhome.addEventListener('click', function () { view = { cx: 500, cy: 360, scale: 0.9 }; draw(); });
    canvas.addEventListener('wheel', function (e) {
      e.preventDefault();
      var anchor = toWorld(e.clientX, e.clientY); /* keep the point under the cursor fixed */
      view.scale *= e.deltaY < 0 ? 1.12 : 0.89; clampView();
      var r = canvas.getBoundingClientRect();
      view.cx = anchor.x - (e.clientX - r.left - r.width / 2) / view.scale;
      view.cy = anchor.y - (e.clientY - r.top - r.height / 2) / view.scale;
      clampView(); draw();
    }, { passive: false });
    canvas.addEventListener('keydown', function (e) {
      var step = 90 / view.scale, handled = true;
      if (e.key === 'ArrowLeft') view.cx -= step;
      else if (e.key === 'ArrowRight') view.cx += step;
      else if (e.key === 'ArrowUp') view.cy -= step;
      else if (e.key === 'ArrowDown') view.cy += step;
      else if (e.key === '+' || e.key === '=') view.scale *= 1.25;
      else if (e.key === '-' || e.key === '_') view.scale /= 1.25;
      else if (e.key === 'Enter') {
        var best = null, bestD = Infinity;
        MAP_PLACES.forEach(function (pl) {
          var d = Math.hypot(pl.x - view.cx, pl.y - view.cy);
          if (d < bestD) { bestD = d; best = pl; }
        });
        if (best) showCard(best);
      }
      else handled = false;
      if (handled) { e.preventDefault(); clampView(); draw(); }
    });
    var drag = null, pointers = {}, pinch = null;
    canvas.addEventListener('pointerdown', function (e) {
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      var ids = Object.keys(pointers);
      if (ids.length === 2) {
        var a = pointers[ids[0]], b = pointers[ids[1]];
        pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale: view.scale,
                  mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, cx: view.cx, cy: view.cy };
        drag = null;
      } else if (ids.length === 1) {
        drag = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false };
      }
    });
    canvas.addEventListener('pointermove', function (e) {
      if (!pointers[e.pointerId]) return;
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(pointers);
      if (pinch && ids.length >= 2) {
        var a = pointers[ids[0]], b = pointers[ids[1]];
        var dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch.dist > 0 && dist > 0) view.scale = pinch.scale * dist / pinch.dist;
        view.cx = pinch.cx - ((a.x + b.x) / 2 - pinch.mx) / view.scale;
        view.cy = pinch.cy - ((a.y + b.y) / 2 - pinch.my) / view.scale;
        clampView(); draw();
        return;
      }
      if (!drag) return;
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
      view.cx = drag.cx - dx / view.scale; view.cy = drag.cy - dy / view.scale;
      clampView(); draw();
    });
    function pointerEnd(e) {
      var wasPinch = !!pinch;
      delete pointers[e.pointerId];
      if (Object.keys(pointers).length < 2) pinch = null;
      if (!wasPinch && drag && !drag.moved && e.type === 'pointerup') {
        var w = toWorld(e.clientX, e.clientY);
        var best = null, bestD = 42 / view.scale;
        MAP_PLACES.forEach(function (pl) {
          var d = Math.hypot(pl.x - w.x, pl.y - w.y);
          if (d < bestD) { bestD = d; best = pl; }
        });
        if (best) showCard(best);
      }
      if (!Object.keys(pointers).length) drag = null;
    }
    canvas.addEventListener('pointerup', pointerEnd);
    canvas.addEventListener('pointercancel', pointerEnd);
    var ro = ('ResizeObserver' in window) ? new ResizeObserver(function () { if (alive) draw(); }) : null;
    if (ro) ro.observe(wrap);
    var skyTimer = setInterval(function () { if (alive) draw(); }, 60000);
    renderSaved();
    showCard(findPlace((ctx.args && ctx.args.place) || 'Central Station') || MAP_PLACES[0]);
    requestAnimationFrame(draw);
    return {
      el: el,
      onResize: function () { draw(); },
      onClose: function () { alive = false; clearInterval(skyTimer); if (ro) ro.disconnect(); },
      onArgs: function (args) {
        if (args && args.place) { search.value = args.place; goSearch(); }
      }
    };
  }

  /* ================= 6) Code Editor ================= */
  var CODE_EXAMPLES = {
    hello: {
      label: 'Hello page',
      code: '<!doctype html>\n<html>\n<head><meta charset="utf-8"><style>\n  body{font-family:system-ui;background:#fdf6e3;color:#17303f;padding:32px}\n  h1{font-size:40px} button{padding:10px 18px;border-radius:10px;border:0;background:#2f7fe0;color:#fff;cursor:pointer}\n</style></head>\n<body>\n  <h1>Hello, SolsticeOS</h1>\n  <p>Edit this page, then press Run (Ctrl+Enter).</p>\n  <button onclick="console.log(\'button clicked\'); this.textContent=\'Clicked!\'">Click me</button>\n  <script>console.log("hello from the preview");<\/script>\n</body>\n</html>'
    },
    counter: {
      label: 'Counter app',
      code: '<!doctype html>\n<html><head><meta charset="utf-8"><style>\n  body{font-family:system-ui;text-align:center;padding:40px;background:#eef6ff;color:#17303f}\n  #n{font-size:72px;font-weight:800} button{font-size:20px;padding:10px 22px;margin:4px;border-radius:12px;border:0;background:#17303f;color:#fff;cursor:pointer}\n</style></head><body>\n  <div id="n">0</div>\n  <button id="down">−</button><button id="up">+</button>\n  <script>\n    var n = 0;\n    function show(){ document.getElementById("n").textContent = n; console.log("count =", n); }\n    document.getElementById("up").onclick = function(){ n++; show(); };\n    document.getElementById("down").onclick = function(){ n--; show(); };\n  <\/script>\n</body></html>'
    },
    sky: {
      label: 'Sky gradient',
      code: '<!doctype html>\n<html><head><meta charset="utf-8"><style>\n  body{margin:0;height:100vh;font-family:system-ui;color:#fff;display:grid;place-items:center;\n       background:linear-gradient(#2b4a7a,#e8906a 70%,#f7c873)}\n  h1{text-shadow:0 2px 18px rgba(0,0,0,.4)}\n</style></head><body>\n  <h1>One sky</h1>\n  <script>\n    console.log("the hour is", new Date().getHours());\n  <\/script>\n</body></html>'
    }
  };

  function createCode(ctx) {
    injectStyle();
    var el = h('div', 'ad-root');
    var bar = h('div', 'toolbar ad-row'); bar.style.padding = '10px 14px';
    var exampleSel = h('select', 'ad-input field'); exampleSel.setAttribute('aria-label', 'Load example');
    Object.keys(CODE_EXAMPLES).forEach(function (k) {
      var o = h('option', '', 'Example: ' + CODE_EXAMPLES[k].label); o.value = k; exampleSel.append(o);
    });
    var nameInput = h('input', 'ad-input field'); nameInput.value = 'hello.html';
    nameInput.setAttribute('aria-label', 'File name in Projects');
    var saveBtn = btn('btn', 'Save');
    var openSel = h('select', 'ad-input field'); openSel.setAttribute('aria-label', 'Open from Projects');
    var openBtn = btn('btn', 'Open');
    var runBtn = btn('btn btn-primary', '▶ Run');
    bar.append(exampleSel, nameInput, saveBtn, openSel, openBtn, runBtn);
    var tabBar = h('div', 'code-tabs'); tabBar.setAttribute('role', 'tablist');
    tabBar.setAttribute('aria-label', 'Open files');
    var main = h('div', 'code-main');
    var editWrap = h('div', 'code-edit');
    var lines = h('div', 'code-lines', '1');
    var area = h('textarea', 'code-area');
    area.spellcheck = false; area.setAttribute('aria-label', 'Code editor. Ctrl Enter runs.');
    editWrap.append(lines, area);
    var right = h('div', 'code-right');
    var frame = h('iframe', 'code-frame');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.title = 'Code preview';
    var consoleEl = h('div', 'code-console', 'Console output appears here after Run.');
    consoleEl.setAttribute('aria-live', 'polite');
    right.append(frame, consoleEl);
    main.append(editWrap, right);
    var status = h('div', 'ad-muted', 'Ctrl+Enter runs · Tab indents, Shift+Tab outdents · each tab keeps its own code · saves go to Projects/.');
    status.style.padding = '7px 14px';
    el.append(bar, tabBar, main, status);

    /* ---- tabs: every open file keeps its own buffer; nothing is
       overwritten by opening an example or another file ---- */
    var tabs = [], activeId = null, alive = true, untitledSeq = 1;
    function activeTab() { return tabs.find(function (t) { return t.id === activeId; }) || null; }
    function syncFromEditor() {
      var t = activeTab();
      if (t) { t.code = area.value; t.name = nameInput.value; }
    }
    function renderTabs() {
      tabBar.textContent = '';
      tabs.forEach(function (t) {
        var wrap = h('span', 'code-tab');
        if (t.id === activeId) wrap.setAttribute('aria-selected', 'true');
        var label = btn('', t.name + (t.dirty ? ' •' : ''), 'Switch to tab ' + t.name + (t.dirty ? ' (unsaved changes)' : ''));
        label.setAttribute('role', 'tab');
        label.setAttribute('aria-selected', String(t.id === activeId));
        label.addEventListener('click', function () { switchTab(t.id); });
        var close = btn('', '×', 'Close tab ' + t.name);
        close.addEventListener('click', function () { closeTab(t.id); });
        wrap.append(label, close);
        tabBar.append(wrap);
      });
      var newBtn = btn('btn btn-ghost', '+ New tab');
      newBtn.addEventListener('click', function () {
        var name = 'untitled' + (untitledSeq === 1 ? '' : '-' + untitledSeq) + '.html';
        untitledSeq++;
        openTab(name, CODE_EXAMPLES.hello.code.replace('Hello, SolsticeOS', name), true);
      });
      tabBar.append(newBtn);
    }
    function showActive(runPreview) {
      var t = activeTab();
      if (!t) return;
      area.value = t.code;
      nameInput.value = t.name;
      syncLines(true);
      renderTabs();
      if (runPreview) run();
    }
    function switchTab(id) {
      if (id === activeId) return;
      syncFromEditor();
      activeId = id;
      showActive(true);
      var t = activeTab();
      status.textContent = 'Switched to ' + (t ? t.name : '') + '.';
    }
    async function closeTab(id) {
      var t = tabs.find(function (x) { return x.id === id; });
      if (!t) return;
      if (t.dirty && window.Sol && Sol.UI && Sol.UI.confirm) {
        var ok = await Sol.UI.confirm({
          title: 'Close ' + t.name + '?',
          body: 'This tab has unsaved changes that will be lost.',
          danger: true
        });
        if (!ok) return;
      }
      var idx = tabs.indexOf(t);
      tabs = tabs.filter(function (x) { return x.id !== id; });
      if (!tabs.length) {
        tabs.push({ id: uid('tab'), name: 'hello.html', code: CODE_EXAMPLES.hello.code, dirty: false, savedName: null });
        activeId = tabs[0].id;
      } else if (activeId === id) {
        activeId = tabs[Math.max(0, idx - 1)].id;
      }
      showActive(true);
      status.textContent = 'Closed ' + t.name + '.';
    }
    function openTab(name, code, dirty) {
      syncFromEditor();
      var existing = tabs.find(function (t) { return t.name === name; });
      if (existing && !existing.dirty) {
        existing.code = code;
        activeId = existing.id;
      } else {
        var t = { id: uid('tab'), name: name, code: code, dirty: !!dirty, savedName: dirty ? null : name };
        tabs.push(t);
        activeId = t.id;
      }
      showActive(true);
    }

    var lastLineCount = 0;
    function syncLines(force) {
      var count = area.value.split('\n').length;
      if (force || count !== lastLineCount) {
        lastLineCount = count;
        var nums = [];
        for (var i = 1; i <= count; i++) nums.push(i);
        lines.textContent = nums.join('\n');
      }
      lines.scrollTop = area.scrollTop;
    }
    area.addEventListener('input', function () {
      var t = activeTab();
      if (t) { t.code = area.value; if (!t.dirty) { t.dirty = true; renderTabs(); } }
      syncLines(false);
    });
    nameInput.addEventListener('input', function () {
      var t = activeTab();
      if (t) { t.name = nameInput.value; renderTabs(); }
    });
    area.addEventListener('scroll', function () { lines.scrollTop = area.scrollTop; });
    area.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(); }
      else if (e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault();
        area.setRangeText('  ', area.selectionStart, area.selectionEnd, 'end');
        area.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (e.key === 'Tab' && e.shiftKey) {
        e.preventDefault();
        var start = area.value.lastIndexOf('\n', area.selectionStart - 1) + 1;
        var indent = /^ {1,2}/.exec(area.value.slice(start, start + 2));
        if (indent) {
          area.setRangeText('', start, start + indent[0].length, 'preserve');
          area.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
    });
    function logLine(text, isErr) {
      var line = h('div', isErr ? 'code-err' : '', String(text).slice(0, 2000));
      consoleEl.append(line);
      while (consoleEl.children.length > 200) consoleEl.firstChild.remove(); /* flood cap */
      consoleEl.scrollTop = consoleEl.scrollHeight;
    }
    function onMessage(e) {
      if (e.source !== frame.contentWindow) return; /* origin/source check */
      var d = e.data;
      if (!d || d.type !== 'sol-console' || typeof d.text !== 'string') return;
      logLine((d.level === 'error' ? '✖ ' : d.level === 'warn' ? '⚠ ' : '') + d.text, d.level === 'error');
    }
    window.addEventListener('message', onMessage);
    function run() {
      syncFromEditor();
      consoleEl.textContent = '';
      logLine('— running ' + (nameInput.value || 'preview') + ' —');
      var hook = '<script>(function(){function send(level,args){try{parent.postMessage({type:"sol-console",level:level,text:Array.prototype.map.call(args,function(a){try{return typeof a==="object"?JSON.stringify(a):String(a)}catch(e){return String(a)}}).join(" ")},"*")}catch(e){}}["log","warn","error","info"].forEach(function(l){var orig=console[l];console[l]=function(){send(l,arguments);if(orig)orig.apply(console,arguments)}});window.addEventListener("error",function(ev){send("error",[ev.message+" (line "+ev.lineno+")"])});})();<\/script>';
      var code = area.value;
      var injected = /<head(\s[^>]*)?>/i.test(code)
        ? code.replace(/<head(\s[^>]*)?>/i, function (m) { return m + hook; })
        : hook + code;
      frame.srcdoc = injected;
      status.textContent = 'Preview running (sandboxed). Console output below it.';
    }
    runBtn.addEventListener('click', run);
    exampleSel.addEventListener('change', function () {
      var ex = CODE_EXAMPLES[exampleSel.value];
      if (ex) {
        openTab(exampleSel.value + '.html', ex.code, false);
        status.textContent = 'Example “' + ex.label + '” opened in its own tab.';
      }
    });
    async function refreshOpen() {
      var files = await fsListFiles(ctx, 'Projects');
      openSel.textContent = '';
      if (!files.length) { var o = h('option', '', '(no files in Projects)'); o.value = ''; openSel.append(o); return; }
      files.forEach(function (f) { var o = h('option', '', f.name); o.value = f.name; openSel.append(o); });
    }
    saveBtn.addEventListener('click', async function () {
      syncFromEditor();
      var t = activeTab();
      var name = (nameInput.value || '').trim().replace(/[\\/]/g, '-') || 'untitled.html';
      if (!/\.[a-z0-9]+$/i.test(name)) name += '.html';
      nameInput.value = name;
      if (t) t.name = name;
      /* confirm before overwriting a different existing file */
      var existing = await fsFindFile(ctx, 'Projects', name);
      if (existing && (!t || t.savedName !== name) && window.Sol && Sol.UI && Sol.UI.confirm) {
        var ok = await Sol.UI.confirm({
          title: 'Overwrite Projects/' + name + '?',
          body: 'A file with that name already exists in Projects.',
          danger: true
        });
        if (!ok) { status.textContent = 'Save cancelled — Projects/' + name + ' untouched.'; return; }
      }
      var res = await fsWriteFile(ctx, 'Projects', name, area.value);
      if (res.ok && t) { t.dirty = false; t.savedName = name; renderTabs(); }
      status.textContent = res.ok ? 'Saved Projects/' + name + '.' : 'Save failed: ' + (res.error || 'unknown error');
      if (res.ok && ctx.notify) ctx.notify('Code saved', 'Projects/' + name);
      refreshOpen();
    });
    openBtn.addEventListener('click', async function () {
      var name = openSel.value;
      if (!name) { status.textContent = 'Nothing to open in Projects yet — save first.'; return; }
      var content = await fsReadFile(ctx, 'Projects', name);
      if (content == null) { status.textContent = 'Could not read Projects/' + name + '.'; return; }
      openTab(name, content, false);
      status.textContent = 'Opened Projects/' + name + ' in its own tab.';
    });
    tabs.push({ id: uid('tab'), name: 'hello.html', code: CODE_EXAMPLES.hello.code, dirty: false, savedName: null });
    activeId = tabs[0].id;
    showActive(true);
    refreshOpen();
    async function openFileId(fileId) {
      var fs = fsOf(ctx);
      var node = fs && fs.get ? await fs.get(fileId) : null;
      if (!node || !alive) return;
      var content = await fsReadNode(ctx, node);
      if (content != null && alive) openTab(node.name, content, false);
    }
    if (ctx.args && ctx.args.fileId) openFileId(ctx.args.fileId);
    return {
      el: el,
      onClose: function () { alive = false; window.removeEventListener('message', onMessage); frame.srcdoc = ''; },
      onArgs: function (args) { if (args && args.fileId) openFileId(args.fileId); }
    };
  }

  /* ================= 7) Spreadsheet ================= */
  var SHEET_COLS = 12, SHEET_ROWS = 26;
  function colName(c) { return String.fromCharCode(65 + c); } /* A..L */
  function cellRef(c, r) { return colName(c) + (r + 1); }
  function parseRef(ref) {
    var m = /^([A-Z]+)(\d+)$/.exec(ref);
    if (!m) return null;
    var col = 0;
    for (var i = 0; i < m[1].length; i++) col = col * 26 + (m[1].charCodeAt(i) - 64);
    return { col: col - 1, row: parseInt(m[2], 10) - 1 };
  }
  function parseCSV(text) {
    var rows = [], row = [], cur = '', inQ = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (inQ) {
        if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
        else cur += ch;
      } else if (ch === '"') inQ = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); cur = ''; rows.push(row); row = [];
      } else cur += ch;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }
  function csvEscape(v) { if (/^[=+\-@]/.test(String(v))) v = "'" + v;
    v = String(v == null ? '' : v);
    return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }

  function createSpreadsheet(ctx) {
    injectStyle();
    var el = h('div', 'ad-root');
    var bar = h('div', 'toolbar ad-row'); bar.style.padding = '10px 14px';
    var nameInput = h('input', 'ad-input field'); nameInput.value = 'Sheet.json';
    nameInput.setAttribute('aria-label', 'Sheet file name');
    var saveBtn = btn('btn', 'Save');
    var loadSel = h('select', 'ad-input field'); loadSel.setAttribute('aria-label', 'Load sheet from Documents');
    var loadBtn = btn('btn', 'Load');
    var csvBtn = btn('btn', 'Export CSV');
    var sampleBtn = btn('btn btn-ghost', 'Sample data');
    var clearBtn = btn('btn btn-ghost', 'Clear sheet');
    clearBtn.setAttribute('data-destructive', '1');
    bar.append(nameInput, saveBtn, loadSel, loadBtn, csvBtn, sampleBtn, clearBtn);
    var formulaBar = h('div', 'ad-row'); formulaBar.style.padding = '0 14px 10px';
    var addrEl = h('strong', '', 'A1'); addrEl.style.minWidth = '44px';
    var formulaInput = h('input', 'ad-input field ad-grow');
    formulaInput.placeholder = 'Value or formula, e.g. =SUM(A1:A5) or =B2*2';
    formulaInput.setAttribute('aria-label', 'Formula bar');
    formulaBar.append(addrEl, formulaInput);
    var wrap = h('div', 'sheet-wrap');
    var table = h('table', 'sheet-table');
    wrap.append(table);
    var status = h('div', 'ad-muted', 'Formulas: =SUM(A1:A5) =AVG(…) =MIN(…) =MAX(…) =COUNT(…) =ROUND(x,2) cell refs and + − * / ( ). Enter moves down, Tab moves right.');
    status.style.padding = '8px 14px'; status.setAttribute('aria-live', 'polite');
    el.append(bar, formulaBar, wrap, status);

    var data = {}; /* ref -> raw string */
    var inputs = {}; /* ref -> input element */
    var selected = 'A1';
    var dirty = false; /* edits since last save/load/sample */
    var suppressChange = {}; /* ref -> raw committed via keydown (trailing blur change must not overwrite the formula) */

    /* header */
    var thead = h('thead'), hrow = h('tr');
    hrow.append(h('th', 'sheet-rowh', ''));
    for (var c = 0; c < SHEET_COLS; c++) hrow.append(h('th', '', colName(c)));
    thead.append(hrow); table.append(thead);
    var tbody = h('tbody');
    for (var r = 0; r < SHEET_ROWS; r++) {
      var tr = h('tr');
      tr.append(h('th', 'sheet-rowh', String(r + 1)));
      for (var cc = 0; cc < SHEET_COLS; cc++) {
        (function (col, row) {
          var ref = cellRef(col, row);
          var td = h('td');
          var inp = h('input', 'sheet-cell');
          inp.setAttribute('aria-label', 'Cell ' + ref);
          inp.dataset.ref = ref;
          inputs[ref] = inp;
          inp.addEventListener('focus', function () {
            selected = ref; addrEl.textContent = ref;
            inp.value = data[ref] || '';
            formulaInput.value = data[ref] || '';
          });
          inp.addEventListener('change', function () {
            if (suppressChange[ref] !== undefined) {
              var committed = suppressChange[ref];
              delete suppressChange[ref];
              if (inp.value !== committed) return; /* value was rewritten to the computed result */
            }
            setCell(ref, inp.value);
          });
          inp.addEventListener('blur', function () {
            inp.value = displayValue(ref); /* raw formula only while editing */
          });
          inp.addEventListener('keydown', function (e) {
            var next = null;
            if (e.key === 'Enter') next = cellRef(col, e.shiftKey ? Math.max(0, row - 1) : Math.min(SHEET_ROWS - 1, row + 1));
            else if (e.key === 'Tab') next = cellRef(e.shiftKey ? Math.max(0, col - 1) : Math.min(SHEET_COLS - 1, col + 1), row);
            else if (e.key === 'ArrowDown' && row < SHEET_ROWS - 1) next = cellRef(col, row + 1);
            else if (e.key === 'ArrowUp' && row > 0) next = cellRef(col, row - 1);
            else if (e.key === 'ArrowRight' && col < SHEET_COLS - 1 &&
                     inp.selectionStart === inp.value.length) next = cellRef(col + 1, row);
            else if (e.key === 'ArrowLeft' && col > 0 && inp.selectionStart === 0) next = cellRef(col - 1, row);
            if (next) {
              e.preventDefault();
              suppressChange[ref] = inp.value;
              setCell(ref, inp.value);
              inputs[next].focus(); inputs[next].select();
            }
          });
          td.append(inp); tr.append(td);
        })(cc, r);
      }
      tbody.append(tr);
    }
    table.append(tbody);

    /* Evaluation is memoized per recalc pass: each formula cell is computed
       at most once per pass, so layered ranges like An=SUM(A1:A(n-1)) cost
       O(cells + range sizes), not 2^n. Errors are cached too — a cell that
       errors through a cycle or a bad dependency errors the same way when
       reached directly. The cache is rebuilt on every edit (setCell/load). */
    function numericValue(ref, seen, cache) {
      var raw = data[ref];
      if (raw == null || raw === '') return 0;
      if (raw.charAt(0) === '=') {
        var v = evaluate(ref, seen, cache);
        if (typeof v !== 'number') throw new Error('#VALUE!');
        return v;
      }
      var n = Number(raw);
      if (isNaN(n)) throw new Error('#VALUE!');
      return n;
    }
    function evaluate(ref, seen, cache) {
      if (cache && Object.prototype.hasOwnProperty.call(cache, ref)) {
        var hit = cache[ref];
        if (hit.error) throw new Error(hit.error);
        return hit.value;
      }
      seen = seen || {};
      if (seen[ref]) throw new Error('#CIRC!');
      seen[ref] = true;
      var raw = data[ref] || '';
      try {
        var value = parseArithmetic(raw.slice(1),
          function (name) {
            var p = parseRef(name);
            if (!p || p.col < 0 || p.col >= SHEET_COLS || p.row < 0 || p.row >= SHEET_ROWS) throw new Error('#REF!');
            return numericValue(name, seen, cache);
          },
          function (a, b) {
            var pa = parseRef(a), pb = parseRef(b);
            if (!pa || !pb) throw new Error('#REF!');
            var vals = [];
            for (var rr = Math.min(pa.row, pb.row); rr <= Math.max(pa.row, pb.row); rr++)
              for (var cc2 = Math.min(pa.col, pb.col); cc2 <= Math.max(pa.col, pb.col); cc2++) {
                if (cc2 < 0 || cc2 >= SHEET_COLS || rr < 0 || rr >= SHEET_ROWS) throw new Error('#REF!');
                var cellRaw = data[cellRef(cc2, rr)];
                if (cellRaw == null || cellRaw === '') continue; /* ranges skip blanks */
                if (cellRaw.charAt(0) !== '=' && isNaN(Number(cellRaw))) continue; /* and text, like Excel */
                vals.push(numericValue(cellRef(cc2, rr), seen, cache));
              }
            return vals;
          });
        if (cache) cache[ref] = { value: value };
        return value;
      } catch (e) {
        if (cache) cache[ref] = { error: e.message };
        throw e;
      } finally { delete seen[ref]; }
    }
    function displayValue(ref, cache) {
      var raw = data[ref];
      if (raw == null || raw === '') return '';
      if (raw.charAt(0) !== '=') return raw;
      try { return fmtNum(evaluate(ref, {}, cache || {})); }
      catch (e) { return /^#/.test(e.message) ? e.message : '#VALUE!'; }
    }
    function recalc() {
      var cache = {}; /* one memo table for the whole pass */
      Object.keys(inputs).forEach(function (ref) {
        if (document.activeElement === inputs[ref]) return;
        var raw = data[ref];
        if (raw == null || raw === '') {
          if (inputs[ref].value !== '') inputs[ref].value = '';
          return;
        }
        if (raw.charAt(0) !== '=') {
          if (inputs[ref].value !== raw) inputs[ref].value = raw;
          inputs[ref].classList.toggle('sheet-num', !isNaN(Number(raw)));
          return;
        }
        var v = displayValue(ref, cache);
        if (inputs[ref].value !== v) inputs[ref].value = v;
        inputs[ref].classList.toggle('sheet-num', v !== '' && !isNaN(Number(v)));
      });
      if (document.activeElement !== formulaInput) formulaInput.value = data[selected] || '';
      return cache;
    }
    function setCell(ref, value) {
      value = String(value == null ? '' : value);
      if ((data[ref] || '') !== value) dirty = true;
      if (value === '') delete data[ref]; else data[ref] = value;
      var cache = recalc();
      /* change fires while the cell may still be focused; show the result */
      var shown = displayValue(ref, cache);
      if (inputs[ref]) inputs[ref].value = shown;
      status.textContent = ref + (value.charAt(0) === '=' ? ' → ' + shown : value ? ' = ' + value : ' cleared') +
        '. Formulas: =SUM(A1:A5) =AVG(…) =MIN(…) =MAX(…) =COUNT(…) refs and arithmetic.';
    }
    formulaInput.addEventListener('change', function () { setCell(selected, formulaInput.value); });
    formulaInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { setCell(selected, formulaInput.value); inputs[selected].focus(); }
    });

    function loadData(obj, note) {
      data = {};
      Object.keys(obj || {}).forEach(function (k) {
        var p = parseRef(k.toUpperCase());
        if (p && p.col >= 0 && p.col < SHEET_COLS && p.row >= 0 && p.row < SHEET_ROWS)
          data[k.toUpperCase()] = String(obj[k]);
      });
      recalc();
      dirty = false;
      status.textContent = note;
    }
    function sample() {
      loadData({
        A1: 'Item', B1: 'Qty', C1: 'Price', D1: 'Total',
        A2: 'Apples', B2: '4', C2: '1.5', D2: '=B2*C2',
        A3: 'Bread', B3: '2', C3: '3.25', D3: '=B3*C3',
        A4: 'Coffee', B4: '1', C4: '12', D4: '=B4*C4',
        A5: 'Grand total', D5: '=SUM(D2:D4)',
        A6: 'Average line', D6: '=AVG(D2:D4)'
      }, 'Sample data loaded — edit any cell and totals recalculate.');
    }
    sampleBtn.addEventListener('click', async function () {
      if (dirty && window.Sol && Sol.UI && Sol.UI.confirm) {
        var ok = await Sol.UI.confirm({
          title: 'Replace sheet with sample data?',
          body: 'Your unsaved edits will be lost.',
          danger: true
        });
        if (!ok) return;
      }
      sample();
    });
    clearBtn.addEventListener('click', async function () {
      if (window.Sol && Sol.UI && Sol.UI.confirm) {
        var ok = await Sol.UI.confirm({ title: 'Clear sheet?', body: 'All cells will be emptied (saved files are untouched).', danger: true });
        if (!ok) return;
      }
      loadData({}, 'Sheet cleared.');
    });
    async function refreshLoad() {
      var files = await fsListFiles(ctx, 'Documents');
      var sheets = files.filter(function (f) { return /\.(json|csv)$/i.test(f.name) && !/^(Notes|Tasks|Mail)(\.backup)?\.json$/i.test(f.name); });
      loadSel.textContent = '';
      if (!sheets.length) { var o = h('option', '', '(no sheets in Documents)'); o.value = ''; loadSel.append(o); return; }
      sheets.forEach(function (f) { var o = h('option', '', f.name); o.value = f.name; loadSel.append(o); });
    }
    saveBtn.addEventListener('click', async function () {
      var name = (nameInput.value || '').trim().replace(/[\\/]/g, '-') || 'Sheet.json';
      if (!/\.json$/i.test(name)) name += '.json';
      if (/^(Notes|Tasks|Mail)(\.backup)?\.json$/i.test(name)) {
        status.textContent = name + ' belongs to another app — pick a different sheet name.';
        return;
      }
      nameInput.value = name;
      var res = await fsWriteFile(ctx, 'Documents', name, JSON.stringify({ v: 1, cells: data }, null, 2));
      if (res.ok) dirty = false;
      status.textContent = res.ok ? 'Saved Documents/' + name + '.' : 'Save failed: ' + (res.error || 'unknown error');
      if (res.ok && ctx.notify) ctx.notify('Sheet saved', 'Documents/' + name);
      refreshLoad();
    });
    function importCSV(text, note) {
      var rows = parseCSV(text), obj = {};
      rows.slice(0, SHEET_ROWS).forEach(function (row, r) {
        row.slice(0, SHEET_COLS).forEach(function (v, c) { if (v !== '') obj[cellRef(c, r)] = v; });
      });
      loadData(obj, note);
    }
    loadBtn.addEventListener('click', async function () {
      var name = loadSel.value;
      if (!name) { status.textContent = 'No saved sheet in Documents yet — save one first.'; return; }
      var content = await fsReadFile(ctx, 'Documents', name);
      if (content == null) { status.textContent = 'Could not read Documents/' + name + '.'; return; }
      if (/\.csv$/i.test(name)) { importCSV(content, 'Imported CSV Documents/' + name + '.'); nameInput.value = name.replace(/\.csv$/i, '.json'); return; }
      try {
        var parsed = JSON.parse(content);
        if (!parsed || typeof parsed !== 'object' || !(parsed.cells && typeof parsed.cells === 'object')) { status.textContent = name + ' is not a sheet file — not loaded.'; return; }
        loadData(parsed.cells, 'Loaded Documents/' + name + '.');
        nameInput.value = name;
      } catch (e) { status.textContent = name + ' is not a valid sheet file.'; }
    });
    csvBtn.addEventListener('click', function () {
      var maxRow = 0, maxCol = 0;
      Object.keys(data).forEach(function (ref) {
        var p = parseRef(ref);
        if (p) { maxRow = Math.max(maxRow, p.row); maxCol = Math.max(maxCol, p.col); }
      });
      var lines = [], cache = {};
      for (var r = 0; r <= maxRow; r++) {
        var row = [];
        for (var c = 0; c <= maxCol; c++) row.push(csvEscape(displayValue(cellRef(c, r), cache)));
        lines.push(row.join(','));
      }
      var csv = lines.join('\n');
      var name = (nameInput.value || 'sheet').replace(/\.json$/i, '') + '.csv';
      if (window.Sol && Sol.download) Sol.download(name, csv, 'text/csv');
      else {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
        a.download = name; document.body.append(a); a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      }
      status.textContent = 'Exported ' + name + ' (computed values).';
    });

    sample();
    refreshLoad();
    async function openFileId(fileId) {
      var fs = fsOf(ctx);
      var node = fs && fs.get ? await fs.get(fileId) : null;
      if (!node) return;
      var content = await fsReadNode(ctx, node);
      if (content == null) return;
      if (/\.csv$/i.test(node.name)) { importCSV(content, 'Imported ' + node.name + '.'); nameInput.value = node.name.replace(/\.csv$/i, '.json'); }
      else {
        try {
          var p = JSON.parse(content);
          if (!p || typeof p !== 'object' || !(p.cells && typeof p.cells === 'object')) {
            status.textContent = node.name + ' is not a sheet file — not loaded.';
            return;
          }
          loadData(p.cells, 'Loaded ' + node.name + '.');
          nameInput.value = node.name;
        } catch (e) { status.textContent = node.name + ' is not a valid sheet file.'; }
      }
    }
    if (ctx.args && ctx.args.fileId) openFileId(ctx.args.fileId);
    return {
      el: el,
      onClose: function () {},
      onArgs: function (args) { if (args && args.fileId) openFileId(args.fileId); }
    };
  }

  /* ---------- registration ---------- */
  Sol.registerApp({ id: 'calculator', title: 'Calculator', icon: 'calculator', category: 'Tools',
    keywords: 'math arithmetic numbers', width: 380, height: 640, create: createCalculator });
  Sol.registerApp({ id: 'clock', title: 'Clock', icon: 'clock', category: 'Tools',
    keywords: 'world calendar stopwatch timer alarm time', width: 820, height: 560, create: createClock });
  Sol.registerApp({ id: 'weather', title: 'Weather', icon: 'weather', category: 'Explore',
    keywords: 'forecast temperature rain city', width: 820, height: 580, create: createWeather });
  Sol.registerApp({ id: 'mail', title: 'Mail', icon: 'mail', category: 'Explore',
    keywords: 'email inbox compose messages', width: 920, height: 600, create: createMail });
  Sol.registerApp({ id: 'maps', title: 'Maps', icon: 'map', category: 'Explore',
    keywords: 'city places route directions', width: 920, height: 620, create: createMaps });
  Sol.registerApp({ id: 'code', title: 'Code Editor', icon: 'code', category: 'Create',
    keywords: 'html javascript programming preview editor', width: 980, height: 640, create: createCode });
  Sol.registerApp({ id: 'spreadsheet', title: 'Spreadsheet', icon: 'sheet', category: 'Tools',
    keywords: 'sheet cells formulas csv table', width: 940, height: 600, create: createSpreadsheet });
})();
