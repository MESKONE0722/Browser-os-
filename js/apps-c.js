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
      '.browser-url{flex:1;min-width:0;font-size:16px;padding:8px 12px;border-radius:10px;border:1px solid var(--glass-border,rgba(255,255,255,.25));background:rgba(127,140,160,.18);color:inherit}',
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
      '.paint-tool[aria-pressed="true"],.music-track-active{background:var(--accent,#ffb454)!important;color:#1c1305!important}',
      '.paint-palette{display:flex;gap:5px;flex-wrap:wrap;align-items:center}',
      '.paint-swatch{width:26px;height:26px;min-width:26px;border-radius:8px;border:2px solid rgba(127,140,160,.45);padding:0;cursor:pointer}',
      '.paint-swatch[aria-pressed="true"]{border-color:var(--accent,#ffb454);transform:scale(1.12)}',
      '.paint-colorinput{width:38px;height:30px;padding:0;border:1px solid var(--glass-border,rgba(255,255,255,.3));border-radius:8px;background:transparent;cursor:pointer}',
      '.paint-sizewrap{display:flex;align-items:center;gap:6px;font-size:13px}',
      '.paint-canvaswrap{flex:1;min-height:0;overflow:auto;display:flex;align-items:center;justify-content:center;padding:12px}',
      '.paint-canvas{max-width:100%;height:auto;background:#fff;border-radius:10px;box-shadow:0 10px 34px rgba(0,0,0,.3);touch-action:none;cursor:crosshair}',
      '.paint-picker{max-height:34%;overflow:auto;padding:4px 10px 10px;display:flex;gap:10px;flex-wrap:wrap}',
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
      '.music-viz{width:100%;height:110px;display:block;border-radius:12px;background:rgba(10,16,28,.35)}',
      '.music-now-title{font-size:20px;font-weight:650}',
      '.music-now-mood{font-size:13px;opacity:.85}',
      '.music-progresswrap{display:flex;align-items:center;gap:10px;padding:8px 14px;font-size:12px}',
      '.music-progress{flex:1;accent-color:var(--accent,#ffb454)}',
      '.music-controls{display:flex;align-items:center;justify-content:center;gap:10px;padding:6px 10px 12px;flex-wrap:wrap}',
      '.music-volwrap{display:flex;align-items:center;gap:6px;font-size:13px}',
      '.music-list{display:flex;flex-direction:column;gap:4px;padding:0 10px 14px}',
      '.music-track{display:flex;align-items:center;gap:10px;text-align:left;width:100%}',
      '.music-track-main{flex:1;min-width:0}.music-track-title{font-weight:600}',
      '.music-track-sub{font-size:12px;opacity:.8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.browser-root input[type="range"],.paint-root input[type="range"],.photos-root input[type="range"],.music-root input[type="range"]{accent-color:var(--accent,#ffb454)}'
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
  function startPageHtml() {
    var cards = QUICK_LINKS.map(function (l) {
      return '<a class="card" href="' + esc(l.url) + '"><strong>' + esc(l.title) +
        '</strong><span>' + esc(hostOf(l.url)) + '</span></a>';
    }).join('');
    return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>Solstice Start</title><style>' +
      'body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;' +
      'background:linear-gradient(180deg,#1b2a4a,#3a5a86 55%,#e8a56b);color:#fff;min-height:100vh}' +
      'main{max-width:760px;margin:0 auto;padding:48px 20px}' +
      'h1{font-family:Georgia,serif;font-weight:500;font-size:40px;margin:0 0 6px}' +
      'p{opacity:.88;line-height:1.5}form{display:flex;gap:8px;margin:22px 0}' +
      'input{flex:1;font-size:16px;padding:12px 14px;border-radius:12px;border:0}' +
      'button{font-size:16px;padding:12px 18px;border-radius:12px;border:0;background:#ffb454;color:#1c1305;cursor:pointer}' +
      '.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}' +
      '.card{display:flex;flex-direction:column;gap:4px;padding:16px;border-radius:14px;' +
      'background:rgba(255,255,255,.14);color:#fff;text-decoration:none}' +
      '.card span{opacity:.75;font-size:13px}.note{font-size:13px;opacity:.75;margin-top:22px}' +
      '</style></head><body><main><h1>Solstice Start</h1>' +
      '<p>One sky, open web. Type an address or search above, or start here:</p>' +
      '<form action="https://html.duckduckgo.com/html/" method="get">' +
      '<input name="q" type="search" placeholder="Search DuckDuckGo" aria-label="Search DuckDuckGo">' +
      '<button type="submit">Search</button></form>' +
      '<div class="grid">' + cards + '</div>' +
      '<p class="note">Some sites refuse to be framed and will stay blank here — ' +
      'use “Open externally” in the browser bar for those.</p>' +
      '</main></body></html>';
  }

  function createBrowser(ctx) {
    ensureStyle();
    var root = h('div', 'browser-root');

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
    var extBtn = btn('btn', 'Open externally', null, 'Open externally');
    toolbar.appendChild(backBtn); toolbar.appendChild(fwdBtn);
    toolbar.appendChild(reloadBtn); toolbar.appendChild(homeBtn);
    toolbar.appendChild(form);
    toolbar.appendChild(starBtn); toolbar.appendChild(marksBtn);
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

    var frameWrap = h('div', 'browser-framewrap');
    var iframe = h('iframe', 'browser-frame');
    iframe.title = 'Web page';
    /* No allow-same-origin: framed pages get an opaque origin and cannot
       reach SolsticeOS storage/DOM. Some sites break or refuse framing. */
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
    frameWrap.appendChild(iframe);
    frameWrap.appendChild(banner);

    var statusBar = h('div', 'browser-status');
    var statusText = h('span', 'browser-status-text', 'Solstice start page');
    statusText.setAttribute('aria-live', 'polite');
    statusBar.appendChild(statusText);

    root.appendChild(toolbar);
    root.appendChild(quick);
    root.appendChild(marksPanel);
    root.appendChild(frameWrap);
    root.appendChild(statusBar);

    var stack = ['sol://home'];
    var idx = 0;
    var current = 'sol://home';
    var loadTimer = null;
    var closed = false;

    function bookmarks() {
      var list = settingGet(ctx, 'browser.bookmarks', []);
      return Array.isArray(list) ? list.filter(function (b) {
        return b && typeof b.url === 'string';
      }) : [];
    }
    function saveBookmarks(list) { settingSet(ctx, 'browser.bookmarks', list); }

    function renderBookmarks() {
      marksPanel.innerHTML = '';
      var list = bookmarks();
      if (!list.length) {
        marksPanel.appendChild(h('p', null,
          'No bookmarks yet. Visit a page and tap the star to save it here.'));
        return;
      }
      list.forEach(function (b, i) {
        var row = h('div', 'list-row browser-bookmark-row');
        var open = btn('btn btn-ghost browser-bookmark-open',
          'Open bookmark ' + (b.title || b.url), 'star',
          (b.title || hostOf(b.url)) + ' — ' + b.url);
        open.addEventListener('click', function () { navigate(b.url); });
        var del = btn('btn btn-icon', 'Delete bookmark ' + (b.title || b.url), 'trash');
        del.setAttribute('data-destructive', '1');
        del.addEventListener('click', function () {
          var next = bookmarks();
          next.splice(i, 1);
          saveBookmarks(next);
          renderBookmarks();
          notify(ctx, 'Bookmark deleted', b.title || b.url);
        });
        row.appendChild(open); row.appendChild(del);
        marksPanel.appendChild(row);
      });
    }

    function updateNav() {
      backBtn.disabled = idx <= 0;
      fwdBtn.disabled = idx >= stack.length - 1;
      extBtn.disabled = current === 'sol://home';
      starBtn.disabled = current === 'sol://home';
    }
    function clearLoadTimer() {
      if (loadTimer) { clearTimeout(loadTimer); loadTimer = null; }
    }
    function show(url) {
      current = url;
      banner.hidden = true;
      clearLoadTimer();
      if (url === 'sol://home') {
        urlInput.value = '';
        iframe.removeAttribute('src');
        iframe.srcdoc = startPageHtml();
        statusText.textContent = 'Solstice start page';
      } else {
        urlInput.value = url;
        iframe.removeAttribute('srcdoc');
        iframe.src = url;
        statusText.textContent = 'Loading ' + hostOf(url) + ' …';
        loadTimer = setTimeout(function () {
          if (closed || current !== url) return;
          banner.hidden = false;
          statusText.textContent = hostOf(url) +
            ' has not loaded — it may block embedding. Try Open externally.';
        }, 9000);
      }
      updateNav();
    }
    function navigate(rawUrl) {
      var url = normalizeUrl(rawUrl);
      stack = stack.slice(0, idx + 1);
      stack.push(url);
      idx = stack.length - 1;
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
    bannerDismiss.addEventListener('click', function () { banner.hidden = true; });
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
      marksBtn.setAttribute('aria-expanded', String(!marksPanel.hidden));
      if (!marksPanel.hidden) renderBookmarks();
    });

    renderBookmarks();
    if (ctx.args && ctx.args.url) navigate(ctx.args.url);
    else show('sol://home');

    return {
      el: root,
      onArgs: function (args) { if (args && args.url) navigate(args.url); },
      onClose: function () {
        closed = true;
        clearLoadTimer();
        try { iframe.removeAttribute('src'); iframe.removeAttribute('srcdoc'); } catch (e) {}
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
    { id: 'eraser', label: 'Eraser' }, { id: 'line', label: 'Line' },
    { id: 'rect', label: 'Rectangle' }, { id: 'ellipse', label: 'Ellipse' },
    { id: 'fill', label: 'Fill' }
  ];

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
    canvas.width = PAINT_W; canvas.height = PAINT_H;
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
    g.fillRect(0, 0, PAINT_W, PAINT_H);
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
      updateStatus();
    }
    function updateStatus() {
      var label = PAINT_TOOLS.filter(function (t) { return t.id === tool; })[0].label;
      status.textContent = currentName + ' · ' + label + ' · ' + color +
        ' · size ' + size + (dirty ? ' · unsaved changes' : '');
      undoBtn.disabled = !undoStack.length;
      redoBtn.disabled = !redoStack.length;
    }
    function snapshot() {
      var c = document.createElement('canvas');
      c.width = PAINT_W; c.height = PAINT_H;
      c.getContext('2d').drawImage(canvas, 0, 0);
      return c;
    }
    function pushUndo() {
      undoStack.push(snapshot());
      if (undoStack.length > 30) undoStack.shift();
      redoStack = [];
    }
    function restore(snap) {
      g.save();
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      g.drawImage(snap, 0, 0);
      g.restore();
    }
    undoBtn.addEventListener('click', function () {
      if (!undoStack.length) return;
      redoStack.push(snapshot());
      restore(undoStack.pop());
      dirty = true; updateStatus();
    });
    redoBtn.addEventListener('click', function () {
      if (!redoStack.length) return;
      undoStack.push(snapshot());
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
        x: (ev.clientX - r.left) * PAINT_W / Math.max(1, r.width),
        y: (ev.clientY - r.top) * PAINT_H / Math.max(1, r.height)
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
    function drawSegment(a, b) {
      g.strokeStyle = strokeStyle();
      g.lineWidth = lineWidth();
      g.beginPath();
      g.moveTo(a.x, a.y);
      g.lineTo(b.x, b.y);
      g.stroke();
      g.globalAlpha = 1;
    }
    function drawShape(a, b) {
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
      g.stroke();
      g.globalAlpha = 1;
    }
    /* Scanline flood fill with tolerance, so anti-aliased edges fill too. */
    function floodFill(px, py) {
      var x = Math.floor(px), y = Math.floor(py);
      if (x < 0 || y < 0 || x >= PAINT_W || y >= PAINT_H) return;
      var img = g.getImageData(0, 0, PAINT_W, PAINT_H);
      var d = img.data;
      var ti = (y * PAINT_W + x) * 4;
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
      var seen = new Uint8Array(PAINT_W * PAINT_H);
      while (stack.length) {
        var pt = stack.pop();
        var cx = pt[0], cy = pt[1];
        var rowBase = cy * PAINT_W;
        if (seen[rowBase + cx]) continue;
        var lx = cx;
        while (lx > 0 && !seen[rowBase + lx - 1] && matches((rowBase + lx - 1) * 4)) lx--;
        var rx = cx;
        while (rx < PAINT_W - 1 && !seen[rowBase + rx + 1] && matches((rowBase + rx + 1) * 4)) rx++;
        for (var i = lx; i <= rx; i++) {
          seen[rowBase + i] = 1;
          var di = (rowBase + i) * 4;
          d[di] = fill[0]; d[di + 1] = fill[1]; d[di + 2] = fill[2]; d[di + 3] = 255;
          if (cy > 0 && !seen[rowBase - PAINT_W + i] && matches((rowBase - PAINT_W + i) * 4)) {
            stack.push([i, cy - 1]);
          }
          if (cy < PAINT_H - 1 && !seen[rowBase + PAINT_W + i] &&
              matches((rowBase + PAINT_W + i) * 4)) {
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
      pushUndo();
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
      } else {
        drawSegment(lastPt, p);
      }
      lastPt = p;
    });
    function endStroke(ev) {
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
        g.fillRect(0, 0, PAINT_W, PAINT_H);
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
        g.fillRect(0, 0, PAINT_W, PAINT_H);
        var scale = Math.min(PAINT_W / img.width, PAINT_H / img.height, 1);
        var w = img.width * scale, hh = img.height * scale;
        g.drawImage(img, (PAINT_W - w) / 2, (PAINT_H - hh) / 2, w, hh);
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

    updateStatus();
    if (ctx.args && ctx.args.fileId) openById(ctx.args.fileId);

    return {
      el: root,
      onArgs: function (args) { if (args && args.fileId) openById(args.fileId); },
      onClose: function () {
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
    var viewerId = null;
    var zoom = 100;
    var closed = false;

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
    var refreshBtn = btn('btn btn-icon', 'Refresh gallery', 'refresh');
    var countLabel = h('span', null, '');
    toolbar.appendChild(backBtn); toolbar.appendChild(prevBtn);
    toolbar.appendChild(nextBtn); toolbar.appendChild(zoomWrap);
    toolbar.appendChild(paintBtn); toolbar.appendChild(downloadBtn);
    toolbar.appendChild(deleteBtn); toolbar.appendChild(refreshBtn);
    toolbar.appendChild(countLabel);

    var body = h('div');
    body.style.display = 'flex';
    body.style.flexDirection = 'column';
    body.style.flex = '1';
    body.style.minHeight = '0';
    var info = h('div', 'photos-info');
    info.setAttribute('aria-live', 'polite');

    root.appendChild(toolbar);
    root.appendChild(body);
    root.appendChild(info);

    function currentIndex() {
      for (var i = 0; i < files.length; i++) if (files[i].id === viewerId) return i;
      return -1;
    }
    function reload(keepViewer) {
      files = pictureFiles(ctx).files;
      if (keepViewer && viewerId && currentIndex() < 0) viewerId = null;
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
      countLabel.textContent = files.length
        ? (inViewer ? (idx + 1) + ' of ' + files.length : files.length + ' photo' + (files.length === 1 ? '' : 's'))
        : '';
      body.innerHTML = '';

      if (!files.length) {
        var empty = h('div', 'photos-empty');
        empty.appendChild(h('h3', null, 'No photos yet'));
        empty.appendChild(h('p', null,
          'Pictures is empty. Paint something and save it — it will show up here.'));
        var goPaint = btn('btn btn-primary', 'Open Paint', 'paint', 'Open Paint');
        goPaint.addEventListener('click', function () {
          if (ctx.openApp) ctx.openApp('paint');
        });
        empty.appendChild(goPaint);
        body.appendChild(empty);
        info.textContent = '';
        return;
      }

      if (!inViewer) {
        var grid = h('div', 'photos-grid');
        files.forEach(function (f) {
          var card = btn('card photos-card', 'View ' + f.name);
          card.textContent = '';
          var img = h('img');
          img.alt = f.name;
          img.loading = 'lazy';
          img.src = nodeContent(ctx, f) || '';
          card.appendChild(img);
          card.appendChild(h('span', 'photos-card-name', f.name));
          card.appendChild(h('span', 'photos-card-meta',
            fmtBytes(dataUrlBytes(nodeContent(ctx, f))) + ' · ' +
            fmtDate(f.modified || f.created)));
          card.addEventListener('click', function () {
            viewerId = f.id;
            zoom = 100; zoomInput.value = '100'; zoomVal.textContent = '100%';
            render();
          });
          grid.appendChild(card);
        });
        body.appendChild(grid);
        info.textContent = 'Tap a photo to view it.';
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

    function step(delta) {
      var idx = currentIndex();
      if (idx < 0 || !files.length) return;
      idx = (idx + delta + files.length) % files.length;
      viewerId = files[idx].id;
      render();
    }
    backBtn.addEventListener('click', function () {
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
        viewerId = null;
        notify(ctx, 'Photo deleted', f.name);
        reload(false);
      });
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
    controls.appendChild(prevBtn); controls.appendChild(playBtn);
    controls.appendChild(stopBtn); controls.appendChild(nextBtn);
    controls.appendChild(volWrap);

    var list = h('div', 'music-list');
    list.setAttribute('role', 'list');
    list.setAttribute('aria-label', 'Playlist');
    var trackRows = TRACKS.map(function (t, i) {
      var row = btn('btn btn-ghost music-track', 'Play ' + t.title, 'play');
      var main = h('span', 'music-track-main');
      main.appendChild(h('span', 'music-track-title', t.title));
      main.appendChild(h('div', 'music-track-sub',
        t.mood + ' · ' + t.bpm + ' BPM'));
      row.appendChild(main);
      row.appendChild(h('span', null, fmtClock(trackDuration(t))));
      row.addEventListener('click', function () { selectTrack(i, true); });
      list.appendChild(row);
      return row;
    });

    body.appendChild(vizWrap);
    body.appendChild(now);
    body.appendChild(progWrap);
    body.appendChild(controls);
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
      if (!playing || !audio) return step * stepDur();
      var ahead = (nextTime - audioNow(audio)) / stepDur();
      var cur = step - ahead;
      return Math.max(0, Math.min(trackDuration(track()), cur * stepDur()));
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
      var horizon = audioNow(audio) + 0.28;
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
        row.classList.toggle('music-track-active', i === trackIdx);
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
      schedTimer = setInterval(scheduler, 90);
      progTimer = setInterval(function () {
        updateProgress();
        if (playing && positionSec() >= trackDuration(track()) - 0.05 &&
            step >= totalSteps()) {
          selectTrack((trackIdx + 1) % TRACKS.length, true);
        }
      }, 200);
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
      if (step >= totalSteps()) step = 0;
      nextTime = audioNow(audio) + 0.07;
      playing = true;
      updatePlayBtn();
      scheduler();
      startTimers();
    }
    function pause() {
      /* Notes already scheduled (<=0.28s ahead) ring out; no new ones. */
      playing = false;
      stopTimers();
      updatePlayBtn();
      updateProgress();
      drawVizFrame(0);
    }
    function selectTrack(i, autoplay) {
      trackIdx = ((i % TRACKS.length) + TRACKS.length) % TRACKS.length;
      step = 0;
      renderNow();
      if (autoplay) play();
      else { pause(); updateProgress(); }
    }
    function applyVolume() {
      var audio = audioOf(ctx);
      var v = (parseInt(volInput.value, 10) || 0) / 100;
      try { if (audio && typeof audio.setVolume === 'function') audio.setVolume(v); } catch (e) {}
    }

    playBtn.addEventListener('click', function () { playing ? pause() : play(); });
    stopBtn.addEventListener('click', function () {
      pause();
      step = 0;
      updateProgress();
    });
    nextBtn.addEventListener('click', function () {
      selectTrack(trackIdx + 1, playing);
    });
    prevBtn.addEventListener('click', function () {
      if (positionSec() > 3) {
        step = 0;
        if (playing) play(); else updateProgress();
      } else {
        selectTrack(trackIdx - 1, playing);
      }
    });
    progress.addEventListener('input', function () {
      var ratio = (parseInt(progress.value, 10) || 0) / 1000;
      step = Math.floor(ratio * totalSteps());
      if (playing) {
        var audio = audioOf(ctx);
        if (audio) { nextTime = audioNow(audio) + 0.07; scheduler(); }
      }
      timeNow.textContent = fmtClock(ratio * trackDuration(track()));
    });
    volInput.addEventListener('input', applyVolume);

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
    keywords: 'web internet search bookmarks url',
    width: 980, height: 640, singleton: true, fill: true,
    create: createBrowser
  });
  Sol.registerApp({
    id: 'paint', title: 'Paint', icon: 'paint', category: 'Create',
    keywords: 'draw sketch brush canvas image edit',
    width: 920, height: 620, singleton: true, fill: true,
    create: createPaint
  });
  Sol.registerApp({
    id: 'photos', title: 'Photos', icon: 'image', category: 'Media',
    keywords: 'gallery pictures images viewer',
    width: 900, height: 600, singleton: true, fill: true,
    create: createPhotos
  });
  Sol.registerApp({
    id: 'music', title: 'Music', icon: 'music', category: 'Media',
    keywords: 'songs playlist player audio generative',
    width: 840, height: 580, singleton: true, fill: true,
    create: createMusic
  });
})();
