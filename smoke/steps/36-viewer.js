'use strict';
// The viewer window in the running app (parts/36-viewer.js), never shown. A background shell's drop is clicked in its
// orb's page, and sat.open makes its viewer: a window of kind viewer, made hidden. From that page, sat.view gives what
// Plain shows, sat.terminal gives the shell's exact command and then its output as it grows, read on from where the
// last read ended, and the page's Stop types the stop instruction into the orb's own Claude Code, which takes it as a
// prompt. The viewer closes with its orb.
// With the real Claude Code, or with --no-prompt, nothing is started or typed: hook lines and a shell record written by
// hand make the shell, its output file grows by hand, and Stop is pressed once its task note has ended it, when it says
// the shell has finished and types nothing.
const fs = require('fs');
const path = require('path');
const S = require('./20-status.js');

const MODEL = 'sonnet';
const SECS = 45;                          // the fake's shell writes its three lines about every 11 s, then ends
const CMD = 'npm run build';              // the fake's command for [bgbash], and the one written by hand
const DESC = 'Run the build in the background';
const JOB_MS = 120000;
const LOAD_MS = 45000;
const READ_EVERY_MS = 500;
const LINES = 3;
const BY_HAND = Object.freeze({ session: 'smoke-36', tool: 'toolu_smoke36', task: 'bsmoke36' });
const ASK_ORB = 'Stop asks the orb to end this background task and leave the rest running.';
const ASKED = 'The orb was asked to stop it. Claude Code reads the message as soon as it can.';
const FINISHED = 'This shell has already finished.';

const lineOf = n => `line ${n} of ${LINES}`;
const stopWords = taskId => `Please use TaskStop to stop the background task ${taskId} now, and leave every other task running.`;
const call = (h, win, name, payload) => h.js(win, `window.aidinal.call(${JSON.stringify(name)}${payload === undefined ? '' : `, ${JSON.stringify(payload)}`})`);
const click = (h, win, selector) => h.js(win, `(() => { const b = document.querySelector(${JSON.stringify(selector)}); if (b) b.click(); return Boolean(b); })()`);
const satsOf = rec => { const s = S.statusOf(rec); return s && Array.isArray(s.satellites) ? s.satellites : []; };
const runningShell = rec => satsOf(rec).find(x => x && x.kind === 'shell' && x.bg === true && x.state === 'running' && x.taskId) || null;
// The highest "line n of 3" in a text, or 0.
const lastLine = text => Math.max(0, ...[...String(text).matchAll(/line (\d+) of \d+/g)].map(m => Number(m[1])));

/** Clicks the shell's drop in the orb's page and gives the viewer window it opens, once its page has loaded. */
async function openViewer(h, rec, sat) {
  const before = new Set(h.windows());
  const pick = `(() => { const b = [...document.querySelectorAll('#satbtns .sat')].find(x => x.dataset.sat === ${JSON.stringify(sat.id)}); if (b) b.click(); return Boolean(b); })()`;
  await h.until(() => h.js(rec.win, pick).catch(() => false), { timeout: JOB_MS, what: "the shell's drop on the orb" });
  const win = await h.until(() => h.windows().find(w => !before.has(w) && !w.isDestroyed() && h.ctx.kindOf(w) === 'viewer'), { what: 'the viewer window' });
  h.assert(!win.isVisible(), 'The viewer window is on screen.');
  await h.until(() => h.js(win, "typeof window.aidinal === 'object' && typeof window.__viewer === 'object'").catch(() => false), { timeout: LOAD_MS, what: 'the viewer page to load' });
  return win;
}

/** sat.view from the viewer's page: the shell's Plain fields, and Stop that asks the orb. The page draws the heading. */
async function checkView(h, win, sat) {
  const v = await call(h, win, 'sat.view');
  const fields = v && v.as === 'sat' && v.id === sat.id && v.kind === 'shell' && v.running === true && v.terminal === 'live';
  h.assert(fields && typeof v.heading === 'string' && v.heading && typeof v.minutes === 'number' && v.orb && typeof v.orb.name === 'string', `sat.view answered ${JSON.stringify(v)}.`);
  h.assert(v.stop && v.stop.how === 'ask-orb' && v.stop.say === ASK_ORB, `sat.view's Stop is ${JSON.stringify(v.stop)}.`);
  const drawn = `((document.querySelector('#plain') || {}).textContent || '').includes(${JSON.stringify(v.heading)})`;
  await h.until(() => h.js(win, drawn).catch(() => false), { timeout: LOAD_MS, what: 'the viewer page to draw Plain' });
  return v;
}

/** Reads the Terminal until its output has a line, then on from where that read ended until a new line comes. */
async function readGrowth(h, win, grow) {
  const first = await h.until(async () => {
    const a = await call(h, win, 'sat.terminal', {});
    return a && !a.error && lastLine(a.text) > 0 ? a : null;
  }, { timeout: JOB_MS, every: READ_EVERY_MS, what: 'the shell output to have a line' });
  const had = lastLine(first.text);
  h.assert(first.cmd === CMD && first.live === true && first.offset > 0, `sat.terminal answered ${JSON.stringify(first)}.`);
  h.assert(had < LINES, `The shell had written all ${LINES} lines before the viewer read them, so its output could not be seen to grow.`);
  if (grow) grow(had + 1);
  const next = await h.until(async () => {
    const a = await call(h, win, 'sat.terminal', { from: first.offset });
    return a && !a.error && a.text.includes(lineOf(had + 1)) ? a : null;
  }, { timeout: JOB_MS, every: READ_EVERY_MS, what: 'the shell output to grow' });
  h.assert(!next.reset && next.offset > first.offset && !next.text.includes(lineOf(had)), `Read on from ${first.offset}, sat.terminal answered ${JSON.stringify(next)}.`);
  return { first, next, had };
}

/** Presses the page's Stop and waits for the stop instruction to reach the fake as a prompt. */
async function stopRunning(h, win, rec, sat) {
  await h.until(() => click(h, win, '[data-act="stop"]').catch(() => false), { what: "the viewer's Stop" });
  const shown = await h.until(() => h.js(win, 'window.__viewer.state().stop').catch(() => null), { what: 'the viewer to say what Stop did' });
  h.assert(shown.said === ASKED, `After Stop the viewer shows ${JSON.stringify(shown)}.`);
  const words = stopWords(sat.taskId);
  const tp = (S.linesOf(rec).find(l => l.tp) || {}).tp;
  await h.until(() => S.readLines(tp).some(r => r.type === 'user' && r.message && r.message.content === words), { timeout: JOB_MS, what: 'the stop instruction to reach Claude Code' });
  return words;
}

async function closeWithOrb(h, rec, win) {
  await S.closeOrb(h, rec);
  if (win) await h.until(() => win.isDestroyed(), { what: 'the viewer to close with its orb' });
}

async function withFake(h) {
  const rec = h.ctx.openOrb(MODEL, { quiet: true });
  const run = await S.startOrb(h, rec);
  let win = null;
  try {
    const from = S.prompt(h, rec, `[bgbash ${SECS}]`);
    const sat = await h.until(() => {
      const t = S.turnAfter(rec, from);
      return t.folded && t.status.local.turn === 'ended' ? runningShell(rec) : null;
    }, { timeout: JOB_MS, what: 'the background shell to run after its turn' });
    win = await openViewer(h, rec, sat);
    const v = await checkView(h, win, sat);
    const read = await readGrowth(h, win, null);
    const words = await stopRunning(h, win, rec, sat);
    await S.doneAfter(h, rec, from, 'the orb to be done once its shell ended');
    h.note(`The drop opened a hidden viewer; sat.view gave "${v.heading}" with Stop that asks the orb; sat.terminal gave "${read.first.cmd}" and grew from ${lineOf(read.had)} to ${lineOf(read.had + 1)}, read on from byte ${read.first.offset}; Stop typed: ${words}`);
  } finally {
    run.stop();
    await closeWithOrb(h, rec, win);
  }
}

/** A running background shell in a quiet orb, from hook lines and a shell record written by hand. */
function shellByHand(rec) {
  const t0 = Date.now(), tp = path.join(rec.dir, 'smoke-transcript.jsonl'), out = path.join(rec.dir, 'smoke-shell.output');
  const { session, tool, task } = BY_HAND;
  fs.writeFileSync(out, `${lineOf(1)}\n`);
  fs.mkdirSync(path.join(rec.dir, 'shells'), { recursive: true });
  fs.writeFileSync(path.join(rec.dir, 'shells', `${tool}.json`), JSON.stringify({ v: 1, cmd: CMD, desc: DESC, shell: 'Bash', bg: true, out, agent: '', startedAt: t0 }) + '\n');
  const lines = [
    { t: t0, e: 'session', session, tp, source: 'startup' }, { t: t0 + 1, e: 'prompt', session, tp, task: 'Build the shop' },
    { t: t0 + 2, e: 'pre', id: tool, tool: 'Bash', say: DESC, bg: true }, { t: t0 + 3, e: 'post', id: tool, tool: 'Bash', ok: true, bg: true, bgId: task },
    { t: t0 + 4, e: 'stop', session, tp, bgTasks: [{ id: task, type: 'shell', status: 'running' }] },
  ];
  fs.appendFileSync(path.join(rec.dir, 'events.jsonl'), lines.map(l => JSON.stringify(l) + '\n').join(''));
  return { tp, out, t0 };
}

/** The shell's task note ends it; Stop then says it has finished and types or queues nothing. */
async function stopFinished(h, win, rec, made) {
  const { tool, task } = BY_HAND;
  const note = `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>${tool}</tool-use-id>\n<status>completed</status>\n<summary>The build finished</summary>\n</task-notification>`;
  fs.appendFileSync(made.tp, JSON.stringify({ type: 'attachment', attachment: { type: 'queued_command', prompt: note, commandMode: 'task-notification', timestamp: new Date(made.t0 + 5).toISOString() } }) + '\n');
  await h.until(() => satsOf(rec).some(x => x && x.id === tool && x.state !== 'running'), { what: 'the task note to end the shell' });
  const a = await call(h, win, 'sat.stop', {});
  h.assert(a && a.ok === false && a.how === 'cannot' && a.why === FINISHED, `Stop on the finished shell answered ${JSON.stringify(a)}.`);
  h.assert(!rec.term && Array.isArray(rec.queued) && !rec.queued.length, 'Stop on the finished shell typed or queued words in a quiet orb.');
  return a.why;
}

async function byHand(h) {
  const rec = h.ctx.openOrb(MODEL, { quiet: true });
  let win = null;
  try {
    const made = shellByHand(rec);
    const sat = await h.until(() => runningShell(rec), { timeout: JOB_MS, what: 'the shell written by hand to run' });
    win = await openViewer(h, rec, sat);
    const v = await checkView(h, win, sat);
    const read = await readGrowth(h, win, n => fs.appendFileSync(made.out, `${lineOf(n)}\n`));
    const said = await stopFinished(h, win, rec, made);
    h.note(`No prompt: nothing was started or typed. The drop opened a hidden viewer; sat.view gave "${v.heading}" with Stop that asks the orb; sat.terminal gave "${read.first.cmd}" and grew to ${lineOf(read.had + 1)}; once its task note ended it, Stop said: ${said}`);
  } finally {
    await closeWithOrb(h, rec, win);
  }
}

module.exports = {
  timeout: 300000,
  async run(h) {
    if (S.noPrompt(h)) await byHand(h);
    else await withFake(h);
  },
};
