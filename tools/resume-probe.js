#!/usr/bin/env node
'use strict';
// The hand-run check of the spec's "keep the chat when switching if claude --resume works across slots (test it)".
// It mirrors a sign-in slot from the home folder the way Aidinal does before each launch (lib/slots.js), finds the
// newest chat for the work folder in the person's own projects folder, and checks that the slot sees that chat through
// its shared projects folder. Nothing starts unless --run is given: then Claude Code starts in this terminal on the
// slot with --resume, for the person to see whether the chat came back, and to leave with /exit. Nothing is typed.
//
//   node tools/resume-probe.js [--slot account-1] [--session <id>] [--cwd <work folder>] [--home <folder>]
//                              [--slots <slots folder>] [--claude <claude.exe>] [--run]
const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const slots = require('../lib/slots');
const accounts = require('../lib/accounts');
const launch = require('../lib/launch');
const paths = require('../lib/paths');

const TAKES = Object.freeze({ '--home': 'home', '--slots': 'slots', '--slot': 'slot', '--session': 'session', '--cwd': 'cwd', '--claude': 'claude' });
const SESSION_FILE = /^[A-Za-z0-9-]{1,80}\.jsonl$/;
const SLOT = /^[a-z0-9][a-z0-9-]{0,40}$/i;

function parseArgs(argv) {
  const opts = { home: '', slots: '', slot: '', session: '', cwd: '', claude: '', run: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--run') { opts.run = true; continue; }
    if (!Object.hasOwn(TAKES, flag)) return { error: `The option ${flag} is not known. The options are --home, --slots, --slot, --session, --cwd, --claude and --run.` };
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) return { error: `The option ${flag} needs a value.` };
    opts[TAKES[flag]] = value;
    i += 1;
  }
  return { opts };
}

/** The newest chat Claude Code keeps for a work folder, by the folder name it uses (every other character a dash). */
function newestSession(homeClaude, cwd) {
  const dir = path.join(homeClaude, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => SESSION_FILE.test(f)); } catch { return ''; }
  const dated = files.map(f => ({ f, at: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.at - a.at);
  return dated.length ? dated[0].f.replace(/\.jsonl$/, '') : '';
}

function where(o) {
  const home = path.resolve(o.home || os.homedir());
  const slotsDir = o.slots ? path.resolve(o.slots) : path.join(home, '.claude-accounts');
  return { home, homeClaude: path.join(home, '.claude'), homeJson: path.join(home, '.claude.json'), slotsDir, cwd: path.resolve(o.cwd || process.cwd()) };
}

function runOnSlot(d, w, o) {
  const claude = o.claude || paths.findTools().claude;
  if (!claude) return Promise.resolve(d.fail(launch.NO_CLAUDE));
  const env = launch.buildEnv({ base: process.env, tools: {}, extra: { CLAUDE_CONFIG_DIR: w.slotDir } });
  return new Promise(resolve => {
    let child;
    try { child = d.spawn(claude, ['--resume', w.session], { cwd: w.cwd, env, stdio: 'inherit' }); } catch (e) { resolve(d.fail(`Claude Code could not start (${e.message}).`)); return; }
    child.on('error', e => resolve(d.fail(`Claude Code could not start (${e.message}).`)));
    child.on('exit', code => {
      d.say(`Claude Code ended with code ${code}. If it showed the earlier chat, --resume works across slots.`);
      resolve(code === 0 ? 0 : 1);
    });
  });
}

/**
 * Runs the check. deps can replace stdout, stderr and spawn.
 * @param {string[]} argv
 * @param {object} [deps]
 * @returns {Promise<number>} 0 when the slot sees the chat (and, with --run, Claude Code ended cleanly)
 */
async function main(argv, deps = {}) {
  const io = { stdout: process.stdout, stderr: process.stderr, spawn, ...deps };
  const d = { ...io, say: line => io.stdout.write(line + '\n'), fail: line => { io.stderr.write(line + '\n'); return 1; } };
  const parsed = parseArgs(argv);
  if (parsed.error) return d.fail(parsed.error);
  const o = parsed.opts;
  const w = where(o);
  const slot = o.slot || accounts.findSlots(w.slotsDir)[0];
  if (!slot) return d.fail(`There is no account-<n> folder in ${w.slotsDir}, so there is no slot to check.`);
  if (!SLOT.test(slot)) return d.fail('The slot must be a folder name such as account-1.');
  const session = o.session || newestSession(w.homeClaude, w.cwd);
  if (!session) return d.fail(`No chat was found for ${w.cwd} in ${path.join(w.homeClaude, 'projects')}, so there is nothing to resume.`);
  const slotDir = path.join(w.slotsDir, slot);
  slots.mirror({ homeClaude: w.homeClaude, homeJson: w.homeJson, slotDir }).problems.forEach(p => d.say(p));
  d.say(`The chat to resume is ${session}.`);
  if (!slots.hasSession(slotDir, session)) return d.fail(`${slot} does not see the chat ${session} through its projects folder, so --resume cannot work there.`);
  d.say(`${slot} sees this chat through the shared projects folder.`);
  if (!o.run) {
    d.say(`Nothing was started. Run it again with --run to start Claude Code on ${slot} with --resume in this terminal, see whether the chat came back, and leave with /exit.`);
    return 0;
  }
  return runOnSlot(d, { ...w, slotDir, session }, o);
}

if (require.main === module) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, e => { process.stderr.write(`The check could not run: ${e.message}\n`); process.exitCode = 1; });
}

module.exports = { main, parseArgs };
