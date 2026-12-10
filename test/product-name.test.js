'use strict';
// The app is called Covort wherever a person reads its name (Sam, 2026-12-09), and every name another program or a
// saved file depends on stays as it was. tools/rename-product.js does the renaming: these cases pin down what it
// changes, what it never touches, and that a second run changes nothing. The tree check fails on any Aidinal left in a
// tracked text file outside the script's keep-list, naming the file and the line.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const rename = require('../tools/rename-product.js');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'tools', 'rename-product.js');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const unchanged = text => ({ text, count: 0 });

// ---- one text

test('the whole word Aidinal becomes Covort, and an Aidinal becomes a Covort', () => {
  const cases = [
    ['Aidinal', 'Covort', 1],
    ["This page opens from Aidinal's tray menu.", "This page opens from Covort's tray menu.", 1],
    ['Updates \u00b7 Aidinal', 'Updates \u00b7 Covort', 1],
    ['<title>Aidinal settings</title>', '<title>Covort settings</title>', 1],
    ['"name": "Aidinal", "short_name": "Aidinal"', '"name": "Covort", "short_name": "Covort"', 2],
    ['speaks into an Aidinal window', 'speaks into a Covort window', 1],
    ['An Aidinal orb.', 'A Covort orb.', 1],
    ['inside an\r\nAidinal orb', 'inside a\r\nCovort orb', 1],
    ['Aidinal: approve or deny', 'Covort: approve or deny', 1],
  ];
  for (const [from, to, count] of cases) assert.deepEqual(rename.renameText(from), { text: to, count }, from);
});

test('upper-case AIDINAL and lower-case aidinal are other words and never change', () => {
  const kept = [
    'AIDINAL_ORB_DIR', 'process.env.AIDINAL_VOICE_FILE', 'x-aidinal-voice', "const COOKIE = 'aidinal_phone';", '"name": "aidinal"',
    '%APPDATA%/aidinal', 'aidinal.vbs and aidinal-quiet.vbs', 'aidinal-logo.svg', 'generated/aidinal.ahk', "path.join(os.tmpdir(), 'aidinal-smoke-')",
    'github.com/Acuntel/aidinal', '<aidinal> You are one of the orbs. </aidinal>', 'can Aidinalike', 'plan Aidinals',
  ];
  for (const text of kept) assert.deepEqual(rename.renameText(text), unchanged(text), text);
});

test('a longer word that holds Aidinal is a code name, not the product, and stays', () => {
  const kept = ['window.AidinalWater', 'root.AidinalCopy = api;', 'IsAidinal()', 'AidinalExe := A_Args[1]', "'AidinalGuardParent'",
    '\\\\?\\GLOBALROOT\\Device\\AidinalNoSuchDevice\\guard.ps1', 'Aidinal_x', 'xAidinal', 'Aidinal2'];
  for (const text of kept) assert.deepEqual(rename.renameText(text), unchanged(text), text);
});

test('the keep-list keeps the voice.json folder that LocalFlow and ptt-dictate read, however it is written', () => {
  const kept = [
    'The file is `%LOCALAPPDATA%\\Aidinal\\voice.json`.',
    'else %LOCALAPPDATA%/Aidinal/voice.json, else nothing',
    'discoveryFile: AIDINAL_VOICE_FILE, else LOCALAPPDATA/Aidinal/voice.json, else none',
    "return local ? path.join(local, 'Aidinal', 'voice.json') : '';",
    'return os.path.join(local, "Aidinal", "voice.json") if local else None',
    '"%LOCALAPPDATA%\\\\Aidinal\\\\voice.json"',
    'Join-Path $env:LocalAppData \'Aidinal\\voice.json\'',
    'the folder $env:LOCALAPPDATA\\Aidinal on this computer',
  ];
  for (const text of kept) assert.deepEqual(rename.renameText(text), unchanged(text), text);
  assert.deepEqual(rename.renameText('Aidinal writes %LOCALAPPDATA%\\Aidinal\\voice.json each time Aidinal starts.'),
    { text: 'Covort writes %LOCALAPPDATA%\\Aidinal\\voice.json each time Covort starts.', count: 2 }, 'the rest of a line is still renamed');
  assert.equal(rename.renameText('C:\\Program Files\\Aidinal\\other.json').count, 1, 'only that folder is kept');
  assert.ok(rename.KEEP.every(k => typeof k.why === 'string' && k.why.length > 20 && k.re instanceof RegExp && k.re.global), 'each entry says why');
});

test('a second rename changes nothing', () => {
  const text = 'Aidinal: an Aidinal orb.\nQuit Aidinal. %LOCALAPPDATA%\\Aidinal\\voice.json AIDINAL_DATA aidinal.vbs\n';
  const once = rename.renameText(text);
  assert.equal(once.count, 3);
  assert.deepEqual(rename.renameText(once.text), unchanged(once.text));
});

test('leftovers names each line that still says Aidinal outside the keep-list, once, from 1', () => {
  const text = 'fine\r\nAidinal and Aidinal\r\n%LOCALAPPDATA%\\Aidinal\\voice.json\r\n  an Aidinal window  \r\nAIDINAL_DATA\n';
  assert.deepEqual(rename.leftovers(text), [{ line: 2, text: 'Aidinal and Aidinal' }, { line: 4, text: 'an Aidinal window' }]);
  assert.deepEqual(rename.leftovers('Covort'), []);
});

test('a file changes byte for byte: CRLF, a byte-order mark, UTF-8 and bytes that are not UTF-8 all stay', () => {
  const bom = Buffer.from([0xEF, 0xBB, 0xBF]);
  const notUtf8 = Buffer.from([0xE9, 0x20]);
  const was = Buffer.concat([bom, Buffer.from('Updates \u00b7 Aidinal caf\u00e9\r\n', 'utf8'), notUtf8, Buffer.from('an Aidinal\r\n')]);
  const want = Buffer.concat([bom, Buffer.from('Updates \u00b7 Covort caf\u00e9\r\n', 'utf8'), notUtf8, Buffer.from('a Covort\r\n')]);
  const r = rename.renameBuffer(was);
  assert.equal(r.count, 2);
  assert.ok(r.buf.equals(want), r.buf.toString('latin1'));
});

test('pictures and other binary files are never read as text', () => {
  assert.equal(rename.isText('logo.png', Buffer.from('Aidinal')), false, 'a picture, by its type');
  assert.equal(rename.isText('icon.ico', Buffer.from('Aidinal')), false);
  assert.equal(rename.isText('data.bin', Buffer.from('Aidinal\0')), false, 'a zero byte, as git judges');
  assert.equal(rename.isText('README.md', Buffer.from('Aidinal')), true);
  assert.equal(rename.isText('aidinal.vbs', Buffer.alloc(0)), true);
});

// ---- a whole repo

const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });

function repoWith(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-rename-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  git(dir, 'init', '-q');
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
  }
  git(dir, 'add', '-f', '--', ...Object.keys(files));
  return dir;
}

const PICTURE = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D]), Buffer.from('Aidinal')]);
const SAMPLE = {
  'README.md': '# Aidinal\r\n\r\nAidinal starts from aidinal.vbs and reads AIDINAL_DATA.\r\n',
  'lib/word-feed.js': "// Aidinal finds it here.\nreturn path.join(local, 'Aidinal', 'voice.json');\n",
  'docs/a b.md': 'An Aidinal window.\n',
  'docs/caf\u00e9.md': 'Aidinal\n',
  'art/logo.png': PICTURE,
  'node_modules/pkg/index.js': "module.exports = 'Aidinal';\n",
  'tools/rename-product.js': "const OLD = 'Aidinal';\n",
  'test/product-name.test.js': "assert.equal(x, 'Aidinal');\n",
  'notes.txt': 'covort already\n',
};

function captured() {
  const out = { stdout: '', stderr: '' };
  return { out, io: { stdout: { write: s => { out.stdout += s; } }, stderr: { write: s => { out.stderr += s; } } } };
}

test('renameTree renames tracked text files and leaves pictures, node_modules and the keep-list files alone', t => {
  const dir = repoWith(t, SAMPLE);
  const result = rename.renameTree(dir);
  assert.deepEqual(result, { changed: [
    { file: 'README.md', count: 2 }, { file: 'docs/a b.md', count: 1 }, { file: 'docs/caf\u00e9.md', count: 1 }, { file: 'lib/word-feed.js', count: 1 },
  ], failed: [] });
  const now = rel => fs.readFileSync(path.join(dir, ...rel.split('/')));
  assert.equal(now('README.md').toString(), '# Covort\r\n\r\nCovort starts from aidinal.vbs and reads AIDINAL_DATA.\r\n');
  assert.equal(now('lib/word-feed.js').toString(), "// Covort finds it here.\nreturn path.join(local, 'Aidinal', 'voice.json');\n");
  assert.equal(now('docs/a b.md').toString(), 'A Covort window.\n');
  assert.ok(now('art/logo.png').equals(PICTURE), 'the picture is untouched');
  for (const rel of ['node_modules/pkg/index.js', 'tools/rename-product.js', 'test/product-name.test.js', 'notes.txt']) assert.equal(now(rel).toString(), SAMPLE[rel], rel);
  assert.deepEqual(rename.renameTree(dir), { changed: [], failed: [] }, 'a second run changes nothing');
  assert.deepEqual(rename.scan(dir), [], 'nothing is left');
});

test('scan names the file and line of each Aidinal left, outside the keep-list files', t => {
  const dir = repoWith(t, SAMPLE);
  assert.deepEqual(rename.scan(dir), [
    { file: 'README.md', line: 1, text: '# Aidinal' }, { file: 'README.md', line: 3, text: 'Aidinal starts from aidinal.vbs and reads AIDINAL_DATA.' },
    { file: 'docs/a b.md', line: 1, text: 'An Aidinal window.' }, { file: 'docs/caf\u00e9.md', line: 1, text: 'Aidinal' },
    { file: 'lib/word-feed.js', line: 1, text: '// Aidinal finds it here.' },
  ]);
});

test('scan shows a line as it is written, even one that ends in a letter outside ASCII', t => {
  const dir = repoWith(t, { 'fr.md': '  Aidinal, voilà\r\n' });
  assert.deepEqual(rename.scan(dir), [{ file: 'fr.md', line: 1, text: 'Aidinal, voilà' }]);
});

test('the command prints each changed file with its count and a sentence, and a second run says nothing is left', t => {
  const dir = repoWith(t, SAMPLE);
  const first = captured();
  assert.equal(rename.main([dir], first.io), 0);
  assert.equal(first.out.stdout, ['README.md: 2 replacements', 'docs/a b.md: 1 replacement', 'docs/caf\u00e9.md: 1 replacement',
    'lib/word-feed.js: 1 replacement', 'Changed 4 files with 5 replacements.', ''].join('\n'));
  assert.equal(first.out.stderr, '');
  const second = captured();
  assert.equal(rename.main([dir], second.io), 0);
  assert.equal(second.out.stdout, 'Nothing to change: every tracked text file already says Covort.\n');
});

test('run from the command line, the script renames the repo it is given', t => {
  const dir = repoWith(t, { 'a.md': 'Aidinal\n' });
  const run = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8', windowsHide: true });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, 'a.md: 1 replacement\nChanged 1 file with 1 replacement.\n');
  assert.equal(fs.readFileSync(path.join(dir, 'a.md'), 'utf8'), 'Covort\n');
});

test('a file that cannot be written is named, the others are still renamed, and the command answers 1', t => {
  const dir = repoWith(t, { 'a.md': 'Aidinal\n', 'b.md': 'Aidinal\n' });
  const locked = path.join(dir, 'a.md');
  fs.chmodSync(locked, 0o444);
  try {
    const run = captured();
    assert.equal(rename.main([dir], run.io), 1);
    assert.match(run.out.stderr, /^a\.md could not be renamed \(E[A-Z]+\)\.\n$/);
    assert.equal(run.out.stdout, 'b.md: 1 replacement\nChanged 1 file with 1 replacement. 1 file could not be renamed.\n');
    assert.equal(fs.readFileSync(path.join(dir, 'b.md'), 'utf8'), 'Covort\n');
  } finally {
    fs.chmodSync(locked, 0o666);
  }
});

test('a tracked file that is gone from the folder is passed over', t => {
  const dir = repoWith(t, { 'gone.md': 'Aidinal\n', 'here.md': 'Aidinal\n' });
  fs.rmSync(path.join(dir, 'gone.md'));
  assert.deepEqual(rename.renameTree(dir), { changed: [{ file: 'here.md', count: 1 }], failed: [] });
});

test('the command refuses extra words and a folder that is not a git repo, in a sentence', t => {
  const usage = captured();
  assert.equal(rename.main(['a', 'b'], usage.io), 2);
  assert.equal(rename.main(['--check'], usage.io), 2);
  assert.equal(usage.out.stderr, 'Usage: node tools/rename-product.js [repo folder]\n'.repeat(2));
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-rename-plain-'));
  t.after(() => fs.rmSync(plain, { recursive: true, force: true }));
  // Git looks no higher than the temp folder, so a repo around it cannot answer for it.
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(plain) };
  const run = spawnSync(process.execPath, [SCRIPT, plain], { encoding: 'utf8', windowsHide: true, env });
  assert.equal(run.status, 1, run.stdout);
  assert.match(run.stderr, /^Git could not list the tracked files in .+ \(.+\)\.\r?\n$/);
  assert.equal(run.stdout, '');
});

// ---- this repo

test('no tracked text file says Aidinal outside the keep-list', () => {
  const files = rename.trackedFiles(ROOT);
  assert.ok(files.length > 100, 'git ls-files listed almost nothing');
  const left = rename.scan(ROOT).map(l => `${l.file}:${l.line}: ${l.text}`);
  assert.deepEqual(left, [], `The old name is still in ${left.length} lines. Run node tools/rename-product.js, then look again:\n${left.join('\n')}`);
});

test('the voice.json folder, the package name and the data folder it gives keep the old name', () => {
  const local = path.join(os.tmpdir(), 'pat-local-app-data');
  assert.equal(require('../lib/word-feed.js').discoveryFile({ LOCALAPPDATA: local }), path.join(local, 'Aidinal', 'voice.json'));
  assert.match(read('docs/word-feed.md'), /`%LOCALAPPDATA%\\Aidinal\\voice\.json`/);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.name, 'aidinal', 'Electron keeps its data in %APPDATA%/aidinal because of this name');
  assert.equal(Object.hasOwn(pkg, 'productName'), false, 'a productName would move the data folder');
  assert.match(pkg.description, /^Covort: /);
});

const KEEP_FILES = new Set(rename.KEEP_FILES);
const textOf = () => rename.trackedFiles(ROOT).filter(f => !KEEP_FILES.has(f)).flatMap(f => {
  const buf = fs.readFileSync(path.join(ROOT, f));
  return rename.isText(f, buf) ? [[f, buf.toString('utf8')]] : [];
});

test('nothing calls app.setName, and the upper-case and lower-case names are still the old ones', () => {
  const files = textOf();
  const all = files.map(([, text]) => text).join('\n');
  assert.deepEqual(files.filter(([f, text]) => f.endsWith('.js') && /\bapp\s*\.\s*setName\s*\(/.test(text)).map(([f]) => f), [], 'app.setName would move the data folder');
  const renamedByMistake = /\bCOVORT_|x-covort|covort_phone|\bcovort\.(?:vbs|ahk)\b|covort-(?:quiet|logo|smoke)|<\/?covort>|APPDATA%?[\\/]+covort/i;
  assert.deepEqual(files.filter(([, text]) => renamedByMistake.test(text)).map(([f]) => f), []);
  const kept = ['AIDINAL_ORB_DIR', 'AIDINAL_ORB_ID', 'AIDINAL_ORB_NAME', 'AIDINAL_OWNER_NAME', 'AIDINAL_DATA', 'AIDINAL_VOICE_FILE', 'AIDINAL_USERDATA',
    'AIDINAL_SMOKE', 'x-aidinal-voice', "'aidinal_phone'", 'aidinal.ahk', 'aidinal-quiet.vbs', '<aidinal>'];
  assert.deepEqual(kept.filter(name => !all.includes(name)), [], 'every kept name is still used');
  const tracked = new Set(rename.trackedFiles(ROOT));
  assert.deepEqual(['aidinal.vbs', 'aidinal-quiet.vbs', 'aidinal-logo.svg', 'icon.svg'].filter(f => !tracked.has(f)), [], 'file names stay');
});

test('the dictation fixes map mis-hearings of Covort and never a real word', () => {
  const words = JSON.parse(read('box/words.json'));
  const heard = Object.keys(words);
  assert.deepEqual(heard.filter(k => words[k] === 'Covort').sort(), ['Co vort', 'Co-vort', 'Cuvort', 'Kovort']);
  assert.deepEqual(heard.filter(k => /^aid/i.test(k) || /aidinal/i.test(words[k])), [], 'the old name is gone from the list');
  for (const real of ['cavort', 'covert', 'covet', 'cohort']) assert.equal(heard.some(k => k.toLowerCase() === real), false, `${real} is a real word`);
});

test('the logo and the icon are called Covort for screen readers', () => {
  for (const file of ['aidinal-logo.svg', 'icon.svg']) {
    const svg = read(file);
    assert.match(svg, /^<svg\b[^>]*\baria-label="Covort"/, file);
    assert.match(svg, /<title>Covort<\/title>/, file);
  }
  assert.doesNotMatch(read('aidinal-logo.svg'), /<text\b/, 'the wordmark is drawn, as the old one was');
});
