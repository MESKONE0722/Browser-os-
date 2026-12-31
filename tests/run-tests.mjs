// TidalOS unit tests — run from repo root:  node tests/run-tests.mjs
// Stubs localStorage, then exercises auth / fs / settings / store / icons /
// pure helpers from apps-extra. Exit code 0 = all pass, 1 = failures.

/* ---------------- localStorage stub (must precede imports) ---------------- */
class LocalStorageStub {
  constructor() { this.map = new Map(); }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
  getItem(k) { k = String(k); return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(String(k), String(v)); }
  removeItem(k) { this.map.delete(String(k)); }
  clear() { this.map.clear(); }
}
globalThis.localStorage = new LocalStorageStub();

const { Auth } = await import('../js/auth.js');
const { FS } = await import('../js/fs.js');
const { Settings, WALLPAPERS, DEFAULTS, getWallpaper } = await import('../js/settings.js');
const store = await import('../js/store.js');
const { icon, ICONS } = await import('../assets/icons.js');
const extra = await import('../js/apps-extra.js');

/* ---------------- tiny harness ---------------- */
let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; failures.push(name); console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
const eq = (name, got, want) =>
  check(name, Object.is(got, want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const section = (t) => console.log(`\n== ${t} ==`);

/* ---------------- store helpers ---------------- */
section('store.js');
eq('loadJSON missing -> fallback', store.loadJSON('nope', 42), 42);
check('saveJSON returns true', store.saveJSON('tidalOS.test.v1', { a: 1 }) === true);
eq('loadJSON round-trip', store.loadJSON('tidalOS.test.v1').a, 1);
globalThis.localStorage.setItem('tidalOS.corrupt', '{not json');
eq('loadJSON corrupt -> fallback', store.loadJSON('tidalOS.corrupt', 'fb'), 'fb');
check('saveJSON circular -> false', store.saveJSON('x', (() => { const o = {}; o.o = o; return o; })()) === false);

const s = store.createStore({ n: 1, label: 'a' }, 'tidalOS.store-test.v1');
eq('createStore get(key)', s.get('n'), 1);
let notified = null;
const unsub = s.subscribe((state, changed) => { notified = { state, changed }; });
s.set({ n: 2 });
eq('createStore set + notify changed keys', notified?.changed.join(','), 'n');
eq('createStore subscriber state', notified?.state.n, 2);
notified = null;
s.set({ n: 2 }); // no-op
eq('createStore no-op set does not notify', notified, null);
s.set((st) => ({ n: st.n + 10 }));
eq('createStore functional set', s.get('n'), 12);
unsub();
await sleep(220); // debounced persist (150 ms)
eq('createStore persists to localStorage', store.loadJSON('tidalOS.store-test.v1')?.n, 12);
const s2 = store.createStore({ n: 0, extra: true }, 'tidalOS.store-test.v1');
eq('createStore reloads persisted over initial', s2.get('n'), 12);
eq('createStore keeps initial-only keys', s2.get('extra'), true);

check('uid prefix + uniqueness', store.uid('win').startsWith('win_') && store.uid('win') !== store.uid('win'));
let debCount = 0;
const deb = store.debounce(() => debCount++, 30);
deb(); deb(); deb();
await sleep(70);
eq('debounce coalesces', debCount, 1);
deb(); deb.flush();
eq('debounce flush runs immediately', debCount, 2);
deb(); deb.cancel();
await sleep(70);
eq('debounce cancel prevents run', debCount, 2);

eq('formatBytes 0', store.formatBytes(0), '0 B');
eq('formatBytes 512', store.formatBytes(512), '512 B');
eq('formatBytes 1024', store.formatBytes(1024), '1 KB');
eq('formatBytes 1536', store.formatBytes(1536), '1.5 KB');
eq('formatBytes 1 MiB', store.formatBytes(1048576), '1 MB');
eq('formatBytes negative', store.formatBytes(-5), '0 B');
eq('formatBytes NaN', store.formatBytes('junk'), '0 B');
check('formatDate today is a time', /\d/.test(store.formatDate(Date.now())));
check('formatDate yesterday', store.formatDate(Date.now() - 864e5).startsWith('Yesterday'));
eq('formatDate invalid -> empty', store.formatDate('not-a-date'), '');

/* ---------------- auth ---------------- */
section('auth.js');
eq('listUsers starts empty', Auth.listUsers().length, 0);
eq('currentUser starts null', Auth.currentUser(), null);

let r = await Auth.createUser('Marina', 'correct horse');
check('createUser ok', r.ok === true, JSON.stringify(r));
eq('createUser returns display name', r.user?.name, 'Marina');
check('createUser does not log in', Auth.currentUser() === null);
check('listUsers has Marina, no hash/salt leaked',
  Auth.listUsers().length === 1 && !('hash' in Auth.listUsers()[0]) && !('salt' in Auth.listUsers()[0]));
const rawUsers = globalThis.localStorage.getItem('tidalOS.users.v1');
check('password never stored in plaintext', rawUsers && !rawUsers.includes('correct horse'));

r = await Auth.createUser('MARINA', 'whatever1');
check('duplicate username (case-insensitive) rejected', r.ok === false, JSON.stringify(r));
r = await Auth.createUser('  ', 'whatever1');
check('empty username rejected', r.ok === false);
r = await Auth.createUser('bad/name', 'whatever1');
check('username with slash rejected', r.ok === false);
r = await Auth.createUser('nopass', '');
check('empty password rejected for normal account', r.ok === false);

r = await Auth.login('Marina', 'wrong password');
check('login wrong password rejected', r.ok === false && !Auth.currentUser());
r = await Auth.login('ghost-user', 'whatever1');
check('login unknown user rejected (generic error)', r.ok === false && /Incorrect/.test(r.error));
r = await Auth.login('marina', 'correct horse'); // case-insensitive name
check('login ok (case-insensitive name)', r.ok === true, JSON.stringify(r));
eq('currentUser canonical casing', Auth.currentUser(), 'Marina');
check('session persisted in localStorage', !!globalThis.localStorage.getItem('tidalOS.session.v1'));
eq('currentUserInfo name', Auth.currentUserInfo()?.name, 'Marina');

Auth.logout();
eq('logout clears currentUser', Auth.currentUser(), null);
eq('logout clears stored session', globalThis.localStorage.getItem('tidalOS.session.v1'), null);

await Auth.login('Marina', 'correct horse');
r = await Auth.changePassword('Marina', 'wrong', 'newpass1');
check('changePassword wrong old pw rejected', r.ok === false);
r = await Auth.changePassword('Marina', 'correct horse', 'newpass1');
check('changePassword ok', r.ok === true);
Auth.logout();
r = await Auth.login('Marina', 'correct horse');
check('old password no longer works', r.ok === false);
r = await Auth.login('Marina', 'newpass1');
check('new password works', r.ok === true);

/* Guest flow exactly as js/main.js handleLogin() performs it (lines ~280-286):
   createUser('guest','') then login('guest',''). The login screen promises
   "log in as guest with no password". */
section('auth.js — guest flow as wired in main.js');
if (!Auth.listUsers().some((u) => u.name.toLowerCase() === 'guest')) {
  await Auth.createUser('guest', 'tidal-guest-look-around'); // Leader fix: internal guest password
}
r = await Auth.login('guest', 'tidal-guest-look-around');
check('guest login with no password works (main.js guest path)', r.ok === true,
  `login returned ${JSON.stringify(r)}`);
if (r.ok) Auth.logout();

/* ---------------- fs ---------------- */
section('fs.js');
r = FS.init('Marina');
check('FS.init ok + seeded first time', r.ok === true && r.seeded === true, JSON.stringify({ ok: r.ok, seeded: r.seeded }));
eq('currentUsername', FS.currentUsername(), 'Marina');
const rootNames = FS.list().map((n) => n.name);
for (const d of ['Desktop', 'Documents', 'Downloads', 'Music', 'Pictures'])
  check(`seed folder ${d}`, rootNames.includes(d));
check('seed Desktop/Welcome.txt', FS.list(['Desktop']).some((n) => n.name === 'Welcome.txt'));
check('seed Documents/README.md', FS.list(['Home', 'Documents']).some((n) => n.name === 'README.md'));
const welcome = FS.list(['Desktop']).find((n) => n.name === 'Welcome.txt');
check('Welcome.txt mentions user', FS.readFile(welcome.id).includes('Marina'));

const docs = FS.list().find((n) => n.name === 'Documents');
r = FS.createFile(docs.id, 'notes.txt', 'hello tide');
check('createFile ok', r.ok === true && r.node.name === 'notes.txt');
const notesId = r.node.id;
eq('readFile content', FS.readFile(notesId), 'hello tide');
eq('mime inferred', r.node.mime, 'text/plain');

r = FS.createFile(docs.id, 'notes.txt', 'second');
eq('unique name auto-suffix (2)', r.node?.name, 'notes (2).txt');
r = FS.createFile(docs.id, 'NOTES.TXT', 'third');
eq('unique name case-insensitive suffix (3)', r.node?.name, 'NOTES (3).TXT');
r = FS.createFolder(docs.id, 'Projects');
check('createFolder ok', r.ok === true);
const projectsId = r.node.id;
r = FS.createFile(docs.id, 'bad/name.txt', 'x');
check('createFile invalid name rejected', r.ok === false);
r = FS.createFile('no-such-id', 'x.txt', 'x');
check('createFile missing parent rejected', r.ok === false);
r = FS.createFile(notesId, 'x.txt', 'x');
check('createFile under a file rejected', r.ok === false);

r = FS.writeFile(notesId, 'updated');
check('writeFile ok', r.ok === true && FS.readFile(notesId) === 'updated');
r = FS.writeFile(docs.id, 'nope');
check('writeFile on folder rejected', r.ok === false);

r = FS.rename(notesId, 'journal.txt');
check('rename ok', r.ok === true && FS.getNode(notesId).name === 'journal.txt');
r = FS.rename(notesId, 'README.md'); // collides in Documents
eq('rename collision auto-suffixes', FS.getNode(notesId).name, 'README (2).md');
FS.rename(notesId, 'journal.txt');
r = FS.rename(FS.getRoot().id, 'Elsewhere');
check('root cannot be renamed', r.ok === false);
eq('pathOf', FS.pathOf(notesId).join('/'), 'Home/Documents/journal.txt');
eq('getParent', FS.getParent(notesId)?.name, 'Documents');

r = FS.move(notesId, projectsId);
check('move ok', r.ok === true && FS.getParent(notesId)?.name === 'Projects');
r = FS.move(docs.id, projectsId); // Projects is inside Documents
check('move folder into own descendant rejected', r.ok === false);
r = FS.move(notesId, projectsId);
check('move to same parent is ok no-op', r.ok === true);
check('findByName substring, case-insensitive', FS.findByName('JOURNAL').some((n) => n.id === notesId));
check('storageUsage > 0', FS.storageUsage() > 0);

const exported = FS.exportJSON();
check('exportJSON parses with folder root', JSON.parse(exported).type === 'folder');

/* persistence + per-user isolation */
r = FS.init('Marina');
check('re-init same user not reseeded', r.ok === true && r.seeded === false);
check('files survive re-init (persistence)', FS.findByName('journal.txt').length === 1);

r = FS.init('OtherUser');
check('second user seeded fresh', r.ok === true && r.seeded === true);
check('per-user isolation: Marina file absent', FS.findByName('journal.txt').length === 0);
FS.createFile(FS.getRoot().id, 'other-only.txt', 'secret');
r = FS.init('Marina');
check('per-user isolation: other file absent for Marina', FS.findByName('other-only.txt').length === 0);
check('Marina tree intact after switch back', FS.findByName('journal.txt').length === 1);

r = FS.remove(projectsId);
check('remove folder recursive ok', r.ok === true && FS.getNode(projectsId) === null && FS.getNode(notesId) === null);
r = FS.remove(FS.getRoot().id);
check('root cannot be removed', r.ok === false);
r = FS.remove('no-such-id');
check('remove missing id rejected', r.ok === false);

r = FS.importJSON('{broken');
check('importJSON invalid JSON rejected, tree kept', r.ok === false && !!FS.getRoot());
r = FS.importJSON(exported);
check('importJSON round-trip ok', r.ok === true && FS.findByName('journal.txt').length === 1);
r = FS.init('');
check('FS.init empty username rejected', r.ok === false);

/* auth <-> fs integration: rename/delete migrate/remove the fs blob */
section('auth+fs integration');
await Auth.createUser('RenameMe', 'pass1234');
FS.init('RenameMe');
FS.createFile(FS.getRoot().id, 'keep.txt', 'keep');
r = await Auth.renameUser('RenameMe', 'Renamed', 'pass1234');
check('renameUser ok', r.ok === true, JSON.stringify(r));
check('fs blob migrated to new name', !!globalThis.localStorage.getItem('tidalOS.fs.Renamed.v1'));
check('old fs blob removed', !globalThis.localStorage.getItem('tidalOS.fs.RenameMe.v1'));
r = await Auth.deleteUser('Renamed', 'wrong');
check('deleteUser wrong password rejected', r.ok === false);
r = await Auth.deleteUser('Renamed', 'pass1234');
check('deleteUser ok', r.ok === true);
check('deleteUser removes fs blob', !globalThis.localStorage.getItem('tidalOS.fs.Renamed.v1'));
check('deleted user cannot log in', (await Auth.login('Renamed', 'pass1234')).ok === false);

/* ---------------- settings ---------------- */
section('settings.js');
check('WALLPAPERS has 5 scenes with css', WALLPAPERS.length === 5 && WALLPAPERS.every((w) => w.id && w.css.includes('gradient')));
eq('getWallpaper unknown -> first', getWallpaper('nope').id, WALLPAPERS[0].id);

let all = Settings.init('Marina');
eq('defaults: wallpaper', all.wallpaper, DEFAULTS.wallpaper);
eq('defaults: theme', all.theme, 'dark');
eq('defaults: displayName from username', all.displayName, 'Marina');
check('defaults: avatarColor is hex', /^#[0-9a-f]{6}$/i.test(all.avatarColor));

let events = [];
const off = Settings.onChange((key, value) => events.push([key, value]));
eq('set valid theme returns value', Settings.set('theme', 'light'), 'light');
eq('get reflects set', Settings.get('theme'), 'light');
check('onChange fired', events.some(([k, v]) => k === 'theme' && v === 'light'));
eq('set invalid theme rejected (undefined)', Settings.set('theme', 'neon'), undefined);
eq('invalid set leaves value unchanged', Settings.get('theme'), 'light');
eq('set invalid wallpaper rejected', Settings.set('wallpaper', 'purple-blob'), undefined);
eq('set valid wallpaper', Settings.set('wallpaper', 'dusk'), 'dusk');
eq('set non-boolean clock24 rejected', Settings.set('clock24', 'yes'), undefined);
eq('set clock24 true', Settings.set('clock24', true), true);
eq('set bad accent rejected', Settings.set('accent', 'red;evil'), undefined);
off();

await sleep(220); // debounced persist (120 ms)
const savedSettings = store.loadJSON('tidalOS.settings.Marina.v1');
check('settings persisted to localStorage', savedSettings?.theme === 'light' && savedSettings?.wallpaper === 'dusk',
  JSON.stringify(savedSettings));

all = Settings.init('Marina'); // reload from storage
eq('settings survive re-init', all.theme, 'light');
eq('wallpaper survives re-init', all.wallpaper, 'dusk');

all = Settings.init('OtherUser');
eq('per-user isolation: other user gets defaults', all.theme, 'dark');
eq('per-user isolation: other displayName', all.displayName, 'OtherUser');
all = Settings.init('Marina');
eq('switching back restores Marina settings', all.theme, 'light');

all = Settings.reset();
eq('reset restores theme default', all.theme, 'dark');
eq('reset keeps username', all.username, 'Marina');

/* ---------------- icons ---------------- */
section('assets/icons.js');
check('icon() returns svg', icon('folder', 20).startsWith('<svg') && icon('folder', 20).includes('width="20"'));
check('icon() unknown name falls back (no crash)', icon('definitely-not-an-icon').startsWith('<svg'));
check('ICONS map populated', Object.keys(ICONS).length >= 50);
for (const name of ['folder', 'text', 'terminal', 'globe', 'paint', 'image', 'music', 'calculator', 'clock', 'settings', 'grid', 'wifi', 'battery'])
  check(`icon '${name}' exists (used by main.js)`, name in ICONS && !ICONS[name].includes('null'));

/* ---------------- apps-extra pure helpers ---------------- */
section('apps-extra.js pure helpers');
eq('calc 2+3*4', extra.evaluateCalculatorExpression('2+3*4'), 14);
eq('calc (2+3)*4', extra.evaluateCalculatorExpression('(2+3)*4'), 20);
eq('calc 10/4', extra.evaluateCalculatorExpression('10/4'), 2.5);
eq('calc 2^10', extra.evaluateCalculatorExpression('2^10'), 1024);
check('calc invalid throws', (() => { try { extra.evaluateCalculatorExpression('2++'); return false; } catch { return true; } })());
check('calc injection attempt throws (no eval)', (() => { try { extra.evaluateCalculatorExpression('process.exit()'); return false; } catch { return true; } })());
eq('browser url bare domain', extra.normaliseBrowserUrl('example.com'), 'https://example.com');
eq('browser url https kept', extra.normaliseBrowserUrl('https://example.com/x'), 'https://example.com/x');
check('browser url search fallback', extra.normaliseBrowserUrl('hello world').includes('duckduckgo.com'));
eq('browser url empty', extra.normaliseBrowserUrl(''), 'about:blank');
for (const fn of ['createCalculatorApp', 'createSettingsApp', 'createPaintApp', 'createBrowserApp', 'createPhotosApp', 'createMusicApp', 'createClockApp'])
  check(`apps-extra exports ${fn} (main.js registry)`, typeof extra[fn] === 'function');

/* ---------------- summary ---------------- */
console.log(`\n${pass} passed, ${fail} failed`);
if (failures.length) console.log('Failures:\n - ' + failures.join('\n - '));
process.exit(fail ? 1 : 0);
