/* SolsticeOS — apps-b.js (Frontend 3)
   Terminal, Settings, System Monitor, App Store, Help/About.
   Contracts: PLAN.md §8. Registration is declarative only; all DOM work
   happens inside create(ctx). Shared classes (.btn/.card/.chip/.field/.seg/
   .switch/.slider/.toolbar/.sidebar/.list-row) come from os.css; everything
   app-specific here is prefixed .term-/.settings-/.monitor-/.store-/.help-
   and styled by the one injected sheet below (glass/ink/accent vars only,
   so the one sky shows through and contrast follows the phase). */
(function () {
  'use strict';

  /* ---------- shared helpers (resolved at call time, never at load) ---------- */

  function esc(s) {
    s = String(s == null ? '' : s);
    if (window.Sol && typeof Sol.esc === 'function') return Sol.esc(s);
    return s.replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function icon(name, size) {
    try {
      if (window.Sol && typeof Sol.icon === 'function') return Sol.icon(name, size || 20) || '';
    } catch (e) { /* icon set is decorative here */ }
    return '';
  }
  function fmtBytes(n) {
    n = Number(n) || 0;
    if (window.Sol && typeof Sol.fmtBytes === 'function') {
      try { return Sol.fmtBytes(n); } catch (e) { /* fall through */ }
    }
    if (n < 1024) return n + ' B';
    var units = ['KB', 'MB', 'GB', 'TB'], v = n / 1024, i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return (v >= 100 ? Math.round(v) : v.toFixed(1)) + ' ' + units[i];
  }
  function userName(ctx) {
    var u = ctx && ctx.user;
    if (!u && window.Sol && Sol.Auth && typeof Sol.Auth.currentUser === 'function') {
      try { u = Sol.Auth.currentUser(); } catch (e) { u = null; }
    }
    if (!u) return 'guest';
    if (typeof u === 'string') return u;
    return u.name || u.username || u.id || 'guest';
  }
  function svc(ctx, key, globalName) {
    if (ctx && ctx[key]) return ctx[key];
    if (window.Sol && Sol[globalName]) return Sol[globalName];
    return null;
  }
  function settingsOf(ctx) { return svc(ctx, 'settings', 'Settings'); }
  function fsOf(ctx) { return svc(ctx, 'fs', 'FS'); }
  function skyOf(ctx) { return svc(ctx, 'sky', 'Sky'); }
  function audioOf(ctx) { return svc(ctx, 'audio', 'Audio'); }
  function sGet(ctx, key, fallback) {
    var s = settingsOf(ctx);
    if (s && typeof s.get === 'function') {
      try { var v = s.get(key, fallback); return v == null ? fallback : v; } catch (e) { /* use fallback */ }
    }
    return fallback;
  }
  function sSet(ctx, key, value) {
    var s = settingsOf(ctx);
    if (s && typeof s.set === 'function') { try { s.set(key, value); } catch (e) { /* shell owns persistence */ } }
  }
  function notify(ctx, title, body) {
    if (ctx && typeof ctx.notify === 'function') { try { ctx.notify(title, body); return; } catch (e) { /* noop */ } }
  }
  function openApp(ctx, id, args) {
    if (ctx && typeof ctx.openApp === 'function') { ctx.openApp(id, args); return true; }
    if (window.Sol && typeof Sol.openApp === 'function') { Sol.openApp(id, args); return true; }
    notify(ctx, 'SolsticeOS', 'Could not open ' + id + '.');
    return false;
  }
  function confirmDlg(opts) {
    if (window.Sol && Sol.UI && typeof Sol.UI.confirm === 'function') return Sol.UI.confirm(opts);
    return Promise.resolve(false);
  }
  function promptDlg(opts) {
    if (window.Sol && Sol.UI && typeof Sol.UI.prompt === 'function') return Sol.UI.prompt(opts);
    return Promise.resolve(null);
  }
  function fmtHour(h) {
    h = ((Number(h) || 0) % 24 + 24) % 24;
    var hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
    return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
  }
  function phaseForHour(h) {
    if (h >= 5 && h < 8) return 'dawn';
    if (h >= 8 && h < 17) return 'day';
    if (h >= 17 && h < 20) return 'dusk';
    return 'night';
  }
  function skyNow(ctx) {
    var sky = skyOf(ctx);
    if (sky && typeof sky.now === 'function') {
      try {
        var n = sky.now();
        if (n && typeof n.hour === 'number') return { hour: n.hour, phase: n.phase || phaseForHour(n.hour), palette: n.palette || null };
      } catch (e) { /* derive below */ }
    }
    var mode = sGet(ctx, 'sky.mode', 'auto');
    var hour = mode === 'manual'
      ? Number(sGet(ctx, 'sky.hour', 12))
      : (function () { var d = new Date(); return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600; })();
    return { hour: hour, phase: phaseForHour(hour), palette: null };
  }
  function applySkySettings(ctx) {
    var sky = skyOf(ctx);
    if (!sky) return;
    var mode = sGet(ctx, 'sky.mode', 'auto');
    try {
      if (typeof sky.setOverride === 'function') {
        sky.setOverride(mode === 'manual' ? Number(sGet(ctx, 'sky.hour', 12)) : null);
      }
      if (typeof sky.setSpeed === 'function') sky.setSpeed(Number(sGet(ctx, 'sky.speed', 1)) || 1);
    } catch (e) { /* Lead also wires sky<->settings; this is live preview only */ }
  }

  /* ---------- injected app styles (once, on first create) ---------- */

  var STYLE_ID = 'sol-apps-b-style';
  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      '.term-root,.settings-root,.monitor-root,.store-root,.help-root{height:100%;min-height:0;display:flex;flex-direction:column;color:var(--ink,#f2f4f8);font-size:14px;line-height:1.45}',
      '.term-root *,.settings-root *,.monitor-root *,.store-root *,.help-root *{box-sizing:border-box}',
      '.term-scroll,.settings-scroll,.monitor-scroll,.store-scroll,.help-scroll{flex:1;min-height:0;overflow:auto;padding:16px}',
      '.settings-h,.monitor-h,.store-h,.help-h{font-size:20px;font-weight:700;margin:0 0 4px}',
      '.settings-sub,.monitor-sub,.store-sub,.help-sub{opacity:.75;margin:0 0 14px;font-size:13px}',
      '.settings-card,.monitor-card,.store-card,.help-card{background:rgba(127,140,160,.14);background:color-mix(in srgb,var(--ink,#fff) 8%,transparent);border:1px solid var(--glass-border,rgba(255,255,255,.25));border-radius:12px;padding:14px}',
      '.settings-card h3,.monitor-card h3,.help-card h3{margin:0 0 10px;font-size:16px}',
      '.settings-row{display:flex;align-items:center;gap:12px;justify-content:space-between;padding:8px 0;flex-wrap:wrap}',
      '.settings-row label{font-weight:600}',
      '.settings-hint{opacity:.72;font-size:12px;margin-top:4px}',
      '.settings-seg{display:inline-flex;gap:4px;padding:3px;border:1px solid var(--glass-border,rgba(255,255,255,.25));border-radius:10px;background:rgba(127,140,160,.12)}',
      '.settings-seg button{border:0;background:transparent;color:inherit;padding:7px 14px;border-radius:8px;cursor:pointer;font:inherit;min-height:36px}',
      '.settings-seg button[aria-pressed="true"]{background:var(--accent,#f5b942);color:#14181f;font-weight:700}',
      '.settings-switch{width:52px;height:30px;border-radius:999px;border:1px solid var(--glass-border,rgba(255,255,255,.35));background:rgba(127,140,160,.25);position:relative;cursor:pointer;flex:none;padding:0}',
      '.settings-switch::after{content:"";position:absolute;top:3px;left:3px;width:22px;height:22px;border-radius:50%;background:var(--ink,#fff);transition:left .18s ease}',
      '.settings-switch[aria-checked="true"]{background:var(--accent,#f5b942)}',
      '.settings-switch[aria-checked="true"]::after{left:25px;background:#14181f}',
      '.settings-slider,.monitor-slider{flex:1;min-width:140px;accent-color:var(--accent,#f5b942);height:32px}',
      '.settings-value{font-variant-numeric:tabular-nums;font-weight:700;min-width:64px;text-align:right}',
      '.settings-swatches{display:flex;gap:10px;flex-wrap:wrap;align-items:center}',
      '.settings-swatch{width:38px;height:38px;border-radius:50%;border:2px solid var(--glass-border,rgba(255,255,255,.35));cursor:pointer;padding:0;display:inline-flex;align-items:center;justify-content:center;color:inherit;background:rgba(127,140,160,.15)}',
      '.settings-swatch[aria-pressed="true"]{border-color:var(--ink,#fff);box-shadow:0 0 0 2px var(--accent,#f5b942)}',
      '.settings-layout{flex:1;min-height:0;display:flex}',
      '.settings-nav{flex:none;width:168px;padding:14px 10px;display:flex;flex-direction:column;gap:4px;border-right:1px solid var(--glass-border,rgba(255,255,255,.2));overflow:auto}',
      '.settings-nav button{display:flex;align-items:center;gap:9px;text-align:left;border:0;background:transparent;color:inherit;padding:10px;border-radius:10px;cursor:pointer;font:inherit;min-height:42px}',
      '.settings-nav button:hover,.settings-nav button.active{background:rgba(127,140,160,.18);background:color-mix(in srgb,var(--ink,#fff) 12%,transparent)}',
      '.settings-section{margin-bottom:16px;scroll-margin-top:12px;border-radius:12px}',
      '.settings-section.settings-flash{outline:2px solid var(--accent,#f5b942);outline-offset:3px}',
      '.settings-meter,.monitor-meter{height:10px;border-radius:999px;background:rgba(127,140,160,.25);overflow:hidden}',
      '.settings-meter i,.monitor-meter i{display:block;height:100%;background:var(--accent,#f5b942);border-radius:999px;transition:width .3s ease}',
      '.settings-danger{color:#ff8a7a}',
      '@media(max-width:640px){.settings-nav{width:56px;padding:10px 6px}.settings-nav button span{display:none}.settings-nav button{justify-content:center}}',
      /* terminal: dark scrim panel so mono text stays readable on a day sky */
      '.term-root{background:rgba(8,12,20,.72);color:#e8f0e8;border-radius:0 0 16px 16px}',
      '.term-scroll{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13.5px;padding:14px 16px;cursor:text}',
      '.term-line{white-space:pre-wrap;word-break:break-word;margin:0 0 2px}',
      '.term-dim{opacity:.65}.term-dir{color:#7dd3fc;font-weight:700}.term-file{color:#e8f0e8}',
      '.term-err{color:#ff9d8a}.term-ok{color:#9fe8a9}.term-accent{color:var(--accent,#f5b942)}',
      '.term-prompt-user{color:#9fe8a9;font-weight:700}.term-prompt-path{color:#7dd3fc;font-weight:700}',
      '.term-inputrow{display:flex;align-items:baseline;gap:8px}',
      '.term-input{flex:1;min-width:0;background:transparent;border:0;outline:0;color:#fff;font:inherit;padding:2px 0;caret-color:var(--accent,#f5b942)}',
      '@media(max-width:720px){.term-input{font-size:16px}}',
      /* monitor */
      '.monitor-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:14px}',
      '.monitor-stat .monitor-k{font-size:12px;opacity:.72;text-transform:uppercase;letter-spacing:.06em}',
      '.monitor-stat .monitor-v{font-size:22px;font-weight:750;margin-top:2px;font-variant-numeric:tabular-nums;word-break:break-word}',
      '.monitor-stat .monitor-note{font-size:12px;opacity:.72;margin-top:2px;word-break:break-word}',
      '.monitor-graphs{display:grid;grid-template-columns:1fr 1fr;gap:12px}',
      '@media(max-width:640px){.monitor-graphs{grid-template-columns:1fr}}',
      '.monitor-canvas{width:100%;height:110px;display:block;border-radius:8px;background:rgba(8,12,20,.35)}',
      '.monitor-ua{font-size:12px;opacity:.8;word-break:break-word}',
      /* store */
      '.store-toolbar{display:flex;gap:10px;flex-wrap:wrap;align-items:center;padding:14px 16px 0}',
      '.store-search{flex:1;min-width:180px}',
      '.store-search input{width:100%;font-size:16px;padding:10px 12px;border-radius:10px;border:1px solid var(--glass-border,rgba(255,255,255,.3));background:rgba(127,140,160,.14);color:inherit}',
      '.store-chips{display:flex;gap:8px;flex-wrap:wrap;padding:12px 16px 0}',
      '.store-chip{border:1px solid var(--glass-border,rgba(255,255,255,.3));background:transparent;color:inherit;border-radius:999px;padding:7px 14px;cursor:pointer;font:inherit;min-height:36px}',
      '.store-chip[aria-pressed="true"]{background:var(--accent,#f5b942);color:#14181f;font-weight:700;border-color:transparent}',
      '.store-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px}',
      '.store-card{display:flex;flex-direction:column;gap:8px}',
      '.store-card-head{display:flex;gap:11px;align-items:center}',
      '.store-icon{width:46px;height:46px;flex:none;border-radius:12px;display:flex;align-items:center;justify-content:center;background:rgba(127,140,160,.18);background:color-mix(in srgb,var(--accent,#f5b942) 22%,transparent);color:var(--accent,#f5b942)}',
      '.store-title{font-weight:700;font-size:16px}.store-cat{font-size:12px;opacity:.72}',
      '.store-badge{font-size:11px;font-weight:700;color:var(--accent,#f5b942);text-transform:uppercase;letter-spacing:.05em}',
      '.store-actions{display:flex;gap:7px;flex-wrap:wrap;margin-top:auto}',
      '.store-actions .btn{flex:1;white-space:nowrap}',
      '.store-pin[aria-pressed="true"]{background:var(--accent,#f5b942);color:#14181f;font-weight:700}',
      '.store-empty{text-align:center;opacity:.75;padding:36px 12px}',
      /* help */
      '.help-hero{text-align:center;padding:22px 14px}',
      '.help-hero .help-sun{color:var(--accent,#f5b942);display:flex;justify-content:center}',
      '.help-hero h2{font-family:Georgia,"Times New Roman",serif;font-size:28px;margin:8px 0 2px}',
      '.help-version{opacity:.75;font-size:13px}',
      '.help-cols{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:12px}',
      '@media(max-width:640px){.help-cols{grid-template-columns:1fr}}',
      '.help-table{width:100%;border-collapse:collapse;font-size:13px}',
      '.help-table td{padding:6px 4px;border-bottom:1px solid var(--glass-border,rgba(255,255,255,.16));vertical-align:top}',
      '.help-kbd{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;border:1px solid var(--glass-border,rgba(255,255,255,.35));border-bottom-width:2px;border-radius:6px;padding:1px 7px;white-space:nowrap}',
      '.help-applist{display:flex;flex-direction:column;gap:2px}',
      '.help-app{display:flex;align-items:center;gap:10px;width:100%;text-align:left;border:0;background:transparent;color:inherit;padding:8px;border-radius:10px;cursor:pointer;font:inherit;min-height:42px}',
      '.help-app:hover{background:rgba(127,140,160,.16)}',
      '.help-app .help-app-cat{margin-left:auto;font-size:12px;opacity:.65}',
      '.help-tips{margin:0;padding-left:18px}.help-tips li{margin:5px 0}',
      '.help-actions{display:flex;gap:9px;flex-wrap:wrap;justify-content:center;margin-top:14px}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function rootEl(cls, html) {
    ensureStyle();
    var el = document.createElement('div');
    el.className = cls;
    if (html) el.innerHTML = html;
    return el;
  }
  function on(el, ev, fn, opts) {
    el.addEventListener(ev, fn, opts);
    return function () { el.removeEventListener(ev, fn, opts); };
  }

  /* ============================ 1) Terminal ============================ */

  var TERM_COMMANDS = ['help', 'ls', 'cd', 'pwd', 'cat', 'echo', 'mkdir', 'touch',
    'rm', 'clear', 'whoami', 'date', 'neofetch', 'open', 'sky', 'history', 'exit'];

  function fsRoot(fs) {
    if (!fs) return null;
    try {
      var r = typeof fs.root === 'function' ? fs.root() : null;
      if (typeof r === 'string') return fs.get(r);
      if (r && typeof r === 'object') return r;
    } catch (e) { /* fall through */ }
    return null;
  }
  function fsChildren(fs, id) {
    try {
      var c = fs.children(id);
      if (Array.isArray(c)) return c;
      if (c && Array.isArray(c.children)) return c.children;
      if (c && Array.isArray(c.nodes)) return c.nodes;
    } catch (e) { /* empty */ }
    return [];
  }
  function fsPath(fs, node, root) {
    if (!node) return '~';
    if (root && node.id === root.id) return '~';
    var p = null;
    try { p = typeof fs.pathOf === 'function' ? fs.pathOf(node.id) : null; } catch (e) { p = null; }
    if (Array.isArray(p)) p = p.map(function (x) { return typeof x === 'string' ? x : (x && x.name) || ''; }).filter(Boolean).join('/');
    if (typeof p !== 'string' || !p) p = node.name || '';
    p = p.replace(/^\/+/, '');
    if (root && root.name && p.indexOf(root.name + '/') === 0) p = p.slice(root.name.length + 1);
    if (root && p === root.name) return '~';
    return '~/' + p;
  }
  /* Resolve a path string from cwd. Returns {node} or {parent, name} for a
     not-yet-existing final segment, or {error}. */
  function fsResolve(fs, cwd, root, pathStr) {
    if (!fs || !root) return { error: 'filesystem unavailable' };
    var raw = String(pathStr == null ? '' : pathStr).trim();
    if (!raw || raw === '~' || raw === '/') return { node: root };
    var cur = (raw.charAt(0) === '/' || raw === '~' || raw.indexOf('~/') === 0) ? root : cwd;
    var parts = raw.replace(/^~\/?/, '').replace(/^\/+/, '').split('/').filter(function (x) { return x && x !== '.'; });
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (part === '..') {
        if (cur.id !== root.id) {
          var parent = null;
          try { parent = typeof fs.parentOf === 'function' ? fs.parentOf(cur.id) : null; } catch (e) { parent = null; }
          if (!parent) {
            /* walk from root to find the parent */
            parent = findParent(fs, root, cur.id) || root;
          }
          cur = parent;
        }
        continue;
      }
      if (cur.type !== 'folder') return { error: 'not a directory: ' + cur.name };
      var kids = fsChildren(fs, cur.id);
      var next = null;
      for (var k = 0; k < kids.length; k++) if (kids[k].name === part) { next = kids[k]; break; }
      if (!next) {
        if (i === parts.length - 1) return { parent: cur, name: part };
        return { error: 'no such file or directory: ' + raw };
      }
      cur = next;
    }
    return { node: cur };
  }
  function findParent(fs, node, targetId) {
    var kids = fsChildren(fs, node.id);
    for (var i = 0; i < kids.length; i++) {
      if (kids[i].id === targetId) return node;
      if (kids[i].type === 'folder') {
        var found = findParent(fs, kids[i], targetId);
        if (found) return found;
      }
    }
    return null;
  }
  function tokenize(line) {
    var out = [], re = /"([^"]*)"|'([^']*)'|(\S+)/g, m;
    while ((m = re.exec(line)) !== null) out.push(m[1] != null ? m[1] : (m[2] != null ? m[2] : m[3]));
    return out;
  }
  function resultError(res, fallback) {
    if (res && res.ok === false) return res.error || fallback;
    return null;
  }

  function createTerminal(ctx) {
    var fs = fsOf(ctx);
    var me = userName(ctx);
    var root = fsRoot(fs);
    var cwd = root;
    var history = [], histIdx = -1, draft = '';
    var cleanups = [], closed = false;

    var el = rootEl('term-root',
      '<div class="term-scroll" role="log" aria-label="Terminal output"></div>');
    var scroll = el.querySelector('.term-scroll');

    function print(text, cls) {
      var line = document.createElement('div');
      line.className = 'term-line' + (cls ? ' ' + cls : '');
      line.textContent = text == null ? '' : String(text);
      /* keep the input row last */
      if (inputRow && inputRow.parentNode === scroll) scroll.insertBefore(line, inputRow);
      else scroll.appendChild(line);
      scroll.scrollTop = scroll.scrollHeight;
      return line;
    }
    function printRich(parts) { /* parts: [{t, cls}] — textContent only, always inert */
      var line = document.createElement('div');
      line.className = 'term-line';
      parts.forEach(function (p) {
        var s = document.createElement('span');
        if (p.cls) s.className = p.cls;
        s.textContent = p.t;
        line.appendChild(s);
      });
      if (inputRow && inputRow.parentNode === scroll) scroll.insertBefore(line, inputRow);
      else scroll.appendChild(line);
      scroll.scrollTop = scroll.scrollHeight;
      return line;
    }
    function promptText() {
      return me + '@solstice:' + fsPath(fs, cwd, root) + '$';
    }

    var inputRow = document.createElement('div');
    inputRow.className = 'term-inputrow term-line';
    var promptSpan = document.createElement('span');
    var input = document.createElement('input');
    input.className = 'term-input';
    input.type = 'text';
    input.setAttribute('aria-label', 'Terminal command');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('autocapitalize', 'off');
    input.setAttribute('spellcheck', 'false');
    inputRow.appendChild(promptSpan);
    inputRow.appendChild(input);
    scroll.appendChild(inputRow);

    function refreshPrompt() {
      promptSpan.textContent = '';
      var a = document.createElement('span'); a.className = 'term-prompt-user';
      a.textContent = me + '@solstice';
      var b = document.createElement('span'); b.textContent = ':';
      var c = document.createElement('span'); c.className = 'term-prompt-path';
      c.textContent = fsPath(fs, cwd, root);
      var d = document.createElement('span'); d.textContent = '$';
      promptSpan.appendChild(a); promptSpan.appendChild(b);
      promptSpan.appendChild(c); promptSpan.appendChild(d);
    }

    print('SolsticeOS Terminal — one sky, real files. Type "help" to begin.', 'term-dim');
    if (!fs || !root) print('warning: filesystem unavailable in this session.', 'term-err');
    refreshPrompt();

    function echoCommand(line) {
      printRich([
        { t: me + '@solstice', cls: 'term-prompt-user' },
        { t: ':' },
        { t: fsPath(fs, cwd, root), cls: 'term-prompt-path' },
        { t: '$ ' + line }
      ]);
    }

    function writeFile(pathStr, content, append) {
      var r = fsResolve(fs, cwd, root, pathStr);
      if (r.error) return r.error;
      if (r.node) {
        if (r.node.type === 'folder') return 'is a directory: ' + pathStr;
        var existing = '';
        if (append) {
          try { var rd = fs.read(r.node.id); existing = typeof rd === 'string' ? rd : (rd && rd.content) || r.node.content || ''; } catch (e) { existing = r.node.content || ''; }
        }
        var res = fs.write(r.node.id, existing + content);
        return resultError(res, 'write failed');
      }
      var created = fs.createFile(r.parent.id, r.name, content);
      return resultError(created, 'could not create ' + pathStr);
    }

    function removeRecursive(node) {
      if (node.type === 'folder') {
        fsChildren(fs, node.id).slice().forEach(function (kid) { removeRecursive(kid); });
      }
      return fs.remove(node.id);
    }

    function run(rawLine) {
      var line = rawLine.trim();
      echoCommand(rawLine);
      if (!line) return;
      history.push(rawLine); histIdx = -1; draft = '';

      /* echo with redirection is parsed from the raw line so spaces survive */
      var redir = line.match(/^echo\s+([\s\S]*?)\s*(>>|>)\s*(\S+)\s*$/);
      if (redir) {
        var text = redir[1].replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
        var err = writeFile(redir[3], text + '\n', redir[2] === '>>');
        if (err) print('echo: ' + err, 'term-err');
        return;
      }

      var args = tokenize(line);
      var cmd = (args.shift() || '').toLowerCase();

      try {
        switch (cmd) {
          case 'help':
            print([
              'Commands:',
              '  ls [path]            list a folder',
              '  cd <path>            change folder (cd .. goes up, cd ~ home)',
              '  pwd                  print working folder',
              '  cat <file>           print a file',
              '  echo <text>          print text    echo <text> > file  writes it',
              '  mkdir <name>         new folder    touch <name>  new empty file',
              '  rm [-r] <path>       delete a file (or folder with -r)',
              '  open <app>           open an app, e.g. open files',
              '  sky [hour|auto]      show or set the sky, e.g. sky 18.5',
              '  whoami · date · neofetch · history · clear · exit',
              'Keys: ↑/↓ history, Tab completes, Ctrl+L clears, Ctrl+C cancels.'
            ].join('\n'));
            break;

          case 'ls': {
            var target = args[0] ? fsResolve(fs, cwd, root, args[0]) : { node: cwd };
            if (target.error || !target.node) { print('ls: ' + (target.error || 'no such file or directory: ' + args[0]), 'term-err'); break; }
            if (target.node.type !== 'folder') { print(target.node.name); break; }
            var kids = fsChildren(fs, target.node.id).slice().sort(function (a, b) {
              if ((a.type === 'folder') !== (b.type === 'folder')) return a.type === 'folder' ? -1 : 1;
              return a.name.localeCompare(b.name);
            });
            if (!kids.length) { print('(empty)', 'term-dim'); break; }
            printRich(kids.flatMap(function (kid, i) {
              var parts = [{ t: kid.name + (kid.type === 'folder' ? '/' : ''), cls: kid.type === 'folder' ? 'term-dir' : 'term-file' }];
              if (i < kids.length - 1) parts.push({ t: '   ' });
              return parts;
            }));
            break;
          }

          case 'cd': {
            if (!args[0] || args[0] === '~') { cwd = root; break; }
            var dest = fsResolve(fs, cwd, root, args[0]);
            if (dest.error || !dest.node) print('cd: no such file or directory: ' + args[0], 'term-err');
            else if (dest.node.type !== 'folder') print('cd: not a directory: ' + args[0], 'term-err');
            else cwd = dest.node;
            break;
          }

          case 'pwd':
            print(fsPath(fs, cwd, root).replace(/^~/, '/home/' + me));
            break;

          case 'cat': {
            if (!args[0]) { print('usage: cat <file>', 'term-err'); break; }
            var f = fsResolve(fs, cwd, root, args[0]);
            if (f.error || !f.node) { print('cat: no such file: ' + args[0], 'term-err'); break; }
            if (f.node.type === 'folder') { print('cat: is a directory: ' + args[0], 'term-err'); break; }
            var content = '';
            try {
              var rd2 = fs.read(f.node.id);
              content = typeof rd2 === 'string' ? rd2 : (rd2 && typeof rd2.content === 'string' ? rd2.content : (f.node.content || ''));
            } catch (e) { content = f.node.content || ''; }
            if (/^data:(image|audio|video)\//.test(content)) print('(binary file, ' + fmtBytes(content.length) + ')', 'term-dim');
            else print(content.replace(/\n$/, ''));
            break;
          }

          case 'echo':
            print(args.join(' '));
            break;

          case 'mkdir': case 'touch': {
            if (!args[0]) { print('usage: ' + cmd + ' <name>', 'term-err'); break; }
            var made = fsResolve(fs, cwd, root, args[0]);
            if (made.error) { print(cmd + ': ' + made.error, 'term-err'); break; }
            if (made.node) { if (cmd === 'mkdir') print('mkdir: already exists: ' + args[0], 'term-err'); break; }
            var res2 = cmd === 'mkdir'
              ? fs.createFolder(made.parent.id, made.name)
              : fs.createFile(made.parent.id, made.name, '');
            var e2 = resultError(res2, 'could not create ' + args[0]);
            if (e2) print(cmd + ': ' + e2, 'term-err');
            break;
          }

          case 'rm': {
            var recursive = args.indexOf('-r') !== -1 || args.indexOf('-rf') !== -1;
            var pathArg = args.filter(function (a) { return a.charAt(0) !== '-'; })[0];
            if (!pathArg) { print('usage: rm [-r] <path>', 'term-err'); break; }
            var victim = fsResolve(fs, cwd, root, pathArg);
            if (victim.error || !victim.node) { print('rm: no such file or directory: ' + pathArg, 'term-err'); break; }
            if (root && victim.node.id === root.id) { print('rm: refusing to delete home', 'term-err'); break; }
            if (victim.node.type === 'folder' && !recursive && fsChildren(fs, victim.node.id).length) {
              print('rm: folder not empty (use rm -r): ' + pathArg, 'term-err'); break;
            }
            var res3 = recursive ? removeRecursive(victim.node) : fs.remove(victim.node.id);
            var e3 = resultError(res3, 'could not remove ' + pathArg);
            if (e3) print('rm: ' + e3, 'term-err');
            else if (cwd && victim.node.id === cwd.id) cwd = root;
            break;
          }

          case 'clear':
            Array.prototype.slice.call(scroll.children).forEach(function (n) {
              if (n !== inputRow) scroll.removeChild(n);
            });
            break;

          case 'whoami': print(me); break;
          case 'date': print(new Date().toString()); break;
          case 'history':
            print(history.map(function (h, i) { return '  ' + (i + 1) + '  ' + h; }).join('\n') || '(no history yet)');
            break;

          case 'neofetch': {
            var now = skyNow(ctx);
            var usage = 0;
            try { usage = fs && typeof fs.usageBytes === 'function' ? fs.usageBytes() : 0; } catch (e) { usage = 0; }
            printRich([{ t: me + '@solstice', cls: 'term-prompt-user' }]);
            print([
              '  OS        SolsticeOS 2.0.0 (One Sky)',
              '  Sky       ' + now.phase + ' · ' + fmtHour(now.hour) + ' (' + sGet(ctx, 'sky.mode', 'auto') + ')',
              '  Apps      ' + ((window.Sol && Sol.apps) ? Sol.apps.length : 0) + ' installed',
              '  Storage   ' + fmtBytes(usage) + ' used by ' + me,
              '  CPU       ' + (navigator.hardwareConcurrency || '?') + ' cores',
              '  Screen    ' + screen.width + '×' + screen.height,
              '  Shell     solsh — type "help"'
            ].join('\n'));
            break;
          }

          case 'open': {
            if (!args[0]) { print('usage: open <app>   (try: open files)', 'term-err'); break; }
            var want = args.join(' ').toLowerCase();
            var apps = (window.Sol && Sol.apps) || [];
            var hit = null;
            for (var ai = 0; ai < apps.length; ai++) {
              if (apps[ai].id.toLowerCase() === want || apps[ai].title.toLowerCase() === want) { hit = apps[ai]; break; }
            }
            if (!hit) {
              print('open: no app called "' + args.join(' ') + '". Apps: ' +
                apps.map(function (a) { return a.id; }).join(', '), 'term-err');
            } else {
              print('Opening ' + hit.title + '…', 'term-ok');
              openApp(ctx, hit.id);
            }
            break;
          }

          case 'sky': {
            if (!args[0]) {
              var n2 = skyNow(ctx);
              print('Sky: ' + n2.phase + ' at ' + fmtHour(n2.hour) +
                ' (' + sGet(ctx, 'sky.mode', 'auto') + ' mode, speed ' + sGet(ctx, 'sky.speed', 1) + '×). ' +
                'Try "sky 18.5" for dusk or "sky auto".');
              break;
            }
            if (args[0].toLowerCase() === 'auto') {
              sSet(ctx, 'sky.mode', 'auto'); applySkySettings(ctx);
              print('Sky back to real time.', 'term-ok');
              break;
            }
            var hour = parseFloat(args[0]);
            if (isNaN(hour) || hour < 0 || hour > 24) { print('sky: give an hour 0–24, or "auto"', 'term-err'); break; }
            sSet(ctx, 'sky.mode', 'manual'); sSet(ctx, 'sky.hour', hour);
            applySkySettings(ctx);
            print('Sky set to ' + fmtHour(hour) + ' (' + phaseForHour(hour) + ').', 'term-ok');
            break;
          }

          case 'exit': case 'quit':
            if (ctx.win && typeof ctx.win.close === 'function') ctx.win.close();
            break;

          default:
            print(cmd + ': command not found — type "help"', 'term-err');
        }
      } catch (err) {
        print(cmd + ': ' + (err && err.message ? err.message : 'failed'), 'term-err');
      }
      refreshPrompt();
    }

    function complete() {
      var value = input.value;
      var uptoCursor = value.slice(0, input.selectionStart == null ? value.length : input.selectionStart);
      var words = uptoCursor.split(/\s+/);
      var fragment = words[words.length - 1] || '';
      var candidates;
      if (words.length <= 1) {
        candidates = TERM_COMMANDS.filter(function (c) { return c.indexOf(fragment) === 0; });
      } else if (words[0].toLowerCase() === 'open') {
        candidates = ((window.Sol && Sol.apps) || []).map(function (a) { return a.id; })
          .filter(function (c) { return c.indexOf(fragment) === 0; });
      } else {
        var slash = fragment.lastIndexOf('/');
        var dirPart = slash >= 0 ? fragment.slice(0, slash + 1) : '';
        var namePart = slash >= 0 ? fragment.slice(slash + 1) : fragment;
        var dir = dirPart ? fsResolve(fs, cwd, root, dirPart) : { node: cwd };
        var base = dir && dir.node && dir.node.type === 'folder' ? dir.node : cwd;
        candidates = fsChildren(fs, base.id)
          .filter(function (kid) { return kid.name.indexOf(namePart) === 0; })
          .map(function (kid) { return dirPart + kid.name + (kid.type === 'folder' ? '/' : ''); });
      }
      if (!candidates.length) return;
      if (candidates.length === 1) {
        input.value = uptoCursor.slice(0, uptoCursor.length - fragment.length) + candidates[0] +
          (candidates[0].slice(-1) === '/' ? '' : ' ') + value.slice(uptoCursor.length);
      } else {
        /* extend to the longest common prefix, then list the options */
        var prefix = candidates[0];
        candidates.forEach(function (c) {
          while (c.indexOf(prefix) !== 0) prefix = prefix.slice(0, -1);
        });
        if (prefix.length > fragment.length) {
          input.value = uptoCursor.slice(0, uptoCursor.length - fragment.length) + prefix + value.slice(uptoCursor.length);
        }
        echoCommand(input.value);
        print(candidates.join('   '), 'term-dim');
      }
      var end = input.value.length;
      try { input.setSelectionRange(end, end); } catch (e) { /* noop */ }
    }

    cleanups.push(on(input, 'keydown', function (ev) {
      if (ev.key === 'Enter') {
        var line = input.value;
        input.value = '';
        run(line);
      } else if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (!history.length) return;
        if (histIdx === -1) { draft = input.value; histIdx = history.length - 1; }
        else if (histIdx > 0) histIdx--;
        input.value = history[histIdx];
      } else if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        if (histIdx === -1) return;
        histIdx++;
        input.value = histIdx >= history.length ? (histIdx = -1, draft) : history[histIdx];
      } else if (ev.key === 'Tab') {
        ev.preventDefault();
        complete();
      } else if (ev.key === 'l' && (ev.ctrlKey || ev.metaKey)) {
        ev.preventDefault();
        run('clear');
      } else if (ev.key === 'c' && ev.ctrlKey) {
        ev.preventDefault();
        echoCommand(input.value + '^C');
        input.value = ''; histIdx = -1;
      } else if (ev.key === 'u' && ev.ctrlKey) {
        ev.preventDefault();
        input.value = '';
      }
    }));
    cleanups.push(on(scroll, 'click', function () {
      if (!window.getSelection || !String(window.getSelection())) input.focus();
    }));

    var focusTimer = setTimeout(function () { if (!closed) input.focus(); }, 60);

    return {
      el: el,
      onFocus: function () { input.focus(); },
      onClose: function () {
        closed = true;
        clearTimeout(focusTimer);
        cleanups.forEach(function (fn) { fn(); });
      }
    };
  }

  /* ============================ 2) Settings ============================ */

  var ACCENTS = ['#f5b942', '#ff7a59', '#4cc9f0', '#7bd88f', '#f472b6', '#a78bfa', '#f8fafc'];
  var SETTINGS_SECTIONS = [
    ['sky', 'sun', 'Sky'], ['appearance', 'paint', 'Appearance'], ['dock', 'grid', 'Dock'],
    ['clock', 'clock', 'Clock'], ['sound', 'music', 'Sound'], ['account', 'user', 'Account'],
    ['storage', 'folder', 'Storage']
  ];

  function createSettings(ctx) {
    var me = userName(ctx);
    var fs = fsOf(ctx);
    var cleanups = [], closed = false;
    var scrubbing = false;

    var navHtml = SETTINGS_SECTIONS.map(function (s) {
      return '<button type="button" data-section="' + s[0] + '" aria-label="' + esc(s[2]) + ' settings">' +
        icon(s[1], 18) + '<span>' + esc(s[2]) + '</span></button>';
    }).join('');

    var el = rootEl('settings-root',
      '<div class="settings-layout">' +
        '<nav class="settings-nav sidebar" aria-label="Settings sections">' + navHtml + '</nav>' +
        '<div class="settings-scroll">' +
          '<h2 class="settings-h">Settings</h2>' +
          '<p class="settings-sub">Everything previews live and saves for ' + esc(me) + '.</p>' +

          '<section class="settings-section settings-card card" data-section="sky" aria-label="Sky">' +
            '<h3>' + icon('sun', 18) + ' Sky</h3>' +
            '<div class="settings-row"><label id="settings-sky-mode-label">Time source</label>' +
              '<div class="settings-seg seg" role="group" aria-labelledby="settings-sky-mode-label">' +
                '<button type="button" data-sky-mode="auto" aria-pressed="false">Auto (real clock)</button>' +
                '<button type="button" data-sky-mode="manual" aria-pressed="false">Manual</button>' +
              '</div></div>' +
            '<div class="settings-row"><label for="settings-sky-hour">Time of day</label>' +
              '<span class="settings-value" data-sky-readout>—</span></div>' +
            '<div class="settings-row"><input class="settings-slider slider" id="settings-sky-hour" type="range" min="0" max="24" step="0.05" aria-label="Sky hour, 0 to 24"></div>' +
            '<div class="settings-hint">Scrub to move the one sky — dawn, day, dusk and night follow, and every glass window with it. Scrubbing switches to Manual.</div>' +
            '<div class="settings-row"><label for="settings-sky-speed">Sky speed</label>' +
              '<span class="settings-value" data-speed-readout>1×</span></div>' +
            '<div class="settings-row"><input class="settings-slider slider" id="settings-sky-speed" type="range" min="0.25" max="60" step="0.25" aria-label="Sky speed multiplier"></div>' +
            '<div class="settings-hint">1× is real time. Faster speeds let you watch a whole day drift by.</div>' +
            '<div class="settings-row"><label id="settings-weather-label">Weather</label>' +
              '<div class="settings-seg seg" role="group" aria-labelledby="settings-weather-label">' +
                '<button type="button" data-sky-weather="auto" aria-pressed="false">Auto</button>' +
                '<button type="button" data-sky-weather="clear" aria-pressed="false">Clear</button>' +
                '<button type="button" data-sky-weather="cloudy" aria-pressed="false">Cloudy</button>' +
                '<button type="button" data-sky-weather="rain" aria-pressed="false">Rain</button>' +
                '<button type="button" data-sky-weather="snow" aria-pressed="false">Snow</button>' +
              '</div></div>' +
            '<div class="settings-hint">One sky, any weather. Auto follows the season. Aurora shows on some clear nights; the moon keeps its real phase.</div>' +
          '</section>' +

          '<section class="settings-section settings-card card" data-section="appearance" aria-label="Appearance">' +
            '<h3>' + icon('paint', 18) + ' Appearance</h3>' +
            '<div class="settings-row"><label>Accent color</label></div>' +
            '<div class="settings-swatches" data-swatches></div>' +
            '<div class="settings-hint">The sun button lets the sky drive the accent; a swatch pins your own.</div>' +
            '<div class="settings-row"><label for="settings-glass">Glass opacity</label>' +
              '<span class="settings-value" data-glass-readout>—</span></div>' +
            '<div class="settings-row"><input class="settings-slider slider" id="settings-glass" type="range" min="0.25" max="0.9" step="0.01" aria-label="Glass opacity"></div>' +
            '<div class="settings-row"><label id="settings-motion-label">Reduce motion</label>' +
              '<button type="button" class="settings-switch switch" data-reduce-motion role="switch" aria-checked="false" aria-labelledby="settings-motion-label"></button></div>' +
          '</section>' +

          '<section class="settings-section settings-card card" data-section="dock" aria-label="Dock">' +
            '<h3>' + icon('grid', 18) + ' Dock</h3>' +
            '<div class="settings-row"><label id="settings-dock-label">Dock size</label>' +
              '<div class="settings-seg seg" role="group" aria-labelledby="settings-dock-label">' +
                '<button type="button" data-dock-size="s" aria-pressed="false">Small</button>' +
                '<button type="button" data-dock-size="m" aria-pressed="false">Medium</button>' +
                '<button type="button" data-dock-size="l" aria-pressed="false">Large</button>' +
              '</div></div>' +
            '<div class="settings-hint">Pin or unpin apps in the App Store, or right-click a dock icon.</div>' +
            '<div class="settings-row"><button type="button" class="btn" data-open-store>Open App Store</button></div>' +
          '</section>' +

          '<section class="settings-section settings-card card" data-section="clock" aria-label="Clock">' +
            '<h3>' + icon('clock', 18) + ' Clock</h3>' +
            '<div class="settings-row"><label id="settings-clock-label">24-hour clock</label>' +
              '<button type="button" class="settings-switch switch" data-clock24 role="switch" aria-checked="false" aria-labelledby="settings-clock-label"></button></div>' +
          '</section>' +

          '<section class="settings-section settings-card card" data-section="sound" aria-label="Sound">' +
            '<h3>' + icon('music', 18) + ' Sound</h3>' +
            '<div class="settings-row"><label for="settings-volume">Volume</label>' +
              '<span class="settings-value" data-volume-readout>—</span></div>' +
            '<div class="settings-row"><input class="settings-slider slider" id="settings-volume" type="range" min="0" max="1" step="0.01" aria-label="Volume">' +
              '<button type="button" class="btn" data-test-sound>Test sound</button></div>' +
          '</section>' +

          '<section class="settings-section settings-card card" data-section="account" aria-label="Account">' +
            '<h3>' + icon('user', 18) + ' Account</h3>' +
            '<div class="settings-row"><label>Signed in as</label><strong>' + esc(me) + '</strong></div>' +
            '<div data-account-actions></div>' +
            '<div class="settings-row">' +
              '<button type="button" class="btn" data-lock>' + icon('lock', 16) + ' Lock</button>' +
              '<button type="button" class="btn" data-logout data-destructive="1">' + icon('logout', 16) + ' Log out</button>' +
            '</div>' +
          '</section>' +

          '<section class="settings-section settings-card card" data-section="storage" aria-label="Storage">' +
            '<h3>' + icon('folder', 18) + ' Storage</h3>' +
            '<div class="settings-row"><label>Files for ' + esc(me) + '</label>' +
              '<span class="settings-value" data-storage-readout>—</span></div>' +
            '<div class="settings-meter" aria-hidden="true"><i data-storage-bar style="width:0%"></i></div>' +
            '<div class="settings-hint">SolsticeOS keeps everything in this browser (about 5 MB per origin). Large photos are shrunk when saved.</div>' +
            '<div class="settings-row"><button type="button" class="btn settings-danger" data-reset data-destructive="1">' +
              icon('trash', 16) + ' Reset my data…</button></div>' +
          '</section>' +
        '</div>' +
      '</div>');

    var scroll = el.querySelector('.settings-scroll');
    function q(sel) { return el.querySelector(sel); }
    function qa(sel) { return Array.prototype.slice.call(el.querySelectorAll(sel)); }

    /* --- section nav + onArgs highlight --- */
    function goToSection(name) {
      var sec = q('.settings-section[data-section="' + name + '"]');
      if (!sec) return;
      qa('.settings-nav button').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-section') === name);
      });
      sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      sec.classList.add('settings-flash');
      setTimeout(function () { sec.classList.remove('settings-flash'); }, 1600);
    }
    qa('.settings-nav button').forEach(function (b) {
      cleanups.push(on(b, 'click', function () { goToSection(b.getAttribute('data-section')); }));
    });

    /* --- sky --- */
    var hourSlider = q('#settings-sky-hour');
    var speedSlider = q('#settings-sky-speed');
    var skyReadout = q('[data-sky-readout]');
    var speedReadout = q('[data-speed-readout]');

    function refreshSkyControls() {
      var mode = sGet(ctx, 'sky.mode', 'auto');
      qa('[data-sky-mode]').forEach(function (b) {
        b.setAttribute('aria-pressed', String(b.getAttribute('data-sky-mode') === mode));
      });
      var now = skyNow(ctx);
      if (!scrubbing) hourSlider.value = String(mode === 'manual' ? Number(sGet(ctx, 'sky.hour', 12)) : now.hour);
      skyReadout.textContent = fmtHour(Number(hourSlider.value)) + ' · ' + now.phase;
      qa('[data-sky-weather]').forEach(function (b) {
        b.setAttribute('aria-pressed', String(b.getAttribute('data-sky-weather') === sGet(ctx, 'sky.weather', 'auto')));
      });
      var speed = Number(sGet(ctx, 'sky.speed', 1)) || 1;
      if (document.activeElement !== speedSlider) speedSlider.value = String(speed);
      speedReadout.textContent = (Math.round(speed * 100) / 100) + '×';
    }
    qa('[data-sky-mode]').forEach(function (b) {
      cleanups.push(on(b, 'click', function () {
        var mode = b.getAttribute('data-sky-mode');
        if (mode === 'manual') sSet(ctx, 'sky.hour', skyNow(ctx).hour);
        sSet(ctx, 'sky.mode', mode);
        applySkySettings(ctx);
        refreshSkyControls();
      }));
    });
    qa('[data-sky-weather]').forEach(function (b) {
      cleanups.push(on(b, 'click', function () {
        sSet(ctx, 'sky.weather', b.getAttribute('data-sky-weather'));
        var sky2 = skyOf(ctx);
        if (sky2 && sky2.setWeather) sky2.setWeather(b.getAttribute('data-sky-weather'));
        refreshSkyControls();
      }));
    });
    cleanups.push(on(hourSlider, 'pointerdown', function () { scrubbing = true; }));
    cleanups.push(on(window, 'pointerup', function () { scrubbing = false; }));
    cleanups.push(on(hourSlider, 'input', function () {
      scrubbing = true;
      sSet(ctx, 'sky.mode', 'manual');
      sSet(ctx, 'sky.hour', Number(hourSlider.value));
      applySkySettings(ctx);
      qa('[data-sky-mode]').forEach(function (b) {
        b.setAttribute('aria-pressed', String(b.getAttribute('data-sky-mode') === 'manual'));
      });
      skyReadout.textContent = fmtHour(Number(hourSlider.value)) + ' · ' + phaseForHour(Number(hourSlider.value));
    }));
    cleanups.push(on(hourSlider, 'change', function () { scrubbing = false; refreshSkyControls(); }));
    cleanups.push(on(speedSlider, 'input', function () {
      sSet(ctx, 'sky.speed', Number(speedSlider.value));
      applySkySettings(ctx);
      speedReadout.textContent = (Math.round(Number(speedSlider.value) * 100) / 100) + '×';
    }));

    /* phase readout stays live in auto mode */
    var skyTimer = setInterval(function () { if (!closed) refreshSkyControls(); }, 1000);
    var sky = skyOf(ctx);
    if (sky && typeof sky.onChange === 'function') {
      try {
        var offSky = sky.onChange(function () { if (!closed) refreshSkyControls(); });
        if (typeof offSky === 'function') cleanups.push(offSky);
      } catch (e) { /* interval above covers it */ }
    }

    /* --- appearance --- */
    var swatchWrap = q('[data-swatches]');
    function refreshSwatches() {
      var accent = sGet(ctx, 'accent', null);
      swatchWrap.innerHTML = '';
      var skyBtn = document.createElement('button');
      skyBtn.type = 'button';
      skyBtn.className = 'settings-swatch';
      skyBtn.innerHTML = icon('sun', 18);
      skyBtn.title = 'Sky-driven accent';
      skyBtn.setAttribute('aria-label', 'Sky-driven accent');
      skyBtn.setAttribute('aria-pressed', String(!accent));
      skyBtn.addEventListener('click', function () {
        sSet(ctx, 'accent', null);
        document.documentElement.style.removeProperty('--accent');
        refreshSwatches();
      });
      swatchWrap.appendChild(skyBtn);
      ACCENTS.forEach(function (color) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'settings-swatch';
        b.style.background = color;
        b.title = 'Accent ' + color;
        b.setAttribute('aria-label', 'Accent color ' + color);
        b.setAttribute('aria-pressed', String(accent === color));
        b.addEventListener('click', function () {
          sSet(ctx, 'accent', color);
          document.documentElement.style.setProperty('--accent', color);
          refreshSwatches();
        });
        swatchWrap.appendChild(b);
      });
    }
    refreshSwatches();

    var glassSlider = q('#settings-glass');
    var glassReadout = q('[data-glass-readout]');
    function refreshGlass() {
      var v = Number(sGet(ctx, 'glass', 0.55));
      glassSlider.value = String(v);
      glassReadout.textContent = Math.round(v * 100) + '%';
    }
    cleanups.push(on(glassSlider, 'input', function () {
      var v = Number(glassSlider.value);
      sSet(ctx, 'glass', v);
      document.documentElement.style.setProperty('--glass-alpha', String(v));
      glassReadout.textContent = Math.round(v * 100) + '%';
    }));
    refreshGlass();

    var motionBtn = q('[data-reduce-motion]');
    function refreshMotion() {
      motionBtn.setAttribute('aria-checked', String(!!sGet(ctx, 'reduceMotion', false)));
    }
    cleanups.push(on(motionBtn, 'click', function () {
      sSet(ctx, 'reduceMotion', !sGet(ctx, 'reduceMotion', false));
      refreshMotion();
    }));
    refreshMotion();

    /* --- dock / clock / sound --- */
    function refreshDock() {
      var size = sGet(ctx, 'dock.size', 'm');
      qa('[data-dock-size]').forEach(function (b) {
        b.setAttribute('aria-pressed', String(b.getAttribute('data-dock-size') === size));
      });
    }
    qa('[data-dock-size]').forEach(function (b) {
      cleanups.push(on(b, 'click', function () {
        sSet(ctx, 'dock.size', b.getAttribute('data-dock-size'));
        refreshDock();
      }));
    });
    refreshDock();
    cleanups.push(on(q('[data-open-store]'), 'click', function () { openApp(ctx, 'store'); }));

    var clockBtn = q('[data-clock24]');
    function refreshClock() {
      clockBtn.setAttribute('aria-checked', String(!!sGet(ctx, 'clock24', false)));
    }
    cleanups.push(on(clockBtn, 'click', function () {
      sSet(ctx, 'clock24', !sGet(ctx, 'clock24', false));
      refreshClock();
    }));
    refreshClock();

    var volumeSlider = q('#settings-volume');
    var volumeReadout = q('[data-volume-readout]');
    function refreshVolume() {
      var v = Number(sGet(ctx, 'volume', 0.8));
      volumeSlider.value = String(v);
      volumeReadout.textContent = Math.round(v * 100) + '%';
    }
    cleanups.push(on(volumeSlider, 'input', function () {
      var v = Number(volumeSlider.value);
      sSet(ctx, 'volume', v);
      var audio = audioOf(ctx);
      if (audio && typeof audio.setVolume === 'function') { try { audio.setVolume(v); } catch (e) { /* noop */ } }
      volumeReadout.textContent = Math.round(v * 100) + '%';
    }));
    refreshVolume();
    cleanups.push(on(q('[data-test-sound]'), 'click', function () {
      var audio = audioOf(ctx);
      if (!audio || typeof audio.note !== 'function') { notify(ctx, 'Sound', 'Audio is not available in this session.'); return; }
      try {
        if (typeof audio.ensure === 'function') audio.ensure();
        if (typeof audio.setVolume === 'function') audio.setVolume(Number(sGet(ctx, 'volume', 0.8)));
        var t = typeof audio.now === 'function' ? audio.now() : 0;
        audio.note({ midi: 72, time: t, dur: 0.35, type: 'sine', gain: 0.5 });
        audio.note({ midi: 79, time: t + 0.14, dur: 0.45, type: 'sine', gain: 0.5 });
      } catch (e) { notify(ctx, 'Sound', 'Could not play the test sound.'); }
    }));

    /* --- account --- */
    var auth = window.Sol && Sol.Auth ? Sol.Auth : null;
    var accountActions = q('[data-account-actions]');
    var isGuest = me.toLowerCase() === 'guest';

    if (auth && typeof auth.changePassword === 'function' && !isGuest) {
      var pwRow = document.createElement('div');
      pwRow.className = 'settings-row';
      pwRow.innerHTML = '<label>Password</label>';
      var pwBtn = document.createElement('button');
      pwBtn.type = 'button'; pwBtn.className = 'btn'; pwBtn.textContent = 'Change password…';
      pwBtn.addEventListener('click', function () {
        promptDlg({ title: 'Change password', label: 'Current password', password: true }).then(function (oldPass) {
          if (oldPass == null) return null;
          return promptDlg({ title: 'Change password', label: 'New password (at least 4 characters)', password: true })
            .then(function (newPass) {
              if (newPass == null) return null;
              if (String(newPass).length < 4) { notify(ctx, 'Account', 'New password needs at least 4 characters.'); return null; }
              return auth.changePassword(me, oldPass, newPass);
            });
        }).then(function (res) {
          if (!res) return;
          if (res.ok === false) notify(ctx, 'Account', res.error || 'Could not change the password.');
          else notify(ctx, 'Account', 'Password changed.');
        }).catch(function () { notify(ctx, 'Account', 'Could not change the password.'); });
      });
      pwRow.appendChild(pwBtn);
      accountActions.appendChild(pwRow);
    }

    var deleteRow = document.createElement('div');
    deleteRow.className = 'settings-row';
    if (isGuest) {
      deleteRow.innerHTML = '<span class="settings-hint">Guest has no password and cannot be deleted. Create an account from the login screen to keep your own sky.</span>';
    } else {
      deleteRow.innerHTML = '<label>Delete this account</label>';
      var deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'btn settings-danger';
      deleteBtn.setAttribute('data-destructive', '1');
      deleteBtn.innerHTML = icon('trash', 16) + ' Delete account…';
      deleteBtn.addEventListener('click', function () {
        promptDlg({ title: 'Delete account', label: 'Enter your password to delete ' + me, password: true }).then(function (pass) {
          if (pass == null) return null;
          return confirmDlg({
            title: 'Delete ' + me + '?',
            body: 'Your files, settings and pins in this browser will be removed. This cannot be undone.',
            danger: true
          }).then(function (yes) {
            if (!yes) return null;
            if (!auth || typeof auth.deleteUser !== 'function') {
              notify(ctx, 'Account', 'Account deletion is not available in this session.');
              return null;
            }
            return auth.deleteUser(me, pass);
          });
        }).then(function (res) {
          if (!res) return;
          if (res.ok === false) { notify(ctx, 'Account', res.error || 'Could not delete the account.'); return; }
          notify(ctx, 'Account', 'Account deleted.');
          shellAction('logout', 'Your account is deleted — reload to return to the login screen.');
        }).catch(function () { notify(ctx, 'Account', 'Could not delete the account.'); });
      });
      deleteRow.appendChild(deleteBtn);
    }
    accountActions.appendChild(deleteRow);

    function shellAction(name, fallbackMsg) {
      var fn = null;
      if (ctx) {
        if (typeof ctx[name] === 'function') fn = ctx[name];
        else if (name === 'logout' && typeof ctx.onLogout === 'function') fn = ctx.onLogout;
        else if (name === 'lock' && typeof ctx.onLock === 'function') fn = ctx.onLock;
        else if (ctx.actions && typeof ctx.actions[name] === 'function') fn = ctx.actions[name];
      }
      if (fn) { fn(); return true; }
      notify(ctx, 'Account', fallbackMsg);
      return false;
    }
    cleanups.push(on(q('[data-lock]'), 'click', function () {
      shellAction('lock', 'Use the user menu in the top bar to lock SolsticeOS.');
    }));
    cleanups.push(on(q('[data-logout]'), 'click', function () {
      shellAction('logout', 'Use the user menu in the top bar to log out.');
    }));

    /* --- storage --- */
    function refreshStorage() {
      var usage = 0;
      try { usage = fs && typeof fs.usageBytes === 'function' ? fs.usageBytes() : 0; } catch (e) { usage = 0; }
      q('[data-storage-readout]').textContent = fmtBytes(usage);
      q('[data-storage-bar]').style.width = Math.min(100, (usage / (5 * 1024 * 1024)) * 100) + '%';
    }
    refreshStorage();
    cleanups.push(on(q('[data-reset]'), 'click', function () {
      confirmDlg({
        title: 'Reset data for ' + me + '?',
        body: 'Files, settings and pins for this account in this browser will be cleared and reseeded. Other accounts are untouched. This cannot be undone.',
        danger: true
      }).then(function (yes) {
        if (!yes) return;
        try {
          var doomed = [];
          for (var i = 0; i < localStorage.length; i++) {
            var key = localStorage.key(i);
            if (!key) continue;
            var m = key.match(/^solstice:(fs|settings):(.+)$/);
            if (m && m[2].toLowerCase() === me.toLowerCase()) doomed.push(key);
          }
          doomed.forEach(function (key) { localStorage.removeItem(key); });
          if (fs && typeof fs.init === 'function') fs.init(me);
        } catch (e) { /* storage may be unavailable; still report honestly below */ }
        refreshStorage(); refreshSkyControls(); refreshSwatches();
        refreshGlass(); refreshDock(); refreshClock(); refreshVolume(); refreshMotion();
        notify(ctx, 'Storage', 'Data reset for ' + me + '. Log out and back in (or reload) to start fresh.');
      });
    }));

    refreshSkyControls();
    if (ctx.args && ctx.args.section) {
      setTimeout(function () { if (!closed) goToSection(ctx.args.section); }, 80);
    }

    return {
      el: el,
      onArgs: function (args) {
        if (args && args.section) goToSection(args.section);
        refreshSkyControls(); refreshStorage();
      },
      onFocus: function () { refreshSkyControls(); refreshStorage(); },
      onClose: function () {
        closed = true;
        clearInterval(skyTimer);
        cleanups.forEach(function (fn) { fn(); });
      }
    };
  }

  /* ========================= 3) System Monitor ========================= */

  function uaSummary() {
    var ua = navigator.userAgent || '';
    var browser = 'Browser';
    if (/Edg\//.test(ua)) browser = 'Edge';
    else if (/OPR\//.test(ua)) browser = 'Opera';
    else if (/Firefox\//.test(ua)) browser = 'Firefox';
    else if (/Chrome\//.test(ua)) browser = 'Chrome';
    else if (/Safari\//.test(ua)) browser = 'Safari';
    var os = 'Unknown OS';
    if (/Windows/.test(ua)) os = 'Windows';
    else if (/Android/.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/.test(ua)) os = 'iOS';
    else if (/Mac OS X|Macintosh/.test(ua)) os = 'macOS';
    else if (/Linux/.test(ua)) os = 'Linux';
    return { short: browser + ' on ' + os, full: ua };
  }
  function fmtUptime(ms) {
    var s = Math.floor(ms / 1000);
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    if (h) return h + 'h ' + m + 'm ' + sec + 's';
    if (m) return m + 'm ' + sec + 's';
    return sec + 's';
  }

  function createMonitor(ctx) {
    var cleanups = [], closed = false;
    var ua = uaSummary();

    var el = rootEl('monitor-root',
      '<div class="monitor-scroll">' +
        '<h2 class="monitor-h">System Monitor</h2>' +
        '<p class="monitor-sub">Live numbers from this browser — nothing is estimated silently; unavailable sensors say so.</p>' +
        '<div class="monitor-grid">' +
          statCard('fps', 'Frame rate', '—', 'frames per second') +
          statCard('frame', 'Frame time', '—', 'average, last second') +
          statCard('cores', 'CPU cores', String(navigator.hardwareConcurrency || '—'), 'navigator.hardwareConcurrency') +
          statCard('memory', 'Device memory', navigator.deviceMemory ? navigator.deviceMemory + ' GB' : 'Not exposed', navigator.deviceMemory ? 'approximate, browser-reported' : 'this browser hides it') +
          statCard('heap', 'JS heap', '—', 'used / total, if exposed') +
          statCard('storage', 'Storage', '—', 'origin usage / quota') +
          statCard('battery', 'Battery', '—', 'if exposed by the browser') +
          statCard('uptime', 'Uptime', '—', 'since SolsticeOS loaded') +
          statCard('screen', 'Screen', screen.width + '×' + screen.height, 'viewport —') +
          statCard('sky', 'Sky', '—', 'phase · time · mode') +
        '</div>' +
        '<div class="monitor-graphs">' +
          '<div class="monitor-card card"><h3>Frame time (ms)</h3>' +
            '<canvas class="monitor-canvas" data-graph="frame" aria-label="Frame time graph"></canvas>' +
            '<div class="monitor-note" data-graph-note="frame">Lower is smoother; 16.7 ms is 60 fps.</div></div>' +
          '<div class="monitor-card card"><h3>Memory (MB)</h3>' +
            '<canvas class="monitor-canvas" data-graph="memory" aria-label="Memory graph"></canvas>' +
            '<div class="monitor-note" data-graph-note="memory">JS heap when the browser exposes it.</div></div>' +
        '</div>' +
        '<div class="monitor-card card" style="margin-top:12px"><h3>Browser</h3>' +
          '<div><strong>' + esc(ua.short) + '</strong></div>' +
          '<div class="monitor-ua">' + esc(ua.full) + '</div>' +
          '<div class="monitor-ua">Language ' + esc(navigator.language || '—') +
            ' · ' + (navigator.onLine ? 'online' : 'offline') +
            ' · ' + (((window.Sol && Sol.apps) || []).length) + ' apps registered</div>' +
        '</div>' +
      '</div>');

    function statCard(id, label, value, note) {
      return '<div class="monitor-card card monitor-stat"><div class="monitor-k">' + esc(label) + '</div>' +
        '<div class="monitor-v" data-stat="' + id + '">' + esc(value) + '</div>' +
        '<div class="monitor-note" data-note="' + id + '">' + esc(note) + '</div></div>';
    }
    function setStat(id, value, note) {
      var v = el.querySelector('[data-stat="' + id + '"]');
      if (v) v.textContent = value;
      if (note != null) {
        var n = el.querySelector('[data-note="' + id + '"]');
        if (n) n.textContent = note;
      }
    }

    /* FPS via rAF; frame times feed the CPU-ish graph */
    var frames = 0, frameMsTotal = 0, lastStamp = performance.now();
    var fps = 0, avgFrameMs = 0, rafId = 0;
    var frameHistory = [], memoryHistory = [];
    function loop(stamp) {
      if (closed) return;
      var dt = stamp - lastStamp;
      lastStamp = stamp;
      if (dt > 0 && dt < 1000) { frames++; frameMsTotal += dt; }
      rafId = requestAnimationFrame(loop);
    }
    rafId = requestAnimationFrame(loop);

    function drawGraph(canvas, data, color, minMax) {
      if (!canvas) return;
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var w = canvas.clientWidth || 300, h = canvas.clientHeight || 110;
      if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      var g = canvas.getContext('2d');
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      var accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#f5b942';
      g.strokeStyle = 'rgba(160,175,200,.25)';
      g.lineWidth = 1;
      for (var i = 1; i < 4; i++) {
        g.beginPath(); g.moveTo(0, (h / 4) * i); g.lineTo(w, (h / 4) * i); g.stroke();
      }
      if (data.length < 2) return;
      var max = minMax;
      data.forEach(function (v) { if (v > max) max = v; });
      g.strokeStyle = color || accent;
      g.lineWidth = 2;
      g.beginPath();
      data.forEach(function (v, idx) {
        var x = (idx / 59) * w;
        var y = h - 4 - (Math.min(v, max) / max) * (h - 12);
        if (idx === 0) g.moveTo(x, y); else g.lineTo(x, y);
      });
      g.stroke();
      g.fillStyle = color || accent;
      g.font = '11px system-ui, sans-serif';
      g.fillText('max ' + (Math.round(max * 10) / 10), 6, 14);
    }

    var battery = null, batteryCleanups = [];
    if (navigator.getBattery) {
      navigator.getBattery().then(function (bat) {
        if (closed) return;
        battery = bat;
        var update = function () { refreshBattery(); };
        bat.addEventListener('levelchange', update);
        bat.addEventListener('chargingchange', update);
        batteryCleanups.push(function () {
          bat.removeEventListener('levelchange', update);
          bat.removeEventListener('chargingchange', update);
        });
        refreshBattery();
      }).catch(function () { setStat('battery', 'Not exposed', 'this browser hides it'); });
    } else {
      setStat('battery', 'Not exposed', 'this browser hides it');
    }
    function refreshBattery() {
      if (!battery) return;
      setStat('battery', Math.round(battery.level * 100) + '%',
        battery.charging ? 'charging' : 'on battery');
    }

    var tick = 0;
    function refresh() {
      if (closed) return;
      tick++;
      fps = frames;
      avgFrameMs = frames ? frameMsTotal / frames : 0;
      frames = 0; frameMsTotal = 0;
      setStat('fps', String(fps), fps >= 50 ? 'smooth' : (fps >= 24 ? 'okay' : 'struggling — check heavy windows'));
      setStat('frame', avgFrameMs ? avgFrameMs.toFixed(1) + ' ms' : '—');
      frameHistory.push(avgFrameMs);
      if (frameHistory.length > 60) frameHistory.shift();

      var memMB = null;
      if (performance.memory && performance.memory.usedJSHeapSize) {
        memMB = performance.memory.usedJSHeapSize / (1024 * 1024);
        setStat('heap', fmtBytes(performance.memory.usedJSHeapSize),
          'of ' + fmtBytes(performance.memory.totalJSHeapSize) + ' heap');
      } else {
        setStat('heap', 'Not exposed', 'this browser hides it');
      }
      memoryHistory.push(memMB || 0);
      if (memoryHistory.length > 60) memoryHistory.shift();
      var memNote = el.querySelector('[data-graph-note="memory"]');
      if (memNote) memNote.textContent = memMB
        ? 'JS heap now ' + memMB.toFixed(1) + ' MB.'
        : 'JS heap is not exposed by this browser, so this graph stays flat.';

      setStat('uptime', fmtUptime(performance.now()));
      setStat('screen', screen.width + '×' + screen.height,
        'viewport ' + window.innerWidth + '×' + window.innerHeight);
      var now = skyNow(ctx);
      setStat('sky', now.phase, fmtHour(now.hour) + ' · ' + sGet(ctx, 'sky.mode', 'auto') + ' mode');

      if (tick % 5 === 1 && navigator.storage && navigator.storage.estimate) {
        navigator.storage.estimate().then(function (est) {
          if (closed) return;
          setStat('storage', fmtBytes(est.usage || 0),
            'of ' + fmtBytes(est.quota || 0) + ' quota for this origin');
        }).catch(function () { setStat('storage', 'Not exposed', 'estimate unavailable'); });
      } else if (!navigator.storage || !navigator.storage.estimate) {
        setStat('storage', 'Not exposed', 'estimate unavailable');
      }

      drawGraph(el.querySelector('[data-graph="frame"]'), frameHistory, null, 33);
      drawGraph(el.querySelector('[data-graph="memory"]'), memoryHistory, '#7dd3fc', 64);
    }
    refresh();
    var timer = setInterval(refresh, 1000);
    cleanups.push(on(window, 'resize', refresh));

    return {
      el: el,
      onResize: function () { refresh(); },
      onClose: function () {
        closed = true;
        cancelAnimationFrame(rafId);
        clearInterval(timer);
        batteryCleanups.forEach(function (fn) { fn(); });
        cleanups.forEach(function (fn) { fn(); });
      }
    };
  }

  /* ============================ 4) App Store ============================ */

  var DEFAULT_DOCK = ['files', 'editor', 'browser', 'paint', 'music', 'daw', 'terminal', 'settings'];
  var DEFAULT_DESKTOP = ['files', 'editor', 'notes', 'paint', 'photos', 'daw', 'chess', 'settings'];
  var CATEGORIES = ['System', 'Create', 'Media', 'Tools', 'Games', 'Explore'];

  function createStore(ctx) {
    var cleanups = [], closed = false;
    var query = '', category = 'All';

    var el = rootEl('store-root',
      '<div class="store-toolbar toolbar">' +
        '<div><h2 class="store-h">App Store</h2>' +
        '<p class="store-sub" data-store-sub style="margin:0">Every SolsticeOS app, one tap away.</p></div>' +
        '<div class="store-search field"><input type="search" data-store-search placeholder="Search apps…" aria-label="Search apps"></div>' +
        '<button type="button" class="btn btn-ghost" data-store-refresh aria-label="Refresh app list">' + icon('refresh', 16) + ' Refresh</button>' +
      '</div>' +
      '<div class="store-chips" data-store-chips role="group" aria-label="Filter by category"></div>' +
      '<div class="store-scroll"><div class="store-grid" data-store-grid></div>' +
      '<div class="store-empty" data-store-empty hidden>No apps match that search.</div></div>');

    var grid = el.querySelector('[data-store-grid]');
    var empty = el.querySelector('[data-store-empty]');
    var chipsWrap = el.querySelector('[data-store-chips]');
    var searchInput = el.querySelector('[data-store-search]');

    function pins(key, fallback) {
      var v = sGet(ctx, key, fallback);
      return Array.isArray(v) ? v.slice() : fallback.slice();
    }
    function togglePin(key, fallback, appId) {
      var list = pins(key, fallback);
      var idx = list.indexOf(appId);
      if (idx >= 0) list.splice(idx, 1); else list.push(appId);
      sSet(ctx, key, list);
      render();
    }
    function catalog() {
      return ((window.Sol && Sol.apps) || []).slice().sort(function (a, b) {
        return String(a.title).localeCompare(String(b.title));
      });
    }

    function renderChips(apps) {
      var present = CATEGORIES.filter(function (c) {
        return apps.some(function (a) { return a.category === c; });
      });
      apps.forEach(function (a) {
        if (a.category && present.indexOf(a.category) === -1) present.push(a.category);
      });
      chipsWrap.innerHTML = '';
      ['All'].concat(present).forEach(function (c) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'store-chip chip';
        b.textContent = c;
        b.setAttribute('aria-pressed', String(category === c));
        b.addEventListener('click', function () { category = c; render(); });
        chipsWrap.appendChild(b);
      });
    }

    function render() {
      if (closed) return;
      var apps = catalog();
      renderChips(apps);
      var dockPins = pins('pins.dock', DEFAULT_DOCK);
      var desktopPins = pins('pins.desktop', DEFAULT_DESKTOP);
      var installed = apps.filter(function (a) {
        return dockPins.indexOf(a.id) !== -1 || desktopPins.indexOf(a.id) !== -1;
      }).length;
      el.querySelector('[data-store-sub]').textContent =
        apps.length + ' apps · ' + installed + ' installed (pinned to dock or desktop). Pinning is installing — it persists for your account.';

      var q = query.trim().toLowerCase();
      var shown = apps.filter(function (a) {
        if (category !== 'All' && a.category !== category) return false;
        if (!q) return true;
        return (a.title + ' ' + a.id + ' ' + (a.category || '') + ' ' + (a.keywords || ''))
          .toLowerCase().indexOf(q) !== -1;
      });

      grid.innerHTML = '';
      empty.hidden = shown.length !== 0;
      shown.forEach(function (app) {
        var inDock = dockPins.indexOf(app.id) !== -1;
        var onDesktop = desktopPins.indexOf(app.id) !== -1;
        var card = document.createElement('article');
        card.className = 'store-card card';
        card.innerHTML =
          '<div class="store-card-head">' +
            '<div class="store-icon" aria-hidden="true">' + icon(app.icon, 26) + '</div>' +
            '<div><div class="store-title">' + esc(app.title) + '</div>' +
            '<div class="store-cat">' + esc(app.category || 'App') + '</div></div>' +
          '</div>' +
          ((inDock || onDesktop)
            ? '<div class="store-badge">Installed' + (inDock ? ' · dock' : '') + (onDesktop ? ' · desktop' : '') + '</div>'
            : '<div class="store-badge" style="opacity:.45">Not pinned</div>') +
          '<div class="store-actions">' +
            '<button type="button" class="btn btn-primary" data-act="open">Open</button>' +
            '<button type="button" class="btn store-pin" data-act="dock" aria-pressed="' + inDock + '">' +
              (inDock ? 'Unpin dock' : 'Pin to dock') + '</button>' +
            '<button type="button" class="btn store-pin" data-act="desktop" aria-pressed="' + onDesktop + '">' +
              (onDesktop ? 'Unpin desktop' : 'Pin to desktop') + '</button>' +
          '</div>';
        card.querySelector('[data-act="open"]').addEventListener('click', function () {
          openApp(ctx, app.id);
        });
        card.querySelector('[data-act="dock"]').addEventListener('click', function () {
          togglePin('pins.dock', DEFAULT_DOCK, app.id);
          notify(ctx, 'App Store', app.title + (inDock ? ' unpinned from the dock.' : ' pinned to the dock.'));
        });
        card.querySelector('[data-act="desktop"]').addEventListener('click', function () {
          togglePin('pins.desktop', DEFAULT_DESKTOP, app.id);
          notify(ctx, 'App Store', app.title + (onDesktop ? ' unpinned from the desktop.' : ' pinned to the desktop.'));
        });
        grid.appendChild(card);
      });
    }

    cleanups.push(on(searchInput, 'input', function () {
      query = searchInput.value;
      render();
    }));
    cleanups.push(on(el.querySelector('[data-store-refresh]'), 'click', render));
    render();

    return {
      el: el,
      onFocus: render,
      onArgs: function () { render(); },
      onClose: function () {
        closed = true;
        cleanups.forEach(function (fn) { fn(); });
      }
    };
  }

  /* =========================== 5) Help / About =========================== */

  function createHelp(ctx) {
    var cleanups = [];
    var apps = ((window.Sol && Sol.apps) || []).slice().sort(function (a, b) {
      return String(a.title).localeCompare(String(b.title));
    });
    var now = skyNow(ctx);

    var shortcuts = [
      ['Ctrl + K', 'Open the launcher and search apps'],
      ['Alt + Tab', 'Switch between open windows'],
      ['Esc', 'Close the launcher or a menu'],
      ['Single tap / click', 'Opens everything — icons, dock, buttons'],
      ['Right-click / long-press', 'Context menus on dock and desktop icons'],
      ['↑ / ↓ in Terminal', 'Walk command history'],
      ['Tab in Terminal', 'Complete commands, files and app names'],
      ['Ctrl + L in Terminal', 'Clear the terminal']
    ];

    var el = rootEl('help-root',
      '<div class="help-scroll">' +
        '<div class="help-card card help-hero">' +
          '<div class="help-sun" aria-hidden="true">' + icon('sun', 44) + '</div>' +
          '<h2>SolsticeOS</h2>' +
          '<div class="help-version">Version 2.0.0 · One Sky</div>' +
          '<p>There is exactly one sky. It lives behind everything — gradient, sun and moon on ' +
          'their arc, stars, drifting clouds — and every window is glass, so the same continuous ' +
          'sky shows through wherever you move it. Right now it is <strong data-help-sky>' +
          esc(now.phase) + ' · ' + esc(fmtHour(now.hour)) + '</strong> up there.</p>' +
          '<div class="help-actions">' +
            '<button type="button" class="btn btn-primary" data-help-open="settings" data-help-section="sky">Scrub the sky</button>' +
            '<button type="button" class="btn" data-help-open="store">Browse apps</button>' +
            '<button type="button" class="btn" data-help-open="terminal">Open Terminal</button>' +
          '</div>' +
        '</div>' +
        '<div class="help-cols">' +
          '<div class="help-card card"><h3>Keyboard shortcuts</h3><table class="help-table"><tbody>' +
            shortcuts.map(function (s) {
              return '<tr><td><span class="help-kbd">' + esc(s[0]) + '</span></td><td>' + esc(s[1]) + '</td></tr>';
            }).join('') +
          '</tbody></table></div>' +
          '<div class="help-card card"><h3>Tips</h3><ul class="help-tips">' +
            '<li>Click the sky pill in the top bar to jump straight to the sky settings.</li>' +
            '<li>Scrub Settings → Sky to 18:30 and watch every window turn to dusk glass.</li>' +
            '<li>Pinning an app in the App Store is installing it — pins persist per account.</li>' +
            '<li>The Terminal is real: <span class="help-kbd">ls</span>, <span class="help-kbd">cat Documents/Welcome.txt</span>, ' +
              '<span class="help-kbd">echo hi &gt; note.txt</span>, <span class="help-kbd">sky 6.5</span>.</li>' +
            '<li>Files, settings and pins are per account and live only in this browser.</li>' +
            '<li>Guest works with no password; create an account to keep your own sky.</li>' +
          '</ul>' +
          '<div class="help-actions" style="justify-content:flex-start">' +
            '<button type="button" class="btn" data-help-open="monitor">System Monitor</button>' +
            '<button type="button" class="btn" data-help-open="settings">All settings</button>' +
          '</div></div>' +
        '</div>' +
        '<div class="help-card card" style="margin-top:12px"><h3>Apps (' + apps.length + ')</h3>' +
          '<div class="help-applist">' +
            apps.map(function (a) {
              return '<button type="button" class="help-app" data-help-app="' + esc(a.id) + '">' +
                '<span aria-hidden="true">' + icon(a.icon, 20) + '</span>' +
                '<span>' + esc(a.title) + '</span>' +
                '<span class="help-app-cat">' + esc(a.category || '') + '</span></button>';
            }).join('') +
          '</div></div>' +
        '<p class="help-sub" style="text-align:center;margin-top:14px">SolsticeOS 2.0.0 — one sky, glass windows, everything a single tap away.</p>' +
      '</div>');

    Array.prototype.forEach.call(el.querySelectorAll('[data-help-open]'), function (b) {
      cleanups.push(on(b, 'click', function () {
        var section = b.getAttribute('data-help-section');
        openApp(ctx, b.getAttribute('data-help-open'), section ? { section: section } : undefined);
      }));
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-help-app]'), function (b) {
      cleanups.push(on(b, 'click', function () { openApp(ctx, b.getAttribute('data-help-app')); }));
    });

    var timer = setInterval(function () {
      var slot = el.querySelector('[data-help-sky]');
      if (slot) {
        var n = skyNow(ctx);
        slot.textContent = n.phase + ' · ' + fmtHour(n.hour);
      }
    }, 5000);

    return {
      el: el,
      onClose: function () {
        clearInterval(timer);
        cleanups.forEach(function (fn) { fn(); });
      }
    };
  }

  /* ---------- registration (declarative only) ---------- */

  Sol.registerApp({
    id: 'terminal', title: 'Terminal', icon: 'terminal', category: 'System',
    keywords: 'shell command line console bash files',
    width: 820, height: 540, singleton: true, fill: true, create: createTerminal
  });
  Sol.registerApp({
    id: 'settings', title: 'Settings', icon: 'settings', category: 'System',
    keywords: 'preferences sky time accent glass dock volume account storage',
    width: 860, height: 600, singleton: true, fill: true, create: createSettings
  });
  Sol.registerApp({
    id: 'monitor', title: 'System Monitor', icon: 'monitor', category: 'System',
    keywords: 'fps cpu memory battery storage performance stats',
    width: 800, height: 560, singleton: true, fill: true, create: createMonitor
  });
  Sol.registerApp({
    id: 'store', title: 'App Store', icon: 'store', category: 'System',
    keywords: 'apps install pin dock desktop catalog',
    width: 900, height: 600, singleton: true, fill: true, create: createStore
  });
  Sol.registerApp({
    id: 'help', title: 'Help', icon: 'help', category: 'System',
    keywords: 'about version shortcuts tips guide solsticeos',
    width: 760, height: 560, singleton: true, fill: true, create: createHelp
  });
})();
