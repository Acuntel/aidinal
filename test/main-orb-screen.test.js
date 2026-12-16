'use strict';
// The main orb driving the screen (computer use, as every orb has it). From a computer tool's start (its hook's pre
// line) until 2.5 s after its end or the turn's stop, its page shows a bar with Stop; Stop halts what it does on the
// screen (computer use's stop for the main orb's key, which also ends its Approve) with one Esc into its Claude Code.
// Its Approve lines show their whole message from the shared ask. hub.js runs on the main orb's stand-ins, with the
// fake terminal and the test's own clock, so nothing starts, shows or spends.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startMain, hubDoor } = require('./fixtures/main-orb/stand-ins');

function stopRecorder() {
  const stops = [];
  return { stops, computer: { stop: key => stops.push(key), pending: () => 0, port: () => 0 } };
}

test('a turn that drives the screen shows the bar until 2.5 s after the tool ends, and Stop halts computer use with one Esc', async t => {
  const { stops, computer } = stopRecorder();
  const { S, hub, cc } = startMain(t, { ctx: { computer } });
  cc.ready();
  hub.say('Send Pat the drying report from Outlook.', { from: 'person' });
  cc.enter();
  const at = Date.now();
  cc.lines({ t: at, e: 'prompt', task: 'Send Pat the drying report from Outlook.' }, { t: at + 1, e: 'pre', id: 'c1', tool: 'mcp__computer__click', say: 'Clicking' });
  cc.beat();
  assert.deepEqual([(await hubDoor(S, 'hub.state')).driving, hub.state().busy], [true, true]);
  cc.lines({ t: Date.now(), e: 'post', id: 'c1', tool: 'mcp__computer__click', ok: true });
  cc.beat();
  assert.equal((await hubDoor(S, 'hub.state')).driving, true, 'it lingers after the tool ends');
  cc.tick(2500);
  assert.equal((await hubDoor(S, 'hub.state')).driving, false);
  const r = await hubDoor(S, 'hub.stop');
  assert.deepEqual([r.ok, r.said], [true, 'Stopping the main orb.']);
  assert.deepEqual(stops, ['hub'], 'computer use stops the main orb\'s action and its Approve');
  assert.equal(cc.term().written.filter(w => w === '\x1b').length, 1, 'exactly one Esc');
});

test('a turn that never calls a computer tool does not show the bar, and Stop with nothing running says so', async t => {
  const { stops, computer } = stopRecorder();
  const { S, cc } = startMain(t, { ctx: { computer } });
  cc.ready();
  assert.deepEqual(await hubDoor(S, 'hub.stop'), { ok: false, why: 'The main orb is not working on anything, so there was nothing to stop.' });
  cc.lines({ t: Date.now(), e: 'prompt', task: 'What is open?' }, { t: Date.now() + 1, e: 'pre', id: 'r1', tool: 'Read' });
  cc.beat();
  assert.equal((await hubDoor(S, 'hub.state')).driving, false);
  assert.deepEqual(stops, ['hub'], 'Stop tells computer use every time, as a sub orb\'s Stop does, so nothing it does on the screen goes on');
});

test('an Approve line on the main orb shows the whole message its shared ask holds', async t => {
  const box = `It wants to press "Send" in Outlook.\nTo: pat@example.com\nMessage: ${'All dry now. '.repeat(40)}The end.\nButton: Send`;
  const asks = { list: () => [{ id: '0123456789abcdef', box }] };
  const { S } = startMain(t, { ctx: { asks } });
  const added = S.needs.add({ kind: 'approval', orb: '', orbName: 'Main orb', text: 'It wants to press "Send" in Outlook, which may send something to a person.',
    detail: 'To: pat@example.com\nNothing happens until you press Approve.', buttons: ['approve', 'deny'], data: { computer: { ask: '0123456789abcdef' } }, dedupe: 'approval|computer|x' });
  assert.equal(added.ok, true, added.why);
  const [line] = (await hubDoor(S, 'hub.state')).needs;
  assert.equal(line.whole, true);
  assert.ok(line.more.endsWith('The end.\nButton: Send\nNothing happens until you press Approve.'), line.more);
});

// The page's own checks (its Approve wake and its driving bar, read from hub.html) are in test/hub-screen-page.test.js.
