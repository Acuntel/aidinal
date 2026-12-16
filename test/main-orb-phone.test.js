'use strict';
// The main orb (hub.js) and the phone listener (lib/phone-server.js) meet on formats.md "Main orb chat", on the bus the
// app gives parts (lib/parts.js createBus): the phone hears 'hub.chat' as soon as a message is added, and a message the
// phone posts while the main orb works goes into its Claude Code at once (queued false). hub.js runs on its stand-ins
// with the fake terminal and real time, so nothing starts, shows or spends; the phone listener runs on port 0 with a
// phone paired through its route.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { createBus } = require('../lib/parts');
const F = require('./fixtures/main-term/files');
const { startMain, until, paste } = require('./fixtures/main-orb/stand-ins');
const { startServer, pairPhone, ask } = require('./fixtures/phone/stand-ins');

const OPEN_MS = 3000;
const HEARD_MS = 1500;           // the phone's own watch looks once a minute here, so a change this soon came by the bus
const WATCH_MS = 60 * 1000;

// The phone's event stream, kept open: waitFor(pred) resolves once what it said so far matches.
function openStream(t, port, cookie) {
  let text = '', waiters = [];
  const req = http.request({ host: '127.0.0.1', port, path: '/api/phone/events', headers: { host: `127.0.0.1:${port}`, cookie }, setHost: false }, res => {
    res.setEncoding('utf8');
    res.on('data', c => { text += c; waiters = waiters.filter(w => !w()); });
  });
  req.on('error', () => { /* the stream ends when the test closes it */ });
  req.end();
  t.after(() => req.destroy());
  const waitFor = (pred, ms, what) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Waited for ${what}; the stream said only ${JSON.stringify(text)}`)), ms);
    const w = () => { if (!pred(text)) return false; clearTimeout(timer); resolve(text); return true; };
    if (!w()) waiters = [...waiters, w];
  });
  return { waitFor, said: () => text };
}

test('the phone hears hub.chat from the main orb on the app\'s bus, and a message it posts mid-turn goes into Claude Code at once', async t => {
  const { S, hub, cc } = startMain(t, { timers: false, ctx: { bus: createBus() } });
  S.hub = hub;
  const { port } = await startServer(t, S, { watchMs: WATCH_MS });
  const { cookie } = await pairPhone(S, port);
  const stream = openStream(t, port, cookie);
  await stream.waitFor(text => text.includes('retry:'), OPEN_MS, 'the stream to open');
  F.session(cc.dir, Date.now());
  await until(() => hub.state().ready, 'the main orb\'s Claude Code to be ready');
  assert.equal(hub.say('First job.', { from: 'person' }).queued, false);
  await stream.waitFor(text => text.includes('event: change'), HEARD_MS, 'the phone to hear the desk\'s message through hub.chat');
  cc.lines({ t: Date.now(), e: 'prompt', task: 'First job.' }, { t: Date.now() + 1, e: 'pre', id: 'b1', tool: 'Bash', say: 'Run the tests' });
  await until(() => hub.state().busy, 'the first turn');
  const posted = await ask(port, { method: 'POST', path: '/api/phone/say', cookie, body: { text: 'From the phone.' } });
  assert.equal(posted.status, 200, posted.text);
  assert.deepEqual([posted.json.ok, posted.json.queued], [true, false], 'the turn runs, and the phone\'s message goes in at once');
  await until(() => cc.text().endsWith(`${paste('From the phone.')}\r`), 'the phone\'s words and their Enter in the terminal');
  assert.equal(hub.state().busy, true, 'typed while the turn still ran');
  const state = await ask(port, { path: '/api/phone/state', cookie });
  assert.equal(state.status, 200, state.text);
  assert.deepEqual(state.json.chat.map(m => [m.who, m.phone, m.text, m.queued]), [['you', false, 'First job.', false], ['you', true, 'From the phone.', false]]);
  assert.deepEqual([state.json.busy, state.json.queued, state.json.main.running], [true, 0, true]);
});

test('a phone message while the main orb\'s Claude Code could not start is kept, and the phone hears why', async t => {
  const { S, hub } = startMain(t, { timers: false, pty: null, ctx: { bus: createBus() } });
  S.hub = hub;
  const { port } = await startServer(t, S, { watchMs: WATCH_MS });
  const { cookie } = await pairPhone(S, port);
  const posted = await ask(port, { method: 'POST', path: '/api/phone/say', cookie, body: { text: 'Kept for later.' } });
  assert.equal(posted.status, 200, posted.text);
  assert.deepEqual([posted.json.queued, posted.json.refused], [true, 'The main orb\'s terminal is not available here, so its Claude Code did not start.']);
});

test('before the main orb\'s Claude Code is ready, a phone message is queued and goes in once it is', async t => {
  const { S, hub, cc } = startMain(t, { timers: false, ctx: { bus: createBus() } });
  S.hub = hub;
  const { port } = await startServer(t, S, { watchMs: WATCH_MS });
  const { cookie } = await pairPhone(S, port);
  const posted = await ask(port, { method: 'POST', path: '/api/phone/say', cookie, body: { text: 'Early words.' } });
  assert.deepEqual([posted.status, posted.json.queued], [200, true]);
  assert.equal((await ask(port, { path: '/api/phone/state', cookie })).json.queued, 1);
  F.session(cc.dir, Date.now());
  await until(() => cc.text().endsWith(`${paste('Early words.')}\r`) && hub.state().queued === 0, 'the words once Claude Code is ready');
});
