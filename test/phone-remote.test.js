'use strict';
// The phone as a remote: the asks waiting for Approve on the phone, with Approve and Deny, and a message typed into one
// of your own orbs as its prompt. Every request goes through the real listener on port 0, with a phone paired through
// its route; every folder is a temp folder and every name is made up. Nothing is typed into a real terminal.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const asks = require('../lib/asks');
const remote = require('../lib/phone-remote');
const phoneServer = require('../lib/phone-server');
const { phoneCtx, addOrb, addTeammates, standInHub, ask, startServer, pairPhone, listenEvents, sats } = require('./fixtures/phone/stand-ins');

const SHELL = 'Words that start with ! run as a shell command, so type them in the Terminal.';
const SEND_BOX = "Send-MailMessage -To 'pat@example.com' -Subject 'Weekly report' -Body 'Four jobs closed this week.'";

function askFields(over = {}) {
  return {
    why: 'send', tool: 'PowerShell', orb: 'pc1_orb_report', header: `Owner report ${String.fromCharCode(0xb7)} Sonnet`, color: '#4f8fd6',
    title: 'Sonnet wants to send an email', reason: 'This looks like sending a message to a person.', approve: 'Approve and send',
    box: SEND_BOX, lines: '1 line', cut: false, phone: true, ...over,
  };
}

// A ctx with the asks of a temp data folder, Sam's orbs, a recorder for what is typed into them, and the main orb. The
// one waiting never looks for its answer here (no interval), so an answer stays in its file for the test to read: on a
// busy computer a 400 ms look could otherwise take it away between the phone's tap and the check.
function remoteCtx(t, { typed = 'typed' } = {}) {
  const calls = [];
  const ctx = phoneCtx(t, { typeWhenReady: (rec, words, opts) => { calls.push({ orb: rec.orbId, words, enter: opts && opts.enter === true }); return typed; } });
  ctx.asks = asks.createAsks({ dir: path.join(ctx.dataDir, asks.ASK_DIR), alive: () => true, setInterval: () => 0, clearInterval: () => {} });
  ctx.hub = standInHub(ctx.bus);
  addOrb(ctx, { orbId: 'pc1_orb_estimates', status: { name: 'Estimates: room quantities', workspace: 'restomo', state: 'working', sats: sats(0, 0, 0, 0) } });
  addOrb(ctx, { orbId: 'pc1_orb_keys', status: { name: 'Sign in', workspace: 'restomo', state: 'keys', waiting: 'keys' } });
  addOrb(ctx, { orbId: 'pc1_orb_picker', status: { name: 'Price book', workspace: 'restomo', state: 'question', waiting: 'question', question: 'Which one?', options: ['Keep it', 'Change it'] } });
  addOrb(ctx, { orbId: 'pc1_orb_asking', status: { name: 'Calendar', workspace: 'restomo', state: 'question', waiting: 'question', question: 'Which day?', options: [] } });
  addTeammates(ctx);
  return { ctx, calls };
}

async function paired(t, ctx, opts) {
  const { port } = await startServer(t, ctx, opts);
  const { cookie } = await pairPhone(ctx, port);
  const post = (at, body, extra = {}) => ask(port, { method: 'POST', path: at, body, cookie, ...extra });
  const state = async () => (await ask(port, { path: '/api/phone/state', cookie })).json;
  return { port, cookie, post, state };
}

// ---------- asks ----------

test('the asks waiting for Approve are in the state, whole, with whether the phone may approve each', async t => {
  const { ctx } = remoteCtx(t);
  const send = ctx.asks.raise(askFields());
  const guarded = ctx.asks.raise(askFields({ why: 'protected', phone: false, title: 'Sonnet wants to change a guard file', approve: 'Approve the change' }));
  const { state } = await paired(t, ctx);
  const s = await state();
  assert.deepEqual(new Map(s.asks.map(a => [a.id, a.can])), new Map([[send.id, true], [guarded.id, false]]));
  const shown = s.asks.find(a => a.id === send.id);
  assert.deepEqual([shown.title, shown.said, shown.to, shown.text, shown.approve, shown.note], ['Owner report', 'Sonnet wants to send an email', 'pat@example.com', SEND_BOX, 'Approve and send', '']);
  assert.equal(s.asks.find(a => a.id === guarded.id).note, "A change to Covort's own files is approved only on the computer.");
});

test('Approve on the phone writes the answer once, the ask leaves the state, and a second tap finds it gone', async t => {
  const { ctx } = remoteCtx(t);
  const send = ctx.asks.raise(askFields());
  const { post, state } = await paired(t, ctx);
  const r = await post(`/api/phone/asks/${send.id}`, { answer: 'approve' });
  assert.deepEqual([r.status, r.json], [200, { ok: true }]);
  assert.equal(asks.answerOf(ctx.asks.dir, send.id), 'approve');
  const file = JSON.parse(fs.readFileSync(path.join(ctx.asks.dir, `${send.id}.answer.json`), 'utf8'));
  assert.equal(file.by, 'phone');
  assert.deepEqual((await state()).asks, []);
  const again = await post(`/api/phone/asks/${send.id}`, { answer: 'deny' });
  assert.deepEqual([again.status, again.json.error], [404, 'That ask is no longer waiting.']);
});

test('the phone cannot approve what waits for the computer, but Deny always works', async t => {
  const { ctx } = remoteCtx(t);
  const guarded = ctx.asks.raise(askFields({ why: 'protected', phone: false }));
  const long = ctx.asks.raise(askFields({ cut: true }));
  const { post } = await paired(t, ctx);
  const tried = await post(`/api/phone/asks/${guarded.id}`, { answer: 'approve' });
  assert.deepEqual([tried.status, tried.json.error], [403, "A change to Covort's own files is approved only on the computer."]);
  const cut = await post(`/api/phone/asks/${long.id}`, { answer: 'approve' });
  assert.deepEqual([cut.status, cut.json.error], [403, 'This one is too long to show here, so approve it on the computer.']);
  assert.equal(asks.answerOf(ctx.asks.dir, guarded.id), '');
  const denied = await post(`/api/phone/asks/${guarded.id}`, { answer: 'deny' });
  assert.deepEqual([denied.status, asks.answerOf(ctx.asks.dir, guarded.id)], [200, 'deny']);
});

test('an ask answer needs a paired phone, the page\'s own origin, Approve or Deny, and an ask that waits', async t => {
  const { ctx } = remoteCtx(t);
  const send = ctx.asks.raise(askFields());
  const { port, post } = await paired(t, ctx);
  const at = `/api/phone/asks/${send.id}`;
  assert.equal((await ask(port, { method: 'POST', path: at, body: { answer: 'approve' } })).status, 401);
  assert.equal((await post(at, { answer: 'approve' }, { origin: 'https://evil.example.com' })).status, 403);
  assert.deepEqual([(await post(at, { answer: 'yes' })).json.error], ['An ask is answered with Approve or Deny.']);
  assert.equal((await post(at, {})).status, 400);
  assert.equal((await post('/api/phone/asks/0123456789abcdef', { answer: 'approve' })).status, 404);
  assert.equal((await post('/api/phone/asks/NOT-AN-ID', { answer: 'approve' })).status, 404);
  assert.equal(asks.answerOf(ctx.asks.dir, send.id), '', 'nothing was answered');
});

test('without the asks part the phone shows none and an answer waits for it', async t => {
  const ctx = phoneCtx(t);
  const { post, state } = await paired(t, ctx);
  assert.deepEqual((await state()).asks, []);
  const r = await post('/api/phone/asks/0123456789abcdef', { answer: 'deny' });
  assert.deepEqual([r.status, r.json.error], [503, 'The asks are not ready yet.']);
});

test('the event stream says change when an ask comes, and again when the computer answers it', { timeout: 20000 }, async t => {
  const { ctx } = remoteCtx(t);
  const { port, cookie } = await paired(t, ctx, { watchMs: 50 });
  // Each change happens once the stream is open (its retry line is there), never on a timer, so a busy computer that
  // opens the stream late cannot see the ask already in its first state and wait for a change that never comes.
  let raised = null;
  const first = listenEvents(port, cookie, text => {
    if (!raised && /retry:/.test(text)) raised = ctx.asks.raise(askFields());
    return /event: change/.test(text);
  });
  assert.match((await first).text, /event: change/);
  let withdrawn = false;
  const second = listenEvents(port, cookie, text => {
    if (!withdrawn && /retry:/.test(text)) { withdrawn = true; ctx.asks.withdraw(raised.id); }
    return /event: change/.test(text);
  });
  assert.match((await second).text, /event: change/);
});

test('a broken asks part is reported once and the phone goes on without asks', () => {
  const lines = [];
  const ctx = { asks: { list: () => { throw new Error('disk busy'); }, answer: () => ({ ok: true }) } };
  assert.deepEqual(remote.asksOf(ctx, line => lines.push(line)), []);
  assert.deepEqual(lines, ['The phone could not read the asks waiting for Approve (disk busy).']);
  assert.deepEqual(remote.asksOf({}), []);
});

// ---------- a message to an orb ----------

test('a message to one of your orbs is typed into it as one paste with Enter, as its next prompt', async t => {
  const { ctx, calls } = remoteCtx(t);
  const { post } = await paired(t, ctx);
  const r = await post('/api/phone/say', { text: 'Use the second price column.', to: 'pc1_orb_estimates' });
  assert.deepEqual([r.status, r.json], [200, { ok: true, queued: false }]);
  assert.deepEqual(calls, [{ orb: 'pc1_orb_estimates', words: `${remote.PASTE_START}Use the second price column.${remote.PASTE_END}`, enter: true }]);
  assert.equal(ctx.hub.calls.length, 0, 'the main orb was not told');
  const answer = await post('/api/phone/say', { text: 'Tuesday works.', to: 'pc1_orb_asking' });
  assert.equal(answer.status, 200, 'a question without a menu takes words');
});

test('a message waits when the orb\'s Claude Code is not ready yet, and is refused for an orb that closed', async t => {
  const queued = remoteCtx(t, { typed: 'queued' });
  const q = await paired(t, queued.ctx);
  assert.deepEqual((await q.post('/api/phone/say', { text: 'Go on.', to: 'pc1_orb_estimates' })).json, { ok: true, queued: true });
  const closed = remoteCtx(t, { typed: 'closed' });
  const c = await paired(t, closed.ctx);
  const r = await c.post('/api/phone/say', { text: 'Go on.', to: 'pc1_orb_estimates' });
  assert.deepEqual([r.status, r.json.error], [404, 'That orb is not open any more.']);
});

test('no words go to a teammate\'s orb, an unknown one, a key press or a menu, and a shell command stays in the Terminal', async t => {
  const { ctx, calls } = remoteCtx(t);
  const { post } = await paired(t, ctx);
  const refused = async (body, status, error) => {
    const r = await post('/api/phone/say', body);
    assert.deepEqual([r.status, r.json.error], [status, error], JSON.stringify(body));
  };
  await refused({ text: 'Stop that.', to: 'bradypc1_room_scan' }, 404, 'That orb is not open any more.');
  await refused({ text: '/clear', to: 'bradypc1_room_scan' }, 404, 'That orb is not open any more.');
  await refused({ text: 'Stop that.', to: 'nowhere_orb' }, 404, 'That orb is not open any more.');
  await refused({ text: 'Stop that.', to: '../../config' }, 404, 'That orb is not open any more.');
  await refused({ text: 'Yes.', to: 'pc1_orb_keys' }, 409, 'This orb is waiting for a key, so answer it in its Terminal.');
  await refused({ text: 'Keep it', to: 'pc1_orb_picker' }, 409, 'This orb is waiting for a choice in a menu, so pick it in its Terminal.');
  await refused({ text: '!rm -rf build', to: 'pc1_orb_estimates' }, 400, SHELL);
  await refused({ text: '  !ls', to: 'pc1_orb_estimates' }, 400, SHELL);
  await refused({ text: '/model', to: 'pc1_orb_picker' }, 409, 'This orb is waiting for a choice in a menu, so pick it in its Terminal.');
  await refused({ text: `two${String.fromCharCode(27)}[201~ lines`, to: 'pc1_orb_estimates' }, 400, 'This message holds a control or hidden character, so it was not sent.');
  await refused({ text: '', to: 'pc1_orb_estimates' }, 400, 'Type a message first.');
  assert.deepEqual(calls, [], 'nothing was typed');
});

test('a slash command to one of your orbs is typed into it as one paste with Enter, as if typed in its terminal (PT decision 5)', async t => {
  const { ctx, calls } = remoteCtx(t);
  const { post } = await paired(t, ctx);
  const r = await post('/api/phone/say', { text: '  /compact keep the price book notes', to: 'pc1_orb_estimates' });
  assert.deepEqual([r.status, r.json], [200, { ok: true, queued: false }]);
  assert.deepEqual(calls, [{ orb: 'pc1_orb_estimates', words: `${remote.PASTE_START}/compact keep the price book notes${remote.PASTE_END}`, enter: true }]);
  assert.equal(ctx.hub.calls.length, 0, 'the main orb was not told');
});

// ---------- the same message twice: a phone that gave up and tapped Try again ----------

const ID_ONE = '00000000-0000-4000-8000-000000000001';
const ID_TWO = '00000000-0000-4000-8000-000000000002';

test('a message sent again with the id it went with is typed once and answered as the first time, to your orb and to the main orb', async t => {
  const { ctx, calls } = remoteCtx(t);
  const { post } = await paired(t, ctx);
  const own = { text: 'Use the second price column.', to: 'pc1_orb_estimates', id: ID_ONE };
  const first = await post('/api/phone/say', own);
  const again = await post('/api/phone/say', own);
  assert.deepEqual([first.status, first.json], [200, { ok: true, queued: false }]);
  assert.deepEqual([again.status, again.json], [first.status, first.json], 'the same success, so the phone shows it went');
  assert.equal(calls.length, 1, 'typed once');
  const main = { text: '/compact', id: ID_TWO };
  const m1 = await post('/api/phone/say', main);
  const m2 = await post('/api/phone/say', main);
  assert.deepEqual([m2.status, m2.json], [m1.status, m1.json]);
  assert.equal(ctx.hub.calls.length, 1, 'the main orb took it once');
  assert.equal((await post('/api/phone/say', { ...own, id: ID_TWO })).status, 200, 'an id the main orb\'s message used is its own: another message with it to an orb is typed');
  assert.equal(calls.length, 2);
  await post('/api/phone/say', { ...own, id: '00000000-0000-4000-8000-000000000003' });
  assert.equal(calls.length, 3, 'a fresh id is a new message');
});

// Security review fix 3: an id the say route took names those words only.
test('an id sent again with other words is refused with 409 and nothing is typed; the same words still get the first answer', async t => {
  const { ctx, calls } = remoteCtx(t);
  const { post } = await paired(t, ctx);
  const own = { text: 'Use the second price column.', to: 'pc1_orb_estimates', id: ID_ONE };
  const first = await post('/api/phone/say', own);
  const other = await post('/api/phone/say', { ...own, text: 'Delete the price book.' });
  assert.deepEqual([other.status, other.json], [409, { error: phoneServer.SAY.reused }]);
  assert.equal(calls.length, 1, 'the other words were not typed');
  const again = await post('/api/phone/say', own);
  assert.deepEqual([again.status, again.json], [first.status, first.json], 'the same words: the first answer, typed once');
  assert.equal(calls.length, 1);
  await post('/api/phone/say', { text: '/compact', id: ID_TWO });
  assert.equal((await post('/api/phone/say', { text: '/model', id: ID_TWO })).status, 409, 'the main orb\'s too');
  assert.equal(ctx.hub.calls.length, 1);
  assert.equal(phoneServer.SAY.reused, 'That message id already went with other words, so these were not sent.');
});

test('a message with a bad or missing id is still typed, each time, as a new message', async t => {
  const { ctx, calls } = remoteCtx(t);
  const { post } = await paired(t, ctx);
  const bad = [undefined, '', 'short', '../../config', 'has a space in it', 'x'.repeat(65), 'tab\tinside-the-id', 42, null, { id: 'x' }];
  for (const id of bad) {
    for (let i = 0; i < 2; i += 1) {
      const r = await post('/api/phone/say', { text: 'Go on.', to: 'pc1_orb_estimates', ...(id === undefined ? {} : { id }) });
      assert.equal(r.status, 200, JSON.stringify(id));
    }
  }
  assert.equal(calls.length, bad.length * 2, 'none was taken for a repeat');
});

test('a message the computer refused leaves its id free, so Try again types it once it can go', async t => {
  const { ctx, calls } = remoteCtx(t);
  const { post } = await paired(t, ctx);
  const r = await post('/api/phone/say', { text: 'Yes.', to: 'pc1_orb_keys', id: ID_ONE });
  assert.equal(r.status, 409);
  assert.equal((await post('/api/phone/say', { text: 'Yes.', to: 'pc1_orb_estimates', id: ID_ONE })).status, 200);
  assert.equal(calls.length, 1);
});

test('the ids the say route took are kept for two minutes and at most 200 at a time', () => {
  let now = 1000;
  const seen = phoneServer.createSayMemory({ now: () => now });
  const answer = { ok: true, queued: false };
  seen.add('dev1', ID_ONE, answer, 'Go on.');
  assert.deepEqual([seen.sameWords('dev1', ID_ONE, 'Go on.'), seen.sameWords('dev1', ID_ONE, 'Stop.'), seen.sameWords('dev2', ID_ONE, 'Go on.')], [true, false, false]);
  answer.queued = true;
  assert.deepEqual(seen.get('dev1', ID_ONE), { ok: true, queued: false }, 'a copy, so nothing changes what was kept');
  assert.equal(seen.get('dev2', ID_ONE), null, 'one device\'s id is its own');
  assert.equal(seen.get('dev1', 'not a token'), null);
  seen.add('dev1', 'not a token', answer);
  assert.equal(seen.size(), 1, 'a bad id is never kept');
  now += phoneServer.SAY_IDS.keepMs;
  assert.notEqual(seen.get('dev1', ID_ONE), null, 'still kept at two minutes');
  now += 1;
  assert.equal(seen.get('dev1', ID_ONE), null, 'gone after');
  for (let i = 0; i <= phoneServer.SAY_IDS.most; i += 1) seen.add('dev1', `msg-${String(i).padStart(6, '0')}`, answer);
  assert.equal(seen.size(), phoneServer.SAY_IDS.most);
  assert.equal(seen.get('dev1', 'msg-000000'), null, 'the oldest goes first');
  assert.notEqual(seen.get('dev1', `msg-${String(phoneServer.SAY_IDS.most).padStart(6, '0')}`), null);
  assert.deepEqual(phoneServer.SAY_IDS, { keepMs: 120000, most: 200 });
});

test('a message waits for the computer while words wait unsent in the orb\'s prompt there, so they are never sent with it', async t => {
  const { ctx, calls } = remoteCtx(t);
  const asked = [];
  ctx.unsentIn = rec => { asked.push(rec.orbId); return rec.orbId === 'pc1_orb_estimates'; };
  const { post } = await paired(t, ctx);
  const r = await post('/api/phone/say', { text: 'Use the second price column.', to: 'pc1_orb_estimates' });
  assert.deepEqual([r.status, r.json.error], [409, "Words wait unsent in this orb's prompt on the computer, so send or clear them there first."]);
  assert.deepEqual(calls, [], 'nothing was typed');
  assert.deepEqual(asked, ['pc1_orb_estimates']);
  assert.equal((await post('/api/phone/say', { text: 'Tuesday works.', to: 'pc1_orb_asking' })).status, 200, 'an orb with an empty prompt still takes words');
  ctx.unsentIn = () => { throw new Error('the viewer part is not running'); };
  assert.equal((await post('/api/phone/say', { text: 'Go on.', to: 'pc1_orb_estimates' })).status, 200, 'without the count, words go as before');
});

test('a message with no orb, or to main, still goes to the main orb', async t => {
  const { ctx, calls } = remoteCtx(t);
  const { post } = await paired(t, ctx);
  assert.equal((await post('/api/phone/say', { text: 'What is Brady on?' })).status, 200);
  assert.equal((await post('/api/phone/say', { text: 'And after that?', to: 'main' })).status, 200);
  assert.deepEqual(ctx.hub.calls.map(c => c[0]), ['What is Brady on?', 'And after that?']);
  assert.deepEqual(calls, []);
});

// ---------- the page ----------

const page = require('../web/phone.js');

function pageState(over = {}) {
  const ask = asks.phoneView(asks.validAsk({ ...askFields(), v: 1, id: 'a1b2c3d4e5f60718', pid: 1, at: 1 }));
  return {
    v: 1, at: 1, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }], space: 'personal', busy: false, queued: 0,
    main: { running: true, say: '' }, chat: [], needs: [],
    orbs: [
      { id: 'pc1_orb_estimates', name: 'Estimates: room quantities', own: true, owner: 'sam', ownerName: 'Sam', model: { id: 'fable', name: 'Fable' }, state: 'working', sats: sats(0, 0, 0, 0), done: [], options: [] },
      { id: 'pc1_orb_keys', name: 'Sign in', own: true, owner: 'sam', ownerName: 'Sam', model: { id: 'fable', name: 'Fable' }, state: 'keys', waiting: 'keys', sats: sats(0, 0, 0, 0), done: [], options: [] },
      { id: 'bradypc1_room_scan', name: 'Room scan', own: false, owner: 'brady', ownerName: 'Brady', model: { id: 'opus', name: 'Opus' }, state: 'working', sats: sats(0, 0, 0, 0), done: [], options: [] },
    ],
    asks: [ask], ...over,
  };
}

test('the page leads Needs you with the ask: who wants what, To, exactly what will run, then Deny and Approve', () => {
  const html = page.render({ mode: 'online', state: pageState() }).needs;
  assert.match(html, /<span class="badge num">1<\/span>/);
  assert.match(html, /Sonnet wants to send an email\./);
  assert.match(html, /<span class="ask-key">To<\/span><span>pat@example.com<\/span>/);
  assert.ok(html.includes(`<pre class="exact" tabindex="0">${page.esc(SEND_BOX)}</pre>`), 'the exact text, escaped and whole');
  assert.match(html, /Nothing leaves this computer until you approve\./);
  assert.ok(html.indexOf('data-answer="deny"') < html.indexOf('data-answer="approve"'), 'Deny first, as on the computer');
  assert.match(html, /data-answer="approve">.*Approve and send<\/button>/);
  const asleep = page.render({ mode: 'online', state: pageState(), waking: { a1b2c3d4e5f60718: true } }).needs;
  assert.match(asleep, /data-answer="approve" disabled>/, 'a new ask\'s Approve sleeps for a moment');
  assert.doesNotMatch(asleep, /data-answer="deny" disabled>/);
  const offline = page.render({ mode: 'offline', state: pageState() }).needs;
  assert.match(offline, /data-answer="deny" disabled>/);
});

test('a computer-use ask labels its box as what it will do on the screen, never as what will run', () => {
  const screenAsk = asks.phoneView(asks.validAsk({ ...askFields({ tool: 'mcp__computer__click', box: 'It wants to press "Send" in Outlook.\nTo: pat@example.com' }), v: 1, id: '0000000000000002', pid: 1, at: 1 }));
  assert.equal(screenAsk.screen, true);
  const html = page.render({ mode: 'online', state: pageState({ asks: [screenAsk] }) }).needs;
  assert.match(html, /<p class="ask-label"><span>Exactly what it will do on the screen<\/span>/);
  assert.doesNotMatch(html, /Exactly what will run/);
  const guardHtml = page.render({ mode: 'online', state: pageState() }).needs;
  assert.match(guardHtml, /<p class="ask-label"><span>Exactly what will run<\/span>/, 'the guard\'s commands keep their label');
  assert.equal(asks.phoneView(asks.validAsk({ ...askFields(), v: 1, id: '0000000000000003', pid: 1, at: 1 })).screen, false);
});

test('an ask the phone may not approve says why and offers Deny only; markup in it is never drawn', () => {
  const guarded = asks.phoneView(asks.validAsk({ ...askFields({ why: 'protected', phone: false, box: '<img src=x onerror=alert(1)>' }), v: 1, id: '0000000000000001', pid: 1, at: 1 }));
  const html = page.render({ mode: 'online', state: pageState({ asks: [guarded] }) }).needs;
  assert.doesNotMatch(html, /data-answer="approve"/);
  assert.match(html, /data-answer="deny"/);
  assert.match(html, /approved only on the computer/);
  assert.doesNotMatch(html, /<img/);
});

test('your own orb\'s sheet has a message box; one waiting for a key says so; a teammate\'s has none', () => {
  const sheetOf = (id, owner, extra = {}) => page.render({ mode: 'online', state: pageState(), sheet: { kind: 'orb', id, owner, title: id }, ...extra }).sheet;
  const own = sheetOf('pc1_orb_estimates', 'sam');
  assert.match(own, /<form class="composer" data-act="tell" data-orb="pc1_orb_estimates">/);
  assert.match(own, /placeholder="Message Estimates"/);
  assert.match(sheetOf('pc1_orb_keys', 'sam'), /This orb is waiting for a key, so answer it in its Terminal\./);
  assert.doesNotMatch(sheetOf('pc1_orb_keys', 'sam'), /data-act="tell"/);
  assert.doesNotMatch(sheetOf('bradypc1_room_scan', 'brady'), /data-act="tell"|tell-bar/);
  const sent = sheetOf('pc1_orb_estimates', 'sam', { tell: { orb: 'pc1_orb_estimates', busy: false, error: '', said: 'Sent. It reaches the orb as its next prompt.' } });
  assert.match(sent, /role="status">Sent\. It reaches the orb as its next prompt\./);
  const refused = sheetOf('pc1_orb_estimates', 'sam', { tell: { orb: 'pc1_orb_estimates', busy: false, error: 'That orb is not open any more.', said: '' } });
  assert.match(refused, /role="alert">That orb is not open any more\./);
  const busy = sheetOf('pc1_orb_estimates', 'sam', { tell: { orb: 'pc1_orb_estimates', busy: true, error: '', said: '' } });
  assert.match(busy, /maxlength="2000" disabled>/);
});

test('without typing in this shell an orb message says so', () => {
  const dir = path.join(require('node:os').tmpdir(), 'unused');
  const ctx = { orbs: new Map([['k', { orbId: 'pc1_orb_x', dir }]]) };
  assert.deepEqual(remote.tell(ctx, 'pc1_orb_x', 'Hello.'), { status: 503, body: { error: 'Covort cannot type into orbs just now.' } });
});

// ---------- a message with files (PY decision 9): the cases words alone could not have ----------

test('an empty files list is a message of words only: typed and remembered exactly as before', async t => {
  const { ctx, calls } = remoteCtx(t);
  const { post } = await paired(t, ctx);
  const own = { text: 'Use the second price column.', to: 'pc1_orb_estimates', id: ID_ONE };
  const first = await post('/api/phone/say', { ...own, files: [] });
  assert.deepEqual([first.status, first.json], [200, { ok: true, queued: false }]);
  assert.deepEqual(calls, [{ orb: 'pc1_orb_estimates', words: `${remote.PASTE_START}Use the second price column.${remote.PASTE_END}`, enter: true }]);
  const again = await post('/api/phone/say', own);
  assert.deepEqual([again.status, again.json], [200, first.json], 'the same message with no files field is the same message');
  assert.equal(calls.length, 1);
  assert.equal((await post('/api/phone/say', { text: '', files: [] })).json.error, 'Type a message first.');
});

test('files that are not a list of ids, or ids this phone never sent, are refused and nothing is typed', async t => {
  const { ctx, calls } = remoteCtx(t);
  const { post } = await paired(t, ctx);
  const notReady = 'A file in this message is not ready, so remove it and add it again.';
  for (const files of ['AAAAAAAAAAAAAAAAAAAAAA', [1, 2], [null], { id: 'x' }]) {
    const r = await post('/api/phone/say', { text: 'Look at these.', to: 'pc1_orb_estimates', files });
    assert.deepEqual([r.status, r.json.error], [400, notReady], JSON.stringify(files));
  }
  const unknown = await post('/api/phone/say', { text: 'Look at this.', files: ['AAAAAAAAAAAAAAAAAAAAAA'] });
  assert.deepEqual([unknown.status, unknown.json.error], [409, notReady]);
  const slash = await post('/api/phone/say', { text: '/compact', to: 'pc1_orb_estimates', files: ['AAAAAAAAAAAAAAAAAAAAAA'] });
  assert.deepEqual([slash.status, slash.json.error], [400, 'A slash command cannot carry files, so send the files in a message of their own.']);
  assert.deepEqual([calls, ctx.hub.calls], [[], []]);
});
