'use strict';
// The phone's listener (lib/phone-server.js), its part (parts/60-phone.js) and its page's pure render (web/phone.js):
// 127.0.0.1 only, its own short route list and nothing else, the Host it answers, the cookie's flags, six bad tokens a
// minute, 16 KB bodies, a state with no terminal text, path, account or data, the main orb's chat through ctx.hub with a
// stand-in that takes turns, Needs actions the phone may do and none it may not (no approve route at all), the mock
// route sandboxed, the page's CSP, and Tailscale only ever through a stand-in that runs nothing. Port 0, no window.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const phoneAuth = require('../lib/phone-auth');
const { phoneState, readPhone, writePhone, ROUTES } = require('../lib/phone-server');
const page = require('../web/phone.js');
const phonePart = require('../parts/60-phone.js');
const settingsModel = require('../lib/settings-model');
const smokeStep = require('../smoke/steps/60-phone.js');
const { until } = require('../smoke');
const atomic = require('../lib/atomic');
const { tempDir, standInHub, turnHub, addOrb, addTeammates, phoneCtx, phoneFile, ask, startServer, pairPhone, listenEvents, sats, MADE_UP_DNS,
  onlineUi, deepFreeze, madeUpState } = require('./fixtures/phone/stand-ins');

const ROOT = path.join(__dirname, '..');
const COOKIE_FLAGS = /^aidinal_phone=[A-Za-z0-9_-]{43}; HttpOnly; Secure; SameSite=Strict; Max-Age=31536000$/;
const NO_MAIN = 'The main orb is not running.';
const COMMAND = 'Words that start with ! or / run as a command, so type them on the computer.';
const WHOLE = 'Decide this on the computer, where it shows whole.';
const MINUTE = 60 * 1000;
// Secret-looking words are made at run time, so this file holds none for the repo's secret scan.
const MADE_UP_KEY = ['s', 'k-ant-', 'api03-', 'Q7'.repeat(24)].join('');
const MADE_UP_EMAIL = ['pat.lee', 'company.test'].join('@');

function restomoOrbs(ctx) {
  addOrb(ctx, { model: 'fable', orbId: 'sampc1_estimates', status: { name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo',
    state: 'working', step: { n: 3, of: 7 }, doing: 'Reading the room sizes', done: ['Added the rooms'], sats: sats(2, 1, 1, 3), at: 2000 } });
  addOrb(ctx, { model: 'qwen27', orbId: 'sampc1_price_book', status: { name: 'Price book: import', model: { id: 'qwen27', name: 'Qwen Coder' }, workspace: 'restomo',
    state: 'question', waiting: 'question', question: 'Which price column is the list price?', options: [], sats: sats(0, 0, 0, 0), at: 2100 } });
  addOrb(ctx, { model: 'sonnet', orbId: 'sampc1_notes', status: { name: 'Notes for the week', model: { id: 'sonnet', name: 'Sonnet' }, workspace: 'personal', state: 'idle', at: 1500 } });
}

// ---------- the listener ----------

test('the listener binds 127.0.0.1 only, on the port it is given (0 picks a free one)', async t => {
  const ctx = phoneCtx(t);
  const { server, port } = await startServer(t, ctx);
  assert.ok(port > 0);
  assert.equal(server.address().address, '127.0.0.1');
  assert.equal(server.port(), port);
});

test('every path off the list answers 404, and approving goes only through an ask\'s own route', async t => {
  const ctx = phoneCtx(t);
  const { server, port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const off = [['GET', '/'], ['GET', '/api/state'], ['GET', '/phone.html'], ['GET', '/phone/'], ['GET', '/PHONE'], ['GET', '/x/needs.js'], ['GET', '/x/water-loop.js'],
    ['GET', '/web/settings.js'], ['GET', '/main.js'], ['GET', '/package.json'], ['GET', '/models.json'], ['GET', '/x/..%2fmain.js'], ['GET', '//phone'],
    ['POST', '/api/phone/approve'], ['GET', '/api/phone/approve'], ['POST', '/api/phone/needs/abc/approve'], ['POST', '/api/phone/approve/abc'],
    ['GET', '/api/phone/say'], ['POST', '/api/phone/state'], ['DELETE', '/api/phone/state'], ['GET', '/api/phone/needs'], ['PUT', '/api/phone/pair'], ['GET', '/api/phone/pair']];
  for (const [method, at] of off) {
    const r = await ask(port, { method, path: at, cookie });
    assert.equal(r.status, 404, `${method} ${at} answered ${r.status}`);
    assert.equal(r.json && r.json.error, 'There is nothing here.');
  }
  assert.ok(server.routes().length >= 15);
  assert.ok(server.routes().every(r => !/approve/i.test(r.path)), JSON.stringify(server.routes()));
  assert.deepEqual(ROUTES.map(r => `${r.method} ${r.path}`).filter(r => /approve/i.test(r)), []);
  assert.deepEqual(ROUTES.map(r => `${r.method} ${r.path}`).filter(r => /asks/.test(r)), ['POST /api/phone/asks/<id>']);
});

test('each route on the list answers, the shell files without a cookie and every /api route but pairing only with one', async t => {
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  const shell = ['/phone', '/phone.js', '/phone-sw.js', '/phone.webmanifest', '/phone-icon-180.png', '/icon.svg', '/x/water.js', '/x/plain-model.js', '/x/phone-view.js', '/x/copy.js', '/web/plain.js',
    '/web/phone-sheet.js', '/web/phone-term.js', '/web/phone-main.js', '/web/phone-update.js', '/x/xterm.js', '/x/xterm.css',
    '/web/phone-context.js', '/web/phone-settings.js', '/web/phone-new.js', '/web/phone-orb-tools.js', '/web/phone-helpers.js', '/web/phone-nav-look.js', '/web/phone-nav.js'];
  for (const at of shell) {
    const r = await ask(port, { path: at });
    assert.equal(r.status, 200, `${at} answered ${r.status}`);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
  }
  // The terminal's own files, from node_modules as the computer's copy is served (server.js).
  assert.match((await ask(port, { path: '/x/xterm.js' })).headers['content-type'], /^text\/javascript/);
  assert.match((await ask(port, { path: '/x/xterm.css' })).headers['content-type'], /^text\/css/);
  assert.equal((await ask(port, { path: '/x/xterm.js' })).bytes, fs.statSync(path.join(ROOT, 'node_modules', '@xterm', 'xterm', 'lib', 'xterm.js')).size);
  assert.match((await ask(port, { path: '/phone-icon-180.png' })).headers['content-type'], /^image\/png/);
  const sw = await ask(port, { path: '/phone-sw.js' });
  assert.doesNotMatch(sw.text, /__SHELL__/, 'the worker names the shell it caches');
  for (const [method, at] of [['GET', '/api/phone/state'], ['GET', '/api/phone/events'], ['POST', '/api/phone/say'], ['POST', '/api/phone/needs/abc123'], ['GET', '/api/phone/mock/abc123']]) {
    const r = await ask(port, { method, path: at, body: method === 'POST' ? {} : undefined });
    assert.equal(r.status, 401, `${method} ${at} answered ${r.status} without a cookie`);
  }
});

test('Host must be 127.0.0.1 with the port, or the MagicDNS name without its dot and with the HTTPS port', async t => {
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx, { dnsName: () => 'PC-7.Tail0000.ts.net.' });
  for (const host of [`127.0.0.1:${port}`, 'pc-7.tail0000.ts.net:8443', 'PC-7.tail0000.TS.net:8443']) {
    assert.equal((await ask(port, { path: '/phone', host })).status, 200, host);
  }
  for (const host of [`localhost:${port}`, 'pc-7.tail0000.ts.net', 'pc-7.tail0000.ts.net.:8443', 'pc-7.tail0000.ts.net:443', `pc-7.tail0000.ts.net:${port}`,
    'other.example:8443', `127.0.0.1:${port + 1}`, '127.0.0.1', `[::1]:${port}`, '']) {
    const r = await ask(port, { path: '/phone', host });
    assert.equal(r.status, 403, `${JSON.stringify(host)} answered ${r.status}`);
  }
  const none = await startServer(t, phoneCtx(t), { dnsName: () => '' });
  assert.equal((await ask(none.port, { path: '/phone', host: 'pc-7.tail0000.ts.net:8443' })).status, 403, 'no name known: this computer only');
  const standard = await startServer(t, phoneCtx(t), { httpsPort: 443 });
  assert.equal((await ask(standard.port, { path: '/phone', host: MADE_UP_DNS })).status, 200, 'port 443 is left out of the Host');
});

test('a request that came through Tailscale Funnel, from the open internet, is refused whatever it asks for', async t => {
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  const host = `${MADE_UP_DNS}:8443`;
  for (const [method, at] of [['GET', '/phone'], ['GET', '/phone.js'], ['GET', '/api/phone/state'], ['POST', '/api/phone/pair'], ['GET', '/nothing']]) {
    const r = await ask(port, { method, path: at, host, headers: { 'tailscale-funnel-request': '?1' }, body: method === 'POST' ? { code: '123456' } : undefined });
    assert.deepEqual([r.status, r.json && r.json.error], [403, 'The phone page answers only inside your tailnet, never through Tailscale Funnel.'], `${method} ${at}`);
  }
  assert.equal((await ask(port, { path: '/phone', host })).status, 200, 'the same page asked for from the tailnet');
});

test('a POST from another site is refused, and one from the page itself is not', async t => {
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  const code = phoneAuth.newCode(Date.now());
  writePhone(phoneFile(ctx), { ...readPhone(phoneFile(ctx)), code: code.state });
  const away = await ask(port, { method: 'POST', path: '/api/phone/pair', body: { code: code.code }, origin: 'https://other.example' });
  assert.equal(away.status, 403);
  assert.equal((await ask(port, { method: 'POST', path: '/api/phone/pair', body: { code: code.code }, origin: 'null' })).status, 403);
  const own = await ask(port, { method: 'POST', path: '/api/phone/pair', body: { code: code.code }, origin: `https://${MADE_UP_DNS}:8443`, host: `${MADE_UP_DNS}:8443` });
  assert.equal(own.status, 200, own.text);
});

test('pairing sets the cookie with the flags formats.md names, keeps only hashes, and a code works once', async t => {
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  const { cookie, setCookie, code } = await pairPhone(ctx, port);
  assert.match(setCookie, COOKIE_FLAGS);
  const token = cookie.split('=')[1];
  const kept = fs.readFileSync(phoneFile(ctx), 'utf8');
  assert.ok(!kept.includes(token) && !kept.includes(code), 'phone.json keeps no token and no code');
  const data = readPhone(phoneFile(ctx));
  assert.equal(data.devices.length, 1);
  assert.equal(data.devices[0].hash, crypto.createHash('sha256').update(token).digest('hex'));
  assert.equal(data.devices[0].name, 'iPhone', 'named by its User-Agent, never by the name it sent');
  const again = await ask(port, { method: 'POST', path: '/api/phone/pair', body: { code } });
  assert.deepEqual([again.status, again.json.error], [400, 'That code is used up or too old, so make a new one on the computer.']);
  assert.equal(again.headers['set-cookie'], undefined);
  assert.equal((await ask(port, { path: '/api/phone/state', cookie })).status, 200);
  const wrong = phoneAuth.newCode(Date.now());
  writePhone(phoneFile(ctx), { ...readPhone(phoneFile(ctx)), code: wrong.state });
  const bad = await ask(port, { method: 'POST', path: '/api/phone/pair', body: { code: wrong.code === '000000' ? '000001' : '000000' } });
  assert.deepEqual([bad.status, bad.json.error], [400, 'That code is not right, so check it and try again.']);
});

test('429 after six bad tokens a minute; a paired phone still gets in, and the minute passes', async t => {
  let now = Date.now();
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx, { now: () => now });
  const { cookie } = await pairPhone(ctx, port, now);
  const bad = `aidinal_phone=${'x'.repeat(43)}`;
  for (let i = 0; i < 6; i++) assert.equal((await ask(port, { path: '/api/phone/state', cookie: bad })).status, 401, `bad token ${i + 1}`);
  const seventh = await ask(port, { path: '/api/phone/state', cookie: bad });
  assert.equal(seventh.status, 429);
  assert.match(seventh.json.error, /wait a minute/);
  assert.equal((await ask(port, { path: '/api/phone/state' })).status, 429, 'no cookie at all waits too');
  assert.equal((await ask(port, { path: '/api/phone/state', cookie })).status, 200, 'a paired phone is never held back');
  now += MINUTE + 1000;
  assert.equal((await ask(port, { path: '/api/phone/state', cookie: bad })).status, 401);
});

test('pairing waits after six refused tries a minute, before any code is tried, and a refusal that changes nothing writes nothing', async t => {
  let now = Date.now();
  const ctx = phoneCtx(t);
  const file = phoneFile(ctx);
  writePhone(file, readPhone(file));
  const { port } = await startServer(t, ctx, { now: () => now });
  const pair = code => ask(port, { method: 'POST', path: '/api/phone/pair', body: { code } });
  const before = fs.statSync(file, { bigint: true });
  for (let i = 0; i < 6; i++) assert.equal((await pair('123456')).status, 400, `try ${i + 1} with no code made`);
  const after = fs.statSync(file, { bigint: true });
  assert.deepEqual([after.ino, after.mtimeNs], [before.ino, before.mtimeNs], 'with no live code nothing changed, so phone.json was not written');
  const seventh = await pair('123456');
  assert.deepEqual([seventh.status, seventh.json.error], [429, 'Too many tries with a wrong phone key, so wait a minute and try again.']);
  const made = phoneAuth.newCode(now);
  writePhone(file, { ...readPhone(file), code: made.state });
  assert.equal((await pair(made.code)).status, 429, 'the right code waits too, so a waiting try never spends the code');
  assert.equal(readPhone(file).code.tries, 0);
  now += MINUTE + 1000;
  assert.equal((await pair(made.code)).status, 200, 'and the minute passes');
});

test('a body over 16 KB is refused with 413', async t => {
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const big = { text: 'a'.repeat(17 * 1024) };
  const said = await ask(port, { method: 'POST', path: '/api/phone/say', body: big, cookie });
  assert.deepEqual([said.status, said.json.error], [413, 'The request is larger than 16 KB.']);
  assert.equal((await ask(port, { method: 'POST', path: '/api/phone/pair', body: { code: '1'.repeat(17 * 1024) } })).status, 413);
});

// ---------- the state ----------

test('the state has orbs with their counts, the spaces, the asks, Needs you and the chat, and nothing else', async t => {
  const ctx = phoneCtx(t);
  restomoOrbs(ctx);
  addTeammates(ctx);
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const s = (await ask(port, { path: '/api/phone/state', cookie })).json;
  assert.deepEqual(Object.keys(s).sort(), ['asks', 'at', 'busy', 'chat', 'main', 'needs', 'orbs', 'person', 'queued', 'space', 'spaces', 'v'].sort());
  assert.deepEqual(s.asks, [], 'no ask waits while the part has none');
  assert.deepEqual(s.spaces, [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }]);
  assert.equal(s.space, 'restomo');
  assert.deepEqual(s.person, { id: 'sam', name: 'Sam', color: '#8ccbff' });
  assert.deepEqual(s.orbs.map(o => [o.name, o.own, o.ownerName, o.state]), [
    ['Estimates: room quantities', true, 'Sam', 'working'], ['Price book: import', true, 'Sam', 'question'],
    ['Room scan: wall fitting', false, 'Brady', 'working'], ['Romo: owner report', false, 'Brady', 'idle'],
  ]);
  const est = s.orbs[0];
  assert.deepEqual(est.sats, sats(2, 1, 1, 3));
  assert.deepEqual(est.model, { id: 'fable', name: 'Fable', color: '#E2620E' });
  assert.deepEqual(est.step, { n: 3, of: 7 });
  assert.equal(s.orbs[2].color, '#e3a6ff', "Brady's color");
  const personal = (await ask(port, { path: '/api/phone/state?space=personal', cookie })).json;
  assert.deepEqual([personal.space, personal.orbs.map(o => o.name)], ['personal', ['Notes for the week']]);
  const unknown = (await ask(port, { path: '/api/phone/state?space=nowhere', cookie })).json;
  assert.equal(unknown.space, 'restomo', 'a space that is not there falls back to the one the computer shows');
  ctx.config.workspaces[0].show = 'mine';
  const mine = (await ask(port, { path: '/api/phone/state', cookie })).json;
  assert.deepEqual(mine.orbs.map(o => o.ownerName), ['Sam', 'Sam'], 'Only mine leaves teammates out');
});

test('the phone opens on the space and view the main orb shows, until the phone picks a space of its own', async t => {
  const ctx = phoneCtx(t);
  restomoOrbs(ctx);
  addTeammates(ctx);
  const hub = standInHub(ctx.bus);
  const showing = (space, view) => { ctx.hub = { ...hub, state: () => ({ busy: false, space, view }) }; };
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const look = async q => (await ask(port, { path: `/api/phone/state${q || ''}`, cookie })).json;
  showing('personal', 'everyone');
  assert.deepEqual((await look()).orbs.map(o => o.name), ['Notes for the week'], 'the main orb shows Personal');
  assert.deepEqual((await look()).main, { running: true, say: '', waiting: '' });
  for (const [waiting, want] of [['keys', 'keys'], ['picker', 'picker'], ['auth', 'auth'], ['question', ''], ['<b>', '']]) {
    ctx.hub = { ...hub, state: () => ({ busy: true, space: 'personal', view: 'everyone', waiting }) };
    assert.equal((await look()).main.waiting, want, `the phone hears what the main orb waits for (${waiting})`);
  }
  showing('restomo', 'mine');
  const mine = await look();
  assert.deepEqual([mine.space, mine.orbs.map(o => o.ownerName)], ['restomo', ['Sam', 'Sam']], 'and Only mine leaves teammates out');
  assert.equal((await look('?space=personal')).space, 'personal', 'a space the phone picked wins');
  showing('nowhere', 'mine');
  const fallback = await look();
  assert.deepEqual([fallback.space, fallback.orbs.length], ['restomo', 4], 'a space the computer does not have: the configured one, with its own view');
});

test('the state holds no terminal text, path, account or line data', async t => {
  const ctx = phoneCtx(t);
  const page = path.join(ctx.workdir, 'shop', 'index.html');
  fs.mkdirSync(path.dirname(page), { recursive: true });
  fs.writeFileSync(page, '<h1>Shop</h1>');
  addOrb(ctx, { orbId: 'sampc1_shop', status: {
    name: 'Shop page', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'working', doing: `Using ${MADE_UP_KEY} to sign in`,
    done: [`Wrote ${page}`, `Mailed ${MADE_UP_EMAIL}`, 'Ran npm run build -- --prod'], question: '', sats: sats(1, 0, 1, 0), at: 3000,
    satellites: [{ id: 'toolu_made_up_1', kind: 'shell', state: 'running', say: 'npm run deploy-the-shop', cmd: 'npm run deploy-the-shop', startedAt: 1 }],
    local: { session: 'made-up-session-4242', tp: path.join(ctx.dataDir, 'made-up-transcript.jsonl'), task: 'made up task words', account: 'sam-main-slot' },
  } });
  ctx.needs.add({ kind: 'finished', orb: 'sampc1_shop', orbName: 'Shop page', text: 'Shop page is done.', detail: `Wrote ${page}`, data: { mock: page, prompt: 'made up held prompt words' } });
  ctx.needs.add({ kind: 'overlap', orb: 'sampc1_shop', orbName: 'Shop page', text: 'A prompt for Shop page was held so two orbs do not change the same files.',
    detail: 'Held: change the checkout made up overlap words', buttons: ['see-orb', 'go-ahead'], data: { prompt: 'change the checkout made up overlap words', other: 'x' } });
  const hub = standInHub(ctx.bus);
  ctx.hub = hub;
  hub.say(`Look at ${path.join(ctx.workdir, 'shop', 'notes.md')} please`, { from: 'person' });
  hub.say(`The key is ${MADE_UP_KEY}`, { from: 'person' });
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const r = await ask(port, { path: '/api/phone/state', cookie });
  const text = r.text;
  for (const poison of [path.basename(ctx.workdir), path.basename(ctx.dataDir), 'made-up-session-4242', 'made-up-transcript', 'made up task words', 'sam-main-slot',
    'deploy-the-shop', 'toolu_made_up_1', MADE_UP_KEY, MADE_UP_EMAIL, 'made up held prompt words', 'npm run build', 'satellites', 'local', '"data"', 'dedupe']) {
    assert.ok(!text.includes(poison), `the state holds ${poison}: ${text}`);
  }
  // An overlap's held prompt is its detail, shown whole, as Go ahead anyway types exactly that (briefs/RM.md S8).
  const held = r.json.needs.find(l => l.kind === 'overlap');
  assert.deepEqual([held.detail, held.buttons], ['Held: change the checkout made up overlap words', ['go-ahead']]);
  const shop = r.json.orbs[0];
  assert.deepEqual(shop.done, ['Wrote index.html'], 'a path keeps only its last part');
  assert.equal(shop.doing, '');
  assert.deepEqual(r.json.chat.map(m => m.text).slice(0, 1), ['Look at notes.md please']);
  assert.ok(r.json.chat.some(m => m.text === 'This message holds something private, so it shows only on the computer.'));
  assert.equal(r.headers['cache-control'], 'no-store');
});

// ---------- the main orb's chat ----------

test('say goes through ctx.hub.say and waits for the main orb to finish its turn', async t => {
  const ctx = phoneCtx(t);
  const hub = standInHub(ctx.bus);
  ctx.hub = hub;
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  hub.say('Is the price book import done?', { from: 'person' });
  hub.startTurn();
  const posted = await ask(port, { method: 'POST', path: '/api/phone/say', body: { text: '  Is Brady on the room scan?  ' }, cookie });
  assert.equal(posted.status, 200, posted.text);
  assert.equal(posted.json.ok, true);
  assert.equal(posted.json.queued, true);
  assert.deepEqual(hub.calls.at(-1), ['Is Brady on the room scan?', { from: 'phone' }]);
  const waiting = (await ask(port, { path: '/api/phone/state', cookie })).json;
  assert.deepEqual([waiting.busy, waiting.queued], [true, 1]);
  const mine = waiting.chat.at(-1);
  assert.deepEqual([mine.who, mine.phone, mine.text, mine.queued], ['you', true, 'Is Brady on the room scan?', true]);
  hub.endTurn('Yes. He is on step 2 of 6, changing how walls snap to corners.');
  const after = (await ask(port, { path: '/api/phone/state', cookie })).json;
  const turn = after.chat.findIndex(m => m.text.startsWith('Yes. He is on step 2 of 6'));
  const asked = after.chat.findIndex(m => m.text === 'Is Brady on the room scan?');
  assert.ok(turn >= 0 && asked > turn, `the phone's message came after the turn: ${JSON.stringify(after.chat)}`);
  assert.equal(after.chat[asked].queued, false);
  assert.equal(after.chat[asked + 1].who, 'main', 'and then it got its own answer');
  assert.deepEqual([after.busy, after.queued], [false, 0]);
});

test('say refuses empty and long text in a sentence, and passes on the main orb\'s own refusal', async t => {
  const ctx = phoneCtx(t);
  const hub = standInHub(ctx.bus);
  ctx.hub = { ...hub, say: () => ({ ok: false, error: 'The main orb takes plain words only.' }) };
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const say = body => ask(port, { method: 'POST', path: '/api/phone/say', body, cookie });
  assert.deepEqual([(await say({ text: '   ' })).json.error, (await say({})).json.error], ['Type a message first.', 'Type a message first.']);
  const long = await say({ text: 'a'.repeat(2001) });
  assert.deepEqual([long.status, long.json.error], [400, 'A message holds at most 2,000 characters.']);
  const refused = await say({ text: 'Hello there.' });
  assert.deepEqual([refused.status, refused.json.error], [400, 'The main orb takes plain words only.']);
});

test('without the main orb the chat says it is not running, and say answers 503 with that sentence', async t => {
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const s = (await ask(port, { path: '/api/phone/state', cookie })).json;
  assert.deepEqual(s.main, { running: false, say: NO_MAIN });
  assert.deepEqual([s.chat, s.busy, s.queued], [[], false, 0]);
  const r = await ask(port, { method: 'POST', path: '/api/phone/say', body: { text: 'Are you there?' }, cookie });
  assert.deepEqual([r.status, r.json], [503, { error: NO_MAIN }]);
  ctx.hub = { show() {}, ask() {}, window: () => null };
  assert.equal((await ask(port, { method: 'POST', path: '/api/phone/say', body: { text: 'Still there?' }, cookie })).status, 503, 'a hub without the chat is no main orb');
});

// ---------- the self-check's chat check (smoke/steps/60-phone.js), against main orbs that follow the contract or not ----------

function stepHelper(ctx) {
  const notes = [];
  return { notes, h: { ctx, real: false, note: n => notes.push(n), assert: (ok, message) => { if (!ok) throw new Error(message); }, until } };
}

// The strict chat check against main orbs that keep the contract or not is in test/smoke-main-chat.test.js.

test("without the main orb's chat the self-check checks the 503 sentence instead, and a real run types nothing", async t => {
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const { notes, h } = stepHelper(ctx);
  const s = (await ask(port, { path: '/api/phone/state', cookie })).json;
  await smokeStep.chat(h, smokeStep.asker(port), cookie, s);
  assert.match(notes.at(-1), /not running, and say answers 503|not running and say answers 503/);
  const said = [];
  ctx.hub = { ...turnHub(ctx.bus, 300), say: (...a) => { said.push(a); return { ok: true, id: 1, queued: false }; } };
  const live = (await ask(port, { path: '/api/phone/state', cookie })).json;
  await smokeStep.chat({ ...h, real: true }, smokeStep.asker(port), cookie, live);
  assert.deepEqual(said, [], 'a real run types nothing into Claude Code');
  assert.match(notes.at(-1), /types nothing into Claude Code/);
});

// ---------- Needs you ----------

function addLines(ctx) {
  const add = line => { const r = ctx.needs.add(line); assert.ok(r.ok, r.why); return r.line.id; };
  return {
    free: add({ kind: 'question', orb: 'sampc1_price_book', orbName: 'Price book: import', text: 'Price book: import has a question for you.', detail: 'Which price column is the list price?' }),
    picker: add({ kind: 'question', orb: 'sampc1_estimates', orbName: 'Estimates: room quantities', text: 'Estimates has a question for you.', detail: 'Which way should I go?', options: ['Keep it', 'Change it'] }),
    suggestion: add({ kind: 'suggestion', orb: 'sampc1_price_book', orbName: 'Price book: import', from: 'Brady', fromColor: '#e3a6ff', text: 'Put overhead and profit above tax.', detail: 'Put overhead and profit above tax.' }),
    model: add({ kind: 'model', text: 'A new model is proposed for 4 dollars a month.' }),
    keys: add({ kind: 'keys', orb: 'sampc1_estimates', orbName: 'Estimates: room quantities', text: 'Estimates is waiting for you to press a key.' }),
    overlap: add({ kind: 'overlap', orb: 'sampc1_estimates', orbName: 'Estimates', text: 'A write by Estimates was held so two orbs do not change the same file.', buttons: ['see-orb', 'go-ahead'] }),
    notice: add({ kind: 'notice', text: 'Covort updated its rules file.' }),
    account: add({ kind: 'account', text: 'The Main account reached its limit.' }),
  };
}

test('Needs you on the phone: what each line may do there, what it opens, and what it says to do on the computer', async t => {
  const ctx = phoneCtx(t);
  restomoOrbs(ctx);
  const ids = addLines(ctx);
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const s = (await ask(port, { path: '/api/phone/state', cookie })).json;
  const byId = Object.fromEntries(s.needs.map(l => [l.id, l]));
  assert.deepEqual(byId[ids.free].buttons, ['answer']);
  assert.equal(byId[ids.free].text, 'Which price column is the list price?');
  assert.equal(byId[ids.free].title, 'Price book: import');
  assert.equal(byId[ids.free].color, '#0E9E90', 'the dot is the orb model\'s color');
  assert.deepEqual([byId[ids.picker].buttons, byId[ids.picker].options, byId[ids.picker].note], [[], ['Keep it', 'Change it'], 'Answer this question on the computer.']);
  assert.deepEqual([byId[ids.suggestion].buttons, byId[ids.suggestion].title, byId[ids.suggestion].color], [['yes', 'no', 'reword'], 'From Brady', '#e3a6ff']);
  // A new model with no job shown, and an overlap with no held prompt shown: No only, and Yes and Go ahead at the computer.
  assert.deepEqual([byId[ids.model].buttons, byId[ids.model].note], [['no'], WHOLE]);
  assert.deepEqual([byId[ids.keys].buttons, byId[ids.keys].opens, byId[ids.keys].note],
    [[], [{ button: 'open-orb', orb: 'sampc1_estimates', owner: 'sam', tab: 'term' }], 'Press the key on the computer.'], 'Open orb opens it on Terminal');
  assert.deepEqual([byId[ids.overlap].buttons, byId[ids.overlap].note], [[], WHOLE]);
  assert.deepEqual(byId[ids.notice].buttons, ['dismiss']);
  assert.deepEqual([byId[ids.account].buttons, byId[ids.account].note], [['switch-account', 'wait'], '']);
  assert.ok(s.needs.every(l => !l.buttons.some(b => /approve|open|see/.test(b))), 'nothing approves on a line, and nothing that opens a sheet posts');
});

test('Needs actions are limited to what the phone may do, and no Needs line approves anything', async t => {
  const ctx = phoneCtx(t);
  const ids = addLines(ctx);
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const act = (id, body) => ask(port, { method: 'POST', path: `/api/phone/needs/${id}`, body, cookie });
  const refused = async (id, body, status, error) => {
    const r = await act(id, body);
    assert.deepEqual([r.status, r.json.error], [status, error], `${JSON.stringify(body)} on ${id}`);
  };
  await refused(ids.free, { button: 'approve' }, 400, 'That button is not one the phone has.');
  await refused(ids.overlap, { button: 'see-orb' }, 400, 'That button is not one the phone has.');
  await refused(ids.free, { button: 'open-orb' }, 400, 'That button is not one the phone has.');
  await refused(ids.overlap, { button: 'go-ahead' }, 403, WHOLE);
  await refused(ids.picker, { button: 'answer', text: 'Keep it' }, 403, 'Answer this question on the computer.');
  await refused(ids.model, { button: 'yes' }, 403, WHOLE);
  await refused(ids.model, { button: 'dismiss' }, 403, WHOLE);
  await refused(ids.keys, { button: 'dismiss' }, 403, 'Press the key on the computer.');
  await refused(ids.free, { button: 'answer' }, 400, 'Type the words first.');
  await refused('feedfacecafe', { button: 'dismiss' }, 404, 'That line is no longer in the list.');
  assert.equal(ctx.needs.list().length, 8, 'nothing was acted on');
  assert.deepEqual((await act(ids.free, { button: 'answer', text: 'The second column.' })).json, { ok: true });
  assert.deepEqual((await act(ids.notice, { button: 'dismiss' })).json, { ok: true });
  assert.deepEqual((await act(ids.suggestion, { button: 'reword', text: 'Put overhead and profit above tax, then total.' })).json, { ok: true });
  assert.deepEqual(ctx.needs.list().map(l => l.id).sort(), [ids.picker, ids.model, ids.keys, ids.overlap, ids.account].sort());
});

// ---------- Needs you on the remote (RM9): what the device shows whole, the words it sends, the main orb's press ----------

// The Needs you list, each act kept: [id, button, words].
function keptActs(ctx) {
  const store = ctx.needs, acted = [];
  ctx.needs = { list: () => store.list(), on: fn => store.on(fn), add: l => store.add(l), act: (...a) => { acted.push(a); return store.act(...a); } };
  return acted;
}

test('Yes on a new model and Go ahead anyway on an overlap only when the line\'s detail reaches the device whole', async t => {
  const ctx = phoneCtx(t);
  restomoOrbs(ctx);
  const acted = keptActs(ctx);
  const add = line => { const r = ctx.needs.add(line); assert.ok(r.ok, r.why); return r.line.id; };
  const elsewhere = path.join(ctx.workdir, 'notes', 'plan.md');
  const ids = {
    whole: add({ kind: 'model', text: 'Start a Fable orb for this job? It uses your plan.', detail: 'Write the estimate notes. It uses your plan, about 2 dollars.', buttons: ['yes', 'no'], data: { model: 'fable' } }),
    path: add({ kind: 'model', text: 'Start an Opus orb for this job? It uses your plan.', detail: `Read ${elsewhere} and sum it. It uses your plan.`, buttons: ['yes', 'no'], data: { model: 'opus' } }),
    secret: add({ kind: 'model', text: 'Start a Sonnet orb for this job? It uses your plan.', detail: `Use the key ${MADE_UP_KEY} for it.`, buttons: ['yes', 'no'], data: { model: 'sonnet' } }),
    held: add({ kind: 'overlap', orb: 'sampc1_estimates', orbName: 'Estimates', text: 'A prompt for Estimates was held so two orbs do not change the same files.',
      detail: 'Add the tax line under the totals.', buttons: ['see-orb', 'suggest', 'go-ahead'], data: { other: 'sampc1_price_book', own: true, prompt: 'Add the tax line under the totals.' } }),
    hidden: add({ kind: 'overlap', orb: 'sampc1_estimates', orbName: 'Estimates', text: 'A prompt for Estimates was held so two orbs do not change the same files.',
      detail: `Read ${elsewhere} first.`, buttons: ['see-orb', 'go-ahead'], data: { other: 'bradypc1_room_scan', own: false, owner: 'brady' }, dedupe: 'overlap|second' }),
  };
  addTeammates(ctx);
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const byId = Object.fromEntries((await ask(port, { path: '/api/phone/state', cookie })).json.needs.map(l => [l.id, l]));
  assert.deepEqual([byId[ids.whole].buttons, byId[ids.whole].detail, byId[ids.whole].note], [['yes', 'no'], 'Write the estimate notes. It uses your plan, about 2 dollars.', '']);
  for (const id of [ids.path, ids.secret]) assert.deepEqual([byId[id].buttons, byId[id].note], [['no'], WHOLE], 'a path shortened or a key left out is not whole');
  assert.deepEqual([byId[ids.held].buttons, byId[ids.held].opens], [['suggest', 'go-ahead'], [{ button: 'see-orb', orb: 'sampc1_price_book', owner: 'sam', tab: 'plain' }]]);
  assert.deepEqual([byId[ids.hidden].buttons, byId[ids.hidden].note, byId[ids.hidden].opens],
    [[], WHOLE, [{ button: 'see-orb', orb: 'bradypc1_room_scan', owner: 'brady', tab: 'plain' }]], 'See his orb opens a teammate\'s orb on the phone');
  const post = (id, body) => ask(port, { method: 'POST', path: `/api/phone/needs/${id}`, body, cookie });
  for (const id of [ids.path, ids.secret]) assert.deepEqual([(await post(id, { button: 'yes' })).status, (await post(id, { button: 'yes' })).json.error], [403, WHOLE]);
  assert.deepEqual([(await post(ids.hidden, { button: 'go-ahead' })).status, (await post(ids.hidden, { button: 'see-orb' })).status], [403, 400]);
  assert.deepEqual(acted, [], 'nothing reached the Needs you list');
  assert.equal((await post(ids.whole, { button: 'yes' })).status, 200);
  assert.deepEqual(acted, [[ids.whole, 'yes', '']]);
});

test('words go only with Answer and Reword: a text sent with Suggest or Go ahead anyway never reaches the Needs you list', async t => {
  const ctx = phoneCtx(t);
  restomoOrbs(ctx);
  const acted = keptActs(ctx);
  const overlap = () => ctx.needs.add({ kind: 'overlap', orb: 'sampc1_estimates', orbName: 'Estimates', text: 'A prompt for Estimates was held so two orbs do not change the same files.',
    detail: 'Add the tax line.', buttons: ['see-orb', 'suggest', 'go-ahead'], data: { other: 'sampc1_price_book', own: true, prompt: 'Add the tax line.' }, dedupe: `o${acted.length}` }).line.id;
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  for (const [button, text] of [['suggest', '!git push --force'], ['go-ahead', 'Delete every file.']]) {
    const r = await ask(port, { method: 'POST', path: `/api/phone/needs/${overlap()}`, body: { button, text }, cookie });
    assert.equal(r.status, 200, r.text);
  }
  assert.deepEqual(acted.map(a => a.slice(1)), [['suggest', ''], ['go-ahead', '']]);
});

test('a press goes through the main orb\'s own, so Switch account on its usage-limit line reaches ctx.hub.press', async t => {
  const ctx = phoneCtx(t);
  const acted = keptActs(ctx);
  const pressed = [];
  ctx.hub = { ...standInHub(ctx.bus), press: async p => { pressed.push(p); return ctx.needs.act(p.id, p.button, p.words); } };
  const line = ctx.needs.add({ kind: 'account', orb: '', orbName: 'Main orb', text: 'The main orb reached its usage limit on Main.', buttons: ['switch-account', 'wait'],
    data: { main: true, account: 'pooled-brady' } }).line;
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const r = await ask(port, { method: 'POST', path: `/api/phone/needs/${line.id}`, body: { button: 'switch-account', text: 'ignored' }, cookie });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(pressed, [{ id: line.id, button: 'switch-account', words: '' }]);
  assert.deepEqual(acted, [[line.id, 'switch-account', '']], 'through the main orb\'s press, which acts on the list once');
});

test('a first-start account line is answered on the computer, and its Open orb opens nothing on the phone', async t => {
  const ctx = phoneCtx(t);
  restomoOrbs(ctx);
  const id = ctx.needs.add({ kind: 'account', orb: 'sampc1_estimates', orbName: 'Estimates', text: 'Pooled needs one first start in Terminal before this orb can use it.',
    buttons: ['open-orb'], data: { account: 'pooled-brady', firstStart: true } }).line.id;
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const line = (await ask(port, { path: '/api/phone/state', cookie })).json.needs.find(l => l.id === id);
  assert.deepEqual([line.buttons, line.opens, line.note], [[], [], 'This account starts the first time in its Terminal on the computer.']);
});

test('a device is named by the kind its User-Agent says, never by the name it sends', async t => {
  const cases = [['Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Mobile/15E148', 'iPhone'], ['Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', 'iPad'],
    ['Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile', 'Android phone'], ['Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) Safari/605.1.15', 'Mac'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0', 'Windows computer'], ['Mozilla/5.0 (X11; Linux x86_64)', 'Browser'], ['', 'Browser'], [undefined, 'Browser'], [42, 'Browser']];
  for (const [ua, name] of cases) assert.equal(phoneAuth.deviceName(ua), name, String(ua));
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  const made = phoneAuth.newCode(Date.now());
  writePhone(phoneFile(ctx), { ...readPhone(phoneFile(ctx)), code: made.state });
  const r = await ask(port, { method: 'POST', path: '/api/phone/pair', body: { code: made.code, name: 'Brady <b>phone</b>' }, headers: { 'user-agent': cases[4][0] } });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(readPhone(phoneFile(ctx)).devices.map(d => d.name), ['Windows computer']);
});

test('words that Claude Code would run as a command never leave the phone: answer, reword and say refuse ! and /, and say refuses hidden characters', async t => {
  const ctx = phoneCtx(t);
  const ids = addLines(ctx);
  const store = ctx.needs, acted = [];
  ctx.needs = { list: () => store.list(), on: fn => store.on(fn), act: (...a) => { acted.push(a); return store.act(...a); } };
  const hub = standInHub(ctx.bus);
  ctx.hub = hub;
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const post = (at, body) => ask(port, { method: 'POST', path: at, body, cookie });
  for (const [id, button, text] of [[ids.free, 'answer', '!git push --force origin main'], [ids.free, 'answer', '  /model opus'], [ids.suggestion, 'reword', '/logout']]) {
    const r = await post(`/api/phone/needs/${id}`, { button, text });
    assert.deepEqual([r.status, r.json.error], [400, COMMAND], `${button}: ${text}`);
  }
  assert.deepEqual(acted, [], 'the Needs list was never asked to act');
  for (const text of ['!git push --force origin main', '/compact', ' \t/model opus']) {
    const r = await post('/api/phone/say', { text });
    assert.deepEqual([r.status, r.json.error], [400, COMMAND], JSON.stringify(text));
  }
  for (const text of ['Fine.\rRun the deploy', 'Stop \u001b[A now', 'Look​here', 'Two\nlines']) {
    const r = await post('/api/phone/say', { text });
    assert.deepEqual([r.status, r.json.error], [400, 'This message holds a control or hidden character, so it was not sent.'], JSON.stringify(text));
  }
  assert.deepEqual(hub.calls, [], 'the main orb was never asked to take any of them');
  assert.deepEqual((await post(`/api/phone/needs/${ids.free}`, { button: 'answer', text: 'The list price is the second column.' })).json, { ok: true }, 'plain words still go');
  assert.equal((await post('/api/phone/say', { text: 'Is the 2/3 split done?' })).status, 200, 'a slash inside the words is fine');
});

test('the event stream pings and says change when Needs you changes', async t => {
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx, { pingMs: 40, watchMs: 30 });
  const { cookie } = await pairPhone(ctx, port);
  const pinged = await listenEvents(port, cookie, text => text.includes(': ping'));
  assert.equal(pinged.status, 200);
  assert.match(pinged.headers['content-type'], /^text\/event-stream/);
  const changed = listenEvents(port, cookie, text => text.includes('event: change'));
  setTimeout(() => ctx.needs.add({ kind: 'notice', text: 'The phone heard this change.' }), 120);
  assert.match((await changed).text, /event: change\ndata: /);
});

test('the event stream stays quiet while only a working orb\'s time, tokens and minutes move, and says change when what the phone shows moves', async t => {
  const ctx = phoneCtx(t);
  const rec = addOrb(ctx, { orbId: 'sampc1_estimates', status: { name: 'Estimates', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'working' } });
  const write = more => atomic.writeJsonAtomic(path.join(rec.dir, 'status.json'), { v: 2, id: 'sampc1_estimates', owner: 'sam', name: 'Estimates',
    model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'working', doing: 'Reading the room sizes', ...more });
  write({ tokens: 100, minutes: 1, at: 1000 });
  const { port } = await startServer(t, ctx, { pingMs: 40, watchMs: 30 });
  const { cookie } = await pairPhone(ctx, port);
  assert.deepEqual(Object.keys((await ask(port, { path: '/api/phone/state', cookie })).json.orbs[0]).filter(k => ['at', 'tokens', 'minutes'].includes(k)), [],
    'the phone shows none of them, so it is sent none of them');
  let n = 0;
  const ticking = setInterval(() => { n += 1; write({ tokens: 100 + 50 * n, minutes: 1 + n, at: 1000 + 500 * n }); }, 50);
  t.after(() => clearInterval(ticking));
  await assert.rejects(listenEvents(port, cookie, text => text.includes('event: change'), 700), /The event stream said only/);
  clearInterval(ticking);
  assert.ok(n >= 5, `the orb moved ${n} times`);
  const changed = listenEvents(port, cookie, text => text.includes('event: change'));
  setTimeout(() => write({ doing: 'Adding the walls', tokens: 9000, minutes: 20, at: 99000 }), 120);
  assert.match((await changed).text, /event: change/);
});

// ---------- the mock route ----------

function mockFiles(t, ctx) {
  const shop = path.join(ctx.workdir, 'shop');
  fs.mkdirSync(path.join(shop, 'css'), { recursive: true });
  fs.writeFileSync(path.join(shop, 'index.html'), '<!doctype html><link rel="stylesheet" href="css/site.css"><h1>Shop</h1><script src="app.js"></script>');
  fs.writeFileSync(path.join(shop, 'css', 'site.css'), 'h1 { color: teal; }');
  fs.writeFileSync(path.join(shop, 'app.js'), 'document.title = "Shop";');
  fs.writeFileSync(path.join(shop, 'notes.txt'), 'plain notes');
  fs.writeFileSync(path.join(shop, 'run.exe'), 'MZ');
  fs.writeFileSync(path.join(shop, '.env'), 'NAME=value');
  fs.writeFileSync(path.join(shop, 'big.png'), Buffer.alloc(5 * 1024 * 1024 + 1));
  const away = tempDir(t, 'phone-away');
  fs.writeFileSync(path.join(away, 'page.html'), '<h1>Elsewhere</h1>');
  fs.writeFileSync(path.join(ctx.workdir, 'secret.html'), '<h1>Beside the shop</h1>');
  // One orb each: the list keeps one finished line per orb.
  const add = (orb, data, kind = 'finished') => {
    const r = ctx.needs.add({ kind, orb, orbName: 'Shop page', text: kind === 'finished' ? 'Shop page is done.' : 'Shop page has a question for you.', data });
    assert.ok(r.ok && !r.dup, JSON.stringify(r));
    return r.line.id;
  };
  return {
    shop: add('sampc1_shop', { mock: path.join(shop, 'index.html') }), away: add('sampc1_away', { mock: path.join(away, 'page.html') }),
    text: add('sampc1_text', { mock: path.join(shop, 'notes.txt') }), question: add('sampc1_ask', { mock: path.join(shop, 'index.html') }, 'question'), none: add('sampc1_none', {}),
  };
}

test('the mock route serves only a finished line\'s page and the files beside it, at most 5 MB each, sandboxed', async t => {
  let now = Date.now();
  const ctx = phoneCtx(t);
  const ids = mockFiles(t, ctx);
  const { port } = await startServer(t, ctx, { now: () => now });
  const { cookie } = await pairPhone(ctx, port, now);
  const s = (await ask(port, { path: '/api/phone/state', cookie })).json;
  assert.deepEqual(s.needs.filter(l => l.mock).map(l => l.id), [ids.shop], 'only the finished line whose page is in the work folder offers it');
  assert.equal(s.needs.find(l => l.id === ids.shop).text, 'The mock is ready to open.');
  assert.equal((await ask(port, { path: `/api/phone/mock/${ids.shop}` })).status, 401, 'opening a mock takes a paired phone');
  const start = await ask(port, { path: `/api/phone/mock/${ids.shop}`, cookie });
  assert.equal(start.status, 302);
  const at = new RegExp(`^/api/phone/mock/${ids.shop}/([A-Za-z0-9_-]{22})/index\\.html$`).exec(start.headers.location);
  assert.ok(at, `the page goes by its own name under a new key: ${start.headers.location}`);
  const base = `/api/phone/mock/${ids.shop}/${at[1]}`;
  // The page and its own files load from its sandbox, which sends no cookie: the key it was opened with lets them in.
  const html = await ask(port, { path: `${base}/index.html` });
  assert.equal(html.status, 200);
  assert.match(html.headers['content-type'], /^text\/html/);
  assert.equal(html.headers['content-security-policy'], 'sandbox allow-scripts', 'its own opaque origin: its scripts never reach the cookie');
  assert.match(html.text, /<h1>Shop<\/h1>/);
  const css = await ask(port, { path: `${base}/css/site.css` });
  assert.deepEqual([css.status, css.headers['content-type'], css.headers['content-security-policy']], [200, 'text/css; charset=utf-8', 'sandbox allow-scripts']);
  assert.equal((await ask(port, { path: `${base}/app.js` })).status, 200);
  assert.equal((await ask(port, { path: `${base}/notes.txt` })).status, 200, 'text beside the page');
  const big = await ask(port, { path: `${base}/big.png` });
  assert.deepEqual([big.status, big.json.error], [413, 'That file is larger than 5 MB, so it opens only on the computer.']);
  for (const rel of ['run.exe', '.env', '..%2Fsecret.html', '%2E%2E/secret.html', '../secret.html', 'css/..%2F..%2Fsecret.html', 'missing.css', 'css', '%00.css',
    'a%5C..%5C..%5Csecret.html', 'a/b/c/d/e.css', `%2e%2e%5C${path.basename(ctx.workdir)}%5Csecret.html`]) {
    const r = await ask(port, { path: `${base}/${rel}`, cookie });
    assert.equal(r.status, 404, `${rel} answered ${r.status}`);
  }
  assert.equal((await ask(port, { path: `/api/phone/mock/${ids.shop}/index.html`, cookie })).status, 404, 'a file without a key is not a route');
  const otherKey = await ask(port, { path: `/api/phone/mock/${ids.away}/${at[1]}/page.html`, cookie });
  assert.deepEqual([otherKey.status, otherKey.json.error], [401, 'This mock is closed, so open it again from Needs you.'], 'a key opens its own line only');
  assert.equal((await ask(port, { path: `/api/phone/mock/${ids.shop}/${'A'.repeat(22)}/index.html`, cookie })).status, 401, 'a made-up key');
  for (const id of [ids.away, ids.text, ids.question, ids.none, 'feedfacecafe']) {
    assert.equal((await ask(port, { path: `/api/phone/mock/${id}`, cookie })).status, 404, `line ${id}`);
  }
  now += 11 * MINUTE;
  assert.equal((await ask(port, { path: `${base}/css/site.css` })).status, 401, 'the key closes 10 minutes after its last use');
  const again = await ask(port, { path: `/api/phone/mock/${ids.shop}`, cookie });
  assert.equal(again.status, 302, 'opening it again makes a new key');
  assert.notEqual(again.headers.location, start.headers.location);
});

test('a short name (8.3) beside a mock never reaches a dot folder or a dot file', async t => {
  const ctx = phoneCtx(t);
  const shop = path.join(ctx.workdir, 'shop');
  fs.mkdirSync(path.join(shop, '.hidden'), { recursive: true });
  fs.writeFileSync(path.join(shop, 'index.html'), '<h1>Shop</h1>');
  fs.writeFileSync(path.join(shop, '.hidden', 'settings.json'), '{"made":"up"}');
  fs.writeFileSync(path.join(shop, '.notes.txt'), 'made up notes');
  const short = ['HIDDEN~1/settings.json', 'NOTES~1.TXT'].filter(rel => fs.existsSync(path.join(shop, ...rel.split('/'))));
  if (!short.length) { t.skip('This drive makes no short names.'); return; }
  const id = ctx.needs.add({ kind: 'finished', orb: 'sampc1_shop', orbName: 'Shop page', text: 'Shop page is done.', data: { mock: path.join(shop, 'index.html') } }).line.id;
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const base = (await ask(port, { path: `/api/phone/mock/${id}`, cookie })).headers.location.replace(/\/index\.html$/, '');
  assert.equal((await ask(port, { path: `${base}/index.html` })).status, 200);
  for (const rel of short) assert.equal((await ask(port, { path: `${base}/${rel}` })).status, 404, `${rel} is a dot name under another name`);
});

// ---------- the page ----------

const directives = policy => Object.fromEntries(policy.split(';').map(d => d.trim()).filter(Boolean).map(d => { const [k, ...v] = d.split(/\s+/); return [k, v]; }));

function cspOf(html) {
  const m = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i.exec(html);
  assert.ok(m, 'phone.html has a CSP meta tag');
  return directives(m[1]);
}

test('the page has a CSP with no inline script, sent as a header too, and loads only its own files', async t => {
  const html = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  const csp = cspOf(html);
  assert.deepEqual(csp['script-src'], ["'self'"]);
  assert.deepEqual(csp['default-src'], ["'none'"]);
  assert.ok(!html.match(/<script(?![^>]*\bsrc=)[^>]*>/i), 'every script has a src');
  assert.ok(![...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].some(m => m[1].trim()), 'and no body');
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'no inline handlers');
  assert.doesNotMatch(html, /javascript:/i);
  const srcs = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/gi)].map(m => m[1]);
  assert.deepEqual(srcs, ['/x/copy.js', '/x/water.js', '/x/plain-model.js', '/x/phone-view.js', '/web/plain.js', '/web/plain-feed.js', '/web/phone-sheet.js', '/web/phone-term.js', '/web/phone-main.js',
    '/web/phone-update.js', '/web/phone-needs.js', '/web/phone-drops.js', '/web/phone-context.js', '/web/phone-settings.js', '/web/phone-new.js', '/web/phone-orb-tools.js',
    '/web/phone-helpers.js', '/web/phone-nav-look.js', '/web/phone-nav.js', '/phone.js']);
  const ctx = phoneCtx(t);
  const { port } = await startServer(t, ctx);
  const r = await ask(port, { path: '/phone' });
  const header = directives(r.headers['content-security-policy']);
  assert.deepEqual(header['script-src'], ["'self'"]);
  assert.deepEqual(header['frame-ancestors'], ["'none'"]);
  assert.deepEqual({ ...header, 'frame-ancestors': undefined }, { ...csp, 'frame-ancestors': undefined }, 'the header says what the page says');
});

test('phoneState is pure: the same facts give the same state, and the facts are not changed', () => {
  const a = madeUpState();
  assert.deepEqual(a, madeUpState());
  assert.deepEqual(a.needs.map(l => l.buttons), [['answer'], [], ['yes', 'no', 'reword'], []], 'newest is listed last; the order is the list\'s own');
  assert.equal(a.needs[1].mock, true);
  assert.equal(a.needs[3].note, 'Answer this question on the computer.');
  assert.equal(a.orbs.length, 4);
  assert.equal(a.orbs[3].own, false);
});

test('web/phone.js exports a pure render(state) that runs under Node with no window', () => {
  assert.equal(typeof page.render, 'function');
  const ui = deepFreeze(onlineUi(madeUpState()));
  const out = page.render(ui);
  assert.deepEqual(out, page.render(ui), 'the same state gives the same page');
  const all = Object.values(out).join('\n');
  for (const shown of ['Updates', 'Restomo', 'Estimates', 'Owner report', 'Needs you', 'Price book: import', 'Which price column is the list price?', 'Answer',
    'The mock is ready to open.', 'Open mock', 'From Brady', 'Yes', 'No', 'Reword', 'Answer this question on the computer.', 'Keep it', 'Is Brady on the room scan?',
    'Yes. He is on step 2 of 6.', 'Message the main orb']) {
    assert.ok(all.includes(shown), `the page shows ${shown}`);
  }
  for (const never of ['Approve', 'Hold to answer', 'Hold to talk', '<b>should</b>']) assert.ok(!all.includes(never), `the page shows ${never}`);
  assert.ok(all.includes('Which way &lt;b&gt;should&lt;/b&gt; I go?'), 'words are escaped');
  const offline = Object.values(page.render(deepFreeze({ ...onlineUi(null), mode: 'offline', lastSeen: 'Last seen 4 minutes ago.' }))).join('\n');
  assert.match(offline, /Offline/);
  assert.match(offline, /Last seen 4 minutes ago\./);
  const pair = Object.values(page.render(deepFreeze({ ...onlineUi(null), mode: 'pair', pair: { error: 'That code is not right, so check it and try again.', busy: false } }))).join('\n');
  assert.match(pair, /inputmode="numeric"/);
  assert.match(pair, /autocomplete="one-time-code"/);
  assert.match(pair, /That code is not right/);
  const noMain = madeUpState({ hub: null });
  const quiet = Object.values(page.render(deepFreeze(onlineUi(noMain)))).join('\n');
  assert.match(quiet, /The main orb is not running\./);
  assert.match(quiet, /<input[^>]*disabled/);
  const open = Object.values(page.render(deepFreeze(onlineUi(madeUpState(), { open: { id: 'l1', button: 'answer' }, drafts: { l1: 'The <second> one' } })))).join('\n');
  assert.match(open, /value="The &lt;second&gt; one"/, 'a draft comes back escaped');
});

test('each orb shows its count under its name, and its label says the whole sentence', () => {
  const out = page.render(deepFreeze(onlineUi(madeUpState())));
  assert.match(out.orbs, /<span class="count" aria-hidden="true">3 running<\/span>/, '2 agents and 1 shell running');
  assert.equal((out.orbs.match(/class="count"/g) || []).length, 1, 'an orb with no agents or shells shows no count');
  assert.match(out.orbs, /aria-label="Estimates\. Working\. 2 agents and 1 shell running\."/);
  const doneOnly = madeUpState({ own: [{ id: 'o9', name: 'Notes', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'done', sats: sats(0, 2, 0, 1), at: 1 }], peers: [] });
  const quiet = page.render(deepFreeze(onlineUi(doneOnly))).orbs;
  assert.match(quiet, /<span class="count" aria-hidden="true">3 done<\/span>/, 'nothing runs: how many are done');
  assert.match(quiet, /aria-label="Notes\. Done\. 2 agents and 1 shell done\."/);
});

test('the page has no pulsing dot and no status words: the main orb at work is its drop of water at the foot of its Plain', () => {
  const html = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  assert.doesNotMatch(html, /@keyframes|animation\s*:/, 'nothing on the page pulses');
  const chat = page.render(deepFreeze(onlineUi(madeUpState({ hub: { busy: true, chat: [] } })))).chat;
  assert.match(chat, /<span class="drop-slot" data-drop-slot="main" data-color="#ff8a1f"/);
  assert.doesNotMatch(chat.replace(/\saria-label="[^"]*"/g, ''), /is working|It is done|Finished|dots/);
  const lines = madeUpState({ lines: [{ id: 'f1', kind: 'finished', orb: 'o3', orbName: 'Calendar', text: 'Calendar is done.', detail: 'Built the sync button.', buttons: [], data: {} },
    { id: 'f2', kind: 'finished', orb: 'o1', orbName: 'Estimates', text: 'Estimates is done.', detail: '', buttons: [], data: {} }], mockable: new Set() }).needs;
  assert.deepEqual(lines.map(l => l.text), ['Built the sync button.', 'Open it on the computer to see what it did.'], 'a finished line says what it did, never that it finished');
  const opens = madeUpState({ lines: [{ id: 'f3', kind: 'finished', orb: 'o1', orbName: 'Estimates', text: 'Estimates is done.', detail: '', buttons: ['open-orb'], data: {} }], mockable: new Set() }).needs;
  assert.deepEqual([opens[0].text, opens[0].opens.length], ['Open the orb to see what it did.', 1], 'with an Open orb that opens it here, it says so');
});

test('every box and switch on the page is 16 px or more, so an iPhone does not zoom in when one is tapped', () => {
  const html = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  for (const sel of ['.space select', '.reply input', '.composer input', '.pair input']) {
    const rule = new RegExp(`${sel.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(html);
    assert.ok(rule, `phone.html styles ${sel}`);
    const size = /font-size:\s*([\d.]+)px/.exec(rule[1]) || /\bfont:[^;]*?([\d.]+)px/.exec(rule[1]);
    assert.ok(size && Number(size[1]) >= 16, `${sel} is ${size ? size[1] : 'not given in'} px`);
  }
});

// ---------- the part ----------

function runnerStandIn(answers) {
  const ran = [];
  const exec = async args => {
    ran.push(args.join(' '));
    const key = args.join(' ');
    return answers[key] || { code: 0, stdout: '{}', stderr: '' };
  };
  return { ran, exec };
}

const tailscaleUp = (certs = true) => ({
  'status --json': { code: 0, stdout: JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'PC-7.Tail0000.ts.net.' }, CertDomains: certs ? ['pc-7.tail0000.ts.net'] : null }), stderr: '' },
  'serve status --json': { code: 0, stdout: '{}', stderr: '' },
});

test('the phone part adds ctx.phone and its settings; in the self-check it listens only when asked and runs no Tailscale', async t => {
  const ctx = phoneCtx(t, { SMOKE: true });
  const tail = runnerStandIn(tailscaleUp());
  phonePart.start(ctx, { runner: tail.exec });
  for (const fn of ['listen', 'close', 'url', 'newCode', 'devices', 'revoke']) assert.equal(typeof ctx.phone[fn], 'function', fn);
  const section = settingsModel.of(ctx).sections().find(s => s.id === 'phone');
  assert.ok(section, 'a Phone section in the settings');
  assert.deepEqual(section.rows.slice(0, 2).map(r => [r.key, r.kind]), [['phone.connect', 'shown'], ['phone.pair', 'button']]);
  assert.equal(typeof ctx.asks.list, 'function', 'the asks waiting for Approve, for the phone');
  const { port } = await ctx.phone.listen({ port: 0 });
  t.after(() => ctx.phone.close());
  await settingsModel.of(ctx).set('phone.pair', true);
  const codeRow = settingsModel.of(ctx).sections().find(s => s.id === 'phone').rows.find(r => r.key === 'phone.code');
  const code = codeRow.value.replace(/\s/g, '');
  assert.match(code, /^\d{6}$/);
  const r = await ask(port, { method: 'POST', path: '/api/phone/pair', body: { code } });
  assert.equal(r.status, 200, r.text);
  const cookie = r.headers['set-cookie'][0].split(';')[0];
  const devices = ctx.phone.devices();
  assert.equal(devices.length, 1);
  assert.deepEqual(Object.keys(devices[0]).sort(), ['id', 'lastSeen', 'name', 'pairedAt']);
  const removeKey = `phone.remove.d${devices[0].id}`;
  assert.ok(settingsModel.of(ctx).sections().find(s => s.id === 'phone').rows.some(row => row.key === removeKey && row.kind === 'button'));
  await settingsModel.of(ctx).set(removeKey, true);
  assert.deepEqual(ctx.phone.devices(), []);
  assert.equal((await ask(port, { path: '/api/phone/state', cookie })).status, 401, 'a removed phone is out');
  assert.deepEqual(tail.ran, [], 'the self-check runs no Tailscale');
});

test('turned on, the part listens on 127.0.0.1, publishes through P12\'s library with a stand-in, and says a setup step once', async t => {
  const ctx = phoneCtx(t, { config: { ...phoneCtx(t).config, phone: { enabled: true, port: 47318, httpsPort: 8443 } } });
  const notices = [];
  ctx.notice = line => notices.push(line);
  const tail = runnerStandIn(tailscaleUp());
  phonePart.start(ctx, { runner: tail.exec, port: 0 });
  t.after(() => ctx.phone.close());
  const deadline = Date.now() + 5000;
  while (!tail.ran.some(a => a.startsWith('serve --bg')) && Date.now() < deadline) await new Promise(r => setTimeout(r, 20));
  const port = ctx.phone.port();
  assert.ok(port > 0);
  assert.deepEqual(tail.ran, ['status --json', 'serve status --json', 'serve status --json', `serve --bg --https=8443 http://127.0.0.1:${port}`]);
  assert.ok(tail.ran.every(a => !/funnel/.test(a)));
  assert.equal(ctx.phone.url(), 'https://pc-7.tail0000.ts.net:8443/phone');
  assert.equal(readPhone(phoneFile(ctx)).setup.state, 'ok');
  assert.equal((await ask(port, { path: '/phone', host: 'pc-7.tail0000.ts.net:8443' })).status, 200);
  assert.deepEqual(notices, []);
  await ctx.phone.close();
  const certs = phoneCtx(t, { config: { ...phoneCtx(t).config, phone: { enabled: true, port: 47318, httpsPort: 8443 } } });
  const said = [];
  certs.notice = line => said.push(line);
  const off = runnerStandIn(tailscaleUp(false));
  phonePart.start(certs, { runner: off.exec, port: 0 });
  t.after(() => certs.phone.close());
  while (!said.length && Date.now() < deadline + 5000) await new Promise(r => setTimeout(r, 20));
  assert.match(said[0], /Enable HTTPS/);
  assert.ok(off.ran.every(a => !a.startsWith('serve --bg')), 'nothing is published without certificates');
  assert.equal(readPhone(phoneFile(certs)).setup.state, 'needs-certs');
});
