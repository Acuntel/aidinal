'use strict';
// The main orb driving the screen (computer use, as every orb has it). From its turn's first computer tool call its
// page shows a bar with Stop; Stop halts what it does on the screen (computer use's stop for the main orb's key, which
// also ends its Approve) and ends the turn, and the chat says so. Its Approve lines show their whole message from the
// shared ask, and the page's Approve wakes a moment after a line first shows or the window comes to the front. hub.js
// runs on the main orb's stand-ins, so nothing starts, shows or spends.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { startMain, until, hubDoor } = require('./fixtures/main-orb/stand-ins');

const DRIVE = { type: 'assistant', message: { content: [{ type: 'text', text: 'I will click it.' }, { type: 'tool_use', id: 't1', name: 'mcp__computer__click', input: { x: 1, y: 1 } }] } };
const READ = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'x' } }] } };

async function waitState(S, pred, what) {
  for (let i = 0; i < 600; i += 1) { if (pred(await hubDoor(S, 'hub.state'))) return; await new Promise(r => setTimeout(r, 5)); }
  throw new Error(`Waited for ${what}.`);
}

function stopRecorder() {
  const stops = [];
  return { stops, computer: { stop: key => stops.push(key), pending: () => 0, port: () => 0 } };
}

test('a turn that drives the screen shows the bar, and Stop halts computer use and ends the turn', async t => {
  const { stops, computer } = stopRecorder();
  let child = null;
  const { S, hub } = startMain(t, { ctx: { computer } }, c => { child = c; c.line(DRIVE); });
  hub.say('Send Pat the drying report from Outlook.', { from: 'person' });
  await waitState(S, s => s.driving === true, 'the main orb to drive the screen');
  assert.equal((await hubDoor(S, 'hub.state')).busy, true);
  const r = await hubDoor(S, 'hub.stop');
  assert.deepEqual([r.ok, r.said], [true, 'Stopping the main orb.']);
  assert.deepEqual(stops, ['hub'], 'computer use stops the main orb\'s action and its Approve');
  assert.equal(child.killed, true, 'the turn ends');
  await waitState(S, s => !s.busy, 'the turn to end');
  const state = await hubDoor(S, 'hub.state');
  assert.equal(state.driving, false);
  assert.equal(state.chat[state.chat.length - 1].text, 'You pressed Stop, so I stopped. Nothing more happens on the screen until you ask me again.');
});

test('a turn that never calls a computer tool does not show the bar, and Stop with nothing running says so', async t => {
  const { computer } = stopRecorder();
  const { S, hub } = startMain(t, { ctx: { computer } }, c => { c.line(READ); c.answer('Done.'); c.finish(0); });
  assert.deepEqual(await hubDoor(S, 'hub.stop'), { ok: false, why: 'The main orb is not working on anything, so there was nothing to stop.' });
  hub.say('What is open?', { from: 'person' });
  await until(() => hub.chat().length === 2, 'the answer');
  assert.equal((await hubDoor(S, 'hub.state')).driving, false);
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

// ---------- the page ----------
const PAGE = fs.readFileSync(path.join(__dirname, '..', 'hub.html'), 'utf8');
function pageFunction(name) {
  const start = PAGE.indexOf(`\nfunction ${name}(`);
  assert.ok(start >= 0, `hub.html has function ${name}`);
  let depth = 0;
  for (let i = PAGE.indexOf('{', start); i < PAGE.length; i++) {
    if (PAGE[i] === '{') depth += 1;
    else if (PAGE[i] === '}' && (depth -= 1) === 0) return PAGE.slice(start + 1, i + 1);
  }
  throw new Error(`function ${name} in hub.html never closes`);
}

test('the page\'s Approve sleeps 700 ms after its line first shows and after the window comes to the front, and only Approve', () => {
  const wake = /^const WAKE_MS = (\d+);$/m.exec(PAGE);
  assert.ok(wake, 'hub.html names its wake');
  assert.equal(Number(wake[1]), 700, 'as the phone and the guard\'s window');
  const sandbox = {};
  vm.runInNewContext(`${wake[0]}\n${pageFunction('approveAsleep')}\nthis.approveAsleep = approveAsleep;`, sandbox);
  const line = { id: 'l1', kind: 'approval' };
  const seen = new Map([['l1', 10000]]);
  assert.equal(sandbox.approveAsleep(line, 10300, seen, 0), true, 'just shown');
  assert.equal(sandbox.approveAsleep(line, 10800, seen, 0), false, 'awake after 700 ms');
  assert.equal(sandbox.approveAsleep(line, 20100, seen, 20000), true, 'the window just came to the front');
  assert.equal(sandbox.approveAsleep({ id: 'q', kind: 'question' }, 10300, new Map([['q', 10000]]), 0), false, 'only an Approve line');
  assert.match(PAGE, /asleep && b\.id === 'approve' \? ' disabled' : ''/, 'only its Approve button sleeps');
  assert.match(PAGE, /window\.addEventListener\('focus'/, 'coming to the front puts it to sleep again');
});

test('the page shows the driving bar from the state, and its Stop calls hub.stop', () => {
  assert.match(PAGE, /<div class="live" id="live" role="status" hidden>[^]*?<button class="stop" id="stop" type="button"/);
  assert.match(PAGE, /function renderLive\(\) \{ \$\('#live'\)\.hidden = !H\.driving; \}/);
  assert.match(PAGE, /call\('hub\.stop'\)/);
});
