'use strict';
// Settings, Commands and Context as a paired device sees them (RM.md D2, D5, R1 to R5, check S2, S4, S6, S7, S13):
// the rows of one group with what the remote may do with each, every value, say and note with its keys hidden and its
// paths shown from the home folder; a change checked against the row as it is now and then made through the same
// write as the computer's; the Context list with no full path and the reader's text cut to 64 KB. A real settings
// model with made-up sections stands in for the computer; nothing here reads a real file or setting.
const test = require('node:test');
const assert = require('node:assert/strict');
const configLib = require('../lib/config');
const { createSettings, GROUPS } = require('../lib/settings-model');
const contextText = require('../lib/context-text');
const rs = require('../lib/remote-settings');
const { SAY: POLICY } = require('../lib/remote-policy');

const T0 = 1_700_000_000_000;
// Made-up keys and paths, built at run time so this file holds none for the repo's scans.
const KEY = ['s', 'k-ant-', 'api03-', 'Z9'.repeat(24)].join('');
const HOME = ['C:', 'Users', 'pat'].join('\\');
const under = (...parts) => [HOME, ...parts].join('\\');
const DEVICE = '0a1b2c3d4e5f6a7b', OTHER = '9f8e7d6c5b4a3a2b';
const KB = 1024;

function world(more = {}) {
  let config = configLib.validate({}).config;
  const saves = [], ran = [];
  const model = createSettings({ read: () => config, save: next => { config = next; saves.push(next); } });
  const run = name => value => { ran.push([name, value]); };
  model.addSection({ id: 'you', title: 'You', group: 'account', order: 10, rows: () => [
    { key: 'person', label: 'Who you are', kind: 'choice', value: 'sam', options: [{ value: 'sam', label: 'Sam' }, { value: 'brady', label: 'Brady' }], apply: (c, v) => ({ ...c, person: { ...c.person, id: v } }) },
  ] });
  model.addSection({ id: 'accounts', title: 'Accounts', group: 'account', order: 15, rows: () => [
    { key: 'accounts.switchAutomatically', label: 'Switch account by itself', kind: 'toggle', value: config.accounts.switchAutomatically },
    { key: 'accounts.slotsDir', label: 'Sign-in slots folder', kind: 'text', value: under('.claude-accounts'), say: `Run accounts.ps1 in ${under('.claude-accounts')} to make one.` },
  ] });
  model.addSection({ id: 'look', title: 'Look', group: 'preferences', order: 20, rows: () => [
    { key: 'look.jiggle', label: 'Jiggle', kind: 'slider', min: 0, max: 1.2, step: 0.05, value: config.look.jiggle, say: 'How much the water moves.' },
  ] });
  model.addSection({ id: 'orbs', title: 'Orbs', group: 'preferences', order: 30, rows: () => [
    { key: 'workdir', label: 'Work folder', kind: 'text', value: under('Claude'), placeholder: 'The Claude folder in your home folder' },
    { key: 'orb.todoTools', label: 'Keep a step list', kind: 'toggle', value: config.orb.todoTools },
  ] });
  model.addSection({ id: 'keys', title: 'Keys', group: 'preferences', order: 40, rows: () => [
    { key: 'voice.transcribe.cmd', label: 'Mouse-hold command', kind: 'shown', value: `${under('bin', 'whisper.exe')} --key ${KEY}`, say: `It runs from ${['D:', 'tools', 'speech', 'bin', 'run.exe'].join('\\')} today.` },
    { key: 'shortcuts.runAhk', label: 'Key helper', kind: 'toggle', value: false, run: run('runAhk') },
    { key: 'commands', label: 'Commands', kind: 'button', value: 'Show every key', press: 'commands' },
  ] });
  model.addSection({ id: 'live', title: 'Live on screen', group: 'preferences', order: 90, rows: () => [
    { key: 'live.enabled', label: 'Shrink an orb to a corner', kind: 'toggle', value: config.live.enabled },
    { key: 'live.corner', label: 'Corner', kind: 'choice', value: config.live.corner, options: ['top-right', 'top-left', 'bottom-right', 'bottom-left'].map(v => ({ value: v, label: v })),
      apply: (c, v) => ({ ...c, live: { ...c.live, corner: v } }) },
  ] });
  model.addSection({ id: 'phone', title: 'Phone', group: 'devices', order: 80, rows: () => [
    { key: 'phone.connect.dns', label: 'Turn on HTTPS certificates', kind: 'button', value: 'Open the DNS page', run: run('dns') },
    { key: 'phone.connect.check', label: 'Turned it on', kind: 'button', value: 'Check again', run: run('check') },
    { key: 'phone.code', label: 'Code', kind: 'shown', value: '123 456', say: 'Type this code in the Covort app on the phone.' },
    { key: 'phone.enabled', label: 'Phone page', kind: 'toggle', value: true, run: run('phoneEnabled') },
    { key: `phone.remove.d${DEVICE}`, label: 'iPhone', kind: 'button', value: 'Remove', run: run('removeSelf') },
    { key: `phone.remove.d${OTHER}`, label: 'iPad', kind: 'button', value: 'Remove', run: run('removeOther') },
  ] });
  model.addSection({ id: 'workspace', title: 'Workspace', group: 'workspace', order: 60, rows: () => [
    { key: 'workspace.restomo.gate', label: 'Ship gate', kind: 'choice', value: 'checks', run: run('gate'),
      options: [{ value: 'checks', label: 'After its checks pass' }, { value: 'ask', label: 'Always ask' }, { value: 'owner', label: 'Each person\'s own rule' }] },
  ] });
  (more.sections || []).forEach(s => model.addSection(s));
  const calls = [];
  const api = {
    sections: () => model.sections(),
    async set(key, value, opts) {
      calls.push({ key, value, opts });
      try { return { ok: true, row: await model.set(key, value), sections: model.sections() }; } catch (e) { return { error: e.message }; }
    },
  };
  return { model, api, saves, ran, calls, config: () => config };
}

const viewOf = (w, group, more = {}) => rs.view(w.api.sections(), { group, deviceId: DEVICE, home: HOME, now: () => T0, ...more });
const rowsOf = v => v.sections.flatMap(s => s.rows);
const rowIn = (v, key) => rowsOf(v).find(r => r.key === key);
const setOn = (w, key, value, more = {}) => rs.set({ api: w.api, key, value, from: 'iPhone', deviceId: DEVICE, home: HOME, now: () => T0, ...more });

// ---------- the view (R1) ----------

test('the view gives one group\'s sections with the five groups, the group shown and when', () => {
  const w = world();
  const v = viewOf(w, 'preferences');
  assert.equal(v.v, 1);
  assert.deepEqual(v.groups.map(g => g.id), GROUPS.map(g => g.id));
  assert.ok(v.groups.every(g => g.title && g.say));
  assert.equal(v.group, 'preferences');
  assert.equal(v.at, T0);
  assert.deepEqual(v.sections.map(s => s.id), ['look', 'orbs', 'keys', 'live']);
  assert.deepEqual(viewOf(w, 'devices').sections.map(s => s.id), ['phone']);
  assert.deepEqual(viewOf(w, 'context').sections, [], 'Context is its own list');
  for (const bad of [undefined, 'nope', 42, '__proto__']) assert.equal(viewOf(w, bad).group, 'account', String(bad));
});

test('each row carries what the remote may do with it and why, and a one-way row the values it takes', () => {
  const w = world();
  const person = rowIn(viewOf(w, 'account'), 'person');
  assert.equal(person.remote, 'read');
  assert.equal(person.why, POLICY.person);
  assert.deepEqual(person.options.map(o => o.value), ['sam', 'brady']);
  const jiggle = rowIn(viewOf(w, 'preferences'), 'look.jiggle');
  assert.deepEqual({ remote: jiggle.remote, min: jiggle.min, max: jiggle.max, step: jiggle.step, value: jiggle.value }, { remote: 'yes', min: 0, max: 1.2, step: 0.05, value: 0.4 });
  assert.equal(jiggle.why, undefined, 'a plain yes row says nothing extra');
  const gate = rowIn(viewOf(w, 'workspace'), 'workspace.restomo.gate');
  assert.deepEqual(gate.only, ['ask']);
  assert.equal(gate.remote, 'yes');
  assert.match(gate.why, /Loosen it at the computer\.$/);
  const dns = rowIn(viewOf(w, 'devices'), 'phone.connect.dns');
  assert.equal(dns.remote, 'computer');
  assert.match(dns.link, /^https:\/\/login\.tailscale\.com\//);
  const commands = rowIn(viewOf(w, 'preferences'), 'commands');
  assert.equal(commands.remote, 'read');
  assert.equal(commands.press, undefined, 'the computer\'s window press stays home');
});

test('the live pairing code and every private row are never in the view, and a section left empty goes too', () => {
  const w = world({ sections: [{ id: 'secrets', title: 'Secrets', group: 'devices', rows: () => [{ key: 'devices.extra', label: 'x', kind: 'shown', value: 'y' }] }] });
  const sections = w.api.sections().map(s => (s.id === 'secrets' ? { ...s, rows: s.rows.map(r => ({ ...r, private: true })) } : s));
  const v = rs.view(sections, { group: 'devices', deviceId: DEVICE, home: HOME, now: () => T0 });
  assert.equal(rowIn(v, 'phone.code'), undefined);
  assert.ok(!JSON.stringify(v).includes('123 456'));
  assert.ok(!v.sections.some(s => s.id === 'secrets'));
});

test('this device\'s own Remove row is marked self and says it signs this device out', () => {
  const v = viewOf(world(), 'devices');
  const mine = rowIn(v, `phone.remove.d${DEVICE}`), other = rowIn(v, `phone.remove.d${OTHER}`);
  assert.equal(mine.self, true);
  assert.equal(mine.confirm, POLICY.confirmRemoveSelf);
  assert.equal(other.self, undefined);
  assert.equal(other.confirm, POLICY.confirmRemove);
  assert.match(rowIn(v, 'phone.enabled').confirm, /^Turn off phone access\?/);
});

test('keys are hidden and paths are shown from the home folder in every value, say and note', () => {
  const w = world();
  const all = [viewOf(w, 'account'), viewOf(w, 'preferences')];
  const text = JSON.stringify(all);
  assert.ok(!text.includes(KEY), 'no key');
  assert.ok(!text.includes(HOME) && !/[A-Za-z]:\\\\/.test(text), 'no full path');
  assert.equal(rowIn(all[1], 'workdir').value, '~\\Claude');
  assert.equal(rowIn(all[0], 'accounts.slotsDir').value, '~\\.claude-accounts');
  assert.match(rowIn(all[0], 'accounts.slotsDir').say, /^Run accounts\.ps1 in ~\\\.claude-accounts to make one\.$/);
  const cmd = rowIn(all[1], 'voice.transcribe.cmd');
  assert.match(cmd.value, /^~\\bin\\whisper\.exe --key /);
  assert.ok(!cmd.value.includes('Z9Z9'));
  assert.equal(cmd.say, 'It runs from bin\\run.exe today.', 'a path outside the home folder keeps its last two parts');
});

test('a key is masked in place, a text the mask cannot clean is hidden whole, and an email or a web address stays', () => {
  const w = world({ sections: [{ id: 'later', title: 'Later', group: 'preferences', rows: () => [
    { key: 'engine.talkKey', label: 'Talk key', kind: 'shown', value: 'x', note: `token=${KEY}` },
  ] }] });
  const row = rowIn(viewOf(w, 'preferences'), 'engine.talkKey');
  assert.ok(!row.note.includes('Z9Z9'), row.note);
  assert.equal(rs.cleanText(KEY, HOME), contextText.MASK);
  const dotted = ['Abcdefghij1234567890', 'Abc12', 'Zyxwvutsrq0987654321'].join('.');
  assert.equal(rs.cleanText(`The bot uses ${dotted} now.`, HOME), rs.SAY.hidden);
  assert.equal(rs.cleanText('Email someone@example.com about it.', HOME), 'Email someone@example.com about it.', 'an email is not a key');
  assert.equal(rs.cleanText('Open https://login.tailscale.com/admin/dns there.', HOME), 'Open https://login.tailscale.com/admin/dns there.');
  assert.equal(rs.cleanText(`\\\\${['nas', 'share', 'team', 'notes.md'].join('\\')}`, HOME), 'team\\notes.md');
  assert.equal(rs.cleanText(['D:', 'CLAUDE.md'].join('\\'), HOME), 'CLAUDE.md');
  assert.equal(rs.cleanText(`${HOME}\\`, HOME), '~\\');
  assert.equal(rs.cleanText(HOME.toLowerCase().replace(/\\/g, '/') + '/x', HOME), '~/x', 'the home folder in any case and with either slash');
  assert.equal(rs.cleanText(`${HOME}2\\x`, HOME), 'pat2\\x', 'a folder that only starts like the home folder is not under it');
  assert.equal(rs.cleanText(42, HOME), '');
  for (const name of ['ann', 'bo', 'cy', 'di', 'ed']) {
    const home = ['C:', 'Users', name].join('\\');
    assert.equal(rs.cleanText(`${home}\\x`, home), '~\\x', `the home folder of ${name}`);
  }
  assert.equal(rs.shortPaths(`${HOME}\\Claude`, 'not a folder'), 'pat\\Claude', 'a home that is not a full path is never matched');
});

test('a full path written the Unix way (Git Bash, WSL, a Mac) is shown from the home folder or by its last two parts, in a row and in the reader', () => {
  const posix = (...parts) => `/${parts.join('/')}`;
  assert.equal(rs.cleanText(`See ${posix('c', 'Users', 'pat', 'Claude', 'notes.md')} first.`, HOME), 'See ~/Claude/notes.md first.');
  assert.equal(rs.cleanText(posix('mnt', 'c', 'Users', 'pat', 'Claude', 'notes.md'), HOME), '~/Claude/notes.md');
  assert.equal(rs.cleanText(posix('C', 'users', 'PAT', 'x.md'), HOME), '~/x.md', 'in any case');
  assert.equal(rs.cleanText(posix('home', 'pat', 'repo', 'CLAUDE.md'), HOME), 'repo/CLAUDE.md');
  assert.equal(rs.cleanText(`"${posix('Users', 'pat', 'work', 'a b', 'x.md')}"`, HOME), '"a b/x.md"');
  assert.equal(rs.cleanText(posix('c', 'Users', 'pat'), HOME), '~');
  assert.equal(rs.cleanText(posix('c', 'Users', 'pat2', 'x'), HOME), 'pat2/x', 'a folder that only starts like the home folder is not under it');
  assert.equal(rs.cleanText(`See (${posix('srv', 'team', 'notes', 'a.md')}).`, HOME), 'See (notes/a.md).');
  assert.equal(rs.cleanText('Run /model opus, then /clear.', HOME), 'Run /model opus, then /clear.', 'a slash command is not a path');
  assert.equal(rs.cleanText('Open https://example.com/a/b/c there.', HOME), 'Open https://example.com/a/b/c there.', 'a web address stays');
  assert.equal(rs.cleanText('Pick one and/or the other, 1/2 of it.', HOME), 'Pick one and/or the other, 1/2 of it.');
  const text = `cd ${posix('c', 'Users', 'pat', 'Claude')}\n${posix('home', 'pat', 'repo', 'CLAUDE.md')} is the project's.`;
  const read = rs.contextRead({ id: 'a1b2c3d4e5f6', part: 0, parts: 1, lines: 2, hidden: 0, text }, { home: HOME });
  assert.equal(read.text, 'cd ~/Claude\nrepo/CLAUDE.md is the project\'s.');
});

// ---------- a change (R2) ----------

test('a toggle, a snapped slider, a choice through its apply and a run row change through the one write', async () => {
  const w = world();
  const toggle = await setOn(w, 'orb.todoTools', true);
  assert.equal(toggle.status, 200);
  assert.deepEqual({ ok: toggle.body.ok, value: toggle.body.row.value, remote: toggle.body.row.remote, at: toggle.body.at }, { ok: true, value: true, remote: 'yes', at: T0 });
  assert.equal(w.config().orb.todoTools, true);
  const slider = await setOn(w, 'look.jiggle', 0.63);
  assert.equal(slider.body.row.value, 0.65);
  assert.equal(w.config().look.jiggle, 0.65);
  const choice = await setOn(w, 'live.corner', 'bottom-left');
  assert.equal(choice.status, 200);
  assert.equal(w.config().live.corner, 'bottom-left');
  const ran = await setOn(w, 'shortcuts.runAhk', true);
  assert.equal(ran.status, 200);
  assert.deepEqual(w.ran, [['runAhk', true]]);
  assert.deepEqual(w.calls.map(c => c.opts), Array(4).fill({ from: 'iPhone' }), 'the device is named as the change\'s source');
});

test('a value the row does not take comes back with the row\'s own sentence and nothing saved', async () => {
  const w = world();
  const r = await setOn(w, 'look.jiggle', 5);
  assert.equal(r.status, 400);
  assert.equal(r.body.error, 'Jiggle takes a number from 0 to 1.2.');
  assert.equal(w.saves.length, 0);
});

test('a read-only or computer-only row is refused with its reason, and a value outside only is refused with nothing saved', async () => {
  const w = world();
  for (const [key, value, why] of [['person', 'brady', POLICY.person], ['workdir', 'D:\\elsewhere', POLICY.folder], ['commands', true, POLICY.commands],
    ['workspace.restomo.gate', 'checks', POLICY.gate], ['workspace.restomo.gate', 'owner', POLICY.gate], ['live.enabled', false, POLICY.liveEnabled],
    ['accounts.switchAutomatically', true, POLICY.switchAutomatically], ['phone.enabled', true, POLICY.phoneEnabled], ['phone.code', '000 000', POLICY.code]]) {
    const r = await setOn(w, key, value, { confirm: true });
    assert.equal(r.status, 403, `${key} ${value}`);
    assert.equal(r.body.error, why, key);
  }
  assert.equal(w.saves.length + w.ran.length + w.calls.length, 0);
  const tighter = await setOn(w, 'workspace.restomo.gate', 'ask');
  assert.equal(tighter.status, 200);
  assert.deepEqual(w.ran, [['gate', 'ask']]);
});

test('settings no row shows are refused, so the guard, the computer use tools, the orb env and the ports never change', async () => {
  const w = world();
  for (const [key, value] of [['guard.mcpMatcher', '.*'], ['guard.driveLease', 0], ['live.tools', ''], ['orb.env', 'X=1'], ['phone.port', 80]]) {
    const r = await setOn(w, key, value);
    assert.equal(r.status, 403, key);
    assert.equal(r.body.error, rs.SAY.noRow);
  }
  assert.equal(w.calls.length + w.saves.length, 0);
});

test('the DNS button is refused and opens nothing on the computer', async () => {
  const w = world();
  const r = await setOn(w, 'phone.connect.dns', true);
  assert.equal(r.status, 403);
  assert.equal(r.body.error, POLICY.dns);
  assert.deepEqual(w.ran, []);
});

test('a row that asks first answers 409 with its sentence, then changes once it is confirmed', async () => {
  const w = world();
  const first = await setOn(w, `phone.remove.d${OTHER}`, true);
  assert.equal(first.status, 409);
  assert.deepEqual(first.body, { confirm: POLICY.confirmRemove });
  const self = await setOn(w, `phone.remove.d${DEVICE}`, true);
  assert.deepEqual(self.body, { confirm: POLICY.confirmRemoveSelf });
  assert.deepEqual(w.ran, []);
  const second = await setOn(w, `phone.remove.d${OTHER}`, true, { confirm: true });
  assert.equal(second.status, 200);
  assert.deepEqual(w.ran, [['removeOther', true]]);
});

test('a write longer than 3 s answers 202 at once, and the write goes on with its result kept', async () => {
  const w = world();
  let finish;
  const slow = { sections: w.api.sections, set: (k, v, o) => new Promise(resolve => { finish = () => resolve(w.api.set(k, v, o)); }) };
  const timers = [];
  const late = [];
  const pending = rs.set({ api: slow, key: 'look.jiggle', value: 0.8, from: 'iPad', deviceId: DEVICE, home: HOME, now: () => T0,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout: () => {}, onLate: r => late.push(r) });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(timers.map(t => t.ms), [3000]);
  timers[0].fn();
  assert.deepEqual(await pending, { status: 202, body: { ok: true, pending: true, say: rs.SAY.saving } });
  finish();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(late.length, 1);
  assert.equal(late[0].status, 200);
  assert.equal(w.config().look.jiggle, 0.8);
});

test('a quick write clears its timer and is answered once', async () => {
  const w = world();
  const cleared = [];
  const r = await setOn(w, 'orb.todoTools', true, { setTimeout: () => 'timer', clearTimeout: t => cleared.push(t), onLate: () => assert.fail('no late answer') });
  assert.equal(r.status, 200);
  assert.deepEqual(cleared, ['timer']);
});

test('a write that throws or answers an error comes back as 400 with its sentence, paths and keys hidden', async () => {
  const w = world();
  const throwing = { sections: w.api.sections, set: async () => { throw new Error(`The folder ${under('x')} holds ${KEY}`); } };
  const r = await rs.set({ api: throwing, key: 'look.jiggle', value: 0.5, home: HOME });
  assert.equal(r.status, 400);
  assert.ok(r.body.error.startsWith('The folder ~\\x holds '), r.body.error);
  assert.ok(!r.body.error.includes('Z9Z9') && r.body.error.endsWith('.'));
  const erroring = { sections: w.api.sections, set: async () => ({ error: 'That did not take.' }) };
  assert.deepEqual(await rs.set({ api: erroring, key: 'look.jiggle', value: 0.5 }), { status: 400, body: { error: 'That did not take.' } });
});

test('a bad key, value or confirm is refused before any row is read, and a missing settings model is 503', async () => {
  const w = world();
  for (const [key, value, confirm] of [[42, true], ['', true], ['Look.jiggle', true], ['a'.repeat(201), true], ['look.jiggle', null], ['look.jiggle', {}],
    ['look.jiggle', NaN], ['look.jiggle', 'x'.repeat(2001)], ['look.jiggle', 0.5, 'yes'], ['look.jiggle', 0.5, false]]) {
    const r = await setOn(w, key, value, { confirm });
    assert.equal(r.status, 400, `${String(key).slice(0, 20)} ${String(value).slice(0, 20)} ${confirm}`);
  }
  assert.equal((await rs.set({ api: null, key: 'look.jiggle', value: 0.5 })).status, 503);
  const broken = { sections: () => { throw new Error('gone'); }, set: async () => ({ ok: true }) };
  assert.equal((await rs.set({ api: broken, key: 'look.jiggle', value: 0.5 })).status, 503);
  assert.equal(w.calls.length, 0);
});

test('check says whether a change may go ahead without making it, so phone access can be answered before it closes', async () => {
  const w = world();
  assert.deepEqual(await rs.check({ api: w.api, key: 'phone.enabled', value: false, deviceId: DEVICE }), { status: 409, body: { confirm: POLICY.confirmPhoneOff } });
  const ok = await rs.check({ api: w.api, key: 'phone.enabled', value: false, confirm: true, deviceId: DEVICE, home: HOME });
  assert.equal(ok.ok, true);
  assert.equal(ok.row.key, 'phone.enabled');
  assert.equal(ok.row.remote, 'yes');
  assert.deepEqual(w.ran, []);
  assert.deepEqual(w.calls, []);
});

test('a row that went with the change answers with no row', async () => {
  const w = world();
  let gone = false;
  const api = { sections: () => (gone ? w.api.sections().map(s => ({ ...s, rows: s.rows.filter(r => r.key !== `phone.remove.d${OTHER}`) })) : w.api.sections()),
    set: async () => { gone = true; return { ok: true }; } };
  const r = await rs.set({ api, key: `phone.remove.d${OTHER}`, value: true, confirm: true, deviceId: DEVICE });
  assert.equal(r.status, 200);
  assert.equal(r.body.row, null);
});

// ---------- Commands (R3) ----------

test('the Commands list is its groups with each item\'s keys and words', () => {
  const list = { groups: [
    { id: 'orb', title: 'In an orb', note: '', rows: [{ id: 'talk', group: 'orb', label: 'Talk', keys: ['Left Alt'], after: '', note: 'Set in LocalFlow.', owner: 'engine' },
      { id: 'two', group: 'orb', label: 'Open the home', keys: ['Ctrl', 'H'], after: 'twice', note: '', owner: 'app' }] },
    { id: 'anywhere', title: 'Anywhere', note: `The helper is in ${under('x')}.`, rows: [{ id: 'z', label: 'Zoom', keys: ['Z', 'X'] }] },
    { id: 'bad', title: 'Bad', rows: 'nope' },
  ] };
  const v = rs.commandsView(list, { home: HOME });
  assert.equal(v.v, 1);
  assert.equal(rs.commandsView(list).groups[1].note, 'The helper is in pat\\x.', 'with no home folder known a path keeps only its last two parts');
  assert.deepEqual(v.groups[0], { title: 'In an orb', items: [{ keys: ['Left Alt'], say: 'Talk', note: 'Set in LocalFlow.' }, { keys: ['Ctrl', 'H'], say: 'Open the home', twice: true }] });
  assert.equal(v.groups[1].note, 'The helper is in ~\\x.');
  assert.deepEqual(v.groups[2].items, []);
  assert.deepEqual(rs.commandsView(null), { v: 1, groups: [] });
});

// ---------- Context (R4, R5) ----------

const listed = () => ({ v: 1, groups: [
  { id: 'personal', title: 'Only you', say: 'Your own instructions.', empty: 'None yet.', items: [
    { id: 'aaaaaaaaaaaa', kind: 'file', label: 'Your instructions', say: 'Claude Code reads these.', file: under('.claude', 'CLAUDE.md'), where: '~\\.claude\\CLAUDE.md', changed: 'Changed just now', size: '2 KB' },
    { id: 'bbbbbbbbbbbb', kind: 'prefs', label: 'Your Covort preferences', file: '', where: '', changed: '', size: '' },
    { id: 'cccccccccccc', kind: 'missing', label: 'Your rules', note: 'You have none yet.', file: '' },
  ] },
  { id: 'projects', title: 'Where your orbs work', say: 'Read in folders.', empty: 'None.', items: [
    { id: 'dddddddddddd', kind: 'file', label: 'CLAUDE.md in restomo', file: ['D:', 'work', 'restomo', 'CLAUDE.md'].join('\\'), where: ['D:', 'work', 'restomo', 'CLAUDE.md'].join('\\'),
      changed: 'Changed yesterday', size: '4 KB', tag: 'Everyone with this repo', orbs: [{ name: 'Estimates', color: '#e2620e' }, { name: 3, color: 'red' }] },
    { id: 'eeeeeeeeeeee', kind: 'file', label: 'AGENTS.md at the root', file: ['D:', 'AGENTS.md'].join('\\'), where: ['D:', 'AGENTS.md'].join('\\'), changed: '', size: '1 KB' },
    { id: 'ffffffffffff', kind: 'file', label: 'Shared notes', file: '', where: ['', '', 'nas', 'team', 'notes', 'MEMORY.md'].join('\\'), changed: '', size: '',
      person: { name: 'Brady', color: '#e3a6ff' } },
    { id: 'NOT-AN-ID', kind: 'file', label: 'Dropped', file: '', where: '' },
  ] },
] });

test('the Context list never carries a file, keeps where under the home folder, and cuts other paths to two parts', () => {
  const v = rs.contextList(listed(), { home: HOME });
  assert.equal(v.v, 1);
  const items = v.groups.flatMap(g => g.items);
  assert.ok(items.every(i => !('file' in i)));
  assert.deepEqual(items.map(i => i.id), ['aaaaaaaaaaaa', 'bbbbbbbbbbbb', 'cccccccccccc', 'dddddddddddd', 'eeeeeeeeeeee', 'ffffffffffff']);
  assert.deepEqual(items.map(i => i.where), ['~\\.claude\\CLAUDE.md', '', '', 'restomo\\CLAUDE.md', 'AGENTS.md', 'notes\\MEMORY.md']);
  assert.equal(items[2].note, 'You have none yet.');
  assert.equal(items[3].who, 'Everyone with this repo');
  assert.deepEqual(items[3].orbs, [{ name: 'Estimates', color: '#e2620e' }]);
  assert.deepEqual(items[5].person, { name: 'Brady', color: '#e3a6ff' });
  const text = JSON.stringify(v);
  assert.ok(!/(^|[^A-Za-z])[A-Za-z]:\\/.test(text) && !text.includes('\\\\\\\\'), 'no drive letter or share in any path');
  assert.deepEqual(rs.contextList(null), { v: 1, groups: [] });
});

test('the reader cuts a part over 64 KB on a line, and says it was cut', () => {
  const line = 'é'.repeat(99);
  const text = Array.from({ length: 400 }, () => line).join('\n');
  assert.ok(Buffer.byteLength(text) > 64 * KB);
  const r = rs.contextRead({ id: 'aaaaaaaaaaaa', part: 0, parts: 1, lines: 400, hidden: 0, text }, { home: HOME });
  assert.ok(Buffer.byteLength(r.text) <= 64 * KB, `${Buffer.byteLength(r.text)} bytes`);
  assert.equal(r.cut, true);
  assert.ok(r.text.split('\n').every(l => l === line), 'whole lines only');
  const small = rs.contextRead({ id: 'aaaaaaaaaaaa', part: 0, parts: 1, lines: 1, hidden: 0, text: 'Short.' });
  assert.deepEqual(small, { id: 'aaaaaaaaaaaa', part: 0, parts: 1, lines: 1, hidden: 0, text: 'Short.' });
  const oneLong = rs.contextRead({ id: 'aaaaaaaaaaaa', part: 0, parts: 1, lines: 1, hidden: 0, text: 'x'.repeat(70 * KB) });
  assert.equal(Buffer.byteLength(oneLong.text), 64 * KB);
});

test('Your Covort preferences on the remote hold no live pairing code, no key and no full path', () => {
  const w = world();
  const prefs = contextText.prefsText(w.api.sections(), GROUPS);
  assert.ok(prefs.includes('Code: 123 456'), 'the computer\'s own text still has it until the row is private');
  const view = { id: 'bbbbbbbbbbbb', part: 0, parts: 1, lines: 30, hidden: 0, text: contextText.maskText(prefs).text };
  const r = rs.contextRead(view, { home: HOME });
  assert.ok(!r.text.includes('123 456'), r.text);
  assert.ok(r.hidden >= 1);
  assert.ok(!r.text.includes(HOME) && r.text.includes('Work folder: ~\\Claude'), r.text);
  assert.ok(!r.text.includes('Z9Z9'));
});

test('the reader passes an error on as a sentence, and keeps only plain numbers and a well-formed id', () => {
  assert.deepEqual(rs.contextRead({ error: `It is gone from ${under('x.md')}.` }, { home: HOME }), { error: 'It is gone from ~\\x.md.' });
  assert.deepEqual(rs.contextRead(null), { error: rs.SAY.nothing });
  const odd = rs.contextRead({ id: '../etc', part: -1, parts: 'many', lines: 2.5, hidden: null, text: 7 });
  assert.deepEqual(odd, { id: '', part: 0, parts: 0, lines: 0, hidden: 0, text: '' });
});
