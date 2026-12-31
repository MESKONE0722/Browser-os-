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
// illegal move rejected, AI replies. Zero console errors / pageerrors.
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

async function test(name, fn, timeoutMs = 30000) {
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
  console.log('FAIL watchdog — suite exceeded 300s, aborting');
  process.exit(2);
}, 300000);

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
  page.setDefaultTimeout(6000);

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
        await locator.nth(i).click({ timeout: 2500 }).catch(() => {});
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
      await launcherBtns.nth(i).click({ timeout: 2500 }).catch(() => {});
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
      await closeBtn.click({ timeout: 2500 }).catch(() => {});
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
    await page.locator(`[data-logic-btn="${token}"]`).click({ timeout: 3000 });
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
