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
      return { fileId: file.id, data: (data && typeof data === 'object' && !Array.isArray(data)) ? data : fallback };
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

  /* Loaded-JSON validation: stores and drafts come back from disk/settings
     and may be hand-edited or from an older build, so every field is
     checked before the apps trust it. */
  function cleanStr(v, max) {
    if (typeof v === 'string') return max ? v.slice(0, max) : v;
    if (typeof v === 'number' && isFinite(v)) return String(v);
    return '';
  }
  function cleanTs(v) {
    var n = Number(v);
    return (isFinite(n) && n > 0 && n < 4102444800000) ? n : Date.now();
  }
  function cleanId(v, prefix, seen) {
    var id = (typeof v === 'string' && v && v.length <= 80) ? v : uid(prefix);
    if (seen) {
      while (seen[id]) id = uid(prefix);
      seen[id] = true;
    }
    return id;
  }
  function validDateStr(v) {
    if (typeof v !== 'string') return '';
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!m) return '';
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return (d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 &&
      d.getDate() === Number(m[3])) ? v : '';
  }
  function cleanTags(v) {
    if (!Array.isArray(v)) return [];
    var out = [];
    v.forEach(function (t) {
      var tag = cleanStr(t, 24).trim().toLowerCase().replace(/^#+/, '').replace(/\s+/g, '-');
      if (tag && out.indexOf(tag) < 0 && out.length < 8) out.push(tag);
    });
    return out;
  }
  function parseTagsInput(v) {
    return cleanTags(String(v || '').split(','));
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
      '@media(max-width:720px){.files-sidebar{width:118px}.files-preview{display:none}.files-preview.has-selection{display:flex;width:190px}.notes-sidebar{width:158px}.tasks-sidebar{width:132px}.files-search{width:120px}}',
      /* touch targets >=40px and form inputs >=16px in these four apps */
      '.files-root .btn,.editor-root .btn,.notes-root .btn,.tasks-root .btn,.files-dialog .btn,.editor-dialog .btn,.notes-dialog .btn,.tasks-dialog .btn{min-height:40px}',
      '.files-root .btn-icon,.editor-root .btn-icon,.notes-root .btn-icon,.tasks-root .btn-icon{width:40px;height:40px;min-height:40px}',
      '.files-input,.editor-input,.notes-input,.tasks-input,.files-select,.editor-select,.notes-select,.tasks-select{font-size:16px;min-height:40px}',
      '.notes-body-input{font-size:16px}',
      '.files-place,.tasks-listbtn{min-height:40px}',
      '.files-crumb{min-height:40px;padding:6px 8px}',
      '.files-menu-item,.editor-menu-item,.notes-menu-item,.tasks-menu-item{min-height:40px}',
      '.editor-tab{min-height:44px;padding:2px 4px 2px 12px}',
      '.editor-tab-close{width:40px;height:40px;flex:none}',
      '.notes-chip{width:40px;height:40px}',
      '.tasks-priority{min-height:40px}',
      '.files-row{min-height:48px}',
      '.notes-item{min-height:56px}',
      /* files: multi-select + storage */
      '.files-selbar{display:none;align-items:center;gap:6px;flex-wrap:wrap;padding:8px 10px;border-bottom:1px solid rgba(127,140,155,.28);background:rgba(47,127,208,.14)}',
      '.files-selbar.is-on{display:flex}',
      '.files-selbar-count{font-weight:700}',
      '.files-check{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;flex:none;border:2px solid rgba(127,140,155,.7);border-radius:8px;font-size:16px;line-height:1;background:rgba(127,140,155,.12)}',
      '.files-card .files-check{align-self:flex-end;margin-bottom:-20px}',
      '.is-selected .files-check{background:var(--accent,#2f7fd0);border-color:var(--accent,#2f7fd0);color:#fff}',
      '.files-storage{padding:10px 8px 4px;display:flex;flex-direction:column;gap:5px}',
      '.files-storage-bar{height:9px;border-radius:999px;background:rgba(127,140,155,.28);overflow:hidden}',
      '.files-storage-fill{height:100%;background:var(--accent,#2f7fd0);border-radius:999px;transition:width .25s ease}',
      '.files-storage-fill.is-high{background:#d64541}',
      '.files-storage-text{font-size:12px;opacity:.8;line-height:1.45}',
      '.files-preview-names{font-size:13px;line-height:1.6;word-break:break-word;max-height:180px;overflow:auto;margin:0;padding-left:18px}',
      /* editor: find highlight backdrop + tab drag */
      '.editor-textwrap{position:relative;flex:1;min-width:0;display:flex}',
      '.editor-backdrop{position:absolute;inset:0;overflow:hidden;padding:12px;font-family:ui-monospace,Menlo,Consolas,monospace;line-height:1.55;color:transparent;pointer-events:none;white-space:pre-wrap;word-break:break-word;box-sizing:border-box}',
      '.editor-backdrop mark{background:rgba(232,164,32,.55);color:transparent;border-radius:3px;padding:0}',
      '.editor-backdrop mark.is-current{background:rgba(214,69,65,.65)}',
      '.editor-area{position:relative;z-index:1}',
      '.editor-tab.is-dragging{opacity:.45}',
      '.editor-tab.is-drop-before{box-shadow:inset 3px 0 0 var(--accent,#2f7fd0)}',
      '.editor-tab.is-drop-after{box-shadow:inset -3px 0 0 var(--accent,#2f7fd0)}',
      '.editor-find-count{font-size:13px;font-weight:600;white-space:nowrap}',
      /* notes: checklist + archive */
      '.notes-viewseg{display:flex;gap:4px}',
      '.notes-viewseg .btn{flex:1}',
      '.notes-checklist{display:none;flex-direction:column;gap:2px;padding:8px 16px 12px;border-top:1px solid rgba(127,140,155,.28);max-height:38%;overflow:auto}',
      '.notes-checklist.is-on{display:flex}',
      '.notes-checklist-title{font-size:12px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;opacity:.7;padding:2px 0 4px}',
      '.notes-check-row{display:flex;align-items:center;gap:8px;min-height:40px;cursor:pointer;border-radius:8px;padding:0 6px}',
      '.notes-check-row:hover{background:rgba(127,140,155,.14)}',
      '.notes-check-box{width:40px;height:40px;flex:none;display:inline-flex;align-items:center;justify-content:center}',
      '.notes-check-box input{width:24px;height:24px;accent-color:var(--accent,#2f7fd0);cursor:pointer}',
      '.notes-check-label{flex:1;word-break:break-word}',
      '.notes-check-label.is-done{text-decoration:line-through;opacity:.55}',
      '.notes-item-badge{font-size:11px;font-weight:700;background:rgba(127,140,155,.25);border-radius:999px;padding:1px 8px;white-space:nowrap}',
      /* tasks: subtasks, tags, overdue */
      '.tasks-row{flex-wrap:wrap;flex:none}',
      '.tasks-subs{box-sizing:border-box;min-width:0}',
      '.tasks-sub-add{flex-wrap:wrap}',
      '.editor-tab{flex:none}',
      '.notes-item{flex:none}',
      '.tasks-checkwrap{width:40px;height:40px;flex:none;display:inline-flex;align-items:center;justify-content:center;cursor:pointer}',
      '.tasks-check{width:26px;height:26px}',
      '.tasks-tag{cursor:pointer;border:1px solid transparent;font:inherit;min-height:40px;background:rgba(31,157,143,.25)}',
      '.tasks-badge.is-overdue{background:rgba(214,69,65,.4)}',
      '.tasks-subs{flex-basis:100%;display:flex;flex-direction:column;gap:2px;padding:4px 0 2px 50px}',
      '.tasks-sub-row{display:flex;align-items:center;gap:6px;min-height:40px}',
      '.tasks-sub-title{flex:1;min-width:0;word-break:break-word}',
      '.tasks-sub-title.is-done{text-decoration:line-through;opacity:.55}',
      '.tasks-sub-add{display:flex;gap:6px;align-items:center}',
      '.tasks-sub-add .tasks-input{flex:1;min-width:120px}',
      '.tasks-overdue-note{font-weight:700}',
      '.tasks-count.is-overdue{background:rgba(214,69,65,.45);font-weight:700}',
      '@media(max-width:720px){.tasks-subs{padding-left:8px}.files-preview.has-selection{width:170px}}'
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
     {ids:[], mode:'copy'|'cut', name} — validated against the FS on paste. */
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
      selectedIds: [],
      selectMode: false,
      anchorId: null,
      view: settingsGet(ctx, 'files.view', 'grid') === 'list' ? 'list' : 'grid',
      sort: settingsGet(ctx, 'files.sort', 'name'),
      sortDir: settingsGet(ctx, 'files.sortDir', 1) === -1 ? -1 : 1,
      query: '',
      searching: false,
      history: [],
      histIdx: -1,
      closed: false
    };
    if (['name', 'date', 'size'].indexOf(state.sort) < 0) state.sort = 'name';

    var el = h('div', 'files-root');
    var toolbar = h('div', 'toolbar files-toolbar');
    var selbar = h('div', 'files-selbar');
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
    el.appendChild(selbar);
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
    var selectBtn = btn('Select', 'btn btn-ghost', function () { setSelectMode(!state.selectMode); });
    selectBtn.title = 'Select multiple items (or Ctrl/Cmd-click, Shift-click for a range)';
    selectBtn.setAttribute('aria-pressed', 'false');
    var selCount = h('span', 'files-selbar-count', '0 selected');
    var selAllBtn = btn('Select All', 'btn', function () { selectAllVisible(); });
    var selMoveBtn = btn('Move to…', 'btn', function (e) { e.stopPropagation(); moveMenu(selMoveBtn); });
    var selDeleteBtn = btn('Move to Trash', 'btn btn-ghost', function () { deleteSelected(); });
    selDeleteBtn.setAttribute('data-destructive', '1');
    var selClearBtn = btn('Clear', 'btn btn-ghost', function () { selectOnly(null); render(); });
    var selDoneBtn = btn('Done', 'btn btn-primary', function () { setSelectMode(false); });
    selbar.appendChild(selCount);
    selbar.appendChild(selAllBtn);
    selbar.appendChild(selMoveBtn);
    selbar.appendChild(selDeleteBtn);
    selbar.appendChild(selClearBtn);
    selbar.appendChild(h('div', 'files-spacer'));
    selbar.appendChild(selDoneBtn);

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
        selectOnly(null);
        render();
      }, 220);
    });
    searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        clearTimeout(searchTimer);
        state.query = searchInput.value.trim();
        state.searching = !!state.query;
        selectOnly(null);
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
    var sortDirBtn = btn(state.sortDir > 0 ? '↑' : '↓', 'btn btn-icon', function () {
      state.sortDir = -state.sortDir;
      sortDirBtn.textContent = state.sortDir > 0 ? '↑' : '↓';
      settingsSet(ctx, 'files.sortDir', state.sortDir);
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
    toolbar.appendChild(selectBtn);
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
    /* Multi-select: selectedIds is the set, selectedId the primary (preview
       + single-item actions). Every plain selection goes through here. */
    function selectOnly(id) {
      state.selectedId = id || null;
      state.selectedIds = id ? [id] : [];
      state.anchorId = id || null;
    }
    function isSelected(id) { return state.selectedIds.indexOf(id) >= 0; }
    function selectedNodes() {
      return state.selectedIds.map(function (id) { return fsGet(fs, id); }).filter(Boolean);
    }
    function toggleSelect(node, items, e) {
      if (e && e.shiftKey && state.anchorId && items) {
        var a = -1, b = -1;
        items.forEach(function (n, i) {
          if (n.id === state.anchorId) a = i;
          if (n.id === node.id) b = i;
        });
        if (a >= 0 && b >= 0) {
          var lo = Math.min(a, b), hi = Math.max(a, b);
          for (var i = lo; i <= hi; i++) {
            if (!isSelected(items[i].id)) state.selectedIds.push(items[i].id);
          }
          state.selectedId = node.id;
          return;
        }
      }
      if (isSelected(node.id)) {
        state.selectedIds = state.selectedIds.filter(function (id) { return id !== node.id; });
        if (state.selectedId === node.id) {
          state.selectedId = state.selectedIds[state.selectedIds.length - 1] || null;
        }
      } else {
        state.selectedIds.push(node.id);
        state.selectedId = node.id;
      }
      state.anchorId = node.id;
    }
    function setSelectMode(on) {
      state.selectMode = !!on;
      if (!on) selectOnly(state.selectedId);
      render();
    }
    function selectAllVisible() {
      var items = currentItems();
      state.selectedIds = items.map(function (n) { return n.id; });
      state.selectedId = items.length ? items[items.length - 1].id : null;
      state.anchorId = items.length ? items[0].id : null;
      render();
    }
    function nodeTotalSize(node, depth) {
      if (!node) return 0;
      if (node.type === 'file') return nodeSize(fs, node) || 0;
      if ((depth || 0) > 24) return 0;
      return fsChildren(fs, node.id).reduce(function (sum, kid) {
        return sum + nodeTotalSize(kid, (depth || 0) + 1);
      }, 0);
    }
    function selectionSize(nodes) {
      return nodes.reduce(function (sum, n) { return sum + nodeTotalSize(n, 0); }, 0);
    }
    function movableNodes(nodes) {
      var root = fsRoot(fs);
      return nodes.filter(function (n) {
        return !isTrashNode(n) && !(root && n.id === root.id);
      });
    }
    function clipboardDrop(ids) {
      if (!filesClipboard) return;
      filesClipboard.ids = filesClipboard.ids.filter(function (id) { return ids.indexOf(id) < 0; });
      if (!filesClipboard.ids.length) filesClipboard = null;
      else if (filesClipboard.ids.length === 1) {
        var n = fsGet(fs, filesClipboard.ids[0]);
        filesClipboard.name = n ? n.name : '1 item';
      } else filesClipboard.name = filesClipboard.ids.length + ' items';
    }

    function navigate(folderId, push) {
      var node = fsGet(fs, folderId);
      if (!node || node.type !== 'folder') return;
      state.cwdId = folderId;
      state.selectMode = false;
      selectOnly(null);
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
        state.selectMode = false;
        selectOnly(null);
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
    function moveToTrash(node, silent) {
      if (isInTrash(node.id)) return false; /* keep the original restore origin */
      var trash = trashFolder(true);
      if (!trash) {
        if (!silent) notify(ctx, 'Trash unavailable', 'Could not create the Trash folder.');
        return false;
      }
      var path = fsPath(fs, node.id);
      var originId = path.length > 1 ? path[path.length - 2].id : null;
      var res = moveNodeTo(node, trash.id);
      if (!res.ok) {
        if (!silent) notify(ctx, 'Could not move to Trash', res.error);
        return false;
      }
      setTrashOrigin(node.id, originId);
      clipboardDrop([node.id]);
      if (!silent) {
        selectOnly(null);
        render();
        notify(ctx, 'Moved to Trash', node.name + ' — restore it from Trash in the sidebar.');
      }
      return true;
    }
    function bulkMoveToTrash(nodes) {
      var targets = movableNodes(nodes).filter(function (n) { return !isInTrash(n.id); });
      if (!targets.length) {
        notify(ctx, 'Nothing to move', 'The selected items are already in Trash.');
        return;
      }
      var done = 0;
      targets.forEach(function (n) { if (moveToTrash(n, true)) done++; });
      state.selectMode = false;
      selectOnly(null);
      render();
      notify(ctx, done === targets.length ? 'Moved to Trash' : 'Partly moved to Trash',
        done + ' of ' + targets.length + (targets.length === 1 ? ' item' : ' items') +
        ' — restore from Trash in the sidebar.');
    }
    /* Move the whole selection to a folder (Move to… menu, drag & drop). */
    function bulkMoveTo(destId) {
      var dest = fsGet(fs, destId);
      if (!dest || dest.type !== 'folder') return;
      if (isInTrash(destId)) { notify(ctx, 'Not into Trash', 'Use Delete to move items to Trash.'); return; }
      var nodes = movableNodes(selectedNodes()).filter(function (n) { return n.id !== destId; });
      if (!nodes.length) { notify(ctx, 'Nothing to move', 'Select an item first.'); return; }
      var moved = [], failed = [];
      nodes.forEach(function (node) {
        var wasInTrash = isInTrash(node.id);
        var res = moveNodeTo(node, destId);
        if (res.ok) {
          moved.push(node);
          if (wasInTrash && !res.noop) setTrashOrigin(node.id, null);
        } else failed.push(node.name + ': ' + res.error);
      });
      if (moved.length) {
        if (filesClipboard && filesClipboard.mode === 'cut') {
          clipboardDrop(moved.map(function (n) { return n.id; }));
        }
        state.selectMode = false;
        selectOnly(null);
      }
      render();
      var destName = destId === (fsRoot(fs) || {}).id ? 'Home' : dest.name;
      if (failed.length) {
        notify(ctx, 'Moved ' + moved.length + ' of ' + nodes.length,
          'Could not move ' + failed.join('; '));
      } else {
        notify(ctx, 'Moved', moved.length + (moved.length === 1 ? ' item' : ' items') + ' → ' + destName);
      }
    }
    function moveMenu(anchorBtn) {
      var nodes = movableNodes(selectedNodes());
      if (!nodes.length) { notify(ctx, 'Nothing to move', 'Select an item first.'); return; }
      var root = fsRoot(fs);
      var dests = [];
      var seen = {};
      function addDest(node, label) {
        if (!node || node.type !== 'folder' || seen[node.id]) return;
        if (node.id === state.cwdId && !state.searching) return;
        if (isTrashNode(node)) return;
        seen[node.id] = true;
        dests.push({ node: node, label: label });
      }
      addDest(root, 'Home');
      PLACES.forEach(function (name) { addDest(root ? findChild(fs, root.id, name) : null, name); });
      var path = fsPath(fs, state.cwdId);
      if (path.length > 1) addDest(path[path.length - 2], 'Up: ' + (path.length === 2 ? 'Home' : path[path.length - 2].name));
      fsChildren(fs, state.cwdId).forEach(function (kid) {
        if (kid.type === 'folder' && !isSelected(kid.id)) addDest(kid, kid.name);
      });
      if (!dests.length) { notify(ctx, 'Nowhere to move', 'No other folder is available here.'); return; }
      var rect = anchorBtn && anchorBtn.getBoundingClientRect
        ? anchorBtn.getBoundingClientRect() : { left: 40, bottom: 80 };
      uiMenu(rect.left, rect.bottom + 4, dests.map(function (d) {
        return { label: 'Move to ' + d.label, action: function () { bulkMoveTo(d.node.id); } };
      }), el);
    }
    function restoreSelected() {
      var trash = trashFolder(false);
      var root = fsRoot(fs);
      var nodes = selectedNodes().filter(function (node) {
        var path = fsPath(fs, node.id);
        var parentId = path.length > 1 ? path[path.length - 2].id : null;
        return trash && parentId === trash.id;
      });
      if (!nodes.length) {
        notify(ctx, 'Nothing to restore', 'Select an item at the top level of Trash.');
        return;
      }
      var done = 0, lastDest = null;
      nodes.forEach(function (node) {
        var originId = trashOrigins()[node.id];
        var origin = originId ? fsGet(fs, originId) : null;
        var destId = (origin && origin.type === 'folder' && !isInTrash(origin.id))
          ? origin.id : (root ? root.id : null);
        var res = moveNodeTo(node, destId);
        if (res.ok) { done++; lastDest = destId; setTrashOrigin(node.id, null); }
      });
      state.selectMode = false;
      selectOnly(null);
      render();
      var dest = lastDest ? fsGet(fs, lastDest) : null;
      notify(ctx, done === nodes.length ? 'Restored' : 'Partly restored',
        done + ' of ' + nodes.length + (nodes.length === 1 ? ' item' : ' items') +
        (dest ? ' → ' + (root && dest.id === root.id ? 'Home' : dest.name) : ''));
    }
    function deleteForeverMany(nodes) {
      if (!nodes.length) return;
      var label = nodes.length === 1 ? '“' + nodes[0].name + '”' : nodes.length + ' items';
      uiConfirm({
        title: 'Delete ' + label + ' forever?',
        body: 'Permanently deleted, including anything inside folders. This cannot be undone.',
        danger: true
      }).then(function (yes) {
        if (!yes) return;
        var done = 0;
        nodes.forEach(function (node) {
          var res;
          try { res = fs.remove(node.id); } catch (e) { res = { ok: false }; }
          if (resOk(res)) {
            done++;
            setTrashOrigin(node.id, null);
            clipboardDrop([node.id]);
          }
        });
        state.selectMode = false;
        selectOnly(null);
        render();
        notify(ctx, done === nodes.length ? 'Deleted forever' : 'Partly deleted',
          done + ' of ' + nodes.length + (nodes.length === 1 ? ' item' : ' items') + ' permanently deleted.');
      });
    }
    function deleteForever(node) { deleteForeverMany([node]); }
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
        selectOnly(null);
        render();
        notify(ctx, failed ? 'Trash partly emptied' : 'Trash emptied',
          failed ? failed + ' item(s) could not be deleted.' : 'All items permanently deleted.');
      });
    }

    /* ---- Copy / cut / paste (recursive for folders) ---- */
    function copySelected(mode) {
      var nodes = movableNodes(selectedNodes());
      if (!nodes.length) {
        if (selectedNode() && isTrashNode(selectedNode())) {
          notify(ctx, 'Not copyable', 'The Trash folder itself cannot be copied or cut.');
        }
        return;
      }
      filesClipboard = {
        ids: nodes.map(function (n) { return n.id; }),
        mode: mode,
        name: nodes.length === 1 ? nodes[0].name : nodes.length + ' items'
      };
      render();
      notify(ctx, mode === 'cut' ? 'Cut' : 'Copied',
        filesClipboard.name + ' — open a folder and tap Paste.');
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
      var nodes = filesClipboard.ids.map(function (id) { return fsGet(fs, id); }).filter(Boolean);
      if (!nodes.length) {
        filesClipboard = null;
        render();
        notify(ctx, 'Nothing to paste', 'The copied items no longer exist.');
        return;
      }
      var doneIds = [], failed = [], lastId = null;
      if (filesClipboard.mode === 'cut') {
        nodes.forEach(function (node) {
          var wasInTrash = isInTrash(node.id);
          var moved = moveNodeTo(node, state.cwdId);
          if (moved.ok) {
            doneIds.push(node.id);
            lastId = moved.node ? moved.node.id : node.id;
            if (wasInTrash && !moved.noop) setTrashOrigin(node.id, null);
          } else failed.push(node.name + ': ' + moved.error);
        });
        clipboardDrop(doneIds);
      } else {
        nodes.forEach(function (node) {
          if (node.type === 'folder' && isDescendantOf(state.cwdId, node.id)) {
            failed.push(node.name + ': cannot copy into itself');
            return;
          }
          var copied = copyRecursive(node, state.cwdId, 0);
          if (copied.ok) {
            doneIds.push(node.id);
            lastId = copied.node ? copied.node.id : lastId;
          } else failed.push(node.name + ': ' + (copied.error || 'copy failed'));
        });
      }
      if (lastId) selectOnly(lastId);
      render();
      if (failed.length) {
        notify(ctx, 'Pasted ' + doneIds.length + ' of ' + nodes.length,
          'Could not paste ' + failed.join('; '));
      } else {
        notify(ctx, filesClipboard && filesClipboard.mode === 'cut' ? 'Moved' : 'Pasted',
          doneIds.length + (doneIds.length === 1 ? ' item' : ' items') +
          (filesClipboard ? ' — clipboard kept, Paste again for another copy.' : ''));
      }
    }

    /* ---- Drag & drop move (mouse/pen; Select + Move to… is the touch
       path). Dragging a selected item drags the whole selection. ---- */
    var dragIds = [];
    function clearDropMarks() {
      el.querySelectorAll('.is-drop-target').forEach(function (n) {
        n.classList.remove('is-drop-target');
      });
    }
    function makeDraggable(item, node) {
      if (isTrashNode(node)) return;
      item.draggable = true;
      item.addEventListener('dragstart', function (e) {
        if (!isSelected(node.id)) selectOnly(node.id);
        dragIds = state.selectedIds.slice();
        try {
          e.dataTransfer.setData('text/plain', dragIds.join(','));
          e.dataTransfer.effectAllowed = 'move';
        } catch (err) { /* dragIds carries it */ }
      });
      item.addEventListener('dragend', function () {
        dragIds = [];
        clearDropMarks();
        render(); /* sync selection if the drag was cancelled */
      });
    }
    function makeDropTarget(target, destId, opts) {
      opts = opts || {};
      target.addEventListener('dragover', function (e) {
        if (!dragIds.length) return;
        if (dragIds.length === 1 && dragIds[0] === destId) return;
        e.preventDefault();
        try { e.dataTransfer.dropEffect = 'move'; } catch (err) { /* ignore */ }
        target.classList.add('is-drop-target');
      });
      target.addEventListener('dragleave', function () {
        target.classList.remove('is-drop-target');
      });
      target.addEventListener('drop', function (e) {
        if (!dragIds.length) return;
        e.preventDefault();
        e.stopPropagation();
        var ids = dragIds.slice();
        dragIds = [];
        clearDropMarks();
        state.selectedIds = ids.filter(function (id) { return !!fsGet(fs, id); });
        state.selectedId = state.selectedIds[state.selectedIds.length - 1] || null;
        if (!state.selectedIds.length) return;
        if (opts.trash) { bulkMoveToTrash(selectedNodes()); return; }
        var dest = typeof destId === 'function' ? destId() : destId;
        if (!dest || isInTrash(dest)) { render(); return; }
        bulkMoveTo(dest);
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
        if (node) selectOnly(node.id);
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
      var nodes = selectedNodes();
      if (!nodes.length) return;
      var root = fsRoot(fs);
      if (nodes.length === 1 && root && nodes[0].id === root.id) {
        notify(ctx, 'Cannot delete', 'The root folder cannot be deleted.');
        return;
      }
      if (nodes.length === 1 && isTrashNode(nodes[0])) {
        notify(ctx, 'Trash stays', 'Use Empty Trash to permanently delete its contents.');
        return;
      }
      var targets = movableNodes(nodes);
      if (!targets.length) { notify(ctx, 'Nothing to delete', 'Select an item first.'); return; }
      /* Inside Trash, Delete is the permanent step; everywhere else it
         moves items to Trash, where Restore can bring them back. */
      if (targets.every(function (n) { return isInTrash(n.id); })) {
        deleteForeverMany(targets);
        return;
      }
      if (targets.length === 1) { moveToTrash(targets[0]); return; }
      bulkMoveToTrash(targets);
    }

    function itemMenu(e, node) {
      e.preventDefault();
      var multi = isSelected(node.id) && state.selectedIds.length > 1;
      if (!multi) selectOnly(node.id);
      render();
      var inTrash = isInTrash(node.id) && !isTrashNode(node);
      var items;
      if (multi) {
        var count = state.selectedIds.length;
        items = [
          { label: 'Copy ' + count + ' items', action: function () { copySelected('copy'); } },
          { label: 'Cut ' + count + ' items', action: function () { copySelected('cut'); } },
          { label: 'Move ' + count + ' items to…', action: function () { moveMenu(selMoveBtn); } },
          { label: 'Clear selection', action: function () { selectOnly(null); render(); } }
        ];
        if (inTrash) {
          items.push({ label: 'Restore ' + count + ' items', action: function () { restoreSelected(); } });
          items.push({ label: 'Delete ' + count + ' items forever…', danger: true, action: function () { deleteSelected(); } });
        } else {
          items.push({ label: 'Move ' + count + ' items to Trash', danger: true, action: function () { deleteSelected(); } });
        }
      } else {
        items = [
          { label: 'Open', action: function () { openNode(node); } },
          { label: 'Rename…', action: function () { renameSelected(); } },
          { label: 'Copy', action: function () { copySelected('copy'); } },
          { label: 'Cut', action: function () { copySelected('cut'); } },
          { label: 'Select multiple', action: function () { state.selectMode = true; render(); } }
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
      }
      uiMenu(e.clientX, e.clientY, items, el);
    }

    /* Storage usage: serialized FS payload against the ~5 MB browser
       storage budget the FS is designed around, plus item counts and the
       largest top-level folder. */
    function storageBlock() {
      var wrap = h('div', 'files-storage');
      var root = fsRoot(fs);
      var files = 0, folders = 0, contentBytes = 0, guard = 0;
      var stack = root ? fsChildren(fs, root.id) : [];
      var topSizes = stack.map(function (n) {
        return { name: n.name, size: nodeTotalSize(n, 0) };
      }).sort(function (a, b) { return b.size - a.size; });
      while (stack.length && guard++ < 20000) {
        var node = stack.pop();
        if (node.type === 'folder') {
          folders++;
          fsChildren(fs, node.id).forEach(function (kid) { stack.push(kid); });
        } else {
          files++;
          contentBytes += nodeSize(fs, node) || 0;
        }
      }
      var used = contentBytes;
      if (fs && typeof fs.usageBytes === 'function') {
        try { used = Math.max(0, Number(fs.usageBytes()) || 0); } catch (e) { /* keep content sum */ }
      }
      var quota = 5 * 1024 * 1024;
      var pct = Math.min(100, (used / quota) * 100);
      wrap.appendChild(h('div', 'files-side-title', 'Storage'));
      var bar = h('div', 'files-storage-bar');
      bar.setAttribute('role', 'progressbar');
      bar.setAttribute('aria-label', 'Storage used');
      bar.setAttribute('aria-valuemin', '0');
      bar.setAttribute('aria-valuemax', '100');
      bar.setAttribute('aria-valuenow', String(Math.round(pct)));
      var fill = h('div', 'files-storage-fill' + (pct >= 85 ? ' is-high' : ''));
      fill.style.width = Math.max(used ? 1.5 : 0, pct) + '%';
      bar.appendChild(fill);
      wrap.appendChild(bar);
      wrap.appendChild(h('div', 'files-storage-text',
        fmtBytes(used) + ' of ~5 MB · ' + (pct < 0.1 && used ? '<0.1' : pct.toFixed(1)) + '%'));
      wrap.appendChild(h('div', 'files-storage-text',
        files + (files === 1 ? ' file' : ' files') + ' · ' +
        folders + (folders === 1 ? ' folder' : ' folders')));
      if (topSizes.length && topSizes[0].size > 0) {
        wrap.appendChild(h('div', 'files-storage-text',
          'Largest: ' + topSizes[0].name + ' · ' + fmtBytes(topSizes[0].size)));
      }
      return wrap;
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
      sidebar.appendChild(h('div', 'files-spacer'));
      sidebar.appendChild(storageBlock());
    }

    function renderCrumbs() {
      crumbs.innerHTML = '';
      if (state.searching) {
        crumbs.appendChild(h('span', 'files-crumb is-current', 'Search: “' + state.query + '”'));
        crumbs.appendChild(btn('Clear search', 'btn btn-ghost', function () {
          state.searching = false;
          state.query = '';
          searchInput.value = '';
          selectOnly(null);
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
        var selected = isSelected(node.id);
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
              : fmtBytes(nodeTotalSize(node, 0))));
        } else {
          item = btn(null, 'files-row' + (selected ? ' is-selected' : ''), null,
            node.name + (node.type === 'folder' ? ' folder' : ' file'));
          item.appendChild(iconEl(fileIconName(node), 20));
          item.appendChild(h('span', 'files-row-name', node.name));
          item.appendChild(h('span', 'files-row-meta',
            node.type === 'folder'
              ? 'Folder · ' + fmtBytes(nodeTotalSize(node, 0))
              : fmtBytes(nodeSize(fs, node) || 0)));
          item.appendChild(h('span', 'files-row-meta', fmtDate(node.modified || node.created)));
        }
        if (state.selectMode || state.selectedIds.length > 1) {
          var check = h('span', 'files-check', selected ? '✓' : '');
          check.setAttribute('aria-hidden', 'true');
          item.insertBefore(check, item.firstChild);
        }
        item.setAttribute('aria-pressed', selected ? 'true' : 'false');
        /* Single tap: folders navigate immediately (Round 1 rule);
           files select + preview with a prominent Open button. */
        item.addEventListener('click', function (e) {
          if (state.selectMode || e.ctrlKey || e.metaKey || e.shiftKey) {
            e.preventDefault();
            toggleSelect(node, items, e);
            render();
            return;
          }
          if (node.type === 'folder') { openNode(node); return; }
          if (state.selectedId === node.id) { openNode(node); return; }
          selectOnly(node.id);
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
      var nodes = selectedNodes();
      if (nodes.length > 1) {
        preview.classList.add('has-selection');
        var icWrapM = h('div', 'files-preview-icon');
        icWrapM.appendChild(iconEl('folder', 48));
        preview.appendChild(icWrapM);
        preview.appendChild(h('div', 'files-preview-name', nodes.length + ' items selected'));
        var metaM = h('div', 'files-preview-meta');
        metaM.appendChild(h('span', null, 'Total size'));
        metaM.appendChild(h('span', null, fmtBytes(selectionSize(nodes))));
        metaM.appendChild(h('span', null, 'Folders'));
        metaM.appendChild(h('span', null,
          String(nodes.filter(function (n) { return n.type === 'folder'; }).length)));
        preview.appendChild(metaM);
        var names = h('ul', 'files-preview-names');
        nodes.slice(0, 10).forEach(function (n) { names.appendChild(h('li', null, n.name)); });
        if (nodes.length > 10) names.appendChild(h('li', null, '…and ' + (nodes.length - 10) + ' more'));
        preview.appendChild(names);
        var actionsM = h('div', 'files-preview-actions');
        actionsM.appendChild(btn('Move to…', 'btn btn-primary', function (e) { e.stopPropagation(); moveMenu(selMoveBtn); }));
        actionsM.appendChild(btn('Copy', 'btn', function () { copySelected('copy'); }));
        actionsM.appendChild(btn('Cut', 'btn', function () { copySelected('cut'); }));
        if (nodes.every(function (n) { return isInTrash(n.id); })) {
          actionsM.appendChild(btn('Restore', 'btn', function () { restoreSelected(); }));
        }
        var delM = btn(nodes.every(function (n) { return isInTrash(n.id); })
          ? 'Delete Forever…' : 'Move to Trash', 'btn btn-ghost', function () { deleteSelected(); });
        delM.setAttribute('data-destructive', '1');
        actionsM.appendChild(delM);
        actionsM.appendChild(btn('Clear Selection', 'btn btn-ghost', function () {
          selectOnly(null);
          render();
        }));
        preview.appendChild(actionsM);
        return;
      }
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
      if (node.type === 'folder') {
        metaRow('Items', String(fsChildren(fs, node.id).length));
        metaRow('Size', fmtBytes(nodeTotalSize(node, 0)));
      }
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
      state.selectedIds = state.selectedIds.filter(function (id) { return !!fsGet(fs, id); });
      if (state.selectedId && state.selectedIds.indexOf(state.selectedId) < 0) {
        state.selectedId = state.selectedIds[state.selectedIds.length - 1] || null;
      }
      renderSidebar();
      renderCrumbs();
      renderItems(items);
      renderPreview();
      var selNode = selectedNode();
      var selNodes = selectedNodes();
      var hasSel = selNodes.length > 0;
      var inTrashView = isInTrash(state.cwdId);
      renameBtn.disabled = selNodes.length !== 1;
      deleteBtn.disabled = !hasSel;
      deleteBtn.textContent = inTrashView ? 'Delete Forever' : 'Delete';
      copyBtn.disabled = !movableNodes(selNodes).length;
      cutBtn.disabled = !movableNodes(selNodes).length;
      selectBtn.setAttribute('aria-pressed', state.selectMode ? 'true' : 'false');
      selectBtn.classList.toggle('is-active', state.selectMode);
      selectBtn.textContent = state.selectMode ? 'Selecting' : 'Select';
      selbar.classList.toggle('is-on', state.selectMode || selNodes.length > 1);
      selCount.textContent = selNodes.length + ' selected' +
        (selNodes.length ? ' · ' + fmtBytes(selectionSize(selNodes)) : '');
      selAllBtn.disabled = !items.length;
      selMoveBtn.disabled = !movableNodes(selNodes).length;
      selDeleteBtn.disabled = !hasSel;
      selDeleteBtn.textContent = selNodes.length && selNodes.every(function (n) { return isInTrash(n.id); })
        ? 'Delete Forever' : 'Move to Trash';
      selClearBtn.disabled = !hasSel;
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
      restoreBtn.disabled = !selNodes.some(function (n) {
        var parent = trash ? fsPath(fs, n.id).slice(-2, -1)[0] : null;
        return !!(parent && parent.id === trash.id);
      });
      emptyTrashBtn.style.display = inTrashView ? '' : 'none';
      emptyTrashBtn.disabled = !(trash && fsChildren(fs, trash.id).length);
      newFolderBtn.disabled = inTrashView;
      newFileBtn.disabled = inTrashView;
      openBtn.disabled = selNodes.length !== 1;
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
      if (selNodes.length > 1) {
        status.appendChild(h('span', null, selNodes.length + ' selected · ' +
          fmtBytes(selectionSize(selNodes))));
      } else if (selNode) {
        status.appendChild(h('span', null, 'Selected: ' + selNode.name));
      }
      status.appendChild(h('span', null, 'Sort: ' + state.sort +
        (state.sortDir > 0 ? ' ↑' : ' ↓') + ' · ' + state.view + ' view'));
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
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        state.selectMode = true;
        selectAllVisible();
      }
      else if (e.key === 'Escape' && (state.selectMode || state.selectedIds.length > 1)) {
        e.preventDefault();
        state.selectMode = false;
        selectOnly(null);
        render();
      }
      else if (mod && e.key.toLowerCase() === 'c' && state.selectedId) { e.preventDefault(); copySelected('copy'); }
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
        if (e.shiftKey) {
          state.selectMode = true;
          if (!isSelected(items[idx].id)) state.selectedIds.push(items[idx].id);
          state.selectedId = items[idx].id;
        } else selectOnly(items[idx].id);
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
        selectOnly(node.id);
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
    var fontSize = Number(settingsGet(ctx, 'editor.fontSize', 16));
    if (!isFinite(fontSize)) fontSize = 16;
    fontSize = Math.max(16, Math.min(24, Math.round(fontSize)));
    var state = {
      tabs: [], activeKey: null, closed: false, pickerOpen: false, findOpen: false,
      matchCase: false, draftTimer: null, draftSavedAt: 0, draftTooLarge: false,
      discardOnClose: false, dragTabKey: null,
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
    /* Find-highlight mirror behind the (transparent-background) textarea. */
    var textWrap = h('div', 'editor-textwrap');
    var backdrop = h('div', 'editor-backdrop');
    backdrop.setAttribute('aria-hidden', 'true');
    textWrap.appendChild(backdrop);
    textWrap.appendChild(area);
    wrap.appendChild(gutter);
    wrap.appendChild(textWrap);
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
    findbar.appendChild(btn('Find Prev', 'btn', function () { findPrev(); }));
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
      backdrop.style.fontSize = state.fontSize + 'px';
      backdrop.style.whiteSpace = state.wrap ? 'pre-wrap' : 'pre';
      backdrop.style.overflowX = state.wrap ? 'hidden' : 'auto';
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
      fontDownBtn.disabled = state.fontSize <= 16;
      fontUpBtn.disabled = state.fontSize >= 24;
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
      state.fontSize = Math.max(16, Math.min(24, px));
      settingsSet(ctx, 'editor.fontSize', state.fontSize);
      applyEditorPrefs();
    }

    /* ---- Draft autosave: dirty tabs persist to settings (validated and
       size-capped on the way back in) so a reload or accidental close
       restores unsaved work. Saved/clean tabs drop out of the store. ---- */
    var DRAFT_MAX_TAB = 200000, DRAFT_MAX_TOTAL = 400000;
    function draftKey(tab) { return tab.fileId ? 'file:' + tab.fileId : 'name:' + tab.name; }
    function loadDrafts() {
      var raw = settingsGet(ctx, 'editor.drafts', null);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.tabs)) return [];
      var seen = {}, out = [], total = 0;
      raw.tabs.forEach(function (t) {
        if (!t || typeof t !== 'object' || Array.isArray(t)) return;
        if (typeof t.content !== 'string' || typeof t.savedContent !== 'string') return;
        if (t.content === t.savedContent) return;
        if (t.content.length > DRAFT_MAX_TAB || total + t.content.length > DRAFT_MAX_TOTAL) return;
        var fileId = (typeof t.fileId === 'string' && t.fileId) ? t.fileId : null;
        var name = cleanStr(t.name, 120) || 'Untitled.txt';
        var key = fileId ? 'file:' + fileId : 'name:' + name;
        if (seen[key]) return;
        seen[key] = true;
        total += t.content.length;
        out.push({
          fileId: fileId, name: name, content: t.content,
          savedContent: t.savedContent, updated: cleanTs(t.updated)
        });
      });
      return out;
    }
    function persistDrafts() {
      clearTimeout(state.draftTimer);
      state.draftTimer = null;
      syncFromArea();
      /* Merge with other editor windows' drafts instead of clobbering. */
      var merged = {};
      loadDrafts().forEach(function (d) {
        merged[d.fileId ? 'file:' + d.fileId : 'name:' + d.name] = d;
      });
      var total = 0, tooLarge = false;
      state.tabs.forEach(function (tab) {
        var key = draftKey(tab);
        if (!isDirty(tab)) { delete merged[key]; return; }
        if (tab.content.length > DRAFT_MAX_TAB || total + tab.content.length > DRAFT_MAX_TOTAL) {
          tooLarge = true;
          delete merged[key];
          return;
        }
        total += tab.content.length;
        merged[key] = {
          fileId: tab.fileId || null, name: tab.name, content: tab.content,
          savedContent: tab.savedContent, updated: Date.now()
        };
      });
      state.draftTooLarge = tooLarge;
      settingsSet(ctx, 'editor.drafts', {
        v: 1,
        tabs: Object.keys(merged).map(function (k) { return merged[k]; })
      });
      if (!tooLarge && state.tabs.some(isDirty)) state.draftSavedAt = Date.now();
      if (!state.tabs.some(isDirty)) state.draftSavedAt = 0;
    }
    function scheduleDraftSave() {
      clearTimeout(state.draftTimer);
      state.draftTimer = setTimeout(function () {
        if (state.closed) return;
        persistDrafts();
        renderStatus();
        renderTabs();
      }, 600);
    }
    function clearDrafts() {
      clearTimeout(state.draftTimer);
      state.draftTimer = null;
      state.draftSavedAt = 0;
      var keep = loadDrafts().filter(function (d) {
        return !state.tabs.some(function (tab) {
          return draftKey(tab) === (d.fileId ? 'file:' + d.fileId : 'name:' + d.name);
        });
      });
      settingsSet(ctx, 'editor.drafts', { v: 1, tabs: keep });
    }
    function restoreDrafts() {
      var drafts = loadDrafts();
      var restored = 0;
      drafts.forEach(function (d) {
        if (d.fileId) {
          var node = fsGet(fs, d.fileId);
          if (!node || node.type !== 'file') return; /* file gone: drop draft */
          state.tabs.push({
            key: uid('tab'), fileId: node.id, name: node.name,
            content: d.content, savedContent: fsRead(fs, node)
          });
        } else {
          state.tabs.push({
            key: uid('tab'), fileId: null, name: d.name,
            content: d.content, savedContent: d.savedContent
          });
        }
        restored++;
      });
      if (restored) {
        var active = state.tabs[state.tabs.length - 1];
        state.activeKey = active.key;
        area.value = active.content;
        state.draftSavedAt = Date.now();
      }
      return restored;
    }

    function moveTab(key, delta) {
      var idx = -1;
      state.tabs.forEach(function (t, i) { if (t.key === key) idx = i; });
      var next = idx + delta;
      if (idx < 0 || next < 0 || next >= state.tabs.length) return;
      var tab = state.tabs.splice(idx, 1)[0];
      state.tabs.splice(next, 0, tab);
      renderTabs();
      var elTab = tabsBar.querySelector('[data-tab-key="' + key + '"]');
      if (elTab) elTab.focus();
    }
    function closeTabs(keys, keepKey) {
      syncFromArea();
      var targets = state.tabs.filter(function (t) { return keys.indexOf(t.key) >= 0; });
      if (!targets.length) return;
      function doClose() {
        var dropKeys = targets.map(draftKey);
        settingsSet(ctx, 'editor.drafts', {
          v: 1,
          tabs: loadDrafts().filter(function (d) {
            return dropKeys.indexOf(d.fileId ? 'file:' + d.fileId : 'name:' + d.name) < 0;
          })
        });
        state.tabs = state.tabs.filter(function (t) { return keys.indexOf(t.key) < 0; });
        if (keepKey && state.tabs.some(function (t) { return t.key === keepKey; })) {
          state.activeKey = keepKey;
        } else if (!state.tabs.some(function (t) { return t.key === state.activeKey; })) {
          var next = state.tabs[state.tabs.length - 1];
          state.activeKey = next ? next.key : null;
        }
        var active = activeTab();
        area.value = active ? active.content : '';
        if (!state.tabs.length) newTab();
        else renderAll();
        persistDrafts();
      }
      var dirty = targets.filter(isDirty);
      if (dirty.length) {
        uiConfirm({
          title: dirty.length === 1
            ? 'Discard changes to “' + dirty[0].name + '”?'
            : 'Discard changes in ' + dirty.length + ' tabs?',
          body: 'Unsaved changes in: ' + dirty.map(function (t) { return t.name; }).join(', ') +
            '. Closing will discard them.',
          danger: true
        }).then(function (yes) { if (yes) doClose(); });
      } else doClose();
    }
    function tabMenu(e, tab) {
      e.preventDefault();
      var idx = state.tabs.indexOf(tab);
      var others = state.tabs.filter(function (t) { return t.key !== tab.key; })
        .map(function (t) { return t.key; });
      var right = state.tabs.slice(idx + 1).map(function (t) { return t.key; });
      var items = [
        { label: 'Close Tab', action: function () { closeTab(tab.key); } }
      ];
      if (others.length) {
        items.push({ label: 'Close Other Tabs', action: function () { closeTabs(others, tab.key); } });
      }
      if (right.length) {
        items.push({ label: 'Close Tabs to the Right', action: function () { closeTabs(right, tab.key); } });
      }
      if (idx > 0) items.push({ label: 'Move Tab Left', action: function () { moveTab(tab.key, -1); } });
      if (idx < state.tabs.length - 1) {
        items.push({ label: 'Move Tab Right', action: function () { moveTab(tab.key, 1); } });
      }
      uiMenu(e.clientX, e.clientY, items, el);
    }

    function renderTabs() {
      tabsBar.innerHTML = '';
      state.tabs.forEach(function (tab) {
        var t = btn(null, 'editor-tab' + (tab.key === state.activeKey ? ' is-active' : ''), null,
          'Tab: ' + tab.name + (isDirty(tab) ? ' (unsaved changes)' : '') +
          '. Drag to reorder, Alt+arrow keys move it, right-click for tab actions.');
        t.setAttribute('role', 'tab');
        t.setAttribute('aria-selected', tab.key === state.activeKey ? 'true' : 'false');
        t.setAttribute('data-tab-key', tab.key);
        t.title = tab.name + ' — drag to reorder';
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
        t.addEventListener('contextmenu', function (e) { tabMenu(e, tab); });
        t.addEventListener('keydown', function (e) {
          if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            e.preventDefault();
            moveTab(tab.key, e.key === 'ArrowLeft' ? -1 : 1);
          }
        });
        t.draggable = true;
        t.addEventListener('dragstart', function (e) {
          state.dragTabKey = tab.key;
          t.classList.add('is-dragging');
          try {
            e.dataTransfer.setData('text/plain', tab.key);
            e.dataTransfer.effectAllowed = 'move';
          } catch (err) { /* dragTabKey carries it */ }
        });
        t.addEventListener('dragend', function () {
          state.dragTabKey = null;
          renderTabs();
        });
        t.addEventListener('dragover', function (e) {
          if (!state.dragTabKey || state.dragTabKey === tab.key) return;
          e.preventDefault();
          var rect = t.getBoundingClientRect();
          var after = e.clientX > rect.left + rect.width / 2;
          t.classList.toggle('is-drop-after', after);
          t.classList.toggle('is-drop-before', !after);
          t._dropAfter = after;
        });
        t.addEventListener('dragleave', function () {
          t.classList.remove('is-drop-before');
          t.classList.remove('is-drop-after');
        });
        t.addEventListener('drop', function (e) {
          if (!state.dragTabKey || state.dragTabKey === tab.key) return;
          e.preventDefault();
          var from = -1, to = -1;
          state.tabs.forEach(function (tb, i) {
            if (tb.key === state.dragTabKey) from = i;
            if (tb.key === tab.key) to = i;
          });
          state.dragTabKey = null;
          if (from < 0 || to < 0) { renderTabs(); return; }
          var moved = state.tabs.splice(from, 1)[0];
          var insert = to + (t._dropAfter ? 1 : 0);
          if (from < insert) insert--;
          state.tabs.splice(Math.max(0, Math.min(state.tabs.length, insert)), 0, moved);
          renderTabs();
        });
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
        if (isDirty(tab) && state.draftTooLarge) {
          status.appendChild(h('span', null, 'Draft too large to autosave — Save to keep it'));
        } else if (isDirty(tab) && state.draftSavedAt) {
          status.appendChild(h('span', null, 'Draft autosaved ' +
            new Date(state.draftSavedAt).toLocaleTimeString(undefined,
              { hour: 'numeric', minute: '2-digit' })));
        }
        if (tab.fileId) {
          var path = fsPath(fs, tab.fileId).map(function (n, i) { return i === 0 ? 'Home' : n.name; }).join(' / ');
          if (path) status.appendChild(h('span', null, path));
        }
      }
      dirtyLabel.textContent = tab && isDirty(tab)
        ? (state.draftSavedAt && !state.draftTooLarge ? '● Unsaved · draft saved' : '● Unsaved') : '';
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

    function closeTab(key) { closeTabs([key], null); }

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
        persistDrafts();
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
        persistDrafts();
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
    function currentMatchIndex(matches) {
      var start = area.selectionStart || 0;
      var end = area.selectionEnd || 0;
      for (var i = 0; i < matches.length; i++) {
        if (matches[i] === start && end - start === findInput.value.length) return i;
      }
      return -1;
    }
    function renderFindHighlight(matches) {
      if (!state.findOpen || !findInput.value || !matches.length ||
          area.value.length > 200000) {
        backdrop.innerHTML = '';
        return;
      }
      var q = findInput.value;
      var current = currentMatchIndex(matches);
      var out = '', last = 0;
      matches.slice(0, 500).forEach(function (idx, i) {
        out += esc(area.value.slice(last, idx));
        out += '<mark' + (i === current ? ' class="is-current"' : '') + '>' +
          esc(area.value.slice(idx, idx + q.length)) + '</mark>';
        last = idx + q.length;
      });
      out += esc(area.value.slice(last));
      /* Trailing newline needs a filler so the mirror keeps the height. */
      backdrop.innerHTML = out + '\n ';
      backdrop.scrollTop = area.scrollTop;
      backdrop.scrollLeft = area.scrollLeft;
    }
    function updateFindCount() {
      if (!state.findOpen) { backdrop.innerHTML = ''; return; }
      var q = findInput.value;
      if (!q) { findCount.textContent = ''; backdrop.innerHTML = ''; return; }
      var matches = findMatches();
      var current = currentMatchIndex(matches);
      findCount.textContent = !matches.length ? 'No matches'
        : current >= 0 ? (current + 1) + ' of ' + matches.length +
            (matches.length === 1 ? ' match' : ' matches')
        : matches.length + (matches.length === 1 ? ' match' : ' matches');
      renderFindHighlight(matches);
    }
    function jumpToMatch(idx) {
      area.focus();
      area.setSelectionRange(idx, idx + findInput.value.length);
      /* Keep the match visible: approximate scroll from line position. */
      var line = area.value.slice(0, idx).split('\n').length - 1;
      var lineH = state.fontSize * 1.55;
      if (line * lineH < area.scrollTop ||
          line * lineH > area.scrollTop + area.clientHeight - lineH * 2) {
        area.scrollTop = Math.max(0, line * lineH - area.clientHeight / 3);
      }
      backdrop.scrollTop = area.scrollTop;
      backdrop.scrollLeft = area.scrollLeft;
      renderStatus();
      updateFindCount();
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
      jumpToMatch(next);
    }
    function findPrev() {
      var q = findInput.value;
      if (!q) { findInput.focus(); return; }
      var matches = findMatches();
      if (!matches.length) { findCount.textContent = 'No matches'; return; }
      var from = (area.selectionStart || 0);
      var prev = null;
      for (var i = matches.length - 1; i >= 0; i--) {
        if (matches[i] < from) { prev = matches[i]; break; }
      }
      if (prev == null) prev = matches[matches.length - 1];
      jumpToMatch(prev);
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
      scheduleDraftSave();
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
      scheduleDraftSave();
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
      } else {
        backdrop.innerHTML = '';
        area.focus();
      }
    }
    findInput.addEventListener('input', updateFindCount);
    findInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) findPrev(); else findNext(); }
      if (e.key === 'Escape') toggleFind(false);
    });
    replaceInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); replaceOne(); }
      if (e.key === 'Escape') toggleFind(false);
    });

    area.addEventListener('input', function () {
      syncFromArea();
      scheduleDraftSave();
      renderTabs();
      renderGutter();
      renderStatus();
      renderPreview();
      updateFindCount();
    });
    area.addEventListener('scroll', function () {
      gutter.scrollTop = area.scrollTop;
      backdrop.scrollTop = area.scrollTop;
      backdrop.scrollLeft = area.scrollLeft;
    });
    area.addEventListener('click', function () { renderStatus(); updateFindCount(); });
    area.addEventListener('keyup', function () { renderStatus(); updateFindCount(); });
    area.addEventListener('keydown', function (e) {
      if (e.key === 'Tab') {
        e.preventDefault();
        var start = area.selectionStart;
        area.value = area.value.slice(0, start) + '  ' + area.value.slice(area.selectionEnd);
        area.setSelectionRange(start + 2, start + 2);
        syncFromArea();
        scheduleDraftSave();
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

    /* Unsaved drafts come back first; an explicit file/content arg then
       opens on top (reusing its restored draft tab when there is one). */
    var restoredDrafts = restoreDrafts();
    if (ctx.args && ctx.args.fileId) {
      if (!openFile(ctx.args.fileId) && !state.tabs.length) newTab();
    } else if (ctx.args && typeof ctx.args.content === 'string') {
      newTab(ctx.args.content, ctx.args.name);
    } else if (!restoredDrafts) {
      /* Start on Welcome.txt when it exists, else a fresh untitled tab. */
      var docs = documentsFolder(fs);
      var welcome = docs ? findChild(fs, docs.id, 'Welcome.txt') : null;
      if (welcome) openFile(welcome.id);
      else newTab();
    }
    applyEditorPrefs();
    renderAll();
    if (restoredDrafts && !(ctx.args && (ctx.args.fileId || typeof ctx.args.content === 'string'))) {
      notify(ctx, 'Draft restored',
        restoredDrafts + (restoredDrafts === 1 ? ' unsaved tab' : ' unsaved tabs') +
        ' recovered from autosave.');
    }
    function onVisibility() {
      if (document.hidden && !state.closed) persistDrafts();
    }
    document.addEventListener('visibilitychange', onVisibility);

    return {
      el: el,
      onArgs: function (args) { applyArgs(args); },
      canClose: function () {
        syncFromArea();
        if (!anyDirty()) return true;
        persistDrafts();
        var names = state.tabs.filter(isDirty).map(function (t) { return t.name; }).join(', ');
        return uiConfirm({
          title: 'Discard unsaved changes?',
          body: 'Unsaved changes in: ' + names +
            '. Drafts are autosaved, but closing now discards them for good.',
          danger: true
        }).then(function (yes) {
          if (yes) state.discardOnClose = true;
          return yes;
        });
      },
      onClose: function () {
        document.removeEventListener('visibilitychange', onVisibility);
        syncFromArea();
        if (state.discardOnClose || !anyDirty()) clearDrafts();
        else persistDrafts();
        state.closed = true;
      }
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
    var seenNoteIds = {};
    data.notes = data.notes.filter(function (n) {
      return n && typeof n === 'object' && !Array.isArray(n);
    }).map(function (n) {
      var created = cleanTs(n.created);
      return {
        id: cleanId(n.id, 'note', seenNoteIds),
        title: cleanStr(n.title, 300),
        body: cleanStr(n.body, 500000),
        color: NOTE_COLORS.some(function (c) { return c.id === n.color; }) ? n.color : 'amber',
        pinned: n.pinned === true,
        archived: n.archived === true,
        created: created,
        modified: cleanTs(n.modified || created)
      };
    });

    var sortPref = settingsGet(ctx, 'notes.sort', 'edited');
    if (['edited', 'created', 'title'].indexOf(sortPref) < 0) sortPref = 'edited';
    var state = {
      activeId: null, query: '', closed: false, saveTimer: null, dirty: false,
      sort: sortPref,
      view: settingsGet(ctx, 'notes.view', 'active') === 'archived' ? 'archived' : 'active',
      checklistSig: ''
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
    exportAllBtn.title = 'Download the notes in this view as one Markdown file';
    var archiveBtn = btn('Archive', 'btn', function () { toggleArchive(); });
    var checklistBtn = btn('☑ Checklist Item', 'btn btn-ghost', function () { addChecklistItem(); });
    checklistBtn.title = 'Add a "- [ ]" checklist line to this note';
    toolbar.appendChild(newBtn);
    toolbar.appendChild(pinBtn);
    toolbar.appendChild(archiveBtn);
    toolbar.appendChild(checklistBtn);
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
    var viewSeg = h('div', 'notes-viewseg');
    var activeViewBtn = btn('Active', 'btn btn-ghost', function () { setView('active'); });
    var archivedViewBtn = btn('Archived', 'btn btn-ghost', function () { setView('archived'); });
    viewSeg.appendChild(activeViewBtn);
    viewSeg.appendChild(archivedViewBtn);
    sidebar.appendChild(searchInput);
    sidebar.appendChild(viewSeg);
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
    var checklistPane = h('div', 'notes-checklist');
    editorPane.appendChild(titleInput);
    editorPane.appendChild(bodyInput);
    editorPane.appendChild(checklistPane);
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

    function setView(view) {
      state.view = view;
      settingsSet(ctx, 'notes.view', view);
      var notes = sortedNotes();
      if (!notes.some(function (n) { return n.id === state.activeId; })) {
        state.activeId = notes.length ? notes[0].id : null;
      }
      renderAll();
    }
    /* Checklist lines are plain markdown in the body: "- [ ]" / "- [x]".
       The panel below the editor toggles them in place. */
    var CHECK_RE = /^(\s*)- \[([ xX])\]\s?(.*)$/;
    function checklistItems(note) {
      if (!note) return [];
      var out = [];
      note.body.split('\n').forEach(function (line, i) {
        var m = CHECK_RE.exec(line);
        if (m) out.push({ line: i, done: m[2].toLowerCase() === 'x', text: m[3] });
      });
      return out;
    }
    function toggleChecklistLine(lineIdx) {
      var note = activeNote();
      if (!note) return;
      var lines = note.body.split('\n');
      var m = CHECK_RE.exec(lines[lineIdx] || '');
      if (!m) return;
      lines[lineIdx] = m[1] + '- [' + (m[2].toLowerCase() === 'x' ? ' ' : 'x') + '] ' + m[3];
      note.body = lines.join('\n');
      note.modified = Date.now();
      bodyInput.value = note.body;
      scheduleSave();
      renderList();
      renderEditor();
    }
    function addChecklistItem() {
      var note = activeNote();
      if (!note) return;
      var prefix = note.body && !/\n$/.test(note.body) ? '\n' : '';
      note.body = note.body + prefix + '- [ ] ';
      note.modified = Date.now();
      bodyInput.value = note.body;
      scheduleSave();
      renderList();
      renderEditor();
      bodyInput.focus();
      bodyInput.setSelectionRange(bodyInput.value.length, bodyInput.value.length);
      bodyInput.scrollTop = bodyInput.scrollHeight;
    }
    function renderChecklist() {
      var note = activeNote();
      var items = checklistItems(note);
      var sig = note ? note.id + '|' + items.map(function (it) {
        return (it.done ? '1' : '0') + it.text;
      }).join('|') : '';
      checklistPane.classList.toggle('is-on', !!note && items.length > 0);
      if (sig === state.checklistSig && checklistPane.childNodes.length) return;
      state.checklistSig = sig;
      checklistPane.innerHTML = '';
      if (!note || !items.length) return;
      var done = items.filter(function (it) { return it.done; }).length;
      checklistPane.appendChild(h('div', 'notes-checklist-title',
        'Checklist · ' + done + '/' + items.length + ' done'));
      items.forEach(function (it) {
        var row = h('label', 'notes-check-row');
        var boxWrap = h('span', 'notes-check-box');
        var box = h('input');
        box.type = 'checkbox';
        box.checked = it.done;
        box.setAttribute('aria-label', (it.done ? 'Uncheck: ' : 'Check: ') + (it.text || 'checklist item'));
        box.addEventListener('change', function () { toggleChecklistLine(it.line); });
        boxWrap.appendChild(box);
        row.appendChild(boxWrap);
        row.appendChild(h('span', 'notes-check-label' + (it.done ? ' is-done' : ''),
          it.text || '(empty item)'));
        checklistPane.appendChild(row);
      });
    }
    function toggleArchive() {
      var note = activeNote();
      if (!note) return;
      note.archived = !note.archived;
      note.modified = Date.now();
      scheduleSave();
      var rest = sortedNotes();
      state.activeId = rest.length ? rest[0].id : null;
      renderAll();
      notify(ctx, note.archived ? 'Note archived' : 'Note restored',
        (note.title || 'Untitled') + (note.archived
          ? ' — find it under Archived.' : ' — back in Active notes.'));
    }

    function sortedNotes(ignoreQuery) {
      var q = ignoreQuery ? '' : state.query;
      return data.notes.filter(function (n) {
        if (state.view === 'archived' ? !n.archived : n.archived) return false;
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
        empty.appendChild(h('div', null, state.query ? 'No notes match your search.'
          : state.view === 'archived' ? 'No archived notes. Archive a note to tuck it away here.'
          : 'No notes yet.'));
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
        var checks = checklistItems(note);
        if (checks.length) {
          titleRow.appendChild(h('span', 'notes-item-badge',
            '☑ ' + checks.filter(function (c) { return c.done; }).length + '/' + checks.length));
        }
        item.appendChild(titleRow);
        var snippet = note.body.trim().split('\n')[0] || 'No additional text';
        item.appendChild(h('span', 'notes-item-snippet', snippet));
        item.appendChild(h('span', 'notes-item-date', fmtDate(note.modified)));
        item.addEventListener('contextmenu', function (e) {
          e.preventDefault();
          selectNote(note.id);
          uiMenu(e.clientX, e.clientY, [
            { label: note.pinned ? 'Unpin' : 'Pin', action: function () { togglePin(); } },
            { label: 'Add checklist item', action: function () { addChecklistItem(); } },
            { label: note.archived ? 'Restore from Archive' : 'Archive', action: function () { toggleArchive(); } },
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
      archiveBtn.disabled = !note;
      checklistBtn.disabled = !note;
      exportAllBtn.disabled = !sortedNotes(true).length;
      exportAllBtn.textContent = state.view === 'archived' ? 'Export Archived' : 'Export All';
      pinBtn.textContent = note && note.pinned ? 'Unpin' : 'Pin';
      archiveBtn.textContent = note && note.archived ? 'Unarchive' : 'Archive';
      var activeCount = data.notes.filter(function (n) { return !n.archived; }).length;
      var archivedCount = data.notes.length - activeCount;
      activeViewBtn.textContent = 'Active (' + activeCount + ')';
      archivedViewBtn.textContent = 'Archived (' + archivedCount + ')';
      activeViewBtn.setAttribute('aria-pressed', state.view === 'active' ? 'true' : 'false');
      archivedViewBtn.setAttribute('aria-pressed', state.view === 'archived' ? 'true' : 'false');
      activeViewBtn.classList.toggle('is-active', state.view === 'active');
      archivedViewBtn.classList.toggle('is-active', state.view === 'archived');
      renderChecklist();
      if (note) {
        if (titleInput.value !== note.title) titleInput.value = note.title;
        if (bodyInput.value !== note.body) bodyInput.value = note.body;
      }
      status.innerHTML = '';
      status.appendChild(h('span', null, activeCount + ' active · ' + archivedCount + ' archived'));
      if (note) {
        var words = note.body.trim() ? note.body.trim().split(/\s+/).length : 0;
        status.appendChild(h('span', null, words + (words === 1 ? ' word' : ' words')));
        var checks = checklistItems(note);
        if (checks.length) {
          status.appendChild(h('span', null, 'Checklist ' +
            checks.filter(function (c) { return c.done; }).length + '/' + checks.length));
        }
        status.appendChild(h('span', null, 'Edited ' + fmtDate(note.modified)));
      }
      status.appendChild(h('span', null, 'Stored in Documents/Notes.json'));
    }

    function renderAll(rerenderEditor) {
      renderList();
      renderColors();
      if (rerenderEditor !== false) renderEditor();
      else {
        var note = activeNote();
        pinBtn.disabled = !note;
        deleteBtn.disabled = !note;
        exportBtn.disabled = !note;
        archiveBtn.disabled = !note;
        checklistBtn.disabled = !note;
        exportAllBtn.disabled = !sortedNotes(true).length;
        pinBtn.textContent = note && note.pinned ? 'Unpin' : 'Pin';
        archiveBtn.textContent = note && note.archived ? 'Unarchive' : 'Archive';
      }
    }

    function selectNote(id) {
      state.activeId = id;
      renderAll();
    }

    function createNote() {
      var note = {
        id: uid('note'), title: '', body: '', color: 'amber',
        pinned: false, archived: false, created: Date.now(), modified: Date.now()
      };
      data.notes.unshift(note);
      state.view = 'active';
      settingsSet(ctx, 'notes.view', 'active');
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
      var notes = sortedNotes(true);
      if (!notes.length) {
        notify(ctx, 'Nothing to export',
          state.view === 'archived' ? 'No archived notes yet.' : 'Create a note first.');
        return;
      }
      var text = notes.map(noteMarkdown).join('\n---\n\n');
      if (downloadText('notes-export.md', text, 'text/markdown')) {
        notify(ctx, 'Notes exported',
          notes.length + (notes.length === 1 ? ' note' : ' notes') +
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
    if (!initial.length && state.view === 'archived') {
      state.view = 'active';
      initial = sortedNotes();
    }
    state.activeId = initial.length ? initial[0].id : null;
    renderAll();

    return {
      el: el,
      onArgs: function (args) {
        if (args && args.noteId && data.notes.some(function (n) { return n.id === args.noteId; })) {
          var target = data.notes.filter(function (n) { return n.id === args.noteId; })[0];
          state.view = target.archived ? 'archived' : 'active';
          settingsSet(ctx, 'notes.view', state.view);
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
        listId: 'inbox', done: false, due: todayStr(0), created: Date.now(),
        priority: 'normal', repeat: 'none', tags: ['welcome'],
        subtasks: [{ id: uid('sub'), title: 'Open the subtasks and check this off', done: false }]
      }]
    };
    var store = loadJsonStore(fs, 'Tasks.json', fallback);
    var data = store.data;
    if (!Array.isArray(data.lists) || !data.lists.length) data.lists = [{ id: 'inbox', name: 'Inbox' }];
    if (!Array.isArray(data.tasks)) data.tasks = [];
    var seenListIds = {};
    data.lists = data.lists.filter(function (l) {
      return l && typeof l === 'object' && !Array.isArray(l) && cleanStr(l.name, 80).trim();
    }).map(function (l) {
      return { id: cleanId(l.id, 'list', seenListIds), name: cleanStr(l.name, 80).trim() };
    });
    if (!data.lists.length) data.lists = [{ id: 'inbox', name: 'Inbox' }];
    var seenTaskIds = {};
    data.tasks = data.tasks.filter(function (t) {
      return t && typeof t === 'object' && !Array.isArray(t) && cleanStr(t.title, 300).trim();
    }).map(function (t) {
      var seenSubIds = {};
      var subtasks = Array.isArray(t.subtasks) ? t.subtasks.filter(function (st) {
        return st && typeof st === 'object' && !Array.isArray(st) && cleanStr(st.title, 200).trim();
      }).slice(0, 50).map(function (st) {
        return {
          id: cleanId(st.id, 'sub', seenSubIds),
          title: cleanStr(st.title, 200).trim(),
          done: st.done === true
        };
      }) : [];
      return {
        id: cleanId(t.id, 'task', seenTaskIds), title: cleanStr(t.title, 300).trim(),
        listId: data.lists.some(function (l) { return l.id === t.listId; })
          ? t.listId : data.lists[0].id,
        done: t.done === true,
        due: validDateStr(t.due), created: cleanTs(t.created),
        priority: priorityOf(t).id, repeat: repeatOf(t).id,
        tags: cleanTags(t.tags), subtasks: subtasks
      };
    });

    var state = {
      view: 'today', /* 'today' | 'overdue' | 'all' | 'done' | listId */
      query: '', sort: 'due', editingId: null, expandedId: null, tagFilter: '',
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
    var addTags = h('input', 'tasks-input');
    addTags.type = 'text';
    addTags.placeholder = 'Tags (comma separated)';
    addTags.setAttribute('aria-label', 'Task tags, comma separated');
    var addBtn = btn('Add Task', 'btn btn-primary', function () { addTask(); });
    addBar.appendChild(addTitle);
    addBar.appendChild(addTags);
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
    var tagChipBtn = btn('', 'btn btn-ghost', function () {
      state.tagFilter = '';
      renderAll();
    });
    tagChipBtn.style.display = 'none';
    var clearBtn = btn('Clear Completed', 'btn btn-ghost', function () { clearCompleted(); });
    clearBtn.setAttribute('data-destructive', '1');
    filterBar.appendChild(searchInput);
    filterBar.appendChild(tagChipBtn);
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
    addTags.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') addTask();
    });

    function listName(id) {
      for (var i = 0; i < data.lists.length; i++) {
        if (data.lists[i].id === id) return data.lists[i].name;
      }
      return 'Inbox';
    }
    function isCustomView() {
      return ['today', 'overdue', 'all', 'done'].indexOf(state.view) < 0;
    }
    function viewTasks() {
      var today = todayStr(0);
      var tasks = data.tasks.filter(function (t) {
        if (state.view === 'today') return !t.done && t.due && t.due <= today;
        if (state.view === 'overdue') return !t.done && t.due && t.due < today;
        if (state.view === 'done') return t.done;
        if (state.view === 'all') return true;
        return t.listId === state.view;
      });
      if (state.tagFilter) {
        tasks = tasks.filter(function (t) { return t.tags.indexOf(state.tagFilter) >= 0; });
      }
      if (state.query) {
        tasks = tasks.filter(function (t) {
          return t.title.toLowerCase().indexOf(state.query) >= 0 ||
            t.tags.some(function (tag) { return tag.indexOf(state.query.replace(/^#/, '')) >= 0; }) ||
            t.subtasks.some(function (st) {
              return st.title.toLowerCase().indexOf(state.query) >= 0;
            });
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
        if (view === 'overdue') return !t.done && t.due && t.due < today;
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
      [['today', 'Today', 'clock'], ['overdue', 'Overdue', 'star'],
       ['all', 'All', 'task'], ['done', 'Done', 'check']].forEach(function (v) {
        var b = btn(null, 'tasks-listbtn' + (state.view === v[0] ? ' is-active' : ''), function () {
          state.view = v[0];
          state.editingId = null;
          renderAll();
        }, 'Show ' + v[1] + ' tasks');
        b.appendChild(iconEl(v[2], 17));
        b.appendChild(h('span', 'tasks-listbtn-name', v[1]));
        var count = countFor(v[0]);
        b.appendChild(h('span',
          'tasks-count' + (v[0] === 'overdue' && count ? ' is-overdue' : ''), String(count)));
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
          state.query || state.tagFilter ? 'No tasks match your filter.'
            : state.view === 'today' ? 'Nothing due today. Enjoy the sky.'
            : state.view === 'overdue' ? 'Nothing overdue. All caught up.'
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
      var overdue = countFor('overdue');
      tagChipBtn.style.display = state.tagFilter ? '' : 'none';
      tagChipBtn.textContent = state.tagFilter ? '#' + state.tagFilter + ' ×' : '';
      tagChipBtn.setAttribute('aria-label', 'Clear tag filter ' + state.tagFilter);
      status.innerHTML = '';
      status.appendChild(h('span', null, (total - done) + ' open'));
      if (overdue) {
        status.appendChild(h('span', 'tasks-overdue-note',
          '⚠ ' + overdue + ' overdue'));
      }
      status.appendChild(h('span', null, done + ' done'));
      var subTotal = 0, subDone = 0;
      data.tasks.forEach(function (t) {
        subTotal += t.subtasks.length;
        subDone += t.subtasks.filter(function (st) { return st.done; }).length;
      });
      if (subTotal) status.appendChild(h('span', null, 'Subtasks ' + subDone + '/' + subTotal));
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
        var tagsIn = h('input', 'tasks-input');
        tagsIn.type = 'text';
        tagsIn.value = task.tags.join(', ');
        tagsIn.placeholder = 'Tags (comma separated)';
        tagsIn.setAttribute('aria-label', 'Edit task tags, comma separated');
        function saveEdit() {
          var title = titleIn.value.trim();
          if (!title) { notify(ctx, 'Title needed', 'A task needs a title.'); return; }
          task.title = title;
          task.due = dueIn.value || '';
          task.listId = listIn.value;
          task.priority = priorityIn.value;
          task.repeat = repeatIn.value;
          task.tags = parseTagsInput(tagsIn.value);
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
        row.appendChild(tagsIn);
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
            priority: priorityOf(task).id, repeat: repeatOf(task).id,
            tags: task.tags.slice(),
            subtasks: task.subtasks.map(function (st) {
              return { id: uid('sub'), title: st.title, done: false };
            })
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
      var checkWrap = h('label', 'tasks-checkwrap');
      checkWrap.appendChild(check);
      row.appendChild(checkWrap);

      var title = h('span', 'tasks-title' + (task.done ? ' is-done' : ''), task.title);
      row.appendChild(title);

      if (!isCustomView()) row.appendChild(h('span', 'tasks-badge', listName(task.listId)));
      if (task.due) {
        var today = todayStr(0);
        var cls = 'tasks-badge';
        var label = dueLabel(task.due);
        if (!task.done && task.due < today) { cls += ' is-overdue'; label = '⚠ Overdue · ' + label; }
        else if (!task.done && task.due === today) { cls += ' is-today'; label = 'Due today'; }
        row.appendChild(h('span', cls, label));
      }
      task.tags.forEach(function (tag) {
        var tagBtn = btn('#' + tag, 'tasks-badge tasks-tag', function () {
          state.tagFilter = state.tagFilter === tag ? '' : tag;
          renderAll();
        }, 'Filter by tag ' + tag);
        tagBtn.setAttribute('aria-pressed', state.tagFilter === tag ? 'true' : 'false');
        row.appendChild(tagBtn);
      });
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
      var subDoneCount = task.subtasks.filter(function (st) { return st.done; }).length;
      var subBtn = btn(task.subtasks.length
        ? '☑ ' + subDoneCount + '/' + task.subtasks.length
        : '+ Subtask', 'btn btn-ghost', function () {
        state.expandedId = state.expandedId === task.id ? null : task.id;
        renderList();
      }, (state.expandedId === task.id ? 'Hide' : 'Show') + ' subtasks for ' + task.title);
      subBtn.setAttribute('aria-expanded', state.expandedId === task.id ? 'true' : 'false');
      row.appendChild(subBtn);
      row.appendChild(btn('Edit', 'btn btn-ghost', function () {
        state.editingId = task.id;
        renderList();
      }, 'Open task editor: ' + task.title));
      var del = iconBtn('trash', 'Delete task: ' + task.title, 'btn btn-icon', function () {
        deleteTask(task);
      });
      del.setAttribute('data-destructive', '1');
      row.appendChild(del);
      if (state.expandedId === task.id) row.appendChild(subtaskPanel(task));
      return row;
    }

    function subtaskPanel(task) {
      var panel = h('div', 'tasks-subs');
      task.subtasks.forEach(function (st) {
        var subRow = h('div', 'tasks-sub-row');
        var wrap = h('label', 'tasks-checkwrap');
        var box = h('input', 'tasks-check');
        box.type = 'checkbox';
        box.checked = st.done;
        box.setAttribute('aria-label', (st.done ? 'Mark subtask not done: ' : 'Mark subtask done: ') + st.title);
        box.addEventListener('change', function () {
          st.done = box.checked;
          scheduleSave();
          renderList();
        });
        wrap.appendChild(box);
        subRow.appendChild(wrap);
        subRow.appendChild(h('span', 'tasks-sub-title' + (st.done ? ' is-done' : ''), st.title));
        var delSub = iconBtn('trash', 'Delete subtask: ' + st.title, 'btn btn-icon', function () {
          task.subtasks = task.subtasks.filter(function (x) { return x.id !== st.id; });
          scheduleSave();
          renderList();
        });
        delSub.setAttribute('data-destructive', '1');
        subRow.appendChild(delSub);
        panel.appendChild(subRow);
      });
      var addRow = h('div', 'tasks-sub-add');
      var subInput = h('input', 'tasks-input');
      subInput.type = 'text';
      subInput.placeholder = 'Add a subtask…';
      subInput.setAttribute('aria-label', 'New subtask for ' + task.title);
      function addSub() {
        var title = subInput.value.trim();
        if (!title) { subInput.focus(); return; }
        if (task.subtasks.length >= 50) {
          notify(ctx, 'Subtask limit', 'A task can have up to 50 subtasks.');
          return;
        }
        task.subtasks.push({ id: uid('sub'), title: title.slice(0, 200), done: false });
        scheduleSave();
        renderList();
        var again = listWrap.querySelector('.tasks-sub-add .tasks-input');
        if (again) again.focus();
      }
      subInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') addSub();
      });
      addRow.appendChild(subInput);
      addRow.appendChild(btn('Add Subtask', 'btn', addSub));
      panel.appendChild(addRow);
      return panel;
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
        repeat: addRepeat.value || 'none',
        tags: parseTagsInput(addTags.value), subtasks: []
      };
      data.tasks.unshift(task);
      addTitle.value = '';
      addTags.value = '';
      addDue.value = '';
      addRepeat.value = 'none';
      if (state.tagFilter && task.tags.indexOf(state.tagFilter) < 0) state.tagFilter = '';
      if (state.query) { state.query = ''; searchInput.value = ''; }
      /* If the new task would be invisible in this view, jump to its list. */
      if (state.view === 'done' || state.view === 'overdue' ||
          (isCustomView() && state.view !== task.listId) ||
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
        if (args && args.view && (['today', 'overdue', 'all', 'done'].indexOf(args.view) >= 0 ||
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
