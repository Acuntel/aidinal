'use strict';
// parts/73-personal.js: personal context reaches every orb through the rules file. It fills {{WORKSPACE_CONTEXT}} ('' by
// default) and {{PERSONAL_CONTEXT}} (ctx.personal.packFor('personal')), writes style-personal.md at each personal orb's
// start, and writes the rules again (ctx.rewriteRules) when the pack changes. A workspace orb gets that workspace and
// this computer, never another workspace's digest; a personal orb and the main orb get every digest. CTW's
// ctx.workspaceContext and CTM's ctx.memory are stand-ins here, present or not, so the part works alone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fakeCtx } = require('../test-support/fake-ctx');
const configLib = require('../lib/config');
const rulesFile = require('../lib/rules-file');
const P = require('../lib/personal-pack');
const part = require('../parts/73-personal');

const ROOT = path.join(__dirname, '..');
const GB = 1024 * 1024 * 1024;
const KEY = `s${'k'}-${'Qr7x'.repeat(8)}`;
const PLACEHOLDER = /\{\{|\}\}/;
const template = name => fs.readFileSync(path.join(ROOT, name), 'utf8').replace(/\r\n/g, '\n');

// CTW's ctx.workspaceContext, as its contract names it: each workspace's digest, its whole pack file and its section.
function workspaceStandIn(dir, texts = {}) {
  const digests = { restomo: '### Restomo\nRestomo digest: land only with the land script.', shop: '### Shop\nShop digest: prices come from tiers.', ...texts };
  return {
    spaces: () => [{ id: 'restomo', name: 'Restomo', connected: true }, { id: 'shop', name: 'Shop', connected: false }],
    digest: space => ({ text: digests[space] || '', file: path.join(dir, 'generated', `digest-${space}.md`), hash: String(digests[space]).length }),
    packFile: space => path.join(dir, 'generated', `context-${space}.md`),
    section: space => `\n## The ${space} workspace\n\nYou are working in ${space}.\n`,
    set: (space, text) => { digests[space] = text; },
  };
}

function app(t, over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-personal-part-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const config = configLib.validate({ v: 1, person: { id: 'pat', name: 'Pat', color: '#8ccbff' }, space: over.space || 'personal',
    workspaces: [{ id: 'restomo' }, { id: 'shop' }] }).config;
  const written = [];
  const ctx = fakeCtx({ ROOT, config, dataDir: dir, workdir: dir, ...over.ctx });
  // main.js writeGenerated, as CTM's ctx.rewriteRules runs it: style.md and hub.md from the rules values and the base values.
  const rewrite = () => {
    const vars = { ...ctx.rulesVars.all(), ...rulesFile.baseVars({ owner: 'Pat', root: ROOT }) };
    written.push({ style: rulesFile.build({ template: template('style.md'), vars }), hub: rulesFile.build({ template: template('hub.md'), vars }) });
  };
  if (over.rewrite !== false) ctx.rewriteRules = rewrite;
  part.start(ctx, { totalmem: () => 32 * GB, threads: () => 8, ...over.deps });
  rewrite();
  return { ctx, dir, written, rewrite };
}

const orb = (ctx, key) => { const rec = { key, dir: '' }; ctx.bus.emit('orb-open', rec); return rec; };
const rulesOf = (ctx, rec) => ctx.seams.rulesFileFor.map(fn => fn(rec)).find(f => typeof f === 'string' && f) || '';

test('the part adds WORKSPACE_CONTEXT, empty, and PERSONAL_CONTEXT, the personal pack, and ctx.personal.packFor', t => {
  const { ctx } = app(t);
  const vars = ctx.rulesVars.all();
  assert.equal(vars.WORKSPACE_CONTEXT, '');
  assert.equal(typeof vars.PERSONAL_CONTEXT, 'function');
  assert.equal(vars.PERSONAL_CONTEXT(), ctx.personal.packFor('personal'));
  assert.match(vars.PERSONAL_CONTEXT(), /^\n## Only Pat\n\nOnly Pat and this computer have what follows\. This part is private to Pat\. Never copy it into the workspace repo, notes, the mailbox, commits or anything a teammate reads\.\n\n### This computer\n\nThis computer has 32 GB of memory and 8 threads\.\n$/);
  assert.equal(ctx.seams.rulesFileFor.length, 1);
});

test('no {{...}} is left unfilled whichever packages are present: CTW, CTM, both or neither, and a workspace orb as 40-sync fills it', t => {
  for (const withWorkspace of [false, true]) {
    for (const withMemory of [false, true]) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-personal-fill-'));
      t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
      const extra = {
        ...(withWorkspace ? { workspaceContext: workspaceStandIn(dir) } : {}),
        ...(withMemory ? { memory: { ruleText: () => 'This computer has 32 GB of memory and 8 threads. Covort keeps 4 GB free for builds and test runs and 2 GB for new agents and orbs.' } } : {}),
      };
      const { ctx, written } = app(t, { ctx: extra });
      const label = JSON.stringify({ withWorkspace, withMemory });
      for (const out of [written.at(-1).style, written.at(-1).hub]) assert.doesNotMatch(out, PLACEHOLDER, label);
      const base = { ...ctx.rulesVars.all(), ...rulesFile.baseVars({ owner: 'Pat', root: ROOT }) };
      // parts/40-sync.js today: the rules values, the base values and its ship rule.
      assert.doesNotMatch(rulesFile.build({ template: template('style.md'), vars: { ...base, SHIP_RULE: 'Ship.' } }), PLACEHOLDER, label);
      // parts/40-sync.js with CTW: both values given for the workspace orb.
      const section = withWorkspace ? extra.workspaceContext.section('restomo') : '';
      const wsOrb = rulesFile.build({ template: template('style.md'), vars: { ...base, SHIP_RULE: 'Ship.', WORKSPACE_CONTEXT: section, PERSONAL_CONTEXT: ctx.personal.packFor('restomo') } });
      assert.doesNotMatch(wsOrb, PLACEHOLDER, label);
      assert.match(wsOrb, /\n## Only Pat\n/, label);
      if (withMemory) assert.match(wsOrb, /Covort keeps 4 GB free for builds and test runs and 2 GB for new agents and orbs\./, label);
      const personal = rulesOf(ctx, orb(ctx, `p-${label}`));
      assert.doesNotMatch(fs.readFileSync(personal, 'utf8'), PLACEHOLDER, label);
    }
  }
});

test('the sections sit after the last rule with one empty line before each heading', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-personal-join-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const wc = workspaceStandIn(dir);
  const { ctx, written } = app(t, { ctx: { workspaceContext: wc } });
  assert.match(written.at(-1).style, /- A browser run is muted before a page opens\.\n\n## Only Pat\n/);
  assert.match(written.at(-1).hub, /\n\n## Only Pat\n\nOnly Pat/);
  const vars = { ...ctx.rulesVars.all(), ...rulesFile.baseVars({ owner: 'Pat', root: ROOT }), WORKSPACE_CONTEXT: wc.section('restomo'), PERSONAL_CONTEXT: ctx.personal.packFor('restomo') };
  const out = rulesFile.build({ template: template('style.md'), vars });
  assert.match(out, /opens\.\n\n## The restomo workspace\n\nYou are working in restomo\.\n\n## Only Pat\n/);
  assert.doesNotMatch(out, /\n\n\n/);
});

test('a workspace orb gets no other workspace\'s digest, and its rules file is left to the workspace part', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-personal-ws-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { ctx } = app(t, { space: 'restomo', ctx: { workspaceContext: workspaceStandIn(dir) } });
  const text = ctx.personal.packFor('restomo');
  assert.doesNotMatch(text, /Restomo digest|Shop digest|Your workspaces/);
  assert.doesNotMatch(ctx.personal.packFor('shop'), /Restomo digest|Shop digest/);
  assert.doesNotMatch(ctx.personal.packFor('anything-else'), /digest/);
  assert.equal(rulesOf(ctx, orb(ctx, 'w1')), '', 'a Restomo orb is written by parts/40-sync.js, not here');
});

test('a personal orb and the main orb get every digest, the personal orb from style-personal.md written at its start', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-personal-all-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { ctx, written } = app(t, { ctx: { workspaceContext: workspaceStandIn(dir) } });
  P.add(ctx.dataDir, { title: 'Habits', text: 'Ship small pieces.' });
  const file = rulesOf(ctx, orb(ctx, 'p1'));
  assert.equal(file, path.join(ctx.dataDir, 'generated', 'style-personal.md'));
  const text = fs.readFileSync(file, 'utf8');
  for (const want of ['Restomo digest', 'Shop digest', '### Your workspaces', '#### Habits', 'Ship small pieces.', '# Covort']) assert.ok(text.includes(want), want);
  assert.ok(text.indexOf('### Your workspaces') > text.indexOf('#### Habits'));
  const hub = written.at(-1).hub;
  for (const want of ['Restomo digest', 'Shop digest', '#### Habits']) assert.ok(hub.includes(want), `the main orb is told ${want}`);
});

test('an orb keeps the space it opened in: one opened in Restomo stays a workspace orb after the space changes', t => {
  const { ctx } = app(t, { space: 'restomo' });
  const rec = orb(ctx, 'w1');
  ctx.config = { ...ctx.config, space: 'personal' };
  assert.equal(rulesOf(ctx, rec), '');
  assert.match(rulesOf(ctx, orb(ctx, 'p1')), /style-personal\.md$/);
  ctx.bus.emit('orb-closed', rec);
  assert.match(rulesOf(ctx, rec), /style-personal\.md$/, 'a closed orb starting again follows the space now');
});

test('This computer comes from ctx.memory.ruleText() when there is one, else from the totals; nothing reads process.arch', t => {
  const said = 'This computer has 16 GB of memory and 4 threads. Covort keeps 2 GB free for builds and test runs and 1 GB for new agents and orbs.';
  const withMemory = app(t, { ctx: { memory: { ruleText: () => said } } });
  assert.ok(withMemory.ctx.personal.packFor('personal').includes(`### This computer\n\n${said}\n`));
  const failing = app(t, { ctx: { memory: { ruleText: () => { throw new Error('no sample yet'); } } } });
  assert.match(failing.ctx.personal.packFor('personal'), /This computer has 32 GB of memory and 8 threads\./);
  assert.match(failing.ctx.problems.join(' '), /could not say how much memory this computer has \(no sample yet\)/);
  const odd = app(t, { ctx: { memory: { ruleText: () => 42 } }, deps: { totalmem: () => 0 } });
  assert.doesNotMatch(odd.ctx.personal.packFor('personal'), /### This computer/);
  assert.equal(odd.ctx.personal.computer(), '');
  for (const file of ['parts/73-personal.js', 'lib/personal-pack.js']) {
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, file), 'utf8'), /process\.arch/, file);
  }
});

test('the rules are written again when the pack changes (a workspace\'s context, the config, your own files), never when it is the same', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-personal-again-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const wc = workspaceStandIn(dir);
  const { ctx, written } = app(t, { ctx: { workspaceContext: wc } });
  const before = written.length;
  ctx.bus.emit('workspace-context', { space: 'restomo', hash: 'a' });
  ctx.bus.emit('config', ctx.config);
  assert.equal(written.length, before, 'nothing changed, so nothing is written');
  wc.set('restomo', '### Restomo\nRestomo digest, changed.');
  ctx.bus.emit('workspace-context', { space: 'restomo', hash: 'b' });
  assert.equal(written.length, before + 1);
  assert.match(written.at(-1).hub, /Restomo digest, changed\./);
  P.add(ctx.dataDir, { title: 'Habits', text: 'New words.' });
  ctx.bus.emit('personal-context');
  assert.equal(written.length, before + 2);
  ctx.config = { ...ctx.config, person: { ...ctx.config.person, name: 'Sam' } };
  ctx.bus.emit('config', ctx.config);
  assert.equal(written.length, before + 3, 'a new name is a new pack');
});

test('without ctx.rewriteRules nothing is written again, and a personal orb still gets the pack as it is now', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'covort-personal-norewrite-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const wc = workspaceStandIn(dir);
  const { ctx, written } = app(t, { rewrite: false, ctx: { workspaceContext: wc } });
  wc.set('shop', '### Shop\nShop digest, new.');
  ctx.bus.emit('workspace-context', { space: 'shop', hash: 'c' });
  assert.equal(written.length, 1);
  assert.match(fs.readFileSync(rulesOf(ctx, orb(ctx, 'p1')), 'utf8'), /Shop digest, new\./);
});

test('a secret file in your folder is left out of the pack and told once, by its name only', t => {
  const { ctx } = app(t);
  fs.mkdirSync(P.folderOf(ctx.dataDir), { recursive: true });
  fs.writeFileSync(path.join(P.folderOf(ctx.dataDir), 'keys.md'), `# Keys\ntoken=${KEY}`);
  P.add(ctx.dataDir, { title: 'Habits', text: 'Ship small pieces.' });
  const text = ctx.personal.packFor('personal');
  assert.doesNotMatch(text, new RegExp(KEY));
  assert.match(text, /#### Habits/);
  ctx.personal.packFor('personal');
  const told = ctx.notices.filter(n => /keys\.md/.test(n));
  assert.deepEqual(told, ['Covort leaves your context file keys.md out because a line in it looks like a key, a token or a password.']);
  assert.ok(!JSON.stringify([ctx.notices, ctx.problems]).includes(KEY));
});

test('a workspace part that fails is a problem, never a throw, and a digest of another shape is left out', t => {
  const broken = { spaces: () => { throw new Error('repo busy'); }, digest: () => ({}) };
  const one = app(t, { ctx: { workspaceContext: broken } });
  assert.doesNotMatch(one.ctx.personal.packFor('personal'), /Your workspaces/);
  assert.match(one.ctx.problems.join(' '), /could not read the workspaces' digests \(repo busy\)/);
  const odd = { spaces: () => [{ id: 'restomo', name: 'Restomo' }, 'BAD ID', 'shop', 7], digest: s => (s === 'shop' ? { text: 5 } : { text: `${s} digest.` }) };
  const two = app(t, { ctx: { workspaceContext: odd } });
  const text = two.ctx.personal.packFor('personal');
  assert.match(text, /restomo digest\./);
  assert.doesNotMatch(text, /BAD ID|shop/);
});
