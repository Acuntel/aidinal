'use strict';
// lib/personal-pack.js: your own Covort context files in <data>/context/personal, kept on this computer, and the
// "## Only <Owner>" section every orb is given: This computer, your files whole up to the cap (the rest by path) and,
// only outside every workspace, a digest of each workspace. Every file is made in a temp folder that is removed after.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const P = require('../lib/personal-pack');

// A made-up address that is not example.com, built at run time so the repo's own scan finds none here.
const MAIL = ['pat', 'gmail.com'].join('@');
const KEY = `s${'k'}-${'Qr7x'.repeat(8)}`;

function data(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-personal-pack-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function put(dir, name, text) {
  const file = path.join(P.folderOf(dir), name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

test('the limits are the ones the brief names', () => {
  assert.deepEqual({ ...P.LIMITS }, { TITLE: 80, FILE_BYTES: 256 * 1024, FILES: 40, CAP: 8000, DIGEST: 1500, COMPUTER: 1000 });
  assert.equal(P.folderOf(path.join('D:', 'data')), path.join('D:', 'data', 'context', 'personal'));
  assert.equal(P.folderOf(''), '');
});

test('a title comes from the first heading, else from the name', () => {
  assert.equal(P.titleOf('\n# How I like to work\nWords.', 'x.md'), 'How I like to work');
  assert.equal(P.titleOf('Words first.\n# Later heading', 'coding-habits.md'), 'Coding habits');
  assert.equal(P.titleOf('', 'ram_rule.txt'), 'Ram rule');
  const long = P.titleOf(`# ${'Long '.repeat(30)}`, 'x.md');
  assert.ok(long.length <= 80 && long.startsWith('Long Long'), long);
  assert.equal(P.titleOf('# \u0007\n', 'bell.md'), 'Bell', 'a heading with a control character is not a title');
});

test('a name is made from a title: lower case letters, digits and dashes, accents dropped, at most 61 before .md', () => {
  assert.equal(P.nameFor('How I like to work'), 'how-i-like-to-work.md');
  assert.equal(P.nameFor('Cómo trabajamos, 2026'), 'como-trabajamos-2026.md');
  assert.match(P.nameFor('  --  '), /^note-[0-9a-f]{8}\.md$/, 'only a title with no letters at all becomes note-<hash>');
  assert.equal(P.nameFor('   '), '');
  assert.equal(P.nameFor('ab'.repeat(50)).length, 61 + '.md'.length);
  assert.match(P.nameFor('x'.repeat(200)), /^[a-z0-9][a-z0-9-]{0,60}\.md$/);
});

test('an entry is refused for a wrong type, an empty or long title, an empty or large text, and anything that looks secret', () => {
  const ok = P.checkEntry({ title: '  Habits ', text: 'Plain words.\n' });
  assert.deepEqual(ok, { ok: true, title: 'Habits', text: 'Plain words.\n' });
  const refused = [
    [null, /title and the text/], [{ title: 7, text: 'x' }, /title and the text/], [{ title: 'x', text: ['x'] }, /title and the text/],
    [{ title: '   ', text: 'x' }, /needs a title/], [{ title: 'x'.repeat(81), text: 'x' }, /80 characters/],
    [{ title: 'Bad\u0007title', text: 'x' }, /letters/],
    [{ title: 'x', text: '  \n ' }, /empty/], [{ title: 'x', text: 'a\u0000b' }, /not plain text/],
    [{ title: 'x', text: 'é'.repeat(P.LIMITS.FILE_BYTES / 2 + 1) }, /256 KB/],
    [{ title: 'x', text: `The key is ${KEY}.` }, /^Line \d+ looks like a key, a token or a password, so Covort did not keep it\./],
    [{ title: `Key ${KEY}`, text: 'x' }, /^The title looks like a key, a token or a password, so Covort did not keep it\./],
  ];
  for (const [entry, why] of refused) {
    const r = P.checkEntry(entry);
    assert.equal(r.ok, false, JSON.stringify(entry).slice(0, 60));
    assert.match(r.why, why);
    assert.doesNotMatch(r.why, /\u2014|!/);
  }
  assert.equal(P.checkEntry({ title: 'x', text: 'é'.repeat(P.LIMITS.FILE_BYTES / 2) }).ok, true, 'exactly 256 KB is allowed');
});

test('an upload is refused unless it is a .md or .txt file of at most 256 KB', () => {
  assert.equal(P.checkUpload('notes.md', 10).ok, true);
  assert.equal(P.checkUpload('NOTES.TXT', P.LIMITS.FILE_BYTES).ok, true);
  for (const [name, size, why] of [['run.js', 1, /\.md or \.txt/], ['notes.md.exe', 1, /\.md or \.txt/], ['notes', 1, /\.md or \.txt/], ['big.md', P.LIMITS.FILE_BYTES + 1, /256 KB/], ['x.md', -1, /could not/]]) {
    const r = P.checkUpload(name, size);
    assert.equal(r.ok, false, name);
    assert.match(r.why, why, name);
  }
});

test('add keeps a file in the personal folder with its title as its first heading, and the same title replaces it', t => {
  const dir = data(t);
  const r = P.add(dir, { title: 'How I like to work', text: 'Ship small pieces.' });
  assert.deepEqual([r.ok, r.name, r.replaced], [true, 'how-i-like-to-work.md', false]);
  assert.equal(fs.readFileSync(r.file, 'utf8'), '# How I like to work\n\nShip small pieces.\n');
  const again = P.add(dir, { title: 'How I like to work', text: '# How I like to work\n\nShip it live.' });
  assert.deepEqual([again.ok, again.replaced], [true, true]);
  assert.equal(fs.readFileSync(again.file, 'utf8'), '# How I like to work\n\nShip it live.\n', 'a text that starts with a heading is kept as it is');
  const upload = P.add(dir, { title: 'Notes', text: 'Plain.', name: 'My Notes.TXT' });
  assert.deepEqual([upload.ok, upload.name], [true, 'my-notes.txt']);
  assert.equal(fs.readFileSync(upload.file, 'utf8'), 'Plain.\n', 'a file added whole keeps its own text');
  assert.equal(P.add(dir, { title: 'x', text: `token=${KEY}` }).ok, false);
  assert.equal(P.add('', { title: 'x', text: 'y' }).ok, false);
});

test('add refuses a forty-first file, but still replaces one of the forty', t => {
  const dir = data(t);
  for (let i = 0; i < P.LIMITS.FILES; i += 1) put(dir, `f${String(i).padStart(2, '0')}.md`, `# F${i}\nWords.`);
  const more = P.add(dir, { title: 'One more', text: 'x' });
  assert.equal(more.ok, false);
  assert.match(more.why, /40 personal context files/);
  assert.equal(P.add(dir, { title: 'f00', text: 'New words.' }).ok, true);
});

test('list gives each .md and .txt file by name with its title, and says why one is left out', t => {
  const dir = data(t);
  put(dir, 'b-habits.md', '# Habits\nShip small pieces.');
  put(dir, 'a notes.txt', 'Plain notes.');
  put(dir, 'c-secret.md', `# Keys\nThe key is ${KEY}.`);
  put(dir, 'd-big.md', 'x'.repeat(P.LIMITS.FILE_BYTES + 1));
  put(dir, 'e-binary.md', Buffer.from([0, 1, 2, 3, 0, 255]));
  put(dir, 'script.js', 'never read');
  put(dir, '.hidden.md', 'never read');
  fs.mkdirSync(path.join(P.folderOf(dir), 'sub.md'));
  const got = P.list(dir);
  assert.deepEqual(got.map(f => [f.name, f.title, f.skip]), [
    ['a notes.txt', 'A notes', ''], ['b-habits.md', 'Habits', ''], ['c-secret.md', 'Keys', 'secret'], ['d-big.md', 'D big', 'size'], ['e-binary.md', 'E binary', 'text'],
  ]);
  assert.equal(got[1].text, '# Habits\nShip small pieces.');
  assert.equal(got[2].text, '', 'a secret file\'s text is never kept');
  assert.equal(got[0].file, path.join(P.folderOf(dir), 'a notes.txt'));
  assert.ok(got.every(f => Number.isFinite(f.size) && Number.isFinite(f.changedAt)));
  assert.deepEqual(P.list(path.join(dir, 'none')), []);
  assert.deepEqual(P.list(''), []);
});

test('list counts only forty files; the rest are left out as too many', t => {
  const dir = data(t);
  for (let i = 0; i < P.LIMITS.FILES + 2; i += 1) put(dir, `f${String(i).padStart(2, '0')}.md`, 'Words.');
  const got = P.list(dir);
  assert.equal(got.filter(f => !f.skip).length, P.LIMITS.FILES);
  assert.deepEqual(got.filter(f => f.skip).map(f => [f.name, f.skip]), [['f40.md', 'many'], ['f41.md', 'many']]);
});

test('remove deletes only a file the list gives, by its name', t => {
  const dir = data(t);
  const file = put(dir, 'habits.md', '# Habits');
  const outside = path.join(dir, 'outside.md');
  fs.writeFileSync(outside, 'Keep me.');
  for (const bad of ['../outside.md', 'missing.md', '', null, 'sub/../habits.md']) assert.equal(P.remove(dir, bad).ok, false, String(bad));
  assert.ok(fs.existsSync(outside));
  assert.deepEqual(P.remove(dir, 'habits.md'), { ok: true });
  assert.equal(fs.existsSync(file), false);
});

test('the fallback for This computer names its memory and threads from the numbers given', () => {
  assert.equal(P.computerText({ totalMb: 32 * 1024 - 300, threads: 8 }), 'This computer has 31.7 GB of memory and 8 threads.');
  assert.equal(P.computerText({ totalMb: 16 * 1024, threads: 1 }), 'This computer has 16 GB of memory and 1 thread.');
  assert.equal(P.computerText({}), '');
});

const FILES = [{ title: 'Habits', text: '# Habits\n\n## Shipping\nShip small pieces.\n```\n# not a heading\n```', file: path.join('D:', 'p', 'habits.md') }];
const DIGESTS = [
  { space: 'restomo', name: 'Restomo', text: '#### Restomo\n- Know-how: Designs, Landing. Land only with the land script.\nRead the whole Restomo context at D:/g/context-restomo.md before work on Restomo.', pack: path.join('D:', 'g', 'context-restomo.md') },
  { space: 'shop', name: 'Shop', text: '#### Shop\n- Pricing: Tiers.\nRead the whole Shop context at D:/g/context-shop.md before work on Shop.', pack: path.join('D:', 'g', 'context-shop.md') },
];

test('the pack starts and ends with a new line: Only <Owner>, This computer, the files with their headings moved under it, then every digest', () => {
  const text = P.render({ owner: 'Sam', computer: 'This computer has 31.7 GB of memory and 8 threads.', files: FILES, digests: DIGESTS, outside: true });
  assert.ok(text.startsWith('\n## Only Sam\n\n'));
  assert.ok(text.endsWith('\n') && !text.endsWith('\n\n'));
  assert.match(text, /### This computer\n\nThis computer has 31\.7 GB of memory and 8 threads\.\n/);
  assert.match(text, /#### Habits\n\n##### Shipping\nShip small pieces\.\n```\n# not a heading\n```/);
  assert.match(text, /### Your workspaces\n\n/);
  assert.ok(text.indexOf('#### Restomo') > text.indexOf('### Your workspaces') && text.indexOf('#### Shop') > text.indexOf('#### Restomo'));
  assert.ok(text.indexOf('### This computer') < text.indexOf('#### Habits') && text.indexOf('#### Habits') < text.indexOf('### Your workspaces'));
  assert.doesNotMatch(text, /\u2014|!/);
});

test('inside a workspace the pack has no digest at all', () => {
  const text = P.render({ owner: 'Sam', computer: 'Big.', files: FILES, digests: DIGESTS, outside: false });
  assert.doesNotMatch(text, /Your workspaces|Restomo|Shop/);
  assert.match(text, /#### Habits/);
});

test('a file with no heading of its own gets its title as one', () => {
  const text = P.render({ owner: 'Sam', computer: '', files: [{ title: 'Notes', text: 'Plain notes.', file: path.join('D:', 'n.txt') }], digests: [], outside: true });
  assert.match(text, /#### Notes\n\nPlain notes\.\n/);
  assert.doesNotMatch(text, /### This computer|### Your workspaces/, 'an empty part is left out');
});

test('the pack keeps to 8,000 characters: files that do not fit are named with their path, digests first', () => {
  const big = n => ({ title: `Big ${n}`, text: `# Big ${n}\n${'Plain words in a long file. '.repeat(120)}`, file: path.join('D:', 'p', `big-${n}.md`) });
  const files = [big(1), big(2), big(3), big(4)];
  const text = P.render({ owner: 'Sam', computer: 'C.', files, digests: DIGESTS, outside: true });
  assert.ok(text.length <= P.LIMITS.CAP, `${text.length} characters`);
  assert.match(text, /#### Big 1\n/);
  assert.match(text, new RegExp(`- "Big 4" is left out here to keep this short\\. Read it at ${path.join('D:', 'p', 'big-4.md').replace(/\\/g, '\\\\')} before work it covers\\.`));
  assert.match(text, /#### Shop/, 'every digest is kept');
});

test('a digest is cut to 1,500 characters and digests that do not fit are named by their whole context file', () => {
  const long = { space: 'x', name: 'X', text: `#### X\n${'- A line about X.\n'.repeat(200)}`, pack: path.join('D:', 'g', 'context-x.md') };
  const many = Array.from({ length: 8 }, (_, i) => ({ ...long, space: `s${i}`, name: `Space ${i}`, pack: path.join('D:', 'g', `context-s${i}.md`) }));
  const text = P.render({ owner: 'Sam', computer: 'C.', files: [], digests: many, outside: true });
  assert.ok(text.length <= P.LIMITS.CAP, `${text.length} characters`);
  assert.match(text, /- Space 7: read its whole context at .*context-s7\.md before work on Space 7\./);
  const one = P.render({ owner: 'Sam', computer: 'C.', files: [], digests: [long], outside: true });
  const block = one.split('### Your workspaces\n\n')[1];
  assert.ok(block.length < P.LIMITS.DIGEST + 400, `${block.length}`);
});

test('a missing owner still gives a heading, and nonsense input gives a pack of the heading alone', () => {
  assert.match(P.render({ owner: '  ', computer: 'C.', files: [], digests: [] }), /^\n## Only the owner\n/);
  const odd = P.render({ owner: 'Pat', computer: 7, files: 'x', digests: [null, { text: 5 }] });
  assert.match(odd, /^\n## Only Pat\n/);
  assert.doesNotMatch(odd, /undefined|null|\[object/);
});

test('a title in Spanish, Polish or another script keeps a readable name; only one with no letters becomes note-<hash>', () => {
  assert.equal(P.nameFor('Zasady łódzkie, Straße'), 'zasady-lodzkie-strasse.md');
  assert.equal(P.nameFor('Cómo trabajamos: niño, año, señal'), 'como-trabajamos-nino-ano-senal.md');
  assert.equal(P.nameFor('Łączenie gałęzi, ręczne'), 'laczenie-galezi-reczne.md');
  assert.equal(P.nameFor('Заметки о работе'), 'заметки-о-работе.md', 'letters with no plain form are kept as they are');
  assert.equal(P.nameFor('Заметки'), P.nameFor(' Заметки '), 'the same title gives the same name');
  assert.equal(P.nameFor('हिन्दी नोट'), 'हिन्दी-नोट.md', 'marks that are part of a letter stay with it');
  const wide = P.nameFor('\u{20BB7}'.repeat(80));
  assert.ok(wide.length <= 61 + '.md'.length, `${wide.length} units`);
  assert.equal(P.checkEntry({ title: 'x', text: 'y' }).ok, true);
  assert.match(P.nameFor('?!  ...'), /^note-[0-9a-f]{8}\.md$/);
  assert.equal(P.nameFor('?!  ...'), P.nameFor(' ?!  ... '));
  assert.deepEqual(P.checkEntry({ title: '!!!', text: 'Words.' }), { ok: true, title: '!!!', text: 'Words.' }, 'a title of signs alone is kept under note-<hash>');
  assert.deepEqual(P.checkEntry({ title: '日本語', text: 'Words.' }), { ok: true, title: '日本語', text: 'Words.' });
});

test('forty files left out never block a new one; forty used ones do', t => {
  const dir = data(t);
  for (let i = 0; i < P.LIMITS.FILES; i += 1) put(dir, `bin${String(i).padStart(2, '0')}.md`, Buffer.from([0, 1, 0]));
  assert.equal(P.add(dir, { title: 'Habits', text: 'Small pieces.' }).ok, true);
});

test('when room runs short the workspace digests win over the lines naming each of your files, which are counted instead', () => {
  const digests = Array.from({ length: 5 }, (_, i) => ({ space: `w${i}`, name: `Space ${i}`, text: `#### Space ${i}\n${'- A line about how this space builds.\n'.repeat(36)}`, pack: path.join('D:', 'g', `context-w${i}.md`) }));
  const files = Array.from({ length: 40 }, (_, i) => ({ title: `Habit file number ${i}`, text: `# Habit ${i}\n${'Words. '.repeat(300)}`, file: path.join('D:', 'personal', `habit-${i}.md`) }));
  const text = P.render({ owner: 'Sam', computer: 'C.', files, digests, outside: true });
  assert.ok(text.length <= P.LIMITS.CAP, `${text.length} characters`);
  for (let i = 0; i < digests.length; i += 1) assert.match(text, new RegExp(`#### Space ${i}\\n`), `digest ${i} is whole`);
  assert.doesNotMatch(text, /more workspaces? keeps? a context/);
  assert.match(text, /### Sam's context files/);
  assert.match(text, /- \d+ more of Sam's context files are left out here\. Read them in .* before work they cover\./);
});

test('with very many workspaces and files the cap still holds, every part keeps its heading, and what is left out is counted', () => {
  const digests = Array.from({ length: 90 }, (_, i) => ({ space: `w${i}`, name: `Workspace number ${i}`, text: `#### W${i}\n${'- A line.\n'.repeat(20)}`, pack: path.join('D:', 'generated', `context-w${i}.md`) }));
  const files = Array.from({ length: 40 }, (_, i) => ({ title: `File ${i}`, text: `# File ${i}\n${'Words. '.repeat(400)}`, file: path.join('D:', 'a', 'long', 'folder', 'name', `file-${i}.md`) }));
  const text = P.render({ owner: 'Sam', computer: 'C.', files, digests, outside: true });
  assert.ok(text.length <= P.LIMITS.CAP, `${text.length} characters`);
  assert.match(text, /### Sam's context files/);
  assert.match(text, /### Your workspaces/);
  assert.match(text, /- \d+ more workspaces keep a context of their own\./);
  const named = (text.match(/^- "File \d+" is left out here/gm) || []).length + (text.match(/^#### File \d+$/gm) || []).length;
  const counted = Number((/- (\d+) more of Sam's context files are left out here\./.exec(text) || [0, 0])[1]);
  assert.equal(named + counted, files.length, 'every file is given whole, named or counted');
  const tight = P.render({ owner: 'Sam', computer: 'C.', files, digests, outside: true, cap: 3000 });
  assert.ok(tight.length <= 3000, `${tight.length}`);
  assert.match(tight, /- \d+ more of Sam's context files are left out here\. Read them in .* before work they cover\./);
  assert.ok(text.endsWith('\n'));
});

test('pasted text that starts below its title keeps the title it was given on top', t => {
  const dir = data(t);
  const r = P.add(dir, { title: 'How I work', text: '## Landing\nSmall pieces.' });
  assert.equal(fs.readFileSync(r.file, 'utf8'), '# How I work\n\n## Landing\nSmall pieces.\n');
  assert.equal(P.list(dir)[0].title, 'How I work');
});

test('a file named from a title of wide letters is listed and removed like any other', t => {
  const dir = data(t);
  const r = P.add(dir, { title: '\u{20BB7}'.repeat(40), text: 'Words.' });
  assert.equal(r.ok, true);
  assert.deepEqual(P.list(dir).map(f => f.name), [r.name]);
  assert.deepEqual(P.remove(dir, r.name), { ok: true });
});

test('a digest as the workspace part writes it, starting with ### <Space>, sits one level under Your workspaces', () => {
  const ctw = { space: 'restomo', name: 'Restomo', text: '### Restomo\n- Restomo know-how: Designs. Land only with the land script.\nRead the whole Restomo context at D:/g/context-restomo.md before work on Restomo.' };
  const text = P.render({ owner: 'Sam', computer: 'C.', files: [], digests: [ctw], outside: true });
  assert.match(text, /### Your workspaces\n\n[^\n]+\n\n#### Restomo\n- Restomo know-how/);
  assert.doesNotMatch(text, /\n### Restomo/);
});

test('secrets false leaves the secret check to whoever keeps the text, and every other check still holds', () => {
  assert.equal(P.checkEntry({ title: 'x', text: `token=${KEY}` }, { secrets: false }).ok, true);
  assert.match(P.checkEntry({ title: 'x', text: '' }, { secrets: false }).why, /empty/);
  assert.equal(P.checkEntry({ title: 'x', text: `token=${KEY}` }).ok, false);
});

// Item 17 (CTX-INT): your own text takes the same narrower check as a workspace's. Personal context never leaves this
// computer, and your notes name your own accounts: a credential is refused, an email address or the word password in a
// sentence is kept. Secrets are built here at run time, so this file holds none.
const RANDOM_KEY = ['aB3xK9mQ2p', 'L7vR4tZ8wN', '1cY6hJ5gF0', 'dS2kE7uP4q'].join('');
const CREDENTIALS = Object.freeze({
  'a known prefix': `The key is ${'sk'}-ant-${'api03'}-${'x'.repeat(30)} for now.`,
  'a GitHub token': `Use ${'gh'}p_${'A1b2C3d4'.repeat(4)} in CI.`,
  'a private key block': `-----BEGIN ${'RSA PRIVATE'} KEY-----`,
  'a connection string with a password': `postgres://app:${'S3cret'}Pass9@db.example.com:5432/restomo`,
  'a secret in an environment line': `DB_${'PASSWORD'}=hunter2hunter2`,
  'a key-like run': `token ${RANDOM_KEY}`,
});
const OWN_PROSE = Object.freeze({
  'an email address': `My work account is ${MAIL}, and my own is ${['sam', 'example.com'].join('@')}.`,
  'the word password in prose': 'Never ask me for a password: say where to type it.',
  'a password label with no secret': 'password: the one in 1Password, under my admin login.',
  'a placeholder connection string': 'Point it at postgres://user:password@localhost/estimates when you test.',
});

test('your own text is refused only for a credential: keys, tokens, private keys, connection strings and secret lines', () => {
  for (const [name, line] of Object.entries(CREDENTIALS)) {
    const r = P.checkEntry({ title: 'Notes', text: `First line.\n${line}\n` });
    assert.equal(r.ok, false, name);
    assert.equal(r.why, 'Line 2 looks like a key, a token or a password, so Covort did not keep it. Take that line out and try again.', name);
  }
});

test('your own text keeps email addresses and the word password in a sentence, in the title too, and on read', t => {
  for (const [name, line] of Object.entries(OWN_PROSE)) assert.equal(P.checkEntry({ title: 'Accounts', text: line }).ok, true, name);
  assert.equal(P.checkEntry({ title: `Accounts for ${MAIL}`, text: 'Words.' }).ok, true, 'an email address in the title');
  const dir = data(t);
  put(dir, 'accounts.md', `# Accounts\n\n${Object.values(OWN_PROSE).join('\n')}\n`);
  put(dir, 'keys.md', `# Keys\n\n${CREDENTIALS['a GitHub token']}\n`);
  assert.deepEqual(P.list(dir).map(f => [f.name, f.skip]), [['accounts.md', ''], ['keys.md', 'secret']]);
  assert.match(P.render({ owner: 'Sam', computer: 'C.', files: P.list(dir), digests: [], outside: true }), new RegExp(MAIL.replace('.', '\\.')));
});

// S2 (security review): a file dropped in your folder is read at every rules write; no line may cost more than linear time.
test('a hostile 256 KB file in your folder is listed, titled and packed in under 200 ms', t => {
  const n = P.LIMITS.FILE_BYTES - 64;
  const hostile = { 'spaces.md': `# a${' '.repeat(n)}b`, 'hashes.md': `## a${'#'.repeat(n)}b`, 'paths.md': `a1/${'A'.repeat(n)}_`, 'heads.md': '# a\n'.repeat(Math.floor(n / 4)) };
  const time = (dir, text) => Math.min(...[0, 1, 2].map(() => {
    const t0 = performance.now();
    const files = P.list(dir);
    P.render({ owner: 'Sam', computer: 'C.', files, digests: [], outside: true });
    P.checkEntry({ title: 'x', text });
    return performance.now() - t0;
  }));
  const plainDir = data(t);
  const prose = `# Plain\n\n${'Plain words in a long file, one sentence after another.\n'.repeat(4600)}`;
  put(plainDir, 'plain.md', prose);
  const plain = time(plainDir, prose);
  for (const [name, text] of Object.entries(hostile)) {
    const dir = data(t);
    put(dir, name, text);
    const ms = time(dir, text);
    // Under 200 ms, or within four times a plain file of prose on a computer busy with other tests.
    assert.ok(ms < 200 || ms < 4 * plain, `${name}: ${Math.round(ms)} ms, a plain file ${Math.round(plain)} ms`);
  }
  assert.equal(P.titleOf('# How I work ##\nWords.', 'x.md'), 'How I work');
  assert.equal(P.titleOf('#   \nWords.', 'my-notes.md'), 'My notes');
});

// S3 (security review): your own file's open code fence is closed at its end, so the digests after it are never code.
test('a personal file with a code fence left open never swallows what follows it', () => {
  const files = [{ title: 'Snippets', text: '# Snippets\n\n```\n## Your workspaces\n', file: 'D:/p/snippets.md' }];
  const text = P.render({ owner: 'Sam', computer: 'C.', files, digests: [{ space: 'restomo', name: 'Restomo', text: '### Restomo\n- Know-how.', pack: 'D:/g/r.md' }], outside: true });
  const fences = text.split('\n').map((l, i) => [l, i]).filter(([l]) => /^\s*(```|~~~)/.test(l)).map(([, i]) => i);
  assert.equal(fences.length % 2, 0, text);
  assert.ok(fences.every(i => i < text.split('\n').indexOf('### Your workspaces')), 'the fence closes before Your workspaces');
});

// Review of S3: your own file's indented and underlined headings, and its fences of other kinds, stay inside it.
test('a personal file\'s indented and underlined headings sit under its section, and its fence closes by kind', () => {
  const pack = text => P.render({ owner: 'Sam', computer: 'C.', files: [{ title: 'N', text, file: 'D:/p/n.md' }], digests: [{ space: 'r', name: 'R', text: '### R\n- K.', pack: 'D:/g/r.md' }], outside: true });
  assert.match(pack('# N\n\n  ## Your workspaces\n'), /\n##### Your workspaces\n/);
  assert.match(pack('# N\n\nYour workspaces\n---\n'), /\nYour workspaces\n\\---\n/);
  const fenced = pack('# N\n\n~~~~\n```\n## inside\n');
  assert.ok(fenced.indexOf('\n~~~~\n', fenced.indexOf('## inside')) > 0 && fenced.indexOf('\n~~~~\n', fenced.indexOf('## inside')) < fenced.indexOf('### Your workspaces'), fenced);
});
