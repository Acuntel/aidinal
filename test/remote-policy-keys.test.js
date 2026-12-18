'use strict';
// Every Settings row key the code makes is decided by the remote's table (lib/remote-policy.js KNOWN), so a row a later
// part adds is seen here before any paired device can change it (RM.md check S3). The scan reads every `key:` given as
// a string or a template in parts/*.js, hub.js and the row libraries, every template that builds a key from a prefix
// the same file names (parts/40-sync.js `${k}.connect`), and lib/phone-connect.js KEYS. A template's varying part
// becomes a made-up segment, so `phone.remove.d${d.id}` is checked as phone.remove.dx1.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { entryOf } = require('../lib/remote-policy');
const connect = require('../lib/phone-connect');

const ROOT = path.resolve(__dirname, '..');
const ROW_LIBS = ['hub.js', 'lib/phone-connect.js', 'lib/device-rows.js', 'lib/memory-watch.js', 'lib/ws-team.js'];
// The settings model's key shape (lib/settings-model.js KEY): only such keys can be rows.
const KEY = /^[a-z][a-zA-Z0-9]{0,40}(?:\.[A-Za-z][A-Za-z0-9_]{0,40}){0,4}$/;
const SAMPLE = 'x1';
const LITERAL = /\bkey:\s*(?:'([^'\n]*)'|"([^"\n]*)"|`([^`\n]*)`)/g;
const PREFIXED = /`\$\{(\w+)\}((?:\.[A-Za-z][A-Za-z0-9_]*)+)`/g;

const sources = () => [
  ...fs.readdirSync(path.join(ROOT, 'parts')).filter(f => f.endsWith('.js')).map(f => `parts/${f}`),
  ...ROW_LIBS,
].map(rel => ({ rel, text: fs.readFileSync(path.join(ROOT, rel), 'utf8') }));

// A template's ${...} parts become one made-up segment each.
const filled = template => template.replace(/\$\{[^}]*\}/g, SAMPLE);

// The literal a name is given in the same file (const k = `workspace.${...}`), or null.
function defined(text, name) {
  const m = new RegExp(`\\bconst ${name}\\s*=\\s*(?:'([^'\\n]*)'|"([^"\\n]*)"|\`([^\`\\n]*)\`)`).exec(text);
  return m ? m[1] ?? m[2] ?? m[3] : null;
}

// A key template that starts with a name (`${k}.gate`) starts with what that name is given; one whose name is given
// nothing the scan can read keeps the made-up segment, so it is still checked and fails until it is decided.
function keyOf(text, raw) {
  const m = /^\$\{(\w+)\}/.exec(raw);
  const base = m ? defined(text, m[1]) : null;
  return filled(base === null ? raw : base + raw.slice(m[0].length));
}

function keysIn({ rel, text }) {
  const literal = [...text.matchAll(LITERAL)].map(m => keyOf(text, m[1] ?? m[2] ?? m[3]));
  const prefixed = [...text.matchAll(PREFIXED)].flatMap(m => {
    const base = defined(text, m[1]);
    return base === null ? [] : [filled(base + m[2])];
  });
  return [...new Set([...literal, ...prefixed])].filter(k => KEY.test(k)).map(key => ({ key, rel }));
}

function allKeys() {
  const found = sources().flatMap(keysIn);
  const fromConnect = Object.values(connect.KEYS).map(key => ({ key, rel: 'lib/phone-connect.js KEYS' }));
  const seen = new Set();
  return [...found, ...fromConnect].filter(k => !seen.has(k.key) && seen.add(k.key));
}

test('the scan finds the rows it should, so it can never pass by finding nothing', () => {
  const keys = allKeys().map(k => k.key);
  assert.ok(keys.length >= 40, `found ${keys.length} keys: ${keys.join(', ')}`);
  for (const key of ['person', 'look.jiggle', 'live.corner', 'main.space', 'phone.code', 'phone.connect.dns', 'phone.remove.dx1',
    'accounts.whose.x1', 'devices.peer.nx1', 'workspace.x1.connect', 'workspace.x1.gate', 'workspace.x1.syncOn']) {
    assert.ok(keys.includes(key), `${key} is among: ${keys.join(', ')}`);
  }
});

test('every row key in the code is decided by the remote\'s table', () => {
  const missing = allKeys().filter(k => !entryOf(k.key));
  assert.deepEqual(missing.map(k => `${k.key} (${k.rel})`), [], 'decide these in lib/remote-policy.js KNOWN, as RM.md 2.2 does');
});

test('the scan sees a row a part might add later, as a literal or as a template', () => {
  const later = keysIn({ rel: 'parts/99-later.js', text: [
    "rows: () => [{ key: 'approve.everything', kind: 'toggle' }]",
    'const k = `computer.${id}`;',
    '{ key: `${k}.allow`, kind: \'toggle\' }',
    "{ key: '' }",
    '{ key: `${unknownPrefix}.deny`, kind: \'toggle\' }',
  ].join('\n') });
  assert.deepEqual(later.map(k => k.key), ['approve.everything', 'computer.x1.allow', 'x1.deny']);
  assert.ok(later.every(k => !entryOf(k.key)), 'neither is decided, so the test above would fail on them');
});
