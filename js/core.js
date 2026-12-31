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
    menu: function (x, y, items, opener) { showMenu(x, y, items, opener); }
  };

  /* Menus (context + user): measured placement (real item height — mobile
     items are 44px, so a fixed 40px guess overflowed the bottom edge),
     arrow/Home/End/typeahead navigation, Esc/Tab closes and returns
     focus to the opener. */
  var menuOpener = null;
  function menuItems(menu) {
    return Array.prototype.slice.call(
      menu.querySelectorAll('[role="menuitem"]:not([disabled])'));
  }
  function resolveMenuOpener() {
    if (menuOpener && document.contains(menuOpener)) return menuOpener;
    if (menuOpener && menuOpener.dataset && menuOpener.dataset.app) {
      // Opener was rebuilt (pin change): refocus its replacement.
      var sel = menuOpener.classList.contains('launcher-app')
        ? '#launcher-input'
        : '.desktop-icon[data-app="' + menuOpener.dataset.app + '"]';
      return $(sel) || $('.dock-apps');
    }
    if (menuOpener && menuOpener.id) return document.getElementById(menuOpener.id);
    return null;
  }
  function closeMenu(menu, returnFocus) {
    if (!menu || menu.hidden) return false;
    menu.hidden = true;
    if (menu.id === 'user-menu') {
      var ub = $('#topbar-user'); if (ub) ub.setAttribute('aria-expanded', 'false');
    }
    if (returnFocus) {
      var opener = resolveMenuOpener();
      if (opener && opener.focus) opener.focus();
    }
    return true;
  }
  function hideMenus(returnFocus) {
    var closed = closeMenu($('#context-menu'), returnFocus);
    return closeMenu($('#user-menu'), returnFocus && !closed) || closed;
  }
  function anyMenuOpen() {
    var m = $('#context-menu'), u = $('#user-menu');
    return !!((m && !m.hidden) || (u && !u.hidden));
  }
  function wireMenuKeyboard(menu) {
    if (!menu || menu.dataset.kbWired) return;
    menu.dataset.kbWired = '1';
    menu.addEventListener('keydown', function (e) {
      var items = menuItems(menu);
      if (!items.length) return;
      var idx = items.indexOf(document.activeElement);
      var go = function (i) {
        e.preventDefault();
        items[(i + items.length) % items.length].focus();
      };
      if (e.key === 'ArrowDown') go(idx + 1);
      else if (e.key === 'ArrowUp') go(idx < 0 ? items.length - 1 : idx - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(items.length - 1);
      else if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault(); e.stopPropagation();
        closeMenu(menu, true);
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        var ch = e.key.toLowerCase();
        for (var i = 1; i <= items.length; i++) {
          var cand = items[(idx + i) % items.length];
          if (cand.textContent.trim().toLowerCase().indexOf(ch) === 0) { go((idx + i) % items.length); break; }
        }
      }
    });
  }
  // Clamp a fixed-position menu inside the viewport using its measured
  // size; cap + scroll it when it is taller than the viewport allows.
  function placeMenu(menu, x, y) {
    menu.style.maxHeight = ''; menu.style.overflowY = '';
    menu.style.left = x + 'px'; menu.style.top = y + 'px';
    menu.hidden = false;
    if (menu.offsetHeight > innerHeight - 16) {
      menu.style.maxHeight = (innerHeight - 16) + 'px';
      menu.style.overflowY = 'auto';
    }
    var w = menu.offsetWidth, h = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px';
    menu.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px';
  }
  function showMenu(x, y, items, opener) {
    var menu = $('#context-menu');
    if (!menu) return;
    wireMenuKeyboard(menu);
    if (!menu.getAttribute('aria-label')) menu.setAttribute('aria-label', 'Context menu');
    menuOpener = opener || (document.activeElement !== document.body ? document.activeElement : null);
    closeMenu($('#user-menu'), false);
    menu.innerHTML = '';
    items.forEach(function (item) {
      if (item === '-') {
        var hr = document.createElement('hr'); hr.setAttribute('role', 'separator');
        menu.appendChild(hr); return;
      }
      var b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.tabIndex = -1;
      b.textContent = item.label;
      if (item.danger) b.dataset.destructive = '1';
      b.addEventListener('click', function () { menu.hidden = true; if (item.action) item.action(); });
      menu.appendChild(b);
    });
    placeMenu(menu, x, y);
    var first = menuItems(menu)[0];
    if (first) first.focus();
  }
  // User menu is anchored under its topbar button by CSS; measure it and
  // nudge/cap it so it can never spill past a viewport edge on mobile.
  function placeUserMenu(menu) {
    menu.style.right = ''; menu.style.maxHeight = ''; menu.style.overflowY = '';
    menu.hidden = false;
    var rect = menu.getBoundingClientRect();
    var avail = innerHeight - rect.top - 8;
    if (rect.height > avail && avail > 80) {
      menu.style.maxHeight = avail + 'px';
      menu.style.overflowY = 'auto';
      rect = menu.getBoundingClientRect();
    }
    if (rect.left < 8) menu.style.right = (rect.left - 8) + 'px';
    else if (rect.right > innerWidth - 8) menu.style.right = (rect.right - (innerWidth - 8)) + 'px';
  }
  function openUserMenu(focusLast) {
    var userBtn = $('#topbar-user'), userMenu = $('#user-menu');
    if (!userBtn || !userMenu) return;
    wireMenuKeyboard(userMenu);
    closeMenu($('#context-menu'), false);
    menuOpener = userBtn;
    menuItems(userMenu).forEach(function (b) { b.tabIndex = -1; });
    placeUserMenu(userMenu);
    userBtn.setAttribute('aria-expanded', 'true');
    var items = menuItems(userMenu);
    var target = focusLast ? items[items.length - 1] : items[0];
    if (target) target.focus();
  }

  /* ---------- settings ---------- */
  var SETTINGS_DEFAULTS = {
    'sky.mode': 'auto', 'sky.hour': 12, 'sky.speed': 1, 'sky.weather': 'auto',
    'accent': null, 'glass': 0.55, 'dock.size': 'm',
    'clock24': false, 'volume': 0.8, 'reduceMotion': false,
    'pins.dock': ['files', 'editor', 'browser', 'paint', 'music', 'daw', 'terminal', 'settings'],
    'pins.desktop': ['files', 'editor', 'browser', 'paint', 'whiteboard', 'photos', 'music', 'daw', 'chess', 'settings'],
    'hint.appsSeen': false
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
    // Focusable live region with an explicit close button; the exit
    // animation is .toast.leaving in the stylesheet (was adding a
    // 'toast-out' class nothing styled, so it vanished without animating).
    t.setAttribute('role', 'status');
    t.setAttribute('aria-atomic', 'true');
    t.tabIndex = 0;
    t.style.flexDirection = 'row'; // close button sits beside the text
    var main = document.createElement('div');
    main.className = 'toast-main';
    var strong = document.createElement('strong');
    strong.className = 'toast-title'; strong.textContent = title || '';
    if (!title) strong.style.display = 'none';
    var span = document.createElement('span');
    span.className = 'toast-body'; span.style.display = body ? 'block' : 'none';
    span.textContent = body || '';
    main.appendChild(strong); main.appendChild(span);
    var close = document.createElement('button');
    close.type = 'button'; close.className = 'toast-close';
    close.setAttribute('aria-label', 'Dismiss notification');
    close.innerHTML = Sol.icon ? Sol.icon('x', 14) : '×';
    t.appendChild(main); t.appendChild(close);
    var timer = null, leaving = false;
    var dismiss = function () {
      if (leaving) return;
      leaving = true;
      clearTimeout(timer);
      var hadFocus = t.contains(document.activeElement);
      var next = t.nextElementSibling;
      t.classList.add('leaving');
      setTimeout(function () {
        t.remove();
        if (hadFocus && next && next.querySelector('.toast-close')) {
          next.querySelector('.toast-close').focus();
        }
      }, 220);
    };
    var schedule = function () { clearTimeout(timer); timer = setTimeout(dismiss, 4200); };
    var pause = function () { clearTimeout(timer); };
    close.addEventListener('click', function (e) { e.stopPropagation(); dismiss(); });
    t.addEventListener('click', dismiss);
    t.addEventListener('keydown', function (e) {
      if (e.target === t && (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault(); dismiss();
      }
    });
    // Never auto-dismiss out from under a reader: pause on hover/focus.
    t.addEventListener('mouseenter', pause);
    t.addEventListener('mouseleave', schedule);
    t.addEventListener('focusin', pause);
    t.addEventListener('focusout', function (e) {
      if (!t.contains(e.relatedTarget)) schedule();
    });
    box.appendChild(t);
    schedule();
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
    var scrubTimer = null;
    Sol.Settings.onChange(function (key) {
      if (key.indexOf('sky.') === 0) applySkySettings();
      // Settings hour slider writes sky.hour continuously while scrubbing:
      // tell the sky so it can raise its frame rate, then stand down
      // shortly after the last write (or when leaving manual mode).
      if (!Sol.Sky || !Sol.Sky.setScrubbing) return;
      if (key === 'sky.hour') {
        try { Sol.Sky.setScrubbing(true); } catch (e) {}
        clearTimeout(scrubTimer);
        scrubTimer = setTimeout(function () {
          try { Sol.Sky.setScrubbing(false); } catch (e) {}
        }, 400);
      } else if (key === 'sky.mode' && Sol.Settings.get('sky.mode', 'auto') !== 'manual') {
        clearTimeout(scrubTimer);
        try { Sol.Sky.setScrubbing(false); } catch (e) {}
      }
    });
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
    // Running apps that aren't pinned get a dock button too; rebuild the
    // dock only when that extra set actually changes (focus churn is free).
    var pins = validPins('pins.dock');
    var extra = Object.keys(running).filter(function (id) {
      return appById[id] && pins.indexOf(id) < 0;
    }).sort();
    if (extra.join(',') !== (dock.dataset.runningExtra || '')) { buildDock(); return; }
    var active = wins.filter(function (w) { return w.focused; })[0];
    dock.querySelectorAll('[data-app]').forEach(function (btn) {
      btn.classList.toggle('running', !!running[btn.dataset.app]);
      btn.classList.toggle('active', !!active && active.appId === btn.dataset.app);
    });
    var label = $('#topbar-app');
    if (label) label.textContent = active ? active.title : '';
  }

  /* ---------- desktop / dock / launcher ----------
     Discoverability rule: EVERY registered app is on the desktop grid and
     in the launcher, always. Pins only change ORDER (desktop) and dock
     membership — unpinning can never hide an app. Counts come from
     Sol.apps.length, so a newly registered app appears with no code change. */
  function iconBtn(cls, def, label) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = cls; b.dataset.app = def.id;
    b.title = def.title; b.setAttribute('aria-label', label || def.title);
    return b;
  }
  // Saved pins may be stale (removed apps, dupes, junk): keep only real ids.
  // The saved value itself is left alone until the user pins/unpins.
  function validPins(key) {
    var raw = Sol.Settings.get(key, []) || [];
    var seen = {}, out = [];
    (Array.isArray(raw) ? raw : []).forEach(function (id) {
      if (appById[id] && !seen[id]) { seen[id] = true; out.push(id); }
    });
    return out;
  }
  function setPin(key, id, on) {
    var pins = validPins(key).filter(function (p) { return p !== id; });
    if (on) pins.push(id);
    Sol.Settings.set(key, pins); // onChange listener rebuilds desktop+dock
  }
  /* Desktop icon selection: plain buttons (no grid role), so the selected
     state is aria-pressed, never aria-selected. Survives pin rebuilds. */
  var selectedDesktopApp = null;
  function selectDesktopIcon(btn) {
    selectedDesktopApp = btn ? btn.dataset.app : null;
    document.querySelectorAll('.desktop-icon').forEach(function (b) {
      var on = b === btn;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }
  function appContextMenu(e, def) {
    e.preventDefault();
    var id = def.id;
    var opener = e.currentTarget || null;
    if (opener && opener.classList.contains('desktop-icon')) selectDesktopIcon(opener);
    var onDesktop = validPins('pins.desktop').indexOf(id) >= 0;
    var inDock = validPins('pins.dock').indexOf(id) >= 0;
    showMenu(e.clientX, e.clientY, [
      { label: 'Open ' + def.title, action: function () { openApp(id); } },
      '-',
      { label: onDesktop ? 'Remove from desktop' : 'Add to desktop',
        action: function () { setPin('pins.desktop', id, !onDesktop); } },
      { label: inDock ? 'Remove from dock' : 'Pin to dock',
        action: function () { setPin('pins.dock', id, !inDock); } }
    ], opener);
  }

  function buildDesktop() {
    var iconsEl = $('#desktop-icons');
    if (!iconsEl) return;
    iconsEl.innerHTML = '';
    var total = Sol.apps.length;
    var pinnedIds = validPins('pins.desktop');
    var pinnedSet = {};
    pinnedIds.forEach(function (id) { pinnedSet[id] = true; });
    // Clean desktop: curated pinned apps only. Everything else lives in
    // the launcher (dock Apps button / All apps tile below).
    var ordered = pinnedIds.map(function (id) { return appById[id]; }).filter(Boolean);

    var head = document.createElement('div');
    head.className = 'desktop-head';
    head.innerHTML = '<span class="desktop-head-title">Desktop</span>' +
      '<span class="desktop-head-count">' + total + (total === 1 ? ' app' : ' apps') + '</span>' +
      '<span class="desktop-head-hint">Favorites here — tap <strong>Apps</strong> in the dock for everything.</span>';
    iconsEl.appendChild(head);

    var grid = document.createElement('div');
    grid.className = 'desktop-grid';
    ordered.forEach(function (def) {
      var pinned = !!pinnedSet[def.id];
      var b = iconBtn('desktop-icon' + (pinned ? ' is-pinned' : ''), def,
        def.title + (pinned ? ' (pinned)' : ''));
      b.innerHTML = '<span class="desktop-icon-art">' + (Sol.icon ? Sol.icon(def.icon, 30) : '') +
        (pinned ? '<span class="desktop-pin-dot" aria-hidden="true"></span>' : '') +
        '</span><span class="desktop-icon-label">' + Sol.esc(def.title) + '</span>';
      var selected = selectedDesktopApp === def.id;
      b.classList.toggle('selected', selected);
      b.setAttribute('aria-pressed', String(selected));
      b.removeAttribute('aria-selected');
      b.addEventListener('pointerdown', function () { selectDesktopIcon(b); });
      b.addEventListener('click', function () { selectDesktopIcon(b); openApp(def.id); }); // single tap opens
      b.addEventListener('contextmenu', function (e) { appContextMenu(e, def); });
      grid.appendChild(b);
    });
    var allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'desktop-icon desktop-all-apps';
    allBtn.setAttribute('aria-label', 'All apps, ' + total + ' apps');
    allBtn.innerHTML = '<span class="desktop-icon-art">' + (Sol.icon ? Sol.icon('grid', 30) : '') +
      '</span><span class="desktop-icon-label">All apps</span>';
    allBtn.addEventListener('click', function () { toggleLauncher(); });
    grid.appendChild(allBtn);
    iconsEl.appendChild(grid);

    buildDock();
    var input = $('#launcher-input');
    buildLauncher(input ? input.value : '');
  }

  function dockAppBtn(def, pinned) {
    var id = def.id;
    var b = iconBtn('dock-btn' + (pinned ? '' : ' dock-running-only'), def);
    b.innerHTML = (Sol.icon ? Sol.icon(def.icon, 24) : '') + '<span class="dock-dot" aria-hidden="true"></span>';
    b.addEventListener('click', function () {
      var wins = wm && wm.list ? wm.list().filter(function (w) { return w.appId === id; }) : [];
      if (wins.length && wins[wins.length - 1].restore) { wins[wins.length - 1].restore(); refreshDock(); }
      else openApp(id);
    });
    b.addEventListener('contextmenu', function (e) { appContextMenu(e, def); });
    return b;
  }
  function buildDock() {
    var dock = $('#dock'); if (!dock) return;
    var scrollLeft = dock.scrollLeft;
    dock.innerHTML = '';
    var total = Sol.apps.length;
    // Big labeled launcher entry — sticky at the dock's left edge so it is
    // always visible even when pinned apps scroll sideways underneath.
    var launchBtn = document.createElement('button');
    launchBtn.type = 'button';
    launchBtn.className = 'dock-btn dock-launcher dock-apps';
    launchBtn.title = 'All apps (' + total + ')';
    launchBtn.setAttribute('aria-label', 'All apps, ' + total + ' apps');
    launchBtn.setAttribute('aria-haspopup', 'dialog');
    launchBtn.setAttribute('aria-controls', 'launcher');
    launchBtn.setAttribute('aria-expanded', String(!$('#launcher').hidden));
    launchBtn.innerHTML = (Sol.icon ? Sol.icon('grid', 24) : '') +
      '<span class="dock-apps-label">Apps</span>';
    launchBtn.addEventListener('click', toggleLauncher);
    dock.appendChild(launchBtn);
    var sep = document.createElement('span'); sep.className = 'dock-sep'; sep.setAttribute('aria-hidden', 'true');
    dock.appendChild(sep);
    var pins = validPins('pins.dock');
    pins.forEach(function (id) { dock.appendChild(dockAppBtn(appById[id], true)); });
    // Running-but-unpinned apps ride along after the pins (with their dot).
    var wins = wm && wm.list ? wm.list() : [];
    var running = {};
    wins.forEach(function (w) { running[w.appId] = true; });
    var extra = Object.keys(running).filter(function (id) {
      return appById[id] && pins.indexOf(id) < 0;
    }).sort();
    if (extra.length) {
      var sep2 = document.createElement('span');
      sep2.className = 'dock-sep'; sep2.setAttribute('aria-hidden', 'true');
      dock.appendChild(sep2);
      extra.forEach(function (id) { dock.appendChild(dockAppBtn(appById[id], false)); });
    }
    dock.dataset.runningExtra = extra.join(',');
    dock.scrollLeft = scrollLeft;
    updateDockOverflow();
    refreshDock();
  }
  function updateDockOverflow() {
    var dock = $('#dock'); if (!dock) return;
    dock.classList.toggle('has-overflow', dock.scrollWidth > dock.clientWidth + 4);
    dock.classList.toggle('is-scrolled', dock.scrollLeft > 4);
  }

  /* Launcher a11y: modal dialog + focus trap + focus return to the opener
     (dock Apps button or topbar logo); search is a combobox whose
     aria-activedescendant tracks the selected option in the listbox grid,
     arrows move the selection, Enter opens it. */
  var launcherOpener = null, launcherSelId = null;
  function launcherOptions() {
    return Array.prototype.slice.call(
      document.querySelectorAll('#launcher-grid .launcher-app'));
  }
  function setLauncherSelection(id, scroll) {
    var opts = launcherOptions();
    var target = null;
    opts.forEach(function (b) { if (b.dataset.app === id) target = b; });
    if (!target) target = opts[0] || null;
    launcherSelId = target ? target.dataset.app : null;
    opts.forEach(function (b) {
      var on = b === target;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-selected', String(on));
    });
    var input = $('#launcher-input'), launcher = $('#launcher');
    if (input) {
      if (target && launcher && !launcher.hidden) {
        input.setAttribute('aria-activedescendant', target.id);
      } else input.removeAttribute('aria-activedescendant');
    }
    if (target && scroll && target.scrollIntoView) {
      target.scrollIntoView({ block: 'nearest' });
    }
    return target;
  }
  function moveLauncherSelection(delta) {
    var opts = launcherOptions();
    if (!opts.length) return;
    var idx = -1;
    opts.forEach(function (b, i) { if (b.dataset.app === launcherSelId) idx = i; });
    var next = idx < 0
      ? (delta >= 0 ? 0 : opts.length - 1)
      : Math.max(0, Math.min(opts.length - 1, idx + delta));
    return setLauncherSelection(opts[next].dataset.app, true);
  }
  // Launcher chrome the static HTML doesn't carry: count pill + close
  // button, plus the modal/combobox semantics.
  function ensureLauncherChrome() {
    var launcher = $('#launcher');
    if (launcher) {
      launcher.setAttribute('role', 'dialog');
      launcher.setAttribute('aria-modal', 'true');
      if (!launcher.getAttribute('aria-label')) launcher.setAttribute('aria-label', 'App launcher');
      var panel = $('.launcher-panel', launcher);
      if (panel && !panel.hasAttribute('tabindex')) panel.tabIndex = -1;
    }
    var input = $('#launcher-input');
    if (input) {
      input.setAttribute('role', 'combobox');
      input.setAttribute('aria-haspopup', 'listbox');
      input.setAttribute('aria-controls', 'launcher-grid');
      input.setAttribute('aria-autocomplete', 'list');
      input.setAttribute('aria-expanded', String(!!(launcher && !launcher.hidden)));
    }
    var grid = $('#launcher-grid');
    if (grid) {
      grid.setAttribute('role', 'listbox');
      grid.setAttribute('aria-label', 'Apps');
    }
    var wrap = $('.launcher-search-wrap');
    if (!wrap || $('#launcher-close')) return;
    var count = document.createElement('span');
    count.id = 'launcher-count'; count.className = 'launcher-count';
    count.setAttribute('aria-live', 'polite');
    var close = document.createElement('button');
    close.type = 'button'; close.id = 'launcher-close'; close.className = 'launcher-close';
    close.title = 'Close'; close.setAttribute('aria-label', 'Close app launcher');
    close.innerHTML = Sol.icon ? Sol.icon('x', 20) : '×';
    close.addEventListener('click', function () { hideLauncher(true); });
    wrap.appendChild(count);
    wrap.appendChild(close);
  }
  function buildLauncher(filter) {
    ensureLauncherChrome();
    var grid = $('#launcher-grid'); if (!grid) return;
    var q = (filter || '').trim().toLowerCase();
    grid.innerHTML = '';
    var cats = {}, shown = 0;
    Sol.apps.filter(function (a) {
      return !q || a.title.toLowerCase().indexOf(q) >= 0 ||
        (a.category || '').toLowerCase().indexOf(q) >= 0 ||
        (a.keywords || '').toLowerCase().indexOf(q) >= 0;
    }).forEach(function (def) {
      shown++;
      (cats[def.category || 'Apps'] = cats[def.category || 'Apps'] || []).push(def);
    });
    Object.keys(cats).sort().forEach(function (cat) {
      var h = document.createElement('div');
      h.className = 'launcher-cat'; h.textContent = cat;
      h.setAttribute('role', 'presentation'); h.setAttribute('aria-hidden', 'true');
      grid.appendChild(h);
      cats[cat].slice().sort(function (a, b) { return a.title.localeCompare(b.title); })
        .forEach(function (def) {
          var b = iconBtn('launcher-app', def, def.title + ', ' + cat);
          b.id = 'launcher-app-' + def.id;
          b.setAttribute('role', 'option');
          b.setAttribute('aria-selected', 'false');
          b.tabIndex = -1; // reached via search arrows / activedescendant
          b.innerHTML = '<span class="launcher-art">' + (Sol.icon ? Sol.icon(def.icon, 30) : '') +
            '</span><span class="launcher-app-label">' + Sol.esc(def.title) + '</span>';
          b.addEventListener('click', function () { setLauncherSelection(def.id, false); openApp(def.id); });
          b.addEventListener('contextmenu', function (e) {
            setLauncherSelection(def.id, false); appContextMenu(e, def);
          });
          grid.appendChild(b);
        });
    });
    if (!grid.children.length) grid.innerHTML = '<p class="launcher-empty">No apps match that search.</p>';
    var count = $('#launcher-count');
    if (count) {
      count.textContent = q
        ? shown + ' of ' + Sol.apps.length + ' apps'
        : Sol.apps.length + (Sol.apps.length === 1 ? ' app' : ' apps');
    }
    setLauncherSelection(launcherSelId, false);
  }
  function setLauncherExpanded(open) {
    var btn = $('.dock-apps'); if (btn) btn.setAttribute('aria-expanded', String(open));
    var logo = $('#topbar-logo'); if (logo) logo.setAttribute('aria-expanded', String(open));
    var input = $('#launcher-input');
    if (input) input.setAttribute('aria-expanded', String(open));
  }
  function resolveLauncherOpener() {
    if (launcherOpener && document.contains(launcherOpener)) return launcherOpener;
    if (launcherOpener && launcherOpener.id === 'topbar-logo') return $('#topbar-logo');
    return $('.dock-apps') || $('#topbar-logo');
  }
  function toggleLauncher(e) {
    var l = $('#launcher');
    if (!l) return;
    if (l.hidden) {
      var fromEvent = e && e.currentTarget && e.currentTarget !== document ? e.currentTarget : null;
      var active = document.activeElement;
      launcherOpener = fromEvent ||
        (active && active !== document.body && active.focus ? active : null) ||
        $('.dock-apps') || $('#topbar-logo');
      l.hidden = false;
      ensureLauncherChrome();
      setLauncherExpanded(true);
      var input = $('#launcher-input');
      buildLauncher(input.value);
      // Autofocus search only with a real keyboard/mouse — on touch it
      // would pop the software keyboard over the grid the user came to
      // tap; focus the panel instead so the trap/Esc still hold.
      if (window.matchMedia && matchMedia('(pointer: fine)').matches) input.focus();
      else {
        var panel = $('.launcher-panel', l);
        if (panel) panel.focus({ preventScroll: true });
      }
    } else hideLauncher(true);
  }
  function hideLauncher(returnFocus) {
    var l = $('#launcher');
    var wasOpen = !!(l && !l.hidden);
    if (l) l.hidden = true;
    setLauncherExpanded(false);
    var input = $('#launcher-input');
    if (input) input.removeAttribute('aria-activedescendant');
    if (wasOpen && returnFocus) {
      var opener = resolveLauncherOpener();
      if (opener && opener.focus) opener.focus();
    }
  }
  // Focus trap + arrow/Enter handling for the modal launcher.
  function wireLauncherKeyboard() {
    var launcher = $('#launcher');
    if (!launcher || launcher.dataset.kbWired) return;
    launcher.dataset.kbWired = '1';
    launcher.addEventListener('keydown', function (e) {
      if (launcher.hidden) return;
      if (e.key === 'Tab') {
        var focusables = Array.prototype.slice.call(launcher.querySelectorAll(
          'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
        )).filter(function (el) {
          return el.tabIndex >= 0 &&
            (el.offsetParent !== null || el === document.activeElement);
        });
        if (!focusables.length) return;
        var first = focusables[0], last = focusables[focusables.length - 1];
        var idx = focusables.indexOf(document.activeElement);
        e.preventDefault();
        if (e.shiftKey) (idx <= 0 ? last : focusables[idx - 1]).focus();
        else (idx < 0 || idx === focusables.length - 1 ? first : focusables[idx + 1]).focus();
        return;
      }
      var fromSearch = e.target && e.target.id === 'launcher-input';
      var fromPanel = e.target && e.target.classList &&
        e.target.classList.contains('launcher-panel');
      var fromOption = e.target && e.target.classList &&
        e.target.classList.contains('launcher-app');
      if (!fromSearch && !fromPanel && !fromOption) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        var moved = moveLauncherSelection(e.key === 'ArrowDown' ? 1 : -1);
        if (fromOption && moved) moved.focus();
      }
      else if (e.key === 'PageDown') { e.preventDefault(); moveLauncherSelection(10); }
      else if (e.key === 'PageUp') { e.preventDefault(); moveLauncherSelection(-10); }
      else if (e.key === 'Home' && (fromPanel || fromOption)) {
        e.preventDefault();
        var opts = launcherOptions();
        if (opts.length) setLauncherSelection(opts[0].dataset.app, true);
      } else if (e.key === 'End' && (fromPanel || fromOption)) {
        e.preventDefault();
        var opts2 = launcherOptions();
        if (opts2.length) setLauncherSelection(opts2[opts2.length - 1].dataset.app, true);
      } else if (e.key === 'Enter' && fromPanel) {
        e.preventDefault();
        if (launcherSelId) openApp(launcherSelId);
      }
    });
  }

  /* One-time discoverability hint: shown once per account, persisted the
     moment it appears so it can never nag on later logins. */
  var hintTimer = null;
  function maybeShowAppsHint() {
    if (Sol.Settings.get('hint.appsSeen', false)) return;
    Sol.Settings.set('hint.appsSeen', true);
    var host = $('#desktop'); if (!host || $('#apps-hint')) return;
    var total = Sol.apps.length;
    var hint = document.createElement('div');
    hint.id = 'apps-hint'; hint.className = 'apps-hint'; hint.setAttribute('role', 'status');
    hint.innerHTML = '<span class="apps-hint-art" aria-hidden="true">' +
      (Sol.icon ? Sol.icon('grid', 20) : '') + '</span>' +
      '<span class="apps-hint-text">All ' + total + ' apps live on your desktop now — ' +
      'scroll to see them, or tap <strong>Apps</strong> in the dock to search.</span>' +
      '<button type="button" class="apps-hint-ok">Got it</button>';
    var dismiss = function () {
      clearTimeout(hintTimer);
      hint.classList.add('apps-hint-out');
      setTimeout(function () { hint.remove(); }, 260);
    };
    hint.querySelector('.apps-hint-ok').addEventListener('click', dismiss);
    host.appendChild(hint);
    hintTimer = setTimeout(dismiss, 14000);
  }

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
      maybeShowAppsHint();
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
        b.setAttribute('aria-selected', 'false');
        b.innerHTML = '<span class="avatar-dot avatar-lg">' + Sol.esc(name.slice(0, 1).toUpperCase()) + '</span><span>' + Sol.esc(name) + '</span>';
        b.addEventListener('click', function () {
          $('#login-name').value = name;
          box.querySelectorAll('.selected').forEach(function (e) {
            e.classList.remove('selected'); e.setAttribute('aria-selected', 'false');
          });
          b.classList.add('selected'); b.setAttribute('aria-selected', 'true');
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
    var logoBtn = $('#topbar-logo');
    logoBtn.setAttribute('aria-haspopup', 'dialog');
    logoBtn.setAttribute('aria-controls', 'launcher');
    logoBtn.setAttribute('aria-expanded', 'false');
    logoBtn.addEventListener('click', toggleLauncher);
    ensureLauncherChrome();
    wireLauncherKeyboard();
    wireMenuKeyboard($('#context-menu'));
    wireMenuKeyboard($('#user-menu'));
    $('#topbar-clock').addEventListener('click', function () { openApp('clock'); });
    $('#sky-pill').addEventListener('click', function () { openApp('settings', { section: 'sky' }); });
    $('#launcher-logout').addEventListener('click', logout);
    $('#launcher-input').addEventListener('input', function (e) { buildLauncher(e.target.value); });
    $('#launcher-input').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var sel = setLauncherSelection(launcherSelId, false);
      if (sel) openApp(sel.dataset.app);
    });
    // Tap/click on the dimmed area around the panel closes the launcher.
    $('#launcher').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) hideLauncher(true);
    });
    $('#dock').addEventListener('scroll', updateDockOverflow, { passive: true });
    window.addEventListener('resize', updateDockOverflow);

    var userBtn = $('#topbar-user'), userMenu = $('#user-menu');
    userBtn.setAttribute('aria-controls', 'user-menu');
    userBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (userMenu.hidden) openUserMenu(false);
      else closeMenu(userMenu, true);
    });
    userBtn.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); e.stopPropagation();
        if (userMenu.hidden) openUserMenu(e.key === 'ArrowUp');
        else {
          var items = menuItems(userMenu);
          var target = e.key === 'ArrowUp' ? items[items.length - 1] : items[0];
          if (target) target.focus();
        }
      }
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
      ], document.activeElement !== document.body ? document.activeElement : $('.dock-apps'));
    });
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); toggleLauncher(); }
      else if (e.key === 'Escape') {
        // Layered: an open menu closes first (focus back to its opener),
        // then the launcher (focus back to Apps/logo).
        if (anyMenuOpen()) hideMenus(true);
        else hideLauncher(true);
      }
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
    var bootTimer = setTimeout(bootDone, 300);
    bootEl.addEventListener('click', function () { clearTimeout(bootTimer); bootDone(); }, { once: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
