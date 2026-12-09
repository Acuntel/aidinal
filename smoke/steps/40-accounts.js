'use strict';
// The accounts part in the running app (parts/30-accounts.js), on two made-up slots in the check's own temp folder:
// account-1 signed in (a made-up credentials file, marked as the person's in Settings) and account-2 not. The check's
// own Claude Code folder stands in for ~/.claude, with a made-up settings.json, memory file, skill and finished first
// run. With the fake Claude Code an orb
// starts on Main, [stopfail limit] makes an account line naming Account 1, and Switch account restarts the fake on the
// slot with --resume once: the same chat comes back from the slot's shared projects folder, [env CLAUDE_CONFIG_DIR]
// prints set there, and the slot's settings.json equals the home's. Main's own start, as the app makes it outside the
// check, carries no CLAUDE_CONFIG_DIR. With the real Claude Code, or with --no-prompt, nothing is started or typed: a
// stopfail line written by hand into a quiet orb's folder goes through the same part, and the switch only sets the
// account. Everything the step adds to the check's folders is taken away again at its end.
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('./20-status.js');

const MODEL = 'sonnet';
const TURN_MS = 120000;
const HOME_FILES = Object.freeze(['settings.json', 'CLAUDE.md', '.claude.json']);
const MADE_UP_SETTINGS = { permissions: { allow: ['Read'] }, aidinalSelfCheck: 'accounts' };

const readOr = (file, fallback) => { try { return fs.readFileSync(file); } catch { return fallback; } };
const parse = text => { try { return JSON.parse(text); } catch { return null; } };
const isUnder = (child, parent) => path.resolve(child).toLowerCase().startsWith(path.resolve(parent).toLowerCase() + path.sep);

/** The check's own Claude Code folder gets a made-up setup; what was there before is kept to put back. */
function madeUpHome(h) {
  const { ctx } = h;
  const home = process.env.AIDINAL_SMOKE_CLAUDE_CONFIG;
  h.assert(home && path.isAbsolute(home), 'The self-check has no Claude Code folder of its own.');
  const kept = HOME_FILES.map(name => ({ file: path.join(home, name), was: readOr(path.join(home, name), null) }));
  const skills = path.join(home, 'skills');
  const madeSkills = !fs.existsSync(skills);
  fs.writeFileSync(path.join(home, 'settings.json'), JSON.stringify(MADE_UP_SETTINGS, null, 2));
  fs.writeFileSync(path.join(home, 'CLAUDE.md'), '# Made-up memory for the self-check\n');
  fs.mkdirSync(path.join(skills, 'made-up-skill'), { recursive: true });
  fs.writeFileSync(path.join(skills, 'made-up-skill', 'SKILL.md'), '# A made-up skill\n');
  const had = parse(String(readOr(path.join(home, '.claude.json'), '{}'))) || {};
  const trust = { [ctx.workdir.split(path.sep).join('/')]: { hasTrustDialogAccepted: true } };
  const global = { ...had, hasCompletedOnboarding: true, theme: 'dark', projects: { ...(had.projects || {}), ...trust } };
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify(global, null, 2));
  return { home, kept, skills: madeSkills ? skills : '' };
}

/** Two slots in the check's temp folder: account-1 signed in with a made-up credentials file, account-2 not. */
function madeUpSlots() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-smoke-slots-'));
  fs.mkdirSync(path.join(root, 'account-1'));
  fs.writeFileSync(path.join(root, 'account-1', '.credentials.json'), '{}');
  fs.mkdirSync(path.join(root, 'account-2'));
  return root;
}

/**
 * The setting that points the app at the slots; once the part has found them, the person says in Settings that the
 * sign-in in account-1 is theirs, as a found sign-in is nobody's until then. Then the menu.
 */
async function pointAt(h, home, root) {
  const { ctx } = h;
  ctx.setConfig({ ...ctx.config, accounts: { ...ctx.config.accounts, slotsDir: root } });
  await h.until(() => ctx.accounts.menu().some(i => i.slot === 'account-1'), { what: 'the part to find account-1' });
  await require(path.join(ctx.ROOT, 'lib', 'settings-model.js')).of(ctx).set('accounts.whose.account_1', 'mine');
  const items = await h.until(() => {
    const menu = ctx.accounts.menu();
    return menu.some(i => i.slot === 'account-1' && i.on) && menu.some(i => i.slot === 'account-2' && !i.on) ? menu : null;
  }, { what: 'Account 1 signed in and Account 2 signed out in the menu' });
  const bySlot = slot => items.find(i => i.slot === slot);
  return { root, home, main: bySlot(''), one: bySlot('account-1'), two: bySlot('account-2'), slotDir: path.join(root, 'account-1') };
}

// A slot's links are taken away as links before the folder goes, so nothing is ever removed through one.
function removeSlots(root) {
  for (const slot of fs.readdirSync(root)) {
    const dir = path.join(root, slot);
    for (const name of fs.readdirSync(dir)) {
      const at = path.join(dir, name);
      if (fs.lstatSync(at).isSymbolicLink()) fs.unlinkSync(at);
    }
  }
  fs.rmSync(root, { recursive: true, force: true });
}

function putBackHome(home) {
  for (const k of home.kept) {
    if (k.was === null) fs.rmSync(k.file, { force: true });
    else fs.writeFileSync(k.file, k.was);
  }
  if (home.skills) fs.rmSync(home.skills, { recursive: true, force: true });
}

/** The slot keeps the home's setup: settings.json copied byte for byte, and the skills folder shared through a link. */
function checkSetup(h, p) {
  const same = readOr(path.join(p.home, 'settings.json'), Buffer.from('home')).equals(readOr(path.join(p.slotDir, 'settings.json'), Buffer.from('slot')));
  h.assert(same, "The slot's settings.json is not the same as the home's.");
  const skills = path.join(p.slotDir, 'skills');
  h.assert(fs.lstatSync(skills).isSymbolicLink() && fs.existsSync(path.join(skills, 'made-up-skill', 'SKILL.md')), 'The slot does not share the home skills folder.');
  const global = parse(String(readOr(path.join(p.slotDir, '.claude.json'), ''))) || {};
  h.assert(global.hasCompletedOnboarding === true && !('oauthAccount' in global), "The slot's .claude.json did not get only the shared keys.");
}

// Main's start and the slot's, as the app makes them outside the self-check: what [env CLAUDE_CONFIG_DIR] would print.
function outsideCheck(h, rec, p) {
  const { ctx } = h;
  const launch = require(path.join(ctx.ROOT, 'lib', 'launch.js'));
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE_CONFIG_DIR|AIDINAL_SMOKE\w*)$/i.test(k)));
  const specFor = id => launch.spawnSpec({
    model: MODEL, cfg: ctx.cfg, config: ctx.config, tools: { ...ctx.tools, claude: ctx.tools.claude || 'claude.exe' }, rec, workdir: ctx.workdir,
    files: { settings: ctx.generated.settings, rules: ctx.generated.rules, data: ctx.dataDir }, extraEnv: ctx.accounts.envFor(id), smoke: false, baseEnv: base,
  });
  const says = spec => {
    h.assert(!spec.error, `A start outside the self-check was refused: ${spec.error}`);
    return `CLAUDE_CONFIG_DIR ${Object.keys(spec.env).some(k => k.toUpperCase() === 'CLAUDE_CONFIG_DIR') ? 'set' : 'not set'}`;
  };
  const main = says(specFor(p.main.id)), slot = says(specFor(p.one.id));
  h.assert(main === 'CLAUDE_CONFIG_DIR not set' && slot === 'CLAUDE_CONFIG_DIR set', `Outside the check Main gives ${main} and the slot ${slot}.`);
  return { main, slot };
}

async function limitLine(h, rec) {
  const line = await h.until(() => S.needsFor(h.ctx, rec, 'account')[0], { timeout: TURN_MS, what: 'the account line' });
  h.assert(JSON.stringify(line.buttons) === '["switch-account","wait"]', `The account line has the buttons ${JSON.stringify(line.buttons)}.`);
  return line;
}

/** Types [env CLAUDE_CONFIG_DIR] and gives what the fake printed for it. */
async function envSays(h, rec, run) {
  const from = run.screen().length;
  S.prompt(h, rec, '[env CLAUDE_CONFIG_DIR]');
  const said = await h.until(() => (run.screen().slice(from).match(/CLAUDE_CONFIG_DIR (?:not )?set/) || [])[0], { timeout: TURN_MS, what: 'the fake to print CLAUDE_CONFIG_DIR' });
  await h.until(() => /> $/.test(run.screen()), { timeout: TURN_MS, what: 'the prompt after [env]' });
  return said;
}

async function switchOnFake(h, rec, p, run) {
  const { ctx } = h;
  const session = rec.session;
  const before = S.linesOf(rec).length;
  const r = ctx.needs.act((await limitLine(h, rec)).id, 'switch-account');
  h.assert(r && r.ok && r.did === 'resumed', `Switch account gave ${JSON.stringify(r)}.`);
  const resumed = await h.until(() => rec.ready && S.linesOf(rec).slice(before).find(l => l.e === 'session' && l.source === 'resume'), { timeout: TURN_MS, what: 'the orb to come back on the slot' });
  h.assert(resumed.session === session && isUnder(resumed.tp, p.slotDir), `The orb came back with ${JSON.stringify(resumed)}, not the same chat on the slot.`);
  await h.until(() => /> $/.test(run.screen()), { timeout: TURN_MS, what: 'the prompt on the slot' });
  const tries = S.linesOf(rec).slice(before).filter(l => l.e === 'session').length;
  h.assert(tries === 1 && !/No conversation found/.test(run.screen()), `--resume was tried ${tries} times.`);
  h.assert(ctx.accounts.accountOf(rec).id === p.one.id && rec.keep.account === p.one.id, 'The orb does not keep Account 1.');
  return session;
}

async function withFake(h, p) {
  const { ctx } = h;
  const rec = ctx.openOrb(MODEL, { quiet: true });
  const run = await S.startOrb(h, rec);
  try {
    h.assert(ctx.accounts.accountOf(rec).id === p.main.id, 'A new orb did not start on Main.');
    const onMain = await envSays(h, rec, run);
    S.prompt(h, rec, '[stopfail limit]');
    const session = await switchOnFake(h, rec, p, run);
    const onSlot = await envSays(h, rec, run);
    h.assert(onSlot === 'CLAUDE_CONFIG_DIR set', `On the slot the fake printed ${onSlot}.`);
    checkSetup(h, p);
    const outside = outsideCheck(h, rec, p);
    h.note(`[stopfail limit] made an account line naming ${p.one.label}; Switch account restarted the fake on the slot with --resume once, and chat ${session} came back from the slot's shared projects folder.`);
    h.note(`In the check Main printed ${onMain} (the check's own folder) and the slot printed ${onSlot}; outside the check Main's start gives ${outside.main} and the slot's ${outside.slot}. The slot's settings.json equals the home's.`);
  } finally {
    run.stop();
    await S.closeOrb(h, rec);
  }
}

// --no-prompt and the real Claude Code: a stopfail line written by hand into a quiet orb's folder.
async function byHand(h, p) {
  const { ctx } = h;
  const rec = ctx.openOrb(MODEL, { quiet: true });
  try {
    h.assert(ctx.accounts.accountOf(rec).id === p.main.id, 'A new orb did not start on Main.');
    fs.appendFileSync(path.join(rec.dir, 'events.jsonl'), JSON.stringify({ t: Date.now(), e: 'stopfail', session: 'smoke-accounts-1', err: 'limit' }) + '\n');
    const r = ctx.needs.act((await limitLine(h, rec)).id, 'switch-account');
    h.assert(r && r.ok && r.did === 'set', `Switch account gave ${JSON.stringify(r)}.`);
    h.assert(ctx.accounts.accountOf(rec).id === p.one.id && rec.keep.account === p.one.id, 'The orb does not keep Account 1.');
    checkSetup(h, p);
    const outside = outsideCheck(h, rec, p);
    h.note(`No prompt: nothing was started or typed. A stopfail line written by hand made an account line, and Switch account put the quiet orb on ${p.one.label} for its next start.`);
    h.note(`Outside the check Main's start gives ${outside.main} and the slot's ${outside.slot}. The slot's settings.json equals the home's, and its skills folder is the home's.`);
  } finally {
    await S.closeOrb(h, rec);
  }
}

module.exports = {
  timeout: 300000,
  async run(h) {
    const before = h.ctx.config;
    const home = madeUpHome(h);
    const root = madeUpSlots();
    try {
      const p = await pointAt(h, home.home, root);
      if (S.noPrompt(h)) await byHand(h, p);
      else await withFake(h, p);
    } finally {
      h.ctx.setConfig(before);
      removeSlots(root);
      putBackHome(home);
    }
  },
};
