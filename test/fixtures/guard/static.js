'use strict';
// Tests that read the guard's files without running them: part sizes, the names each part sets when it loads, and
// the rules file's copy. test/guard.test.js registers them.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FILE_LINES_MAX = 800;
const EM_DASH = '—';
// A name a part sets when it loads: $script:Name = ..., or a loop over $script:Name.
const LOAD_NAME_RX = /^(?:\$script:(\w+)\s*\+?=(?!=)|foreach \(\$script:(\w+) in )/;

/**
 * The names the guard's files set when they load, each with the files that set it.
 * @param {string} root the app folder
 * @returns {Map<string, Set<string>>}
 */
function loadNames(root) {
  const files = ['guard.ps1', ...fs.readdirSync(path.join(root, 'guard')).map(f => `guard/${f}`)];
  const names = new Map();
  for (const f of files) {
    for (const line of fs.readFileSync(path.join(root, f), 'utf8').split(/\r?\n/)) {
      const m = LOAD_NAME_RX.exec(line);
      if (!m) continue;
      const n = (m[1] || m[2]).toLowerCase();
      if (!names.has(n)) names.set(n, new Set());
      names.get(n).add(f);
    }
  }
  return names;
}

/**
 * Registers the static tests.
 * @param {Function} test node:test's test
 * @param {{ ROOT: string, RULES: string, fixturesDir: string }} where the app folder, the rules file and the fixtures
 */
function registerStaticTests(test, { ROOT, RULES, fixturesDir }) {
  test('guard.ps1, every part under guard/, and this test with its fixtures stay under 800 lines', () => {
    const parts = fs.readdirSync(path.join(ROOT, 'guard')).map(f => `guard/${f}`);
    const fixtures = fs.readdirSync(fixturesDir).filter(f => f.endsWith('.js')).map(f => `test/fixtures/guard/${f}`);
    assert.ok(parts.length > 5, parts.join(', '));
    assert.ok(fixtures.length >= 3, fixtures.join(', '));
    for (const f of ['guard.ps1', ...parts, 'test/guard.test.js', ...fixtures]) {
      const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split(/\r?\n/).length;
      assert.ok(lines < FILE_LINES_MAX, `${f} has ${lines} lines`);
    }
  });

  // The parts load into one scope: a name two parts set would leave the first part reading the second one's value.
  test('no two parts of the guard set the same $script: name when they load', () => {
    const names = loadNames(ROOT);
    assert.ok(names.size > 100, `${names.size} names`);
    const twice = [...names].filter(([, files]) => files.size > 1).map(([n, files]) => `${n}: ${[...files].join(', ')}`);
    assert.deepEqual(twice, []);
  });

  test('the rules file copy holds no em dash or exclamation mark', () => {
    const text = fs.readFileSync(RULES, 'utf8');
    assert.ok(!text.includes(EM_DASH));
    const says = [...text.matchAll(/"say":\s*"([^"]*)"/g)].map(m => m[1]);
    assert.ok(says.length > 10);
    for (const s of says) assert.ok(!/!/.test(s) && /^[a-z]/.test(s), s);
  });
}

module.exports = { registerStaticTests, loadNames };
