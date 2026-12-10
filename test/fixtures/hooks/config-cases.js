'use strict';
// Part of test/hook-run.test.js, which runs these tests where it requires this file: prewrite sends a write of a Claude
// Code settings file in any Claude Code config folder to the guard (formats.md "Claude Code config folders", the list
// protected.config in guard-rules.json): <home>/.claude, the folder CLAUDE_CONFIG_DIR names, every folder directly under
// the account slots root, and any folder that holds a .credentials.json. The guard's side is P19b's. Tested with a
// rules object that has the list, and with guard-rules.json as it is. Every home, slot and folder is a temp folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers.js');
const gates = require('../../../lib/hook-prewrite.js');

const { GUARD_TIMEOUT } = h;
const REAL_RULES = JSON.parse(fs.readFileSync(path.join(h.ROOT, 'guard-rules.json'), 'utf8'));
const NAMES = Object.freeze(['settings.json', 'settings.local.json']);
const withList = list => ({ ...REAL_RULES, protected: { ...REAL_RULES.protected, config: list } });
const RULES = withList([...NAMES]);
const NO_LIST = { ...REAL_RULES, protected: Object.fromEntries(Object.entries(REAL_RULES.protected).filter(([k]) => k !== 'config')) };
const NO_POWERSHELL = dirs => [path.join(dirs.root, 'no-powershell.exe')];
const TOOLS = Object.freeze(['Write', 'Edit', 'MultiEdit']);

// A made-up home with .claude and an account slot under .claude-accounts, a moved slots folder, a moved slot that holds
// .credentials.json, and a folder beside it that does not. CLAUDE_CONFIG_DIR names the slot, as launch sets it.
function places() {
  const dirs = h.orbSetup();
  const home = path.join(dirs.root, 'home');
  const slots = path.join(home, '.claude-accounts');
  const p = { dirs, home, slots, slot: path.join(slots, 'account-1'), moved: path.join(dirs.root, 'moved-slots'), loose: path.join(dirs.root, 'elsewhere', 'slot-9'),
    plain: path.join(dirs.root, 'elsewhere', 'notes') };
  for (const d of [path.join(home, '.claude'), p.slot, path.join(p.moved, 'account-2'), p.loose, p.plain]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(p.loose, '.credentials.json'), '{}\n');
  p.env = { ...dirs.env, USERPROFILE: home, HOME: home, CLAUDE_CONFIG_DIR: p.slot };
  return p;
}
const without = (env, ...keys) => Object.fromEntries(Object.entries(env).filter(([k]) => !keys.some(key => key.toUpperCase() === k.toUpperCase())));
const sent = (p, file, { tool = 'Write', env = p.env, rules = RULES, cwd } = {}) => {
  const input = h.writeCall(p.dirs, file, tool, cwd ? { cwd } : {});
  return gates.guardCall(input, env, rules).send === true;
};
const writeConfig = (p, text) => fs.writeFileSync(path.join(p.dirs.data, 'config.json'), text);

test('a write of a settings file in an account slot goes to the guard, CLAUDE_CONFIG_DIR set to the slot or not', () => {
  const p = places();
  for (const tool of TOOLS) {
    for (const name of [...NAMES, 'SETTINGS.JSON']) assert.ok(sent(p, path.join(p.slot, name), { tool }), `${tool} ${name}`);
  }
  const noDir = without(p.env, 'CLAUDE_CONFIG_DIR');
  assert.ok(sent(p, path.join(p.slot, 'settings.json'), { env: noDir }), 'a folder directly under the slots folder is a config folder');
  assert.ok(sent(p, path.join(p.slots, 'account-7', 'settings.local.json'), { env: noDir }), 'a slot that is not made yet too');
  for (const [name, file] of [['another file in the slot', path.join(p.slot, 'notes.md')], ['a folder inside the slot', path.join(p.slot, 'projects', 'settings.json')],
    ['the slots folder itself', path.join(p.slots, 'settings.json')]]) assert.equal(sent(p, file), false, name);
});

test('the slots folder config.json moves is a slots folder, and so is any folder that holds .credentials.json', () => {
  const p = places();
  const noDir = without(p.env, 'CLAUDE_CONFIG_DIR');
  writeConfig(p, JSON.stringify({ accounts: { slotsDir: p.moved } }));
  assert.ok(sent(p, path.join(p.moved, 'account-2', 'settings.json'), { env: noDir }), 'accounts.slotsDir in <AIDINAL_DATA>/config.json');
  assert.equal(sent(p, path.join(p.slots, 'account-3', 'settings.json'), { env: noDir }), false, 'the home slots folder only when the setting is empty');
  assert.ok(sent(p, path.join(p.slot, 'settings.json')), 'the slot CLAUDE_CONFIG_DIR names stays one wherever the slots folder is');
  for (const name of NAMES) assert.ok(sent(p, path.join(p.loose, name), { env: noDir }), `a moved slot that holds .credentials.json: ${name}`);
  assert.equal(sent(p, path.join(p.plain, 'settings.json'), { env: noDir }), false, 'a folder beside it without one');
  for (const text of ['{not json', JSON.stringify({ accounts: { slotsDir: '' } }), JSON.stringify({ accounts: { slotsDir: 'relative' } })]) {
    writeConfig(p, text);
    assert.ok(sent(p, path.join(p.slots, 'account-3', 'settings.json'), { env: noDir }), `${text}: the home slots folder`);
  }
});

test('~/.claude/settings.json stays protected, a work folder\'s settings.json stays quiet, and HOME stands in for USERPROFILE', () => {
  const p = places();
  for (const rules of [RULES, NO_LIST]) assert.ok(sent(p, path.join(p.home, '.claude', 'settings.json'), { rules }), 'the person\'s own Claude Code folder');
  assert.ok(sent(p, '~/.claude/settings.local.json'), 'a ~ path is the home folder');
  for (const file of [path.join(p.dirs.work, 'settings.json'), path.join(p.dirs.work, 'app', 'settings.local.json')]) assert.equal(sent(p, file), false, file);
  const homeOnly = without(p.env, 'USERPROFILE', 'CLAUDE_CONFIG_DIR');
  assert.ok(sent(p, path.join(p.slots, 'account-4', 'settings.json'), { env: homeOnly }), 'HOME when USERPROFILE is not set');
  const noHome = without(p.env, 'USERPROFILE', 'HOME', 'CLAUDE_CONFIG_DIR');
  assert.equal(sent(p, path.join(p.slots, 'account-4', 'settings.json'), { env: noHome }), false, 'no home folder, no slots folder from it');
  const own = path.join(p.dirs.root, 'own-config');
  assert.ok(sent(p, path.join(own, 'settings.json'), { env: { ...noHome, CLAUDE_CONFIG_DIR: own } }), 'any folder CLAUDE_CONFIG_DIR names');
});

test('a rules file without protected.config neither crashes nor protects a config folder, and odd names in the list are skipped', () => {
  const p = places();
  const file = path.join(p.slot, 'settings.json');
  for (const [name, rules] of [['no list', NO_LIST], ['a list that is not one', withList('settings.json')], ['an empty list', withList([])]]) {
    assert.equal(sent(p, file, { rules }), false, name);
  }
  assert.ok(sent(p, file, { rules: withList([42, null, '', 'SETTINGS.JSON']) }), 'names are matched whatever their case');
  assert.equal(sent(p, path.join(p.slot, 'settings.local.json'), { rules: withList(['settings.json']) }), false, 'only the names listed');
});

test('a config folder is matched by identity: a link to the slots folder, a relative path, a trailing dot and a long path', { skip: process.platform !== 'win32' && 'Windows paths' }, () => {
  const p = places();
  // The link points into the temp home only, so removing it can never reach a real file.
  const link = path.join(p.dirs.root, 'looks-harmless');
  fs.symlinkSync(p.slots, link, 'junction');
  try {
    const noDir = without(p.env, 'CLAUDE_CONFIG_DIR');
    assert.ok(sent(p, path.join(link, 'account-1', 'settings.json'), { env: noDir }), 'through a junction to the slots folder');
    assert.ok(sent(p, path.join(p.slot, 'settings.json'), { env: { ...noDir, CLAUDE_CONFIG_DIR: path.join(link, 'account-1') } }), 'CLAUDE_CONFIG_DIR through the junction');
    assert.ok(sent(p, path.join('account-1', 'settings.json'), { env: noDir, cwd: p.slots }), 'a path relative to the call\'s folder');
    assert.ok(sent(p, path.join(p.slot, 'settings.json.'), { env: noDir }), 'a trailing dot');
    assert.ok(sent(p, '//?/' + path.join(p.slot, 'settings.json').split(path.sep).join('/'), { env: noDir }), 'a long path');
    assert.equal(sent(p, path.join(link, 'account-1', 'notes.md'), { env: noDir }), false);
  } finally {
    fs.rmdirSync(link);
  }
});

test('prewrite sends a slot\'s settings write to the guard exactly when guard-rules.json lists protected.config', GUARD_TIMEOUT, async () => {
  const p = places();
  const listed = Array.isArray(REAL_RULES.protected.config) ? REAL_RULES.protected.config.map(n => String(n).toLowerCase()) : [];
  for (const name of NAMES) {
    const r = await h.run('prewrite', h.writeCall(p.dirs, path.join(p.slot, name), 'Edit'), p.env, NO_POWERSHELL(p.dirs));
    if (listed.includes(name)) {
      assert.equal(r.code, 2, `${name}: ${r.err}`);
      assert.match(r.err, /could not start its guard for this write/, `${name}: the write went to the guard`);
    } else {
      assert.deepEqual(r, { code: 0, out: '', err: '' }, `${name}: a missing list counts as empty`);
    }
  }
  const quiet = await h.run('prewrite', h.writeCall(p.dirs, path.join(p.dirs.work, 'settings.json')), p.env, NO_POWERSHELL(p.dirs));
  assert.deepEqual(quiet, { code: 0, out: '', err: '' }, 'a work folder\'s settings.json never waits for the guard');
});
