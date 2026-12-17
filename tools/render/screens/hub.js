'use strict';
// The main orb and the picker, rendered hidden (see tools/render/harness.js). The main orb is a real Claude Code in a
// terminal (MT, 2026-12-12): its page has three tabs under the head, Needs you with its count, Plain and Terminal.
//   hub-needs.png      Needs you with three lines, each dot its orb's own colour (the Main board)
//   hub-plain.png      Plain mid-turn: Earlier at the top, an answer whole with its links, a plan at 4 of 7, the drop
//                      at the foot beside the step it is on, and a message from the phone marked
//   hub-terminal.png   Terminal: the real Claude Code's screen from the replay, then a live piece
//   hub-keys.png       Terminal shown by itself while Claude Code waits for a key, from a Plain the person chose
//   hub-small.png      the smallest glass, 420 by 380, on Plain
//   hub-wide.png       a wide rectangle on Plain
//   hub-answer.png     a question opened in place with its box, and a teammate's suggestion (the NeedsYou board)
//   hub-workspace.png  a workspace with Everyone or Only mine and a teammate's line (the Workspace board)
//   hub-rect-drag.png  the main orb while its south east grip is dragged: a rectangle, the grip's corner lit
//   hub-rect.png       the same rectangle once the grip is let go
//   hub-driving.png    the main orb driving the screen: the Live bar under the tabs, orange while its Approve is in
//                      Needs you, with See it and Stop, and the Approve with the whole message, awake after its moment
//   hub-voice.png      the main orb while someone talks into it: its orange glow spread wider by the voice
//   hub-refused.png    its Claude Code could not start: Terminal says why, and that Enter tries again
//   hub-model.png      the model chip beside Main orb with its menu open: Claude models, the local ones dimmed because
//                      the main orb runs only Claude models (MS, 2026-12-16). Every view shows the chip.
//   hub-small-workspace.png the smallest main orb in a workspace: the chip gives up its word before Everyone or Only
//                      mine would wrap
// After a picture, a message sent from Needs you goes in and Plain shows; a slash command from Plain goes in at once,
// with Enter, and Terminal shows its answer (PT decision 5); neither tab switch resizes the terminal.
//   hub-slash.png     Terminal, shown by itself after /compact was sent from Plain
//   picker.png        the picker after a click on a local model that is not on this computer: it asks first
// Each view checks the picture itself: the edge's pixels orange, the glow's orange past the glass, the face dark inside
// it; the tab shown and the panes hidden by visibility; nothing wider than its room or outside the face. The page gets
// its doors through a stand-in window.aidinal (hub.state v2, hub.feed, hub.term.replay), so it draws what the shell
// would give it. Nothing is started, downloaded or shown on screen.
const path = require('path');
const needsLib = require('../../../lib/needs');
const hubChat = require('../../../lib/hub-chat');
const modelPick = require('../../../lib/model-pick');
const resize = require('../../../lib/resize');
const HT = require('../../../web/hub-term.js');
const SAMPLE = require('../hub-sample.js');
const CFG = require('../../../models.json');
const MODELS = require('../model-shots.js');

const SIDE = 580;                       // hub.js makes the main orb's window this size by default (WINDOW.side)
const ROOM = 34;                        // and the glass this far inside it (WINDOW.room)
const MIN = Object.freeze({ w: resize.LIMITS.hub.min.w + 2 * ROOM, h: resize.LIMITS.hub.min.h + 2 * ROOM });
const WIDE = Object.freeze({ w: 1000, h: 600 });
const DRAG = Object.freeze({ corner: 'se', dx: 180, dy: -60 });   // the corner drag the rectangle comes from
const PICKER = Object.freeze({ width: 1180, height: 720 });
const SETTLE_MS = 700;
const NOW = SAMPLE.NOW;
const { PALETTE } = require('../../../lib/orb-identity.js');
const COLORS = Object.freeze({ 'sampc-fable-1': PALETTE[0], 'sampc-fable-2': PALETTE[1], 'sampc-fable-3': PALETTE[2], 'sampc-sonnet-2': PALETTE[3], 'sampc-opus-2': PALETTE[4] });
const OPEN = require('../../../lib/open-glass.js');
const EDGE_PX = 2 * OPEN.EDGE;          // the main orb's edge, twice an open sub orb's
const EDGE_COLOR = 'rgb(255, 138, 31)'; // and orange, #ff8a1f
// Where the picture is read, in CSS px from the glass's top edge at its middle: on the edge, in the glow just past it,
// further out where a voice spreads the glow, and on the face inside it. The background is read at the window's corner.
const PROBE = Object.freeze({ edge: 1.5, glow: -12, far: -20, face: 9 });
const BACKGROUND = Object.freeze([1, 1]);
const VOICE_STEPS = 8;                  // loud steps of the voice meter, enough to spread the glow fully
const HINT = 'Hold anywhere or hold Alt to talk';

// A line as the Needs you list keeps it, then as the main orb's page shows it.
function lineOf(fields, i, me = 'sam') {
  const r = needsLib.validateLine({ id: `line${i}`, at: NOW - i * 60000, ...fields });
  if (!r.ok) throw new Error(`The made-up line ${i} was refused: ${r.why}`);
  return hubChat.lineView(r.line, { colorOf: orb => COLORS[String(orb)] || '', me, boxOf: id => SAMPLE.BOXES[id] || '' });
}
const L = SAMPLE.LINES;
const TERM = Object.freeze({ running: true, ready: true, startedAt: NOW - 600000, ended: 0, pending: 0 });
const COMMAND_REFUSED = require('../../../lib/main-session.js').SAY.command;
const REFUSED = 'The start check found a problem, so no orb starts. Open Settings to see it.';
const NEVER_RAN = Object.freeze({ running: false, ready: false, startedAt: 0, ended: 0, pending: 1 });
// What Claude Code draws after /compact runs: the command at its prompt and its answer (made up, as the replay is).
const SLASH_PIECE = '\r\n\x1b[38;5;246m> /compact\x1b[0m\r\n\x1b[2m  Compacted the conversation. It keeps the open estimate.\x1b[0m\r\n';

function stateOf({ space = 'personal', view = 'mine', lines, busy = false, driving = false, tab = 'needs', waiting = '', me = 'sam', term = TERM }) {
  const needs = lines.map((l, i) => lineOf(l, i, me));
  return {
    v: 2, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, space, view, spaces: [{ id: 'personal', label: 'Personal' }, { id: 'restomo', label: 'Restomo' }],
    busy, driving, paused: false, needs, needsCount: needs.length, glow: needs.length ? 'needs' : busy ? 'working' : '', tab, waiting, term, feedAt: NOW,
    look: { jiggle: 0.4, openDepth: 0.3, view: 'plain', reduceMotion: 'system' }, talkKey: 'Alt', account: 'Main', orbs: [], model: { id: 'fable', short: 'Fable', pending: '', pendingShort: '' },
  };
}
const VIEWS = Object.freeze([
  { file: 'hub-needs.png', shown: 'needs', send: 'needs', state: stateOf({ lines: L.main }) },
  { file: 'hub-plain.png', shown: 'plain', send: 'slash', state: stateOf({ lines: L.main, busy: true, tab: 'plain' }), feed: SAMPLE.FEED_MID },
  { file: 'hub-terminal.png', shown: 'terminal', live: true, state: stateOf({ lines: L.main, tab: 'terminal' }), replay: SAMPLE.REPLAY },
  { file: 'hub-keys.png', shown: 'terminal', forced: true, state: stateOf({ lines: L.main, busy: true, tab: 'plain', waiting: 'picker' }), replay: SAMPLE.REPLAY_KEYS },
  { file: 'hub-small.png', shown: 'plain', size: MIN, state: stateOf({ lines: L.main, busy: true, tab: 'plain' }), feed: SAMPLE.FEED_MID },
  { file: 'hub-wide.png', shown: 'plain', size: WIDE, state: stateOf({ lines: L.main, busy: true, tab: 'plain' }), feed: SAMPLE.FEED_MID },
  { file: 'hub-answer.png', shown: 'needs', open: 'line0', state: stateOf({ space: 'restomo', view: 'everyone', lines: L.answer }) },
  { file: 'hub-workspace.png', shown: 'needs', state: stateOf({ space: 'restomo', view: 'everyone', lines: L.workspace, busy: true }) },
  { file: 'hub-rect.png', shown: 'needs', held: 'hub-rect-drag.png', drag: DRAG, state: stateOf({ space: 'restomo', view: 'everyone', lines: L.workspace }) },
  { file: 'hub-driving.png', shown: 'needs', driving: true, state: stateOf({ lines: L.driving, busy: true, driving: true }) },
  { file: 'hub-voice.png', shown: 'plain', voice: true, state: stateOf({ lines: L.main, tab: 'plain' }), feed: SAMPLE.FEED_MID },
  // Its Claude Code could not start: the terminal says why, and Enter tries again.
  { file: 'hub-refused.png', shown: 'terminal', refused: REFUSED, state: stateOf({ lines: L.main, tab: 'terminal', term: { ...NEVER_RAN, refused: REFUSED } }),
    replay: { data: '', ...NEVER_RAN }, start: { ok: false, error: REFUSED } },
  { file: 'hub-model.png', shown: 'plain', menu: true, state: stateOf({ lines: L.main, tab: 'plain' }), feed: SAMPLE.FEED_MID },
  // The smallest main orb in a workspace: the space, Everyone and Only mine beside the model chip, each on one line.
  { file: 'hub-small-workspace.png', shown: 'needs', size: MIN, state: stateOf({ space: 'restomo', view: 'everyone', lines: L.workspace }) },
]);

// A stand-in for preload.js's window.aidinal that answers the main orb's doors and records each call.
function shellScript(spec) {
  const doors = { 'hub.state': spec.state, 'hub.feed': spec.feed || { v: 1, items: [], earlier: [] }, 'hub.term.replay': spec.replay || SAMPLE.REPLAY, 'hub.term.start': spec.start || { ok: true },
    'hub.say': { ok: true, id: 9, queued: true }, 'hub.models': MODELS.menuFor({ main: true }), 'hub.switchModel': MODELS.SAYS.typed, 'shortcuts.get': { timings: {}, shortcuts: HT.DEFAULT_KEYS.shortcuts, engine: { talkKey: 'LeftAlt', askKey: '' } } };
  const json = JSON.stringify(doors).replace(/</g, '\\u003c');
  // hub.say refuses a ! command as lib/main-session.js does, and takes a slash command at once, as a running Claude Code
  // does (PT decision 5).
  return `(() => { const doors = ${json}; const listeners = {}, calls = [];
    const text = p => String((p || {}).text || '');
    const command = (name, p) => (name !== 'hub.say' ? null : /^\\s*!/.test(text(p)) ? { ok: false, error: ${JSON.stringify(COMMAND_REFUSED)} }
      : /^\\s*\\//.test(text(p)) ? { ok: true, id: 10, queued: false } : null);
    window.__hub = { calls, emit(name, payload) { (listeners[name] || []).forEach(cb => cb(payload)); } };
    window.aidinal = {
      call: (name, payload) => { calls.push([name, payload]); return Promise.resolve(command(name, payload) || (Object.prototype.hasOwnProperty.call(doors, name) ? doors[name] : { ok: true })); },
      on: (name, cb) => { (listeners[name] = listeners[name] || []).push(cb); return () => {}; },
      copy: () => {}, clip: () => Promise.resolve({}),
    };
  })();`;
}

const DRAWN = (spec) => `document.querySelector('#halo').style.opacity !== '' && document.querySelectorAll('#needs .line').length === ${spec.state.needs.length}`
  + ` && (document.querySelector('#tabs [aria-selected="true"]') || {}).dataset.tab === ${JSON.stringify(spec.shown)}`
  + ` && document.querySelector('.xterm-rows') && document.querySelector('.xterm-rows').textContent.trim().length > 0`
  + (spec.feed ? " && document.querySelectorAll('#plain .fd-end').length > 0" : '');

// Runs in the page: the elements that must not be there, the parts wider than their room, the glass's box from the
// page's own layout and where it sits, its edge and its glow as styled, the tabs and panes, and what the page says.
function looked() {
  const box = glass, rect = sel => document.querySelector(sel).getBoundingClientRect(), css = (sel, prop) => getComputedStyle(document.querySelector(sel))[prop];
  const at = rect('#blob'), halo = document.querySelector('#halo'), face = rect('#face');
  const over = [...document.querySelectorAll('.inner, .lines, .line, .btns, .head, .named, .tabs, .plain, .fd, .fd-links, .live')].filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => e.className);
  const inFace = r => (!r.width && !r.height) || (r.left >= face.left - 1 && r.right <= face.right + 1 && r.top >= face.top - 1 && r.bottom <= face.bottom + 1);
  const outside = ['.title', '#mchip', '.where', '#home', '#hide', '#tabs', '.panes', '#box', '#nbox', '#live'].filter(s => !inFace(rect(s)));
  const reply = document.querySelector('.reply input'), list = document.querySelector('#needs'), edge = list.getBoundingClientRect().bottom;
  const boxes = [...list.querySelectorAll('.line')].map(li => li.getBoundingClientRect());
  const panes = Object.fromEntries([...document.querySelectorAll('.pane')].map(p => [p.id, { off: p.classList.contains('off'), visibility: getComputedStyle(p).visibility, display: getComputedStyle(p).display }]));
  const shownBox = ['#nbox', '#box'].find(s => !document.querySelector(s).hidden) || '';
  const tabs = rect('#tabs');
  return {
    whole: boxes.filter(r => r.bottom <= edge + 1).length, cut: boxes.some(r => r.top < edge - 1 && r.bottom > edge + 1), fades: list.classList.contains('fade-bottom'),
    list: !!document.querySelector('#list'), lines: !!document.querySelector('#lines'), canvas: document.querySelectorAll('canvas:not(.fd-drop)').length, over, outside, panes,
    ring: getComputedStyle(document.querySelector('#blob'), '::before').content, edge: { width: css('#face', 'borderTopWidth'), color: css('#face', 'borderTopColor') },
    halo: { opacity: Number(halo.style.opacity), far: Number(halo.style.getPropertyValue('--far') || 0) }, top: [at.left + at.width / 2, at.top], scale: devicePixelRatio,
    window: [innerWidth, innerHeight], glass: [box.w, box.h, box.round], blob: [Math.round(at.width), Math.round(at.height)],
    faceRound: css('#face', 'borderTopLeftRadius'), rim: css('#blob', 'borderTopLeftRadius'), buttonRound: [css('#home', 'borderTopLeftRadius'), css('#hide', 'borderTopLeftRadius')],
    oneRow: Math.abs(rect('.where').top - rect('.title').top) < 12, grips: [...document.querySelectorAll('.grip.on')].map(x => x.dataset.corner),
    tab: (document.querySelector('#tabs [aria-selected="true"]') || {}).dataset.tab, tabsMid: Math.round(tabs.left + tabs.width / 2 - (face.left + face.width / 2)),
    count: document.querySelector('#count').textContent, countZero: document.querySelector('#count').classList.contains('zero'), title: document.querySelector('.title').textContent,
    viewsTall: [...document.querySelectorAll('#views button')].filter(b => b.offsetParent).map(b => [b, getComputedStyle(b)])
      .some(([b, cs]) => b.getBoundingClientRect().height > parseFloat(cs.lineHeight) + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + 4),
    views: !document.querySelector('#views').hidden, buttons: [...document.querySelectorAll('#needs .btn')].map(b => b.textContent), shownBox,
    hint: reply ? reply.placeholder : shownBox ? document.querySelector(shownBox).placeholder : '', reply: !!reply, focused: !!reply && document.activeElement === reply,
    live: !document.querySelector('#live').hidden, liveSay: document.querySelector('#lsay').textContent, see: !document.querySelector('#see').hidden,
    approveAsleep: [...document.querySelectorAll('#needs button[data-b="approve"]')].some(b => b.disabled),
    whole: (() => { const d = document.querySelector('.detail.whole'); return d ? { scrolls: d.scrollHeight > d.clientHeight + 1, text: d.textContent } : null; })(),
    screen: document.querySelector('.xterm-rows').textContent.replace(/\s+/g, ' ').trim().slice(0, 4000), cols: termView.term.cols,
    feed: { plan: (document.querySelector('#plain .fd-plan .fd-num') || {}).textContent || '', links: [...document.querySelectorAll('#plain .fd-link')].map(b => b.textContent),
      earlier: !!document.querySelector('#plain .fd-earlier'), now: !document.querySelector('#plain .fd-now').hidden, doing: document.querySelector('#plain .fd-doing').textContent,
      phone: [...document.querySelectorAll('#plain .fd-who')].map(w => w.textContent) },
  };
}
// The picture's own pixels at the probes (PROBE), from a capture of the page as it is drawn: the bitmap is BGRA at the
// page's scale, answered as [r, g, b].
async function probe(page, seen) {
  const image = await page.win.webContents.capturePage(undefined, { stayHidden: true });
  const { width, height } = image.getSize(), bmp = image.toBitmap(), unit = width / seen.window[0];
  const at = (x, y) => {
    const px = Math.min(width - 1, Math.max(0, Math.round(x * unit))), py = Math.min(height - 1, Math.max(0, Math.round(y * unit))), i = (py * width + px) * 4;
    return [bmp[i + 2], bmp[i + 1], bmp[i]];
  };
  const [x, top] = seen.top;
  return { ...Object.fromEntries(Object.entries(PROBE).map(([name, dy]) => [name, at(x, top + dy)])), bg: at(...BACKGROUND) };
}
async function measure(page) {
  const seen = await page.js('(' + looked.toString() + ')()');
  return { ...seen, pixels: await probe(page, seen) };
}

const ORANGE_EDGE = Object.freeze({ r: 200, gLow: 100, gHigh: 180, b: 90 });
const TINT = 15;                        // the glow lifts red over blue by at least this much more than the background has
const DARK = 40;                        // the face's darkest glass, each channel at most this
const isOrange = ([r, g, b]) => r >= ORANGE_EDGE.r && g >= ORANGE_EDGE.gLow && g <= ORANGE_EDGE.gHigh && b <= ORANGE_EDGE.b;
const orangeOver = ([r, , b], [r0, , b0]) => r > r0 && (r - b) - (r0 - b0) >= TINT;
// A border is drawn in whole device pixels, so 3 px at a scale of 1.8 is 5 of them, 2.78 px.
const edgeIs = (width, scale) => Math.abs(parseFloat(width) - EDGE_PX) < 1 / scale;
// The main orb's look: no water and no rim ring, a 3 px orange edge, orange glow just past it, dark glass inside.
function judgeLook(kit, file, seen) {
  if (seen.canvas) kit.fail(`${file} still draws water (${seen.canvas} canvas).`);
  if (seen.ring !== 'none') kit.fail(`${file} still draws a rim ring round its glass.`);
  if (!edgeIs(seen.edge.width, seen.scale) || seen.edge.color !== EDGE_COLOR) kit.fail(`${file}'s edge is ${seen.edge.width} ${seen.edge.color}, not ${EDGE_PX} px of orange.`);
  const p = seen.pixels;
  if (!isOrange(p.edge)) kit.fail(`${file}'s edge is not orange in the picture (${p.edge.join(',')}).`);
  if (!orangeOver(p.glow, p.bg)) kit.fail(`${file} does not glow orange just past its glass (${p.glow.join(',')} over ${p.bg.join(',')}).`);
  if (Math.max(...p.face) > DARK) kit.fail(`${file}'s face is not dark glass just inside its edge (${p.face.join(',')}).`);
}

// The tab shown, its pane alone in view, the others hidden by visibility (never display:none), and its box.
function judgeTabs(kit, file, spec, seen) {
  if (seen.tab !== spec.shown) kit.fail(`${file} shows the ${seen.tab} tab, not ${spec.shown}.`);
  const want = { needs: 'pNeeds', plain: 'pPlain', terminal: 'pTerm' }[spec.shown];
  for (const [id, p] of Object.entries(seen.panes)) {
    if (p.display === 'none') kit.fail(`${file} hides ${id} with display:none.`);
    if ((id === want) === p.off || (id === want) !== (p.visibility === 'visible')) kit.fail(`${file} shows ${id} wrongly: ${JSON.stringify(p)}.`);
  }
  const box = { needs: '#nbox', plain: '#box', terminal: '' }[spec.shown];
  if (seen.shownBox !== box) kit.fail(`${file} shows the box ${seen.shownBox || 'none'}, not ${box || 'none'}.`);
  if (Math.abs(seen.tabsMid) > 2) kit.fail(`${file}'s tabs are ${seen.tabsMid} px off the middle.`);
  if (seen.count !== String(spec.state.needsCount) || seen.countZero !== (spec.state.needsCount === 0)) kit.fail(`${file}'s Needs you count reads ${seen.count}.`);
  if (box && seen.hint !== HINT && !(seen.reply && spec.open)) kit.fail(`${file} gives the talk hint where held words land as ${JSON.stringify(seen.hint)}.`);
}

function judge(kit, file, spec, seen, errors) {
  if (seen.list || seen.lines) kit.fail(`${file} has the old list of orbs or the lines to them.`);
  judgeLook(kit, file, seen);
  judgeTabs(kit, file, spec, seen);
  if (seen.over.length) kit.fail(`${file} is wider than its room in: ${seen.over.join(', ')}.`);
  if (seen.outside.length) kit.fail(`${file} draws ${seen.outside.join(', ')} outside the face.`);
  if (spec.shown === 'needs' && seen.cut && !seen.fades) kit.fail(`${file} cuts a line at the edge of Needs you with no fade to say there is more.`);
  if (seen.title !== 'Main orb') kit.fail(`${file} is headed ${JSON.stringify(seen.title)}.`);
  const [w, h] = seen.window;
  if (seen.glass[0] !== w - 2 * ROOM || seen.glass[1] !== h - 2 * ROOM || seen.blob[0] !== seen.glass[0] || seen.blob[1] !== seen.glass[1]) {
    kit.fail(`${file} lays its glass out as ${seen.glass.join(' by ')} (drawn ${seen.blob.join(' by ')}) in a ${w} by ${h} window.`);
  }
  if (seen.rim !== `${seen.glass[2]}px` || seen.faceRound !== seen.rim) kit.fail(`${file} is not a rounded rectangle the face fills: glass ${seen.rim}, face ${seen.faceRound}.`);
  if (seen.buttonRound.some(x => x !== '7px')) kit.fail(`${file} draws Home and Hide with corners ${seen.buttonRound.join(' and ')}, not 7 px.`);
  if (!seen.views && spec.state.space !== 'personal') kit.fail(`${file} hides Everyone and Only mine in a workspace.`);
  if (seen.viewsTall) kit.fail(`${file} wraps Everyone or Only mine onto two lines.`);
  if (spec.state.space === 'personal' && !seen.oneRow) kit.fail(`${file} does not hold Home, the name, the space and Hide in one row.`);
  if (errors.length) kit.fail(`${file} logged errors: ${errors.join(' ')}`);
}

// Runs in the page: a press on one grip, a move of dx and dy screen px, and (later) the let-go, as in-page pointer
// events; the shell's part is played by the screen.
function gripPress(corner, dx, dy) {
  const grip = document.querySelector(`.grip[data-corner="${corner}"]`), r = grip.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  const at = (type, mx, my) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 31, pointerType: 'mouse', isPrimary: true, button: 0,
    buttons: type === 'pointerup' ? 0 : 1, clientX: x + mx, clientY: y + my, screenX: 1000 + x + mx, screenY: 500 + y + my });
  grip.dispatchEvent(at('pointerdown', 0, 0));
  window.__letGo = () => grip.dispatchEvent(at('pointerup', dx, dy));
  grip.dispatchEvent(at('pointermove', dx, dy));
  return true;
}
const resizeCalls = "window.__hub.calls.filter(c => /^hub\\.resize\\./.test(c[0]))";

// The drag, as the app makes it: the grip pressed and moved in the page, the page's drag message, and the window set to
// the bounds lib/resize.js gives for it (as hub.js does), then the picture while it is held and after the let-go.
async function dragCorner(kit, page, spec) {
  const d = spec.drag;
  await page.js(`(${gripPress.toString()})(${JSON.stringify(d.corner)}, ${d.dx}, ${d.dy})`);
  await page.until(`${resizeCalls}.some(c => c[0] === 'hub.resize.drag')`);
  const drag = ((await page.js(resizeCalls)).find(c => c[0] === 'hub.resize.drag') || [])[1] || {};
  const b = resize.fromCorner({ start: { x: 0, y: 0, width: SIDE, height: SIDE }, corner: d.corner, dx: drag.dx, dy: drag.dy, min: MIN, max: { w: 4000, h: 4000 }, keepSquare: drag.square === true });
  page.win.setContentSize(b.width, b.height);
  await page.until(`innerWidth === ${b.width} && innerHeight === ${b.height} && glass.w === ${b.width - 2 * ROOM}`);
  await page.wait(SETTLE_MS);
  const held = await measure(page);
  await page.shot(spec.held);
  await page.js('window.__letGo(); true');
  await page.until(`${resizeCalls}.some(c => c[0] === 'hub.resize.end')`);
  const calls = await page.js(resizeCalls);
  const want = JSON.stringify([['hub.resize.start', { corner: d.corner }], ['hub.resize.drag', { dx: d.dx, dy: d.dy, square: false }], ['hub.resize.end', null]]);
  if (JSON.stringify(calls.map(c => [c[0], c[1] === undefined ? null : c[1]])) !== want) kit.fail(`The grip's drag sent ${JSON.stringify(calls)}, not ${want}.`);
  if (JSON.stringify(held.grips) !== JSON.stringify([d.corner])) kit.fail(`The dragged grip's corner mark is ${JSON.stringify(held.grips)} while held.`);
  return { bounds: b, held: { file: spec.held, glass: held.glass, oneRow: held.oneRow, grips: held.grips }, calls };
}

// Runs in the page: words typed in the shown box and Enter pressed on it, as a person does.
function typeAndEnter(sel, words) {
  const box = document.querySelector(sel);
  box.focus(); box.value = words;
  box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
  return true;
}
const sayCalls = "window.__hub.calls.filter(c => c[0] === 'hub.say' || c[0] === 'hub.tab')";
const typedCalls = "window.__hub.calls.filter(c => c[0] === 'hub.term.write').map(c => c[1].data).join('')";
const resizesSent = "window.__hub.calls.filter(c => c[0] === 'hub.term.resize').map(c => c[1])";
// After the picture: a message from the shown box. From Needs you it goes in (held until Claude Code has started, as the
// stand-in answers) and Plain shows; from Plain a slash command goes in at once as a message, with Enter, as if typed in
// Terminal, and Terminal shows, where its picker or panel answers (hub-slash.png); the page types nothing into Claude
// Code itself. Each pick of a tab is kept (hub.tab).
async function sendFrom(kit, page, spec) {
  const slash = spec.send !== 'needs';
  const [sel, words, tab] = slash ? ['#box', '/compact', 'terminal'] : ['#nbox', 'Check the estimates.', 'plain'];
  const sizes = await page.js(resizesSent);
  await page.js(`(${typeAndEnter.toString()})(${JSON.stringify(sel)}, ${JSON.stringify(words)})`);
  await page.until(`(document.querySelector('#tabs [aria-selected="true"]') || {}).dataset.tab === ${JSON.stringify(tab)}`);
  await page.wait(SETTLE_MS);                // the terminal's own fit runs 100 ms after its pane changes size
  const sent = await page.js(sayCalls), say = await page.js("document.querySelector('#say').textContent"), typed = await page.js(typedCalls);
  const resized = (await page.js(resizesSent)).slice(sizes.length);
  if (resized.length) kit.fail(`${spec.file}: switching to ${tab} resized the terminal ${JSON.stringify(resized)}; it keeps one size on every tab.`);
  const want = JSON.stringify([['hub.say', { text: words }], ['hub.tab', { tab }]]);
  if (JSON.stringify(sent) !== want) kit.fail(`${spec.file}: Enter in ${sel} sent ${JSON.stringify(sent)}, not ${want}.`);
  if (typed !== '') kit.fail(`${spec.file}: Enter in ${sel} typed ${JSON.stringify(typed)} into Claude Code itself; the main orb types it, with Enter.`);
  const said = slash ? '' : HT.WORDS.notYet;
  if (say !== said) kit.fail(`${spec.file}: after Enter in ${sel} the page says ${JSON.stringify(say)}, not ${JSON.stringify(said)}.`);
  return slash ? { sent, say, typed, resized, slash: await slashShot(kit, page) } : { sent, say, typed, resized };
}

// Terminal after /compact ran: what Claude Code draws (the command at its prompt and its answer), with the keys there.
async function slashShot(kit, page) {
  await page.js(`window.__hub.emit('hub.term', { d: ${JSON.stringify(SLASH_PIECE)} }); true`);
  await page.until("document.querySelector('.xterm-rows').textContent.includes('Compacted the conversation')");
  const shot = await page.shot('hub-slash.png');
  const shown = await page.js("[(document.querySelector('#tabs [aria-selected=\"true\"]') || {}).dataset.tab, document.activeElement && document.activeElement.closest('#pTerm') ? 'terminal' : 'elsewhere']");
  if (JSON.stringify(shown) !== '["terminal","terminal"]') kit.fail(`hub-slash.png: after /compact the page shows ${JSON.stringify(shown)}, not Terminal with the keys there.`);
  return { file: path.basename(shot.file), shown };
}

async function shoot(kit, spec) {
  const size = spec.size || { w: SIDE, h: SIDE };
  const page = await kit.open({ path: '/hub?test', width: size.w, height: size.h, transparent: true, inject: [shellScript(spec)] });
  await page.until(DRAWN(spec));
  if (spec.open) {
    await page.js(`(() => { const li = [...document.querySelectorAll('.line')].find(x => x.dataset.id === ${JSON.stringify(spec.open)}); li.querySelector('button[data-b="answer"]').click(); return true; })()`);
    await page.until("!!document.querySelector('.reply input')");
  }
  if (spec.live) {
    await page.js(`window.__hub.emit('hub.term', { d: ${JSON.stringify(SAMPLE.LIVE_PIECE)} }); true`);
    await page.until("document.querySelector('.xterm-rows').textContent.includes('Have Fable 3 finish')");
  }
  const dragged = spec.drag ? await dragCorner(kit, page, spec) : null;
  await page.wait(SETTLE_MS);
  if (spec.menu) { await page.js("document.querySelector('#mchip').click(); true"); await page.until("!!document.querySelector('#mwrap .mmenu')"); await page.wait(SETTLE_MS); }
  if (spec.driving) {
    await page.until("[...document.querySelectorAll('#needs button[data-b=\"approve\"]')].every(b => !b.disabled)");
    await page.wait(SETTLE_MS);              // a frame drawn after Approve woke
  }
  if (spec.voice) {
    // Someone talks into it: the voice meter's loud steps, as lib/voice-meter.js hands them to the page.
    await page.js(`hear(true); for (let i = 0; i < ${VOICE_STEPS}; i += 1) sound({ push: { power: ${OPEN.VOICE.power} }, scale: 1 }); true`);
    await page.wait(SETTLE_MS);
  }
  const seen = await measure(page);
  const shot = await page.shot(spec.file);
  const chip = MODELS.chipProblems(await page.js(MODELS.READ), { text: 'Fable', open: Boolean(spec.menu), main: true });
  if (chip.length) kit.fail(`${spec.file}: ${chip.join('; ')}.`);
  const calls = await page.js('window.__hub.calls.map(c => c[0])');
  const sent = spec.send ? await sendFrom(kit, page, spec) : null;
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  page.close();
  judge(kit, spec.file, spec, seen, errors);
  judgeView(kit, spec, seen, calls, dragged);
  return { file: path.basename(shot.file), width: shot.width, height: shot.height, ...seen, calls, ...(sent ? { sent } : {}), ...(dragged ? { dragged } : {}) };
}

// What each view must show beyond the shared checks.
function judgeView(kit, spec, seen, calls, dragged) {
  const f = spec.file;
  if (!spec.drag && !spec.size && (seen.window[0] !== seen.window[1] || seen.glass[0] !== seen.glass[1])) kit.fail(`${f} is not square by default: ${seen.glass.join(' by ')}.`);
  if (dragged && (seen.glass[0] === seen.glass[1] || !seen.oneRow)) kit.fail(`${f} after a corner drag is ${seen.glass.join(' by ')}, its head ${seen.oneRow ? 'in one row' : 'in two rows'}.`);
  if (spec.size && (seen.glass[0] !== spec.size.w - 2 * ROOM || seen.glass[1] !== spec.size.h - 2 * ROOM)) kit.fail(`${f}'s glass is ${seen.glass.join(' by ')}.`);
  if (spec.open && !(seen.reply && seen.focused)) kit.fail(`${f} did not open the question in place with its box focused.`);
  if (seen.live !== Boolean(spec.driving)) kit.fail(`${f} ${seen.live ? 'shows' : 'does not show'} the Live bar with Stop.`);
  // See it opens Needs you, so it hides while Needs you shows already.
  if (spec.driving && !(seen.see === (spec.shown !== 'needs') && seen.liveSay === 'The main orb needs your Approve before it goes on.')) kit.fail(`${f}'s Live bar says ${JSON.stringify(seen.liveSay)} with See it ${seen.see}.`);
  if (spec.driving && !(seen.whole && seen.whole.text.includes('We will not start the rebuild until you sign the change order.'))) kit.fail(`${f} does not show computer use's whole message.`);
  if (spec.driving && seen.approveAsleep) kit.fail(`${f}: Approve is still asleep after its moment.`);
  if (spec.refused) return judgeRefused(kit, f, seen, calls);
  if (!/Fable 2 sent Pat the drying report/.test(seen.screen)) kit.fail(`${f}: the terminal did not draw the replay.`);
  if (spec.live && !seen.screen.includes('Have Fable 3 finish the estimate summary')) kit.fail(`${f}: the terminal did not draw the live piece.`);
  if (spec.forced && !/Which account should the new Sonnet orb use/.test(seen.screen)) kit.fail(`${f}: the picker is not in the terminal.`);
  if (spec.forced && calls.includes('hub.tab')) kit.fail(`${f} kept a tab it showed by itself.`);
  if (!calls.includes('hub.term.resize') || calls.includes('hub.term.start')) kit.fail(`${f}: a running terminal should get its size and no start (${calls.join(', ')}).`);
  if (spec.feed && spec.shown === 'plain') judgePlain(kit, f, seen, spec.state.busy);
}
// A terminal that never ran asks for a start once; refused, it says why in the terminal itself, and that Enter tries again.
function judgeRefused(kit, f, seen, calls) {
  if (calls.filter(c => c === 'hub.term.start').length !== 1) kit.fail(`${f}: the page should ask for one start (${calls.join(', ')}).`);
  if (!seen.screen.includes(`${REFUSED} Press Enter to try again.`)) kit.fail(`${f}: the terminal does not say why it did not start: ${JSON.stringify(seen.screen)}.`);
}
function judgePlain(kit, f, seen, busy) {
  const p = seen.feed;
  if (!busy && p.now) kit.fail(`${f}: the drop at the foot shows while the main orb is not working.`);
  if (!busy) return;
  if (p.plan !== '4 of 7') kit.fail(`${f}: the plan reads ${JSON.stringify(p.plan)}, not 4 of 7.`);
  if (JSON.stringify(p.links) !== JSON.stringify(['Open drying', 'Open drying-report.html'])) kit.fail(`${f}: the answer's links are ${JSON.stringify(p.links)}.`);
  if (!p.earlier) kit.fail(`${f}: Earlier is not at the top of Plain.`);
  if (!p.now || p.doing !== 'Telling Fable 3') kit.fail(`${f}: the drop at the foot is ${p.now ? 'on' : 'off'} beside ${JSON.stringify(p.doing)}.`);
  if (JSON.stringify(p.phone) !== '["From your phone"]') kit.fail(`${f}: the phone's message is not marked (${JSON.stringify(p.phone)}).`);
}

// ---------- the picker ----------

// The models as /api/models gives them (parts/75-models.js): each with what it is good at, and what it can do now.
function pickerModels(kit) {
  const state = kit.state({ ollama: { up: true, live: {}, disk: { 'gemma4:e4b-it-qat': 6 } } });
  const models = state.models.map(m => {
    const local = m.kind === 'local', there = m.tag === 'gemma4:e4b-it-qat';
    const entry = CFG.models.find(x => x.id === m.id) || m;
    return { ...m, goodAt: modelPick.pickList([entry], [entry.id])[0].goodAt, connected: !local || there, download: local && !there,
      why: local && !there ? `${m.name} is not on this computer yet. It is a ${m.size} GB download.` : '' };
  });
  return { state, models };
}

// Runs in the picker: a press and a let-go on one model's drop, as a click is, through in-page pointer events.
function clickModel(id) {
  const b = document.querySelector(`.orb[data-model="${id}"]`), r = b.getBoundingClientRect();
  const fire = type => b.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 21, pointerType: 'mouse', isPrimary: true,
    button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  fire('pointerdown'); fire('pointerup');
  return true;
}

async function picker(kit) {
  const { state, models } = pickerModels(kit), pulls = [];
  kit.route('GET /api/state', () => state);
  kit.route('GET /api/models', () => ({ models, ollama: { up: true } }));
  kit.route('POST /api/models/pull', (url) => { pulls.push(url.pathname); return { ok: true }; });
  kit.route('POST /api/pull', (url) => { pulls.push(url.pathname); return { ok: true }; });
  const page = await kit.open({ path: '/?pick', width: PICKER.width, height: PICKER.height, inject: [kit.shell({})] });
  await page.until("document.querySelectorAll('.orb canvas').length > 0 && [...document.querySelectorAll('.orb')].some(o => o.dataset.connected)");
  await page.wait(SETTLE_MS);
  const marked = await page.js("[...document.querySelectorAll('.orb')].filter(o => o.dataset.connected).map(o => o.dataset.model)");
  // Each drop says what its model is good at, in two lines at most, and no label runs into the next one.
  const labels = await page.js(`[...document.querySelectorAll('.orb')].map(o => { const g = o.querySelector('.good'), r = o.querySelector(':scope > span').getBoundingClientRect();
    return { id: o.dataset.model, good: g.textContent, over: g.scrollHeight > g.clientHeight + 1, box: [r.left, r.top, r.right, r.bottom] }; })`);
  await page.js('(' + clickModel.toString() + ')("coder")');
  await page.until("!document.querySelector('#ask').hidden");
  await page.wait(200);
  const asked = await page.js("({ say: document.querySelector('#askSay').textContent, yes: document.querySelector('#askYes').textContent, picks: window.__render.calls.filter(c => c[0] === 'pick') })");
  const shot = await page.shot('picker.png');
  const before = pulls.length;
  await page.js('(' + clickModel.toString() + ')("opus")');
  await page.until("window.__render.calls.some(c => c[0] === 'pick')");
  const picked = await page.js("window.__render.calls.filter(c => c[0] === 'pick').map(c => c[1])");
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  page.close();
  const want = models.filter(m => m.connected).map(m => m.id);
  if (JSON.stringify(marked) !== JSON.stringify(want)) kit.fail(`The picker marks ${marked.join(', ')} as connected, not ${want.join(', ')}.`);
  const bare = labels.filter(l => !l.good.trim() || l.over).map(l => l.id);
  if (bare.length) kit.fail(`The picker does not show what ${bare.join(', ')} ${bare.length === 1 ? 'is' : 'are'} good at in two lines.`);
  const meet = (a, b) => a.box[0] < b.box[2] && b.box[0] < a.box[2] && a.box[1] < b.box[3] && b.box[1] < a.box[3];
  const touching = labels.flatMap((a, i) => labels.slice(i + 1).filter(b => meet(a, b)).map(b => `${a.id} and ${b.id}`));
  if (touching.length) kit.fail(`The picker's labels run into each other: ${touching.join(', ')}.`);
  if (!/^Download Qwen 3 Coder Next\? It is a 51 GB download/.test(asked.say) || asked.yes !== 'Download' || asked.picks.length) kit.fail(`The picker did not ask first: ${JSON.stringify(asked)}.`);
  if (before) kit.fail('The picker asked for a download before Yes.');
  if (JSON.stringify(picked) !== '["opus"]') kit.fail(`A click on a connected model did not pick it: ${JSON.stringify(picked)}.`);
  if (errors.length) kit.fail(`The picker logged errors: ${errors.join(' ')}`);
  return { file: path.basename(shot.file), connected: marked, asked: asked.say, pullsBeforeYes: before, picked, goodAt: labels.map(l => `${l.id}: ${l.good}`) };
}

// A voice spreads the glow: the wider glow shows, and the picture is more orange further out than at rest.
function judgeVoice(kit, views) {
  const rest = views.find(v => v.file === 'hub-needs.png'), loud = views.find(v => v.file === 'hub-voice.png');
  if (!rest || !loud) return;
  if (!(loud.halo.far > 0.9) || rest.halo.far !== 0) kit.fail(`The voice does not spread the glow: --far ${rest.halo.far} at rest and ${loud.halo.far} while talking.`);
  if (!(loud.pixels.far[0] >= rest.pixels.far[0] + TINT)) kit.fail(`The voice does not show further out: ${rest.pixels.far.join(',')} at rest, ${loud.pixels.far.join(',')} while talking.`);
}

module.exports = async function hubScreen(kit) {
  const only = kit.args.length ? new Set(kit.args) : null;
  const views = [];
  for (const spec of VIEWS) if (!only || only.has(spec.file)) views.push(await shoot(kit, spec));
  judgeVoice(kit, views);
  const pick = only && !only.has('picker.png') ? null : await picker(kit);
  kit.write('hub.json', { views, picker: pick });
  return { views: views.map(v => ({ file: v.file, window: v.window, glass: v.glass, tab: v.tab, cols: v.cols, over: v.over, outside: v.outside, oneRow: v.oneRow,
    count: v.count, feed: v.feed, live: v.live, liveSay: v.liveSay, edge: v.edge, halo: v.halo, pixels: v.pixels, cut: v.cut, fades: v.fades, ...(v.sent ? { sent: v.sent } : {}),
    ...(v.dragged ? { dragged: v.dragged.held } : {}) })), picker: pick };
};
