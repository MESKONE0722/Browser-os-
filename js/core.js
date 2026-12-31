/* SolsticeOS shell — Lead integration.
   Boot -> login -> desktop (One Sky, windows, dock, launcher, menus, toasts).
   Contracts: PLAN.md §2 + §8. Classic script, no modules. */
(function () {
  'use strict';
  var Sol = window.Sol;
  var $ = function (s, r) { return (r || document).querySelector(s); };

  /* ---------- shared helpers (PLAN §8) ---------- */
  Sol.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  Sol.fmtBytes = function (n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(2) + ' MB';
  };
  Sol.fmtDate = function (ts) {
    var d = new Date(ts);
    return isNaN(d) ? '' : d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) +
      ' ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  };
  Sol.download = function (name, blobOrText, mime) {
    var blob = blobOrText instanceof Blob ? blobOrText : new Blob([String(blobOrText)], { type: mime || 'text/plain' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  };

  /* ---------- dialogs / menus ---------- */
  function dialog(build) {
    return new Promise(function (resolve) {
      var back = document.createElement('div');
      back.className = 'dialog-backdrop';
      var card = document.createElement('div');
      card.className = 'dialog-card'; card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true');
      back.appendChild(card); document.body.appendChild(back);
      var done = function (v) { back.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
      var onKey = function (e) { if (e.key === 'Escape') done(null); };
      document.addEventListener('keydown', onKey);
      back.addEventListener('pointerdown', function (e) { if (e.target === back) done(null); });
      build(card, done);
      var f = card.querySelector('input') || card.querySelector('[data-x=cancel]') || card.querySelector('button');
      if (f) f.focus();
    });
  }
  Sol.UI = {
    confirm: function (opts) {
      opts = opts || {};
      return dialog(function (card, done) {
        card.innerHTML = '<h3></h3><p></p><div class="dialog-actions">' +
          '<button class="btn btn-ghost" data-x="cancel">Cancel</button>' +
          '<button class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" data-x="ok"></button></div>';
        card.querySelector('h3').textContent = opts.title || 'Are you sure?';
        card.querySelector('p').textContent = opts.body || '';
        var ok = card.querySelector('[data-x=ok]');
        ok.textContent = opts.okLabel || 'OK';
        if (opts.danger) ok.dataset.destructive = '1';
        ok.addEventListener('click', function () { done(true); });
        card.querySelector('[data-x=cancel]').addEventListener('click', function () { done(false); });
      }).then(function (v) { return v === true; });
    },
    prompt: function (opts) {
      opts = opts || {};
      return dialog(function (card, done) {
        card.innerHTML = '<h3></h3><label class="field"><span></span>' +
          '<input type="' + (opts.password ? 'password' : 'text') + '"></label>' +
          '<div class="dialog-actions"><button class="btn btn-ghost" data-x="cancel">Cancel</button>' +
          '<button class="btn btn-primary" data-x="ok">OK</button></div>';
        card.querySelector('h3').textContent = opts.title || 'Enter a value';
        card.querySelector('.field span').textContent = opts.label || '';
        var input = card.querySelector('input');
        input.value = opts.value || '';
        input.addEventListener('keydown', function (e) { if (e.key === 'Enter') done(input.value); });
        card.querySelector('[data-x=ok]').addEventListener('click', function () { done(input.value); });
        card.querySelector('[data-x=cancel]').addEventListener('click', function () { done(null); });
      });
    },
    menu: function (x, y, items) { showMenu(x, y, items); }
  };

  function showMenu(x, y, items) {
    var menu = $('#context-menu');
    menu.innerHTML = '';
    items.forEach(function (item) {
      if (item === '-') { menu.appendChild(document.createElement('hr')); return; }
      var b = document.createElement('button');
      b.setAttribute('role', 'menuitem');
      b.textContent = item.label;
      if (item.danger) b.dataset.destructive = '1';
      b.addEventListener('click', function () { menu.hidden = true; if (item.action) item.action(); });
      menu.appendChild(b);
    });
    menu.hidden = false;
    menu.style.left = Math.max(8, Math.min(x, innerWidth - 240)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, innerHeight - items.length * 40 - 20)) + 'px';
  }
  function hideMenus() {
    var m = $('#context-menu'); if (m) m.hidden = true;
    var u = $('#user-menu'); if (u) u.hidden = true;
    var ub = $('#topbar-user'); if (ub) ub.setAttribute('aria-expanded', 'false');
  }

  /* ---------- settings ---------- */
  var SETTINGS_DEFAULTS = {
    'sky.mode': 'auto', 'sky.hour': 12, 'sky.speed': 1, 'sky.weather': 'auto',
    'accent': null, 'glass': 0.55, 'dock.size': 'm',
    'clock24': false, 'volume': 0.8, 'reduceMotion': false,
    'pins.dock': ['files', 'editor', 'browser', 'paint', 'music', 'daw', 'terminal', 'settings'],
    'pins.desktop': ['files', 'editor', 'notes', 'paint', 'photos', 'daw', 'chess', 'settings']
  };
  var settingsData = {}, settingsUser = null, settingsListeners = [];
  Sol.Settings = {
    init: function (user) {
      settingsUser = String(user).toLowerCase();
      settingsData = {};
      try {
        var raw = localStorage.getItem('solstice:settings:' + settingsUser);
        if (raw) { var parsed = JSON.parse(raw); settingsData = (parsed && parsed.data) || {}; }
      } catch (e) { settingsData = {}; }
    },
    get: function (key, fallback) {
      if (key in settingsData) return settingsData[key];
      if (key in SETTINGS_DEFAULTS) return SETTINGS_DEFAULTS[key];
      return fallback;
    },
    set: function (key, value) {
      settingsData[key] = value;
      try {
        localStorage.setItem('solstice:settings:' + settingsUser, JSON.stringify({ v: 1, data: settingsData }));
      } catch (e) { /* quota: keep in memory */ }
      settingsListeners.forEach(function (fn) { try { fn(key, value); } catch (e) {} });
      applySettings();
    },
    onChange: function (fn) { settingsListeners.push(fn); },
    defaults: SETTINGS_DEFAULTS
  };

  /* ---------- state ---------- */
  var currentUser = null, desktopOwner = null, wm = null;
  var appById = {};
  Sol.apps.forEach(function (a) { appById[a.id] = a; });
  Sol.appById = appById;

  function notify(title, body) {
    var box = $('#toasts'); if (!box) return;
    var t = document.createElement('div');
    t.className = 'toast';
    t.innerHTML = '<strong></strong><span></span>';
    t.querySelector('strong').textContent = title || '';
    t.querySelector('span').textContent = body || '';
    t.addEventListener('click', function () { t.remove(); });
    box.appendChild(t);
    setTimeout(function () { t.classList.add('toast-out'); setTimeout(function () { t.remove(); }, 350); }, 4200);
  }
  Sol.notify = notify;

  /* ---------- sky wiring ---------- */
  function applySettings() {
    var dock = $('#dock');
    if (dock) dock.dataset.size = Sol.Settings.get('dock.size', 'm');
    var accent = Sol.Settings.get('accent', null);
    if (accent) document.documentElement.style.setProperty('--accent', accent);
    else document.documentElement.style.removeProperty('--accent');
    var rm = !!Sol.Settings.get('reduceMotion', false);
    document.documentElement.classList.toggle('reduce-motion', rm);
    if (Sol.Sky && Sol.Sky.setReducedMotion) Sol.Sky.setReducedMotion(rm);
    document.documentElement.style.setProperty('--glass-alpha', String(Sol.Settings.get('glass', 0.55)));
    if (Sol.Audio && Sol.Audio.setVolume) Sol.Audio.setVolume(Sol.Settings.get('volume', 0.8));
    tickClock();
  }
  var skyWired = false, applySkySettings = function () {};
  function wireSky() {
    if (!Sol.Sky || skyWired) { if (Sol.Sky) applySkySettings(); return; }
    skyWired = true;
    applySkySettings = function () {
      if (Sol.Settings.get('sky.mode', 'auto') === 'manual') Sol.Sky.setOverride(Number(Sol.Settings.get('sky.hour', 12)));
      else Sol.Sky.setOverride(null);
      if (Sol.Sky.setSpeed) Sol.Sky.setSpeed(Number(Sol.Settings.get('sky.speed', 1)));
      if (Sol.Sky.setWeather) Sol.Sky.setWeather(Sol.Settings.get('sky.weather', 'auto'));
    };
    Sol.Settings.onChange(function (key) { if (key.indexOf('sky.') === 0) applySkySettings(); });
    applySkySettings();
    if (Sol.Sky.onChange) Sol.Sky.onChange(updateSkyPill);
    updateSkyPill();
  }
  function updateSkyPill() {
    var pill = $('#sky-pill'); if (!pill || !Sol.Sky || !Sol.Sky.now) return;
    var s = Sol.Sky.now();
    var h = Math.floor(s.hour), m = Math.floor((s.hour - h) * 60);
    var label = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
    var iconName = s.phase === 'night' ? 'moon' : (s.phase === 'day' ? 'sun' : 'cloud');
    pill.innerHTML = (Sol.icon ? Sol.icon(iconName, 16) : '') + '<span>' + Sol.esc(s.phase) + ' ' + label + '</span>';
  }

  /* ---------- clock ---------- */
  function fmtTime(d) {
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !Sol.Settings.get('clock24', false) });
  }
  function tickClock() {
    var now = new Date();
    var c = $('#topbar-clock');
    if (c) c.textContent = now.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) + '  ' + fmtTime(now);
    var lc = $('#login-clock');
    if (lc) lc.innerHTML = '<div class="login-clock-time">' + Sol.esc(fmtTime(now)) + '</div><div>' +
      Sol.esc(now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })) + '</div>';
    updateSkyPill();
  }

  /* ---------- apps / windows ---------- */
  function openApp(id, args) {
    args = args || {};
    var def = appById[id];
    if (!def || !wm) return null;
    hideLauncher(); hideMenus();
    if (def.singleton !== false) {
      var existing = wm.get ? wm.get(id) : null;
      if (existing) {
        if (existing.restore) existing.restore(); else if (existing.focus) existing.focus();
        if (existing._onArgs && Object.keys(args).length) { try { existing._onArgs(args); } catch (e) {} }
        refreshDock();
        return existing;
      }
    }
    var winRef = null;
    var ctx = {
      user: currentUser, fs: Sol.FS, settings: Sol.Settings, notify: notify,
      openApp: openApp, audio: Sol.Audio, sky: Sol.Sky, args: args,
      lock: lock, logout: logout,
      win: {
        setTitle: function (t) { if (winRef && winRef.setTitle) winRef.setTitle(t); },
        close: function () { if (winRef) winRef.close(); },
        focus: function () { if (winRef && winRef.focus) winRef.focus(); },
        minimize: function () { if (winRef && winRef.minimize) winRef.minimize(); }
      }
    };
    var made;
    try { made = def.create(ctx); } catch (e) { made = null; }
    var finish = function (instance) {
      if (!instance || !instance.el) {
        var err = document.createElement('div');
        err.className = 'empty-state';
        err.textContent = def.title + ' could not start.';
        instance = { el: err };
      }
      winRef = wm.open({
        appId: def.id, title: def.title,
        icon: Sol.icon ? Sol.icon(def.icon, 18) : '',
        content: instance.el, width: def.width || 840, height: def.height || 580,
        fill: !!def.fill,
        canClose: instance.canClose, onClose: instance.onClose,
        onFocus: instance.onFocus, onMinimize: instance.onMinimize,
        onRestore: instance.onRestore, onResize: instance.onResize
      });
      if (winRef) winRef._onArgs = instance.onArgs;
      refreshDock();
      return winRef;
    };
    if (made && typeof made.then === 'function') {
      return made.then(finish, function () { return finish(null); });
    }
    return finish(made);
  }
  Sol.openApp = openApp;

  function refreshDock() {
    var dock = $('#dock'); if (!dock || !wm) return;
    var wins = wm.list ? wm.list() : [];
    var running = {};
    wins.forEach(function (w) { running[w.appId] = true; });
    dock.querySelectorAll('[data-app]').forEach(function (btn) {
      btn.classList.toggle('running', !!running[btn.dataset.app]);
    });
    var active = wins.filter(function (w) { return w.focused; })[0];
    var label = $('#topbar-app');
    if (label) label.textContent = active ? active.title : '';
  }

  /* ---------- desktop / dock / launcher ---------- */
  function iconBtn(cls, def, label) {
    var b = document.createElement('button');
    b.className = cls; b.dataset.app = def.id;
    b.title = def.title; b.setAttribute('aria-label', label || def.title);
    return b;
  }
  function buildDesktop() {
    var iconsEl = $('#desktop-icons');
    iconsEl.innerHTML = '';
    (Sol.Settings.get('pins.desktop', []) || []).forEach(function (id) {
      var def = appById[id]; if (!def) return;
      var b = iconBtn('desktop-icon', def);
      b.innerHTML = '<span class="desktop-icon-art">' + (Sol.icon ? Sol.icon(def.icon, 30) : '') +
        '</span><span class="desktop-icon-label">' + Sol.esc(def.title) + '</span>';
      b.addEventListener('click', function () { openApp(id); }); // single tap opens — Round 1 rule
      b.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        showMenu(e.clientX, e.clientY, [
          { label: 'Open ' + def.title, action: function () { openApp(id); } },
          { label: 'Remove from desktop', action: function () {
              var pins = (Sol.Settings.get('pins.desktop', []) || []).filter(function (p) { return p !== id; });
              Sol.Settings.set('pins.desktop', pins); buildDesktop();
            } }
        ]);
      });
      iconsEl.appendChild(b);
    });

    var dock = $('#dock');
    dock.innerHTML = '';
    var launchBtn = document.createElement('button');
    launchBtn.className = 'dock-btn dock-launcher';
    launchBtn.title = 'All apps'; launchBtn.setAttribute('aria-label', 'All apps');
    launchBtn.innerHTML = Sol.icon ? Sol.icon('grid', 24) : '▦';
    launchBtn.addEventListener('click', toggleLauncher);
    dock.appendChild(launchBtn);
    var sep = document.createElement('span'); sep.className = 'dock-sep'; dock.appendChild(sep);
    (Sol.Settings.get('pins.dock', []) || []).forEach(function (id) {
      var def = appById[id]; if (!def) return;
      var b = iconBtn('dock-btn', def);
      b.innerHTML = (Sol.icon ? Sol.icon(def.icon, 24) : '') + '<span class="dock-dot" aria-hidden="true"></span>';
      b.addEventListener('click', function () {
        var wins = wm && wm.list ? wm.list().filter(function (w) { return w.appId === id; }) : [];
        if (wins.length && wins[wins.length - 1].restore) { wins[wins.length - 1].restore(); refreshDock(); }
        else openApp(id);
      });
      b.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        showMenu(e.clientX, e.clientY, [
          { label: 'Open ' + def.title, action: function () { openApp(id); } },
          { label: 'Remove from dock', action: function () {
              var pins = (Sol.Settings.get('pins.dock', []) || []).filter(function (p) { return p !== id; });
              Sol.Settings.set('pins.dock', pins); buildDesktop();
            } }
        ]);
      });
      dock.appendChild(b);
    });
    buildLauncher('');
    refreshDock();
  }

  function buildLauncher(filter) {
    var grid = $('#launcher-grid'); if (!grid) return;
    var q = (filter || '').trim().toLowerCase();
    grid.innerHTML = '';
    var cats = {};
    Sol.apps.filter(function (a) {
      return !q || a.title.toLowerCase().indexOf(q) >= 0 ||
        (a.category || '').toLowerCase().indexOf(q) >= 0 ||
        (a.keywords || '').toLowerCase().indexOf(q) >= 0;
    }).forEach(function (def) { (cats[def.category || 'Apps'] = cats[def.category || 'Apps'] || []).push(def); });
    Object.keys(cats).sort().forEach(function (cat) {
      var h = document.createElement('div');
      h.className = 'launcher-cat'; h.textContent = cat;
      grid.appendChild(h);
      cats[cat].forEach(function (def) {
        var b = iconBtn('launcher-app', def);
        b.innerHTML = '<span class="launcher-art">' + (Sol.icon ? Sol.icon(def.icon, 30) : '') +
          '</span><span>' + Sol.esc(def.title) + '</span>';
        b.addEventListener('click', function () { openApp(def.id); });
        grid.appendChild(b);
      });
    });
    if (!grid.children.length) grid.innerHTML = '<p class="launcher-empty">No apps match that search.</p>';
  }
  function toggleLauncher() {
    var l = $('#launcher');
    if (l.hidden) { l.hidden = false; buildLauncher($('#launcher-input').value); $('#launcher-input').focus(); }
    else hideLauncher();
  }
  function hideLauncher() { var l = $('#launcher'); if (l) l.hidden = true; }

  /* ---------- session ---------- */
  function seedSkyPhotos() {
    try {
      if (!Sol.FS || !Sol.FS.root) return;
      var root = Sol.FS.root(); if (!root) return;
      var pics = (root.children || []).filter(function (n) { return n.name === 'Pictures'; })[0];
      if (!pics || (pics.children || []).length) return;
      [['Dawn over the hills', ['#2b4a67', '#e8906f', '#ffd9a0']],
       ['Midday sky', ['#3a7bd5', '#7ec8e3', '#eaf6ff']],
       ['Night sky', ['#050914', '#12233f', '#2b4a67']]].forEach(function (spec) {
        var c = document.createElement('canvas'); c.width = 640; c.height = 400;
        var g = c.getContext('2d');
        var grad = g.createLinearGradient(0, 0, 0, 400);
        grad.addColorStop(0, spec[1][0]); grad.addColorStop(0.6, spec[1][1]); grad.addColorStop(1, spec[1][2]);
        g.fillStyle = grad; g.fillRect(0, 0, 640, 400);
        g.fillStyle = spec[0].indexOf('Night') === 0 ? '#f4f1de' : '#ffb454';
        g.beginPath(); g.arc(470, spec[0].indexOf('Midday') === 0 ? 90 : 250, 42, 0, 7); g.fill();
        g.fillStyle = 'rgba(20,40,60,.55)';
        g.beginPath(); g.moveTo(0, 400); g.quadraticCurveTo(180, 290, 360, 350);
        g.quadraticCurveTo(520, 400, 640, 330); g.lineTo(640, 400); g.closePath(); g.fill();
        Sol.FS.createFile(pics.id, spec[0] + '.jpg', c.toDataURL('image/jpeg', 0.85), 'image/jpeg');
      });
    } catch (e) { /* photos are a nicety, never block login */ }
  }

  function enterDesktop(username) {
    if (wm && desktopOwner && desktopOwner !== username && wm.closeAll) wm.closeAll(true);
    desktopOwner = username; currentUser = username;
    Sol.Settings.init(username);
    return Promise.resolve(Sol.FS.init(username)).then(function () {
      seedSkyPhotos();
      if (Sol.FS.onChange && !enterDesktop._fsWired) {
        enterDesktop._fsWired = true;
        Sol.FS.onChange(function (ev) {
          if (ev && ev.type === 'save-error') notify('Storage full', 'A save could not be written. Free up space in Files.');
        });
      }
      $('#login').hidden = true;
      $('#desktop').hidden = false;
      if (!wm) {
        wm = Sol.WM.init($('#window-layer'), { onChange: refreshDock, onFocus: refreshDock }) || Sol.WM;
        Sol.wm = wm;
      }
      buildDesktop();
      wireSky();
      applySettings();
      var u = $('#topbar-user');
      if (u) u.innerHTML = '<span class="avatar-dot">' + Sol.esc(username.slice(0, 1).toUpperCase()) + '</span><span class="topbar-username">' + Sol.esc(username) + '</span>';
      var lu = $('#launcher-user'); if (lu) lu.textContent = username;
      var st = $('#topbar-status');
      if (st && Sol.icon) st.innerHTML = Sol.icon('wifi', 15) + Sol.icon('battery', 17);
      tickClock();
      notify('Welcome, ' + username, 'One sky over every window. Single tap opens anything.');
    });
  }

  function showLogin() {
    $('#desktop').hidden = true;
    $('#login').hidden = false;
    renderLoginUsers();
    tickClock();
  }
  function lock() { hideMenus(); hideLauncher(); if (Sol.Audio && Sol.Audio.stopAll) Sol.Audio.stopAll(); showLogin(); }
  function logout() {
    hideMenus(); hideLauncher();
    var finish = function () {
      desktopOwner = null; currentUser = null;
      if (Sol.Audio && Sol.Audio.stopAll) Sol.Audio.stopAll();
      Promise.resolve(Sol.Auth.logout()).then(showLogin, showLogin);
    };
    if (wm && wm.closeAll) {
      Promise.resolve(wm.closeAll()).then(function (closed) {
        var remaining = wm.list ? wm.list().length : 0;
        if (remaining > 0) { notify('Logout cancelled', 'A window asked to stay open (unsaved work).'); return; }
        finish();
      }, finish);
    } else finish();
  }
  Sol.lock = lock; Sol.logout = logout;

  function renderLoginUsers() {
    var box = $('#login-users'); if (!box) return;
    Promise.resolve(Sol.Auth.listUsers()).then(function (res) {
      var users = Array.isArray(res) ? res : ((res && res.users) || []);
      box.innerHTML = '';
      users.forEach(function (user) {
        var name = typeof user === 'string' ? user : user.name;
        var b = document.createElement('button');
        b.type = 'button'; b.className = 'login-user'; b.setAttribute('role', 'option');
        b.innerHTML = '<span class="avatar-dot avatar-lg">' + Sol.esc(name.slice(0, 1).toUpperCase()) + '</span><span>' + Sol.esc(name) + '</span>';
        b.addEventListener('click', function () {
          $('#login-name').value = name;
          box.querySelectorAll('.selected').forEach(function (e) { e.classList.remove('selected'); });
          b.classList.add('selected');
          if (name.toLowerCase() === 'guest') handleLogin(false);
          else $('#login-pass').focus();
        });
        box.appendChild(b);
      });
    }).catch(function () {});
  }

  function loginError(msg) {
    var e = $('#login-error');
    e.textContent = msg || ''; e.hidden = !msg;
  }
  function handleLogin(create) {
    var name = $('#login-name').value.trim();
    var pass = $('#login-pass').value;
    loginError('');
    var action = create
      ? Promise.resolve(Sol.Auth.createUser(name, pass)).then(function (res) {
          return res && res.ok ? Sol.Auth.login(name, pass) : res;
        })
      : Sol.Auth.login(name, pass);
    Promise.resolve(action).then(function (res) {
      if (res && res.ok) {
        $('#login-pass').value = '';
        var user = res.user;
        return enterDesktop(typeof user === 'string' ? user : user.name);
      }
      loginError((res && res.error) || 'Could not log in.');
    }).catch(function () { loginError('Could not log in.'); });
  }

  /* ---------- init ---------- */
  function init() {
    clearTimeout(window.__solBootTimer);
    if (Sol.Sky && Sol.Sky.init) { try { Sol.Sky.init($('#sky-canvas')); } catch (e) {} }
    Sol.Settings.init('guest'); // pre-login defaults for clock/sky
    wireSky();

    $('#login-form').addEventListener('submit', function (e) { e.preventDefault(); handleLogin(false); });
    $('#create-btn').addEventListener('click', function () { handleLogin(true); });
    $('#guest-btn').addEventListener('click', function () {
      $('#login-name').value = 'guest'; $('#login-pass').value = ''; handleLogin(false);
    });
    $('#topbar-logo').addEventListener('click', toggleLauncher);
    $('#topbar-clock').addEventListener('click', function () { openApp('clock'); });
    $('#sky-pill').addEventListener('click', function () { openApp('settings', { section: 'sky' }); });
    $('#launcher-logout').addEventListener('click', logout);
    $('#launcher-input').addEventListener('input', function (e) { buildLauncher(e.target.value); });

    var userBtn = $('#topbar-user'), userMenu = $('#user-menu');
    userBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      var open = userMenu.hidden;
      hideMenus();
      userMenu.hidden = !open;
      userBtn.setAttribute('aria-expanded', String(open));
    });
    userMenu.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-action]'); if (!btn) return;
      hideMenus();
      var a = btn.dataset.action;
      if (a === 'settings') openApp('settings');
      else if (a === 'store') openApp('store');
      else if (a === 'help') openApp('help');
      else if (a === 'lock') lock();
      else if (a === 'logout') logout();
    });
    document.addEventListener('click', function (e) {
      if (!e.target.closest('#user-menu,#topbar-user')) hideMenus();
      if (!e.target.closest('#context-menu')) { var m = $('#context-menu'); if (m) m.hidden = true; }
      if (!e.target.closest('#launcher,#dock,#topbar-logo')) hideLauncher();
    });
    $('#desktop').addEventListener('contextmenu', function (e) {
      if (e.target.closest('.win,#dock,#topbar,#launcher,.desktop-icon')) return;
      e.preventDefault();
      showMenu(e.clientX, e.clientY, [
        { label: 'Open Files', action: function () { openApp('files'); } },
        { label: 'Open Terminal', action: function () { openApp('terminal'); } },
        { label: 'Studio (DAW)', action: function () { openApp('daw'); } },
        '-',
        { label: 'Scrub the sky…', action: function () { openApp('settings', { section: 'sky' }); } },
        { label: 'About SolsticeOS', action: function () { openApp('help'); } }
      ]);
    });
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); toggleLauncher(); }
      else if (e.key === 'Escape') { hideLauncher(); hideMenus(); }
      else if (e.altKey && e.key === 'Tab') {
        e.preventDefault();
        if (!wm || !wm.list) return;
        var wins = wm.list().filter(function (w) { return !w.minimized; });
        if (wins.length > 1) { var t = wins[0]; if (t.focus) t.focus(); }
      }
    });
    Sol.Settings.onChange(function (key) {
      if (key === 'pins.dock' || key === 'pins.desktop') buildDesktop();
    });
    setInterval(tickClock, 20000);
    tickClock();

    // Boot: brief splash, then session restore or login.
    var fill = $('#boot-fill');
    if (fill) fill.style.width = '100%';
    var bootDone = function () {
      $('#boot').hidden = true;
      Promise.resolve(Sol.Auth.currentUser()).then(function (res) {
        var user = res && res.ok !== undefined ? res.user : res;
        if (user) return enterDesktop(typeof user === 'string' ? user : user.name);
        showLogin();
      }).catch(showLogin);
    };
    var bootEl = $('#boot');
    var bootTimer = setTimeout(bootDone, 900);
    bootEl.addEventListener('click', function () { clearTimeout(bootTimer); bootDone(); }, { once: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
