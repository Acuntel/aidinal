'use strict';
// The phone's Terminal tab keeps secret-looking text off the phone (lib/term-mask.js): a key, a token or a value written
// after a secret's name is masked in place with dots of the same length, so a terminal line keeps its layout, and a key
// split between two pieces of output is still seen whole. Every key here is made up at run time, so this file holds none.
const test = require('node:test');
const assert = require('node:assert/strict');
const { maskSecrets, createMasker, DOT, HOLD_MAX } = require('../lib/term-mask');

const KEY = ['s', 'k-ant-', 'api03-', 'Q7'.repeat(24)].join('');
const GITHUB = ['g', 'hp_', 'A1b2'.repeat(9)].join('');
const dots = n => DOT.repeat(n);

// A clock the test moves by hand.
function clock() {
  let next = 1, timers = new Map();
  return {
    setTimeout: (fn, ms) => { const id = next++; timers = new Map([...timers, [id, { fn, ms }]]); return id; },
    clearTimeout: id => { timers = new Map([...timers].filter(([k]) => k !== id)); },
    run: () => { const due = [...timers.values()]; timers = new Map(); due.forEach(t => t.fn()); },
    count: () => timers.size,
  };
}

test('a key is masked in place with dots of its own length, and the words around it stay', () => {
  const line = `export KEY=${KEY} \x1b[32mdone\x1b[0m`;
  const out = maskSecrets(line);
  assert.equal(out.length, line.length, 'the line keeps its length');
  assert.ok(!out.includes(KEY.slice(8)), 'no part of the key is left');
  assert.equal(out, `export KEY=${dots(KEY.length)} \x1b[32mdone\x1b[0m`);
  assert.equal(maskSecrets(`token ${GITHUB}.`), `token ${dots(GITHUB.length)}.`);
});

test('a value after a secret\'s name is masked and the name stays', () => {
  assert.equal(maskSecrets('password: hunter2hunter2'), `password: ${dots(14)}`);
  assert.equal(maskSecrets('DB_PASSWORD=swordfish9'), `DB_PASSWORD=${dots(10)}`);
  assert.equal(maskSecrets('api_key = "abcd1234efgh"'), `api_key = "${dots(12)}"`);
});

test('ordinary terminal words are left alone: counts, hashes, paths and the status line', () => {
  for (const line of ['Read 3 files', 'commit 3f2a9c1e5b7d4a6c8e0f1a2b3c4d5e6f7a8b9c0d', '48,210 tokens', 'C:\\work\\estimate.js',
    'max_tokens=4096 used', '\x1b[2K\x1b[1G> Thinking', 'tokens: 1200']) {
    assert.equal(maskSecrets(line), line, line);
  }
  assert.equal(maskSecrets(''), '');
  assert.equal(maskSecrets(null), '');
  assert.equal(maskSecrets(42), '');
});

test('a key split between two pieces is held back and masked whole', () => {
  const c = clock(), out = [];
  const m = createMasker({ onOut: s => out.push(s), setTimeout: c.setTimeout, clearTimeout: c.clearTimeout });
  m.push(`Your key is ${KEY.slice(0, 20)}`);
  m.push(`${KEY.slice(20)} and that is all.\r\n`);
  assert.equal(out.join(''), `Your key is ${dots(KEY.length)} and that is all.\r\n`);
  assert.equal(c.count(), 0, 'nothing waits once a line ended');
});

test('a held piece goes out by itself after a moment, and flush and close end the wait', () => {
  const c = clock(), out = [];
  const m = createMasker({ onOut: s => out.push(s), setTimeout: c.setTimeout, clearTimeout: c.clearTimeout });
  m.push('line one\r\n> typing');
  assert.deepEqual(out, ['line one\r\n'], 'the end of the line waits');
  c.run();
  assert.deepEqual(out, ['line one\r\n', '> typing'], 'and goes after the moment');
  m.push('half');
  m.flush();
  assert.deepEqual(out.slice(-1), ['half']);
  m.push('dropped');
  m.drop();
  c.run();
  assert.equal(out.includes('dropped'), false, 'dropped, the held words never go');
  m.push('gone');
  m.close();
  c.run();
  assert.equal(out.includes('gone'), false, 'closed, the held words are dropped');
  m.push('after');
  assert.equal(out.includes('after'), false, 'and nothing more goes out');
});

// Made up at run time: a 40-character mixed key, a long key wrapped at a terminal's width, and the server's own token.
const MIXED = ['wJalrXUtnFEMI', '/K7MDENG/', 'bPxRfiCY', 'Q1r2'.repeat(3), 'Z9'].join('');
const LONG_KEY = ['s', 'k-ant-', 'api03-', 'Zq7XyB2w'.repeat(12)].join('');

test('a name and its value with colours between them, as a highlighted diff draws them, is still masked', () => {
  const line = `\x1b[38;5;81mDB_PASSWORD\x1b[39m \x1b[38;5;204m=\x1b[39m \x1b[38;5;186m"hunter2-correct-horse"\x1b[39m`;
  const out = maskSecrets(line);
  assert.equal(out.length, line.length, 'the line keeps its length and its colours');
  assert.ok(!out.includes('hunter2'), out);
  assert.ok(out.includes('DB_PASSWORD') && out.includes('\x1b[38;5;186m"'), 'the name and the colours stay');
});

test('a bare long key of mixed letters and digits is masked; hashes, ids and paths are not', () => {
  assert.equal(maskSecrets(`secret ${MIXED} end`), `secret ${dots(MIXED.length)} end`);
  for (const line of ['commit 3f2a9c1e5b7d4a6c8e0f1a2b3c4d5e6f7a8b9c0d', 'session 00000000-0000-4000-8000-0000000000a1', 'src/components/UserProfile/SettingsPanel2.js']) {
    assert.equal(maskSecrets(line), line, line);
  }
});

test('a long key wrapped at the terminal\'s width keeps no line of it in the clear', () => {
  const lines = [LONG_KEY.slice(0, 53), LONG_KEY.slice(53, 106)];
  const out = maskSecrets(`Your key:\r\n${lines.join('\r\n')}\r\n`).split('\r\n');
  assert.equal(out[1], dots(53));
  assert.equal(out[2], dots(53), 'the line that holds only the rest of the key is masked too');
});

test('the server\'s own token is masked wherever it shows', t => {
  const keep = process.env.AIDINAL_TOKEN;
  t.after(() => { if (keep === undefined) delete process.env.AIDINAL_TOKEN; else process.env.AIDINAL_TOKEN = keep; });
  const token = Array.from({ length: 36 }, (_, i) => '0123456789abcdef'[(i * 7 + 3) % 16]).join('');
  process.env.AIDINAL_TOKEN = token;
  assert.equal(maskSecrets(`$ echo $AIDINAL_TOKEN\r\n${token}\r\n`), `$ echo $AIDINAL_TOKEN\r\n${dots(36)}\r\n`);
});

test('a held end that goes out alone after its moment masks a run of letters and digits that may be a key\'s start', () => {
  const c = clock(), out = [];
  const m = createMasker({ onOut: s => out.push(s), setTimeout: c.setTimeout, clearTimeout: c.clearTimeout });
  m.push('the key is Zq7XAbc9Def12');
  c.run();
  assert.equal(out.join(''), `the key is ${dots(13)}`);
  m.push(' and authentication');
  c.run();
  assert.equal(out.slice(-1)[0], ' and authentication', 'a long word is a word');
});

test('a run longer than the hold goes out at once, masked', () => {
  const c = clock(), out = [];
  const m = createMasker({ onOut: s => out.push(s), setTimeout: c.setTimeout, clearTimeout: c.clearTimeout });
  const long = 'x'.repeat(HOLD_MAX + 10);
  m.push(long);
  assert.equal(out.join(''), long);
  assert.equal(c.count(), 0);
  assert.throws(() => createMasker({}), /needs where its words go/);
});
