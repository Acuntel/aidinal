'use strict';
// lib/asks.js: the asks waiting for Approve, as files in <data>/guard-asks that the guard (and any part of Covort)
// writes, the phone reads, and an answer file decides. Every folder is a temp folder; every name is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const asks = require('../lib/asks');

const NOW = 1765400000000;
const LIVE_PID = 4242;
const alive = pid => pid === LIVE_PID;
const DOT = String.fromCharCode(0xb7);
// Secret-looking words are made at run time, so this file holds none for the repo's secret scan.
const MADE_UP_KEY = ['s', 'k-ant-', 'api03-', 'Q7'.repeat(24)].join('');
const REAL_LOOKING_EMAIL = ['pat.lee', 'company.test'].join('@');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-asks-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, asks.ASK_DIR);
}

function sendAsk(over = {}) {
  return {
    v: 1, id: 'a1b2c3d4e5f60718', pid: LIVE_PID, at: NOW - 1000, why: 'send', tool: 'Bash', orb: 'pc1_orb_estimates',
    header: `Estimates: owner email ${DOT} Fable`, color: '#4f8fd6', title: 'Fable wants to send an email',
    reason: 'This looks like sending a message to a person.', approve: 'Approve and send',
    box: `Send-MailMessage -To ${REAL_LOOKING_EMAIL} -Subject 'Weekly report' -Body 'Four jobs closed.'`, lines: '1 line', cut: false, phone: true,
    ...over,
  };
}

function writeAsk(dir, ask) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${ask.id}.json`), JSON.stringify(ask));
}

test('a waiting ask is listed whole, oldest first', t => {
  const dir = tempDir(t);
  writeAsk(dir, sendAsk({ id: '00000000000000b2', at: NOW - 500 }));
  writeAsk(dir, sendAsk({ id: '00000000000000a1', at: NOW - 900 }));
  const got = asks.listAsks(dir, { now: NOW, alive });
  assert.deepEqual(got.map(a => a.id), ['00000000000000a1', '00000000000000b2']);
  assert.equal(got[0].box, sendAsk().box);
  assert.ok(Object.isFrozen(got[0]));
});

test('a missing folder is an empty list, and files that are not asks are left out', t => {
  const dir = tempDir(t);
  assert.deepEqual(asks.listAsks(dir, { now: NOW, alive }), []);
  writeAsk(dir, sendAsk());
  fs.writeFileSync(path.join(dir, 'ffffffffffffffff.json'), '{not json');
  fs.writeFileSync(path.join(dir, 'eeeeeeeeeeeeeeee.json'), JSON.stringify(sendAsk({ id: 'dddddddddddddddd' })));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  fs.writeFileSync(path.join(dir, 'cccccccccccccccc.json'), JSON.stringify(sendAsk({ id: 'cccccccccccccccc', box: 'x'.repeat(70 * 1024) })));
  writeAsk(dir, sendAsk({ id: '1111111111111111', why: 'launch' }));
  writeAsk(dir, sendAsk({ id: '2222222222222222', title: 'Fable wants\u0007 to send' }));
  writeAsk(dir, sendAsk({ id: '3333333333333333', color: 'red' }));
  assert.deepEqual(asks.listAsks(dir, { now: NOW, alive }).map(a => a.id), ['a1b2c3d4e5f60718']);
});

test('an ask whose guard ended, or that is older than any Approve window lasts, is not waiting', t => {
  const dir = tempDir(t);
  writeAsk(dir, sendAsk({ id: '1111111111111111', pid: 9999 }));
  writeAsk(dir, sendAsk({ id: '2222222222222222', at: NOW - asks.ASK_MAX_AGE_MS - 1 }));
  writeAsk(dir, sendAsk({ id: '3333333333333333', at: NOW + 5 * 60 * 1000 }));
  assert.deepEqual(asks.listAsks(dir, { now: NOW, alive }), []);
});

test('an answered ask is no longer listed, and its answer is read back', t => {
  const dir = tempDir(t);
  writeAsk(dir, sendAsk());
  const r = asks.answerAsk(dir, 'a1b2c3d4e5f60718', 'approve', { now: NOW, alive, by: 'phone' });
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(asks.listAsks(dir, { now: NOW, alive }), []);
  assert.equal(asks.answerOf(dir, 'a1b2c3d4e5f60718'), 'approve');
  const file = JSON.parse(fs.readFileSync(path.join(dir, 'a1b2c3d4e5f60718.answer.json'), 'utf8'));
  assert.deepEqual(file, { v: 1, id: 'a1b2c3d4e5f60718', answer: 'approve', by: 'phone', at: NOW });
});

test('an answer is refused for an unknown, ended, answered or badly named ask, and for anything but approve or deny', t => {
  const dir = tempDir(t);
  writeAsk(dir, sendAsk());
  writeAsk(dir, sendAsk({ id: '1111111111111111', pid: 9999 }));
  const answer = (id, a) => asks.answerAsk(dir, id, a, { now: NOW, alive, by: 'phone' });
  assert.deepEqual(answer('a1b2c3d4e5f60718', 'yes'), { ok: false, why: 'An ask is answered with Approve or Deny.' });
  assert.deepEqual(answer('../../config', 'approve'), { ok: false, why: 'That ask is no longer waiting.' });
  assert.deepEqual(answer('9999999999999999', 'approve'), { ok: false, why: 'That ask is no longer waiting.' });
  assert.deepEqual(answer('1111111111111111', 'approve'), { ok: false, why: 'That ask is no longer waiting.' });
  assert.deepEqual(answer('a1b2c3d4e5f60718', 'deny'), { ok: true });
  assert.deepEqual(answer('a1b2c3d4e5f60718', 'approve'), { ok: false, why: 'That ask was already answered.' });
  assert.equal(asks.answerOf(dir, 'a1b2c3d4e5f60718'), 'deny');
  assert.equal(fs.existsSync(path.join(dir, '1111111111111111.answer.json')), false);
});

test('an answer file that is not an answer counts as none', t => {
  const dir = tempDir(t);
  writeAsk(dir, sendAsk());
  const file = path.join(dir, 'a1b2c3d4e5f60718.answer.json');
  for (const text of ['{', JSON.stringify({ v: 1, id: 'a1b2c3d4e5f60718', answer: 'maybe' }), JSON.stringify({ v: 1, id: '0000000000000000', answer: 'approve' })]) {
    fs.writeFileSync(file, text);
    assert.equal(asks.answerOf(dir, 'a1b2c3d4e5f60718'), '', text);
  }
  assert.equal(asks.answerOf(dir, 'not an id'), '');
});

test('raise writes a checked ask for a part of Covort, and withdraw takes it and its answer away', t => {
  const dir = tempDir(t);
  const { id, ...rest } = sendAsk();
  const r = asks.raiseAsk(dir, rest, { now: NOW, pid: LIVE_PID, newId: () => 'feedfacefeedface' });
  assert.deepEqual(r, { ok: true, id: 'feedfacefeedface' });
  assert.deepEqual(asks.listAsks(dir, { now: NOW, alive }).map(a => [a.id, a.pid, a.at]), [['feedfacefeedface', LIVE_PID, NOW]]);
  assert.equal(asks.raiseAsk(dir, { ...rest, why: 'launch' }, { now: NOW, pid: LIVE_PID }).ok, false);
  asks.answerAsk(dir, 'feedfacefeedface', 'deny', { now: NOW, alive, by: 'computer' });
  asks.withdraw(dir, 'feedfacefeedface');
  assert.deepEqual(fs.readdirSync(dir), []);
  asks.withdraw(dir, 'feedfacefeedface');
  asks.withdraw(dir, '../x');
});

test('sweep removes only asks that stopped waiting, and answers left without their ask', t => {
  const dir = tempDir(t);
  writeAsk(dir, sendAsk());
  writeAsk(dir, sendAsk({ id: '1111111111111111', pid: 9999 }));
  fs.writeFileSync(path.join(dir, '2222222222222222.answer.json'), JSON.stringify({ v: 1, id: '2222222222222222', answer: 'approve', by: 'phone', at: NOW }));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'kept');
  asks.sweep(dir, { now: NOW, alive });
  assert.deepEqual(fs.readdirSync(dir).sort(), ['a1b2c3d4e5f60718.json', 'notes.txt']);
});

test('the recipient is read from a tool call\'s fields or a command\'s -To and --to', () => {
  assert.equal(asks.recipientOf('mcp__gmail__send_message\nto: ["pat@example.com","lee@example.com"]\nsubject: Hi\nbody: Hello.'), 'pat@example.com, lee@example.com');
  assert.equal(asks.recipientOf('mcp__slack__post_message\nchannel_id: C0123\ntext: Done.'), 'C0123');
  assert.equal(asks.recipientOf("Send-MailMessage -To 'pat@example.com' -Subject 'x'"), 'pat@example.com');
  assert.equal(asks.recipientOf('mailer --to=lee@example.com --body "hi"'), 'lee@example.com');
  assert.equal(asks.recipientOf('stripe charges create --amount 2000'), '');
  assert.equal(asks.recipientOf(''), '');
});

test('the To line never hides a recipient the text names: every -To, -Cc and -Bcc, and fields and flags together', () => {
  assert.equal(asks.recipientOf("Send-MailMessage -To 'pat@example.com' -Bcc 'lee@example.com' -Subject 'x'"), 'pat@example.com, lee@example.com');
  assert.equal(asks.recipientOf("Send-MailMessage -Cc lee@example.com -To pat@example.com"), 'lee@example.com, pat@example.com');
  // A made-up -To earlier in the text, as in a comment, cannot stand in for the one the command really uses.
  assert.equal(asks.recipientOf("# -To boss@example.com\nSend-MailMessage -To 'pat@example.com' -Subject 'x'"), 'boss@example.com, pat@example.com');
  assert.equal(asks.recipientOf('mailer --to=lee@example.com --to pat@example.com --cc=kim@example.com'), 'lee@example.com, pat@example.com, kim@example.com');
  // A field line made inside a value adds to the line; it never takes the real field's place.
  assert.equal(asks.recipientOf('mcp__gmail__send_message\nto: ["pat@example.com"]\nbody: Hi\nto: boss@example.com'), 'pat@example.com, boss@example.com');
  assert.equal(asks.recipientOf('mcp__gmail__send_message\nto: ["pat@example.com"]\nbody: use mailer --to lee@example.com'), 'pat@example.com, lee@example.com');
  assert.equal(asks.recipientOf("Send-MailMessage -To pat@example.com -To 'pat@example.com'"), 'pat@example.com', 'each one once');
});

test('the phone sees a send or a spend whole with Approve, and everything else with the reason it waits for the computer', () => {
  const send = asks.phoneView(asks.validAsk(sendAsk()));
  assert.deepEqual([send.can, send.note, send.title, send.said, send.to, send.text, send.approve, send.lines],
    [true, '', 'Estimates: owner email', 'Fable wants to send an email', REAL_LOOKING_EMAIL, sendAsk().box, 'Approve and send', '1 line']);
  const spend = asks.phoneView(asks.validAsk(sendAsk({ why: 'spend', approve: 'Approve and spend' })));
  assert.equal(spend.can, true);
  const guarded = asks.phoneView(asks.validAsk(sendAsk({ why: 'protected' })));
  assert.deepEqual([guarded.can, guarded.note], [false, "A change to Covort's own files is approved only on the computer."]);
  const long = asks.phoneView(asks.validAsk(sendAsk({ cut: true })));
  assert.deepEqual([long.can, long.note], [false, 'This one is too long to show here, so approve it on the computer.']);
  const keyed = asks.phoneView(asks.validAsk(sendAsk({ box: `curl -H "x-api-key: ${MADE_UP_KEY}" https://api.example.com/send` })));
  assert.deepEqual([keyed.can, keyed.text, keyed.note], [false, '', 'This one holds a key or a password, so it shows only on the computer.']);
  const hidden = asks.phoneView(asks.validAsk(sendAsk({ box: `send ${String.fromCharCode(0x202e)} to pat` })));
  assert.deepEqual([hidden.can, hidden.text], [false, '']);
  const offPhone = asks.phoneView(asks.validAsk(sendAsk({ phone: false })));
  assert.equal(offPhone.can, false);
});

test('a process is alive while this computer runs it, and a number that is not a process id is not', () => {
  assert.equal(asks.isAlive(process.pid), true);
  for (const pid of [0, -1, 1.5, 'x', null, 2 ** 31]) assert.equal(asks.isAlive(pid), false, String(pid));
});

test('createAsks needs the full path of its folder, and lists what is waiting there', t => {
  assert.throws(() => asks.createAsks({ dir: 'guard-asks' }), /full path/);
  assert.throws(() => asks.createAsks(null), /full path/);
  const dir = tempDir(t);
  writeAsk(dir, sendAsk({ pid: process.pid, at: Date.now() }));
  const store = asks.createAsks({ dir });
  assert.deepEqual(store.list().map(a => a.id), ['a1b2c3d4e5f60718'], 'the default clock and process check');
  store.sweep();
  assert.deepEqual(fs.readdirSync(dir), ['a1b2c3d4e5f60718.json']);
});

test('heldIds names every ask with a file still in the folder: waiting, or answered and not yet taken', t => {
  const dir = tempDir(t);
  writeAsk(dir, sendAsk({ pid: process.pid, at: Date.now() }));
  fs.writeFileSync(path.join(dir, 'fedcba9876543210.answer.json'), '{}');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  assert.deepEqual([...asks.heldIds(dir)].sort(), ['a1b2c3d4e5f60718', 'fedcba9876543210']);
  assert.deepEqual([...asks.heldIds(path.join(dir, 'none'))], [], 'a folder that is not there holds none');
  assert.deepEqual([...asks.createAsks({ dir }).held()].sort(), ['a1b2c3d4e5f60718', 'fedcba9876543210']);
});

test('createAsks: raise waits for an answer from the phone or the computer, and gives up after the time an Approve window lasts', async t => {
  const dir = tempDir(t);
  let now = NOW;
  const timers = [];
  const store = asks.createAsks({ dir, now: () => now, alive: () => true, pid: LIVE_PID, newId: (() => { let n = 0; return () => `00000000000000${String(n++).padStart(2, '0')}`; })(),
    setInterval: fn => { timers.push(fn); return timers.length; }, clearInterval: id => { timers[id - 1] = null; } });
  const tick = () => timers.filter(Boolean).forEach(fn => fn());
  const { ...base } = sendAsk();
  delete base.id;
  const first = store.raise(base);
  assert.equal(first.id, '0000000000000000');
  assert.deepEqual(store.list().map(a => a.id), ['0000000000000000']);
  assert.deepEqual(store.answer(first.id, 'approve', 'phone'), { ok: true });
  tick();
  assert.equal(await first.decided, 'approve');
  assert.deepEqual(fs.readdirSync(dir), [], 'a decided ask is withdrawn with its answer');
  const second = store.raise(base);
  now += asks.ASK_MAX_AGE_MS + 1;
  tick();
  assert.equal(await second.decided, 'timeout');
  const refused = store.raise({ ...base, why: 'launch' });
  assert.equal(await refused.decided, 'deny');
  assert.match(refused.why, /kind of ask/);
});

test('createAsks: an ask taken away with no answer stops waiting at once and says it was withdrawn', async t => {
  const dir = tempDir(t);
  const timers = [];
  const store = asks.createAsks({ dir, now: () => NOW, alive: () => true, pid: LIVE_PID,
    setInterval: fn => { timers.push(fn); return timers.length; }, clearInterval: id => { timers[id - 1] = null; } });
  const tick = () => timers.filter(Boolean).forEach(fn => fn());
  const { ...base } = sendAsk();
  delete base.id;
  const raised = store.raise(base);
  tick();
  assert.equal(timers.filter(Boolean).length, 1, 'still waiting while the ask is there');
  store.withdraw(raised.id);
  tick();
  assert.equal(await raised.decided, 'withdrawn');
  assert.equal(timers.filter(Boolean).length, 0, 'its wait is over, so nothing looks again');
});

test('the phone sees which of your orbs asks, so the ask can be drawn in that orb\'s own colour', () => {
  assert.equal(asks.phoneView(asks.validAsk(sendAsk())).orb, 'pc1_orb_estimates');
  assert.equal(asks.phoneView(asks.validAsk(sendAsk({ orb: '' }))).orb, '');
});
