// SolsticeOS logic tests (Tester 2) — PLAN.md §2/§6/§8 contracts.
//
// Real headless Chromium (bundled Playwright + sandbox launch options from
// playwright-audit.js), OS served via route interception as http://os.test/**
// -> ~/workspace/browser-os (override root with SOLSTICE_ROOT for debugging).
//
// Coverage: Auth create/login/wrong-pass/duplicate/guest/delete; FS seed tree
// (exact names), create/rename/move/cycle-reject/collision/search/remove,
// per-user isolation; Settings persistence across reload; XSS payloads in a
// filename and a username rendering inert in Files/login; Calculator via UI
// (7*8=56); Spreadsheet =SUM formula; Terminal echo/ls; Chess e2-e4 legal,
// illegal move rejected, AI replies; visibility counts (desktop grid and
// launcher == app registry); Whiteboard draw/save/load + draft restore and
// corrupt/foreign board rejection; Studio (DAW) project save/load validation
// + clamping and WAV export header; Spreadsheet memoized cumulative SUM and
// formula guards (#CIRC!/#REF!/#DIV/0!/#NAME?/text/depth); Terminal
// cp/cp -r/mv/grep/find/tree against the real FS; Settings import
// sanitization (whitelist, clamps, unknown keys, corrupt JSON); App Store
// rating persistence across reload; Snake direction-queue logic via UI.
// Zero console errors / pageerrors.
//
// Tests drive the public contracts (Sol.Auth / Sol.FS / Sol.Settings via
// page.evaluate) plus real UI clicks for apps. App windows are found by the
// DOM contract (role=dialog, data-app="<id>" buttons); spreadsheet cells and
// chess squares are discovered generically (data-cell/data-square attrs,
// aria labels, table/grid geometry) because app internals are not contracted.
//
// Every test prints PASS/FAIL; process exits nonzero if any test fails.
// Run: node tests/logic.mjs

import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.SOLSTICE_ROOT
  ? path.resolve(process.env.SOLSTICE_ROOT)
  : path.resolve(HERE, '..');
const ORIGIN = 'http://os.test';

const ALICE = 'LogicAlice';
const BOB = 'LogicBob';
const TEMP = 'LogicTemp';
const PASS = 'pass1234';
const XSS_NAME = '<img src=x onerror=alert(1)>.txt';
const XSS_USER = '<svg onload=alert(2)>'; // 21 chars: fits length cap, tests charset/escaping

// ---------------------------------------------------------------- framework
const results = [];
let currentTest = '(boot)';

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}
function assertEq(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg || 'not equal'}: expected ${e}, got ${a}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function test(name, fn, timeoutMs = 60000) {
  currentTest = name;
  const t0 = Date.now();
  try {
    const detail = await Promise.race([
      fn(),
      sleep(timeoutMs).then(() => {
        throw new Error(`timed out after ${timeoutMs}ms`);
      }),
    ]);
    results.push({ name, ok: true });
    console.log(`PASS ${name}${detail ? ` — ${detail}` : ''} (${Date.now() - t0}ms)`);
  } catch (err) {
    results.push({ name, ok: false, error: String(err && err.message || err) });
    console.log(`FAIL ${name} — ${String(err && err.message || err)} (${Date.now() - t0}ms)`);
  }
}

// Watchdog: never hang the gate.
setTimeout(() => {
  console.log('FAIL watchdog — suite exceeded 600s, aborting');
  process.exit(2);
}, 600000);

// ------------------------------------------------------------------- server
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.webp': 'image/webp',
};

async function serveRoute(route) {
  const url = new URL(route.request().url());
  if (!/^https?:$/.test(url.protocol)) return route.continue().catch(() => {});
  if (url.hostname !== 'os.test') {
    // No external network in the sandbox; abort (weather/browser fetches).
    return route.abort('blockedbyclient').catch(() => {});
  }
  try {
    let rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (rel === 'favicon.ico') {
      return route.fulfill({ status: 204, body: '' });
    }
    let file = path.resolve(ROOT, rel || 'index.html');
    if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
      return route.fulfill({ status: 403, body: 'forbidden' });
    }
    let st = await stat(file).catch(() => null);
    if (st && st.isDirectory()) {
      file = path.join(file, 'index.html');
      st = await stat(file).catch(() => null);
    }
    if (!st || !st.isFile()) {
      return route.fulfill({ status: 404, contentType: 'text/plain', body: `not found: ${rel}` });
    }
    const body = await readFile(file);
    return route.fulfill({
      status: 200,
      contentType: MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      headers: { 'cache-control': 'no-store' },
      body,
    });
  } catch (err) {
    return route.fulfill({ status: 500, body: String(err) }).catch(() => {});
  }
}

// --------------------------------------------------------------------- main
let browser, page;
const consoleErrors = [];
const consoleWarnings = [];
const externalNetErrors = [];
const dialogs = [];

async function main() {
  const indexStat = await stat(path.join(ROOT, 'index.html')).catch(() => null);
  if (!indexStat) {
    console.log(`FAIL boot — index.html missing under ${ROOT} (OS not built yet)`);
    process.exit(1);
  }

  const pw = await import('/opt/muse/assets/spaces/ts-runtime/dist/node_modules/playwright/index.mjs');
  const audit = await import('/opt/muse/assets/spaces/ts-runtime/dist/playwright-audit.js');
  const chromium = pw.chromium || (pw.default && pw.default.chromium);
  const exe = typeof audit.findSystemChrome === 'function'
    ? audit.findSystemChrome() : '/opt/meta-chromium/chrome';
  browser = await chromium.launch(audit.buildLaunchOptions(exe, null, null, null));
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  page = await context.newPage();
  page.setDefaultTimeout(12000);

  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    const loc = (msg.location() && msg.location().url) || '';
    if (type === 'error') {
      // §8 allowlist: network failures for external (Browser/Weather) fetches.
      const external = (loc && !loc.startsWith(ORIGIN)) ||
        /net::ERR_|Failed to load resource/.test(text) && !loc.startsWith(ORIGIN);
      if (external && /net::ERR_|Failed to load resource/.test(text)) {
        externalNetErrors.push(`${text} @ ${loc}`);
      } else {
        consoleErrors.push(`[${currentTest}] ${text}${loc ? ` @ ${loc}` : ''}`);
      }
    } else if (type === 'warning') {
      consoleWarnings.push(`[${currentTest}] ${text}`);
    }
  });
  page.on('pageerror', (err) => {
    consoleErrors.push(`[${currentTest}] pageerror: ${err.message}`);
  });
  page.on('dialog', async (d) => {
    dialogs.push(`${d.type()}: ${d.message()}`);
    await d.dismiss().catch(() => {});
  });

  await page.route('**/*', serveRoute);

  // In-page test helpers + alert/confirm tripwires (XSS detection). The OS
  // must never call window.alert/confirm/prompt (§8); count any call.
  await page.addInitScript(() => {
    window.__logicAlerts = 0;
    window.__logicConfirms = 0;
    window.alert = () => { window.__logicAlerts += 1; };
    window.confirm = () => { window.__logicConfirms += 1; return false; };
    window.prompt = () => { window.__logicConfirms += 1; return null; };

    const strip = (n) => {
      if (!n || typeof n !== 'object') return n == null ? null : n;
      return {
        id: n.id, name: n.name, type: n.type, mime: n.mime,
        childCount: Array.isArray(n.children) ? n.children.length : undefined,
        children: Array.isArray(n.children)
          ? n.children.map((c) => (c && typeof c === 'object'
            ? { id: c.id, name: c.name, type: c.type } : c))
          : undefined,
      };
    };
    const normUser = (u) => {
      if (!u) return null;
      if (typeof u === 'string') return u;
      return u.name || u.username || u.id || null;
    };
    window.__logic = {
      strip, normUser,
      async auth(method, ...args) {
        try {
          const r = await window.Sol.Auth[method](...args);
          if (Array.isArray(r)) return { ok: true, list: r.map(normUser) };
          if (r && typeof r === 'object') {
            return {
              ok: r.ok, error: r.error, user: normUser(r.user || r.name),
              list: Array.isArray(r.users) ? r.users.map(normUser) : undefined,
            };
          }
          return { ok: !!r, value: r == null ? null : r };
        } catch (e) { return { ok: false, threw: String((e && e.message) || e) }; }
      },
      async current() {
        try {
          const r = await window.Sol.Auth.currentUser();
          // Contract result shape {ok,user}; tolerate bare user/string too.
          if (r && typeof r === 'object' && 'user' in r) return normUser(r.user);
          return normUser(r);
        } catch (e) { return `THREW:${(e && e.message) || e}`; }
      },
      async fs(method, ...args) {
        try {
          const FS = window.Sol.FS;
          const r = await FS[method](...args);
          if (method === 'children' || method === 'search') {
            const arr = Array.isArray(r) ? r : [];
            const out = [];
            for (const item of arr) {
              if (item && typeof item === 'object') out.push(strip(item));
              else out.push(strip(await FS.get(item)));
            }
            return { ok: true, list: out.filter(Boolean) };
          }
          if (method === 'read') {
            if (r && typeof r === 'object') return { ok: r.ok !== false, content: r.content, error: r.error };
            return { ok: r != null, content: r };
          }
          if (method === 'pathOf') {
            const p = Array.isArray(r) ? r.map((x) => (x && x.name) || x).join('/') : r;
            return { ok: p != null, path: p == null ? null : String(p) };
          }
          if (method === 'usageBytes') return { ok: typeof r === 'number', bytes: r };
          if (r && typeof r === 'object' && ('ok' in r || 'node' in r || 'error' in r)) {
            return { ok: r.ok, error: r.error, node: strip(r.node) };
          }
          if (r && typeof r === 'object' && r.id) return { ok: true, node: strip(r) };
          return { ok: r !== false && r != null, value: r == null ? null : r };
        } catch (e) { return { ok: false, threw: String((e && e.message) || e) }; }
      },
      async settings(method, ...args) {
        try {
          const r = await window.Sol.Settings[method](...args);
          return { ok: true, value: r === undefined ? null : r };
        } catch (e) { return { ok: false, threw: String((e && e.message) || e) }; }
      },
      apps() {
        try {
          return (window.Sol.apps || []).map((a) => ({ id: a.id, title: a.title }));
        } catch { return []; }
      },
      lsKeys() { try { return Object.keys(localStorage); } catch { return []; } },
    };
  });

  await page.goto(`${ORIGIN}/`, { waitUntil: 'domcontentloaded' });

  // ---------------------------------------------------------- page helpers
  const auth = (m, ...a) => page.evaluate(([mm, aa]) => window.__logic.auth(mm, ...aa), [m, a]);
  const currentUser = () => page.evaluate(() => window.__logic.current());
  const fs = (m, ...a) => page.evaluate(([mm, aa]) => window.__logic.fs(mm, ...aa), [m, a]);
  const settings = (m, ...a) => page.evaluate(([mm, aa]) => window.__logic.settings(mm, ...aa), [m, a]);

  async function waitSol() {
    await page.waitForFunction(
      () => window.Sol && window.Sol.Auth && window.Sol.FS && window.Sol.Settings,
      null, { timeout: 15000 },
    ).catch(async () => {
      const keys = await page.evaluate(() => (window.Sol ? Object.keys(window.Sol) : null)).catch(() => null);
      throw new Error(`Sol.Auth/FS/Settings not ready; Sol keys: ${JSON.stringify(keys)}`);
    });
  }

  async function dismissBoot() {
    const boot = page.locator('#boot');
    if (await boot.isVisible().catch(() => false)) {
      await boot.click({ timeout: 1500 }).catch(() => {});
      await sleep(350);
    }
  }

  async function waitDesktop() {
    await dismissBoot();
    await page.waitForFunction(() => {
      const d = document.querySelector('#desktop');
      const dock = document.querySelector('#dock');
      const vis = (el) => el && el.getClientRects().length &&
        getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
      return vis(d) && vis(dock) && dock.querySelectorAll('button').length > 0;
    }, null, { timeout: 12000 });
    await dismissBoot();
  }

  async function loginAndReload(name, pass) {
    const r = await auth('login', name, pass);
    assert(r.ok, `login ${name} failed: ${JSON.stringify(r)}`);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitSol();
    await waitDesktop();
    const cur = await currentUser();
    assert(cur && cur.toLowerCase() === name.toLowerCase(),
      `after reload currentUser=${cur}, expected ${name} (session persistence)`);
  }

  // Tag the app window (role=dialog per §8) so Playwright can scope to it.
  async function tagWindow(title, appId) {
    return page.evaluate(([t, id]) => {
      const vis = (el) => {
        const r = el.getBoundingClientRect();
        return r.width > 180 && r.height > 120 &&
          getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
      };
      const cands = [...document.querySelectorAll('[role="dialog"], .window, [data-window]')]
        .filter((el) => el.id !== 'window-layer' && vis(el));
      let best = null; let bestScore = -1;
      for (const el of cands) {
        const label = `${el.getAttribute('aria-label') || ''} ${el.dataset.app || ''}`;
        const head = [...el.querySelectorAll('h1,h2,h3,[class*="title"]')]
          .map((h) => h.textContent || '').join(' ');
        let score = 0;
        if (id && el.dataset.app === id) score += 5;
        if (label.toLowerCase().includes(t.toLowerCase())) score += 4;
        if (head.toLowerCase().includes(t.toLowerCase())) score += 3;
        if (score > bestScore) { bestScore = score; best = el; }
      }
      document.querySelectorAll('[data-logic-win]').forEach((e) => e.removeAttribute('data-logic-win'));
      if (!best || bestScore <= 0) {
        return { found: false, dialogs: cands.map((c) => c.getAttribute('aria-label') || c.className) };
      }
      best.setAttribute('data-logic-win', t);
      return { found: true, label: best.getAttribute('aria-label') || '' };
    }, [title, appId]);
  }
  const winLoc = (title) => page.locator(`[data-logic-win="${title}"]`);

  async function resolveApp(fallbackId, fallbackTitle, pattern) {
    const apps = await page.evaluate(() => window.__logic.apps()).catch(() => []);
    const hit = apps.find((a) => pattern.test(a.id) || pattern.test(a.title || ''));
    return hit ? { id: hit.id, title: hit.title || fallbackTitle, apps }
      : { id: fallbackId, title: fallbackTitle, apps };
  }

  async function openApp(fallbackId, fallbackTitle, pattern) {
    const { id, title, apps } = await resolveApp(fallbackId, fallbackTitle, pattern);
    if ((await tagWindow(title, id)).found) return { id, title };

    const tryClicks = async (locator, max = 4) => {
      const n = Math.min(await locator.count().catch(() => 0), max);
      for (let i = 0; i < n; i++) {
        await locator.nth(i).click({ timeout: 6000 }).catch(() => {});
        await sleep(450);
        if ((await tagWindow(title, id)).found) return true;
      }
      return false;
    };

    // 1) Single click on a visible dock/desktop button (data-app contract).
    if (await tryClicks(page.locator(`[data-app="${id}"]:visible`))) return { id, title };

    // 2) Launcher, then its data-app button / search.
    const launcherBtns = page.locator([
      'button[aria-label*="launcher" i]:visible',
      'button[aria-label*="show apps" i]:visible',
      'button[aria-label*="all apps" i]:visible',
      '[data-app="launcher"]:visible',
      '#dock button:visible',
    ].join(', '));
    const lbCount = Math.min(await launcherBtns.count().catch(() => 0), 3);
    for (let i = 0; i < lbCount; i++) {
      await launcherBtns.nth(i).click({ timeout: 6000 }).catch(() => {});
      await sleep(500);
      if ((await tagWindow(title, id)).found) return { id, title };
      const launcher = page.locator('#launcher:visible');
      if (await launcher.count().catch(() => 0)) {
        if (await tryClicks(page.locator(`#launcher [data-app="${id}"]:visible`))) return { id, title };
        const search = page.locator('#launcher input:visible').first();
        if (await search.count().catch(() => 0)) {
          await search.fill(title).catch(() => {});
          await sleep(500);
          if (await tryClicks(page.locator(`#launcher [data-app="${id}"]:visible`))) return { id, title };
          if (await tryClicks(page.locator('#launcher button:visible').filter({ hasText: title }), 2)) {
            return { id, title };
          }
          await search.press('Enter').catch(() => {});
          await sleep(600);
          if ((await tagWindow(title, id)).found) return { id, title };
        }
        await page.keyboard.press('Escape').catch(() => {});
        await sleep(300);
      }
    }

    // 3) Ctrl+K launcher search (contract shortcut).
    await page.keyboard.press('Control+k').catch(() => {});
    await sleep(500);
    const search2 = page.locator('#launcher input:visible').first();
    if (await search2.count().catch(() => 0)) {
      await search2.fill(title).catch(() => {});
      await sleep(500);
      if (await tryClicks(page.locator(`#launcher [data-app="${id}"]:visible`))) return { id, title };
      await search2.press('Enter').catch(() => {});
      await sleep(600);
      if ((await tagWindow(title, id)).found) return { id, title };
    }

    const info = await tagWindow(title, id);
    throw new Error(`could not open ${title} (id=${id}); registered apps: ` +
      `${JSON.stringify(apps.map((a) => a.id))}; open dialogs: ${JSON.stringify(info.dialogs || [])}`);
  }

  async function closeApp(title, id) {
    await tagWindow(title, id).catch(() => {});
    const win = winLoc(title);
    if (!(await win.count().catch(() => 0))) return;
    const closeBtn = win.locator(
      'button[aria-label*="close" i], [role="button"][aria-label*="close" i]').first();
    if (await closeBtn.count().catch(() => 0)) {
      await closeBtn.click({ timeout: 6000 }).catch(() => {});
    } else {
      await page.evaluate((appId) => {
        try {
          const w = window.Sol.WM && window.Sol.WM.get && window.Sol.WM.get(appId);
          if (w && w.close) w.close();
        } catch { /* best effort */ }
      }, id).catch(() => {});
    }
    await sleep(400);
  }

  // Click a button inside a window by exact visible text or aria-label.
  async function clickWinButton(title, id, candidates) {
    await tagWindow(title, id);
    const token = `b${Math.random().toString(36).slice(2, 9)}`;
    const found = await page.evaluate(([t, cands, tok]) => {
      const win = document.querySelector(`[data-logic-win="${t}"]`);
      if (!win) return false;
      const els = [...win.querySelectorAll('button, [role="button"], input[type="button"]')];
      const vis = (el) => el.getClientRects().length &&
        getComputedStyle(el).display !== 'none' && !el.disabled;
      for (const cand of cands) {
        const el = els.find((e) => vis(e) && (
          (e.textContent || '').trim() === cand ||
          (e.getAttribute('aria-label') || '').trim().toLowerCase() === cand.toLowerCase() ||
          (e.value || '').trim() === cand));
        if (el) { el.setAttribute('data-logic-btn', tok); return true; }
      }
      return false;
    }, [title, candidates, token]);
    if (!found) return false;
    await page.locator(`[data-logic-btn="${token}"]`).click({ timeout: 10000 });
    await sleep(250);
    return true;
  }

  async function winText(title, id) {
    await tagWindow(title, id);
    return winLoc(title).innerText({ timeout: 3000 }).catch(() => '');
  }

  // --------------------------------------------------------------- Auth
  await test('boot: Sol contracts ready, version marker', async () => {
    await waitSol();
    await dismissBoot();
    const info = await page.evaluate(() => ({
      title: document.title,
      version: (document.querySelector('meta[name="solstice-version"]') || {}).content || null,
      apps: window.__logic.apps().map((a) => a.id),
    }));
    assert(/SolsticeOS/.test(info.title), `document.title="${info.title}" lacks SolsticeOS`);
    assert(info.version, 'meta[name=solstice-version] missing');
    return `title="${info.title}" version=${info.version} apps=${info.apps.length} [${info.apps.join(',')}]`;
  });

  await test('auth: create user', async () => {
    const r = await auth('createUser', ALICE, PASS);
    assert(r.ok, `createUser failed: ${JSON.stringify(r)}`);
    const list = await auth('listUsers');
    assert(list.list && list.list.some((u) => u && u.toLowerCase() === ALICE.toLowerCase()),
      `listUsers=${JSON.stringify(list.list)} lacks ${ALICE}`);
  });

  await test('auth: duplicate username rejected (case-insensitive)', async () => {
    const r = await auth('createUser', ALICE.toLowerCase(), 'otherpass');
    assert(!r.ok && !r.threw, `duplicate create should return {ok:false}, got ${JSON.stringify(r)}`);
    return `error="${r.error || ''}"`;
  });

  await test('auth: wrong password rejected, correct password logs in', async () => {
    await auth('logout');
    const bad = await auth('login', ALICE, 'wrongpass');
    assert(!bad.ok && !bad.threw, `wrong-pass login should fail, got ${JSON.stringify(bad)}`);
    const curAfterBad = await currentUser();
    assert(!curAfterBad || curAfterBad.toLowerCase() !== ALICE.toLowerCase(),
      `currentUser=${curAfterBad} after wrong password`);
    const good = await auth('login', ALICE, PASS);
    assert(good.ok, `login failed: ${JSON.stringify(good)}`);
    const cur = await currentUser();
    assert(cur && cur.toLowerCase() === ALICE.toLowerCase(), `currentUser=${cur}`);
  });

  await test('auth: guest login (no password) + logout', async () => {
    await auth('logout');
    let r = await auth('login', 'guest', '');
    if (!r.ok) r = await auth('login', 'guest');
    assert(r.ok, `guest login failed: ${JSON.stringify(r)}`);
    const cur = await currentUser();
    assert(cur && cur.toLowerCase() === 'guest', `currentUser=${cur}, expected guest`);
    await auth('logout');
    const after = await currentUser();
    assert(!after, `currentUser=${after} after logout, expected null`);
  });

  await test('auth: delete user (wrong pass rejected, correct deletes + wipes FS key)', async () => {
    let r = await auth('createUser', TEMP, PASS);
    assert(r.ok, `create temp failed: ${JSON.stringify(r)}`);
    r = await auth('login', TEMP, PASS);
    assert(r.ok, `login temp failed: ${JSON.stringify(r)}`);
    await fs('init', TEMP);
    await sleep(500); // FS save debounce 250ms
    const keysBefore = await page.evaluate(() => window.__logic.lsKeys());
    const fsKey = keysBefore.find((k) => k.toLowerCase() === `solstice:fs:${TEMP.toLowerCase()}`);
    const bad = await auth('deleteUser', TEMP, 'wrongpass');
    assert(!bad.ok, `delete with wrong pass should fail, got ${JSON.stringify(bad)}`);
    const good = await auth('deleteUser', TEMP, PASS);
    assert(good.ok, `deleteUser failed: ${JSON.stringify(good)}`);
    const list = await auth('listUsers');
    assert(!list.list.some((u) => u && u.toLowerCase() === TEMP.toLowerCase()),
      `listUsers still contains ${TEMP}: ${JSON.stringify(list.list)}`);
    const relogin = await auth('login', TEMP, PASS);
    assert(!relogin.ok, 'deleted user can still log in');
    if (fsKey) {
      const keysAfter = await page.evaluate(() => window.__logic.lsKeys());
      assert(!keysAfter.includes(fsKey), `FS key ${fsKey} survived deleteUser`);
      return `fs key ${fsKey} removed`;
    }
    return 'no FS key was created for temp user (key-wipe unverified)';
  });

  await test('auth: session persists across reload to desktop', async () => {
    await loginAndReload(ALICE, PASS);
  });

  // ----------------------------------------------------------------- FS
  let rootId; const folderIds = {};
  async function rootChildren() {
    const root = await fs('root');
    assert(root.node && root.node.id, `FS.root()=${JSON.stringify(root)}`);
    rootId = root.node.id;
    const kids = await fs('children', rootId);
    assert(kids.list, `FS.children(root)=${JSON.stringify(kids)}`);
    for (const k of kids.list) folderIds[k.name] = k.id;
    return kids.list;
  }
  const names = (list) => list.map((n) => n.name).sort();

  await test('fs: seeded tree exact names', async () => {
    await fs('init', ALICE);
    // Pictures sky PNGs are seeded by Lead at first login; allow a moment.
    let kids = await rootChildren();
    assertEq(names(kids),
      ['Desktop', 'Documents', 'Downloads', 'Music', 'Pictures', 'Projects'],
      'root children');
    assert(kids.every((k) => k.type === 'folder'), 'root children must all be folders');
    const docs = await fs('children', folderIds.Documents);
    assertEq(names(docs.list), ['Ideas.txt', 'Welcome.txt'], 'Documents children');
    const proj = await fs('children', folderIds.Projects);
    assertEq(names(proj.list), ['hello.html'], 'Projects children');
    for (const empty of ['Desktop', 'Music', 'Downloads']) {
      const c = await fs('children', folderIds[empty]);
      assertEq(names(c.list), [], `${empty} should seed empty`);
    }
    let pics = [];
    for (let i = 0; i < 12; i++) {
      pics = (await fs('children', folderIds.Pictures)).list;
      if (pics.length === 3) break;
      await sleep(300);
    }
    assert(pics.length === 3 && pics.every((p) => p.type === 'file'),
      `Pictures should seed 3 sky PNG files, got ${JSON.stringify(names(pics))}`);
    const welcome = docs.list.find((n) => n.name === 'Welcome.txt');
    const content = await fs('read', welcome.id);
    assert(content.ok && typeof content.content === 'string' && content.content.length > 0,
      'Welcome.txt should have starter content');
    return `Pictures=[${names(pics).join(', ')}]`;
  });

  await test('fs: create/write/read/rename/search', async () => {
    const dir = await fs('createFolder', rootId, 'LogicLab');
    assert(dir.ok && dir.node, `createFolder: ${JSON.stringify(dir)}`);
    const file = await fs('createFile', dir.node.id, 'note.txt', 'hello logic');
    assert(file.ok && file.node, `createFile: ${JSON.stringify(file)}`);
    let read = await fs('read', file.node.id);
    assertEq(read.content, 'hello logic', 'read after create');
    const w = await fs('write', file.node.id, 'updated content');
    assert(w.ok, `write: ${JSON.stringify(w)}`);
    read = await fs('read', file.node.id);
    assertEq(read.content, 'updated content', 'read after write');
    const rn = await fs('rename', file.node.id, 'renamed.txt');
    assert(rn.ok, `rename: ${JSON.stringify(rn)}`);
    const found = await fs('search', 'renamed');
    assert(found.list.some((n) => n.name === 'renamed.txt'),
      `search('renamed')=${JSON.stringify(names(found.list))}`);
    const usage = await fs('usageBytes');
    assert(usage.ok && usage.bytes > 0, `usageBytes=${JSON.stringify(usage)}`);
    return `usageBytes=${usage.bytes}`;
  });

  await test('fs: name collision rejected', async () => {
    const dir = (await fs('search', 'LogicLab')).list.find((n) => n.name === 'LogicLab');
    assert(dir, 'LogicLab missing');
    const dupFolder = await fs('createFolder', rootId, 'LogicLab');
    assert(!dupFolder.ok && !dupFolder.threw,
      `duplicate folder should return {ok:false}, got ${JSON.stringify(dupFolder)}`);
    const dupFile = await fs('createFile', dir.id, 'renamed.txt', 'x');
    assert(!dupFile.ok && !dupFile.threw,
      `duplicate file should return {ok:false}, got ${JSON.stringify(dupFile)}`);
    const dupRename = await fs('rename', dir.id, 'Documents');
    assert(!dupRename.ok && !dupRename.threw,
      `rename onto existing sibling should fail, got ${JSON.stringify(dupRename)}`);
  });

  await test('fs: move + pathOf, cycle moves rejected, root protected', async () => {
    const lab = (await fs('search', 'LogicLab')).list.find((n) => n.name === 'LogicLab');
    const inner = await fs('createFolder', lab.id, 'Inner');
    assert(inner.ok && inner.node, `create Inner: ${JSON.stringify(inner)}`);
    const file = (await fs('search', 'renamed.txt')).list[0];
    const mv = await fs('move', file.id, inner.node.id);
    assert(mv.ok, `move file into Inner: ${JSON.stringify(mv)}`);
    const p = await fs('pathOf', file.id);
    assert(p.path && p.path.includes('LogicLab') && p.path.includes('Inner') &&
      p.path.includes('renamed.txt'), `pathOf=${JSON.stringify(p)}`);
    const self = await fs('move', inner.node.id, inner.node.id);
    assert(!self.ok && !self.threw, `move into itself should fail, got ${JSON.stringify(self)}`);
    const cycle = await fs('move', lab.id, inner.node.id);
    assert(!cycle.ok && !cycle.threw,
      `move into descendant should fail, got ${JSON.stringify(cycle)}`);
    const rootRename = await fs('rename', rootId, 'Hacked');
    assert(!rootRename.ok, `root rename should fail, got ${JSON.stringify(rootRename)}`);
    const rootRemove = await fs('remove', rootId);
    assert(!rootRemove.ok, `root remove should fail, got ${JSON.stringify(rootRemove)}`);
    return `path=${p.path}`;
  });

  await test('fs: remove file and folder', async () => {
    const file = (await fs('search', 'renamed.txt')).list[0];
    const rm = await fs('remove', file.id);
    assert(rm.ok, `remove file: ${JSON.stringify(rm)}`);
    assertEq((await fs('search', 'renamed.txt')).list.length, 0, 'file still searchable');
    const lab = (await fs('search', 'LogicLab')).list.find((n) => n.name === 'LogicLab');
    const rmDir = await fs('remove', lab.id);
    assert(rmDir.ok, `remove folder: ${JSON.stringify(rmDir)}`);
    assert(!(await rootChildren()).some((n) => n.name === 'LogicLab'),
      'LogicLab still in root after remove');
  });

  await test('fs: per-user isolation (switch user, files differ)', async () => {
    const marker = await fs('createFile', rootId, 'alice-marker.txt', 'alice only');
    assert(marker.ok, `alice marker: ${JSON.stringify(marker)}`);
    await sleep(500);
    await auth('logout');
    let r = await auth('createUser', BOB, PASS);
    if (!r.ok) r = await auth('login', BOB, PASS); // already exists on rerun-in-place
    assert(r.ok, `create/login bob: ${JSON.stringify(r)}`);
    await loginAndReload(BOB, PASS);
    await fs('init', BOB);
    const bobRoot = await rootChildren();
    assertEq(names(bobRoot),
      ['Desktop', 'Documents', 'Downloads', 'Music', 'Pictures', 'Projects'],
      'bob seeded root');
    assertEq((await fs('search', 'alice-marker')).list.length, 0,
      "bob can see alice's file");
    const bobMarker = await fs('createFile', rootId, 'bob-marker.txt', 'bob only');
    assert(bobMarker.ok, `bob marker: ${JSON.stringify(bobMarker)}`);
    await sleep(500);
    await auth('logout');
    await loginAndReload(ALICE, PASS);
    await fs('init', ALICE);
    await rootChildren();
    assertEq((await fs('search', 'alice-marker')).list.length, 1,
      "alice's marker lost after switch back");
    assertEq((await fs('search', 'bob-marker')).list.length, 0,
      "alice can see bob's file");
    const m = (await fs('search', 'alice-marker')).list[0];
    await fs('remove', m.id);
  });

  // ------------------------------------------------------------ Settings
  await test('settings: persistence across reload', async () => {
    let r = await settings('set', 'clock24', true);
    assert(r.ok, `set clock24: ${JSON.stringify(r)}`);
    r = await settings('set', 'volume', 0.42);
    assert(r.ok, `set volume: ${JSON.stringify(r)}`);
    assertEq((await settings('get', 'clock24', false)).value, true, 'clock24 before reload');
    assertEq((await settings('get', 'volume', 0)).value, 0.42, 'volume before reload');
    await sleep(500);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitSol();
    await waitDesktop();
    const cur = await currentUser();
    if (!cur || cur.toLowerCase() !== ALICE.toLowerCase()) {
      await loginAndReload(ALICE, PASS);
    }
    assertEq((await settings('get', 'clock24', false)).value, true, 'clock24 after reload');
    assertEq((await settings('get', 'volume', 0)).value, 0.42, 'volume after reload');
    await settings('set', 'clock24', false);
    await settings('set', 'volume', 0.8);
  });

  // ----------------------------------------------------------------- XSS
  await test('xss: filename + username payloads render inert in Files', async () => {
    await fs('init', ALICE);
    await rootChildren();
    // Payload file at root and in the two likeliest Files landing folders.
    for (const parent of [rootId, folderIds.Documents, folderIds.Desktop]) {
      if (parent) await fs('createFile', parent, XSS_NAME, 'xss probe');
    }
    await sleep(500);

    // Username payload: §8 validation should reject it outright. If it is
    // accepted, it must still render inert on the login screen.
    const attempt = await auth('createUser', XSS_USER, PASS);
    let usernameNote;
    if (!attempt.ok) {
      usernameNote = `username payload rejected (${attempt.error || 'invalid'})`;
    } else {
      usernameNote = 'username payload ACCEPTED — checked login rendering';
      await auth('logout');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitSol();
      await dismissBoot();
      await sleep(800);
      const injected = await page.evaluate(() => ({
        imgs: document.querySelectorAll('img[src="x"], img[src$="/x"]').length,
        onerror: document.querySelectorAll('[onerror],[onload]').length,
        alerts: window.__logicAlerts,
      }));
      assert(injected.imgs === 0 && injected.onerror === 0 && injected.alerts === 0,
        `username payload injected into login DOM: ${JSON.stringify(injected)}`);
      await auth('login', XSS_USER, PASS);
      await auth('deleteUser', XSS_USER, PASS);
      await loginAndReload(ALICE, PASS);
      await fs('init', ALICE);
      await rootChildren();
    }

    const { id, title } = await openApp('files', 'Files', /^files$/i);
    let text = await winText(title, id);
    if (!text.includes('<img src=x')) {
      // Try Files search, then sidebar places.
      await tagWindow(title, id);
      const search = winLoc(title).locator(
        'input[type="search"], input[placeholder*="search" i], input[aria-label*="search" i]').first();
      if (await search.count().catch(() => 0)) {
        await search.fill('img src=x').catch(() => {});
        await sleep(700);
        text = await winText(title, id);
      }
    }
    for (const place of ['Documents', 'Desktop', 'Home', 'All Files']) {
      if (text.includes('<img src=x')) break;
      if (await clickWinButton(title, id, [place])) {
        await sleep(500);
        text = await winText(title, id);
      }
    }
    const probe = await page.evaluate(() => ({
      imgs: document.querySelectorAll('img[src="x"], img[src$="/x"]').length,
      onerror: document.querySelectorAll('[onerror],[onload]').length,
      alerts: window.__logicAlerts,
      confirms: window.__logicConfirms,
    }));
    assert(probe.imgs === 0, `payload <img> element injected (${probe.imgs} found)`);
    assert(probe.onerror === 0, `element with onerror attribute injected (${probe.onerror})`);
    assert(probe.alerts === 0 && dialogs.length === 0,
      `payload script executed (alerts=${probe.alerts}, dialogs=${JSON.stringify(dialogs)})`);
    assert(text.includes('<img src=x'),
      'payload filename never became visible in Files — rendering unverified');
    await closeApp(title, id);
    for (const n of (await fs('search', 'onerror')).list) await fs('remove', n.id);
    return usernameNote;
  });

  // ----------------------------------------------------------- Calculator
  await test('calculator: UI 7*8=56', async () => {
    const { id, title } = await openApp('calculator', 'Calculator', /calc/i);
    const displayHas56 = async () => {
      await tagWindow(title, id);
      return page.evaluate((t) => {
        const win = document.querySelector(`[data-logic-win="${t}"]`);
        if (!win) return false;
        const els = [win, ...win.querySelectorAll('*')];
        return els.some((el) => {
          const v = (el.value != null && el.tagName === 'INPUT') ? String(el.value) : '';
          const txt = (el.children.length === 0 ? el.textContent : '') || '';
          return /(^|[=:\s])56(\.0+)?\s*$/.test(v.trim()) ||
            /(^|[=:\s])56(\.0+)?\s*$/.test(txt.trim());
        });
      }, title);
    };
    let method = 'buttons';
    const seq = [['7'], ['×', '*', 'x', 'X', 'multiply', 'Multiply'], ['8'], ['=', 'equals', 'Equals']];
    let clickedAll = true;
    for (const cands of seq) {
      if (!(await clickWinButton(title, id, cands))) { clickedAll = false; break; }
    }
    await sleep(400);
    if (!clickedAll || !(await displayHas56())) {
      method = 'keyboard';
      await clickWinButton(title, id, ['C', 'AC', 'clear', 'Clear']);
      await tagWindow(title, id);
      await winLoc(title).click({ timeout: 3000 }).catch(() => {});
      await page.keyboard.type('7*8', { delay: 40 });
      await page.keyboard.press('Enter');
      await sleep(500);
    }
    assert(await displayHas56(),
      `calculator display does not show 56; window text: ${JSON.stringify((await winText(title, id)).slice(0, 300))}`);
    await closeApp(title, id);
    return `via ${method}`;
  });

  // ---------------------------------------------------------- Spreadsheet
  await test('spreadsheet: =SUM formula computes', async () => {
    const { id, title } = await openApp('spreadsheet', 'Spreadsheet', /spread|sheet/i);

    // Discover + tag A1/A2/A3 cells generically.
    const tagCells = () => page.evaluate((t) => {
      const win = document.querySelector(`[data-logic-win="${t}"]`);
      if (!win) return { ok: false, why: 'no window' };
      win.querySelectorAll('[data-logic-cell]').forEach((e) => e.removeAttribute('data-logic-cell'));
      const vis = (el) => el.getClientRects().length &&
        getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
      const tag = (ref, el) => { if (el) el.setAttribute('data-logic-cell', ref); return !!el; };
      const refs = ['A1', 'A2', 'A3'];
      // 1) explicit data attributes / aria labels naming the cell
      let found = 0;
      for (const ref of refs) {
        const el = [...win.querySelectorAll(
          '[data-cell],[data-ref],[data-address],[data-name],[aria-label],[title]')]
          .find((e) => vis(e) && [e.dataset.cell, e.dataset.ref, e.dataset.address,
            e.dataset.name, e.getAttribute('aria-label'), e.title]
            .some((v) => v && new RegExp(`(^|[^A-Z0-9])${ref}([^0-9]|$)`, 'i').test(v) &&
              !/formula/i.test(v)));
        if (tag(ref, el)) found++;
      }
      if (found === 3) return { ok: true, how: 'data/aria attrs' };
      // 2) HTML table geometry (skip header row / row-number column)
      const table = [...win.querySelectorAll('table')].find(vis);
      if (table && table.rows.length >= 3) {
        const firstRowText = [...table.rows[0].cells].map((c) => c.textContent.trim());
        const rowOff = firstRowText.some((x) => /^[A-Z]$/.test(x)) ? 1 : 0;
        const firstData = table.rows[rowOff];
        const colOff = firstData && firstData.cells.length > 1 &&
          (/^\d+$/.test(firstData.cells[0].textContent.trim()) ||
            firstData.cells[0].textContent.trim() === '') &&
          firstRowText.length > 1 ? 1 : 0;
        let n = 0;
        refs.forEach((ref, i) => {
          const row = table.rows[rowOff + i];
          const cell = row && row.cells[colOff];
          const target = cell && (cell.querySelector('input,textarea,[contenteditable="true"]') || cell);
          if (tag(ref, target)) n++;
        });
        if (n === 3) return { ok: true, how: `table rowOff=${rowOff} colOff=${colOff}` };
      }
      // 3) flat grid of cell divs; infer column count from headers/grid CSS
      const cells = [...win.querySelectorAll(
        '.cell,.sheet-cell,[class*="cell"],[role="gridcell"]')]
        .filter((e) => vis(e) && !/header|head|corner|row-num|col-num/i.test(e.className || ''))
        .filter((e) => !/^[A-Z]$/.test(e.textContent.trim()));
      const headers = [...win.querySelectorAll('*')]
        .filter((e) => vis(e) && e.children.length === 0 && /^[A-Z]$/.test(e.textContent.trim()));
      let cols = headers.length;
      if (!cols && cells.length) {
        const tpl = getComputedStyle(cells[0].parentElement).gridTemplateColumns || '';
        cols = tpl.split(/\s+/).filter(Boolean).length;
      }
      if (cols > 0 && cells.length >= cols * 3) {
        refs.forEach((ref, i) => tag(ref, cells[i * cols]));
        return { ok: true, how: `grid divs cols=${cols} cells=${cells.length}` };
      }
      return { ok: false, why: `cells=${cells.length} cols=${cols} table=${!!table}` };
    }, title);

    const cellValue = async (ref) => {
      await tagWindow(title, id);
      const tagged = await tagCells();
      assert(tagged.ok, `cannot locate spreadsheet cells: ${tagged.why || ''}`);
      return page.evaluate((r) => {
        const el = document.querySelector(`[data-logic-cell="${r}"]`);
        if (!el) return null;
        return (el.value != null && /INPUT|TEXTAREA/.test(el.tagName))
          ? String(el.value) : (el.textContent || '').trim();
      }, ref);
    };

    const setCell = async (ref, value) => {
      await tagWindow(title, id);
      const tagged = await tagCells();
      assert(tagged.ok, `cannot locate spreadsheet cells: ${tagged.why || ''}`);
      const cell = page.locator(`[data-logic-cell="${ref}"]`);
      const kind = await cell.evaluate((el) => ({
        tag: el.tagName, editable: el.isContentEditable,
      })).catch(() => ({ tag: '?', editable: false }));
      await cell.click({ timeout: 3000 });
      await sleep(150);
      if (/INPUT|TEXTAREA/.test(kind.tag)) {
        await cell.fill(value).catch(async () => {
          await page.keyboard.press('Control+a');
          await page.keyboard.type(value, { delay: 20 });
        });
      } else {
        await page.keyboard.type(value, { delay: 20 });
      }
      await page.keyboard.press('Enter');
      await sleep(350);
      // Retry with double-click edit if the value did not stick.
      const now = await cellValue(ref);
      const stuck = value.startsWith('=')
        ? now !== null && now !== '' && now !== value
        : now !== null && parseFloat(now) === parseFloat(value);
      if (!stuck) {
        await tagWindow(title, id);
        await tagCells();
        const c2 = page.locator(`[data-logic-cell="${ref}"]`);
        await c2.dblclick({ timeout: 3000 }).catch(() => {});
        await sleep(150);
        await page.keyboard.press('Control+a').catch(() => {});
        await page.keyboard.type(value, { delay: 20 });
        await page.keyboard.press('Enter');
        await sleep(350);
      }
    };

    await setCell('A1', '2');
    await setCell('A2', '3');
    assertEq(parseFloat(await cellValue('A1')), 2, 'A1 value');
    assertEq(parseFloat(await cellValue('A2')), 3, 'A2 value');

    let usedFormula = null;
    for (const formula of ['=SUM(A1:A2)', '=SUM(A1,A2)']) {
      await setCell('A3', formula);
      await sleep(400);
      if (parseFloat(await cellValue('A3')) === 5) { usedFormula = formula; break; }
      // Formula-bar route: select A3, type into the fx input.
      await tagWindow(title, id);
      await tagCells();
      await page.locator('[data-logic-cell="A3"]').click({ timeout: 3000 }).catch(() => {});
      const bar = winLoc(title).locator(
        'input[placeholder*="formula" i], input[aria-label*="formula" i], ' +
        'input[class*="formula" i], input[placeholder^="="]').first();
      if (await bar.count().catch(() => 0)) {
        await bar.fill(formula).catch(() => {});
        await bar.press('Enter').catch(() => {});
        await sleep(400);
        if (parseFloat(await cellValue('A3')) === 5) { usedFormula = `${formula} (formula bar)`; break; }
      }
    }
    const a3 = await cellValue('A3');
    assert(usedFormula, `A3 should compute 5 via =SUM, got "${a3}" ` +
      `(A1=${await cellValue('A1')}, A2=${await cellValue('A2')})`);
    await closeApp(title, id);
    return `${usedFormula} -> ${a3}`;
  }, 60000);

  // ------------------------------------------------------------- Terminal
  await test('terminal: echo and ls against the real FS', async () => {
    const { id, title } = await openApp('terminal', 'Terminal', /^terminal$/i);
    const focusTerm = async () => {
      await tagWindow(title, id);
      const input = winLoc(title).locator(
        'input:visible, textarea:visible, [contenteditable="true"]:visible').last();
      if (await input.count().catch(() => 0)) {
        await input.click({ timeout: 3000 }).catch(() => {});
      } else {
        await winLoc(title).click({ timeout: 3000 }).catch(() => {});
      }
      await sleep(200);
    };
    const runCmd = async (cmd, predicate, what) => {
      await focusTerm();
      await page.keyboard.type(cmd, { delay: 15 });
      await page.keyboard.press('Enter');
      const deadline = Date.now() + 6000;
      let text = '';
      while (Date.now() < deadline) {
        await sleep(300);
        text = await winText(title, id);
        if (predicate(text)) return text;
      }
      throw new Error(`${what} not seen after \`${cmd}\`; terminal text: ${JSON.stringify(text.slice(-400))}`);
    };
    // Quoted echo: output line is exactly the string, command line has quotes.
    await runCmd('echo "logic-ok-42"',
      (t) => t.split('\n').some((l) => l.trim() === 'logic-ok-42'), 'echo output');
    await runCmd('ls',
      (t) => /\bDocuments\b/.test(t) && /\bPictures\b/.test(t) && /\bProjects\b/.test(t),
      'ls listing seeded folders');
    await closeApp(title, id);
  }, 45000);

  // ---------------------------------------------------------------- Chess
  await test('chess: illegal move rejected, e2-e4 legal, AI replies', async () => {
    const { id, title } = await openApp('chess', 'Chess', /^chess$/i);

    const tagSquares = () => page.evaluate((t) => {
      const win = document.querySelector(`[data-logic-win="${t}"]`);
      if (!win) return { ok: false, why: 'no window' };
      win.querySelectorAll('[data-logic-sq]').forEach((e) => e.removeAttribute('data-logic-sq'));
      const vis = (el) => el.getClientRects().length &&
        getComputedStyle(el).display !== 'none';
      const files = 'abcdefgh';
      const tag = (sq, el) => { if (el) el.setAttribute('data-logic-sq', sq); return !!el; };
      // 1) explicit square attributes / aria labels
      let n = 0;
      const labelled = [...win.querySelectorAll(
        '[data-square],[data-pos],[data-coord],[data-cell],[aria-label],[title]')].filter(vis);
      for (let r = 1; r <= 8; r++) for (let f = 0; f < 8; f++) {
        const sq = files[f] + r;
        const el = labelled.find((e) => [e.dataset.square, e.dataset.pos, e.dataset.coord,
          e.dataset.cell, e.getAttribute('aria-label'), e.title]
          .some((v) => v && new RegExp(`(^|[^a-z0-9])${sq}([^0-9]|$)`, 'i').test(v)));
        if (tag(sq, el)) n++;
      }
      if (n === 64) return { ok: true, how: 'data/aria attrs' };
      win.querySelectorAll('[data-logic-sq]').forEach((e) => e.removeAttribute('data-logic-sq'));
      // 2) 64 square elements in DOM order, white orientation (a8..h1)
      let squares = [...win.querySelectorAll(
        '.square,.chess-square,[class*="square"],[role="gridcell"]')].filter(vis);
      // Drop nested duplicates (piece elements inside squares).
      squares = squares.filter((e) => !squares.some((o) => o !== e && o.contains(e)));
      if (squares.length !== 64) {
        // 3) any 64-cell grid of buttons/divs inside the board container
        const grids = [...win.querySelectorAll('*')].filter((e) => vis(e) &&
          [...e.children].filter(vis).length === 64);
        if (grids.length) squares = [...grids[grids.length - 1].children].filter(vis);
      }
      if (squares.length !== 64) return { ok: false, why: `found ${squares.length} square candidates` };
      squares.forEach((el, i) => {
        const sq = files[i % 8] + (8 - Math.floor(i / 8));
        tag(sq, el);
      });
      return { ok: true, how: '64-grid DOM order (white orientation)' };
    }, title);

    const boardState = async () => {
      await tagWindow(title, id);
      const tagged = await tagSquares();
      assert(tagged.ok, `cannot locate chess squares: ${tagged.why || ''}`);
      return page.evaluate(() => {
        const state = {};
        document.querySelectorAll('[data-logic-sq]').forEach((el) => {
          const img = el.querySelector('img');
          const pieceEl = el.querySelector('[class*="piece"],[data-piece]');
          state[el.dataset.logicSq] = [
            (el.textContent || '').trim(),
            el.dataset.piece || '',
            pieceEl ? `${pieceEl.className} ${pieceEl.dataset.piece || ''}` : '',
            img ? (img.alt || '') : '',
            /pawn|knight|bishop|rook|queen|king/i.test(el.getAttribute('aria-label') || '')
              ? el.getAttribute('aria-label') : '',
          ].join('|').replace(/\s+/g, ' ').trim();
        });
        return state;
      });
    };
    const occupied = (state, sq) => {
      const v = state[sq] || '';
      return /[♔-♟]/.test(v) || /pawn|knight|bishop|rook|queen|king/i.test(v) ||
        /(white|black)[-_ ]?[pnbrqk]/i.test(v) || /\b[pnbrqk]\b/i.test(v.split('|')[1] || '');
    };
    const clickSquare = async (sq) => {
      await tagWindow(title, id);
      const tagged = await tagSquares();
      assert(tagged.ok, `cannot locate chess squares: ${tagged.why || ''}`);
      await page.locator(`[data-logic-sq="${sq}"]`).click({ timeout: 3000 });
      await sleep(350);
    };

    const attempt = async () => {
      const initial = await boardState();
      assert(occupied(initial, 'e2'), `e2 should hold a pawn at start: "${initial.e2}"`);
      assert(!occupied(initial, 'e4'), `e4 should start empty: "${initial.e4}"`);
      // Illegal: pawn e2 -> d3 (diagonal onto empty square).
      await clickSquare('e2');
      await clickSquare('d3');
      await sleep(500);
      let state = await boardState();
      assert(occupied(state, 'e2') && !occupied(state, 'd3'),
        `illegal e2-d3 was not rejected (e2="${state.e2}", d3="${state.d3}")`);
      // Legal: e2 -> e4 (click-click; drag fallback).
      await clickSquare('e2');
      await clickSquare('e4');
      await sleep(600);
      state = await boardState();
      if (!(occupied(state, 'e4') && !occupied(state, 'e2'))) {
        await tagWindow(title, id);
        await tagSquares();
        const from = await page.locator('[data-logic-sq="e2"]').boundingBox();
        const to = await page.locator('[data-logic-sq="e4"]').boundingBox();
        if (from && to) {
          await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
          await page.mouse.down();
          await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
          await page.mouse.up();
          await sleep(600);
          state = await boardState();
        }
      }
      assert(occupied(state, 'e4') && !occupied(state, 'e2'),
        `legal e2-e4 did not happen (e2="${state.e2}", e4="${state.e4}")`);
      // AI reply: occupied-square set must change beyond e2/e4, or the move
      // list must show a second move.
      const deadline = Date.now() + 12000;
      while (Date.now() < deadline) {
        state = await boardState();
        const changed = Object.keys(initial).filter(
          (sq) => occupied(initial, sq) !== occupied(state, sq));
        const beyondWhite = changed.filter((sq) => sq !== 'e2' && sq !== 'e4');
        const text = await winText(title, id);
        const moveList = /(^|\s)1\.\s*e4\s+\S+/.test(text) ||
          (text.match(/\b[a-h][1-8]\b/g) || []).length >= 2 && /e4/.test(text) &&
          beyondWhite.length >= 1;
        if (beyondWhite.length >= 2 || (beyondWhite.length >= 1 && moveList)) {
          return { changed, text: text.slice(0, 200) };
        }
        await sleep(600);
      }
      return null;
    };

    let result = await attempt();
    if (!result) {
      // Maybe default mode is 2-player: switch to vs-AI and retry once.
      await tagWindow(title, id);
      const switched = await page.evaluate((t) => {
        const win = document.querySelector(`[data-logic-win="${t}"]`);
        if (!win) return false;
        for (const sel of win.querySelectorAll('select')) {
          const opt = [...sel.options].find((o) => /ai|computer|bot/i.test(o.textContent));
          if (opt && sel.value !== opt.value) {
            sel.value = opt.value;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
            return true;
          }
        }
        const btn = [...win.querySelectorAll('button')]
          .find((b) => /vs\.?\s*(ai|computer)|play.*(ai|computer)/i.test(b.textContent));
        if (btn) { btn.click(); return true; }
        return false;
      }, title);
      if (switched) {
        await sleep(500);
        await clickWinButton(title, id, ['New Game', 'New game', 'Reset', 'Restart']);
        await sleep(800);
        result = await attempt();
      }
    }
    assert(result, 'AI did not reply within 12s after e2-e4 (board unchanged beyond white move)');
    await closeApp(title, id);
    return `occupied changed: ${result.changed.join(',')}`;
  }, 90000);

  // ------------------------------------------- expanded coverage helpers
  // Each test below sets up and cleans up its own files/settings so it can
  // run regardless of what an earlier test left behind.
  async function ensureAlice() {
    const cur = await currentUser().catch(() => null);
    if (!cur || cur.toLowerCase() !== ALICE.toLowerCase()) {
      await loginAndReload(ALICE, PASS);
    } else {
      await waitDesktop();
    }
    await page.evaluate(async () => {
      try {
        if (window.Sol.WM && window.Sol.WM.closeAll) await window.Sol.WM.closeAll(true);
      } catch { /* best effort */ }
      const launcher = document.querySelector('#launcher');
      if (launcher) launcher.hidden = true;
    }).catch(() => {});
    await sleep(400);
    await fs('init', ALICE);
    await rootChildren();
  }
  async function waitWinText(title, id, pred, what, timeoutMs = 9000) {
    const deadline = Date.now() + timeoutMs;
    let text = '';
    while (Date.now() < deadline) {
      text = await winText(title, id);
      if (pred(text)) return text;
      await sleep(250);
    }
    throw new Error(`${what} not seen in ${title}; window text: ${JSON.stringify(text.slice(-500))}`);
  }
  async function dialogOk() {
    const ok = page.locator('.dialog-card [data-x="ok"]:visible').first();
    await ok.waitFor({ state: 'visible', timeout: 12000 });
    await ok.click({ timeout: 10000 });
    await sleep(350);
  }
  async function fsExact(name) {
    const found = (await fs('search', name)).list.filter((n) => n.name === name);
    return found[0] || null;
  }
  async function fsRemoveExact(name) {
    for (let i = 0; i < 8; i++) {
      const node = await fsExact(name);
      if (!node) return;
      await fs('remove', node.id);
    }
  }
  async function fsReadJson(name) {
    const node = await fsExact(name);
    assert(node, `${name} not found in FS`);
    const read = await fs('read', node.id);
    assert(read.ok && typeof read.content === 'string', `read ${name}: ${JSON.stringify(read).slice(0, 200)}`);
    return JSON.parse(read.content);
  }

  // ---------------------------------------------------------- Visibility
  await test('visibility: desktop grid and launcher counts equal the app registry', async () => {
    await ensureAlice();
    const probe = () => page.evaluate(() => {
      const ids = (sel) => [...document.querySelectorAll(sel)].map((e) => e.dataset.app);
      return {
        registry: (window.Sol.apps || []).map((a) => a.id),
        desktop: ids('#desktop-icons [data-app]'),
        launcher: ids('#launcher-grid [data-app]'),
        launcherHidden: document.querySelector('#launcher').hidden,
        countText: (document.querySelector('#launcher-count') || {}).textContent || '',
        headCount: (document.querySelector('.desktop-head-count') || {}).textContent || '',
        dockLabel: (document.querySelector('.dock-apps') || {}).getAttribute
          ? document.querySelector('.dock-apps').getAttribute('aria-label') : '',
      };
    });
    let p = await probe();
    assert(p.registry.length >= 20, `registry suspiciously small: ${p.registry.length}`);
    assertEq(new Set(p.registry).size, p.registry.length, 'duplicate ids in registry');
    assertEq([...p.desktop].sort(), [...p.registry].sort(),
      'desktop grid ids != registry ids');
    assert(p.headCount.includes(String(p.registry.length)),
      `desktop head count "${p.headCount}" lacks ${p.registry.length}`);
    assert((p.dockLabel || '').includes(String(p.registry.length)),
      `dock launcher label "${p.dockLabel}" lacks ${p.registry.length}`);

    // Open the launcher, clear any stale filter, recount.
    await page.keyboard.press('Control+k');
    await sleep(600);
    if ((await probe()).launcherHidden) {
      await page.locator('.dock-apps:visible').first().click({ timeout: 10000 });
      await sleep(500);
    }
    const input = page.locator('#launcher-input');
    if ((await input.inputValue().catch(() => '')) !== '') {
      await input.fill('');
      await sleep(400);
    }
    p = await probe();
    assert(!p.launcherHidden, 'launcher did not open');
    assertEq([...p.launcher].sort(), [...p.registry].sort(),
      'launcher ids != registry ids');
    assert(p.countText.includes(String(p.registry.length)),
      `launcher count "${p.countText}" lacks ${p.registry.length}`);
    await page.keyboard.press('Escape');
    await sleep(300);
    p = await probe();
    assert(p.launcherHidden, 'launcher did not close on Escape');
    return `${p.registry.length} apps on desktop + launcher`;
  });

  // ---------------------------------------------------------- Whiteboard
  async function wbStatus(title, id) {
    await tagWindow(title, id);
    return page.evaluate((t) => {
      const win = document.querySelector(`[data-logic-win="${t}"]`);
      const status = win && win.querySelector('.wb-status');
      const name = win && win.querySelector('.wb-boardname');
      return {
        status: status ? status.textContent : '',
        name: name ? name.textContent : '',
      };
    }, title);
  }
  async function wbOpenRow(title, id, boardName) {
    assert(await clickWinButton(title, id, ['Open']), 'whiteboard Open button missing');
    await sleep(500);
    const clicked = await page.evaluate(([t, name]) => {
      const win = document.querySelector(`[data-logic-win="${t}"]`);
      if (!win) return false;
      const row = [...win.querySelectorAll('.wb-row')].find((r) =>
        (r.querySelector('.wb-row-name') || {}).textContent === name);
      if (!row) return false;
      const btn = [...row.querySelectorAll('button')]
        .find((b) => b.textContent.trim() === 'Open');
      if (!btn) return false;
      btn.click();
      return true;
    }, [title, boardName]);
    assert(clicked, `no Open row for board "${boardName}"`);
    await sleep(600);
  }

  await test('whiteboard: draw, draft autosave, save, reopen restores draft, load board', async () => {
    await ensureAlice();
    await fsRemoveExact('Whiteboards');
    const { id, title } = await openApp('whiteboard', 'Whiteboard', /^whiteboard$/i);
    try {
      let st = await wbStatus(title, id);
      assert(/\b0 objects\b/.test(st.status), `fresh board status: "${st.status}"`);

      // Draw one pen stroke on the canvas.
      await tagWindow(title, id);
      const box = await winLoc(title).locator('canvas.wb-canvas').boundingBox();
      assert(box && box.width > 200 && box.height > 150, `canvas box ${JSON.stringify(box)}`);
      await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.55, { steps: 8 });
      await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.4, { steps: 8 });
      await page.mouse.up();
      await sleep(400);
      st = await wbStatus(title, id);
      assert(/\b1 object\b/.test(st.status), `after stroke status: "${st.status}"`);

      // Draft autosaves (600ms debounce) into Whiteboards/__draft__…
      await sleep(1100);
      const draft = await fsReadJson('__draft__.whiteboard.json');
      assertEq(draft.app, 'solstice-whiteboard', 'draft app tag');
      assertEq(draft.objects.length, 1, 'draft object count');
      assertEq(draft.objects[0].type, 'stroke', 'draft object type');

      // Save under a name via the prompt dialog.
      assert(await clickWinButton(title, id, ['Save']), 'whiteboard Save button missing');
      const promptInput = page.locator('.dialog-card input:visible').first();
      await promptInput.waitFor({ state: 'visible', timeout: 12000 });
      await promptInput.fill('LogicBoard');
      await dialogOk();
      await waitWinText(title, id, (t) => t.includes('LogicBoard'), 'saved board name');
      const saved = await fsReadJson('LogicBoard.whiteboard.json');
      assertEq(saved.name, 'LogicBoard', 'saved board name field');
      assertEq(saved.objects.length, 1, 'saved object count');
      st = await wbStatus(title, id);
      assert(/Saved/.test(st.status) && !/Unsaved/.test(st.status),
        `after save status: "${st.status}"`);

      // Close + reopen: the autosaved draft restores name + objects.
      await closeApp(title, id);
      await sleep(400);
      const again = await openApp('whiteboard', 'Whiteboard', /^whiteboard$/i);
      assertEq(again.id, id, 'whiteboard reopen id');
      st = await wbStatus(title, id);
      assertEq(st.name, 'LogicBoard', 'draft-restored board name');
      assert(/\b1 object\b/.test(st.status), `draft-restored status: "${st.status}"`);

      // New board (saved, so no discard confirm), then load LogicBoard back.
      assert(await clickWinButton(title, id, ['New']), 'whiteboard New button missing');
      await sleep(600);
      st = await wbStatus(title, id);
      assert(/\b0 objects\b/.test(st.status), `new board status: "${st.status}"`);
      await wbOpenRow(title, id, 'LogicBoard');
      st = await wbStatus(title, id);
      assertEq(st.name, 'LogicBoard', 'loaded board name');
      assert(/\b1 object\b/.test(st.status), `loaded status: "${st.status}"`);
      return 'stroke -> draft -> save -> draft restore -> load';
    } finally {
      await closeApp(title, id).catch(() => {});
      await sleep(400);
      await fsRemoveExact('Whiteboards').catch(() => {});
    }
  }, 60000);

  await test('whiteboard: corrupt/foreign board JSON rejected, mixed objects sanitized', async () => {
    await ensureAlice();
    await fsRemoveExact('Whiteboards');
    await rootChildren();
    const folder = await fs('createFolder', rootId, 'Whiteboards');
    assert(folder.ok && folder.node, `create Whiteboards: ${JSON.stringify(folder)}`);
    const fid = folder.node.id;
    const mk = async (name, content) => {
      const r = await fs('createFile', fid, name, content);
      assert(r.ok, `create ${name}: ${JSON.stringify(r)}`);
    };
    await mk('LogicCorrupt.whiteboard.json', '{not json at all');
    await mk('LogicForeign.whiteboard.json',
      JSON.stringify({ app: 'other-app', objects: 'not-an-array' }));
    await mk('LogicMixed.whiteboard.json', JSON.stringify({
      app: 'solstice-whiteboard', version: 1, name: 'LogicMixed',
      objects: [
        { type: 'text', x: 10, y: 10, text: 'logic', color: 'red', font: 9999 },
        { type: 'evil', x: 0, y: 0 },
        null,
        { type: 'stroke', points: [['a', 'b']] },
        { type: 'shape', kind: 'hexagon', x1: 0, y1: 0, x2: 1, y2: 1 },
      ],
      view: { tx: 'x', ty: 0, scale: 99 },
    }));

    const { id, title } = await openApp('whiteboard', 'Whiteboard', /^whiteboard$/i);
    try {
      const before = await wbStatus(title, id);
      for (const bad of ['LogicCorrupt', 'LogicForeign']) {
        await wbOpenRow(title, id, bad);
        // Rejection: toast explains, open panel stays up, board untouched.
        const body = await page.locator('body').innerText();
        assert(body.includes('is not a readable whiteboard file'),
          `no rejection toast for ${bad}`);
        await tagWindow(title, id);
        const panelOpen = await page.evaluate((t) => {
          const win = document.querySelector(`[data-logic-win="${t}"]`);
          return !!(win && win.querySelector('.wb-panel'));
        }, title);
        assert(panelOpen, `open panel closed after rejecting ${bad}`);
        const st = await wbStatus(title, id);
        assertEq(st.name, before.name, `board name changed by corrupt ${bad}`);
        assertEq(st.status, before.status, `board status changed by corrupt ${bad}`);
        // Close the panel for the next attempt.
        await page.evaluate((t) => {
          const win = document.querySelector(`[data-logic-win="${t}"]`);
          const btn = win && [...win.querySelectorAll('.wb-panel button')]
            .find((b) => b.textContent.trim() === 'Close');
          if (btn) btn.click();
        }, title);
        await sleep(350);
      }

      // Mixed file: only the one valid (sanitized) object survives.
      await wbOpenRow(title, id, 'LogicMixed');
      const st = await wbStatus(title, id);
      assertEq(st.name, 'LogicMixed', 'mixed board name');
      assert(/\b1 object\b/.test(st.status),
        `mixed board should keep exactly 1 object: "${st.status}"`);

      // Draft written on load/close restores the sanitized board.
      await closeApp(title, id);
      await sleep(400);
      const draft = await fsReadJson('__draft__.whiteboard.json');
      assertEq(draft.name, 'LogicMixed', 'draft name after mixed load');
      assertEq(draft.objects.length, 1, 'draft objects after mixed load');
      assertEq(draft.objects[0].color, '#1c1e26', 'invalid color sanitized to fallback');
      assert(draft.objects[0].font <= 160, `font not clamped: ${draft.objects[0].font}`);
      return 'corrupt + foreign rejected; 5 objects -> 1 sanitized';
    } finally {
      await closeApp(title, id).catch(() => {});
      await sleep(400);
      await fsRemoveExact('Whiteboards').catch(() => {});
    }
  }, 60000);

  // ------------------------------------------------------------- Studio
  async function dawStatus(title, id) {
    await tagWindow(title, id);
    return page.evaluate((t) => {
      const win = document.querySelector(`[data-logic-win="${t}"]`);
      const status = win && win.querySelector('.daw-status');
      const name = win && win.querySelector('input[aria-label="Project name"]');
      const bpm = win && win.querySelector('input[aria-label="Tempo in beats per minute"]');
      return {
        status: status ? status.textContent : '',
        name: name ? name.value : '',
        bpm: bpm ? Number(bpm.value) : null,
      };
    }, title);
  }
  async function dawLoadFile(title, id, fileName) {
    await tagWindow(title, id);
    const sel = winLoc(title).locator(
      'select[aria-label="Saved projects in the Projects folder"]');
    await sel.focus(); // focus refreshes the project list from FS
    await sleep(300);
    await sel.selectOption({ label: fileName });
    assert(await clickWinButton(title, id, ['Load']), 'Studio Load button missing');
    await sleep(600);
    return dawStatus(title, id);
  }

  await test('studio: save project, load restores it, bad files rejected, values clamped', async () => {
    await ensureAlice();
    for (const f of ['LogicBeat.json', 'LogicBad.json', 'LogicForeign.json', 'LogicClamp.json']) {
      await fsRemoveExact(f);
    }
    const projectsId = folderIds.Projects;
    assert(projectsId, 'Projects folder id unknown');
    const mk = async (name, content) => {
      const r = await fs('createFile', projectsId, name, content);
      assert(r.ok, `create ${name}: ${JSON.stringify(r)}`);
    };
    await mk('LogicBad.json', '{broken json');
    await mk('LogicForeign.json', JSON.stringify({ app: 'other-app', patterns: [] }));
    await mk('LogicClamp.json', JSON.stringify({
      app: 'solstice-studio', version: 2, name: 'LogicClamp',
      bpm: 9999, swing: 9,
      patterns: [{
        drums: { kick: [true, 'yes', 1], snare: [], hat: [], clap: [] },
        bass: [999, 36, 'x'], lead: [1, 65], leadLen: [99],
      }],
      playlist: [0, 9, 'x'], songMode: false,
      vol: { kick: 5 }, pan: { kick: -9 },
    }));

    const { id, title } = await openApp('daw', 'Studio', /^daw$|studio/i);
    try {
      let st = await dawStatus(title, id);
      assertEq(st.bpm, 124, 'House preset bpm on open');

      // Save the preset as LogicBeat and verify the JSON on disk.
      await tagWindow(title, id);
      await winLoc(title).locator('input[aria-label="Project name"]').fill('LogicBeat');
      assert(await clickWinButton(title, id, ['Save project']), 'Save project missing');
      await sleep(600);
      st = await dawStatus(title, id);
      assert(/Saved/.test(st.status), `save status: "${st.status}"`);
      const saved = await fsReadJson('LogicBeat.json');
      assertEq(saved.app, 'solstice-studio', 'saved app tag');
      assertEq(saved.bpm, 124, 'saved bpm');
      assertEq(saved.patterns.length, 4, 'saved pattern count');
      assertEq(saved.patterns[0].drums.kick.length, 16, 'saved kick steps');

      // Mutate state (preset + name), then load LogicBeat back over it.
      assert(await clickWinButton(title, id, ['Techno']), 'Techno preset missing');
      await sleep(400);
      await tagWindow(title, id);
      await winLoc(title).locator('input[aria-label="Project name"]').fill('ChangedName');
      st = await dawStatus(title, id);
      assertEq(st.bpm, 132, 'Techno bpm after preset click');
      st = await dawLoadFile(title, id, 'LogicBeat.json');
      assert(/Loaded/.test(st.status) && /124 BPM/.test(st.status),
        `load status: "${st.status}"`);
      assertEq(st.name, 'LogicBeat', 'name restored by load');
      assertEq(st.bpm, 124, 'bpm restored by load');

      // Bad JSON and foreign files are rejected without touching state.
      st = await dawLoadFile(title, id, 'LogicBad.json');
      assert(/bad JSON/.test(st.status), `bad-json status: "${st.status}"`);
      assertEq(st.name, 'LogicBeat', 'name changed by bad JSON load');
      assertEq(st.bpm, 124, 'bpm changed by bad JSON load');
      st = await dawLoadFile(title, id, 'LogicForeign.json');
      assert(/not a Studio project/.test(st.status), `foreign status: "${st.status}"`);
      assertEq(st.name, 'LogicBeat', 'name changed by foreign load');
      assertEq(st.bpm, 124, 'bpm changed by foreign load');

      // Out-of-range values load clamped/sanitized, never raw.
      st = await dawLoadFile(title, id, 'LogicClamp.json');
      assert(/Loaded/.test(st.status) && /200 BPM/.test(st.status),
        `clamp load status: "${st.status}"`);
      assertEq(st.bpm, 200, 'bpm clamped to 200');
      assert(await clickWinButton(title, id, ['Save project']), 'Save project missing (clamp)');
      await sleep(500);
      await dialogOk(); // overwrite confirm for LogicClamp.json
      await sleep(500);
      const clamped = await fsReadJson('LogicClamp.json');
      assertEq(clamped.bpm, 200, 'clamped bpm persisted');
      assertEq(clamped.swing, 0.5, 'swing clamped to 0.5');
      assertEq(clamped.playlist[1], -1, 'out-of-range playlist entry -> -1');
      assertEq(clamped.playlist[2], -1, 'non-numeric playlist entry -> -1');
      assertEq(clamped.vol.kick, 1, 'volume clamped to 1');
      assertEq(clamped.pan.kick, -1, 'pan clamped to -1');
      assertEq(clamped.patterns[0].drums.kick.slice(0, 3), [true, false, false],
        'drum steps sanitized to booleans');
      assertEq(clamped.patterns[0].bass.slice(0, 3), [null, 36, null],
        'bass notes sanitized to range/null');
      assertEq(clamped.patterns[0].lead.slice(0, 2), [null, 65],
        'lead notes sanitized to range/null');
      assertEq(clamped.patterns[0].leadLen[0], 8, 'lead length clamped to 8');
      return 'save/load round-trip + rejection + clamping';
    } finally {
      await closeApp(title, id).catch(() => {});
      for (const f of ['LogicBeat.json', 'LogicBad.json', 'LogicForeign.json', 'LogicClamp.json']) {
        await fsRemoveExact(f).catch(() => {});
      }
    }
  }, 60000);

  await test('studio: WAV export downloads a valid RIFF/WAVE file', async () => {
    await ensureAlice();
    const { id, title } = await openApp('daw', 'Studio', /^daw$|studio/i);
    try {
      await tagWindow(title, id);
      await winLoc(title).locator('input[aria-label="Project name"]').fill('LogicBeat');
      const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
      assert(await clickWinButton(title, id, ['Export WAV (2 bars)']),
        'Export WAV button missing');
      const download = await downloadPromise;
      assertEq(download.suggestedFilename(), 'LogicBeat.wav', 'WAV filename');
      const filePath = await download.path();
      assert(filePath, 'download has no local path');
      const buf = await readFile(filePath);
      assert(buf.length > 44, `WAV too small: ${buf.length} bytes`);
      const tag = (off, len) => buf.toString('ascii', off, off + len);
      assertEq(tag(0, 4), 'RIFF', 'RIFF tag');
      assertEq(tag(8, 4), 'WAVE', 'WAVE tag');
      assertEq(tag(12, 4), 'fmt ', 'fmt tag');
      assertEq(tag(36, 4), 'data', 'data tag');
      assertEq(buf.readUInt32LE(4), buf.length - 8, 'RIFF chunk size');
      assertEq(buf.readUInt32LE(16), 16, 'fmt chunk size');
      assertEq(buf.readUInt16LE(20), 1, 'audio format PCM');
      assertEq(buf.readUInt16LE(22), 2, 'channel count');
      assertEq(buf.readUInt32LE(24), 44100, 'sample rate');
      assertEq(buf.readUInt32LE(28), 44100 * 2 * 2, 'byte rate');
      assertEq(buf.readUInt16LE(32), 4, 'block align');
      assertEq(buf.readUInt16LE(34), 16, 'bits per sample');
      assertEq(buf.readUInt32LE(40), buf.length - 44, 'data chunk size');
      const seconds = (buf.length - 44) / (44100 * 2 * 2);
      // 2 bars at 124 BPM = 3.87s + 0.6s tail.
      assert(seconds > 4.2 && seconds < 4.8, `WAV duration ${seconds.toFixed(2)}s`);
      let peak = 0;
      for (let off = 44; off + 1 < buf.length; off += 2) {
        peak = Math.max(peak, Math.abs(buf.readInt16LE(off)));
      }
      assert(peak > 1000, `WAV is silent (peak ${peak})`);
      const st = await dawStatus(title, id);
      assert(/Exported LogicBeat\.wav/.test(st.status), `export status: "${st.status}"`);
      return `${buf.length} bytes, ${seconds.toFixed(2)}s, peak ${peak}`;
    } finally {
      await closeApp(title, id).catch(() => {});
    }
  }, 60000);

  // --------------------------------------------------------- Spreadsheet
  async function sheetSet(title, id, ref, value) {
    await tagWindow(title, id);
    const cell = winLoc(title).locator(`input[data-ref="${ref}"]`);
    await cell.fill(value);
    await cell.press('Enter');
    await sleep(80);
  }
  async function sheetVal(title, id, ref) {
    await tagWindow(title, id);
    return winLoc(title).locator(`input[data-ref="${ref}"]`).inputValue();
  }

  await test('spreadsheet: memoized cumulative SUM chain (A20) recalcs fast and propagates', async () => {
    await ensureAlice();
    const { id, title } = await openApp('spreadsheet', 'Spreadsheet', /spread|sheet/i);
    try {
      // A1=1, An=SUM(A1:A(n-1)) -> An = 2^(n-2). Without per-pass
      // memoization A20 alone is ~2^19 cell evaluations per recalc.
      await sheetSet(title, id, 'A1', '1');
      const t0 = Date.now();
      for (let n = 2; n <= 20; n++) {
        await sheetSet(title, id, `A${n}`, `=SUM(A1:A${n - 1})`);
      }
      const chainMs = Date.now() - t0;
      assertEq(await sheetVal(title, id, 'A2'), '1', 'A2 cumulative');
      assertEq(await sheetVal(title, id, 'A10'), '256', 'A10 cumulative');
      assertEq(await sheetVal(title, id, 'A20'), '262144', 'A20 cumulative');
      assert(chainMs < 15000, `cumulative chain took ${chainMs}ms (memoization broken?)`);

      // Editing the seed propagates through the whole chain in one pass.
      const t1 = Date.now();
      await sheetSet(title, id, 'A1', '2');
      const recalcMs = Date.now() - t1;
      assertEq(await sheetVal(title, id, 'A20'), '524288', 'A20 after A1=2');
      assert(recalcMs < 5000, `chain recalc took ${recalcMs}ms`);
      return `A20=262144 in ${chainMs}ms, reseed recalc ${recalcMs}ms`;
    } finally {
      await closeApp(title, id).catch(() => {});
    }
  }, 60000);

  await test('spreadsheet: formula guards (#CIRC!/#REF!/#DIV/0!/#NAME?/text/depth)', async () => {
    await ensureAlice();
    const { id, title } = await openApp('spreadsheet', 'Spreadsheet', /spread|sheet/i);
    try {
      const cases = [
        ['B1', '=B1', '#CIRC!'],
        ['B2', '=SUM(B1:B1)', '#CIRC!'],
        ['B3', '=Z9', '#REF!'],
        ['B4', '=1/0', '#DIV/0!'],
        ['B5', '=NOPE(1)', '#NAME?'],
        ['B6', '=SQRT(-1)', '#VALUE!'],
        ['C1', 'hello', 'hello'],
        ['C2', '=C1+1', '#VALUE!'],
        // Ranges skip text like a real sheet: SUM over C1(text)+C3(4) = 4.
        ['C3', '4', '4'],
        ['C4', '=SUM(C1:C3)', '#VALUE!'], // C2 errors, so the range errors
        ['C5', '=SUM(C1:C1)+SUM(C3:C3)', '4'],
        // Deep nesting hits the parser depth guard, not the JS stack.
        ['B7', `=${'('.repeat(200)}1${')'.repeat(200)}`, '#VALUE!'],
        // Mutual cycle through two cells.
        ['D1', '=D2+1', '#CIRC!'],
        ['D2', '=D1+1', '#CIRC!'],
      ];
      for (const [ref, formula, expected] of cases) {
        await sheetSet(title, id, ref, formula);
        assertEq(await sheetVal(title, id, ref), expected, `${ref} ${formula.slice(0, 40)}`);
      }
      // The sheet is still alive and computing after every guard tripped.
      await sheetSet(title, id, 'E1', '=SUM(C3:C3)*3');
      assertEq(await sheetVal(title, id, 'E1'), '12', 'sheet still computes after guards');
      return `${cases.length} guard cases`;
    } finally {
      await closeApp(title, id).catch(() => {});
    }
  }, 60000);

  // ------------------------------------------------------------ Terminal
  await test('terminal: cp/cp -r/mv/grep/find/tree against the real FS', async () => {
    await ensureAlice();
    await fsRemoveExact('LogicTerm');
    await fsRemoveExact('LogicTermCopy');
    await rootChildren();
    const dir = await fs('createFolder', rootId, 'LogicTerm');
    assert(dir.ok && dir.node, `create LogicTerm: ${JSON.stringify(dir)}`);
    const sub = await fs('createFolder', dir.node.id, 'sub');
    assert(sub.ok && sub.node, `create sub: ${JSON.stringify(sub)}`);
    const a = await fs('createFile', dir.node.id, 'a.txt',
      'first line\nsecond needle line\nthird line\n');
    assert(a.ok, `create a.txt: ${JSON.stringify(a)}`);
    const inner = await fs('createFile', sub.node.id, 'inner.txt', 'deep Needle here\n');
    assert(inner.ok, `create inner.txt: ${JSON.stringify(inner)}`);

    const { id, title } = await openApp('terminal', 'Terminal', /^terminal$/i);
    try {
      const runCmd = async (cmd, pred, what) => {
        await tagWindow(title, id);
        const input = winLoc(title).locator('input[aria-label="Terminal command"]');
        await input.click({ timeout: 10000 });
        await page.keyboard.type(cmd, { delay: 10 });
        await page.keyboard.press('Enter');
        return waitWinText(title, id, pred, what);
      };

      await runCmd('cp LogicTerm/a.txt LogicTerm/b.txt',
        (t) => t.includes('copied LogicTerm/a.txt'), 'cp output');
      const b = await fsExact('b.txt');
      assert(b, 'b.txt not created by cp');
      assertEq((await fs('read', b.id)).content,
        'first line\nsecond needle line\nthird line\n', 'cp content');

      await runCmd('cp LogicTerm LogicTermCopy',
        (t) => t.includes('is a folder (use cp -r)'), 'cp folder rejection');
      assert(!(await fsExact('LogicTermCopy')), 'cp without -r copied a folder');

      await runCmd('cp -r LogicTerm LogicTermCopy',
        (t) => t.includes('copied LogicTerm'), 'cp -r output');
      const copiedInner = (await fs('search', 'inner.txt')).list;
      assertEq(copiedInner.length, 2, 'cp -r should duplicate inner.txt');

      await runCmd('mv LogicTerm/b.txt LogicTerm/moved.txt',
        (t) => t.includes('moved LogicTerm/b.txt'), 'mv output');
      assert(await fsExact('moved.txt'), 'moved.txt missing after mv');
      const bLeft = (await fs('search', 'b.txt')).list
        .filter((n) => n.name === 'b.txt');
      assertEq(bLeft.length, 1, 'only the LogicTermCopy b.txt should remain');

      await runCmd('mv LogicTerm LogicTerm/sub',
        (t) => t.includes('cannot move a folder into itself'), 'mv cycle rejection');

      await runCmd('grep -n needle LogicTerm/a.txt',
        (t) => t.split('\n').some((l) => l.trim() === '2:second needle line'),
        'grep -n output');
      await runCmd('grep -rin NEEDLE LogicTerm',
        (t) => t.includes('~/LogicTerm/a.txt:2:second needle line') &&
          t.includes('~/LogicTerm/sub/inner.txt:1:deep Needle here'),
        'grep -rin output');
      await runCmd('grep zzznope LogicTerm/a.txt',
        (t) => t.includes('(no matches)'), 'grep no-match output');
      await runCmd('grep [ LogicTerm/a.txt',
        (t) => t.includes('grep: bad pattern'), 'grep bad-pattern output');
      await runCmd('grep needle LogicTerm',
        (t) => t.includes('is a folder (use grep -r)'), 'grep folder rejection');

      await runCmd('find LogicTerm -name "*.txt"',
        (t) => t.includes('~/LogicTerm/a.txt') &&
          t.includes('~/LogicTerm/moved.txt') &&
          t.includes('~/LogicTerm/sub/inner.txt'),
        'find -name output');
      await runCmd('find LogicTerm -type d',
        (t) => t.split('\n').some((l) => l.trim() === '~/LogicTerm/sub/'),
        'find -type d output');
      await runCmd('tree LogicTerm',
        (t) => t.includes('├── ') && t.includes('└── ') &&
          t.includes('sub/') && t.includes('inner.txt') &&
          t.includes('1 folder, 3 files'),
        'tree output');
      return 'cp/mv/grep/find/tree verified in output + FS';
    } finally {
      await closeApp(title, id).catch(() => {});
      await fsRemoveExact('LogicTerm').catch(() => {});
      await fsRemoveExact('LogicTermCopy').catch(() => {});
    }
  }, 60000);

  // ---------------------------------------------------- Settings import
  await test('settings: import sanitizes (whitelist/clamps/unknown/corrupt JSON)', async () => {
    await ensureAlice();
    const keys = ['volume', 'clock24', 'glass', 'accent', 'sky.weather',
      'dock.size', 'pins.dock', 'pins.desktop', 'store.ratings', 'editor.fontSize'];
    const orig = {};
    for (const k of keys) orig[k] = (await settings('get', k, null)).value;

    const { id, title } = await openApp('settings', 'Settings', /^settings$/i);
    try {
      const importJson = async (text) => {
        await tagWindow(title, id);
        await winLoc(title).locator('[data-settings-json]').fill(text);
        await winLoc(title).locator('[data-import-settings]').click({ timeout: 10000 });
        await sleep(500);
      };
      const backupStatus = async () => {
        await tagWindow(title, id);
        return page.evaluate((t) => {
          const win = document.querySelector(`[data-logic-win="${t}"]`);
          const el = win && win.querySelector('[data-backup-status]');
          return el ? el.textContent : '';
        }, title);
      };

      await importJson(JSON.stringify({
        app: 'SolsticeOS', kind: 'settings', version: 1,
        settings: {
          volume: 5,                    // clamp -> 1
          glass: 0.01,                  // clamp -> 0.25
          'editor.fontSize': 999,       // clamp -> 40
          'pins.dock': ['files', 'files', 'nope-app', 'terminal'],
          'store.ratings': { calculator: 9, chess: 3.6, snake: 0 },
          clock24: 'yes',               // wrong type -> ignored
          accent: 'red',                // bad color -> ignored
          'sky.weather': 'hail',        // not in enum -> ignored
          'dock.size': 'xl',            // not in enum -> ignored
          'evil.key': 'x',              // unknown -> ignored
          '__proto__': { polluted: true },
        },
      }));
      // Confirm dialog reports the sanitized counts before applying.
      const dialogText = await page.locator('.dialog-card:visible').first()
        .innerText({ timeout: 6000 });
      assert(/Import 5 settings\?/.test(dialogText),
        `import confirm dialog: ${JSON.stringify(dialogText)}`);
      assert(/6 unrecognized keys will be ignored/.test(dialogText),
        `import ignored count: ${JSON.stringify(dialogText)}`);
      await dialogOk();
      await sleep(500);
      const status = await backupStatus();
      assert(/Imported 5 settings/.test(status), `import status: "${status}"`);

      assertEq((await settings('get', 'volume', null)).value, 1, 'volume clamped');
      assertEq((await settings('get', 'glass', null)).value, 0.25, 'glass clamped');
      assertEq((await settings('get', 'editor.fontSize', null)).value, 40,
        'editor.fontSize clamped');
      assertEq((await settings('get', 'pins.dock', null)).value, ['files', 'terminal'],
        'pins deduped + unknown app dropped');
      assertEq((await settings('get', 'store.ratings', null)).value, { chess: 4 },
        'ratings rounded + out-of-range dropped');
      assertEq((await settings('get', 'clock24', null)).value, orig.clock24,
        'wrong-typed clock24 applied');
      assertEq((await settings('get', 'accent', null)).value, orig.accent,
        'bad accent applied');
      assertEq((await settings('get', 'sky.weather', null)).value, orig['sky.weather'],
        'bad sky.weather applied');
      assertEq((await settings('get', 'dock.size', null)).value, orig['dock.size'],
        'bad dock.size applied');
      const polluted = await page.evaluate(() => ({}).polluted);
      assertEq(polluted, undefined, '__proto__ import polluted Object.prototype');

      // Corrupt JSON and all-unknown JSON change nothing.
      await importJson('{not json');
      assert(/not valid JSON/.test(await backupStatus()),
        `corrupt import status: "${await backupStatus()}"`);
      assertEq((await settings('get', 'volume', null)).value, 1,
        'corrupt import changed volume');
      await importJson(JSON.stringify({ foo: 1, bar: 2 }));
      assert(/none of the 2 keys are recognized/.test(await backupStatus()),
        `unknown import status: "${await backupStatus()}"`);
      return '5 applied sanitized, 6 ignored, corrupt/unknown rejected';
    } finally {
      await closeApp(title, id).catch(() => {});
      for (const k of keys) {
        if (orig[k] !== null && orig[k] !== undefined) {
          await settings('set', k, orig[k]).catch(() => {});
        }
      }
      await sleep(400);
    }
  }, 60000);

  // ---------------------------------------------------------- App Store
  await test('store: star rating persists across reload, clear removes it', async () => {
    await ensureAlice();
    const orig = (await settings('get', 'store.ratings', {})).value || {};
    const rateCalculator = async (stars) => {
      const { id, title } = await openApp('store', 'App Store', /^store$/i);
      await tagWindow(title, id);
      await winLoc(title).locator('[data-store-search]').fill('Calculator');
      await sleep(500);
      await tagWindow(title, id);
      await winLoc(title).locator('button[aria-label="Details for Calculator"]')
        .click({ timeout: 10000 });
      await sleep(500);
      const label = stars === 0 ? 'Clear rating' : `Rate ${stars} stars`;
      await page.locator(`.store-modal button[aria-label="${label}"], ` +
        `.store-modal button[data-rate="${stars}"]`).first().click({ timeout: 10000 });
      await sleep(600);
      return { id, title };
    };
    try {
      let win = await rateCalculator(4);
      let ratings = (await settings('get', 'store.ratings', {})).value || {};
      assertEq(ratings.calculator, 4, 'rating written to settings');
      await page.locator('.store-modal [data-modal-act="close"]').click({ timeout: 10000 });
      await sleep(400);
      await closeApp(win.title, win.id);

      await page.reload({ waitUntil: 'domcontentloaded' });
      await waitSol();
      await waitDesktop();
      ratings = (await settings('get', 'store.ratings', {})).value || {};
      assertEq(ratings.calculator, 4, 'rating lost across reload');

      // The card itself shows the persisted rating after reload.
      const { id, title } = await openApp('store', 'App Store', /^store$/i);
      await tagWindow(title, id);
      await winLoc(title).locator('[data-store-search]').fill('Calculator');
      await sleep(500);
      const text = await winText(title, id);
      assert(text.includes('Your rating 4/5'),
        `store card lacks persisted rating: ${JSON.stringify(text.slice(0, 300))}`);
      await closeApp(title, id);

      win = await rateCalculator(0);
      ratings = (await settings('get', 'store.ratings', {})).value || {};
      assert(!('calculator' in ratings), `rating not cleared: ${JSON.stringify(ratings)}`);
      await page.locator('.store-modal [data-modal-act="close"]').click({ timeout: 10000 })
        .catch(() => {});
      await sleep(300);
      await closeApp(win.title, win.id);
      return 'rate 4 -> reload -> card shows 4/5 -> clear';
    } finally {
      await settings('set', 'store.ratings', orig).catch(() => {});
    }
  }, 60000);

  // --------------------------------------------------------------- Snake
  await test('snake: direction queue chains turns, rejects reverse/full, pause holds', async () => {
    await ensureAlice();
    const { id, title } = await openApp('snake', 'Snake', /^snake$/i);
    try {
      await tagWindow(title, id);
      const levelSel = winLoc(title).locator(
        'select[aria-label="Starting level and speed"]');
      await levelSel.selectOption('190'); // Level 1 slow: 190ms ticks
      assert(await clickWinButton(title, id, ['Start']), 'Snake Start missing');
      await sleep(150);
      await page.evaluate((t) => {
        const win = document.querySelector(`[data-logic-win="${t}"]`);
        const root = win && win.querySelector('.snake-root');
        if (root) root.focus();
      }, title);

      const snakeState = () => page.evaluate((t) => {
        const win = document.querySelector(`[data-logic-win="${t}"]`);
        const canvas = win && win.querySelector('canvas.snake-canvas');
        const queued = win && win.querySelector('.snake-queued');
        return {
          head: canvas ? canvas.dataset.head : '',
          dir: canvas ? canvas.dataset.dir : '',
          queued: queued && queued.style.display !== 'none' ? queued.textContent : '',
        };
      }, title);

      // Chain up -> left -> down inside one tick: each turn validates
      // against the last queued turn, so all three queue (a 180 from the
      // current rightward heading to left alone would be rejected).
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('ArrowDown');
      let st = await snakeState();
      assertEq(st.queued, '▼', 'queued indicator should show last queued turn (down)');
      // Queue is full (3): a fourth turn is dropped, indicator unchanged.
      await page.keyboard.press('ArrowRight');
      st = await snakeState();
      assertEq(st.queued, '▼', 'fourth turn should be dropped (queue full)');

      // Headings must play back in queued order: up, then left, then down.
      const seenDirs = [];
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline) {
        st = await snakeState();
        if (st.dir && seenDirs[seenDirs.length - 1] !== st.dir) seenDirs.push(st.dir);
        if (seenDirs.includes('down')) break;
        await sleep(30);
      }
      const order = seenDirs.filter((d) => ['up', 'left', 'down'].includes(d));
      assertEq(order, ['up', 'left', 'down'],
        `queued headings played out of order: ${JSON.stringify(seenDirs)}`);

      // Reverse of the current heading (down -> up) is rejected…
      await page.keyboard.press('ArrowUp');
      await sleep(60);
      st = await snakeState();
      assert(st.queued !== '▲', 'reverse turn was queued');
      // …while a legal turn queues and shows instantly.
      await page.keyboard.press('ArrowRight');
      await sleep(60);
      st = await snakeState();
      assertEq(st.queued, '▶', 'legal turn not queued after reverse rejection');

      // Pause freezes the head.
      assert(await clickWinButton(title, id, ['Pause']), 'Snake Pause missing');
      await sleep(250);
      const headBefore = (await snakeState()).head;
      await sleep(500);
      const headAfter = (await snakeState()).head;
      assertEq(headAfter, headBefore, 'snake moved while paused');
      return `headings ${seenDirs.join('>')}, queue + reverse + pause ok`;
    } finally {
      await closeApp(title, id).catch(() => {});
    }
  }, 45000);

  // ------------------------------------------------------- console errors
  await test('console: zero errors / pageerrors / native dialogs', async () => {
    const alerts = await page.evaluate(() => ({
      alerts: window.__logicAlerts, confirms: window.__logicConfirms,
    })).catch(() => ({ alerts: 0, confirms: 0 }));
    assert(dialogs.length === 0, `native dialogs appeared: ${JSON.stringify(dialogs)}`);
    assert(alerts.confirms === 0,
      `window.confirm/prompt called ${alerts.confirms}x (contract: Sol.UI.* instead)`);
    assert(consoleErrors.length === 0,
      `${consoleErrors.length} console error(s):\n  ${consoleErrors.slice(0, 10).join('\n  ')}`);
    const extra = [
      consoleWarnings.length ? `${consoleWarnings.length} warning(s): ${consoleWarnings.slice(0, 5).join(' | ')}` : '',
      externalNetErrors.length ? `${externalNetErrors.length} external net failure(s) allowlisted` : '',
    ].filter(Boolean).join('; ');
    return extra || 'clean';
  });

  await browser.close().catch(() => {});
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} logic tests passed` +
    (failed.length ? `; FAILED: ${failed.map((f) => f.name).join('; ')}` : ''));
  process.exit(failed.length ? 1 : 0);
}

main().catch(async (err) => {
  console.log(`FAIL harness — ${String((err && err.stack) || err)}`);
  if (browser) await browser.close().catch(() => {});
  process.exit(1);
});
