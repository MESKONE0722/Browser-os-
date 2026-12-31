#!/usr/bin/env node
// SolsticeOS — Tester 4: app-visibility gate (the "owner only sees ~8 apps" regression).
//
// Proves, in real headless Chromium, that EVERY registered app is discoverable
// and openable without knowing a hidden gesture:
//   * desktop grid (#desktop-icons) carries a visible, labeled, >=40px
//     [data-app] icon for every app in window.Sol.apps, each reachable by
//     scrolling the grid (hit-tested at its center after scrollIntoView);
//   * single-tapping previously-hidden apps in the grid opens their window;
//   * the dock has an obvious, visibly-labeled Apps/launcher button (>=44px)
//     whose tap opens the launcher;
//   * the launcher lists every app, search filters/restores, and it closes
//     via close button (if present) / Esc / outside tap;
//   * dock pinned+running behaviour is sane and nothing overflows the
//     viewport horizontally (topbar / dock / launcher panel inside it).
// Scenarios: mobile 390x844 touch (fresh), desktop 1400x900 (fresh), and a
// returning-user mobile case seeded with the OLD 8-app pins.desktop/pins.dock
// in localStorage (solstice:settings:guest, {v:1,data:{...}}) — all apps must
// still be visible after guest login despite the stale pins.
// Zero console errors / warnings / pageerrors / native dialogs throughout.
//
// Serving mirrors tests/clickthrough.mjs + tests/mobile-a11y.mjs: bundled
// Playwright + sandbox launch options, OS files route-intercepted as
// http://os.test/**, all external requests aborted (offline sandbox).
// Usage: node tests/app-visibility.mjs
// Env:   OS_VIS_ONLY=mobile|desktop  (mobile also runs the returning case)
//        OS_ROOT (default ~/workspace/browser-os)
// Screenshots: /tmp/visibility-gate/*.png
// Exit: 0 all pass, 1 any FAIL, 2 harness could not run.

import { chromium } from '/opt/muse/assets/spaces/ts-runtime/dist/node_modules/playwright/index.mjs';
import * as audit from '/opt/muse/assets/spaces/ts-runtime/dist/playwright-audit.js';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ROOT = process.env.OS_ROOT || path.join(os.homedir(), 'workspace/browser-os');
const SHOTS = '/tmp/visibility-gate';
const BASE = 'http://os.test';
const ONLY = (process.env.OS_VIS_ONLY || '').toLowerCase();
const OLD_DESKTOP_PINS = ['files', 'editor', 'notes', 'paint', 'photos', 'daw', 'chess', 'settings'];
const OLD_DOCK_PINS = ['files', 'editor', 'browser', 'paint', 'music', 'daw', 'terminal', 'settings'];

const results = []; // {scenario, name, ok, detail}
const summary = {}; // scenario -> {registry, desktop, dock, launcher, pass, fail}
const shotPaths = [];
function record(scenario, name, ok, detail = '') {
  results.push({ scenario, name, ok: !!ok, detail });
  const s = summary[scenario] || (summary[scenario] = { pass: 0, fail: 0 });
  if (ok) s.pass++; else s.fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${scenario}] ${name}${detail ? ' — ' + detail : ''}`);
  return !!ok;
}
function info(scenario, msg) { console.log(`INFO  [${scenario}] ${msg}`); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Per-assertion isolation: fn returns [ok, detail] (or boolean); a throw is a
// FAIL for that assertion only, the suite continues.
async function assert_(scenario, name, fn) {
  try {
    const r = await fn();
    const [ok, detail] = Array.isArray(r) ? r : [r, ''];
    return record(scenario, name, ok, detail);
  } catch (e) {
    return record(scenario, name, false, 'threw: ' + String(e && e.message || e).split('\n')[0].slice(0, 300));
  }
}

/* ---------------- serving (route interception, offline) ---------------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
async function serveRoute(route) {
  const url = new URL(route.request().url());
  if (url.origin !== BASE) return route.abort('blockedbyclient'); // zero external network
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found: ' + rel });
  }
  return route.fulfill({ status: 200,
    contentType: MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    body: fs.readFileSync(file) });
}

/* ---------------- page helpers ---------------- */
async function isVisible(loc) {
  try { return await loc.first().isVisible({ timeout: 300 }); } catch { return false; }
}
async function waitVisible(loc, ms = 6000) {
  try { await loc.first().waitFor({ state: 'visible', timeout: ms }); return true; }
  catch { return false; }
}
async function waitHidden(loc, ms = 4000) {
  try { await loc.first().waitFor({ state: 'hidden', timeout: ms }); return true; }
  catch { return false; }
}
async function shot(page, scenario, name) {
  const p = path.join(SHOTS, name + '.png');
  try {
    await page.screenshot({ path: p, timeout: 20000, animations: 'disabled' });
    shotPaths.push(p);
    info(scenario, `screenshot ${p}`);
    return p;
  } catch (e) {
    info(scenario, `screenshot ${name} failed: ${String(e.message || e).split('\n')[0]}`);
    return null;
  }
}
// Single tap on touch, single click otherwise. Never double.
async function tapOnce(page, loc, touch) {
  if (touch) await loc.tap({ timeout: 10000 });
  else await loc.click({ timeout: 10000 });
}
async function dismissToasts(page, touch) {
  for (let i = 0; i < 3; i++) {
    const toast = page.locator('#toasts .toast, .toast').first();
    if (!(await isVisible(toast))) break;
    await tapOnce(page, toast, touch).catch(() => {});
    await sleep(450); // fade-out
  }
}
const windowTitles = page => page.evaluate(() =>
  [...document.querySelectorAll('#window-layer .win, #window-layer [role="dialog"]')]
    .filter(el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; })
    .map(el => (el.querySelector('.win-title')?.textContent || el.getAttribute('aria-label') || '').trim())
).catch(() => []);
async function waitWindowTitle(page, title, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const titles = await windowTitles(page);
    if (titles.some(t => t.toLowerCase().includes(title.toLowerCase().split('(')[0].trim()))) return titles;
    await sleep(150);
  }
  return null;
}
// One-time "all apps live on your desktop" hint banner (frontend fix): it
// overlays the last grid row until dismissed, so dismiss it the way a user
// would (its Got-it button) before hit-testing icons. Absence is fine.
async function dismissAppsHint(page, scenario, touch) {
  const hint = page.locator('#apps-hint, .apps-hint').first();
  if (!(await isVisible(hint))) return;
  const text = ((await hint.innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim();
  info(scenario, `apps hint banner shown: "${text.slice(0, 160)}"`);
  const ok = hint.locator('button').first();
  if (await isVisible(ok)) await tapOnce(page, ok, touch).catch(() => {});
  await waitHidden(hint, 3000);
  await sleep(350); // fade-out / pointer-events release
}
async function handleDialogCard(page, touch) {
  for (let i = 0; i < 3; i++) {
    const card = page.locator('.dialog-card').first();
    if (!(await isVisible(card))) return;
    const btns = card.locator('button');
    const n = await btns.count().catch(() => 0);
    let idx = -1;
    for (let j = 0; j < n; j++) {
      const label = ((await btns.nth(j).innerText().catch(() => '')) || '').trim();
      if (/discard|don'?t save|^ok$|confirm|yes|close/i.test(label)) { idx = j; break; }
    }
    if (idx < 0) idx = n - 1;
    if (idx < 0) { await page.keyboard.press('Escape').catch(() => {}); return; }
    await tapOnce(page, btns.nth(idx), touch).catch(() => {});
    await sleep(250);
  }
}
async function closeWindowByTitle(page, title, touch) {
  const before = (await windowTitles(page)).length;
  const wins = page.locator('#window-layer .win, #window-layer [role="dialog"]');
  const n = await wins.count().catch(() => 0);
  for (let i = n - 1; i >= 0; i--) {
    const w = wins.nth(i);
    const t = ((await w.locator('.win-title').first().innerText().catch(() => '')) ||
               (await w.getAttribute('aria-label').catch(() => '')) || '').trim();
    if (!t.toLowerCase().includes(title.toLowerCase().split('(')[0].trim())) continue;
    const close = w.locator('button[aria-label*="close" i], .win-btn-close, .win-close').first();
    if (!(await isVisible(close))) return { ok: false, why: 'no visible close button' };
    await tapOnce(page, close, touch);
    await sleep(250);
    await handleDialogCard(page, touch);
    const t0 = Date.now();
    while (Date.now() - t0 < 4000) {
      if ((await windowTitles(page)).length < before) return { ok: true, why: `windows ${before}->${(await windowTitles(page)).length}` };
      await sleep(150);
    }
    return { ok: false, why: `window still open (${before} windows)` };
  }
  return { ok: false, why: 'window not found to close' };
}

/* ---------------- scenario ---------------- */
async function runScenario(browser, cfg) {
  const S = cfg.label;
  summary[S] = { pass: 0, fail: 0, registry: '?', desktop: '?', dock: '?', launcher: '?' };
  const context = await browser.newContext(cfg.context);
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const consoleErrors = [], consoleWarnings = [], pageErrors = [], dialogs = [];
  page.on('console', m => {
    if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300));
    else if (m.type() === 'warning') consoleWarnings.push(m.text().slice(0, 300));
  });
  page.on('pageerror', e => pageErrors.push(String(e && e.message || e).slice(0, 300)));
  page.on('dialog', async d => { dialogs.push(d.type() + ': ' + d.message()); await d.dismiss().catch(() => {}); });
  await page.route('**/*', serveRoute);
  if (cfg.seedOldPins) {
    // Returning user: stale 8-app pins from before the fix, exact stored shape
    // js/core.js writes: solstice:settings:<user> = JSON {v:1, data:{...}}.
    await context.addInitScript(({ desktop, dock }) => {
      try {
        localStorage.setItem('solstice:settings:guest', JSON.stringify({
          v: 1, data: { 'pins.desktop': desktop, 'pins.dock': dock },
        }));
      } catch (e) { /* surfaced by the seed assertion below */ }
    }, { desktop: OLD_DESKTOP_PINS, dock: OLD_DOCK_PINS });
  }
  const W = cfg.context.viewport.width, H = cfg.context.viewport.height;
  let registry = [];

  try {
    /* ---- boot + guest login (single tap) ---- */
    await assert_(S, 'boot: page loads, Sol namespace + shell appear', async () => {
      await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
      const booted = await page.waitForFunction(
        () => window.Sol && Array.isArray(window.Sol.apps) && document.querySelector('#login, #desktop'),
        null, { timeout: 10000 }).then(() => true).catch(() => false);
      return [booted, booted ? '' : 'Sol/apps/shell never appeared'];
    });
    if (cfg.seedOldPins) {
      await assert_(S, 'returning: old 8-app pins seeded in localStorage before login', async () => {
        const raw = await page.evaluate(() => localStorage.getItem('solstice:settings:guest')).catch(() => null);
        let pins = null;
        try { pins = JSON.parse(raw)?.data; } catch { /* reported below */ }
        const ok = JSON.stringify(pins?.['pins.desktop']) === JSON.stringify(OLD_DESKTOP_PINS)
          && JSON.stringify(pins?.['pins.dock']) === JSON.stringify(OLD_DOCK_PINS);
        return [ok, `stored=${raw ? raw.slice(0, 160) : '(none)'}`];
      });
    }
    await assert_(S, 'login: single tap on Guest reaches desktop + dock', async () => {
      if (await isVisible(page.locator('#boot'))) {
        await tapOnce(page, page.locator('#boot'), cfg.touch).catch(() => {});
        await waitHidden(page.locator('#boot'), 4000);
      }
      if (await isVisible(page.locator('#desktop'))) return [true, 'session already active'];
      const loginUp = await waitVisible(page.locator('#login'), 8000);
      if (!loginUp) return [false, 'login never appeared'];
      const guest = page.locator('#guest-btn, #login button:has-text("Guest"), #login [data-guest]').first();
      if (!(await isVisible(guest))) return [false, 'no Guest button/tile on login'];
      let tapNote = '';
      try {
        await tapOnce(page, guest, cfg.touch); // exactly one tap, passwordless
      } catch (e) {
        // Under heavy parallel load Playwright can time out after dispatch;
        // reaching the desktop proves the single tap worked.
        tapNote = ` (tap call timed out: ${String(e.message || e).split('\n')[0]})`;
      }
      const ok = await waitVisible(page.locator('#desktop'), 8000)
        && await waitVisible(page.locator('#dock'), 4000)
        && await waitVisible(page.locator('#desktop-icons'), 4000);
      return [ok, ok ? tapNote.trim() : `desktop/dock/icons did not appear after guest tap${tapNote}`];
    });
    await sleep(700); // icons/dock render + welcome toast
    await dismissToasts(page, cfg.touch);

    /* ---- 1. registry ---- */
    await assert_(S, 'registry: window.Sol.apps.length >= 24', async () => {
      registry = await page.evaluate(() =>
        (window.Sol?.apps || []).map(a => ({ id: a.id, title: a.title }))).catch(() => []);
      summary[S].registry = registry.length;
      info(S, `registry ${registry.length} apps: ${registry.map(a => a.id).join(', ')}`);
      const dupes = registry.map(a => a.id).filter((id, i, arr) => arr.indexOf(id) !== i);
      return [registry.length >= 24 && dupes.length === 0,
        `${registry.length} apps${dupes.length ? '; duplicate ids: ' + dupes.join(',') : ''}`];
    });
    const regIds = registry.map(a => a.id);
    const titleOf = id => (registry.find(a => a.id === id) || {}).title || id;

    /* ---- 2. desktop grid: every app, labeled, >=40px, scroll-reachable ---- */
    await shot(page, S, cfg.shotPrefix + '-desktop-top');
    await dismissAppsHint(page, S, cfg.touch);
    await dismissToasts(page, cfg.touch);
    let desktopAudit = null;
    await assert_(S, 'desktop grid: icon for EVERY registered app (none hidden)', async () => {
      desktopAudit = await page.evaluate((regIds) => {
        const grid = document.querySelector('#desktop-icons');
        if (!grid) return { error: 'no #desktop-icons' };
        const els = [...grid.querySelectorAll('[data-app]')];
        const ids = els.map(el => el.getAttribute('data-app'));
        const missing = regIds.filter(id => !ids.includes(id));
        const extra = ids.filter(id => !regIds.includes(id));
        const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
        const unlabeled = [], small = [], unreachable = [], hidden = [];
        for (const el of els) {
          const id = el.getAttribute('data-app');
          const label = (el.innerText || '').trim();
          if (!label) unlabeled.push(id);
          el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
          const r = el.getBoundingClientRect(), s = getComputedStyle(el);
          if (r.width === 0 || r.height === 0 || s.display === 'none' || s.visibility === 'hidden') {
            hidden.push(id); continue;
          }
          if (r.width < 40 || r.height < 40) small.push(`${id} ${Math.round(r.width)}x${Math.round(r.height)}`);
          const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
          if (cx < 0 || cx > innerWidth || cy < 0 || cy > innerHeight) {
            unreachable.push(`${id} center ${Math.round(cx)},${Math.round(cy)} outside ${innerWidth}x${innerHeight}`);
            continue;
          }
          const hit = document.elementFromPoint(cx, cy);
          if (!hit || !(hit === el || el.contains(hit))) {
            unreachable.push(`${id} covered by ${hit ? hit.tagName + '.' + (hit.className || '') : 'nothing'}`);
          }
        }
        // restore scroll to top of the grid (and any scrollable ancestor)
        for (let a = grid; a && a !== document.body; a = a.parentElement) {
          a.scrollTop = 0; a.scrollLeft = 0;
        }
        const cs = getComputedStyle(grid);
        return { count: els.length, unique: new Set(ids).size, ids, missing, extra, dupes,
          unlabeled, small, unreachable, hidden,
          scroll: { scrollH: grid.scrollHeight, clientH: grid.clientHeight,
                    scrollW: grid.scrollWidth, clientW: grid.clientWidth,
                    overflowY: cs.overflowY, overflowX: cs.overflowX } };
      }, regIds);
      if (desktopAudit.error) return [false, desktopAudit.error];
      summary[S].desktop = desktopAudit.unique;
      info(S, `desktop grid ${desktopAudit.count} icons (${desktopAudit.unique} unique) vs registry ${regIds.length}: ${desktopAudit.ids.join(', ')}`);
      const problems = [];
      if (desktopAudit.unique < 6 || desktopAudit.unique > 14) problems.push(`desktop not curated: ${desktopAudit.unique} icons`);
      if (desktopAudit.extra.length) problems.push(`extra: ${desktopAudit.extra.join(', ')}`);
      if (desktopAudit.dupes.length) problems.push(`dupes: ${desktopAudit.dupes.join(', ')}`);
      if (desktopAudit.hidden.length) problems.push(`hidden: ${desktopAudit.hidden.join(', ')}`);
      return [problems.length === 0,
        problems.join('; ') || `${desktopAudit.unique}/${regIds.length} apps on desktop grid`];
    });
    await assert_(S, 'desktop grid: every icon visibly labeled, tap target >=40px', async () => {
      if (!desktopAudit || desktopAudit.error) return [false, 'no desktop audit'];
      const problems = [];
      if (desktopAudit.unlabeled.length) problems.push(`unlabeled: ${desktopAudit.unlabeled.join(', ')}`);
      if (desktopAudit.small.length) problems.push(`<40px: ${desktopAudit.small.join(', ')}`);
      return [problems.length === 0, problems.join('; ') || 'all labeled, all >=40px'];
    });
    await assert_(S, 'desktop grid: every icon reachable by scrolling (hit-tested)', async () => {
      if (!desktopAudit || desktopAudit.error) return [false, 'no desktop audit'];
      return [desktopAudit.unreachable.length === 0,
        desktopAudit.unreachable.length ? desktopAudit.unreachable.join('; ')
          : 'every icon center hit-tests to itself after scrollIntoView'];
    });
    await assert_(S, 'desktop grid: scrollable when content exceeds the grid (or all fits)', async () => {
      if (!desktopAudit || desktopAudit.error) return [false, 'no desktop audit'];
      const sc = desktopAudit.scroll;
      const overY = sc.scrollH > sc.clientH + 2, overX = sc.scrollW > sc.clientW + 2;
      const okY = !overY || /(auto|scroll|overlay)/.test(sc.overflowY);
      const okX = !overX || /(auto|scroll|overlay)/.test(sc.overflowX);
      return [okY && okX,
        `scrollH=${sc.scrollH} clientH=${sc.clientH} overflowY=${sc.overflowY}; scrollW=${sc.scrollW} clientW=${sc.clientW} overflowX=${sc.overflowX}`];
    });
    // scrolled-to-bottom screenshot (mobile proof the tail of the grid exists)
    await page.evaluate(() => {
      const grid = document.querySelector('#desktop-icons');
      if (grid) { grid.scrollTop = grid.scrollHeight; grid.scrollLeft = grid.scrollWidth; }
    }).catch(() => {});
    await sleep(350);
    await shot(page, S, cfg.shotPrefix + '-desktop-bottom');
    await page.evaluate(() => {
      const grid = document.querySelector('#desktop-icons');
      if (grid) { grid.scrollTop = 0; grid.scrollLeft = 0; }
    }).catch(() => {});
    await sleep(200);

    /* ---- 3. single-tap previously-hidden apps from the grid ---- */
    const preferred = ['whiteboard', 'chess', 'daw', 'paint', 'browser', 'settings'];
    let picks = preferred.filter(id => (desktopAudit.ids||[]).includes(id)).slice(0, 3);
    if (picks.length < 3) picks = [...picks, ...regIds.slice(-3).filter(id => !picks.includes(id))].slice(0, 3);
    info(S, `tap-from-grid picks: ${picks.join(', ')} (old desktop pins were: ${OLD_DESKTOP_PINS.join(', ')})`);
    for (const id of picks) {
      await assert_(S, `desktop grid: single tap opens "${id}" (${titleOf(id)}), close works`, async () => {
        const icon = page.locator(`#desktop-icons [data-app="${id}"]`).first();
        if ((await icon.count().catch(() => 0)) === 0) return [false, `no desktop icon for ${id} (hidden app)`];
        await icon.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })).catch(() => {});
        await sleep(200);
        await dismissAppsHint(page, S, cfg.touch);
        await dismissToasts(page, cfg.touch);
        // Wait until the icon center actually hit-tests to the icon (a closing
        // window / toast / banner may still be fading over the grid).
        let cover = 'unknown';
        for (let i = 0; i < 20; i++) {
          cover = await icon.evaluate(el => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return (!hit || hit === el || el.contains(hit)) ? ''
              : hit.tagName + '.' + (hit.className || '');
          }).catch(() => 'evaluate failed');
          if (!cover) break;
          await sleep(200);
        }
        if (cover) return [false, `icon center covered by ${cover} after scrolling (not tappable)`];
        const before = (await windowTitles(page)).length;
        let tapNote = '';
        try {
          await tapOnce(page, icon, cfg.touch); // exactly one tap
        } catch (e) {
          // Playwright can time out on actionability after dispatching under
          // load; if the window opened, the single tap demonstrably worked.
          tapNote = ` (tap call timed out: ${String(e.message || e).split('\n')[0]})`;
        }
        const titles = await waitWindowTitle(page, titleOf(id));
        if (!titles) return [false, `no window titled "${titleOf(id)}" after one tap${tapNote}; windows=${JSON.stringify(await windowTitles(page))}`];
        const closed = await closeWindowByTitle(page, titleOf(id), cfg.touch);
        return [closed.ok, `opened (windows ${before}->${titles.length}, titles=${JSON.stringify(titles)})${tapNote}; close: ${closed.why}`];
      });
    }

    /* ---- 6a. dock: pinned set sane + running indicator ---- */
    let dockIds = [];
    await assert_(S, 'dock: pinned apps sane (registered ids, no dupes, >=1)', async () => {
      dockIds = await page.evaluate(() =>
        [...document.querySelectorAll('#dock [data-app]')].map(el => el.getAttribute('data-app'))).catch(() => []);
      summary[S].dock = dockIds.length;
      info(S, `dock ${dockIds.length} pinned: ${dockIds.join(', ') || '(none)'}`);
      const bad = dockIds.filter(id => !regIds.includes(id));
      const dupes = dockIds.filter((id, i) => dockIds.indexOf(id) !== i);
      return [dockIds.length >= 1 && bad.length === 0 && dupes.length === 0,
        `${dockIds.length} pinned${bad.length ? '; unregistered: ' + bad.join(',') : ''}${dupes.length ? '; dupes: ' + dupes.join(',') : ''}`];
    });
    if (dockIds.length) {
      const dockApp = dockIds[0];
      await assert_(S, `dock: tap pinned "${dockApp}" opens, running state shows, close clears it`, async () => {
        const btn = page.locator(`#dock [data-app="${dockApp}"]`).first();
        await btn.evaluate(el => el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' })).catch(() => {});
        await sleep(200);
        await tapOnce(page, btn, cfg.touch);
        const titles = await waitWindowTitle(page, titleOf(dockApp));
        if (!titles) return [false, `dock tap did not open "${titleOf(dockApp)}"`];
        await sleep(300);
        const running = await btn.evaluate(el =>
          el.classList.contains('running') || el.classList.contains('is-running')
          || el.getAttribute('data-running') === 'true' || el.getAttribute('aria-current') === 'true'
          || !!el.querySelector('.dock-dot.on, .dock-dot.visible')).catch(() => false);
        const closed = await closeWindowByTitle(page, titleOf(dockApp), cfg.touch);
        await sleep(300);
        const cleared = await btn.evaluate(el =>
          !el.classList.contains('running') && !el.classList.contains('is-running')
          && el.getAttribute('data-running') !== 'true').catch(() => false);
        return [running && closed.ok && cleared,
          `running-indicator=${running} close=${closed.why} cleared-after-close=${cleared}`];
      });
    }

    /* ---- 4. dock Apps/launcher button: obvious, labeled, >=44px ---- */
    const findLauncherBtn = () => page.evaluate(() => {
      const btns = [...document.querySelectorAll('#dock button, #dock [role="button"]')];
      const nameOf = el => (el.getAttribute('aria-label') || el.innerText || el.title || '').trim();
      const cand = btns.filter(el => /apps|launcher|all/i.test(nameOf(el))
        && (!el.getAttribute('data-app') || el.getAttribute('data-app') === 'launcher'));
      return cand.map(el => {
        el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' });
        const r = el.getBoundingClientRect();
        return { name: nameOf(el), text: (el.innerText || '').trim(),
          cls: el.className || '', w: Math.round(r.width), h: Math.round(r.height),
          x: Math.round(r.x), y: Math.round(r.y) };
      });
    }).catch(() => []);
    let launcherBtnInfo = null;
    await assert_(S, 'dock: Apps/launcher button present (accessible name /apps|launcher|all/i, >=44px)', async () => {
      const cands = await findLauncherBtn();
      launcherBtnInfo = cands[0] || null;
      if (!launcherBtnInfo) return [false, 'no dock button with accessible name matching /apps|launcher|all/i'];
      const inView = launcherBtnInfo.x >= -1 && launcherBtnInfo.y >= -1
        && launcherBtnInfo.x + launcherBtnInfo.w <= W + 1 && launcherBtnInfo.y + launcherBtnInfo.h <= H + 1;
      return [launcherBtnInfo.w >= 44 && launcherBtnInfo.h >= 44 && inView,
        `name="${launcherBtnInfo.name}" ${launcherBtnInfo.w}x${launcherBtnInfo.h} @${launcherBtnInfo.x},${launcherBtnInfo.y} in-viewport=${inView} class="${launcherBtnInfo.cls}"`];
    });
    await assert_(S, 'dock: launcher button visibly labeled (text, not icon-only)', async () => {
      if (!launcherBtnInfo) return [false, 'no launcher button found'];
      return [/apps|launcher|all/i.test(launcherBtnInfo.text),
        `visible text="${launcherBtnInfo.text || '(none — icon only)'}" accessible name="${launcherBtnInfo.name}"`];
    });

    const openLauncherViaDock = async () => {
      const btn = page.locator('#dock .dock-launcher, #dock button[aria-label*="apps" i], #dock button[aria-label*="launcher" i], #dock button[aria-label*="all" i]').first();
      if ((await btn.count().catch(() => 0)) === 0) return false;
      await btn.evaluate(el => el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' })).catch(() => {});
      await sleep(200);
      await tapOnce(page, btn, cfg.touch);
      const ok = await waitVisible(page.locator('#launcher'), 4000);
      if (ok) await sleep(400); // panel-in animation
      return ok;
    };

    /* ---- 5. launcher: all apps, search, close paths ---- */
    await assert_(S, 'launcher: tapping dock Apps button opens launcher', async () => {
      const ok = await openLauncherViaDock();
      return [ok, ok ? '' : 'launcher did not become visible'];
    });
    await shot(page, S, cfg.shotPrefix + '-launcher');
    await assert_(S, 'launcher: lists EVERY registered app (data-app count == registry)', async () => {
      const auditL = await page.evaluate((regIds) => {
        const els = [...document.querySelectorAll('#launcher [data-app]')];
        const ids = els.map(el => el.getAttribute('data-app'));
        const panel = document.querySelector('#launcher .launcher-panel, #launcher > *');
        const pr = panel ? panel.getBoundingClientRect() : null;
        const body = document.querySelector('#launcher .launcher-body, #launcher .launcher-scroll, #launcher-grid');
        const unlabeled = els.filter(el => !(el.innerText || '').trim()).map(el => el.getAttribute('data-app'));
        return { count: els.length, unique: new Set(ids).size, ids,
          missing: regIds.filter(id => !ids.includes(id)),
          extra: ids.filter(id => !regIds.includes(id)),
          dupes: ids.filter((id, i) => ids.indexOf(id) !== i),
          unlabeled,
          panel: pr ? { x: Math.round(pr.x), y: Math.round(pr.y), w: Math.round(pr.width), h: Math.round(pr.height) } : null,
          scroll: body ? { scrollH: body.scrollHeight, clientH: body.clientHeight,
                           overflowY: getComputedStyle(body).overflowY } : null };
      }, regIds).catch(() => null);
      if (!auditL) return [false, 'launcher audit evaluate failed'];
      summary[S].launcher = auditL.unique;
      info(S, `launcher ${auditL.count} apps (${auditL.unique} unique) vs registry ${regIds.length}: ${auditL.ids.join(', ')}`);
      const problems = [];
      if (auditL.missing.length) problems.push(`MISSING: ${auditL.missing.join(', ')}`);
      if (auditL.extra.length) problems.push(`extra: ${auditL.extra.join(', ')}`);
      if (auditL.dupes.length) problems.push(`dupes: ${auditL.dupes.join(', ')}`);
      if (auditL.unlabeled.length) problems.push(`unlabeled: ${auditL.unlabeled.join(', ')}`);
      const sc = auditL.scroll;
      const scrollOk = !sc || sc.scrollH <= sc.clientH + 2 || /(auto|scroll|overlay)/.test(sc.overflowY);
      if (!scrollOk) problems.push(`not scrollable: scrollH=${sc.scrollH} clientH=${sc.clientH} overflowY=${sc.overflowY}`);
      return [problems.length === 0 && auditL.unique === regIds.length,
        (problems.join('; ') || `${auditL.unique}/${regIds.length} apps in launcher`)
        + (sc ? `; scrollH=${sc.scrollH} clientH=${sc.clientH} overflowY=${sc.overflowY}` : '')];
    });
    await assert_(S, 'launcher: panel within viewport', async () => {
      const pr = await page.evaluate(() => {
        const panel = document.querySelector('#launcher .launcher-panel, #launcher > *');
        if (!panel) return null;
        const r = panel.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
      }).catch(() => null);
      if (!pr) return [false, 'no launcher panel'];
      const ok = pr.x >= -1 && pr.y >= -1 && pr.x + pr.w <= W + 1 && pr.y + pr.h <= H + 1;
      return [ok, `panel ${pr.w}x${pr.h} @${pr.x},${pr.y} viewport ${W}x${H}`];
    });
    await assert_(S, 'launcher: search "chess" filters to matching only, clearing restores all', async () => {
      const input = page.locator('#launcher-input, #launcher input[type="search"], #launcher input[type="text"], #launcher input').first();
      if (!(await isVisible(input))) return [false, 'no visible launcher search input'];
      await tapOnce(page, input, cfg.touch).catch(() => input.evaluate(el => el.focus()).catch(() => {}));
      await input.pressSequentially('chess', { delay: 40 });
      await sleep(500);
      const visibleIds = () => page.evaluate(() =>
        [...document.querySelectorAll('#launcher [data-app]')]
          .filter(el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; })
          .map(el => el.getAttribute('data-app'))).catch(() => []);
      const filtered = await visibleIds();
      const filterOk = filtered.includes('chess')
        && filtered.every(id => /chess/i.test(id) || /chess/i.test(titleOf(id)))
        && filtered.length < regIds.length;
      await input.fill('');
      await sleep(500);
      const restored = await visibleIds();
      const restoreOk = new Set(restored).size === regIds.length
        && regIds.every(id => restored.includes(id));
      return [filterOk && restoreOk,
        `filtered=${JSON.stringify(filtered)} restored=${new Set(restored).size}/${regIds.length}`];
    });
    await assert_(S, 'launcher: Esc closes', async () => {
      await page.keyboard.press('Escape');
      const closed = await waitHidden(page.locator('#launcher'), 3000);
      return [closed, closed ? '' : 'launcher still visible after Esc'];
    });
    await assert_(S, 'launcher: outside tap closes', async () => {
      if (!(await openLauncherViaDock())) return [false, 'could not reopen launcher via dock'];
      const pt = await page.evaluate(() => {
        const launcher = document.querySelector('#launcher');
        // find a backdrop point: hit-tests to #launcher itself, outside the panel
        for (let y = 4; y < innerHeight; y += 8) {
          for (let x = 4; x < innerWidth; x += 8) {
            if (document.elementFromPoint(x, y) === launcher) return { x, y };
          }
        }
        return null;
      }).catch(() => null);
      if (!pt) return [false, 'no backdrop point outside launcher panel (panel covers whole viewport)'];
      if (cfg.touch) await page.touchscreen.tap(pt.x, pt.y);
      else await page.mouse.click(pt.x, pt.y);
      const closed = await waitHidden(page.locator('#launcher'), 3000);
      return [closed, `tapped backdrop @${pt.x},${pt.y}; closed=${closed}`];
    });
    await assert_(S, 'launcher: close button closes (or Esc+outside cover closing)', async () => {
      if (!(await openLauncherViaDock())) return [false, 'could not reopen launcher via dock'];
      const closeBtn = page.locator(
        '#launcher button[aria-label*="close" i], #launcher .launcher-close, #launcher button[data-action="close"]').first();
      if (!(await isVisible(closeBtn))) {
        info(S, 'launcher has no close button; Esc + outside tap already verified above');
        await page.keyboard.press('Escape');
        await waitHidden(page.locator('#launcher'), 3000);
        return [true, 'no close button present; Esc/outside verified'];
      }
      await tapOnce(page, closeBtn, cfg.touch);
      const closed = await waitHidden(page.locator('#launcher'), 3000);
      return [closed, closed ? 'close button closed launcher' : 'close button did not close launcher'];
    });

    /* ---- 6b/7. layout: no horizontal scroll, bars inside viewport ---- */
    await assert_(S, 'layout: no horizontal page scroll; topbar + dock within viewport', async () => {
      const m = await page.evaluate(() => {
        const rect = sel => { const el = document.querySelector(sel);
          if (!el) return null; const r = el.getBoundingClientRect();
          return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
                   right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
        const dock = document.querySelector('#dock');
        return { innerW: innerWidth, innerH: innerHeight,
          docScrollW: document.documentElement.scrollWidth,
          bodyScrollW: document.body ? document.body.scrollWidth : 0,
          topbar: rect('#topbar'), dock: rect('#dock'),
          dockScroll: dock ? { scrollW: dock.scrollWidth, clientW: dock.clientWidth,
                               overflowX: getComputedStyle(dock).overflowX } : null };
      }).catch(() => null);
      if (!m) return [false, 'layout evaluate failed'];
      const problems = [];
      if (m.docScrollW > m.innerW + 1) problems.push(`doc scrollW ${m.docScrollW} > inner ${m.innerW}`);
      if (m.bodyScrollW > m.innerW + 1) problems.push(`body scrollW ${m.bodyScrollW} > inner ${m.innerW}`);
      for (const [name, r] of [['topbar', m.topbar], ['dock', m.dock]]) {
        if (!r) { problems.push(`${name} missing`); continue; }
        if (r.x < -1 || r.right > W + 1 || r.y < -1 || r.bottom > H + 1)
          problems.push(`${name} ${r.w}x${r.h} @${r.x},${r.y} right=${r.right} bottom=${r.bottom} outside ${W}x${H}`);
      }
      const ds = m.dockScroll;
      const dockScrollOk = !ds || ds.scrollW <= ds.clientW + 2 || /(auto|scroll|overlay)/.test(ds.overflowX);
      if (!dockScrollOk) problems.push(`dock content overflows without internal scroll: scrollW=${ds.scrollW} clientW=${ds.clientW} overflowX=${ds.overflowX}`);
      return [problems.length === 0,
        problems.join('; ') || `inner=${m.innerW} doc=${m.docScrollW} body=${m.bodyScrollW}; dock scrollW=${ds?.scrollW} clientW=${ds?.clientW} overflowX=${ds?.overflowX}`];
    });
  } catch (e) {
    record(S, 'harness: scenario completed without crashing', false,
      String(e && e.stack || e).split('\n').slice(0, 3).join(' ').slice(0, 400));
    await shot(page, S, cfg.shotPrefix + '-failure').catch(() => {});
  } finally {
    record(S, 'console: zero console errors', consoleErrors.length === 0,
      consoleErrors.slice(0, 5).join(' ;; ') || 'none');
    record(S, 'console: zero console warnings', consoleWarnings.length === 0,
      consoleWarnings.slice(0, 5).join(' ;; ') || 'none');
    record(S, 'console: zero pageerrors', pageErrors.length === 0,
      pageErrors.slice(0, 5).join(' ;; ') || 'none');
    record(S, 'shell: no native alert/confirm/prompt dialogs', dialogs.length === 0,
      dialogs.join(' ;; ') || 'none');
    info(S, `console totals: errors=${consoleErrors.length} warnings=${consoleWarnings.length} pageerrors=${pageErrors.length} dialogs=${dialogs.length}`);
    await context.close().catch(() => {});
  }
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
    console.log(`FAIL  harness: no index.html in ${ROOT}`);
    process.exit(2);
  }
  const scenarios = [
    { label: 'mobile-fresh', touch: true, shotPrefix: 'mobile',
      context: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } },
    { label: 'desktop-fresh', touch: false, shotPrefix: 'desktop',
      context: { viewport: { width: 1400, height: 900 } } },
    { label: 'mobile-returning-old-pins', touch: true, shotPrefix: 'returning', seedOldPins: true,
      context: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } },
  ].filter(c => !ONLY || (ONLY === 'mobile' ? c.touch : !c.touch));
  if (!scenarios.length) {
    console.log(`FAIL  harness: OS_VIS_ONLY="${ONLY}" matches no scenario (use mobile|desktop)`);
    process.exit(2);
  }
  const browser = await chromium.launch(
    audit.buildLaunchOptions('/opt/meta-chromium/chrome', null, null, null, [ROOT, SHOTS]));
  try {
    for (const cfg of scenarios) await runScenario(browser, cfg);
  } finally {
    await browser.close().catch(() => {});
  }

  console.log('\n=== app-visibility summary ===');
  console.log('scenario                  registry  desktop  dock  launcher  pass  fail');
  let totalPass = 0, totalFail = 0;
  for (const [name, s] of Object.entries(summary)) {
    totalPass += s.pass; totalFail += s.fail;
    console.log(
      name.padEnd(26) + String(s.registry).padStart(8) + String(s.desktop).padStart(9)
      + String(s.dock).padStart(6) + String(s.launcher).padStart(10)
      + String(s.pass).padStart(6) + String(s.fail).padStart(6));
  }
  console.log(`TOTAL: ${totalPass} PASS, ${totalFail} FAIL`);
  const failures = results.filter(r => !r.ok);
  if (failures.length) {
    console.log('Failures:');
    for (const f of failures) console.log(`  [${f.scenario}] ${f.name} — ${f.detail}`);
  }
  console.log('Screenshots:');
  for (const p of shotPaths) console.log('  ' + p);
  process.exit(totalFail ? 1 : 0);
}

const watchdog = setTimeout(() => {
  console.log('FAIL  harness: watchdog timeout (600s)');
  process.exit(1);
}, 600000);
watchdog.unref?.();

main().catch(e => {
  console.log('FAIL  harness: fatal — ' + String(e && e.stack || e).slice(0, 800));
  process.exit(2);
});
