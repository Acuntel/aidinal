'use strict';
// The main orb (hub.js) and the phone listener (lib/phone-server.js) meet on formats.md "Main orb chat", on the bus the
// app gives parts (lib/parts.js createBus): the phone hears 'hub.chat' as soon as a message is added, and a message the
// phone posts while the main orb's turn runs waits and goes after that turn's answer. hub.js runs on P16's stand-ins, so
// nothing starts, shows or spends; the phone listener runs on port 0 with a phone paired through its route.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { createBus } = require('../lib/parts');
const phoneStep = require('../smoke/steps/60-phone');
const { startMain, until } = require('./fixtures/main-orb/stand-ins');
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

test('the phone hears hub.chat from the main orb on the app\'s bus, and a message it posts mid-turn goes after that turn', async t => {
  let release = null;
  const { S, hub } = startMain(t, { ctx: { bus: createBus() } }, (c, n) => {
    if (n === 1) { release = () => { c.answer('First done.'); c.finish(0); }; return; }
    c.answer(`Answer ${n}.`); c.finish(0);
  });
  S.hub = hub;
  const { port } = await startServer(t, S, { watchMs: WATCH_MS });
  const { cookie } = await pairPhone(S, port);
  const stream = openStream(t, port, cookie);
  await stream.waitFor(text => text.includes('retry:'), OPEN_MS, 'the stream to open');
  hub.say('First job.', { from: 'person' });
  await stream.waitFor(text => text.includes('event: change'), HEARD_MS, 'the phone to hear the desk\'s message through hub.chat');
  await until(() => hub.state().busy && release, 'the first turn');
  const posted = await ask(port, { method: 'POST', path: '/api/phone/say', cookie, body: { text: 'From the phone.' } });
  assert.equal(posted.status, 200, posted.text);
  assert.deepEqual([posted.json.ok, posted.json.queued], [true, true], 'the turn runs, so the phone\'s message waits');
  release();
  await until(() => !hub.state().busy && hub.chat().length === 4, 'the phone\'s message to go and be answered');
  assert.deepEqual(hub.chat().map(m => [m.who, m.text, m.queued]), [['person', 'First job.', false], ['main', 'First done.', false],
    ['phone', 'From the phone.', false], ['main', 'Answer 2.', false]], 'the message went after the turn\'s own answer');
  const state = await ask(port, { path: '/api/phone/state', cookie });
  assert.equal(state.status, 200, state.text);
  assert.deepEqual(state.json.chat.map(m => [m.who, m.phone, m.text]), [['you', false, 'First job.'], ['main', false, 'First done.'],
    ['you', true, 'From the phone.'], ['main', false, 'Answer 2.']]);
  assert.deepEqual([state.json.busy, state.json.queued, state.json.main.running], [false, 0, true]);
});

// The self-check's 60-phone step runs before 90-hub shows the main orb, and the main orb takes turns only once shown.
test('the self-check\'s strict chat step shows the main orb first, then its message waits for the turn that runs', async t => {
  let hub = null;
  const run = startMain(t, { shown: false, ctx: { bus: createBus() } }, (c, n) => {
    if (n > 1) { c.answer(`Answer ${n}.`); c.finish(0); return; }
    // The step's own turn ends only once the phone's message waits behind it.
    const wait = setInterval(() => {
      if (!hub.chat(200).some(m => m.who === 'phone' && m.queued)) return;
      clearInterval(wait);
      c.answer('The turn is done.');
      c.finish(0);
    }, 10);
    t.after(() => clearInterval(wait));
  });
  hub = run.hub;
  run.S.hub = hub;
  assert.equal(hub.window(), null, 'the main orb is not shown yet, as in the self-check before 90-hub');
  const { port } = await startServer(t, run.S, { watchMs: WATCH_MS });
  const { cookie } = await pairPhone(run.S, port);
  const notes = [];
  const h = { note: s => notes.push(s), assert: (ok, sentence) => assert.ok(ok, sentence), until: (cond, o = {}) => until(cond, o.what || 'the step') };
  await phoneStep.strictChat(h, phoneStep.asker(port), cookie, hub);
  assert.ok(hub.window(), 'the step showed the main orb');
  assert.deepEqual(notes, ["A message posted from the phone while the main orb was busy waited and arrived after the turn's answer."]);
  assert.deepEqual(hub.chat().map(m => m.who), ['person', 'main', 'phone', 'main']);
});
