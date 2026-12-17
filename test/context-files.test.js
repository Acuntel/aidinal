'use strict';
// lib/context-files.js: what every orb is told, found where it lives. Your own instructions (CLAUDE.md in your Claude
// folder, the files it pulls in with @ lines, every rule file), Claude's memory for the folders orbs work in and your
// Covort preferences are Only you; each folder's CLAUDE.md and AGENTS.md, from the folders orbs work in up through the
// folders above them, carry who else has them; each workspace's shared files are Everyone in it; and Covort's own rules
// files and context block come last. Everything runs on a made-up tree in a temp folder, with a ceiling so nothing above
// it is read.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const F = require('../lib/context-files');
const T = require('../lib/context-text');

const NOW = Date.now();

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

const WORKSPACE = { v: 1, id: 'restomo', name: 'Restomo', members: [{ id: 'sam', name: 'Sam', color: '#8ccbff' }, { id: 'brady', name: 'Brady', color: '#e3a6ff' }] };

// The made-up computer: a home folder with its Claude folder, a work folder with projects, a data folder with Covort's
// generated files, two orbs and a connected workspace.
function tree(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-context-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), claude = path.join(home, '.claude'), work = path.join(home, 'work'), data = path.join(root, 'data');
  const elsewhere = path.join(home, 'elsewhere');
  write(path.join(root, 'CLAUDE.md'), 'Above the ceiling, never read.');
  write(path.join(home, 'CLAUDE.md'), 'Home words.');
  write(path.join(claude, 'CLAUDE.md'), ['Mine.', '@extra/more.md', 'See `@not-this.md` and mail pat@example.com.', '```', '@also-not.md', '```', '@~/notes.md', '@missing.md', '@extra/more.md'].join('\n'));
  write(path.join(claude, 'extra', 'more.md'), 'More, and @../deeper.md.');
  write(path.join(claude, 'deeper.md'), 'Deeper. @extra/more.md');
  write(path.join(home, 'notes.md'), 'Notes.');
  write(path.join(claude, 'rules', 'a.md'), 'Rule A.');
  write(path.join(claude, 'rules', 'sub', 'b.md'), 'Rule B.');
  write(path.join(claude, 'rules', 'skip.txt'), 'Not a rule.');
  write(path.join(claude, 'projects', F.memorySlug(work), 'memory', 'MEMORY.md'), '- One remembered line.');
  write(path.join(work, 'AGENTS.md'), 'Agents.');
  write(path.join(work, 'proj', 'CLAUDE.md'), 'Project.');
  write(path.join(work, 'proj', 'CLAUDE.local.md'), 'Local.');
  write(path.join(work, 'proj', '.claude', 'CLAUDE.md'), 'Dot project.');
  fs.mkdirSync(path.join(work, 'proj', '.git'), { recursive: true });
  fs.mkdirSync(path.join(work, 'other'), { recursive: true });
  write(path.join(work, '.hidden', 'CLAUDE.md'), 'Hidden folders are left out.');
  write(path.join(elsewhere, 'CLAUDE.md'), 'Elsewhere.');
  write(path.join(data, 'config.json'), '{"v":1}');
  const rules = write(path.join(data, 'generated', 'style.md'), 'Orb rules.');
  const hubRules = write(path.join(data, 'generated', 'hub.md'), 'Main orb rules.');
  write(path.join(data, 'generated', 'style-restomo.md'), 'Restomo orb rules.');
  const o1 = path.join(data, 'orbs', 'o1'), o2 = path.join(data, 'orbs', 'o2');
  write(path.join(o1, 'events.jsonl'), [JSON.stringify({ t: 1, e: 'session', cwd: work }), JSON.stringify({ t: 2, e: 'prompt', cwd: elsewhere }), JSON.stringify({ t: 3, e: 'pre', id: 'x' }), 'not json'].join('\n'));
  write(path.join(o1, 'context.txt'), '<aidinal>\nYou are "Estimates", one of Sam\'s orbs.\n</aidinal>');
  write(path.join(o2, 'context.txt'), '');
  const main = path.join(data, 'workspaces', 'restomo', 'main');
  write(path.join(main, 'workspace.json'), JSON.stringify(WORKSPACE));
  write(path.join(main, 'rules', 'shared.md'), 'Shared rules.');
  write(path.join(main, 'people', 'sam', 'notes', 'MEMORY.md'), '- A note.');
  write(path.join(main, 'people', 'brady', 'notes', 'MEMORY.md'), '- His note.');
  const facts = {
    home, claudeDir: claude, workdir: work, ceiling: root, dataDir: data, now: NOW,
    orbs: [{ dir: o1, name: 'Estimates' }, { dir: o2, name: 'Calendar' }],
    spaces: [{ id: 'restomo' }, { id: 'shop' }], generated: { rules, hubRules },
  };
  return { root, home, claude, work, data, elsewhere, facts };
}

const groupOf = (list, id) => list.groups.find(g => g.id === id);
const labels = g => g.items.map(i => i.label);

test('the groups come in order: Only you, where your orbs work, each workspace, and what Covort adds', t => {
  const { facts } = tree(t);
  const list = F.gather(facts);
  assert.equal(list.v, 1);
  assert.deepEqual(list.groups.map(g => [g.id, g.title]), [
    ['personal', 'Only you'], ['projects', 'Where your orbs work'], ['workspace-restomo', 'Everyone in Restomo'], ['workspace-shop', 'Everyone in Shop'], ['covort', 'From Covort'],
  ]);
  for (const g of list.groups) assert.match(g.say, /^[A-Z][^!—]*\.$/, g.id);
  const items = list.groups.flatMap(g => g.items);
  assert.equal(new Set(items.map(i => i.id)).size, items.length, 'every item has its own id');
  for (const i of items) assert.match(i.id, /^[a-f0-9]{12}$/);
  assert.deepEqual(JSON.parse(JSON.stringify(list)), list, 'only data');
  assert.ok(!items.some(i => /Above the ceiling/.test(i.label) || i.file === path.join(facts.ceiling, 'CLAUDE.md')), 'nothing at or above the ceiling');
});

test('Only you: your instructions, what they pull in, This computer, your Covort preferences, Claude\'s memory for the work folder and every rule', t => {
  const { facts, claude, home, data } = tree(t);
  const g = groupOf(F.gather(facts), 'personal');
  assert.deepEqual(labels(g), ['Your instructions', 'Pulled in: more.md', 'Pulled in: deeper.md', 'Pulled in: notes.md', 'This computer', 'Your Covort preferences', 'Claude\'s memory for work', 'Rule: a.md', 'Rule: sub/b.md']);
  const by = Object.fromEntries(g.items.map(i => [i.label, i]));
  assert.equal(by['Your instructions'].file, path.join(claude, 'CLAUDE.md'));
  assert.equal(by['Pulled in: notes.md'].file, path.join(home, 'notes.md'), 'a ~ path starts at the home folder');
  assert.equal(by['Pulled in: deeper.md'].file, path.join(claude, 'deeper.md'), 'a relative path starts at the file that pulls it in');
  assert.deepEqual([by['Your Covort preferences'].kind, by['Your Covort preferences'].file], ['prefs', path.join(data, 'config.json')]);
  for (const i of g.items.filter(x => x.kind !== 'computer')) {
    assert.equal(i.changed, 'Changed just now', i.label);
    assert.match(i.size, /^\d+ bytes?$/, i.label);
  }
});

test('Where your orbs work: each folder and the folders above it, then the projects in the work folder, each with who has it', t => {
  const { facts } = tree(t);
  const g = groupOf(F.gather(facts), 'projects');
  assert.deepEqual(g.items.map(i => [i.label, i.tag]), [
    ['AGENTS.md in work', 'Only you'],
    ['CLAUDE.md in your home folder', 'Only you'],
    ['CLAUDE.md in elsewhere', 'Only you'],
    ['CLAUDE.md in proj', 'Everyone with this repo'],
    ['CLAUDE.local.md in proj', 'Only you'],
    ['.claude/CLAUDE.md in proj', 'Everyone with this repo'],
  ]);
  assert.ok(g.items.every(i => i.say), 'each says what it is');
});

test('a workspace\'s shared files are Everyone in it; one not connected says how to connect it', t => {
  const { facts } = tree(t);
  const list = F.gather(facts);
  const restomo = groupOf(list, 'workspace-restomo');
  assert.deepEqual(labels(restomo), ['Shared rules', 'Workspace settings', 'Sam\'s notes', 'Brady\'s notes']);
  assert.match(restomo.say, /everyone in Restomo/);
  const shop = groupOf(list, 'workspace-shop');
  assert.deepEqual(shop.items, []);
  assert.match(shop.empty, /^This computer is not connected to Shop's private repo yet/);
  const none = F.gather({ ...facts, spaces: [] });
  assert.deepEqual(none.groups.filter(x => x.id.startsWith('workspace')).map(x => [x.id, x.title, x.items.length]), [['workspace', 'Everyone in a workspace', 0]]);
});

test('From Covort: the rules a workspace orb, a personal orb and the main orb start with, and the newest context block an orb was given', t => {
  const { facts } = tree(t);
  const g = groupOf(F.gather(facts), 'covort');
  assert.deepEqual(labels(g), ['What a Restomo orb is told first', 'What a personal orb is told first', 'What the main orb is told first', 'What an orb hears about the others']);
  assert.match(g.items[3].say, /^The orb "Estimates" was given this with its last message\. Each orb gets its own, at most 1,500 characters\.$/);
});

test('each orb Context names carries its own colour: the folders it works in and the context block it was given, and each person\'s notes their colour', t => {
  const { facts } = tree(t);
  const list = F.gather({ ...facts, orbs: [{ ...facts.orbs[0], color: '#ED4A78' }, { ...facts.orbs[1], color: 'url(x)' }] });
  const by = Object.fromEntries(groupOf(list, 'projects').items.map(i => [i.label, i.orbs]));
  assert.deepEqual(by['CLAUDE.md in elsewhere'], [{ name: 'Estimates', color: '#ed4a78' }]);
  assert.deepEqual(by['CLAUDE.md in your home folder'], [{ name: 'Estimates', color: '#ed4a78' }], 'a folder above where it works reaches it too');
  assert.deepEqual(by['AGENTS.md in work'], [], 'no orb works there now');
  assert.deepEqual(groupOf(list, 'covort').items[3].orbs, [{ name: 'Estimates', color: '#ed4a78' }]);
  const people = Object.fromEntries(groupOf(list, 'workspace-restomo').items.map(i => [i.label, i.person]));
  assert.deepEqual(people['Brady\'s notes'], { name: 'Brady', color: '#e3a6ff' });
  assert.equal(people['Shared rules'], undefined);
  const plain = F.gather({ ...facts, orbs: [{ dir: facts.orbs[0].dir, name: 'Estimates', color: 'url(x)' }] });
  assert.deepEqual(groupOf(plain, 'covort').items[3].orbs, [{ name: 'Estimates', color: '' }], 'a colour that is not one is left out');
});

test('where a file lives is short under the home folder, starting with ~, and whole elsewhere', t => {
  const { facts, home, data } = tree(t);
  const items = F.gather(facts).groups.flatMap(g => g.items);
  assert.equal(items.find(i => i.label === 'Your instructions').where, ['~', '.claude', 'CLAUDE.md'].join(path.sep));
  assert.equal(items.find(i => i.label === 'What a personal orb is told first').where, path.join(data, 'generated', 'style.md'));
  assert.ok(items.filter(i => !['missing', 'computer'].includes(i.kind)).every(i => typeof i.where === 'string' && i.where));
  assert.equal(F.whereOf(home, home), home, 'the home folder itself is shown whole');
  assert.equal(F.whereOf('', path.join(home, 'x.md')), path.join(home, 'x.md'));
  assert.equal(F.whereOf(home, path.join(`${home}-other`, 'x.md')), path.join(`${home}-other`, 'x.md'), 'a folder that only starts like home is not under it');
});

test('what is not there yet says so instead of being a file', t => {
  const { root } = tree(t);
  const bare = F.gather({ home: root, claudeDir: '', workdir: '', ceiling: root, dataDir: '', now: NOW, orbs: [], spaces: [], generated: {} });
  const personal = groupOf(bare, 'personal');
  assert.deepEqual(personal.items.map(i => [i.label, i.kind]), [['Your instructions', 'missing'], ['This computer', 'computer'], ['Your Covort preferences', 'prefs']]);
  assert.match(personal.items[0].note, /^You have not written any yet\./);
  assert.deepEqual(groupOf(bare, 'projects').items, []);
  assert.match(groupOf(bare, 'projects').empty, /^None of the folders/);
  const covort = groupOf(bare, 'covort');
  assert.deepEqual(covort.items.map(i => i.kind), ['missing', 'missing', 'missing']);
  assert.ok(covort.items.every(i => i.note && !i.file));
});

test('a file that goes while the list is read stays listed with no time or size, and nothing breaks', t => {
  const { facts, claude } = tree(t);
  const target = path.join(claude, 'rules', 'a.md');
  let looks = 0;
  const flaky = { ...fs, statSync: (p, ...rest) => { if (p === target && ++looks > 2) throw Object.assign(new Error('gone'), { code: 'ENOENT' }); return fs.statSync(p, ...rest); } };
  const a = F.gather(facts, { fsx: flaky }).groups[0].items.find(i => i.label === 'Rule: a.md');
  assert.deepEqual([a.kind, a.changed, a.size], ['file', '', '']);
});

test('imports: an @ after a space or at a line start, outside code, with trailing punctuation cut', () => {
  const text = ['Read @a.md, then @~/b.md.', '`@c.md` and @d/e.md', '```', '@f.md', '```', 'mail x@example.com or (@g.md)', '@h.md'].join('\n');
  assert.deepEqual(F.importsOf(text), ['a.md', '~/b.md', 'd/e.md', 'h.md']);
  assert.deepEqual(F.importsOf(null), []);
});

// A file system that records every path it is asked about and answers a share on another computer as missing, so the
// test itself never reaches the network.
function recording(paths) {
  const remote = p => /^[\\/]{2}/.test(String(p));
  const look = fn => (p, ...rest) => { paths.push(String(p)); if (remote(p)) throw Object.assign(new Error('missing'), { code: 'ENOENT' }); return fn(p, ...rest); };
  return { ...fs, statSync: look(fs.statSync), readFileSync: look(fs.readFileSync), realpathSync: look(fs.realpathSync), readdirSync: look(fs.readdirSync), openSync: look(fs.openSync) };
}

test('an @ line that names a share on another computer or a device is never followed, so listing stays on this computer', t => {
  const { facts, claude } = tree(t);
  write(path.join(claude, 'CLAUDE.md'), ['Mine.', '@//files.example.com/share/a.md', '@\\\\files.example.com\\share\\b.md', '@\\\\?\\UNC\\files.example.com\\share\\c.md', '@~/notes.md'].join('\n'));
  const paths = [];
  const personal = groupOf(F.gather(facts, { fsx: recording(paths) }), 'personal');
  assert.deepEqual(labels(personal).filter(l => l.startsWith('Pulled in')), ['Pulled in: notes.md'], 'a local import is still followed');
  assert.deepEqual(paths.filter(p => /^[\\/]{2}/.test(p)), [], 'no path on another computer or a device was looked at');
});

test('a rules folder that leads into a huge tree is walked only so far, and the list still comes back', () => {
  const top = path.join(os.tmpdir(), 'covort-context-never-made', 'claude');
  const names = Array.from({ length: 20 }, (_, i) => `d${i}`);
  let listed = 0;
  const dirStat = { isDirectory: () => true, isFile: () => false };
  const endless = {
    ...fs,
    readdirSync: () => { listed += 1; if (listed > 20000) throw new Error('runaway'); return names; },
    statSync: p => { if (p === path.join(top, 'rules') || names.includes(path.basename(p))) return dirStat; throw Object.assign(new Error('missing'), { code: 'ENOENT' }); },
    realpathSync: p => p,
  };
  const list = F.gather({ home: path.dirname(top), claudeDir: top, workdir: '', dataDir: '', orbs: [], spaces: [] }, { fsx: endless });
  assert.ok(Array.isArray(list.groups));
  assert.ok(listed <= 200, `${listed} folders were listed`);
});

test('memorySlug is the folder name Claude Code keeps a folder\'s memory under', () => {
  assert.equal(F.memorySlug(path.join(path.parse(os.tmpdir()).root, 'Work', 'my proj')), path.join(path.parse(os.tmpdir()).root, 'Work', 'my proj').replace(/[^A-Za-z0-9]/g, '-'));
  assert.equal(F.memorySlug(''), '');
});

test('lastCwd reads where an orb is working from the end of its events, and nothing when it cannot', t => {
  const { data, elsewhere } = tree(t);
  assert.equal(F.lastCwd(path.join(data, 'orbs', 'o1', 'events.jsonl')), elsewhere);
  assert.equal(F.lastCwd(path.join(data, 'orbs', 'o2', 'events.jsonl')), '');
  assert.equal(F.lastCwd(''), '');
});

// ---------- reading one ----------

test('readView gives a part of a file with its keys hidden, and the count of parts', t => {
  const { root } = tree(t);
  const key = `s${'k'}-${'Ab1'.repeat(9)}`;
  const file = write(path.join(root, 'long.md'), [...Array.from({ length: 450 }, (_, i) => `Line ${i + 1}.`), `key=${key}`].join('\n'));
  const item = { id: 'a'.repeat(12), kind: 'file', file };
  const first = F.readView(item, 0);
  assert.deepEqual([first.part, first.parts, first.lines, first.hidden], [0, 2, 451, 1]);
  assert.ok(first.text.startsWith('Line 1.\nLine 2.') && !first.text.includes(key));
  const second = F.readView(item, 1);
  assert.ok(second.text.endsWith(`key=${T.MASK}`));
  assert.equal(F.readView(item, 9).part, 1, 'a part past the end is the last one');
});

test('readView of your preferences writes them in words, and refuses what cannot be shown with a sentence', t => {
  const { root } = tree(t);
  const prefs = F.readView({ id: 'b'.repeat(12), kind: 'prefs', file: '' }, 0, { prefsText: () => '# Account\nWho you are: Sam' });
  assert.equal(prefs.text, '# Account\nWho you are: Sam');
  assert.match(F.readView({ kind: 'missing' }, 0).error, /^There is nothing to read here yet\.$/);
  assert.match(F.readView({ kind: 'file', file: path.join(root, 'gone.md') }, 0).error, /^This file is not there any more/);
  const bin = write(path.join(root, 'x.bin'), Buffer.from([1, 2, 0, 3]));
  assert.match(F.readView({ kind: 'file', file: bin }, 0).error, /^This file is not text, so open it in your editor\.$/);
  const big = { kind: 'file', file: path.join(root, 'big.md') };
  const fakeFs = { ...fs, statSync: () => ({ isFile: () => true, size: 3 * 1024 * 1024, mtimeMs: NOW }) };
  assert.match(F.readView(big, 0, { fsx: fakeFs }).error, /^This file is 3\.0 MB, more than Covort shows here, so open it in your editor\.$/);
});

test('findItem finds an item by its id in a list, and nothing for an id it does not hold', t => {
  const { facts } = tree(t);
  const list = F.gather(facts);
  const one = list.groups[0].items[0];
  assert.equal(F.findItem(list, one.id), one);
  assert.equal(F.findItem(list, 'f'.repeat(12)), null);
  assert.equal(F.findItem(null, one.id), null);
});
