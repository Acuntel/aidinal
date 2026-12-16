'use strict';
// The main orb, hidden. With the fake Claude Code and a prompt allowed: an orb's words wait for this start's
// session.json, written by its SessionStart hook (checked at orb-ready, as the wave-2 probe did); a turn that ends with
// a background shell still running adds no finished line until the shell ends; a question the orb asks is answered
// through the main orb's own hub.act door, typed into the orb, and its line leaves; and two messages to the main orb's
// own Claude Code, the second sent while the first one's turn runs, both go in at once and are both answered. With the
// real Claude Code, or with --no-prompt, nothing is started or typed: the door is pressed on a line for an orb that is
// not open. Either way the page is drawn to hub.png with its orange glass and without the old list of orbs. As its last
// step it notes what the shell found while it ran: the start gate, every problem and every notice. A part that could
// not load or start fails it.
const fs = require('fs');
const path = require('path');
const { mainReady, answeredWith } = require('./60-phone');

const MODEL = 'sonnet';
const IN_BACKGROUND = 'Start the build in the background. [bgbash 3]';
// The fake answers with the prompt's own words, a literal \n becoming a line break, so its reply ends with a
// **Questions** list, which its Stop hook reports as the orb's question.
const ASKS = String.raw`Here is the plan.\n**Questions**\n- Which column is the list price?`;
const ANSWER = 'The second column.';
const FIRST_WORDS = 'Plan the week.';
const MAIN_FIRST = `${FIRST_WORDS} [bgbash 2]`;
// The second message's turn starts right after the first one's Stop; its two tool calls make its answer come seconds
// later, as a real model's does (the fake answers a turn with no tool call at once).
const SECOND_WORDS = 'Then start the tests.';
const MAIN_SECOND = `${SECOND_WORDS} [bash] [bash]`;
const READY_MS = 30000, JOB_MS = 60000, MAIN_MS = 90000;
// After the status part folds the Stop, a second of its beats (main.js looks every 300 ms) must bring no finished line
// while the shell still runs.
const QUIET_MS = 1200, LOOK_MS = 100;
// The sentences lib/parts.js gives for a part that could not load or start.
const PART_FAILED = /^(?:The part .+ (?:could not load|could not start|does not export a start function|failed after it started)|Covort could not read its parts folder)\b/;

const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const events = rec => { try { return fs.readFileSync(path.join(rec.dir, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const linesOf = (ctx, rec, kind) => ctx.needs.list().filter(l => l.orb === rec.orbId && l.kind === kind);

// Words queued right after the start wait for this start's session.json; at orb-ready they are still in the queue.
async function startsAndWaits(h, rec, out) {
  const { ctx } = h;
  const atReady = [];
  const off = ctx.bus.on('orb-ready', r => { if (r === rec) atReady.push({ queued: r.queued.map(q => q.words), echoed: out.text.includes(IN_BACKGROUND), session: readJson(path.join(r.dir, 'session.json')), startedAt: r.startedAt }); });
  try {
    const refused = ctx.startTerm(rec, 80, 24);
    h.assert(refused === '', `Claude Code did not start: ${refused}`);
    const queued = ctx.typeWhenReady(rec, IN_BACKGROUND, { enter: true });
    h.assert(queued === 'queued', `The words were ${queued} before any session started.`);
    await h.until(() => rec.ready, { timeout: READY_MS, what: "the SessionStart hook to write this start's session.json" });
    const seen = atReady[0], s = seen && seen.session;
    h.assert(atReady.length === 1 && JSON.stringify(seen.queued) === JSON.stringify([IN_BACKGROUND]) && !seen.echoed, `At orb-ready the words were not waiting: ${JSON.stringify(seen)}.`);
    h.assert(s && s.v === 1 && s.source === 'startup' && s.session && Number(s.at) >= seen.startedAt, `session.json at orb-ready was ${JSON.stringify(s)}.`);
    h.note(`The words waited for this start's session.json (written ${s.at - seen.startedAt} ms after the start) and were typed once the orb saw it.`);
  } finally { off(); }
}

// The Stop as the status part has folded it into status.json: the turn ended, a shell still running, the orb working.
function stopFolded(rec) {
  const s = readJson(path.join(rec.dir, 'status.json'));
  const shells = s && s.sats && s.sats.shells;
  return s && s.local && s.local.turn === 'ended' && shells && shells.running >= 1 && s.state === 'working' ? s : null;
}

// The turn ends with the background shell still running: once the status part has read that Stop, a second of its
// beats brings no finished line while the shell runs, and the finished line comes only after the shell's end.
async function noEarlyFinish(h, rec) {
  const { ctx } = h;
  const stop = await h.until(() => events(rec).find(e => e.e === 'stop' && Array.isArray(e.bgTasks) && e.bgTasks.some(t => t.status === 'running')),
    { timeout: JOB_MS, what: 'the turn to end with its background shell running' });
  const shellIds = stop.bgTasks.filter(t => t.status === 'running').map(t => t.id);
  const shellEnd = () => events(rec).find(e => e.e === 'bgend' && shellIds.includes(e.bgId));
  await h.until(() => stopFolded(rec), { timeout: JOB_MS, what: 'the status part to fold the Stop with the shell still running' });
  const quietUntil = Date.now() + QUIET_MS;
  let beats = 0;
  while (Date.now() < quietUntil && !shellEnd()) {
    h.assert(!linesOf(ctx, rec, 'finished').length, 'A finished line came while the background shell still ran.');
    beats += 1;
    await h.wait(LOOK_MS);
  }
  const fin = await h.until(() => linesOf(ctx, rec, 'finished')[0], { timeout: JOB_MS, what: 'the finished line once the shell ended' });
  const end = shellEnd();
  h.assert(end && Number(end.t) <= fin.at, `The finished line came at ${fin.at}, before the shell's end: ${JSON.stringify(end)}.`);
  h.note(`The turn ended with ${shellIds.length} background shell running and the orb working; ${beats} looks over ${QUIET_MS} ms brought no finished line, and it came ${fin.at - Number(end.t)} ms after the shell's end.`);
}

// A question the orb asks, answered through the main orb's page door, is typed into the orb and its line leaves.
async function answersInPlace(h, rec, hw, out) {
  const { ctx } = h;
  h.assert(ctx.typeWhenReady(rec, ASKS, { enter: true }) === 'typed', 'The question prompt was not typed.');
  const line = await h.until(() => linesOf(ctx, rec, 'question').find(l => l.buttons.includes('answer')), { timeout: JOB_MS, what: 'the orb\'s question in Needs you' });
  const r = await h.js(hw, `window.aidinal.call('hub.act', ${JSON.stringify({ id: line.id, button: 'answer', words: ANSWER })})`);
  h.assert(r && r.ok === true, `The hub.act door did not take the answer: ${JSON.stringify(r)}.`);
  h.assert(!ctx.needs.list().some(l => l.id === line.id), 'The answered question stayed in Needs you.');
  await h.until(() => out.text.includes(ANSWER), { timeout: READY_MS, what: 'the answer to be typed into the orb' });
  h.note(`The question "${line.detail}" was answered through hub.act, typed into the orb, and its line left.`);
}

// No prompt: the door is pressed on a question for an orb that is not open, so nothing is typed anywhere.
async function answersNothingOpen(h, hw) {
  const { ctx } = h;
  const added = ctx.needs.add({ kind: 'question', orb: 'smokepc-sonnet-0', orbName: 'A closed orb', text: 'A closed orb has a question for you.', detail: 'Which way?' });
  h.assert(added.ok, `The test line was refused: ${added.why}`);
  const r = await h.js(hw, `window.aidinal.call('hub.act', ${JSON.stringify({ id: added.line.id, button: 'answer', words: ANSWER })})`);
  h.assert(r && r.ok === true && !ctx.needs.list().some(l => l.id === added.line.id), `The hub.act door did not answer the line: ${JSON.stringify(r)}.`);
  h.note('No prompt: the hub.act door answered a line for an orb that is not open, the line left, and nothing was typed.');
}

// The main orb's page: from the factory, its door, its dark glass with its orange glow, no list of orbs and no lines to
// them. The glow has a strength once the page has laid out its glass (hub.html openGlow).
const GLASS_DRAWN = "!!(window.aidinal && document.querySelector('#halo') && document.querySelector('#halo').style.opacity !== '')";
async function pageDrawn(h, rec) {
  const { ctx } = h;
  const hw = ctx.hub.show();
  h.assert(ctx.kindOf(hw) === 'hub', 'The main orb\'s window was not made by the window factory.');
  await h.until(() => h.js(hw, GLASS_DRAWN).catch(() => false), { what: 'the main orb\'s page to draw its glass and glow' });
  const state = await h.js(hw, "window.aidinal.call('hub.state')");
  h.assert(state && state.v === 2 && Array.isArray(state.orbs) && state.orbs.some(o => o.key === rec.key), `The hub.state door did not list the orb: ${JSON.stringify(state).slice(0, 200)}.`);
  const old = await h.js(hw, "!!(document.querySelector('#list') || document.querySelector('#lines'))");
  h.assert(!old, 'The main orb\'s page still has the list of orbs or the lines to them.');
  return hw;
}

// Two messages to the main orb's Claude Code, the second sent while the first one's turn runs: both go in at once
// (queued false) and both are answered.
async function bothGoIn(h) {
  const { ctx } = h;
  await mainReady(h, ctx.hub);
  const first = ctx.hub.say(MAIN_FIRST, { from: 'person' });
  h.assert(first.ok && first.queued === false, `The first message did not go in at once: ${JSON.stringify(first)}.`);
  await h.until(() => ctx.hub.state().busy, { timeout: MAIN_MS, what: 'the main orb\'s turn' });
  const second = ctx.hub.say(MAIN_SECOND, { from: 'phone' });
  h.assert(second.ok && second.queued === false, `A message sent while the main orb worked did not go in at once: ${JSON.stringify(second)}.`);
  const both = () => answeredWith(ctx.hub, first.id, FIRST_WORDS) && answeredWith(ctx.hub, second.id, SECOND_WORDS);
  await h.until(both, { timeout: MAIN_MS, what: 'both messages to be answered' }).catch(e => {
    const said = ctx.hub.chat(200).map(m => [m.id, m.who, m.text.slice(0, 40), m.queued]);
    throw new Error(`${e.message} The chat holds ${JSON.stringify(said)}; the main orb is ${JSON.stringify(ctx.hub.state())}.`);
  });
  const chat = ctx.hub.chat(200);
  h.note(`Two messages went into the main orb's Claude Code at once, the second while the first one's turn ran, and both were answered: ${chat.length} messages in its chat.`);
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

async function mainOrb(h) {
  const { ctx } = h;
  const rec = ctx.openOrb(MODEL, { quiet: true });
  const prompt = !h.real && process.env.AIDINAL_SMOKE_NO_PROMPT !== '1';
  const out = { text: '' };
  const offData = ctx.bus.on('term-data', (r, d) => { if (r === rec) out.text += d; });
  try {
    if (prompt) { await startsAndWaits(h, rec, out); await noEarlyFinish(h, rec); }
    const hw = await pageDrawn(h, rec);
    if (prompt) await answersInPlace(h, rec, hw, out); else await answersNothingOpen(h, hw);
    if (prompt) await bothGoIn(h); else h.note('No prompt: the main orb was given no message, so Claude Code was never asked anything.');
    await h.wait(400);
    h.note(`The main orb's page is drawn to ${path.basename(await h.shot(hw, 'hub'))}.`);
  } finally {
    offData();
    rec.win.close();
    await h.until(() => !ctx.orbs.has(rec.key), { what: 'the orb to close' });
  }
}

module.exports = {
  timeout: 240000,
  bothGoIn,
  async run(h) {
    try {
      await mainOrb(h);
    } finally {
      noteShell(h);
    }
    const failed = partFailures(h.ctx);
    h.assert(!failed.length, `A part could not start: ${failed.join(' ')}`);
  },
  noteShell,
  partFailures,
};
