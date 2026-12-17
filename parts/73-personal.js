'use strict';
// The personal context part (CTX decision 4): what only you and this computer have reaches every orb through the rules
// file, the one door every orb's system prompt has. It fills two rules values: {{WORKSPACE_CONTEXT}}, '' here (a
// workspace orb's own comes from parts/40-sync.js), and {{PERSONAL_CONTEXT}}, the "## Only <Owner>" section of
// lib/personal-pack.js: This computer (CTM's ctx.memory.ruleText(), else its memory and threads from os), your own
// Covort context files, and, for an orb outside every workspace, each workspace's digest (CTW's ctx.workspaceContext).
// So style.md and hub.md carry every digest, and a personal orb starts from style-personal.md, written at its start so
// it has the pack as it is then. A workspace orb is left to the workspace part, which gives it packFor(<space>): that
// workspace's whole section and this computer, never another workspace's digest. When the pack changes (a workspace's
// context, the settings, your own files) the rules are written again through ctx.rewriteRules, when CTM gives it.
// ctx.personal is {packFor(space), computer()}. Nothing personal goes into the mailbox, a status, a note or the brief.
const fs = require('fs');
const os = require('os');
const path = require('path');
const pack = require('../lib/personal-pack');
const rulesFile = require('../lib/rules-file');

const PERSONAL = 'personal';
const RULES_NAME = 'style-personal.md';
const WS_ID = /^[a-z0-9-]{1,40}$/;
const BYTES_PER_MB = 1024 * 1024;
const LEFT_OUT = Object.freeze({
  secret: 'it looks like it holds a key, a password or an email address',
  size: 'it is more than 256 KB',
  text: 'it is not plain text',
  many: 'you have more than 40 personal context files',
});

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = v => (Array.isArray(v) ? v : []);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const upperFirst = s => (s ? s[0].toUpperCase() + s.slice(1) : s);

const DEFAULTS = Object.freeze({
  totalmem: () => os.totalmem(),
  threads: () => (typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length),
});

const cfg = state => (isObj(state.ctx.config) ? state.ctx.config : {});
const ownerOf = state => str(isObj(cfg(state).person) ? cfg(state).person.name : '').trim();
const spaceNow = state => str(cfg(state).space) || PERSONAL;
const orbSpace = (state, rec) => state.spaces.get(rec.key) || spaceNow(state);

function report(state, line) {
  const problems = state.ctx.problems;
  if (Array.isArray(problems) && !problems.includes(line)) problems.push(line);
}

// This computer in words: CTM's rule when it gives one, else the memory and threads os counts, the same on x64 and Arm.
function computerOf(state) {
  const memory = state.ctx.memory;
  if (isObj(memory) && typeof memory.ruleText === 'function') {
    try {
      const said = memory.ruleText();
      if (typeof said === 'string' && said.trim()) return said.trim();
    } catch (e) { report(state, `Covort could not say how much memory this computer has (${why(e)}).`); }
  }
  try {
    return pack.computerText({ totalMb: Number(state.d.totalmem()) / BYTES_PER_MB, threads: Number(state.d.threads()) });
  } catch { return ''; }
}

// Your own files that are used; each one left out is told once, by its name only.
function filesOf(state) {
  const all = pack.list(state.ctx.dataDir);
  all.filter(f => f.skip && LEFT_OUT[f.skip]).forEach(f => {
    const line = `Covort leaves your context file ${f.name} out because ${LEFT_OUT[f.skip]}.`;
    if (state.told.has(line) || typeof state.ctx.notice !== 'function') return;
    state.told.add(line);
    state.ctx.notice(line);
  });
  return all.filter(f => !f.skip);
}

const spaceIdOf = s => (typeof s === 'string' ? s : isObj(s) ? str(s.id) : '');
const spaceNameOf = s => (isObj(s) && str(s.name).trim()) || upperFirst(spaceIdOf(s));

// Each workspace's digest, from CTW's ctx.workspaceContext when it is there.
function digestsOf(state) {
  const wc = state.ctx.workspaceContext;
  if (!isObj(wc) || typeof wc.spaces !== 'function' || typeof wc.digest !== 'function') return [];
  try {
    return arr(wc.spaces()).filter(s => WS_ID.test(spaceIdOf(s)) && spaceIdOf(s) !== PERSONAL).flatMap(s => {
      const space = spaceIdOf(s);
      const d = wc.digest(space);
      if (!isObj(d) || typeof d.text !== 'string' || !d.text.trim()) return [];
      const packFile = typeof wc.packFile === 'function' ? str(wc.packFile(space)) : '';
      return [{ space, name: spaceNameOf(s), text: d.text, pack: packFile }];
    });
  } catch (e) {
    report(state, `Covort could not read the workspaces' digests (${why(e)}).`);
    return [];
  }
}

/**
 * The "## Only <Owner>" section for an orb in this space: 'personal' (a personal orb and the main orb) gets every
 * workspace's digest; a workspace gets none.
 * @param {object} state
 * @param {string} space
 * @returns {string}
 */
function packFor(state, space) {
  const outside = space === PERSONAL;
  let files = [];
  try { files = filesOf(state); } catch (e) { report(state, `Covort could not read your context files (${why(e)}).`); }
  return pack.render({ owner: ownerOf(state), computer: computerOf(state), files, digests: outside ? digestsOf(state) : [], outside });
}

function rewrite(state) {
  if (typeof state.ctx.rewriteRules !== 'function') return;
  try { state.ctx.rewriteRules(); } catch (e) { report(state, `Covort could not write the rules for orbs again (${why(e)}).`); }
}

// The pack changed since the rules were last written: write them again, so the main orb's next start and every new orb
// get it. The value is noted first, so a rewrite that does not ask for it never runs twice for one change.
function refresh(state) {
  if (typeof state.ctx.rewriteRules !== 'function') return;
  const text = packFor(state, PERSONAL);
  if (text === state.last) return;
  state.last = text;
  rewrite(state);
}

// A personal orb's rules: style.md filled as main.js fills it, with the pack as it is now.
function rulesFor(state, rec) {
  const ctx = state.ctx;
  if (!isObj(rec) || orbSpace(state, rec) !== PERSONAL || !str(ctx.dataDir) || !str(ctx.ROOT)) return '';
  try {
    const text = packFor(state, PERSONAL);
    const template = fs.readFileSync(path.join(ctx.ROOT, 'style.md'), 'utf8');
    const vars = { ...ctx.rulesVars.all(), ...rulesFile.baseVars({ owner: ownerOf(state), root: ctx.ROOT }), WORKSPACE_CONTEXT: '', PERSONAL_CONTEXT: text };
    const file = rulesFile.write(ctx.dataDir, RULES_NAME, rulesFile.build({ template, vars }));
    if (text !== state.last) { state.last = text; rewrite(state); }
    return file;
  } catch (e) {
    report(state, `Covort could not write the rules for a personal orb (${why(e)}).`);
    return '';
  }
}

/**
 * Starts the personal context part: the two rules values, a personal orb's rules file, ctx.personal, and the rules
 * written again when the pack changes.
 * @param {object} ctx the shell context
 * @param {{totalmem?: () => number, threads?: () => number}} [deps] stand-ins for tests
 * @returns {void}
 */
function start(ctx, deps = {}) {
  const state = { ctx, d: { ...DEFAULTS, ...(isObj(deps) ? deps : {}) }, spaces: new Map(), last: null, told: new Set() };
  ctx.rulesVars.add('WORKSPACE_CONTEXT', '');
  ctx.rulesVars.add('PERSONAL_CONTEXT', () => { const text = packFor(state, PERSONAL); state.last = text; return text; });
  ctx.personal = Object.freeze({ packFor: space => packFor(state, str(space)), computer: () => computerOf(state) });
  ctx.rulesFileFor(rec => rulesFor(state, rec));
  ctx.bus.on('orb-open', rec => { if (isObj(rec) && str(rec.key)) state.spaces.set(rec.key, spaceNow(state)); });
  ctx.bus.on('orb-closed', rec => { if (isObj(rec)) state.spaces.delete(rec.key); });
  for (const event of ['workspace-context', 'config', 'personal-context']) ctx.bus.on(event, () => refresh(state));
}

module.exports = { start };
