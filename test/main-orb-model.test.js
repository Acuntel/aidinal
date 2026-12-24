'use strict';
// The main orb's model chip behind hub.js (MS, 2026-12-16): hub.models and hub.switchModel on the fake terminal. A
// Claude model its account has goes in as /model through its typing path (a paste, then Enter); Claude Code's "Set
// model to" confirms it, the page hears the model event and hub.state carries it, and its next start runs on it. An
// account without the model moves to one that has it and starts again in the same conversation. Nothing starts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { SESSION, T0, startMain, hubDoor, paste } = require('./fixtures/main-orb/stand-ins');
const { SESSION: STARTED } = require('./fixtures/main-term/files');

function readyMain(t, over = {}) {
  const m = startMain(t, over);
  m.cc.ready();
  m.cc.lines({ t: Date.now(), e: 'session', source: 'startup', tp: m.cc.tr.tp, session: SESSION });
  m.cc.beat();
  return m;
}
const modelEvents = m => m.rec.sent.filter(s => s[0] === 'hub' && s[1] === 'model').map(s => s[2]);

test('hub.models answers the main orb\'s model and the Claude models it may run; a local one says why not', async t => {
  const m = readyMain(t);
  const menu = await hubDoor(m.S, 'hub.models');
  assert.deepEqual([menu.current, menu.pending], ['fable', '']);
  assert.equal(menu.items.find(i => i.id === 'opus').on, true);
  assert.deepEqual([menu.items.find(i => i.id === 'gemma4').on, menu.items.find(i => i.id === 'gemma4').say], [false, 'The main orb runs only Claude models.']);
  assert.deepEqual((await hubDoor(m.S, 'hub.state')).model, { id: 'fable', short: 'Fable', pending: '', pendingShort: '' });
});

test('a pick types /model into its Claude Code as a paste then Enter, "Set model to" confirms it, and its next start runs on it', async t => {
  const m = readyMain(t);
  const r = await hubDoor(m.S, 'hub.switchModel', { model: 'opus' });
  assert.deepEqual(r, { ok: true, did: 'typed', say: 'Switching to Opus in the same chat.' });
  m.cc.enter();
  assert.equal(m.cc.text(), `${paste('/model claude-opus-5-6')}\r`);
  assert.equal(m.hub.chat().length, 0, 'its own words never join the chat');
  m.cc.term().data('\x1b[2m  Set model to claude-opus-5-6\x1b[0m\r\n> ');
  assert.deepEqual((await hubDoor(m.S, 'hub.state')).model, { id: 'opus', short: 'Opus', pending: '', pendingShort: '' });
  assert.equal(modelEvents(m).at(-1).say, 'Now on Opus, in the same chat.');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(m.cc.dir, 'model.json'), 'utf8')), { v: 1, id: 'opus' });
  m.S.bus.emit('quit');
  const again = startMain(t, { dir: m.dir });
  const args = again.cc.term().args;
  assert.equal(args[args.indexOf('--model') + 1], 'claude-opus-5-6', 'a Covort restart starts it on Opus');
});

test('while it works the switch is held, and goes in once the turn ends', async t => {
  const m = readyMain(t);
  m.cc.lines({ t: Date.now(), e: 'prompt', task: 'First job.' }, { t: Date.now() + 1, e: 'pre', id: 'b1', tool: 'Bash', say: 'Run the tests' });
  m.cc.beat();
  assert.deepEqual(await hubDoor(m.S, 'hub.switchModel', { model: 'sonnet' }), { ok: true, did: 'held', say: 'Switches to Sonnet when this turn ends.' });
  m.cc.enter();
  assert.equal(m.cc.text(), '', 'nothing goes in while it works');
  m.cc.lines({ t: Date.now(), e: 'stop' });
  m.cc.beat();
  m.cc.tick(600);
  m.cc.enter();
  assert.equal(m.cc.text(), `${paste('/model claude-sonnet-5-5')}\r`);
});

test('words typed into its Terminal tab and not sent hold the switch, as hub.term.write hands the keys on', async t => {
  const m = readyMain(t);
  assert.deepEqual(await hubDoor(m.S, 'hub.term.write', { data: 'also fix the tests' }), { ok: true });
  assert.deepEqual(await hubDoor(m.S, 'hub.switchModel', { model: 'opus' }), { ok: true, did: 'held', say: 'Switches to Opus once the words in its prompt are sent or cleared.' });
  const state = (await hubDoor(m.S, 'hub.state')).model;
  assert.deepEqual([state.pending, state.held], ['opus', 'prompt']);
  m.cc.enter();
  assert.equal(m.cc.text(), 'also fix the tests', '/model never joins the half-typed line');
});

test('an account without the model moves to one that has it and starts again in the same conversation on it', async t => {
  const m = readyMain(t);
  fs.writeFileSync(path.join(m.dir, 'usage.json'), JSON.stringify({ v: 1, accounts: { 'pat-main': { at: T0, windows: [{ key: 'seven_day_opus', used: 1, resetsAt: T0 + 3600000 }] } } }));
  const before = m.pty.spawned.length;
  const r = await hubDoor(m.S, 'hub.switchModel', { model: 'opus' });
  assert.deepEqual(r, { ok: true, did: 'restarted', say: 'Starting again on Opus with the same chat.' });
  assert.equal(m.pty.spawned.length, before + 1);
  const args = m.cc.term().args;
  assert.equal(args[args.indexOf('--model') + 1], 'claude-opus-5-6');
  assert.deepEqual(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 2), ['--resume', STARTED], 'the conversation its start began');
  assert.equal(m.cc.term().opts.env.CLAUDE_CONFIG_DIR, path.join(m.dir, 'slots', 'pat-2'), 'on the account that has it');
  assert.equal(m.hub.account(), 'pat-2');
  assert.equal((await hubDoor(m.S, 'hub.state')).model.pending, 'opus');
  m.cc.ready();
  m.cc.tick(600);
  assert.equal((await hubDoor(m.S, 'hub.state')).model.pending, '');
});

test('hub.switchModel refuses a local model and anything it does not know, and answers only the main orb\'s window', async t => {
  const m = readyMain(t);
  assert.deepEqual(await hubDoor(m.S, 'hub.switchModel', { model: 'gemma4' }), { ok: false, error: 'The main orb runs only Claude models.' });
  assert.deepEqual(await hubDoor(m.S, 'hub.switchModel', { model: 'gpt-9' }), { ok: false, error: 'Pick one of the models in the menu.' });
  assert.deepEqual(await hubDoor(m.S, 'hub.switchModel', null), { ok: false, error: 'Pick one of the models in the menu.' });
  assert.equal((await m.S.doors.run('hub.switchModel', { model: 'opus' }, { kind: 'orb' })).error, 'The hub.switchModel door is not open to this window.');
  assert.equal(m.cc.text(), '');
});
