'use strict';
// What a paired device may do with each Settings row (RM.md 2.2, D10 and section 7's check): yes through the same
// code, read-only, computer only, or never sent. One-way rows take only the values that add an ask or a visible Stop;
// the trust roots, folders and the private repo's address stay at the computer; a row nobody has decided is read-only.
const test = require('node:test');
const assert = require('node:assert/strict');
const policy = require('../lib/remote-policy');

const { decide, allows, KNOWN, SAY } = policy;
const row = (key, kind, more = {}) => ({ key, label: 'A row', kind, value: kind === 'toggle' ? true : kind === 'slider' ? 0.4 : '', ...more });

// Every key the table names, with the kind its row has in the code, and what the remote may do.
const TABLE = [
  ['person', 'choice', 'read'],
  ['accounts.switchAutomatically', 'toggle', 'yes'],
  ['accounts.slotsDir', 'text', 'read'],
  ['accounts.slot.a_x1', 'shown', 'read'],
  ['accounts.whose.slot_2', 'choice', 'computer'],
  ['accounts.pool.a_x1', 'toggle', 'yes'],
  ['look.jiggle', 'slider', 'yes'],
  ['workdir', 'text', 'read'],
  ['orb.userSettings', 'toggle', 'yes'],
  ['orb.hookNotices', 'toggle', 'yes'],
  ['orb.todoTools', 'toggle', 'yes'],
  ['engine.talkKey', 'shown', 'read'],
  ['voice.transcribe.cmd', 'shown', 'read'],
  ['shortcuts.runAhk', 'toggle', 'yes'],
  ['commands', 'button', 'read'],
  ['live.enabled', 'toggle', 'yes'],
  ['live.corner', 'choice', 'yes'],
  ['devices.computer.name', 'shown', 'read'],
  ['devices.computer.id', 'shown', 'read'],
  ['devices.computer.dictation', 'shown', 'read'],
  ['phone.connect', 'shown', 'read'],
  ['phone.connect.check', 'button', 'yes'],
  ['phone.connect.dns', 'button', 'computer'],
  ['phone.connect.on', 'button', 'computer'],
  ['phone.connect.qr', 'qr', 'read'],
  ['phone.pair', 'button', 'computer'],
  ['phone.code', 'shown', 'never'],
  ['phone.enabled', 'toggle', 'yes'],
  ['phone.remove.d0a1b2c3d4e5f6a7b', 'button', 'yes'],
  ['devices.peer.n0', 'shown', 'read'],
  ['devices.peers.none', 'shown', 'read'],
  ['main.space', 'choice', 'yes'],
  ['main.account', 'shown', 'read'],
  ['main.model', 'shown', 'read'],
  ['workspace.restomo.remote', 'text', 'read'],
  ['workspace.restomo.connect', 'button', 'computer'],
  ['workspace.restomo.state', 'shown', 'read'],
  ['workspace.restomo.gate', 'choice', 'yes'],
  ['workspace.restomo.mine', 'choice', 'yes'],
  ['workspace.restomo.show', 'choice', 'yes'],
  ['workspace.restomo.syncOn', 'toggle', 'yes'],
  ['workspace.w2024_team.gate', 'choice', 'yes'],
  ['workspace.new', 'text', 'computer'],
  ['workspace.add', 'button', 'computer'],
  ['workspace.restomo.repos', 'text', 'computer'],
  ['workspace.restomo.create', 'button', 'computer'],
  ['workspace.restomo.inviteWho', 'text', 'computer'],
  ['workspace.restomo.give.restomo_ios', 'toggle', 'computer'],
  ['workspace.restomo.invite', 'button', 'computer'],
  ['workspace.restomo.remove.upat_dev', 'button', 'computer'],
  ['workspace.restomo.joinPrompt', 'shown', 'read'],
  ['workspace.restomo.copyPrompt', 'button', 'computer'],
  ['workspace.restomo.person.upat_dev', 'shown', 'read'],
  ['workspace.restomo.person.mpat', 'shown', 'read'],
  ['workspace.restomo.githubToo', 'shown', 'read'],
];

test('every key in the table is decided as the table says', () => {
  for (const [key, kind, remote] of TABLE) {
    const d = decide(row(key, kind));
    assert.equal(d.remote, remote, `${key} (${kind}) is ${d.remote}`);
    assert.equal(typeof d.why, 'string', `${key} has a reason`);
  }
});

test('a row nobody decided is read-only, whatever its kind, and says to change it on the computer', () => {
  for (const kind of ['toggle', 'slider', 'choice', 'text', 'button']) {
    const d = decide(row('approve.everything', kind));
    assert.equal(d.remote, 'read', kind);
    assert.equal(d.why, SAY.unknown);
  }
  for (const kind of ['shown', 'qr']) assert.equal(decide(row('computer.use.switch', kind)).remote, 'read', kind);
  for (const bad of [null, undefined, 'look.jiggle', 42, [], {}, { key: 7 }, { key: '' }]) assert.equal(decide(bad).remote, 'read', String(bad));
});

test('a decided key with a kind its row never has is read-only, so a changed row fails closed', () => {
  assert.equal(decide(row('look.jiggle', 'text')).remote, 'read');
  assert.equal(decide(row('main.space', 'text')).remote, 'read');
  assert.equal(decide(row('orb.todoTools', 'shown')).remote, 'read');
  assert.equal(decide(row('phone.remove.dabc', 'toggle')).remote, 'read');
  assert.equal(decide(row('look.jiggle', 'text')).why, SAY.unknown);
});

test('a private row is never sent, whatever its key', () => {
  assert.equal(decide(row('look.jiggle', 'slider', { private: true })).remote, 'never');
  assert.equal(decide(row('approve.everything', 'toggle', { private: true })).remote, 'never');
  assert.equal(decide(row('phone.code', 'shown')).remote, 'never', 'the live code stays home even before the row is marked private');
  assert.equal(decide(row('look.jiggle', 'slider', { private: false })).remote, 'yes');
});

test('phone access off and removing a device ask first', () => {
  const off = decide(row('phone.enabled', 'toggle'));
  assert.match(off.confirm, /^Turn off phone access\?/);
  const remove = decide(row('phone.remove.dabc123', 'button'));
  assert.match(remove.confirm, /^Remove /);
  assert.equal(decide(row('look.jiggle', 'slider')).confirm, undefined);
  assert.equal(decide(row('main.space', 'choice')).confirm, undefined);
});

test('one-way rows take only the values that add an ask or keep the visible Stop', () => {
  const cases = [
    ['workspace.restomo.gate', 'choice', ['ask'], ['checks', 'owner', '', true]],
    ['workspace.restomo.mine', 'choice', ['ask'], ['checks', 'owner']],
    ['accounts.switchAutomatically', 'toggle', [false], [true, 'false', 0]],
    ['live.enabled', 'toggle', [true], [false, 'true', 1]],
    ['phone.enabled', 'toggle', [false], [true, 'false']],
  ];
  for (const [key, kind, ok, refused] of cases) {
    const d = decide(row(key, kind));
    assert.deepEqual(d.only, ok, key);
    ok.forEach(v => assert.equal(allows(d, v), true, `${key} takes ${v}`));
    refused.forEach(v => assert.equal(allows(d, v), false, `${key} refuses ${String(v)}`));
    assert.match(d.why, /at the computer\.$/, `${key} says where it loosens`);
  }
});

test('a two-way row allows any value and a refused row allows none', () => {
  const jiggle = decide(row('look.jiggle', 'slider'));
  assert.equal(jiggle.only, undefined);
  assert.equal(allows(jiggle, 0.65), true);
  assert.equal(allows(jiggle, 'anything'), true, 'the row itself checks the value');
  assert.equal(allows(decide(row('person', 'choice')), 'brady'), false);
  assert.equal(allows(decide(row('phone.pair', 'button')), true), false);
  assert.equal(allows(decide(row('phone.code', 'shown')), '123456'), false);
  assert.equal(allows(null, true), false);
  assert.equal(allows({ remote: 'yes', only: 'ask' }, 'ask'), false, 'a broken only list refuses');
});

test('the trust roots, folders and the private repo address stay at the computer', () => {
  for (const [key, kind] of [['person', 'choice'], ['workdir', 'text'], ['accounts.slotsDir', 'text'], ['workspace.restomo.remote', 'text']]) {
    const d = decide(row(key, kind));
    assert.equal(d.remote, 'read', key);
    assert.ok(d.why.length > 20, `${key} says why`);
  }
  assert.equal(decide(row('accounts.whose.slot_1', 'choice')).remote, 'computer');
  assert.equal(decide(row('phone.pair', 'button')).remote, 'computer');
});

test('the DNS button is computer only and carries the page to open on the device instead', () => {
  const d = decide(row('phone.connect.dns', 'button'));
  assert.equal(d.remote, 'computer');
  assert.match(d.link, /^https:\/\/login\.tailscale\.com\//);
});

test('the reasons and confirms are full sentences with no em dash, exclamation mark or emoji', () => {
  const sentences = [
    ...Object.values(SAY),
    ...KNOWN.flatMap(k => [k.why, k.confirm].filter(Boolean)),
  ];
  assert.ok(sentences.length > 20);
  for (const s of sentences) {
    assert.match(s, /^[A-Z][^—!]*[.?]( [A-Z][^—!]*[.?])*$/u, s);
    assert.doesNotMatch(s, /[\p{Emoji_Presentation}]/u, s);
  }
});

test('the table is data: each entry names its keys, a yes entry lists its kinds, and nothing in it can be changed', () => {
  assert.ok(Object.isFrozen(KNOWN) && KNOWN.every(Object.isFrozen));
  for (const k of KNOWN) {
    assert.equal(typeof k.name, 'string', 'a name');
    assert.ok(k.re instanceof RegExp, `${k.name} has a pattern`);
    assert.ok(['yes', 'read', 'computer', 'never'].includes(k.remote), k.name);
    if (k.remote === 'yes') assert.ok(Array.isArray(k.kinds) && k.kinds.length, `${k.name} lists the kinds it changes`);
    if (k.only) assert.ok(Object.isFrozen(k.only), `${k.name}'s only list is frozen`);
  }
  const d = decide(row('live.enabled', 'toggle'));
  assert.throws(() => { 'use strict'; d.only.push(false); });
  assert.equal(policy.entryOf('workspace.restomo.gate').name, 'workspace.<id>.gate');
  assert.equal(policy.entryOf('workspace..gate'), null);
  assert.equal(policy.entryOf('look.jiggle.more'), null);
  assert.equal(policy.entryOf(42), null);
});
