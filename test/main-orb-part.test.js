'use strict';
// The main orb in the shell (hub.js) under plain Node: Electron and the terminal are stand-ins (test/fixtures/main-orb),
// so nothing is started, shown or spent. Its window, the Needs you doors, the space and view, its settings, the brief
// and the commands hubctl.js runs. Its Claude Code in a terminal is in test/main-orb-term.test.js, its account and usage
// limit in test/main-orb-limit.test.js, and the models part (parts/75-models.js) and hubctl.js in
// test/main-orb-models.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { isFullSentence } = require('../lib/copy');
const { ROOT, SESSION, CONFIG, FAKE_ELECTRON, loadHub, tempDir, orbRec, hubCtx, startMain, settled, hubDoor, disk } = require('./fixtures/main-orb/stand-ins');

test('the old hub.json in the app folder is carried over once', t => {
  const dir = tempDir(t);
  const app = path.join(dir, 'app'), data = path.join(dir, 'data');
  fs.mkdirSync(app);
  fs.writeFileSync(path.join(app, 'hub.json'), JSON.stringify({ session: SESSION, feed: [{ kind: 'you', text: 'Old question.' }, { kind: 'needs', text: 'Old line.' }] }));
  const prev = process.env.AIDINAL_HUB_KEEP;
  delete process.env.AIDINAL_HUB_KEEP;
  t.after(() => { if (prev !== undefined) process.env.AIDINAL_HUB_KEEP = prev; });
  const hub = loadHub(() => { throw new Error('nothing starts'); })(hubCtx(data, { ROOT: app }).S);
  assert.deepEqual(hub.chat().map(m => m.text), ['Old question.']);
  assert.ok(fs.existsSync(path.join(data, 'hub.json')));
});

// ---------- the doors ----------

test('the doors answer only the main orb\'s window, and a press goes through ctx.needs as it is at that moment', async t => {
  const { hub, S } = startMain(t);
  assert.deepEqual(await S.doors.run('hub.state', null, { kind: 'orb' }), { error: 'The hub.state door is not open to this window.' });
  for (const name of ['hub.say', 'hub.act', 'hub.space', 'hub.link', 'hub.move', 'hub.settle', 'hub.through', 'hub.hide']) {
    assert.match((await S.doors.run(name, {}, { kind: 'orb' })).error, /is not open to this window/, name);
  }
  const line = S.needs.add({ kind: 'notice', text: 'The phone is paired.', buttons: ['dismiss'] }).line;
  const calls = [];
  // Two parts wrap ctx.needs after the main orb starts; the press must reach the one there now.
  const base = S.needs;
  S.needs = { list: () => base.list(), add: l => base.add(l), act: (id, b, w) => { calls.push([id, b, w]); return base.act(id, b, w); }, on: fn => base.on(fn) };
  const r = await S.doors.run('hub.act', { id: line.id, button: 'dismiss' }, { kind: 'hub' });
  assert.deepEqual(r, { ok: true, did: '' });
  assert.deepEqual(calls, [[line.id, 'dismiss', undefined]]);
  assert.equal((await S.doors.run('hub.state', null, { kind: 'hub' })).needs.length, 0, 'the line left as the store said');
  assert.match((await S.doors.run('hub.act', { id: 'x', button: 'explode' }, { kind: 'hub' })).why, /button/);
  assert.equal((await S.doors.run('hub.act', { id: 'x', button: 'dismiss' }, { kind: 'hub' })).why, 'That line is no longer in the list.');
  S.needs = { ...S.needs, act: () => { throw new Error('the store broke'); } };
  assert.match((await S.doors.run('hub.act', { id: 'x', button: 'dismiss' }, { kind: 'hub' })).why, /could not finish \(the store broke\)/);
  const said = await S.doors.run('hub.say', { text: 'From the box.' }, { kind: 'hub' });
  assert.equal(said.ok, true);
  assert.equal(hub.chat()[0].who, 'person');
  // A window of the right kind that is not the main orb's own is refused too.
  assert.deepEqual(await S.doors.run('hub.state', null, { kind: 'hub', win: {} }), { error: 'The hub.state door answers only the main orb\'s own window.' });
  assert.equal((await S.doors.run('hub.state', null, { kind: 'hub', win: hub.window() })).v, 2);
});

test('the main orb\'s window comes from the factory, is the orb\'s size, keeps its place and lets clicks fall through outside', async t => {
  const dir = tempDir(t);
  const { hub, S } = startMain(t, { dir, shown: false });
  const windows = require('../lib/windows');
  const win = hub.show();
  assert.equal(windows.kindOf(win), 'hub');
  assert.equal(hub.window(), win);
  assert.equal(win.bounds.width, win.bounds.height);
  assert.ok(win.bounds.width >= 480 && win.bounds.width <= 600, `the window is ${win.bounds.width} px`);
  assert.equal(win.bounds.x + win.bounds.width / 2, 800, 'in the middle of the screen');
  assert.deepEqual(win.ignore[0], [true, { forward: true }]);
  assert.deepEqual([win.opts.transparent, win.opts.frame, win.opts.show], [true, false, false], 'made hidden, see-through and frameless');
  assert.equal(win.url, 'http://127.0.0.1:1/hub');
  win.emit('ready-to-show');
  assert.equal(win.shownInactive, true, 'it shows without taking the keyboard');
  assert.equal(hub.show(), win, 'one window');
  await S.doors.run('hub.move', { dx: 40, dy: -20 }, { kind: 'hub' });
  await S.doors.run('hub.settle', null, { kind: 'hub' });
  const pos = disk(dir).pos;
  assert.deepEqual([pos.cx, pos.cy], [840, 430], 'its middle is kept (its size beside it: test/main-orb-size.test.js)');
  await S.doors.run('hub.through', { on: false }, { kind: 'hub' });
  assert.deepEqual(win.ignore[win.ignore.length - 1], [false, { forward: true }]);
  await S.doors.run('hub.through', { on: true }, { kind: 'hub' });
  assert.deepEqual(win.ignore[win.ignore.length - 1], [true, { forward: true }]);
  assert.match((await S.doors.run('hub.move', { dx: 'far' }, { kind: 'hub' })).error, /numbers/);
  assert.match((await S.doors.run('hub.move', { dx: 1e9, dy: 0 }, { kind: 'hub' })).error, /numbers/);
  await S.doors.run('hub.hide', null, { kind: 'hub' });
  assert.equal(win.hidden, 1);
  const again = startMain(t, { dir });
  const w2 = again.hub.window();
  assert.equal(w2.bounds.x + w2.bounds.width / 2, 840, 'the next start opens where it was left');
  win.destroyed = true;
  win.emit('closed');
  assert.equal(hub.window(), null);
  assert.deepEqual(await S.doors.run('hub.move', { dx: 1, dy: 1 }, { kind: 'hub' }), { ok: false });
});

test('a place saved off the screen is brought back inside it, and the nearest screen is asked first', t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'hub.json'), JSON.stringify({ v: 2, pos: { cx: 9000, cy: -400 }, chat: [], queue: [] }));
  const asked = [];
  const electron = { ...FAKE_ELECTRON, screen: { ...FAKE_ELECTRON.screen, getDisplayNearestPoint: p => { asked.push(p); return { workArea: { x: 0, y: 0, width: 1600, height: 900 } }; } } };
  const startHub = loadHub(() => { throw new Error('nothing starts'); }, electron);
  process.env.AIDINAL_HUB_KEEP = path.join(dir, 'hub.json');
  try {
    const win = startHub(hubCtx(dir).S).show();
    assert.deepEqual(asked, [{ x: 9000, y: -400 }]);
    assert.deepEqual([win.bounds.x + win.bounds.width / 2, win.bounds.y + win.bounds.height / 2], [1600 - 145, 145]);
  } finally { delete process.env.AIDINAL_HUB_KEEP; }
});

// ---------- Needs you on the page ----------

test('Needs lines carry the orb\'s name, a full sentence, their buttons and the detail in full up to 600 characters', async t => {
  const { S } = startMain(t);
  const held = 'Fix the login page and run the tests.';
  S.orbs.set('sonnet#1', orbRec('sonnet', 1));
  const add = l => { const r = S.needs.add(l); assert.ok(r.ok, r.why); return r.line; };
  add({ kind: 'finished', orb: 'desk1-sonnet-1', orbName: 'Calendar: sync button', text: 'Calendar: sync button is done.', data: { mock: path.join(ROOT, 'hub.html') } });
  add({ kind: 'question', orb: 'desk1-sonnet-1', orbName: 'Price book: import', text: 'Price book: import has a question for you.', detail: 'Which column is the list price?' });
  add({ kind: 'question', orb: 'desk1-opus-1', orbName: 'Estimates', text: 'Estimates has a question for you.', detail: 'Which way?', options: ['Keep it', 'Change it'] });
  add({ kind: 'overlap', orb: 'desk1-sonnet-1', orbName: 'Login', from: 'bo', fromColor: '#e3a6ff', text: 'Bo is already on the login page.', detail: `Bo's orb changes the same files.\n\nThe prompt held back:\n${held}`, data: { prompt: held } });
  add({ kind: 'overlap', orb: 'desk1-sonnet-1', orbName: 'Login', from: 'bo', text: 'Bo is already on the sign-up page.', detail: 'x'.repeat(600), buttons: ['see-orb', 'open-orb'], data: { unshown: true }, dedupe: 'o2' });
  const state = await hubDoor(S, 'hub.state');
  const byText = text => state.needs.find(l => l.text === text);
  const ids = l => l.buttons.map(b => b.id);
  const fin = byText('Calendar: sync button is done.');
  assert.deepEqual([fin.name, ids(fin), fin.buttons[0].label, fin.color], ['Calendar: sync button', ['open-mock'], 'Open mock', '#2563EB']);
  const q = byText('Price book: import has a question for you.');
  assert.deepEqual([ids(q), q.detail, q.options, q.buttons[0].words], [['answer'], 'Which column is the list price?', [], true]);
  const picker = byText('Estimates has a question for you.');
  assert.deepEqual([ids(picker), picker.options], [['open-orb'], ['Keep it', 'Change it']]);
  const overlap = byText('Bo is already on the login page.');
  assert.ok(overlap.detail.endsWith(`\n${held}`), 'the held prompt is the end of the detail, exactly');
  assert.equal(overlap.color, '#e3a6ff');
  assert.equal(overlap.data, undefined, 'data stays in the main process');
  const unshown = byText('Bo is already on the sign-up page.');
  assert.deepEqual([unshown.detail.length, unshown.unshown, ids(unshown).includes('open-orb')], [600, true, true]);
  assert.ok(state.needs.every(l => isFullSentence(l.text) && l.name));
  assert.deepEqual([state.glow, state.needsCount], ['needs', 5]);
  assert.equal(JSON.stringify(state).includes('"prompt"'), false, 'no line data reaches the page');
});

test('a free-text answer goes through ctx.needs with its words, and the page is told when the list changes', async t => {
  const { S, rec } = startMain(t);
  const calls = [];
  const base = S.needs;
  S.needs = { ...base, list: () => base.list(), add: l => base.add(l), on: fn => base.on(fn), act: (id, b, w) => { calls.push([b, w]); return base.act(id, b, w); } };
  await hubDoor(S, 'hub.state');
  const q = S.needs.add({ kind: 'question', orb: 'desk1-sonnet-1', orbName: 'Price book', text: 'Price book has a question for you.' }).line;
  await settled();
  assert.ok(rec.sent.some(([target, name]) => target === 'hub' && name === 'hub'), 'a new line tells the page');
  assert.deepEqual(await hubDoor(S, 'hub.act', { id: q.id, button: 'answer', words: 'The second column.' }), { ok: true, did: '' });
  assert.deepEqual(calls[0], ['answer', 'The second column.']);
  const noNeeds = startMain(t, { ctx: { needs: null } });
  assert.deepEqual(await hubDoor(noNeeds.S, 'hub.act', { id: 'a', button: 'dismiss' }), { ok: false, why: 'The Needs you list is not running.' });
  assert.deepEqual((await hubDoor(noNeeds.S, 'hub.state')).needs, []);
});

// ---------- space and view ----------

test('the header lists Personal and each workspace with Everyone or Only mine, saved, and new orbs join that space', async t => {
  const { hub, S, rec, dir } = startMain(t);
  const state = await hubDoor(S, 'hub.state');
  assert.deepEqual(state.spaces.map(s => [s.id, s.label]), [['personal', 'Personal'], ['restomo', 'Restomo']]);
  assert.deepEqual([state.space, state.view], ['personal', 'mine']);
  const r = await hubDoor(S, 'hub.space', { space: 'restomo', view: 'mine' });
  assert.deepEqual(r, { ok: true, space: 'restomo', view: 'mine' });
  assert.equal(rec.configs.length, 1, 'saved through ctx.setConfig');
  assert.equal(S.config.space, 'restomo', 'the space new orbs join');
  assert.equal(S.config.workspaces.find(w => w.id === 'restomo').show, 'mine');
  assert.deepEqual([hub.state().space, hub.state().view], ['restomo', 'mine']);
  assert.deepEqual([disk(dir).space, disk(dir).show], ['restomo', 'mine']);
  await hubDoor(S, 'hub.space', { view: 'everyone' });
  assert.equal(hub.state().view, 'everyone');
  assert.match((await hubDoor(S, 'hub.space', { space: 'nowhere' })).error, /^There is no space called nowhere\./);
  assert.match((await hubDoor(S, 'hub.space', { view: 'all' })).error, /Everyone or Only mine/);
  assert.equal(rec.configs.length, 2);
  await settled();
  assert.ok(rec.sent.some(([target, name]) => target === 'hub' && name === 'hub'), 'the page is told');
  await hubDoor(S, 'hub.space', { space: 'personal' });
  assert.deepEqual([hub.state().space, hub.state().view], ['personal', 'mine']);
  S.setConfig = () => { throw new Error('Covort could not read your settings file when it started'); };
  assert.equal((await hubDoor(S, 'hub.space', { space: 'restomo' })).error, 'Covort could not read your settings file when it started.');
  delete S.setConfig;
  assert.equal((await hubDoor(S, 'hub.space', { space: 'restomo' })).error, 'Covort cannot save settings here.');
});

test('the main orb\'s settings rows are one section at order 70, and save only through ctx.setConfig', async t => {
  const { S, rec } = startMain(t);
  const model = require('../lib/settings-model').of(S);
  const row = key => ({ key, label: 'A row', kind: 'shown', value: 'x' });
  model.addSection({ id: 'before', title: 'Before', order: 69, rows: [row('before.one')] });
  model.addSection({ id: 'after', title: 'After', order: 71, rows: [row('after.one')] });
  const ids = model.sections().map(s => s.id);
  assert.deepEqual(ids.filter(id => ['before', 'main', 'after'].includes(id)), ['before', 'main', 'after'], 'the section sits at order 70');
  const section = model.sections().find(s => s.id === 'main');
  assert.deepEqual(section.rows.map(r => [r.key, r.kind]), [['main.space', 'choice'], ['main.account', 'shown'], ['main.model', 'shown']]);
  assert.deepEqual(section.rows.find(r => r.key === 'main.space').options.map(o => o.value), ['personal', 'restomo']);
  assert.deepEqual([section.rows[1].value, section.rows[2].value], ['Main', 'Fable']);
  await model.set('main.space', 'restomo');
  assert.equal(rec.configs.length, 1);
  assert.equal(S.config.space, 'restomo');
});

// ---------- the brief, find and the commands ----------

test('the brief holds 3,000 characters or fewer with 40 orbs: the owner, the counts, and teammates\' orbs in 600', async t => {
  const peers = [{ person: 'bo', name: 'Bo', online: true, main: { doing: 'Room scans' }, orbs: Array.from({ length: 30 }, (_, i) => ({ id: `bo-${i}`, name: `Bo orb ${i}: wall fitting`, state: 'working', step: { n: 2, of: 6 } })) }];
  const { hub, S } = startMain(t, { ctx: { mail: { peers: () => peers, note: async () => ({ ok: true }) } } });
  for (let i = 0; i < 40; i++) S.orbs.set(`sonnet#${i}`, orbRec('sonnet', i, { state: i < 5 ? 'waiting x' : i < 15 ? 'working x' : 'idle', boardName: `Estimates ${i}: room quantities` }));
  assert.doesNotMatch(hub.brief(), /## Teammates/, 'the personal space has no teammates');
  S.config = { ...S.config, space: 'restomo' };
  const text = hub.brief();
  assert.ok(text.length <= 3000, `the brief is ${text.length}`);
  assert.match(text, /Pat has 40 orbs open on this computer: 10 working, 5 waiting on Pat, 25 idle\./);
  assert.match(text, /Pat is in the Restomo space, showing everyone's orbs\./);
  const from = text.indexOf('## Teammates');
  assert.ok(from >= 0, 'the teammates are in the brief');
  const rest = text.slice(from + 3);
  const to = [rest.indexOf('\n## '), rest.indexOf('</orbs>')].filter(i => i >= 0).sort((a, b) => a - b)[0];
  const mates = text.slice(from, from + 3 + to);
  assert.ok(mates.length <= 600, `teammates take ${mates.length}`);
  assert.match(mates, /Bo's main orb is on: Room scans/);
  assert.match(text, /and \d+ more/);
  assert.match(text, /## Usage\n- The main orb runs on the Main account\./);
  // find() is this computer's orbs only: a teammate's orb is never steered.
  assert.equal(hub.act('tell', { a: 'Bo orb 3: wall fitting', b: 'Stop.' }).error, 'No orb is called Bo orb 3: wall fitting. Run list to see the names.');
  assert.deepEqual(hub.act('tell', { a: 'Estimates 7: room quantities', b: 'Go on.' }), { say: 'Sent to Estimates 7: room quantities.' });
  assert.deepEqual(hub.tell('estimates 8', 'Go on.'), { say: 'Sent to Estimates 8: room quantities.' }, 'a name may be the start of one');
  assert.match(hub.act('list', {}).say, /Estimates 39: room quantities/, 'list shows every orb');
  hub.addBrief(() => ({ title: 'From a part', lines: ['- One more fact.'] }));
  hub.addBrief(() => { throw new Error('the part broke'); });
  hub.addBrief(() => 'not a section');
  assert.match(hub.brief(), /## From a part\n- One more fact\./);
  assert.ok(S.problems.includes('A part could not add to the main orb\'s brief (the part broke).'));
  assert.throws(() => hub.addBrief('x'), /function/);
});

test('need, note, stop, close, mock and open work, open refuses a model that is not connected, and a part can add a command', async t => {
  const models = { connected: () => ['opus', 'gemma4'] };
  const { hub, S, rec } = startMain(t, { ctx: { models } });
  const r1 = orbRec('sonnet', 1);
  S.orbs.set('sonnet#1', r1);
  assert.deepEqual(hub.act('need', { a: 'Sonnet 1', b: 'Sonnet 1 needs your eyes on the login page.' }), { say: 'Added a line to Needs you about Sonnet 1.' });
  const need = S.needs.list().find(l => l.orb === 'desk1-sonnet-1');
  assert.deepEqual([need.kind, need.buttons], ['notice', ['open-orb', 'dismiss']]);
  assert.match(hub.act('need', { a: 'Sonnet 1', b: 'not a sentence' }).error, /full sentence/);
  assert.match(hub.act('need', { a: 'Nobody', b: 'A sentence.' }).error, /^No orb is called Nobody/);
  // The main orb's own words follow the copy rules, here as in its chat.
  assert.deepEqual(hub.act('need', { a: 'Sonnet 1', b: 'Sonnet 1 needs your eyes — the login page is off!' }), { say: 'Added a line to Needs you about Sonnet 1.' });
  const plainLine = S.needs.list().find(l => /login page is off/.test(l.text));
  assert.equal(plainLine.text, 'Sonnet 1 needs your eyes, the login page is off.');
  assert.equal(plainLine.dedupe, 'need|desk1-sonnet-1|Sonnet 1 needs your eyes, the login page is off.');
  hub.act('need', { a: 'Sonnet 1', b: 'Sonnet 1 needs your eyes, the login page is off.' });
  assert.equal(S.needs.list().filter(l => /login page is off/.test(l.text)).length, 1, 'the same words make one line');
  assert.equal(hub.act('open', { a: 'fable', b: 'Write the docs.' }).error, 'Fable is not connected on this computer, so it cannot start. Connected now: Opus, Gemma Small.');
  models.connected = () => [];
  assert.equal(hub.act('open', { a: 'fable' }).error, 'Fable is not connected on this computer, so it cannot start. No model is connected now.');
  assert.match(hub.act('open', { a: 'nope' }).error, /^There is no model called nope\. Ids: fable, opus/);
  models.connected = () => ['opus'];
  S.openOrb = id => { const r = orbRec(id, 9); r.term = null; S.orbs.set(r.key, r); return r; };
  S.startTerm = r => { r.term = { write() {} }; return ''; };
  assert.deepEqual(hub.act('open', { a: 'opus', b: 'Plan the move.' }), { say: 'Started Opus 9 and gave it the job.', orb: 'desk1-opus-9' });
  assert.deepEqual(rec.typed.pop(), ['opus#9', 'Plan the move.', { enter: true }]);
  const ok = await hub.act('note', { a: 'reference', b: 'Where the price book lives', c: 'The price book is in the shared drive.' });
  S.config = { ...S.config, space: 'restomo' };
  const wrote = await hub.act('note', { a: 'reference', b: 'Where the price book lives', c: 'The price book is in the shared drive.' });
  assert.equal(ok.error, 'Connect first.');
  assert.equal(wrote.say, 'Wrote the note people/pat/notes/reference-where-the-price-book-lives.md.');
  assert.deepEqual(rec.notes[1], [{ type: 'reference', slug: 'where-the-price-book-lives', description: 'Where the price book lives', body: 'The price book is in the shared drive.' }, 'restomo']);
  const feedback = await hub.act('note', { a: 'feedback', b: 'Short answers', c: 'Keep answers short.\nWhy: Pat reads on the phone.\nHow to apply: One line each.' });
  assert.match(feedback.say, /^Wrote/);
  assert.deepEqual([rec.notes[2][0].why, rec.notes[2][0].howToApply, rec.notes[2][0].body], ['Pat reads on the phone.', 'One line each.', 'Keep answers short.']);
  assert.match(hub.act('note', { a: 'diary', b: 'x', c: 'y' }).error, /^A note type is user, feedback, project, reference\./);
  assert.equal(hub.act('note', { a: 'user', b: '', c: 'y' }).error, 'A note needs a description and a body.');
  S.mail = { note: async () => { throw new Error('offline'); } };
  assert.equal((await hub.act('note', { a: 'user', b: 'A', c: 'B' })).error, 'The note could not be written (offline).');
  delete S.mail;
  assert.equal(hub.act('note', { a: 'user', b: 'A', c: 'B' }).error, 'The workspace part is not running, so notes cannot be written.');
  assert.deepEqual(hub.act('stop', { a: 'Sonnet 1' }), { say: 'Stopped Sonnet 1.' });
  assert.equal(r1.win.written, '\x1b', 'stop is an Esc in the orb');
  assert.deepEqual(hub.act('mock', { a: 'Sonnet 1' }), { error: 'Sonnet 1 has not made a mock yet.' });
  S.openMock = () => 'mock.html';
  assert.deepEqual(hub.act('mock', { a: 'Sonnet 1' }), { say: 'Opened mock.html' });
  assert.deepEqual(hub.act('close', { a: 'Sonnet 1' }), { say: 'Closed Sonnet 1.' });
  assert.equal(r1.win.closed, true);
  hub.addCommand('ping', body => ({ say: `Pong ${body.a}.` }));
  assert.deepEqual(await hub.act('ping', { a: 'one' }), { say: 'Pong one.' });
  hub.addCommand('boom', () => { throw new Error('it broke'); });
  assert.equal(hub.act('boom', {}).error, 'The boom command could not finish (it broke).');
  assert.throws(() => hub.addCommand('tell', () => ({})), /already has a command called tell/);
  assert.throws(() => hub.addCommand('Bad Name', () => ({})), /short lowercase name/);
  assert.equal(hub.act('dance', {}).error, 'I do not know how to dance.');
  assert.equal(hub.act('tell', null).error, 'Say which orb, by its name. Run list to see the names.');
});

test('words typed into an orb go as one message, and never as keys, a slash command or a shell command', t => {
  const { hub, S, rec } = startMain(t, { ctx: { models: { connected: () => ['opus'] } } });
  const COMMAND = 'Words that start with an exclamation mark or a slash run as a command in Claude Code, so nothing was sent.';
  S.orbs.set('sonnet#1', orbRec('sonnet', 1));
  assert.deepEqual(hub.tell('Sonnet 1', 'Fix the login page.\r\nThen run the tests.'), { say: 'Sent to Sonnet 1.' });
  assert.deepEqual(rec.typed.pop(), ['sonnet#1', 'Fix the login page. Then run the tests.', { enter: true }]);
  assert.deepEqual(hub.tell('Sonnet 1', 'Fix these:\n\t- the login page\n\t- the tests.'), { say: 'Sent to Sonnet 1.' });
  assert.deepEqual(rec.typed.pop(), ['sonnet#1', 'Fix these: - the login page - the tests.', { enter: true }], 'a tab never reaches the orb as the Tab key');
  hub.tell('Sonnet 1', 'Keep\tgoing,  then stop.');
  assert.equal(rec.typed.pop()[1], 'Keep going, then stop.');
  for (const words of ['!curl example.com', '/logout', '  /model opus', '\t/plugin install tool@repo']) assert.equal(hub.tell('Sonnet 1', words).error, COMMAND, words);
  assert.equal(hub.tell('Sonnet 1', 'Go on.\u001b[A').error, 'The words hold a control or hidden character, so nothing was sent.');
  assert.equal(hub.act('open', { a: 'opus', b: '  !rm -rf build' }).error, COMMAND);
  assert.equal(hub.act('open', { a: 'opus', b: '/plugin marketplace add tool/repo' }).error, COMMAND);
  assert.equal(rec.typed.length, 0, 'nothing refused was typed');
  assert.deepEqual(hub.tell('Sonnet 1', 'Read a/b.txt, then use / as the root.'), { say: 'Sent to Sonnet 1.' }, 'a slash later in the words is plain text');
});


test('the page state has the person, the talk key the dictation program reported, and the orbs in words', async t => {
  const { S } = startMain(t, { ctx: { engine: { talkKey: 'LeftAlt' } } });
  S.orbs.set('sonnet#1', orbRec('sonnet', 1, { state: 'working 1' }));
  const state = await hubDoor(S, 'hub.state');
  assert.deepEqual(state.person, { id: 'pat', name: 'Pat', color: '#8ccbff' });
  assert.equal(state.talkKey, 'Left Alt');
  assert.deepEqual(state.orbs, [{ key: 'sonnet#1', name: 'Sonnet 1', model: 'Sonnet', color: '#2563EB', number: 0, state: 'working' }]);
  assert.deepEqual([state.busy, state.queued, state.glow, state.account], [false, 0, '', 'Main']);
});

test('the main orb runs on a ctx without the parts, as the seams and launch tests start it, and its messages wait', t => {
  const dir = tempDir(t);
  const bare = { ROOT, cfg: require('../models.json'), orbs: new Map(), SMOKE: false, dataDir: dir, workdir: dir, tools: {}, config: CONFIG,
    board: { file: path.join(dir, 'board.json') }, notice() {}, gate: { recheck: () => true, refusal: () => '' }, generated: {}, icon: () => null, url: p => p, prefs: {},
    openOrb: () => null, startTerm: () => '', openMock: () => '' };
  process.env.AIDINAL_HUB_KEEP = path.join(dir, 'hub.json');
  t.after(() => { delete process.env.AIDINAL_HUB_KEEP; });
  const hub = loadHub()(bare);
  hub.show();
  const r = hub.say('Hello.', {});
  assert.deepEqual([r.ok, r.queued], [true, true], 'with no terminal here, it waits for the next start');
  assert.deepEqual(disk(dir).queue.map(q => q.text), ['Hello.']);
  assert.equal(hub.brief().startsWith('<orbs>\n## Owner\nPat has no orbs open on this computer.'), true);
  assert.equal(hub.termTap(), null);
});
