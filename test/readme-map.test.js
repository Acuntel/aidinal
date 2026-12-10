'use strict';
// README.md holds the map of the repo: every tracked file has a line of its own, except the files of the folders the
// map gives one line for all their files (FOLDER_ONLY), every folder at the top of the repo has its own line, and every
// path the map names is in the repo, on one line, so the map cannot go stale. The guard is guard.ps1 and one line for
// guard/, which names the parts in the order guard.ps1 loads them. The README says how to install, run, test and start
// the phone, and keeps the copy rule.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { guardParts } = require('../lib/doctor');

const ROOT = path.join(__dirname, '..');
const README = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
// The copy rule test/copy.test.js holds every UI string to.
const COPY_RULES = [
  { why: 'an em dash', re: /\u{2014}/u },
  { why: 'an exclamation mark', re: /[\p{L}\p{N}][!\u{FF01}]+(?![=\p{L}\p{N}!\u{FF01}])/u },
  { why: 'an emoji', re: /[\p{Emoji_Presentation}\u{FE0F}]/u },
];

function trackedFiles() {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  return out.split('\0').filter(Boolean).filter(f => fs.existsSync(path.join(ROOT, f)));
}

// The map's lines, | `path` | words |, from the Map heading to the next heading of its level.
function mapRows(text = README) {
  const start = text.indexOf('\n## Map');
  if (start < 0) return [];
  const end = text.indexOf('\n## ', start + 1);
  return text.slice(start, end < 0 ? text.length : end).split(/\r?\n/)
    .map(line => /^\|\s*`([^`]+)`\s*\|\s*(.*?)\s*\|\s*$/.exec(line)).filter(Boolean).map(m => ({ name: m[1], say: m[2] }));
}

const isFolder = name => name.endsWith('/');
const covers = (row, file) => (isFolder(row.name) ? file.startsWith(row.name) : row.name === file);
const rowOf = name => mapRows().find(r => r.name === name);
// The only folders whose files the map gives one line in all: the guard's parts, which guard/'s line names in the order
// guard.ps1 loads them, and the tests' made-up inputs. Any other folder's line says what the folder is for, and each of
// its files still needs a line of its own.
const FOLDER_ONLY = Object.freeze(['guard/', 'test/fixtures/']);

test('every tracked file has a line of its own, except the files of guard/ and test/fixtures/, which their folder\'s line maps', () => {
  const rows = mapRows(), files = trackedFiles();
  assert.ok(rows.length > 100 && files.length > 100, `the map has ${rows.length} lines for ${files.length} files`);
  for (const folder of FOLDER_ONLY) assert.ok(rowOf(folder) && files.some(f => f.startsWith(folder)), `${folder} is in the repo and has its one line`);
  const own = files.filter(f => !FOLDER_ONLY.some(folder => f.startsWith(folder)));
  assert.ok(['main.js', 'lib/doctor.js', 'parts/36-viewer.js', 'web/viewer.js', 'tools/render/screens/hub.js', 'setup/pc/asc.ps1'].every(f => own.includes(f)));
  assert.deepEqual(own.filter(f => !rows.some(r => r.name === f)), [], 'these files need a line of their own in README.md');
});

test('every folder at the top of the repo has its own line', () => {
  const rows = mapRows();
  const folders = [...new Set(trackedFiles().filter(f => f.includes('/')).map(f => `${f.split('/')[0]}/`))];
  assert.ok(folders.includes('lib/') && folders.includes('guard/'));
  assert.deepEqual(folders.filter(d => !rows.some(r => r.name === d)), []);
});

test('every path on the map is in the repo, on one line only, and the old settings.json is gone from it', () => {
  const rows = mapRows(), files = trackedFiles();
  assert.deepEqual(rows.filter(r => !files.some(f => covers(r, f))).map(r => r.name), [], 'the map names what is not in the repo');
  const names = rows.map(r => r.name);
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), [], 'a path is on two lines');
  assert.doesNotMatch(README, /`settings\.json`/, 'the hook settings are generated at each start, never tracked');
});

test('the guard is guard.ps1 and one line for guard/, naming every part guard.ps1 loads, in its order', () => {
  assert.ok(rowOf('guard.ps1'), 'guard.ps1 has its line');
  const folder = rowOf('guard/');
  assert.ok(folder, 'guard/ has one line');
  assert.equal(mapRows().filter(r => r.name.startsWith('guard/')).length, 1, 'the parts are named on the folder\'s line, not one line each');
  const parts = guardParts(fs.readFileSync(path.join(ROOT, 'guard.ps1'), 'utf8'));
  assert.ok(Array.isArray(parts) && parts.length > 0);
  const listed = (/loads in this order: ([^.]+)\./.exec(folder.say) || [])[1] || '';
  const named = listed.replace(/,? and /, ', ').split(/,\s*/).map(s => s.trim()).filter(Boolean);
  assert.deepEqual(named, parts, `README.md's guard/ line should name the parts guard.ps1 loads, in its order: ${parts.join(', ')}`);
});

test('each line says what its file is in plain sentences, and the whole README keeps the copy rule', () => {
  for (const r of mapRows()) assert.match(r.say, /^[A-Z`][^]*[.]$/, `${r.name}: ${r.say}`);
  for (const rule of COPY_RULES) assert.doesNotMatch(README, rule.re, `README.md has ${rule.why}`);
});

test('the README says how to install, run, test and start the phone, and how to take the phone\'s serve entry away by hand', () => {
  for (const command of ['npm install', 'npx electron .', 'npm test', 'npm run cover', 'npm run smoke', 'npm run smoke:real -- --no-prompt', 'npm run doctor',
    'guard.ps1 -Check test/fixtures/guard/cases.jsonl']) {
    assert.ok(README.includes(command), command);
  }
  assert.match(README, /## The phone[^]*Phone page[^]*Pair a phone/);
  assert.match(README, /Turning the phone page off [^.]*leaves Tailscale's serve entry in place\.[^`]*```\r?\ntailscale serve --https=8443 off\r?\n```/);
  for (const page of ['phone.html', 'viewer.html', 'hub.html', 'hub.js', 'web/phone.js', 'web/viewer.js', 'parts/36-viewer.js', 'parts/60-phone.js']) assert.ok(rowOf(page), page);
});
