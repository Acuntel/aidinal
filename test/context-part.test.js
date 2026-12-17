'use strict';
// parts/72-context.js: the doors behind the Context section in Settings. context.list gives what every orb is told,
// context.read one part of one file with its keys hidden, context.open the file in its own editor and context.show the
// file in its folder. Every door is open only to the settings page: never the phone, an orb, the main orb or the home.
// Nothing read is logged, noticed or sent anywhere, and in the self-check nothing is ever opened.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fakeCtx } = require('../test-support/fake-ctx');
const configLib = require('../lib/config');
const settingsModel = require('../lib/settings-model');
const T = require('../lib/context-text');
const files = require('../lib/context-files');
const part = require('../parts/72-context');

const ROOT = path.join(__dirname, '..');
const KEY = `s${'k'}-${'Qr7'.repeat(9)}`;
const door = (ctx, name, payload, kind = 'settings') => ctx.doors.run(name, payload, { kind });

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

// A made-up computer in a temp folder: a Claude folder with instructions holding a key, a work folder with AGENTS.md,
// a data folder with config.json and Covort's rules, and one running orb.
function app(t, over = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-context-part-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), claude = path.join(home, '.claude'), work = path.join(home, 'work'), data = path.join(root, 'data');
  write(path.join(claude, 'CLAUDE.md'), `# Mine\nPlain words.\nkey=${KEY}\n`);
  write(path.join(work, 'AGENTS.md'), 'Agents.');
  write(path.join(data, 'config.json'), '{"v":1}');
  const rules = write(path.join(data, 'generated', 'style.md'), 'Orb rules.');
  const opened = [], shown = [];
  const config = configLib.validate({ v: 1, person: { id: 'pat', name: 'Pat', color: '#8ccbff' }, workspaces: [] }).config;
  const ctx = fakeCtx({ ROOT, config, workdir: work, dataDir: data, generated: { rules, hubRules: '', settings: '' }, orbs: new Map(), ...over.ctx });
  settingsModel.of(ctx).addSection({ id: 'look', title: 'Look', group: 'preferences', rows: [{ key: 'look.jiggle', label: 'Jiggle', kind: 'slider', min: 0, max: 1, step: 0.05, value: 0.4 }] });
  const deps = {
    home, claudeDir: claude, ceiling: root, now: () => Date.now(),
    openPath: async file => { opened.push(file); return over.openFails || ''; },
    showItemInFolder: file => { shown.push(file); },
    ...over.deps,
  };
  part.start(ctx, deps);
  return { ctx, root, claude, work, data, opened, shown };
}

const itemsOf = list => list.groups.flatMap(g => g.items);
const byLabel = (list, label) => itemsOf(list).find(i => i.label === label);

test('context.list gives the groups, Only you apart from everyone in a workspace, with where each file lives', async t => {
  const { ctx, claude, work } = app(t);
  const list = await door(ctx, 'context.list');
  assert.deepEqual(list.groups.map(g => g.title), ['Only you', 'Where your orbs work', 'Everyone in a workspace', 'From Covort']);
  assert.equal(byLabel(list, 'Your instructions').file, path.join(claude, 'CLAUDE.md'));
  assert.equal(byLabel(list, 'AGENTS.md in work').file, path.join(work, 'AGENTS.md'));
  assert.equal(list.groups[0].items.find(i => i.kind === 'prefs').label, 'Your Covort preferences');
});

test('every context door is open only to the settings page: never the phone, an orb, the main orb, the home or a viewer', async t => {
  const { ctx } = app(t);
  for (const name of ['context.list', 'context.read', 'context.open', 'context.show']) {
    for (const kind of ['phone', 'orb', 'hub', 'picker', 'viewer']) {
      assert.match((await door(ctx, name, { id: 'a'.repeat(12) }, kind)).error, /is not open to this window/, `${name} for ${kind}`);
    }
  }
  assert.deepEqual(ctx.http.routes(), [], 'no route for the loopback server or the phone');
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'web', 'phone.js'), 'utf8'), /context\.(list|read|open|show)/);
});

test('context.read gives the file with its key hidden, and nothing it read reaches a notice, a problem or a log', async t => {
  const { ctx } = app(t);
  const list = await door(ctx, 'context.list');
  const mine = byLabel(list, 'Your instructions');
  const read = await door(ctx, 'context.read', { id: mine.id });
  assert.deepEqual([read.part, read.parts, read.hidden], [0, 1, 1]);
  assert.equal(read.text, `# Mine\nPlain words.\nkey=${T.MASK}\n`);
  const said = JSON.stringify([ctx.problems, ctx.notices, ctx.calls.map(c => c.path)]);
  assert.ok(!said.includes(KEY) && !said.includes('Plain words'), said);
});

test('context.read of your preferences gives the settings in words', async t => {
  const { ctx } = app(t);
  const prefs = byLabel(await door(ctx, 'context.list'), 'Your Covort preferences');
  const read = await door(ctx, 'context.read', { id: prefs.id });
  assert.match(read.text, /^# Preferences\n\n## Look\nJiggle: 0\.4\n/);
});

test('the doors refuse a payload that is not an id from the list, with a sentence', async t => {
  const { ctx } = app(t);
  for (const bad of [null, 'abc', { id: 7 }, { id: 'XYZ' }, { id: 'a'.repeat(12), part: -1 }, { id: 'a'.repeat(12), part: 1.5 }, { id: 'a'.repeat(12), part: 1e6 }]) {
    assert.equal((await door(ctx, 'context.read', bad)).error, 'The context door needs the id of a file from the list.', JSON.stringify(bad));
  }
  assert.equal((await door(ctx, 'context.read', { id: 'a'.repeat(12) })).error, 'That file is no longer in the list, so look again.');
  assert.equal((await door(ctx, 'context.open', { id: 'b'.repeat(12) })).error, 'That file is no longer in the list, so look again.');
});

test('context.open opens the file in its own editor, and context.show shows it in its folder', async t => {
  const { ctx, opened, shown, claude, data } = app(t);
  const list = await door(ctx, 'context.list');
  const mine = byLabel(list, 'Your instructions');
  assert.deepEqual(await door(ctx, 'context.open', { id: mine.id }), { ok: true });
  assert.deepEqual(await door(ctx, 'context.show', { id: mine.id }), { ok: true });
  assert.deepEqual([opened, shown], [[path.join(claude, 'CLAUDE.md')], [path.join(claude, 'CLAUDE.md')]]);
  const prefs = byLabel(list, 'Your Covort preferences');
  await door(ctx, 'context.open', { id: prefs.id });
  assert.equal(opened[1], path.join(data, 'config.json'), 'your preferences open as the settings file');
  const missing = itemsOf(list).find(i => i.kind === 'missing');
  assert.equal((await door(ctx, 'context.open', { id: missing.id })).error, 'There is no file here yet to open.');
});

test('Open in editor never starts a program: a pulled-in file that could run is refused, and Show in folder still works', async t => {
  const { ctx, claude, opened, shown } = app(t);
  write(path.join(claude, 'CLAUDE.md'), ['Mine.', '@tools/run.js', '@tools/setup.cmd', '@tools/page.html', '@tools/notes.txt', '@tools/Makefile'].join('\n'));
  for (const name of ['run.js', 'setup.cmd', 'page.html', 'notes.txt', 'Makefile']) write(path.join(claude, 'tools', name), 'Words.');
  const list = await door(ctx, 'context.list');
  for (const name of ['run.js', 'setup.cmd', 'page.html', 'Makefile']) {
    const item = byLabel(list, `Pulled in: ${name}`);
    assert.equal((await door(ctx, 'context.open', { id: item.id })).error, part.SAY.mayRun, name);
    assert.deepEqual(await door(ctx, 'context.show', { id: item.id }), { ok: true }, name);
    assert.equal((await door(ctx, 'context.read', { id: item.id })).text, 'Words.', `${name} is still read in place`);
  }
  assert.deepEqual(opened, [], 'nothing that could run was handed to Windows to open');
  assert.equal(shown.length, 4);
  assert.deepEqual(await door(ctx, 'context.open', { id: byLabel(list, 'Pulled in: notes.txt').id }), { ok: true }, 'a text file opens');
  assert.deepEqual(opened, [path.join(claude, 'tools', 'notes.txt')]);
});

test('a file the editor cannot open says why, and an id the list no longer holds is looked up again first', async t => {
  const { ctx, claude } = app(t, { openFails: 'No application is associated with the file' });
  const list = await door(ctx, 'context.list');
  const mine = byLabel(list, 'Your instructions');
  assert.equal((await door(ctx, 'context.open', { id: mine.id })).error, 'Your editor could not open it (No application is associated with the file).');
  write(path.join(claude, 'rules', 'late.md'), 'A rule written after the list was read.');
  const late = byLabel(files.gather({ claudeDir: claude }), 'Rule: late.md');
  assert.equal((await door(ctx, 'context.read', { id: late.id })).text, 'A rule written after the list was read.', 'the part looks again for an id it does not hold');
});

test('in the self-check nothing is opened or shown, and your own Claude folder is never read', async t => {
  const { ctx, opened, shown } = app(t, { ctx: { SMOKE: true }, deps: { claudeDir: undefined, env: {} } });
  const list = await door(ctx, 'context.list');
  assert.equal(byLabel(list, 'Your instructions').kind, 'missing', 'no Claude folder is read without one named for the check');
  const rules = byLabel(list, 'What a personal orb is told first');
  assert.equal((await door(ctx, 'context.open', { id: rules.id })).error, 'The self-check never opens files.');
  assert.equal((await door(ctx, 'context.show', { id: rules.id })).error, 'The self-check never opens files.');
  assert.deepEqual([opened, shown], [[], []]);
});

test('without a Claude folder named, the personal files are in the .claude folder of the home folder, or where CLAUDE_CONFIG_DIR says', async t => {
  const own = app(t, { deps: { claudeDir: undefined, env: {} } });
  assert.equal(byLabel(await door(own.ctx, 'context.list'), 'Your instructions').file, path.join(own.claude, 'CLAUDE.md'));
  const other = path.join(own.root, 'slot');
  write(path.join(other, 'CLAUDE.md'), 'Slot words.');
  const slot = app(t, { deps: { claudeDir: undefined, env: { CLAUDE_CONFIG_DIR: other } } });
  assert.equal(byLabel(await door(slot.ctx, 'context.list'), 'Your instructions').file, path.join(other, 'CLAUDE.md'));
});

// RM3 (2026-12-16): the remote's Context reads through ctx.contextView, the doors' own look and read.
test('ctx.contextView gives the doors\' own list and read, and Your Covort preferences leaves out a private row such as a live code', async t => {
  const { ctx } = app(t);
  const code = [4, 1, 8, 2, 0, 7].map(String).join('');
  settingsModel.of(ctx).addSection({ id: 'phone', title: 'Phone', group: 'devices', rows: () => [
    { key: 'phone.enabled', label: 'Phone page', kind: 'toggle', value: true },
    { key: 'phone.code', label: 'Code', kind: 'shown', value: `${code.slice(0, 3)} ${code.slice(3)}`, private: true }] });
  assert.deepEqual(Object.keys(ctx.contextView).sort(), ['list', 'read']);
  const list = ctx.contextView.list();
  assert.deepEqual(list, await door(ctx, 'context.list'));
  const prefs = byLabel(list, 'Your Covort preferences');
  const read = ctx.contextView.read({ id: prefs.id });
  assert.deepEqual(read, await door(ctx, 'context.read', { id: prefs.id }));
  assert.match(read.text, /## Phone\nPhone page: On\n/);
  assert.ok(!read.text.includes(code.slice(0, 3)) && !read.text.includes('Code:'), 'no live code in the preferences');
  const mine = byLabel(list, 'Your instructions');
  assert.equal(ctx.contextView.read({ id: mine.id }).text, `# Mine\nPlain words.\nkey=${T.MASK}\n`, 'keys hidden, as the door hides them');
  assert.deepEqual(ctx.contextView.read({ id: 'XYZ' }), await door(ctx, 'context.read', { id: 'XYZ' }));
  assert.deepEqual(ctx.contextView.read(null), { error: 'The context door needs the id of a file from the list.' });
});
