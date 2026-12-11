'use strict';
// Every orb's title and the look of its state, rendered hidden (see tools/render/harness.js):
//   states-small.png  small orbs idle, working, done, has a question, failed and listening, each with its title
//   states-long.png   small orbs whose titles are too long: the ellipsis, and the whole title kept for hover; the last
//                     one is an orb brought back after a restart, which keeps its title
//   states-open-working.png  an open square working, with the title in its head row and under the glass
//   states-open-done.png     an open rectangle (a corner dragged) that finished, its orange line following the rectangle
// Small orbs stay round drops (SQ, 2026-12-11); open ones are squares or rectangles. It reads back, from each page, the
// title shown, the whole title kept for hover and screen readers, and the state look the page drew, and fails the run
// when a title is missing or a state looks wrong.
const SMALL = Object.freeze({ width: 230, height: 204, gap: 16 });
// main.js: an open orb's window is its glass plus 70 by its glass plus 100.
const SQUARE = Object.freeze({ width: 420 + 48, height: 420 + 78, glass: 398 });
const RECT = Object.freeze({ width: 640 + 70, height: 400 + 100, glass: 640 });
// [model id, state the status gives, the orb's title in live status]
const SHEET = Object.freeze([
  ['sonnet', 'idle', 'Owner report: email draft'], ['fable', 'working', 'Estimates: room quantities'], ['opus', 'done', 'Calendar: sync button'],
  ['coder', 'question', 'Price book: import'], ['opus', 'failed', 'Restomo: deploy'], ['fable', 'listening', 'Estimates: room quantities']
]);
// The last one is an orb brought back after a restart: the first status parts/20-status.js sends it is idle, with no
// beat yet (at 0), and the name its status.json kept.
const LONG = Object.freeze([
  ['fable', 'working', 'Estimates: room quantities from the scan, then the summary and tax'], ['opus', 'done', ''], ['sonnet', 'idle', ''],
  ['fable', 'restored', 'Wire the room quantities into the estimate lines']
]);
// The look each state must have on the page (lib/orb-look.js).
const WANT = Object.freeze({ idle: '', working: 'working', done: 'needs', question: 'needs', failed: 'needs', listening: 'listening', restored: '' });
const BROUGHT_BACK = 'restored';
const stateOf = state => (state === BROUGHT_BACK ? 'idle' : state);

const statusOf = ([, state, name]) => ({ v: 2, id: 'x', name, state: stateOf(state), waiting: state === 'question' ? 'question' : null,
  at: state === BROUGHT_BACK ? 0 : Date.now(), done: [], satellites: [], step: state === 'working' ? { n: 2, of: 5 } : null, minutes: state === 'working' ? 6 : 0,
  question: state === 'question' ? 'Which column is the list price?' : '' });

function sheetHtml(key, rows) {
  const safe = String(key || '').replace(/[^a-z0-9]/g, '');
  const frames = rows.map(([id], i) => '<iframe title="' + id + i + '" src="/orb?id=' + id + '&test&__render=' + safe + '"></iframe>').join('');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Orb states</title><style>html,body{margin:0;background:#1b2a3a;overflow:hidden}' +
    '.row{display:flex;padding:' + SMALL.gap + 'px}iframe{width:' + SMALL.width + 'px;height:' + SMALL.height + 'px;border:0}</style></head><body><div class="row">' + frames + '</div></body></html>';
}

// Runs in the sheet: gives each orb its status, then its state word as the shell sends it.
function giveStates(rows) {
  document.querySelectorAll('iframe').forEach((f, i) => {
    const shell = f.contentWindow.__render, [, s] = rows[i].row, status = rows[i].status;
    shell.emit('status', status);
    if (s === 'listening') { shell.emit('state', 'working'); shell.emit('listening', true); shell.emit('word', [5, 8, 3]); }
    else shell.emit('state', s === 'question' || s === 'failed' ? 'waiting' : s === 'restored' ? 'idle' : s);
  });
  return true;
}

// Runs in a page: what it shows.
function readOrb(win) {
  const d = win.document, t = d.querySelector('#title');
  return { title: t.textContent, full: d.querySelector('.tag span').title || '', glass: d.querySelector('#blob').getAttribute('aria-label') || '', look: d.body.dataset.look || '',
    cut: t.scrollWidth > t.clientWidth + 1, shown: getComputedStyle(d.querySelector('.tag')).display !== 'none' && t.getBoundingClientRect().height > 0 };
}

function problemsOf(rows, read) {
  return rows.flatMap(([id, state, name], i) => {
    const r = read[i], want = name || '', out = [];
    if (!r.shown || !r.title) out.push(id + ' ' + state + ' shows no title');
    if (want && (r.title !== want || !r.full.startsWith(want))) out.push(id + ' ' + state + ' does not keep its whole title');
    if (WANT[state] !== r.look) out.push(id + ' ' + state + ' looks ' + (r.look || 'idle') + ', not ' + (WANT[state] || 'idle'));
    return out;
  });
}

async function sheet(kit, name, rows) {
  const page = await kit.open({ path: '/__render/sheet-' + name, width: rows.length * SMALL.width + 2 * SMALL.gap, height: SMALL.height + 2 * SMALL.gap, inject: [kit.shell({})] });
  await page.until("[...document.querySelectorAll('iframe')].every(f => f.contentDocument && f.contentDocument.querySelector('#title') && f.contentDocument.querySelector('#title').textContent)");
  await page.js('(' + giveStates.toString() + ')(' + JSON.stringify(rows.map(row => ({ row, status: statusOf(row) }))) + ')');
  await page.wait(1200);
  const shot = await page.shot('states-' + name + '.png');
  const read = await page.js("[...document.querySelectorAll('iframe')].map(f => (" + readOrb.toString() + ')(f.contentWindow))');
  // Each finished small orb is then dragged out of the way, and keeps its orange.
  const dragged = await page.js("[...document.querySelectorAll('iframe')].map((f, i) => " + JSON.stringify(rows.map(r => r[1])) + "[i] === 'done' ? (" +
    dragGlass.toString() + ')(f.contentWindow, 10 + i) : null)');
  page.close();
  return { shot: shot.file, read, dragged };
}

async function openOrb(kit, row, file, win) {
  const page = await kit.open({ path: '/orb?id=' + row[0] + '&open&test', width: win.width, height: win.height, transparent: true, inject: [kit.shell({ glass: win.glass })] });
  await page.until("!document.body.classList.contains('small') && document.querySelector('#water').width > 0 && !!window.__render");
  await page.js('window.__render.emit("status", ' + JSON.stringify(statusOf(row)) + '); window.__render.emit("state", ' + JSON.stringify(row[1]) + '); true');
  await page.wait(900);
  const shot = await page.shot(file), read = await page.js('(' + readOrb.toString() + ')(window)');
  read.head = await page.js("document.querySelector('#otitle').textContent");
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

module.exports = async function orbStates(kit) {
  kit.route('GET /__render/sheet-small', url => sheetHtml(url.searchParams.get('__render'), SHEET));
  kit.route('GET /__render/sheet-long', url => sheetHtml(url.searchParams.get('__render'), LONG));
  const small = await sheet(kit, 'small', SHEET), long = await sheet(kit, 'long', LONG);
  const working = await openOrb(kit, ['fable', 'working', 'Estimates: room quantities'], 'states-open-working.png', SQUARE);
  const done = await openOrb(kit, ['opus', 'done', 'Calendar: sync button'], 'states-open-done.png', RECT);
  const problems = [...problemsOf(SHEET, small.read), ...problemsOf(LONG, long.read),
    ...problemsOf([['fable', 'working', 'Estimates: room quantities'], ['opus', 'done', 'Calendar: sync button']], [working.read, done.read])];
  for (const [o, want] of [[working, 'Estimates: room quantities'], [done, 'Calendar: sync button']]) if (o.read.head !== want) problems.push('the head row shows ' + JSON.stringify(o.read.head) + ', not the title');
  if (!long.read[0].cut) problems.push('the long title is not cut with an ellipsis');
  // pressed once, dragged, the same done again, the next turn, its end, seen, then a double tap that opens the mock
  const seenLooks = ['needs', 'needs', 'needs', 'needs', 'working', 'needs', 'idle', 'idle'];
  if (JSON.stringify(done.after) !== JSON.stringify(seenLooks)) problems.push('opening a finished result went ' + JSON.stringify(done.after) + ', not ' + JSON.stringify(seenLooks));
  [...small.dragged, ...long.dragged].forEach(l => { if (l !== null && l !== 'needs') problems.push('a finished small orb dragged out of the way looks ' + l + ', not needs'); });
  if (problems.length) kit.fail('Orb states: ' + problems.join('; ') + '.');
  return { small, long, open: { working, done } };
};
