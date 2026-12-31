// SolsticeOS — Tester 3: mobile (390x844 touch) + accessibility + sky-phase harness.
// Real Chromium via bundled Playwright + sandbox launch options; OS files served
// by route interception as http://os.test/** (no localhost in sandbox).
// Contracts (PLAN.md §8): IDs #boot #login #desktop #topbar #desktop-icons
// #window-layer #dock #launcher; dock/desktop/launcher buttons carry data-app;
// windows role=dialog; Sol.Sky.setOverride(hour)+frame() deterministic;
// CSS vars --ink/--glass/--sky-* on :root. Single tap opens everything.
// Usage: node tests/mobile-a11y.mjs [--wait=<seconds for index.html to appear>]
// Screenshots: /tmp/os-shots/sky-*.png (+ mobile-login/desktop/launcher/window)
// Exit: 0 all pass, 1 any FAIL.

import { chromium } from '/opt/muse/assets/spaces/ts-runtime/dist/node_modules/playwright/index.mjs';
import * as audit from '/opt/muse/assets/spaces/ts-runtime/dist/playwright-audit.js';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = '/home/hatch/workspace/browser-os';
const SHOTS = '/tmp/os-shots';
const BASE = 'http://os.test';
const waitArg = process.argv.find(a => a.startsWith('--wait='));
const WAIT_MS = waitArg ? Math.max(0, parseInt(waitArg.slice(7), 10) || 0) * 1000 : 0;

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; failures.push(name); console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
}
function info(msg) { console.log(`INFO  ${msg}`); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- color helpers (contrast estimate) ----------
function parseColor(s) {
  if (!s) return null;
  s = String(s).trim().toLowerCase();
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map(c => c + c).join('');
    if (h.length === 6) h += 'ff';
    if (h.length !== 8) return null;
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16),
             b: parseInt(h.slice(4, 6), 16), a: parseInt(h.slice(6, 8), 16) / 255 };
  }
  m = s.match(/^color\(srgb\s+([^)]+)\)$/); // Chromium computed color-mix output
  if (m) {
    const p = m[1].split(/[\s/]+/).filter(Boolean).map(Number);
    if (p.length < 3 || p.some(Number.isNaN)) return null;
    return { r: p[0] * 255, g: p[1] * 255, b: p[2] * 255, a: p.length > 3 ? p[3] : 1 };
  }
  m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    if (p.length < 3 || p.some(Number.isNaN)) return null;
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  return null;
}
const composite = (fg, bg) => fg && bg
  ? { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a),
      b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 } : null;
function luminance(c) {
  const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
function contrast(a, b) {
  if (!a || !b) return null;
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
const fmtC = c => c ? `rgb(${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)}${c.a < 1 ? ',' + c.a.toFixed(2) : ''})` : 'unparsed';

// ---------- static file serving via route interception ----------
const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain', '.md': 'text/plain' };
async function serveRoute(route) {
  const url = new URL(route.request().url());
  if (url.origin !== BASE) return route.abort('blockedbyclient'); // offline: zero external requests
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

// ---------- page helpers ----------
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
// First locator (from a list of selector strings) that is visible; returns {loc, sel} or null.
async function firstVisible(page, selectors) {
  for (const sel of selectors) {
    const loc = page.locator(sel);
    const n = await loc.count().catch(() => 0);
    for (let i = 0; i < n; i++) {
      if (await isVisible(loc.nth(i))) return { loc: loc.nth(i), sel };
    }
  }
  return null;
}
const windowCount = page => page.evaluate(() =>
  [...document.querySelectorAll('#window-layer [role="dialog"], #window-layer .window, #window-layer .win, #window-layer > *')]
    .filter(el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; }).length
).catch(() => -1);

async function waitWindow(page, before, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await windowCount(page) > before) return true;
    await sleep(150);
  }
  return false;
}

// A11y audit of current DOM state; returns offender lists.
async function auditA11y(page) {
  return page.evaluate(() => {
    const nameOf = el => {
      const aria = el.getAttribute('aria-label');
      if (aria && aria.trim()) return aria.trim();
      const by = el.getAttribute('aria-labelledby');
      if (by) {
        const t = by.split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ').trim();
        if (t) return t;
      }
      const txt = (el.textContent || '').trim();
      if (txt) return txt;
      const img = el.querySelector('img[alt]');
      if (img && img.getAttribute('alt').trim()) return img.getAttribute('alt').trim();
      const title = el.getAttribute('title');
      if (title && title.trim()) return title.trim();
      if (el.value && String(el.value).trim()) return String(el.value).trim();
      return '';
    };
    const snip = el => (el.outerHTML || el.tagName).replace(/\s+/g, ' ').slice(0, 140);
    const shown = el => !el.closest('[aria-hidden="true"]')
      && (el.checkVisibility ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
                             : getComputedStyle(el).display !== 'none');
    const buttons = [...document.querySelectorAll('button, [role="button"], input[type="button"], input[type="submit"]')]
      .filter(shown);
    const unnamed = buttons.filter(el => !nameOf(el)).map(snip);
    const imgs = [...document.querySelectorAll('img')].filter(shown)
      .filter(el => !el.hasAttribute('alt') && el.getAttribute('aria-hidden') !== 'true'
        && !['presentation', 'none'].includes(el.getAttribute('role') || ''))
      .map(snip);
    const svgs = [...document.querySelectorAll('svg')].filter(shown)
      .filter(el => el.getAttribute('aria-hidden') !== 'true'
        && !(el.getAttribute('role') === 'img' && (el.getAttribute('aria-label') || el.querySelector('title'))))
      .map(snip);
    const canvases = [...document.querySelectorAll('canvas')].filter(shown)
      .filter(el => el.getAttribute('aria-hidden') !== 'true'
        && !(el.getAttribute('aria-label') || el.getAttribute('role') === 'img'))
      .map(snip);
    // :focus-visible rule with a real indicator, from loaded stylesheets
    let focusRule = '';
    const scan = rules => { for (const r of rules || []) {
      if (r.cssRules) scan(r.cssRules);
      if (r.selectorText && r.selectorText.includes(':focus-visible')) {
        const st = r.style;
        const ind = [st.outline, st.outlineStyle, st.boxShadow, st.borderColor]
          .filter(v => v && v !== 'none' && v !== '0px').join(' ');
        if (ind) focusRule = `${r.selectorText} { ${ind} }`.slice(0, 160);
      } } };
    for (const sh of document.styleSheets) { try { scan(sh.cssRules); } catch { /* cross-origin */ } }
    return { buttonCount: buttons.length, unnamed, imgs, svgs, canvases, focusRule,
             lang: document.documentElement.lang || '', title: document.title || '',
             version: document.querySelector('meta[name="solstice-version"]')?.content || '' };
  });
}
const a11yOffenders = { unnamed: new Set(), imgs: new Set(), svgs: new Set(), canvases: new Set() };
let a11yFocusRule = '', a11yMeta = null, a11yButtonsSeen = 0;
async function collectA11y(page, state) {
  const a = await auditA11y(page).catch(e => null);
  if (!a) { info(`a11y audit failed at ${state}`); return; }
  a11yButtonsSeen = Math.max(a11yButtonsSeen, a.buttonCount);
  for (const k of Object.keys(a11yOffenders)) a[k].forEach(s => a11yOffenders[k].add(s));
  if (a.focusRule) a11yFocusRule = a.focusRule;
  a11yMeta = a;
  info(`a11y @${state}: ${a.buttonCount} buttons, unnamed=${a.unnamed.length} img=${a.imgs.length} svg=${a.svgs.length} canvas=${a.canvases.length}`);
}

async function overflowState(page) {
  return page.evaluate(() => ({
    innerW: window.innerWidth,
    docScrollW: document.documentElement.scrollWidth,
    bodyScrollW: document.body ? document.body.scrollWidth : 0,
  })).catch(() => null);
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  // Parallel build: optionally wait for the shell to land.
  const t0 = Date.now();
  while (!fs.existsSync(path.join(ROOT, 'index.html')) && Date.now() - t0 < WAIT_MS) await sleep(1000);
  if (!fs.existsSync(path.join(ROOT, 'index.html'))) {
    check('boot: index.html exists', false, `${ROOT}/index.html missing (OS still building?)`);
    return finish();
  }
  check('boot: index.html exists', true);

  const browser = await chromium.launch(
    audit.buildLaunchOptions('/opt/meta-chromium/chrome', null, null, null,
      ['/home/hatch/workspace/browser-os', '/tmp/os-shots']));
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
    deviceScaleFactor: 2, userAgent: undefined,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const consoleErrors = [], consoleWarnings = [], pageErrors = [], dialogs = [];
  page.on('console', m => {
    if (m.type() === 'error') consoleErrors.push(m.text());
    else if (m.type() === 'warning') consoleWarnings.push(m.text());
  });
  page.on('pageerror', e => pageErrors.push(String(e && e.message || e)));
  page.on('dialog', async d => { dialogs.push(d.type() + ': ' + d.message()); await d.dismiss().catch(() => {}); });
  await page.route('**/*', serveRoute);

  try {
    // ---- boot ----
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    const booted = await page.waitForFunction(
      () => window.Sol && document.querySelector('#login, #desktop'), null, { timeout: 10000 })
      .then(() => true).catch(() => false);
    check('boot: Sol namespace + shell DOM appear', booted);
    // Boot splash is skippable by click (§2); tap it if it lingers.
    if (await isVisible(page.locator('#boot'))) {
      await page.locator('#boot').tap({ timeout: 2000 }).catch(() => {});
      await waitHidden(page.locator('#boot'), 4000);
    }
    const loginUp = await waitVisible(page.locator('#login'), 8000);
    const desktopUpEarly = await isVisible(page.locator('#desktop'));
    check('boot: reaches login (or desktop if session persisted)', loginUp || desktopUpEarly,
      `login=${loginUp} desktop=${desktopUpEarly}`);
    await page.screenshot({ path: `${SHOTS}/mobile-login.png` }).catch(() => {});
    await collectA11y(page, 'login');

    // ---- guest login by tap ----
    if (loginUp && !desktopUpEarly) {
      const guest = await firstVisible(page, [
        '#guest-btn', '#login button[data-action="guest"]', '#login [data-guest]',
        '#login button:has-text("Guest")', '#login [role="button"]:has-text("Guest")',
        'button:has-text("Continue as guest")', 'button:has-text("Guest")',
      ]);
      if (!guest) {
        const dump = await page.evaluate(() =>
          [...document.querySelectorAll('#login button, #login [role="button"]')]
            .map(b => (b.getAttribute('aria-label') || b.textContent || '').trim()).join(' | ')).catch(() => '?');
        check('login: guest button present', false, `login buttons: ${dump}`);
      } else {
        await guest.loc.tap();
        const inDesktop = await waitVisible(page.locator('#desktop'), 8000)
          && await waitVisible(page.locator('#dock'), 4000);
        check('login: guest tap reaches desktop+dock', inDesktop, `via ${guest.sel}`);
      }
    } else {
      info('login: session already active, guest tap skipped');
    }
    await sleep(600); // let desktop icons/dock render
    await page.screenshot({ path: `${SHOTS}/mobile-desktop.png` }).catch(() => {});
    await collectA11y(page, 'desktop');

    const ov0 = await overflowState(page);
    check('mobile: no horizontal page overflow on desktop',
      !!ov0 && ov0.docScrollW <= ov0.innerW + 1 && ov0.bodyScrollW <= ov0.innerW + 1,
      ov0 ? `inner=${ov0.innerW} doc=${ov0.docScrollW} body=${ov0.bodyScrollW}` : 'no reading');

    // Touch targets: dock/desktop/topbar controls >= 40px (§3).
    const smallTargets = await page.evaluate(() => {
      const els = [...document.querySelectorAll('#dock button, #desktop-icons button, #topbar button')];
      return els.filter(el => { const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && (r.width < 40 || r.height < 40); })
        .map(el => `${el.getAttribute('data-app') || el.getAttribute('aria-label') || el.textContent.trim().slice(0, 20)} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`);
    }).catch(() => []);
    check('mobile: dock/desktop/topbar touch targets >=40px', smallTargets.length === 0,
      smallTargets.length ? smallTargets.slice(0, 8).join(', ') : 'all >=40px');

    // ---- desktop icon SINGLE tap opens (Round 1 regression) ----
    let desktopApp = null;
    const icons = page.locator('#desktop-icons [data-app]');
    const iconCount = await icons.count().catch(() => 0);
    check('desktop: icons with data-app present', iconCount > 0, `${iconCount} icons`);
    let firstIcon = null;
    for (let i = 0; i < iconCount; i++) {
      if (await isVisible(icons.nth(i))) { firstIcon = icons.nth(i); break; }
    }
    if (firstIcon) {
      desktopApp = await firstIcon.getAttribute('data-app');
      const before = await windowCount(page);
      await firstIcon.tap(); // exactly ONE tap — no double-tap
      const opened = await waitWindow(page, before);
      check(`desktop: SINGLE tap opens app (Round 1 regression)`, opened,
        `app=${desktopApp} windows ${before}->${await windowCount(page)}`);
      await sleep(400);
      await page.screenshot({ path: `${SHOTS}/mobile-window.png` }).catch(() => {});
      await collectA11y(page, 'window-open');
      await checkSheetAndClose(page, 'desktop-opened window');
    }

    // ---- dock tap opens ----
    const dockBtns = page.locator('#dock [data-app]');
    const dockCount = await dockBtns.count().catch(() => 0);
    check('dock: buttons with data-app present', dockCount > 0, `${dockCount} buttons`);
    let dockPick = null, dockApp = null;
    for (let i = 0; i < dockCount; i++) {
      const b = dockBtns.nth(i);
      const app = await b.getAttribute('data-app').catch(() => null);
      if (!app || app === desktopApp) continue;
      // scroll dock horizontally so the button is fully inside the viewport
      await b.evaluate(el => el.scrollIntoView({ block: 'nearest', inline: 'center' })).catch(() => {});
      await sleep(120);
      const box = await b.boundingBox().catch(() => null);
      if (box && box.x >= 0 && box.x + box.width <= 390 && box.y >= 0 && box.y + box.height <= 844) {
        dockPick = b; dockApp = app; break;
      }
    }
    if (dockPick) {
      const before = await windowCount(page);
      await dockPick.tap();
      const opened = await waitWindow(page, before);
      check('dock: single tap opens app', opened,
        `app=${dockApp} windows ${before}->${await windowCount(page)}`);
      await sleep(300);
      await checkSheetAndClose(page, 'dock-opened window');
    } else {
      check('dock: a tappable dock app found', false, 'none fully in viewport');
    }

    // ---- launcher: open / search / Esc ----
    const launcherBtn = await firstVisible(page, [
      '#dock .dock-launcher', '#dock button[aria-label="All apps"]', '#dock button[aria-label*="auncher" i]', '#dock button[data-action="launcher"]',
      '#dock button[data-app="launcher"]', '#topbar button[aria-label*="auncher" i]',
      '#topbar button[aria-label*="apps" i]', '#dock button[aria-label*="apps" i]',
      '#topbar button:first-of-type',
    ]);
    if (!launcherBtn) {
      check('launcher: launcher button present', false, 'no dock/topbar launcher control found');
    } else {
      await launcherBtn.loc.tap();
      const open = await waitVisible(page.locator('#launcher'), 4000);
      check('launcher: tap opens overlay', open, `via ${launcherBtn.sel}`);
      if (open) {
        await sleep(300);
        await collectA11y(page, 'launcher');
        const search = await firstVisible(page, [
          '#launcher-input', '#launcher input[type="search"]', '#launcher input[type="text"]', '#launcher input']);
        check('launcher: search input present', !!search);
        if (search) {
          // Real tap must land: a toast/grid overlaying search on mobile is a FAIL,
          // but keep going via keyboard (core focuses the input on open).
          let tapOk = true, tapErr = '';
          try { await search.loc.tap({ timeout: 4000 }); }
          catch (e) { tapOk = false; tapErr = String(e.message || e).split('\n').slice(0, 6).join(' '); }
          check('launcher: search input tappable (not covered by toast/grid)', tapOk, tapErr.slice(0, 300));
          if (!tapOk) await search.loc.evaluate(el => el.focus()).catch(() => {});
          await page.keyboard.type('calc', { delay: 40 });
          await sleep(500);
          const hit = await page.evaluate(() => {
            const vis = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el);
              return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden'; };
            const btns = [...document.querySelectorAll('#launcher [data-app]')].filter(vis);
            return { visible: btns.map(b => b.getAttribute('data-app')),
                     calc: btns.some(b => /calc/i.test(b.getAttribute('data-app') || '')
                       || /calculator/i.test(b.textContent || '')) };
          }).catch(() => ({ visible: [], calc: false }));
          check('launcher: search "calc" surfaces Calculator', hit.calc,
            `visible results: ${hit.visible.join(',') || '(none)'}`);
          await page.screenshot({ path: `${SHOTS}/mobile-launcher.png` }).catch(() => {});
        }
        await page.keyboard.press('Escape');
        const closed = await waitHidden(page.locator('#launcher'), 3000);
        check('launcher: Esc closes overlay', closed);
        const focusBack = await page.evaluate(() =>
          document.activeElement && document.activeElement !== document.body
            ? (document.activeElement.getAttribute('aria-label') || document.activeElement.tagName) : '(body)')
          .catch(() => '?');
        info(`launcher: focus after Esc -> ${focusBack}`);
      }
    }

    // ---- sky phases: override + frame + screenshot + contrast ----
    await skyPhases(page, desktopApp);

    // ---- a11y verdicts (aggregated across states) ----
    check('a11y: html lang set', !!(a11yMeta && a11yMeta.lang), `lang="${a11yMeta?.lang || ''}"`);
    check('a11y: title contains SolsticeOS', !!(a11yMeta && /solsticeos/i.test(a11yMeta.title)),
      `title="${a11yMeta?.title || ''}" version-meta="${a11yMeta?.version || '(none)'}"`);
    check('a11y: every button has an accessible name', a11yOffenders.unnamed.size === 0,
      a11yOffenders.unnamed.size
        ? [...a11yOffenders.unnamed].slice(0, 6).join(' ;; ')
        : `${a11yButtonsSeen} buttons seen across states`);
    check('a11y: images have alt or are aria-hidden', a11yOffenders.imgs.size === 0,
      [...a11yOffenders.imgs].slice(0, 4).join(' ;; ') || 'ok');
    check('a11y: svg icons aria-hidden or labeled', a11yOffenders.svgs.size === 0,
      [...a11yOffenders.svgs].slice(0, 4).join(' ;; ') || 'ok');
    check('a11y: canvases aria-hidden or labeled', a11yOffenders.canvases.size === 0,
      [...a11yOffenders.canvases].slice(0, 4).join(' ;; ') || 'ok');
    // Functional focus check: Tab should land somewhere with a visible indicator.
    let focusDetail = a11yFocusRule ? `rule: ${a11yFocusRule}` : 'no :focus-visible rule found';
    let focusFunctional = false;
    for (let i = 0; i < 15 && !focusFunctional; i++) {
      await page.keyboard.press('Tab');
      await sleep(60);
      focusFunctional = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return false;
        const s = getComputedStyle(el);
        return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0)
          || (s.boxShadow && s.boxShadow !== 'none');
      }).catch(() => false);
    }
    check('a11y: focus-visible style exists (rule + Tab indicator)',
      !!a11yFocusRule || focusFunctional, `${focusDetail}; tab-indicator=${focusFunctional}`);

    const ov1 = await overflowState(page);
    check('mobile: no horizontal page overflow at end',
      !!ov1 && ov1.docScrollW <= ov1.innerW + 1 && ov1.bodyScrollW <= ov1.innerW + 1,
      ov1 ? `inner=${ov1.innerW} doc=${ov1.docScrollW} body=${ov1.bodyScrollW}` : 'no reading');
  } catch (e) {
    check('harness: completed without crashing', false, String(e && e.stack || e).slice(0, 500));
    await page.screenshot({ path: `${SHOTS}/mobile-failure.png` }).catch(() => {});
  } finally {
    check('console: zero console errors', consoleErrors.length === 0,
      consoleErrors.slice(0, 5).join(' ;; ') || 'none');
    check('console: zero pageerrors', pageErrors.length === 0,
      pageErrors.slice(0, 5).join(' ;; ') || 'none');
    check('console: zero console warnings (§8: warn = failure)', consoleWarnings.length === 0,
      consoleWarnings.slice(0, 5).join(' ;; ') || 'none');
    check('shell: no native alert/confirm/prompt dialogs', dialogs.length === 0,
      dialogs.join(' ;; ') || 'none');
    await browser.close().catch(() => {});
  }
  finish();
}

// Window sheet fits viewport + close button reachable by tap; closes the window.
async function checkSheetAndClose(page, label) {
  const win = page.locator('#window-layer [role="dialog"], #window-layer .window, #window-layer .win').last();
  const box = await win.boundingBox().catch(() => null);
  check(`${label}: sheet fits viewport width (no horizontal overflow)`,
    !!box && box.x >= -1 && box.x + box.width <= 391 && box.width <= 390,
    box ? `x=${Math.round(box.x)} w=${Math.round(box.width)} y=${Math.round(box.y)} h=${Math.round(box.height)}` : 'no window box');
  check(`${label}: sheet reachable vertically (titlebar on-screen)`,
    !!box && box.y >= 0 && box.y < 844, box ? `y=${Math.round(box.y)}` : 'no window box');
  const ov = await overflowState(page);
  check(`${label}: no horizontal page overflow with window open`,
    !!ov && ov.docScrollW <= ov.innerW + 1,
    ov ? `inner=${ov.innerW} doc=${ov.docScrollW}` : 'no reading');

  const closeBtn = await firstVisible(page, [
    '#window-layer [role="dialog"] button[aria-label*="close" i]',
    '#window-layer .window button[aria-label*="close" i]', '#window-layer .win button[aria-label*="close" i]',
    '#window-layer button[data-action="close"]', '#window-layer .win-close',
    '#window-layer button[aria-label="×"]',
  ]);
  if (!closeBtn) { check(`${label}: close button present`, false); return; }
  const cb = await closeBtn.loc.boundingBox().catch(() => null);
  check(`${label}: close button reachable in viewport`,
    !!cb && cb.x >= 0 && cb.y >= 0 && cb.x + cb.width <= 390 && cb.y + cb.height <= 844
      && cb.width >= 32 && cb.height >= 32,
    cb ? `${Math.round(cb.width)}x${Math.round(cb.height)} @${Math.round(cb.x)},${Math.round(cb.y)}` : 'no box');
  const before = await windowCount(page);
  await closeBtn.loc.tap();
  const t0 = Date.now();
  let closed = false;
  while (Date.now() - t0 < 4000) {
    if (await windowCount(page) < before) { closed = true; break; }
    await sleep(150);
  }
  check(`${label}: close tap closes window`, closed,
    `windows ${before}->${await windowCount(page)}`);
}

async function skyPhases(page, desktopApp) {
  const hasSky = await page.evaluate(() =>
    !!(window.Sol && Sol.Sky && typeof Sol.Sky.setOverride === 'function'
       && typeof Sol.Sky.frame === 'function')).catch(() => false);
  check('sky: Sol.Sky.setOverride + frame() available', hasSky);
  if (!hasSky) return;

  // Open a window so glass/window background can be sampled each phase.
  const openWin = async () => {
    if (await windowCount(page) > 0) return true;
    const icon = desktopApp
      ? page.locator(`#desktop-icons [data-app="${desktopApp}"]`).first()
      : page.locator('#desktop-icons [data-app]').first();
    if (!await isVisible(icon)) return false;
    const before = await windowCount(page);
    await icon.tap().catch(() => {});
    return waitWindow(page, before, 4000);
  };
  const closeWins = async () => {
    await page.evaluate(() => { try { Sol.WM && Sol.WM.closeAll && Sol.WM.closeAll(); } catch {} })
      .catch(() => {});
    await sleep(350);
    if (await windowCount(page) > 0) { // fall back to tapping close
      const c = await firstVisible(page, ['#window-layer button[aria-label*="close" i]']);
      if (c) { await c.loc.tap().catch(() => {}); await sleep(350); }
    }
  };

  const phases = [
    { hour: 7, name: 'dawn', expect: ['dawn', 'day'] },
    { hour: 12, name: 'day', expect: ['day'] },
    { hour: 19, name: 'dusk', expect: ['dusk', 'night'] },
    { hour: 0, name: 'night', expect: ['night'] },
  ];
  const samples = {};
  for (const ph of phases) {
    await openWin();
    await page.evaluate(h => { Sol.Sky.setOverride(h); Sol.Sky.frame(); }, ph.hour);
    await sleep(450); // onChange throttled 4/s; let CSS vars settle
    const s = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const win = [...document.querySelectorAll('#window-layer [role="dialog"], #window-layer .window, #window-layer .win')]
        .filter(el => el.getBoundingClientRect().width > 0).pop();
      const now = (Sol.Sky.now && Sol.Sky.now()) || {};
      return {
        ink: root.getPropertyValue('--ink').trim(),
        glass: root.getPropertyValue('--glass').trim(),
        skyTop: root.getPropertyValue('--sky-top').trim(),
        skyMid: root.getPropertyValue('--sky-mid').trim(),
        skyHorizon: root.getPropertyValue('--sky-horizon').trim(),
        winBg: win ? getComputedStyle(win).backgroundColor : '',
        winColor: win ? getComputedStyle(win).color : '',
        phase: now.phase || '', hour: now.hour,
        palette: now.palette || null,
      };
    }).catch(() => null);
    samples[ph.name] = s;
    if (!s) { check(`sky ${ph.name} (${ph.hour}h): sample readable`, false); continue; }

    const ink = parseColor(s.ink) || parseColor(s.winColor);
    const skyMid = parseColor(s.skyMid) || parseColor(s.palette?.mid);
    // Effective window background: window bg (or --glass) composited over sky-mid backdrop.
    let winEff = composite(parseColor(s.winBg), skyMid);
    if (!winEff || parseColor(s.winBg)?.a === 0) winEff = composite(parseColor(s.glass), skyMid);
    const ratio = contrast(ink, winEff);
    const ratioSky = contrast(ink, skyMid);
    info(`sky ${ph.name} ${ph.hour}h: phase=${s.phase} ink=${s.ink} (${fmtC(ink)}) ` +
      `glass=${s.glass} winBg=${s.winBg} sky-mid=${s.skyMid} ` +
      `contrast ink/window≈${ratio ? ratio.toFixed(2) : '?'} ink/sky≈${ratioSky ? ratioSky.toFixed(2) : '?'}`);
    check(`sky ${ph.name} (${ph.hour}h): phase is ${ph.expect.join('|')}`,
      ph.expect.includes(s.phase), `phase=${s.phase || '(none)'} hour=${s.hour}`);
    check(`sky ${ph.name}: --ink vs window background contrast >= 4.5 (estimate)`,
      ratio !== null && ratio >= 4.5,
      `ratio≈${ratio ? ratio.toFixed(2) : 'unparsed'} ink=${fmtC(ink)} winEff=${fmtC(winEff)}`);

    await closeWins(); // clean sky for the screenshot
    await page.evaluate(() => Sol.Sky.frame()).catch(() => {});
    await sleep(900); // let window close/minimize animation fully clear
    const shot = `${SHOTS}/sky-${String(ph.hour).padStart(2, '0')}-${ph.name}.png`;
    await page.screenshot({ path: shot }).catch(() => {});
    check(`sky ${ph.name}: screenshot saved`, fs.existsSync(shot), shot);
  }
  // Ink must flip: dark ink on bright day, light ink at night.
  const dayInk = parseColor(samples.day?.ink), nightInk = parseColor(samples.night?.ink);
  const dayL = dayInk ? luminance(dayInk) : null, nightL = nightInk ? luminance(nightInk) : null;
  check('sky: ink flips day (dark) vs night (light)',
    dayL !== null && nightL !== null && dayL < 0.35 && nightL > 0.6 && nightL - dayL > 0.4,
    `day ink=${samples.day?.ink} L=${dayL?.toFixed(3)} night ink=${samples.night?.ink} L=${nightL?.toFixed(3)}`);
  await page.evaluate(() => { Sol.Sky.setOverride(null); Sol.Sky.frame(); }).catch(() => {});
}

function finish() {
  console.log(`\n=== mobile-a11y: ${pass} PASS, ${fail} FAIL ===`);
  if (failures.length) console.log('Failed: ' + failures.join(' | '));
  console.log(`Screenshots in ${SHOTS}/`);
  process.exit(fail ? 1 : 0);
}

const watchdog = setTimeout(() => {
  console.log('FAIL  harness: watchdog timeout (150s)');
  process.exit(1);
}, 150000);
watchdog.unref?.();

main().catch(e => {
  console.log('FAIL  harness: fatal — ' + String(e && e.stack || e).slice(0, 800));
  process.exit(1);
});
