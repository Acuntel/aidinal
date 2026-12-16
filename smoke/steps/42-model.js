'use strict';
// The model part in the running app (parts/77-model.js, MS 2026-12-16): an open orb's model switched as its chip asks,
// through the orb.switchModel door, called as the orb's own page calls it. The check's own Claude Code folder gets a
// made-up sign-in for the step, so the Claude models count as connected. With the fake Claude Code, a Sonnet orb is
// switched to Opus while it runs: /model goes in as a paste then Enter, the fake says "Set model to claude-opus-5-5",
// the switch is confirmed and the orb's records follow (its model, its number and its numbered name) with nothing
// restarted: the same start, key, id and colour. Its next turn's status line names Opus, and its status.json follows.
// With the real Claude Code, or with --no-prompt, nothing is started or typed: a quiet orb takes the model for its next
// start, and the door refuses a model this computer does not know. What the step adds is taken away at its end.
const fs = require('fs');
const path = require('path');
const S = require('./20-status.js');

const FROM = 'sonnet';
const TO = 'opus';
const TO_MODEL = 'claude-opus-5-5';
const TURN_MS = 120000;

const meterOf = rec => { try { return JSON.parse(fs.readFileSync(path.join(rec.dir, 'meter.json'), 'utf8')); } catch { return null; } };
const door = (h, rec, name, payload) => h.ctx.doors.run(name, payload, rec.win.webContents);

/** A made-up sign-in in the check's own Claude Code folder, so the Claude models count as connected; gives its undo. */
async function signedIn(h) {
  const home = process.env.AIDINAL_SMOKE_CLAUDE_CONFIG;
  h.assert(home && path.isAbsolute(home), 'The self-check has no Claude Code folder of its own.');
  const file = path.join(home, '.credentials.json'), had = fs.existsSync(file);
  if (!had) fs.writeFileSync(file, '{}');
  h.ctx.accounts.refresh();
  await h.until(() => h.ctx.models.connected().includes(TO), { what: 'Opus to count as connected' });
  return () => { if (!had) fs.rmSync(file, { force: true }); h.ctx.accounts.refresh(); };
}

async function withFake(h) {
  const { ctx } = h;
  const rec = ctx.openOrb(FROM, { quiet: true });
  const run = await S.startOrb(h, rec);
  try {
    const kept = { key: rec.key, orbId: rec.orbId, color: rec.color, term: rec.term, startedAt: rec.startedAt, session: rec.session };
    const menu = await door(h, rec, 'orb.models');
    h.assert(menu && menu.current === FROM && menu.items.some(i => i.id === TO && i.on), `orb.models answered ${JSON.stringify(menu).slice(0, 300)}.`);
    const r = await door(h, rec, 'orb.switchModel', { model: TO });
    h.assert(r && r.ok && r.did === 'typed', `The switch gave ${JSON.stringify(r)}.`);
    await h.until(() => run.screen().includes(`Set model to ${TO_MODEL}`), { timeout: TURN_MS, what: 'the fake to say Set model to' });
    await h.until(() => rec.id === TO, { timeout: TURN_MS, what: 'the orb\'s records to follow the model' });
    const same = rec.key === kept.key && rec.orbId === kept.orbId && rec.color === kept.color && rec.term === kept.term && rec.startedAt === kept.startedAt;
    h.assert(same && /^Opus \d+$/.test(rec.boardName), `After the switch the orb is ${JSON.stringify({ key: rec.key, color: rec.color, name: rec.boardName, restarted: rec.term !== kept.term })}.`);
    const from = S.prompt(h, rec, 'After the switch. [statusline]');
    await S.doneAfter(h, rec, from, 'the turn after the switch');
    const m = meterOf(rec);
    h.assert(m && m.modelId === TO_MODEL, `The status line after the switch names ${m && m.modelId}.`);
    await h.until(() => { const s = S.statusOf(rec); return s && s.model && s.model.id === TO; }, { what: 'status.json to follow the model' });
    h.assert(rec.session === kept.session || !kept.session, 'The switch moved the orb to another conversation.');
    h.note(`The chip's switch typed /model into the running fake, which said Set model to ${TO_MODEL}; the orb became ${rec.boardName} with the same start, key and colour ${rec.color}, and its next turn's status line named ${m.modelId}.`);
  } finally {
    run.stop();
    await S.closeOrb(h, rec);
  }
}

// --no-prompt and the real Claude Code: a quiet orb, never started, takes the model for its next start.
async function byHand(h) {
  const rec = h.ctx.openOrb(FROM, { quiet: true });
  try {
    const r = await door(h, rec, 'orb.switchModel', { model: TO });
    h.assert(r && r.ok && r.did === 'set' && rec.id === TO && /^Opus \d+$/.test(rec.boardName), `The switch gave ${JSON.stringify(r)} and the orb is ${rec.id}.`);
    const bad = await door(h, rec, 'orb.switchModel', { model: 'gpt-9' });
    h.assert(bad && bad.ok === false && bad.error === 'Pick one of the models in the menu.', `A model nobody knows gave ${JSON.stringify(bad)}.`);
    h.note(`No prompt: nothing was started or typed. A quiet ${FROM} orb took ${TO} for its next start as ${rec.boardName}, and the door refused a model this computer does not know.`);
  } finally {
    await S.closeOrb(h, rec);
  }
}

module.exports = {
  timeout: 300000,
  async run(h) {
    const undo = await signedIn(h);
    try {
      if (S.noPrompt(h)) await byHand(h);
      else await withFake(h);
    } finally {
      undo();
    }
  },
};
