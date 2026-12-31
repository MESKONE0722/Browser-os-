/* SolsticeOS — apps-a.js (Frontend 2)
   Files, Text Editor, Notes, Tasks.
   Contracts: PLAN.md §2 + §8 addendum. Registration is declarative only;
   all DOM work happens inside create(ctx). Single click/tap opens.
   Never window.confirm/prompt/alert — Sol.UI.* with an in-app fallback. */
(function () {
  'use strict';

  /* ---------------------------------------------------------- helpers */

  function esc(s) {
    if (window.Sol && typeof Sol.esc === 'function') return Sol.esc(String(s == null ? '' : s));
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtBytes(n) {
    if (window.Sol && typeof Sol.fmtBytes === 'function') {
      try { return Sol.fmtBytes(n); } catch (e) { /* fall through */ }
    }
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function fmtDate(ts) {
    if (window.Sol && typeof Sol.fmtDate === 'function') {
      try { return Sol.fmtDate(ts); } catch (e) { /* fall through */ }
    }
    if (!ts) return '—';
    var d = new Date(ts);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  var ICON_FALLBACK = {
    folder: '▭', file: '▯', text: '☰', image: '▦', music: '♪', code: '</>',
    sheet: '▦', search: '⌕', plus: '+', trash: '✕', save: '▣', star: '★',
    chevron: '›', 'arrow-left': '‹', 'arrow-right': '›', refresh: '↻',
    home: '⌂', x: '✕', check: '✓', clock: '◷', note: '✎', task: '☑'
  };

  function iconEl(name, size) {
    var span = h('span', 'files-ic editor-ic notes-ic tasks-ic');
    span.setAttribute('aria-hidden', 'true');
    if (window.Sol && typeof Sol.icon === 'function') {
      try {
        var svg = Sol.icon(name, size || 18);
        if (typeof svg === 'string' && svg) { span.innerHTML = svg; return span; }
      } catch (e) { /* fall through */ }
    }
    span.textContent = ICON_FALLBACK[name] || '•';
    return span;
  }

  function btn(label, cls, onClick, ariaLabel) {
    var b = h('button', cls || 'btn');
    b.type = 'button';
    if (label != null) b.textContent = label;
    if (ariaLabel) b.setAttribute('aria-label', ariaLabel);
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  function iconBtn(icon, label, cls, onClick) {
    var b = btn(null, cls || 'btn btn-icon', onClick, label);
    b.title = label;
    b.appendChild(iconEl(icon, 17));
    return b;
  }

  function uid(prefix) {
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  function extOf(name) {
    var m = /\.([^.]+)$/.exec(String(name || ''));
    return m ? m[1].toLowerCase() : '';
  }

  function notify(ctx, title, body) {
    try {
      if (ctx && typeof ctx.notify === 'function') { ctx.notify(title, body || ''); return; }
    } catch (e) { /* fall through */ }
    try {
      if (window.Sol && typeof Sol.notify === 'function') Sol.notify(title, body || '');
    } catch (e) { /* toast is best-effort */ }
  }

  /* Fallback modal used only if Sol.UI is unavailable (contract says Lead
     provides it). Keeps the no-window.confirm rule either way. */
  function fallbackDialog(opts, isPrompt) {
    return new Promise(function (resolve) {
      var overlay = h('div', 'files-dialog-overlay editor-dialog-overlay notes-dialog-overlay tasks-dialog-overlay');
      var card = h('div', 'card files-dialog editor-dialog notes-dialog tasks-dialog');
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-label', opts.title || 'Confirm');
      card.appendChild(h('h3', 'files-dialog-title editor-dialog-title notes-dialog-title tasks-dialog-title', opts.title || ''));
      if (opts.body) card.appendChild(h('p', 'files-dialog-body editor-dialog-body notes-dialog-body tasks-dialog-body', opts.body));
      var input = null;
      if (isPrompt) {
        if (opts.label) card.appendChild(h('label', 'files-dialog-label editor-dialog-label notes-dialog-label tasks-dialog-label', opts.label));
        input = h('input', 'files-input editor-input notes-input tasks-input');
        input.type = 'text';
        input.value = opts.value || '';
        card.appendChild(input);
      }
      var row = h('div', 'files-dialog-row editor-dialog-row notes-dialog-row tasks-dialog-row');
      function done(val) {
        document.removeEventListener('keydown', onKey, true);
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        resolve(val);
      }
      function onKey(e) {
        if (e.key === 'Escape') { e.stopPropagation(); done(isPrompt ? null : false); }
        if (e.key === 'Enter' && isPrompt) { e.stopPropagation(); done(input.value); }
      }
      var cancel = btn('Cancel', 'btn btn-ghost', function () { done(isPrompt ? null : false); });
      var ok = btn(isPrompt ? 'OK' : (opts.danger ? 'Delete' : 'OK'),
        'btn ' + (opts.danger ? 'btn-danger' : 'btn-primary'),
        function () { done(isPrompt ? input.value : true); });
      if (opts.danger) ok.setAttribute('data-destructive', '1');
      row.appendChild(cancel);
      row.appendChild(ok);
      card.appendChild(row);
      overlay.appendChild(card);
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) done(isPrompt ? null : false);
      });
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(overlay);
      (input || ok).focus();
      if (input) input.select();
    });
  }

  function uiConfirm(opts) {
    if (window.Sol && Sol.UI && typeof Sol.UI.confirm === 'function') {
      try { return Promise.resolve(Sol.UI.confirm(opts)).then(Boolean); }
      catch (e) { /* fall through */ }
    }
    return fallbackDialog(opts, false);
  }

  function uiPrompt(opts) {
    if (window.Sol && Sol.UI && typeof Sol.UI.prompt === 'function') {
      try {
        return Promise.resolve(Sol.UI.prompt(opts)).then(function (v) {
          return v == null ? null : String(v);
        });
      } catch (e) { /* fall through */ }
    }
    return fallbackDialog(opts, true);
  }

  function uiMenu(x, y, items, anchorEl) {
    if (window.Sol && Sol.UI && typeof Sol.UI.menu === 'function') {
      try {
        Sol.UI.menu(x, y, items.map(function (it) {
          return {
            label: it.label, title: it.label, danger: !!it.danger,
            destructive: !!it.danger, disabled: !!it.disabled,
            action: it.action, onClick: it.action, handler: it.action, fn: it.action
          };
        }));
        return;
      } catch (e) { /* fall through to local menu */ }
    }
    var old = document.querySelector('.files-menu');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var menu = h('div', 'menu files-menu editor-menu notes-menu tasks-menu');
    menu.setAttribute('role', 'menu');
    items.forEach(function (it) {
      var b = btn(it.label, 'btn btn-ghost files-menu-item editor-menu-item notes-menu-item tasks-menu-item', function () {
        close();
        if (!it.disabled) it.action();
      });
      b.disabled = !!it.disabled;
      if (it.danger) b.setAttribute('data-destructive', '1');
      menu.appendChild(b);
    });
    function close() {
      document.removeEventListener('pointerdown', onDoc, true);
      document.removeEventListener('keydown', onKey, true);
      if (menu.parentNode) menu.parentNode.removeChild(menu);
    }
    function onDoc(e) { if (!menu.contains(e.target)) close(); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    menu.style.left = Math.max(4, Math.min(x, window.innerWidth - 200)) + 'px';
    menu.style.top = Math.max(4, Math.min(y, window.innerHeight - 40 - items.length * 38)) + 'px';
    document.body.appendChild(menu);
    document.addEventListener('pointerdown', onDoc, true);
    document.addEventListener('keydown', onKey, true);
    var first = menu.querySelector('button:not([disabled])');
    if (first) first.focus();
    if (anchorEl) menu._anchor = anchorEl;
  }

  /* ------------------------------------------------- FS adapter
     Contract shapes: mutations {ok,node?}|{ok:false,error}, reads node|null.
     Adapter also tolerates bare nodes / arrays so a shape drift in fs.js
     degrades gracefully instead of breaking the apps. */

  function fsOf(ctx) { return (ctx && ctx.fs) || (window.Sol && Sol.FS) || null; }

  function resOk(res) {
    if (res == null) return false;
    if (typeof res === 'boolean') return res;
    if (typeof res === 'object' && 'ok' in res) return !!res.ok;
    return true;
  }
  function resError(res, fallback) {
    return (res && typeof res === 'object' && res.error) ? String(res.error) : fallback;
  }
  function resNode(res) {
    if (!res || typeof res !== 'object') return null;
    if (res.node && typeof res.node === 'object') return res.node;
    if (res.id && res.name != null) return res;
    return null;
  }

  function fsRoot(fs) {
    if (!fs) return null;
    try { return resNode(fs.root()) || fs.root(); } catch (e) { return null; }
  }
  function fsGet(fs, id) {
    if (!fs || id == null) return null;
    try { return resNode(fs.get(id)); } catch (e) { return null; }
  }
  function nodeList(fs, res, parentNode) {
    var arr = null;
    if (Array.isArray(res)) arr = res;
    else if (res && Array.isArray(res.children)) arr = res.children;
    else if (res && Array.isArray(res.nodes)) arr = res.nodes;
    else if (res && Array.isArray(res.items)) arr = res.items;
    else if (res && Array.isArray(res.results)) arr = res.results;
    else if (parentNode && Array.isArray(parentNode.children)) arr = parentNode.children;
    if (!arr) return [];
    return arr.map(function (n) {
      if (n && typeof n === 'object') return n;
      return fsGet(fs, n);
    }).filter(Boolean);
  }
  function fsChildren(fs, id) {
    if (!fs || id == null) return [];
    var parent = fsGet(fs, id);
    try { return nodeList(fs, fs.children(id), parent); }
    catch (e) { return nodeList(fs, null, parent); }
  }
  function fsSearch(fs, query) {
    if (!fs || typeof fs.search !== 'function') return [];
    try { return nodeList(fs, fs.search(query), null); } catch (e) { return []; }
  }
  function fsRead(fs, node) {
    if (!node) return '';
    if (typeof node.content === 'string') return node.content;
    if (fs && typeof fs.read === 'function') {
      try {
        var r = fs.read(node.id);
        if (typeof r === 'string') return r;
        if (r && typeof r.content === 'string') return r.content;
        var n = resNode(r);
        if (n && typeof n.content === 'string') return n.content;
      } catch (e) { /* fall through */ }
    }
    return '';
  }
  function fsPath(fs, id) {
    var node = fsGet(fs, id);
    if (!node) return [];
    if (fs && typeof fs.pathOf === 'function') {
      try {
        var p = fs.pathOf(id);
        if (Array.isArray(p) && p.length) {
          var nodes = p.map(function (n) {
            return (n && typeof n === 'object') ? n : fsGet(fs, n);
          }).filter(Boolean);
          if (nodes.length) return nodes;
          var names = p.filter(function (n) { return typeof n === 'string'; });
          if (names.length) {
            return names.map(function (name, i) {
              return { id: i === names.length - 1 ? id : null, name: name, type: 'folder' };
            });
          }
        } else if (typeof p === 'string' && p) {
          var parts = p.split('/').filter(Boolean);
          var rootNode = fsRoot(fs);
          var chain2 = rootNode ? [rootNode] : [];
          var cur2 = rootNode;
          parts.forEach(function (name) {
            var kids = cur2 ? fsChildren(fs, cur2.id) : [];
            var next = kids.filter(function (k) { return k.name === name; })[0];
            if (next) { chain2.push(next); cur2 = next; }
            else chain2.push({ id: null, name: name, type: 'folder' });
          });
          return chain2;
        }
      } catch (e) { /* fall through */ }
    }
    var chain = [node];
    var cur = node;
    var guard = 0;
    while (cur && cur.parentId != null && guard++ < 40) {
      cur = fsGet(fs, cur.parentId);
      if (!cur) break;
      chain.unshift(cur);
    }
    return chain;
  }
  function findChild(fs, parentId, name) {
    var kids = fsChildren(fs, parentId);
    for (var i = 0; i < kids.length; i++) {
      if (String(kids[i].name).toLowerCase() === String(name).toLowerCase()) return kids[i];
    }
    return null;
  }
  function documentsFolder(fs) {
    var root = fsRoot(fs);
    if (!root) return null;
    var docs = findChild(fs, root.id, 'Documents');
    if (docs) return docs;
    try {
      var res = fs.createFolder(root.id, 'Documents');
      return resNode(res) || findChild(fs, root.id, 'Documents');
    } catch (e) { return null; }
  }
  /* Load (or create) a JSON store file in Documents. Returns {fileId,data}. */
  function loadJsonStore(fs, fileName, fallback) {
    var docs = documentsFolder(fs);
    if (!docs) return { fileId: null, data: fallback, error: 'Documents folder unavailable' };
    var file = findChild(fs, docs.id, fileName);
    if (!file) {
      try {
        var res = fs.createFile(docs.id, fileName, JSON.stringify(fallback, null, 2));
        file = resNode(res) || findChild(fs, docs.id, fileName);
      } catch (e) { file = null; }
      if (!file) return { fileId: null, data: fallback, error: 'Could not create ' + fileName };
      return { fileId: file.id, data: fallback };
    }
    var raw = fsRead(fs, file);
    if (!raw || !raw.trim()) return { fileId: file.id, data: fallback };
    try {
      var data = JSON.parse(raw);
      return { fileId: file.id, data: (data && typeof data === 'object') ? data : fallback };
    } catch (e) {
      return { fileId: file.id, data: fallback, error: fileName + ' was unreadable; starting fresh' };
    }
  }
  function saveJsonStore(fs, store, fileName, data) {
    var text = JSON.stringify(data, null, 2);
    if (store.fileId && fsGet(fs, store.fileId)) {
      try {
        var res = fs.write(store.fileId, text);
        return resOk(res) ? { ok: true } : { ok: false, error: resError(res, 'Save failed') };
      } catch (e) { return { ok: false, error: 'Save failed' }; }
    }
    var docs = documentsFolder(fs);
    if (!docs) return { ok: false, error: 'Documents folder unavailable' };
    var existing = findChild(fs, docs.id, fileName);
    try {
      if (existing) {
        store.fileId = existing.id;
        var r2 = fs.write(existing.id, text);
        return resOk(r2) ? { ok: true } : { ok: false, error: resError(r2, 'Save failed') };
      }
      var r3 = fs.createFile(docs.id, fileName, text);
      var node = resNode(r3) || findChild(fs, docs.id, fileName);
      if (node) store.fileId = node.id;
      return node ? { ok: true } : { ok: false, error: resError(r3, 'Save failed') };
    } catch (e) { return { ok: false, error: 'Save failed' }; }
  }
  function onFsChange(fs, fn) {
    if (fs && typeof fs.onChange === 'function') {
      try {
        var off = fs.onChange(fn);
        return typeof off === 'function' ? off : null;
      } catch (e) { return null; }
    }
    return null;
  }

  function settingsGet(ctx, key, fallback) {
    try {
      var s = (ctx && ctx.settings) || (window.Sol && Sol.Settings);
      if (s && typeof s.get === 'function') {
        var v = s.get(key, fallback);
        return v == null ? fallback : v;
      }
    } catch (e) { /* ignore */ }
    return fallback;
  }
  function settingsSet(ctx, key, value) {
    try {
      var s = (ctx && ctx.settings) || (window.Sol && Sol.Settings);
      if (s && typeof s.set === 'function') s.set(key, value);
    } catch (e) { /* ignore */ }
  }

  /* Download text as a real file (Notes export). Sol.download is the shell
     helper; blob-anchor fallback keeps it working standalone. */
  function downloadText(name, text, mime) {
    try {
      if (window.Sol && typeof Sol.download === 'function') {
        Sol.download(name, text, mime || 'text/plain');
        return true;
      }
    } catch (e) { /* fall through */ }
    try {
      var blob = new Blob([text], { type: mime || 'text/plain' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      return true;
    } catch (e) { return false; }
  }

  function slugName(title, fallback) {
    var s = String(title || '').trim().toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
    return s || fallback;
  }

  /* ---------------------------------------------------------- styles
     Injected once from create() (never at load). App-prefixed classes only;
     shared .btn/.card/.chip/.seg primitives come from os.css. */

  function ensureStyles() {
    if (document.getElementById('sol-apps-a-style')) return;
    var style = document.createElement('style');
    style.id = 'sol-apps-a-style';
    style.textContent = [
      '.files-root,.editor-root,.notes-root,.tasks-root{display:flex;flex-direction:column;height:100%;min-height:0;color:var(--ink,#1c2733);font-size:14px}',
      '.files-ic,.editor-ic,.notes-ic,.tasks-ic{display:inline-flex;align-items:center;justify-content:center;flex:none;line-height:1}',
      '.files-ic svg,.editor-ic svg,.notes-ic svg,.tasks-ic svg{display:block}',
      '.files-toolbar,.editor-toolbar,.notes-toolbar,.tasks-toolbar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:8px 10px;border-bottom:1px solid rgba(127,140,155,.28)}',
      '.files-toolbar .btn,.editor-toolbar .btn,.notes-toolbar .btn,.tasks-toolbar .btn{min-height:34px}',
      '.files-spacer,.editor-spacer,.notes-spacer,.tasks-spacer{flex:1}',
      '.files-body,.notes-body,.tasks-body{display:flex;flex:1;min-height:0}',
      '.files-sidebar,.notes-sidebar,.tasks-sidebar{width:176px;flex:none;overflow:auto;padding:10px 8px;border-right:1px solid rgba(127,140,155,.28);display:flex;flex-direction:column;gap:2px}',
      '.files-side-title,.notes-side-title,.tasks-side-title{font-size:11px;letter-spacing:.08em;text-transform:uppercase;opacity:.65;padding:4px 8px}',
      '.files-place,.tasks-listbtn{display:flex;align-items:center;gap:8px;width:100%;text-align:left;padding:8px;border:0;border-radius:10px;background:transparent;color:inherit;cursor:pointer;font:inherit;min-height:38px}',
      '.files-place:hover,.tasks-listbtn:hover{background:rgba(127,140,155,.16)}',
      '.files-place.is-active,.tasks-listbtn.is-active{background:rgba(127,140,155,.24);font-weight:600}',
      '.files-place-name,.tasks-listbtn-name{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.tasks-count{font-size:12px;opacity:.75;background:rgba(127,140,155,.22);border-radius:999px;padding:1px 8px}',
      '.files-main,.notes-main,.tasks-main{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0}',
      '.files-crumbs{display:flex;align-items:center;gap:2px;flex-wrap:wrap;padding:6px 10px;border-bottom:1px solid rgba(127,140,155,.2)}',
      '.files-crumb{border:0;background:transparent;color:inherit;cursor:pointer;font:inherit;padding:4px 6px;border-radius:8px;min-height:30px}',
      '.files-crumb:hover{background:rgba(127,140,155,.16)}',
      '.files-crumb.is-current{font-weight:700}',
      '.files-crumb-sep{opacity:.5}',
      '.files-items{flex:1;overflow:auto;padding:12px;min-height:0}',
      '.files-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:10px;align-content:start}',
      '.files-card{display:flex;flex-direction:column;align-items:center;gap:6px;padding:14px 8px 10px;border:1px solid transparent;border-radius:12px;background:transparent;color:inherit;cursor:pointer;font:inherit;text-align:center;min-height:104px}',
      '.files-card:hover{background:rgba(127,140,155,.14)}',
      '.files-card.is-selected,.files-row.is-selected{background:rgba(127,140,155,.22);border-color:var(--accent,#2f7fd0)}',
      '.files-card-icon{font-size:34px}',
      '.files-card-name{font-size:13px;line-height:1.25;word-break:break-word;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
      '.files-card-meta{font-size:11px;opacity:.65}',
      '.files-list{display:flex;flex-direction:column;gap:2px}',
      '.files-row{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:8px 10px;border:1px solid transparent;border-radius:10px;background:transparent;color:inherit;cursor:pointer;font:inherit;min-height:42px}',
      '.files-row:hover{background:rgba(127,140,155,.14)}',
      '.files-row-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.files-row-meta{font-size:12px;opacity:.65;white-space:nowrap}',
      '.files-preview{width:236px;flex:none;overflow:auto;padding:14px;border-left:1px solid rgba(127,140,155,.28);display:flex;flex-direction:column;gap:10px}',
      '.files-preview-icon{font-size:44px;text-align:center;padding:8px 0 2px}',
      '.files-preview-img{max-width:100%;border-radius:10px;display:block;margin:0 auto}',
      '.files-preview-name{font-weight:700;text-align:center;word-break:break-word}',
      '.files-preview-meta{font-size:12px;opacity:.75;display:grid;grid-template-columns:auto 1fr;gap:3px 10px}',
      '.files-preview-text{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;white-space:pre-wrap;word-break:break-word;background:rgba(127,140,155,.14);border-radius:10px;padding:10px;max-height:220px;overflow:auto;margin:0}',
      '.files-preview-actions{display:flex;flex-direction:column;gap:6px}',
      '.files-empty,.notes-empty,.tasks-empty{padding:36px 16px;text-align:center;opacity:.75;display:flex;flex-direction:column;align-items:center;gap:12px}',
      '.files-status,.editor-status,.notes-status,.tasks-status{display:flex;gap:14px;flex-wrap:wrap;padding:6px 12px;font-size:12px;opacity:.85;border-top:1px solid rgba(127,140,155,.28)}',
      '.files-input,.editor-input,.notes-input,.tasks-input,.files-select,.editor-select,.notes-select,.tasks-select{font:inherit;font-size:16px;color:inherit;background:rgba(127,140,155,.14);border:1px solid rgba(127,140,155,.4);border-radius:10px;padding:7px 10px;min-height:36px;box-sizing:border-box}',
      '@media(min-width:721px){.files-input,.editor-input,.notes-input,.tasks-input,.files-select,.editor-select,.notes-select,.tasks-select{font-size:14px}}',
      '.files-card.is-drop-target,.files-row.is-drop-target,.files-place.is-drop-target,.files-crumb.is-drop-target{outline:2px dashed var(--accent,#2f7fd0);outline-offset:-2px;background:rgba(127,140,155,.28)}',
      '.files-items.is-drop-target{outline:2px dashed var(--accent,#2f7fd0);outline-offset:-6px}',
      '.files-card[draggable="true"],.files-row[draggable="true"]{cursor:grab}',
      '.files-clipboard{font-weight:600}',
      '.editor-fontsize{font-size:12px;opacity:.8;min-width:38px;text-align:center}',
      '.editor-preview{flex:1;min-width:0;overflow:auto;padding:16px 20px;border-left:1px solid rgba(127,140,155,.28);line-height:1.65;word-break:break-word}',
      '.editor-preview h1{font-size:1.7em;margin:.2em 0 .5em}.editor-preview h2{font-size:1.4em;margin:.9em 0 .4em}.editor-preview h3{font-size:1.18em;margin:.9em 0 .35em}.editor-preview h4,.editor-preview h5,.editor-preview h6{font-size:1em;margin:.8em 0 .3em}',
      '.editor-preview p{margin:.45em 0}.editor-preview ul,.editor-preview ol{margin:.45em 0;padding-left:1.5em}.editor-preview li{margin:.2em 0}',
      '.editor-preview blockquote{margin:.6em 0;padding:.2em 0 .2em 14px;border-left:3px solid var(--accent,#2f7fd0);opacity:.88}',
      '.editor-preview code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.92em;background:rgba(127,140,155,.22);border-radius:5px;padding:1px 5px}',
      '.editor-preview pre{background:rgba(127,140,155,.16);border-radius:10px;padding:12px;overflow:auto}.editor-preview pre code{background:transparent;padding:0}',
      '.editor-preview hr{border:0;border-top:1px solid rgba(127,140,155,.45);margin:1em 0}',
      '.editor-preview a{color:var(--accent,#2f7fd0)}',
      '.editor-preview-empty{opacity:.65}',
      '@media(max-width:720px){.editor-wrap.is-preview{flex-direction:column}.editor-preview{border-left:0;border-top:1px solid rgba(127,140,155,.28);max-height:46%}}',
      '.notes-sort{width:100%}',
      '.tasks-priority{cursor:pointer;border:1px solid transparent;font:inherit}',
      '.tasks-priority.is-high{background:rgba(214,69,65,.3);font-weight:700}',
      '.tasks-priority.is-low{opacity:.75}',
      '.tasks-badge.is-repeat{background:rgba(47,127,208,.25)}',
      '.files-search{width:170px}',
      '.files-dialog-overlay,.editor-dialog-overlay,.notes-dialog-overlay,.tasks-dialog-overlay{position:fixed;inset:0;z-index:750;display:flex;align-items:center;justify-content:center;background:rgba(10,16,24,.45);padding:16px}',
      '.files-dialog,.editor-dialog,.notes-dialog,.tasks-dialog{max-width:380px;width:100%;padding:18px;display:flex;flex-direction:column;gap:10px}',
      '.files-dialog-row,.editor-dialog-row,.notes-dialog-row,.tasks-dialog-row{display:flex;justify-content:flex-end;gap:8px}',
      '.files-menu,.editor-menu,.notes-menu,.tasks-menu{position:fixed;z-index:720;display:flex;flex-direction:column;min-width:180px;padding:6px;gap:2px}',
      '.files-menu-item,.editor-menu-item,.notes-menu-item,.tasks-menu-item{text-align:left;justify-content:flex-start}',
      /* editor */
      '.editor-tabs{display:flex;gap:4px;overflow-x:auto;padding:6px 8px 0;align-items:flex-end}',
      '.editor-tab{display:flex;align-items:center;gap:7px;border:1px solid rgba(127,140,155,.35);border-bottom:0;border-radius:10px 10px 0 0;background:rgba(127,140,155,.12);color:inherit;cursor:pointer;font:inherit;padding:7px 8px 7px 12px;min-height:36px;white-space:nowrap}',
      '.editor-tab.is-active{background:rgba(127,140,155,.28);font-weight:600}',
      '.editor-tab-dot{width:8px;height:8px;border-radius:50%;background:var(--accent,#2f7fd0);flex:none;visibility:hidden}',
      '.editor-tab-dot.is-dirty{visibility:visible}',
      '.editor-tab-close{border:0;background:transparent;color:inherit;cursor:pointer;border-radius:6px;width:24px;height:24px;font:inherit;line-height:1}',
      '.editor-tab-close:hover{background:rgba(127,140,155,.3)}',
      '.editor-findbar{display:flex;gap:6px;flex-wrap:wrap;align-items:center;padding:8px 10px;border-bottom:1px solid rgba(127,140,155,.28)}',
      '.editor-findbar .editor-input{width:170px}',
      '.editor-wrap{flex:1;display:flex;min-height:0;border-top:1px solid rgba(127,140,155,.28)}',
      '.editor-gutter{flex:none;overflow:hidden;text-align:right;padding:12px 8px 12px 12px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:14px;line-height:1.55;opacity:.55;user-select:none;min-width:44px;box-sizing:border-box}',
      '.editor-area{flex:1;min-width:0;border:0;outline:none;resize:none;background:transparent;color:inherit;padding:12px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:16px;line-height:1.55;box-sizing:border-box}',
      '@media(min-width:721px){.editor-area{font-size:14px}}',
      '.editor-picker{border-bottom:1px solid rgba(127,140,155,.28);padding:10px;max-height:46%;overflow:auto;display:flex;flex-direction:column;gap:4px}',
      '.editor-picker-title{font-weight:700;padding:2px 4px 6px}',
      '.editor-picker-row{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:8px 10px;border:0;border-radius:10px;background:transparent;color:inherit;cursor:pointer;font:inherit;min-height:40px}',
      '.editor-picker-row:hover{background:rgba(127,140,155,.16)}',
      '.editor-picker-path{flex:1;opacity:.65;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      /* notes */
      '.notes-sidebar{width:240px}',
      '.notes-search{width:100%}',
      '.notes-list{display:flex;flex-direction:column;gap:6px;overflow:auto;padding:2px}',
      '.notes-item{display:flex;flex-direction:column;gap:3px;text-align:left;width:100%;padding:10px 12px;border:1px solid rgba(127,140,155,.3);border-left:5px solid rgba(127,140,155,.5);border-radius:12px;background:rgba(127,140,155,.1);color:inherit;cursor:pointer;font:inherit}',
      '.notes-item:hover{background:rgba(127,140,155,.18)}',
      '.notes-item.is-active{border-color:var(--accent,#2f7fd0);background:rgba(127,140,155,.24)}',
      '.notes-item-title{font-weight:700;display:flex;gap:6px;align-items:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.notes-item-snippet{font-size:12px;opacity:.72;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
      '.notes-item-date{font-size:11px;opacity:.6}',
      '.notes-editor{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0}',
      '.notes-title{border:0;outline:none;background:transparent;color:inherit;font:inherit;font-size:20px;font-weight:700;padding:14px 16px 6px;width:100%;box-sizing:border-box}',
      '.notes-body-input{flex:1;min-height:0;border:0;outline:none;resize:none;background:transparent;color:inherit;font:inherit;font-size:16px;line-height:1.6;padding:8px 16px 16px;box-sizing:border-box}',
      '@media(min-width:721px){.notes-body-input{font-size:15px}}',
      '.notes-colors{display:flex;gap:6px;align-items:center}',
      '.notes-chip{width:26px;height:26px;border-radius:50%;border:2px solid transparent;cursor:pointer;padding:0;flex:none}',
      '.notes-chip.is-active{border-color:var(--ink,#1c2733);box-shadow:0 0 0 2px rgba(127,140,155,.5)}',
      /* tasks */
      '.tasks-add{display:flex;gap:6px;flex-wrap:wrap;padding:10px;border-bottom:1px solid rgba(127,140,155,.28);align-items:center}',
      '.tasks-add-title{flex:1;min-width:160px}',
      '.tasks-list{flex:1;overflow:auto;padding:10px;display:flex;flex-direction:column;gap:6px;min-height:0}',
      '.tasks-row{display:flex;align-items:center;gap:10px;padding:9px 12px;border:1px solid rgba(127,140,155,.3);border-radius:12px;background:rgba(127,140,155,.1)}',
      '.tasks-check{width:24px;height:24px;flex:none;cursor:pointer;accent-color:var(--accent,#2f7fd0)}',
      '.tasks-title{flex:1;min-width:0;word-break:break-word}',
      '.tasks-title.is-done{text-decoration:line-through;opacity:.55}',
      '.tasks-badge{font-size:12px;border-radius:999px;padding:2px 9px;background:rgba(127,140,155,.22);white-space:nowrap}',
      '.tasks-badge.is-overdue{background:rgba(214,69,65,.28);font-weight:700}',
      '.tasks-badge.is-today{background:rgba(232,164,32,.32);font-weight:700}',
      '.tasks-progress{height:8px;border-radius:999px;background:rgba(127,140,155,.25);overflow:hidden;margin:10px 10px 0}',
      '.tasks-progress-bar{height:100%;background:var(--accent,#2f7fd0);border-radius:999px;transition:width .25s ease}',
      '.tasks-edit-input{flex:1;min-width:120px}',
      '@media(max-width:720px){.files-sidebar{width:118px}.files-preview{display:none}.files-preview.has-selection{display:flex;width:190px}.notes-sidebar{width:158px}.tasks-sidebar{width:132px}.files-search{width:120px}}'
    ].join('\n');
    document.head.appendChild(style);
  }

  /* ============================================================ FILES */

  var PLACES = ['Desktop', 'Documents', 'Pictures', 'Music', 'Downloads', 'Projects'];
  var PLACE_ICONS = {
    Desktop: 'monitor', Documents: 'text', Pictures: 'image',
    Music: 'music', Downloads: 'download', Projects: 'code', Trash: 'trash'
  };
  /* Copy/cut clipboard survives closing/reopening Files (singleton anyway).
     {id, mode:'copy'|'cut', name} — validated against the FS on paste. */
  var filesClipboard = null;
  var OPEN_WITH = {
    txt: 'editor', md: 'editor', json: 'editor', log: 'editor',
    png: 'photos', jpg: 'photos', jpeg: 'photos', gif: 'photos', webp: 'photos',
    html: 'code', htm: 'code', csv: 'spreadsheet'
  };

  function fileIconName(node) {
    if (node.type === 'folder') return 'folder';
    var ext = extOf(node.name);
    if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].indexOf(ext) >= 0) return 'image';
    if (['mp3', 'wav', 'ogg', 'm4a'].indexOf(ext) >= 0) return 'music';
    if (['html', 'htm', 'js', 'css'].indexOf(ext) >= 0) return 'code';
    if (ext === 'csv') return 'sheet';
    if (['txt', 'md', 'json', 'log'].indexOf(ext) >= 0) return 'text';
    return 'file';
  }

  function nodeSize(fs, node) {
    if (typeof node.size === 'number') return node.size;
    if (node.type === 'file') return fsRead(fs, node).length;
    return null;
  }

  function createFiles(ctx) {
    ensureStyles();
    var fs = fsOf(ctx);
    var rootNode = fsRoot(fs);
    var state = {
      cwdId: rootNode ? rootNode.id : null,
      selectedId: null,
      view: settingsGet(ctx, 'files.view', 'grid') === 'list' ? 'list' : 'grid',
      sort: settingsGet(ctx, 'files.sort', 'name'),
      sortDir: 1,
      query: '',
      searching: false,
      history: [],
      histIdx: -1,
      closed: false
    };
    if (['name', 'date', 'size'].indexOf(state.sort) < 0) state.sort = 'name';

    var el = h('div', 'files-root');
    var toolbar = h('div', 'toolbar files-toolbar');
    var body = h('div', 'files-body');
    var sidebar = h('div', 'sidebar files-sidebar');
    var main = h('div', 'files-main');
    var crumbs = h('div', 'files-crumbs');
    var itemsWrap = h('div', 'files-items');
    var preview = h('div', 'files-preview');
    var status = h('div', 'files-status');
    main.appendChild(crumbs);
    main.appendChild(itemsWrap);
    body.appendChild(sidebar);
    body.appendChild(main);
    body.appendChild(preview);
    el.appendChild(toolbar);
    el.appendChild(body);
    el.appendChild(status);

    var backBtn = iconBtn('arrow-left', 'Back', 'btn btn-icon', function () { goHistory(-1); });
    var fwdBtn = iconBtn('arrow-right', 'Forward', 'btn btn-icon', function () { goHistory(1); });
    var upBtn = iconBtn('chevron', 'Up one folder', 'btn btn-icon', function () { goUp(); });
    upBtn.style.transform = 'rotate(-90deg)';
    var newFolderBtn = btn('New Folder', 'btn', function () { newItem(true); });
    var newFileBtn = btn('New File', 'btn', function () { newItem(false); });
    var renameBtn = btn('Rename', 'btn btn-ghost', function () { renameSelected(); });
    var deleteBtn = btn('Delete', 'btn btn-ghost', function () { deleteSelected(); });
    deleteBtn.setAttribute('data-destructive', '1');
    var copyBtn = btn('Copy', 'btn btn-ghost', function () { copySelected('copy'); });
    var cutBtn = btn('Cut', 'btn btn-ghost', function () { copySelected('cut'); });
    var pasteBtn = btn('Paste', 'btn btn-ghost', function () { pasteHere(); });
    var restoreBtn = btn('Restore', 'btn', function () { restoreSelected(); });
    restoreBtn.style.display = 'none';
    var emptyTrashBtn = btn('Empty Trash', 'btn btn-ghost', function () { emptyTrash(); });
    emptyTrashBtn.setAttribute('data-destructive', '1');
    emptyTrashBtn.style.display = 'none';
    var openBtn = btn('Open', 'btn btn-primary', function () { openSelected(); });

    var searchInput = h('input', 'files-input files-search');
    searchInput.type = 'search';
    searchInput.placeholder = 'Search files';
    searchInput.setAttribute('aria-label', 'Search files');
    var searchTimer = null;
    searchInput.addEventListener('input', function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        state.query = searchInput.value.trim();
        state.searching = !!state.query;
        state.selectedId = null;
        render();
      }, 220);
    });
    searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        clearTimeout(searchTimer);
        state.query = searchInput.value.trim();
        state.searching = !!state.query;
        state.selectedId = null;
        render();
      }
      if (e.key === 'Escape') {
        searchInput.value = '';
        state.query = '';
        state.searching = false;
        render();
      }
    });

    var sortSelect = h('select', 'files-select');
    sortSelect.setAttribute('aria-label', 'Sort by');
    [['name', 'Name'], ['date', 'Date'], ['size', 'Size']].forEach(function (pair) {
      var o = h('option', null, 'Sort: ' + pair[1]);
      o.value = pair[0];
      sortSelect.appendChild(o);
    });
    sortSelect.value = state.sort;
    sortSelect.addEventListener('change', function () {
      state.sort = sortSelect.value;
      settingsSet(ctx, 'files.sort', state.sort);
      render();
    });
    var sortDirBtn = btn('↑', 'btn btn-icon', function () {
      state.sortDir = -state.sortDir;
      sortDirBtn.textContent = state.sortDir > 0 ? '↑' : '↓';
      render();
    }, 'Toggle sort direction');
    sortDirBtn.title = 'Toggle sort direction';

    var gridBtn = btn('Grid', 'btn btn-ghost', function () { setView('grid'); });
    var listBtn = btn('List', 'btn btn-ghost', function () { setView('list'); });
    var seg = h('div', 'seg files-seg');
    seg.appendChild(gridBtn);
    seg.appendChild(listBtn);

    toolbar.appendChild(backBtn);
    toolbar.appendChild(fwdBtn);
    toolbar.appendChild(upBtn);
    toolbar.appendChild(newFolderBtn);
    toolbar.appendChild(newFileBtn);
    toolbar.appendChild(renameBtn);
    toolbar.appendChild(copyBtn);
    toolbar.appendChild(cutBtn);
    toolbar.appendChild(pasteBtn);
    toolbar.appendChild(restoreBtn);
    toolbar.appendChild(emptyTrashBtn);
    toolbar.appendChild(deleteBtn);
    toolbar.appendChild(openBtn);
    toolbar.appendChild(h('div', 'files-spacer'));
    toolbar.appendChild(searchInput);
    toolbar.appendChild(sortSelect);
    toolbar.appendChild(sortDirBtn);
    toolbar.appendChild(seg);

    function setView(v) {
      state.view = v;
      settingsSet(ctx, 'files.view', v);
      render();
    }

    function currentItems() {
      var items;
      if (state.searching) {
        items = fsSearch(fs, state.query);
        /* Trashed items stay out of global search (they are not "found"
           files); searching while inside Trash still shows them. */
        var trash = trashFolder(false);
        if (trash && !isInTrash(state.cwdId)) {
          items = items.filter(function (n) {
            return fsPath(fs, n.id).every(function (p) { return p.id !== trash.id; });
          });
        }
      } else items = fsChildren(fs, state.cwdId);
      var dir = state.sortDir;
      items = items.slice().sort(function (a, b) {
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        var cmp = 0;
        if (state.sort === 'date') cmp = (a.modified || a.created || 0) - (b.modified || b.created || 0);
        else if (state.sort === 'size') cmp = (nodeSize(fs, a) || 0) - (nodeSize(fs, b) || 0);
        else cmp = String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: 'base' });
        if (cmp === 0) cmp = String(a.name).localeCompare(String(b.name));
        return cmp * dir;
      });
      return items;
    }

    function selectedNode() {
      return state.selectedId ? fsGet(fs, state.selectedId) : null;
    }

    function navigate(folderId, push) {
      var node = fsGet(fs, folderId);
      if (!node || node.type !== 'folder') return;
      state.cwdId = folderId;
      state.selectedId = null;
      state.searching = false;
      state.query = '';
      searchInput.value = '';
      if (push !== false) {
        state.history = state.history.slice(0, state.histIdx + 1);
        if (state.history[state.history.length - 1] !== folderId) state.history.push(folderId);
        state.histIdx = state.history.length - 1;
      }
      render();
    }

    function goHistory(delta) {
      var next = state.histIdx + delta;
      if (next < 0 || next >= state.history.length) return;
      state.histIdx = next;
      var id = state.history[next];
      if (fsGet(fs, id)) {
        state.cwdId = id;
        state.selectedId = null;
        state.searching = false;
        state.query = '';
        searchInput.value = '';
        render();
      }
    }

    function goUp() {
      var path = fsPath(fs, state.cwdId);
      if (path.length > 1) {
        var parent = path[path.length - 2];
        if (parent && parent.id) { navigate(parent.id); return; }
      }
      var cur = fsGet(fs, state.cwdId);
      if (cur && cur.parentId) navigate(cur.parentId);
    }

    function openNode(node) {
      if (!node) return;
      if (node.type === 'folder') { navigate(node.id); return; }
      var appId = OPEN_WITH[extOf(node.name)];
      if (!appId) {
        notify(ctx, 'No app for this file', '“' + node.name + '” has no app that can open it yet.');
        return;
      }
      try {
        ctx.openApp(appId, { fileId: node.id });
      } catch (e) {
        notify(ctx, 'Could not open file', 'The ' + appId + ' app is unavailable.');
      }
    }
    function openSelected() {
      var node = selectedNode();
      if (node) openNode(node);
    }

    function uniqueName(parentId, base) {
      if (!findChild(fs, parentId, base)) return base;
      var dot = base.lastIndexOf('.');
      var stem = dot > 0 ? base.slice(0, dot) : base;
      var ext = dot > 0 ? base.slice(dot) : '';
      for (var i = 2; i < 200; i++) {
        var candidate = stem + ' ' + i + ext;
        if (!findChild(fs, parentId, candidate)) return candidate;
      }
      return base;
    }

    /* ---- Trash: a real "Trash" folder under Home. Delete moves there;
       Restore returns the item to where it came from (origin remembered
       in settings); Delete Forever / Empty Trash are the permanent step. */
    function trashFolder(create) {
      var root = fsRoot(fs);
      if (!root) return null;
      var trash = findChild(fs, root.id, 'Trash');
      if (trash && trash.type !== 'folder') return null;
      if (!trash && create) {
        try {
          var res = fs.createFolder(root.id, 'Trash');
          trash = resNode(res) || findChild(fs, root.id, 'Trash');
        } catch (e) { trash = null; }
      }
      return trash;
    }
    function isTrashNode(node) {
      var trash = trashFolder(false);
      return !!(node && trash && node.id === trash.id);
    }
    function isInTrash(id) {
      var trash = trashFolder(false);
      if (!trash || !id) return false;
      return fsPath(fs, id).some(function (p) { return p.id === trash.id; });
    }
    function trashOrigins() {
      var v = settingsGet(ctx, 'files.trashOrigins', {});
      return (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
    }
    function setTrashOrigin(id, parentId) {
      var origins = trashOrigins();
      if (parentId) origins[id] = parentId;
      else delete origins[id];
      settingsSet(ctx, 'files.trashOrigins', origins);
    }
    function isDescendantOf(nodeId, ancestorId) {
      return fsPath(fs, nodeId).some(function (p) { return p.id === ancestorId; });
    }
    /* Rename in place to a name free in destId (collision-safe move/paste). */
    function renameForDest(node, destId) {
      if (!findChild(fs, destId, node.name)) return node;
      var wanted = uniqueName(destId, node.name);
      /* The new name must also be free where the node currently sits. */
      var parent = fsPath(fs, node.id);
      var curParentId = parent.length > 1 ? parent[parent.length - 2].id : null;
      var guard = 0;
      while (curParentId && findChild(fs, curParentId, wanted) &&
             findChild(fs, curParentId, wanted).id !== node.id && guard++ < 50) {
        wanted = uniqueName(destId, wanted.replace(/(\.[^.]+)?$/, ' copy$1'));
      }
      try {
        var res = fs.rename(node.id, wanted);
        if (resOk(res)) return fsGet(fs, node.id) || node;
      } catch (e) { /* fall through */ }
      return node;
    }
    function moveNodeTo(node, destId) {
      if (!node || !destId) return { ok: false, error: 'Nothing to move.' };
      var dest = fsGet(fs, destId);
      if (!dest || dest.type !== 'folder') return { ok: false, error: 'Destination is not a folder.' };
      if (node.id === destId || isDescendantOf(destId, node.id)) {
        return { ok: false, error: 'A folder cannot be moved into itself.' };
      }
      var path = fsPath(fs, node.id);
      var curParentId = path.length > 1 ? path[path.length - 2].id : null;
      if (curParentId === destId) return { ok: true, node: node, noop: true };
      var moved = renameForDest(node, destId);
      var res;
      try { res = fs.move(moved.id, destId); }
      catch (e) { res = { ok: false, error: 'Move failed' }; }
      if (!resOk(res)) return { ok: false, error: resError(res, 'Move failed.') };
      return { ok: true, node: fsGet(fs, moved.id) || moved };
    }
    function moveToTrash(node) {
      if (isInTrash(node.id)) return false; /* keep the original restore origin */
      var trash = trashFolder(true);
      if (!trash) { notify(ctx, 'Trash unavailable', 'Could not create the Trash folder.'); return false; }
      var path = fsPath(fs, node.id);
      var originId = path.length > 1 ? path[path.length - 2].id : null;
      var res = moveNodeTo(node, trash.id);
      if (!res.ok) { notify(ctx, 'Could not move to Trash', res.error); return false; }
      setTrashOrigin(node.id, originId);
      if (filesClipboard && filesClipboard.id === node.id) filesClipboard = null;
      state.selectedId = null;
      render();
      notify(ctx, 'Moved to Trash', node.name + ' — restore it from Trash in the sidebar.');
      return true;
    }
    function restoreSelected() {
      var node = selectedNode();
      if (!node) return;
      var trash = trashFolder(false);
      var path = fsPath(fs, node.id);
      var parentId = path.length > 1 ? path[path.length - 2].id : null;
      if (!trash || parentId !== trash.id) {
        notify(ctx, 'Nothing to restore', 'Select an item at the top level of Trash.');
        return;
      }
      var originId = trashOrigins()[node.id];
      var origin = originId ? fsGet(fs, originId) : null;
      var root = fsRoot(fs);
      var destId = (origin && origin.type === 'folder' && !isInTrash(origin.id))
        ? origin.id : (root ? root.id : null);
      var res = moveNodeTo(node, destId);
      if (!res.ok) { notify(ctx, 'Could not restore', res.error); return; }
      setTrashOrigin(node.id, null);
      state.selectedId = null;
      render();
      var dest = fsGet(fs, destId);
      notify(ctx, 'Restored', node.name + ' → ' + (dest && root && dest.id === root.id ? 'Home' : (dest ? dest.name : 'Home')));
    }
    function deleteForever(node) {
      uiConfirm({
        title: 'Delete “' + node.name + '” forever?',
        body: node.type === 'folder'
          ? 'The folder and everything inside it will be permanently deleted. This cannot be undone.'
          : 'This file will be permanently deleted. This cannot be undone.',
        danger: true
      }).then(function (yes) {
        if (!yes) return;
        var res;
        try { res = fs.remove(node.id); } catch (e) { res = { ok: false, error: 'Delete failed' }; }
        if (!resOk(res)) { notify(ctx, 'Could not delete', resError(res, 'Delete failed.')); return; }
        setTrashOrigin(node.id, null);
        if (filesClipboard && filesClipboard.id === node.id) filesClipboard = null;
        state.selectedId = null;
        render();
        notify(ctx, 'Deleted forever', node.name);
      });
    }
    function emptyTrash() {
      var trash = trashFolder(false);
      if (!trash) return;
      var kids = fsChildren(fs, trash.id);
      if (!kids.length) { notify(ctx, 'Trash is empty', 'Nothing to empty.'); return; }
      uiConfirm({
        title: 'Empty Trash?',
        body: kids.length + (kids.length === 1 ? ' item' : ' items') +
          ' will be permanently deleted. This cannot be undone.',
        danger: true
      }).then(function (yes) {
        if (!yes) return;
        var failed = 0;
        kids.forEach(function (kid) {
          var res;
          try { res = fs.remove(kid.id); } catch (e) { res = { ok: false }; }
          if (resOk(res)) setTrashOrigin(kid.id, null);
          else failed++;
        });
        state.selectedId = null;
        render();
        notify(ctx, failed ? 'Trash partly emptied' : 'Trash emptied',
          failed ? failed + ' item(s) could not be deleted.' : 'All items permanently deleted.');
      });
    }

    /* ---- Copy / cut / paste (recursive for folders) ---- */
    function copySelected(mode) {
      var node = selectedNode();
      if (!node) return;
      if (isTrashNode(node)) { notify(ctx, 'Not copyable', 'The Trash folder itself cannot be copied or cut.'); return; }
      filesClipboard = { id: node.id, mode: mode, name: node.name };
      render();
      notify(ctx, mode === 'cut' ? 'Cut' : 'Copied',
        node.name + ' — open a folder and tap Paste.');
    }
    function copyRecursive(node, destId, depth) {
      if (depth > 24) return { ok: false, error: 'Folder is nested too deeply to copy.' };
      var name = uniqueName(destId, node.name);
      var res;
      try {
        res = node.type === 'folder'
          ? fs.createFolder(destId, name)
          : fs.createFile(destId, name, fsRead(fs, node));
      } catch (e) { res = { ok: false, error: 'Copy failed' }; }
      if (!resOk(res)) return { ok: false, error: resError(res, 'Copy failed.') };
      var created = resNode(res) || findChild(fs, destId, name);
      if (!created) return { ok: false, error: 'Copy failed.' };
      if (node.type === 'folder') {
        var kids = fsChildren(fs, node.id);
        for (var i = 0; i < kids.length; i++) {
          var sub = copyRecursive(kids[i], created.id, depth + 1);
          if (!sub.ok) return { ok: false, node: created, error: sub.error };
        }
      }
      return { ok: true, node: created };
    }
    function pasteHere() {
      if (!filesClipboard) return;
      if (state.searching) { notify(ctx, 'Clear search first', 'Paste goes into the current folder.'); return; }
      if (isInTrash(state.cwdId)) { notify(ctx, 'Not into Trash', 'Paste into a regular folder instead.'); return; }
      var node = fsGet(fs, filesClipboard.id);
      if (!node) {
        filesClipboard = null;
        render();
        notify(ctx, 'Nothing to paste', 'The copied item no longer exists.');
        return;
      }
      if (filesClipboard.mode === 'cut') {
        var wasInTrash = isInTrash(node.id);
        var moved = moveNodeTo(node, state.cwdId);
        if (!moved.ok) { notify(ctx, 'Could not move', moved.error); return; }
        if (wasInTrash && !moved.noop) setTrashOrigin(node.id, null);
        filesClipboard = null;
        state.selectedId = moved.node ? moved.node.id : null;
        render();
        notify(ctx, moved.noop ? 'Already here' : 'Moved', node.name);
        return;
      }
      if (node.type === 'folder' && isDescendantOf(state.cwdId, node.id)) {
        notify(ctx, 'Cannot copy into itself', 'Choose a folder outside “' + node.name + '”.');
        return;
      }
      var copied = copyRecursive(node, state.cwdId, 0);
      if (!copied.ok) {
        notify(ctx, 'Copy incomplete', copied.error || 'Copy failed.');
        render();
        return;
      }
      state.selectedId = copied.node ? copied.node.id : null;
      render();
      notify(ctx, 'Pasted', (copied.node ? copied.node.name : node.name) +
        ' — clipboard kept, Paste again for another copy.');
    }

    /* ---- Drag & drop move (mouse/pen; Copy/Cut/Paste is the touch path) ---- */
    var dragId = null;
    function clearDropMarks() {
      el.querySelectorAll('.is-drop-target').forEach(function (n) {
        n.classList.remove('is-drop-target');
      });
    }
    function makeDraggable(item, node) {
      if (isTrashNode(node)) return;
      item.draggable = true;
      item.addEventListener('dragstart', function (e) {
        dragId = node.id;
        state.selectedId = node.id;
        try {
          e.dataTransfer.setData('text/plain', node.id);
          e.dataTransfer.effectAllowed = 'move';
        } catch (err) { /* dragId carries it */ }
      });
      item.addEventListener('dragend', function () {
        dragId = null;
        clearDropMarks();
        render(); /* sync selection if the drag was cancelled */
      });
    }
    function makeDropTarget(target, destId, opts) {
      opts = opts || {};
      target.addEventListener('dragover', function (e) {
        if (!dragId || dragId === destId) return;
        e.preventDefault();
        try { e.dataTransfer.dropEffect = 'move'; } catch (err) { /* ignore */ }
        target.classList.add('is-drop-target');
      });
      target.addEventListener('dragleave', function () {
        target.classList.remove('is-drop-target');
      });
      target.addEventListener('drop', function (e) {
        if (!dragId) return;
        e.preventDefault();
        e.stopPropagation();
        var node = fsGet(fs, dragId);
        dragId = null;
        clearDropMarks();
        if (!node) return;
        if (opts.trash) { moveToTrash(node); return; }
        var dest = typeof destId === 'function' ? destId() : destId;
        if (!dest || isInTrash(dest)) return;
        var wasInTrash = isInTrash(node.id);
        var res = moveNodeTo(node, dest);
        if (!res.ok) { notify(ctx, 'Could not move', res.error); return; }
        if (res.noop) return;
        if (wasInTrash) setTrashOrigin(node.id, null);
        if (filesClipboard && filesClipboard.id === node.id && filesClipboard.mode === 'cut') {
          filesClipboard = null;
        }
        state.selectedId = node.id;
        render();
        var destNode = fsGet(fs, dest);
        notify(ctx, 'Moved', node.name + ' → ' + (destNode ? destNode.name : 'folder'));
      });
    }

    function newItem(isFolder) {
      if (state.searching) {
        notify(ctx, 'Clear search first', 'New items are created in the current folder.');
        return;
      }
      if (isInTrash(state.cwdId)) {
        notify(ctx, 'Not in Trash', 'Create new items in a regular folder.');
        return;
      }
      var parentId = state.cwdId;
      uiPrompt({
        title: isFolder ? 'New Folder' : 'New File',
        label: isFolder ? 'Folder name' : 'File name (e.g. notes.txt)',
        value: uniqueName(parentId, isFolder ? 'Untitled Folder' : 'untitled.txt')
      }).then(function (name) {
        if (name == null) return;
        name = name.trim();
        if (!name) { notify(ctx, 'Name needed', 'Give the ' + (isFolder ? 'folder' : 'file') + ' a name.'); return; }
        var res;
        try {
          res = isFolder ? fs.createFolder(parentId, name) : fs.createFile(parentId, name, '');
        } catch (e) { res = { ok: false, error: 'Create failed' }; }
        if (!resOk(res)) {
          notify(ctx, 'Could not create', resError(res, 'That name may already be taken.'));
          return;
        }
        var node = resNode(res) || findChild(fs, parentId, name);
        if (node) state.selectedId = node.id;
        render();
        notify(ctx, isFolder ? 'Folder created' : 'File created', name);
      });
    }

    function renameSelected() {
      var node = selectedNode();
      if (!node) return;
      var root = fsRoot(fs);
      if (root && node.id === root.id) { notify(ctx, 'Cannot rename', 'The root folder keeps its name.'); return; }
      if (isTrashNode(node)) { notify(ctx, 'Cannot rename', 'The Trash folder keeps its name.'); return; }
      uiPrompt({ title: 'Rename', label: 'New name', value: node.name }).then(function (name) {
        if (name == null) return;
        name = name.trim();
        if (!name || name === node.name) return;
        var res;
        try { res = fs.rename(node.id, name); } catch (e) { res = { ok: false, error: 'Rename failed' }; }
        if (!resOk(res)) notify(ctx, 'Could not rename', resError(res, 'That name may already be taken.'));
        render();
      });
    }

    function deleteSelected() {
      var node = selectedNode();
      if (!node) return;
      var root = fsRoot(fs);
      if (root && node.id === root.id) { notify(ctx, 'Cannot delete', 'The root folder cannot be deleted.'); return; }
      if (isTrashNode(node)) {
        notify(ctx, 'Trash stays', 'Use Empty Trash to permanently delete its contents.');
        return;
      }
      /* Inside Trash, Delete is the permanent step; everywhere else it
         moves the item to Trash, where Restore can bring it back. */
      if (isInTrash(node.id)) { deleteForever(node); return; }
      moveToTrash(node);
    }

    function itemMenu(e, node) {
      e.preventDefault();
      state.selectedId = node.id;
      render();
      var inTrash = isInTrash(node.id) && !isTrashNode(node);
      var items = [
        { label: 'Open', action: function () { openNode(node); } },
        { label: 'Rename…', action: function () { renameSelected(); } },
        { label: 'Copy', action: function () { copySelected('copy'); } },
        { label: 'Cut', action: function () { copySelected('cut'); } }
      ];
      if (filesClipboard && !state.searching && !isInTrash(state.cwdId)) {
        items.push({ label: 'Paste Here', action: function () { pasteHere(); } });
      }
      if (inTrash) {
        items.push({ label: 'Restore', action: function () { restoreSelected(); } });
        items.push({ label: 'Delete Forever…', danger: true, action: function () { deleteSelected(); } });
      } else {
        items.push({ label: 'Move to Trash', danger: true, action: function () { deleteSelected(); } });
      }
      uiMenu(e.clientX, e.clientY, items, el);
    }

    function renderSidebar() {
      sidebar.innerHTML = '';
      sidebar.appendChild(h('div', 'files-side-title', 'Places'));
      var root = fsRoot(fs);
      var places = [{ name: 'Home', icon: 'home', node: root }];
      PLACES.forEach(function (name) {
        places.push({
          name: name,
          icon: PLACE_ICONS[name] || 'folder',
          node: root ? findChild(fs, root.id, name) : null
        });
      });
      places.push({ name: 'Trash', icon: 'trash', node: trashFolder(false), isTrash: true });
      places.forEach(function (place) {
        var b = btn(null, 'files-place' + (!state.searching && place.node && place.node.id === state.cwdId ? ' is-active' : ''),
          function () {
            if (place.isTrash) {
              var trash = trashFolder(true);
              if (trash) navigate(trash.id);
              else notify(ctx, 'Trash unavailable', 'Could not create the Trash folder.');
            } else if (place.node) navigate(place.node.id);
            else notify(ctx, 'Place unavailable', place.name + ' does not exist yet.');
          }, 'Open ' + place.name);
        b.appendChild(iconEl(place.icon, 18));
        b.appendChild(h('span', 'files-place-name', place.name));
        if (place.isTrash && place.node) {
          var count = fsChildren(fs, place.node.id).length;
          if (count) b.appendChild(h('span', 'tasks-count', String(count)));
        }
        if (place.isTrash) makeDropTarget(b, null, { trash: true });
        else if (place.node) makeDropTarget(b, place.node.id);
        sidebar.appendChild(b);
      });
      if (fs && typeof fs.usageBytes === 'function') {
        var usage = h('div', 'files-side-title');
        try { usage.textContent = 'Storage · ' + fmtBytes(fs.usageBytes()); } catch (e) { usage.textContent = ''; }
        sidebar.appendChild(h('div', 'files-spacer'));
        sidebar.appendChild(usage);
      }
    }

    function renderCrumbs() {
      crumbs.innerHTML = '';
      if (state.searching) {
        crumbs.appendChild(h('span', 'files-crumb is-current', 'Search: “' + state.query + '”'));
        crumbs.appendChild(btn('Clear search', 'btn btn-ghost', function () {
          state.searching = false;
          state.query = '';
          searchInput.value = '';
          state.selectedId = null;
          render();
        }));
        return;
      }
      var path = fsPath(fs, state.cwdId);
      if (!path.length) path = [fsGet(fs, state.cwdId)].filter(Boolean);
      path.forEach(function (node, i) {
        if (i > 0) crumbs.appendChild(h('span', 'files-crumb-sep', '›'));
        var isLast = i === path.length - 1;
        var label = i === 0 ? 'Home' : node.name;
        var b = btn(label, 'files-crumb' + (isLast ? ' is-current' : ''), function () {
          if (node.id) navigate(node.id);
        }, 'Go to ' + label);
        if (node.id && !isLast) {
          if (isTrashNode(node)) makeDropTarget(b, null, { trash: true });
          else makeDropTarget(b, node.id);
        }
        crumbs.appendChild(b);
      });
    }

    function renderItems(items) {
      itemsWrap.innerHTML = '';
      if (!items.length) {
        var empty = h('div', 'files-empty');
        empty.appendChild(iconEl(state.searching ? 'search' : 'folder', 36));
        empty.appendChild(h('div', null, state.searching
          ? 'No files match “' + state.query + '”.'
          : isTrashNode(fsGet(fs, state.cwdId)) ? 'Trash is empty.'
          : 'This folder is empty.'));
        if (!state.searching && !isInTrash(state.cwdId)) {
          empty.appendChild(btn('New Folder', 'btn', function () { newItem(true); }));
          empty.appendChild(btn('New File', 'btn', function () { newItem(false); }));
        }
        itemsWrap.appendChild(empty);
        return;
      }
      var container = h('div', state.view === 'grid' ? 'files-grid' : 'files-list');
      items.forEach(function (node) {
        var selected = node.id === state.selectedId;
        var item;
        if (state.view === 'grid') {
          item = btn(null, 'files-card' + (selected ? ' is-selected' : ''), null,
            node.name + (node.type === 'folder' ? ' folder' : ' file'));
          var ic = iconEl(fileIconName(node), 40);
          ic.classList.add('files-card-icon');
          item.appendChild(ic);
          item.appendChild(h('span', 'files-card-name', node.name));
          item.appendChild(h('span', 'files-card-meta',
            node.type === 'folder'
              ? fsChildren(fs, node.id).length + ' items'
              : fmtBytes(nodeSize(fs, node) || 0)));
        } else {
          item = btn(null, 'files-row' + (selected ? ' is-selected' : ''), null,
            node.name + (node.type === 'folder' ? ' folder' : ' file'));
          item.appendChild(iconEl(fileIconName(node), 20));
          item.appendChild(h('span', 'files-row-name', node.name));
          item.appendChild(h('span', 'files-row-meta',
            node.type === 'folder' ? 'Folder' : fmtBytes(nodeSize(fs, node) || 0)));
          item.appendChild(h('span', 'files-row-meta', fmtDate(node.modified || node.created)));
        }
        item.setAttribute('aria-pressed', selected ? 'true' : 'false');
        /* Single tap: folders navigate immediately (Round 1 rule);
           files select + preview with a prominent Open button. */
        item.addEventListener('click', function () {
          if (node.type === 'folder') { openNode(node); return; }
          if (state.selectedId === node.id) { openNode(node); return; }
          state.selectedId = node.id;
          render();
        });
        item.addEventListener('contextmenu', function (e) { itemMenu(e, node); });
        makeDraggable(item, node);
        if (node.type === 'folder') {
          if (isTrashNode(node)) makeDropTarget(item, null, { trash: true });
          else makeDropTarget(item, node.id);
        }
        container.appendChild(item);
      });
      itemsWrap.appendChild(container);
    }

    function renderPreview() {
      preview.innerHTML = '';
      var node = selectedNode();
      preview.classList.toggle('has-selection', !!node);
      if (!node) {
        preview.appendChild(h('div', 'files-preview-icon'));
        preview.firstChild.appendChild(iconEl('folder', 44));
        preview.appendChild(h('div', 'files-preview-name', 'Nothing selected'));
        preview.appendChild(h('p', 'files-card-meta', 'Select a file or folder to preview it here. Tap a folder to enter it; tap a file to preview, tap again to open.'));
        return;
      }
      var ext = extOf(node.name);
      var content = node.type === 'file' ? fsRead(fs, node) : '';
      if (node.type === 'file' && ['png', 'jpg', 'jpeg', 'gif', 'webp'].indexOf(ext) >= 0 &&
          /^data:image\//.test(content)) {
        var img = h('img', 'files-preview-img');
        img.src = content;
        img.alt = node.name;
        preview.appendChild(img);
      } else {
        var icWrap = h('div', 'files-preview-icon');
        icWrap.appendChild(iconEl(fileIconName(node), 48));
        preview.appendChild(icWrap);
      }
      preview.appendChild(h('div', 'files-preview-name', node.name));
      var meta = h('div', 'files-preview-meta');
      function metaRow(k, v) {
        meta.appendChild(h('span', null, k));
        meta.appendChild(h('span', null, v));
      }
      metaRow('Kind', node.type === 'folder' ? 'Folder' : (ext ? ext.toUpperCase() + ' file' : 'File'));
      if (node.type === 'folder') metaRow('Items', String(fsChildren(fs, node.id).length));
      else metaRow('Size', fmtBytes(nodeSize(fs, node) || 0));
      if (node.created) metaRow('Created', fmtDate(node.created));
      if (node.modified) metaRow('Modified', fmtDate(node.modified));
      var path = fsPath(fs, node.id).map(function (n, i) { return i === 0 ? 'Home' : n.name; }).join(' / ');
      if (path) metaRow('Where', path);
      preview.appendChild(meta);

      if (node.type === 'file' && content && !/^data:/.test(content)) {
        var pre = h('pre', 'files-preview-text', content.slice(0, 2000) + (content.length > 2000 ? '\n…' : ''));
        preview.appendChild(pre);
      }

      var actions = h('div', 'files-preview-actions');
      actions.appendChild(btn(node.type === 'folder' ? 'Open Folder' : 'Open', 'btn btn-primary',
        function () { openNode(node); }));
      actions.appendChild(btn('Rename…', 'btn', function () { renameSelected(); }));
      actions.appendChild(btn('Copy', 'btn', function () { copySelected('copy'); }));
      actions.appendChild(btn('Cut', 'btn', function () { copySelected('cut'); }));
      if (isInTrash(node.id) && !isTrashNode(node)) {
        actions.appendChild(btn('Restore', 'btn', function () { restoreSelected(); }));
      }
      var del = btn(isInTrash(node.id) && !isTrashNode(node) ? 'Delete Forever…' : 'Move to Trash',
        'btn btn-ghost', function () { deleteSelected(); });
      del.setAttribute('data-destructive', '1');
      actions.appendChild(del);
      preview.appendChild(actions);
    }

    function render() {
      if (state.closed) return;
      if (!fsGet(fs, state.cwdId)) {
        var root = fsRoot(fs);
        state.cwdId = root ? root.id : null;
      }
      var items = currentItems();
      if (state.selectedId && !items.some(function (n) { return n.id === state.selectedId; }) &&
          !fsGet(fs, state.selectedId)) {
        state.selectedId = null;
      }
      renderSidebar();
      renderCrumbs();
      renderItems(items);
      renderPreview();
      var selNode = selectedNode();
      var hasSel = !!selNode;
      var inTrashView = isInTrash(state.cwdId);
      renameBtn.disabled = !hasSel;
      deleteBtn.disabled = !hasSel;
      deleteBtn.textContent = inTrashView ? 'Delete Forever' : 'Delete';
      copyBtn.disabled = !hasSel || isTrashNode(selNode);
      cutBtn.disabled = !hasSel || isTrashNode(selNode);
      pasteBtn.disabled = !filesClipboard || state.searching || inTrashView;
      pasteBtn.textContent = filesClipboard
        ? 'Paste ' + (filesClipboard.name.length > 24
            ? filesClipboard.name.slice(0, 23) + '…' : filesClipboard.name)
        : 'Paste';
      pasteBtn.title = filesClipboard
        ? (filesClipboard.mode === 'cut' ? 'Move ' : 'Copy ') + filesClipboard.name + ' here'
        : 'Paste';
      restoreBtn.style.display = inTrashView ? '' : 'none';
      var trash = trashFolder(false);
      var trashParent = selNode && trash
        ? fsPath(fs, selNode.id).slice(-2, -1)[0] : null;
      restoreBtn.disabled = !(trashParent && trashParent.id === trash.id);
      emptyTrashBtn.style.display = inTrashView ? '' : 'none';
      emptyTrashBtn.disabled = !(trash && fsChildren(fs, trash.id).length);
      newFolderBtn.disabled = inTrashView;
      newFileBtn.disabled = inTrashView;
      openBtn.disabled = !hasSel;
      backBtn.disabled = state.histIdx <= 0;
      fwdBtn.disabled = state.histIdx >= state.history.length - 1;
      var pathLen = fsPath(fs, state.cwdId).length;
      upBtn.disabled = state.searching || pathLen <= 1;
      gridBtn.setAttribute('aria-pressed', state.view === 'grid' ? 'true' : 'false');
      listBtn.setAttribute('aria-pressed', state.view === 'list' ? 'true' : 'false');
      gridBtn.classList.toggle('is-active', state.view === 'grid');
      listBtn.classList.toggle('is-active', state.view === 'list');
      var folders = items.filter(function (n) { return n.type === 'folder'; }).length;
      status.innerHTML = '';
      status.appendChild(h('span', null, items.length + (items.length === 1 ? ' item' : ' items') +
        (folders ? ' · ' + folders + (folders === 1 ? ' folder' : ' folders') : '')));
      var sel = selectedNode();
      if (sel) status.appendChild(h('span', null, 'Selected: ' + sel.name));
      if (filesClipboard) {
        status.appendChild(h('span', 'files-clipboard',
          (filesClipboard.mode === 'cut' ? 'Cut: ' : 'Copied: ') + filesClipboard.name +
          ' — open a folder and Paste'));
      }
      if (inTrashView) {
        status.appendChild(h('span', null, 'Restore returns items to where they were deleted from'));
      }
      if (ctx.win && typeof ctx.win.setTitle === 'function') {
        var cur = fsGet(fs, state.cwdId);
        var root2 = fsRoot(fs);
        ctx.win.setTitle(state.searching ? 'Files — Search'
          : (cur && root2 && cur.id !== root2.id ? 'Files — ' + cur.name : 'Files'));
      }
    }

    el.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      var mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'c' && state.selectedId) { e.preventDefault(); copySelected('copy'); }
      else if (mod && e.key.toLowerCase() === 'x' && state.selectedId) { e.preventDefault(); copySelected('cut'); }
      else if (mod && e.key.toLowerCase() === 'v' && filesClipboard) { e.preventDefault(); pasteHere(); }
      else if (e.key === 'Enter' && state.selectedId) { e.preventDefault(); openSelected(); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedId) {
        e.preventDefault(); deleteSelected();
      } else if (e.key === 'F2' && state.selectedId) { e.preventDefault(); renameSelected(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        var items = currentItems();
        if (!items.length) return;
        e.preventDefault();
        var idx = items.findIndex(function (n) { return n.id === state.selectedId; });
        var delta = (e.key === 'ArrowDown' || e.key === 'ArrowRight') ? 1 : -1;
        idx = idx < 0 ? 0 : Math.max(0, Math.min(items.length - 1, idx + delta));
        state.selectedId = items[idx].id;
        render();
        var selEl = itemsWrap.querySelector('.is-selected');
        if (selEl) selEl.focus();
      }
    });

    /* Dropping on empty space moves the item into the current folder
       (mainly useful when dragging out of search results). */
    makeDropTarget(itemsWrap, function () { return state.cwdId; });

    function applyArgs(args) {
      if (!args) return;
      if (args.folderId) { navigate(args.folderId); return; }
      if (args.fileId) {
        var node = fsGet(fs, args.fileId);
        if (!node) { render(); return; }
        if (node.type === 'folder') { navigate(node.id); return; }
        var path = fsPath(fs, node.id);
        if (path.length > 1 && path[path.length - 2].id) {
          state.cwdId = path[path.length - 2].id;
          state.history = state.history.slice(0, state.histIdx + 1);
          state.history.push(state.cwdId);
          state.histIdx = state.history.length - 1;
        } else if (node.parentId) {
          state.cwdId = node.parentId;
        }
        state.searching = false;
        state.query = '';
        searchInput.value = '';
        state.selectedId = node.id;
        render();
      }
    }

    var offChange = onFsChange(fs, function () { render(); });

    if (state.cwdId) { state.history = [state.cwdId]; state.histIdx = 0; }
    applyArgs(ctx.args);
    render();

    return {
      el: el,
      onArgs: function (args) { applyArgs(args); },
      onClose: function () {
        state.closed = true;
        clearTimeout(searchTimer);
        if (offChange) offChange();
      }
    };
  }

  /* ====================================================== TEXT EDITOR */

  var TEXT_EXTS = ['txt', 'md', 'json', 'html', 'htm', 'css', 'js', 'csv', 'log', 'xml', 'yml', 'yaml', ''];

  function createEditor(ctx) {
    ensureStyles();
    var fs = fsOf(ctx);
    var fontSize = Number(settingsGet(ctx, 'editor.fontSize', 14));
    if (!(fontSize >= 12 && fontSize <= 22)) fontSize = 14;
    var state = {
      tabs: [], activeKey: null, closed: false, pickerOpen: false, findOpen: false,
      preview: !!settingsGet(ctx, 'editor.preview', false),
      wrap: settingsGet(ctx, 'editor.wrap', true) !== false,
      fontSize: fontSize
    };

    var el = h('div', 'editor-root');
    var toolbar = h('div', 'toolbar editor-toolbar');
    var tabsBar = h('div', 'editor-tabs');
    tabsBar.setAttribute('role', 'tablist');
    var picker = h('div', 'editor-picker');
    picker.style.display = 'none';
    var findbar = h('div', 'editor-findbar');
    findbar.style.display = 'none';
    var wrap = h('div', 'editor-wrap');
    var gutter = h('div', 'editor-gutter');
    gutter.setAttribute('aria-hidden', 'true');
    var area = h('textarea', 'editor-area');
    area.setAttribute('aria-label', 'Document text');
    area.spellcheck = false;
    area.placeholder = 'Start typing…';
    var preview = h('div', 'editor-preview');
    preview.setAttribute('aria-label', 'Markdown preview');
    preview.style.display = 'none';
    wrap.appendChild(gutter);
    wrap.appendChild(area);
    wrap.appendChild(preview);
    var status = h('div', 'editor-status');
    el.appendChild(toolbar);
    el.appendChild(tabsBar);
    el.appendChild(picker);
    el.appendChild(findbar);
    el.appendChild(wrap);
    el.appendChild(status);

    var newBtn = btn('New', 'btn', function () { newTab(); });
    var openBtn = btn('Open…', 'btn', function () { togglePicker(); });
    var saveBtn = btn('Save', 'btn btn-primary', function () { saveActive(false); });
    var saveAsBtn = btn('Save As…', 'btn', function () { saveActive(true); });
    var findBtn = btn('Find', 'btn btn-ghost', function () { toggleFind(); });
    var previewBtn = btn('Preview', 'btn btn-ghost', function () { togglePreview(); });
    previewBtn.title = 'Toggle markdown preview';
    var wrapBtn = btn('Wrap', 'btn btn-ghost', function () { toggleWrap(); });
    wrapBtn.title = 'Toggle word wrap';
    var fontDownBtn = btn('A−', 'btn btn-ghost', function () { setFontSize(state.fontSize - 1); },
      'Decrease font size');
    var fontSizeLabel = h('span', 'editor-fontsize', state.fontSize + 'px');
    var fontUpBtn = btn('A+', 'btn btn-ghost', function () { setFontSize(state.fontSize + 1); },
      'Increase font size');
    toolbar.appendChild(newBtn);
    toolbar.appendChild(openBtn);
    toolbar.appendChild(saveBtn);
    toolbar.appendChild(saveAsBtn);
    toolbar.appendChild(findBtn);
    toolbar.appendChild(previewBtn);
    toolbar.appendChild(wrapBtn);
    toolbar.appendChild(fontDownBtn);
    toolbar.appendChild(fontSizeLabel);
    toolbar.appendChild(fontUpBtn);
    toolbar.appendChild(h('div', 'editor-spacer'));
    var dirtyLabel = h('span', 'editor-dirty-label', '');
    toolbar.appendChild(dirtyLabel);

    /* find / replace bar */
    var findInput = h('input', 'editor-input');
    findInput.type = 'text';
    findInput.placeholder = 'Find';
    findInput.setAttribute('aria-label', 'Find text');
    var replaceInput = h('input', 'editor-input');
    replaceInput.type = 'text';
    replaceInput.placeholder = 'Replace with';
    replaceInput.setAttribute('aria-label', 'Replace with');
    var findCount = h('span', 'editor-find-count', '');
    var caseBtn = btn('Aa', 'btn btn-ghost', function () {
      state.matchCase = !state.matchCase;
      caseBtn.setAttribute('aria-pressed', state.matchCase ? 'true' : 'false');
      caseBtn.classList.toggle('is-active', !!state.matchCase);
      updateFindCount();
    }, 'Match case');
    caseBtn.setAttribute('aria-pressed', 'false');
    findbar.appendChild(findInput);
    findbar.appendChild(btn('Find Next', 'btn', function () { findNext(); }));
    findbar.appendChild(replaceInput);
    findbar.appendChild(btn('Replace', 'btn', function () { replaceOne(); }));
    findbar.appendChild(btn('Replace All', 'btn', function () { replaceAll(); }));
    findbar.appendChild(caseBtn);
    findbar.appendChild(findCount);
    findbar.appendChild(h('div', 'editor-spacer'));
    findbar.appendChild(iconBtn('x', 'Close find bar', 'btn btn-icon', function () { toggleFind(false); }));

    function activeTab() {
      for (var i = 0; i < state.tabs.length; i++) {
        if (state.tabs[i].key === state.activeKey) return state.tabs[i];
      }
      return null;
    }
    function isDirty(tab) { return tab && tab.content !== tab.savedContent; }
    function anyDirty() { return state.tabs.some(isDirty); }

    function syncFromArea() {
      var tab = activeTab();
      if (tab) tab.content = area.value;
    }

    /* Safe markdown subset for Preview: everything is HTML-escaped first,
       then headings/lists/quotes/code/emphasis/links (http/https only)
       are layered on. Raw HTML in the document can never inject markup. */
    function mdInline(escaped) {
      var codes = [];
      var s = escaped.replace(/`([^`]+)`/g, function (m, code) {
        codes.push(code);
        return '\u0000' + (codes.length - 1) + '\u0000';
      });
      s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
        '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
      s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
      s = s.replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>');
      s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
      return s.replace(/\u0000(\d+)\u0000/g, function (m, i) {
        return '<code>' + codes[Number(i)] + '</code>';
      });
    }
    function renderMarkdown(text) {
      var lines = String(text || '').split('\n');
      var out = [];
      var para = [];
      var listType = null;
      var inCode = false;
      var codeBuf = [];
      function flushPara() {
        if (para.length) {
          out.push('<p>' + para.map(function (l) { return mdInline(esc(l)); }).join('<br>') + '</p>');
          para = [];
        }
      }
      function flushList() {
        if (listType) { out.push('</' + listType + '>'); listType = null; }
      }
      lines.forEach(function (line) {
        if (/^\s*```/.test(line)) {
          if (inCode) {
            out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>');
            codeBuf = [];
            inCode = false;
          } else {
            flushPara(); flushList();
            inCode = true;
          }
          return;
        }
        if (inCode) { codeBuf.push(line); return; }
        var heading = /^(#{1,6})\s+(.*)$/.exec(line);
        if (heading) {
          flushPara(); flushList();
          var level = heading[1].length;
          out.push('<h' + level + '>' + mdInline(esc(heading[2].trim())) + '</h' + level + '>');
          return;
        }
        if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
          flushPara(); flushList();
          out.push('<hr>');
          return;
        }
        var quote = /^\s*>\s?(.*)$/.exec(line);
        if (quote) {
          flushPara(); flushList();
          out.push('<blockquote>' + mdInline(esc(quote[1])) + '</blockquote>');
          return;
        }
        var ul = /^\s*[-*+]\s+(.*)$/.exec(line);
        var ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
        if (ul || ol) {
          flushPara();
          var want = ul ? 'ul' : 'ol';
          if (listType !== want) { flushList(); out.push('<' + want + '>'); listType = want; }
          out.push('<li>' + mdInline(esc((ul || ol)[1])) + '</li>');
          return;
        }
        if (!line.trim()) { flushPara(); flushList(); return; }
        flushList();
        para.push(line);
      });
      if (inCode) out.push('<pre><code>' + esc(codeBuf.join('\n')) + '</code></pre>');
      flushPara(); flushList();
      return out.join('\n');
    }
    function renderPreview() {
      if (!state.preview) return;
      var html = renderMarkdown(area.value.slice(0, 200000));
      preview.innerHTML = html ||
        '<p class="editor-preview-empty">Nothing to preview yet — type some markdown, e.g. # Heading or **bold**.</p>';
    }
    function applyEditorPrefs() {
      area.style.fontSize = state.fontSize + 'px';
      gutter.style.fontSize = state.fontSize + 'px';
      preview.style.fontSize = (state.fontSize + 1) + 'px';
      area.style.whiteSpace = state.wrap ? 'pre-wrap' : 'pre';
      area.style.overflowX = state.wrap ? 'hidden' : 'auto';
      area.wrap = state.wrap ? 'soft' : 'off';
      preview.style.display = state.preview ? '' : 'none';
      wrap.classList.toggle('is-preview', state.preview);
      previewBtn.setAttribute('aria-pressed', state.preview ? 'true' : 'false');
      previewBtn.classList.toggle('is-active', state.preview);
      wrapBtn.setAttribute('aria-pressed', state.wrap ? 'true' : 'false');
      wrapBtn.classList.toggle('is-active', state.wrap);
      fontSizeLabel.textContent = state.fontSize + 'px';
      fontDownBtn.disabled = state.fontSize <= 12;
      fontUpBtn.disabled = state.fontSize >= 22;
      renderPreview();
      renderGutter();
    }
    function togglePreview(force) {
      state.preview = force != null ? !!force : !state.preview;
      settingsSet(ctx, 'editor.preview', state.preview);
      applyEditorPrefs();
    }
    function toggleWrap() {
      state.wrap = !state.wrap;
      settingsSet(ctx, 'editor.wrap', state.wrap);
      applyEditorPrefs();
    }
    function setFontSize(px) {
      state.fontSize = Math.max(12, Math.min(22, px));
      settingsSet(ctx, 'editor.fontSize', state.fontSize);
      applyEditorPrefs();
    }

    function renderTabs() {
      tabsBar.innerHTML = '';
      state.tabs.forEach(function (tab) {
        var t = btn(null, 'editor-tab' + (tab.key === state.activeKey ? ' is-active' : ''), null,
          'Tab: ' + tab.name + (isDirty(tab) ? ' (unsaved changes)' : ''));
        t.setAttribute('role', 'tab');
        t.setAttribute('aria-selected', tab.key === state.activeKey ? 'true' : 'false');
        var dot = h('span', 'editor-tab-dot' + (isDirty(tab) ? ' is-dirty' : ''));
        t.appendChild(dot);
        t.appendChild(h('span', 'editor-tab-name', tab.name));
        var close = btn('×', 'editor-tab-close', null, 'Close ' + tab.name);
        close.addEventListener('click', function (e) {
          e.stopPropagation();
          closeTab(tab.key);
        });
        t.appendChild(close);
        t.addEventListener('click', function () { activateTab(tab.key); });
        tabsBar.appendChild(t);
      });
    }

    function renderStatus() {
      var tab = activeTab();
      var text = area.value;
      var words = text.trim() ? text.trim().split(/\s+/).length : 0;
      var lines = text ? text.split('\n').length : 1;
      var upto = text.slice(0, area.selectionStart || 0);
      var line = upto.split('\n').length;
      var col = upto.length - upto.lastIndexOf('\n');
      status.innerHTML = '';
      status.appendChild(h('span', null, words + (words === 1 ? ' word' : ' words')));
      status.appendChild(h('span', null, text.length + (text.length === 1 ? ' character' : ' characters')));
      status.appendChild(h('span', null, lines + (lines === 1 ? ' line' : ' lines')));
      status.appendChild(h('span', null, 'Ln ' + line + ', Col ' + col));
      status.appendChild(h('span', null, state.fontSize + 'px · Wrap ' + (state.wrap ? 'on' : 'off') +
        (state.preview ? ' · Preview on' : '')));
      if (tab) {
        status.appendChild(h('span', null, isDirty(tab) ? 'Unsaved changes' : 'Saved'));
        if (tab.fileId) {
          var path = fsPath(fs, tab.fileId).map(function (n, i) { return i === 0 ? 'Home' : n.name; }).join(' / ');
          if (path) status.appendChild(h('span', null, path));
        }
      }
      dirtyLabel.textContent = tab && isDirty(tab) ? '● Unsaved' : '';
      saveBtn.disabled = !tab;
      saveAsBtn.disabled = !tab;
      if (ctx.win && typeof ctx.win.setTitle === 'function') {
        ctx.win.setTitle(tab ? 'Text Editor — ' + tab.name + (isDirty(tab) ? ' •' : '') : 'Text Editor');
      }
    }

    function renderGutter() {
      var lines = Math.max(1, area.value.split('\n').length);
      var out = [];
      for (var i = 1; i <= lines; i++) out.push(i);
      gutter.textContent = out.join('\n');
      gutter.scrollTop = area.scrollTop;
    }

    function renderAll() {
      renderTabs();
      renderGutter();
      renderStatus();
      renderPreview();
      updateFindCount();
    }

    function activateTab(key) {
      syncFromArea();
      state.activeKey = key;
      var tab = activeTab();
      area.value = tab ? tab.content : '';
      area.scrollTop = 0;
      renderAll();
    }

    function addTab(tab) {
      syncFromArea();
      state.tabs.push(tab);
      state.activeKey = tab.key;
      area.value = tab.content;
      renderAll();
      area.focus();
      return tab;
    }

    function newTab(content, name) {
      var untitled = state.tabs.filter(function (t) { return !t.fileId; }).length;
      return addTab({
        key: uid('tab'),
        fileId: null,
        name: name || (untitled ? 'Untitled ' + (untitled + 1) + '.txt' : 'Untitled.txt'),
        content: content || '',
        savedContent: content || ''
      });
    }

    function openFile(fileId) {
      var existing = null;
      state.tabs.forEach(function (t) { if (t.fileId === fileId) existing = t; });
      if (existing) { activateTab(existing.key); return true; }
      var node = fsGet(fs, fileId);
      if (!node || node.type !== 'file') {
        notify(ctx, 'File not found', 'That file no longer exists.');
        return false;
      }
      var content = fsRead(fs, node);
      if (/^data:/.test(content)) {
        notify(ctx, 'Not a text file', '“' + node.name + '” cannot be edited as text.');
        return false;
      }
      addTab({
        key: uid('tab'), fileId: node.id, name: node.name,
        content: content, savedContent: content
      });
      return true;
    }

    function closeTab(key) {
      var tab = null;
      state.tabs.forEach(function (t) { if (t.key === key) tab = t; });
      if (!tab) return;
      syncFromArea();
      function doClose() {
        state.tabs = state.tabs.filter(function (t) { return t.key !== key; });
        if (state.activeKey === key) {
          var next = state.tabs[state.tabs.length - 1];
          state.activeKey = next ? next.key : null;
          area.value = next ? next.content : '';
        }
        if (!state.tabs.length) newTab();
        else renderAll();
      }
      if (isDirty(tab)) {
        uiConfirm({
          title: 'Discard changes to “' + tab.name + '”?',
          body: 'This tab has unsaved changes. Closing it will discard them.',
          danger: true
        }).then(function (yes) { if (yes) doClose(); });
      } else doClose();
    }

    function collectTextFiles() {
      var out = [];
      var root = fsRoot(fs);
      if (!root) return out;
      var stack = [{ node: root, path: 'Home' }];
      var guard = 0;
      while (stack.length && guard++ < 4000) {
        var cur = stack.pop();
        fsChildren(fs, cur.node.id).forEach(function (child) {
          var childPath = cur.path + ' / ' + child.name;
          if (child.type === 'folder') {
            if (cur.path === 'Home' && child.name === 'Trash') return; /* trashed ≠ openable */
            stack.push({ node: child, path: childPath });
          }
          else if (TEXT_EXTS.indexOf(extOf(child.name)) >= 0) {
            out.push({ node: child, path: cur.path });
          }
        });
      }
      out.sort(function (a, b) {
        var ad = a.path.indexOf('Documents') >= 0 ? 0 : 1;
        var bd = b.path.indexOf('Documents') >= 0 ? 0 : 1;
        if (ad !== bd) return ad - bd;
        return a.node.name.localeCompare(b.node.name);
      });
      return out;
    }

    function renderPicker() {
      picker.innerHTML = '';
      picker.appendChild(h('div', 'editor-picker-title', 'Open a file'));
      var files = collectTextFiles();
      if (!files.length) {
        picker.appendChild(h('div', 'files-empty', 'No text files yet. Create one with New, then Save.'));
      }
      files.forEach(function (entry) {
        var row = btn(null, 'editor-picker-row', function () {
          togglePicker(false);
          openFile(entry.node.id);
        }, 'Open ' + entry.node.name);
        row.appendChild(iconEl('text', 18));
        row.appendChild(h('span', null, entry.node.name));
        row.appendChild(h('span', 'editor-picker-path', entry.path));
        row.appendChild(h('span', 'files-row-meta', fmtDate(entry.node.modified || entry.node.created)));
        picker.appendChild(row);
      });
      var closeRow = btn('Cancel', 'btn btn-ghost', function () { togglePicker(false); });
      picker.appendChild(closeRow);
    }

    function togglePicker(force) {
      state.pickerOpen = force != null ? force : !state.pickerOpen;
      picker.style.display = state.pickerOpen ? '' : 'none';
      if (state.pickerOpen) renderPicker();
    }

    function saveActive(saveAs) {
      syncFromArea();
      var tab = activeTab();
      if (!tab) return Promise.resolve(false);
      if (tab.fileId && !saveAs) {
        var res;
        try { res = fs.write(tab.fileId, tab.content); }
        catch (e) { res = { ok: false, error: 'Save failed' }; }
        if (!resOk(res)) {
          notify(ctx, 'Could not save', resError(res, 'Save failed.'));
          return Promise.resolve(false);
        }
        tab.savedContent = tab.content;
        renderAll();
        notify(ctx, 'Saved', tab.name);
        return Promise.resolve(true);
      }
      return uiPrompt({
        title: saveAs ? 'Save As' : 'Save',
        label: 'File name (saved in Documents)',
        value: tab.name
      }).then(function (name) {
        if (name == null) return false;
        name = name.trim();
        if (!name) { notify(ctx, 'Name needed', 'Give the file a name to save it.'); return false; }
        if (!extOf(name)) name += '.txt';
        var docs = documentsFolder(fs);
        if (!docs) { notify(ctx, 'Could not save', 'Documents folder is unavailable.'); return false; }
        var existing = findChild(fs, docs.id, name);
        var res2;
        try {
          res2 = existing ? fs.write(existing.id, tab.content)
                          : fs.createFile(docs.id, name, tab.content);
        } catch (e) { res2 = { ok: false, error: 'Save failed' }; }
        if (!resOk(res2)) {
          notify(ctx, 'Could not save', resError(res2, 'Save failed.'));
          return false;
        }
        var node = resNode(res2) || existing || findChild(fs, docs.id, name);
        if (node) { tab.fileId = node.id; tab.name = node.name; }
        else tab.name = name;
        tab.savedContent = tab.content;
        renderAll();
        notify(ctx, 'Saved', tab.name);
        return true;
      });
    }

    /* find / replace */
    function findMatches() {
      var q = findInput.value;
      if (!q) return [];
      var hay = state.matchCase ? area.value : area.value.toLowerCase();
      var needle = state.matchCase ? q : q.toLowerCase();
      var out = [];
      var idx = hay.indexOf(needle);
      while (idx >= 0) {
        out.push(idx);
        idx = hay.indexOf(needle, idx + Math.max(1, needle.length));
      }
      return out;
    }
    function updateFindCount() {
      if (!state.findOpen) return;
      var q = findInput.value;
      if (!q) { findCount.textContent = ''; return; }
      var n = findMatches().length;
      findCount.textContent = n + (n === 1 ? ' match' : ' matches');
    }
    function findNext() {
      var q = findInput.value;
      if (!q) { findInput.focus(); return; }
      var matches = findMatches();
      if (!matches.length) { findCount.textContent = 'No matches'; return; }
      var from = (area.selectionEnd || 0);
      var next = null;
      for (var i = 0; i < matches.length; i++) {
        if (matches[i] >= from) { next = matches[i]; break; }
      }
      if (next == null) next = matches[0];
      area.focus();
      area.setSelectionRange(next, next + q.length);
      renderStatus();
    }
    function replaceOne() {
      var q = findInput.value;
      if (!q) return;
      var sel = area.value.slice(area.selectionStart, area.selectionEnd);
      var matchesSel = state.matchCase ? sel === q : sel.toLowerCase() === q.toLowerCase();
      if (!matchesSel) { findNext(); return; }
      var start = area.selectionStart;
      area.value = area.value.slice(0, start) + replaceInput.value + area.value.slice(area.selectionEnd);
      syncFromArea();
      area.focus();
      area.setSelectionRange(start, start + replaceInput.value.length);
      renderAll();
    }
    function replaceAll() {
      var q = findInput.value;
      if (!q) return;
      var matches = findMatches();
      if (!matches.length) { findCount.textContent = 'No matches'; return; }
      var out = '';
      var last = 0;
      matches.forEach(function (idx) {
        out += area.value.slice(last, idx) + replaceInput.value;
        last = idx + q.length;
      });
      out += area.value.slice(last);
      area.value = out;
      syncFromArea();
      renderAll();
      notify(ctx, 'Replaced', matches.length + (matches.length === 1 ? ' occurrence' : ' occurrences'));
    }
    function toggleFind(force) {
      state.findOpen = force != null ? force : !state.findOpen;
      findbar.style.display = state.findOpen ? '' : 'none';
      if (state.findOpen) {
        updateFindCount();
        findInput.focus();
        findInput.select();
      } else area.focus();
    }
    findInput.addEventListener('input', updateFindCount);
    findInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); findNext(); }
      if (e.key === 'Escape') toggleFind(false);
    });
    replaceInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); replaceOne(); }
      if (e.key === 'Escape') toggleFind(false);
    });

    area.addEventListener('input', function () {
      syncFromArea();
      renderTabs();
      renderGutter();
      renderStatus();
      renderPreview();
      updateFindCount();
    });
    area.addEventListener('scroll', function () { gutter.scrollTop = area.scrollTop; });
    area.addEventListener('click', renderStatus);
    area.addEventListener('keyup', renderStatus);
    area.addEventListener('keydown', function (e) {
      if (e.key === 'Tab') {
        e.preventDefault();
        var start = area.selectionStart;
        area.value = area.value.slice(0, start) + '  ' + area.value.slice(area.selectionEnd);
        area.setSelectionRange(start + 2, start + 2);
        syncFromArea();
        renderAll();
      }
    });

    el.addEventListener('keydown', function (e) {
      var mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveActive(e.shiftKey);
      } else if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFind(true);
      } else if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        togglePicker(true);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        togglePreview();
      }
    });

    function applyArgs(args) {
      if (args && args.fileId) openFile(args.fileId);
      else if (args && typeof args.content === 'string') newTab(args.content, args.name);
    }

    if (ctx.args && ctx.args.fileId) {
      if (!openFile(ctx.args.fileId)) newTab();
    } else if (ctx.args && typeof ctx.args.content === 'string') {
      newTab(ctx.args.content, ctx.args.name);
    } else {
      /* Start on Welcome.txt when it exists, else a fresh untitled tab. */
      var docs = documentsFolder(fs);
      var welcome = docs ? findChild(fs, docs.id, 'Welcome.txt') : null;
      if (welcome) openFile(welcome.id);
      else newTab();
    }
    applyEditorPrefs();
    renderAll();

    return {
      el: el,
      onArgs: function (args) { applyArgs(args); },
      canClose: function () {
        syncFromArea();
        if (!anyDirty()) return true;
        var names = state.tabs.filter(isDirty).map(function (t) { return t.name; }).join(', ');
        return uiConfirm({
          title: 'Discard unsaved changes?',
          body: 'Unsaved changes in: ' + names + '. Close the editor and discard them?',
          danger: true
        });
      },
      onClose: function () { state.closed = true; }
    };
  }

  /* ============================================================ NOTES */

  var NOTE_COLORS = [
    { id: 'amber', label: 'Amber', value: '#e8a420' },
    { id: 'rose', label: 'Rose', value: '#d64541' },
    { id: 'teal', label: 'Teal', value: '#1f9d8f' },
    { id: 'blue', label: 'Blue', value: '#2f7fd0' },
    { id: 'green', label: 'Green', value: '#4c9a4c' },
    { id: 'slate', label: 'Slate', value: '#7a8794' }
  ];
  function noteColor(id) {
    for (var i = 0; i < NOTE_COLORS.length; i++) {
      if (NOTE_COLORS[i].id === id) return NOTE_COLORS[i].value;
    }
    return NOTE_COLORS[0].value;
  }

  function createNotes(ctx) {
    ensureStyles();
    var fs = fsOf(ctx);
    var fallback = {
      v: 1,
      notes: [{
        id: uid('note'), title: 'Welcome to Notes',
        body: 'Your notes save automatically to Documents/Notes.json.\n\nPin the important ones, give them a color, and search from the list.',
        color: 'amber', pinned: true, created: Date.now(), modified: Date.now()
      }]
    };
    var store = loadJsonStore(fs, 'Notes.json', fallback);
    var data = store.data;
    if (!Array.isArray(data.notes)) data.notes = [];
    data.notes = data.notes.filter(function (n) { return n && typeof n === 'object'; }).map(function (n) {
      return {
        id: n.id || uid('note'),
        title: String(n.title || ''),
        body: String(n.body || ''),
        color: n.color || 'amber',
        pinned: !!n.pinned,
        created: n.created || Date.now(),
        modified: n.modified || n.created || Date.now()
      };
    });

    var sortPref = settingsGet(ctx, 'notes.sort', 'edited');
    if (['edited', 'created', 'title'].indexOf(sortPref) < 0) sortPref = 'edited';
    var state = {
      activeId: null, query: '', closed: false, saveTimer: null, dirty: false,
      sort: sortPref
    };

    var el = h('div', 'notes-root');
    var toolbar = h('div', 'toolbar notes-toolbar');
    var body = h('div', 'notes-body');
    var sidebar = h('div', 'sidebar notes-sidebar');
    var editorPane = h('div', 'notes-editor');
    var status = h('div', 'notes-status');
    body.appendChild(sidebar);
    body.appendChild(editorPane);
    el.appendChild(toolbar);
    el.appendChild(body);
    el.appendChild(status);

    var newBtn = btn('New Note', 'btn btn-primary', function () { createNote(); });
    var pinBtn = btn('Pin', 'btn', function () { togglePin(); });
    var deleteBtn = btn('Delete', 'btn btn-ghost', function () { deleteActive(); });
    deleteBtn.setAttribute('data-destructive', '1');
    var exportBtn = btn('Export', 'btn', function () { exportActive(); });
    exportBtn.title = 'Download this note as a Markdown file';
    var exportAllBtn = btn('Export All', 'btn btn-ghost', function () { exportAll(); });
    exportAllBtn.title = 'Download all notes as one Markdown file';
    toolbar.appendChild(newBtn);
    toolbar.appendChild(pinBtn);
    toolbar.appendChild(exportBtn);
    toolbar.appendChild(exportAllBtn);
    toolbar.appendChild(deleteBtn);
    toolbar.appendChild(h('div', 'notes-spacer'));
    var colorsWrap = h('div', 'notes-colors');
    colorsWrap.setAttribute('role', 'group');
    colorsWrap.setAttribute('aria-label', 'Note color');
    toolbar.appendChild(colorsWrap);
    var savedLabel = h('span', 'notes-saved-label', 'Saved');
    toolbar.appendChild(savedLabel);

    var searchInput = h('input', 'notes-input notes-search');
    searchInput.type = 'search';
    searchInput.placeholder = 'Search notes';
    searchInput.setAttribute('aria-label', 'Search notes');
    searchInput.addEventListener('input', function () {
      state.query = searchInput.value.trim().toLowerCase();
      renderList();
    });
    var sortSelect = h('select', 'notes-select notes-sort');
    sortSelect.setAttribute('aria-label', 'Sort notes');
    sortSelect.title = 'Pinned notes always stay on top';
    [['edited', 'Sort: Last edited'], ['created', 'Sort: Newest first'],
     ['title', 'Sort: Title A–Z']].forEach(function (pair) {
      var o = h('option', null, pair[1]);
      o.value = pair[0];
      sortSelect.appendChild(o);
    });
    sortSelect.value = state.sort;
    sortSelect.addEventListener('change', function () {
      state.sort = sortSelect.value;
      settingsSet(ctx, 'notes.sort', state.sort);
      renderList();
    });
    var listWrap = h('div', 'notes-list');
    sidebar.appendChild(searchInput);
    sidebar.appendChild(sortSelect);
    sidebar.appendChild(listWrap);

    var titleInput = h('input', 'notes-title');
    titleInput.type = 'text';
    titleInput.placeholder = 'Note title';
    titleInput.setAttribute('aria-label', 'Note title');
    var bodyInput = h('textarea', 'notes-body-input');
    bodyInput.placeholder = 'Write your note…';
    bodyInput.setAttribute('aria-label', 'Note body');
    var emptyPane = h('div', 'notes-empty');
    emptyPane.appendChild(iconEl('note', 36));
    emptyPane.appendChild(h('div', null, 'No note selected.'));
    emptyPane.appendChild(btn('New Note', 'btn btn-primary', function () { createNote(); }));
    editorPane.appendChild(titleInput);
    editorPane.appendChild(bodyInput);
    editorPane.appendChild(emptyPane);

    function activeNote() {
      for (var i = 0; i < data.notes.length; i++) {
        if (data.notes[i].id === state.activeId) return data.notes[i];
      }
      return null;
    }

    function persistNow() {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
      var res = saveJsonStore(fs, store, 'Notes.json', { v: 1, notes: data.notes });
      if (res.ok) {
        state.dirty = false;
        savedLabel.textContent = 'Saved';
      } else {
        savedLabel.textContent = 'Save failed';
        notify(ctx, 'Notes could not save', res.error || 'Save failed.');
      }
      return res.ok;
    }
    function scheduleSave() {
      state.dirty = true;
      savedLabel.textContent = 'Saving…';
      clearTimeout(state.saveTimer);
      state.saveTimer = setTimeout(function () { if (!state.closed) persistNow(); }, 450);
    }

    function sortedNotes(ignoreQuery) {
      var q = ignoreQuery ? '' : state.query;
      return data.notes.filter(function (n) {
        if (!q) return true;
        return (n.title + '\n' + n.body).toLowerCase().indexOf(q) >= 0;
      }).slice().sort(function (a, b) {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (state.sort === 'title') {
          return String(a.title || 'Untitled').localeCompare(
            String(b.title || 'Untitled'), undefined, { sensitivity: 'base' });
        }
        if (state.sort === 'created') return (b.created || 0) - (a.created || 0);
        return (b.modified || 0) - (a.modified || 0);
      });
    }

    function renderColors() {
      colorsWrap.innerHTML = '';
      var note = activeNote();
      NOTE_COLORS.forEach(function (c) {
        var chip = btn(null, 'notes-chip' + (note && note.color === c.id ? ' is-active' : ''),
          function () {
            var n = activeNote();
            if (!n) return;
            n.color = c.id;
            n.modified = Date.now();
            scheduleSave();
            renderAll(false);
          }, 'Color: ' + c.label);
        chip.style.background = c.value;
        chip.title = c.label;
        chip.setAttribute('aria-pressed', note && note.color === c.id ? 'true' : 'false');
        colorsWrap.appendChild(chip);
      });
    }

    function renderList() {
      listWrap.innerHTML = '';
      var notes = sortedNotes();
      if (!notes.length) {
        var empty = h('div', 'notes-empty');
        empty.appendChild(h('div', null, state.query ? 'No notes match your search.' : 'No notes yet.'));
        if (!state.query) empty.appendChild(btn('New Note', 'btn btn-primary', function () { createNote(); }));
        listWrap.appendChild(empty);
        return;
      }
      notes.forEach(function (note) {
        var item = btn(null, 'notes-item' + (note.id === state.activeId ? ' is-active' : ''), function () {
          selectNote(note.id);
        }, 'Open note: ' + (note.title || 'Untitled'));
        item.style.borderLeftColor = noteColor(note.color);
        var titleRow = h('span', 'notes-item-title');
        if (note.pinned) titleRow.appendChild(iconEl('star', 14));
        titleRow.appendChild(h('span', null, note.title || 'Untitled'));
        item.appendChild(titleRow);
        var snippet = note.body.trim().split('\n')[0] || 'No additional text';
        item.appendChild(h('span', 'notes-item-snippet', snippet));
        item.appendChild(h('span', 'notes-item-date', fmtDate(note.modified)));
        item.addEventListener('contextmenu', function (e) {
          e.preventDefault();
          selectNote(note.id);
          uiMenu(e.clientX, e.clientY, [
            { label: note.pinned ? 'Unpin' : 'Pin', action: function () { togglePin(); } },
            { label: 'Export as Markdown', action: function () { exportActive(); } },
            { label: 'Delete…', danger: true, action: function () { deleteActive(); } }
          ], el);
        });
        listWrap.appendChild(item);
      });
    }

    function renderEditor() {
      var note = activeNote();
      titleInput.style.display = note ? '' : 'none';
      bodyInput.style.display = note ? '' : 'none';
      emptyPane.style.display = note ? 'none' : '';
      pinBtn.disabled = !note;
      deleteBtn.disabled = !note;
      exportBtn.disabled = !note;
      exportAllBtn.disabled = !data.notes.length;
      pinBtn.textContent = note && note.pinned ? 'Unpin' : 'Pin';
      if (note) {
        if (titleInput.value !== note.title) titleInput.value = note.title;
        if (bodyInput.value !== note.body) bodyInput.value = note.body;
      }
      status.innerHTML = '';
      status.appendChild(h('span', null, data.notes.length + (data.notes.length === 1 ? ' note' : ' notes')));
      if (note) {
        var words = note.body.trim() ? note.body.trim().split(/\s+/).length : 0;
        status.appendChild(h('span', null, words + (words === 1 ? ' word' : ' words')));
        status.appendChild(h('span', null, 'Edited ' + fmtDate(note.modified)));
      }
      status.appendChild(h('span', null, 'Stored in Documents/Notes.json'));
    }

    function renderAll(rerenderEditor) {
      renderList();
      renderColors();
      if (rerenderEditor !== false) renderEditor();
      else {
        pinBtn.disabled = !activeNote();
        deleteBtn.disabled = !activeNote();
        exportBtn.disabled = !activeNote();
        exportAllBtn.disabled = !data.notes.length;
        var note = activeNote();
        pinBtn.textContent = note && note.pinned ? 'Unpin' : 'Pin';
      }
    }

    function selectNote(id) {
      state.activeId = id;
      renderAll();
    }

    function createNote() {
      var note = {
        id: uid('note'), title: '', body: '', color: 'amber',
        pinned: false, created: Date.now(), modified: Date.now()
      };
      data.notes.unshift(note);
      state.activeId = note.id;
      state.query = '';
      searchInput.value = '';
      scheduleSave();
      renderAll();
      titleInput.focus();
    }

    function togglePin() {
      var note = activeNote();
      if (!note) return;
      note.pinned = !note.pinned;
      note.modified = Date.now();
      scheduleSave();
      renderAll();
    }

    function noteMarkdown(note) {
      var title = (note.title || 'Untitled').trim() || 'Untitled';
      return '# ' + title + '\n\n' + (note.body || '').trim() + '\n';
    }
    function exportActive() {
      var note = activeNote();
      if (!note) return;
      var name = slugName(note.title, 'note') + '.md';
      if (downloadText(name, noteMarkdown(note), 'text/markdown')) {
        notify(ctx, 'Note exported', name + ' downloaded as Markdown.');
      } else {
        notify(ctx, 'Export failed', 'The download could not be started.');
      }
    }
    function exportAll() {
      if (!data.notes.length) {
        notify(ctx, 'Nothing to export', 'Create a note first.');
        return;
      }
      var text = sortedNotes(true).map(noteMarkdown).join('\n---\n\n');
      if (downloadText('notes-export.md', text, 'text/markdown')) {
        notify(ctx, 'Notes exported',
          data.notes.length + (data.notes.length === 1 ? ' note' : ' notes') +
          ' downloaded as notes-export.md.');
      } else {
        notify(ctx, 'Export failed', 'The download could not be started.');
      }
    }

    function deleteActive() {
      var note = activeNote();
      if (!note) return;
      uiConfirm({
        title: 'Delete “' + (note.title || 'Untitled') + '”?',
        body: 'This note will be permanently deleted.',
        danger: true
      }).then(function (yes) {
        if (!yes) return;
        data.notes = data.notes.filter(function (n) { return n.id !== note.id; });
        var rest = sortedNotes();
        state.activeId = rest.length ? rest[0].id : null;
        scheduleSave();
        renderAll();
        notify(ctx, 'Note deleted', note.title || 'Untitled');
      });
    }

    titleInput.addEventListener('input', function () {
      var note = activeNote();
      if (!note) return;
      note.title = titleInput.value;
      note.modified = Date.now();
      scheduleSave();
      renderList();
    });
    bodyInput.addEventListener('input', function () {
      var note = activeNote();
      if (!note) return;
      note.body = bodyInput.value;
      note.modified = Date.now();
      scheduleSave();
      renderList();
      renderEditor();
      /* renderEditor rewrites values only when they differ, so typing is safe */
    });

    if (store.error) notify(ctx, 'Notes', store.error);
    var initial = sortedNotes();
    state.activeId = initial.length ? initial[0].id : null;
    renderAll();

    return {
      el: el,
      onArgs: function (args) {
        if (args && args.noteId && data.notes.some(function (n) { return n.id === args.noteId; })) {
          selectNote(args.noteId);
        } else if (args && args.newNote) createNote();
      },
      onClose: function () {
        state.closed = true;
        if (state.dirty || state.saveTimer) persistNow();
        clearTimeout(state.saveTimer);
      }
    };
  }

  /* ============================================================ TASKS */

  function todayStr(offsetDays) {
    var d = new Date();
    d.setDate(d.getDate() + (offsetDays || 0));
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }
  var TASK_PRIORITIES = [
    { id: 'low', label: 'Low', rank: 1 },
    { id: 'normal', label: 'Normal', rank: 2 },
    { id: 'high', label: 'High', rank: 3 }
  ];
  var TASK_REPEATS = [
    { id: 'none', label: 'Never' },
    { id: 'daily', label: 'Daily' },
    { id: 'weekly', label: 'Weekly' },
    { id: 'monthly', label: 'Monthly' }
  ];
  function priorityOf(task) {
    for (var i = 0; i < TASK_PRIORITIES.length; i++) {
      if (TASK_PRIORITIES[i].id === task.priority) return TASK_PRIORITIES[i];
    }
    return TASK_PRIORITIES[1];
  }
  function repeatOf(task) {
    for (var i = 0; i < TASK_REPEATS.length; i++) {
      if (TASK_REPEATS[i].id === task.repeat) return TASK_REPEATS[i];
    }
    return TASK_REPEATS[0];
  }
  /* Next due date for a recurring task: advance from its due date (or
     today when overdue/undated) so completing late doesn't spawn a
     still-overdue copy. Monthly clamps to the month's last day. */
  function nextDue(task) {
    var today = todayStr(0);
    var base = (task.due && task.due > today) ? task.due : today;
    var parts = base.split('-');
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (task.repeat === 'daily') d.setDate(d.getDate() + 1);
    else if (task.repeat === 'weekly') d.setDate(d.getDate() + 7);
    else if (task.repeat === 'monthly') {
      var day = d.getDate();
      d.setDate(1);
      d.setMonth(d.getMonth() + 1);
      var lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(day, lastDay));
    } else return task.due || '';
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day2 = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day2;
  }
  function dueLabel(due) {
    if (!due) return '';
    if (due === todayStr(0)) return 'Today';
    if (due === todayStr(1)) return 'Tomorrow';
    if (due === todayStr(-1)) return 'Yesterday';
    var parts = due.split('-');
    if (parts.length !== 3) return due;
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function createTasks(ctx) {
    ensureStyles();
    var fs = fsOf(ctx);
    var fallback = {
      v: 1,
      lists: [{ id: 'inbox', name: 'Inbox' }, { id: 'personal', name: 'Personal' }],
      tasks: [{
        id: uid('task'), title: 'Try SolsticeOS Tasks — check me off',
        listId: 'inbox', done: false, due: todayStr(0), created: Date.now()
      }]
    };
    var store = loadJsonStore(fs, 'Tasks.json', fallback);
    var data = store.data;
    if (!Array.isArray(data.lists) || !data.lists.length) data.lists = [{ id: 'inbox', name: 'Inbox' }];
    if (!Array.isArray(data.tasks)) data.tasks = [];
    data.lists = data.lists.filter(function (l) { return l && l.id && l.name; });
    if (!data.lists.length) data.lists = [{ id: 'inbox', name: 'Inbox' }];
    data.tasks = data.tasks.filter(function (t) { return t && typeof t === 'object' && t.title != null; })
      .map(function (t) {
        return {
          id: t.id || uid('task'), title: String(t.title),
          listId: t.listId || data.lists[0].id, done: !!t.done,
          due: t.due || '', created: t.created || Date.now(),
          priority: priorityOf(t).id, repeat: repeatOf(t).id
        };
      });

    var state = {
      view: 'today', /* 'today' | 'all' | 'done' | listId */
      query: '', sort: 'due', editingId: null,
      closed: false, saveTimer: null, dirty: false
    };

    var el = h('div', 'tasks-root');
    var body = h('div', 'tasks-body');
    var sidebar = h('div', 'sidebar tasks-sidebar');
    var main = h('div', 'tasks-main');
    var status = h('div', 'tasks-status');
    body.appendChild(sidebar);
    body.appendChild(main);
    el.appendChild(body);
    el.appendChild(status);

    /* add bar */
    var addBar = h('div', 'tasks-add');
    var addTitle = h('input', 'tasks-input tasks-add-title');
    addTitle.type = 'text';
    addTitle.placeholder = 'Add a task…';
    addTitle.setAttribute('aria-label', 'New task title');
    var addDue = h('input', 'tasks-input');
    addDue.type = 'date';
    addDue.setAttribute('aria-label', 'Due date');
    var addList = h('select', 'tasks-select');
    addList.setAttribute('aria-label', 'Task list');
    var addPriority = h('select', 'tasks-select');
    addPriority.setAttribute('aria-label', 'Task priority');
    TASK_PRIORITIES.forEach(function (p) {
      var o = h('option', null, 'Priority: ' + p.label);
      o.value = p.id;
      addPriority.appendChild(o);
    });
    addPriority.value = 'normal';
    var addRepeat = h('select', 'tasks-select');
    addRepeat.setAttribute('aria-label', 'Repeat task');
    TASK_REPEATS.forEach(function (r) {
      var o = h('option', null, r.id === 'none' ? 'Repeat: Never' : 'Repeat: ' + r.label);
      o.value = r.id;
      addRepeat.appendChild(o);
    });
    addRepeat.value = 'none';
    var addBtn = btn('Add Task', 'btn btn-primary', function () { addTask(); });
    addBar.appendChild(addTitle);
    addBar.appendChild(addDue);
    addBar.appendChild(addList);
    addBar.appendChild(addPriority);
    addBar.appendChild(addRepeat);
    addBar.appendChild(addBtn);

    var filterBar = h('div', 'toolbar tasks-toolbar');
    var searchInput = h('input', 'tasks-input');
    searchInput.type = 'search';
    searchInput.placeholder = 'Filter tasks';
    searchInput.setAttribute('aria-label', 'Filter tasks');
    searchInput.addEventListener('input', function () {
      state.query = searchInput.value.trim().toLowerCase();
      renderList();
    });
    var sortSelect = h('select', 'tasks-select');
    sortSelect.setAttribute('aria-label', 'Sort tasks');
    [['due', 'Sort: Due date'], ['priority', 'Sort: Priority'],
     ['created', 'Sort: Newest'], ['title', 'Sort: Title']].forEach(function (pair) {
      var o = h('option', null, pair[1]);
      o.value = pair[0];
      sortSelect.appendChild(o);
    });
    sortSelect.addEventListener('change', function () {
      state.sort = sortSelect.value;
      renderList();
    });
    var clearBtn = btn('Clear Completed', 'btn btn-ghost', function () { clearCompleted(); });
    clearBtn.setAttribute('data-destructive', '1');
    filterBar.appendChild(searchInput);
    filterBar.appendChild(sortSelect);
    filterBar.appendChild(h('div', 'tasks-spacer'));
    filterBar.appendChild(clearBtn);

    var progress = h('div', 'tasks-progress');
    var progressBar = h('div', 'tasks-progress-bar');
    progress.appendChild(progressBar);
    var listWrap = h('div', 'tasks-list');

    main.appendChild(addBar);
    main.appendChild(filterBar);
    main.appendChild(progress);
    main.appendChild(listWrap);

    addTitle.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') addTask();
    });

    function listName(id) {
      for (var i = 0; i < data.lists.length; i++) {
        if (data.lists[i].id === id) return data.lists[i].name;
      }
      return 'Inbox';
    }
    function isCustomView() {
      return ['today', 'all', 'done'].indexOf(state.view) < 0;
    }
    function viewTasks() {
      var today = todayStr(0);
      var tasks = data.tasks.filter(function (t) {
        if (state.view === 'today') return !t.done && t.due && t.due <= today;
        if (state.view === 'done') return t.done;
        if (state.view === 'all') return true;
        return t.listId === state.view;
      });
      if (state.query) {
        tasks = tasks.filter(function (t) {
          return t.title.toLowerCase().indexOf(state.query) >= 0;
        });
      }
      return tasks.slice().sort(function (a, b) {
        if (a.done !== b.done) return a.done ? 1 : -1;
        if (state.sort === 'title') return a.title.localeCompare(b.title);
        if (state.sort === 'created') return (b.created || 0) - (a.created || 0);
        if (state.sort === 'priority') {
          var rankDiff = priorityOf(b).rank - priorityOf(a).rank;
          if (rankDiff) return rankDiff;
        }
        var ad = a.due || '9999-12-31';
        var bd = b.due || '9999-12-31';
        if (ad !== bd) return ad < bd ? -1 : 1;
        return (a.created || 0) - (b.created || 0);
      });
    }
    function countFor(view) {
      var today = todayStr(0);
      return data.tasks.filter(function (t) {
        if (view === 'today') return !t.done && t.due && t.due <= today;
        if (view === 'done') return t.done;
        if (view === 'all') return !t.done;
        return t.listId === view && !t.done;
      }).length;
    }

    function persistNow() {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
      var res = saveJsonStore(fs, store, 'Tasks.json', { v: 1, lists: data.lists, tasks: data.tasks });
      if (res.ok) state.dirty = false;
      else notify(ctx, 'Tasks could not save', res.error || 'Save failed.');
      return res.ok;
    }
    function scheduleSave() {
      state.dirty = true;
      clearTimeout(state.saveTimer);
      state.saveTimer = setTimeout(function () { if (!state.closed) persistNow(); }, 350);
    }

    function renderSidebar() {
      sidebar.innerHTML = '';
      sidebar.appendChild(h('div', 'tasks-side-title', 'Views'));
      [['today', 'Today', 'clock'], ['all', 'All', 'task'], ['done', 'Done', 'check']].forEach(function (v) {
        var b = btn(null, 'tasks-listbtn' + (state.view === v[0] ? ' is-active' : ''), function () {
          state.view = v[0];
          state.editingId = null;
          renderAll();
        }, 'Show ' + v[1] + ' tasks');
        b.appendChild(iconEl(v[2], 17));
        b.appendChild(h('span', 'tasks-listbtn-name', v[1]));
        b.appendChild(h('span', 'tasks-count', String(countFor(v[0]))));
        sidebar.appendChild(b);
      });
      sidebar.appendChild(h('div', 'tasks-side-title', 'Lists'));
      data.lists.forEach(function (list) {
        var b = btn(null, 'tasks-listbtn' + (state.view === list.id ? ' is-active' : ''), function () {
          state.view = list.id;
          state.editingId = null;
          renderAll();
        }, 'Show list ' + list.name);
        b.appendChild(iconEl('note', 17));
        b.appendChild(h('span', 'tasks-listbtn-name', list.name));
        b.appendChild(h('span', 'tasks-count', String(countFor(list.id))));
        b.addEventListener('contextmenu', function (e) {
          e.preventDefault();
          uiMenu(e.clientX, e.clientY, [
            { label: 'Rename list…', action: function () { renameList(list); } },
            { label: 'Delete list…', danger: true, action: function () { deleteList(list); } }
          ], el);
        });
        sidebar.appendChild(b);
      });
      var addListBtn = btn('＋ New List', 'btn btn-ghost', function () { addListPrompt(); });
      sidebar.appendChild(addListBtn);
      if (isCustomView()) {
        var cur = null;
        data.lists.forEach(function (l) { if (l.id === state.view) cur = l; });
        if (cur) {
          sidebar.appendChild(btn('Rename List…', 'btn btn-ghost', function () { renameList(cur); }));
          var del = btn('Delete List…', 'btn btn-ghost', function () { deleteList(cur); });
          del.setAttribute('data-destructive', '1');
          sidebar.appendChild(del);
        }
      }
    }

    function renderAddListOptions() {
      var current = addList.value;
      addList.innerHTML = '';
      data.lists.forEach(function (list) {
        var o = h('option', null, list.name);
        o.value = list.id;
        addList.appendChild(o);
      });
      if (isCustomView()) addList.value = state.view;
      else if (current && data.lists.some(function (l) { return l.id === current; })) addList.value = current;
      else addList.value = data.lists[0].id;
    }

    function renderList() {
      listWrap.innerHTML = '';
      var tasks = viewTasks();
      if (!tasks.length) {
        var empty = h('div', 'tasks-empty');
        empty.appendChild(iconEl('task', 36));
        empty.appendChild(h('div', null,
          state.query ? 'No tasks match your filter.'
            : state.view === 'today' ? 'Nothing due today. Enjoy the sky.'
            : state.view === 'done' ? 'Nothing completed yet.'
            : 'No tasks here yet. Add one above.'));
        listWrap.appendChild(empty);
      }
      tasks.forEach(function (task) {
        listWrap.appendChild(taskRow(task));
      });
      var total = data.tasks.length;
      var done = data.tasks.filter(function (t) { return t.done; }).length;
      progressBar.style.width = (total ? Math.round((done / total) * 100) : 0) + '%';
      clearBtn.disabled = done === 0;
      status.innerHTML = '';
      status.appendChild(h('span', null, (total - done) + ' open'));
      status.appendChild(h('span', null, done + ' done'));
      status.appendChild(h('span', null, total + (total === 1 ? ' task total' : ' tasks total')));
      status.appendChild(h('span', null, 'Stored in Documents/Tasks.json'));
    }

    function taskRow(task) {
      var row = h('div', 'tasks-row');
      if (state.editingId === task.id) {
        var titleIn = h('input', 'tasks-input tasks-edit-input');
        titleIn.type = 'text';
        titleIn.value = task.title;
        titleIn.setAttribute('aria-label', 'Edit task title');
        var dueIn = h('input', 'tasks-input');
        dueIn.type = 'date';
        dueIn.value = task.due || '';
        dueIn.setAttribute('aria-label', 'Edit due date');
        var listIn = h('select', 'tasks-select');
        listIn.setAttribute('aria-label', 'Edit task list');
        data.lists.forEach(function (list) {
          var o = h('option', null, list.name);
          o.value = list.id;
          listIn.appendChild(o);
        });
        listIn.value = task.listId;
        var priorityIn = h('select', 'tasks-select');
        priorityIn.setAttribute('aria-label', 'Edit task priority');
        TASK_PRIORITIES.forEach(function (p) {
          var o = h('option', null, 'Priority: ' + p.label);
          o.value = p.id;
          priorityIn.appendChild(o);
        });
        priorityIn.value = priorityOf(task).id;
        var repeatIn = h('select', 'tasks-select');
        repeatIn.setAttribute('aria-label', 'Edit task repeat');
        TASK_REPEATS.forEach(function (r) {
          var o = h('option', null, r.id === 'none' ? 'Repeat: Never' : 'Repeat: ' + r.label);
          o.value = r.id;
          repeatIn.appendChild(o);
        });
        repeatIn.value = repeatOf(task).id;
        function saveEdit() {
          var title = titleIn.value.trim();
          if (!title) { notify(ctx, 'Title needed', 'A task needs a title.'); return; }
          task.title = title;
          task.due = dueIn.value || '';
          task.listId = listIn.value;
          task.priority = priorityIn.value;
          task.repeat = repeatIn.value;
          state.editingId = null;
          scheduleSave();
          renderAll();
        }
        titleIn.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') saveEdit();
          if (e.key === 'Escape') { state.editingId = null; renderAll(); }
        });
        row.appendChild(titleIn);
        row.appendChild(dueIn);
        row.appendChild(listIn);
        row.appendChild(priorityIn);
        row.appendChild(repeatIn);
        row.appendChild(btn('Save', 'btn btn-primary', saveEdit));
        row.appendChild(btn('Cancel', 'btn btn-ghost', function () {
          state.editingId = null;
          renderAll();
        }));
        setTimeout(function () { titleIn.focus(); titleIn.select(); }, 0);
        return row;
      }

      var check = h('input', 'tasks-check');
      check.type = 'checkbox';
      check.checked = task.done;
      check.setAttribute('aria-label', (task.done ? 'Mark not done: ' : 'Mark done: ') + task.title);
      check.addEventListener('change', function () {
        var wasDone = task.done;
        task.done = check.checked;
        var spawned = null;
        if (task.done && !wasDone && repeatOf(task).id !== 'none') {
          spawned = {
            id: uid('task'), title: task.title, listId: task.listId,
            done: false, due: nextDue(task), created: Date.now(),
            priority: priorityOf(task).id, repeat: repeatOf(task).id
          };
          data.tasks.unshift(spawned);
        }
        scheduleSave();
        renderAll();
        if (spawned) {
          notify(ctx, 'Task done — next one scheduled',
            task.title + ' · due ' + dueLabel(spawned.due));
        } else if (task.done) notify(ctx, 'Task done', task.title);
      });
      row.appendChild(check);

      var title = h('span', 'tasks-title' + (task.done ? ' is-done' : ''), task.title);
      row.appendChild(title);

      if (!isCustomView()) row.appendChild(h('span', 'tasks-badge', listName(task.listId)));
      if (task.due) {
        var today = todayStr(0);
        var cls = 'tasks-badge';
        if (!task.done && task.due < today) cls += ' is-overdue';
        else if (!task.done && task.due === today) cls += ' is-today';
        row.appendChild(h('span', cls, dueLabel(task.due)));
      }
      if (repeatOf(task).id !== 'none') {
        row.appendChild(h('span', 'tasks-badge is-repeat', '↻ ' + repeatOf(task).label));
      }
      var prio = priorityOf(task);
      var prioBtn = btn('⚑ ' + prio.label,
        'tasks-badge tasks-priority' + (prio.id === 'high' ? ' is-high' : prio.id === 'low' ? ' is-low' : ''),
        function () {
          var order = ['low', 'normal', 'high'];
          var next = order[(order.indexOf(priorityOf(task).id) + 1) % order.length];
          task.priority = next;
          scheduleSave();
          renderList();
        }, 'Priority ' + prio.label + ' for ' + task.title + ' — tap to change');
      prioBtn.title = 'Tap to change priority';
      row.appendChild(prioBtn);
      row.appendChild(btn('Edit', 'btn btn-ghost', function () {
        state.editingId = task.id;
        renderList();
      }, 'Open task editor: ' + task.title));
      var del = iconBtn('trash', 'Delete task: ' + task.title, 'btn btn-icon', function () {
        deleteTask(task);
      });
      del.setAttribute('data-destructive', '1');
      row.appendChild(del);
      return row;
    }

    function renderAll() {
      renderSidebar();
      renderAddListOptions();
      renderList();
    }

    function addTask() {
      var title = addTitle.value.trim();
      if (!title) {
        notify(ctx, 'Title needed', 'Type a task first.');
        addTitle.focus();
        return;
      }
      var due = addDue.value || (state.view === 'today' ? todayStr(0) : '');
      var task = {
        id: uid('task'), title: title,
        listId: addList.value || data.lists[0].id,
        done: false, due: due, created: Date.now(),
        priority: addPriority.value || 'normal',
        repeat: addRepeat.value || 'none'
      };
      data.tasks.unshift(task);
      addTitle.value = '';
      addDue.value = '';
      addRepeat.value = 'none';
      /* If the new task would be invisible in this view, jump to its list. */
      if (state.view === 'done' || (isCustomView() && state.view !== task.listId) ||
          (state.view === 'today' && !(task.due && task.due <= todayStr(0)))) {
        state.view = task.listId;
      }
      scheduleSave();
      renderAll();
      addTitle.focus();
    }

    function deleteTask(task) {
      uiConfirm({
        title: 'Delete task?',
        body: '“' + task.title + '” will be permanently deleted.',
        danger: true
      }).then(function (yes) {
        if (!yes) return;
        data.tasks = data.tasks.filter(function (t) { return t.id !== task.id; });
        scheduleSave();
        renderAll();
      });
    }

    function clearCompleted() {
      var done = data.tasks.filter(function (t) { return t.done; }).length;
      if (!done) return;
      uiConfirm({
        title: 'Clear completed tasks?',
        body: done + (done === 1 ? ' completed task' : ' completed tasks') + ' will be permanently deleted.',
        danger: true
      }).then(function (yes) {
        if (!yes) return;
        data.tasks = data.tasks.filter(function (t) { return !t.done; });
        scheduleSave();
        renderAll();
      });
    }

    function addListPrompt() {
      uiPrompt({ title: 'New List', label: 'List name', value: '' }).then(function (name) {
        if (name == null) return;
        name = name.trim();
        if (!name) { notify(ctx, 'Name needed', 'Give the list a name.'); return; }
        if (data.lists.some(function (l) { return l.name.toLowerCase() === name.toLowerCase(); })) {
          notify(ctx, 'List exists', 'There is already a list called “' + name + '”.');
          return;
        }
        var list = { id: uid('list'), name: name };
        data.lists.push(list);
        state.view = list.id;
        scheduleSave();
        renderAll();
      });
    }

    function renameList(list) {
      uiPrompt({ title: 'Rename List', label: 'List name', value: list.name }).then(function (name) {
        if (name == null) return;
        name = name.trim();
        if (!name || name === list.name) return;
        list.name = name;
        scheduleSave();
        renderAll();
      });
    }

    function deleteList(list) {
      if (data.lists.length <= 1) {
        notify(ctx, 'Keep one list', 'Tasks needs at least one list.');
        return;
      }
      var count = data.tasks.filter(function (t) { return t.listId === list.id; }).length;
      uiConfirm({
        title: 'Delete list “' + list.name + '”?',
        body: count
          ? 'Its ' + count + (count === 1 ? ' task moves' : ' tasks move') + ' to another list. The list itself is deleted.'
          : 'The empty list will be deleted.',
        danger: true
      }).then(function (yes) {
        if (!yes) return;
        data.lists = data.lists.filter(function (l) { return l.id !== list.id; });
        var fallbackId = data.lists[0].id;
        data.tasks.forEach(function (t) { if (t.listId === list.id) t.listId = fallbackId; });
        if (state.view === list.id) state.view = 'all';
        scheduleSave();
        renderAll();
      });
    }

    if (store.error) notify(ctx, 'Tasks', store.error);
    renderAll();

    return {
      el: el,
      onArgs: function (args) {
        if (args && args.view && (['today', 'all', 'done'].indexOf(args.view) >= 0 ||
            data.lists.some(function (l) { return l.id === args.view; }))) {
          state.view = args.view;
          renderAll();
        }
        if (args && args.newTask) addTitle.focus();
      },
      onClose: function () {
        state.closed = true;
        if (state.dirty || state.saveTimer) persistNow();
        clearTimeout(state.saveTimer);
      }
    };
  }

  /* ------------------------------------------------------ registration */

  Sol.registerApp({
    id: 'files', title: 'Files', icon: 'folder', category: 'System',
    keywords: 'browse documents folders explorer finder storage',
    width: 900, height: 580, singleton: true, fill: true,
    create: createFiles
  });

  Sol.registerApp({
    id: 'editor', title: 'Text Editor', icon: 'text', category: 'Create',
    keywords: 'write text notes document txt markdown edit',
    width: 860, height: 600, singleton: false, fill: true,
    create: createEditor
  });

  Sol.registerApp({
    id: 'notes', title: 'Notes', icon: 'note', category: 'Create',
    keywords: 'notes memo jot pin write ideas',
    width: 820, height: 560, singleton: true, fill: true,
    create: createNotes
  });

  Sol.registerApp({
    id: 'tasks', title: 'Tasks', icon: 'task', category: 'Tools',
    keywords: 'todo tasks checklist reminders due lists',
    width: 760, height: 560, singleton: true, fill: true,
    create: createTasks
  });
})();
