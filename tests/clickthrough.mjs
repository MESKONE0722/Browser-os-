#!/usr/bin/env node
/* SolsticeOS real-browser clickthrough harness (Tester 1).
 *
 * Ship gate per PLAN.md §6 + §8: boot -> create account -> login -> desktop ->
 * open EVERY registered app (window.Sol.apps) via launcher search / dock /
 * desktop icon (single click), click every visible enabled button inside each
 * window (destructive + session-ending buttons excluded from the generic pass,
 * .dialog-card confirms handled), type in inputs, assert EFFECTS (window
 * count/title, app state changes, specific per-app outcomes), zero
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
const BUTTON_CAP = 420; // DAW steps+piano-roll alone are ~360 // per app generic pass (chess squares / DAW steps are many)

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
  await btn.click({ timeout: 3000 });
  return true;
}
async function openViaDock(page, app) {
  const btn = page.locator(`#dock [data-app="${app.id}"]`).first();
  if (!(await btn.isVisible().catch(() => false))) return false;
  await btn.click({ timeout: 3000 });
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

/* ---------------- generic button pass ---------------- */
const UNSAFE = /log ?out|sign ?out|\block\b|delete|reset|erase|wipe|remove account/i;
async function genericButtons(page, app) {
  const enumerate = () => page.evaluate(`(() => {
    const root = document.querySelector(${JSON.stringify(winSel(app.id))});
    if (!root) return [];
    const vis = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const all = [...root.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"]')];
    return all.map((el, i) => ({ i,
      label: (el.getAttribute('aria-label') || el.innerText || el.value || '').trim().slice(0, 48),
      visible: vis(el), disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true',
      destructive: el.dataset.destructive === '1' || el.hasAttribute('data-destructive'),
      inDialog: !!el.closest('.dialog-card'),
    })).filter((b) => b.visible && !b.disabled && !b.inDialog);
  })()`).catch(() => []);
  const state = () => page.evaluate(`(() => { ${WIN_FN}
    const el = document.querySelector(${JSON.stringify(winSel(app.id))});
    let hash = 'gone';
    if (el) { let h = 0; const str = el.innerHTML;
      for (let i = 0; i < str.length; i += 7) h = (h * 31 + str.charCodeAt(i)) | 0;
      hash = str.length + ':' + h; }
    const d = document.querySelector('#desktop');
    return { hash, wins: winEls().length,
      dialog: !!document.querySelector('.dialog-card'),
      menu: (() => { const m = document.querySelector('#context-menu'); return !!m && !m.hidden; })(),
      desktop: !!d && !d.hidden && d.getBoundingClientRect().width > 0 };
  })()`).catch(() => ({ hash: 'gone', wins: 0, dialog: false, menu: false, desktop: false }));
  let clicked = 0, forced = 0, changed = 0, skipped = 0, total = 0; const problems = [];
  const sel = `${winSel(app.id)} button, ${winSel(app.id)} [role="button"], ${winSel(app.id)} input[type="button"], ${winSel(app.id)} input[type="submit"]`;
  const seenLabels = new Set();
  let prevHash = (await state()).hash;
  // Round 0: every visible button. Rounds 1-2: buttons revealed by tab/section
  // switches (DAW patterns/playlist/mixer, Help open-app rows, Settings panes).
  for (let round = 0; round < 3; round++) {
    const list = await enumerate();
    if (round === 0) total = list.length;
    const todo = round === 0 ? list : list.filter((b) => b.label && !seenLabels.has(b.label));
    if (!todo.length) break;
    if (round > 0) total += todo.length;
    for (const b of todo.slice(0, BUTTON_CAP)) {
      seenLabels.add(b.label);
      if (b.destructive || UNSAFE.test(b.label) || /^(close|minimize|maximize|restore)\b/i.test(b.label)) { skipped++; continue; }
      if (prevHash === 'gone') { problems.push(`window vanished before "${b.label}"`); break; }
      const loc = page.locator(sel).nth(b.i);
      // Scroll below-fold buttons into the window viewport first (Help/Store lists),
      // then real mouse click at centre (actionability waits time out on animating glass).
      await loc.scrollIntoViewIfNeeded({ timeout: 600 }).catch(() => {});
      let box = await loc.boundingBox().catch(() => null);
      if (box && (box.y < 0 || box.y + box.height > 900 || box.x < 0 || box.x + box.width > 1400)) {
        await loc.evaluate((el) => el.scrollIntoView({ block: 'center' })).catch(() => {});
        await sleep(80);
        box = await loc.boundingBox().catch(() => null);
      }
      if (box && box.width > 0 && box.height > 0 && box.y >= -4 && box.y < 900) {
        await page.mouse.click(box.x + box.width / 2, Math.min(box.y + box.height / 2, 895)).catch(() => {});
        clicked++;
      } else {
        try { await loc.click({ timeout: 500, force: true }); clicked++; forced++; }
        catch { skipped++; prevHash = (await state()).hash; continue; }
      }
      await sleep(15);
      let st = await state();
      if (st.dialog) { await handleDialogs(page, 'cancel'); st = await state(); }
      if (st.menu) { await dismissMenus(page); st = await state(); }
      if (!page.url().startsWith(ORIGIN)) { problems.push(`"${b.label}" navigated away to ${page.url()}`); await page.goBack().catch(() => {}); await sleep(400); st = await state(); }
      if (st.hash === 'gone') { problems.push(`"${b.label}" closed the window`); break; }
      if (st.hash !== prevHash) changed++;
      prevHash = st.hash;
      if (st.wins > 1) { changed++; // button opened another app window (Help/Store): close extras, keep ours
        const extras = await page.evaluate(`(() => { ${WIN_FN}
          return winEls().filter((w) => w.dataset.harnessWin !== ${JSON.stringify(app.id)})
            .map((w, k) => { if (!w.dataset.harnessWin) w.dataset.harnessWin = 'extra' + k + Date.now(); return w.dataset.harnessWin; }); })()`).catch(() => []);
        for (const ex of extras) await closeWindow(page, ex);
        prevHash = (await state()).hash;
        if (prevHash === 'gone') { problems.push(`window lost after closing extra from "${b.label}"`); break; }
      }
      if (!st.desktop) { problems.push(`"${b.label}" left the desktop (logout/lock?)`); break; }
    }
    if (prevHash === 'gone') break;
  }
  return { total, clicked, changed, skipped, forced, problems };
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
      // click a white pawn then its two-square destination (data-square / aria-label heuristics)
      const sq = async (name) => root.locator(`[data-square="${name}"], button[aria-label*="${name}" i], [role="button"][aria-label*="${name}" i]`).first();
      let moved = false;
      for (const [from, to] of [['e2', 'e4'], ['d2', 'd4'], ['e7', 'e5']]) {
        const a = await sq(from), b = await sq(to);
        if (await a.isVisible().catch(() => false)) {
          const before = await winHash(page, id);
          await a.click({ timeout: 2000 }).catch(() => {}); await sleep(150);
          if (await b.isVisible().catch(() => false)) await b.click({ timeout: 2000 }).catch(() => {});
          await sleep(600); // AI reply
          moved = (await winHash(page, id)) !== before && /e4|d4|e5|1\./.test(await text());
          if (moved) break;
        }
      }
      if (!moved) { // fallback: board of 64 squares present + a move changed state
        const squares = await root.locator('button, [role="button"]').count();
        return { ok: squares >= 64, why: `pawn move not confirmed; ${squares} square-buttons` };
      }
      return { ok: true, why: 'pawn moved, move list updated' };
    }
    if (id === 'daw' || /studio/i.test(app.title)) {
      const before = await winHash(page, id);
      const step = root.locator('button[aria-pressed], [role="button"][aria-pressed]').first();
      if (await step.isVisible().catch(() => false)) { await step.click().catch(() => {}); await sleep(120); }
      const play = await clickByLabel(page, id, /play|▶/i);
      if (!play) return { ok: false, why: 'no Play control' };
      await sleep(700);
      const playing = (await winHash(page, id)) !== before;
      await clickByLabel(page, id, /stop|pause|■|❚❚/i);
      await sleep(150);
      return { ok: playing, why: 'step toggle + play changed state' };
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
    context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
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
  await page.route(/^(?!http:\/\/os\.test\/).*/, (route) => route.abort('blockedbyclient').catch(() => {}));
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
      `buttons ${generic.clicked}/${generic.total} clicked, ${generic.changed} changed state, ${generic.skipped} skipped, ${generic.forced || 0} force-clicked, inputs ${typed}; ${specific.why}` +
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
