'use strict';
// The home (the picker window) lists the models under Start a new orb and marks as ready to pick only the ones that are
// connected now; a click on a local model that is not on this computer asks first, and nothing is downloaded before a
// Yes. For that, Ollama is a stand-in on 127.0.0.1 for this step only, with one small model on its disk. Picking a model
// hides the home, which stays there to come back, and puts that orb on the desktop, open, with Claude Code running in it.
// The orb's name never names a program, the star pins it and lets it go, folding keeps Claude Code running, and its own
// close button closes it. Nothing is typed into Claude Code: with the real one, the orb meets its first question in a
// temp folder and leaves it unanswered.
const http = require('http');
const { isProgramTitle } = require('../../lib/windows');

const MODEL = 'sonnet';
const ON_DISK = 'gemma4:e4b-it-qat';
const NOT_ON_DISK = 'coder';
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
const MARKED = "[...document.querySelectorAll('.orb')].filter(o => o.dataset.connected).map(o => o.dataset.model).join(',')";

const namesProgram = text => PROGRAM.test(text) || String(text).split(SEPARATOR).some(isProgramTitle);
const click = (h, win, selector) => h.js(win, `document.querySelector(${JSON.stringify(selector)}).click(); 1`);

// A stand-in Ollama for this step: one small model on its disk, nothing loaded, and every request it hears kept.
function standInOllama() {
  const heard = [];
  const server = http.createServer((req, res) => {
    heard.push(`${req.method} ${req.url}`);
    const body = req.url === '/api/tags' ? { models: [{ name: ON_DISK, size: 6e9 }] } : req.url === '/api/ps' ? { models: [] } : {};
    res.writeHead(req.url === '/api/tags' || req.url === '/api/ps' ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, heard, close: () => new Promise(r => server.close(() => r())) }));
  });
}

// A press and a let-go on one model's drop, as a click is, through in-page pointer events.
const pressModel = id => `(() => { const b = document.querySelector('.orb[data-model="${id}"]'), r = b.getBoundingClientRect();
  const fire = type => b.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 31, pointerType: 'mouse', isPrimary: true,
    button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  fire('pointerdown'); fire('pointerup'); return 1; })()`;

// The picker marks exactly the models ctx.models says are connected, and a model that needs a download asks first.
async function asksBeforeDownload(h, picker, ollama) {
  const { ctx } = h;
  const connected = ctx.models.connected().join(',');
  const marked = await h.until(() => h.js(picker, `(${MARKED}) === ${JSON.stringify(connected)} ? ${MARKED} || '(none)' : ''`), { what: `the picker to mark ${connected || 'no model'} as connected` });
  h.assert(connected.split(',').includes('gemma4'), `The model on the stand-in's disk is not connected: ${connected}.`);
  await h.js(picker, pressModel(NOT_ON_DISK));
  const say = await h.until(() => h.js(picker, "document.querySelector('#ask').hidden ? '' : document.querySelector('#askSay').textContent"), { what: 'the picker to ask before a download' });
  h.assert(/^Download .+\? It is a \d+ GB download/.test(say), `The picker asked: ${say}`);
  await h.wait(500);
  const model = ctx.models.list().find(m => m.id === NOT_ON_DISK);
  h.assert(!model.pulling && !ollama.heard.some(r => r.startsWith('POST')) && ![...ctx.orbs.values()].some(r => r.id === NOT_ON_DISK), 'Something was downloaded or opened before Yes.');
  await click(h, picker, '#askNo');
  h.assert(await h.js(picker, "document.querySelector('#ask').hidden"), 'Not now did not put the question away.');
  h.note(`The picker marks ${marked} as connected, as ctx.models does; a click on a model that is not on this computer asked "${say}" and nothing was downloaded.`);
}

async function pick(h) {
  const { ctx } = h;
  const ollama = await standInOllama();
  const was = ctx.cfg.ollama;
  ctx.cfg.ollama = ollama.url;
  try {
    // A read already under way may still be from the old address, so Ollama is asked twice.
    await ctx.models.refresh();
    await ctx.models.refresh();
    const picker = ctx.showPicker();
    h.assert(ctx.kindOf(picker) === 'picker', 'The picker window was not made by the window factory.');
    const count = await h.until(() => h.js(picker, "document.querySelectorAll('.orb').length").catch(() => 0), { what: 'the picker to list the models' });
    h.note(`The picker lists ${count} models.`);
    // The home leads with the main orb, from the real home.state door through the preload, and reaches Settings.
    const lead = await h.until(() => h.js(picker, "window.aidinal.call('home.state').then(s => s && s.main ? [s.main.name, s.entries.map(e => e.section).join(' ')].join(', ') : '')"),
      { what: 'the home to read its state' });
    h.assert(lead === 'Main orb, account preferences devices workspace context', `The home state was: ${lead}`);
    h.assert(await h.js(picker, "document.querySelector('#mainName').textContent") === 'Main orb', 'The home does not lead with the main orb.');
    h.note(`The home leads with ${lead}.`);
    // What every orb is told is read only by the settings page: the home's own window is refused.
    const told = await h.js(picker, "window.aidinal.call('context.list').then(r => (r && r.error) || 'answered')");
    h.assert(told === 'The context.list door is not open to this window.', `The home was answered by context.list: ${told}`);
    await asksBeforeDownload(h, picker, ollama);
    await h.js(picker, `window.aidinal.pick(${JSON.stringify(MODEL)}); 1`);
    const rec = await h.until(() => [...ctx.orbs.values()].find(r => r.id === MODEL), { what: 'the picked orb' });
    // The home steps aside for the new orb but stays reachable: the same window comes back from the tray or Home.
    h.assert(!picker.isDestroyed() && ctx.showPicker() === picker, 'Picking a model closed the home for good.');
    h.assert(ctx.kindOf(rec.win) === 'orb', 'The orb window was not made by the window factory.');
    return rec;
  } finally {
    ctx.cfg.ollama = was;
    await ollama.close();
    await ctx.models.refresh();
    await ctx.models.refresh();
  }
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
  timeout: 140000,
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
