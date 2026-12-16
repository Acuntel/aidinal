'use strict';
// lib/accounts.js, lib/slots.js and the account slot in lib/launch.js: the account menu and its three tags, pooled
// choices and linking, the slot folder that keeps the person's own Claude Code setup, and CLAUDE_CONFIG_DIR for orbs
// and the main orb. Everything runs in temp folders with made-up people; nothing reads the real home folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const accounts = require('../lib/accounts');
const slots = require('../lib/slots');
const launch = require('../lib/launch');
const paths = require('../lib/paths');
const configLib = require('../lib/config');
const cfg = require('../models.json');

const temps = [];
test.after(() => { for (const d of temps) fs.rmSync(d, { recursive: true, force: true }); });
function tempDir(label) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aidinal-p13-${label}-`));
  temps.push(dir);
  return dir;
}
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// ---------- the menu: Yours, then Pooled ----------

const DOC = Object.freeze({
  v: 1,
  accounts: [
    { id: 'pat-main', label: 'Main', provider: 'claude', slot: '', owner: 'pat', pooled: false },
    { id: 'pat-2', label: 'Pat Max', provider: 'claude', slot: 'account-2', owner: 'pat', pooled: true },
    { id: 'pat-3', label: 'Pat Pro', provider: 'claude', slot: 'account-5', owner: 'pat', pooled: false },
    { id: 'lee-1', label: 'Lee Max', provider: 'claude', slot: 'account-3', owner: 'lee', pooled: true },
    { id: 'lee-9', label: 'Lee Old', provider: 'claude', slot: 'account-4', owner: 'lee', pooled: true },
  ],
});
// Teammates' pooled accounts as readPeers gives them from peer-accounts.json (P15 writes it).
const PEERS = Object.freeze([
  { id: 'lee-1', label: 'Lee Max', provider: 'claude', owner: 'lee', ownerName: 'Lee', workspace: 'shop' },
  { id: 'lee-2', label: 'Lee Team', provider: 'claude', owner: 'lee', ownerName: 'Lee', workspace: 'shop' },
]);
const PEER_FILE = path.join(__dirname, 'fixtures', 'accounts-slots', 'peer-accounts.json');
const MEMBERS = Object.freeze([{ id: 'pat', name: 'Pat' }, { id: 'lee', name: 'Lee' }]);
const SIGNED = Object.freeze({ 'pat-main': true, 'pat-2': true, 'pat-3': false, 'lee-1': true });
const menu = (over = {}) => accounts.menuFor({ me: 'pat', space: 'shop', accounts: DOC, peerPooled: PEERS, signedIn: SIGNED, members: MEMBERS, ...over });

test('menuFor lists your own accounts first, tagged Yours or Yours, pooled, then a teammate\'s pooled accounts', () => {
  const items = menu();
  assert.deepEqual(items.map(i => [i.id, i.group, i.tag]), [
    ['pat-main', 'yours', 'Yours'], ['pat-2', 'yours', 'Yours, pooled'], ['pat-3', 'yours', 'Yours'],
    ['lee-1', 'pooled', 'Pooled, from Lee'], ['lee-2', 'pooled', 'Pooled, from Lee'],
  ]);
  assert.equal(items.find(i => i.id === 'lee-1').on, true, 'a linked teammate account that is signed in can be used');
  assert.equal(items.find(i => i.id === 'lee-1').slot, 'account-3');
});

test('menuFor shows an unlinked or signed-out account off with a sentence, and never a left-out one', () => {
  const items = menu();
  const unlinked = items.find(i => i.id === 'lee-2');
  assert.equal(unlinked.on, false);
  assert.equal(unlinked.say, 'Lee signs in to this account once on this computer, and then it works here.');
  const signedOut = items.find(i => i.id === 'pat-3');
  assert.equal(signedOut.on, false);
  assert.equal(signedOut.say, 'This account is signed out on this computer. Sign in to it again with accounts.ps1 signin 5.', 'the command names its own slot');
  assert.ok(!items.some(i => i.id === 'lee-9'), 'an account Lee left out never appears, even though it was linked here once');
  assert.ok(items.filter(i => i.on).every(i => i.say === ''), 'an account that can be used has no sentence');
  const mainOut = menu({ signedIn: { ...SIGNED, 'pat-main': false } }).find(i => i.id === 'pat-main');
  assert.equal(mainOut.say, 'This account is signed out on this computer. Run claude in a terminal to sign in to it again.');
});

test('menuFor names the slots folder in the sign-in command when the setting moved it', () => {
  const moved = path.join('E:', 'slots');
  assert.equal(menu({ slotsDir: moved }).find(i => i.id === 'pat-3').say,
    `This account is signed out on this computer. Sign in to it again with accounts.ps1 signin 5 -SlotsDir "${moved}".`);
});

test('menuFor in the personal space shows no pooled account and tags every own account Yours', () => {
  const items = menu({ space: 'personal' });
  assert.deepEqual(items.map(i => [i.id, i.tag]), [['pat-main', 'Yours'], ['pat-2', 'Yours'], ['pat-3', 'Yours']]);
});

test('menuFor names a teammate from members, else the name the pooled list gave, else the id with a capital', () => {
  const peers = [{ id: 'kim-1', label: 'Kim Max', provider: 'claude', owner: 'kim', workspace: 'shop' }];
  assert.equal(menu({ peerPooled: peers, members: [] }).find(i => i.id === 'kim-1').tag, 'Pooled, from Kim');
  assert.equal(menu({ peerPooled: [{ ...peers[0], ownerName: 'Kimberly' }], members: [] }).find(i => i.id === 'kim-1').tag, 'Pooled, from Kimberly');
  assert.equal(menu({ peerPooled: peers, members: [{ id: 'kim', name: 'Kim L' }] }).find(i => i.id === 'kim-1').tag, 'Pooled, from Kim L');
});

test('menuFor leaves out accounts of another provider, your own name in a peer list, and the pooled accounts of another space', () => {
  const doc = { v: 1, accounts: [...DOC.accounts, { id: 'pat-codex', label: 'Codex', provider: 'openai', slot: 'openai-1', owner: 'pat', pooled: false }] };
  const peers = [...PEERS, { id: 'pat-x', label: 'Not mine twice', provider: 'claude', owner: 'pat', ownerName: 'Pat', workspace: 'shop' },
    { id: 'lee-7', label: 'Lee Other', provider: 'claude', owner: 'lee', ownerName: 'Lee', workspace: 'other' }];
  const items = menu({ accounts: doc, peerPooled: peers });
  assert.ok(!items.some(i => ['pat-codex', 'pat-x', 'lee-7'].includes(i.id)));
  assert.deepEqual(menu({ peerPooled: peers, space: 'other' }).filter(i => i.group === 'pooled').map(i => i.id), ['lee-7']);
});

test('readPeers reads peer-accounts.json in the shape the workspace part writes it, and leaves out what is not valid', () => {
  const peers = accounts.readPeers(PEER_FILE);
  assert.deepEqual(peers, [
    { id: 'lee-1', label: 'Lee Max', provider: 'claude', owner: 'lee', ownerName: 'Lee', workspace: 'shop' },
    { id: 'lee-2', label: 'Lee Team', provider: 'claude', owner: 'lee', ownerName: 'Lee', workspace: 'shop' },
    { id: 'kim-1', label: 'Kim Max', provider: 'claude', owner: 'kim', ownerName: 'Kim Long', workspace: 'other' },
  ], 'a bad id, no workspace, a bad owner and the personal space are left out');
  const items = accounts.menuFor({ me: 'pat', space: 'shop', accounts: DOC, peerPooled: peers, signedIn: SIGNED, members: [] });
  assert.deepEqual(items.filter(i => i.group === 'pooled').map(i => [i.id, i.tag, i.on]), [['lee-1', 'Pooled, from Lee', true], ['lee-2', 'Pooled, from Lee', false]]);
  assert.deepEqual(accounts.menuFor({ me: 'pat', space: 'other', accounts: DOC, peerPooled: peers, members: [] }).filter(i => i.group === 'pooled').map(i => i.tag), ['Pooled, from Kim Long']);
  assert.deepEqual(accounts.readPeers(path.join(tempDir('peers'), 'missing.json')), []);
});

test('a sign-in found in a slot is off and nobody\'s until the person says it is theirs, or links it to a teammate\'s pooled account', () => {
  const found = accounts.ensure({ v: 1, accounts: [] }, 'pat', ['account-3']);
  const item = accounts.menuFor({ me: 'pat', space: 'shop', accounts: found, signedIn: { 'pat-3': true } }).find(i => i.slot === 'account-3');
  assert.deepEqual([item.id, item.on, item.tag], ['pat-3', false, 'New sign-in']);
  assert.equal(item.say, 'Someone signed in to account-3 on this computer. Say whose sign-in it is in Settings, under Accounts, and then it works here.');
  assert.deepEqual(accounts.publishable(found, 'pat'), [], 'a found sign-in is never offered to the workspace');
  assert.throws(() => accounts.setPooled(found, 'pat-3', true, 'pat'), /^Error: Say whose sign-in is in account-3 first, in Settings under Accounts\.$/);
  const mine = accounts.claim(found, 'account-3', 'pat');
  assert.equal(found.accounts[1].found, true, 'the list given is never changed');
  const own = accounts.menuFor({ me: 'pat', space: 'shop', accounts: mine, signedIn: { 'pat-3': true } }).find(i => i.slot === 'account-3');
  assert.deepEqual([own.on, own.tag], [true, 'Yours']);
  assert.deepEqual(accounts.publishable(accounts.setPooled(mine, 'pat-3', true, 'pat'), 'pat'), [{ id: 'pat-3', label: 'Account 3', provider: 'claude' }]);
  assert.throws(() => accounts.claim(mine, 'account-3', 'pat'), /^Error: There is no new sign-in in account-3 to mark as yours\.$/);
  const linked = accounts.link(found, { id: 'lee-1', label: 'Lee Max', provider: 'claude', owner: 'lee' }, 'account-3');
  assert.deepEqual(linked.accounts.map(a => [a.id, a.slot, a.owner, a.found === true]), [['pat-main', '', 'pat', false], ['lee-1', 'account-3', 'lee', false]]);
});

test('ensure gives what the person\'s old id owned on this computer to the new id, keeping the ids, and leaves a teammate\'s linked account alone', () => {
  const old = { v: 1, accounts: [
    { id: 'owner-main', label: 'Main', provider: 'claude', slot: '', owner: 'owner', pooled: false },
    { id: 'owner-1', label: 'Account 1', provider: 'claude', slot: 'account-1', owner: 'owner', pooled: true },
    { id: 'owner-2', label: 'Account 2', provider: 'claude', slot: 'account-2', owner: 'owner', pooled: false, found: true },
    { id: 'lee-1', label: 'Lee Max', provider: 'claude', slot: 'account-3', owner: 'lee', pooled: true },
  ] };
  const next = accounts.ensure(old, 'pat', ['account-1', 'account-2', 'account-3']);
  assert.deepEqual(next.accounts.map(a => [a.id, a.owner]), [['owner-main', 'pat'], ['owner-1', 'pat'], ['owner-2', 'pat'], ['lee-1', 'lee']]);
  assert.deepEqual(accounts.menuFor({ me: 'pat', space: 'personal', accounts: next }).map(i => i.id), ['owner-main', 'owner-1', 'owner-2'], 'both slots stay in the menu');
  assert.deepEqual(accounts.ensure(next, 'pat', ['account-1', 'account-2', 'account-3']), next, 'nothing new means the same list');
});

test('setPooled and link give a new list that save writes to accounts.json, and load reads it back', () => {
  const dir = tempDir('accounts');
  const found = accounts.ensure(accounts.load(dir), 'pat', ['account-1']);
  assert.deepEqual(found.accounts.map(a => [a.id, a.label, a.slot, a.owner, a.pooled, a.found === true]), [['pat-main', 'Main', '', 'pat', false, false], ['pat-1', 'Account 1', 'account-1', 'pat', false, true]]);
  const start = accounts.claim(found, 'account-1', 'pat');
  const pooled = accounts.setPooled(start, 'pat-1', true, 'pat');
  assert.equal(start.accounts[1].pooled, false, 'the list given is never changed');
  accounts.save(dir, pooled);
  assert.equal(readJson(path.join(dir, 'accounts.json')).accounts.find(a => a.id === 'pat-1').pooled, true);
  const linked = accounts.link(accounts.load(dir), { id: 'lee-1', label: 'Lee Max', provider: 'claude', owner: 'lee' }, 'account-1');
  accounts.save(dir, linked);
  const back = readJson(path.join(dir, 'accounts.json'));
  assert.equal(back.v, 1);
  assert.deepEqual(back.accounts.map(a => [a.id, a.slot, a.owner, a.pooled]), [['pat-main', '', 'pat', false], ['lee-1', 'account-1', 'lee', true]],
    'a linked teammate account takes the slot over from the account found there');
  assert.deepEqual(accounts.load(dir).accounts, back.accounts);
  assert.throws(() => accounts.setPooled(linked, 'lee-1', false, 'pat'), /^Error: Only Lee can choose whether Lee Max is pooled\.$/);
  assert.throws(() => accounts.setPooled(linked, 'nobody', true, 'pat'), /^Error: There is no account called nobody\.$/);
  assert.throws(() => accounts.link(linked, { id: 'lee-2', label: 'Lee Team', provider: 'claude', owner: 'lee' }, '..'), /slot/);
});

test('load keeps only valid accounts, sets a broken file aside, and ensure finds slots without doubling them', () => {
  const dir = tempDir('accounts-bad');
  fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify({ v: 1, accounts: [
    { id: 'pat-main', label: 'Main', provider: 'claude', slot: '', owner: 'pat', pooled: false },
    { id: 'Bad Id', label: 'x', provider: 'claude', slot: '', owner: 'pat', pooled: false },
    { id: 'pat-7', label: 'Seven', provider: 'claude', slot: '..\\escape', owner: 'pat', pooled: false },
    { id: 'pat-8', label: 'Eight\u0007', provider: 'claude', slot: 'account-8', owner: 'pat', pooled: false },
    'not an account',
  ] }));
  assert.deepEqual(accounts.load(dir).accounts.map(a => a.id), ['pat-main']);
  fs.writeFileSync(path.join(dir, 'accounts.json'), '{ not json');
  const broken = accounts.load(dir);
  assert.deepEqual(broken.accounts, []);
  assert.notEqual(broken.blocked, true, 'a list really set aside starts again');
  assert.match(broken.problem, /^The account list could not be read, so it was kept as accounts\.json\.bad/);
  assert.ok(fs.existsSync(path.join(dir, 'accounts.json.bad')));
  // A broken list that cannot be set aside stays as it is, and nothing may be saved over it.
  fs.writeFileSync(path.join(dir, 'accounts.json'), '{ broken');
  fs.rmSync(path.join(dir, 'accounts.json.bad'));
  fs.mkdirSync(path.join(dir, 'accounts.json.bad'));
  fs.writeFileSync(path.join(dir, 'accounts.json.bad', 'kept.txt'), 'x');
  const stuck = accounts.load(dir);
  assert.equal(stuck.blocked, true);
  assert.match(stuck.problem, /^The account list could not be read or set aside \(.+\), so nothing is saved to it until it can be\.$/);
  assert.equal(fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8'), '{ broken');
  // A list that cannot be read at all (here a folder in its place) blocks saving too.
  fs.rmSync(path.join(dir, 'accounts.json'));
  fs.mkdirSync(path.join(dir, 'accounts.json'));
  const unreadable = accounts.load(dir);
  assert.deepEqual([unreadable.accounts, unreadable.blocked], [[], true]);
  assert.match(unreadable.problem, /^The account list could not be read \(.+\), so nothing is saved to it until it can be\.$/);
  const once = accounts.ensure({ v: 1, accounts: [] }, 'pat', ['account-2', 'account-10', 'account-1']);
  assert.deepEqual(once.accounts.map(a => a.slot), ['', 'account-1', 'account-2', 'account-10']);
  assert.deepEqual(accounts.ensure(once, 'pat', ['account-2']), once, 'nothing new means the same list');
});

test('findSlots lists the account-<n> folders of the slots folder, and slotsDirFor falls back to the home folder', () => {
  const dir = tempDir('slots-dir');
  for (const name of ['account-2', 'account-1', 'openai-1', 'notes']) fs.mkdirSync(path.join(dir, name));
  fs.writeFileSync(path.join(dir, 'account-3'), 'a file, not a slot');
  assert.deepEqual(accounts.findSlots(dir), ['account-1', 'account-2']);
  assert.deepEqual(accounts.findSlots(path.join(dir, 'missing')), []);
  const home = path.join('D:', 'home', 'pat');
  assert.equal(accounts.slotsDirFor({ accounts: { slotsDir: '' } }, home), path.join(home, '.claude-accounts'));
  assert.equal(accounts.slotsDirFor({ accounts: { slotsDir: path.join('E:', 'slots') } }, home), path.join('E:', 'slots'));
});

test('publishable gives only your own pooled accounts, with no slot, owner or sign-in', () => {
  assert.deepEqual(accounts.publishable(DOC, 'pat'), [{ id: 'pat-2', label: 'Pat Max', provider: 'claude' }]);
  assert.deepEqual(accounts.publishable(DOC, 'lee'), [{ id: 'lee-1', label: 'Lee Max', provider: 'claude' }, { id: 'lee-9', label: 'Lee Old', provider: 'claude' }]);
});

// ---------- envFor and launch: the slot reaches orbs and the main orb ----------

const SLOTS_DIR = path.join('D:', 'slots');
const ORB_ID = paths.newOrbId('patpc0a1b', 1700000000000, () => Buffer.from([0x4c, 0x1a]));
const DATA = path.join('D:', 'data');
const FILES = Object.freeze({ settings: path.join(DATA, 'generated', 'claude-settings.json'), rules: path.join(DATA, 'generated', 'style.md'), board: path.join(DATA, 'board.json'), data: DATA });
const TOOLS = Object.freeze({ claude: path.join('D:', 'bin', 'claude.exe'), node: path.join('D:', 'node', 'node.exe'), nodeDir: path.join('D:', 'node') });
const CONFIG = Object.freeze({ ...configLib.validate({}).config, person: { id: 'pat', name: 'Pat', color: '#8ccbff' }, computer: 'patpc0a1b' });
const REC = Object.freeze({ key: 'sonnet#1', orbId: ORB_ID, dir: path.join(DATA, 'orbs', ORB_ID), boardName: 'Sonnet', session: '', triedResume: false });
const orbSpec = over => launch.spawnSpec({ model: 'sonnet', cfg, config: CONFIG, tools: TOOLS, rec: REC, files: FILES, workdir: path.join('D:', 'work'), extraEnv: {}, smoke: false, baseEnv: { Path: 'P' }, ...over });
const mainSpec = over => launch.mainOrbTermSpec({ model: 'claude-fable-5-2', config: CONFIG, tools: TOOLS, workdir: path.join('D:', 'work'), orbDir: path.join(DATA, 'main-orb'), files: FILES, extraEnv: {}, smoke: false, baseEnv: { Path: 'P' }, ...over });

test('envFor sets nothing for the empty slot and CLAUDE_CONFIG_DIR for a slot, and refuses a slot name that leaves the folder', () => {
  assert.deepEqual(accounts.envFor(DOC.accounts[0], SLOTS_DIR), {});
  assert.deepEqual(accounts.envFor(DOC.accounts[1], SLOTS_DIR), { CLAUDE_CONFIG_DIR: path.join(SLOTS_DIR, 'account-2') });
  assert.throws(() => accounts.envFor({ ...DOC.accounts[1], slot: '..' }, SLOTS_DIR), /^Error: The account Pat Max has a slot name that is not valid\.$/);
  assert.throws(() => accounts.envFor({ ...DOC.accounts[1], provider: 'openai' }, SLOTS_DIR), /^Error: The account Pat Max is not a Claude account\.$/);
});

test('launch passes the slot for orbs and the main orb, and nothing for Main', () => {
  const slotEnv = accounts.envFor(DOC.accounts[1], SLOTS_DIR);
  assert.equal(orbSpec({ extraEnv: slotEnv }).env.CLAUDE_CONFIG_DIR, path.join(SLOTS_DIR, 'account-2'));
  assert.equal(mainSpec({ extraEnv: slotEnv }).env.CLAUDE_CONFIG_DIR, path.join(SLOTS_DIR, 'account-2'));
  assert.equal(orbSpec().env.CLAUDE_CONFIG_DIR, undefined);
  assert.equal(mainSpec().env.CLAUDE_CONFIG_DIR, undefined);
  assert.equal(orbSpec({ baseEnv: { Path: 'P', CLAUDE_CONFIG_DIR: path.join('D:', 'other') } }).env.CLAUDE_CONFIG_DIR, undefined, 'an inherited one never passes');
});

test('in the self-check a slot in the check\'s temp folder is kept, and any other folder gives way to the check\'s own', () => {
  const run = tempDir('smoke-run');
  const smokeEnv = { Path: 'P', AIDINAL_SMOKE: '1', AIDINAL_SMOKE_CLAUDE_CONFIG: path.join(run, 'claude-config'), TEMP: path.join(run, 'tmp'), TMP: path.join(run, 'tmp') };
  const tempSlot = path.join(run, 'tmp', 'slots', 'account-1');
  assert.equal(orbSpec({ smoke: true, baseEnv: smokeEnv, extraEnv: { CLAUDE_CONFIG_DIR: tempSlot } }).env.CLAUDE_CONFIG_DIR, tempSlot);
  assert.equal(mainSpec({ smoke: true, baseEnv: smokeEnv, extraEnv: { CLAUDE_CONFIG_DIR: tempSlot } }).env.CLAUDE_CONFIG_DIR, tempSlot);
  for (const outside of [path.join(os.homedir(), '.claude-accounts', 'account-1'), path.join(os.homedir(), '.claude'), path.join('D:', 'slots', 'account-1'), 'relative-slot']) {
    assert.equal(orbSpec({ smoke: true, baseEnv: smokeEnv, extraEnv: { CLAUDE_CONFIG_DIR: outside } }).env.CLAUDE_CONFIG_DIR, path.join(run, 'claude-config'), outside);
  }
  assert.equal(orbSpec({ smoke: true, baseEnv: smokeEnv }).env.CLAUDE_CONFIG_DIR, path.join(run, 'claude-config'));
});

test('launch no longer passes AIDINAL_ORB_KEY, AIDINAL_BOARD or AIDINAL_ORB_STATE, and AIDINAL_OWNER is the person id', () => {
  const e = orbSpec({ extraEnv: { AIDINAL_CHECKS: '["npm test"]', AIDINAL_SHIP_GATE: 'checks' } }).env;
  for (const k of ['AIDINAL_ORB_KEY', 'AIDINAL_BOARD', 'AIDINAL_ORB_STATE']) assert.equal(e[k], undefined, k);
  assert.equal(e.AIDINAL_OWNER, 'pat');
  assert.equal(e.AIDINAL_ORB_ID, ORB_ID);
  assert.equal(e.AIDINAL_ORB_DIR, REC.dir);
  assert.equal(e.AIDINAL_DATA, DATA);
  assert.equal(e.AIDINAL_CHECKS, '["npm test"]', 'what ctx.orbEnv adds still passes');
  assert.equal(e.AIDINAL_SHIP_GATE, 'checks');
  assert.ok(e.Path.startsWith(TOOLS.nodeDir + ';'), 'the found node stays first on Path');
  assert.equal(mainSpec().env.AIDINAL_OWNER, 'pat');
  assert.equal(orbSpec({ files: { ...FILES, board: '' } }).error, undefined, 'the board file is no longer needed to start');
});

// ---------- slots: a made-up home and its mirror ----------

const HOME_JSON = Object.freeze({
  oauthAccount: { accountUuid: 'made-up', emailAddress: 'pat@example.com' }, userID: 'made-up-user', email: 'pat@example.com',
  hasCompletedOnboarding: true, lastOnboardingVersion: '2.1.330', theme: 'dark', numStartups: 40,
  mcpServers: { files: { command: 'node', args: ['files.js'] } },
  projects: { 'D:/work': { hasTrustDialogAccepted: true, allowedTools: ['Bash'], history: ['secret words'] }, 'D:/other': { hasTrustDialogAccepted: false } },
});

/** A temp home: .claude with folders, the three copied files, a credentials file, and .claude.json beside it. */
function madeUpHome() {
  const home = tempDir('home');
  const claude = path.join(home, '.claude');
  for (const d of ['projects', 'skills', 'agents', 'rules', 'backups', 'commands']) fs.mkdirSync(path.join(claude, d), { recursive: true });
  fs.writeFileSync(path.join(claude, 'projects', 'session-1.jsonl'), '{}\n');
  fs.writeFileSync(path.join(claude, 'settings.json'), JSON.stringify({ theme: 'dark', env: { MADE_UP: '1' } }));
  fs.writeFileSync(path.join(claude, 'CLAUDE.md'), '# Rules\n');
  fs.writeFileSync(path.join(claude, 'keybindings.json'), '[]');
  fs.writeFileSync(path.join(claude, '.credentials.json'), '{"made":"up"}');
  fs.writeFileSync(path.join(claude, 'history.jsonl'), '{}\n');
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify(HOME_JSON));
  return { home, claude, json: path.join(home, '.claude.json'), slot: path.join(home, '.claude-accounts', 'account-1') };
}

test('plan gives a junction for every top-level folder except backups, and copies of settings.json, CLAUDE.md and keybindings.json', () => {
  const h = madeUpHome();
  const actions = slots.plan(h.claude, h.slot);
  assert.deepEqual(actions[0], { op: 'mkdir', path: h.slot });
  const links = actions.filter(a => a.op === 'junction').map(a => [path.basename(a.path), a.target]);
  assert.deepEqual(links.sort(), ['agents', 'commands', 'projects', 'rules', 'skills'].map(n => [n, path.join(h.claude, n)]));
  assert.deepEqual(actions.filter(a => a.op === 'copy').map(a => path.basename(a.to)).sort(), ['CLAUDE.md', 'keybindings.json', 'settings.json']);
  assert.ok(!actions.some(a => /credentials|history|backups/.test(String(a.path || a.to))), 'the sign-in, the history and the backups stay the slot\'s own');
  assert.throws(() => slots.plan(h.claude, path.join(h.claude, 'inside')), /^Error: A slot cannot be inside the Claude Code folder it shares\.$/);
  assert.throws(() => slots.plan(path.join(h.home, 'missing'), h.slot), /^Error: The Claude Code folder to share was not found/);
});

test('plan refuses a slot that leads through a link into the folder it shares, and a slot that holds that folder', () => {
  const h = madeUpHome();
  fs.mkdirSync(path.dirname(h.slot), { recursive: true });
  fs.symlinkSync(h.claude, h.slot, 'junction');
  try {
    assert.throws(() => slots.plan(h.claude, h.slot), /^Error: A slot cannot be inside the Claude Code folder it shares\.$/);
    assert.deepEqual(slots.mirror({ homeClaude: h.claude, homeJson: h.json, slotDir: h.slot }).problems, ['A slot cannot be inside the Claude Code folder it shares.']);
    assert.deepEqual(fs.readdirSync(h.claude).sort(), ['.credentials.json', 'CLAUDE.md', 'agents', 'backups', 'commands', 'history.jsonl', 'keybindings.json', 'projects', 'rules', 'settings.json', 'skills'],
      'nothing in the shared folder was moved');
  } finally {
    fs.unlinkSync(h.slot);
  }
  assert.throws(() => slots.plan(h.claude, h.home), /^Error: A slot cannot hold the Claude Code folder it shares\.$/);
});

test('apply makes the junctions and copies, a second plan has nothing to do, and a changed settings.json is copied again', () => {
  const h = madeUpHome();
  const first = slots.apply(slots.plan(h.claude, h.slot));
  assert.deepEqual(first.problems, []);
  assert.ok(fs.lstatSync(path.join(h.slot, 'projects')).isSymbolicLink());
  assert.deepEqual(fs.readdirSync(path.join(h.slot, 'projects')), ['session-1.jsonl'], 'the slot sees the shared projects folder');
  assert.equal(fs.readFileSync(path.join(h.slot, 'settings.json'), 'utf8'), fs.readFileSync(path.join(h.claude, 'settings.json'), 'utf8'));
  assert.ok(!fs.existsSync(path.join(h.slot, '.credentials.json')));
  assert.deepEqual(slots.plan(h.claude, h.slot), []);
  fs.writeFileSync(path.join(h.slot, 'settings.json'), '{"changed":"by Claude Code"}');
  assert.deepEqual(slots.plan(h.claude, h.slot).map(a => a.op), ['copy']);
  fs.mkdirSync(path.join(h.claude, 'plugins'));
  assert.deepEqual(slots.plan(h.claude, h.slot).map(a => a.op).sort(), ['copy', 'junction']);
});

test('apply moves a slot\'s own folder with files aside, replaces an empty one, relinks a moved one, and never deletes a file', () => {
  const h = madeUpHome();
  fs.mkdirSync(path.join(h.slot, 'projects'), { recursive: true });
  fs.writeFileSync(path.join(h.slot, 'projects', 'own-session.jsonl'), '{}\n');
  fs.mkdirSync(path.join(h.slot, 'skills'));
  const elsewhere = tempDir('elsewhere');
  fs.symlinkSync(elsewhere, path.join(h.slot, 'agents'), 'junction');
  const actions = slots.plan(h.claude, h.slot);
  assert.deepEqual(actions.filter(a => ['aside', 'replace', 'relink'].includes(a.op)).map(a => [a.op, path.basename(a.path)]).sort(),
    [['aside', 'projects'], ['relink', 'agents'], ['replace', 'skills']]);
  assert.deepEqual(slots.apply(actions).problems, []);
  assert.ok(fs.existsSync(path.join(h.slot, 'projects.before-aidinal', 'own-session.jsonl')), 'the slot\'s own sessions are kept beside it');
  for (const name of ['projects', 'skills', 'agents']) assert.ok(fs.lstatSync(path.join(h.slot, name)).isSymbolicLink(), name);
  assert.ok(fs.existsSync(elsewhere), 'relinking never touches the old target');
});

test('syncGlobal merges only SHARED_KEYS: never oauthAccount, userID or email, and from projects only the trust', () => {
  assert.deepEqual([...slots.SHARED_KEYS], ['mcpServers', 'hasCompletedOnboarding', 'lastOnboardingVersion', 'theme', 'projects']);
  const slotJson = { oauthAccount: { accountUuid: 'slot-own' }, userID: 'slot-user', numStartups: 2, mcpServers: { own: { command: 'own' } }, projects: { 'D:/work': { history: ['slot words'] } } };
  const merged = slots.syncGlobal(HOME_JSON, slotJson);
  assert.deepEqual(merged.oauthAccount, { accountUuid: 'slot-own' });
  assert.equal(merged.userID, 'slot-user');
  assert.equal(merged.email, undefined);
  assert.equal(merged.numStartups, 2);
  assert.equal(merged.hasCompletedOnboarding, true);
  assert.equal(merged.lastOnboardingVersion, '2.1.330');
  assert.equal(merged.theme, 'dark');
  assert.deepEqual(merged.mcpServers, { own: { command: 'own' }, files: { command: 'node', args: ['files.js'] } });
  assert.deepEqual(merged.projects, { 'D:/work': { history: ['slot words'], hasTrustDialogAccepted: true } });
  assert.deepEqual(slotJson.projects, { 'D:/work': { history: ['slot words'] } }, 'the slot object given is never changed');
  assert.deepEqual(slots.syncGlobal(HOME_JSON, {}, ['theme', 'oauthAccount']), { theme: 'dark' }, 'a key outside SHARED_KEYS is never merged');
  assert.deepEqual(slots.syncGlobal(null, null), {});
});

test('syncGlobalFile writes the slot .claude.json atomically, and merges again when the file changed meanwhile', () => {
  const h = madeUpHome();
  fs.mkdirSync(h.slot, { recursive: true });
  const slotFile = path.join(h.slot, '.claude.json');
  assert.deepEqual(slots.syncGlobalFile(h.json, slotFile), { changed: true, problem: '' });
  assert.equal(readJson(slotFile).theme, 'dark');
  assert.equal(readJson(slotFile).oauthAccount, undefined);
  assert.deepEqual(slots.syncGlobalFile(h.json, slotFile), { changed: false, problem: '' });
  fs.writeFileSync(slotFile, JSON.stringify({ oauthAccount: { accountUuid: 'slot-own' } }));
  let changedOnce = false;
  // Claude Code writes the slot file while the merged one is being written beside it.
  const racing = { ...fs, writeFileSync(file, data) {
    fs.writeFileSync(file, data);
    if (!changedOnce && String(file).startsWith(slotFile + '.')) { changedOnce = true; fs.writeFileSync(slotFile, JSON.stringify({ oauthAccount: { accountUuid: 'slot-own' }, numStartups: 9 })); }
  } };
  assert.deepEqual(slots.syncGlobalFile(h.json, slotFile, racing), { changed: true, problem: '' });
  const after = readJson(slotFile);
  assert.equal(after.numStartups, 9, 'a change Claude Code made meanwhile is kept');
  assert.equal(after.hasCompletedOnboarding, true);
  fs.writeFileSync(slotFile, '{ broken');
  assert.match(slots.syncGlobalFile(h.json, slotFile).problem, /could not be read, so it was left as it is\.$/);
});

test('ready reports onboarding, theme and trust for the work folder', () => {
  assert.deepEqual(slots.ready(slots.syncGlobal(HOME_JSON, {}), path.join('D:', 'work', 'shop')), { ok: true, missing: [] });
  assert.deepEqual(slots.ready({}, path.join('D:', 'work')), { ok: false, missing: ['onboarding', 'theme', 'trust'] });
  assert.deepEqual(slots.ready({ hasCompletedOnboarding: true, theme: 'light' }, path.join('D:', 'other')), { ok: false, missing: ['trust'] });
});

test('mirror makes a slot ready from the home folder in one call, and hasSession finds a chat through the shared projects folder', () => {
  const h = madeUpHome();
  const r = slots.mirror({ homeClaude: h.claude, homeJson: h.json, slotDir: h.slot });
  assert.deepEqual(r.problems, []);
  assert.equal(slots.ready(readJson(path.join(h.slot, '.claude.json')), path.join('D:', 'work')).ok, true);
  fs.mkdirSync(path.join(h.claude, 'projects', 'D--work'));
  fs.writeFileSync(path.join(h.claude, 'projects', 'D--work', '00000000-0000-4000-8000-000000000021.jsonl'), '{}\n');
  assert.equal(slots.hasSession(h.slot, '00000000-0000-4000-8000-000000000021'), true);
  assert.equal(slots.hasSession(h.slot, 'missing-session'), false);
  assert.equal(slots.hasSession(h.slot, '../../x'), false);
});
