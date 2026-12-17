'use strict';
// A paired device and the memory guard (CTX decision 12; spec: a remote may tighten a gate but never loosen it). The
// phone's state carries the computer's low memory line while new work is held, read-only; Settings > Memory lets another
// device turn the hold on but never off, and only shows the keep line, the longest wait and what is free; no phone route
// lets held work run (Let them run now is the computer's home only), and the phone's Start again leaves a held orb held.
const test = require('node:test');
const assert = require('node:assert/strict');
const { decide, allows, entryOf, SAY } = require('../lib/remote-policy');
const phoneServer = require('../lib/phone-server');
const remoteRoutes = require('../lib/remote-routes');
const remoteOrbs = require('../lib/remote-orbs');
const mw = require('../lib/memory-watch');
const { phoneCtx, startServer, pairPhone, ask } = require('./fixtures/phone/stand-ins');
const { withApp, TIMEOUT } = require('./fixtures/seams/boot');

const GB = 1024;
const LOW = Object.freeze({ freeMb: 3.1 * GB, totalMb: 31.7 * GB, keepFreeMb: 4 * GB, holding: true, waiting: 2, letRunUntil: 0 });

test('a paired phone\'s state carries the memory line while new work is held, and no line otherwise', async t => {
  const ctx = phoneCtx(t);
  let now = LOW;
  ctx.memory = { now: () => now };
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const low = (await ask(port, { path: '/api/phone/state', cookie })).json;
  const line = mw.homeLine(LOW);
  assert.deepEqual(low.memory, { say: line.say, waiting: line.waiting });
  assert.equal(JSON.stringify(low.memory).includes(line.button), false, 'no Let them run now reaches the phone');
  now = { ...LOW, holding: false };
  const fine = (await ask(port, { path: '/api/phone/state', cookie })).json;
  assert.equal(Object.prototype.hasOwnProperty.call(fine, 'memory'), false);
});

test('Settings > Memory on another device: the hold may go on but never off, the rest is read-only', () => {
  const rows = mw.memoryRows({ config: {}, settings: { hold: true, keepFreeMb: 4 * GB, maxWaitMs: 600000 }, defaultKeepMb: 4 * GB, freeMb: GB, totalMb: 8 * GB });
  rows.forEach(r => assert.ok(entryOf(r.key), `${r.key} is not decided for paired devices`));
  const hold = decide(rows.find(r => r.key === 'memory.hold'));
  assert.equal(hold.remote, 'yes');
  assert.equal(hold.why, SAY.memoryHold);
  assert.equal(allows(hold, true), true);
  assert.equal(allows(hold, false), false, 'a phone turned the memory hold off');
  for (const key of ['memory.keepFreeGb', 'memory.maxWaitMin', 'memory.freeNow']) assert.equal(decide(rows.find(r => r.key === key)).remote, 'read', key);
  assert.match(SAY.memoryHold, /never off\. Loosen it at the computer\.$/);
});

test('no route of the phone or the remote lets held work run', () => {
  const routes = [...Object.keys(phoneServer.ROUTES), ...remoteRoutes.ROUTES.map(r => `${r.method} ${r.path}`)];
  assert.ok(routes.length > 10, 'the routes were not found');
  assert.deepEqual(routes.filter(r => /let|run|override|memory/i.test(r)), []);
});

test('the phone\'s Start again leaves an orb held for memory held, and starts nothing', TIMEOUT, async t => {
  await withApp(t, {}, async app => {
    const { ctx, pty } = app;
    ctx.memory = { admitOrb: () => ({ ok: false, say: mw.heldSay({ freeMb: 2 * GB, keepFreeMb: 4 * GB }) }), now: () => LOW, ruleText: () => '' };
    const rec = ctx.openOrb('sonnet', { quiet: true });
    ctx.startTerm(rec, 80, 24, { mayHold: true });
    ctx.typeWhenReady(rec, 'Fix the login page.', { enter: true });
    const got = await remoteOrbs.startAgain(ctx, rec.orbId);
    assert.equal(got.status, 409);
    assert.equal(pty.spawned.length, 0, 'a paired device started a held orb');
    assert.ok(rec.held);
    assert.deepEqual(rec.queued, [{ words: 'Fix the login page.', enter: true }]);
  });
});
