'use strict';
// lib/rules-file.js: style.md and hub.md are filled from a map of values that later parts can add to.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const rulesFile = require('../lib/rules-file');

const APP = path.join(__dirname, '..');
const ROOT = path.join('D:', 'apps', 'aidinal');
const template = name => fs.readFileSync(path.join(APP, name), 'utf8');
const varsFor = owner => rulesFile.baseVars({ owner, root: ROOT });

test('fill puts in {{OWNER}}, {{HUBCTL}} and {{SHIP_RULE}}', () => {
  const out = rulesFile.fill('{{OWNER}} runs {{HUBCTL}} list. {{SHIP_RULE}}', varsFor('Sam'));
  assert.ok(out.startsWith('Sam runs node "D:/apps/aidinal/hubctl.js" list. '));
  assert.match(out, /Nothing reaches production without Sam's Yes on that specific change\./);
  assert.doesNotMatch(out, /\{\{/);
});

test('HUBCTL is node "<root>/hubctl.js" with forward slashes', () => {
  assert.equal(varsFor('Sam').HUBCTL, 'node "D:/apps/aidinal/hubctl.js"');
});

test('fill throws on a placeholder nothing fills, and on a value that is not text', () => {
  assert.throws(() => rulesFile.fill('Hello {{NOBODY}} and {{ ALSO }}', { OWNER: 'Sam' }), /\{\{NOBODY\}\}.*\{\{ALSO\}\}/);
  assert.throws(() => rulesFile.fill('{{X}}', { X: { a: 1 } }), /X/);
  assert.equal(rulesFile.fill('{{N}} and {{F}}', { N: 3, F: () => 'called' }), '3 and called');
});

test('the two context sections are empty until a value is given, and every other placeholder still must be filled', () => {
  assert.deepEqual([...rulesFile.OPTIONAL], ['WORKSPACE_CONTEXT', 'PERSONAL_CONTEXT']);
  assert.equal(rulesFile.fill('A{{WORKSPACE_CONTEXT}}B{{ PERSONAL_CONTEXT }}C', {}), 'ABC');
  assert.equal(rulesFile.fill('A{{WORKSPACE_CONTEXT}}B{{PERSONAL_CONTEXT}}', { WORKSPACE_CONTEXT: '\n## W\n', PERSONAL_CONTEXT: () => '\n## P\n' }), 'A\n## W\nB\n## P\n');
  assert.throws(() => rulesFile.fill('{{PERSONAL_CONTEXT}}{{OWNER}}', {}), /Nothing fills \{\{OWNER\}\} in/);
  assert.throws(() => rulesFile.fill('{{PERSONAL_CONTEXT}}', { PERSONAL_CONTEXT: null }), /PERSONAL_CONTEXT/, 'a value given must still be text');
  for (const name of ['style.md', 'hub.md']) {
    const out = rulesFile.build({ template: template(name), vars: varsFor('Sam') });
    assert.doesNotMatch(out, /\{\{|\}\}/, `${name} built with the base values only, as a start with no parts does`);
  }
});

test('vars added through createVars, as ctx.rulesVars does, are filled', () => {
  const vars = rulesFile.createVars();
  vars.add('MODELS', () => 'fable, opus');
  vars.add('TEAM', 'Brady');
  assert.throws(() => vars.add('lower', 'x'), /name/);
  assert.throws(() => vars.add('BAD', null), /text/);
  const all = { ...varsFor('Sam'), ...vars.all() };
  assert.equal(rulesFile.fill('{{MODELS}} for {{OWNER}} and {{TEAM}}', all), 'fable, opus for Sam and Brady');
  vars.all().EXTRA = 'changed';
  assert.equal(vars.all().EXTRA, undefined);
});

test('style.md and hub.md built for Sam hold no Brady and no placeholder', () => {
  for (const name of ['style.md', 'hub.md']) {
    const out = rulesFile.build({ template: template(name), vars: varsFor('Sam') });
    assert.doesNotMatch(out, /Brady/, name);
    assert.doesNotMatch(out, /\{\{|\}\}/, name);
    assert.match(out, /Sam/, name);
  }
  const hub = rulesFile.build({ template: template('hub.md'), vars: varsFor('Sam') });
  assert.match(hub, /`node "D:\/apps\/aidinal\/hubctl\.js" list`/);
  const style = rulesFile.build({ template: template('style.md'), vars: varsFor('Sam') });
  assert.match(style, /- Nothing reaches production without Sam's Yes on that specific change\. In the Restomo repos, land only with `npm run land`, and follow each repo's own CLAUDE\.md over anything else\./);
});

test('the templates hold no user path', () => {
  for (const name of ['style.md', 'hub.md']) assert.doesNotMatch(template(name), /[a-z]:[\\/]+users[\\/]+[a-z]|\/users\/[a-z]/i, name);
});

test('the copy rule sentence is in both outputs', () => {
  assert.match(rulesFile.COPY_RULE, /^Write plain full sentences, with no em dashes, no exclamation marks and no emoji\.$/);
  for (const name of ['style.md', 'hub.md']) {
    const out = rulesFile.build({ template: template(name), vars: varsFor('Brady') });
    assert.ok(out.includes(rulesFile.COPY_RULE), name);
  }
});

test('build adds the shared rules once, cut at 6000 characters on a line boundary', () => {
  const line = 'Shared rule line that is long enough to count.\n';
  const shared = line.repeat(200);
  const out = rulesFile.build({ template: 'Rules for {{OWNER}}.', vars: { OWNER: 'Sam' }, sharedRules: shared });
  const part = out.split('## Shared rules\n\n')[1];
  assert.ok(part.length <= 6001);
  assert.ok(part.trimEnd().endsWith('count.'));
  assert.equal(out.match(/## Shared rules/g).length, 1);
  assert.equal(rulesFile.SHARED_CAP, 6000);
  assert.equal(rulesFile.build({ template: 'A {{OWNER}}.', vars: { OWNER: 'Sam' } }), 'A Sam.\n');
  const small = rulesFile.build({ template: 'A.', vars: {}, sharedRules: 'x'.repeat(50), cap: 20 });
  assert.equal(small.split('## Shared rules\n\n')[1].trim().length, 20);
});

test('write puts the file in <data>/generated and refuses odd names', () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p01-rules-'));
  try {
    const file = rulesFile.write(data, 'style.md', 'Hello.\n');
    assert.equal(file, path.join(data, 'generated', 'style.md'));
    assert.equal(fs.readFileSync(file, 'utf8'), 'Hello.\n');
    for (const bad of ['../style.md', 'style.txt', 'a/b.md', '']) assert.throws(() => rulesFile.write(data, bad, 'x'), /name/, bad);
  } finally { fs.rmSync(data, { recursive: true, force: true }); }
});
