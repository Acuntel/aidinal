'use strict';
// Satellites from what the fake Claude Code wrote: one prompt starts an agent, a background shell, a shell moved to the
// background, a monitor, a sub-agent that runs a shell, and a workflow of three agents that run no hooks. The orb counts
// five agents (the workflow's three count, the workflow itself does not) and four shells, every one ends by one of its
// four signals, the orb is done, and what the orb would publish in a workspace holds its satellites and no command. With
// the real Claude Code, or with --no-prompt, nothing is started or typed.
const S = require('./20-status.js');
const statusLib = require('../../lib/status.js');

const MODEL = 'sonnet';
const PROMPT = '[agent] [bgbash 4] [movebash 3] [monitor 2] [subshell] [workflow 3 subhooks off]';
const COUNTS = Object.freeze({ agents: { running: 0, done: 5 }, shells: { running: 0, done: 4 } });
// The fake's own commands for these markers; none may reach what the orb publishes.
const COMMANDS = Object.freeze(['npm run build', 'npm run test:all', 'tail -f build.log']);
const SPACE = 'shop';                   // a made-up workspace

async function satellites(h) {
  const rec = h.ctx.openOrb(MODEL, { quiet: true });
  const run = await S.startOrb(h, rec);
  try {
    const from = S.prompt(h, rec, PROMPT);
    const peak = { agents: 0, shells: 0 };
    const t = await h.until(() => {
      const now = S.turnAfter(rec, from);
      if (now.folded) {
        peak.agents = Math.max(peak.agents, now.status.sats.agents.running);
        peak.shells = Math.max(peak.shells, now.status.sats.shells.running);
      }
      return now.folded && now.status.state === 'done' && S.wordOf(rec) === 'done' ? now : null;
    }, { timeout: 180000, what: 'every satellite to end and the orb to be done' });
    const sats = t.status.satellites;
    h.assert(JSON.stringify(t.status.sats) === JSON.stringify(COUNTS), `The orb counts ${JSON.stringify(t.status.sats)}, not ${JSON.stringify(COUNTS)}.`);
    const running = sats.filter(x => x.state === 'running');
    h.assert(!running.length, `${running.length} satellites never ended: ${running.map(x => x.say).join(', ')}.`);
    // The self-check's orb is personal, and a personal orb publishes nothing: its status is looked at as a workspace orb's.
    const view = statusLib.publicView({ ...t.status, workspace: SPACE });
    h.assert(view && Array.isArray(view.satellites) && view.satellites.length > 0, `As a workspace orb, the orb would publish ${JSON.stringify(view)}.`);
    const open = JSON.stringify(view);
    const leaked = COMMANDS.filter(c => open.includes(c));
    h.assert(!leaked.length, `What the orb publishes holds a command: ${leaked.join(', ')}.`);
    const kinds = sats.reduce((acc, x) => ({ ...acc, [x.kind]: (acc[x.kind] || 0) + 1 }), {});
    h.note(`Counts ${JSON.stringify(t.status.sats)} (at most ${peak.agents} agents and ${peak.shells} shells running at a beat); satellites by kind ${JSON.stringify(kinds)}; all ended; as a workspace orb it would publish ${view.satellites.length} satellites and no command.`);
  } finally {
    run.stop();
    await S.closeOrb(h, rec);
  }
}

module.exports = {
  timeout: 300000,
  async run(h) {
    if (S.noPrompt(h)) { h.note('No prompt: nothing was started or typed.'); return; }
    await satellites(h);
  },
};
