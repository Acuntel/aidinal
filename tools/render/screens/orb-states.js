'use strict';
// Every orb's title and the look of its state, rendered hidden (see tools/render/harness.js):
//   states-small.png  small orbs idle, working, done, has a question, failed and listening, each with its title and its
//                     own colour
//   states-long.png   small orbs whose titles are too long: the ellipsis, and the whole title kept for hover; the last
//                     one is an orb brought back after a restart, which keeps its title
//   states-same.png   three Fable orbs at rest, each in its own colour, named by number when nothing names them
//   states-open-working.png  an open square working: its edge and glow in its colour, no Working chip and no state word
//                     under the glass (its feed's drop says it works), the title in its head row and under the glass
//   states-open-done.png     an open rectangle (a corner dragged) that finished: no Done chip (its summary says it), its
//                     edge on the rectangle
//   states-open-three.png    three open Fable squares side by side, working, needing you and idle, each its own colour
//   states-palette-small.png every one of the 12 palette colours as a small drop, in slot order, working and needing you,
//                     six to a row
//   states-palette-open.png, states-palette-open-2.png  the same 12 as open squares, slots 1 to 6 then 7 to 12, three to
//                     a row: each edge in its colour, each glow in a light tone of it (lib/open-glass.js lightOf) that
//                     stands clear of the dark desk
//   states-open-memory.png  an open orb working whose step waits for free memory (CTX decision 12): its Plain's foot
//                     says only "Waiting for free memory." beside the jiggling drop, and the step that waits is not drawn
//                     as well; no chip and no state word
//   states-open-held.png    an open orb whose first start Covort holds until memory frees up (CTX decision 11): its
//                     Terminal says why and that Enter starts it anyway, no "ended" line; Enter there asks the shell to
//                     start it again (a second termStart)
// Small orbs stay round drops (SQ, 2026-12-11); open ones are squares or rectangles of dark glass with a thin edge and a
// soft glow in the orb's own colour (ID, 2026-12-11), their Plain a feed of what was asked and done for the state they
// are in (PF1, 2026-12-12). It reads back, from each page, the title shown, the whole title
// kept for hover and screen readers, the state look the page drew, and open, the chip, the name in the head row and the
// edge's colour, and fails the run when any is wrong.
const SMALL = Object.freeze({ width: 230, height: 204, gap: 16 });
// main.js: an open orb's window is its glass plus 70 by its glass plus 100.
const SQUARE = Object.freeze({ width: 420 + 48, height: 420 + 78, glass: 398 });
const RECT = Object.freeze({ width: 640 + 70, height: 400 + 100, glass: 640 });
// lib/orb-identity.js PALETTE: the colour of each slot, the first ones the most different.
const { PALETTE } = require('../../../lib/orb-identity.js');
// Each orb's Plain feed for its state (PF1): a long history, the working one at 4 of 7 with a workflow running.
const FEED = require('../feed-sample.js');
// [model id, state the status gives, the orb's title in live status, its palette slot, its number]
const SHEET = Object.freeze([
  ['sonnet', 'idle', 'Owner report: email draft', 2, 1], ['fable', 'working', 'Estimates: room quantities', 0, 1], ['opus', 'done', 'Calendar: sync button', 4, 1],
  ['coder', 'question', 'Price book: import', 6, 1], ['opus', 'failed', 'Restomo: deploy', 5, 2], ['fable', 'listening', 'Estimates: room quantities', 1, 2]
]);
// The last one is an orb brought back after a restart: the first status parts/20-status.js sends it is idle, with no
// beat yet (at 0), and the name its status.json kept.
const LONG = Object.freeze([
  ['fable', 'working', 'Estimates: room quantities from the scan, then the summary and tax', 0, 1], ['opus', 'done', '', 4, 1], ['sonnet', 'idle', '', 2, 1],
  ['fable', 'restored', 'Wire the room quantities into the estimate lines', 1, 2]
]);
// Three orbs of one model: nothing named the last two, so their status names them by number (lib/orb-name.js).
const SAME = Object.freeze([['fable', 'working', 'Estimates: room quantities', 0, 1], ['fable', 'question', 'Fable 2', 1, 2], ['fable', 'idle', 'Fable 3', 2, 3]]);
// Every palette colour in slot order, as twelve Fable orbs open at once would get them, working and needing you in turn.
const PALETTE_ROWS = Object.freeze(PALETTE.map((c, i) => ['fable', i % 2 ? 'question' : 'working', 'Fable ' + (i + 1), i, i + 1]));
// Drops and open squares to a row; a window is at most the screen, 1920 by about 1030 px, so the open ones take two sheets.
const PER_ROW = Object.freeze({ small: 6, open: 3 });
const OPEN_HALVES = Object.freeze([PALETTE_ROWS.slice(0, 6), PALETTE_ROWS.slice(6)]);
const DESK = '#1b2a3a';                  // the sheet's desk, as body.test draws it
const GLOW_FROM_DESK = 0.44;             // the least OKLab distance an open glow's colour keeps from the desk

// Runs in a page before its own scripts, after the stand-in shell: views.state answers the orb's own colour and number
// from its address (own=<rrggbb>.<n>), as main.js gives them. Every other door is the stand-in's.
function ownDoor() {
  const own = new URLSearchParams(location.search).get('own'), m = /^([0-9a-f]{6})\.(\d+)$/.exec(own || '');
  if (!m || !window.aidinal) return;
  const call = window.aidinal.call;
  window.aidinal.call = (name, ...a) => (name === 'views.state' ? Promise.resolve({ color: '#' + m[1], number: Number(m[2]) }) : call(name, ...a));
}
const OWN_SCRIPT = '(' + ownDoor.toString() + ')();';
// The address part that gives an orb page its own colour and number.
const ownOf = (slot, number) => '&own=' + PALETTE[slot].slice(1) + '.' + number;
// The look each state must have on the page (lib/orb-look.js).
const WANT = Object.freeze({ idle: '', working: 'working', done: 'needs', question: 'needs', failed: 'needs', listening: 'listening', restored: '' });
const BROUGHT_BACK = 'restored';
const stateOf = state => (state === BROUGHT_BACK ? 'idle' : state);

// An open orb's status comes after its Claude Code started (at in the future), so it shows Plain, its feed, not the terminal.
const statusOf = ([, state, name], open = false) => ({ v: 2, id: 'x', name, state: stateOf(state), waiting: state === 'question' ? 'question' : null,
  at: state === BROUGHT_BACK ? 0 : Date.now() + (open ? 600000 : 0), done: [], satellites: [], step: state === 'working' ? { n: 2, of: 5 } : null, minutes: state === 'working' ? 6 : 0,
  question: state === 'question' ? 'Which column is the list price?' : '' });

// A row of orb pages, each with its own colour and number; open ones open themselves.
function sheetHtml(key, rows, win = SMALL, open = false, cols = rows.length) {
  const safe = String(key || '').replace(/[^a-z0-9]/g, '');
  const frames = rows.map(([id, , , slot, n], i) => '<iframe title="' + id + i + '" src="/orb?id=' + id + (open ? '&open' : '') + '&test' + ownOf(slot, n) + '&__render=' + safe + '"></iframe>').join('');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Orb states</title><style>html,body{margin:0;background:#1b2a3a;overflow:hidden}' +
    '.row{display:flex;flex-wrap:wrap;width:' + cols * win.width + 'px;padding:' + SMALL.gap + 'px}iframe{width:' + win.width + 'px;height:' + win.height + 'px;border:0}</style></head><body><div class="row">' + frames + '</div></body></html>';
}

// Runs in the sheet: gives each orb its Plain feed and its status, then its state word as the shell sends it.
function giveStates(rows) {
  document.querySelectorAll('iframe').forEach((f, i) => {
    const shell = f.contentWindow.__render, [, s] = rows[i].row, status = rows[i].status;
    shell.emit('feed', rows[i].feed);
    shell.emit('status', status);
    if (s === 'listening') { shell.emit('state', 'working'); shell.emit('listening', true); shell.emit('word', [5, 8, 3]); }
    else shell.emit('state', s === 'question' || s === 'failed' ? 'waiting' : s === 'restored' ? 'idle' : s);
  });
  return true;
}

// Runs in a page: what it shows, and open, its head row, its chip, its edge's colour and its glow.
function readOrb(win) {
  const d = win.document, t = d.querySelector('#title'), chip = d.querySelector('#chip');
  return { title: t.textContent, full: d.querySelector('.tag span').title || '', glass: d.querySelector('#blob').getAttribute('aria-label') || '', look: d.body.dataset.look || '',
    cut: t.scrollWidth > t.clientWidth + 1, shown: getComputedStyle(d.querySelector('.tag')).display !== 'none' && t.getBoundingClientRect().height > 0,
    color: getComputedStyle(d.body).getPropertyValue('--glass').trim(), glow: getComputedStyle(d.body).getPropertyValue('--glow-rgb').trim(), name: d.querySelector('#full').textContent, head: d.querySelector('#otitle').textContent,
    chip: chip.hidden ? '' : chip.textContent, edge: getComputedStyle(d.querySelector('#face')).borderTopColor, halo: Number(getComputedStyle(d.querySelector('#halo')).opacity),
    feed: d.querySelectorAll('#plain .fd > *').length, statusWords: /It is working|It is done|It is ready for you/.test(d.querySelector('#plain').textContent),
    drop: !d.querySelector('#plain .fd-now').hidden, plain: d.body.classList.contains('plain'), line: d.querySelector('#state').textContent };
}

// The chip an open orb shows for each state on its Plain face (lib/open-glass.js): none for working or done, which its
// feed says; Needs you for a question or a failure.
const CHIP = Object.freeze({ idle: '', working: '', done: '', question: 'Needs you', failed: 'Needs you' });
const QUIET_WORDS = /\b(?:working|done)\b/i;
const rgbOf = hex => 'rgb(' + [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ') + ')';

function problemsOf(rows, read, open = false) {
  return rows.flatMap(([id, state, name, slot, n], i) => {
    const r = read[i], want = name || '', out = [], color = PALETTE[slot], who = id + ' ' + state;
    if (!r.shown || !r.title) out.push(who + ' shows no title');
    if (want && (r.title !== want || !r.full.startsWith(want))) out.push(who + ' does not keep its whole title');
    if (WANT[state] !== r.look) out.push(who + ' looks ' + (r.look || 'idle') + ', not ' + (WANT[state] || 'idle'));
    if (r.color !== color) out.push(who + ' is drawn in ' + r.color + ', not its own ' + color);
    if (!open) return out;
    const numbered = r.name.endsWith(' ' + n), head = want === r.name ? '' : want;
    if (!numbered || r.head !== head) out.push(who + ' heads its face ' + JSON.stringify([r.name, r.head]) + ', not its number and its title');
    if (r.chip !== CHIP[state]) out.push(who + ' shows the chip ' + JSON.stringify(r.chip) + ', not ' + JSON.stringify(CHIP[state]));
    if (QUIET_WORDS.test(r.line)) out.push(who + ' says ' + JSON.stringify(r.line) + ' under its glass while it shows Plain');
    if (r.edge !== rgbOf(color) || !(r.halo > 0.3)) out.push(who + ' has the edge ' + r.edge + ' and the glow ' + r.halo + ', not its own colour');
    if (!r.plain || r.feed < 8 || r.statusWords) out.push(who + ' shows ' + (r.plain ? '' : 'its terminal, and ') + r.feed + ' lines of its feed' + (r.statusWords ? ' and a status word' : ''));
    if (r.drop !== (state === 'working')) out.push(who + (r.drop ? ' shows the working drop' : ' shows no working drop'));
    return out;
  });
}

const DRAWN = "[...document.querySelectorAll('iframe')].every(f => f.contentDocument && f.contentDocument.querySelector('#title') && f.contentDocument.querySelector('#title').textContent";

async function sheet(kit, name, rows, open = false, cols = rows.length) {
  const win = open ? SQUARE : SMALL, inject = [kit.shell(open ? { glass: SQUARE.glass } : {}), OWN_SCRIPT], lines = Math.ceil(rows.length / cols);
  const page = await kit.open({ path: '/__render/sheet-' + name, width: cols * win.width + 2 * SMALL.gap, height: lines * win.height + 2 * SMALL.gap, inject });
  await page.until(DRAWN + (open ? " && !f.contentDocument.body.classList.contains('small'))" : ')'));
  await page.js('(' + giveStates.toString() + ')(' + JSON.stringify(rows.map(row => ({ row, status: statusOf(row, open), feed: FEED.part(FEED.feedFor(stateOf(row[1]))) }))) + ')');
  await page.wait(1200);
  const shot = await page.shot('states-' + name + '.png');
  const read = await page.js("[...document.querySelectorAll('iframe')].map(f => (" + readOrb.toString() + ')(f.contentWindow))');
  // Each finished small orb is then dragged out of the way, and keeps its orange.
  const dragged = open ? [] : await page.js("[...document.querySelectorAll('iframe')].map((f, i) => " + JSON.stringify(rows.map(r => r[1])) + "[i] === 'done' ? (" +
    dragGlass.toString() + ')(f.contentWindow, 10 + i) : null)');
  page.close();
  return { shot: shot.file, read, dragged };
}

async function openOrb(kit, row, file, win) {
  const page = await kit.open({ path: '/orb?id=' + row[0] + '&open&test' + ownOf(row[3], row[4]), width: win.width, height: win.height, transparent: true,
    inject: [kit.shell({ glass: win.glass }), OWN_SCRIPT] });
  await page.until("!document.body.classList.contains('small') && document.querySelector('#water').width > 0 && !!window.__render");
  await page.js(FEED.emitFeed(FEED.feedFor(stateOf(row[1]))));
  await page.js('window.__render.emit("status", ' + JSON.stringify(statusOf(row, true)) + '); window.__render.emit("state", ' + JSON.stringify(row[1]) + '); true');
  await page.wait(900);
  const shot = await page.shot(file), read = await page.js('(' + readOrb.toString() + ')(window)');
  const after = row[1] === 'done' ? await page.js('(' + openedResult.toString() + ')(' + JSON.stringify(statusOf(row)) + ', ' + dragGlass.toString() + ')') : null;
  page.close();
  return { shot: shot.file, read, after };
}

// Runs in an orb page: the person drags its glass 40 px, as moving it out of the way. Moving is not opening.
function dragGlass(win, id) {
  const d = win.document, blob = d.querySelector('#blob'), r = blob.getBoundingClientRect();
  const at = { bubbles: true, cancelable: true, pointerId: id, pointerType: 'mouse', isPrimary: true, button: 0, clientX: r.left + 4, clientY: r.top + r.height / 2, screenX: 100, screenY: 100 };
  blob.dispatchEvent(new win.PointerEvent('pointerdown', { ...at, buttons: 1 }));
  win.dispatchEvent(new win.PointerEvent('pointermove', { ...at, buttons: 1, screenX: 140, screenY: 100 }));
  win.dispatchEvent(new win.PointerEvent('pointerup', { ...at, buttons: 0, screenX: 140, screenY: 100 }));
  return d.body.dataset.look || 'idle';
}

// Runs in an open orb that finished: the person presses its glass once, drags it, the same finished status comes again,
// the next turn starts and ends, a result opened from the Needs list ('seen'), and once more a double tap that opens its
// last mock. Answers the look after each. Only opening the result puts the orange out.
async function openedResult(status, drag) {
  const look = () => document.body.dataset.look || 'idle', blob = document.querySelector('#blob'), r = blob.getBoundingClientRect(), out = [look()];
  const at = { bubbles: true, cancelable: true, pointerId: 3, pointerType: 'mouse', isPrimary: true, button: 0, clientX: r.left + 4, clientY: r.top + r.height / 2 };
  const tap = () => { blob.dispatchEvent(new PointerEvent('pointerdown', { ...at, buttons: 1 })); blob.dispatchEvent(new PointerEvent('pointerup', { ...at, buttons: 0 })); };
  tap(); out.push(look());
  out.push(drag(window, 4));
  window.__render.emit('status', status); window.__render.emit('state', 'done'); out.push(look());
  window.__render.emit('state', 'working'); out.push(look());
  window.__render.emit('state', 'done'); out.push(look());
  window.__render.emit('seen', {}); out.push(look());
  window.__render.emit('state', 'working'); window.__render.emit('state', 'done');
  window.aidinal.mock = () => Promise.resolve('page.html');
  await new Promise(done => setTimeout(done, 450));   // past the double tap's window, so the next two taps make one
  tap(); tap(); await new Promise(done => setTimeout(done, 50)); out.push(look());
  return out;
}

// ---------- the memory guard ----------

const HELD_SAY = 'Covort starts Claude Code here when memory frees up. 2.9 GB is free and Covort keeps 4 GB free. Press Enter to start it now anyway.';

// Runs in an open orb page: its terminal's text, whether it shows Plain, the foot of its feed, and its chip and line.
function readMemory() {
  const d = document;
  let text = '';   // a line the terminal wrapped carries on its row before it, with no break
  if (typeof term === 'object' && term) for (let i = 0; i < term.buffer.active.length; i += 1) { const l = term.buffer.active.getLine(i); text += (l.isWrapped ? '' : '\n') + l.translateToString(true); }
  return { plain: d.body.classList.contains('plain'), terminal: text.replace(/\s+/g, ' ').trim(), foot: d.querySelector('#plain .fd-doing').textContent,
    drop: !d.querySelector('#plain .fd-now').hidden, feed: d.querySelector('#plain .fd').textContent, chip: d.querySelector('#chip').hidden ? '' : d.querySelector('#chip').textContent,
    line: d.querySelector('#state').textContent, starts: window.__render.calls.filter(c => c[0] === 'termStart').length };
}
// Runs in an open orb page: the person presses Enter in its terminal.
function pressEnter() {
  const area = document.querySelector('.xterm-helper-textarea');
  area.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
  return true;
}

async function memoryOrb(kit, row, file, emit) {
  const page = await kit.open({ path: '/orb?id=' + row[0] + '&open&test' + ownOf(row[3], row[4]), width: SQUARE.width, height: SQUARE.height, transparent: true,
    inject: [kit.shell({ glass: SQUARE.glass }), OWN_SCRIPT] });
  await page.until("!document.body.classList.contains('small') && document.querySelector('#water').width > 0 && !!window.__render && typeof term === 'object' && !!term");
  await page.js(FEED.emitFeed(FEED.feedFor(stateOf(row[1]))));
  await page.js('window.__render.emit("status", ' + JSON.stringify(statusOf(row, true)) + '); window.__render.emit("state", ' + JSON.stringify(row[1]) + '); ' + emit + '; true');
  await page.wait(900);
  const shot = await page.shot(file), read = await page.js('(' + readMemory.toString() + ')()');
  const pressed = /held/.test(file) ? await page.js('(' + pressEnter.toString() + ')(); (' + readMemory.toString() + ')().starts') : 0;
  page.close();
  return { shot: shot.file, read, pressed };
}

function memoryProblems(wait, held) {
  const out = [];
  const w = wait.read;
  if (!w.plain || !w.drop || w.foot !== 'Waiting for free memory.') out.push('a step waiting for memory shows ' + JSON.stringify([w.plain, w.drop, w.foot]) + ', not Plain with the drop and its one line');
  if (/Running the tests|Wiring the quantities/.test(w.foot) || w.chip || QUIET_WORDS.test(w.line)) out.push('a step waiting for memory shows other status words: ' + JSON.stringify([w.foot, w.chip, w.line]));
  const h = held.read;
  if (h.plain || !h.terminal.includes(HELD_SAY)) out.push('a held orb shows ' + (h.plain ? 'Plain' : JSON.stringify(h.terminal.slice(0, 200))) + ', not its terminal with the held sentence');
  if (/has ended/.test(h.terminal)) out.push('a held orb says it ended');
  if (held.pressed !== h.starts + 1) out.push('Enter in a held orb\'s terminal asked for ' + (held.pressed - h.starts) + ' starts, not one');
  return out;
}

// An open glow stands clear of the desk: its colour (--glow-rgb) at least GLOW_FROM_DESK away in OKLab.
function faintGlows(rows, read) {
  const { distance } = require('../../../lib/orb-identity.js');
  const hexOf = rgb => '#' + rgb.split(',').map(v => Number(v).toString(16).padStart(2, '0')).join('');
  return rows.flatMap((row, i) => {
    const far = distance(hexOf(read[i].glow), DESK);
    return far >= GLOW_FROM_DESK ? [] : ['slot ' + row[3] + ' glows only ' + (Number.isFinite(far) ? far.toFixed(2) : 'nothing') + ' from the desk'];
  });
}

// Each orb of one model is drawn in a colour of its own.
const sameColours = read => (new Set(read.map(r => r.color)).size === read.length ? [] : ['two orbs of one model share a colour: ' + read.map(r => r.color).join(', ')]);

module.exports = Object.assign(async function orbStates(kit) {
  kit.route('GET /__render/sheet-small', url => sheetHtml(url.searchParams.get('__render'), SHEET));
  kit.route('GET /__render/sheet-long', url => sheetHtml(url.searchParams.get('__render'), LONG));
  kit.route('GET /__render/sheet-same', url => sheetHtml(url.searchParams.get('__render'), SAME));
  kit.route('GET /__render/sheet-open-three', url => sheetHtml(url.searchParams.get('__render'), SAME, SQUARE, true));
  kit.route('GET /__render/sheet-palette-small', url => sheetHtml(url.searchParams.get('__render'), PALETTE_ROWS, SMALL, false, PER_ROW.small));
  kit.route('GET /__render/sheet-palette-open', url => sheetHtml(url.searchParams.get('__render'), OPEN_HALVES[0], SQUARE, true, PER_ROW.open));
  kit.route('GET /__render/sheet-palette-open-2', url => sheetHtml(url.searchParams.get('__render'), OPEN_HALVES[1], SQUARE, true, PER_ROW.open));
  const small = await sheet(kit, 'small', SHEET), long = await sheet(kit, 'long', LONG), same = await sheet(kit, 'same', SAME);
  const WORKING = ['fable', 'working', 'Estimates: room quantities', 0, 1], DONE = ['opus', 'done', 'Calendar: sync button', 4, 1];
  const working = await openOrb(kit, WORKING, 'states-open-working.png', SQUARE);
  const done = await openOrb(kit, DONE, 'states-open-done.png', RECT);
  const three = await sheet(kit, 'open-three', SAME, true);
  const small12 = await sheet(kit, 'palette-small', PALETTE_ROWS, false, PER_ROW.small);
  const halves = [await sheet(kit, 'palette-open', OPEN_HALVES[0], true, PER_ROW.open), await sheet(kit, 'palette-open-2', OPEN_HALVES[1], true, PER_ROW.open)];
  const palette = { small: small12, open: { shots: halves.map(h => h.shot), read: halves.flatMap(h => h.read) } };
  const memoryWait = await memoryOrb(kit, WORKING, 'states-open-memory.png', 'window.__render.emit("memory.orb", { held: "", waiting: true })');
  const memoryHeld = await memoryOrb(kit, ['sonnet', 'idle', 'Owner report: email draft', 2, 1], 'states-open-held.png',
    'window.__render.emit("memory.orb", ' + JSON.stringify({ held: HELD_SAY, waiting: false }) + ')');
  const problems = [...problemsOf(SHEET, small.read), ...problemsOf(LONG, long.read), ...problemsOf(SAME, same.read), ...sameColours(same.read),
    ...problemsOf([WORKING, DONE], [working.read, done.read], true), ...problemsOf(SAME, three.read, true), ...sameColours(three.read),
    ...problemsOf(PALETTE_ROWS, palette.small.read), ...problemsOf(PALETTE_ROWS, palette.open.read, true), ...sameColours(palette.open.read),
    ...faintGlows(PALETTE_ROWS, palette.open.read), ...memoryProblems(memoryWait, memoryHeld)];
  if (!long.read[0].cut) problems.push('the long title is not cut with an ellipsis');
  // pressed once, dragged, the same done again, the next turn, its end, seen, then a double tap that opens the mock
  const seenLooks = ['needs', 'needs', 'needs', 'needs', 'working', 'needs', 'idle', 'idle'];
  if (JSON.stringify(done.after) !== JSON.stringify(seenLooks)) problems.push('opening a finished result went ' + JSON.stringify(done.after) + ', not ' + JSON.stringify(seenLooks));
  [...small.dragged, ...long.dragged].forEach(l => { if (l !== null && l !== 'needs') problems.push('a finished small orb dragged out of the way looks ' + l + ', not needs'); });
  if (problems.length) kit.fail('Orb states: ' + problems.join('; ') + '.');
  return { small, long, same, open: { working, done, three }, palette, memory: { wait: memoryWait, held: memoryHeld } };
}, { OWN_SCRIPT, ownOf });
