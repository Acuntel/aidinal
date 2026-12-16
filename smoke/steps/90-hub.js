'use strict';
// The main orb, hidden. With the fake Claude Code and a prompt allowed: an orb's words wait for this start's
// session.json, written by its SessionStart hook (checked at orb-ready, as the wave-2 probe did); a turn that ends with
// a background shell still running adds no finished line until the shell ends; a question the orb asks is answered
// through the main orb's own hub.act door, typed into the orb, and its line leaves; and two messages to the main orb's
// own Claude Code, the second sent while the first one's turn runs, both go in at once and are both answered. With the
// real Claude Code, or with --no-prompt, nothing is started or typed: the door is pressed on a line for an orb that is
// not open. Either way the page's three tabs are pressed as a person presses them, and each is drawn: Needs you with a
// line and its count (hub-needs.png), Terminal with the fake Claude Code's own screen and prompt, or with no prompt a
// Claude Code that never started (hub-terminal.png), and Plain with each message's own answer (hub-plain.png); then the
// page is drawn to hub.png with its orange glass and without the old list of orbs. As its last step it notes what the
// shell found while it ran: the start gate, every problem and every notice. A part that could not load or start fails it.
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
const SHOT_SETTLE_MS = 250;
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

// ---------- the main orb's page as a person sees it: its three tabs, each drawn to a picture ----------
const NEEDS_LINE = 'The self-check put this line in Needs you.';
const FEED_EMPTY = 'What you ask the main orb, and what it does, shows here.';
const TAB_SHOWN = tab => `(() => { const b = document.querySelector('#tabs button[data-tab="${tab}"]'), p = b && document.getElementById(b.getAttribute('aria-controls'));
  return Boolean(p) && b.getAttribute('aria-selected') === 'true' && !p.classList.contains('off') && getComputedStyle(p).visibility !== 'hidden'; })()`;
// What the page's xterm holds, line by line (its buffer, as drawn).
const TERM_TEXT = "(() => { const b = termView.term.buffer.active, out = []; for (let i = 0; i < b.length; i += 1) { const l = b.getLine(i); if (l) out.push(l.translateToString(true)); } return out.join('\\n'); })()";
const PANE_TEXT = sel => `(document.querySelector('${sel}') || {}).textContent || ''`;

// A hidden window paints when asked: its picture is taken once the tab's own change has finished (no finite
// transition still runs; the cursor's endless blink does not count) and two frames of the page as it is now are drawn.
const SETTLED = "document.getAnimations().filter(a => a.playState === 'running' && a.effect && a.effect.getTiming().iterations !== Infinity).length === 0";
const PAINTED = 'new Promise(r => { requestAnimationFrame(() => requestAnimationFrame(() => r(true))); setTimeout(() => r(false), 1000); })';
async function freshShot(h, hw, name) {
  await h.until(() => h.js(hw, SETTLED), { timeout: 3000, what: 'the page\'s transitions to end' }).catch(() => h.note(`A transition still ran when ${name}.png was taken.`));
  try { hw.webContents.invalidate(); } catch { /* a page that is gone paints nothing */ }
  await h.js(hw, PAINTED);
  await h.wait(SHOT_SETTLE_MS);
  return h.shot(hw, name);
}

// The person presses a tab, and the page shows that tab's pane and no other.
async function pressTab(h, hw, tab) {
  await h.js(hw, `document.querySelector('#tabs button[data-tab="${tab}"]').click(); true`);
  await h.until(() => h.js(hw, TAB_SHOWN(tab)), { what: `the main orb's ${tab} tab to show` });
  const others = await h.js(hw, `[...document.querySelectorAll('.pane')].filter(p => !p.classList.contains('off')).length`);
  h.assert(others === 1, `${others} panes show at once on the ${tab} tab.`);
}

// Needs you: its count on the tab, and the line itself in the list.
async function needsTab(h, hw) {
  const added = h.ctx.needs.add({ kind: 'notice', text: NEEDS_LINE });
  h.assert(added && added.ok, `The step could not add a Needs line: ${JSON.stringify(added)}.`);
  await pressTab(h, hw, 'needs');
  const want = String(h.ctx.needs.list().length);
  await h.until(() => h.js(hw, `document.querySelector('#count').textContent === ${JSON.stringify(want)} && ${PANE_TEXT('#needs')}.includes(${JSON.stringify(NEEDS_LINE)})`),
    { what: 'the line and its count on the Needs you tab' });
  const lines = await h.js(hw, "document.querySelectorAll('#needs li.line').length");
  h.note(`Needs you shows ${lines} line${lines === 1 ? '' : 's'}, the count ${want} on its tab, drawn to ${path.basename(await freshShot(h, hw, 'hub-needs'))}.`);
  return added.line.id;
}

// Terminal: with a prompt, the fake Claude Code's own screen and its prompt; without one, Claude Code never started.
async function terminalTab(h, hw, prompt) {
  await pressTab(h, hw, 'terminal');
  if (prompt) {
    const text = await h.until(async () => { const t = await h.js(hw, TERM_TEXT); return /Claude Code .*\(fake\)/.test(t) && /^> /m.test(t) ? t : ''; },
      { what: 'the main orb\'s terminal to draw the fake Claude Code and its prompt' });
    h.note(`Terminal draws the main orb's Claude Code (${text.split('\n').filter(l => l.trim()).length} lines, its prompt among them).`);
  } else {
    const s = h.ctx.hub.state(), tap = h.ctx.hub.termTap();
    h.assert(s.running === false && (!tap || tap.replay().data === ''), `The main orb's Claude Code started with no prompt allowed: ${JSON.stringify(s)}.`);
    h.note('No prompt: the main orb\'s Claude Code never started, so its Terminal tab is empty.');
  }
  h.note(`The Terminal tab is drawn to ${path.basename(await freshShot(h, hw, 'hub-terminal'))}.`);
}

// Plain: with a prompt, both messages, the phone's marked as such, and each one's own answer under it; without one,
// its empty words.
const ENDS_TEXT = "[...document.querySelectorAll('#plain .fd-end')].map(e => e.textContent).join('\\n')";
// The first two words of each answer in the main orb's chat log: each must end its own turn in Plain.
const answerHeads = hub => hub.chat(200).filter(m => m.who === 'main').map(m => m.text.trim().split(/\s+/).slice(0, 2).join(' '));
async function plainTab(h, hw, prompt) {
  await pressTab(h, hw, 'plain');
  const heads = () => (prompt ? [...new Set([FIRST_WORDS, SECOND_WORDS, ...answerHeads(h.ctx.hub)])] : []);
  const answered = () => heads().map(w => `${ENDS_TEXT}.includes(${JSON.stringify(w)})`).join(' && ');
  const shows = () => (prompt ? `${answered()} && ${PANE_TEXT('#plain')}.includes('From your phone')` : `${PANE_TEXT('#plain')}.includes(${JSON.stringify(FEED_EMPTY)})`);
  await h.until(() => h.js(hw, shows()), { timeout: READY_MS, what: prompt ? 'each of the main orb\'s answers in Plain' : 'Plain\'s empty words' }).catch(async e => {
    const ends = await h.js(hw, ENDS_TEXT);
    throw new Error(`${e.message} Plain's answers read ${JSON.stringify(ends.slice(0, 600))}; the chat's begin ${JSON.stringify(heads())}.`);
  });
  const ends = await h.js(hw, "document.querySelectorAll('#plain .fd-end').length");
  h.note(`Plain shows ${prompt ? `${ends} answer${ends === 1 ? '' : 's'}, the phone's message marked as from the phone` : 'its empty words'}, drawn to ${path.basename(await freshShot(h, hw, 'hub-plain'))}.`);
}

async function pageTabs(h, hw, prompt) {
  const tabs = await h.js(hw, "[...document.querySelectorAll('#tabs [role=tab]')].map(b => b.dataset.tab).join(',')");
  h.assert(tabs === 'needs,plain,terminal', `The main orb's tabs are ${tabs}.`);
  // A task note that ends a background shell runs one more short turn after the messages: the pictures wait for it.
  if (prompt) await h.until(() => h.ctx.hub.state().busy === false, { timeout: MAIN_MS, what: 'the main orb to finish its turns' });
  const id = await needsTab(h, hw);
  try {
    await terminalTab(h, hw, prompt);
    await plainTab(h, hw, prompt);
  } finally { h.ctx.needs.act(id, 'dismiss'); }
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
    await pageTabs(h, hw, prompt);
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
