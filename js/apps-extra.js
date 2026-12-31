/**
 * TidalOS — extra apps (Frontend Agent 3)
 * ========================================
 * Calculator, Settings, Paint, Browser, Photos, Music, Clock/Calendar.
 *
 * Contract
 * --------
 * Each factory `createXApp(ctx, args)` returns
 *   { title, icon, contentEl, width, height, onClose? }
 * `registerExtraApps(registry, ctx)` registers all seven apps under the ids
 *   calculator, settings, paint, browser, photos, music, clock
 * and tolerates registries shaped as a Map, a plain object, an array, or an
 * object exposing register(id, def) / add(id, def) / set(id, def).
 * Each registered definition is { id, title, icon, create, factory } where
 * create(args) and factory(ctx?, args?) both build the app.
 *
 * ctx = { wm, FS, Settings, Auth, notify, openApp, applySettings,
 *         currentUser, logout? }
 * Settings: get(key, def) / set(key, val) / all(). WALLPAPERS is imported
 * from './settings.js' and may be an array of {id,name,css|gradient|url}
 * or an id -> value/object map; both shapes are normalised here.
 * FS: list(parentId?), getNode(id), createFile(...), writeFile(...),
 * getRoot(), and optionally storageUsage(), createFolder/mkdir, and a
 * delete/remove/trash-style method (used by Photos when present).
 * Settings keys written: wallpaper, accent (+accentColor alias), theme,
 * clock24 (+clock24h/use24Hour aliases), dockSize ('small'|'medium'|'large'),
 * reduceMotion, soundOn (+sound/soundEnabled aliases), musicVolume.
 *
 * CSS classes (prefix `tos-app-`; Design owns the stylesheet — the inline
 * styles in this file are only the functional layout minimum so the apps
 * still work before/without those rules):
 *   Shared:    tos-app, tos-app-toolbar, tos-app-btn, tos-app-btn-primary,
 *              tos-app-btn-danger, tos-app-btn-active, tos-app-input,
 *              tos-app-select, tos-app-range, tos-app-label, tos-app-note,
 *              tos-app-status, tos-app-section, tos-app-section-title,
 *              tos-app-row, tos-app-toggle, tos-app-segmented,
 *              tos-app-segment, tos-app-segment-active, tos-app-empty
 *   Calculator: tos-app-calc, tos-app-calc-display, tos-app-calc-expr,
 *              tos-app-calc-value, tos-app-calc-history,
 *              tos-app-calc-history-item, tos-app-calc-grid,
 *              tos-app-calc-key, tos-app-calc-key-op,
 *              tos-app-calc-key-equals, tos-app-calc-key-clear
 *   Settings:  tos-app-settings, tos-app-wallpapers, tos-app-wallpaper,
 *              tos-app-wallpaper-selected, tos-app-wallpaper-name,
 *              tos-app-accents, tos-app-accent, tos-app-accent-selected,
 *              tos-app-about, tos-app-user
 *   Paint:     tos-app-paint, tos-app-paint-canvas-wrap,
 *              tos-app-paint-canvas, tos-app-paint-swatch,
 *              tos-app-paint-swatch-selected, tos-app-paint-download
 *   Browser:   tos-app-browser, tos-app-browser-bar,
 *              tos-app-browser-address, tos-app-browser-links,
 *              tos-app-browser-link, tos-app-browser-frame,
 *              tos-app-browser-loading
 *   Photos:    tos-app-photos, tos-app-photos-grid, tos-app-photo,
 *              tos-app-photo-img, tos-app-photo-name,
 *              tos-app-photos-viewer, tos-app-photos-viewer-img
 *   Music:     tos-app-music, tos-app-music-tracks, tos-app-music-track,
 *              tos-app-music-track-active, tos-app-music-track-name,
 *              tos-app-music-track-desc, tos-app-music-now,
 *              tos-app-music-visualizer, tos-app-music-play
 *   Clock:     tos-app-clock, tos-app-clock-time, tos-app-clock-date,
 *              tos-app-clock-tabs, tos-app-clock-tab,
 *              tos-app-clock-tab-active, tos-app-calendar,
 *              tos-app-calendar-grid, tos-app-calendar-day,
 *              tos-app-calendar-today, tos-app-calendar-other,
 *              tos-app-calendar-head, tos-app-stopwatch,
 *              tos-app-stopwatch-time, tos-app-laps, tos-app-timer,
 *              tos-app-timer-time
 */

import { WALLPAPERS } from './settings.js';

export const TIDALOS_VERSION = '1.0.0';

/* ------------------------------------------------------------------ */
/* Small DOM / ctx helpers                                             */
/* ------------------------------------------------------------------ */

function h(tag, className = '', text = null, opts = {}) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== null && text !== undefined) el.textContent = String(text);
  if (opts.style) el.style.cssText = opts.style;
  if (opts.attrs) {
    for (const [k, v] of Object.entries(opts.attrs)) {
      if (v !== null && v !== undefined && v !== false) el.setAttribute(k, String(v));
    }
  }
  if (opts.props) {
    for (const [k, v] of Object.entries(opts.props)) el[k] = v;
  }
  if (opts.on) {
    for (const [type, fn] of Object.entries(opts.on)) el.addEventListener(type, fn);
  }
  if (opts.children) appendAll(el, opts.children);
  return el;
}

function appendAll(el, children) {
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    el.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return el;
}

function clearEl(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

function btn(label, className, onClick, opts = {}) {
  return h('button', className || 'tos-app-btn', label, {
    style: opts.style || 'cursor:pointer;padding:6px 12px;border-radius:8px;border:1px solid rgba(127,127,127,.45);background:rgba(127,127,127,.14);color:inherit;font:inherit;',
    attrs: { type: 'button', title: opts.title || null, 'aria-label': opts.ariaLabel || opts.title || null, 'aria-pressed': opts.pressed === undefined ? null : String(!!opts.pressed) },
    props: opts.disabled ? { disabled: true } : undefined,
    on: onClick ? { click: onClick } : undefined,
  });
}

function notify(ctx, message) {
  try {
    if (ctx && typeof ctx.notify === 'function') ctx.notify(message);
  } catch (_) { /* notifications are best-effort */ }
}

function settingsGet(ctx, keys, def) {
  const S = ctx && ctx.Settings;
  if (!S || typeof S.get !== 'function') return def;
  for (const key of [].concat(keys)) {
    try {
      const v = S.get(key, undefined);
      if (v !== undefined && v !== null) return v;
    } catch (_) { /* try next alias */ }
  }
  return def;
}

function settingsSet(ctx, keys, value) {
  const S = ctx && ctx.Settings;
  if (!S || typeof S.set !== 'function') return;
  for (const key of [].concat(keys)) {
    try { S.set(key, value); } catch (_) { /* ignore */ }
  }
}

function applySettings(ctx) {
  try {
    if (ctx && typeof ctx.applySettings === 'function') {
      const r = ctx.applySettings();
      if (r && typeof r.catch === 'function') r.catch(() => {});
    }
  } catch (_) { /* ignore */ }
}

function userName(ctx) {
  const u = (ctx && (ctx.currentUser || (ctx.Auth && ctx.Auth.currentUser))) || null;
  if (!u) return 'Guest';
  if (typeof u === 'string') return u;
  return u.displayName || u.name || u.username || u.email || 'Guest';
}

function formatBytes(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num < 0) return String(n);
  if (num < 1024) return `${Math.round(num)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = num / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

/* ------------------------------------------------------------------ */
/* FS helpers (defensive about node shapes / call signatures)          */
/* ------------------------------------------------------------------ */

function nodeId(node) {
  if (node === null || node === undefined) return undefined;
  if (typeof node === 'string' || typeof node === 'number') return node;
  return node.id ?? node._id ?? node.path ?? node.name;
}

function nodeName(node) {
  if (!node || typeof node !== 'object') return '';
  return node.name || node.title || node.filename || '';
}

function isFolderNode(node) {
  if (!node || typeof node !== 'object') return false;
  const t = String(node.type || node.kind || '').toLowerCase();
  return t === 'folder' || t === 'directory' || t === 'dir'
    || node.isFolder === true || node.isDirectory === true
    || Array.isArray(node.children);
}

function nodeMime(node) {
  return String((node && (node.mime || node.mimeType || node.contentType)) || '').toLowerCase();
}

function nodeContent(node) {
  if (!node || typeof node !== 'object') return '';
  const c = node.content ?? node.data ?? node.body ?? node.url ?? '';
  return typeof c === 'string' ? c : '';
}

async function fsList(ctx, parentId) {
  const FS = ctx && ctx.FS;
  if (!FS || typeof FS.list !== 'function') return [];
  let out;
  try {
    out = await FS.list(parentId);
  } catch (_) {
    if (parentId === undefined) return [];
    try { out = await FS.list(); } catch (_) { return []; }
  }
  if (Array.isArray(out)) return out;
  if (out && Array.isArray(out.children)) return out.children;
  if (out && typeof out === 'object') return Object.values(out).filter((v) => v && typeof v === 'object');
  return [];
}

async function fsRootId(ctx) {
  const FS = ctx && ctx.FS;
  if (!FS || typeof FS.getRoot !== 'function') return undefined;
  try { return nodeId(await FS.getRoot()); } catch (_) { return undefined; }
}

/** Breadth-first search for a folder by name, starting at the FS root. */
async function fsFindFolder(ctx, name) {
  const rootId = await fsRootId(ctx);
  const queue = [{ id: rootId, depth: 0 }];
  const visited = new Set();
  while (queue.length) {
    const { id, depth } = queue.shift();
    const key = String(id);
    if (visited.has(key)) continue;
    visited.add(key);
    const children = await fsList(ctx, id);
    for (const child of children) {
      if (isFolderNode(child) && nodeName(child).toLowerCase() === name.toLowerCase()) return child;
    }
    if (depth < 3) {
      for (const child of children) {
        if (isFolderNode(child)) queue.push({ id: nodeId(child), depth: depth + 1 });
      }
    }
  }
  return null;
}

/** Collect file nodes under a folder (recursing into subfolders). */
async function fsCollectFiles(ctx, folderId, depth = 0, seen = new Set()) {
  const key = String(folderId);
  if (seen.has(key) || depth > 4) return [];
  seen.add(key);
  const children = await fsList(ctx, folderId);
  const files = [];
  for (const child of children) {
    if (isFolderNode(child)) {
      files.push(...await fsCollectFiles(ctx, nodeId(child), depth + 1, seen));
    } else if (child && typeof child === 'object') {
      // Some FS implementations list shallow nodes; hydrate content if needed.
      let node = child;
      if (!nodeContent(node) && ctx.FS && typeof ctx.FS.getNode === 'function' && nodeId(node) !== undefined) {
        try {
          const full = await ctx.FS.getNode(nodeId(node));
          if (full && typeof full === 'object') node = { ...node, ...full };
        } catch (_) { /* keep shallow node */ }
      }
      files.push(node);
    }
  }
  return files;
}

/** FS calls may report failure as { ok:false, error } instead of throwing. */
function unwrapFsResult(result) {
  if (result && typeof result === 'object' && result.ok === false) {
    throw new Error(result.error || 'The file system refused the operation.');
  }
  return result;
}

/**
 * Create a file via createFile(parentId, name, content, mime), falling back
 * to the object form createFile({parentId, name, content, mime}) if the
 * positional form fails.
 */
async function fsCreateFile(ctx, parentId, name, content, mime) {
  const FS = ctx && ctx.FS;
  if (!FS) throw new Error('File system is not available.');
  const errors = [];
  if (typeof FS.createFile === 'function') {
    try {
      return unwrapFsResult(await FS.createFile(parentId, name, content, mime));
    } catch (e) { errors.push(e); }
    try {
      return unwrapFsResult(await FS.createFile({ parentId, name, content, mime, type: 'file' }));
    } catch (e) { errors.push(e); }
  }
  throw errors[0] || new Error('FS.createFile is not available.');
}

async function fsEnsurePictures(ctx) {
  const existing = await fsFindFolder(ctx, 'Pictures');
  if (existing) return nodeId(existing);
  const rootId = await fsRootId(ctx);
  const FS = ctx && ctx.FS;
  const maker = FS && (FS.createFolder || FS.mkdir || FS.makeFolder || FS.createDirectory);
  if (typeof maker === 'function') {
    const madeId = (made) => nodeId(made && made.node ? made.node : made);
    try {
      const id = madeId(unwrapFsResult(await maker.call(FS, rootId, 'Pictures')));
      if (id !== undefined && id !== 'Pictures') return id;
    } catch (_) { /* try object form below */ }
    try {
      const id = madeId(unwrapFsResult(await maker.call(FS, { parentId: rootId, name: 'Pictures' })));
      if (id !== undefined && id !== 'Pictures') return id;
    } catch (_) { /* fall through */ }
    const retry = await fsFindFolder(ctx, 'Pictures');
    if (retry) return nodeId(retry);
  }
  return rootId; // last resort: save at the root
}

async function fsDeleteNode(ctx, id) {
  const FS = ctx && ctx.FS;
  if (!FS) throw new Error('File system is not available.');
  const methods = ['deleteNode', 'removeNode', 'remove', 'delete', 'trash', 'deleteFile', 'removeFile'];
  for (const m of methods) {
    if (typeof FS[m] === 'function') {
      const r = await FS[m](id);
      if (r === false) throw new Error('Delete was refused by the file system.');
      return unwrapFsResult(r);
    }
  }
  throw new Error('This file system does not expose a delete operation.');
}

function imageSrcForNode(node) {
  const content = nodeContent(node);
  if (!content) return '';
  if (/^(data:|blob:|https?:\/\/|\/)/i.test(content)) return content;
  const mime = nodeMime(node);
  if (mime.startsWith('image/') && /^[A-Za-z0-9+/=\s]+$/.test(content.slice(0, 200))) {
    return `data:${mime};base64,${content.replace(/\s+/g, '')}`;
  }
  return '';
}

function isImageNode(node) {
  if (nodeMime(node).startsWith('image/')) return true;
  if (/\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(nodeName(node))) return true;
  return /^data:image\//i.test(nodeContent(node));
}

/* ------------------------------------------------------------------ */
/* 1. Calculator — safe recursive-descent parser, no eval              */
/* ------------------------------------------------------------------ */

export function evaluateCalculatorExpression(source) {
  const src = String(source)
    .replace(/[×x]/gi, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/√/g, 'sqrt')
    .replace(/π/g, 'pi');
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      let dots = 0;
      while (j < src.length && /[0-9.]/.test(src[j])) {
        if (src[j] === '.') dots += 1;
        j += 1;
      }
      const text = src.slice(i, j);
      if (dots > 1 || text === '.') throw new Error(`Invalid number "${text}"`);
      tokens.push({ type: 'num', value: parseFloat(text) });
      i = j;
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let j = i;
      while (j < src.length && /[a-zA-Z]/.test(src[j])) j += 1;
      tokens.push({ type: 'ident', value: src.slice(i, j).toLowerCase() });
      i = j;
      continue;
    }
    if ('+-*/%^(),'.includes(ch)) {
      tokens.push({ type: ch, value: ch });
      i += 1;
      continue;
    }
    throw new Error(`Unexpected character "${ch}"`);
  }
  tokens.push({ type: 'eof', value: null });

  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++]; // eslint-disable-line no-plusplus
  const expect = (type) => {
    if (peek().type !== type) throw new Error(`Expected "${type}"`);
    next();
  };

  function parseExpression() {
    let value = parseTerm();
    while (peek().type === '+' || peek().type === '-') {
      const op = next().type;
      const rhs = parseTerm();
      value = op === '+' ? value + rhs : value - rhs;
    }
    return value;
  }
  function parseTerm() {
    let value = parseFactor();
    while (peek().type === '*' || peek().type === '/') {
      const op = next().type;
      const rhs = parseFactor();
      if (op === '/') {
        if (rhs === 0) throw new Error('Cannot divide by zero');
        value /= rhs;
      } else {
        value *= rhs;
      }
    }
    return value;
  }
  function parseFactor() {
    if (peek().type === '+') { next(); return parseFactor(); }
    if (peek().type === '-') { next(); return -parseFactor(); }
    return parsePower();
  }
  function parsePower() {
    const base = parsePostfix();
    if (peek().type === '^') {
      next();
      return Math.pow(base, parseFactor()); // right-associative, allows 2^-3
    }
    return base;
  }
  function parsePostfix() {
    let value = parsePrimary();
    while (peek().type === '%') { next(); value /= 100; }
    return value;
  }
  function parsePrimary() {
    const tok = next();
    if (tok.type === 'num') return tok.value;
    if (tok.type === '(') {
      const value = parseExpression();
      expect(')');
      return value;
    }
    if (tok.type === 'ident') {
      if (tok.value === 'pi') return Math.PI;
      if (tok.value === 'e') return Math.E;
      const fns = {
        sqrt: (x) => { if (x < 0) throw new Error('Square root of a negative number'); return Math.sqrt(x); },
        sin: Math.sin, cos: Math.cos, tan: Math.tan,
        ln: (x) => { if (x <= 0) throw new Error('ln of a non-positive number'); return Math.log(x); },
        log: (x) => { if (x <= 0) throw new Error('log of a non-positive number'); return Math.log10(x); },
        abs: Math.abs,
      };
      const fn = fns[tok.value];
      if (!fn) throw new Error(`Unknown name "${tok.value}"`);
      expect('(');
      const arg = parseExpression();
      expect(')');
      return fn(arg);
    }
    throw new Error(tok.type === 'eof' ? 'Incomplete expression' : `Unexpected "${tok.value}"`);
  }

  const result = parseExpression();
  if (peek().type !== 'eof') throw new Error(`Unexpected "${peek().value}"`);
  if (typeof result !== 'number' || Number.isNaN(result)) throw new Error('Result is not a number');
  if (!Number.isFinite(result)) throw new Error('Result is too large');
  return result;
}

function formatCalcNumber(n) {
  if (Object.is(n, -0)) n = 0;
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const rounded = parseFloat(n.toPrecision(12));
  return String(rounded);
}

function prettyExpr(expr) {
  return expr.replace(/\*/g, '×').replace(/\//g, '÷').replace(/-/g, '−').replace(/sqrt/g, '√');
}

export function createCalculatorApp(ctx, _args) {
  let expr = '';
  let justEvaluated = false;
  let errored = false;
  const history = [];

  const exprEl = h('div', 'tos-app-calc-expr', '', {
    style: 'min-height:1.2em;font-size:14px;opacity:.65;text-align:right;word-break:break-all;',
  });
  const valueEl = h('div', 'tos-app-calc-value', '0', {
    style: 'font-size:38px;font-weight:600;text-align:right;line-height:1.15;word-break:break-all;',
    attrs: { 'aria-live': 'polite' },
  });
  const historyEl = h('div', 'tos-app-calc-history', null, {
    style: 'max-height:96px;overflow-y:auto;display:flex;flex-direction:column;gap:2px;font-size:13px;opacity:.85;',
  });

  function render() {
    exprEl.textContent = prettyExpr(expr);
    valueEl.textContent = errored ? 'Error' : (expr ? prettyExpr(expr) : '0');
  }

  function renderHistory() {
    clearEl(historyEl);
    if (!history.length) {
      historyEl.appendChild(h('div', 'tos-app-note', 'History will appear here. Click an entry to reuse its result.', {
        style: 'font-size:12px;opacity:.6;',
      }));
      return;
    }
    for (const item of history.slice().reverse()) {
      const row = btn(`${prettyExpr(item.expr)} = ${item.result}`, 'tos-app-calc-history-item', () => {
        expr = item.result;
        justEvaluated = true;
        errored = false;
        render();
      }, { style: 'cursor:pointer;text-align:right;background:none;border:none;color:inherit;font:inherit;padding:2px 4px;border-radius:6px;' });
      historyEl.appendChild(row);
    }
  }

  function inputDigit(d) {
    if (errored || justEvaluated) { expr = ''; errored = false; }
    justEvaluated = false;
    if (d === '.') {
      const segment = expr.split(/[^0-9.]/).pop() || '';
      if (segment.includes('.')) return;
      if (!segment) expr += '0';
    }
    expr += d;
    render();
  }

  function inputOperator(op) {
    if (errored) return;
    justEvaluated = false;
    if (!expr) {
      if (op === '-' || op === '(') expr = op;
      render();
      return;
    }
    const last = expr[expr.length - 1];
    if ('+-*/^'.includes(last)) {
      if (op === '-' && last !== '-') expr += op; // allow 5*-3
      else if (op !== '(' && op !== ')') expr = expr.slice(0, -1) + op;
    } else if (last === '(') {
      if (op === '-' || op === '(') expr += op;
    } else {
      expr += op;
    }
    render();
  }

  function equals() {
    if (!expr || errored) return;
    try {
      const result = formatCalcNumber(evaluateCalculatorExpression(expr));
      history.push({ expr, result });
      if (history.length > 50) history.shift();
      exprEl.textContent = `${prettyExpr(expr)} =`;
      expr = result;
      justEvaluated = true;
      valueEl.textContent = result;
      renderHistory();
    } catch (e) {
      errored = true;
      exprEl.textContent = e && e.message ? e.message : 'Invalid expression';
      valueEl.textContent = 'Error';
    }
  }

  function clearAll() {
    expr = '';
    justEvaluated = false;
    errored = false;
    render();
  }

  function backspace() {
    if (errored) { clearAll(); return; }
    justEvaluated = false;
    expr = expr.endsWith('sqrt(') ? expr.slice(0, -5) : expr.slice(0, -1);
    render();
  }

  function negate() {
    if (errored || !expr) return;
    const match = expr.match(/^(.*?)(-?\d*\.?\d+)$/);
    if (match && !/[+\-*/^(]$/.test(match[1])) {
      const [, head, num] = match;
      expr = head + (num.startsWith('-') ? num.slice(1) : `-${num}`);
    } else {
      expr = `-(${expr})`;
    }
    justEvaluated = false;
    render();
  }

  function percent() {
    if (errored || !expr) return;
    const last = expr[expr.length - 1];
    if (/[0-9.)%]/.test(last)) { expr += '%'; justEvaluated = false; render(); }
  }

  const keyStyle = 'cursor:pointer;padding:14px 0;font-size:18px;border-radius:12px;border:1px solid rgba(127,127,127,.35);background:rgba(127,127,127,.12);color:inherit;font-family:inherit;';
  const keys = [
    ['C', 'tos-app-calc-key tos-app-calc-key-clear', clearAll],
    ['(', 'tos-app-calc-key tos-app-calc-key-op', () => inputOperator('(')],
    [')', 'tos-app-calc-key tos-app-calc-key-op', () => inputOperator(')')],
    ['÷', 'tos-app-calc-key tos-app-calc-key-op', () => inputOperator('/')],
    ['7', 'tos-app-calc-key', () => inputDigit('7')],
    ['8', 'tos-app-calc-key', () => inputDigit('8')],
    ['9', 'tos-app-calc-key', () => inputDigit('9')],
    ['×', 'tos-app-calc-key tos-app-calc-key-op', () => inputOperator('*')],
    ['4', 'tos-app-calc-key', () => inputDigit('4')],
    ['5', 'tos-app-calc-key', () => inputDigit('5')],
    ['6', 'tos-app-calc-key', () => inputDigit('6')],
    ['−', 'tos-app-calc-key tos-app-calc-key-op', () => inputOperator('-')],
    ['1', 'tos-app-calc-key', () => inputDigit('1')],
    ['2', 'tos-app-calc-key', () => inputDigit('2')],
    ['3', 'tos-app-calc-key', () => inputDigit('3')],
    ['+', 'tos-app-calc-key tos-app-calc-key-op', () => inputOperator('+')],
    ['±', 'tos-app-calc-key tos-app-calc-key-op', negate],
    ['0', 'tos-app-calc-key', () => inputDigit('0')],
    ['.', 'tos-app-calc-key', () => inputDigit('.')],
    ['=', 'tos-app-calc-key tos-app-calc-key-equals', equals],
    ['%', 'tos-app-calc-key tos-app-calc-key-op', percent],
    ['√', 'tos-app-calc-key tos-app-calc-key-op', () => {
      if (errored || justEvaluated) { expr = ''; errored = false; }
      justEvaluated = false;
      expr += 'sqrt(';
      render();
    }],
    ['xʸ', 'tos-app-calc-key tos-app-calc-key-op', () => inputOperator('^')],
    ['⌫', 'tos-app-calc-key tos-app-calc-key-op', backspace],
  ];
  const grid = h('div', 'tos-app-calc-grid', null, {
    style: 'display:grid;grid-template-columns:repeat(4,1fr);gap:8px;',
    children: keys.map(([label, cls, fn]) => btn(label, cls, fn, { style: keyStyle })),
  });

  const contentEl = h('div', 'tos-app tos-app-calc', null, {
    style: 'display:flex;flex-direction:column;gap:12px;padding:16px;height:100%;box-sizing:border-box;outline:none;',
    props: { tabIndex: 0 },
    attrs: { 'aria-label': 'Calculator. Type digits and operators, Enter for equals.' },
    children: [
      h('div', 'tos-app-calc-display', null, {
        style: 'display:flex;flex-direction:column;gap:2px;padding:10px 14px;border-radius:14px;background:rgba(127,127,127,.12);',
        children: [exprEl, valueEl],
      }),
      grid,
      h('div', 'tos-app-label', 'History', { style: 'font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;opacity:.65;' }),
      historyEl,
    ],
    on: {
      click: () => { try { contentEl.focus(); } catch (_) {} },
      keydown: (ev) => {
        const k = ev.key;
        let handled = true;
        if (/^[0-9.]$/.test(k)) inputDigit(k);
        else if (k === '+') inputOperator('+');
        else if (k === '-') inputOperator('-');
        else if (k === '*' || k === 'x' || k === 'X') inputOperator('*');
        else if (k === '/') inputOperator('/');
        else if (k === '^') inputOperator('^');
        else if (k === '(') inputOperator('(');
        else if (k === ')') inputOperator(')');
        else if (k === '%') percent();
        else if (k === 'Enter' || k === '=') equals();
        else if (k === 'Backspace') backspace();
        else if (k === 'Escape' || k === 'Delete') clearAll();
        else handled = false;
        if (handled) { ev.preventDefault(); ev.stopPropagation(); }
      },
    },
  });

  render();
  renderHistory();
  return { title: 'Calculator', icon: '🧮', contentEl, width: 340, height: 600 };
}

/* ------------------------------------------------------------------ */
/* 2. Settings                                                         */
/* ------------------------------------------------------------------ */

function normaliseWallpapers(raw) {
  const list = [];
  const push = (id, name, css) => {
    if (id === undefined || id === null || id === '') return;
    list.push({ id: String(id), name: name || String(id), css: css || '' });
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string') push(item, item, item);
      else if (item && typeof item === 'object') {
        push(
          item.id ?? item.key ?? item.name,
          item.name || item.label || item.title || item.id,
          item.css || item.background || item.gradient || item.value || item.url || item.src || item.thumbnail || '',
        );
      }
    }
  } else if (raw && typeof raw === 'object') {
    for (const [id, item] of Object.entries(raw)) {
      if (typeof item === 'string') push(id, id, item);
      else if (item && typeof item === 'object') {
        push(id, item.name || item.label || item.title || id,
          item.css || item.background || item.gradient || item.value || item.url || item.src || item.thumbnail || '');
      }
    }
  }
  return list;
}

function swatchBackground(css, seed) {
  const value = String(css || '').trim();
  if (/^(https?:\/\/|data:|\/)/i.test(value)) return `url("${value}") center / cover no-repeat`;
  if (value) return value;
  let hash = 0;
  for (const ch of String(seed)) hash = ((hash * 31) + ch.charCodeAt(0)) % 360;
  return `linear-gradient(135deg, hsl(${hash} 70% 45%), hsl(${(hash + 60) % 360} 75% 30%))`;
}

function section(title, children) {
  return h('section', 'tos-app-section', null, {
    style: 'display:flex;flex-direction:column;gap:10px;padding:14px 0;border-bottom:1px solid rgba(127,127,127,.25);',
    children: [
      h('h3', 'tos-app-section-title', title, { style: 'margin:0;font-size:15px;font-weight:650;' }),
      ...[].concat(children),
    ],
  });
}

function toggleRow(label, description, initial, onChange) {
  const input = h('input', 'tos-app-toggle', null, {
    props: { type: 'checkbox', checked: !!initial },
    attrs: { 'aria-label': label },
    style: 'width:20px;height:20px;cursor:pointer;flex:none;',
    on: { change: () => onChange(!!input.checked) },
  });
  return h('label', 'tos-app-row', null, {
    style: 'display:flex;align-items:center;gap:12px;cursor:pointer;',
    children: [
      h('span', '', null, {
        style: 'flex:1;display:flex;flex-direction:column;',
        children: [
          h('span', 'tos-app-label', label),
          description ? h('span', 'tos-app-note', description, { style: 'font-size:12px;opacity:.65;' }) : null,
        ],
      }),
      input,
    ],
  });
}

function segmented(options, current, onPick) {
  const wrap = h('div', 'tos-app-segmented', null, {
    style: 'display:inline-flex;gap:4px;padding:3px;border-radius:10px;background:rgba(127,127,127,.16);align-self:flex-start;',
  });
  const render = (value) => {
    clearEl(wrap);
    for (const opt of options) {
      const active = String(opt.value) === String(value);
      wrap.appendChild(btn(opt.label, `tos-app-segment${active ? ' tos-app-segment-active' : ''}`, () => {
        render(opt.value);
        onPick(opt.value);
      }, {
        style: `cursor:pointer;padding:6px 16px;border-radius:8px;border:none;font:inherit;color:inherit;background:${active ? 'rgba(127,127,127,.45)' : 'transparent'};font-weight:${active ? '650' : '400'};`,
        pressed: active,
      }));
    }
  };
  render(current);
  return wrap;
}

export function createSettingsApp(ctx, _args) {
  const contentEl = h('div', 'tos-app tos-app-settings', null, {
    style: 'display:flex;flex-direction:column;padding:6px 20px 20px;height:100%;box-sizing:border-box;overflow-y:auto;',
  });

  /* Wallpaper */
  const wallpapers = normaliseWallpapers(WALLPAPERS);
  let currentWallpaper = settingsGet(ctx, 'wallpaper', wallpapers[0] ? wallpapers[0].id : '');
  const wallpaperGrid = h('div', 'tos-app-wallpapers', null, {
    style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:10px;',
  });
  function renderWallpapers() {
    clearEl(wallpaperGrid);
    if (!wallpapers.length) {
      wallpaperGrid.appendChild(h('div', 'tos-app-empty tos-app-note', 'No wallpapers are registered.', { style: 'opacity:.65;' }));
      return;
    }
    for (const wp of wallpapers) {
      const selected = String(wp.id) === String(currentWallpaper);
      const swatch = btn('', `tos-app-wallpaper${selected ? ' tos-app-wallpaper-selected' : ''}`, () => {
        currentWallpaper = wp.id;
        settingsSet(ctx, 'wallpaper', wp.id);
        applySettings(ctx);
        renderWallpapers();
        notify(ctx, `Wallpaper set to ${wp.name}`);
      }, {
        title: wp.name,
        pressed: selected,
        style: `cursor:pointer;height:64px;border-radius:12px;border:${selected ? '3px solid currentColor' : '1px solid rgba(127,127,127,.4)'};background:${swatchBackground(wp.css, wp.id)};padding:0;`,
      });
      wallpaperGrid.appendChild(h('div', '', null, {
        style: 'display:flex;flex-direction:column;gap:4px;',
        children: [
          swatch,
          h('span', 'tos-app-wallpaper-name', wp.name, { style: `font-size:12px;text-align:center;${selected ? 'font-weight:650;' : 'opacity:.75;'}` }),
        ],
      }));
    }
  }
  renderWallpapers();

  /* Accent */
  const accents = [
    ['Teal', '#0e7c86'], ['Lagoon', '#14b8a6'], ['Blue', '#3b82f6'], ['Violet', '#8b5cf6'],
    ['Coral', '#f97066'], ['Amber', '#f59e0b'], ['Green', '#22c55e'], ['Pink', '#ec4899'],
  ];
  let currentAccent = settingsGet(ctx, ['accent', 'accentColor'], accents[0][1]);
  const accentRow = h('div', 'tos-app-accents', null, { style: 'display:flex;gap:10px;flex-wrap:wrap;' });
  function renderAccents() {
    clearEl(accentRow);
    for (const [name, color] of accents) {
      const selected = String(currentAccent).toLowerCase() === color.toLowerCase();
      accentRow.appendChild(btn(selected ? '✓' : '', `tos-app-accent${selected ? ' tos-app-accent-selected' : ''}`, () => {
        currentAccent = color;
        settingsSet(ctx, ['accent', 'accentColor'], color);
        applySettings(ctx);
        renderAccents();
      }, {
        title: name,
        pressed: selected,
        style: `cursor:pointer;width:36px;height:36px;border-radius:50%;border:${selected ? '3px solid currentColor' : '1px solid rgba(127,127,127,.4)'};background:${color};color:#fff;font-weight:700;`,
      }));
    }
  }
  renderAccents();

  /* Dock size: 'small' | 'medium' | 'large' (tolerate a stored px number) */
  const storedDock = settingsGet(ctx, 'dockSize', 'medium');
  const initialDock = ['small', 'medium', 'large'].includes(storedDock)
    ? storedDock
    : (Number(storedDock) > 0 && Number(storedDock) < 46 ? 'small'
      : Number(storedDock) > 62 ? 'large' : 'medium');
  const dockPicker = segmented(
    [{ label: 'Small', value: 'small' }, { label: 'Medium', value: 'medium' }, { label: 'Large', value: 'large' }],
    initialDock,
    (value) => { settingsSet(ctx, 'dockSize', value); applySettings(ctx); },
  );

  /* About / storage */
  const storageEl = h('div', 'tos-app-note', 'Storage: checking…', { style: 'font-size:13px;opacity:.8;' });
  (async () => {
    const FS = ctx && ctx.FS;
    const usageFn = FS && (FS.storageUsage || FS.getStorageUsage);
    if (typeof usageFn !== 'function') {
      storageEl.textContent = 'Storage usage is not reported by this file system.';
      return;
    }
    try {
      const usage = await usageFn.call(FS);
      if (typeof usage === 'number') storageEl.textContent = `Storage used: ${formatBytes(usage)}`;
      else if (typeof usage === 'string') storageEl.textContent = `Storage: ${usage}`;
      else if (usage && typeof usage === 'object') {
        const used = usage.used ?? usage.bytes ?? usage.size ?? usage.totalBytes;
        const total = usage.total ?? usage.quota ?? usage.capacity;
        storageEl.textContent = total !== undefined
          ? `Storage used: ${formatBytes(used ?? 0)} of ${formatBytes(total)}`
          : `Storage used: ${formatBytes(used ?? 0)}`;
      } else storageEl.textContent = 'Storage usage is unavailable.';
    } catch (_) {
      storageEl.textContent = 'Storage usage is unavailable.';
    }
  })();

  /* User / logout */
  const logoutFn = (ctx && typeof ctx.logout === 'function' && ctx.logout)
    || (ctx && ctx.Auth && typeof ctx.Auth.logout === 'function' && (() => ctx.Auth.logout()))
    || null;
  const userChildren = [
    h('div', 'tos-app-row', null, {
      style: 'display:flex;align-items:center;gap:12px;',
      children: [
        h('div', '', '👤', { style: 'font-size:26px;' }),
        h('div', '', null, {
          style: 'flex:1;',
          children: [
            h('div', 'tos-app-label', settingsGet(ctx, 'displayName', '') || userName(ctx), { style: 'font-weight:650;' }),
            h('div', 'tos-app-note', 'Signed in to TidalOS', { style: 'font-size:12px;opacity:.65;' }),
          ],
        }),
      ],
    }),
  ];
  if (logoutFn) {
    const logoutBtn = btn('Log out', 'tos-app-btn tos-app-btn-danger', async () => {
      logoutBtn.disabled = true;
      logoutBtn.textContent = 'Logging out…';
      try { await logoutFn(); } catch (e) {
        logoutBtn.disabled = false;
        logoutBtn.textContent = 'Log out';
        notify(ctx, `Log out failed: ${e && e.message ? e.message : e}`);
      }
    }, { style: 'cursor:pointer;padding:8px 16px;border-radius:10px;border:1px solid rgba(220,60,60,.6);background:rgba(220,60,60,.14);color:inherit;font:inherit;align-self:flex-start;' });
    userChildren.push(logoutBtn);
  }

  appendAll(contentEl, [
    section('Wallpaper', wallpaperGrid),
    section('Accent colour', accentRow),
    section('Appearance', [
      h('div', 'tos-app-row', null, {
        style: 'display:flex;align-items:center;gap:12px;',
        children: [
          h('span', 'tos-app-label', 'Theme', { style: 'flex:1;' }),
          segmented(
            [{ label: 'Dark', value: 'dark' }, { label: 'Light', value: 'light' }],
            settingsGet(ctx, 'theme', 'dark'),
            (value) => { settingsSet(ctx, 'theme', value); applySettings(ctx); },
          ),
        ],
      }),
      h('div', 'tos-app-row', null, {
        style: 'display:flex;align-items:center;gap:12px;',
        children: [h('span', 'tos-app-label', 'Dock size', { style: 'flex:1;' }), dockPicker],
      }),
      toggleRow('Reduce motion', 'Minimise window and dock animations.',
        !!settingsGet(ctx, 'reduceMotion', false),
        (v) => { settingsSet(ctx, 'reduceMotion', v); applySettings(ctx); }),
    ]),
    section('General', [
      toggleRow('24-hour clock', 'Show times like 14:05 instead of 2:05 PM.',
        !!settingsGet(ctx, ['clock24', 'clock24h', 'use24Hour', 'use24h'], false),
        (v) => { settingsSet(ctx, ['clock24', 'clock24h', 'use24Hour'], v); applySettings(ctx); }),
      toggleRow('Sound', 'Play interface and app sounds.',
        settingsGet(ctx, ['soundOn', 'sound', 'soundEnabled'], true) !== false,
        (v) => { settingsSet(ctx, ['soundOn', 'sound', 'soundEnabled'], v); applySettings(ctx); }),
    ]),
    section('User', h('div', 'tos-app-user', null, {
      style: 'display:flex;flex-direction:column;gap:12px;',
      children: userChildren,
    })),
    section('About', h('div', 'tos-app-about', null, {
      style: 'display:flex;flex-direction:column;gap:4px;',
      children: [
        h('div', 'tos-app-label', `🌊 TidalOS ${TIDALOS_VERSION}`, { style: 'font-weight:650;' }),
        h('div', 'tos-app-note', 'A desktop that lives in your browser tab.', { style: 'font-size:13px;opacity:.75;' }),
        storageEl,
      ],
    })),
  ]);

  return { title: 'Settings', icon: '⚙️', contentEl, width: 640, height: 600 };
}

/* ------------------------------------------------------------------ */
/* 3. Paint                                                            */
/* ------------------------------------------------------------------ */

export function createPaintApp(ctx, _args) {
  const WIDTH = 960;
  const HEIGHT = 600;
  let brushColor = '#0f766e';
  let backgroundColor = '#ffffff';
  let brushSize = 6;
  let erasing = false;
  let drawing = false;
  let last = null;
  const undoStack = [];

  const canvas = h('canvas', 'tos-app-paint-canvas', null, {
    props: { width: WIDTH, height: HEIGHT },
    attrs: { 'aria-label': 'Paint canvas' },
    style: 'width:100%;height:auto;display:block;border-radius:10px;background:#fff;touch-action:none;cursor:crosshair;box-shadow:inset 0 0 0 1px rgba(127,127,127,.35);',
  });
  const g = canvas.getContext ? canvas.getContext('2d') : null;

  const statusEl = h('span', 'tos-app-status tos-app-note', '', { style: 'font-size:13px;opacity:.8;' });
  const downloadLink = h('a', 'tos-app-btn tos-app-paint-download', '⬇ Download PNG', {
    props: { download: 'tidalos-painting.png' },
    attrs: { href: '#' },
    style: 'padding:6px 12px;border-radius:8px;border:1px solid rgba(127,127,127,.45);background:rgba(127,127,127,.14);color:inherit;text-decoration:none;font:inherit;',
  });

  function snapshot() {
    if (!g) return;
    try {
      undoStack.push(canvas.toDataURL('image/png'));
      if (undoStack.length > 20) undoStack.shift();
    } catch (_) { /* tainted/unsupported canvas */ }
  }

  function refreshDownload() {
    try { downloadLink.href = canvas.toDataURL('image/png'); } catch (_) { /* ignore */ }
  }

  function fillBackground(color) {
    if (!g) return;
    g.save();
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = color;
    g.fillRect(0, 0, WIDTH, HEIGHT);
    g.restore();
    refreshDownload();
  }

  if (g) {
    g.lineCap = 'round';
    g.lineJoin = 'round';
    fillBackground(backgroundColor);
  } else {
    statusEl.textContent = 'Canvas is not supported in this browser.';
  }

  function canvasPoint(ev) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width ? WIDTH / rect.width : 1;
    const scaleY = rect.height ? HEIGHT / rect.height : 1;
    return { x: (ev.clientX - rect.left) * scaleX, y: (ev.clientY - rect.top) * scaleY };
  }

  function strokeTo(point) {
    if (!g || !last) return;
    g.save();
    g.globalCompositeOperation = 'source-over';
    g.strokeStyle = erasing ? backgroundColor : brushColor;
    g.fillStyle = erasing ? backgroundColor : brushColor;
    g.lineWidth = erasing ? brushSize * 2.5 : brushSize;
    g.beginPath();
    g.moveTo(last.x, last.y);
    g.lineTo(point.x, point.y);
    g.stroke();
    g.beginPath();
    g.arc(point.x, point.y, g.lineWidth / 2, 0, Math.PI * 2);
    g.fill();
    g.restore();
    last = point;
  }

  canvas.addEventListener('pointerdown', (ev) => {
    if (!g) return;
    ev.preventDefault();
    snapshot();
    drawing = true;
    last = canvasPoint(ev);
    strokeTo(last);
    try { canvas.setPointerCapture(ev.pointerId); } catch (_) { /* ignore */ }
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!drawing) return;
    strokeTo(canvasPoint(ev));
  });
  const endStroke = () => {
    if (!drawing) return;
    drawing = false;
    last = null;
    refreshDownload();
  };
  canvas.addEventListener('pointerup', endStroke);
  canvas.addEventListener('pointercancel', endStroke);
  canvas.addEventListener('pointerleave', endStroke);

  /* Toolbar controls */
  const palette = ['#111827', '#ef4444', '#f97316', '#facc15', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899', '#ffffff'];
  const paletteRow = h('div', 'tos-app-row', null, { style: 'display:flex;gap:6px;flex-wrap:wrap;align-items:center;' });
  const colorInput = h('input', 'tos-app-input', null, {
    props: { type: 'color', value: brushColor },
    attrs: { 'aria-label': 'Brush colour' },
    style: 'width:38px;height:32px;padding:0;border:none;background:none;cursor:pointer;',
    on: { input: () => { brushColor = colorInput.value; erasing = false; renderTools(); } },
  });
  const eraserBtn = btn('🧽 Eraser', 'tos-app-btn', () => { erasing = !erasing; renderTools(); });
  function renderTools() {
    clearEl(paletteRow);
    for (const color of palette) {
      const selected = !erasing && brushColor.toLowerCase() === color.toLowerCase();
      paletteRow.appendChild(btn('', `tos-app-paint-swatch${selected ? ' tos-app-paint-swatch-selected' : ''}`, () => {
        brushColor = color;
        colorInput.value = color;
        erasing = false;
        renderTools();
      }, {
        title: color,
        pressed: selected,
        style: `cursor:pointer;width:28px;height:28px;border-radius:50%;background:${color};border:${selected ? '3px solid currentColor' : '1px solid rgba(127,127,127,.5)'};padding:0;`,
      }));
    }
    paletteRow.appendChild(colorInput);
    eraserBtn.className = `tos-app-btn${erasing ? ' tos-app-btn-active' : ''}`;
    eraserBtn.setAttribute('aria-pressed', String(erasing));
    eraserBtn.style.fontWeight = erasing ? '700' : '400';
  }
  renderTools();

  const sizeLabel = h('span', 'tos-app-note', `${brushSize}px`, { style: 'font-size:13px;min-width:38px;' });
  const sizeSlider = h('input', 'tos-app-range', null, {
    props: { type: 'range', min: 1, max: 48, step: 1, value: brushSize },
    attrs: { 'aria-label': 'Brush size' },
    style: 'width:120px;cursor:pointer;',
    on: { input: () => { brushSize = Number(sizeSlider.value); sizeLabel.textContent = `${brushSize}px`; } },
  });

  const bgInput = h('input', 'tos-app-input', null, {
    props: { type: 'color', value: backgroundColor },
    attrs: { 'aria-label': 'Background colour' },
    style: 'width:38px;height:32px;padding:0;border:none;background:none;cursor:pointer;',
    on: { input: () => { backgroundColor = bgInput.value; } },
  });

  const saveBtn = btn('💾 Save to Pictures', 'tos-app-btn tos-app-btn-primary', async () => {
    if (!g) return;
    saveBtn.disabled = true;
    statusEl.textContent = 'Saving…';
    try {
      const dataUrl = canvas.toDataURL('image/png');
      downloadLink.href = dataUrl;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const name = `painting-${stamp}.png`;
      downloadLink.download = name;
      const parentId = await fsEnsurePictures(ctx);
      await fsCreateFile(ctx, parentId, name, dataUrl, 'image/png');
      statusEl.textContent = `Saved ${name} to Pictures.`;
      notify(ctx, `Saved ${name} to Pictures`);
    } catch (e) {
      statusEl.textContent = `Could not save to Pictures (${e && e.message ? e.message : e}). The download link still works.`;
    } finally {
      saveBtn.disabled = false;
    }
  });

  const toolbar = h('div', 'tos-app-toolbar', null, {
    style: 'display:flex;flex-wrap:wrap;gap:10px;align-items:center;',
    children: [
      paletteRow,
      eraserBtn,
      h('label', 'tos-app-row', null, {
        style: 'display:flex;align-items:center;gap:6px;font-size:13px;',
        children: ['Brush', sizeSlider, sizeLabel],
      }),
      h('label', 'tos-app-row', null, {
        style: 'display:flex;align-items:center;gap:6px;font-size:13px;',
        children: ['Background', bgInput],
      }),
      btn('Fill background', 'tos-app-btn', () => { snapshot(); fillBackground(backgroundColor); statusEl.textContent = 'Background filled (this covers the current drawing — Undo brings it back).'; }),
      btn('Clear', 'tos-app-btn', () => { snapshot(); fillBackground(backgroundColor); statusEl.textContent = 'Canvas cleared.'; }),
      btn('↩ Undo', 'tos-app-btn', () => {
        const previous = undoStack.pop();
        if (!previous || !g) { statusEl.textContent = 'Nothing to undo.'; return; }
        const img = new Image();
        img.onload = () => { g.clearRect(0, 0, WIDTH, HEIGHT); g.drawImage(img, 0, 0, WIDTH, HEIGHT); refreshDownload(); };
        img.src = previous;
      }),
      saveBtn,
      downloadLink,
    ],
  });

  const contentEl = h('div', 'tos-app tos-app-paint', null, {
    style: 'display:flex;flex-direction:column;gap:12px;padding:16px;height:100%;box-sizing:border-box;overflow-y:auto;',
    children: [
      toolbar,
      h('div', 'tos-app-paint-canvas-wrap', null, { children: [canvas] }),
      statusEl,
    ],
  });

  return { title: 'Paint', icon: '🎨', contentEl, width: 860, height: 640 };
}

/* ------------------------------------------------------------------ */
/* 4. Browser                                                          */
/* ------------------------------------------------------------------ */

export function normaliseBrowserUrl(raw) {
  const input = String(raw || '').trim();
  if (!input) return 'about:blank';
  if (/^(https?|about):/i.test(input)) return input; // data:/javascript: never load in frame
  if (/\s/.test(input) || !input.includes('.')) {
    return `https://duckduckgo.com/?q=${encodeURIComponent(input)}`;
  }
  return `https://${input}`;
}

export function createBrowserApp(ctx, args) {
  const quickLinks = [
    ['Wikipedia', 'https://en.wikipedia.org/wiki/Main_Page'],
    ['OpenStreetMap', 'https://www.openstreetmap.org'],
    ['Hacker News', 'https://news.ycombinator.com'],
    ['example.com', 'https://example.com'],
  ];
  const home = normaliseBrowserUrl((args && (args.url || args.href)) || quickLinks[0][1]);
  const history = [home];
  let historyIndex = 0;

  const addressInput = h('input', 'tos-app-input tos-app-browser-address', null, {
    props: { type: 'text', value: home, spellcheck: false },
    attrs: { 'aria-label': 'Address', placeholder: 'Enter a URL or search…' },
    style: 'flex:1;min-width:120px;padding:8px 12px;border-radius:10px;border:1px solid rgba(127,127,127,.45);background:rgba(127,127,127,.10);color:inherit;font:inherit;',
  });
  const statusEl = h('span', 'tos-app-status tos-app-note', '', { style: 'font-size:12px;opacity:.7;' });
  const frame = h('iframe', 'tos-app-browser-frame', null, {
    props: { src: home },
    attrs: {
      title: 'Web page',
      sandbox: 'allow-scripts allow-forms allow-popups', // no allow-same-origin: framed sites stay isolated from TidalOS storage
      referrerpolicy: 'no-referrer-when-downgrade',
    },
    style: 'flex:1;width:100%;border:none;border-radius:10px;background:#fff;min-height:240px;',
  });

  const backBtn = btn('←', 'tos-app-btn', () => step(-1), { title: 'Back' });
  const forwardBtn = btn('→', 'tos-app-btn', () => step(1), { title: 'Forward' });
  const reloadBtn = btn('↻', 'tos-app-btn', () => {
    statusEl.textContent = 'Loading…';
    try {
      if (frame.contentWindow && frame.contentWindow.location) frame.contentWindow.location.reload();
      else frame.src = history[historyIndex];
    } catch (_) {
      frame.src = history[historyIndex];
    }
  }, { title: 'Reload' });

  function renderNav() {
    backBtn.disabled = historyIndex <= 0;
    forwardBtn.disabled = historyIndex >= history.length - 1;
    backBtn.style.opacity = backBtn.disabled ? '.4' : '1';
    forwardBtn.style.opacity = forwardBtn.disabled ? '.4' : '1';
  }

  function navigate(url, push = true) {
    const target = normaliseBrowserUrl(url);
    if (push) {
      history.splice(historyIndex + 1);
      if (history[historyIndex] !== target) history.push(target);
      historyIndex = history.length - 1;
    }
    addressInput.value = target;
    statusEl.textContent = 'Loading…';
    frame.classList.add('tos-app-browser-loading');
    frame.src = target;
    renderNav();
  }

  function step(delta) {
    const nextIndex = historyIndex + delta;
    if (nextIndex < 0 || nextIndex >= history.length) return;
    historyIndex = nextIndex;
    navigate(history[historyIndex], false);
  }

  frame.addEventListener('load', () => {
    statusEl.textContent = '';
    frame.classList.remove('tos-app-browser-loading');
    // Best effort: reflect in-frame navigation when same-origin allows it.
    try {
      const href = frame.contentWindow && frame.contentWindow.location.href;
      if (href && href !== 'about:blank' && href !== history[historyIndex]) {
        addressInput.value = href;
      }
    } catch (_) { /* cross-origin: keep the address we navigated to */ }
  });

  addressInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); navigate(addressInput.value); }
  });

  const contentEl = h('div', 'tos-app tos-app-browser', null, {
    style: 'display:flex;flex-direction:column;gap:10px;padding:14px;height:100%;box-sizing:border-box;',
    children: [
      h('div', 'tos-app-toolbar tos-app-browser-bar', null, {
        style: 'display:flex;gap:8px;align-items:center;',
        children: [
          backBtn,
          forwardBtn,
          reloadBtn,
          addressInput,
          btn('Go', 'tos-app-btn tos-app-btn-primary', () => navigate(addressInput.value)),
          statusEl,
        ],
      }),
      h('div', 'tos-app-browser-links', null, {
        style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;',
        children: [
          h('span', 'tos-app-note', 'Quick links:', { style: 'font-size:13px;opacity:.7;' }),
          ...quickLinks.map(([label, url]) => btn(label, 'tos-app-btn tos-app-browser-link', () => navigate(url))),
        ],
      }),
      frame,
      h('div', 'tos-app-note', 'Note: some sites refuse to be embedded in another page (via X-Frame-Options / CSP) and will show blank here — that is the site’s choice, not a TidalOS bug. Open such sites in a regular browser tab.', {
        style: 'font-size:12px;opacity:.7;',
      }),
    ],
  });

  renderNav();
  return { title: 'Browser', icon: '🌐', contentEl, width: 920, height: 640 };
}

/* ------------------------------------------------------------------ */
/* 5. Photos                                                           */
/* ------------------------------------------------------------------ */

function sampleScenes() {
  const scenes = [
    ['Lagoon', '#0ea5a4', '#164e63', '#a7f3d0', 'M0 210 Q 120 160 240 205 T 480 200 V300 H0 Z'],
    ['Dusk', '#f59e0b', '#7c2d12', '#fde68a', 'M0 225 Q 160 175 320 220 T 480 215 V300 H0 Z'],
    ['Forest', '#22c55e', '#14532d', '#bbf7d0', 'M0 240 L90 150 L170 240 L250 130 L340 240 L410 160 L480 240 V300 H0 Z'],
    ['Rain', '#38bdf8', '#1e3a8a', '#e0f2fe', 'M0 235 Q 120 205 240 232 T 480 228 V300 H0 Z'],
    ['Coral', '#fb7185', '#881337', '#ffe4e6', 'M0 215 Q 140 255 280 212 T 480 220 V300 H0 Z'],
    ['Night tide', '#6366f1', '#111827', '#e0e7ff', 'M0 228 Q 120 190 240 225 T 480 218 V300 H0 Z'],
  ];
  return scenes.map(([name, top, bottom, sun, path]) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300">`
      + `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">`
      + `<stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient></defs>`
      + `<rect width="480" height="300" fill="url(#g)"/>`
      + `<circle cx="378" cy="72" r="34" fill="${sun}" opacity="0.9"/>`
      + `<path d="${path}" fill="${bottom}" opacity="0.55"/>`
      + `<text x="24" y="272" font-family="sans-serif" font-size="22" fill="#ffffff" opacity="0.92">${name}</text></svg>`;
    return {
      id: `sample:${name}`,
      name: `${name} (sample)`,
      src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
      sample: true,
    };
  });
}

export function createPhotosApp(ctx, _args) {
  let items = [];
  let samples = sampleScenes();
  let selected = null;
  let loading = true;
  let loadError = '';

  const body = h('div', 'tos-app-photos-body', null, { style: 'flex:1;overflow-y:auto;' });
  const statusEl = h('span', 'tos-app-status tos-app-note', '', { style: 'font-size:13px;opacity:.8;' });

  function visibleItems() {
    return items.length ? items : samples;
  }

  function render() {
    clearEl(body);
    if (loading) {
      body.appendChild(h('div', 'tos-app-empty tos-app-note', 'Loading pictures…', { style: 'padding:24px;text-align:center;opacity:.7;' }));
      return;
    }
    if (selected) {
      const item = selected;
      body.appendChild(h('div', 'tos-app-photos-viewer', null, {
        style: 'display:flex;flex-direction:column;gap:12px;align-items:center;',
        children: [
          h('img', 'tos-app-photos-viewer-img', null, {
            props: { src: item.src, alt: item.name },
            style: 'max-width:100%;max-height:440px;object-fit:contain;border-radius:12px;background:rgba(127,127,127,.15);',
          }),
          h('div', 'tos-app-label', item.name, { style: 'font-weight:600;word-break:break-all;text-align:center;' }),
          h('div', 'tos-app-row', null, {
            style: 'display:flex;gap:8px;',
            children: [
              btn('← Back to grid', 'tos-app-btn', () => { selected = null; render(); }),
              btn('🗑 Delete', 'tos-app-btn tos-app-btn-danger', () => deleteItem(item)),
            ],
          }),
        ],
      }));
      return;
    }
    const list = visibleItems();
    if (!items.length) {
      body.appendChild(h('div', 'tos-app-note', 'No pictures in Pictures yet — showing built-in sample scenes. Paint something and save it to Pictures to see it here.', {
        style: 'font-size:13px;opacity:.75;margin-bottom:12px;',
      }));
    }
    if (loadError) {
      body.appendChild(h('div', 'tos-app-note', loadError, { style: 'font-size:13px;opacity:.75;margin-bottom:12px;' }));
    }
    if (!list.length) {
      body.appendChild(h('div', 'tos-app-empty tos-app-note', 'Nothing to show.', { style: 'padding:24px;text-align:center;opacity:.7;' }));
      return;
    }
    const grid = h('div', 'tos-app-photos-grid', null, {
      style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:14px;',
    });
    for (const item of list) {
      const thumb = btn('', 'tos-app-photo', () => { selected = item; render(); }, {
        title: item.name,
        style: 'cursor:pointer;padding:0;border:1px solid rgba(127,127,127,.35);border-radius:12px;overflow:hidden;background:rgba(127,127,127,.10);color:inherit;font:inherit;text-align:left;',
      });
      appendAll(thumb, [
        h('img', 'tos-app-photo-img', null, {
          props: { src: item.src, alt: item.name, loading: 'lazy' },
          style: 'width:100%;height:112px;object-fit:cover;display:block;background:rgba(127,127,127,.2);',
        }),
        h('span', 'tos-app-photo-name', item.name, {
          style: 'display:block;padding:7px 9px;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;',
        }),
      ]);
      grid.appendChild(thumb);
    }
    body.appendChild(grid);
  }

  async function deleteItem(item) {
    if (item.sample) {
      samples = samples.filter((s) => s.id !== item.id);
      selected = null;
      statusEl.textContent = `Removed sample “${item.name}” for this session.`;
      render();
      return;
    }
    try {
      await fsDeleteNode(ctx, item.id);
      items = items.filter((i) => i.id !== item.id);
      selected = null;
      statusEl.textContent = `Deleted ${item.name}.`;
      notify(ctx, `Deleted ${item.name}`);
      render();
    } catch (e) {
      statusEl.textContent = `Could not delete ${item.name}: ${e && e.message ? e.message : e}`;
    }
  }

  async function load() {
    loading = true;
    loadError = '';
    render();
    try {
      const pictures = await fsFindFolder(ctx, 'Pictures');
      const folderId = pictures ? nodeId(pictures) : await fsRootId(ctx);
      const files = await fsCollectFiles(ctx, folderId);
      items = files
        .filter(isImageNode)
        .map((node) => ({ id: nodeId(node), name: nodeName(node) || 'Untitled image', src: imageSrcForNode(node), sample: false }))
        .filter((item) => item.src);
      if (!pictures && !items.length) {
        loadError = 'No Pictures folder was found in the file system.';
      }
    } catch (e) {
      items = [];
      loadError = `Could not read Pictures: ${e && e.message ? e.message : e}`;
    } finally {
      loading = false;
      if (selected && !visibleItems().some((i) => i.id === selected.id)) selected = null;
      statusEl.textContent = items.length ? `${items.length} picture${items.length === 1 ? '' : 's'} in Pictures` : '';
      render();
    }
  }

  const contentEl = h('div', 'tos-app tos-app-photos', null, {
    style: 'display:flex;flex-direction:column;gap:12px;padding:16px;height:100%;box-sizing:border-box;',
    children: [
      h('div', 'tos-app-toolbar', null, {
        style: 'display:flex;gap:10px;align-items:center;',
        children: [
          btn('↻ Refresh', 'tos-app-btn', () => load()),
          statusEl,
        ],
      }),
      body,
    ],
  });

  load();
  return { title: 'Photos', icon: '🖼️', contentEl, width: 780, height: 580 };
}

/* ------------------------------------------------------------------ */
/* 6. Music — fully generated WebAudio ambience, no external files     */
/* ------------------------------------------------------------------ */

const MUSIC_TRACKS = [
  {
    id: 'lagoon', name: 'Lagoon', desc: 'Slow Cmaj7 pads and glassy arpeggios over soft water noise.',
    wave: 'sine', chordSeconds: 6, beatMs: 900, padGain: 0.055, arpGain: 0.05,
    noiseGain: 0.012, noiseFreq: 700,
    chords: [[130.81, 196.0, 246.94, 329.63], [110.0, 164.81, 261.63, 392.0],
             [87.31, 174.61, 220.0, 349.23], [98.0, 196.0, 293.66, 493.88]],
    scale: [523.25, 587.33, 659.25, 783.99, 987.77, 1046.5],
  },
  {
    id: 'dusk', name: 'Dusk', desc: 'Warm Am7 / Fmaj7 triangle pads, unhurried and low.',
    wave: 'triangle', chordSeconds: 7, beatMs: 1200, padGain: 0.06, arpGain: 0.035,
    noiseGain: 0.006, noiseFreq: 420,
    chords: [[110.0, 164.81, 261.63, 392.0], [87.31, 130.81, 220.0, 329.63],
             [130.81, 196.0, 246.94, 329.63], [98.0, 146.83, 293.66, 349.23]],
    scale: [440.0, 523.25, 659.25, 783.99, 880.0],
  },
  {
    id: 'forest', name: 'Forest', desc: 'G-major pads with occasional bird-like chirps and leaf noise.',
    wave: 'sine', chordSeconds: 5, beatMs: 750, padGain: 0.045, arpGain: 0.04,
    noiseGain: 0.018, noiseFreq: 1800, chirps: true,
    chords: [[98.0, 196.0, 246.94, 293.66], [82.41, 164.81, 246.94, 329.63],
             [87.31, 174.61, 261.63, 349.23], [73.42, 146.83, 220.0, 293.66]],
    scale: [587.33, 659.25, 783.99, 880.0, 1174.66],
  },
  {
    id: 'rain', name: 'Rain', desc: 'Filtered rainfall noise with sparse D-minor piano-like notes.',
    wave: 'sine', chordSeconds: 8, beatMs: 1400, padGain: 0.035, arpGain: 0.055,
    noiseGain: 0.09, noiseFreq: 1100,
    chords: [[73.42, 146.83, 174.61, 220.0], [87.31, 130.81, 174.61, 261.63],
             [65.41, 130.81, 196.0, 261.63], [98.0, 146.83, 220.0, 293.66]],
    scale: [587.33, 698.46, 880.0, 1046.5, 1174.66],
  },
];

export function createMusicApp(ctx, _args) {
  let track = MUSIC_TRACKS[0];
  let audioCtx = null;
  let master = null;
  let analyser = null;
  let noiseSource = null;
  let noiseGainNode = null;
  let padNodes = [];
  let padTimer = null;
  let arpTimer = null;
  let elapsedTimer = null;
  let rafId = null;
  let playing = false;
  let chordIndex = 0;
  let arpStep = 0;
  let elapsedSeconds = 0;
  let closed = false;
  let volume = Math.min(1, Math.max(0, Number(settingsGet(ctx, 'musicVolume', 0.7)) || 0.7));

  const nowEl = h('div', 'tos-app-music-now', 'Nothing playing yet — pick a mood and press play.', {
    style: 'font-size:14px;opacity:.85;',
  });
  const elapsedEl = h('span', 'tos-app-note', '0:00', { style: 'font-size:13px;opacity:.75;min-width:40px;' });
  const playBtn = btn('▶ Play', 'tos-app-btn tos-app-btn-primary tos-app-music-play', () => {
    if (playing) pause();
    else play();
  }, { style: 'cursor:pointer;padding:10px 22px;border-radius:999px;border:1px solid rgba(127,127,127,.45);background:rgba(20,184,166,.25);color:inherit;font:inherit;font-weight:650;' });

  const viz = h('canvas', 'tos-app-music-visualizer', null, {
    props: { width: 520, height: 110 },
    attrs: { 'aria-hidden': 'true' },
    style: 'width:100%;height:110px;display:block;border-radius:12px;background:rgba(127,127,127,.12);',
  });
  const vizCtx = viz.getContext ? viz.getContext('2d') : null;

  function drawIdle() {
    if (!vizCtx) return;
    const { width, height } = viz;
    vizCtx.clearRect(0, 0, width, height);
    vizCtx.fillStyle = 'rgba(20,184,166,.55)';
    const bars = 36;
    const barW = width / bars;
    for (let i = 0; i < bars; i += 1) {
      const hgt = 10 + (Math.sin(i * 0.7) * 0.5 + 0.5) * 26;
      vizCtx.fillRect(i * barW + 2, height - hgt, barW - 4, hgt);
    }
  }

  function drawVisualizer() {
    if (!vizCtx || !analyser || !playing || closed) return;
    const data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(data);
    const { width, height } = viz;
    vizCtx.clearRect(0, 0, width, height);
    const bars = 36;
    const barW = width / bars;
    for (let i = 0; i < bars; i += 1) {
      const v = data[Math.floor((i / bars) * data.length * 0.72)] / 255;
      const hgt = Math.max(4, v * (height - 8));
      vizCtx.fillStyle = `hsl(${168 + i * 2} 75% ${42 + v * 22}%)`;
      vizCtx.fillRect(i * barW + 2, height - hgt, barW - 4, hgt);
    }
    rafId = requestAnimationFrame(drawVisualizer);
  }

  function ensureAudio() {
    if (audioCtx) return true;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) {
      nowEl.textContent = 'WebAudio is not supported in this browser.';
      return false;
    }
    audioCtx = new AC();
    master = audioCtx.createGain();
    master.gain.value = volume;
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.82;
    master.connect(analyser);
    analyser.connect(audioCtx.destination);
    return true;
  }

  function playPadChord() {
    if (!audioCtx || !master) return;
    const now = audioCtx.currentTime;
    const chord = track.chords[chordIndex % track.chords.length];
    chordIndex += 1;
    for (const freq of chord) {
      const osc = audioCtx.createOscillator();
      osc.type = track.wave;
      osc.frequency.value = freq;
      const gain = audioCtx.createGain();
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(track.padGain, now + 1.6);
      gain.gain.setValueAtTime(track.padGain, now + track.chordSeconds - 1.4);
      gain.gain.linearRampToValueAtTime(0, now + track.chordSeconds + 0.4);
      osc.connect(gain);
      gain.connect(master);
      osc.start(now);
      osc.stop(now + track.chordSeconds + 0.6);
      padNodes.push(osc);
      osc.onended = () => { padNodes = padNodes.filter((n) => n !== osc); };
    }
  }

  function playArpNote() {
    if (!audioCtx || !master) return;
    const now = audioCtx.currentTime;
    // Deterministic wandering pattern so it feels composed, not random mush.
    const pattern = [0, 2, 4, 3, 5, 4, 2, 1, 3, 5, 4, 2];
    const idx = pattern[arpStep % pattern.length] % track.scale.length;
    arpStep += 1;
    if (arpStep % 5 === 4) return; // breathing room
    const osc = audioCtx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = track.scale[idx];
    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(track.arpGain, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.6);
    osc.connect(gain);
    gain.connect(master);
    osc.start(now);
    osc.stop(now + 1.8);

    if (track.chirps && arpStep % 7 === 3) {
      const chirp = audioCtx.createOscillator();
      chirp.type = 'sine';
      const base = 2200 + (arpStep % 4) * 320;
      chirp.frequency.setValueAtTime(base, now + 0.1);
      chirp.frequency.exponentialRampToValueAtTime(base * 1.35, now + 0.22);
      chirp.frequency.exponentialRampToValueAtTime(base * 0.9, now + 0.34);
      const chirpGain = audioCtx.createGain();
      chirpGain.gain.setValueAtTime(0, now + 0.1);
      chirpGain.gain.linearRampToValueAtTime(0.018, now + 0.16);
      chirpGain.gain.linearRampToValueAtTime(0, now + 0.38);
      chirp.connect(chirpGain);
      chirpGain.connect(master);
      chirp.start(now + 0.1);
      chirp.stop(now + 0.45);
    }
  }

  function startNoise() {
    const buffer = audioCtx.createBuffer(1, audioCtx.sampleRate * 2, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastSample = 0;
    for (let i = 0; i < data.length; i += 1) {
      const white = Math.random() * 2 - 1;
      lastSample = (lastSample + (0.03 * white)) / 1.03; // pinkish
      data[i] = lastSample * 3.2;
    }
    noiseSource = audioCtx.createBufferSource();
    noiseSource.buffer = buffer;
    noiseSource.loop = true;
    const filter = audioCtx.createBiquadFilter();
    filter.type = track.id === 'rain' ? 'bandpass' : 'lowpass';
    filter.frequency.value = track.noiseFreq;
    filter.Q.value = 0.6;
    noiseGainNode = audioCtx.createGain();
    noiseGainNode.gain.setValueAtTime(0, audioCtx.currentTime);
    noiseGainNode.gain.linearRampToValueAtTime(track.noiseGain, audioCtx.currentTime + 1.2);
    noiseSource.connect(filter);
    filter.connect(noiseGainNode);
    noiseGainNode.connect(master);
    noiseSource.start();
  }

  function stopSources() {
    if (padTimer) { clearInterval(padTimer); padTimer = null; }
    if (arpTimer) { clearInterval(arpTimer); arpTimer = null; }
    for (const osc of padNodes) {
      try { osc.stop(); } catch (_) { /* already stopped */ }
    }
    padNodes = [];
    if (noiseSource) {
      try { noiseSource.stop(); } catch (_) { /* already stopped */ }
      noiseSource = null;
    }
    noiseGainNode = null;
  }

  function startSources() {
    chordIndex = 0;
    arpStep = 0;
    startNoise();
    playPadChord();
    padTimer = setInterval(playPadChord, track.chordSeconds * 1000);
    playArpNote();
    arpTimer = setInterval(playArpNote, track.beatMs);
  }

  function renderPlayState() {
    playBtn.textContent = playing ? '⏸ Pause' : '▶ Play';
    nowEl.textContent = playing
      ? `Now playing: ${track.name} — ${track.desc}`
      : `Paused: ${track.name} — ${track.desc}`;
  }

  async function play() {
    if (closed || !ensureAudio()) return;
    try { await audioCtx.resume(); } catch (_) { /* ignore */ }
    stopSources();
    startSources();
    playing = true;
    renderPlayState();
    if (rafId) cancelAnimationFrame(rafId);
    drawVisualizer();
    if (!elapsedTimer) {
      elapsedTimer = setInterval(() => {
        if (!playing) return;
        elapsedSeconds += 1;
        const m = Math.floor(elapsedSeconds / 60);
        const s = String(elapsedSeconds % 60).padStart(2, '0');
        elapsedEl.textContent = `${m}:${s}`;
      }, 1000);
    }
  }

  function pause() {
    playing = false;
    stopSources();
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    if (audioCtx && audioCtx.state === 'running') audioCtx.suspend().catch(() => {});
    renderPlayState();
    drawIdle();
  }

  function stopAll() {
    closed = true;
    playing = false;
    stopSources();
    if (elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = null; }
    if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
    if (audioCtx) {
      const toClose = audioCtx;
      audioCtx = null;
      master = null;
      analyser = null;
      toClose.close().catch(() => {});
    }
  }

  const trackList = h('div', 'tos-app-music-tracks', null, {
    style: 'display:flex;flex-direction:column;gap:8px;',
  });
  function renderTracks() {
    clearEl(trackList);
    for (const t of MUSIC_TRACKS) {
      const active = t.id === track.id;
      const row = btn('', `tos-app-music-track${active ? ' tos-app-music-track-active' : ''}`, () => {
        const wasPlaying = playing;
        track = t;
        elapsedSeconds = 0;
        elapsedEl.textContent = '0:00';
        renderTracks();
        if (wasPlaying) play();
        else renderPlayState();
      }, {
        pressed: active,
        style: `cursor:pointer;text-align:left;padding:11px 14px;border-radius:12px;color:inherit;font:inherit;border:1px solid ${active ? 'rgba(20,184,166,.8)' : 'rgba(127,127,127,.35)'};background:${active ? 'rgba(20,184,166,.16)' : 'rgba(127,127,127,.08)'};`,
      });
      appendAll(row, [
        h('span', 'tos-app-music-track-name', `${active && playing ? '♪ ' : ''}${t.name}`, { style: 'display:block;font-weight:650;' }),
        h('span', 'tos-app-music-track-desc', t.desc, { style: 'display:block;font-size:12px;opacity:.7;margin-top:2px;' }),
      ]);
      trackList.appendChild(row);
    }
  }
  renderTracks();
  drawIdle();

  const volumeSlider = h('input', 'tos-app-range', null, {
    props: { type: 'range', min: 0, max: 100, step: 1, value: Math.round(volume * 100) },
    attrs: { 'aria-label': 'Volume' },
    style: 'flex:1;cursor:pointer;',
    on: {
      input: () => {
        volume = Number(volumeSlider.value) / 100;
        settingsSet(ctx, 'musicVolume', volume);
        if (master && audioCtx) master.gain.setTargetAtTime(volume, audioCtx.currentTime, 0.05);
      },
    },
  });

  const soundOffNote = settingsGet(ctx, ['soundOn', 'sound', 'soundEnabled'], true) === false
    ? h('div', 'tos-app-note', 'System sound is off in Settings — pressing play here will still play this app.', { style: 'font-size:12px;opacity:.7;' })
    : null;

  const contentEl = h('div', 'tos-app tos-app-music', null, {
    style: 'display:flex;flex-direction:column;gap:14px;padding:16px;height:100%;box-sizing:border-box;overflow-y:auto;',
    children: [
      viz,
      nowEl,
      h('div', 'tos-app-row', null, {
        style: 'display:flex;align-items:center;gap:14px;',
        children: [
          playBtn,
          elapsedEl,
          h('span', 'tos-app-label', 'Volume', { style: 'font-size:13px;' }),
          volumeSlider,
        ],
      }),
      trackList,
      soundOffNote,
      h('div', 'tos-app-note', 'Every sound here is generated live with WebAudio — no audio files are loaded.', { style: 'font-size:12px;opacity:.65;' }),
    ],
  });

  return {
    title: 'Music', icon: '🎵', contentEl, width: 560, height: 600,
    onClose: stopAll,
  };
}

/* ------------------------------------------------------------------ */
/* 7. Clock / Calendar / Stopwatch / Timer                             */
/* ------------------------------------------------------------------ */

function pad2(n) { return String(n).padStart(2, '0'); }

function formatClockTime(date, use24h, withSeconds = true) {
  let hours = date.getHours();
  const minutes = pad2(date.getMinutes());
  const seconds = pad2(date.getSeconds());
  if (use24h) return withSeconds ? `${pad2(hours)}:${minutes}:${seconds}` : `${pad2(hours)}:${minutes}`;
  const suffix = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return withSeconds ? `${hours}:${minutes}:${seconds} ${suffix}` : `${hours}:${minutes} ${suffix}`;
}

function formatDuration(ms, showTenths = false) {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const base = hours > 0
    ? `${hours}:${pad2(minutes)}:${pad2(seconds)}`
    : `${pad2(minutes)}:${pad2(seconds)}`;
  return showTenths ? `${base}.${Math.floor((ms % 1000) / 100)}` : base;
}

export function createClockApp(ctx, _args) {
  let activeTab = 'clock';
  let closed = false;
  let wasConnected = false;

  /* Clock face */
  const timeEl = h('div', 'tos-app-clock-time', '--:--:--', {
    style: 'font-size:52px;font-weight:650;text-align:center;line-height:1.1;font-variant-numeric:tabular-nums;',
  });
  const dateEl = h('div', 'tos-app-clock-date', '', { style: 'text-align:center;opacity:.75;' });

  /* Calendar */
  const today = new Date();
  let calYear = today.getFullYear();
  let calMonth = today.getMonth();
  const calTitle = h('div', 'tos-app-label', '', { style: 'font-weight:650;font-size:16px;flex:1;text-align:center;' });
  const calGrid = h('div', 'tos-app-calendar-grid', null, {
    style: 'display:grid;grid-template-columns:repeat(7,1fr);gap:4px;text-align:center;',
  });
  function renderCalendar() {
    const first = new Date(calYear, calMonth, 1);
    calTitle.textContent = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    clearEl(calGrid);
    for (const day of ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']) {
      calGrid.appendChild(h('div', 'tos-app-calendar-head', day, { style: 'font-size:12px;font-weight:650;opacity:.6;padding:4px 0;' }));
    }
    const startOffset = first.getDay();
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const daysInPrev = new Date(calYear, calMonth, 0).getDate();
    const now = new Date();
    for (let cell = 0; cell < 42; cell += 1) {
      let dayNum;
      let other = false;
      let cellDate;
      if (cell < startOffset) {
        dayNum = daysInPrev - startOffset + cell + 1;
        other = true;
        cellDate = new Date(calYear, calMonth - 1, dayNum);
      } else if (cell >= startOffset + daysInMonth) {
        dayNum = cell - startOffset - daysInMonth + 1;
        other = true;
        cellDate = new Date(calYear, calMonth + 1, dayNum);
      } else {
        dayNum = cell - startOffset + 1;
        cellDate = new Date(calYear, calMonth, dayNum);
      }
      const isToday = cellDate.getFullYear() === now.getFullYear()
        && cellDate.getMonth() === now.getMonth()
        && cellDate.getDate() === now.getDate();
      calGrid.appendChild(h('div',
        `tos-app-calendar-day${isToday ? ' tos-app-calendar-today' : ''}${other ? ' tos-app-calendar-other' : ''}`,
        String(dayNum), {
          style: `padding:7px 0;border-radius:9px;font-size:14px;${other ? 'opacity:.35;' : ''}${isToday ? 'background:rgba(20,184,166,.35);font-weight:700;' : ''}`,
          attrs: isToday ? { 'aria-current': 'date' } : undefined,
        }));
    }
  }
  const calendarPanel = h('div', 'tos-app-calendar', null, {
    style: 'display:flex;flex-direction:column;gap:10px;',
    children: [
      h('div', 'tos-app-row', null, {
        style: 'display:flex;align-items:center;gap:8px;',
        children: [
          btn('←', 'tos-app-btn', () => {
            calMonth -= 1;
            if (calMonth < 0) { calMonth = 11; calYear -= 1; }
            renderCalendar();
          }, { title: 'Previous month' }),
          calTitle,
          btn('Today', 'tos-app-btn', () => {
            const now = new Date();
            calYear = now.getFullYear();
            calMonth = now.getMonth();
            renderCalendar();
          }),
          btn('→', 'tos-app-btn', () => {
            calMonth += 1;
            if (calMonth > 11) { calMonth = 0; calYear += 1; }
            renderCalendar();
          }, { title: 'Next month' }),
        ],
      }),
      calGrid,
    ],
  });
  renderCalendar();

  /* Stopwatch */
  let swRunning = false;
  let swStartedAt = 0;
  let swAccumulated = 0;
  let lapCount = 0;
  const swTimeEl = h('div', 'tos-app-stopwatch-time', '00:00.0', {
    style: 'font-size:44px;font-weight:650;text-align:center;font-variant-numeric:tabular-nums;',
  });
  const lapsEl = h('div', 'tos-app-laps', null, {
    style: 'display:flex;flex-direction:column;gap:3px;font-size:14px;max-height:150px;overflow-y:auto;font-variant-numeric:tabular-nums;',
  });
  const swToggleBtn = btn('▶ Start', 'tos-app-btn tos-app-btn-primary', () => {
    if (swRunning) {
      swAccumulated += Date.now() - swStartedAt;
      swRunning = false;
      swToggleBtn.textContent = '▶ Resume';
    } else {
      swStartedAt = Date.now();
      swRunning = true;
      swToggleBtn.textContent = '⏸ Pause';
    }
  });
  const stopwatchPanel = h('div', 'tos-app-stopwatch', null, {
    style: 'display:flex;flex-direction:column;gap:14px;',
    children: [
      swTimeEl,
      h('div', 'tos-app-row', null, {
        style: 'display:flex;gap:8px;justify-content:center;',
        children: [
          swToggleBtn,
          btn('Lap', 'tos-app-btn', () => {
            const elapsed = swAccumulated + (swRunning ? Date.now() - swStartedAt : 0);
            if (!elapsed) return;
            lapCount += 1;
            lapsEl.insertBefore(
              h('div', '', `Lap ${lapCount} — ${formatDuration(elapsed, true)}`, { style: 'text-align:center;opacity:.85;' }),
              lapsEl.firstChild,
            );
          }),
          btn('Reset', 'tos-app-btn', () => {
            swRunning = false;
            swAccumulated = 0;
            lapCount = 0;
            swToggleBtn.textContent = '▶ Start';
            swTimeEl.textContent = '00:00.0';
            clearEl(lapsEl);
          }),
        ],
      }),
      lapsEl,
    ],
  });

  /* Timer */
  let timerEndsAt = 0;
  let timerRemaining = 5 * 60 * 1000;
  let timerRunning = false;
  let timerFired = false;
  let beepCtx = null;
  const timerTimeEl = h('div', 'tos-app-timer-time', formatDuration(timerRemaining), {
    style: 'font-size:44px;font-weight:650;text-align:center;font-variant-numeric:tabular-nums;',
  });
  const timerStatus = h('div', 'tos-app-status tos-app-note', '', { style: 'text-align:center;font-size:13px;opacity:.8;min-height:1.2em;' });
  const minutesInput = h('input', 'tos-app-input', null, {
    props: { type: 'number', min: 0, max: 999, value: 5 },
    attrs: { 'aria-label': 'Timer minutes' },
    style: 'width:72px;padding:7px;border-radius:8px;border:1px solid rgba(127,127,127,.45);background:rgba(127,127,127,.10);color:inherit;font:inherit;text-align:center;',
  });
  const secondsInput = h('input', 'tos-app-input', null, {
    props: { type: 'number', min: 0, max: 59, value: 0 },
    attrs: { 'aria-label': 'Timer seconds' },
    style: 'width:72px;padding:7px;border-radius:8px;border:1px solid rgba(127,127,127,.45);background:rgba(127,127,127,.10);color:inherit;font:inherit;text-align:center;',
  });

  function ensureBeepCtx() {
    if (beepCtx) return beepCtx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    beepCtx = new AC();
    return beepCtx;
  }

  function beep() {
    const ac = ensureBeepCtx();
    if (!ac) return;
    ac.resume().catch(() => {});
    for (let i = 0; i < 3; i += 1) {
      const start = ac.currentTime + i * 0.32;
      const osc = ac.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 880;
      const gain = ac.createGain();
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.22, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.26);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(start);
      osc.stop(start + 0.3);
    }
  }

  function setTimerFromInputs() {
    const mins = Math.max(0, Number(minutesInput.value) || 0);
    const secs = Math.min(59, Math.max(0, Number(secondsInput.value) || 0));
    timerRemaining = (mins * 60 + secs) * 1000;
    timerFired = false;
    timerTimeEl.textContent = formatDuration(timerRemaining);
  }
  minutesInput.addEventListener('change', () => { if (!timerRunning) setTimerFromInputs(); });
  secondsInput.addEventListener('change', () => { if (!timerRunning) setTimerFromInputs(); });

  const timerToggleBtn = btn('▶ Start timer', 'tos-app-btn tos-app-btn-primary', () => {
    if (timerRunning) {
      timerRemaining = Math.max(0, timerEndsAt - Date.now());
      timerRunning = false;
      timerToggleBtn.textContent = '▶ Resume timer';
      timerStatus.textContent = 'Paused.';
      return;
    }
    if (timerRemaining <= 0) setTimerFromInputs();
    if (timerRemaining <= 0) {
      timerStatus.textContent = 'Set a duration first.';
      return;
    }
    ensureBeepCtx(); // create/resume inside the click so the beep is allowed later
    if (beepCtx) beepCtx.resume().catch(() => {});
    timerEndsAt = Date.now() + timerRemaining;
    timerRunning = true;
    timerFired = false;
    timerToggleBtn.textContent = '⏸ Pause timer';
    timerStatus.textContent = 'Counting down…';
  });

  const timerPanel = h('div', 'tos-app-timer', null, {
    style: 'display:flex;flex-direction:column;gap:14px;',
    children: [
      timerTimeEl,
      h('div', 'tos-app-row', null, {
        style: 'display:flex;gap:8px;align-items:center;justify-content:center;flex-wrap:wrap;',
        children: [minutesInput, h('span', 'tos-app-label', 'min'), secondsInput, h('span', 'tos-app-label', 'sec')],
      }),
      h('div', 'tos-app-row', null, {
        style: 'display:flex;gap:8px;justify-content:center;flex-wrap:wrap;',
        children: [1, 5, 10, 25].map((mins) => btn(`${mins} min`, 'tos-app-btn', () => {
          if (timerRunning) return;
          minutesInput.value = mins;
          secondsInput.value = 0;
          setTimerFromInputs();
        })),
      }),
      h('div', 'tos-app-row', null, {
        style: 'display:flex;gap:8px;justify-content:center;',
        children: [
          timerToggleBtn,
          btn('Reset', 'tos-app-btn', () => {
            timerRunning = false;
            timerToggleBtn.textContent = '▶ Start timer';
            timerStatus.textContent = '';
            setTimerFromInputs();
          }),
        ],
      }),
      timerStatus,
    ],
  });

  /* Tabs + panels */
  const clockPanel = h('div', '', null, {
    style: 'display:flex;flex-direction:column;gap:8px;padding:18px 0 6px;',
    children: [timeEl, dateEl],
  });
  const panels = { clock: clockPanel, calendar: calendarPanel, stopwatch: stopwatchPanel, timer: timerPanel };
  const panelHost = h('div', '', null, { style: 'flex:1;overflow-y:auto;' });
  const tabsEl = h('div', 'tos-app-clock-tabs tos-app-segmented', null, {
    style: 'display:flex;gap:4px;padding:3px;border-radius:10px;background:rgba(127,127,127,.16);',
  });
  function renderTabs() {
    clearEl(tabsEl);
    for (const [id, label] of [['clock', 'Clock'], ['calendar', 'Calendar'], ['stopwatch', 'Stopwatch'], ['timer', 'Timer']]) {
      const active = id === activeTab;
      tabsEl.appendChild(btn(label, `tos-app-clock-tab${active ? ' tos-app-clock-tab-active' : ''}`, () => {
        activeTab = id;
        renderTabs();
        clearEl(panelHost);
        panelHost.appendChild(panels[id]);
        if (id === 'calendar') renderCalendar();
      }, {
        pressed: active,
        style: `cursor:pointer;flex:1;padding:7px 4px;border-radius:8px;border:none;font:inherit;color:inherit;background:${active ? 'rgba(127,127,127,.45)' : 'transparent'};font-weight:${active ? '650' : '400'};`,
      }));
    }
  }
  renderTabs();
  panelHost.appendChild(clockPanel);

  const contentEl = h('div', 'tos-app tos-app-clock', null, {
    style: 'display:flex;flex-direction:column;gap:14px;padding:16px;height:100%;box-sizing:border-box;',
    children: [tabsEl, panelHost],
  });

  let lastDay = new Date().getDate();
  function tick() {
    if (closed) return;
    if (contentEl.isConnected) wasConnected = true;
    else if (wasConnected) { onClose(); return; } // window removed without onClose
    const now = new Date();
    const use24h = !!settingsGet(ctx, ['clock24', 'clock24h', 'use24Hour', 'use24h'], false);
    timeEl.textContent = formatClockTime(now, use24h);
    dateEl.textContent = now.toLocaleDateString(undefined, {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });
    if (now.getDate() !== lastDay) {
      lastDay = now.getDate();
      renderCalendar();
    }
    if (swRunning) {
      swTimeEl.textContent = formatDuration(swAccumulated + (Date.now() - swStartedAt), true);
    }
    if (timerRunning) {
      timerRemaining = Math.max(0, timerEndsAt - Date.now());
      timerTimeEl.textContent = formatDuration(Math.ceil(timerRemaining / 1000) * 1000);
      if (timerRemaining <= 0 && !timerFired) {
        timerFired = true;
        timerRunning = false;
        timerToggleBtn.textContent = '▶ Start timer';
        timerStatus.textContent = '⏰ Time is up!';
        beep();
        notify(ctx, 'Timer finished');
      }
    }
  }
  tick();
  const interval = setInterval(tick, 100);

  function onClose() {
    if (closed) return;
    closed = true;
    clearInterval(interval);
    if (beepCtx) {
      const toClose = beepCtx;
      beepCtx = null;
      toClose.close().catch(() => {});
    }
  }

  return { title: 'Clock', icon: '🕐', contentEl, width: 520, height: 600, onClose };
}

/* ------------------------------------------------------------------ */
/* Registry                                                            */
/* ------------------------------------------------------------------ */

export const EXTRA_APP_DEFINITIONS = [
  { id: 'calculator', title: 'Calculator', icon: '🧮', factory: createCalculatorApp },
  { id: 'settings', title: 'Settings', icon: '⚙️', factory: createSettingsApp },
  { id: 'paint', title: 'Paint', icon: '🎨', factory: createPaintApp },
  { id: 'browser', title: 'Browser', icon: '🌐', factory: createBrowserApp },
  { id: 'photos', title: 'Photos', icon: '🖼️', factory: createPhotosApp },
  { id: 'music', title: 'Music', icon: '🎵', factory: createMusicApp },
  { id: 'clock', title: 'Clock', icon: '🕐', factory: createClockApp },
];

function looksLikeCtx(value) {
  return !!value && typeof value === 'object'
    && ('FS' in value || 'Settings' in value || 'wm' in value || 'openApp' in value || 'notify' in value);
}

export function registerExtraApps(registry, ctx) {
  const definitions = EXTRA_APP_DEFINITIONS.map(({ id, title, icon, factory }) => {
    const build = (maybeCtx, args) => (looksLikeCtx(maybeCtx)
      ? factory(maybeCtx, args)
      : factory(ctx, maybeCtx));
    return { id, title, icon, create: build, factory: build, open: build };
  });

  if (!registry) return definitions;

  if (typeof registry.register === 'function') {
    for (const def of definitions) {
      try { registry.register(def.id, def); } catch (_) { registry.register(def); }
    }
  } else if (typeof registry.add === 'function' && !(registry instanceof Set)) {
    for (const def of definitions) {
      try { registry.add(def.id, def); } catch (_) { registry.add(def); }
    }
  } else if (typeof registry.set === 'function') {
    for (const def of definitions) registry.set(def.id, def);
  } else if (Array.isArray(registry)) {
    for (const def of definitions) {
      const existing = registry.findIndex((d) => d && d.id === def.id);
      if (existing >= 0) registry[existing] = def;
      else registry.push(def);
    }
  } else if (typeof registry === 'object') {
    for (const def of definitions) registry[def.id] = def;
  }
  return definitions;
}

export default registerExtraApps;
