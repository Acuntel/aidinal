'use strict';
// No tracked file holds a literal user folder path. Windows, Git Bash, macOS, Linux, WSL and Claude Code's
// project folder forms are all checked, with one or more separators so JSON-escaped paths match too.
// Only the placeholder names example, Public and Default are allowed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { scrub, findProblems } = require('../tools/scrub-fixture.js');

const ROOT = path.resolve(__dirname, '..');
const ALLOWED_NAMES = new Set(['example', 'public', 'default']);
const BINARY_SNIFF = 8000;

// The seven files P01 cleans in wave 1. Their findings are reported as PENDING, not failures. P18 empties this list.
const PENDING = new Set(['main.js', 'hub.js', 'models.json', 'hub.md', 'style.md', 'settings.json', 'box/lib.js']);

const NAME = '([A-Za-z0-9][A-Za-z0-9._-]*)';
const SEP = '[\\\\/]+';
const URL_SEP = '(?:[\\\\/]|%2F|%5C)+';
const FORMS = [
  { form: 'drive', re: new RegExp(`[A-Za-z](?::|%3A)${URL_SEP}users${URL_SEP}${NAME}`, 'gi') },
  { form: 'git-bash', re: new RegExp(`(?<![A-Za-z0-9])${SEP}[A-Za-z]${SEP}Users${SEP}${NAME}`, 'g') },
  { form: 'mount', re: new RegExp(`${SEP}(?:mnt|cygdrive)${SEP}[A-Za-z]${SEP}users${SEP}${NAME}`, 'gi') },
  { form: 'mac', re: new RegExp(`(?<![A-Za-z0-9._~%-])${SEP}Users${SEP}${NAME}`, 'g') },
  { form: 'linux', re: new RegExp(`(?<![A-Za-z0-9._~%-])${SEP}home${SEP}${NAME}`, 'g') },
  { form: 'wsl', re: new RegExp(`${SEP}wsl(?:\\.localhost|\\$)${SEP}[^\\\\/\\s"'<>]+${SEP}home${SEP}${NAME}`, 'gi') },
  { form: 'claude-project', re: /(?<![A-Za-z0-9])[A-Za-z]--Users-([A-Za-z0-9]+)/g },
  { form: 'claude-project', re: /(?<=[\\/])(?:-(?:mnt|cygdrive)-[A-Za-z]-[Uu]sers|--wsl-[A-Za-z0-9-]*?-home|-home|-Users)-([A-Za-z0-9]+)(?=[-\\/])/g },
];

function userPaths(text) {
  const hits = [];
  for (const { form, re } of FORMS) {
    for (const m of text.matchAll(re)) {
      if (!ALLOWED_NAMES.has(m[1].toLowerCase())) hits.push({ form, found: m[0] });
    }
  }
  return hits;
}

function trackedTextFiles() {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  return out.split('\0').filter(Boolean).filter(file => {
    const full = path.join(ROOT, file);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return false;
    return !fs.readFileSync(full).subarray(0, BINARY_SNIFF).includes(0);
  });
}

function scanFile(file) {
  const lines = fs.readFileSync(path.join(ROOT, file), 'utf8').split(/\r?\n/);
  const found = [];
  lines.forEach((line, i) => {
    for (const hit of userPaths(line)) found.push(`${file}:${i + 1} ${hit.form} ${hit.found}`);
  });
  return found;
}

// Paths are built from parts at run time, so this file holds none.
const winPath = (name, ...rest) => ['C:', 'Users', name, ...rest].join('\\');

test('each user path form is caught, with one or many separators', () => {
  const name = 'pat';
  const samples = [
    winPath(name, 'Claude', 'aidinal'),
    winPath(name).replace(/\\/g, '/'),
    JSON.stringify({ cwd: winPath(name, 'x') }),
    ['', 'c', 'Users', name, 'dev'].join('/'),
    ['', 'Users', name, 'dev'].join('/'),
    ['', 'home', name, '.claude'].join('/'),
    `file://${['', 'home', name].join('/')}`,
    ['', '', 'wsl.localhost', 'Ubuntu', 'home', name].join('\\'),
    ['C--Users', name, 'Claude-aidinal'].join('-'),
    winPath(name.toUpperCase()).toLowerCase().replace('c:', 'D:'),
    ...mountsAndProjects(name),
  ];
  for (const sample of samples) assert.ok(userPaths(sample).length > 0, `missed ${sample}`);
});

// WSL and Cygwin mounts of a Windows profile, URL-encoded drives, and Claude Code's project folders for Linux,
// macOS, WSL mounts and WSL shares: one sample each, built from parts.
function mountsAndProjects(name) {
  const dashed = name.replace(/[^A-Za-z0-9]/g, '-');
  const projects = folder => ['', 'srv', 'claude', 'projects', folder, 's.jsonl'].join('/');
  return [
    ['', 'mnt', 'c', 'Users', name, 'dev'].join('/'),
    ['', 'cygdrive', 'c', 'Users', name].join('/'),
    ['', '', 'wsl.localhost', 'Ubuntu', 'mnt', 'c', 'Users', name, 'dev'].join('\\'),
    `file:///c%3A/Users/${name}/dev`,
    `vscode://file/c%3A%5CUsers%5C${name}%5Cdev`,
    projects(['', 'home', dashed, 'restoration', 'one'].join('-')),
    projects(['', 'Users', dashed].join('-')),
    projects(['', 'mnt', 'c', 'Users', dashed, 'dev'].join('-')),
    projects(['', '', 'wsl', 'localhost', 'Ubuntu', 'home', dashed, 'dev'].join('-')),
  ];
}

test('placeholders, variables and web addresses are not user paths', () => {
  const samples = [
    winPath('example', 'Claude'), winPath('Public', 'Desktop'), winPath('Default'),
    '%USERPROFILE%\\PCSetup\\asc.ps1', '$env:USERPROFILE\\.claude', 'C:\\Users\\<name>\\x', 'C:\\Users\\%USERNAME%',
    'https://example.com/home/feed', 'https://api.github.com/users/octocat', '~/.claude/settings.json',
    ['C--Users', 'example', 'Claude'].join('-'), 'node C:/Program Files/nodejs/node.exe',
    ...mountsAndProjects('example'), ['', 'mnt', 'c', 'Users', 'Public', 'x'].join('/'), 'file:///c%3A/Users/%USERNAME%/x',
    'the-home-page and the-Users-list', 'https://example.com/docs/-home-', ['', 'srv', '-home-'].join('/'),
  ];
  for (const sample of samples) assert.deepEqual(userPaths(sample), [], `flagged ${sample}`);
});

test('no tracked file holds a user path outside PENDING', t => {
  const files = trackedTextFiles();
  assert.ok(files.length > 10, 'git ls-files listed almost nothing');
  const failures = [];
  for (const file of files) {
    const found = scanFile(file);
    if (PENDING.has(file)) {
      for (const line of found) t.diagnostic(`PENDING ${line}`);
      continue;
    }
    failures.push(...found);
  }
  t.diagnostic(`scanned ${files.length} tracked text files`);
  assert.deepEqual(failures, [], `user paths found:\n${failures.join('\n')}`);
});

test('PENDING files are reported until P01 cleans them', async t => {
  const tracked = new Set(trackedTextFiles());
  for (const file of PENDING) {
    if (!tracked.has(file)) {
      t.diagnostic(`PENDING lists ${file}, which is not tracked now; P18 drops it`);
      continue;
    }
    const found = scanFile(file);
    if (!found.length) t.diagnostic(`PENDING lists ${file}, which is clean now; P18 drops it`);
    await t.test(`PENDING ${file}`, { todo: 'P01 cleans this file; P18 empties PENDING' }, () => {
      assert.deepEqual(found, []);
    });
  }
});

function pathsFor(name) {
  const dashed = name.replace(/[^A-Za-z0-9]/g, '-');
  const project = (home, folder) => [...home, '.claude', 'projects', folder, 's.jsonl'].join('/');
  return [
    winPath(name, 'Claude', 'aidinal'),
    winPath(name, 'AppData', 'Local', 'Temp', 'claude', 'tasks', 'b1.output'),
    winPath(name).replace(/\\/g, '/'),
    ['', 'c', 'Users', name, 'dev', 'restomo'].join('/'),
    ['', 'Users', name, 'dev'].join('/'),
    ['', 'home', name, 'work'].join('/'),
    ['', '', 'wsl.localhost', 'Ubuntu', 'home', name, 'repo'].join('\\'),
    `${winPath(name, '.claude', 'projects', `C--Users-${dashed}-Claude`)}\\s.jsonl`,
    ['', 'mnt', 'c', 'Users', name, 'dev'].join('/'),
    ['', 'cygdrive', 'c', 'Users', name, 'dev'].join('/'),
    ['', '', 'wsl.localhost', 'Ubuntu', 'mnt', 'c', 'Users', name, 'repo'].join('\\'),
    `file:///c%3A/Users/${name}/dev`,
    project(['', 'home', name], ['', 'home', dashed, 'restoration', 'one'].join('-')),
    project(['', 'Users', name], ['', 'Users', dashed, 'dev'].join('-')),
    project(['', 'home', name], ['', 'mnt', 'c', 'Users', dashed, 'dev'].join('-')),
    `${winPath(name, '.claude', 'projects', ['', '', 'wsl', 'localhost', 'Ubuntu', 'home', dashed, 'dev'].join('-'))}\\s.jsonl`,
  ];
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The name is still there as a folder name, plain or in Claude Code's dashed project form.
function nameSurvives(text, name) {
  const forms = [name, name.replace(/[^A-Za-z0-9]/g, '-')];
  return forms.some(form => new RegExp(`[\\\\/-]${escapeRe(form)}(?=[\\\\/"-]|$)`).test(text));
}

test('scrub-fixture output never holds a user path, in values, keys or JSON text', () => {
  const names = ['pat', 'jo.ann', 'Sam_G', 'x1', 'Lee Ann'];
  for (const name of names) {
    for (const p of pathsFor(name)) {
      const record = { cwd: p, transcript_path: p, tool_input: { command: `cd "${p}" && ls`, files: [p] }, [p]: { note: `see ${p} now` } };
      const out = scrub(record);
      const text = JSON.stringify(out);
      assert.deepEqual(userPaths(text), [], `left a path for ${JSON.stringify(p)}: ${text}`);
      assert.equal(nameSurvives(JSON.stringify(Object.values(out)), name), false, `the name ${name} survived: ${text}`);
      assert.equal(nameSurvives(JSON.stringify(Object.keys(out)), name), false, `the name ${name} survived in a key: ${text}`);
    }
  }
});

test('scrub-fixture swaps the name in WSL and Cygwin mounts and in Linux and macOS project folders', () => {
  const mount = ['', 'mnt', 'c', 'Users', 'pat', 'dev'].join('/');
  assert.equal(scrub({ cwd: mount }).cwd, ['', 'mnt', 'c', 'Users', 'example', 'dev'].join('/'));
  const cygwin = ['', 'cygdrive', 'c', 'Users', 'pat'].join('/');
  assert.equal(scrub({ cwd: cygwin }).cwd, ['', 'cygdrive', 'c', 'Users', 'example'].join('/'));
  const transcript = ['', 'home', 'pat', '.claude', 'projects', ['', 'home', 'pat', 'restoration', 'one'].join('-'), 's.jsonl'].join('/');
  const clean = ['', 'home', 'example', '.claude', 'projects', ['', 'home', 'example', 'restoration', 'one'].join('-'), 's.jsonl'].join('/');
  assert.equal(scrub({ transcript_path: transcript }).transcript_path, clean);
  const encoded = (name, ...rest) => ['vscode://file/c%3A', 'Users', name, 'dev', ...rest].join('%5C');
  assert.equal(scrub({ uri: encoded('pat') }).uri, encoded('example'));
  // A name with a space is encoded too, and it ends at the first encoded separator.
  const spaced = encodeURIComponent('Lee Ann');
  assert.equal(scrub({ uri: encoded(spaced) }).uri, encoded('example'));
  assert.equal(scrub({ uri: encoded(spaced, 'restomo') }).uri, encoded('example', 'restomo'));
});

test('scrub-fixture handles a folder name longer than any file system allows, plain or in a link', () => {
  const long = 'a'.repeat(20000);
  assert.equal(scrub({ cwd: winPath(long, 'dev') }).cwd, winPath('example', 'dev'));
  const link = name => ['vscode://file/c%3A', 'Users', name, 'dev'].join('%5C');
  assert.equal(scrub({ uri: link(long) }).uri, link('example'));
});

test('the final check finds a user path in every form', () => {
  for (const raw of mountsAndProjects('pat')) assert.deepEqual(findProblems(raw), ['a user path'], `missed ${raw}`);
  for (const fine of mountsAndProjects('example')) assert.deepEqual(findProblems(fine), [], `flagged ${fine}`);
});

test('scrub-fixture keeps the rest of a path and leaves placeholders alone', () => {
  const p = winPath('pat', 'Claude', 'aidinal');
  assert.equal(scrub({ cwd: p }).cwd, winPath('example', 'Claude', 'aidinal'));
  const keep = { a: winPath('Public', 'x'), b: '%USERPROFILE%\\x', c: 'https://example.com/home/feed' };
  assert.deepEqual(scrub(keep), keep);
});

test('a real temp folder path is scrubbed too', () => {
  const tmp = os.tmpdir();
  const text = JSON.stringify(scrub({ out: path.join(tmp, 'claude', 'x.output') }));
  assert.deepEqual(userPaths(text), []);
});
