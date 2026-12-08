'use strict';
// The picker lists the models. Picking one closes it and puts that orb on the desktop, open, with Claude Code running
// in it. The orb's name never names a program, the star pins it and lets it go, folding keeps Claude Code running,
// and its own close button closes it. Nothing is typed into Claude Code: with the real one, the orb meets its first
// question in a temp folder and leaves it unanswered.
const { isProgramTitle } = require('../../lib/windows');

const MODEL = 'sonnet';
const START_MS = 45000;                    // a real Claude Code can take a while to draw its first screen
const SMALL = Object.freeze({ width: 230, height: 204 });
const SCREEN_LINES = 14;
const SEPARATOR = ' · ';
const PROGRAM = /\.(?:exe|cmd|bat|com)\b|[a-z]:[\\/]|\\/i;
// The lines the orb's terminal shows now, from xterm's own buffer.
const SCREEN = `(() => {
  if (typeof term === 'undefined' || !term) return '';
  const b = term.buffer.active, lines = [];
  for (let i = 0; i < term.rows; i++) { const l = b.getLine(b.viewportY + i); if (l) lines.push(l.translateToString(true)); }
  return lines.filter(x => x.trim()).slice(0, ${SCREEN_LINES}).join('\\n');
})()`;

const namesProgram = text => PROGRAM.test(text) || String(text).split(SEPARATOR).some(isProgramTitle);
const click = (h, win, selector) => h.js(win, `document.querySelector(${JSON.stringify(selector)}).click(); 1`);

async function pick(h) {
  const { ctx } = h;
  const picker = ctx.showPicker();
  h.assert(ctx.kindOf(picker) === 'picker', 'The picker window was not made by the window factory.');
  const count = await h.until(() => h.js(picker, "document.querySelectorAll('.orb').length").catch(() => 0), { what: 'the picker to list the models' });
  h.note(`The picker lists ${count} models.`);
  await h.js(picker, `window.aidinal.pick(${JSON.stringify(MODEL)}); 1`);
  const rec = await h.until(() => [...ctx.orbs.values()].find(r => r.id === MODEL), { what: 'the picked orb' });
  await h.until(() => picker.isDestroyed(), { what: 'the picker to close' });
  h.assert(ctx.kindOf(rec.win) === 'orb', 'The orb window was not made by the window factory.');
  return rec;
}

// The orb opens with Claude Code running; when it does not and the start gate refused it, the failure says why.
async function opened(h, rec) {
  await h.until(() => rec.mode === 'open' && rec.term, { timeout: START_MS, what: 'the orb to open with Claude Code running' }).catch(e => {
    const refusal = h.ctx.gate.refusal();
    throw new Error(refusal ? `${e.message} The start gate refused it: ${refusal}` : e.message);
  });
  const b = rec.win.getBounds();
  h.assert(b.width === rec.size + 48 && b.height === rec.size + 78, `The open orb is ${b.width} by ${b.height}, not ${rec.size + 48} by ${rec.size + 78}.`);
  const grid = await h.until(() => h.js(rec.win, "typeof term !== 'undefined' && term ? term.cols + ' columns by ' + term.rows + ' rows' : ''"), { what: 'the terminal grid' });
  const screen = await h.until(() => h.js(rec.win, SCREEN), { timeout: START_MS, what: 'Claude Code to draw in the orb' });
  h.note(`The terminal is ${grid}. It shows:\n${screen}`);
}

async function named(h, rec) {
  await h.until(() => rec.name, { what: 'the orb page to name its window' });
  const tag = await h.js(rec.win, "document.querySelector('#title').textContent + ' · ' + document.querySelector('#state').textContent");
  for (const name of [rec.win.getTitle(), rec.name, tag]) h.assert(!namesProgram(name), `The orb is named after a program: ${name}.`);
  h.note(`The orb is called ${rec.win.getTitle()}, and its tag says ${tag}.`);
}

async function pinAndFold(h, rec) {
  await click(h, rec.win, '#pin');
  await h.until(() => rec.win.isAlwaysOnTop() && rec.pin, { what: 'the star to keep the orb on top' });
  await click(h, rec.win, '#pin');
  await h.until(() => !rec.win.isAlwaysOnTop() && !rec.pin, { what: 'the star to let other windows cover the orb' });
  await h.js(rec.win, 'foldOrb().then(() => 1)');
  const b = rec.win.getBounds();
  h.assert(b.width === SMALL.width && b.height === SMALL.height, `The folded orb is ${b.width} by ${b.height}, not ${SMALL.width} by ${SMALL.height}.`);
  h.assert(rec.term, 'Folding the orb stopped its Claude Code.');
}

async function closeByButton(h, rec) {
  const term = rec.term;
  // The page goes with its window, so the call may never answer.
  click(h, rec.win, '#close').catch(() => 0);
  await h.until(() => !h.ctx.orbs.has(rec.key) && rec.win.isDestroyed(), { what: 'the orb to close by its own button' });
  h.assert(!rec.term && term, 'Claude Code was still running after its orb closed.');
}

module.exports = {
  timeout: 110000,
  async run(h) {
    const rec = await pick(h);
    await opened(h, rec);
    await named(h, rec);
    await pinAndFold(h, rec);
    await closeByButton(h, rec);
    h.note(h.real ? 'The real Claude Code ran in a temp folder and nothing was typed into it.' : 'The fake Claude Code ran and nothing was typed into it.');
  },
  opened,
};
