/* SolsticeOS — apps-c.js (Frontend 4): Browser, Paint, Photos, Music.
   Contracts: PLAN.md §2 + §8. Registration is declarative only; all DOM /
   storage access happens inside create(ctx). Shared classes (.btn, .toolbar,
   .field, .chip, .card, .list-row, .slider) come from os.css; app-specific
   layout classes are prefixed .browser- / .paint- / .photos- / .music- and
   injected once below so layout holds regardless of apps.css coverage. */
(function () {
  'use strict';

  /* ---------------- shared helpers ---------------- */

  function esc(s) {
    s = String(s == null ? '' : s);
    if (window.Sol && typeof Sol.esc === 'function') return Sol.esc(s);
    return s.replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function icon(name, size) {
    try {
      if (window.Sol && typeof Sol.icon === 'function') return Sol.icon(name, size || 18) || '';
    } catch (e) { /* icon set is decorative; text label remains */ }
    return '';
  }
  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  /* Real <button> with aria-label; icon + optional visible text. */
  function btn(cls, label, iconName, text) {
    var b = h('button', cls);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    if (iconName) b.innerHTML = icon(iconName, 18);
    if (text) b.appendChild(h('span', null, text));
    if (!b.innerHTML && !text) b.textContent = label;
    return b;
  }
  function notify(ctx, title, body) {
    try { if (ctx && typeof ctx.notify === 'function') ctx.notify(title, body); } catch (e) {}
  }
  function settingsOf(ctx) {
    if (ctx && ctx.settings && typeof ctx.settings.get === 'function') return ctx.settings;
    if (window.Sol && Sol.Settings) return Sol.Settings;
    return null;
  }
  function settingGet(ctx, key, fallback) {
    var s = settingsOf(ctx);
    try { if (s) { var v = s.get(key, fallback); return v == null ? fallback : v; } } catch (e) {}
    return fallback;
  }
  function settingSet(ctx, key, value) {
    var s = settingsOf(ctx);
    try { if (s && typeof s.set === 'function') s.set(key, value); } catch (e) {}
  }
  function fsOf(ctx) {
    if (ctx && ctx.fs) return ctx.fs;
    if (window.Sol && Sol.FS) return Sol.FS;
    return null;
  }
  function audioOf(ctx) {
    if (ctx && ctx.audio) return ctx.audio;
    if (window.Sol && Sol.Audio) return Sol.Audio;
    return null;
  }
  function confirmDlg(opts) {
    if (window.Sol && Sol.UI && typeof Sol.UI.confirm === 'function') {
      return Promise.resolve(Sol.UI.confirm(opts)).then(function (v) { return !!v; },
        function () { return false; });
    }
    return Promise.resolve(true);
  }
  function promptDlg(opts) {
    if (window.Sol && Sol.UI && typeof Sol.UI.prompt === 'function') {
      return Promise.resolve(Sol.UI.prompt(opts)).then(function (v) { return v; },
        function () { return null; });
    }
    return Promise.resolve(opts.value || null);
  }
  function fmtBytes(n) {
    if (window.Sol && typeof Sol.fmtBytes === 'function') return Sol.fmtBytes(n);
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(2) + ' MB';
  }
  function fmtDate(ts) {
    if (window.Sol && typeof Sol.fmtDate === 'function') return Sol.fmtDate(ts);
    if (!ts) return 'Unknown date';
    try { return new Date(ts).toLocaleString(); } catch (e) { return 'Unknown date'; }
  }
  function fmtClock(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  /* ---- FS helpers (contract: reads return node/null, mutations {ok,...}) ---- */
  function rootNode(fs) {
    try {
      var r = fs.root();
      if (!r) return null;
      if (typeof r === 'string') return fs.get(r);
      return r;
    } catch (e) { return null; }
  }
  function childrenOf(fs, id) {
    try {
      var c = fs.children(id);
      return Array.isArray(c) ? c : [];
    } catch (e) { return []; }
  }
  function findFolder(ctx, name) {
    var fs = fsOf(ctx);
    if (!fs) return null;
    var root = rootNode(fs);
    if (!root) return null;
    var kids = childrenOf(fs, root.id);
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] && kids[i].type === 'folder' &&
          String(kids[i].name).toLowerCase() === name.toLowerCase()) return kids[i];
    }
    return null;
  }
  function isImageNode(n) {
    if (!n || n.type !== 'file') return false;
    if (n.mime && String(n.mime).indexOf('image/') === 0) return true;
    if (typeof n.content === 'string' && n.content.indexOf('data:image/') === 0) return true;
    return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(String(n.name || ''));
  }
  function pictureFiles(ctx) {
    var fs = fsOf(ctx);
    var folder = findFolder(ctx, 'Pictures');
    if (!fs || !folder) return { folder: folder, files: [] };
    var files = childrenOf(fs, folder.id).filter(isImageNode);
    files.sort(function (a, b) { return (b.modified || b.created || 0) - (a.modified || a.created || 0); });
    return { folder: folder, files: files };
  }
  function nodeContent(ctx, node) {
    if (!node) return null;
    if (typeof node.content === 'string') return node.content;
    var fs = fsOf(ctx);
    try { if (fs && typeof fs.read === 'function') return fs.read(node.id); } catch (e) {}
    return null;
  }
  function dataUrlBytes(url) {
    if (typeof url !== 'string') return 0;
    var comma = url.indexOf(',');
    var b64 = comma >= 0 ? url.slice(comma + 1) : url;
    return Math.floor(b64.length * 3 / 4);
  }
  function downloadDataUrl(name, dataUrl) {
    try {
      var comma = dataUrl.indexOf(',');
      var head = dataUrl.slice(0, comma);
      var mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/jpeg';
      var bin = atob(dataUrl.slice(comma + 1));
      var bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var blob = new Blob([bytes], { type: mime });
      if (window.Sol && typeof Sol.download === 'function') { Sol.download(name, blob, mime); return true; }
      var url = URL.createObjectURL(blob);
      var a = h('a'); a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      return true;
    } catch (e) { return false; }
  }

  /* ---- one-time scoped layout styles (prefixed classes only) ---- */
  var styleInjected = false;
  function ensureStyle() {
    if (styleInjected) return;
    styleInjected = true;
    var css = [
      '.browser-root,.paint-root,.photos-root,.music-root{height:100%;min-height:0;display:flex;flex-direction:column;color:var(--ink,#eef4ff)}',
      '.browser-toolbar,.paint-toolbar,.photos-toolbar,.music-toolbar{display:flex;align-items:center;gap:8px;padding:10px;flex-wrap:wrap}',
      '.browser-urlwrap{flex:1 1 220px;display:flex;align-items:center;gap:6px;min-width:0}',
      '.browser-url{flex:1;min-width:0;min-height:40px;font-size:16px;padding:8px 12px;border-radius:10px;border:1px solid var(--glass-border,rgba(255,255,255,.25));background:rgba(127,140,160,.18);color:inherit}',
      '.browser-quick{display:flex;gap:6px;padding:0 10px 8px;flex-wrap:wrap;align-items:center}',
      '.browser-framewrap{flex:1;min-height:0;position:relative;display:flex}',
      '.browser-frame{flex:1;width:100%;border:0;background:#fff;border-radius:0 0 12px 12px}',
      '.browser-status{display:flex;gap:8px;align-items:center;padding:6px 10px;font-size:12px;opacity:.9;flex-wrap:wrap}',
      '.browser-status-text{flex:1;min-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.browser-banner{position:absolute;left:50%;top:18px;transform:translateX(-50%);max-width:min(92%,520px);padding:16px;border-radius:14px;background:var(--glass,rgba(16,24,40,.88));border:1px solid var(--glass-border,rgba(255,255,255,.25));box-shadow:0 12px 40px rgba(0,0,0,.35);z-index:2}',
      '.browser-banner h3{margin:0 0 6px;font-size:16px}.browser-banner p{margin:0 0 12px;font-size:13px;line-height:1.45}',
      '.browser-banner-actions{display:flex;gap:8px;flex-wrap:wrap}',
      '.browser-bookmarks{max-height:38%;overflow:auto;padding:4px 10px 10px;display:flex;flex-direction:column;gap:4px}',
      '.browser-bookmark-row{display:flex;align-items:center;gap:8px}',
      '.browser-bookmark-open{flex:1;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.paint-tools{display:flex;gap:6px;flex-wrap:wrap;align-items:center}',
      '.paint-tool[aria-pressed="true"],.music-track[aria-current="true"]{background:var(--accent,#ffb454)!important;color:#1c1305!important}',
      '.paint-palette{display:flex;gap:5px;flex-wrap:wrap;align-items:center}',
      '.paint-swatch{width:40px;height:40px;min-width:40px;min-height:40px;border-radius:8px;border:2px solid rgba(127,140,160,.45);padding:0;cursor:pointer}',
      '.paint-swatch[aria-pressed="true"]{border-color:var(--accent,#ffb454);transform:scale(1.08)}',
      '.paint-colorinput{width:44px;height:40px;min-width:44px;min-height:40px;padding:0;border:1px solid var(--glass-border,rgba(255,255,255,.3));border-radius:8px;background:transparent;cursor:pointer}',
      '.paint-sizewrap{display:flex;align-items:center;gap:6px;font-size:13px}',
      '.paint-canvaswrap{flex:1;min-height:220px;overflow:auto;display:flex;align-items:center;justify-content:center;padding:12px}',
      '.paint-canvas{max-width:100%;max-height:100%;width:auto;height:auto;background:#fff;border-radius:10px;box-shadow:0 10px 34px rgba(0,0,0,.3);touch-action:none;cursor:crosshair}',
      '.paint-picker{max-height:24%;overflow:auto;padding:4px 10px 10px;display:flex;gap:10px;flex-wrap:wrap}',
      '.paint-picker-item{display:flex;flex-direction:column;gap:4px;align-items:center;max-width:120px;font-size:12px}',
      '.paint-picker-item img{width:104px;height:72px;object-fit:cover;border-radius:8px}',
      '.paint-status,.photos-info,.music-now{font-size:13px;padding:6px 12px;opacity:.95}',
      '.photos-grid{flex:1;min-height:0;overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px;padding:12px;align-content:start}',
      '.photos-card{display:flex;flex-direction:column;gap:6px;padding:8px;text-align:left;cursor:pointer}',
      '.photos-card img{width:100%;height:110px;object-fit:cover;border-radius:8px;background:rgba(127,140,160,.2)}',
      '.photos-card-name{font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.photos-card-meta{font-size:11px;opacity:.75}',
      '.photos-empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center}',
      '.photos-viewer{flex:1;min-height:0;overflow:auto;padding:12px;display:flex}',
      '.photos-viewer img{margin:auto;height:auto;border-radius:10px;box-shadow:0 10px 34px rgba(0,0,0,.3)}',
      '.photos-zoomwrap{display:flex;align-items:center;gap:6px;font-size:13px}',
      '.music-body{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column}',
      '.music-vizwrap{padding:6px 14px 0}',
      '.music-viz{width:100%;height:64px;display:block;border-radius:12px;background:rgba(10,16,28,.35)}',
      '.music-now-title{font-size:20px;font-weight:650}',
      '.music-now-mood{font-size:13px;opacity:.85}',
      '.music-progresswrap{display:flex;align-items:center;gap:10px;padding:8px 14px;font-size:12px}',
      '.music-progress{flex:1;accent-color:var(--accent,#ffb454)}',
      '.music-controls{display:flex;align-items:center;justify-content:center;gap:6px;padding:4px 10px 8px;flex-wrap:wrap}',
      '.music-volwrap input{width:84px}',
      '.music-volwrap{display:flex;align-items:center;gap:6px;font-size:13px}',
      '.music-list{display:flex;flex-direction:column;gap:4px;padding:0 10px 14px}',
      '.music-track{display:flex;align-items:center;gap:10px;text-align:left;width:100%}',
      '.music-track-main{flex:1;min-width:0}.music-track-title{font-weight:600}',
      '.music-track-sub{font-size:12px;opacity:.8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.browser-start{flex:1;overflow:auto;padding:40px 20px;background:linear-gradient(180deg,#1b2a4a,#3a5a86 55%,#e8a56b);color:#fff;border-radius:0 0 12px 12px}',
      '.browser-start-inner{max-width:720px;margin:0 auto}',
      '.browser-start h2{font-family:Georgia,serif;font-weight:500;font-size:38px;margin:0 0 6px}',
      '.browser-start-search{display:flex;gap:8px;margin:20px 0}',
      '.browser-start-search input{flex:1;min-width:0;min-height:40px;font-size:16px;padding:12px 14px;border-radius:12px;border:0}',
      '.browser-start-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}',
      '.browser-start-card{display:flex;flex-direction:column;gap:4px;padding:16px;border-radius:14px;background:rgba(255,255,255,.16);color:#fff;text-align:left;border:0;cursor:pointer;font:inherit}',
      '.browser-start-card span{opacity:.78;font-size:13px}',
      '.browser-start-note{font-size:13px;opacity:.8;margin-top:20px;line-height:1.5}',
      '.browser-tabbar{display:flex;gap:6px;align-items:center;padding:8px 10px 0;overflow-x:auto}',
      '.browser-tab{display:flex;align-items:center;gap:2px;max-width:150px;flex:none}',
      '.browser-tab-open{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:104px}',
      '.browser-tab[aria-selected="true"] .browser-tab-open{background:var(--accent,#ffb454)!important;color:#1c1305!important}',
      '.paint-recent{display:flex;gap:5px;align-items:center;font-size:12px}',
      '.paint-select{padding:7px;border-radius:9px;background:rgba(127,140,160,.18);color:inherit;border:1px solid var(--glass-border,rgba(255,255,255,.25))}',
      '.photos-fav-badge{font-size:11px;color:var(--accent,#ffb454);font-weight:700}',
      '.music-queue{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:2px 10px 10px;font-size:13px}',
      '.music-queue-chip{display:inline-flex;align-items:center;gap:2px;padding:2px 4px 2px 10px;border-radius:999px;background:rgba(127,140,160,.2)}',
      '.music-track-play{padding:6px 10px}',
      '.music-track-play{flex:1;display:flex;align-items:center;gap:10px;text-align:left;min-width:0}',
      '.browser-root input[type="range"],.paint-root input[type="range"],.photos-root input[type="range"],.music-root input[type="range"]{accent-color:var(--accent,#ffb454)}',
      /* Touch floor for every interactive control in these four apps. */
      '.browser-root .btn,.paint-root .btn,.photos-root .btn,.music-root .btn{min-height:40px}',
      '.browser-root .btn-icon,.paint-root .btn-icon,.photos-root .btn-icon,.music-root .btn-icon{min-width:40px;min-height:40px}',
      '.browser-root .chip{min-height:40px;min-width:40px}',
      '.browser-root input[type="range"],.paint-root input[type="range"],.photos-root input[type="range"],.music-root input[type="range"]{min-height:40px}',
      '.paint-select,.photos-select,.music-select{min-height:40px;padding:7px;border-radius:9px;background:rgba(127,140,160,.18);color:inherit;border:1px solid var(--glass-border,rgba(255,255,255,.25));font-size:16px}',
      '.browser-panel-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.browser-panel-head strong{flex:1;min-width:120px}',
      '.browser-panel-filter{flex:1 1 160px;min-width:0;min-height:40px;font-size:16px;padding:8px 12px;border-radius:10px;border:1px solid var(--glass-border,rgba(255,255,255,.25));background:rgba(127,140,160,.18);color:inherit}',
      '.browser-history-row{display:flex;align-items:center;gap:8px}',
      '.browser-history-open{flex:1;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.browser-history-when{font-size:12px;opacity:.75;white-space:nowrap}',
      '.photos-scroll{flex:1;min-height:0;overflow:auto;padding:4px 0 12px}',
      '.photos-group-title{margin:14px 14px 2px;font-size:15px;font-weight:650}',
      '.photos-grid{flex:none;overflow:visible}',
      '.photos-cardwrap{position:relative;display:flex}',
      '.photos-cardwrap .photos-card{flex:1;min-width:0}',
      '.photos-check{position:absolute;top:14px;left:14px;width:40px;height:40px;min-width:40px;min-height:40px;border-radius:10px;border:2px solid rgba(255,255,255,.85);background:rgba(10,16,28,.55);color:#fff;font-size:20px;line-height:1;cursor:pointer;z-index:1}',
      '.photos-check[aria-pressed="true"]{background:var(--accent,#ffb454);color:#1c1305}',
      '.photos-cardwrap.is-selected .photos-card{outline:3px solid var(--accent,#ffb454);outline-offset:-3px}',
      '.photos-bulk{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:0 12px 8px;font-size:13px}',
      '.music-sleepwrap{display:flex;align-items:center;gap:6px;font-size:13px;flex-wrap:wrap}',
      '.music-playlists{max-height:34%;overflow:auto;padding:4px 10px 10px;display:flex;flex-direction:column;gap:4px}',
      '.music-playlist-row{display:flex;align-items:center;gap:8px}',
      '.music-playlist-open{flex:1;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      /* apps.css styles .paint-tools as a vertical rail and .paint-tool
         as a fixed 44px icon square; these apps use labeled tool buttons
         in a wrapping toolbar, so restore that layout (and keep the
         canvas on screen) with equal-or-higher specificity. */
      '.paint-root .paint-tools{flex-direction:row;align-items:center;padding:0;border-right:0;background:transparent;overflow:visible}',
      '.paint-root .paint-tool,.music-root .paint-tool{width:auto;height:auto;min-width:40px;min-height:40px}',
      '.paint-root .paint-swatch{width:40px;height:40px;min-width:40px;min-height:40px}',
      '.paint-root .paint-toolbar{flex:none;max-height:48%;overflow:auto}',
      '.paint-root .paint-canvaswrap{min-height:0}'
    ].join('\n');
    var st = h('style');
    st.id = 'sol-apps-c-style';
    st.textContent = css;
    document.head.appendChild(st);
  }

  /* ================================================================
     1) BROWSER
     ================================================================ */
  var QUICK_LINKS = [
    { title: 'Wikipedia', url: 'https://en.wikipedia.org' },
    { title: 'DuckDuckGo', url: 'https://html.duckduckgo.com/html/' },
    { title: 'OpenStreetMap', url: 'https://www.openstreetmap.org' },
    { title: 'Hacker News', url: 'https://news.ycombinator.com' },
    { title: 'Example', url: 'https://example.com' }
  ];

  function normalizeUrl(raw) {
    var s = String(raw || '').trim();
    if (!s) return 'sol://home';
    if (/^sol:\/\//i.test(s)) return 'sol://home';
    if (/^https?:\/\//i.test(s)) return s;
    if (/^localhost(:\d+)?([/?#].*)?$/i.test(s)) return 'http://' + s;
    /* Looks like a domain (has a dot + TLD, no spaces) -> https */
    if (!/\s/.test(s) && /^[^\s]+\.[a-z]{2,}([/?#].*)?$/i.test(s)) return 'https://' + s;
    return 'https://html.duckduckgo.com/html/?q=' + encodeURIComponent(s);
  }
  function hostOf(url) {
    try { return new URL(url).hostname || url; } catch (e) { return url; }
  }
  function createBrowser(ctx) {
    ensureStyle();
    var root = h('div', 'browser-root');
    var tabBar = h('div', 'browser-tabbar');
    tabBar.setAttribute('role', 'tablist');
    tabBar.setAttribute('aria-label', 'Browser tabs');

    var toolbar = h('div', 'toolbar browser-toolbar');
    var backBtn = btn('btn btn-icon', 'Back', 'arrow-left');
    var fwdBtn = btn('btn btn-icon', 'Forward', 'arrow-right');
    var reloadBtn = btn('btn btn-icon', 'Reload', 'refresh');
    var homeBtn = btn('btn btn-icon', 'Home', 'home');
    var form = h('form', 'browser-urlwrap');
    var urlInput = h('input', 'browser-url');
    urlInput.type = 'text';
    urlInput.placeholder = 'Search or enter address';
    urlInput.setAttribute('aria-label', 'Address or search');
    urlInput.autocomplete = 'off';
    urlInput.spellcheck = false;
    var goBtn = btn('btn btn-primary', 'Go', 'search', 'Go');
    goBtn.type = 'submit';
    form.appendChild(urlInput);
    form.appendChild(goBtn);
    var starBtn = btn('btn btn-icon', 'Bookmark this page', 'star');
    var marksBtn = btn('btn', 'Bookmarks', null, 'Bookmarks');
    marksBtn.setAttribute('aria-expanded', 'false');
    var historyBtn = btn('btn', 'History', null, 'History');
    historyBtn.setAttribute('aria-expanded', 'false');
    var extBtn = btn('btn', 'Open externally', null, 'Open externally');
    toolbar.appendChild(backBtn); toolbar.appendChild(fwdBtn);
    toolbar.appendChild(reloadBtn); toolbar.appendChild(homeBtn);
    toolbar.appendChild(form);
    toolbar.appendChild(starBtn); toolbar.appendChild(marksBtn);
    toolbar.appendChild(historyBtn);
    toolbar.appendChild(extBtn);

    var quick = h('div', 'browser-quick');
    quick.appendChild(h('span', null, 'Quick links:'));
    QUICK_LINKS.forEach(function (l) {
      var chip = btn('chip', 'Open ' + l.title, null, l.title);
      chip.addEventListener('click', function () { navigate(l.url); });
      quick.appendChild(chip);
    });

    var marksPanel = h('div', 'browser-bookmarks');
    marksPanel.hidden = true;
    var historyPanel = h('div', 'browser-bookmarks');
    historyPanel.hidden = true;
    var marksFilter = '';
    var historyFilter = '';

    var frameWrap = h('div', 'browser-framewrap');
    /* Tabs each keep their own history stack/status and share ONE iframe:
       switching tabs reloads that tab's page. (One live frame per tab
       proved churny — rapid frame create/remove destabilized the browser
       under the clickthrough gate — so frames are not kept alive.)
       No allow-same-origin: framed pages get an opaque origin and cannot
       reach SolsticeOS storage/DOM. Some sites break or refuse framing. */
    var iframe = h('iframe', 'browser-frame');
    iframe.title = 'Web page';
    iframe.setAttribute('sandbox', 'allow-scripts allow-forms');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    var banner = h('div', 'browser-banner');
    banner.hidden = true;
    banner.setAttribute('role', 'alert');
    var bannerTitle = h('h3', null, 'This page may be blocked');
    var bannerBody = h('p', null,
      'The site has not loaded. Many sites refuse to be embedded in another app. ' +
      'You can open it in a real browser tab instead.');
    var bannerActions = h('div', 'browser-banner-actions');
    var bannerExt = btn('btn btn-primary', 'Open externally', null, 'Open externally');
    var bannerRetry = btn('btn', 'Retry', 'refresh', 'Retry');
    var bannerDismiss = btn('btn btn-ghost', 'Dismiss', 'x', 'Dismiss');
    bannerActions.appendChild(bannerExt);
    bannerActions.appendChild(bannerRetry);
    bannerActions.appendChild(bannerDismiss);
    banner.appendChild(bannerTitle); banner.appendChild(bannerBody);
    banner.appendChild(bannerActions);
    /* Start page is plain DOM, not an iframe srcdoc: switching between
       home and web pages then never detaches/reattaches a frame. */
    var startPage = h('div', 'browser-start');
    var startInner = h('div', 'browser-start-inner');
    startInner.appendChild(h('h2', null, 'Solstice Start'));
    startInner.appendChild(h('p', null,
      'One sky, open web. Type an address or search above, or start here:'));
    var startForm = h('form', 'browser-start-search');
    var startInput = h('input');
    startInput.type = 'search';
    startInput.placeholder = 'Search DuckDuckGo';
    startInput.setAttribute('aria-label', 'Search DuckDuckGo');
    var startGo = btn('btn btn-primary', 'Search', 'search', 'Search');
    startGo.type = 'submit';
    startForm.appendChild(startInput);
    startForm.appendChild(startGo);
    startForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      navigate(startInput.value);
    });
    startInner.appendChild(startForm);
    var startGrid = h('div', 'browser-start-grid');
    QUICK_LINKS.forEach(function (l) {
      var card = btn('browser-start-card', 'Open ' + l.title);
      card.textContent = '';
      card.appendChild(h('strong', null, l.title));
      card.appendChild(h('span', null, hostOf(l.url)));
      card.addEventListener('click', function () { navigate(l.url); });
      startGrid.appendChild(card);
    });
    startInner.appendChild(startGrid);
    startInner.appendChild(h('p', 'browser-start-note',
      'Some sites refuse to be framed and will stay blank here — ' +
      'use “Open externally” in the browser bar for those.'));
    startPage.appendChild(startInner);
    frameWrap.appendChild(iframe);
    frameWrap.appendChild(startPage);
    frameWrap.appendChild(banner);

    var statusBar = h('div', 'browser-status');
    var statusText = h('span', 'browser-status-text', 'Solstice start page');
    statusText.setAttribute('aria-live', 'polite');
    statusBar.appendChild(statusText);

    root.appendChild(tabBar);
    root.appendChild(toolbar);
    root.appendChild(quick);
    root.appendChild(marksPanel);
    root.appendChild(historyPanel);
    root.appendChild(frameWrap);
    root.appendChild(statusBar);

    var MAX_TABS = 6;
    var tabs = [];
    var activeTab = null;
    var displayedUrl = null; /* what the shared iframe currently shows */
    /* Mirrors of the active tab, kept in sync by syncTab()/activateTab()
       so navigation code below works on whichever tab is showing. */
    var stack = ['sol://home'];
    var idx = 0;
    var current = 'sol://home';
    var closed = false;

    function tabTitle(t) {
      return t.current === 'sol://home' ? 'Start page' : hostOf(t.current);
    }
    function syncTab() {
      if (!activeTab) return;
      activeTab.stack = stack; activeTab.idx = idx; activeTab.current = current;
      activeTab.status = statusText.textContent;
      activeTab.banner = !banner.hidden;
    }
    function renderTabs() {
      tabBar.innerHTML = '';
      tabs.forEach(function (t) {
        var wrap = h('div', 'browser-tab');
        wrap.setAttribute('role', 'tab');
        wrap.setAttribute('aria-selected', String(t === activeTab));
        var open = btn('btn browser-tab-open', 'Tab: ' + tabTitle(t), null, tabTitle(t));
        open.addEventListener('click', function () { activateTab(t); });
        wrap.appendChild(open);
        var close = btn('btn btn-icon', 'Close tab ' + tabTitle(t), 'x');
        close.addEventListener('click', function () { closeTab(t); });
        wrap.appendChild(close);
        tabBar.appendChild(wrap);
      });
      var add = btn('btn btn-icon', 'New tab', 'plus');
      add.disabled = tabs.length >= MAX_TABS;
      add.title = tabs.length >= MAX_TABS ? 'Tab limit reached' : 'New tab';
      add.addEventListener('click', function () {
        var t = makeTab();
        if (t) { activateTab(t); show('sol://home'); }
      });
      tabBar.appendChild(add);
    }
    function makeTab() {
      if (tabs.length >= MAX_TABS) { notify(ctx, 'Browser', 'Tab limit (' + MAX_TABS + ') reached.'); return null; }
      var t = { stack: ['sol://home'], idx: 0, current: 'sol://home',
        timer: null, status: 'Solstice start page', banner: false };
      tabs.push(t);
      return t;
    }
    function activateTab(t) {
      if (!t || t === activeTab) { renderTabs(); return; }
      if (activeTab && activeTab.timer) {
        clearTimeout(activeTab.timer); activeTab.timer = null;
      }
      syncTab();
      activeTab = t;
      stack = t.stack; idx = t.idx; current = t.current;
      if (displayedUrl !== current) {
        show(current); /* reloads this tab's page into the shared frame */
      } else {
        urlInput.value = current === 'sol://home' ? '' : current;
        statusText.textContent = t.status;
        banner.hidden = !t.banner;
        updateNav();
        renderTabs();
      }
    }
    function closeTab(t) {
      if (tabs.length <= 1) {
        /* Closing the last tab resets it to a fresh start page. */
        if (t.timer) clearTimeout(t.timer);
        t.stack = ['sol://home']; t.idx = 0; t.current = 'sol://home';
        t.banner = false; t.status = 'Solstice start page';
        stack = t.stack; idx = 0;
        show('sol://home');
        return;
      }
      var wasActive = t === activeTab;
      var pos = tabs.indexOf(t);
      if (t.timer) clearTimeout(t.timer);
      tabs.splice(pos, 1);
      if (wasActive) {
        activeTab = null; /* activateTab would sync into the closed tab */
        activateTab(tabs[Math.min(pos, tabs.length - 1)]);
      } else renderTabs();
    }

    function validWebUrl(u) {
      return typeof u === 'string' && /^https?:\/\/[^\s]+$/i.test(u);
    }
    function bookmarks() {
      var list = settingGet(ctx, 'browser.bookmarks', []);
      if (!Array.isArray(list)) return [];
      var seen = {}, out = [];
      list.forEach(function (b) {
        if (!b || !validWebUrl(b.url) || seen[b.url]) return;
        seen[b.url] = true;
        out.push({
          title: typeof b.title === 'string' && b.title.trim()
            ? b.title.trim().slice(0, 120) : hostOf(b.url),
          url: b.url
        });
      });
      return out.slice(0, 200);
    }
    function saveBookmarks(list) { settingSet(ctx, 'browser.bookmarks', list); }
    function historyList() {
      var list = settingGet(ctx, 'browser.history', []);
      if (!Array.isArray(list)) return [];
      return list.filter(function (e) {
        return e && validWebUrl(e.url);
      }).map(function (e) {
        return {
          title: typeof e.title === 'string' && e.title.trim()
            ? e.title.trim().slice(0, 120) : hostOf(e.url),
          url: e.url,
          ts: typeof e.ts === 'number' && isFinite(e.ts) ? e.ts : 0
        };
      }).slice(0, 100);
    }
    function saveHistory(list) { settingSet(ctx, 'browser.history', list.slice(0, 100)); }
    function recordHistory(url) {
      if (!validWebUrl(url)) return;
      var list = historyList();
      if (list.length && list[0].url === url) {
        list[0].ts = Date.now();
      } else {
        list.unshift({ title: hostOf(url), url: url, ts: Date.now() });
      }
      saveHistory(list);
      if (!historyPanel.hidden) renderHistory();
    }
    function panelHead(panel, title, filterValue, onFilter, clearLabel, onClear) {
      var head = h('div', 'browser-panel-head');
      head.appendChild(h('strong', null, title));
      var filter = h('input', 'browser-panel-filter');
      filter.type = 'search';
      filter.placeholder = 'Filter';
      filter.value = filterValue;
      filter.setAttribute('aria-label', 'Filter ' + title.toLowerCase());
      filter.addEventListener('input', function () { onFilter(filter.value); });
      head.appendChild(filter);
      var clear = btn('btn', clearLabel, 'trash', clearLabel);
      clear.setAttribute('data-destructive', '1');
      clear.addEventListener('click', onClear);
      head.appendChild(clear);
      panel.appendChild(head);
      return filter;
    }
    function matchesFilter(text, filter) {
      return !filter || text.toLowerCase().indexOf(filter.toLowerCase()) >= 0;
    }

    function renderBookmarks() {
      marksPanel.innerHTML = '';
      var list = bookmarks();
      panelHead(marksPanel,
        'Bookmarks (' + list.length + ')', marksFilter,
        function (v) {
          marksFilter = v;
          renderBookmarks();
          var f = marksPanel.querySelector('.browser-panel-filter');
          if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
        },
        'Clear bookmarks',
        function () {
          if (!bookmarks().length) { notify(ctx, 'Bookmarks', 'No bookmarks to clear.'); return; }
          confirmDlg({
            title: 'Clear all bookmarks?',
            body: 'Every saved bookmark will be removed. History is kept.',
            danger: true, okLabel: 'Clear bookmarks'
          }).then(function (ok) {
            if (!ok) return;
            saveBookmarks([]);
            renderBookmarks();
            notify(ctx, 'Bookmarks cleared', 'All bookmarks were removed.');
          });
        });
      if (!list.length) {
        marksPanel.appendChild(h('p', null,
          'No bookmarks yet. Visit a page and tap the star to save it here.'));
        return;
      }
      var shown = 0;
      list.forEach(function (b, i) {
        if (!matchesFilter(b.title + ' ' + b.url, marksFilter)) return;
        shown++;
        var row = h('div', 'list-row browser-bookmark-row');
        var open = btn('btn btn-ghost browser-bookmark-open',
          'Open bookmark ' + b.title, 'star', b.title + ' — ' + b.url);
        open.addEventListener('click', function () { navigate(b.url); });
        var rename = btn('btn', 'Rename bookmark ' + b.title, null, 'Rename');
        rename.addEventListener('click', function () {
          promptDlg({
            title: 'Rename bookmark', label: 'Bookmark name', value: b.title
          }).then(function (name) {
            if (name == null) return;
            name = String(name).trim().slice(0, 120);
            if (!name) { notify(ctx, 'Rename failed', 'A bookmark name cannot be empty.'); return; }
            var next = bookmarks();
            if (!next[i] || next[i].url !== b.url) { renderBookmarks(); return; }
            next[i].title = name;
            saveBookmarks(next);
            renderBookmarks();
            notify(ctx, 'Bookmark renamed', name);
          });
        });
        var del = btn('btn btn-icon', 'Delete bookmark ' + b.title, 'trash');
        del.setAttribute('data-destructive', '1');
        del.addEventListener('click', function () {
          var next = bookmarks();
          next.splice(i, 1);
          saveBookmarks(next);
          renderBookmarks();
          notify(ctx, 'Bookmark deleted', b.title);
        });
        row.appendChild(open); row.appendChild(rename); row.appendChild(del);
        marksPanel.appendChild(row);
      });
      if (!shown) {
        marksPanel.appendChild(h('p', null, 'No bookmarks match that filter.'));
      }
    }

    function renderHistory() {
      historyPanel.innerHTML = '';
      var list = historyList();
      panelHead(historyPanel,
        'History (' + list.length + ')', historyFilter,
        function (v) {
          historyFilter = v;
          renderHistory();
          var f = historyPanel.querySelector('.browser-panel-filter');
          if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
        },
        'Clear history',
        function () {
          if (!historyList().length) { notify(ctx, 'History', 'History is already empty.'); return; }
          confirmDlg({
            title: 'Clear history?',
            body: 'Every visited page in this list will be removed. Bookmarks are kept.',
            danger: true, okLabel: 'Clear history'
          }).then(function (ok) {
            if (!ok) return;
            saveHistory([]);
            renderHistory();
            notify(ctx, 'History cleared', 'Visited pages were removed from history.');
          });
        });
      if (!list.length) {
        historyPanel.appendChild(h('p', null,
          'No history yet. Pages the owner visits will appear here, newest first.'));
        return;
      }
      var shown = 0;
      list.forEach(function (e, i) {
        if (!matchesFilter(e.title + ' ' + e.url, historyFilter)) return;
        shown++;
        var row = h('div', 'list-row browser-history-row');
        var open = btn('btn btn-ghost browser-history-open',
          'Open from history ' + e.title, null, e.title + ' — ' + e.url);
        open.addEventListener('click', function () { navigate(e.url); });
        row.appendChild(open);
        if (e.ts) row.appendChild(h('span', 'browser-history-when', fmtDate(e.ts)));
        var del = btn('btn btn-icon', 'Remove ' + e.title + ' from history', 'trash');
        del.setAttribute('data-destructive', '1');
        del.addEventListener('click', function () {
          var next = historyList();
          next.splice(i, 1);
          saveHistory(next);
          renderHistory();
          notify(ctx, 'Removed from history', e.title);
        });
        row.appendChild(del);
        historyPanel.appendChild(row);
      });
      if (!shown) {
        historyPanel.appendChild(h('p', null, 'No history entries match that filter.'));
      }
    }

    function updateNav() {
      backBtn.disabled = idx <= 0;
      fwdBtn.disabled = idx >= stack.length - 1;
      extBtn.disabled = current === 'sol://home';
      starBtn.disabled = current === 'sol://home';
    }
    function clearLoadTimer() {
      if (activeTab && activeTab.timer) {
        clearTimeout(activeTab.timer); activeTab.timer = null;
      }
    }
    function show(url) {
      current = url;
      displayedUrl = url;
      var tab = activeTab;
      banner.hidden = true;
      clearLoadTimer();
      if (url === 'sol://home') {
        urlInput.value = '';
        startPage.hidden = false;
        iframe.hidden = true;
        if (iframe.getAttribute('src')) iframe.src = 'about:blank';
        statusText.textContent = 'Solstice start page';
      } else {
        urlInput.value = url;
        startPage.hidden = true;
        iframe.hidden = false;
        iframe.src = url;
        statusText.textContent = 'Loading ' + hostOf(url) + ' …';
        tab.timer = setTimeout(function () {
          tab.timer = null;
          if (closed || tab.current !== url || tabs.indexOf(tab) < 0) return;
          tab.banner = true;
          tab.status = hostOf(url) +
            ' has not loaded — it may block embedding. Try Open externally.';
          if (tab === activeTab) {
            banner.hidden = false;
            statusText.textContent = tab.status;
          }
        }, 9000);
      }
      updateNav();
      syncTab();
      renderTabs();
    }
    function navigate(rawUrl) {
      var url = normalizeUrl(rawUrl);
      stack = stack.slice(0, idx + 1);
      stack.push(url);
      idx = stack.length - 1;
      recordHistory(url);
      show(url);
    }
    function openExternal() {
      if (current === 'sol://home') return;
      var w = null;
      try { w = window.open(current, '_blank', 'noopener'); } catch (e) {}
      if (!w) notify(ctx, 'Popup blocked', 'Your browser blocked the new tab for ' + hostOf(current));
    }

    iframe.addEventListener('load', function () {
      clearLoadTimer();
      if (current !== 'sol://home') {
        banner.hidden = true;
        /* A framing-blocked page can still fire load with a blank body, and
           cross-origin rules hide which happened — say so honestly. */
        statusText.textContent = hostOf(current) +
          ' — if the page stays blank, the site blocks embedding; use Open externally.';
        syncTab();
      }
    });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      navigate(urlInput.value);
    });
    backBtn.addEventListener('click', function () {
      if (idx > 0) { idx--; show(stack[idx]); }
    });
    fwdBtn.addEventListener('click', function () {
      if (idx < stack.length - 1) { idx++; show(stack[idx]); }
    });
    reloadBtn.addEventListener('click', function () { show(current); });
    homeBtn.addEventListener('click', function () { navigate('sol://home'); });
    extBtn.addEventListener('click', openExternal);
    bannerExt.addEventListener('click', openExternal);
    bannerRetry.addEventListener('click', function () { show(current); });
    bannerDismiss.addEventListener('click', function () { banner.hidden = true; syncTab(); });
    starBtn.addEventListener('click', function () {
      if (current === 'sol://home') return;
      var list = bookmarks();
      if (list.some(function (b) { return b.url === current; })) {
        notify(ctx, 'Already bookmarked', hostOf(current));
        return;
      }
      list.push({ title: hostOf(current), url: current });
      saveBookmarks(list);
      renderBookmarks();
      notify(ctx, 'Bookmarked', hostOf(current));
    });
    marksBtn.addEventListener('click', function () {
      marksPanel.hidden = !marksPanel.hidden;
      if (!marksPanel.hidden) {
        historyPanel.hidden = true;
        historyBtn.setAttribute('aria-expanded', 'false');
        renderBookmarks();
      }
      marksBtn.setAttribute('aria-expanded', String(!marksPanel.hidden));
    });
    historyBtn.addEventListener('click', function () {
      historyPanel.hidden = !historyPanel.hidden;
      if (!historyPanel.hidden) {
        marksPanel.hidden = true;
        marksBtn.setAttribute('aria-expanded', 'false');
        renderHistory();
      }
      historyBtn.setAttribute('aria-expanded', String(!historyPanel.hidden));
    });

    renderBookmarks();
    renderHistory();
    activateTab(makeTab()); /* shows the start page */
    if (ctx.args && ctx.args.url) navigate(ctx.args.url);

    return {
      el: root,
      onArgs: function (args) { if (args && args.url) navigate(args.url); },
      onClose: function () {
        closed = true;
        tabs.forEach(function (t) { if (t.timer) clearTimeout(t.timer); });
        tabs = []; activeTab = null;
        try { iframe.removeAttribute('src'); } catch (e) {}
      }
    };
  }

  /* ================================================================
     2) PAINT
     ================================================================ */
  var PAINT_W = 1280, PAINT_H = 800;
  var PAINT_COLORS = ['#1c1c22', '#ffffff', '#e23b3b', '#f07f13', '#f5c518',
    '#3fae4a', '#1f9e8f', '#2277dd', '#2743a6', '#7b3fa0', '#e563b8',
    '#8a5a33', '#f2c9a0', '#9aa3ad', '#4a5560', '#ffe9a8'];
  var PAINT_TOOLS = [
    { id: 'brush', label: 'Brush' }, { id: 'pencil', label: 'Pencil' },
    { id: 'spray', label: 'Spray' }, { id: 'eraser', label: 'Eraser' },
    { id: 'line', label: 'Line' },
    { id: 'rect', label: 'Rectangle' }, { id: 'ellipse', label: 'Ellipse' },
    { id: 'fill', label: 'Fill' }, { id: 'text', label: 'Text' }
  ];
  /* Undo snapshots are full canvases (~4 bytes/px): cap both count and
     estimated bytes so a long session cannot balloon memory. */
  var PAINT_UNDO_MAX = 20;
  var PAINT_UNDO_MAX_BYTES = 48 * 1024 * 1024;

  function hexToRgba(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
    if (!m) return [0, 0, 0, 255];
    var n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
  }

  function createPaint(ctx) {
    ensureStyle();
    var root = h('div', 'paint-root');
    var tool = 'brush';
    var color = '#2277dd';
    var size = 10;
    var dirty = false;
    var currentName = 'Untitled painting';
    var undoStack = [], redoStack = [];
    var drawing = false, startPt = null, lastPt = null, shapeBase = null;
    var paintW = PAINT_W, paintH = PAINT_H;
    var fillShapes = false;
    var symmetry = 'off'; /* off | vertical | horizontal | both */
    var sprayTimer = null;
    var paintClosed = false;
    var recentColors = (function () {
      var saved = settingGet(ctx, 'paint.recentColors', []);
      return Array.isArray(saved) ? saved.filter(function (c) {
        return /^#[0-9a-f]{6}$/i.test(String(c));
      }).slice(0, 8) : [];
    })();

    var toolbar = h('div', 'toolbar paint-toolbar');
    var toolsWrap = h('div', 'paint-tools');
    toolsWrap.setAttribute('role', 'group');
    toolsWrap.setAttribute('aria-label', 'Drawing tools');
    var toolBtns = {};
    PAINT_TOOLS.forEach(function (t) {
      var b = btn('btn paint-tool', t.label + ' tool', null, t.label);
      b.setAttribute('aria-pressed', String(t.id === tool));
      b.addEventListener('click', function () { setTool(t.id); });
      toolBtns[t.id] = b;
      toolsWrap.appendChild(b);
    });
    toolbar.appendChild(toolsWrap);

    var palette = h('div', 'paint-palette');
    palette.setAttribute('role', 'group');
    palette.setAttribute('aria-label', 'Colors');
    var swatches = [];
    PAINT_COLORS.forEach(function (c) {
      var s = btn('paint-swatch', 'Color ' + c);
      s.textContent = '';
      s.style.background = c;
      s.setAttribute('aria-pressed', String(c === color));
      s.addEventListener('click', function () { setColor(c); });
      swatches.push({ el: s, color: c });
      palette.appendChild(s);
    });
    var colorInput = h('input', 'paint-colorinput');
    colorInput.type = 'color';
    colorInput.value = color;
    colorInput.setAttribute('aria-label', 'Custom color');
    colorInput.addEventListener('input', function () { setColor(colorInput.value); });
    palette.appendChild(colorInput);
    toolbar.appendChild(palette);
    var recentWrap = h('div', 'paint-recent');
    recentWrap.setAttribute('role', 'group');
    recentWrap.setAttribute('aria-label', 'Recent colors');
    toolbar.appendChild(recentWrap);
    function renderRecent() {
      recentWrap.innerHTML = '';
      if (!recentColors.length) return;
      recentWrap.appendChild(h('span', null, 'Recent'));
      recentColors.forEach(function (c) {
        var s2 = btn('paint-swatch', 'Recent color ' + c);
        s2.textContent = '';
        s2.style.background = c;
        s2.setAttribute('aria-pressed', String(c === color));
        s2.addEventListener('click', function () { setColor(c); });
        recentWrap.appendChild(s2);
      });
    }
    function rememberColor(c) {
      c = String(c || '').toLowerCase();
      if (!/^#[0-9a-f]{6}$/.test(c) || recentColors[0] === c) return;
      recentColors = [c].concat(recentColors.filter(function (x) { return x !== c; })).slice(0, 8);
      settingSet(ctx, 'paint.recentColors', recentColors);
      renderRecent();
    }
    colorInput.addEventListener('change', function () { rememberColor(colorInput.value); });

    var sizeWrap = h('label', 'paint-sizewrap');
    sizeWrap.appendChild(h('span', null, 'Size'));
    var sizeInput = h('input', 'slider');
    sizeInput.type = 'range';
    sizeInput.min = '1'; sizeInput.max = '60'; sizeInput.value = String(size);
    sizeInput.setAttribute('aria-label', 'Brush size');
    var sizeVal = h('span', null, String(size));
    sizeInput.addEventListener('input', function () {
      size = parseInt(sizeInput.value, 10) || 1;
      sizeVal.textContent = String(size);
      updateStatus();
    });
    sizeWrap.appendChild(sizeInput);
    sizeWrap.appendChild(sizeVal);
    toolbar.appendChild(sizeWrap);

    var fillBtn = btn('btn paint-tool', 'Fill shapes', null, 'Fill shapes');
    fillBtn.setAttribute('aria-pressed', 'false');
    fillBtn.addEventListener('click', function () {
      fillShapes = !fillShapes;
      fillBtn.setAttribute('aria-pressed', String(fillShapes));
      updateStatus();
    });
    toolbar.appendChild(fillBtn);

    var symWrap = h('label', 'paint-sizewrap');
    symWrap.appendChild(h('span', null, 'Mirror'));
    var symSel = h('select', 'paint-select');
    symSel.setAttribute('aria-label', 'Symmetry mirror mode');
    [['off', 'Off'], ['vertical', 'Vertical'], ['horizontal', 'Horizontal'],
     ['both', 'Both']].forEach(function (o) {
      var opt = h('option', null, o[1]);
      opt.value = o[0];
      symSel.appendChild(opt);
    });
    symSel.value = symmetry;
    symSel.addEventListener('change', function () {
      symmetry = symSel.value;
      updateStatus();
    });
    symWrap.appendChild(symSel);
    toolbar.appendChild(symWrap);

    var presetWrap = h('label', 'paint-sizewrap');
    presetWrap.appendChild(h('span', null, 'Canvas'));
    var presetSel = h('select', 'paint-select');
    presetSel.setAttribute('aria-label', 'Canvas size preset');
    [['1280x800', 'Landscape 1280×800'], ['1024x1024', 'Square 1024×1024'],
     ['800x1200', 'Portrait 800×1200'], ['1600x900', 'Wide 1600×900']]
      .forEach(function (o) {
        var opt = h('option', null, o[1]);
        opt.value = o[0];
        presetSel.appendChild(opt);
      });
    presetSel.value = paintW + 'x' + paintH;
    presetWrap.appendChild(presetSel);
    toolbar.appendChild(presetWrap);

    var undoBtn = btn('btn', 'Undo', 'arrow-left', 'Undo');
    var redoBtn = btn('btn', 'Redo', 'arrow-right', 'Redo');
    var clearBtn = btn('btn', 'Clear canvas', 'trash', 'Clear');
    clearBtn.setAttribute('data-destructive', '1');
    var openBtn = btn('btn', 'Open image from Pictures', 'image', 'Open');
    var saveBtn = btn('btn btn-primary', 'Save to Pictures', 'save', 'Save');
    toolbar.appendChild(undoBtn); toolbar.appendChild(redoBtn);
    toolbar.appendChild(clearBtn); toolbar.appendChild(openBtn);
    toolbar.appendChild(saveBtn);

    var picker = h('div', 'paint-picker');
    picker.hidden = true;

    var canvasWrap = h('div', 'paint-canvaswrap');
    var canvas = h('canvas', 'paint-canvas');
    canvas.width = paintW; canvas.height = paintH;
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Painting canvas. Draw with mouse, finger, or stylus.');
    canvasWrap.appendChild(canvas);

    var status = h('div', 'paint-status');
    status.setAttribute('aria-live', 'polite');

    root.appendChild(toolbar);
    root.appendChild(picker);
    root.appendChild(canvasWrap);
    root.appendChild(status);

    var g = canvas.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, paintW, paintH);
    g.lineCap = 'round';
    g.lineJoin = 'round';

    function setTool(id) {
      tool = id;
      PAINT_TOOLS.forEach(function (t) {
        toolBtns[t.id].setAttribute('aria-pressed', String(t.id === id));
      });
      updateStatus();
    }
    function setColor(c) {
      color = c;
      colorInput.value = c;
      swatches.forEach(function (s) {
        s.el.setAttribute('aria-pressed', String(s.color === c));
      });
      renderRecent();
      updateStatus();
    }
    function updateStatus() {
      var label = PAINT_TOOLS.filter(function (t) { return t.id === tool; })[0].label;
      status.textContent = currentName + ' · ' + paintW + '×' + paintH +
        ' · ' + label + (tool === 'text' ? ' (tap canvas to place)' : '') +
        ((tool === 'rect' || tool === 'ellipse') && fillShapes ? ' filled' : '') +
        (symmetry !== 'off' && tool !== 'fill' && tool !== 'text'
          ? ' · mirror ' + symmetry : '') +
        ' · ' + color + ' · size ' + size + (dirty ? ' · unsaved changes' : '');
      undoBtn.disabled = !undoStack.length;
      redoBtn.disabled = !redoStack.length;
    }
    function snapshot() {
      var c = document.createElement('canvas');
      c.width = paintW; c.height = paintH;
      c.getContext('2d').drawImage(canvas, 0, 0);
      return c;
    }
    function trimSnapshots(stack) {
      var bytes = 0, i;
      for (i = 0; i < stack.length; i++) {
        bytes += stack[i].width * stack[i].height * 4;
      }
      while (stack.length > 1 &&
          (stack.length > PAINT_UNDO_MAX || bytes > PAINT_UNDO_MAX_BYTES)) {
        var dropped = stack.shift();
        bytes -= dropped.width * dropped.height * 4;
      }
    }
    function pushUndo() {
      undoStack.push(snapshot());
      trimSnapshots(undoStack);
      redoStack = [];
    }
    function restore(snap) {
      if (canvas.width !== snap.width || canvas.height !== snap.height) {
        canvas.width = snap.width; canvas.height = snap.height;
        paintW = snap.width; paintH = snap.height;
        presetSel.value = paintW + 'x' + paintH;
        g.lineCap = 'round'; g.lineJoin = 'round';
      }
      g.save();
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      g.drawImage(snap, 0, 0);
      g.restore();
    }
    /* Resize keeping the artwork: fit the old canvas inside the new one,
       centered on white. Undo restores the old size too (see restore). */
    function resizeCanvas(w, hh) {
      if (w === paintW && hh === paintH) return;
      pushUndo();
      var old = snapshot();
      canvas.width = w; canvas.height = hh;
      paintW = w; paintH = hh;
      g.lineCap = 'round'; g.lineJoin = 'round';
      g.globalAlpha = 1;
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, paintW, paintH);
      var scale = Math.min(paintW / old.width, paintH / old.height);
      var dw = old.width * scale, dh = old.height * scale;
      g.drawImage(old, (paintW - dw) / 2, (paintH - dh) / 2, dw, dh);
      dirty = true;
      updateStatus();
    }
    presetSel.addEventListener('change', function () {
      var parts = presetSel.value.split('x');
      resizeCanvas(parseInt(parts[0], 10) || PAINT_W,
        parseInt(parts[1], 10) || PAINT_H);
    });
    undoBtn.addEventListener('click', function () {
      if (!undoStack.length) return;
      redoStack.push(snapshot());
      trimSnapshots(redoStack);
      restore(undoStack.pop());
      dirty = true; updateStatus();
    });
    redoBtn.addEventListener('click', function () {
      if (!redoStack.length) return;
      undoStack.push(snapshot());
      trimSnapshots(undoStack);
      restore(redoStack.pop());
      dirty = true; updateStatus();
    });
    canvas.addEventListener('keydown', function (ev) {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        (ev.shiftKey ? redoBtn : undoBtn).click();
      } else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') {
        ev.preventDefault(); redoBtn.click();
      }
    });

    function pos(ev) {
      var r = canvas.getBoundingClientRect();
      return {
        x: (ev.clientX - r.left) * paintW / Math.max(1, r.width),
        y: (ev.clientY - r.top) * paintH / Math.max(1, r.height)
      };
    }
    function strokeStyle() {
      if (tool === 'eraser') { g.globalAlpha = 1; return '#ffffff'; }
      g.globalAlpha = tool === 'brush' ? 0.85 : 1;
      return color;
    }
    function lineWidth() {
      if (tool === 'pencil') return Math.max(1, Math.min(8, size * 0.4));
      return size;
    }
    function mirrorPoint(p, flipX, flipY) {
      return {
        x: flipX ? paintW - p.x : p.x,
        y: flipY ? paintH - p.y : p.y
      };
    }
    function mirrorVariants() {
      if (symmetry === 'vertical') return [[false, false], [true, false]];
      if (symmetry === 'horizontal') return [[false, false], [false, true]];
      if (symmetry === 'both') {
        return [[false, false], [true, false], [false, true], [true, true]];
      }
      return [[false, false]];
    }
    function drawSegmentRaw(a, b) {
      g.strokeStyle = strokeStyle();
      g.lineWidth = lineWidth();
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke();
      g.globalAlpha = 1;
    }
    function drawSegment(a, b) {
      mirrorVariants().forEach(function (v) {
        drawSegmentRaw(mirrorPoint(a, v[0], v[1]), mirrorPoint(b, v[0], v[1]));
      });
    }
    function sprayAt(p) {
      var radius = Math.max(4, size * 1.6);
      var dots = Math.round(14 + size * 2.2);
      g.fillStyle = strokeStyle();
      mirrorVariants().forEach(function (v) {
        var c = mirrorPoint(p, v[0], v[1]);
        for (var i = 0; i < dots; i++) {
          var ang = Math.random() * Math.PI * 2;
          var dist = radius * Math.sqrt(Math.random());
          var x = c.x + Math.cos(ang) * dist;
          var y = c.y + Math.sin(ang) * dist;
          g.globalAlpha = tool === 'brush' ? 0.5 : 0.65;
          g.beginPath();
          g.arc(x, y, Math.max(0.6, size * 0.07), 0, Math.PI * 2);
          g.fill();
        }
      });
      g.globalAlpha = 1;
    }
    function stopSpray() {
      if (sprayTimer) { clearInterval(sprayTimer); sprayTimer = null; }
    }
    function drawShapeRaw(a, b) {
      g.strokeStyle = strokeStyle();
      g.lineWidth = lineWidth();
      g.beginPath();
      if (tool === 'line') {
        g.moveTo(a.x, a.y); g.lineTo(b.x, b.y);
      } else if (tool === 'rect') {
        g.rect(Math.min(a.x, b.x), Math.min(a.y, b.y),
          Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      } else if (tool === 'ellipse') {
        g.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2,
          Math.max(0.5, Math.abs(b.x - a.x) / 2),
          Math.max(0.5, Math.abs(b.y - a.y) / 2), 0, 0, Math.PI * 2);
      }
      if (fillShapes && (tool === 'rect' || tool === 'ellipse')) {
        g.fillStyle = strokeStyle();
        g.fill();
      }
      g.stroke();
      g.globalAlpha = 1;
    }
    function drawShape(a, b) {
      mirrorVariants().forEach(function (v) {
        drawShapeRaw(mirrorPoint(a, v[0], v[1]), mirrorPoint(b, v[0], v[1]));
      });
    }
    /* Scanline flood fill with tolerance, so anti-aliased edges fill too. */
    function floodFill(px, py) {
      var x = Math.floor(px), y = Math.floor(py);
      if (x < 0 || y < 0 || x >= paintW || y >= paintH) return;
      var img = g.getImageData(0, 0, paintW, paintH);
      var d = img.data;
      var ti = (y * paintW + x) * 4;
      var target = [d[ti], d[ti + 1], d[ti + 2], d[ti + 3]];
      var fill = hexToRgba(color);
      if (Math.abs(target[0] - fill[0]) < 4 && Math.abs(target[1] - fill[1]) < 4 &&
          Math.abs(target[2] - fill[2]) < 4) return;
      var tol = 48;
      function matches(i) {
        return Math.abs(d[i] - target[0]) <= tol &&
               Math.abs(d[i + 1] - target[1]) <= tol &&
               Math.abs(d[i + 2] - target[2]) <= tol;
      }
      var stack = [[x, y]];
      var seen = new Uint8Array(paintW * paintH);
      while (stack.length) {
        var pt = stack.pop();
        var cx = pt[0], cy = pt[1];
        var rowBase = cy * paintW;
        if (seen[rowBase + cx]) continue;
        var lx = cx;
        while (lx > 0 && !seen[rowBase + lx - 1] && matches((rowBase + lx - 1) * 4)) lx--;
        var rx = cx;
        while (rx < paintW - 1 && !seen[rowBase + rx + 1] && matches((rowBase + rx + 1) * 4)) rx++;
        for (var i = lx; i <= rx; i++) {
          seen[rowBase + i] = 1;
          var di = (rowBase + i) * 4;
          d[di] = fill[0]; d[di + 1] = fill[1]; d[di + 2] = fill[2]; d[di + 3] = 255;
          if (cy > 0 && !seen[rowBase - paintW + i] && matches((rowBase - paintW + i) * 4)) {
            stack.push([i, cy - 1]);
          }
          if (cy < paintH - 1 && !seen[rowBase + paintW + i] &&
              matches((rowBase + paintW + i) * 4)) {
            stack.push([i, cy + 1]);
          }
        }
      }
      g.putImageData(img, 0, 0);
    }

    canvas.addEventListener('pointerdown', function (ev) {
      ev.preventDefault();
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) {}
      var p = pos(ev);
      if (tool === 'text') {
        promptDlg({ title: 'Add text', label: 'Text to place on the canvas', value: '' })
          .then(function (text) {
            if (text == null || !String(text).trim()) return;
            pushUndo();
            rememberColor(color);
            g.globalAlpha = 1;
            g.fillStyle = color;
            g.font = '700 ' + Math.round(14 + size * 2) + 'px system-ui, sans-serif';
            g.textBaseline = 'top';
            String(text).split('\n').forEach(function (line, i) {
              g.fillText(line, p.x, p.y + i * (16 + size * 2.3));
            });
            dirty = true;
            updateStatus();
          });
        return;
      }
      pushUndo();
      rememberColor(color);
      dirty = true;
      if (tool === 'fill') {
        floodFill(p.x, p.y);
        updateStatus();
        return;
      }
      drawing = true;
      startPt = p; lastPt = p;
      if (tool === 'line' || tool === 'rect' || tool === 'ellipse') {
        shapeBase = snapshot();
      } else if (tool === 'spray') {
        sprayAt(p);
        stopSpray();
        /* Holding still keeps spraying, like a real can. */
        sprayTimer = setInterval(function () {
          if (drawing && !paintClosed && lastPt) sprayAt(lastPt);
        }, 40);
      } else {
        drawSegment(p, { x: p.x + 0.01, y: p.y + 0.01 });
      }
      updateStatus();
    });
    canvas.addEventListener('pointermove', function (ev) {
      if (!drawing) return;
      var p = pos(ev);
      if (shapeBase) {
        restore(shapeBase);
        drawShape(startPt, p);
      } else if (tool === 'spray') {
        sprayAt(p);
      } else {
        drawSegment(lastPt, p);
      }
      lastPt = p;
    });
    function endStroke(ev) {
      stopSpray();
      if (!drawing) return;
      if (shapeBase && ev) {
        restore(shapeBase);
        drawShape(startPt, pos(ev));
      }
      drawing = false;
      shapeBase = null;
      updateStatus();
    }
    canvas.addEventListener('pointerup', endStroke);
    canvas.addEventListener('pointercancel', function () { endStroke(null); });

    clearBtn.addEventListener('click', function () {
      confirmDlg({
        title: 'Clear canvas?',
        body: 'This wipes the whole painting. You can undo it afterwards.',
        danger: true
      }).then(function (ok) {
        if (!ok) return;
        pushUndo();
        g.globalAlpha = 1;
        g.fillStyle = '#ffffff';
        g.fillRect(0, 0, paintW, paintH);
        dirty = true;
        updateStatus();
      });
    });

    function loadDataUrl(dataUrl, name) {
      if (!dataUrl) { notify(ctx, 'Paint', 'That image has no readable data.'); return; }
      var img = new Image();
      img.onload = function () {
        pushUndo();
        g.globalAlpha = 1;
        g.fillStyle = '#ffffff';
        g.fillRect(0, 0, paintW, paintH);
        var scale = Math.min(paintW / img.width, paintH / img.height, 1);
        var w = img.width * scale, hh = img.height * scale;
        g.drawImage(img, (paintW - w) / 2, (paintH - hh) / 2, w, hh);
        currentName = String(name || 'Untitled painting').replace(/\.[^.]+$/, '');
        dirty = false;
        picker.hidden = true;
        updateStatus();
      };
      img.onerror = function () { notify(ctx, 'Paint', 'Could not load that image.'); };
      img.src = dataUrl;
    }
    function openById(fileId) {
      var fs = fsOf(ctx);
      if (!fs || !fileId) return;
      var node = null;
      try { node = fs.get(fileId); } catch (e) {}
      if (node) loadDataUrl(nodeContent(ctx, node), node.name);
    }
    function renderPicker() {
      picker.innerHTML = '';
      var pics = pictureFiles(ctx);
      if (!pics.files.length) {
        picker.appendChild(h('p', null,
          'No images in Pictures yet. Paint something and Save it first.'));
        return;
      }
      pics.files.forEach(function (f) {
        var item = btn('btn btn-ghost paint-picker-item', 'Open ' + f.name);
        item.textContent = '';
        var img = h('img');
        img.alt = '';
        img.src = nodeContent(ctx, f) || '';
        item.appendChild(img);
        item.appendChild(h('span', null, f.name));
        item.addEventListener('click', function () {
          loadDataUrl(nodeContent(ctx, f), f.name);
        });
        picker.appendChild(item);
      });
    }
    openBtn.addEventListener('click', function () {
      picker.hidden = !picker.hidden;
      if (!picker.hidden) renderPicker();
    });

    saveBtn.addEventListener('click', function () {
      promptDlg({
        title: 'Save painting',
        label: 'File name (saved as JPEG in Pictures)',
        value: currentName
      }).then(function (name) {
        if (name == null) return;
        name = String(name).trim().replace(/[\\/]/g, '-');
        if (!name) name = 'Untitled painting';
        name = name.replace(/\.(png|jpe?g|gif|webp)$/i, '') + '.jpg';
        var fs = fsOf(ctx);
        var folder = findFolder(ctx, 'Pictures');
        if (!fs || !folder) {
          notify(ctx, 'Save failed', 'Pictures folder was not found.');
          return;
        }
        /* Canvas is already capped at 1280px wide; JPEG q.85 keeps the
           localStorage FS well inside quota (PLAN §8). */
        var dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        var attempt = name, res = null;
        for (var i = 2; i <= 30; i++) {
          try { res = fs.createFile(folder.id, attempt, dataUrl); }
          catch (e) { res = { ok: false, error: String(e && e.message || e) }; }
          if (res && res.ok) break;
          if (res && /exist|collision|taken|duplicate/i.test(String(res.error || ''))) {
            attempt = name.replace(/\.jpg$/i, '') + ' (' + i + ').jpg';
            continue;
          }
          break;
        }
        if (res && res.ok) {
          currentName = attempt.replace(/\.jpg$/i, '');
          dirty = false;
          updateStatus();
          notify(ctx, 'Saved to Pictures', attempt + ' (' + fmtBytes(dataUrlBytes(dataUrl)) + ')');
        } else {
          notify(ctx, 'Save failed', (res && res.error) || 'Storage may be full.');
        }
      });
    });

    renderRecent();
    updateStatus();
    if (ctx.args && ctx.args.fileId) openById(ctx.args.fileId);

    return {
      el: root,
      onArgs: function (args) { if (args && args.fileId) openById(args.fileId); },
      canClose: function () {
        if (!dirty) return true;
        return confirmDlg({
          title: 'Discard unsaved painting?',
          body: '“' + currentName + '” has unsaved changes. ' +
            'Close Paint and discard them, or cancel and tap Save first.',
          danger: true, okLabel: 'Discard and close'
        });
      },
      onClose: function () {
        paintClosed = true;
        stopSpray();
        drawing = false;
        undoStack = []; redoStack = []; shapeBase = null;
      }
    };
  }

  /* ================================================================
     3) PHOTOS
     ================================================================ */
  function createPhotos(ctx) {
    ensureStyle();
    var root = h('div', 'photos-root');
    var files = [];
    var allFiles = [];
    var viewerId = null;
    var zoom = 100;
    var closed = false;
    var favOnly = false;
    var slideshowTimer = null;
    var rotating = false;
    var favorites = (function () {
      var saved = settingGet(ctx, 'photos.favorites', []);
      return Array.isArray(saved) ? saved.filter(function (x) {
        return typeof x === 'string';
      }) : [];
    })();
    function isFav(id) { return favorites.indexOf(id) >= 0; }
    function saveFavorites() { settingSet(ctx, 'photos.favorites', favorites); }
    var PHOTOS_SORTS = ['newest', 'oldest', 'name', 'largest'];
    var sortMode = settingGet(ctx, 'photos.sort', 'newest');
    if (PHOTOS_SORTS.indexOf(sortMode) < 0) sortMode = 'newest';
    var selected = {}; /* fileId -> true, bulk-select in the grid */

    var toolbar = h('div', 'toolbar photos-toolbar');
    var backBtn = btn('btn', 'Back to grid', 'arrow-left', 'All photos');
    var prevBtn = btn('btn btn-icon', 'Previous photo', 'chevron');
    var nextBtn = btn('btn btn-icon', 'Next photo', 'chevron');
    nextBtn.style.transform = 'scaleX(-1)';
    var zoomWrap = h('label', 'photos-zoomwrap');
    zoomWrap.appendChild(h('span', null, 'Zoom'));
    var zoomInput = h('input', 'slider');
    zoomInput.type = 'range';
    zoomInput.min = '40'; zoomInput.max = '300'; zoomInput.value = '100';
    zoomInput.setAttribute('aria-label', 'Photo zoom percent');
    var zoomVal = h('span', null, '100%');
    zoomWrap.appendChild(zoomInput);
    zoomWrap.appendChild(zoomVal);
    var paintBtn = btn('btn', 'Edit in Paint', 'paint', 'Edit in Paint');
    var downloadBtn = btn('btn', 'Download photo', 'download', 'Download');
    var deleteBtn = btn('btn', 'Delete photo', 'trash', 'Delete');
    deleteBtn.setAttribute('data-destructive', '1');
    var favBtn = btn('btn', 'Favorite this photo', 'heart', 'Favorite');
    favBtn.setAttribute('aria-pressed', 'false');
    var rotateBtn = btn('btn', 'Rotate photo 90 degrees', 'refresh', 'Rotate');
    var slideBtn = btn('btn', 'Play slideshow', 'play', 'Slideshow');
    slideBtn.setAttribute('aria-pressed', 'false');
    var favOnlyBtn = btn('btn', 'Show favorites only', 'heart', 'Favorites');
    favOnlyBtn.setAttribute('aria-pressed', 'false');
    var refreshBtn = btn('btn btn-icon', 'Refresh gallery', 'refresh');
    var countLabel = h('span', null, '');
    var sortWrap = h('label', 'photos-zoomwrap');
    sortWrap.appendChild(h('span', null, 'Sort'));
    var sortSel = h('select', 'photos-select');
    sortSel.setAttribute('aria-label', 'Sort photos');
    [['newest', 'Newest first'], ['oldest', 'Oldest first'],
     ['name', 'Name A–Z'], ['largest', 'Largest first']].forEach(function (o) {
      var opt = h('option', null, o[1]);
      opt.value = o[0];
      sortSel.appendChild(opt);
    });
    sortSel.value = sortMode;
    sortWrap.appendChild(sortSel);
    var selectAllBtn = btn('btn', 'Select all photos', null, 'Select all');
    toolbar.appendChild(backBtn); toolbar.appendChild(prevBtn);
    toolbar.appendChild(nextBtn); toolbar.appendChild(zoomWrap);
    toolbar.appendChild(paintBtn); toolbar.appendChild(downloadBtn);
    toolbar.appendChild(favBtn); toolbar.appendChild(rotateBtn);
    toolbar.appendChild(slideBtn); toolbar.appendChild(favOnlyBtn);
    toolbar.appendChild(sortWrap); toolbar.appendChild(selectAllBtn);
    toolbar.appendChild(deleteBtn); toolbar.appendChild(refreshBtn);
    toolbar.appendChild(countLabel);

    var bulkBar = h('div', 'photos-bulk');
    bulkBar.hidden = true;
    var bulkLabel = h('span', null, '');
    var bulkFavBtn = btn('btn', 'Favorite selected photos', 'heart', 'Favorite selected');
    var bulkDeleteBtn = btn('btn', 'Delete selected photos', 'trash', 'Delete selected');
    bulkDeleteBtn.setAttribute('data-destructive', '1');
    var bulkClearBtn = btn('btn btn-ghost', 'Clear selection', null, 'Clear selection');
    bulkBar.appendChild(bulkLabel);
    bulkBar.appendChild(bulkFavBtn);
    bulkBar.appendChild(bulkDeleteBtn);
    bulkBar.appendChild(bulkClearBtn);

    var body = h('div');
    body.style.display = 'flex';
    body.style.flexDirection = 'column';
    body.style.flex = '1';
    body.style.minHeight = '0';
    var info = h('div', 'photos-info');
    info.setAttribute('aria-live', 'polite');

    root.appendChild(toolbar);
    root.appendChild(bulkBar);
    root.appendChild(body);
    root.appendChild(info);

    function currentIndex() {
      for (var i = 0; i < files.length; i++) if (files[i].id === viewerId) return i;
      return -1;
    }
    function photoTs(f) { return f.modified || f.created || 0; }
    function applyFilter() {
      files = favOnly
        ? allFiles.filter(function (f) { return isFav(f.id); })
        : allFiles.slice();
      files.sort(function (a, b) {
        if (sortMode === 'oldest') return photoTs(a) - photoTs(b);
        if (sortMode === 'name') {
          return String(a.name).localeCompare(String(b.name), undefined,
            { sensitivity: 'base', numeric: true });
        }
        if (sortMode === 'largest') {
          return dataUrlBytes(nodeContent(ctx, b)) -
            dataUrlBytes(nodeContent(ctx, a));
        }
        return photoTs(b) - photoTs(a);
      });
    }
    function selectedIds() {
      return files.filter(function (f) { return selected[f.id]; })
        .map(function (f) { return f.id; });
    }
    function renderBulk() {
      var n = selectedIds().length;
      var inViewer = currentIndex() >= 0;
      bulkBar.hidden = inViewer || n === 0;
      bulkLabel.textContent = n + ' selected';
      selectAllBtn.hidden = inViewer || !files.length;
      sortWrap.hidden = inViewer;
    }
    function reload(keepViewer) {
      allFiles = pictureFiles(ctx).files;
      /* Drop favorites whose photo no longer exists. */
      var alive = favorites.filter(function (id) {
        return allFiles.some(function (f) { return f.id === id; });
      });
      if (alive.length !== favorites.length) { favorites = alive; saveFavorites(); }
      Object.keys(selected).forEach(function (id) {
        if (!allFiles.some(function (f) { return f.id === id; })) delete selected[id];
      });
      applyFilter();
      if (keepViewer && viewerId && currentIndex() < 0) {
        viewerId = null;
        stopSlideshow();
      }
      render();
    }
    function stopSlideshow() {
      if (slideshowTimer) { clearInterval(slideshowTimer); slideshowTimer = null; }
      slideBtn.setAttribute('aria-pressed', 'false');
      slideBtn.setAttribute('aria-label', 'Play slideshow');
      var lbl = slideBtn.querySelector('span');
      if (lbl) lbl.textContent = 'Slideshow';
    }
    function startSlideshow() {
      if (!files.length) return;
      if (currentIndex() < 0) viewerId = files[0].id;
      stopSlideshow();
      slideshowTimer = setInterval(function () {
        if (closed || currentIndex() < 0) { stopSlideshow(); return; }
        step(1, true);
      }, 3000);
      slideBtn.setAttribute('aria-pressed', 'true');
      slideBtn.setAttribute('aria-label', 'Pause slideshow');
      var lbl = slideBtn.querySelector('span');
      if (lbl) lbl.textContent = 'Pause show';
      render();
    }
    function render() {
      var idx = currentIndex();
      var inViewer = idx >= 0;
      backBtn.hidden = !inViewer;
      prevBtn.hidden = !inViewer;
      nextBtn.hidden = !inViewer;
      zoomWrap.hidden = !inViewer;
      paintBtn.hidden = !inViewer;
      downloadBtn.hidden = !inViewer;
      deleteBtn.hidden = !inViewer;
      favBtn.hidden = !inViewer;
      rotateBtn.hidden = !inViewer;
      slideBtn.hidden = !inViewer;
      favBtn.setAttribute('aria-pressed',
        String(inViewer && isFav(files[idx].id)));
      favOnlyBtn.disabled = !favorites.length && !favOnly;
      favOnlyBtn.title = favorites.length || favOnly
        ? 'Show favorites only' : 'No favorites yet — open a photo and tap Favorite';
      favBtn.setAttribute('aria-label',
        inViewer && isFav(files[idx].id) ? 'Remove from favorites' : 'Favorite this photo');
      countLabel.textContent = files.length
        ? (inViewer ? (idx + 1) + ' of ' + files.length : files.length + ' photo' + (files.length === 1 ? '' : 's'))
        : '';
      renderBulk();
      body.innerHTML = '';

      if (!files.length) {
        var empty = h('div', 'photos-empty');
        empty.appendChild(h('h3', null,
          favOnly && allFiles.length ? 'No favorites yet' : 'No photos yet'));
        empty.appendChild(h('p', null,
          favOnly && allFiles.length
            ? 'Open a photo and tap Favorite — it will show up here.'
            : 'Pictures is empty. Paint something and save it — it will show up here.'));
        var goPaint = btn('btn btn-primary',
          favOnly && allFiles.length ? 'Show all photos' : 'Open Paint',
          'paint', favOnly && allFiles.length ? 'Show all photos' : 'Open Paint');
        goPaint.addEventListener('click', function () {
          if (favOnly && allFiles.length) { favOnlyBtn.click(); return; }
          if (ctx.openApp) ctx.openApp('paint');
        });
        empty.appendChild(goPaint);
        body.appendChild(empty);
        info.textContent = '';
        return;
      }

      if (!inViewer) {
        /* Date groups (month buckets, merged in first-seen order so any
           sort still yields one section per month). */
        var scroll = h('div', 'photos-scroll');
        var groups = [], byKey = {};
        files.forEach(function (f) {
          var ts = photoTs(f);
          var d = ts ? new Date(ts) : null;
          var key = d && !isNaN(d) ? d.getFullYear() + '-' + d.getMonth() : 'unknown';
          if (!byKey[key]) {
            byKey[key] = {
              label: d && !isNaN(d)
                ? d.toLocaleDateString([], { month: 'long', year: 'numeric' })
                : 'Unknown date',
              files: []
            };
            groups.push(byKey[key]);
          }
          byKey[key].files.push(f);
        });
        groups.forEach(function (group) {
          scroll.appendChild(h('h3', 'photos-group-title',
            group.label + ' · ' + group.files.length));
          var grid = h('div', 'photos-grid');
          group.files.forEach(function (f) {
            var wrap = h('div', 'photos-cardwrap' +
              (selected[f.id] ? ' is-selected' : ''));
            var card = btn('card photos-card', 'View ' + f.name);
            card.textContent = '';
            var img = h('img');
            img.alt = f.name;
            img.loading = 'lazy';
            img.src = nodeContent(ctx, f) || '';
            card.appendChild(img);
            card.appendChild(h('span', 'photos-card-name',
              (isFav(f.id) ? '♥ ' : '') + f.name));
            if (isFav(f.id)) {
              card.appendChild(h('span', 'photos-fav-badge', 'Favorite'));
            }
            card.appendChild(h('span', 'photos-card-meta',
              fmtBytes(dataUrlBytes(nodeContent(ctx, f))) + ' · ' +
              fmtDate(f.modified || f.created)));
            card.addEventListener('click', function () {
              viewerId = f.id;
              zoom = 100; zoomInput.value = '100'; zoomVal.textContent = '100%';
              render();
            });
            var check = btn('photos-check',
              (selected[f.id] ? 'Deselect ' : 'Select ') + f.name);
            check.textContent = selected[f.id] ? '✓' : '';
            check.setAttribute('aria-pressed', String(!!selected[f.id]));
            check.addEventListener('click', function () {
              if (selected[f.id]) delete selected[f.id];
              else selected[f.id] = true;
              render();
            });
            wrap.appendChild(card);
            wrap.appendChild(check);
            grid.appendChild(wrap);
          });
          scroll.appendChild(grid);
        });
        body.appendChild(scroll);
        info.textContent =
          'Tap a photo to view it. Tap its corner box to select it for bulk actions.';
        return;
      }

      var f = files[idx];
      var viewer = h('div', 'photos-viewer');
      var img = h('img');
      img.alt = f.name;
      img.src = nodeContent(ctx, f) || '';
      img.style.width = zoom + '%';
      img.style.maxWidth = zoom <= 100 ? '100%' : 'none';
      viewer.appendChild(img);
      body.appendChild(viewer);
      info.textContent = f.name + ' · ' +
        fmtBytes(dataUrlBytes(nodeContent(ctx, f))) + ' · ' +
        fmtDate(f.modified || f.created);
      if (ctx.win && ctx.win.setTitle) ctx.win.setTitle('Photos — ' + f.name);
    }

    function step(delta, fromSlideshow) {
      var idx = currentIndex();
      if (idx < 0 || !files.length) return;
      idx = (idx + delta + files.length) % files.length;
      viewerId = files[idx].id;
      render();
      if (!fromSlideshow && slideshowTimer) startSlideshow();
    }
    backBtn.addEventListener('click', function () {
      stopSlideshow();
      viewerId = null;
      if (ctx.win && ctx.win.setTitle) ctx.win.setTitle('Photos');
      render();
    });
    prevBtn.addEventListener('click', function () { step(-1); });
    nextBtn.addEventListener('click', function () { step(1); });
    zoomInput.addEventListener('input', function () {
      zoom = parseInt(zoomInput.value, 10) || 100;
      zoomVal.textContent = zoom + '%';
      var img = body.querySelector('.photos-viewer img');
      if (img) {
        img.style.width = zoom + '%';
        img.style.maxWidth = zoom <= 100 ? '100%' : 'none';
      }
    });
    paintBtn.addEventListener('click', function () {
      if (viewerId && ctx.openApp) ctx.openApp('paint', { fileId: viewerId, edit: true });
    });
    downloadBtn.addEventListener('click', function () {
      var idx = currentIndex();
      if (idx < 0) return;
      var f = files[idx];
      var data = nodeContent(ctx, f);
      if (data && downloadDataUrl(f.name, data)) {
        notify(ctx, 'Downloading', f.name);
      } else {
        notify(ctx, 'Download failed', 'That photo has no readable data.');
      }
    });
    deleteBtn.addEventListener('click', function () {
      var idx = currentIndex();
      if (idx < 0) return;
      var f = files[idx];
      confirmDlg({
        title: 'Delete photo?',
        body: '“' + f.name + '” will be removed from Pictures.',
        danger: true
      }).then(function (ok) {
        if (!ok) return;
        var fs = fsOf(ctx);
        var res = null;
        try { res = fs && fs.remove(f.id); } catch (e) { res = { ok: false, error: String(e) }; }
        if (res && res.ok === false) {
          notify(ctx, 'Delete failed', res.error || 'Could not delete that photo.');
          return;
        }
        stopSlideshow();
        viewerId = null;
        notify(ctx, 'Photo deleted', f.name);
        reload(false);
      });
    });
    favBtn.addEventListener('click', function () {
      var idx = currentIndex();
      if (idx < 0) return;
      var id = files[idx].id;
      if (isFav(id)) {
        favorites = favorites.filter(function (x) { return x !== id; });
        notify(ctx, 'Removed from favorites', files[idx].name);
      } else {
        favorites.push(id);
        notify(ctx, 'Added to favorites', files[idx].name);
      }
      saveFavorites();
      if (favOnly) { applyFilter(); if (currentIndex() < 0) viewerId = null; }
      render();
    });
    favOnlyBtn.addEventListener('click', function () {
      favOnly = !favOnly;
      favOnlyBtn.setAttribute('aria-pressed', String(favOnly));
      stopSlideshow();
      applyFilter();
      if (viewerId && currentIndex() < 0) viewerId = null;
      render();
    });
    slideBtn.addEventListener('click', function () {
      if (slideshowTimer) stopSlideshow(); else startSlideshow();
    });
    sortSel.addEventListener('change', function () {
      sortMode = PHOTOS_SORTS.indexOf(sortSel.value) >= 0 ? sortSel.value : 'newest';
      settingSet(ctx, 'photos.sort', sortMode);
      applyFilter();
      render();
    });
    selectAllBtn.addEventListener('click', function () {
      files.forEach(function (f) { selected[f.id] = true; });
      render();
    });
    bulkClearBtn.addEventListener('click', function () {
      selected = {};
      render();
    });
    bulkFavBtn.addEventListener('click', function () {
      var ids = selectedIds();
      if (!ids.length) return;
      ids.forEach(function (id) {
        if (!isFav(id)) favorites.push(id);
      });
      saveFavorites();
      notify(ctx, 'Favorites updated',
        ids.length + ' photo' + (ids.length === 1 ? '' : 's') + ' marked as favorite.');
      render();
    });
    bulkDeleteBtn.addEventListener('click', function () {
      var ids = selectedIds();
      if (!ids.length) return;
      confirmDlg({
        title: 'Delete ' + ids.length + ' photo' + (ids.length === 1 ? '' : 's') + '?',
        body: 'The selected photos will be removed from Pictures.',
        danger: true, okLabel: 'Delete selected'
      }).then(function (ok) {
        if (!ok) return;
        var fs2 = fsOf(ctx);
        var removed = 0, failed = 0;
        ids.forEach(function (id) {
          var res = null;
          try { res = fs2 && fs2.remove(id); } catch (e) { res = { ok: false }; }
          if (res && res.ok === false) failed++;
          else { removed++; delete selected[id]; }
        });
        notify(ctx, 'Photos deleted',
          removed + ' removed' + (failed ? ', ' + failed + ' could not be deleted' : '') + '.');
        reload(false);
      });
    });
    rotateBtn.addEventListener('click', function () {
      var idx = currentIndex();
      if (idx < 0 || rotating) return;
      var f = files[idx];
      var data = nodeContent(ctx, f);
      if (!data) { notify(ctx, 'Rotate failed', 'That photo has no readable data.'); return; }
      rotating = true;
      rotateBtn.disabled = true;
      var img = new Image();
      img.onload = function () {
        try {
          var c = document.createElement('canvas');
          c.width = img.naturalHeight || img.height;
          c.height = img.naturalWidth || img.width;
          var g2 = c.getContext('2d');
          g2.translate(c.width / 2, c.height / 2);
          g2.rotate(Math.PI / 2);
          g2.drawImage(img, -img.width / 2, -img.height / 2);
          var isPng = /^data:image\/(png|gif|svg|bmp|webp)/i.test(data) ||
            /\.(png|gif|svg|bmp|webp)$/i.test(f.name);
          var out = isPng ? c.toDataURL('image/png')
            : c.toDataURL('image/jpeg', 0.92);
          var fs2 = fsOf(ctx);
          var res = fs2 && typeof fs2.write === 'function'
            ? fs2.write(f.id, out) : { ok: false, error: 'File system unavailable.' };
          if (res && res.ok === false) {
            notify(ctx, 'Rotate failed', res.error || 'Storage may be full.');
          } else {
            notify(ctx, 'Photo rotated', f.name);
            reload(true); /* fs.onChange may also fire; reload is idempotent */
          }
        } catch (e) {
          notify(ctx, 'Rotate failed', 'That image could not be rotated.');
        }
        rotating = false;
        rotateBtn.disabled = false;
      };
      img.onerror = function () {
        rotating = false;
        rotateBtn.disabled = false;
        notify(ctx, 'Rotate failed', 'Could not load that image.');
      };
      img.src = data;
    });
    refreshBtn.addEventListener('click', function () { reload(true); });
    root.addEventListener('keydown', function (ev) {
      if (currentIndex() < 0) return;
      if (ev.key === 'ArrowLeft') step(-1);
      else if (ev.key === 'ArrowRight') step(1);
      else if (ev.key === 'Escape') backBtn.click();
    });

    /* Live refresh when Paint (or Files) changes Pictures. */
    var unsubscribe = null;
    var fs = fsOf(ctx);
    if (fs && typeof fs.onChange === 'function') {
      try {
        var ret = fs.onChange(function () { if (!closed) reload(true); });
        if (typeof ret === 'function') unsubscribe = ret;
      } catch (e) {}
    }

    reload(false);
    if (ctx.args && ctx.args.fileId) {
      viewerId = ctx.args.fileId;
      if (currentIndex() < 0) viewerId = null;
      render();
    }

    return {
      el: root,
      onArgs: function (args) {
        reload(false);
        if (args && args.fileId) {
          viewerId = args.fileId;
          if (currentIndex() < 0) viewerId = null;
          render();
        }
      },
      onClose: function () {
        closed = true;
        stopSlideshow();
        if (unsubscribe) { try { unsubscribe(); } catch (e) {} }
      }
    };
  }

  /* ================================================================
     4) MUSIC — generative tracks composed live via Sol.Audio
     ================================================================ */
  var CHORD_INTERVALS = {
    maj: [0, 4, 7], min: [0, 3, 7], maj7: [0, 4, 7, 11],
    min7: [0, 3, 7, 10], dom7: [0, 4, 7, 10]
  };
  var DRUM_PATTERNS = {
    soft:  { kick: [0, 8], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], clap: [] },
    funk:  { kick: [0, 7, 8], snare: [4, 12], hat: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], clap: [12] },
    lofi:  { kick: [0, 10], snare: [4, 12], hat: [2, 6, 10, 14], clap: [] },
    drive: { kick: [0, 4, 8, 12], snare: [4, 12], hat: [2, 6, 10, 14], clap: [] },
    none:  { kick: [], snare: [], hat: [], clap: [] }
  };
  /* melody: 16 sixteenth-steps of scale degrees, -1 = rest.
     chords: [rootMidi, quality] cycling one per bar. */
  var TRACKS = [
    {
      title: 'Dawn Chorus', mood: 'Gentle sunrise · major pentatonic',
      bpm: 92, bars: 16, wave: 'triangle', cutoff: 2600, drums: 'soft',
      root: 60, scale: [0, 2, 4, 7, 9],
      chords: [[48, 'maj7'], [45, 'min7'], [41, 'maj7'], [43, 'dom7']],
      melody: [4, -1, 5, -1, 7, -1, 5, 4, 2, -1, 4, -1, 5, -1, -1, -1],
      bassSteps: [0, 8], melGain: 0.16, padGain: 0.045, noteLen: 1.8
    },
    {
      title: 'Noon Market', mood: 'Funky midday groove · dorian',
      bpm: 118, bars: 16, wave: 'square', cutoff: 1700, drums: 'funk',
      root: 62, scale: [0, 2, 3, 5, 7, 9, 10],
      chords: [[50, 'min7'], [43, 'dom7'], [48, 'maj7'], [45, 'dom7']],
      melody: [7, -1, -1, 5, -1, 4, -1, 2, 0, -1, 2, -1, 4, -1, 5, -1],
      bassSteps: [0, 3, 6, 8, 11, 14], melGain: 0.07, padGain: 0.03, noteLen: 1.1
    },
    {
      title: 'Golden Hour', mood: 'Warm lo-fi dusk · minor pentatonic',
      bpm: 76, bars: 12, wave: 'sine', cutoff: 1500, drums: 'lofi',
      root: 57, scale: [0, 3, 5, 7, 10],
      chords: [[45, 'min7'], [41, 'maj7'], [48, 'maj7'], [43, 'dom7']],
      melody: [5, -1, -1, 4, -1, -1, 2, -1, 0, -1, -1, 2, -1, -1, -1, -1],
      bassSteps: [0, 10], melGain: 0.15, padGain: 0.05, noteLen: 3.2
    },
    {
      title: 'Night Drive', mood: 'Synth arpeggios · minor, four on the floor',
      bpm: 104, bars: 16, wave: 'sawtooth', cutoff: 950, drums: 'drive',
      root: 57, scale: [0, 3, 5, 7, 10], arp: true,
      chords: [[45, 'min'], [41, 'maj'], [48, 'maj'], [43, 'maj']],
      melody: [0, 2, 4, 2, 0, 2, 4, 2, 0, 2, 4, 2, 5, 4, 2, -1],
      bassSteps: [0, 2, 4, 6, 8, 10, 12, 14], melGain: 0.06, padGain: 0.025, noteLen: 0.9
    },
    {
      title: 'Rain on Glass', mood: 'Sparse night piano · no drums',
      bpm: 64, bars: 12, wave: 'sine', cutoff: 2200, drums: 'none',
      root: 60, scale: [0, 2, 4, 7, 9],
      chords: [[48, 'maj7'], [40, 'min7'], [41, 'maj7'], [43, 'dom7']],
      melody: [7, -1, -1, -1, 5, -1, -1, 4, -1, -1, 2, -1, 0, -1, -1, -1],
      bassSteps: [0], melGain: 0.14, padGain: 0.04, noteLen: 5
    }
  ];
  function trackDuration(t) { return t.bars * 4 * 60 / t.bpm; }

  function createMusic(ctx) {
    ensureStyle();
    var root = h('div', 'music-root');
    var body = h('div', 'music-body');

    var vizWrap = h('div', 'music-vizwrap');
    var viz = h('canvas', 'music-viz');
    viz.setAttribute('role', 'img');
    viz.setAttribute('aria-label', 'Music visualizer');
    vizWrap.appendChild(viz);

    var now = h('div', 'music-now');
    var nowTitle = h('div', 'music-now-title', TRACKS[0].title);
    var nowMood = h('div', 'music-now-mood', TRACKS[0].mood);
    now.appendChild(nowTitle);
    now.appendChild(nowMood);

    var progWrap = h('div', 'music-progresswrap');
    var timeNow = h('span', null, '0:00');
    var progress = h('input', 'music-progress slider');
    progress.type = 'range';
    progress.min = '0'; progress.max = '1000'; progress.value = '0';
    progress.setAttribute('aria-label', 'Seek within track');
    var timeTotal = h('span', null, fmtClock(trackDuration(TRACKS[0])));
    progWrap.appendChild(timeNow);
    progWrap.appendChild(progress);
    progWrap.appendChild(timeTotal);

    var controls = h('div', 'music-controls');
    var prevBtn = btn('btn btn-icon', 'Previous track', 'arrow-left');
    var playBtn = btn('btn btn-primary', 'Play', 'play', 'Play');
    var stopBtn = btn('btn btn-icon', 'Stop', 'stop');
    var nextBtn = btn('btn btn-icon', 'Next track', 'arrow-right');
    var volWrap = h('label', 'music-volwrap');
    volWrap.appendChild(h('span', null, 'Volume'));
    var volInput = h('input', 'slider');
    volInput.type = 'range';
    volInput.min = '0'; volInput.max = '100';
    volInput.setAttribute('aria-label', 'Volume');
    var initialVol = settingGet(ctx, 'volume', 0.8);
    if (typeof initialVol !== 'number' || isNaN(initialVol)) initialVol = 0.8;
    volInput.value = String(Math.round(Math.max(0, Math.min(1, initialVol)) * 100));
    volWrap.appendChild(volInput);
    var shuffleBtn = btn('btn paint-tool', 'Shuffle off', null, 'Shuffle');
    shuffleBtn.setAttribute('aria-pressed', 'false');
    var repeatBtn = btn('btn paint-tool', 'Repeat off', null, 'Repeat: Off');
    repeatBtn.setAttribute('aria-pressed', 'false');
    controls.appendChild(prevBtn); controls.appendChild(playBtn);
    controls.appendChild(stopBtn); controls.appendChild(nextBtn);
    controls.appendChild(shuffleBtn); controls.appendChild(repeatBtn);
    controls.appendChild(volWrap);

    var sleepWrap = h('div', 'music-sleepwrap');
    var sleepLabel = h('label', 'music-volwrap');
    sleepLabel.appendChild(h('span', null, 'Sleep timer'));
    var sleepSel = h('select', 'music-select');
    sleepSel.setAttribute('aria-label', 'Sleep timer');
    [['off', 'Off'], ['track', 'End of track'], ['5', '5 minutes'],
     ['10', '10 minutes'], ['15', '15 minutes'], ['30', '30 minutes']]
      .forEach(function (o) {
        var opt = h('option', null, o[1]);
        opt.value = o[0];
        sleepSel.appendChild(opt);
      });
    sleepSel.value = 'off';
    sleepLabel.appendChild(sleepSel);
    var sleepStatus = h('span', null, '');
    var savePlaylistBtn = btn('btn', 'Save playlist to Music folder', 'save', 'Save playlist');
    var loadPlaylistBtn = btn('btn', 'Load playlist from Music folder', null, 'Playlists');
    loadPlaylistBtn.setAttribute('aria-expanded', 'false');
    sleepWrap.appendChild(sleepLabel);
    sleepWrap.appendChild(sleepStatus);
    sleepWrap.appendChild(savePlaylistBtn);
    sleepWrap.appendChild(loadPlaylistBtn);
    controls.appendChild(sleepWrap);

    var playlistsPanel = h('div', 'music-playlists');
    playlistsPanel.hidden = true;

    var queueWrap = h('div', 'music-queue');
    queueWrap.setAttribute('aria-label', 'Up next queue');

    var list = h('div', 'music-list');
    list.setAttribute('role', 'list');
    list.setAttribute('aria-label', 'Playlist');
    var trackRows = TRACKS.map(function (t, i) {
      var row = h('div', 'music-track');
      var playRow = btn('btn btn-ghost music-track-play', 'Play ' + t.title, 'play');
      var main = h('span', 'music-track-main');
      main.appendChild(h('span', 'music-track-title', t.title));
      main.appendChild(h('div', 'music-track-sub',
        t.mood + ' · ' + t.bpm + ' BPM'));
      playRow.appendChild(main);
      playRow.appendChild(h('span', null, fmtClock(trackDuration(t))));
      playRow.addEventListener('click', function () {
        if (i !== trackIdx) pushHistory(trackIdx);
        selectTrack(i, true, playing);
      });
      var queueBtn = btn('btn btn-icon', 'Queue ' + t.title + ' to play next', 'plus');
      queueBtn.addEventListener('click', function () {
        queue.push(i);
        renderQueue();
      });
      row.appendChild(playRow);
      row.appendChild(queueBtn);
      list.appendChild(row);
      return row;
    });

    body.appendChild(vizWrap);
    body.appendChild(now);
    body.appendChild(progWrap);
    body.appendChild(controls);
    body.appendChild(playlistsPanel);
    body.appendChild(queueWrap);
    body.appendChild(list);
    root.appendChild(body);

    /* ---- playback state ---- */
    var trackIdx = 0;
    var playing = false;
    var step = 0;              /* next 16th-note step to schedule */
    var nextTime = 0;          /* audio-clock time of `step` */
    var schedTimer = null;
    var progTimer = null;
    var rafId = null;
    var closed = false;
    var analyser = null, analyserData = null;
    var queue = [];            /* track indexes, played before repeat/shuffle */
    var repeatMode = 'off';    /* off | all | one */
    var shuffle = false;
    var history = [];          /* previous track indexes, for Previous */
    var anchorStep = 0;        /* step that sounds at anchorTime (audio clock) */
    var anchorTime = 0;
    var pausedPosSec = 0;      /* exact position while paused/stopped */
    var sleepMode = 'off';     /* off | track | minutes as a number string */
    var sleepDeadline = 0;     /* performance.now() deadline for minute modes */
    var sleepTimer = null;
    var fadeFactor = 1;        /* crossfade-ish gain ramp multiplier */
    var fadeTimer = null;
    function pushHistory(i) {
      history.push(i);
      if (history.length > 50) history.shift();
    }
    function renderQueue() {
      queueWrap.innerHTML = '';
      queueWrap.appendChild(h('span', null, 'Up next:'));
      if (!queue.length) {
        queueWrap.appendChild(h('span', null,
          'empty — tap + on a track to queue it'));
      }
      queue.forEach(function (qi, pos) {
        var chip = h('span', 'music-queue-chip');
        chip.appendChild(h('span', null, (pos + 1) + '. ' + TRACKS[qi].title));
        var rm = btn('btn btn-icon',
          'Remove ' + TRACKS[qi].title + ' from queue', 'x');
        rm.addEventListener('click', function () {
          queue.splice(pos, 1);
          renderQueue();
        });
        chip.appendChild(rm);
        queueWrap.appendChild(chip);
      });
      var clear = btn('btn btn-ghost', 'Clear queue', null, 'Clear');
      clear.addEventListener('click', function () { queue = []; renderQueue(); });
      queueWrap.appendChild(clear);
    }
    function track() { return TRACKS[trackIdx]; }
    function stepDur() { return 60 / track().bpm / 4; }
    function totalSteps() { return track().bars * 16; }
    function audioNow(audio) {
      try {
        if (typeof audio.now === 'function') return audio.now();
        if (audio.ctx) return audio.ctx.currentTime;
        if (audio.context) return audio.context.currentTime;
      } catch (e) {}
      return performance.now() / 1000;
    }
    function positionSec() {
      var audio = audioOf(ctx);
      if (!playing || !audio) return pausedPosSec;
      var pos = anchorStep * stepDur() + (audioNow(audio) - anchorTime);
      return Math.max(0, Math.min(trackDuration(track()), pos));
    }
    function cutScheduled() {
      /* Silence notes already scheduled ahead so pause/seek/track-change
         land exactly where the UI says, with no ring-out overlap. */
      var audio = audioOf(ctx);
      try { if (audio && typeof audio.stopAll === 'function') audio.stopAll(); } catch (e) {}
    }

    function scheduleStep(audio, s, t) {
      var tr = track();
      var bar = Math.floor(s / 16);
      var inBar = s % 16;
      var chord = tr.chords[bar % tr.chords.length];
      var chordRoot = chord[0];
      var intervals = CHORD_INTERVALS[chord[1]] || CHORD_INTERVALS.maj;
      var barDur = stepDur() * 16;
      try {
        if (inBar === 0) {
          intervals.forEach(function (iv) {
            audio.note({ midi: chordRoot + 12 + iv, time: t, dur: barDur * 0.98,
              type: tr.wave === 'sawtooth' || tr.wave === 'square' ? 'triangle' : tr.wave,
              gain: tr.padGain, cutoff: tr.cutoff });
          });
        }
        if (tr.bassSteps.indexOf(inBar) >= 0) {
          audio.note({ midi: chordRoot, time: t, dur: stepDur() * 1.9,
            type: 'sine', gain: 0.17, cutoff: 700 });
        }
        var deg = tr.melody[inBar];
        if (deg >= 0) {
          var midi;
          if (tr.arp) {
            /* Arpeggiate the bar's chord tones, climbing each repeat. */
            var tone = intervals[deg % intervals.length];
            midi = chordRoot + 24 + tone + 12 * Math.floor(deg / intervals.length);
          } else {
            midi = tr.root + tr.scale[deg % tr.scale.length] +
              12 * Math.floor(deg / tr.scale.length);
            /* Gentle variation: lift the melody an octave every 4th cycle. */
            if (Math.floor(bar / tr.chords.length) % 4 === 3) midi += 12;
          }
          audio.note({ midi: midi, time: t, dur: stepDur() * tr.noteLen,
            type: tr.wave, gain: tr.melGain, cutoff: tr.cutoff });
        }
        var drums = DRUM_PATTERNS[tr.drums] || DRUM_PATTERNS.none;
        if (drums.kick.indexOf(inBar) >= 0) audio.drum('kick', t, 0.5);
        if (drums.snare.indexOf(inBar) >= 0) audio.drum('snare', t, 0.32);
        if (drums.clap.indexOf(inBar) >= 0) audio.drum('clap', t, 0.25);
        if (drums.hat.indexOf(inBar) >= 0) {
          audio.drum('hat', t, inBar % 4 === 2 ? 0.2 : 0.11);
        }
      } catch (e) { /* one bad note must not kill the scheduler */ }
    }
    function scheduler() {
      var audio = audioOf(ctx);
      if (!audio || closed) return;
      var horizon = audioNow(audio) + 0.18;
      while (nextTime < horizon && step < totalSteps()) {
        scheduleStep(audio, step, nextTime);
        step++;
        nextTime += stepDur();
      }
    }
    function updatePlayBtn() {
      playBtn.innerHTML = icon(playing ? 'pause' : 'play', 18);
      playBtn.appendChild(h('span', null, playing ? 'Pause' : 'Play'));
      playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
      if (!playBtn.textContent) playBtn.textContent = playing ? 'Pause' : 'Play';
    }
    function renderNow() {
      var tr = track();
      nowTitle.textContent = tr.title;
      nowMood.textContent = tr.mood + ' · ' + tr.bpm + ' BPM · generative, composed live';
      timeTotal.textContent = fmtClock(trackDuration(tr));
      trackRows.forEach(function (row, i) {
        row.setAttribute('aria-current', i === trackIdx ? 'true' : 'false');
      });
      if (ctx.win && ctx.win.setTitle) {
        ctx.win.setTitle('Music — ' + tr.title);
      }
      updateProgress();
    }
    function updateProgress() {
      var pos = positionSec();
      var dur = trackDuration(track());
      timeNow.textContent = fmtClock(pos);
      if (document.activeElement !== progress) {
        progress.value = String(Math.round(pos / dur * 1000));
      }
    }
    function startTimers() {
      stopTimers();
      schedTimer = setInterval(scheduler, 60);
      progTimer = setInterval(function () {
        updateProgress();
        if (playing && step >= totalSteps() &&
            positionSec() >= trackDuration(track()) - 0.02) {
          advance(true);
        }
      }, 100);
      drawViz();
    }
    function stopTimers() {
      if (schedTimer) { clearInterval(schedTimer); schedTimer = null; }
      if (progTimer) { clearInterval(progTimer); progTimer = null; }
      if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    }
    function play() {
      var audio = audioOf(ctx);
      if (!audio || typeof audio.note !== 'function') {
        notify(ctx, 'Music', 'Audio is not available in this browser.');
        return;
      }
      try { if (typeof audio.ensure === 'function') audio.ensure(); } catch (e) {}
      try {
        var actx = audio.ctx || audio.context;
        if (actx && actx.state === 'suspended' && actx.resume) actx.resume();
      } catch (e) {}
      applyVolume();
      if (step >= totalSteps()) { step = 0; pausedPosSec = 0; }
      nextTime = audioNow(audio) + 0.07;
      anchorStep = step;
      anchorTime = nextTime;
      playing = true;
      updatePlayBtn();
      fadeIn();
      scheduler();
      startTimers();
    }
    function pause() {
      if (playing) {
        pausedPosSec = positionSec();
        /* Resume at the next unsounded step: no replay, no skipped bar. */
        step = Math.min(totalSteps(),
          Math.ceil(pausedPosSec / stepDur() - 0.001));
        cutScheduled();
      }
      playing = false;
      stopFade(true);
      stopTimers();
      updatePlayBtn();
      updateProgress();
      drawVizFrame(0);
    }
    function selectTrack(i, autoplay, crossfade) {
      var wasPlaying = playing;
      trackIdx = ((i % TRACKS.length) + TRACKS.length) % TRACKS.length;
      step = 0;
      pausedPosSec = 0;
      anchorStep = 0;
      /* Crossfade: let the old track's scheduled tails ring under the
         new track's gain ramp instead of cutting them dead. */
      if (!(crossfade && wasPlaying && autoplay)) cutScheduled();
      renderNow();
      if (autoplay) play();
      else {
        playing = false;
        stopFade(true);
        stopTimers();
        updatePlayBtn();
        updateProgress();
        drawVizFrame(0);
      }
    }
    /* Next-track policy, shared by the Next button and natural track end:
       queue first, then repeat-one (auto only), then shuffle, then
       sequential. Repeat-off stops after the last track on auto-advance;
       a manual Next still wraps. */
    function advance(auto) {
      var wasPlaying = playing;
      if (auto && sleepMode === 'track') {
        clearSleep();
        pause();
        step = 0;
        pausedPosSec = 0;
        updateProgress();
        notify(ctx, 'Sleep timer', 'Music stopped at the end of the track.');
        return;
      }
      if (queue.length) {
        var qi = queue.shift();
        renderQueue();
        pushHistory(trackIdx);
        selectTrack(qi, wasPlaying || auto, wasPlaying);
        return;
      }
      if (auto && repeatMode === 'one') {
        selectTrack(trackIdx, true, true);
        return;
      }
      if (auto && repeatMode === 'off' && !shuffle &&
          trackIdx === TRACKS.length - 1) {
        pause();
        step = 0;
        pausedPosSec = 0;
        updateProgress();
        notify(ctx, 'Music', 'Playlist finished. Turn on Repeat to keep going.');
        return;
      }
      var nextIdx;
      if (shuffle && TRACKS.length > 1) {
        do { nextIdx = Math.floor(Math.random() * TRACKS.length); }
        while (nextIdx === trackIdx);
      } else {
        nextIdx = trackIdx + 1;
      }
      pushHistory(trackIdx);
      selectTrack(nextIdx, wasPlaying || auto, wasPlaying);
    }
    function baseVolume() {
      return Math.max(0, Math.min(1, (parseInt(volInput.value, 10) || 0) / 100));
    }
    function applyVolume() {
      var audio = audioOf(ctx);
      try {
        if (audio && typeof audio.setVolume === 'function') {
          audio.setVolume(baseVolume() * fadeFactor);
        }
      } catch (e) {}
    }
    function stopFade(restore) {
      if (fadeTimer) { clearInterval(fadeTimer); fadeTimer = null; }
      if (restore) { fadeFactor = 1; applyVolume(); }
    }
    /* Ramp the master gain from `from` to `to`; onDone fires at the end.
       The factor always returns to 1 afterwards so the shared volume
       the owner set is never left altered. */
    function rampGain(from, to, ms, onDone) {
      stopFade(false);
      fadeFactor = from;
      applyVolume();
      var started = performance.now();
      fadeTimer = setInterval(function () {
        var t = Math.min(1, (performance.now() - started) / ms);
        fadeFactor = from + (to - from) * t;
        applyVolume();
        if (t >= 1) {
          stopFade(false);
          fadeFactor = to;
          applyVolume();
          if (onDone) onDone();
        }
      }, 40);
    }
    function fadeIn() { rampGain(0.15, 1, 650, null); }

    function updateSleepStatus() {
      if (sleepMode === 'off') { sleepStatus.textContent = ''; return; }
      if (sleepMode === 'track') {
        sleepStatus.textContent = 'Stops at end of this track';
        return;
      }
      var left = Math.max(0, Math.ceil((sleepDeadline - performance.now()) / 1000));
      sleepStatus.textContent = 'Sleep in ' + fmtClock(left);
    }
    function clearSleep() {
      sleepMode = 'off';
      sleepDeadline = 0;
      if (sleepTimer) { clearInterval(sleepTimer); sleepTimer = null; }
      sleepSel.value = 'off';
      updateSleepStatus();
    }
    function fireSleep() {
      clearSleep();
      if (!playing) {
        notify(ctx, 'Sleep timer', 'Time is up — music was already paused.');
        return;
      }
      /* Fade out, then pause; pause() restores the full volume factor. */
      rampGain(fadeFactor, 0.02, 900, function () {
        pause();
        notify(ctx, 'Sleep timer', 'Music paused. Sleep well.');
      });
    }
    sleepSel.addEventListener('change', function () {
      var v = sleepSel.value;
      if (sleepTimer) { clearInterval(sleepTimer); sleepTimer = null; }
      sleepMode = v;
      if (v === 'off' || v === 'track') {
        sleepDeadline = 0;
        updateSleepStatus();
        if (v === 'track') {
          notify(ctx, 'Sleep timer', 'Music will stop at the end of this track.');
        }
        return;
      }
      var mins = parseInt(v, 10);
      if (!mins || mins <= 0) { clearSleep(); return; }
      sleepDeadline = performance.now() + mins * 60000;
      updateSleepStatus();
      notify(ctx, 'Sleep timer', 'Music will pause in ' + mins + ' minutes.');
      sleepTimer = setInterval(function () {
        if (closed) return;
        updateSleepStatus();
        if (performance.now() >= sleepDeadline) fireSleep();
      }, 500);
    });

    playBtn.addEventListener('click', function () { playing ? pause() : play(); });
    stopBtn.addEventListener('click', function () {
      clearSleep();
      pause();
      step = 0;
      pausedPosSec = 0;
      updateProgress();
    });
    nextBtn.addEventListener('click', function () { advance(false); });
    prevBtn.addEventListener('click', function () {
      if (positionSec() > 3) {
        step = 0;
        pausedPosSec = 0;
        cutScheduled();
        if (playing) play(); else updateProgress();
      } else if (history.length) {
        selectTrack(history.pop(), playing, playing);
      } else {
        selectTrack(trackIdx - 1, playing, playing);
      }
    });
    shuffleBtn.addEventListener('click', function () {
      shuffle = !shuffle;
      shuffleBtn.setAttribute('aria-pressed', String(shuffle));
      shuffleBtn.setAttribute('aria-label', shuffle ? 'Shuffle on' : 'Shuffle off');
    });
    repeatBtn.addEventListener('click', function () {
      repeatMode = repeatMode === 'off' ? 'all'
        : repeatMode === 'all' ? 'one' : 'off';
      var label = repeatMode === 'off' ? 'Off'
        : repeatMode === 'all' ? 'All' : 'One';
      var lbl = repeatBtn.querySelector('span');
      if (lbl) lbl.textContent = 'Repeat: ' + label;
      repeatBtn.setAttribute('aria-pressed', String(repeatMode !== 'off'));
      repeatBtn.setAttribute('aria-label', 'Repeat ' + label.toLowerCase());
    });
    progress.addEventListener('input', function () {
      var ratio = Math.max(0, Math.min(1,
        (parseInt(progress.value, 10) || 0) / 1000));
      var targetSec = ratio * trackDuration(track());
      step = Math.min(totalSteps(), Math.floor(targetSec / stepDur()));
      pausedPosSec = step * stepDur();
      if (playing) {
        var audio = audioOf(ctx);
        cutScheduled(); /* drop pre-seek notes scheduled ahead */
        if (audio) {
          nextTime = audioNow(audio) + 0.07;
          anchorStep = step;
          anchorTime = nextTime;
          scheduler();
        }
      }
      timeNow.textContent = fmtClock(pausedPosSec);
    });
    volInput.addEventListener('input', function () {
      applyVolume();
      settingSet(ctx, 'volume',
        Math.max(0, Math.min(1, (parseInt(volInput.value, 10) || 0) / 100)));
    });

    /* ---- playlists saved as JSON in the Music folder ----
       Shape: {app, kind:'music-playlist', version:1, name, createdAt,
       tracks:[track titles]}. Loading validates the JSON and every
       title against the real track list; anything else is refused. */
    function playlistFiles() {
      var fs = fsOf(ctx);
      var folder = findFolder(ctx, 'Music');
      if (!fs || !folder) return { folder: folder, files: [] };
      var files = childrenOf(fs, folder.id).filter(function (n) {
        return n && n.type === 'file' && /\.playlist\.json$/i.test(String(n.name || ''));
      });
      files.sort(function (a, b) {
        return (b.modified || b.created || 0) - (a.modified || a.created || 0);
      });
      return { folder: folder, files: files };
    }
    function parsePlaylist(node) {
      var raw = nodeContent(ctx, node);
      if (typeof raw !== 'string' || !raw.trim()) return null;
      var data;
      try { data = JSON.parse(raw); } catch (e) { return null; }
      if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
      if (data.kind !== 'music-playlist' || data.version !== 1) return null;
      if (!Array.isArray(data.tracks) || !data.tracks.length ||
          data.tracks.length > 100) return null;
      var indexes = [];
      for (var i = 0; i < data.tracks.length; i++) {
        var title = data.tracks[i];
        if (typeof title !== 'string') return null;
        var idx = -1;
        TRACKS.forEach(function (t, ti) { if (t.title === title) idx = ti; });
        if (idx < 0) return null;
        indexes.push(idx);
      }
      return {
        name: typeof data.name === 'string' && data.name.trim()
          ? data.name.trim().slice(0, 80)
          : String(node.name || 'Playlist').replace(/\.playlist\.json$/i, ''),
        indexes: indexes
      };
    }
    function renderPlaylists() {
      playlistsPanel.innerHTML = '';
      var found = playlistFiles();
      playlistsPanel.appendChild(h('strong', null,
        'Saved playlists (' + found.files.length + ')'));
      if (!found.folder) {
        playlistsPanel.appendChild(h('p', null, 'Music folder was not found.'));
        return;
      }
      if (!found.files.length) {
        playlistsPanel.appendChild(h('p', null,
          'No saved playlists yet. Queue some tracks (or leave the queue ' +
          'empty for the full list), then tap Save playlist.'));
        return;
      }
      found.files.forEach(function (f) {
        var parsed = parsePlaylist(f);
        var row = h('div', 'list-row music-playlist-row');
        if (parsed) {
          var open = btn('btn btn-ghost music-playlist-open',
            'Load playlist ' + parsed.name, 'play',
            parsed.name + ' · ' + parsed.indexes.length +
            ' track' + (parsed.indexes.length === 1 ? '' : 's'));
          open.addEventListener('click', function () {
            queue = parsed.indexes.slice(1);
            renderQueue();
            pushHistory(trackIdx);
            selectTrack(parsed.indexes[0], true, playing);
            notify(ctx, 'Playlist loaded',
              parsed.name + ' — ' + parsed.indexes.length + ' tracks queued in order.');
          });
          row.appendChild(open);
        } else {
          row.appendChild(h('span', 'music-playlist-open',
            f.name + ' — not a valid playlist file'));
        }
        var del = btn('btn btn-icon', 'Delete playlist ' + f.name, 'trash');
        del.setAttribute('data-destructive', '1');
        del.addEventListener('click', function () {
          confirmDlg({
            title: 'Delete playlist?',
            body: '“' + f.name + '” will be removed from the Music folder.',
            danger: true, okLabel: 'Delete playlist'
          }).then(function (ok) {
            if (!ok) return;
            var fs2 = fsOf(ctx);
            var res = null;
            try { res = fs2 && fs2.remove(f.id); } catch (e) { res = { ok: false }; }
            if (res && res.ok === false) {
              notify(ctx, 'Delete failed', res.error || 'Could not delete that playlist.');
              return;
            }
            notify(ctx, 'Playlist deleted', f.name);
            renderPlaylists();
          });
        });
        row.appendChild(del);
        playlistsPanel.appendChild(row);
      });
    }
    savePlaylistBtn.addEventListener('click', function () {
      var indexes = queue.length ? queue.slice()
        : TRACKS.map(function (t, i) { return i; });
      var source = queue.length
        ? 'the ' + indexes.length + ' queued track' + (indexes.length === 1 ? '' : 's')
        : 'the full track list';
      promptDlg({
        title: 'Save playlist',
        label: 'Playlist name (saves ' + source + ' to the Music folder)',
        value: 'My playlist'
      }).then(function (name) {
        if (name == null) return;
        name = String(name).trim().replace(/[\\/]/g, '-').slice(0, 80);
        if (!name) name = 'My playlist';
        var fs = fsOf(ctx);
        var folder = findFolder(ctx, 'Music');
        if (!fs || !folder) {
          notify(ctx, 'Save failed', 'Music folder was not found.');
          return;
        }
        var fileName = name.replace(/\.playlist\.json$/i, '') + '.playlist.json';
        var payload = JSON.stringify({
          app: 'SolsticeOS', kind: 'music-playlist', version: 1,
          name: name, createdAt: new Date().toISOString(),
          tracks: indexes.map(function (i) { return TRACKS[i].title; })
        }, null, 2);
        /* Validate our own JSON before it touches the file system. */
        var check = null;
        try { check = JSON.parse(payload); } catch (e) { check = null; }
        if (!check || !Array.isArray(check.tracks) ||
            check.tracks.length !== indexes.length) {
          notify(ctx, 'Save failed', 'The playlist data did not validate.');
          return;
        }
        var existing = childrenOf(fs, folder.id).filter(function (n) {
          return n && n.type === 'file' &&
            String(n.name).toLowerCase() === fileName.toLowerCase();
        })[0];
        var res = null;
        try {
          res = existing && typeof fs.write === 'function'
            ? fs.write(existing.id, payload)
            : fs.createFile(folder.id, fileName, payload, 'application/json');
        } catch (e) { res = { ok: false, error: String(e && e.message || e) }; }
        if (res && res.ok === false) {
          notify(ctx, 'Save failed', res.error || 'Storage may be full.');
          return;
        }
        notify(ctx, 'Playlist saved',
          fileName + ' in Music · ' + indexes.length + ' tracks' +
          (existing ? ' (updated)' : ''));
        if (!playlistsPanel.hidden) renderPlaylists();
      });
    });
    loadPlaylistBtn.addEventListener('click', function () {
      playlistsPanel.hidden = !playlistsPanel.hidden;
      loadPlaylistBtn.setAttribute('aria-expanded', String(!playlistsPanel.hidden));
      if (!playlistsPanel.hidden) renderPlaylists();
    });

    /* ---- visualizer: real analyser tap if audio exposes ctx/master,
            otherwise bars driven by the playing pattern ---- */
    function ensureAnalyser() {
      if (analyser) return analyser;
      var audio = audioOf(ctx);
      if (!audio) return null;
      try {
        var actx = audio.ctx || audio.context;
        if (actx && audio.master && typeof actx.createAnalyser === 'function') {
          analyser = actx.createAnalyser();
          analyser.fftSize = 128;
          audio.master.connect(analyser);
          analyserData = new Uint8Array(analyser.frequencyBinCount);
        }
      } catch (e) { analyser = null; }
      return analyser;
    }
    function drawVizFrame(ts) {
      var w = viz.clientWidth || 600;
      var hh = viz.clientHeight || 110;
      var dpr = Math.min(1.5, window.devicePixelRatio || 1);
      if (viz.width !== Math.round(w * dpr)) {
        viz.width = Math.round(w * dpr);
        viz.height = Math.round(hh * dpr);
      }
      var g = viz.getContext('2d');
      if (!g) return;
      g.clearRect(0, 0, viz.width, viz.height);
      var accent = '#ffb454';
      try {
        accent = getComputedStyle(document.documentElement)
          .getPropertyValue('--accent').trim() || accent;
      } catch (e) {}
      g.fillStyle = accent;
      var bars = 36;
      var bw = viz.width / bars;
      var an = playing ? ensureAnalyser() : null;
      if (an && analyserData) an.getByteFrequencyData(analyserData);
      var tr = track();
      var curStep = Math.floor(positionSec() / stepDur()) % 16;
      for (var i = 0; i < bars; i++) {
        var v;
        if (an && analyserData) {
          v = analyserData[Math.floor(i / bars * analyserData.length * 0.8)] / 255;
        } else if (playing) {
          var deg = tr.melody[(curStep + i) % 16];
          v = 0.18 + 0.5 * Math.abs(Math.sin(ts / 420 + i * 0.55)) *
            (deg >= 0 ? 1 : 0.45);
        } else {
          v = 0.06 + 0.03 * Math.sin(i * 0.7);
        }
        var bh = Math.max(3, v * viz.height * 0.92);
        g.globalAlpha = 0.45 + 0.55 * v;
        g.fillRect(i * bw + bw * 0.18, viz.height - bh, bw * 0.64, bh);
      }
      g.globalAlpha = 1;
    }
    function drawViz() {
      if (rafId) cancelAnimationFrame(rafId);
      var loop = function (ts) {
        if (closed || !playing) { rafId = null; return; }
        drawVizFrame(ts || 0);
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
    }

    renderQueue();
    renderNow();
    updatePlayBtn();
    /* One static frame once laid out (canvas has no size before mount). */
    requestAnimationFrame(function () { if (!closed) drawVizFrame(0); });

    return {
      el: root,
      onArgs: function (args) {
        if (args && typeof args.track === 'number') selectTrack(args.track, false);
      },
      onClose: function () {
        closed = true;
        playing = false;
        clearSleep();
        stopFade(true); /* never leave the shared volume ramped down */
        stopTimers();
        if (analyser) { try { analyser.disconnect(); } catch (e) {} analyser = null; }
        var audio = audioOf(ctx);
        try { if (audio && typeof audio.stopAll === 'function') audio.stopAll(); } catch (e) {}
      }
    };
  }

  /* ---------------- registration (declarative only) ---------------- */
  Sol.registerApp({
    id: 'browser', title: 'Browser', icon: 'globe', category: 'Explore',
    keywords: 'web internet search bookmarks history url',
    width: 980, height: 640, singleton: true, fill: true,
    create: createBrowser
  });
  Sol.registerApp({
    id: 'paint', title: 'Paint', icon: 'paint', category: 'Create',
    keywords: 'draw sketch brush spray symmetry mirror canvas image edit',
    width: 920, height: 620, singleton: true, fill: true,
    create: createPaint
  });
  Sol.registerApp({
    id: 'photos', title: 'Photos', icon: 'image', category: 'Media',
    keywords: 'gallery pictures images viewer sort favorites slideshow',
    width: 900, height: 600, singleton: true, fill: true,
    create: createPhotos
  });
  Sol.registerApp({
    id: 'music', title: 'Music', icon: 'music', category: 'Media',
    keywords: 'songs playlist player audio generative sleep timer queue',
    width: 840, height: 580, singleton: true, fill: true,
    create: createMusic
  });
})();
