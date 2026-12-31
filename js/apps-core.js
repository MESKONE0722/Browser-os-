/**
 * apps-core.js — TidalOS core apps: Files, Text Editor, Terminal
 * ===============================================================
 * Frontend Agent 2. This module owns ONLY this file; styling lives in
 * css/os.css (Design). Every class used here is prefixed `tos-app-`
 * (full list at the bottom of this header) and only minimal functional
 * inline styles are set (flex layout, terminal colours, selected state),
 * using the design tokens from os.css (--ink, --surface, --border,
 * --accent, --sand, --seafoam, --danger, --mono) with fallbacks.
 *
 * Two wiring styles are supported — Leader, pick either:
 *
 *  1. Registry style:
 *       import { registerCoreApps } from './apps-core.js';
 *       registerCoreApps(registry, ctx);
 *     `registry` may be a Map (set by id), an Array (defs pushed,
 *     same-id defs replaced), an object with register()/add()/set(),
 *     or a plain object (assigned by id). Each def is
 *       { id, title, icon, category, singleton, factory, launch }
 *     where `icon` is an icon NAME from assets/icons.js ('folder',
 *     'text', 'terminal'). `launch(ctx, args)` builds the app and, if
 *     ctx.wm.open exists, opens it in a window and returns the window
 *     handle; with no wm it returns the descriptor (below) for the
 *     shell to mount itself. It does not do both.
 *
 *  2. Factory style (what js/main.js currently uses):
 *       import { createFilesApp, createEditorApp, createTerminalApp }
 *         from './apps-core.js';
 *       const made = createEditorApp(ctx, { fileId });
 *       wm.open({ id:'editor', title:made.title, contentEl:made.contentEl,
 *                 width:made.width, height:made.height,
 *                 onClose:made.onClose });
 *     Each factory returns
 *       { id, appId, title, icon, iconSvg, category, singleton,
 *         contentEl, width, height, resizable:true, onClose }
 *     `onClose` is a PRE-close veto hook: return false to keep the
 *     window open (Editor uses it to confirm discarding unsaved work).
 *     NOTE: window-manager.js currently ignores the per-window onClose
 *     option (only its constructor onClose fires, after removal), so
 *     until that is wired, cleanup here is self-guarding (listeners
 *     check contentEl.isConnected and remove themselves).
 *
 * ctx contract (all optional except FS; missing pieces degrade with a
 * notice instead of throwing):
 *   ctx.FS       fs.js API — getRoot(), getNode(id), getParent(id),
 *                list(id), createFolder(parentId,name),
 *                createFile(parentId,name,content), readFile(id),
 *                writeFile(id,content), rename(id,name), remove(id),
 *                pathOf(id) -> string[], storageUsage() -> bytes,
 *                onChange(cb) -> unsubscribe. Mutations return
 *                { ok, node?, error? }. FS.init() is the shell's job.
 *   ctx.wm       WindowManager (open/get/close). Used by launch(),
 *                Editor title updates and Terminal `exit`.
 *   ctx.Settings settings.js (get('theme') for neofetch).
 *   ctx.Auth     auth.js (currentUser() for whoami / prompt).
 *   ctx.notify(title, msg)   toast.
 *   ctx.openApp(id, args)    shell app launcher.
 *   ctx.currentUser          username string, if the shell tracks it.
 *
 * App args:
 *   Files    { folderId } | { path:'Documents/Notes' } | { folder:'Music' }
 *   Editor   { fileId }   (also { id } / { path } / { name, content })
 *   Terminal { cwdId } | { folderId } | { path:'Documents' }
 * Files and Terminal are singletons: if one is already open and the
 * factory is called again (shell re-open), the live instance navigates
 * to the requested folder instead of the args being lost.
 *
 * Editor title updates: descriptor.title is the initial title; later
 * changes (dirty dot, Save As) are pushed to the live window via
 * wm.get(windowId).setTitle(), locating the window from
 * contentEl.closest('.tos-win').dataset.windowId after mount.
 *
 * Classes (all tos-app-*; Design may style any of these — inline
 * styles only cover layout/function so CSS can safely override):
 *   Shared:   tos-app, tos-app-files, tos-app-editor, tos-app-terminal,
 *             tos-app-toolbar, tos-app-toolbar-spacer, tos-app-btn,
 *             tos-app-btn-primary, tos-app-btn-danger, tos-app-icon-btn,
 *             tos-app-btn-label, tos-app-search, tos-app-statusbar,
 *             tos-app-status-left, tos-app-status-right,
 *             tos-app-empty, tos-app-empty-icon, tos-app-empty-title,
 *             tos-app-empty-text, tos-app-empty-actions,
 *             tos-app-dialog-overlay, tos-app-dialog, tos-app-dialog-title,
 *             tos-app-dialog-text, tos-app-dialog-input,
 *             tos-app-dialog-actions,
 *             tos-app-context-menu, tos-app-context-item,
 *             tos-app-context-sep, tos-app-context-danger
 *   Files:    tos-app-files-body, tos-app-sidebar, tos-app-sidebar-title,
 *             tos-app-place, tos-app-place-icon, tos-app-place-label,
 *             tos-app-place-active, tos-app-place-missing,
 *             tos-app-storage, tos-app-storage-label, tos-app-storage-bar,
 *             tos-app-storage-fill, tos-app-files-main,
 *             tos-app-nav-btn, tos-app-breadcrumb, tos-app-crumb,
 *             tos-app-crumb-sep, tos-app-crumb-current,
 *             tos-app-view-toggle, tos-app-view-btn, tos-app-view-active,
 *             tos-app-file-area, tos-app-file-grid, tos-app-file-list,
 *             tos-app-file-item, tos-app-file-folder, tos-app-file-file,
 *             tos-app-file-selected, tos-app-file-icon,
 *             tos-app-file-name, tos-app-file-meta
 *   Editor:   tos-app-editor-name, tos-app-editor-dirty,
 *             tos-app-editor-body, tos-app-editor-gutter,
 *             tos-app-editor-textarea, tos-app-editor-wrap
 *   Terminal: tos-app-terminal-output, tos-app-terminal-line,
 *             tos-app-terminal-error, tos-app-terminal-muted,
 *             tos-app-terminal-accent, tos-app-terminal-folder,
 *             tos-app-terminal-input-row, tos-app-terminal-prompt,
 *             tos-app-terminal-input
 */

import { icon } from '../assets/icons.js';

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const PLACES = [
  { name: 'Home', icon: 'home' },
  { name: 'Desktop', icon: 'grid' },
  { name: 'Documents', icon: 'text' },
  { name: 'Pictures', icon: 'image' },
  { name: 'Music', icon: 'music' },
  { name: 'Downloads', icon: 'download' },
];

const TEXT_EXTS = new Set([
  'txt', 'md', 'markdown', 'log', 'json', 'js', 'mjs', 'ts', 'css', 'html',
  'htm', 'xml', 'csv', 'tsv', 'ini', 'cfg', 'yml', 'yaml', 'toml', 'sh',
  'py', 'rb', 'java', 'c', 'h', 'cpp', 'rs', 'go', 'php', 'sql', 'rtf',
]);
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'mkv']);

function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = text;
  return el;
}

function sty(el, styles) {
  Object.assign(el.style, styles);
  return el;
}

const BTN = {
  display: 'inline-flex', alignItems: 'center', gap: '6px',
  padding: '6px 12px', borderRadius: '9px', fontSize: '13px',
  fontWeight: '600', whiteSpace: 'nowrap', cursor: 'pointer',
  background: 'var(--surface-2, rgba(127,163,155,.14))',
  border: '1px solid var(--border, rgba(159,216,201,.25))',
  color: 'var(--ink, #eef6f2)', fontFamily: 'inherit',
};
const ICON_BTN = {
  ...BTN, padding: '6px', width: '32px', height: '32px',
  justifyContent: 'center', flex: 'none',
};

function hoverable(el, hoverBg) {
  const base = el.style.background;
  el.addEventListener('mouseenter', () => { el.style.background = hoverBg; });
  el.addEventListener('mouseleave', () => { el.style.background = base; });
  return el;
}

function makeBtn(label, iconName, onClick, opts = {}) {
  const b = h('button', `tos-app-btn${opts.primary ? ' tos-app-btn-primary' : ''}${opts.danger ? ' tos-app-btn-danger' : ''}`);
  b.type = 'button';
  if (opts.title) b.title = opts.title;
  if (iconName) {
    const s = h('span', 'tos-app-btn-icon');
    s.innerHTML = icon(iconName, 15);
    sty(s, { display: 'inline-flex', flex: 'none' });
    b.appendChild(s);
  }
  if (label) b.appendChild(h('span', 'tos-app-btn-label', label));
  sty(b, opts.primary
    ? { ...BTN, background: 'var(--accent, #0e7c86)', color: 'var(--accent-ink, #eafffb)', borderColor: 'transparent' }
    : opts.danger
      ? { ...BTN, background: 'var(--danger, #e0655a)', color: '#fff', borderColor: 'transparent' }
      : BTN);
  if (!opts.primary && !opts.danger) hoverable(b, 'var(--surface-3, rgba(127,163,155,.22))');
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

function makeIconBtn(iconName, title, onClick) {
  const b = h('button', 'tos-app-icon-btn tos-app-nav-btn');
  b.type = 'button';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = icon(iconName, 16);
  sty(b, ICON_BTN);
  hoverable(b, 'var(--surface-3, rgba(127,163,155,.22))');
  if (onClick) b.addEventListener('click', onClick);
  return b;
}

function extOf(name) {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || ''));
  return m ? m[1].toLowerCase() : '';
}

function iconNameForNode(node) {
  if (!node || node.type === 'folder') return 'folder';
  const ext = extOf(node.name);
  const mime = String(node.mime || '');
  if (IMAGE_EXTS.has(ext) || mime.startsWith('image/')) return 'image';
  if (AUDIO_EXTS.has(ext) || mime.startsWith('audio/')) return 'music';
  if (VIDEO_EXTS.has(ext) || mime.startsWith('video/')) return 'play';
  if (ext === 'pdf') return 'file';
  if (TEXT_EXTS.has(ext) || mime.startsWith('text/')) return 'text';
  return 'file';
}

function isTextNode(node) {
  if (!node || node.type !== 'file') return false;
  const ext = extOf(node.name);
  const mime = String(node.mime || '');
  return !ext || TEXT_EXTS.has(ext) || mime.startsWith('text/')
    || mime === 'application/json' || typeof node.content === 'string' && !IMAGE_EXTS.has(ext) && !AUDIO_EXTS.has(ext) && !VIDEO_EXTS.has(ext);
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

function formatDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

function username(ctx) {
  try {
    const u = ctx?.currentUser
      || ctx?.Auth?.currentUser?.()
      || ctx?.FS?.currentUsername?.()
      || ctx?.Settings?.get?.('username');
    if (u) return String(u);
  } catch { /* fall through */ }
  return 'user';
}

function notify(ctx, title, msg = '') {
  try {
    if (typeof ctx?.notify === 'function') { ctx.notify(title, msg); return; }
  } catch { /* fall through */ }
  console.info(`[TidalOS] ${title}${msg ? ` — ${msg}` : ''}`);
}

/** Open another app through the shell; fall back to core factories + wm. */
function openAppSafe(ctx, id, args = {}) {
  try {
    if (typeof ctx?.openApp === 'function') {
      const win = ctx.openApp(id, args);
      if (win) return win;
      // Shell returned nothing: unknown id or wm not ready. Only fall
      // back for core apps we can build ourselves.
      if (!CORE_FACTORIES[id]) return null;
    }
  } catch (e) {
    console.error('[TidalOS] openApp failed:', id, e);
    if (!CORE_FACTORIES[id]) return null;
  }
  const factory = CORE_FACTORIES[id];
  if (factory && ctx?.wm?.open) {
    const made = factory(ctx, args);
    return ctx.wm.open({
      id, title: made.title, icon: icon(made.icon, 16),
      contentEl: made.contentEl, width: made.width, height: made.height,
      singleton: made.singleton !== false, onClose: made.onClose,
    });
  }
  return null;
}

/** Push a new title to the window hosting contentEl, if mounted. */
function setWindowTitle(ctx, contentEl, title) {
  try {
    const winEl = contentEl.closest?.('.tos-win');
    const winId = winEl?.dataset?.windowId;
    const win = winId && ctx?.wm?.get ? ctx.wm.get(winId) : null;
    if (win?.setTitle) { win.setTitle(title); return true; }
  } catch { /* not mounted yet */ }
  return false;
}

function focusSoon(el) {
  requestAnimationFrame(() => { try { el.focus(); } catch { /* noop */ } });
}

/* ------------------------------------------------------------------ */
/* FS access (thin, defensive wrappers over the fs.js contract)        */
/* ------------------------------------------------------------------ */

function fsRoot(ctx) {
  try { return ctx?.FS?.getRoot?.() || null; } catch { return null; }
}

function fsNode(ctx, id) {
  if (id == null) return fsRoot(ctx);
  try { return ctx?.FS?.getNode?.(id) || null; } catch { return null; }
}

function fsChildren(ctx, folderId) {
  try {
    const list = ctx?.FS?.list?.(folderId ?? undefined);
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

function fsParent(ctx, id) {
  try { return ctx?.FS?.getParent?.(id) || null; } catch { return null; }
}

function fsPathNames(ctx, id) {
  try {
    const p = ctx?.FS?.pathOf?.(id);
    if (Array.isArray(p) && p.length) return p.map(String);
  } catch { /* fall through */ }
  const names = [];
  let node = fsNode(ctx, id);
  let guard = 0;
  while (node && guard++ < 64) {
    names.unshift(node.name);
    node = fsParent(ctx, node.id);
  }
  return names.length ? names : ['Home'];
}

/** Ancestor chain root..node (inclusive), for breadcrumbs. */
function fsAncestors(ctx, id) {
  const chain = [];
  let node = fsNode(ctx, id) || fsRoot(ctx);
  let guard = 0;
  while (node && guard++ < 64) {
    chain.unshift(node);
    node = fsParent(ctx, node.id);
  }
  return chain;
}

function findChild(ctx, folderId, name) {
  const needle = String(name).toLowerCase();
  return fsChildren(ctx, folderId).find((c) => c.name.toLowerCase() === needle) || null;
}

function specialFolder(ctx, name) {
  const root = fsRoot(ctx);
  if (!root) return null;
  if (name.toLowerCase() === 'home') return root;
  return findChild(ctx, root.id, name);
}

/**
 * Resolve a shell-style path ('Documents/Notes', '/Home/Music', '~/Music',
 * '..', '.') starting from fromId. Returns the node or null.
 */
function resolvePath(ctx, fromId, pathStr) {
  const root = fsRoot(ctx);
  if (!root) return null;
  const raw = String(pathStr ?? '').trim();
  if (!raw || raw === '~') return raw === '~' ? root : (fsNode(ctx, fromId) || root);
  let node;
  let parts = raw.split('/').filter((p) => p.length > 0);
  if (raw.startsWith('/') || raw.startsWith('~/')) {
    node = root;
    if (parts[0] && parts[0].toLowerCase() === 'home') parts = parts.slice(1);
    if (parts[0] === '~') parts = parts.slice(1);
  } else {
    node = fsNode(ctx, fromId) || root;
  }
  for (const part of parts) {
    if (part === '.') continue;
    if (part === '..') { node = fsParent(ctx, node.id) || root; continue; }
    if (node.type !== 'folder') return null;
    node = findChild(ctx, node.id, part);
    if (!node) return null;
  }
  return node;
}

/** Split 'a/b/name.txt' into [parentNode, 'name.txt'] relative to fromId. */
function resolveParentAndName(ctx, fromId, pathStr) {
  const raw = String(pathStr ?? '').trim().replace(/\/+$/, '');
  if (!raw) return [null, ''];
  const idx = raw.lastIndexOf('/');
  if (idx === -1) return [fsNode(ctx, fromId) || fsRoot(ctx), raw];
  const dirPart = raw.slice(0, idx) || '/';
  const name = raw.slice(idx + 1);
  return [resolvePath(ctx, fromId, dirPart), name];
}

function countDescendants(ctx, node, cap = 5000) {
  if (!node || node.type !== 'folder') return 0;
  let count = 0;
  const stack = [...fsChildren(ctx, node.id)];
  while (stack.length && count < cap) {
    const child = stack.pop();
    count += 1;
    if (child.type === 'folder') stack.push(...fsChildren(ctx, child.id));
  }
  return count;
}

function storageBytes(ctx) {
  try {
    const n = ctx?.FS?.storageUsage?.();
    if (typeof n === 'number') return n;
  } catch { /* fall through */ }
  return 0;
}

/** Unwrap an FS mutation result; throws Error with FS's message on failure. */
function unwrap(result, fallbackMsg) {
  if (result && typeof result === 'object' && 'ok' in result) {
    if (!result.ok) throw new Error(result.error || fallbackMsg);
    return result.node || null;
  }
  return result || null;
}

function fsMissingEl(appName) {
  const wrap = h('div', 'tos-app-empty');
  sty(wrap, {
    display: 'flex', flexDirection: 'column', alignItems: 'center',
    justifyContent: 'center', gap: '8px', height: '100%', padding: '32px',
    textAlign: 'center', color: 'var(--ink-2, #b9d2cc)',
  });
  const ic = h('span', 'tos-app-empty-icon');
  ic.innerHTML = icon('alert', 36);
  wrap.append(ic, h('div', 'tos-app-empty-title', `${appName} can't reach your files`),
    h('div', 'tos-app-empty-text', 'The filesystem is not ready yet. Log in, then try again.'));
  return wrap;
}

function descriptor(id, title, iconName, category, singleton, contentEl, width, height, onClose) {
  return {
    id, appId: id, title, icon: iconName, iconSvg: icon(iconName, 20),
    category, singleton, contentEl, width, height,
    resizable: true, onClose,
  };
}

/* ------------------------------------------------------------------ */
/* In-app dialogs (prompt / confirm)                                   */
/* ------------------------------------------------------------------ */

function showDialog(rootEl, { title, text = '', inputValue = null, confirmLabel = 'OK', danger = false }) {
  return new Promise((resolve) => {
    const overlay = h('div', 'tos-app-dialog-overlay');
    sty(overlay, {
      position: 'absolute', inset: '0', zIndex: '50',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'rgba(4, 24, 28, .45)', padding: '20px',
    });
    const box = h('div', 'tos-app-dialog');
    sty(box, {
      width: 'min(380px, 100%)', borderRadius: '14px', padding: '18px',
      background: 'var(--panel-solid, #0d3a42)',
      border: '1px solid var(--border-strong, rgba(159,216,201,.38))',
      color: 'var(--ink, #eef6f2)', boxShadow: 'var(--shadow-sm, 0 8px 28px rgba(0,0,0,.35))',
      display: 'flex', flexDirection: 'column', gap: '10px',
    });
    box.appendChild(h('div', 'tos-app-dialog-title', title));
    sty(box.lastChild, { fontWeight: '700', fontSize: '15px' });
    if (text) {
      const t = h('div', 'tos-app-dialog-text', text);
      sty(t, { color: 'var(--ink-2, #b9d2cc)', fontSize: '13.5px', lineHeight: '1.45' });
      box.appendChild(t);
    }
    let input = null;
    if (inputValue != null) {
      input = h('input', 'tos-app-dialog-input');
      input.type = 'text';
      input.value = inputValue;
      sty(input, {
        width: '100%', padding: '9px 12px', borderRadius: '10px',
        background: 'var(--surface, rgba(255,255,255,.06))',
        border: '1px solid var(--border, rgba(159,216,201,.25))',
        color: 'var(--ink, #eef6f2)', font: 'inherit', outline: 'none',
      });
      box.appendChild(input);
    }
    const actions = h('div', 'tos-app-dialog-actions');
    sty(actions, { display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' });
    const cancelBtn = makeBtn('Cancel', null, () => done(null));
    const okBtn = makeBtn(confirmLabel, null, () => done(input ? input.value : true),
      danger ? { danger: true } : { primary: true });
    actions.append(cancelBtn, okBtn);
    box.appendChild(actions);
    overlay.appendChild(box);
    rootEl.appendChild(overlay);

    function done(value) {
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(value);
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
      if (e.key === 'Enter' && input) { e.preventDefault(); done(input.value); }
    }
    document.addEventListener('keydown', onKey, true);
    overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) done(null); });
    if (input) {
      focusSoon(input);
      requestAnimationFrame(() => {
        const dot = input.value.lastIndexOf('.');
        try { input.setSelectionRange(0, dot > 0 ? dot : input.value.length); } catch { input.select(); }
      });
    } else {
      focusSoon(okBtn);
    }
  });
}

const promptDialog = (rootEl, title, value, confirmLabel = 'Create') =>
  showDialog(rootEl, { title, inputValue: value, confirmLabel });
const confirmDialog = (rootEl, title, text, confirmLabel = 'Delete') =>
  showDialog(rootEl, { title, text, confirmLabel, danger: true })
    .then((v) => v === true);

/* ------------------------------------------------------------------ */
/* Files                                                               */
/* ------------------------------------------------------------------ */

let liveFiles = null; // { contentEl, navigateTo(args) } singleton instance

export function createFilesApp(ctx = {}, args = {}) {
  if (liveFiles && liveFiles.contentEl.isConnected) {
    liveFiles.navigateTo(args);
    // Shell singleton handling will focus the existing window and drop
    // this descriptor; return a harmless placeholder either way.
    return descriptor('files', 'Files', 'folder', 'System', true,
      h('div', 'tos-app tos-app-files'), 880, 560, () => {});
  }

  const rootEl = h('div', 'tos-app tos-app-files');
  sty(rootEl, {
    position: 'relative', display: 'flex', flexDirection: 'column',
    height: '100%', minHeight: '0', color: 'var(--ink, #eef6f2)',
    fontFamily: 'var(--font, system-ui, sans-serif)', fontSize: '14px',
  });

  if (!ctx.FS || !fsRoot(ctx)) {
    rootEl.appendChild(fsMissingEl('Files'));
    return descriptor('files', 'Files', 'folder', 'System', true, rootEl, 880, 560, () => {});
  }

  /* ----- state ----- */
  let currentId = fsRoot(ctx).id;
  let items = [];
  let selectedId = null;
  let query = '';
  let view = 'grid';
  try {
    const saved = localStorage.getItem(`tidalOS.files.view.${username(ctx)}`);
    if (saved === 'grid' || saved === 'list') view = saved;
  } catch { /* private mode */ }
  const backStack = [];
  const fwdStack = [];
  let menuEl = null;
  let mountedOnce = false;
  let unsubFs = null;

  /* ----- layout ----- */
  const toolbar = h('div', 'tos-app-toolbar');
  sty(toolbar, {
    display: 'flex', alignItems: 'center', gap: '6px', padding: '10px 12px',
    borderBottom: '1px solid var(--border, rgba(159,216,201,.2))', flex: 'none',
    flexWrap: 'wrap',
  });
  const backBtn = makeIconBtn('arrow-left', 'Back', () => goBack());
  const fwdBtn = makeIconBtn('arrow-right', 'Forward', () => goForward());
  const upBtn = makeIconBtn('chevron-up', 'Up one folder', () => goUp());
  const crumbs = h('nav', 'tos-app-breadcrumb');
  sty(crumbs, {
    display: 'flex', alignItems: 'center', gap: '2px', flex: '1 1 160px',
    minWidth: '120px', overflow: 'hidden', whiteSpace: 'nowrap',
  });
  const search = h('input', 'tos-app-search');
  search.type = 'search';
  search.placeholder = 'Search this folder';
  search.setAttribute('aria-label', 'Search this folder');
  sty(search, {
    width: '170px', flex: 'none', padding: '7px 11px', borderRadius: '10px',
    background: 'var(--surface, rgba(255,255,255,.06))',
    border: '1px solid var(--border, rgba(159,216,201,.25))',
    color: 'var(--ink, #eef6f2)', font: 'inherit', fontSize: '13px', outline: 'none',
  });
  const gridBtn = makeIconBtn('grid', 'Grid view', () => setView('grid'));
  const listBtn = makeIconBtn('list', 'List view', () => setView('list'));
  gridBtn.classList.add('tos-app-view-btn');
  listBtn.classList.add('tos-app-view-btn');
  const viewToggle = h('div', 'tos-app-view-toggle');
  sty(viewToggle, { display: 'flex', gap: '4px', flex: 'none' });
  viewToggle.append(gridBtn, listBtn);
  const newFolderBtn = makeBtn('New Folder', 'folder', () => createItem('folder'));
  const newFileBtn = makeBtn('New File', 'plus', () => createItem('file'));
  toolbar.append(backBtn, fwdBtn, upBtn, crumbs, search, viewToggle, newFolderBtn, newFileBtn);

  const body = h('div', 'tos-app-files-body');
  sty(body, { display: 'flex', flex: '1', minHeight: '0' });

  const sidebar = h('aside', 'tos-app-sidebar');
  sty(sidebar, {
    width: '176px', flex: 'none', padding: '12px 10px',
    display: 'flex', flexDirection: 'column', gap: '2px', overflowY: 'auto',
    borderRight: '1px solid var(--border, rgba(159,216,201,.2))',
    background: 'var(--panel-2, rgba(232,220,195,.05))',
  });
  const sideTitle = h('div', 'tos-app-sidebar-title', 'Places');
  sty(sideTitle, {
    fontSize: '11px', fontWeight: '700', letterSpacing: '.12em',
    textTransform: 'uppercase', color: 'var(--ink-3, #7fa39b)',
    padding: '2px 10px 8px',
  });
  sidebar.appendChild(sideTitle);
  const placeBtns = new Map();
  for (const place of PLACES) {
    const b = h('button', 'tos-app-place');
    b.type = 'button';
    const ic = h('span', 'tos-app-place-icon');
    ic.innerHTML = icon(place.icon, 17);
    sty(ic, { display: 'inline-flex', flex: 'none', color: 'var(--seafoam, #9fd8c9)' });
    b.append(ic, h('span', 'tos-app-place-label', place.name));
    sty(b, {
      display: 'flex', alignItems: 'center', gap: '10px', width: '100%',
      padding: '8px 10px', borderRadius: '10px', textAlign: 'left',
      background: 'transparent', border: '1px solid transparent',
      color: 'var(--ink, #eef6f2)', font: 'inherit', fontSize: '13.5px',
      cursor: 'pointer',
    });
    b.addEventListener('click', () => goToPlace(place.name));
    sidebar.appendChild(b);
    placeBtns.set(place.name, b);
  }
  const storageBox = h('div', 'tos-app-storage');
  sty(storageBox, { marginTop: 'auto', padding: '12px 10px 2px' });
  const storageLabel = h('div', 'tos-app-storage-label', '');
  sty(storageLabel, { fontSize: '12px', color: 'var(--ink-2, #b9d2cc)', marginBottom: '6px' });
  const storageBar = h('div', 'tos-app-storage-bar');
  sty(storageBar, {
    height: '6px', borderRadius: '99px', overflow: 'hidden',
    background: 'var(--surface-2, rgba(127,163,155,.18))',
  });
  const storageFill = h('div', 'tos-app-storage-fill');
  sty(storageFill, {
    height: '100%', width: '0%', borderRadius: '99px',
    background: 'var(--accent, #0e7c86)', transition: 'width .3s ease',
  });
  storageBar.appendChild(storageFill);
  storageBox.append(storageLabel, storageBar);
  sidebar.appendChild(storageBox);

  const main = h('div', 'tos-app-files-main');
  sty(main, { flex: '1', minWidth: '0', display: 'flex', flexDirection: 'column' });
  const area = h('div', 'tos-app-file-area');
  sty(area, { flex: '1', overflowY: 'auto', padding: '14px', minHeight: '0' });
  area.tabIndex = 0;
  main.appendChild(area);
  body.append(sidebar, main);

  const status = h('div', 'tos-app-statusbar');
  sty(status, {
    display: 'flex', justifyContent: 'space-between', gap: '12px',
    padding: '7px 14px', flex: 'none', fontSize: '12.5px',
    color: 'var(--ink-2, #b9d2cc)',
    borderTop: '1px solid var(--border, rgba(159,216,201,.2))',
  });
  const statusLeft = h('span', 'tos-app-status-left');
  const statusRight = h('span', 'tos-app-status-right');
  status.append(statusLeft, statusRight);

  rootEl.append(toolbar, body, status);

  /* ----- navigation ----- */
  function navigate(id, { push = true } = {}) {
    const node = fsNode(ctx, id);
    if (!node || node.type !== 'folder') {
      notify(ctx, 'Files', 'That folder no longer exists.');
      id = fsRoot(ctx)?.id;
      if (!id) return;
    }
    if (push && id !== currentId) { backStack.push(currentId); fwdStack.length = 0; }
    currentId = id;
    selectedId = null;
    query = '';
    search.value = '';
    closeMenu();
    refresh();
  }

  function navigateTo(a = {}) {
    const target = a.folderId || a.id
      ? fsNode(ctx, a.folderId || a.id)
      : a.path ? resolvePath(ctx, fsRoot(ctx)?.id, a.path)
      : a.folder || a.name ? specialFolder(ctx, a.folder || a.name)
      : null;
    if (target && target.type === 'folder') navigate(target.id);
    else if (target && target.type === 'file') {
      const parent = fsParent(ctx, target.id);
      if (parent) { navigate(parent.id); selectedId = target.id; render(); }
    } else refresh();
  }

  function goBack() {
    if (!backStack.length) return;
    fwdStack.push(currentId);
    navigate(backStack.pop(), { push: false });
  }
  function goForward() {
    if (!fwdStack.length) return;
    backStack.push(currentId);
    navigate(fwdStack.pop(), { push: false });
  }
  function goUp() {
    const parent = fsParent(ctx, currentId);
    if (parent) navigate(parent.id);
  }

  async function goToPlace(name) {
    const folder = specialFolder(ctx, name);
    if (folder) { navigate(folder.id); return; }
    const create = await confirmDialog(rootEl, `${name} doesn't exist yet`,
      `Create a ${name} folder in Home?`, `Create ${name}`);
    if (!create) return;
    try {
      const node = unwrap(ctx.FS.createFolder(fsRoot(ctx).id, name), 'Could not create folder.');
      refresh();
      if (node) navigate(node.id);
    } catch (e) { notify(ctx, 'Files', e.message); }
  }

  /* ----- rendering ----- */
  function refresh() {
    if (!fsNode(ctx, currentId)) currentId = fsRoot(ctx)?.id ?? currentId;
    items = fsChildren(ctx, currentId);
    if (selectedId && !items.some((i) => i.id === selectedId)) selectedId = null;
    render();
  }

  function visibleItems() {
    if (!query) return items;
    const q = query.toLowerCase();
    return items.filter((i) => i.name.toLowerCase().includes(q));
  }

  function render() {
    // Breadcrumb
    crumbs.textContent = '';
    const chain = fsAncestors(ctx, currentId);
    chain.forEach((node, i) => {
      if (i > 0) {
        const sep = h('span', 'tos-app-crumb-sep', '›');
        sty(sep, { color: 'var(--ink-3, #7fa39b)', padding: '0 2px' });
        crumbs.appendChild(sep);
      }
      const isCurrent = i === chain.length - 1;
      const crumb = h('button', `tos-app-crumb${isCurrent ? ' tos-app-crumb-current' : ''}`, node.name);
      crumb.type = 'button';
      sty(crumb, {
        padding: '4px 8px', borderRadius: '8px', background: 'transparent',
        border: 'none', cursor: isCurrent ? 'default' : 'pointer',
        color: isCurrent ? 'var(--ink, #eef6f2)' : 'var(--ink-2, #b9d2cc)',
        font: 'inherit', fontSize: '13.5px',
        fontWeight: isCurrent ? '700' : '500',
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      });
      if (!isCurrent) crumb.addEventListener('click', () => navigate(node.id));
      crumbs.appendChild(crumb);
    });

    // Nav buttons + view toggle state
    const dim = (btn, off) => { btn.disabled = off; btn.style.opacity = off ? '.35' : '1'; };
    dim(backBtn, !backStack.length);
    dim(fwdBtn, !fwdStack.length);
    dim(upBtn, !fsParent(ctx, currentId));
    for (const [btn, v] of [[gridBtn, 'grid'], [listBtn, 'list']]) {
      const active = view === v;
      btn.classList.toggle('tos-app-view-active', active);
      btn.style.background = active
        ? 'color-mix(in srgb, var(--accent, #0e7c86) 30%, transparent)'
        : 'var(--surface-2, rgba(127,163,155,.14))';
    }

    // Sidebar active / missing places
    const currentPath = fsPathNames(ctx, currentId);
    for (const place of PLACES) {
      const btn = placeBtns.get(place.name);
      const folder = specialFolder(ctx, place.name);
      const active = folder && (folder.id === currentId
        || (place.name !== 'Home' && currentPath[1] === place.name));
      btn.classList.toggle('tos-app-place-active', !!active);
      btn.classList.toggle('tos-app-place-missing', !folder);
      btn.style.background = active
        ? 'color-mix(in srgb, var(--accent, #0e7c86) 26%, transparent)' : 'transparent';
      btn.style.opacity = folder ? '1' : '.55';
      btn.title = folder ? place.name : `${place.name} (not created yet)`;
    }

    // Items
    area.textContent = '';
    const visible = visibleItems();
    if (!visible.length) {
      area.appendChild(emptyState());
    } else if (view === 'grid') {
      const grid = h('div', 'tos-app-file-grid');
      sty(grid, {
        display: 'grid', gap: '8px',
        gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))',
        alignContent: 'start',
      });
      for (const item of visible) grid.appendChild(itemEl(item));
      area.appendChild(grid);
    } else {
      const list = h('div', 'tos-app-file-list');
      sty(list, { display: 'flex', flexDirection: 'column', gap: '2px' });
      for (const item of visible) list.appendChild(itemEl(item));
      area.appendChild(list);
    }

    // Status + storage
    const selected = items.find((i) => i.id === selectedId);
    statusLeft.textContent = query
      ? `${visible.length} of ${items.length} items`
      : `${items.length} item${items.length === 1 ? '' : 's'}`
        + (selected ? ` — “${selected.name}” selected` : '');
    const used = storageBytes(ctx);
    statusRight.textContent = `Storage used: ${formatBytes(used)}`;
    storageLabel.textContent = `Storage · ${formatBytes(used)}`;
    // localStorage budget is roughly 5 MB; show progress against that.
    storageFill.style.width = `${Math.min(100, (used / (5 * 1024 * 1024)) * 100).toFixed(1)}%`;
  }

  function emptyState() {
    const wrap = h('div', 'tos-app-empty');
    sty(wrap, {
      display: 'flex', flexDirection: 'column', alignItems: 'center',
      justifyContent: 'center', gap: '8px', height: '100%',
      minHeight: '220px', textAlign: 'center', padding: '24px',
      color: 'var(--ink-2, #b9d2cc)',
    });
    const ic = h('span', 'tos-app-empty-icon');
    ic.innerHTML = icon(query ? 'search' : 'waves', 40);
    sty(ic, { color: 'var(--seafoam, #9fd8c9)', opacity: '.8' });
    const title = h('div', 'tos-app-empty-title',
      query ? `No matches for “${query}”` : 'This folder is quiet');
    sty(title, { fontSize: '16px', fontWeight: '700', color: 'var(--ink, #eef6f2)' });
    const text = h('div', 'tos-app-empty-text',
      query ? 'Try a different search, or clear it to see everything here.'
            : 'Nothing here yet. Start a note or a new folder.');
    const actions = h('div', 'tos-app-empty-actions');
    sty(actions, { display: 'flex', gap: '8px', marginTop: '8px' });
    if (query) {
      actions.appendChild(makeBtn('Clear search', 'x', () => {
        query = ''; search.value = ''; render();
      }));
    } else {
      actions.append(
        makeBtn('New File', 'plus', () => createItem('file'), { primary: true }),
        makeBtn('New Folder', 'folder', () => createItem('folder')),
      );
    }
    wrap.append(ic, title, text, actions);
    return wrap;
  }

  function itemEl(item) {
    const isFolder = item.type === 'folder';
    const selected = item.id === selectedId;
    const el = h('button',
      `tos-app-file-item ${isFolder ? 'tos-app-file-folder' : 'tos-app-file-file'}`
      + (selected ? ' tos-app-file-selected' : ''));
    el.type = 'button';
    el.dataset.id = item.id;
    el.title = item.name;
    const ic = h('span', 'tos-app-file-icon');
    ic.innerHTML = icon(iconNameForNode(item), view === 'grid' ? 36 : 20);
    sty(ic, {
      display: 'inline-flex', flex: 'none',
      color: isFolder ? 'var(--sand-2, #d9c8a3)' : 'var(--seafoam, #9fd8c9)',
    });
    const name = h('span', 'tos-app-file-name', item.name);
    const childCount = isFolder ? fsChildren(ctx, item.id).length : 0;
    const metaText = isFolder
      ? `${childCount} item${childCount === 1 ? '' : 's'}`
      : `${formatBytes(new TextEncoder().encode(item.content || '').length)}`
        + (item.modifiedAt ? ` · ${formatDate(item.modifiedAt)}` : '');
    const meta = h('span', 'tos-app-file-meta', metaText);
    sty(meta, { fontSize: '11.5px', color: 'var(--ink-3, #7fa39b)' });

    if (view === 'grid') {
      sty(name, {
        fontSize: '13px', fontWeight: '550', lineHeight: '1.3',
        display: '-webkit-box', WebkitLineClamp: '2',
        WebkitBoxOrient: 'vertical', overflow: 'hidden',
        wordBreak: 'break-word', textAlign: 'center',
      });
      sty(el, {
        display: 'flex', flexDirection: 'column', alignItems: 'center',
        gap: '6px', padding: '14px 8px 10px', borderRadius: '14px',
        background: selected
          ? 'color-mix(in srgb, var(--accent, #0e7c86) 28%, transparent)' : 'transparent',
        border: `1px solid ${selected ? 'var(--border-strong, rgba(159,216,201,.4))' : 'transparent'}`,
        color: 'var(--ink, #eef6f2)', font: 'inherit', cursor: 'pointer',
      });
      el.append(ic, name, meta);
    } else {
      sty(name, {
        flex: '1', minWidth: '0', textAlign: 'left', fontSize: '13.5px',
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      });
      sty(meta, { flex: 'none', fontSize: '12px', color: 'var(--ink-3, #7fa39b)' });
      sty(el, {
        display: 'flex', alignItems: 'center', gap: '12px', width: '100%',
        padding: '8px 12px', borderRadius: '10px',
        background: selected
          ? 'color-mix(in srgb, var(--accent, #0e7c86) 28%, transparent)' : 'transparent',
        border: `1px solid ${selected ? 'var(--border-strong, rgba(159,216,201,.4))' : 'transparent'}`,
        color: 'var(--ink, #eef6f2)', font: 'inherit', cursor: 'pointer',
      });
      el.append(ic, name, meta);
    }

    el.addEventListener('click', () => { selectedId = item.id; render(); });
    el.addEventListener('dblclick', () => openItem(item));
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      selectedId = item.id;
      render();
      showMenu(e.clientX, e.clientY, item);
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); openItem(item); }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteItem(item); }
      if (e.key === 'F2') { e.preventDefault(); renameItem(item); }
    });
    return el;
  }

  /* ----- actions ----- */
  function openItem(item) {
    if (item.type === 'folder') { navigate(item.id); return; }
    const ext = extOf(item.name);
    const mime = String(item.mime || '');
    const args = { fileId: item.id, id: item.id, name: item.name };
    if (IMAGE_EXTS.has(ext) || mime.startsWith('image/')) {
      if (openAppSafe(ctx, 'photos', args)) return;
    } else if (AUDIO_EXTS.has(ext) || mime.startsWith('audio/')) {
      if (openAppSafe(ctx, 'music', args)) return;
    }
    if (isTextNode(item)) {
      if (!openAppSafe(ctx, 'editor', args)) {
        notify(ctx, 'Files', 'Text Editor could not be opened.');
      }
      return;
    }
    notify(ctx, 'Files', `No app here can open “${item.name}” yet.`);
  }

  function uniqueSuggestion(base, ext = '') {
    const names = new Set(items.map((i) => i.name.toLowerCase()));
    let candidate = base + ext;
    let n = 2;
    while (names.has(candidate.toLowerCase())) candidate = `${base} ${n++}${ext}`;
    return candidate;
  }

  async function createItem(kind) {
    const isFolder = kind === 'folder';
    const suggestion = isFolder
      ? uniqueSuggestion('Untitled Folder')
      : uniqueSuggestion('Untitled', '.txt');
    const name = await promptDialog(rootEl,
      isFolder ? 'New Folder' : 'New File', suggestion, 'Create');
    if (name == null) return;
    const trimmed = name.trim();
    if (!trimmed) { notify(ctx, 'Files', 'Give it a name first.'); return; }
    try {
      const node = isFolder
        ? unwrap(ctx.FS.createFolder(currentId, trimmed), 'Could not create folder.')
        : unwrap(ctx.FS.createFile(currentId, trimmed, ''), 'Could not create file.');
      refresh();
      if (node) {
        selectedId = node.id;
        render();
        if (node.name !== trimmed) {
          notify(ctx, 'Files', `Created as “${node.name}” — that name was taken.`);
        }
        if (!isFolder) openItem(node);
      }
    } catch (e) { notify(ctx, 'Files', e.message); }
  }

  async function renameItem(item) {
    if (item.id === fsRoot(ctx)?.id) {
      notify(ctx, 'Files', 'The Home folder keeps its name.');
      return;
    }
    const name = await promptDialog(rootEl, 'Rename', item.name, 'Rename');
    if (name == null) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed === item.name) return;
    try {
      const node = unwrap(ctx.FS.rename(item.id, trimmed), 'Could not rename.');
      refresh();
      if (node && node.name !== trimmed) {
        notify(ctx, 'Files', `Renamed to “${node.name}” — that name was taken.`);
      }
    } catch (e) { notify(ctx, 'Files', e.message); }
  }

  async function deleteItem(item) {
    if (item.id === fsRoot(ctx)?.id) {
      notify(ctx, 'Files', 'The Home folder cannot be deleted.');
      return;
    }
    const extra = item.type === 'folder'
      ? (() => {
          const n = countDescendants(ctx, item);
          return n ? ` It contains ${n} item${n === 1 ? '' : 's'}, which will also be deleted.` : '';
        })()
      : '';
    const ok = await confirmDialog(rootEl, `Delete “${item.name}”?`,
      `This cannot be undone.${extra}`, 'Delete');
    if (!ok) return;
    try {
      unwrap(ctx.FS.remove(item.id), 'Could not delete.');
      if (selectedId === item.id) selectedId = null;
      refresh();
      notify(ctx, 'Files', `Deleted “${item.name}”.`);
    } catch (e) { notify(ctx, 'Files', e.message); }
  }

  function setView(next) {
    view = next;
    try { localStorage.setItem(`tidalOS.files.view.${username(ctx)}`, view); } catch { /* noop */ }
    render();
  }

  /* ----- context menu ----- */
  function closeMenu() {
    if (menuEl) { menuEl.remove(); menuEl = null; }
    document.removeEventListener('pointerdown', onDocPointer, true);
  }
  function onDocPointer(e) {
    if (!menuEl || !menuEl.isConnected) { closeMenu(); return; }
    if (!menuEl.contains(e.target)) closeMenu();
  }
  function showMenu(x, y, item) {
    closeMenu();
    menuEl = h('div', 'tos-app-context-menu');
    sty(menuEl, {
      position: 'fixed', zIndex: '900', minWidth: '190px', padding: '6px',
      borderRadius: '12px', background: 'var(--panel-solid, #0d3a42)',
      border: '1px solid var(--border-strong, rgba(159,216,201,.38))',
      boxShadow: 'var(--shadow-sm, 0 8px 28px rgba(0,0,0,.35))',
      color: 'var(--ink, #eef6f2)',
    });
    const addItem = (label, iconName, fn, danger = false) => {
      const b = h('button', `tos-app-context-item${danger ? ' tos-app-context-danger' : ''}`);
      b.type = 'button';
      const ic = h('span', 'tos-app-context-icon');
      ic.innerHTML = icon(iconName, 15);
      sty(ic, { display: 'inline-flex', flex: 'none' });
      b.append(ic, h('span', '', label));
      sty(b, {
        display: 'flex', alignItems: 'center', gap: '9px', width: '100%',
        padding: '8px 10px', borderRadius: '8px', background: 'transparent',
        border: 'none', textAlign: 'left', font: 'inherit', fontSize: '13.5px',
        color: danger ? 'var(--danger, #e0655a)' : 'var(--ink, #eef6f2)',
        cursor: 'pointer',
      });
      hoverable(b, 'var(--surface-2, rgba(127,163,155,.16))');
      b.addEventListener('click', () => { closeMenu(); fn(); });
      menuEl.appendChild(b);
    };
    const addSep = () => {
      const sep = h('div', 'tos-app-context-sep');
      sty(sep, { height: '1px', margin: '5px 6px', background: 'var(--border, rgba(159,216,201,.2))' });
      menuEl.appendChild(sep);
    };
    if (item) {
      addItem('Open', item.type === 'folder' ? 'folder' : 'arrow-right', () => openItem(item));
      addItem('Rename', 'edit', () => renameItem(item));
      addItem('Delete', 'trash', () => deleteItem(item), true);
      addSep();
    }
    addItem('New Folder', 'folder', () => createItem('folder'));
    addItem('New File', 'plus', () => createItem('file'));
    addSep();
    addItem('Refresh', 'refresh', () => refresh());
    document.body.appendChild(menuEl);
    const rect = menuEl.getBoundingClientRect();
    menuEl.style.left = `${Math.max(8, Math.min(x, window.innerWidth - rect.width - 8))}px`;
    menuEl.style.top = `${Math.max(8, Math.min(y, window.innerHeight - rect.height - 8))}px`;
    document.addEventListener('pointerdown', onDocPointer, true);
  }

  area.addEventListener('contextmenu', (e) => {
    if (e.target === area || e.target.classList.contains('tos-app-file-grid')
      || e.target.classList.contains('tos-app-file-list')
      || e.target.classList.contains('tos-app-empty')) {
      e.preventDefault();
      showMenu(e.clientX, e.clientY, null);
    }
  });
  area.addEventListener('click', (e) => {
    if (e.target === area) { selectedId = null; render(); }
  });
  rootEl.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenu();
  });
  search.addEventListener('input', () => { query = search.value.trim(); render(); });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { query = ''; search.value = ''; render(); }
  });

  /* ----- live updates + cleanup ----- */
  try {
    unsubFs = ctx.FS.onChange?.(() => {
      if (mountedOnce && !rootEl.isConnected) { cleanup(); return; }
      refresh();
    }) || null;
  } catch { unsubFs = null; }
  requestAnimationFrame(() => { mountedOnce = rootEl.isConnected; });

  function cleanup() {
    closeMenu();
    if (unsubFs) { try { unsubFs(); } catch { /* noop */ } unsubFs = null; }
    if (liveFiles && liveFiles.contentEl === rootEl) liveFiles = null;
  }

  liveFiles = { contentEl: rootEl, navigateTo };
  navigateTo(args);
  refresh();

  return descriptor('files', 'Files', 'folder', 'System', true, rootEl, 880, 560, cleanup);
}

/* ------------------------------------------------------------------ */
/* Text Editor                                                         */
/* ------------------------------------------------------------------ */

export function createEditorApp(ctx = {}, args = {}) {
  const rootEl = h('div', 'tos-app tos-app-editor');
  sty(rootEl, {
    position: 'relative', display: 'flex', flexDirection: 'column',
    height: '100%', minHeight: '0', color: 'var(--ink, #eef6f2)',
    fontFamily: 'var(--font, system-ui, sans-serif)', fontSize: '14px',
  });

  if (!ctx.FS || !fsRoot(ctx)) {
    rootEl.appendChild(fsMissingEl('Text Editor'));
    return descriptor('editor', 'Text Editor', 'text', 'Create', false, rootEl, 760, 540, () => {});
  }

  let fileId = null;
  let fileName = 'Untitled.txt';
  let dirty = false;
  let wrap = false;
  let mountedOnce = false;
  let unsubFs = null;

  const toolbar = h('div', 'tos-app-toolbar');
  sty(toolbar, {
    display: 'flex', alignItems: 'center', gap: '6px', padding: '10px 12px',
    borderBottom: '1px solid var(--border, rgba(159,216,201,.2))',
    flex: 'none', flexWrap: 'wrap',
  });
  const nameEl = h('span', 'tos-app-editor-name');
  sty(nameEl, {
    fontWeight: '700', fontSize: '13.5px', marginLeft: '6px',
    overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    maxWidth: '260px',
  });
  const dirtyEl = h('span', 'tos-app-editor-dirty', '●');
  sty(dirtyEl, { color: 'var(--warn, #e0a458)', fontSize: '10px', visibility: 'hidden' });
  dirtyEl.title = 'Unsaved changes';
  const spacer = h('span', 'tos-app-toolbar-spacer');
  sty(spacer, { flex: '1' });
  const wrapBtn = makeBtn('Wrap', 'list', () => setWrap(!wrap), { title: 'Toggle word wrap' });
  toolbar.append(
    makeBtn('New', 'plus', () => newDoc()),
    makeBtn('Open', 'folder', () => openAppSafe(ctx, 'files', {}), { title: 'Browse files' }),
    makeBtn('Save', 'save', () => save(), { primary: true, title: 'Save (Ctrl+S)' }),
    makeBtn('Save As', 'edit', () => saveAs(), { title: 'Save a copy (Ctrl+Shift+S)' }),
    nameEl, dirtyEl, spacer, wrapBtn,
  );

  const body = h('div', 'tos-app-editor-body');
  sty(body, { display: 'flex', flex: '1', minHeight: '0', alignItems: 'stretch' });
  const gutter = h('div', 'tos-app-editor-gutter');
  sty(gutter, {
    flex: 'none', minWidth: '44px', padding: '14px 10px 14px 0',
    textAlign: 'right', overflow: 'hidden', userSelect: 'none',
    fontFamily: 'var(--mono, ui-monospace, monospace)', fontSize: '13.5px',
    lineHeight: '1.6', color: 'var(--ink-3, #7fa39b)',
    borderRight: '1px solid var(--border, rgba(159,216,201,.16))',
    whiteSpace: 'pre',
  });
  const textarea = h('textarea', 'tos-app-editor-textarea');
  textarea.spellcheck = false;
  textarea.wrap = 'off';
  textarea.placeholder = 'Start writing…';
  textarea.setAttribute('aria-label', 'Document text');
  sty(textarea, {
    flex: '1', minWidth: '0', resize: 'none', border: 'none', outline: 'none',
    padding: '14px 16px', background: 'transparent',
    color: 'var(--ink, #eef6f2)',
    fontFamily: 'var(--mono, ui-monospace, monospace)', fontSize: '13.5px',
    lineHeight: '1.6', whiteSpace: 'pre', overflow: 'auto',
  });
  body.append(gutter, textarea);

  const status = h('div', 'tos-app-statusbar');
  sty(status, {
    display: 'flex', justifyContent: 'space-between', gap: '12px',
    padding: '7px 14px', flex: 'none', fontSize: '12.5px',
    color: 'var(--ink-2, #b9d2cc)',
    borderTop: '1px solid var(--border, rgba(159,216,201,.2))',
  });
  const statusLeft = h('span', 'tos-app-status-left');
  const statusRight = h('span', 'tos-app-status-right');
  status.append(statusLeft, statusRight);
  rootEl.append(toolbar, body, status);

  const made = descriptor('editor', 'Text Editor', 'text', 'Create', false,
    rootEl, 760, 540, onClose);

  function title() { return `${fileName}${dirty ? ' •' : ''}`; }

  function syncTitle() {
    nameEl.textContent = fileName;
    nameEl.title = fileId ? fsPathNames(ctx, fileId).join(' / ') : fileName;
    dirtyEl.style.visibility = dirty ? 'visible' : 'hidden';
    made.title = title();
    if (!setWindowTitle(ctx, rootEl, title())) {
      requestAnimationFrame(() => setWindowTitle(ctx, rootEl, title()));
    }
  }

  function syncStats() {
    const text = textarea.value;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    const lines = text.split('\n').length;
    const upto = text.slice(0, textarea.selectionStart || 0);
    const line = upto.split('\n').length;
    const col = upto.length - upto.lastIndexOf('\n');
    statusLeft.textContent =
      `${words} word${words === 1 ? '' : 's'} · ${text.length} characters · ${lines} line${lines === 1 ? '' : 's'}`;
    statusRight.textContent = `Ln ${line}, Col ${col}`;
    gutter.textContent = Array.from({ length: lines }, (_, i) => i + 1).join('\n');
    gutter.scrollTop = textarea.scrollTop;
  }

  function setDirty(next) {
    dirty = next;
    syncTitle();
  }

  function loadNode(node) {
    fileId = node.id;
    fileName = node.name;
    let content = null;
    try { content = ctx.FS.readFile?.(node.id); } catch { content = null; }
    textarea.value = content ?? node.content ?? '';
    setDirty(false);
    syncStats();
  }

  function loadArgs() {
    const id = args.fileId || args.id;
    if (id) {
      const node = fsNode(ctx, id);
      if (node && node.type === 'file') { loadNode(node); return; }
      notify(ctx, 'Text Editor', 'That file could not be found.');
    } else if (args.path) {
      const node = resolvePath(ctx, fsRoot(ctx).id, args.path);
      if (node && node.type === 'file') { loadNode(node); return; }
      notify(ctx, 'Text Editor', `No file at “${args.path}”.`);
    }
    if (args.name) fileName = String(args.name);
    if (typeof args.content === 'string') textarea.value = args.content;
    setDirty(typeof args.content === 'string' && args.content.length > 0);
    syncStats();
  }

  async function newDoc() {
    if (dirty) {
      const ok = await confirmDialog(rootEl, 'Discard unsaved changes?',
        `“${fileName}” has changes that have not been saved.`, 'Discard');
      if (!ok) return;
    }
    fileId = null;
    fileName = 'Untitled.txt';
    textarea.value = '';
    setDirty(false);
    syncStats();
    statusRight.textContent = 'New document';
    textarea.focus();
  }

  function save() {
    if (!fileId) { saveAs(); return; }
    try {
      unwrap(ctx.FS.writeFile(fileId, textarea.value), 'Could not save.');
      setDirty(false);
      statusRight.textContent =
        `Saved ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    } catch (e) {
      notify(ctx, 'Text Editor', e.message);
    }
  }

  async function saveAs() {
    const name = await promptDialog(rootEl, 'Save As', fileName, 'Save');
    if (name == null) return;
    let trimmed = name.trim();
    if (!trimmed) { notify(ctx, 'Text Editor', 'Give the file a name first.'); return; }
    if (!extOf(trimmed)) trimmed += '.txt';
    const docs = specialFolder(ctx, 'Documents') || fsRoot(ctx);
    const existing = findChild(ctx, docs.id, trimmed);
    try {
      if (existing && existing.id !== fileId) {
        if (existing.type === 'folder') {
          notify(ctx, 'Text Editor', `“${trimmed}” is a folder in Documents.`);
          return;
        }
        const ok = await confirmDialog(rootEl, `Replace “${trimmed}”?`,
          'A file with that name already exists in Documents.', 'Replace');
        if (!ok) return;
        unwrap(ctx.FS.writeFile(existing.id, textarea.value), 'Could not save.');
        fileId = existing.id;
        fileName = existing.name;
      } else if (existing && existing.id === fileId) {
        unwrap(ctx.FS.writeFile(fileId, textarea.value), 'Could not save.');
        fileName = existing.name;
      } else {
        const node = unwrap(
          ctx.FS.createFile(docs.id, trimmed, textarea.value), 'Could not save.');
        if (node) { fileId = node.id; fileName = node.name; }
      }
      setDirty(false);
      syncStats();
      notify(ctx, 'Text Editor', `Saved “${fileName}” in Documents.`);
    } catch (e) { notify(ctx, 'Text Editor', e.message); }
  }

  function setWrap(next) {
    wrap = next;
    textarea.wrap = wrap ? 'soft' : 'off';
    textarea.style.whiteSpace = wrap ? 'pre-wrap' : 'pre';
    textarea.classList.toggle('tos-app-editor-wrap', wrap);
    gutter.style.display = wrap ? 'none' : '';
    wrapBtn.style.background = wrap
      ? 'color-mix(in srgb, var(--accent, #0e7c86) 30%, transparent)'
      : 'var(--surface-2, rgba(127,163,155,.14))';
  }

  textarea.addEventListener('input', () => { setDirty(true); syncStats(); });
  textarea.addEventListener('scroll', () => { gutter.scrollTop = textarea.scrollTop; });
  textarea.addEventListener('keyup', syncStats);
  textarea.addEventListener('click', syncStats);
  textarea.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (e.shiftKey) saveAs(); else save();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const { selectionStart: start, selectionEnd: end, value } = textarea;
      if (e.shiftKey) {
        const lineStart = value.lastIndexOf('\n', start - 1) + 1;
        const removable = value.slice(lineStart, lineStart + 2) === '  ' ? 2
          : value[lineStart] === '\t' ? 1 : 0;
        if (removable) {
          textarea.value = value.slice(0, lineStart) + value.slice(lineStart + removable);
          textarea.selectionStart = textarea.selectionEnd = Math.max(lineStart, start - removable);
        }
      } else {
        textarea.value = `${value.slice(0, start)}  ${value.slice(end)}`;
        textarea.selectionStart = textarea.selectionEnd = start + 2;
      }
      setDirty(true);
      syncStats();
    }
  });

  // Reload if the file changes elsewhere and we have no local edits.
  try {
    unsubFs = ctx.FS.onChange?.((event) => {
      if (mountedOnce && !rootEl.isConnected) { cleanup(); return; }
      if (fileId && !dirty && event?.nodeId === fileId) {
        const node = fsNode(ctx, fileId);
        if (node) loadNode(node);
      }
    }) || null;
  } catch { unsubFs = null; }
  requestAnimationFrame(() => { mountedOnce = rootEl.isConnected; });

  function cleanup() {
    if (unsubFs) { try { unsubFs(); } catch { /* noop */ } unsubFs = null; }
  }
  function onClose() {
    if (dirty) {
      // Pre-close veto (see header note): only prompt if a WM actually
      // calls this before removing the window.
      const ok = window.confirm(`Discard unsaved changes to “${fileName}”?`);
      if (!ok) return false;
    }
    cleanup();
    return true;
  }

  loadArgs();
  syncTitle();
  focusSoon(textarea);

  return made;
}

/* ------------------------------------------------------------------ */
/* Terminal                                                            */
/* ------------------------------------------------------------------ */

let liveTerminal = null; // { contentEl, cdTo(args) } singleton instance

export function createTerminalApp(ctx = {}, args = {}) {
  if (liveTerminal && liveTerminal.contentEl.isConnected) {
    liveTerminal.cdTo(args);
    return descriptor('terminal', 'Terminal', 'terminal', 'System', true,
      h('div', 'tos-app tos-app-terminal'), 720, 460, () => {});
  }

  const rootEl = h('div', 'tos-app tos-app-terminal');
  sty(rootEl, {
    position: 'relative', display: 'flex', flexDirection: 'column',
    height: '100%', minHeight: '0',
    background: '#07272e', color: '#e8dcc3',
    fontFamily: 'var(--mono, ui-monospace, monospace)', fontSize: '13.5px',
    lineHeight: '1.55',
  });

  if (!ctx.FS || !fsRoot(ctx)) {
    const missing = fsMissingEl('Terminal');
    rootEl.appendChild(missing);
    return descriptor('terminal', 'Terminal', 'terminal', 'System', true, rootEl, 720, 460, () => {});
  }

  const user = username(ctx);
  let cwdId = fsRoot(ctx).id;
  const history = [];
  let histIdx = -1;
  let draft = '';
  try {
    const saved = JSON.parse(localStorage.getItem(`tidalOS.terminal.history.${user}`) || '[]');
    if (Array.isArray(saved)) history.push(...saved.filter((s) => typeof s === 'string').slice(-100));
  } catch { /* private mode */ }

  const output = h('div', 'tos-app-terminal-output');
  sty(output, {
    flex: '1', overflowY: 'auto', padding: '14px 16px 4px',
    whiteSpace: 'pre-wrap', wordBreak: 'break-word', minHeight: '0',
  });
  const inputRow = h('div', 'tos-app-terminal-input-row');
  sty(inputRow, {
    display: 'flex', alignItems: 'baseline', gap: '8px',
    padding: '4px 16px 14px', flex: 'none',
  });
  const promptEl = h('span', 'tos-app-terminal-prompt');
  sty(promptEl, { color: '#7fd1c0', fontWeight: '700', whiteSpace: 'nowrap' });
  const input = h('input', 'tos-app-terminal-input');
  input.type = 'text';
  input.autocomplete = 'off';
  input.autocapitalize = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-label', 'Terminal command');
  sty(input, {
    flex: '1', minWidth: '0', background: 'transparent', border: 'none',
    outline: 'none', color: '#f4ecd8', font: 'inherit', padding: '0',
    caretColor: '#7fd1c0',
  });
  inputRow.append(promptEl, input);
  rootEl.append(output, inputRow);
  rootEl.addEventListener('click', () => {
    if (!window.getSelection()?.toString()) input.focus();
  });

  function displayPath(id = cwdId) {
    const names = fsPathNames(ctx, id);
    if (names[0] === 'Home') names[0] = '~';
    return names.join('/');
  }
  function syncPrompt() {
    promptEl.textContent = `${user}@tidalos:${displayPath()}$`;
  }

  function print(text = '', className = '') {
    for (const line of String(text).split('\n')) {
      const el = h('div', `tos-app-terminal-line${className ? ` ${className}` : ''}`, line || ' ');
      if (className === 'tos-app-terminal-error') el.style.color = '#e89a8a';
      if (className === 'tos-app-terminal-muted') el.style.color = '#8fb5ab';
      if (className === 'tos-app-terminal-accent') el.style.color = '#9fd8c9';
      output.appendChild(el);
    }
    output.scrollTop = output.scrollHeight;
  }

  function printEcho(command) {
    const el = h('div', 'tos-app-terminal-line');
    const p = h('span', 'tos-app-terminal-prompt', `${user}@tidalos:${displayPath()}$ `);
    sty(p, { color: '#7fd1c0', fontWeight: '700' });
    el.append(p, h('span', '', command));
    output.appendChild(el);
    output.scrollTop = output.scrollHeight;
  }

  function printListing(nodes, long) {
    if (!nodes.length) return;
    if (long) {
      for (const node of nodes) {
        const size = node.type === 'folder'
          ? `${fsChildren(ctx, node.id).length} items`
          : formatBytes(new TextEncoder().encode(node.content || '').length);
        print(`${node.type === 'folder' ? 'd' : '-'}  ${size.padStart(9)}  `
          + `${formatDate(node.modifiedAt).padEnd(12)}  ${node.name}${node.type === 'folder' ? '/' : ''}`);
      }
      return;
    }
    const el = h('div', 'tos-app-terminal-line');
    nodes.forEach((node, i) => {
      const span = h('span',
        node.type === 'folder' ? 'tos-app-terminal-folder' : '',
        node.name + (node.type === 'folder' ? '/' : ''));
      if (node.type === 'folder') sty(span, { color: '#9fd8c9', fontWeight: '700' });
      el.appendChild(span);
      if (i < nodes.length - 1) el.appendChild(h('span', '', '   '));
    });
    output.appendChild(el);
    output.scrollTop = output.scrollHeight;
  }

  function tokenize(raw) {
    const tokens = [];
    const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
    let m;
    while ((m = re.exec(raw)) !== null) tokens.push(m[1] ?? m[2] ?? m[3]);
    return tokens;
  }

  function ensureCwd() {
    if (!fsNode(ctx, cwdId)) {
      cwdId = fsRoot(ctx)?.id ?? cwdId;
      syncPrompt();
    }
  }

  const APP_ALIASES = {
    files: 'files', file: 'files', finder: 'files',
    editor: 'editor', text: 'editor', notes: 'editor', notepad: 'editor',
    terminal: 'terminal', shell: 'terminal',
    browser: 'browser', web: 'browser',
    paint: 'paint', draw: 'paint',
    photos: 'photos', photo: 'photos', images: 'photos',
    music: 'music', calculator: 'calculator', calc: 'calculator',
    clock: 'clock', settings: 'settings',
  };

  const commands = {
    help() {
      print([
        'TidalOS shell — commands:',
        '  help                 this list',
        '  ls [-l] [folder]     list a folder',
        '  cd [folder]          change folder (cd .. goes up, cd alone = Home)',
        '  pwd                  print the current folder',
        '  cat <file>           print a file',
        '  echo <text>          print text  (echo text > file.txt writes it)',
        '  mkdir <name>         create a folder',
        '  touch <name>         create an empty file',
        '  rm [-r] <name>       delete a file (or folder, with -r)',
        '  open <app|file>      open an app or file',
        '  whoami · date · uname [-a] · history · clear · neofetch · exit',
        'Paths work like Documents/Notes, ~/Music, .. and quoted "My Folder".',
        'Tab completes, ↑/↓ walk history, Ctrl+L clears.',
      ].join('\n'));
    },
    ls(argv) {
      const long = argv.some((a) => a === '-l' || a === '-la' || a === '-al');
      const target = argv.find((a) => !a.startsWith('-'));
      const node = target ? resolvePath(ctx, cwdId, target) : fsNode(ctx, cwdId);
      if (!node) { print(`ls: no such folder: ${target}`, 'tos-app-terminal-error'); return; }
      if (node.type !== 'folder') { print(node.name); return; }
      printListing(fsChildren(ctx, node.id), long);
    },
    cd(argv) {
      const target = argv.join(' ');
      if (!target || target === '~') {
        cwdId = fsRoot(ctx).id;
      } else {
        const node = resolvePath(ctx, cwdId, target);
        if (!node) { print(`cd: no such folder: ${target}`, 'tos-app-terminal-error'); return; }
        if (node.type !== 'folder') { print(`cd: not a folder: ${target}`, 'tos-app-terminal-error'); return; }
        cwdId = node.id;
      }
      syncPrompt();
    },
    pwd() {
      print(`/${fsPathNames(ctx, cwdId).join('/')}`);
    },
    cat(argv) {
      const target = argv.join(' ');
      if (!target) { print('cat: name a file', 'tos-app-terminal-error'); return; }
      const node = resolvePath(ctx, cwdId, target);
      if (!node) { print(`cat: no such file: ${target}`, 'tos-app-terminal-error'); return; }
      if (node.type === 'folder') { print(`cat: ${target} is a folder`, 'tos-app-terminal-error'); return; }
      if (!isTextNode(node)) { print(`cat: ${node.name} is not a text file`, 'tos-app-terminal-error'); return; }
      let content = null;
      try { content = ctx.FS.readFile?.(node.id); } catch { content = null; }
      print(content ?? node.content ?? '');
    },
    echo(argv, raw) {
      const redirect = /^(.*?)\s*(>>|>)\s*("[^"]+"|'[^']+'|\S+)\s*$/.exec(raw);
      if (!redirect) { print(argv.join(' ')); return; }
      const text = tokenize(redirect[1]).join(' ');
      const target = redirect[3].replace(/^["']|["']$/g, '');
      const [parent, name] = resolveParentAndName(ctx, cwdId, target);
      if (!parent || parent.type !== 'folder' || !name) {
        print(`echo: cannot write to ${target}`, 'tos-app-terminal-error');
        return;
      }
      try {
        const existing = findChild(ctx, parent.id, name);
        if (existing && existing.type === 'folder') {
          print(`echo: ${target} is a folder`, 'tos-app-terminal-error');
          return;
        }
        if (existing) {
          const prior = redirect[2] === '>>'
            ? `${ctx.FS.readFile?.(existing.id) ?? existing.content ?? ''}${text}\n`
            : `${text}\n`;
          unwrap(ctx.FS.writeFile(existing.id, prior), 'Could not write file.');
        } else {
          unwrap(ctx.FS.createFile(parent.id, name, `${text}\n`), 'Could not create file.');
        }
      } catch (e) { print(`echo: ${e.message}`, 'tos-app-terminal-error'); }
    },
    mkdir(argv) { createFromShell('folder', argv.join(' ')); },
    touch(argv) { createFromShell('file', argv.join(' ')); },
    rm(argv) {
      const recursive = argv.some((a) => a === '-r' || a === '-rf' || a === '-fr');
      const target = argv.filter((a) => !a.startsWith('-')).join(' ');
      if (!target) { print('rm: name something to delete', 'tos-app-terminal-error'); return; }
      const node = resolvePath(ctx, cwdId, target);
      if (!node) { print(`rm: no such file or folder: ${target}`, 'tos-app-terminal-error'); return; }
      if (node.id === fsRoot(ctx)?.id) {
        print('rm: Home stays. Nice try.', 'tos-app-terminal-error');
        return;
      }
      // Refuse to delete the folder we're standing in (or an ancestor).
      if (fsAncestors(ctx, cwdId).some((a) => a.id === node.id)) {
        print(`rm: cannot delete ${target} — you are inside it`, 'tos-app-terminal-error');
        return;
      }
      if (node.type === 'folder' && !recursive) {
        print(`rm: ${target} is a folder (use rm -r)`, 'tos-app-terminal-error');
        return;
      }
      try {
        unwrap(ctx.FS.remove(node.id), 'Could not delete.');
        print(`deleted ${node.name}`, 'tos-app-terminal-muted');
      } catch (e) { print(`rm: ${e.message}`, 'tos-app-terminal-error'); }
    },
    whoami() { print(user); },
    date() {
      print(new Date().toLocaleString([], {
        weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
        hour: 'numeric', minute: '2-digit', second: '2-digit',
      }));
    },
    clear() { output.textContent = ''; },
    uname(argv) {
      print(argv.includes('-a')
        ? 'TidalOS 1.0 tidal-kernel 1.0.0 browser'
        : 'TidalOS');
    },
    history() {
      if (!history.length) { print('(no history yet)', 'tos-app-terminal-muted'); return; }
      history.forEach((cmd, i) => print(`${String(i + 1).padStart(4)}  ${cmd}`));
    },
    open(argv) {
      const target = argv.join(' ');
      if (!target) {
        print(`open: name an app (${Object.keys(APP_ALIASES).filter((k, i, a) => a.indexOf(k) === i).join(', ')}) or a file`,
          'tos-app-terminal-error');
        return;
      }
      const appId = APP_ALIASES[target.toLowerCase()];
      if (appId) {
        print(`Opening ${appId}…`, 'tos-app-terminal-muted');
        if (!openAppSafe(ctx, appId, {})) {
          print(`open: ${appId} could not be opened`, 'tos-app-terminal-error');
        }
        return;
      }
      const node = resolvePath(ctx, cwdId, target);
      if (node && node.type === 'folder') {
        print(`Opening ${node.name} in Files…`, 'tos-app-terminal-muted');
        openAppSafe(ctx, 'files', { folderId: node.id });
        return;
      }
      if (node && node.type === 'file') {
        const ext = extOf(node.name);
        const dest = IMAGE_EXTS.has(ext) ? 'photos'
          : AUDIO_EXTS.has(ext) ? 'music' : 'editor';
        print(`Opening ${node.name}…`, 'tos-app-terminal-muted');
        if (!openAppSafe(ctx, dest, { fileId: node.id, id: node.id, name: node.name })) {
          print(`open: no app could open ${node.name}`, 'tos-app-terminal-error');
        }
        return;
      }
      print(`open: don't know “${target}” — try an app name or a file path`,
        'tos-app-terminal-error');
    },
    neofetch() {
      const upSec = Math.floor((performance?.now?.() || 0) / 1000);
      const uptime = upSec < 60 ? `${upSec}s`
        : `${Math.floor(upSec / 60)}m ${upSec % 60}s`;
      let theme = 'dark';
      try { theme = ctx.Settings?.get?.('theme', 'dark') || 'dark'; } catch { /* noop */ }
      const rows = [
        ['OS', 'TidalOS 1.0 (browser)'],
        ['Shell', 'tidal-sh'],
        ['Desktop', 'Tidal Desktop'],
        ['Theme', theme],
        ['Files', `${countDescendants(ctx, fsRoot(ctx))} items · ${formatBytes(storageBytes(ctx))} stored`],
        ['Uptime', uptime],
        ['Resolution', `${window.innerWidth}×${window.innerHeight}`],
      ];
      const art = [
        '   ~  ~   ~  ~',
        ' ~   ~~~    ~~~',
        '   ~~~  ~ ~~~  ~',
        ' ~  ~~~    ~~~',
        '   ~  ~   ~  ~',
      ];
      print(`${user}@tidalos`, 'tos-app-terminal-accent');
      print('-'.repeat(`${user}@tidalos`.length), 'tos-app-terminal-muted');
      rows.forEach(([label, value], i) => {
        const el = h('div', 'tos-app-terminal-line');
        const artSpan = h('span', 'tos-app-terminal-accent', (art[i] || '').padEnd(18));
        artSpan.style.color = '#5fb3a5';
        const labelSpan = h('span', '', `${label}: `);
        sty(labelSpan, { color: '#7fd1c0', fontWeight: '700' });
        el.append(artSpan, labelSpan, h('span', '', value));
        output.appendChild(el);
      });
      output.scrollTop = output.scrollHeight;
    },
    exit() {
      try {
        const winId = rootEl.closest?.('.tos-win')?.dataset?.windowId;
        if (winId && ctx.wm?.close) { ctx.wm.close(winId); return; }
      } catch { /* fall through */ }
      print('Use the window close button to leave the terminal.', 'tos-app-terminal-muted');
    },
    sudo() { print('Nice try — you already own this machine.', 'tos-app-terminal-muted'); },
  };

  function createFromShell(kind, target) {
    const cmd = kind === 'folder' ? 'mkdir' : 'touch';
    if (!target) { print(`${cmd}: name it`, 'tos-app-terminal-error'); return; }
    const [parent, name] = resolveParentAndName(ctx, cwdId, target);
    if (!parent || parent.type !== 'folder' || !name) {
      print(`${cmd}: cannot create ${target}`, 'tos-app-terminal-error');
      return;
    }
    if (findChild(ctx, parent.id, name)) {
      print(`${cmd}: ${target} already exists`, 'tos-app-terminal-error');
      return;
    }
    try {
      if (kind === 'folder') unwrap(ctx.FS.createFolder(parent.id, name), 'Could not create folder.');
      else unwrap(ctx.FS.createFile(parent.id, name, ''), 'Could not create file.');
    } catch (e) { print(`${cmd}: ${e.message}`, 'tos-app-terminal-error'); }
  }

  function run(rawLine) {
    const line = rawLine.trim();
    printEcho(rawLine);
    if (!line) return;
    history.push(line);
    if (history.length > 100) history.splice(0, history.length - 100);
    try {
      localStorage.setItem(`tidalOS.terminal.history.${user}`, JSON.stringify(history));
    } catch { /* noop */ }
    histIdx = -1;
    draft = '';
    ensureCwd();
    const tokens = tokenize(line);
    const [cmd, ...argv] = tokens;
    const rest = line.slice(cmd.length).trim();
    const fn = commands[cmd.toLowerCase()];
    if (!fn) {
      print(`${cmd}: command not found — type 'help'`, 'tos-app-terminal-error');
      return;
    }
    try { fn(argv, rest); } catch (e) {
      print(`${cmd}: ${e.message || e}`, 'tos-app-terminal-error');
    }
    ensureCwd();
    syncPrompt();
  }

  function complete() {
    const value = input.value;
    const parts = value.split(/\s+/);
    const last = parts[parts.length - 1] || '';
    let candidates = [];
    if (parts.length <= 1) {
      candidates = Object.keys(commands).filter((c) => c.startsWith(last.toLowerCase()));
    } else {
      const slash = last.lastIndexOf('/');
      const dirPart = slash === -1 ? '' : last.slice(0, slash + 1);
      const frag = slash === -1 ? last : last.slice(slash + 1);
      const dir = dirPart ? resolvePath(ctx, cwdId, dirPart.replace(/\/$/, '') || '/')
        : fsNode(ctx, cwdId);
      if (dir && dir.type === 'folder') {
        candidates = fsChildren(ctx, dir.id)
          .filter((c) => c.name.toLowerCase().startsWith(frag.toLowerCase()))
          .map((c) => dirPart + c.name + (c.type === 'folder' ? '/' : ''));
      }
    }
    if (candidates.length === 1) {
      parts[parts.length - 1] = candidates[0].includes(' ')
        ? `"${candidates[0]}"` : candidates[0];
      input.value = parts.join(' ') + (candidates[0].endsWith('/') ? '' : ' ');
    } else if (candidates.length > 1) {
      printEcho(value);
      print(candidates.join('   '), 'tos-app-terminal-muted');
    }
  }

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const value = input.value;
      input.value = '';
      run(value);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!history.length) return;
      if (histIdx === -1) { draft = input.value; histIdx = history.length - 1; }
      else histIdx = Math.max(0, histIdx - 1);
      input.value = history[histIdx];
      requestAnimationFrame(() => input.setSelectionRange(input.value.length, input.value.length));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx === -1) return;
      histIdx += 1;
      if (histIdx >= history.length) { histIdx = -1; input.value = draft; }
      else input.value = history[histIdx];
    } else if (e.key === 'Tab') {
      e.preventDefault();
      complete();
    } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      output.textContent = '';
    } else if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      printEcho(`${input.value}^C`);
      input.value = '';
      histIdx = -1;
    }
  });

  function cdTo(a = {}) {
    const target = a.cwdId || a.folderId || a.id
      ? fsNode(ctx, a.cwdId || a.folderId || a.id)
      : a.path ? resolvePath(ctx, fsRoot(ctx)?.id, a.path)
      : null;
    if (target && target.type === 'folder') {
      cwdId = target.id;
      syncPrompt();
    }
    focusSoon(input);
  }

  liveTerminal = { contentEl: rootEl, cdTo };
  cdTo(args);
  syncPrompt();
  print('TidalOS Terminal', 'tos-app-terminal-accent');
  print("Type 'help' to see what this shell can do.", 'tos-app-terminal-muted');
  focusSoon(input);

  return descriptor('terminal', 'Terminal', 'terminal', 'System', true,
    rootEl, 720, 460, () => {
      if (liveTerminal && liveTerminal.contentEl === rootEl) liveTerminal = null;
    });
}

/* ------------------------------------------------------------------ */
/* Registry                                                            */
/* ------------------------------------------------------------------ */

const CORE_FACTORIES = {
  files: createFilesApp,
  editor: createEditorApp,
  terminal: createTerminalApp,
};

export const coreApps = [
  { id: 'files', title: 'Files', icon: 'folder', category: 'System', singleton: true, factory: createFilesApp },
  { id: 'editor', title: 'Text Editor', icon: 'text', category: 'Create', singleton: false, factory: createEditorApp },
  { id: 'terminal', title: 'Terminal', icon: 'terminal', category: 'System', singleton: true, factory: createTerminalApp },
];

export function registerCoreApps(registry, ctx = {}) {
  const defs = coreApps.map((def) => ({
    ...def,
    launch(launchCtx, args = {}) {
      const c = { ...ctx, ...(launchCtx || {}) };
      const made = def.factory(c, args || {});
      if (c.wm && typeof c.wm.open === 'function') {
        return c.wm.open({
          id: def.singleton === false
            ? `${def.id}-${Date.now().toString(36)}` : def.id,
          title: made.title || def.title,
          icon: icon(def.icon, 16),
          contentEl: made.contentEl,
          width: made.width, height: made.height,
          singleton: def.singleton !== false,
          onClose: made.onClose,
        });
      }
      return made;
    },
  }));

  if (registry instanceof Map) {
    for (const def of defs) registry.set(def.id, def);
  } else if (Array.isArray(registry)) {
    for (const def of defs) {
      const i = registry.findIndex((d) => d && d.id === def.id);
      if (i >= 0) registry[i] = def; else registry.push(def);
    }
  } else if (registry && typeof registry.register === 'function') {
    for (const def of defs) registry.register(def);
  } else if (registry && typeof registry.add === 'function') {
    for (const def of defs) registry.add(def);
  } else if (registry && typeof registry.set === 'function') {
    for (const def of defs) registry.set(def.id, def);
  } else if (registry && typeof registry === 'object') {
    for (const def of defs) registry[def.id] = def;
  }
  return defs;
}

export default { registerCoreApps, createFilesApp, createEditorApp, createTerminalApp, coreApps };
