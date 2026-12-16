'use strict';
// The main orb's account and usage limit in hub.js (lib/main-limit.js wired in), on the stand-ins of
// test/fixtures/main-orb with the fake terminal and the test's own clock. A StopFailure with err limit marks the account
// it ran on out, and either moves it at once or offers the next account in Needs you (Switch account or Wait); a switch
// starts its Claude Code again on the new account in the same conversation and types "Continue where you left off."
// once ready. A stop clears the line. Nothing is held: messages still go in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { isFullSentence } = require('../lib/copy');
const { CONFIG, startMain, settled, hubDoor, disk, paste, tempDir } = require('./fixtures/main-orb/stand-ins');

const SESSION = '00000000-0000-4000-8000-0000000000a1';
const WAIT_ONLY = () => ({ action: 'wait', model: 'fable', account: null });

function readyMain(t, over = {}) {
  const m = startMain(t, over);
  m.cc.ready();
  return m;
}
// Claude Code stops a turn on a usage limit (its StopFailure hook line).
function limit(m) {
  m.cc.lines({ t: Date.now(), e: 'prompt', task: 'Plan the week.' }, { t: Date.now() + 1, e: 'stopfail', err: 'limit' });
  m.cc.beat();
}
const mainSaid = m => m.hub.chat().filter(x => x.who === 'main').map(x => x.text);

test('a usage limit marks the account out and offers the next one in Needs you, and messages still go in', async t => {
  const m = readyMain(t);
  limit(m);
  const line = m.S.needs.list().find(l => l.kind === 'account');
  assert.deepEqual(m.rec.marks, [['pat-main', 'fable']], 'Main is marked out for the main orb\'s model');
  assert.deepEqual(line.buttons, ['switch-account', 'wait']);
  assert.deepEqual([line.data.main, line.data.account, line.orbName, line.dedupe], [true, 'pat-2', 'Main orb', 'account|main|limit']);
  assert.ok(isFullSentence(line.text) && line.text.length <= 140, line.text);
  assert.match(mainSaid(m).pop(), /^The Main account ran out of Fable\. Press Switch account in Needs you/);
  assert.equal(m.hub.state().paused, true);
  assert.equal(m.hub.say('And after that?', { from: 'phone' }).queued, false, 'nothing is held');
  m.cc.enter();
  assert.match(m.cc.text(), /And after that\?/);
  limit(m);
  assert.equal(m.S.needs.list().filter(l => l.kind === 'account').length, 1, 'one line, deduped');
});

test('Switch account moves the main orb: its Claude Code starts again on the new account, resumes, and is asked to go on', async t => {
  const m = readyMain(t);
  m.cc.ready({ id: SESSION });
  limit(m);
  const line = m.S.needs.list().find(l => l.kind === 'account');
  assert.deepEqual(await hubDoor(m.S, 'hub.act', { id: line.id, button: 'switch-account' }), { ok: true, did: '' });
  assert.equal(m.hub.account(), 'pat-2');
  assert.equal(disk(m.dir).account, 'pat-2');
  assert.equal(m.pty.spawned.length, 2, 'started again');
  const { args, opts } = m.pty.last();
  assert.equal(opts.env.CLAUDE_CONFIG_DIR, path.join(m.dir, 'slots', 'pat-2'));
  assert.deepEqual(args.slice(-2), ['--resume', SESSION], 'in the same conversation');
  assert.equal(m.pty.spawned[0].killed, true);
  assert.equal(m.cc.text(), '', 'nothing before it is ready');
  m.cc.ready({ id: SESSION, source: 'resume' });
  m.cc.enter();
  assert.equal(m.cc.text(), `${paste('Continue where you left off.')}\r`);
  assert.equal(mainSaid(m).pop(), 'I moved to Second.');
  assert.equal(m.hub.chat().some(x => x.text === 'Continue where you left off.'), false, 'Covort\'s own words never join the chat');
  m.cc.lines({ t: Date.now(), e: 'prompt', task: 'Continue where you left off.' }, { t: Date.now() + 1, e: 'stop' });
  m.cc.beat();
  m.cc.beat();
  await settled();
  assert.equal(m.S.needs.list().filter(l => l.kind === 'account').length, 0, 'a stop clears the line');
  assert.equal(m.hub.state().paused, false);
  const you = m.hub.feed().items.filter(i => i.k === 'you').pop();
  assert.deepEqual([you.who, you.text], ['', ''], 'the Plain feed shows Covort\'s own line as no one\'s');
});

test('with switching by itself on, a usage limit moves the main orb at once and says so', t => {
  const m = readyMain(t, { next: () => ({ action: 'switch', model: 'fable', account: { id: 'pat-2', label: 'Second' } }) });
  limit(m);
  assert.equal(m.hub.account(), 'pat-2');
  assert.equal(m.pty.spawned.length, 2);
  assert.equal(mainSaid(m).pop(), 'The Main account ran out of Fable, so I moved to Second with the same model.');
  assert.equal(m.S.needs.list().filter(l => l.kind === 'account').length, 0);
  m.cc.ready();
  m.cc.enter();
  assert.equal(m.cc.text(), `${paste('Continue where you left off.')}\r`);
});

test('a switch whose new start is refused says why, the Terminal tab can show it, and the messages wait in hub.json', async t => {
  const m = readyMain(t, { next: () => ({ action: 'switch', model: 'fable', account: { id: 'pat-2', label: 'Second' } }) });
  m.hub.say('One.', { from: 'person' });
  m.S.gate = { ok: () => false, refusal: () => 'The start check found a problem, so no orb starts.', results: () => [], recheck: () => false };
  limit(m);
  assert.equal(m.pty.spawned.length, 1, 'nothing new started');
  assert.ok(m.rec.notices.includes('The start check found a problem, so no orb starts.'), 'the person is told');
  assert.ok(m.S.problems.includes('The start check found a problem, so no orb starts.'));
  assert.equal((await hubDoor(m.S, 'hub.state')).term.refused, 'The start check found a problem, so no orb starts.');
  m.S.bus.emit('quit');
  assert.deepEqual(disk(m.dir).queue.map(q => q.text), ['One.'], 'the message goes in at the next start');
});

test('with no account left the line offers only Wait, and Wait sends nothing', async t => {
  const m = readyMain(t, { next: WAIT_ONLY });
  limit(m);
  const line = m.S.needs.list().find(l => l.kind === 'account');
  assert.deepEqual(line.buttons, ['wait']);
  assert.match(line.text, /^No other account has Fable left for the main orb/);
  assert.match(mainSaid(m).pop(), /^No other account has Fable left, so I wait/);
  assert.deepEqual(await hubDoor(m.S, 'hub.act', { id: line.id, button: 'wait' }), { ok: true, did: '' });
  assert.equal(m.pty.spawned.length, 1);
  assert.equal(m.cc.text(), '');
});

// The accounts part as the main orb meets it: Pat's own Main and Second, and Brady's pooled account, which is on only
// in the Restomo space. envFor gives a slot's folder only where the account may be used.
function pooledAccounts(dir, getS, seen) {
  const list = [{ id: 'pat-main', label: 'Main', provider: 'claude', slot: '', owner: 'pat' }, { id: 'pat-2', label: 'Second', provider: 'claude', slot: 'account-2', owner: 'pat' },
    { id: 'brady-1', label: 'Brady Max', provider: 'claude', slot: 'account-3', owner: 'brady', pooled: true }];
  const pooledHere = () => getS().config.space === 'restomo';
  return {
    list: () => list.map(a => ({ ...a })),
    menu: () => [{ id: 'pat-main', on: true }, { id: 'pat-2', on: true }, { id: 'brady-1', on: pooledHere() }],
    envFor: id => (id === 'brady-1' && pooledHere() ? { CLAUDE_CONFIG_DIR: path.join(dir, 'slots', 'account-3') } : {}),
    markOut: (id, model) => seen.marks.push([id, model]),
    next: o => { seen.asked.push(o); return { action: 'wait', model: o.model, account: null }; },
  };
}

test('the main orb starts on its kept account only while that account may be used in the space shown, else on Main', async t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'hub.json'), JSON.stringify({ v: 2, term: true, account: 'brady-1', chat: [], queue: [] }));
  const seen = { marks: [], asked: [] };
  let S = null;
  const m = startMain(t, { dir, shown: false, ctx: { accounts: pooledAccounts(dir, () => S, seen), config: { ...CONFIG, space: 'restomo' } } });
  S = m.S;
  assert.match(m.hub.brief(), /- The main orb runs on the Brady Max account\./, 'in Restomo the pooled account is used');
  assert.equal(m.hub.state().usage.account, 'brady-1');
  await hubDoor(S, 'hub.space', { space: 'personal' });
  assert.match(m.hub.brief(), /- The main orb runs on the Main account\./, 'in the personal space it is not');
  m.hub.show();
  assert.ok(!String(m.pty.last().opts.env.CLAUDE_CONFIG_DIR || '').includes('slots'), 'it started on Main');
  m.cc.ready();
  limit(m);
  assert.deepEqual(seen.marks, [['pat-main', 'fable']], 'Main ran out, so Main is marked out, never the pooled account');
  assert.equal(seen.asked[0].current, 'pat-main');
});

test('a start whose slot could not be given runs on Main, and a limit then marks Main out', t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'hub.json'), JSON.stringify({ v: 2, term: true, account: 'pat-2', chat: [], queue: [] }));
  const seen = { marks: [], asked: [] };
  let S = null;
  const accounts = { ...pooledAccounts(dir, () => S, seen), envFor: () => ({}) };
  const m = startMain(t, { dir, ctx: { accounts } });
  S = m.S;
  m.cc.ready();
  limit(m);
  assert.deepEqual([seen.marks, seen.asked[0].current], [[['pat-main', 'fable']], 'pat-main']);
});

test('the usage the status line reports is the main orb\'s, in its state and its brief', t => {
  const m = readyMain(t);
  fs.writeFileSync(path.join(m.cc.dir, 'meter.json'), JSON.stringify({ v: 1, at: Date.now(), model: 'Fable', tokens: { in: 900, out: 100 }, limits: { seven_day: { used_percentage: 44, resets_at: 1767003600 } } }));
  m.cc.beat();
  assert.deepEqual(m.hub.state().usage.windows.map(w => [w.key, w.used]), [['seven_day', 0.44]]);
  assert.equal(m.hub.state().usage.account, 'pat-main');
  assert.match(m.hub.brief(), /## Usage\n- The main orb runs on the Main account\.\n- /);
});
