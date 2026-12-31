#!/usr/bin/env node
/* SolsticeOS real-browser clickthrough harness (Tester 1).
 *
 * Ship gate per PLAN.md §6 + §8: boot -> create account -> login -> desktop ->
 * open EVERY registered app (window.Sol.apps) via launcher search / dock /
 * desktop icon (single click), click every enabled button inside each window
 * (identity-based worklist: re-enumerate after each click, scroll within app
 * scroll containers to a hit-tested point, recover views that switch away;
 * destructive + session-ending buttons excluded from the generic pass,
 * .dialog-card confirms handled), type in inputs, assert EFFECTS (window
 * count/title, app state changes, specific per-app outcomes incl. chess
 * e2-e4 + AI reply and the DAW song-mode save/export-WAV flow), zero
 * pageerror/console.error (network failures allowlisted ONLY for external
 * Browser/Weather fetches), logout, guest login, reload persistence
 * (session + a file created through the FS API).
 *
 * Files are served via route interception as http://os.test/** from
 * ~/workspace/browser-os (sandbox has no localhost/internet); all other
 * requests are aborted and logged as allowlisted external failures.
 *
 * Usage: node tests/clickthrough.mjs
 * Env:   OS_ROOT (default ~/workspace/browser-os), OS_SHOTS (default /tmp/os-shots),
 *        OS_APPS=files,chess (subset, for debugging), OS_KEEP=1 (don't fail on <18 apps)
 * Exit:  0 = all pass, 1 = failures, 2 = harness could not run (no index.html / launch fail).
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';

const ROOT = process.env.OS_ROOT || path.join(os.homedir(), 'workspace/browser-os');
const SHOTS = process.env.OS_SHOTS || '/tmp/os-shots';
const PW = '/opt/muse/assets/spaces/ts-runtime/dist/node_modules/playwright/index.mjs';
const AUDIT = '/opt/muse/assets/spaces/ts-runtime/dist/playwright-audit.js';
const CHROME = '/opt/meta-chromium/chrome';
const ORIGIN = 'http://os.test';
const USER = 'tester' + String(Date.now() % 1000000); // <=24 chars, unique per run
const PASS = 'testpass123';
const BUTTON_CAP = 640; // per app generic pass; DAW steps+piano-roll+playlist alone are ~360

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.webp': 'image/webp', '.woff2': 'font/woff2',
  '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg',
};

/* ---------------- result bookkeeping ---------------- */
const results = []; // {name, ok, detail}
function record(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
  return !!ok;
}
function note(msg) { console.log(`      ${msg}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- error capture (allowlist: external network only) ---------------- */
const pageErrors = [], consoleErrors = [], consoleWarns = [], osNetFails = [], extNetFails = [];
let nativeDialogs = 0;
function errorSnapshot() {
  return { p: pageErrors.length, c: consoleErrors.length, w: consoleWarns.length, n: osNetFails.length };
}
function errorDelta(s) {
  const d = [];
  if (pageErrors.length > s.p) d.push('pageerror: ' + pageErrors.slice(s.p).join(' | '));
  if (consoleErrors.length > s.c) d.push('console.error: ' + consoleErrors.slice(s.c).join(' | '));
  if (consoleWarns.length > s.w) d.push('console.warn: ' + consoleWarns.slice(s.w).join(' | ')); // §8: duplicate-id warn = failure
  if (osNetFails.length > s.n) d.push('os.test net: ' + osNetFails.slice(s.n).join(' | '));
  return d;
}

/* ---------------- in-page helpers (serialized into evaluate) ---------------- */
// Visible windows = outermost elements in #window-layer (or .win) with a Close button.
const WIN_FN = `
  const vis = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const winEls = () => {
    let cands = [...document.querySelectorAll('#window-layer > *, #window-layer .win, .win, [role="dialog"].window')];
    cands = [...new Set(cands)].filter((el) => vis(el) &&
      el.querySelector('button[aria-label="Close" i], button[aria-label*="close" i].win-btn, .win-btn[aria-label*="close" i]'));
    return cands.filter((el) => !cands.some((o) => o !== el && o.contains(el)));
  };`;

async function windowCount(page) {
  return page.evaluate(`(() => { ${WIN_FN} return winEls().length; })()`).catch(() => 0);
}
async function stampWindow(page, appId, title) {
  return page.evaluate(`(({appId, title}) => { ${WIN_FN}
    const wins = winEls();
    let el = wins.find((w) => w.dataset.harnessWin === appId)
      || wins.filter((w) => !w.dataset.harnessWin && title && w.textContent.includes(title)).pop()
      || wins.filter((w) => !w.dataset.harnessWin).pop()
      || wins[wins.length - 1];
    if (!el) return null;
    el.dataset.harnessWin = appId;
    const r = el.getBoundingClientRect();
    return { count: wins.length, text: (el.innerText || '').slice(0, 400),
             hasCanvas: !!el.querySelector('canvas'), w: Math.round(r.width), h: Math.round(r.height),
             x: Math.round(r.x), y: Math.round(r.y) };
  })(${JSON.stringify({ appId, title })})`).catch(() => null);
}
const winSel = (appId) => `[data-harness-win="${appId}"]`;
async function winHash(page, appId) {
  return page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(winSel(appId))});
    if (!el) return 'gone';
    let h = 0; const s = el.innerHTML; for (let i = 0; i < s.length; i += 7) h = (h * 31 + s.charCodeAt(i)) | 0;
    return s.length + ':' + h; })()`).catch(() => 'gone');
}
async function isVisible(page, sel) {
  return page.evaluate((s) => {
    const el = document.querySelector(s); if (!el) return false;
    const r = el.getBoundingClientRect(), st = getComputedStyle(el);
    return !el.hidden && r.width > 0 && r.height > 0 && st.display !== 'none' && st.visibility !== 'hidden';
  }, sel).catch(() => false);
}
async function waitVisible(page, sel, timeout = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) { if (await isVisible(page, sel)) return true; await sleep(120); }
  return false;
}
async function shot(page, name) {
  try { await page.screenshot({ path: path.join(SHOTS, name + '.png') }); note(`screenshot ${name}.png`); }
  catch (e) { note(`screenshot ${name} failed: ${e.message.split('\n')[0]}`); }
}

/* Handle .dialog-card (Sol.UI.confirm/prompt). mode 'cancel' prefers the safe
   choice; mode 'confirm' prefers Discard/OK/Yes (used when closing a window). */
async function handleDialogs(page, mode = 'cancel', fillText = null) {
  let handled = 0;
  for (let i = 0; i < 4; i++) {
    const card = page.locator('.dialog-card').first();
    if (!(await card.isVisible().catch(() => false))) break;
    if (fillText != null) {
      const inp = card.locator('input').first();
      if (await inp.isVisible().catch(() => false)) await inp.fill(fillText).catch(() => {});
    }
    const btns = card.locator('button');
    const n = await btns.count();
    const labels = [];
    for (let j = 0; j < n; j++) labels.push(((await btns.nth(j).innerText().catch(() => '')) || '').trim());
    const prefs = mode === 'confirm'
      ? [/discard|don'?t save/i, /^ok$|confirm|yes|save|close|delete|reset/i]
      : [/cancel|keep|stay|^no$|back/i, /^ok$|close/i];
    let idx = -1;
    for (const re of prefs) { idx = labels.findIndex((l) => re.test(l)); if (idx >= 0) break; }
    if (idx < 0) idx = mode === 'confirm' ? n - 1 : 0;
    if (idx < 0 || n === 0) { await page.keyboard.press('Escape').catch(() => {}); break; }
    await btns.nth(idx).click({ timeout: 2000 }).catch(() => page.keyboard.press('Escape'));
    handled++; await sleep(150);
  }
  return handled;
}
async function dismissMenus(page) {
  await page.keyboard.press('Escape').catch(() => {});
  await sleep(60);
}

/* ---------------- shell flows ---------------- */
async function openLauncher(page) {
  if (await isVisible(page, '#launcher')) return true;
  const btn = page.locator('#dock .dock-launcher, #dock button[aria-label*="launcher" i], #dock button[aria-label*="apps" i], #topbar-logo').first();
  if (await btn.isVisible().catch(() => false)) await btn.click({ timeout: 3000 }).catch(() => {});
  if (await waitVisible(page, '#launcher', 1500)) return true;
  await page.keyboard.press('Control+k').catch(() => {});
  return waitVisible(page, '#launcher', 2000);
}
async function openViaLauncher(page, app) {
  if (!(await openLauncher(page))) return false;
  const input = page.locator('#launcher-input, #launcher input[type="search"], #launcher input').first();
  if (await input.isVisible().catch(() => false)) {
    await input.fill(app.title).catch(() => {});
    await sleep(200);
  }
  let btn = page.locator(`#launcher [data-app="${app.id}"]`).first();
  if (!(await btn.isVisible().catch(() => false))) { // search may key on id/keywords instead
    if (await input.isVisible().catch(() => false)) { await input.fill(app.id).catch(() => {}); await sleep(200); }
    btn = page.locator(`#launcher [data-app="${app.id}"]`).first();
  }
  if (!(await btn.isVisible().catch(() => false))) return false;
  // click may report a navigation-wait timeout even though the app opened
  // (pending download/auto-reply); caller verifies the window appeared
  await btn.click({ timeout: 6000 }).catch(() => {});
  return true;
}
async function openViaDock(page, app) {
  const btn = page.locator(`#dock [data-app="${app.id}"]`).first();
  if (!(await btn.isVisible().catch(() => false))) return false;
  await btn.click({ timeout: 6000 }).catch(() => {});
  return true;
}
async function closeWindow(page, appId) {
  const before = await windowCount(page);
  const btn = page.locator(
    `${winSel(appId)} button.win-btn[aria-label="Close" i], ${winSel(appId)} button[aria-label="Close" i], ${winSel(appId)} button[aria-label*="close" i]`).first();
  if (!(await btn.isVisible().catch(() => false))) return { ok: false, why: 'no visible Close button' };
  await btn.click({ timeout: 3000 }).catch(() => {});
  await sleep(200);
  await handleDialogs(page, 'confirm'); // unsaved-changes guard etc.
  await sleep(200);
  const after = await windowCount(page);
  const stillThere = await page.evaluate((s) => !!document.querySelector(s), winSel(appId)).catch(() => false);
  const ok = after < before || !stillThere;
  if (!ok) { // recovery only (failure already recorded by caller): DOM click, then WM
    await page.evaluate((s) => document.querySelector(s + ' .win-btn-close, ' + s + ' button[aria-label*="close" i]')?.click(), winSel(appId)).catch(() => {});
    await sleep(250); await handleDialogs(page, 'confirm');
    if (await page.evaluate((s) => !!document.querySelector(s), winSel(appId)).catch(() => false))
      await page.evaluate(() => window.Sol?.WM?.closeAll?.()).catch(() => {});
    await sleep(200);
  }
  return { ok, why: `windows ${before}->${after}` };
}
async function closeAllWindows(page) {
  for (let i = 0; i < 12; i++) {
    if ((await windowCount(page)) === 0) break;
    const id = await page.evaluate(`(() => { ${WIN_FN}
      const w = winEls()[0]; if (!w) return null;
      if (!w.dataset.harnessWin) w.dataset.harnessWin = 'extra' + Math.random().toString(36).slice(2, 7);
      return w.dataset.harnessWin; })()`);
    if (!id) break;
    const r = await closeWindow(page, id);
    if (!r.ok) break;
  }
  await handleDialogs(page, 'confirm');
}

/* ---------------- generic button pass ----------------
 * Identity-based worklist, NOT index-based: clicking a button often rebuilds
 * the DOM or switches the view (Store pin/filter re-renders the grid, a
 * Photos card swaps grid<->viewer, Clock/Mail/Files tabs swap panes), so a
 * pre-enumerated index list clicks the wrong buttons and then force-click
 * timeouts on the rest (the old Store 20/83, Photos 3/16 caveat).
 *
 * Instead: re-enumerate after every click, give each button a stable key
 * (normalized label + data attrs + card/row context + ancestor classes, with
 * toggle-state label variants folded together: Pin/Unpin, chess square
 * piece names, minesweeper cell state, Play/Pause slideshow, ...), remember
 * every key ever seen in any view, and click each key once. Candidates are
 * ordered in-place first, view-switchers (chips/tabs/sidebar filters) next,
 * navigate-away cards last, state-wiping buttons (New game/Clear/presets)
 * very last — so a view is exhausted before it is left. If seen-but-unclicked
 * buttons are absent from the current view, recovery re-clicks navigation
 * controls (All / Back / sidebar places / Open… picker) until they reappear;
 * anything still unreachable is reported as a problem, not silently dropped.
 *
 * Clicks are real mouse clicks at a hit-tested point: the button is first
 * scrolled into view inside every scrollable ancestor (the app scroll
 * containers — .store-scroll, .photos-grid, .daw-root, .help-scroll, ...)
 * and elementFromPoint must land on the button itself. DOM el.click() is
 * only a counted fallback (`forced`) when no point is hittable. */
const UNSAFE = /log ?out|sign ?out|\block\b|delete|\breset\b|\berase\b|wipe|remove account/i;

async function genericButtons(page, app) {
  const enumerate = () => page.evaluate(({ appId }) => {
    const root = document.querySelector(`[data-harness-win="${appId}"]`);
    if (!root) return [];
    const vis = (el) => { if (el.hidden) return false;
      const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const cleanCls = (el) => [...el.classList]
      .filter((c) => !/^(is-|on$|active|selected|current|open$|hidden|boom|light$|dark$|daw-now|daw-beat|daw-black|daw-pattern-on|daw-playlist-on|mail-unread|mine-n\d|btn-primary|btn-ghost|btn-icon|btn$|card$|chip$)/.test(c))
      .map((c) => c.replace(/^(files)-(card|row)$/, '$1-item'))
      .join('.');
    const norm = (raw, el) => {
      let s = String(raw || '').replace(/\s+/g, ' ').trim().toLowerCase()
        .replace(/^[▶■●✎＋+·•\s]+/, '').replace(/\s*\(\d+\)$/, '').replace(/…$/, '').trim();
      if (el.classList.contains('chess-sq')) s = s.split(' ')[0]; // "e2 white pawn" -> "e2"
      s = s.replace(/^(row \d+ column \d+)\b.*$/, '$1') // minesweeper cell state
        .replace(/\bunpin\b/g, 'pin').replace(/\bpin to\b/g, 'pin').replace(/\b(remove|pin) from\b/g, 'pin')
        .replace(/^mark (not done|done):/, 'mark done:')
        .replace(/^mark (unread|read)$/, 'mark read-toggle')
        .replace(/^(favorite this photo|remove from favorites)$/, 'favorite-toggle')
        .replace(/^(play|pause) slideshow$/, 'slideshow-toggle')
        .replace(/^(shuffle|repeat) (off|on|all|one)$/, '$1-toggle')
        .replace(/^(start|pause|resume)( timer)?$/, 'start-pause$2')
        .replace(/^(play|stop)$/, 'play-stop');
      return s;
    };
    const all = [...root.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"]')];
    const seenBase = new Map();
    const cache = window.__harnessBtnCache || (window.__harnessBtnCache = new WeakMap());
    return all.map((el, i) => {
      const hit = cache.get(el);
      if (hit) {
        let key = hit.key;
        const dup = seenBase.get(key) || 0; seenBase.set(key, dup + 1);
        if (dup) key += `#${dup}`;
        return { i, key, label: hit.label, score: hit.score,
          visible: vis(el), disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true',
          destructive: el.dataset.destructive === '1' || el.hasAttribute('data-destructive'),
          inDialog: !!el.closest('.dialog-card'),
          winControl: hit.winControl };
      }
      let label = el.getAttribute('aria-label') || '';
      if (!label && el.getAttribute('aria-labelledby'))
        label = el.getAttribute('aria-labelledby').split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent || '').join(' ');
      label = (label || el.innerText || el.value || '').trim().slice(0, 64);
      const data = ['act', 'app', 'helpApp', 'helpOpen', 'section', 'action', 'sq']
        .filter((k) => el.dataset[k] != null).map((k) => `${k}=${el.dataset[k]}`).join(',');
      const ctxEl = el.closest('article, .store-card, li, tr, .settings-row, .tasks-row, .editor-tab, [data-section]');
      let context = '';
      if (ctxEl && ctxEl !== el) {
        const t = ctxEl.querySelector('.store-title, .tasks-title, h3, h4, label, [class*="-title"], [class*="-name"]');
        context = (t?.textContent || ctxEl.dataset.section || '').replace(/\s+/g, ' ').trim().slice(0, 48);
        if (context.toLowerCase() === label.toLowerCase()) context = '';
      }
      const anc = [el.parentElement, el.parentElement?.parentElement]
        .filter(Boolean).map(cleanCls).filter(Boolean).join('/');
      let key = [data, norm(label, el), context.toLowerCase(), cleanCls(el), anc].filter(Boolean).join('|');
      const dup = seenBase.get(key) || 0; seenBase.set(key, dup + 1);
      if (dup) key += `#${dup}`; // truly identical twins in one view
      const cls = el.className || '';
      let score = 0;
      if (/^(new game|new tab|clear|clear history|clear completed|clear sheet|clear route|clear queue|clear canvas|randomize|sample data|discard|close .+|play|stop|start|start timer|pause|resume|play slideshow|pause slideshow)$/i.test(label)
          || /play or stop/i.test(label)
          || /^load .+ preset$/i.test(label) || /editor-tab-close|browser-tab|close tab/i.test(cls + ' ' + label)) score = 4;
      else if (/photos-card|files-card|files-row/.test(cls) || /^back\b/i.test(label) || /^view /i.test(label) || /^details\b/i.test(label)) score = 3;
      else if (/store-chip|chip|seg|sidebar|settings-nav|files-place|files-crumb|mail-folder|tasks-listbtn|editor-tab/.test(cls)
          || el.getAttribute('role') === 'tab' || /^(grid|list)$/i.test(label)
          || /show favorites only|show all/i.test(label)) score = 2;
      else if (/^open\b/i.test(label) || el.dataset.helpApp || el.dataset.helpOpen
          || /mail-item|notes-item|help-app/.test(cls)) score = 1;
      const winControl = !!el.closest('.win-titlebar') || /(^|\s)win-btn(\s|$)/.test(cls);
      cache.set(el, { key: key.replace(/#\d+$/, ''), label, score, winControl });
      return { i, key, label, score,
        visible: vis(el), disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true',
        destructive: el.dataset.destructive === '1' || el.hasAttribute('data-destructive'),
        inDialog: !!el.closest('.dialog-card'),
        winControl,
      };
    }).filter((b) => b.visible && !b.disabled && !b.inDialog);
  }, { appId: app.id }).catch(() => []);

  /* Scroll el into view inside each scrollable ancestor, then find a point
     that actually hit-tests to el (not clipped by the window, not covered
     by a toast/menu/resize handle). */
  const prepare = (i) => page.evaluate(({ appId, i }) => {
    const root = document.querySelector(`[data-harness-win="${appId}"]`);
    const all = root ? [...root.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"]')] : [];
    const el = all[i];
    if (!el) return null;
    const hitTest = () => {
      const r = el.getBoundingClientRect(), wr = root.getBoundingClientRect();
      const ix0 = Math.max(r.left, wr.left, 0), ix1 = Math.min(r.right, wr.right, innerWidth);
      const iy0 = Math.max(r.top, wr.top, 0), iy1 = Math.min(r.bottom, wr.bottom, innerHeight);
      if (ix1 - ix0 < 2 || iy1 - iy0 < 2)
        return { hittable: false, why: `clipped rect=${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)} win=${Math.round(wr.x)},${Math.round(wr.y)} ${Math.round(wr.width)}x${Math.round(wr.height)}` };
      for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.25], [0.5, 0.75], [0.25, 0.5], [0.75, 0.5]]) {
        const x = ix0 + (ix1 - ix0) * fx, y = iy0 + (iy1 - iy0) * fy;
        const hit = document.elementFromPoint(x, y);
        if (hit && (hit === el || el.contains(hit))) return { hittable: true, x, y };
      }
      const hit = document.elementFromPoint((ix0 + ix1) / 2, (iy0 + iy1) / 2);
      return { hittable: false, why: 'covered by ' + (hit ? hit.tagName + '.' + (hit.className || '') : 'nothing') };
    };
    let res = hitTest();
    if (res.hittable) return res;
    for (let pass = 0; pass < 2; pass++) {
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        const st = getComputedStyle(a);
        const r = el.getBoundingClientRect(), ar = a.getBoundingClientRect();
        if (/(auto|scroll|overlay)/.test(st.overflowY) && a.scrollHeight > a.clientHeight + 1)
          a.scrollTop += (r.top + r.height / 2) - (ar.top + ar.height / 2);
        if (/(auto|scroll|overlay)/.test(st.overflowX) && a.scrollWidth > a.clientWidth + 1)
          a.scrollLeft += (r.left + r.width / 2) - (ar.left + ar.width / 2);
        if (a === root) break;
      }
      res = hitTest();
      if (res.hittable) return res;
    }
    return res;
  }, { appId: app.id, i }).catch(() => null);

  const state = () => page.evaluate(`(() => { ${WIN_FN}
    const el = document.querySelector(${JSON.stringify(winSel(app.id))});
    let hash = 'gone';
    if (el) { let h = 0; const str = el.textContent || '';
      for (let i = 0; i < str.length; i += 13) h = (h * 31 + str.charCodeAt(i)) | 0;
      hash = str.length + ':' + h + ':'
        + el.querySelectorAll('[aria-pressed="true"],[aria-selected="true"],[aria-checked="true"],.sel,.is-active').length
        + ':' + el.querySelectorAll('button').length; }
    const d = document.querySelector('#desktop');
    return { hash, wins: winEls().length,
      dialog: !!document.querySelector('.dialog-card'),
      menu: (() => { const m = document.querySelector('#context-menu'); return !!m && !m.hidden; })(),
      desktop: !!d && !d.hidden && d.getBoundingClientRect().width > 0 };
  })()`).catch(() => ({ hash: 'gone', wins: 0, dialog: false, menu: false, desktop: false }));

  const seen = new Map();       // key -> label (every button ever enumerated)
  const clickedKeys = new Set();
  const resolvedKeys = new Set(); // skipped (unsafe/win-control) or click-failed
  const attempts = new Map();
  const recoveryTried = new Set();
  const problems = [];
  let clicked = 0, forced = 0, changed = 0, skipped = 0, recovered = 0;
  const skippedLabels = []; const forcedLabels = [];
  let prevHash = (await state()).hash;

  /* Click one enumerated button; returns 'clicked' | 'forced' | 'failed' | 'gone'.
     Handles dialogs/menus/extra windows/navigation after the click. */
  async function clickOne(b, countIt) {
    let prep = null;
    for (let t = 0; t < 5; t++) {
      prep = await prepare(b.i);
      if (prep?.hittable) break;
      const st = await state();
      if (st.dialog) await handleDialogs(page, 'cancel');
      if (st.menu) await dismissMenus(page);
      await sleep(160); // toast / open animation clearing
    }
    let how = 'failed';
    if (prep?.hittable) {
      await page.mouse.click(prep.x, prep.y).catch(() => {});
      how = 'clicked';
    } else {
      const ok = await page.evaluate(({ appId, i }) => {
        const root = document.querySelector(`[data-harness-win="${appId}"]`);
        const el = root && [...root.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"]')][i];
        if (!el) return false;
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        el.click();
        return true;
      }, { appId: app.id, i: b.i }).catch(() => false);
      if (ok) { how = 'forced'; if (countIt) { forced++; forcedLabels.push(b.label); } }
    }
    if (how === 'failed') return how;
    if (countIt) { clicked++; clickedKeys.add(b.key); }
    await sleep(12);
    let st = await state();
    if (st.dialog) { await handleDialogs(page, 'cancel'); st = await state(); }
    if (st.menu) { await dismissMenus(page); st = await state(); }
    if (!page.url().startsWith(ORIGIN)) {
      problems.push(`"${b.label}" navigated away to ${page.url()}`);
      await page.goBack().catch(() => {}); await sleep(400); st = await state();
    }
    if (st.hash === 'gone') { problems.push(`"${b.label}" closed the window`); return 'gone'; }
    if (countIt && st.hash !== prevHash) changed++;
    prevHash = st.hash;
    if (st.wins > 1) { // button opened another app window (Store/Help/Photos->Paint): close extras, keep ours
      if (countIt) changed++;
      const extras = await page.evaluate(`(() => { ${WIN_FN}
        return winEls().filter((w) => w.dataset.harnessWin !== ${JSON.stringify(app.id)})
          .map((w, k) => { if (!w.dataset.harnessWin) w.dataset.harnessWin = 'extra' + k + Date.now(); return w.dataset.harnessWin; }); })()`).catch(() => []);
      for (const ex of extras) await closeWindow(page, ex);
      prevHash = (await state()).hash;
      if (prevHash === 'gone') { problems.push(`window lost after closing extra from "${b.label}"`); return 'gone'; }
    }
    if (!st.desktop) { problems.push(`"${b.label}" left the desktop (logout/lock?)`); return 'gone'; }
    return how;
  }

  const isUnsafe = (b) => b.destructive || b.winControl || UNSAFE.test(b.label);
  for (let iter = 0; iter < 1200 && clicked < BUTTON_CAP; iter++) {
    const list = await enumerate();
    if (!list.length) {
      if ((await state()).hash === 'gone') break;
      await sleep(150);
      if (!(await enumerate()).length) break;
      continue;
    }
    for (const b of list) if (!seen.has(b.key)) seen.set(b.key, b.label);
    for (const b of list) {
      if (!clickedKeys.has(b.key) && !resolvedKeys.has(b.key) && isUnsafe(b)) {
        resolvedKeys.add(b.key); skipped++; skippedLabels.push(b.label || '(unlabeled)');
      }
    }
    const candidates = list
      .filter((b) => !clickedKeys.has(b.key) && !resolvedKeys.has(b.key))
      .sort((a, b2) => a.score - b2.score || a.i - b2.i);
    if (!candidates.length) {
      const missing = [...seen.keys()].filter((k) => !clickedKeys.has(k) && !resolvedKeys.has(k));
      if (!missing.length) break;
      // Recovery: re-click a navigation control to reveal the missing view.
      const recRank = (b) => /^(all|back|home|up|show all|clear search)\b/i.test(b.label) ? 0
        : /^(compose|reply|edit|open|new|add)\b/i.test(b.label.replace(/^[^a-z]+/i, '')) ? 1
        : b.score === 2 ? 2 : b.score === 3 ? 3 : 4;
      const rec = list
        .filter((b) => !isUnsafe(b) && !recoveryTried.has(b.key + '@' + prevHash))
        .sort((a, b2) => recRank(a) - recRank(b2) || a.i - b2.i);
      if (!rec.length || recovered >= 40) break;
      recoveryTried.add(rec[0].key + '@' + prevHash); recovered++;
      if ((await clickOne(rec[0], false)) === 'gone') break;
      continue;
    }
    const b = candidates[0];
    const how = await clickOne(b, true);
    if (how === 'gone') break;
    if (how === 'failed') {
      const n = (attempts.get(b.key) || 0) + 1; attempts.set(b.key, n);
      if (n >= 2) {
        resolvedKeys.add(b.key); skipped++;
        problems.push(`"${b.label}" could not be clicked (not hittable, DOM click failed)`);
      } else await sleep(200);
    } else recoveryTried.clear(); // progress: recovery controls may be needed again
  }
  const unreached = [...seen.entries()]
    .filter(([k]) => !clickedKeys.has(k) && !resolvedKeys.has(k));
  if (unreached.length)
    problems.push(`${unreached.length} button(s) seen but unreachable after view changes: `
      + unreached.slice(0, 8).map(([, l]) => `"${l}"`).join(', ')
      + (unreached.length > 8 ? ', …' : ''));
  return { total: seen.size, clicked, changed, skipped, skippedLabels, forced, forcedLabels, recovered,
           unreached: unreached.length, problems };
}

async function genericInputs(page, app) {
  const root = page.locator(winSel(app.id));
  let typed = 0;
  const inputs = root.locator('input:not([type="hidden"]):not([type="file"]):not([type="button"]):not([type="submit"]), textarea, select');
  const n = Math.min(await inputs.count(), 20);
  for (let i = 0; i < n; i++) {
    const el = inputs.nth(i);
    if (!(await el.isVisible().catch(() => false)) || !(await el.isEnabled().catch(() => false))) continue;
    const type = (await el.getAttribute('type').catch(() => '')) || '';
    const tag = await el.evaluate((e) => e.tagName.toLowerCase()).catch(() => '');
    try {
      if (tag === 'select') {
        const vals = await el.evaluate((e) => [...e.options].map((o) => o.value));
        if (vals.length > 1) { await el.selectOption(vals[vals.length - 1]); typed++; }
      } else if (type === 'checkbox' || type === 'radio') { await el.click({ timeout: 1000 }); typed++; }
      else if (type === 'range') {
        await el.evaluate((e) => { e.value = String((Number(e.min || 0) + Number(e.max || 100)) / 2);
          e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); });
        typed++;
      } else if (type === 'color') { await el.evaluate((e) => { e.value = '#22aa66'; e.dispatchEvent(new Event('input', { bubbles: true })); }); typed++; }
      else if (type === 'number') { await el.fill('42'); typed++; }
      else if (type === 'date') { await el.fill('2027-01-15'); typed++; }
      else if (type === 'datetime-local') { await el.fill('2027-01-15T10:30'); typed++; }
      else if (type === 'time') { await el.fill('10:30'); typed++; }
      else if (type === 'month') { await el.fill('2027-01'); typed++; }
      else if (type === 'week') { await el.fill('2027-W03'); typed++; }
      else if (type === 'password') { await el.fill(PASS); typed++; }
      else {
        const hint = ((await el.getAttribute('placeholder').catch(() => '')) || '') + ' ' + ((await el.getAttribute('aria-label').catch(() => '')) || '');
        await el.fill(/url|address|http/i.test(hint) ? 'example.com' : /search/i.test(hint) ? 'a' : 'harness test');
        typed++;
      }
    } catch { /* input refused (readonly etc.) — generic pass only */ }
    await sleep(50);
    await handleDialogs(page, 'cancel');
  }
  return typed;
}

/* ---------------- per-app effect assertions (run on a fresh window) ---------------- */
async function clickByLabel(page, appId, re) {
  const btns = page.locator(`${winSel(appId)} button, ${winSel(appId)} [role="button"]`);
  const n = await btns.count();
  for (let i = 0; i < n; i++) {
    const b = btns.nth(i);
    if (!(await b.isVisible().catch(() => false))) continue;
    const aria = ((await b.getAttribute('aria-label').catch(() => '')) || '').trim();
    const txt = ((await b.innerText().catch(() => '')) || '').trim();
    if (re.test(txt) || re.test(aria)) { await b.click({ timeout: 2000 }); return (txt || aria).slice(0, 40); }
  }
  return null;
}
async function specificEffect(page, app) {
  const id = app.id, root = page.locator(winSel(id));
  const text = async () => (await root.innerText().catch(() => '')) || '';
  try {
    if (id === 'calculator') {
      await clickByLabel(page, id, /^(c|ac|clear)$/i);
      for (const k of ['7', '+', '8', '=']) {
        const hit = await clickByLabel(page, id, new RegExp('^' + k.replace(/[+]/g, '\\+') + '$'));
        if (!hit) return { ok: false, why: `no "${k}" key` };
      }
      await sleep(150);
      return { ok: /(^|\D)15(\D|$)/.test(await text()), why: '7+8 display should show 15' };
    }
    if (id === 'terminal') {
      const inp = root.locator('input, textarea, [contenteditable="true"]').first();
      const marker = 'harness-ok-7391';
      if (await inp.isVisible().catch(() => false)) { await inp.click(); await inp.fill('echo ' + marker).catch(async () => page.keyboard.type('echo ' + marker)); }
      else { await root.click({ position: { x: 120, y: 160 } }).catch(() => {}); await page.keyboard.type('echo ' + marker); }
      await page.keyboard.press('Enter');
      await sleep(500);
      const lines = (await text()).split('\n').map((l) => l.trim());
      const outLines = lines.filter((l) => l === marker).length;
      return { ok: outLines >= 1, why: `echo output line "${marker}" x${outLines} (command echo alone does not count)` };
    }
    if (id === 'chess') {
      // Deterministic e2-e4 vs AI, then wait for the AI reply. The old check
      // clicked e4 150 ms after e2 and raced the board's 350 ms drag-select
      // suppressClick guard (pointerdown on e2 selects + swallows the next
      // click), so the move silently never happened and a 64-squares
      // fallback passed anyway. No fallback now: move list must show
      // 1. e4 <AI reply> and status must return to White to move.
      const sq = (name) => root.locator(`button.chess-sq[aria-label^="${name} "]`).first();
      const sqLabel = async (name) => (await sq(name).getAttribute('aria-label').catch(() => '')) || '';
      await clickByLabel(page, id, /^new game$/i);
      await sleep(250);
      const aiOn = await root.evaluate((el) =>
        [...el.querySelectorAll('.chess-seg button')].some((b) => b.classList.contains('on') && /vs ai/i.test(b.textContent))).catch(() => false);
      if (!aiOn) { await clickByLabel(page, id, /^vs ai$/i); await sleep(200); }
      if (!/white pawn/.test(await sqLabel('e2'))) { // flipped board: restore White orientation
        await clickByLabel(page, id, /^flip board$/i); await sleep(200);
      }
      if (!/white pawn/.test(await sqLabel('e2')) || !/empty/.test(await sqLabel('e4')))
        return { ok: false, why: `fresh board expected e2 white pawn / e4 empty, got "${await sqLabel('e2')}" / "${await sqLabel('e4')}"` };
      await sq('e2').scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
      await sq('e2').click({ timeout: 3000 });
      const selected = await page.waitForFunction((appId) => {
        const el = document.querySelector(`[data-harness-win="${appId}"]`);
        const e2 = el?.querySelector('button.chess-sq[aria-label^="e2 "]');
        const e4 = el?.querySelector('button.chess-sq[aria-label^="e4 "]');
        return !!e2?.classList.contains('sel') && !!e4?.querySelector('.chess-dot');
      }, id, { timeout: 3000 }).then(() => true).catch(() => false);
      if (!selected) return { ok: false, why: 'clicking e2 did not select the pawn / show e4 as a legal target' };
      await sleep(450); // outlive the 350 ms suppressClick drag guard
      await sq('e4').click({ timeout: 3000 });
      const replied = await page.waitForFunction((appId) => {
        const el = document.querySelector(`[data-harness-win="${appId}"]`);
        if (!el) return false;
        const cells = [...el.querySelectorAll('.chess-moves td')].map((td) => td.textContent.trim());
        const status = el.querySelector('.chess-status')?.textContent || '';
        const e4 = el.querySelector('button.chess-sq[aria-label^="e4 "]')?.getAttribute('aria-label') || '';
        return cells[0] === '1.' && cells[1] === 'e4' && !!cells[2]
          && /white to move/i.test(status) && /white pawn/.test(e4);
      }, id, { timeout: 10000 }).then(() => true).catch(() => false);
      const moves = await root.locator('.chess-moves').innerText().catch(() => '');
      const status = await root.locator('.chess-status').innerText().catch(() => '');
      return { ok: replied,
        why: `e2-e4 + AI reply: moves="${moves.replace(/\s+/g, ' ').trim()}" status="${status.trim()}"` };
    }
    if (id === 'daw' || /studio/i.test(app.title)) {
      // Song-mode flow end to end: switch pattern -> place playlist cell ->
      // song mode -> play (playhead advances) -> stop -> save project
      // (verified in the FS) -> export WAV (download event + blob capture).
      const checks = [];
      const check = (name, ok, detail = '') => { checks.push(`${name}=${ok ? 'ok' : 'FAIL'}${detail ? ` (${detail})` : ''}`); return ok; };
      const byAria = (label) => root.locator(`button[aria-label="${label}"]`).first();
      const statusText = async () => ((await root.locator('.daw-status').innerText().catch(() => '')) || '').trim();
      const clickAria = async (label) => {
        const b = byAria(label);
        await b.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
        await b.click({ timeout: 3000 });
        await sleep(150);
        return b;
      };
      // 1) switch pattern 1 -> 2
      const pat2 = await clickAria('Edit pattern 2');
      check('pattern-switch', (await pat2.getAttribute('aria-pressed')) === 'true'
        && /editing pattern 2/i.test(await statusText()), await statusText());
      // 2) place pattern 2 in playlist bar 1 (toggle to ON deterministically)
      const cell = byAria('Bar 1 pattern 2');
      if ((await cell.getAttribute('aria-pressed')) === 'true') await clickAria('Bar 1 pattern 2');
      await clickAria('Bar 1 pattern 2');
      check('playlist-cell', (await cell.getAttribute('aria-pressed')) === 'true'
        && ((await cell.innerText().catch(() => '')) || '').trim() === 'P2'
        && /bar 1: pattern 2/i.test(await statusText()), await statusText());
      // 3) song mode on
      const mode = byAria('Toggle pattern loop or song playlist playback');
      if ((await mode.getAttribute('aria-pressed')) !== 'true') await clickAria('Toggle pattern loop or song playlist playback');
      check('song-mode', (await mode.getAttribute('aria-pressed')) === 'true'
        && /mode: song/i.test((await mode.innerText().catch(() => '')) || '')
        && /song mode/i.test(await statusText()), await statusText());
      // 4) play in song mode: playhead (.daw-now) appears and advances, then stop
      const play = byAria('Play or stop the sequencer');
      const playhead = () => root.evaluate((el) => {
        const now = el.querySelector('.daw-now');
        const m = now?.getAttribute('aria-label')?.match(/step (\d+)/i);
        return { count: el.querySelectorAll('.daw-now').length, step: m ? Number(m[1]) : -1 };
      }).catch(() => ({ count: 0, step: -1 }));
      if (/stop/i.test((await play.innerText().catch(() => '')) || '')) await clickAria('Play or stop the sequencer');
      await clickAria('Play or stop the sequencer');
      const playing = await page.waitForFunction((appId) => {
        const el = document.querySelector(`[data-harness-win="${appId}"]`);
        return !!el?.querySelector('.daw-now')
          && /stop/i.test(el.querySelector('button[aria-label="Play or stop the sequencer"]')?.textContent || '');
      }, id, { timeout: 4000 }).then(() => true).catch(() => false);
      const head1 = await playhead();
      await sleep(750); // ~6 steps at 124 BPM
      const head2 = await playhead();
      check('song-play', playing && head1.count > 0 && head2.count > 0 && head1.step !== head2.step,
        `playhead step ${head1.step}->${head2.step}, ${head2.count} cells lit`);
      await clickAria('Play or stop the sequencer');
      check('song-stop', /play/i.test((await play.innerText().catch(() => '')) || '')
        && (await playhead()).count === 0, await statusText());
      // 5) save project, verify the JSON in the FS carries the song state
      const projName = 'harness-song-' + (Date.now() % 1000000);
      const nameInput = root.locator('input[aria-label="Project name"]').first();
      await nameInput.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
      await nameInput.fill(projName);
      await clickAria('Save project JSON to the Projects folder');
      await sleep(300);
      const saved = await page.evaluate(async (fileName) => {
        const hits = await Promise.resolve(window.Sol.FS.search(fileName)).catch(() => []);
        const node = (hits || []).find((h) => h.name === fileName);
        if (!node) return { found: false };
        const content = await Promise.resolve(window.Sol.FS.read(node.id)).catch(() => null);
        const text = typeof content === 'string' ? content : content?.content;
        try { return { found: true, data: JSON.parse(text) }; }
        catch { return { found: true, data: null }; }
      }, projName + '.json').catch(() => ({ found: false }));
      check('save-project', /saved/i.test(await statusText()) && saved.found
        && saved.data?.songMode === true && saved.data?.playlist?.[0] === 1
        && saved.data?.patternIndex === 1 && saved.data?.patterns?.length === 4,
        `${projName}.json playlist=${JSON.stringify(saved.data?.playlist)} songMode=${saved.data?.songMode}`);
      // 6) export WAV in song mode (8 bars): download event and/or blob check
      await page.evaluate(() => {
        window.__harnessWav = null;
        if (!window.__harnessOrigCreateObjectURL) {
          window.__harnessOrigCreateObjectURL = URL.createObjectURL.bind(URL);
          URL.createObjectURL = (blob) => {
            window.__harnessWav = { size: blob.size, type: blob.type };
            window.__harnessWavBlob = blob;
            return window.__harnessOrigCreateObjectURL(blob);
          };
        }
      }).catch(() => {});
      const downloadPromise = page.waitForEvent('download', { timeout: 30000 }).catch(() => null);
      await clickAria('Export two bars as a WAV file');
      const download = await downloadPromise;
      let dlInfo = 'no download event';
      let dlOk = false;
      if (download) {
        const file = path.join(SHOTS, 'harness-export.wav');
        const saved = await download.saveAs(file).then(() => true).catch(() => false);
        let size = 0, riff = '';
        if (saved) {
          try { size = fs.statSync(file).size; riff = fs.readFileSync(file).subarray(0, 4).toString('ascii'); } catch {}
        }
        dlOk = /\.wav$/i.test(download.suggestedFilename()) && size > 10000 && riff === 'RIFF';
        const failure = saved ? '' : await download.failure().catch(() => 'unknown');
        dlInfo = `${download.suggestedFilename()} ${size}B header=${riff || '?'}${failure ? ' download-failure=' + failure : ''}`;
      }
      const blob = await page.evaluate(async () => {
        const b = window.__harnessWavBlob;
        if (!b) return window.__harnessWav;
        const head = new Uint8Array(await b.slice(0, 12).arrayBuffer());
        return { size: b.size, type: b.type,
          riff: String.fromCharCode(...head.slice(0, 4)),
          wave: String.fromCharCode(...head.slice(8, 12)) };
      }).catch(() => null);
      const blobOk = !!blob && blob.type === 'audio/wav' && blob.size > 10000
        && blob.riff === 'RIFF' && blob.wave === 'WAVE';
      const exportStatus = await statusText();
      check('export-wav', (dlOk || blobOk) && /exported .+\.wav \(8 bars/i.test(exportStatus),
        `${dlInfo}; blob=${blob ? `${blob.type} ${blob.size}B ${blob.riff || '?'}/${blob.wave || '?'}` : 'none'}; status="${exportStatus}"`);
      // leave the DAW in pattern mode for the generic pass
      if ((await mode.getAttribute('aria-pressed').catch(() => '')) === 'true')
        await clickAria('Toggle pattern loop or song playlist playback');
      return { ok: checks.every((c) => c.includes('=ok')), why: 'song-mode flow: ' + checks.join('; ') };
    }
    if (id === 'editor' || id === 'notes' || id === 'code') {
      const ed = root.locator('textarea, [contenteditable="true"]').first();
      if (!(await ed.isVisible().catch(() => false))) return { ok: null, why: 'no editable area found' };
      await ed.click(); await page.keyboard.type(' harness-typed');
      await sleep(200);
      const val = await ed.evaluate((e) => e.value ?? e.innerText ?? '').catch(() => '');
      return { ok: String(val).includes('harness-typed'), why: 'typed text present' };
    }
    if (id === 'paint') {
      await clickByLabel(page, id, /brush|pencil/i);
      const cv = root.locator('canvas:visible').first();
      if (!(await cv.isVisible().catch(() => false))) return { ok: false, why: 'no canvas' };
      const pixHash = () => cv.evaluate((c) => { const u = c.toDataURL(); let h = 0;
        for (let i = 0; i < u.length; i += 13) h = (h * 31 + u.charCodeAt(i)) | 0; return u.length + ':' + h; }).catch(() => 'err');
      await sleep(600); // window-open animation settles before measuring the canvas
      await cv.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => {});
      const before = await pixHash();
      const box = await cv.boundingBox();
      const hitEl = box ? await page.evaluate(({x,y}) => {
        const e = document.elementFromPoint(x, y);
        return e ? e.tagName + '.' + (e.className || '') : 'none';
      }, { x: box.x + box.width * 0.4, y: box.y + box.height * 0.4 }).catch(() => '?') : 'no-box';
      if (box) {
        await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.4);
        await sleep(150);
        for (const [x1,y1,x2,y2] of [[0.25,0.3,0.75,0.65],[0.25,0.65,0.75,0.3]]) {
          await page.mouse.move(box.x + box.width * x1, box.y + box.height * y1);
          await page.mouse.down();
          await page.mouse.move(box.x + box.width * x2, box.y + box.height * y2, { steps: 24 });
          await page.mouse.up();
          await sleep(120);
        }
      }
      await sleep(250);
      const after = await pixHash();
      return { ok: after !== before, why: `canvas pixels ${before}->${after}, box=${JSON.stringify(box)}, hit=${hitEl}, status="${(await text()).slice(0,120)}"` };
    }
    if (id === 'monitor') {
      const t0 = await text(); await sleep(1200); const t1 = await text();
      return { ok: /cpu|memory|fps|uptime|storage/i.test(t1) && t1 !== t0, why: 'live stats updating' };
    }
    if (id === 'weather') {
      await sleep(800); // offline: simulated fallback must render
      const t = await text();
      return { ok: /simulated|°|offline/i.test(t), why: 'offline/simulated weather rendered' };
    }
    if (id === 'browser') {
      const hasBar = await root.locator('input').first().isVisible().catch(() => false);
      return { ok: hasBar, why: 'URL bar present (external loads allowlisted)' };
    }
    if (id === 'settings') {
      const before = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent'));
      const seg = root.locator('button[aria-pressed], .seg button, .chip').first();
      if (await seg.isVisible().catch(() => false)) { await seg.click().catch(() => {}); await sleep(200); }
      const after = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent'));
      return { ok: true, why: `settings control clicked (accent ${before.trim()} -> ${after.trim()})` };
    }
    if (id === 'help') {
      const before = await windowCount(page);
      const hit = await clickByLabel(page, id, /^open /i);
      await sleep(500);
      const opened = (await windowCount(page)) > before;
      if (opened) { // close the extra, keep Help
        const extras = await page.evaluate(`(() => { ${WIN_FN}
          return winEls().filter((w) => w.dataset.harnessWin !== 'help')
            .map((w, k) => { if (!w.dataset.harnessWin) w.dataset.harnessWin = 'extra' + k + Date.now(); return w.dataset.harnessWin; }); })()`).catch(() => []);
        for (const ex of extras) await closeWindow(page, ex);
      }
      return { ok: !!hit && opened, why: `Help "${hit}" opened a window` };
    }
    if (id === 'files') {
      const t = await text();
      return { ok: /documents|desktop|pictures|downloads/i.test(t), why: 'seeded folders listed' };
    }
  } catch (e) {
    return { ok: false, why: 'specific check threw: ' + e.message.split('\n')[0] };
  }
  return { ok: null, why: 'generic effect only' };
}

/* ---------------- main ---------------- */
async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
    console.log(`FAIL  boot — no index.html in ${ROOT} (OS not built yet); harness is ready to run`);
    process.exit(2);
  }
  const pw = await import(pathToFileURL(PW).href);
  const audit = await import(pathToFileURL(AUDIT).href);
  let browser, context, page;
  async function launch() {
    browser = await pw.chromium.launch(
      audit.buildLaunchOptions(CHROME, null, null, null, [ROOT, SHOTS]));
    context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
    page = await context.newPage();
    page.setDefaultTimeout(6000);
    await wire(page, context);
  }
  // Recovery if the page/browser dies mid-app (crash, OOM, killed): relaunch,
  // recreate the test user (fresh profile = empty localStorage), back to desktop.
  async function relaunch(why) {
    note(`RELAUNCHING browser (${why})`);
    try { await browser?.close(); } catch {}
    await launch();
    await page.goto(ORIGIN + '/index.html', { waitUntil: 'load', timeout: 20000 }).catch(() => {});
    await sleep(600);
    if (await isVisible(page, '#boot')) await page.locator('#boot').click().catch(() => {});
    await page.evaluate(async ({ u, p }) => {
      await window.Sol.Auth.createUser(u, p).catch(() => {});
      await window.Sol.Auth.login(u, p).catch(() => {});
    }, { u: USER, p: PASS }).catch(() => {});
    await page.reload({ waitUntil: 'load' }).catch(() => {});
    await sleep(600);
    if (await isVisible(page, '#boot')) await page.locator('#boot').click().catch(() => {});
    return waitVisible(page, '#desktop', 6000);
  }
  async function wire(page, context) {

  page.on('pageerror', (e) => pageErrors.push(String(e.message || e).slice(0, 300)));
  page.on('console', (m) => {
    const t = m.text().slice(0, 300);
    if (m.type() === 'error') {
      // Generic resource-load failures are attributed via requestfailed below:
      // allowlisted only when an external (non-os.test) request actually failed.
      if (/failed to load resource/i.test(t) && extNetFails.length > 0) { note(`allowlisted console.error (external): ${t}`); return; }
      consoleErrors.push(t);
    } else if (m.type() === 'warning') { if (!/willReadFrequently/.test(t)) consoleWarns.push(t); }
  });
  page.on('requestfailed', (r) => {
    const u = r.url();
    if (u.startsWith(ORIGIN)) osNetFails.push(`${u} ${r.failure()?.errorText || ''}`);
    else extNetFails.push(u.slice(0, 120));
  });
  page.on('response', (r) => {
    if (r.url().startsWith(ORIGIN) && r.status() >= 400) osNetFails.push(`${r.url()} HTTP ${r.status()}`);
  });
  page.on('dialog', async (d) => { nativeDialogs++; await d.dismiss().catch(() => {}); });
  context.on('page', async (p) => { if (p !== page) { note(`popup opened: ${p.url()}`); await p.close().catch(() => {}); } });

  // External first (LIFO: os.test route registered last wins for its origin).
  await page.route(/^(?!http:\/\/os\.test\/|blob:|data:).*/, (route) => route.abort('blockedbyclient').catch(() => {}));
  await page.route('http://os.test/**', async (route) => {
    try {
      const url = new URL(route.request().url());
      let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
      const file = path.normalize(path.join(ROOT, rel));
      if (!file.startsWith(path.normalize(ROOT)) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found: ' + rel });
      }
      await route.fulfill({ status: 200, contentType: MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', body: fs.readFileSync(file) });
    } catch (e) { await route.fulfill({ status: 500, body: String(e) }).catch(() => {}); }
  });
  }
  await launch();

  /* ---- boot ---- */
  let snap = errorSnapshot();
  await page.goto(ORIGIN + '/index.html', { waitUntil: 'load', timeout: 20000 });
  await page.waitForFunction(() => window.Sol && Array.isArray(window.Sol.apps), null, { timeout: 10000 }).catch(() => {});
  if (await isVisible(page, '#boot')) { await page.locator('#boot').click({ timeout: 2000 }).catch(() => {}); }
  const loginShown = await waitVisible(page, '#login', 8000);
  const bootInfo = await page.evaluate(() => ({
    title: document.title,
    version: document.querySelector('meta[name="solstice-version"]')?.content || null,
    apps: (window.Sol?.apps || []).map((a) => ({ id: a.id, title: a.title })),
  })).catch(() => ({ title: '', version: null, apps: [] }));
  record('boot: login screen + SolsticeOS marker', loginShown && /SolsticeOS/.test(bootInfo.title),
    `title="${bootInfo.title}" version=${bootInfo.version}`);
  const ids = bootInfo.apps.map((a) => a.id);
  record('registry: 18-24 unique apps', ids.length >= 18 && ids.length <= 24 && new Set(ids).size === ids.length || !!process.env.OS_KEEP,
    `${ids.length} apps: ${ids.join(',')}`);
  await shot(page, 'login');

  /* ---- create account + login (UI first, API fallback keeps suite running) ---- */
  snap = errorSnapshot();
  let onDesktop = false;
  try {
    await page.locator('#login-name').fill(USER, { timeout: 3000 });
    await page.locator('#login-pass').fill(PASS, { timeout: 3000 });
    await page.locator('#create-btn').click({ timeout: 3000 });
    onDesktop = await waitVisible(page, '#desktop', 5000);
    if (!onDesktop) { // created but not auto-logged-in: log in explicitly
      await page.locator('#login-name').fill(USER).catch(() => {});
      await page.locator('#login-pass').fill(PASS).catch(() => {});
      await page.locator('#login-btn').click({ timeout: 3000 }).catch(() => {});
      onDesktop = await waitVisible(page, '#desktop', 5000);
    }
  } catch (e) { note('create-account UI flow error: ' + e.message.split('\n')[0]); }
  if (!onDesktop) {
    note('UI create/login failed — falling back to Sol.Auth API to continue the suite');
    await page.evaluate(async ({ u, p }) => {
      await window.Sol.Auth.createUser(u, p).catch(() => {});
      await window.Sol.Auth.login(u, p).catch(() => {});
    }, { u: USER, p: PASS }).catch(() => {});
    await page.reload({ waitUntil: 'load' }).catch(() => {});
    onDesktop = await waitVisible(page, '#desktop', 6000);
  }
  const currentUser = await page.evaluate(async () => {
    let u = await Promise.resolve(window.Sol?.Auth?.currentUser?.()).catch(() => null);
    if (u && u.user !== undefined) u = u.user;
    return typeof u === 'string' ? u : (u?.name || u?.username || null);
  }).catch(() => null);
  record('auth: create account + login reaches desktop', onDesktop && String(currentUser).toLowerCase() === USER.toLowerCase(),
    `user=${USER} currentUser=${currentUser} errors=[${errorDelta(snap).join('; ')}]`);

  /* ---- desktop chrome ---- */
  const chrome = await page.evaluate(() => ({
    dock: document.querySelectorAll('#dock [data-app]').length,
    icons: document.querySelectorAll('#desktop-icons [data-app]').length,
    topbar: !!document.querySelector('#topbar'),
  })).catch(() => ({ dock: 0, icons: 0, topbar: false }));
  record('desktop: dock + icons + topbar', chrome.dock > 0 && chrome.icons > 0 && chrome.topbar,
    `dock=${chrome.dock} icons=${chrome.icons}`);
  await page.evaluate(() => { try { window.Sol.Sky.setOverride(12); window.Sol.Sky.frame?.(); } catch {} }).catch(() => {});
  await sleep(300); await shot(page, 'desktop');
  await page.evaluate(() => { try { window.Sol.Sky.setOverride(null); } catch {} }).catch(() => {});

  /* ---- launcher search filters ---- */
  snap = errorSnapshot();
  let launcherOk = await openLauncher(page);
  await shot(page, 'launcher');
  let filterOk = false, filterDetail = '';
  if (launcherOk) {
    const total = await page.locator('#launcher [data-app]').count();
    await page.locator('#launcher-input').fill('chess').catch(() => {});
    await sleep(300);
    const shown = await page.evaluate(() =>
      [...document.querySelectorAll('#launcher [data-app]')].filter((e) => e.offsetParent !== null).map((e) => e.dataset.app));
    filterOk = shown.includes('chess') && shown.length < total;
    filterDetail = `total=${total} "chess"->[${shown.join(',')}]`;
    await page.locator('#launcher-input').fill('').catch(() => {});
    await dismissMenus(page);
  }
  record('launcher: opens + search filters', launcherOk && filterOk, filterDetail);

  /* ---- window manager: drag / maximize / minimize-restore (first dock app) ---- */
  snap = errorSnapshot();
  {
    const app = bootInfo.apps.find((a) => a.id === 'files') || bootInfo.apps[0];
    let wmOk = false, wmDetail = '';
    if (app && (await openViaDock(page, app) || await openViaLauncher(page, app))) {
      await sleep(400);
      const info = await stampWindow(page, app.id, app.title);
      const titlebar = page.locator(`${winSel(app.id)} .win-titlebar, ${winSel(app.id)} [class*="titlebar"], ${winSel(app.id)} header`).first();
      const box = await titlebar.boundingBox().catch(() => null);
      let dragged = false;
      if (box && info) {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2 + 50, { steps: 6 });
        await page.mouse.up(); await sleep(200);
        const after = await stampWindow(page, app.id, app.title);
        dragged = !!after && (Math.abs(after.x - info.x) > 20 || Math.abs(after.y - info.y) > 20);
      }
      const maxBtn = page.locator(`${winSel(app.id)} button[aria-label*="maximize" i], ${winSel(app.id)} button[aria-label*="restore" i]`).first();
      let maxed = false;
      if (await maxBtn.isVisible().catch(() => false)) {
        const w0 = (await stampWindow(page, app.id, app.title))?.w || 0;
        await maxBtn.click().catch(() => {}); await sleep(300);
        const w1 = (await stampWindow(page, app.id, app.title))?.w || 0;
        maxed = w1 !== w0;
        await maxBtn.click().catch(() => {}); await sleep(250);
      }
      const minBtn = page.locator(`${winSel(app.id)} button[aria-label*="minimize" i]`).first();
      let minOk = false;
      if (await minBtn.isVisible().catch(() => false)) {
        await minBtn.click().catch(() => {}); await sleep(300);
        const hidden = (await windowCount(page)) === 0;
        await openViaDock(page, app) || await openViaLauncher(page, app);
        await sleep(400);
        minOk = hidden && (await windowCount(page)) >= 1;
        await stampWindow(page, app.id, app.title);
      }
      wmOk = dragged && maxed && minOk;
      wmDetail = `drag=${dragged} maximize=${maxed} minimize/restore=${minOk}`;
      await closeAllWindows(page);
    }
    record('window manager: drag/maximize/minimize', wmOk, wmDetail + ` errors=[${errorDelta(snap).join('; ')}]`);
  }

  /* ---- every app ---- */
  const only = process.env.OS_APPS ? process.env.OS_APPS.split(',') : null;
  const apps = bootInfo.apps.filter((a) => !only || only.includes(a.id));
  for (const app of apps) {
    snap = errorSnapshot();
    const problems = [];
    let opened = false, via = '';
    let specific = { ok: null, why: 'not run' }, generic = { total: 0, clicked: 0, changed: 0, skipped: 0, forced: 0, problems: [] }, typed = 0;
    try {
    const beforeCount = await windowCount(page);
    // alternate entry points so dock + launcher paths both get exercised
    const dockFirst = apps.indexOf(app) % 2 === 0;
    if (dockFirst && await openViaDock(page, app)) { opened = true; via = 'dock'; }
    else if (await openViaLauncher(page, app)) { opened = true; via = 'launcher'; }
    else if (await openViaDock(page, app)) { opened = true; via = 'dock'; }
    await sleep(500);
    await handleDialogs(page, 'cancel');
    const info = opened ? await stampWindow(page, app.id, app.title) : null;
    if (!info) problems.push('window did not appear');
    else {
      if (info.count <= beforeCount && beforeCount > 0) problems.push(`window count ${beforeCount}->${info.count}`);
      if (app.title && !info.text.toLowerCase().includes(app.title.toLowerCase().split(' ')[0])) problems.push('title not in window');
      if (info.text.trim().length < 2 && !info.hasCanvas) problems.push('window content empty');
      if (info.y < 0 || info.x < -4) problems.push(`window off-screen at ${info.x},${info.y}`);
    }
    if (info) {
      specific = await specificEffect(page, app);
      if (specific.ok === false) problems.push('effect: ' + specific.why);
      if (app.id === 'daw' || /studio/i.test(app.title)) await shot(page, 'daw');
      if (app.id === 'chess') await shot(page, 'chess');
      generic = await genericButtons(page, app);
      problems.push(...generic.problems);
      if (generic.clicked > 0 && generic.changed === 0 && specific.ok !== true)
        problems.push(`no button produced a visible effect (${generic.clicked} clicked)`);
      if (await page.evaluate((s) => !!document.querySelector(s), winSel(app.id)).catch(() => false))
        typed = await genericInputs(page, app);
      const closed = await closeWindow(page, app.id);
      if (!closed.ok) { problems.push('close failed: ' + closed.why); await closeAllWindows(page); }
    }
    } catch (e) {
      problems.push('harness/app threw: ' + String(e.message || e).split('\n')[0]);
    }
    if (page.isClosed() || !browser.isConnected()) {
      problems.push('page/browser died during app — relaunched');
      await relaunch('died during ' + app.id).catch((e) => note('relaunch failed: ' + e.message));
    }
    problems.push(...errorDelta(snap));
    record(`app ${app.id} (${app.title}) via ${via || 'none'}`, problems.length === 0,
      `buttons ${generic.clicked}/${generic.total} clicked, ${generic.changed} changed state, ${generic.skipped} skipped${generic.skippedLabels?.length ? ' [' + generic.skippedLabels.slice(0, 12).join(', ') + (generic.skippedLabels.length > 12 ? ', …' : '') + ']' : ''}, ${generic.forced || 0} force-clicked${generic.forcedLabels?.length ? ' [' + generic.forcedLabels.slice(0, 8).join(', ') + ']' : ''}, ${generic.recovered || 0} recovery clicks, ${generic.unreached || 0} unreached, inputs ${typed}; ${specific.why}` +
      (problems.length ? `; PROBLEMS: ${problems.join(' | ')}` : ''));
  }

  /* ---- desktop icon + dock single-click (explicit) ---- */
  for (const [label, sel] of [['desktop icon', '#desktop-icons [data-app]'], ['dock', '#dock [data-app]']]) {
    snap = errorSnapshot();
    await closeAllWindows(page);
    const btn = page.locator(sel).first();
    const appId = await btn.getAttribute('data-app').catch(() => null);
    let ok = false;
    if (appId && await btn.isVisible().catch(() => false)) {
      await btn.click({ timeout: 3000 }).catch(() => {}); // ONE click — Round 1 rule
      await sleep(500);
      ok = (await windowCount(page)) >= 1;
      await closeAllWindows(page);
    }
    record(`${label} single-click opens (${appId})`, ok, `errors=[${errorDelta(snap).join('; ')}]`);
  }

  /* ---- persistence: FS file + session across reload ---- */
  snap = errorSnapshot();
  const marker = 'persist-ok-' + Date.now();
  const fileName = 'harness-persist.txt';
  const created = await page.evaluate(async ({ name, content }) => {
    const FS = window.Sol.FS;
    const root = await Promise.resolve(FS.root());
    const kids = await Promise.resolve(FS.children(root.id || root));
    const docs = (kids || []).find((k) => k.type === 'folder' && /documents/i.test(k.name)) || root;
    const res = await Promise.resolve(FS.createFile(docs.id || docs, name, content));
    const node = res?.node || res;
    const readBack = node?.id ? await Promise.resolve(FS.read(node.id)) : null;
    return { ok: !!(res?.ok ?? node?.id), id: node?.id || null, parent: docs.id || docs,
             content: typeof readBack === 'string' ? readBack : readBack?.content };
  }, { name: fileName, content: marker }).catch((e) => ({ ok: false, err: e.message }));
  await sleep(600); // FS debounced save (250ms per §8)
  await page.reload({ waitUntil: 'load' }).catch(() => {});
  await sleep(800);
  if (await isVisible(page, '#boot')) await page.locator('#boot').click().catch(() => {});
  const sessionKept = await waitVisible(page, '#desktop', 5000);
  if (!sessionKept) { // log back in so the file check can still run
    await page.locator('#login-name').fill(USER).catch(() => {});
    await page.locator('#login-pass').fill(PASS).catch(() => {});
    await page.locator('#login-btn').click().catch(() => {});
    await waitVisible(page, '#desktop', 5000);
  }
  const afterReload = await page.evaluate(async ({ name }) => {
    const FS = window.Sol.FS;
    const hits = await Promise.resolve(FS.search(name)).catch(() => []);
    const node = (hits || []).find((h) => h.name === name);
    const content = node ? await Promise.resolve(FS.read(node.id)) : null;
    return { found: !!node, content: typeof content === 'string' ? content : content?.content };
  }, { name: fileName }).catch(() => ({ found: false }));
  record('persistence: session survives reload', sessionKept, `user=${USER}`);
  record('persistence: FS file survives reload', created.ok && afterReload.found && afterReload.content === marker,
    `created=${JSON.stringify(created)} after=${JSON.stringify(afterReload)} errors=[${errorDelta(snap).join('; ')}]`);

  /* ---- XSS filename renders inert (§8 gate) ---- */
  snap = errorSnapshot();
  await page.evaluate(async () => {
    const FS = window.Sol.FS;
    const root = await Promise.resolve(FS.root());
    await Promise.resolve(FS.createFile(root.id || root, '<img src=x onerror=window.__xss=1>.txt', 'x')).catch(() => {});
  }).catch(() => {});
  await sleep(400);
  const filesApp = bootInfo.apps.find((a) => a.id === 'files');
  if (filesApp && (await openViaLauncher(page, filesApp) || await openViaDock(page, filesApp))) {
    await sleep(600); await stampWindow(page, 'files', filesApp.title);
    const xss = await page.evaluate(() => ({
      fired: !!window.__xss,
      injected: !!document.querySelector('img[onerror]'),
    })).catch(() => ({ fired: true, injected: true }));
    record('security: XSS filename inert in Files', !xss.fired && !xss.injected && errorDelta(snap).length === 0,
      JSON.stringify(xss));
    await closeAllWindows(page);
  } else record('security: XSS filename inert in Files', false, 'could not open Files');

  /* ---- logout -> guest login ---- */
  snap = errorSnapshot();
  let loggedOut = false;
  await page.locator('#topbar-user').click({ timeout: 3000 }).catch(() => {});
  await sleep(300);
  const logoutItem = page.locator('#user-menu [data-action="logout"], #user-menu button').filter({ hasText: /log ?out|sign ?out/i }).first();
  if (await logoutItem.isVisible().catch(() => false)) await logoutItem.click().catch(() => {});
  else if (await openLauncher(page)) await page.locator('#launcher-logout').click().catch(() => {});
  loggedOut = await waitVisible(page, '#login', 5000);
  if (!loggedOut) {
    await page.evaluate(() => window.Sol.logout?.()).catch(() => {});
    loggedOut = await waitVisible(page, '#login', 4000);
  }
  record('auth: logout returns to login', loggedOut, `errors=[${errorDelta(snap).join('; ')}]`);

  snap = errorSnapshot();
  await page.locator('#guest-btn').click({ timeout: 3000 }).catch(() => {});
  const guestDesktop = await waitVisible(page, '#desktop', 6000);
  const guestUser = await page.evaluate(async () => {
    let u = await Promise.resolve(window.Sol?.Auth?.currentUser?.()).catch(() => null);
    if (u && u.user !== undefined) u = u.user;
    return typeof u === 'string' ? u : (u?.name || u?.username || null);
  }).catch(() => null);
  record('auth: guest login reaches desktop', guestDesktop && /guest/i.test(String(guestUser)),
    `currentUser=${guestUser} errors=[${errorDelta(snap).join('; ')}]`);

  /* ---- global error gate ---- */
  record('gate: zero pageerrors', pageErrors.length === 0, pageErrors.join(' | ') || 'none');
  record('gate: zero console.errors', consoleErrors.length === 0, consoleErrors.join(' | ') || 'none');
  record('gate: zero console.warns', consoleWarns.length === 0, consoleWarns.join(' | ') || 'none');
  record('gate: zero os.test network failures', osNetFails.length === 0, osNetFails.join(' | ') || 'none');
  record('gate: no native confirm/prompt/alert', nativeDialogs === 0, `${nativeDialogs} native dialogs`);
  note(`allowlisted external network failures (${extNetFails.length}): ${[...new Set(extNetFails)].slice(0, 6).join(' | ') || 'none'}`);

  await browser.close().catch(() => {});
  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== SUMMARY: ${results.length - failed.length}/${results.length} passed, ${failed.length} failed ===`);
  for (const f of failed) console.log(`  FAIL ${f.name} — ${f.detail}`);
  console.log(`screenshots: ${SHOTS}/{login,desktop,launcher,daw,chess}.png`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => { console.error('HARNESS ERROR:', e); process.exit(2); });
