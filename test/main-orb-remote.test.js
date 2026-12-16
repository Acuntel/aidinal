'use strict';
// RM3 (the remote does what the computer does, 2026-12-16): what hub.js gives ctx.hub for the remote's routes. open
// starts an orb quietly on the account a person picked, switched before its Claude Code starts, and answers its id;
// hubctl.js's open, through act, never chooses an account (check S1). stop, models, switchModel, setSpace and press are
// the hub.stop, hub.models, hub.switchModel, hub.space and hub.act doors' own functions, so press on the main orb's
// usage-limit line moves the main orb (check S10). On the stand-ins of test/fixtures/main-orb with the fake terminal;
// nothing starts a program, and every name is made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const { SESSION, startMain, hubDoor, orbRec } = require('./fixtures/main-orb/stand-ins');

const ACCOUNTS = [{ id: 'pat-main', label: 'Main', provider: 'claude', slot: '', owner: 'pat' }, { id: 'pat-2', label: 'Second', provider: 'claude', slot: 'account-2', owner: 'pat' }];
const FIRST_START = 'Second needs one first start in Terminal, so a line in Needs you opens it with you.';

/** The main orb with an accounts part whose switch answers as told, and an openOrb and startTerm that record the order. */
function withOrbs(t, answer = () => ({ did: 'set' })) {
  const order = [], opened = [];
  const accounts = {
    list: () => ACCOUNTS.map(a => ({ ...a })), envFor: () => ({}), markOut() {}, menu: () => [], next: () => ({ action: 'wait', account: null }),
    switchOrb: (rec, id) => { order.push(['switch', rec.key, id, Boolean(rec.term)]); return answer(rec, id); },
  };
  const m = startMain(t, { ctx: { accounts, models: { connected: () => ['opus', 'fable'] } } });
  m.S.openOrb = (id, opts) => { opened.push(opts); const r = orbRec(id, 9); r.term = null; m.S.orbs.set(r.key, r); return r; };
  m.S.startTerm = r => { order.push(['start', r.key]); r.term = { write() {} }; return ''; };
  return { ...m, order, opened };
}

test('ctx.hub.open starts an orb quietly, switches it to the account picked before its Claude Code starts, and answers its id', t => {
  const m = withOrbs(t);
  const r = m.hub.open({ model: 'opus', text: '  Plan the move.  ', account: 'pat-2' });
  assert.deepEqual(r, { say: 'Started Opus 9 and gave it the job.', orb: 'desk1-opus-9' });
  assert.deepEqual(m.opened, [{ quiet: true }], 'small and quiet, never taking the keyboard');
  assert.deepEqual(m.order, [['switch', 'opus#9', 'pat-2', false], ['start', 'opus#9']], 'the account first, then the start');
  assert.deepEqual(m.rec.typed.pop(), ['opus#9', 'Plan the move.', { enter: true }], 'the words wait for its session');
  m.order.length = 0;
  assert.deepEqual(m.hub.open({ model: 'opus' }), { say: 'Started Opus 9.', orb: 'desk1-opus-9' });
  assert.deepEqual(m.order, [['start', 'opus#9']], 'no account named, no switch: the computer picks');
});

test('ctx.hub.open refuses what the main orb\'s open refuses, before any orb opens', t => {
  const m = withOrbs(t);
  assert.equal(m.hub.open({ model: 'gemma4', text: 'Go.' }).error, 'Gemma Small is not connected on this computer, so it cannot start. Connected now: Opus, Fable.');
  assert.match(m.hub.open({ model: 'nope' }).error, /^There is no model called nope\./);
  assert.match(m.hub.open({ model: 'opus', text: '/model sonnet' }).error, /run as a command in Claude Code/);
  assert.match(m.hub.open({ model: 'opus', text: `Go‮now.` }).error, /control or hidden character/);
  assert.match(m.hub.open(null).error, /^There is no model called that\./);
  assert.match(m.hub.open({ model: 7, account: { id: 'pat-2' } }).error, /^There is no model called that\./);
  assert.deepEqual([m.opened, m.order, m.rec.typed], [[], [], []]);
});

test('an account that needs a first start leaves the small orb waiting for the person, says why, and starts and types nothing', t => {
  const m = withOrbs(t, () => ({ firstStart: true, say: FIRST_START }));
  assert.deepEqual(m.hub.open({ model: 'opus', text: 'Plan the move.', account: 'pat-2' }), { error: FIRST_START });
  assert.deepEqual(m.order, [['switch', 'opus#9', 'pat-2', false]]);
  assert.deepEqual(m.rec.typed, []);
  const rec = m.S.orbs.get('opus#9');
  assert.ok(rec && !rec.win.closed, 'the orb stays, as its line in Needs you opens it with the person');
});

test('an account the switch refuses, or no accounts part, closes the new orb with the sentence that says why', t => {
  const refused = withOrbs(t, () => ({ error: 'Second is not in the account menu on this computer.' }));
  assert.deepEqual(refused.hub.open({ model: 'opus', text: 'Go on.', account: 'pat-2' }), { error: 'Second is not in the account menu on this computer.' });
  assert.equal(refused.S.orbs.get('opus#9').win.closed, true);
  assert.deepEqual([refused.order.length, refused.rec.typed], [1, []]);
  const none = withOrbs(t);
  delete none.S.accounts.switchOrb;
  assert.match(none.hub.open({ model: 'opus', account: 'pat-2' }).error, /^The accounts part is not running/);
  assert.equal(none.S.orbs.get('opus#9').win.closed, true);
});

test('hubctl.js open, through act, starts on the default account whatever its third word says', t => {
  const m = withOrbs(t);
  assert.deepEqual(m.hub.act('open', { a: 'opus', b: 'Plan the move.', c: 'pat-2' }), { say: 'Started Opus 9 and gave it the job.', orb: 'desk1-opus-9' });
  assert.deepEqual(m.order, [['start', 'opus#9']], 'no account switch from the main orb\'s own Claude Code');
  m.order.length = 0;
  m.hub.act('open', { a: 'opus', b: '', c: 'pat-2' });
  assert.equal(m.order.some(o => o[0] === 'switch'), false);
});

test('stop, models, switchModel, setSpace and press on ctx.hub are the doors\' own functions', async t => {
  const m = startMain(t);
  m.cc.ready();
  m.cc.lines({ t: Date.now(), e: 'session', source: 'startup', tp: m.cc.tr.tp, session: SESSION });
  m.cc.beat();
  assert.deepEqual(m.hub.models(), await hubDoor(m.S, 'hub.models'));
  assert.deepEqual(m.hub.stop(), await hubDoor(m.S, 'hub.stop'));
  assert.deepEqual(m.hub.stop(), { ok: false, why: 'The main orb is not working on anything, so there was nothing to stop.' });
  for (const bad of [{ model: 'gpt-9' }, { model: 'gemma4' }, null]) assert.deepEqual(m.hub.switchModel(bad), await hubDoor(m.S, 'hub.switchModel', bad), JSON.stringify(bad));
  assert.deepEqual(m.hub.switchModel({ model: 'opus' }), { ok: true, did: 'typed', say: 'Switching to Opus in the same chat.' });
  assert.deepEqual(m.hub.setSpace({ space: 'nope' }), await hubDoor(m.S, 'hub.space', { space: 'nope' }));
  assert.deepEqual(m.hub.setSpace({ space: 'restomo', view: 'sideways' }), { error: 'The view is Everyone or Only mine.' });
  assert.deepEqual(m.hub.setSpace({ space: 'restomo', view: 'mine' }), { ok: true, space: 'restomo', view: 'mine' });
  assert.deepEqual([m.S.config.space, m.S.config.workspaces[0].show], ['restomo', 'mine']);
  assert.deepEqual(await m.hub.press({ id: 'x', button: 'explode' }), await hubDoor(m.S, 'hub.act', { id: 'x', button: 'explode' }));
});

test('press on the main orb\'s usage-limit line moves the main orb, as its own button does', async t => {
  const m = startMain(t);
  m.cc.ready();
  m.cc.lines({ t: Date.now(), e: 'prompt', task: 'Plan the week.' }, { t: Date.now() + 1, e: 'stopfail', err: 'limit' });
  m.cc.beat();
  const line = m.S.needs.list().find(l => l.kind === 'account');
  assert.equal(line.data.main, true);
  assert.deepEqual(await m.hub.press({ id: line.id, button: 'switch-account' }), { ok: true, did: '' });
  assert.equal(m.hub.account(), 'pat-2', 'the main orb moved, not only the line');
  assert.equal(m.pty.spawned.length, 2, 'its Claude Code started again on the new account');
});
