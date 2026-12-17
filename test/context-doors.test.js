'use strict';
// parts/72-context.js, the doors that ADD context (CTX decision 2): context.add (a dialog for a .md or .txt file),
// context.paste (a title and the text, in pieces when it is long), context.remove (only your own files) and
// context.folder (your own folder in Explorer, made when missing). Each is open only to the settings page on the
// computer: never the phone, an orb, the main orb, the home or a viewer, and a paired device reaches only
// ctx.contextView's list and read. A wrong type, a size past the limits and anything that looks secret are refused with
// a sentence. The self-check never opens a dialog or a folder. CTW's ctx.workspaceContext is a stand-in.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fakeCtx } = require('../test-support/fake-ctx');
const configLib = require('../lib/config');
const P = require('../lib/personal-pack');
const part = require('../parts/72-context');

const ROOT = path.join(__dirname, '..');
// A made-up address that is not example.com, built at run time so the repo's own scan finds none here.
const MAIL = ['pat', 'gmail.com'].join('@');
const KEY = `s${'k'}-${'Qr7x'.repeat(8)}`;
const NEW_DOORS = ['context.add', 'context.paste', 'context.remove', 'context.folder'];
const door = (ctx, name, payload, kind = 'settings') => ctx.doors.run(name, payload, { kind });

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

// CTW's workspace part with the shapes it builds (parts/42-workspace-context.js), recording what it was asked. It has no
// list here, so lib/context-files.js finds the files on disk; one test gives it a list.
function workspaceStandIn(data) {
  const asked = [];
  return {
    asked,
    add: async (space, entry) => {
      asked.push(['add', space, entry]);
      if (/password: \S|sk-/.test(entry.text)) return { ok: false, why: 'Line 1 looks like a key, a token or a password, so Covort did not keep it.' };
      const pending = !fs.existsSync(path.join(data, 'workspaces', space, 'main', 'workspace.json'));
      return { ok: true, id: `${pending ? 'pending' : 'people/pat/workspace-context'}/${P.nameFor(entry.title)}`, title: entry.title, pending };
    },
    remove: async (space, id) => { asked.push(['remove', space, id]); return { ok: true }; },
    folder: space => { asked.push(['folder', space]); return path.join(data, 'workspaces', space, 'main', 'people', 'pat', 'workspace-context'); },
    spaces: () => [{ id: 'restomo', name: 'Restomo', connected: true }], digest: () => ({ text: '', file: '', hash: '' }),
  };
}

function app(t, over = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-context-doors-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), data = path.join(root, 'data');
  write(path.join(data, 'config.json'), '{"v":1}');
  const main = path.join(data, 'workspaces', 'restomo', 'main');
  if (over.connected !== false) {
    write(path.join(main, 'workspace.json'), JSON.stringify({ v: 1, id: 'restomo', name: 'Restomo', members: [{ id: 'pat', name: 'Pat', color: '#8ccbff' }, { id: 'brady', name: 'Brady', color: '#e3a6ff' }] }));
    write(path.join(main, 'people', 'pat', 'workspace-context', 'know-how.md'), '# Know-how\nLand with the land script.');
    write(path.join(main, 'people', 'brady', 'workspace-context', 'field.md'), '# Field\nPhotos stay on the job.');
  }
  const opened = [], picked = [];
  const config = configLib.validate({ v: 1, person: { id: 'pat', name: 'Pat', color: '#8ccbff' }, workspaces: [{ id: 'restomo' }] }).config;
  const wc = over.workspace === false ? undefined : workspaceStandIn(data);
  const ctx = fakeCtx({ ROOT, config, workdir: home, dataDir: data, generated: {}, orbs: new Map(), ...(wc ? { workspaceContext: wc } : {}), ...over.ctx });
  const changes = [];
  ctx.bus.on('personal-context', () => changes.push('personal'));
  part.start(ctx, {
    home, claudeDir: path.join(home, '.claude'), ceiling: root, now: () => (over.now ? over.now() : Date.now()),
    openPath: async target => { opened.push(target); return ''; },
    showItemInFolder: () => {},
    pickFile: async win => { picked.push(win); return over.pick ? over.pick() : { canceled: true, filePaths: [] }; },
    ...over.deps,
  });
  return { ctx, root, data, main, opened, picked, wc, changes };
}

const itemsOf = list => list.groups.flatMap(g => g.items);
const byLabel = async (ctx, label) => itemsOf(await door(ctx, 'context.list')).find(i => i.label === label);

test('the doors that add context are open only to the settings page, and a paired device gets only list and read', async t => {
  const { ctx } = app(t);
  for (const name of NEW_DOORS) {
    for (const kind of ['phone', 'orb', 'hub', 'picker', 'viewer', 'remote']) {
      assert.match((await door(ctx, name, { scope: 'personal', title: 'x', text: 'y' }, kind)).error, /is not open to this window/, `${name} for ${kind}`);
    }
  }
  assert.deepEqual(Object.keys(ctx.contextView).sort(), ['list', 'read'], 'the remote reads only');
  assert.deepEqual(ctx.http.routes(), [], 'no route for the loopback server or the phone');
  for (const file of ['lib/remote-routes.js', 'lib/remote-settings.js', 'web/phone-context.js', 'web/phone-settings.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), 'utf8'), /context\.(add|paste|remove|folder)\b/, file);
  }
});

test('Paste text keeps your own file in the personal folder, says so, and the rules hear of it', async t => {
  const { ctx, data, changes } = app(t);
  const r = await door(ctx, 'context.paste', { scope: 'personal', title: 'Memory rule', text: 'Check free memory before starting builds.' });
  assert.deepEqual(r, { ok: true, say: 'Saved. Every orb on this computer reads it from its next start.' });
  assert.equal(fs.readFileSync(path.join(P.folderOf(data), 'memory-rule.md'), 'utf8'), '# Memory rule\n\nCheck free memory before starting builds.\n');
  assert.deepEqual(changes, ['personal']);
  const item = await byLabel(ctx, 'Memory rule');
  assert.deepEqual(item.own, { scope: 'personal', name: 'memory-rule.md' });
  const again = await door(ctx, 'context.paste', { scope: 'personal', title: 'Memory rule', text: 'Newer words.' });
  assert.match(again.say, /^Saved over the file with the same title\./);
});

test('the doors refuse a wrong type, a long title, a large text and a secret, each with a sentence, and keep nothing', async t => {
  const { ctx, data } = app(t);
  const cases = [
    [null, /personal or one of your workspaces/], [{ scope: 'elsewhere', title: 'x', text: 'y' }, /personal or one of your workspaces/],
    [{ scope: '../x', title: 'x', text: 'y' }, /personal or one of your workspaces/], [{ scope: 7 }, /personal or one of your workspaces/],
    [{ scope: 'personal', title: 5, text: 'y' }, /title and the text/], [{ scope: 'personal', title: 'x'.repeat(81), text: 'y' }, /80 characters/],
    [{ scope: 'personal', title: 'x', text: `token=${KEY}` }, /looks like a key, a token or a password/],
    [{ scope: 'personal', title: 'x', text: 'y'.repeat(30000) }, /pieces/], [{ scope: 'personal', title: 'x', text: 'y', piece: { id: 'bad', at: 0, of: 1 } }, /pieces/],
  ];
  for (const [payload, why] of cases) {
    const r = await door(ctx, 'context.paste', payload);
    assert.match(String(r.error), why, JSON.stringify(payload).slice(0, 80));
    assert.doesNotMatch(r.error, /\u2014|!/);
  }
  assert.equal(fs.existsSync(P.folderOf(data)), false, 'nothing was kept');
  assert.ok(!JSON.stringify([ctx.problems, ctx.notices]).includes(KEY));
});

test('your own text keeps an email address and the word password in a sentence: it never leaves this computer', async t => {
  const { ctx, data } = app(t);
  const r = await door(ctx, 'context.paste', { scope: 'personal', title: 'My accounts', text: `Mail ${MAIL} today. Never ask me for a password: say where to type it.` });
  assert.deepEqual(r, { ok: true, say: 'Saved. Every orb on this computer reads it from its next start.' });
  assert.match(fs.readFileSync(path.join(P.folderOf(data), 'my-accounts.md'), 'utf8'), new RegExp(MAIL.replace('.', '\\.')));
});

test('a long text comes in pieces of at most 24,000 characters and is kept once the last one arrives; a gap starts over', async t => {
  const { ctx, data } = app(t);
  const text = `# Long notes\n${'Plain words for every orb. '.repeat(3000)}`;
  const pieces = text.match(/[\s\S]{1,24000}/g);
  assert.ok(pieces.length >= 3);
  const id = 'abcdef0123456789';
  for (let at = 0; at < pieces.length - 1; at += 1) {
    assert.deepEqual(await door(ctx, 'context.paste', { scope: 'personal', title: 'Long notes', text: pieces[at], piece: { id, at, of: pieces.length } }), { ok: true, more: true });
  }
  const last = await door(ctx, 'context.paste', { scope: 'personal', title: 'Long notes', text: pieces.at(-1), piece: { id, at: pieces.length - 1, of: pieces.length } });
  assert.equal(last.ok, true);
  assert.equal(fs.readFileSync(path.join(P.folderOf(data), 'long-notes.md'), 'utf8'), `${text.trimEnd()}\n`);
  const gap = await door(ctx, 'context.paste', { scope: 'personal', title: 'Gap', text: 'a', piece: { id: 'aaaaaaaa11', at: 1, of: 3 } });
  assert.match(gap.error, /pieces that do not fit together/);
  await door(ctx, 'context.paste', { scope: 'personal', title: 'Big', text: 'b'.repeat(24000), piece: { id: 'bbbbbbbb22', at: 0, of: 12 } });
  const over = await door(ctx, 'context.paste', { scope: 'personal', title: 'Big', text: 'b'.repeat(24000), piece: { id: 'bbbbbbbb22', at: 1, of: 12 } });
  assert.ok(over.more, 'still under 256 KB');
  for (let at = 2; at < 11; at += 1) await door(ctx, 'context.paste', { scope: 'personal', title: 'Big', text: 'b'.repeat(24000), piece: { id: 'bbbbbbbb22', at, of: 12 } });
  const end = await door(ctx, 'context.paste', { scope: 'personal', title: 'Big', text: 'b'.repeat(24000), piece: { id: 'bbbbbbbb22', at: 11, of: 12 } });
  assert.match(end.error, /256 KB/);
});

test('a draft left half sent goes stale after two minutes', async t => {
  let now = 1000;
  const { ctx } = app(t, { now: () => now });
  await door(ctx, 'context.paste', { scope: 'personal', title: 'Slow', text: 'a', piece: { id: 'cccccccc33', at: 0, of: 2 } });
  now += 3 * 60 * 1000;
  assert.match((await door(ctx, 'context.paste', { scope: 'personal', title: 'Slow', text: 'b', piece: { id: 'cccccccc33', at: 1, of: 2 } })).error, /pieces/);
});

test('Paste text to a workspace goes to its part with the title and the text, and says when everyone has it', async t => {
  const { ctx, wc } = app(t);
  const r = await door(ctx, 'context.paste', { scope: 'restomo', title: 'Restomo know-how', text: 'Land only with the land script.' });
  assert.deepEqual(r, { ok: true, say: 'Saved. Everyone in Restomo has it after the next sync, within about a minute.' });
  assert.deepEqual(wc.asked, [['add', 'restomo', { title: 'Restomo know-how', text: 'Land only with the land script.' }]]);
  assert.equal((await door(ctx, 'context.paste', { scope: 'restomo', title: 'x', text: `password: ${KEY}` })).error, 'Line 1 looks like a key, a token or a password, so Covort did not keep it.',
    'the workspace part judges a workspace\'s text, and its sentence is shown');
  assert.equal((await door(ctx, 'context.paste', { scope: 'restomo', title: 'Team', text: `Ask ${MAIL} about the field app.` })).ok, true, 'an email address is fine in a workspace\'s text');
  assert.match((await door(ctx, 'context.paste', { scope: 'personal', title: 'x', text: `password: ${KEY}` })).error, /looks like a key, a token or a password/, 'your own text is still judged here');
  assert.match((await door(ctx, 'context.paste', { scope: 'restomo', title: 'x'.repeat(81), text: 'y' })).error, /80 characters/, 'type and size are still checked before the part');
});

test('a workspace not connected keeps it on this computer, and says so, as the workspace part answers', async t => {
  const { ctx } = app(t, { connected: false });
  const r = await door(ctx, 'context.paste', { scope: 'restomo', title: 'Know-how', text: 'Words.' });
  assert.deepEqual(r, { ok: true, say: 'Saved on this computer. It goes to Restomo\'s private repo once this computer is connected.' });
  const told = app(t);
  told.wc.add = async () => ({ ok: true, id: 'pending/know-how.md', title: 'Know-how', pending: true });
  assert.match((await door(told.ctx, 'context.paste', { scope: 'restomo', title: 'Know-how', text: 'Words.' })).say, /^Saved on this computer\./, 'the part\'s pending wins');
});

test('with the workspace part\'s list, its titles show and Remove sends its id; a list that throws falls back to the files on disk', async t => {
  const { ctx, main, wc } = app(t);
  wc.list = () => [{ id: 'people/pat/workspace-context/know-how.md', title: 'How we build Restomo', file: path.join(main, 'people', 'pat', 'workspace-context', 'know-how.md'),
    by: 'pat', byName: 'Pat', byColor: '#8ccbff', mine: true, pending: false, note: '', skipped: '' }];
  const item = await byLabel(ctx, 'How we build Restomo');
  assert.equal(item.tag, 'Added by Pat');
  await door(ctx, 'context.remove', { id: item.id });
  assert.deepEqual(wc.asked.at(-1), ['remove', 'restomo', 'people/pat/workspace-context/know-how.md']);
  wc.list = () => { throw new Error('busy'); };
  assert.ok(await byLabel(ctx, 'Field'), 'the files on disk are listed instead');
  wc.folder = () => '';
  assert.equal((await door(ctx, 'context.folder', { scope: 'restomo' })).error, 'Covort could not find your folder for Restomo, so nothing was opened.');
});

test('without the workspace part a workspace takes nothing, and its group has no buttons', async t => {
  const { ctx } = app(t, { workspace: false });
  assert.match((await door(ctx, 'context.paste', { scope: 'restomo', title: 'x', text: 'y' })).error, /^Covort cannot add to the Restomo context on this computer yet\./);
  const list = await door(ctx, 'context.list');
  assert.equal(list.groups.find(g => g.id === 'workspace-restomo').adds, undefined);
  assert.deepEqual(list.groups.find(g => g.id === 'personal').adds, { scope: 'personal' });
});

test('a workspace part that refuses or fails says why', async t => {
  const { ctx, wc } = app(t);
  wc.add = async () => ({ ok: false, why: 'The private repo is busy, so try again in a minute.' });
  assert.equal((await door(ctx, 'context.paste', { scope: 'restomo', title: 'x', text: 'y' })).error, 'The private repo is busy, so try again in a minute.');
  wc.add = async () => { throw new Error('disk full'); };
  assert.equal((await door(ctx, 'context.paste', { scope: 'restomo', title: 'x', text: 'y' })).error, 'Covort could not keep it in the Restomo context (disk full).');
});

test('Add a file opens the dialog, reads the .md or .txt file picked and keeps it whole; a cancel keeps nothing', async t => {
  const pick = { file: '' };
  const { ctx, root, data, picked } = app(t, { pick: () => ({ canceled: false, filePaths: [pick.file] }) });
  pick.file = write(path.join(root, 'picked', 'Coding Habits.md'), '# Coding habits\nSmall functions.');
  const r = await door(ctx, 'context.add', { scope: 'personal' });
  assert.deepEqual(r, { ok: true, say: 'Saved. Every orb on this computer reads it from its next start.' });
  assert.equal(picked.length, 1);
  assert.equal(fs.readFileSync(path.join(P.folderOf(data), 'coding-habits.md'), 'utf8'), '# Coding habits\nSmall functions.\n');
  const refusals = [
    [write(path.join(root, 'picked', 'run.js'), 'x'), /\.md or \.txt/],
    [write(path.join(root, 'picked', 'big.md'), 'x'.repeat(P.LIMITS.FILE_BYTES + 1)), /256 KB/],
    [write(path.join(root, 'picked', 'bin.md'), Buffer.from([0, 1, 2, 0])), /not plain text/],
    [write(path.join(root, 'picked', 'keys.txt'), `token=${KEY}`), /looks like a key, a token or a password/],
    [path.join(root, 'picked', 'missing.md'), /could not read/],
  ];
  for (const [file, why] of refusals) {
    pick.file = file;
    assert.match((await door(ctx, 'context.add', { scope: 'personal' })).error, why, path.basename(file));
  }
  const cancel = app(t);
  assert.deepEqual(await door(cancel.ctx, 'context.add', { scope: 'personal' }), { canceled: true });
});

test('the self-check never opens a dialog or a folder', async t => {
  const { ctx, picked, opened } = app(t, { ctx: { SMOKE: true } });
  assert.equal((await door(ctx, 'context.add', { scope: 'personal' })).error, 'The self-check never opens a dialog.');
  assert.equal((await door(ctx, 'context.folder', { scope: 'personal' })).error, 'The self-check never opens a folder.');
  assert.deepEqual([picked, opened], [[], []]);
});

test('Open your folder makes your personal folder when missing and opens it; a workspace\'s comes from its part, only inside Covort\'s data', async t => {
  const { ctx, data, opened, wc } = app(t);
  assert.deepEqual(await door(ctx, 'context.folder', { scope: 'personal' }), { ok: true, say: 'Opened your folder. A file you put there reaches every orb on this computer at its next start.' });
  assert.ok(fs.statSync(P.folderOf(data)).isDirectory());
  const ws = await door(ctx, 'context.folder', { scope: 'restomo' });
  assert.deepEqual(ws, { ok: true, say: 'Opened your folder. A file you put there reaches everyone in Restomo at the next sync.' });
  assert.deepEqual(opened, [P.folderOf(data), wc.folder('restomo')]);
  wc.folder = () => path.join(os.tmpdir(), 'elsewhere');
  assert.match((await door(ctx, 'context.folder', { scope: 'restomo' })).error, /not one of Covort's own/);
  assert.equal(opened.length, 2);
});

test('Remove takes away only your own files: yours here, yours in the workspace; never a teammate\'s or Covort\'s', async t => {
  const { ctx, data, wc, changes } = app(t);
  await door(ctx, 'context.paste', { scope: 'personal', title: 'Habits', text: 'Small pieces.' });
  const habits = await byLabel(ctx, 'Habits');
  assert.deepEqual(await door(ctx, 'context.remove', { id: habits.id }), { ok: true, say: 'Removed.' });
  assert.equal(fs.existsSync(path.join(P.folderOf(data), 'habits.md')), false);
  assert.deepEqual(changes, ['personal', 'personal']);
  const mine = await byLabel(ctx, 'Know-how');
  assert.deepEqual(await door(ctx, 'context.remove', { id: mine.id }), { ok: true, say: 'Removed. It leaves everyone\'s Restomo context at the next sync.' });
  assert.deepEqual(wc.asked.at(-1), ['remove', 'restomo', 'people/pat/workspace-context/know-how.md'], 'by the id the workspace part takes');
  for (const label of ['Field', 'This computer', 'Your Covort preferences']) {
    const item = await byLabel(ctx, label);
    assert.match((await door(ctx, 'context.remove', { id: item.id })).error, /Only your own files can be removed/, label);
  }
  for (const bad of [null, { id: 'XYZ' }, { id: 7 }]) assert.match((await door(ctx, 'context.remove', bad)).error, /needs the id/);
});

test('This computer reads as the words the personal part gives', async t => {
  const said = 'This computer has 16 GB of memory and 4 threads.';
  const { ctx } = app(t, { ctx: { personal: { computer: () => said, packFor: () => '' } } });
  const item = await byLabel(ctx, 'This computer');
  assert.equal((await door(ctx, 'context.read', { id: item.id })).text, said);
  assert.equal(ctx.contextView.read({ id: item.id }).text, said, 'the remote reads it too, masked by its own route');
  const bare = app(t);
  const fallback = await door(bare.ctx, 'context.read', { id: (await byLabel(bare.ctx, 'This computer')).id });
  assert.match(fallback.text, /^This computer has [\d.]+ GB of memory and \d+ threads?\.$/);
});
