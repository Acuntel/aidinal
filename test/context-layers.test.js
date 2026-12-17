'use strict';
// lib/context-files.js and the two layers of context (CTX decision 6). Only you: your instructions, what they pull in,
// This computer, your own Covort context files, What you know about <Space> (each digest), your preferences, memory and
// rules. Everyone in <Space>: the shared rules, each context file (the repo's own, each person's with "Added by <Name>"
// and their dot, and yours kept on this computer until the repo is connected), the workspace settings and notes. From
// Covort: what a <Space> orb, a personal orb and the main orb are told first, the whole <Space> context and the block.
// Everything runs on a made-up tree in a temp folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const F = require('../lib/context-files');
const T = require('../lib/context-text');

const NOW = Date.now();
const KEY = `s${'k'}-${'Qr7x'.repeat(8)}`;
const WORKSPACE = { v: 1, id: 'restomo', name: 'Restomo', members: [{ id: 'sam', name: 'Sam', color: '#8ccbff' }, { id: 'brady', name: 'Brady', color: '#e3a6ff' }] };

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

function tree(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-context-layers-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), claude = path.join(home, '.claude'), data = path.join(root, 'data');
  write(path.join(claude, 'CLAUDE.md'), 'Mine.');
  write(path.join(data, 'config.json'), '{"v":1}');
  write(path.join(data, 'context', 'personal', 'habits.md'), '# Habits\nShip small pieces.');
  write(path.join(data, 'context', 'personal', 'keys.md'), `# Keys\ntoken=${KEY}`);
  const gen = path.join(data, 'generated');
  write(path.join(gen, 'style.md'), 'Orb rules.');
  write(path.join(gen, 'hub.md'), 'Main orb rules.');
  write(path.join(gen, 'style-restomo.md'), 'Restomo orb rules.');
  write(path.join(gen, 'style-personal.md'), 'Personal orb rules.');
  write(path.join(gen, 'digest-restomo.md'), '#### Restomo\n- Know-how: Designs.');
  write(path.join(gen, 'context-restomo.md'), '## The Restomo workspace\nEverything.');
  const main = path.join(data, 'workspaces', 'restomo', 'main');
  write(path.join(main, 'workspace.json'), JSON.stringify(WORKSPACE));
  write(path.join(main, 'rules', 'shared.md'), 'Shared rules.');
  write(path.join(main, 'context', 'design.md'), '# Design\nDark glass.');
  write(path.join(main, 'context', 'Bad Name.md'), '# Bad\nA name the repo does not take.');
  write(path.join(main, 'people', 'sam', 'workspace-context', 'restomo-know-how.md'), '# Restomo know-how\nLand only with the land script.');
  write(path.join(main, 'people', 'brady', 'workspace-context', 'field.txt'), 'Field app notes.');
  write(path.join(main, 'people', 'brady', 'workspace-context', 'secret.md'), `# Creds\npassword: ${KEY}`);
  write(path.join(main, 'people', 'sam', 'notes', 'MEMORY.md'), '- A note.');
  write(path.join(data, 'context', 'pending', 'shop', 'pricing.md'), '# Pricing\nTiers.');
  const facts = {
    home, claudeDir: claude, workdir: '', ceiling: root, dataDir: data, now: NOW, orbs: [],
    spaces: [{ id: 'restomo' }, { id: 'shop' }], generated: { rules: path.join(gen, 'style.md'), hubRules: path.join(gen, 'hub.md') },
    me: { id: 'sam', name: 'Sam', color: '#8ccbff' }, adds: { personal: true, spaces: true },
  };
  return { root, data, main, facts };
}

const groupOf = (list, id) => list.groups.find(g => g.id === id);
const labels = g => g.items.map(i => i.label);

test('Only you: your instructions, This computer, your own files, what you know about each workspace, then your preferences', t => {
  const { facts, data } = tree(t);
  const g = groupOf(F.gather(facts), 'personal');
  assert.deepEqual(labels(g), ['Your instructions', 'This computer', 'Habits', 'Keys', 'What you know about Restomo', 'Your Covort preferences']);
  assert.deepEqual(g.adds, { scope: 'personal' });
  const [, computer, habits, keys, digest] = g.items;
  assert.deepEqual([computer.kind, computer.file, computer.where], ['computer', '', '']);
  assert.match(computer.id, /^[a-f0-9]{12}$/);
  assert.deepEqual(habits.own, { scope: 'personal', name: 'habits.md' });
  assert.equal(habits.file, path.join(data, 'context', 'personal', 'habits.md'));
  assert.match(habits.say, /^Every orb on this computer reads it, in every workspace\.$/);
  assert.deepEqual([keys.tag, keys.own.name], ['Left out', 'keys.md']);
  assert.match(keys.say, /^Covort leaves this file out because a line in it looks like a key, a token or a password\.$/);
  assert.equal(digest.file, path.join(data, 'generated', 'digest-restomo.md'));
  assert.match(digest.say, /^A short digest of the Restomo context\. Your orbs outside every workspace and the main orb are given it\.$/);
  assert.equal(groupOf(F.gather({ ...facts, adds: undefined }), 'personal').adds, undefined, 'no buttons unless the part says they work');
});

test('Everyone in Restomo: shared rules, the repo\'s own files, each person\'s with Added by and their dot, then settings and notes', t => {
  const { facts } = tree(t);
  const g = groupOf(F.gather(facts), 'workspace-restomo');
  assert.deepEqual(labels(g), ['Shared rules', 'Bad', 'Design', 'Restomo know-how', 'Field', 'Creds', 'Workspace settings', 'Sam\'s notes']);
  assert.deepEqual(g.adds, { scope: 'restomo', name: 'Restomo', connected: true });
  const by = Object.fromEntries(g.items.map(i => [i.label, i]));
  assert.equal(by.Design.say, 'In the repo\'s context folder. Every Restomo orb reads it.');
  assert.equal(by.Design.own, undefined, 'the repo\'s own files change only in the repo');
  assert.equal(by.Bad.tag, 'Left out');
  assert.match(by.Bad.say, /name/);
  const mine = by['Restomo know-how'];
  assert.deepEqual([mine.tag, mine.person, mine.own], ['Added by Sam', { name: 'Sam', color: '#8ccbff' }, { scope: 'restomo', name: 'people/sam/workspace-context/restomo-know-how.md', where: 'repo' }]);
  assert.equal(mine.say, 'Every Restomo orb reads it.');
  assert.deepEqual([by.Field.tag, by.Field.person, by.Field.own], ['Added by Brady', { name: 'Brady', color: '#e3a6ff' }, undefined], 'only your own files can be removed');
  assert.equal(by.Creds.tag, 'Left out');
  assert.ok(!JSON.stringify(g).includes(KEY));
});

test('a workspace not connected keeps your files on this computer, tagged so, with the buttons', t => {
  const { facts, data } = tree(t);
  const g = groupOf(F.gather(facts), 'workspace-shop');
  assert.deepEqual(labels(g), ['Pricing']);
  const [pricing] = g.items;
  assert.equal(pricing.file, path.join(data, 'context', 'pending', 'shop', 'pricing.md'));
  assert.equal(pricing.say, 'Only on this computer until Shop\'s private repo is connected.');
  assert.equal(pricing.note, pricing.say, 'the phone shows it as the note');
  assert.deepEqual([pricing.tag, pricing.person, pricing.own], ['Added by Sam', { name: 'Sam', color: '#8ccbff' }, { scope: 'shop', name: 'pending/pricing.md', where: 'pending' }]);
  assert.deepEqual(g.adds, { scope: 'shop', name: 'Shop', connected: false });
  assert.match(g.empty, /^This computer is not connected to Shop's private repo yet/);
  const none = groupOf(F.gather({ ...facts, adds: { personal: true, spaces: false } }), 'workspace-shop');
  assert.equal(none.adds, undefined, 'without the workspace part, no buttons for a workspace');
});

test('with the workspace part there, its own list is the list: its titles, its sentence for a file left out, and its ids to remove', t => {
  const { facts, main, data } = tree(t);
  const at = (...p) => path.join(main, ...p);
  const entries = [
    { id: 'context/design.md', title: 'Design system', headings: ['Dark'], rel: 'context/design.md', file: at('context', 'design.md'), by: '', byName: '', byColor: '', mine: false, pending: false, note: '', size: 20, hash: 'a', skipped: '' },
    { id: 'people/sam/workspace-context/restomo-know-how.md', title: 'Restomo know-how', file: at('people', 'sam', 'workspace-context', 'restomo-know-how.md'), by: 'sam', byName: 'Sam', byColor: '#8ccbff', mine: true, pending: false, note: '', skipped: '' },
    { id: 'people/brady/workspace-context/secret.md', title: 'secret', file: at('people', 'brady', 'workspace-context', 'secret.md'), by: 'brady', byName: 'Brady', byColor: '#e3a6ff', mine: false, pending: false, note: '', size: 0,
      skipped: 'Covort left people/brady/workspace-context/secret.md out of the Restomo context because line 2 looks like a key, a password or an email address.' },
    { id: 'x', title: 'No file' }, null,
  ];
  const shopEntries = [{ id: 'pending/pricing.md', title: 'Pricing', file: path.join(data, 'context', 'pending', 'shop', 'pricing.md'), by: 'sam', byName: 'Sam', byColor: '#8ccbff', mine: true, pending: true,
    note: 'Only on this computer until Shop\'s private repo is connected.', skipped: '' }];
  const list = F.gather({ ...facts, workspaceFiles: { restomo: entries, shop: shopEntries } });
  const g = groupOf(list, 'workspace-restomo');
  assert.deepEqual(labels(g), ['Shared rules', 'Design system', 'Restomo know-how', 'secret', 'Workspace settings', 'Sam\'s notes']);
  const by = Object.fromEntries(g.items.map(i => [i.label, i]));
  assert.deepEqual([by['Design system'].say, by['Design system'].own], ['In the repo\'s context folder. Every Restomo orb reads it.', undefined]);
  assert.deepEqual(by['Restomo know-how'].own, { scope: 'restomo', name: 'people/sam/workspace-context/restomo-know-how.md', where: 'repo' });
  assert.deepEqual([by.secret.tag, by.secret.note, by.secret.own, by.secret.person], ['Left out', entries[2].skipped, undefined, { name: 'Brady', color: '#e3a6ff' }]);
  assert.match(by.secret.say, /^Covort left people\/brady/);
  const [pricing] = groupOf(list, 'workspace-shop').items;
  assert.deepEqual([pricing.label, pricing.tag, pricing.own], ['Pricing', 'Added by Sam', { scope: 'shop', name: 'pending/pricing.md', where: 'pending' }]);
});

test('a workspace counts forty context files; the rest are left out as too many', t => {
  const { facts, main } = tree(t);
  for (let i = 0; i < 41; i += 1) write(path.join(main, 'people', 'sam', 'workspace-context', `n${String(i).padStart(2, '0')}.md`), `# N${i}\nWords.`);
  const items = groupOf(F.gather(facts), 'workspace-restomo').items;
  const used = items.filter(i => i.own && i.own.scope === 'restomo' && i.tag !== 'Left out');
  const many = items.filter(i => /more than 40/.test(i.say || ''));
  assert.ok(used.length < 41 && many.length >= 1, `${used.length} used, ${many.length} left out`);
});

test('From Covort: what a Restomo orb, a personal orb and the main orb are told first, the whole Restomo context, then the block', t => {
  const { facts, data } = tree(t);
  const g = groupOf(F.gather(facts), 'covort');
  assert.deepEqual(labels(g), ['What a Restomo orb is told first', 'What a personal orb is told first', 'What the main orb is told first', 'The whole Restomo context', 'What an orb hears about the others']);
  const by = Object.fromEntries(g.items.map(i => [i.label, i]));
  assert.equal(by['What a personal orb is told first'].file, path.join(data, 'generated', 'style-personal.md'));
  assert.equal(by['The whole Restomo context'].file, path.join(data, 'generated', 'context-restomo.md'));
  assert.match(by['The whole Restomo context'].say, /^Every Restomo context file in one place/);
  fs.rmSync(path.join(data, 'generated', 'style-personal.md'));
  const before = groupOf(F.gather(facts), 'covort').items.find(i => i.label === 'What a personal orb is told first');
  assert.equal(before.file, path.join(data, 'generated', 'style.md'), 'before a personal orb starts, the generated style.md is what one is told');
});

test('This computer reads as the words the part gives, with any key hidden; a file of yours reads as a file', t => {
  const { facts } = tree(t);
  const list = F.gather(facts);
  const computer = list.groups[0].items.find(i => i.kind === 'computer');
  const read = F.readView(computer, 0, { computerText: () => `This computer has 32 GB of memory and 8 threads.\nkey=${KEY}` });
  assert.equal(read.text, `This computer has 32 GB of memory and 8 threads.\nkey=${T.MASK}`);
  assert.equal(read.hidden, 1);
  assert.equal(F.readView(computer, 0, {}).error, F.SAY.nothing, 'nothing to say without the part');
  const habits = list.groups[0].items.find(i => i.label === 'Habits');
  assert.equal(F.readView(habits, 0).text, '# Habits\nShip small pieces.');
});

test('with no data folder there are no files of yours, no digests and no buttons, and nothing throws', t => {
  const { facts } = tree(t);
  const bare = F.gather({ ...facts, dataDir: '', spaces: [] });
  assert.deepEqual(labels(groupOf(bare, 'personal')), ['Your instructions', 'This computer', 'Your Covort preferences']);
  assert.equal(groupOf(bare, 'personal').adds, undefined);
});
