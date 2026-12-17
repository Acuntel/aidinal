'use strict';
// lib/context-text.js: the words and text of the Context section in Settings. A line that holds something that looks
// like a key or a token is shown with that part hidden; a private key block is hidden whole; plain words, emails and
// paths stay as written. A long file is cut into parts on line boundaries. When a file changed and how big it is read
// as plain words, and Covort's own settings are written out in words, group by group.
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../lib/context-text');

// Made-up secrets, built at run time so no tracked file holds a literal one.
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const run = (n, step = 7) => Array.from({ length: n }, (_, i) => ALNUM[(i * step + 3) % ALNUM.length]).join('');
const SK = `s${'k'}-${run(26)}`;
const GH = `g${'hp'}_${run(30, 11)}`;
const AWS = `AK${'IA'}${run(16, 5).toUpperCase()}`;
const LONG = `Zx9${run(32, 13)}`;

test('a line with a key keeps its words and hides only the key', () => {
  const said = T.maskLine(`Use the key ${SK} for the test account.`);
  assert.equal(said.text, `Use the key ${T.MASK} for the test account.`);
  assert.equal(said.hidden, true);
  assert.equal(T.maskLine(`token: ${GH}`).text, `token: ${T.MASK}`);
  assert.equal(T.maskLine(`AWS_ACCESS_KEY_ID=${AWS}`).text, `AWS_ACCESS_KEY_ID=${T.MASK}`);
  assert.equal(T.maskLine(`  "x": "${LONG}",`).text, `  "x": "${T.MASK}",`);
});

test('a name such as password or api_key hides the value after it, unless the value reads as words', () => {
  assert.equal(T.maskLine('DB_PASSWORD=hunter22').text, `DB_PASSWORD=${T.MASK}`);
  assert.equal(T.maskLine('api_key: "Q2x9-rT7"').text, `api_key: "${T.MASK}"`);
  assert.equal(T.maskLine('secret = Mixed9Case').text, `secret = ${T.MASK}`);
  for (const plain of ['- token: the per-start token the phone keeps', 'password: ask Sam', 'token=$env:TOKEN', 'api_key: <your key>', 'Tokens: shown per model.']) {
    assert.deepEqual(T.maskLine(plain), { text: plain, hidden: false }, plain);
  }
});

test('a password in a link, a bearer token, and a value alone on its line after a secret\'s name are hidden', () => {
  const PW = `Sup3r${'S3cret'}Pw`;
  const BEARER = `abc123${'def456'}ghi789`;
  const M = T.MASK;
  const cases = [
    [`DATABASE_URL=postgres://admin:${PW}@example.com:5432/app`, `DATABASE_URL=postgres://admin:${M}@example.com:5432/app`],
    [`redis://:${PW}@example.com:6379`, `redis://:${M}@example.com:6379`],
    [`git clone https://pat:${PW}@example.com/repo.git`, `git clone https://pat:${M}@example.com/repo.git`],
    [`Authorization: Bearer ${BEARER}`, `Authorization: Bearer ${M}`],
    [`curl -H "Authorization: Bearer ${BEARER}" https://example.com`, `curl -H "Authorization: Bearer ${M}" https://example.com`],
    ['password: correcthorsebattery', `password: ${M}`],
    ['  db_password: "correcthorse",', `  db_password: "${M}",`],
    ['SECRET=abcdefghij', `SECRET=${M}`],
    ['export API_TOKEN=\'lettersonly\'', `export API_TOKEN='${M}'`],
    ['- client_secret: plainlettersonly', `- client_secret: ${M}`],
  ];
  for (const [line, want] of cases) assert.equal(T.maskLine(line).text, want, line);
});

test('links, tokens and names that only point at a secret stay as they are', () => {
  for (const plain of ['Open https://example.com:8080/path for the docs.', `postgres://pat:${'$'}{DB_PASSWORD}@example.com/app`, 'Basic authentication is off.',
    'Bearer tokens expire after an hour.', 'password: required', 'const password = readPassword();', 'apiKey: process.env.API_KEY',
    'The password: never written here.']) {
    assert.deepEqual(T.maskLine(plain), { text: plain, hidden: false }, plain);
  }
});

test('a path whose folders are words and numbers stays, while a key with slashes in it is still hidden', () => {
  for (const line of ['See ~/dev/restomo-wt/lane2/src/components/Estimate.tsx for it.', 'Built in C:/Work/x86_64-pc-windows-msvc/release/build2/out.',
    'Memory is in ~/.claude/projects/C--Users-example-dev-some-long-project-name-2026/memory.']) {
    assert.deepEqual(T.maskLine(line), { text: line, hidden: false }, line);
  }
  const slashed = ['wJalrXUtnFEMI', 'K7MDENG', 'bPxRfiCYEXAMPLEKEY'].join('/');
  assert.equal(T.maskLine(`secret key ${slashed}`).text, `secret key ${T.MASK}`);
});

test('plain words, emails, paths, dates and short ids stay as they are', () => {
  for (const line of ['# Who I am and what we are building', 'Mail noreply@anthropic.com or pat@example.com.', 'The file is in C:\\Work\\notes\\plan.md.',
    'Shipped on 2026-12-11 as a976964.', 'Use 20241201123456_add_estimates_table for the migration.', '']) {
    assert.deepEqual(T.maskLine(line), { text: line, hidden: false }, line);
  }
  assert.deepEqual(T.maskLine(42), { text: '', hidden: false }, 'anything that is not text is empty');
});

test('maskText hides a private key block whole and counts the lines with something hidden', () => {
  const begin = ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ');
  const end = ['-----END', 'RSA PRIVATE KEY-----'].join(' ');
  const text = ['Intro words.', begin, 'abc', 'def', end, `key=${SK}`, 'Last words.'].join('\r\n');
  const out = T.maskText(text);
  assert.deepEqual(out.text.split('\n'), ['Intro words.', T.MASK, T.MASK, T.MASK, T.MASK, `key=${T.MASK}`, 'Last words.']);
  assert.equal(out.hidden, 5);
  assert.deepEqual(T.maskText('\uFEFFHello.\nWorld.'), { text: 'Hello.\nWorld.', hidden: 0 }, 'a byte order mark goes, line ends become one kind');
  assert.deepEqual(T.maskText(null), { text: '', hidden: 0 });
});

test('splitParts cuts on line boundaries by lines and by characters, and a giant line is cut by characters', () => {
  const lines = Array.from({ length: 25 }, (_, i) => `line ${i + 1}`);
  const parts = T.splitParts(lines.join('\n'), { lines: 10, chars: 10000 });
  assert.equal(parts.length, 3);
  assert.deepEqual(parts.map(p => p.split('\n').length), [10, 10, 5]);
  assert.equal(parts.join('\n'), lines.join('\n'), 'nothing is lost or doubled');
  const wide = T.splitParts(['a'.repeat(30), 'b'.repeat(30), 'c'.repeat(30)].join('\n'), { lines: 100, chars: 70 });
  assert.deepEqual(wide.map(p => p.length), [61, 30]);
  const giant = T.splitParts('x'.repeat(250), { lines: 100, chars: 100 });
  assert.deepEqual(giant.map(p => p.length), [100, 100, 50]);
  assert.deepEqual(T.splitParts(''), ['']);
  assert.ok(T.splitParts('a\nb').length === 1, 'the defaults keep a small file whole');
});

test('a large file is masked and cut in one pass, in well under a second per megabyte', () => {
  const big = Array.from({ length: 60000 }, (_, i) => `Line ${i} of a long rules file, with plain words.`).join('\n');
  const started = Date.now();
  const masked = T.maskText(big);
  const parts = T.splitParts(masked.text);
  assert.equal(masked.hidden, 0);
  assert.equal(parts.length, 150);
  assert.ok(Date.now() - started < 4000, `${Date.now() - started} ms`);
});

test('changedText says when a file changed in plain words', () => {
  const now = new Date(2026, 11, 11, 18, 0, 0).getTime();
  const MIN = 60 * 1000, HOUR = 60 * MIN, DAY = 24 * HOUR;
  assert.equal(T.changedText(now - 20 * 1000, now), 'Changed just now');
  assert.equal(T.changedText(now + 5 * MIN, now), 'Changed just now', 'a clock a little ahead says just now');
  assert.equal(T.changedText(now - MIN, now), 'Changed 1 minute ago');
  assert.equal(T.changedText(now - 4 * MIN, now), 'Changed 4 minutes ago');
  assert.equal(T.changedText(now - HOUR, now), 'Changed 1 hour ago');
  assert.equal(T.changedText(now - 5 * HOUR, now), 'Changed 5 hours ago');
  assert.equal(T.changedText(now - 30 * HOUR, now), 'Changed yesterday');
  assert.equal(T.changedText(now - 3 * DAY, now), 'Changed 3 days ago');
  assert.equal(T.changedText(new Date(2026, 8, 9, 10, 0, 0).getTime(), now), 'Changed on 9 September 2026');
  assert.equal(T.changedText(NaN, now), '');
});

test('sizeText says how big a file is', () => {
  assert.equal(T.sizeText(1), '1 byte');
  assert.equal(T.sizeText(812), '812 bytes');
  assert.equal(T.sizeText(4200), '4 KB');
  assert.equal(T.sizeText(1100), '1 KB');
  assert.equal(T.sizeText(1.25 * 1024 * 1024), '1.3 MB');
  assert.equal(T.sizeText(-3), '');
});

test('looksLikeText refuses a file with a zero byte in its first part', () => {
  assert.equal(T.looksLikeText(Buffer.from('# Rules\nPlain words.\n')), true);
  assert.equal(T.looksLikeText(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x01])), false);
  assert.equal(T.looksLikeText(Buffer.alloc(0)), true);
});

test('prefsText writes the settings out in words, group by group, and leaves out buttons and the Context group', () => {
  const groups = [{ id: 'account', title: 'Account' }, { id: 'preferences', title: 'Preferences' }, { id: 'context', title: 'Context' }];
  const sections = [
    { id: 'you', title: 'You', group: 'account', rows: [{ key: 'person', label: 'Who you are', kind: 'choice', value: 'sam', options: [{ value: 'sam', label: 'Sam' }] }] },
    { id: 'look', title: 'Look', group: 'preferences', rows: [
      { key: 'look.jiggle', label: 'Jiggle', kind: 'slider', value: 0.4, min: 0, max: 1, step: 0.05 },
      { key: 'orb.todoTools', label: 'Keep a step list', kind: 'toggle', value: false },
      { key: 'workdir', label: 'Work folder', kind: 'text', value: '', placeholder: 'The Claude folder in your home folder' },
      { key: 'engine.talkKey', label: 'Talk key', kind: 'shown', value: 'Hold Left Alt' },
      { key: 'commands', label: 'Commands', kind: 'button', value: 'Show every key' },
      { key: 'odd', label: 'Odd', kind: 'choice', value: '', options: [{ value: 'a', label: 'A' }] },
    ] },
    { id: 'c', title: 'Never', group: 'context', rows: [{ key: 'c.x', label: 'Hidden', kind: 'toggle', value: true }] },
  ];
  assert.equal(T.prefsText(sections, groups), [
    '# Account', '', '## You', 'Who you are: Sam', '',
    '# Preferences', '', '## Look', 'Jiggle: 0.4', 'Keep a step list: Off', 'Work folder: Not set, so the Claude folder in your home folder', 'Talk key: Hold Left Alt',
    'Odd: Not chosen yet', '',
  ].join('\n'));
  assert.equal(T.prefsText('nope', groups), '');
  assert.equal(T.prefsText([{ id: 'x', title: 'X', group: 'account', rows: [{ key: 'on', label: 'On one', kind: 'toggle', value: true }] }], groups), '# Account\n\n## X\nOn one: On\n');
});

// S2 (security review): a teammate's file is read in Settings line by line; a long run of spaces after a named value
// must cost linear time, not freeze the window.
test('a line with a named value and a long run of spaces after it is masked in linear time', () => {
  const T = require('../lib/context-text');
  const line = `password = hunter2hunter2${' '.repeat(200000)}x`;
  const t0 = performance.now();
  T.maskLine(line);
  assert.ok(performance.now() - t0 < 200, `${Math.round(performance.now() - t0)} ms`);
  assert.doesNotMatch(T.maskLine('password = hunter2hunter2 ,  ').text, /hunter2/, 'a value alone on its line still hides');
  assert.doesNotMatch(T.maskLine('"password": "longvaluewords";').text, /longvaluewords/);
});
