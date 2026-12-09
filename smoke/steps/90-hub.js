'use strict';
// The Updates orb (the hub) lists the orbs that are open, answers its own door, and is drawn to hub.png. With the fake
// Claude Code and a prompt allowed, an orb first does one job: its words wait for its session (typeWhenReady), and its
// hooks report working, then done. With the real Claude Code, or with --no-prompt, nothing is started or typed.
// As the last step, it notes what the shell found while it ran: the start gate, every problem and every notice. A part
// that could not load or start fails it.
const fs = require('fs');
const path = require('path');

const MODEL = 'sonnet';
const PROMPT = 'Reply with only the word: hello';
const SESSION_FILE = 'session.json';
const START_MS = 30000, JOB_MS = 45000;
// The sentences lib/parts.js gives for a part that could not load or start.
const PART_FAILED = /^(?:The part .+ (?:could not load|could not start|does not export a start function|failed after it started)|Aidinal could not read its parts folder)\b/;

// The SessionStart hook writes the orb's session.json (lib/hook-run.js, from P09). Until that hook is in this build,
// the step writes it once the fake shows its prompt, which is when that hook would have run.
function standInForSessionStart(rec) {
  const file = path.join(rec.dir, SESSION_FILE);
  if (fs.existsSync(file)) return false;
  fs.writeFileSync(file, JSON.stringify({ v: 1, session: '', source: 'startup', at: Date.now() }));
  return true;
}

async function oneJob(h, rec) {
  const { ctx } = h;
  let out = '';
  const stop = ctx.bus.on('term-data', (r, d) => { if (r === rec) out += d; });
  try {
    ctx.startTerm(rec, 80, 24);
    await h.until(() => rec.term && /> $/.test(out), { timeout: START_MS, what: 'the fake Claude Code to show its prompt' });
    const queued = ctx.typeWhenReady(rec, PROMPT, { enter: true });
    if (standInForSessionStart(rec)) h.note('The step wrote session.json, standing in for the SessionStart hook.');
    await h.until(() => rec.ready, { what: 'the orb to see its session start' });
    const states = [];
    await h.until(() => {
      const word = rec.stateSeen.split(' ')[0];
      if (word && states[states.length - 1] !== word) states.push(word);
      return word === 'done';
    }, { timeout: JOB_MS, what: 'the hooks to say done' });
    h.note(`The words were ${queued} until the session started. States from the hooks: ${states.join(', ')}.`);
  } finally {
    stop();
  }
}

async function hubSees(h, rec) {
  const { ctx } = h;
  const hw = ctx.hub.show();
  h.assert(ctx.kindOf(hw) === 'hub', 'The hub window was not made by the window factory.');
  const rows = await h.until(() => h.js(hw, "document.querySelectorAll('#list .orb').length").catch(() => 0), { what: 'the hub to list the orb' });
  const state = await h.js(hw, "window.aidinal.call('hub.state')");
  h.assert(state && Array.isArray(state.orbs) && state.orbs.some(o => o.key === rec.key), `The hub's door did not list the orb: ${JSON.stringify(state).slice(0, 200)}.`);
  const shot = await h.shot(hw, 'hub');
  h.note(`The hub lists ${rows} orb${rows === 1 ? '' : 's'}; its picture is ${path.basename(shot)}.`);
  rec.ack = rec.stateSeen;
}

/** Notes the start gate, as its last check left it, and every problem and notice the shell has. */
function noteShell(h) {
  const { gate, problems, notices } = h.ctx;
  h.note(gate.ok() ? 'The start gate lets orbs start.' : `The start gate refuses orbs: ${gate.refusal()}`);
  h.note(problems.length ? `Problems: ${problems.join(' ')}` : 'Problems: none.');
  h.note(notices.length ? `Notices: ${notices.join(' ')}` : 'Notices: none.');
}

/** The problems that say a part could not load or start. */
const partFailures = ctx => ctx.problems.filter(p => PART_FAILED.test(p));

async function orbAndHub(h) {
  const { ctx } = h;
  const rec = ctx.openOrb(MODEL, { quiet: true });
  const prompt = !h.real && process.env.AIDINAL_SMOKE_NO_PROMPT !== '1';
  if (prompt) await oneJob(h, rec);
  else h.note('No prompt: nothing was started or typed.');
  await hubSees(h, rec);
  rec.win.close();
  await h.until(() => !ctx.orbs.has(rec.key), { what: 'the orb to close' });
}

module.exports = {
  timeout: 110000,
  async run(h) {
    try {
      await orbAndHub(h);
    } finally {
      noteShell(h);
    }
    const failed = partFailures(h.ctx);
    h.assert(!failed.length, `A part could not start: ${failed.join(' ')}`);
  },
  noteShell,
  partFailures,
};
