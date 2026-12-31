/* TidalOS shell — Leader integration.
   Boot -> login (accounts) -> desktop (windows, dock, launcher, context menu, toasts).
   Modules: auth.js, fs.js, settings.js, store.js, window-manager.js,
            apps-core.js, apps-extra.js, ../assets/icons.js, ../css/os.css */
import { Auth } from './auth.js';
import { FS } from './fs.js';
import { Settings, WALLPAPERS } from './settings.js';
import { WindowManager } from './window-manager.js';
import * as CoreApps from './apps-core.js';
import * as ExtraApps from './apps-extra.js';
import * as GameApps from './apps-games.js';
import { icon } from '../assets/icons.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* ---------------- App registry ---------------- */
const APPS = [
  { id:'files',    title:'Files',       icon:'folder',     category:'System',  factory:() => CoreApps.createFilesApp },
  { id:'editor',   title:'Text Editor', icon:'text',       category:'Create',  factory:() => CoreApps.createEditorApp, singleton:false },
  { id:'terminal', title:'Terminal',    icon:'terminal',   category:'System',  factory:() => CoreApps.createTerminalApp },
  { id:'browser',  title:'Browser',     icon:'globe',      category:'Explore', factory:() => ExtraApps.createBrowserApp },
  { id:'paint',    title:'Paint',       icon:'paint',      category:'Create',  factory:() => ExtraApps.createPaintApp },
  { id:'photos',   title:'Photos',      icon:'image',      category:'Media',   factory:() => ExtraApps.createPhotosApp },
  { id:'music',    title:'Music',       icon:'music',      category:'Media',   factory:() => ExtraApps.createMusicApp },
  { id:'calculator',title:'Calculator', icon:'calculator', category:'Tools',   factory:() => ExtraApps.createCalculatorApp },
  { id:'clock',    title:'Clock',       icon:'clock',      category:'Tools',   factory:() => ExtraApps.createClockApp },
  { id:'settings', title:'Settings',    icon:'settings',   category:'System',  factory:() => ExtraApps.createSettingsApp },
  { id:'snake',    title:'Tide Snake',  icon:'game',       category:'Games',   factory:() => GameApps.createSnakeApp },
];
const appById = Object.fromEntries(APPS.map(a => [a.id, a]));
const DESKTOP_ICONS = ['files','editor','browser','paint','photos','music','terminal','settings'];
const DOCK_APPS = ['files','editor','browser','paint','photos','music','calculator','terminal','clock','snake','settings'];

let wm = null, currentUser = null, clockTimer = null, desktopOwner = null;
const openCounts = new Map();

const ctx = {
  get wm(){ return wm; }, FS, Settings, Auth,
  get currentUser(){ return currentUser; },
  notify, openApp, applySettings, logout,
};

/* ---------------- Toasts ---------------- */
function notify(title, msg = '') {
  const box = $('#toasts'); if (!box) return;
  const t = document.createElement('div');
  t.className = 'toast';
  t.innerHTML = `<strong>${esc(title)}</strong>${msg ? `<span>${esc(msg)}</span>` : ''}`;
  box.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 350); }, 4200);
}

/* ---------------- Settings / appearance ---------------- */
function applySettings() {
  const wpId = Settings.get('wallpaper', 'lagoon');
  const wp = (WALLPAPERS || []).find(w => w.id === wpId) || (WALLPAPERS || [])[0];
  const wall = $('#wallpaper');
  if (wall && wp) wall.style.background = wp.css;
  document.documentElement.dataset.theme = Settings.get('theme', 'dark');
  document.documentElement.style.setProperty('--accent', Settings.get('accent', '#0e7c86'));
  document.body.classList.toggle('reduce-motion', !!Settings.get('reduceMotion', false));
  const dock = $('#dock');
  if (dock) dock.dataset.size = Settings.get('dockSize', 'medium');
  tickClock();
}

/* ---------------- Clock ---------------- */
function fmtTime(d = new Date()) {
  const h24 = Settings.get && Settings.get('clock24', false);
  return d.toLocaleTimeString([], { hour:'numeric', minute:'2-digit', hour12: !h24 });
}
function tickClock() {
  const now = new Date();
  const c = $('#topbar-clock');
  if (c) c.textContent = `${now.toLocaleDateString([], { weekday:'short', month:'short', day:'numeric' })}  ${fmtTime(now)}`;
  const lc = $('#login-clock');
  if (lc) lc.innerHTML = `<div class="login-clock-time">${esc(fmtTime(now))}</div><div>${esc(now.toLocaleDateString([], { weekday:'long', month:'long', day:'numeric' }))}</div>`;
}

/* ---------------- Windows / apps ---------------- */
function openApp(id, args = {}) {
  const def = appById[id];
  if (!def || !wm) return null;
  // Singleton already open: focus it without running the factory (avoids leaked
  // intervals/audio from discarded instances). Files/Terminal/Editor factories
  // handle re-navigation args, so let those run when args are present.
  if (def.singleton !== false && wm.get && wm.get(id) && !args.fileId && !args.folderId && !args.path) {
    const existing = wm.get(id);
    if (existing.restore) existing.restore(); else if (existing.focus) existing.focus();
    hideLauncher(); refreshDock();
    return existing;
  }
  let made;
  try {
    const fn = def.factory();
    if (typeof fn !== 'function') throw new Error('app factory missing');
    made = fn(ctx, args) || {};
  } catch (e) {
    console.error('[TidalOS] app failed:', id, e);
    notify(`${def.title} could not start`, String(e.message || e));
    return null;
  }
  const n = (openCounts.get(id) || 0) + 1; openCounts.set(id, n);
  const winId = (def.singleton === false && n > 1) ? `${id}-${n}` : id;
  const contentEl = made.contentEl || made.el || made.element;
  if (!contentEl) { notify(`${def.title} could not start`, 'No content returned.'); return null; }
  const win = wm.open({
    id: winId,
    title: made.title || def.title,
    icon: icon(def.icon, 16),
    contentEl,
    width: made.width || 760, height: made.height || 520,
    resizable: made.resizable !== false,
    singleton: def.singleton !== false,
    onClose: made.onClose,
  });
  if (win) { win.appId = id; refreshDock(); }
  hideLauncher();
  return win;
}

function refreshDock() {
  const dock = $('#dock'); if (!dock || !wm) return;
  const wins = wm.list ? wm.list() : [];
  const running = new Set(wins.map(w => w.appId || String(w.id).replace(/-\d+$/, '')));
  dock.querySelectorAll('[data-app]').forEach(btn => {
    btn.classList.toggle('running', running.has(btn.dataset.app));
  });
  const active = wins.find(w => w.focused || w.active);
  const label = $('#topbar-app');
  if (label) label.textContent = active ? (active.title || '') : '';
}

/* ---------------- Desktop build ---------------- */
function buildDesktop() {
  const iconsEl = $('#desktop-icons');
  iconsEl.innerHTML = '';
  for (const id of DESKTOP_ICONS) {
    const def = appById[id];
    const b = document.createElement('button');
    b.className = 'desktop-icon'; b.dataset.app = id;
    b.innerHTML = `<span class="desktop-icon-art">${icon(def.icon, 30)}</span><span>${esc(def.title)}</span>`;
    b.addEventListener('dblclick', () => openApp(id));
    b.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openApp(id); } });
    b.addEventListener('click', () => { iconsEl.querySelectorAll('.selected').forEach(e => e.classList.remove('selected')); b.classList.add('selected'); });
    // Touch: single tap opens after a beat if already selected; double-tap via dblclick works on most browsers.
    let lastTap = 0;
    b.addEventListener('touchend', () => { const now = Date.now(); if (now - lastTap < 350) openApp(id); lastTap = now; }, { passive:true });
    iconsEl.appendChild(b);
  }

  const dock = $('#dock');
  dock.innerHTML = '';
  const launchBtn = document.createElement('button');
  launchBtn.className = 'dock-btn dock-launcher'; launchBtn.title = 'All apps'; launchBtn.setAttribute('aria-label', 'All apps');
  launchBtn.innerHTML = icon('grid', 24) || '<span aria-hidden="true">▦</span>';
  launchBtn.addEventListener('click', toggleLauncher);
  dock.appendChild(launchBtn);
  const sep = document.createElement('span'); sep.className = 'dock-sep'; dock.appendChild(sep);
  for (const id of DOCK_APPS) {
    const def = appById[id];
    const b = document.createElement('button');
    b.className = 'dock-btn'; b.dataset.app = id; b.title = def.title; b.setAttribute('aria-label', def.title);
    b.innerHTML = `${icon(def.icon, 24)}<span class="dock-dot" aria-hidden="true"></span>`;
    b.addEventListener('click', () => {
      const wins = wm && wm.list ? wm.list().filter(w => (w.appId || String(w.id).replace(/-\d+$/,'')) === id) : [];
      if (wins.length && wm.restore) { wm.restore(wins[wins.length - 1].id); refreshDock(); }
      else openApp(id);
    });
    dock.appendChild(b);
  }
  buildLauncher('');
}

function buildLauncher(filter) {
  const grid = $('#launcher-grid'); if (!grid) return;
  const q = filter.trim().toLowerCase();
  grid.innerHTML = '';
  for (const def of APPS.filter(a => !q || a.title.toLowerCase().includes(q) || a.category.toLowerCase().includes(q))) {
    const b = document.createElement('button');
    b.className = 'launcher-app';
    b.innerHTML = `<span class="launcher-art">${icon(def.icon, 30)}</span><span>${esc(def.title)}</span><small>${esc(def.category)}</small>`;
    b.addEventListener('click', () => openApp(def.id));
    grid.appendChild(b);
  }
  if (!grid.children.length) grid.innerHTML = '<p class="launcher-empty">No apps match that search.</p>';
}
function toggleLauncher() {
  const l = $('#launcher');
  if (l.hidden) { l.hidden = false; buildLauncher($('#launcher-input').value); $('#launcher-input').focus(); }
  else hideLauncher();
}
function hideLauncher() { const l = $('#launcher'); if (l) l.hidden = true; }

/* ---------------- Context menu ---------------- */
function showContextMenu(x, y, items) {
  const menu = $('#context-menu');
  menu.innerHTML = '';
  for (const item of items) {
    if (item === '-') { menu.appendChild(document.createElement('hr')); continue; }
    const b = document.createElement('button');
    b.setAttribute('role', 'menuitem'); b.textContent = item.label;
    b.addEventListener('click', () => { menu.hidden = true; item.action && item.action(); });
    menu.appendChild(b);
  }
  menu.hidden = false;
  menu.style.left = Math.min(x, innerWidth - 230) + 'px';
  menu.style.top = Math.min(y, innerHeight - items.length * 38 - 16) + 'px';
}
function desktopMenu(x, y) {
  showContextMenu(x, y, [
    { label:'New text file on Desktop', action: async () => {
        const root = FS.getRoot(); const desk = (root.children || []).find(n => n.name === 'Desktop');
        const r = FS.createFile(desk ? desk.id : root.id, 'Untitled.txt', '');
        notify(r && r.ok === false ? 'Could not create file' : 'File created', (r && r.warning) || 'Find it in Files → Desktop.');
      } },
    { label:'Open Files', action:() => openApp('files') },
    { label:'Open Terminal', action:() => openApp('terminal') },
    '-',
    { label:'Change wallpaper…', action:() => openApp('settings') },
    { label:'About TidalOS', action:about },
  ]);
}
function about() {
  notify('TidalOS 1.0', 'A browser operating system. Accounts, windows, apps and files — all stored locally in your browser.');
  openApp('settings');
}

/* ---------------- Session ---------------- */
async function enterDesktop(username) {
  // Switching users (e.g. after Lock): close previous user's windows so nothing
  // leaks across accounts. Same user re-entering keeps their windows.
  if (wm && desktopOwner && desktopOwner !== username && wm.list) {
    wm.list().forEach(w => { const rec = wm.get && wm.get(w.id); if (rec) rec.close(); });
  }
  desktopOwner = username;
  currentUser = username;
  await FS.init(username);
  await Settings.init(username);
  $('#login').hidden = true;
  $('#desktop').hidden = false;
  if (!wm) {
    wm = new WindowManager($('#window-layer'), {
      onStateChange: refreshDock, onFocus: refreshDock, onClose: refreshDock, onMinimize: refreshDock,
    });
  }
  buildDesktop();
  applySettings();
  const u = $('#topbar-user');
  if (u) u.innerHTML = `<span class="avatar-dot" style="background:${esc(Settings.get('avatarColor', '#0e7c86'))}">${esc(username.slice(0,1).toUpperCase())}</span>${esc(username)}`;
  const lu = $('#launcher-user'); if (lu) lu.textContent = username;
  const st = $('#topbar-status'); if (st) st.innerHTML = `${icon('wifi',15)} ${icon('battery',17)}`;
  notify(`Welcome back, ${username}`, 'Your files are right where you left them.');
}

async function logout() {
  try { await Auth.logout(); } catch {}
  currentUser = null;
  if (wm && wm.closeAll) wm.closeAll();
  else if (wm && wm.list) wm.list().forEach(w => wm.close && wm.close(w.id));
  $('#desktop').hidden = true;
  showLogin();
}
function lock() {
  // Lock = back to login screen, session kept; password still required to re-enter via form.
  $('#desktop').hidden = true;
  showLogin(currentUser);
}

/* ---------------- Login UI ---------------- */
async function showLogin(prefill = '') {
  $('#login').hidden = false;
  tickClock();
  const users = await Auth.listUsers();
  const box = $('#login-users');
  box.innerHTML = '';
  for (const user of users) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'login-user'; b.setAttribute('role', 'option');
    b.innerHTML = `<span class="avatar" style="background:${esc(user.avatarColor || '#0e7c86')}">${esc(user.name.slice(0,1).toUpperCase())}</span><span>${esc(user.name)}</span>`;
    b.addEventListener('click', () => { $('#login-name').value = user.name; $('#login-pass').focus(); box.querySelectorAll('.selected').forEach(e => e.classList.remove('selected')); b.classList.add('selected'); });
    box.appendChild(b);
  }
  if (prefill) $('#login-name').value = prefill;
  setLoginError('');
}
function setLoginError(msg) {
  const e = $('#login-error');
  e.textContent = msg || ''; e.hidden = !msg;
}

async function handleLogin(create) {
  const name = $('#login-name').value.trim();
  const pass = $('#login-pass').value;
  if (!name) return setLoginError('Enter a username.');
  if (name.toLowerCase() === 'guest' && !create) {
    // Guest is a real local account with a fixed internal password (auth rejects empty).
    const GUEST_PW = 'tidal-guest-look-around';
    const users = await Auth.listUsers();
    if (!users.some(u => u.name.toLowerCase() === 'guest')) {
      const cr = await Auth.createUser('guest', GUEST_PW);
      if (cr && cr.ok === false) return setLoginError(cr.error || 'Guest account could not be created.');
    }
    const r = await Auth.login('guest', GUEST_PW);
    if (r && r.ok === false) return setLoginError('Guest login failed — the guest account may have been changed.');
    return enterDesktop((r.user && r.user.name) || 'guest');
  }
  if (create) {
    if (pass.length < 4) return setLoginError('Choose a password of at least 4 characters.');
    const r = await Auth.createUser(name, pass);
    if (r && r.ok === false) return setLoginError(r.error || 'Could not create that account.');
    const lr = await Auth.login(name, pass);
    if (lr && lr.ok === false) return setLoginError(lr.error || 'Account created, but login failed.');
    return enterDesktop((lr.user && lr.user.name) || name);
  }
  const r = await Auth.login(name, pass);
  if (r && r.ok === false) return setLoginError(r.error || 'Wrong username or password.');
  return enterDesktop((r.user && r.user.name) || name);
}

/* ---------------- Wire up ---------------- */
function wire() {
  $('#login-form').addEventListener('submit', (e) => { e.preventDefault(); handleLogin(false); });
  $('#create-btn').addEventListener('click', () => handleLogin(true));
  $('#topbar-logo').addEventListener('click', toggleLauncher);
  $('#topbar-clock').addEventListener('click', () => openApp('clock'));
  $('#launcher-input').addEventListener('input', (e) => buildLauncher(e.target.value));
  $('#launcher-logout').addEventListener('click', logout);
  const userBtn = $('#topbar-user'), userMenu = $('#user-menu');
  userBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    userMenu.hidden = !userMenu.hidden;
    userBtn.setAttribute('aria-expanded', String(!userMenu.hidden));
  });
  userMenu.addEventListener('click', (e) => {
    const action = e.target.dataset && e.target.dataset.action;
    userMenu.hidden = true;
    if (action === 'settings') openApp('settings');
    if (action === 'about') about();
    if (action === 'lock') lock();
    if (action === 'logout') logout();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#launcher') && !e.target.closest('#topbar-logo') && !e.target.closest('.dock-launcher')) hideLauncher();
    if (!e.target.closest('#context-menu')) $('#context-menu').hidden = true;
    if (!e.target.closest('.topbar-userwrap')) userMenu.hidden = true;
  });
  $('#desktop').addEventListener('contextmenu', (e) => {
    if (e.target.closest('.tos-win') || e.target.closest('#dock') || e.target.closest('#topbar') || e.target.closest('input,textarea')) return;
    e.preventDefault();
    desktopMenu(e.clientX, e.clientY);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { hideLauncher(); $('#context-menu').hidden = true; userMenu.hidden = true; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && currentUser) { e.preventDefault(); toggleLauncher(); }
  });
  if (Settings.onChange) Settings.onChange(applySettings);
  clockTimer = setInterval(tickClock, 15000);
  tickClock();
}

/* ---------------- Boot ---------------- */
async function boot() {
  wire();
  const fill = $('#boot-fill'), hint = $('#boot-hint');
  const steps = [[30,'Raising the tide…'],[62,'Loading your shoreline…'],[88,'Polishing the glass…'],[100,'Ready.']];
  for (const [pct, label] of steps) {
    if (fill) fill.style.width = pct + '%';
    if (hint) hint.textContent = label;
    await new Promise(r => setTimeout(r, 170));
  }
  clearTimeout(window.__tidalBootTimer);
  $('#boot').classList.add('done');
  setTimeout(() => { $('#boot').hidden = true; }, 450);
  const sessionUser = Auth.currentUser ? await Auth.currentUser() : null;
  if (sessionUser) enterDesktop(sessionUser);
  else showLogin();
}
boot().catch(err => {
  console.error('[TidalOS] boot failed', err);
  const hint = $('#boot-hint');
  if (hint) hint.textContent = 'Something washed ashore wrong — check the console.';
});
