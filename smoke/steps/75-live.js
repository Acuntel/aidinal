'use strict';
// Live on screen in the running app (parts/80-live.js), never shown. While mcp__computer-use__screenshot runs, the orb
// is the panel: the bus hears live on with the tool, the window is 300 by 96 px in the chosen corner of its screen's work
// area and kept above other windows, and its page draws the panel from the layout event. Once the tool has ended, the
// orb gets back its mode, pin and place, and the page leaves the panel.
// With the real Claude Code, or with --no-prompt, nothing is started or typed: the tool's pre line is written by hand
// into a quiet orb's events, then its post line, which gives the orb back a moment later.
const fs = require('fs');
const path = require('path');
const S = require('./20-status.js');
const live = require('../../lib/live-panel.js');

const MODEL = 'sonnet';
const TOOL = 'mcp__computer-use__screenshot';
const JOB_MS = 120000;
const LOAD_MS = 45000;
const HELD_MS = 600;                      // by hand: the panel stays this long while the tool runs
const LINGER_LEAST_MS = 2000;             // by hand: the orb comes back no sooner than this after the post line
const BY_HAND_ID = 'toolu_smoke75';

const near = (a, b) => Boolean(a && b) && ['x', 'y', 'width', 'height'].every(k => Math.abs(a[k] - b[k]) <= 1);
const shape = rec => ({ bounds: rec.win.getBounds(), top: rec.win.isAlwaysOnTop(), mode: rec.mode });
// The page keeps every layout event it hears and whether its body was ever the panel.
const WATCH_PAGE = `(() => {
  window.smokeLayouts = []; window.smokeWasLive = false;
  window.smokeStopLayouts = window.aidinal.on('layout', p => window.smokeLayouts.push(p && p.mode));
  new MutationObserver(() => { if (document.body.classList.contains('live')) window.smokeWasLive = true; }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  return true;
})()`;

/** Watches an orb: what it was, and its window each time the bus hears live on or off for it. */
async function watch(h, rec) {
  const { ctx } = h;
  await h.until(() => h.js(rec.win, "typeof window.aidinal === 'object' && typeof window.aidinal.on === 'function' && document.readyState === 'complete'").catch(() => false), { timeout: LOAD_MS, what: 'the orb page to load' });
  await h.js(rec.win, WATCH_PAGE);
  const corner = live.CORNERS.includes((ctx.config.live || {}).corner) ? ctx.config.live.corner : live.CORNERS[0];
  const area = h.electron.screen.getDisplayNearestPoint({ x: Math.round(rec.cx), y: Math.round(rec.cy) }).workArea;
  const seen = [];
  const stop = ctx.bus.on('live', (r, p) => { if (r === rec) seen.push({ on: p.on, tool: p.tool, at: Date.now(), ...shape(rec) }); });
  return { before: shape(rec), want: live.panelBounds(area, corner), corner, seen, stop };
}

/** The orb was the panel while the tool ran, and is back as it was once it ended; so is its page. */
async function checkPanel(h, rec, w) {
  const on = w.seen.find(s => s.on === true), off = w.seen.find(s => s.on === false);
  h.assert(on && on.tool === TOOL, `The bus heard ${JSON.stringify(w.seen)}.`);
  h.assert(near(on.bounds, w.want) && on.top === true && on.mode === 'live', `As the panel the orb was ${JSON.stringify(on)}, not at ${JSON.stringify(w.want)} and on top.`);
  h.assert(off && near(off.bounds, w.before.bounds) && off.top === w.before.top && off.mode === w.before.mode, `After the panel the orb was ${JSON.stringify(off)}, not ${JSON.stringify(w.before)}.`);
  const page = await h.until(() => h.js(rec.win, "window.smokeLayouts.length >= 2 && !document.body.classList.contains('live') ? { layouts: window.smokeLayouts, wasLive: window.smokeWasLive } : null").catch(() => null), { what: 'the page to draw the panel and leave it' });
  h.assert(page.layouts[0] === 'live' && page.layouts[1] === w.before.mode && page.wasLive === true, `The page heard ${JSON.stringify(page)}.`);
  return { on, off };
}

async function closeWatched(h, rec, w) {
  if (w) w.stop();
  if (w) await h.js(rec.win, 'window.smokeStopLayouts(); true').catch(() => true);
  await S.closeOrb(h, rec);
}

async function withFake(h) {
  const rec = h.ctx.openOrb(MODEL, { quiet: true });
  const run = await S.startOrb(h, rec);
  let w = null;
  try {
    w = await watch(h, rec);
    const from = S.prompt(h, rec, `[tool ${TOOL}]`);
    const t = await S.doneAfter(h, rec, from, 'the turn with the screenshot to end');
    h.assert(t.lines.some(l => l.e === 'pre' && l.tool === TOOL) && t.lines.some(l => l.e === 'post' && l.tool === TOOL), `The turn's tools were ${t.lines.filter(l => l.tool).map(l => `${l.e} ${l.tool}`).join(', ')}.`);
    await h.until(() => w.seen.some(s => s.on === false), { timeout: JOB_MS, what: 'the orb to come back from the panel' });
    const { on, off } = await checkPanel(h, rec, w);
    h.note(`${TOOL} made the orb the panel at ${JSON.stringify(on.bounds)} in the ${w.corner} corner, kept on top; once it ended the orb was back at ${JSON.stringify(off.bounds)} as ${off.mode}, and the page drew the panel and left it.`);
  } finally {
    run.stop();
    await closeWatched(h, rec, w);
  }
}

async function byHand(h) {
  const rec = h.ctx.openOrb(MODEL, { quiet: true });
  let w = null;
  try {
    w = await watch(h, rec);
    const file = path.join(rec.dir, 'events.jsonl'), t0 = Date.now();
    fs.appendFileSync(file, JSON.stringify({ t: t0, e: 'pre', id: BY_HAND_ID, tool: TOOL, say: 'Take a screenshot' }) + '\n');
    await h.until(() => w.seen.some(s => s.on === true), { what: 'the orb to become the panel' });
    await h.wait(HELD_MS);
    h.assert(rec.mode === 'live' && !w.seen.some(s => s.on === false), 'The orb left the panel while its tool still ran.');
    const ended = Date.now();
    fs.appendFileSync(file, JSON.stringify({ t: t0 + 1, e: 'post', id: BY_HAND_ID, tool: TOOL, ok: true }) + '\n');
    const back = await h.until(() => w.seen.find(s => s.on === false), { what: 'the post line to give the orb back' });
    h.assert(back.at - ended >= LINGER_LEAST_MS, `The orb came back ${back.at - ended} ms after the post line, before its moment.`);
    const { on, off } = await checkPanel(h, rec, w);
    h.note(`No prompt: nothing was started or typed. A pre line for ${TOOL} made the orb the panel at ${JSON.stringify(on.bounds)}, kept on top; its post line gave it back ${back.at - ended} ms later at ${JSON.stringify(off.bounds)} as ${off.mode}.`);
  } finally {
    await closeWatched(h, rec, w);
  }
}

module.exports = {
  timeout: 300000,
  async run(h) {
    if (S.noPrompt(h)) await byHand(h);
    else await withFake(h);
  },
};
