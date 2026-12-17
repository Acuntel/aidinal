'use strict';
// The home while memory is low (CTX decision 12): lib/home.js gives a memory line only while new work is held, with the
// sentence, the waiting count and Let them run now; parts/85-home.js reads it from ctx.memory, tells an open home to read
// again when the bus hears 'memory', and its home.letRun door (the home's own window only) calls ctx.memory.letRun.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeCtx } = require('../test-support/fake-ctx');
const part = require('../parts/85-home');
const home = require('../lib/home');
const mw = require('../lib/memory-watch');

const GB = 1024;
const PICKER = Object.freeze({ kind: 'picker' });
const turn = () => new Promise(resolve => setImmediate(resolve));
const LOW = Object.freeze({ freeMb: 3.1 * GB, totalMb: 31.7 * GB, keepFreeMb: 4 * GB, holding: true, waiting: 3, letRunUntil: 0 });

test('lib/home.js: no memory line unless one is given, and a given one is kept whole and plain', () => {
  assert.equal(home.homeState({}).memory, null);
  const line = mw.homeLine(LOW);
  assert.deepEqual(home.homeState({ memory: line }).memory, line);
  assert.equal(home.memoryCard({ say: 'x'.repeat(400), waiting: '', button: 'Let them run now' }).say.length, 240);
  assert.equal(home.memoryCard({ say: '', waiting: '1 waiting.', button: 'Let them run now' }), null, 'no sentence, no line');
  assert.equal(home.memoryCard('low'), null);
  assert.deepEqual(home.memoryCard({ say: 'Memory is low.', waiting: 7, button: null }), { say: 'Memory is low.', waiting: '', button: 'Let them run now' });
});

function setup(memory) {
  const sent = [];
  const ctx = fakeCtx({ hub: { look: () => [], state: () => ({}) }, needs: { list: () => [] }, memory,
    send: (target, name, payload) => { sent.push([target, name, payload]); return 1; } });
  part.start(ctx);
  return { ctx, sent };
}

test('home.state carries the memory line while memory is low, and none otherwise or with no memory part', async () => {
  const low = setup({ now: () => LOW, letRun: () => ({ ok: true }) });
  assert.deepEqual((await low.ctx.doors.run('home.state', undefined, PICKER)).memory, mw.homeLine(LOW));
  const fine = setup({ now: () => ({ ...LOW, holding: false }) });
  assert.equal((await fine.ctx.doors.run('home.state', undefined, PICKER)).memory, null);
  const none = setup(undefined);
  assert.equal((await none.ctx.doors.run('home.state', undefined, PICKER)).memory, null);
  const broken = setup({ now: () => { throw new Error('no reading'); } });
  assert.equal((await broken.ctx.doors.run('home.state', undefined, PICKER)).memory, null);
});

test('the bus hearing memory tells an open home to read its state again', async () => {
  const { ctx, sent } = setup({ now: () => LOW });
  ctx.bus.emit('memory', LOW);
  await turn();
  assert.deepEqual(sent, [['picker', 'home.changed', {}]]);
});

test('Let them run now: the home\'s door calls ctx.memory.letRun, and only the home may open it', async () => {
  let ran = 0;
  const { ctx } = setup({ now: () => LOW, letRun: () => { ran += 1; return { ok: true }; } });
  assert.deepEqual(await ctx.doors.run('home.letRun', {}, PICKER), { ok: true });
  assert.equal(ran, 1);
  for (const kind of ['orb', 'hub', 'settings']) assert.match((await ctx.doors.run('home.letRun', {}, { kind })).error, /not open to this window/);
  const none = setup(undefined);
  assert.deepEqual(await none.ctx.doors.run('home.letRun', {}, PICKER), { error: 'The memory guard is not running, so there is nothing to let run.' });
  const broken = setup({ letRun: () => { throw new Error('the file is locked'); } });
  assert.deepEqual(await broken.ctx.doors.run('home.letRun', {}, PICKER), { error: 'Covort could not let the waiting work run (the file is locked).' });
  const refused = setup({ letRun: () => ({ error: 'Covort could not let the waiting work run (busy).' }) });
  assert.deepEqual(await refused.ctx.doors.run('home.letRun', {}, PICKER), { error: 'Covort could not let the waiting work run (busy).' });
});
