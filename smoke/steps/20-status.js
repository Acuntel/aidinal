'use strict';
// The status part in the running app (parts/20-status.js). With the fake Claude Code, an orb runs three tools and asks
// a question: the question is a line in the Needs you list with its options, it goes once answered, and a finished line
// follows. A background shell keeps the orb working after the main Stop, and done follows the shell's task note, whose
// end the main process writes as a bgend line. Claude Code ending with exit code 3 gives an exit line and a failed line.
// With the real Claude Code, or with --no-prompt, nothing is started or typed: hook lines written by hand into a quiet
// orb's folder go through the same part, and a task note in a made-up transcript ends its background shell.
const fs = require('fs');
const path = require('path');

const MODEL = 'sonnet';
const START_MS = 60000;
const JOB_MS = 120000;
const GRID = Object.freeze({ cols: 100, rows: 30 });
const OPTIONS = Object.freeze(['Keep it', 'Change it']);
const CRASH_CODE = 3;

const noPrompt = h => h.real || process.env.AIDINAL_SMOKE_NO_PROMPT === '1';
const parse = text => { try { return JSON.parse(text); } catch { return null; } };
const readLines = file => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(parse).filter(Boolean); } catch { return []; } };
const linesOf = rec => readLines(path.join(rec.dir, 'events.jsonl'));
const statusOf = rec => { try { return parse(fs.readFileSync(path.join(rec.dir, 'status.json'), 'utf8')); } catch { return null; } };
const wordOf = rec => String(rec.stateSeen || '').split(' ')[0];
const needsFor = (ctx, rec, kind) => ctx.needs.list().filter(l => l.orb === rec.orbId && (!kind || l.kind === kind));

/** Starts the fake Claude Code in an orb and waits for its prompt and its session. */
async function startOrb(h, rec) {
  const { ctx } = h;
  let out = '';
  const stop = ctx.bus.on('term-data', (r, d) => { if (r === rec) out += d; });
  const refused = ctx.startTerm(rec, GRID.cols, GRID.rows);
  h.assert(!refused, `Claude Code could not start in the orb: ${refused}`);
  await h.until(() => rec.term && /> $/.test(out), { timeout: START_MS, what: 'the fake Claude Code to show its prompt' });
  await h.until(() => rec.ready, { timeout: START_MS, what: 'the orb to see its session start' });
  return { screen: () => out, stop };
}

/** Types words with Enter, and gives the number of event lines there were before them. */
function prompt(h, rec, words) {
  const from = linesOf(rec).length;
  const how = h.ctx.typeWhenReady(rec, words, { enter: true });
  h.assert(how === 'typed', `The prompt was ${how}, not typed.`);
  return from;
}

/** The first prompt line written after from, once the part has folded it, and the lines after from. */
function turnAfter(rec, from) {
  const lines = linesOf(rec).slice(from);
  const p = lines.find(l => l.e === 'prompt');
  const s = statusOf(rec);
  return { lines, prompt: p, folded: Boolean(p && s && s.local && s.local.turnAt >= p.t), status: s };
}

/** Waits for the turn typed after from to end with the orb done. */
async function doneAfter(h, rec, from, what) {
  return h.until(() => {
    const t = turnAfter(rec, from);
    return t.folded && t.lines.some(l => l.e === 'stop') && t.status.state === 'done' && wordOf(rec) === 'done' ? t : null;
  }, { timeout: JOB_MS, what });
}

async function closeOrb(h, rec) {
  if (!rec.win.isDestroyed()) rec.win.close();
  await h.until(() => !h.ctx.orbs.has(rec.key), { what: 'the orb to close' });
}

// Three tools and a question, answered with 1 from the picker the question line names.
async function toolsAndQuestion(h, rec) {
  const { ctx } = h;
  const from = prompt(h, rec, '[bash] [edit] [tool] [ask]');
  const q = await h.until(() => needsFor(ctx, rec, 'question')[0], { timeout: JOB_MS, what: 'the question line' });
  h.assert(JSON.stringify(q.options) === JSON.stringify(OPTIONS) && JSON.stringify(q.buttons) === '["open-orb"]', `The question line is ${JSON.stringify(q)}.`);
  await h.until(() => wordOf(rec) === 'waiting', { what: 'the orb to show it is waiting' });
  ctx.typeWhenReady(rec, '1');
  await h.until(() => !needsFor(ctx, rec, 'question').length, { timeout: JOB_MS, what: 'the question line to go once answered' });
  const t = await doneAfter(h, rec, from, 'the orb to be done with its three tools');
  const tools = t.lines.filter(l => l.e === 'pre').map(l => l.tool);
  h.assert(['Bash', 'Edit', 'AskUserQuestion'].every(x => tools.includes(x)) && tools.some(x => x.startsWith('mcp__')), `The tools seen were ${tools.join(', ')}.`);
  const fin = await h.until(() => needsFor(ctx, rec, 'finished')[0], { what: 'the finished line' });
  h.note(`Three tools and a question (${tools.join(', ')}): the question line went once answered, and the finished line says: ${fin.text}`);
}

// A background shell: still working after the main Stop, and done once its task note comes.
async function backgroundShell(h, rec) {
  const from = prompt(h, rec, '[bgbash 4]');
  const after = await h.until(() => {
    const t = turnAfter(rec, from);
    return t.folded && t.status.local.turn === 'ended' && t.status.sats.shells.running === 1 ? t : null;
  }, { timeout: JOB_MS, what: 'the main Stop with the shell still running' });
  h.assert(after.status.state === 'working', `After the main Stop the orb was ${after.status.state}, not working.`);
  await h.until(() => wordOf(rec) === 'working', { what: 'the orb to show working after the main Stop' });
  const t = await doneAfter(h, rec, from, 'done after the task note');
  const end = t.lines.find(l => l.e === 'bgend');
  const shell = t.lines.find(l => l.e === 'post' && l.bg === true);
  h.assert(end && shell && end.bgId === shell.bgId && end.status === 'completed', `The shell's end line is ${JSON.stringify(end)}.`);
  const tp = (linesOf(rec).find(l => l.tp) || {}).tp;
  const note = readLines(tp).find(r => r.type === 'attachment' && r.attachment && r.attachment.commandMode === 'task-notification' && r.attachment.prompt.includes(shell.bgId));
  h.assert(note, 'The task note was not in the transcript.');
  h.assert(JSON.stringify(t.status.sats.shells) === '{"running":0,"done":1}', `The shells are ${JSON.stringify(t.status.sats.shells)}.`);
  h.note(`[bgbash 4] kept the orb working after the main Stop; its task note ended it, written as bgend for ${end.bgId}, and then the orb was done.`);
}

async function crash(h, rec) {
  const { ctx } = h;
  prompt(h, rec, `[crash ${CRASH_CODE}]`);
  const line = await h.until(() => needsFor(ctx, rec, 'failed').find(l => /exit code 3\.$/.test(l.text)), { timeout: JOB_MS, what: 'the failed line' });
  const exit = linesOf(rec).find(l => l.e === 'exit');
  h.assert(exit && exit.code === CRASH_CODE, `The exit line is ${JSON.stringify(exit)}.`);
  h.note(`[crash ${CRASH_CODE}] wrote an exit line with code ${exit.code} and the failed line: ${line.text}`);
}

async function withFake(h) {
  const rec = h.ctx.openOrb(MODEL, { quiet: true });
  const run = await startOrb(h, rec);
  try {
    await toolsAndQuestion(h, rec);
    await backgroundShell(h, rec);
    await crash(h, rec);
  } finally {
    run.stop();
    await closeOrb(h, rec);
  }
}

// --no-prompt and the real Claude Code: lines a quiet orb's hooks would write, and a task note in a made-up transcript.
async function byHand(h) {
  const rec = h.ctx.openOrb(MODEL, { quiet: true });
  try {
    const tp = path.join(rec.dir, 'smoke-transcript.jsonl');
    const t0 = Date.now();
    const lines = [
      { t: t0, e: 'session', session: 'smoke-1', tp, source: 'startup' }, { t: t0 + 1, e: 'prompt', session: 'smoke-1', tp, task: 'Build the shop' },
      { t: t0 + 2, e: 'pre', id: 'toolu_smoke1', tool: 'Bash', say: 'Run the build in the background', bg: true },
      { t: t0 + 3, e: 'post', id: 'toolu_smoke1', tool: 'Bash', ok: true, bg: true, bgId: 'bsmoke1' },
      { t: t0 + 4, e: 'stop', session: 'smoke-1', tp, bgTasks: [{ id: 'bsmoke1', type: 'shell', status: 'running' }] },
    ];
    fs.appendFileSync(path.join(rec.dir, 'events.jsonl'), lines.map(l => JSON.stringify(l) + '\n').join(''));
    await h.until(() => wordOf(rec) === 'working' && (statusOf(rec) || {}).state === 'working', { what: 'the orb to work while its shell runs' });
    const note = '<task-notification>\n<task-id>bsmoke1</task-id>\n<tool-use-id>toolu_smoke1</tool-use-id>\n<status>completed</status>\n<summary>The build finished</summary>\n</task-notification>';
    fs.appendFileSync(tp, JSON.stringify({ type: 'attachment', attachment: { type: 'queued_command', prompt: note, commandMode: 'task-notification', timestamp: new Date(t0 + 5).toISOString() } }) + '\n');
    await h.until(() => wordOf(rec) === 'done', { what: 'done once the task note came' });
    h.assert(linesOf(rec).some(l => l.e === 'bgend' && l.bgId === 'bsmoke1'), 'The task note was not written as a bgend line.');
    h.note('No prompt: nothing was started or typed. Lines written by hand kept a quiet orb working while its shell ran, and its task note ended it.');
  } finally {
    await closeOrb(h, rec);
  }
}

module.exports = {
  timeout: 300000,
  async run(h) {
    if (noPrompt(h)) await byHand(h);
    else await withFake(h);
  },
  noPrompt, linesOf, statusOf, wordOf, needsFor, startOrb, prompt, turnAfter, doneAfter, closeOrb, readLines,
};
