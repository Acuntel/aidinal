'use strict';
// The main orb and the picker, rendered hidden (see tools/render/harness.js):
//   hub.png            the main orb in the personal space: Needs you with three lines and the chat (the Main board),
//                      each line's dot its orb's own colour (three Fable orbs, one named by its number)
//   hub-answer.png     a question opened in place with its box, and a teammate's suggestion (the NeedsYou board)
//   hub-workspace.png  a workspace with Everyone or Only mine, a teammate's line and a message waiting (the Workspace board)
//   hub-rect-drag.png  the main orb while its south east grip is dragged: a rectangle, the grip's corner lit
//   hub-rect.png       the same rectangle once the grip is let go: the head in one row, the lists and chat filling it
//   hub-driving.png    the main orb driving the screen: the bar with Stop under the head, and computer use's Approve with
//                      the whole message in a box that scrolls, its Approve awake after its moment
//   hub-voice.png      the main orb while someone talks into it: its orange glow spread wider by the voice
//   picker.png         the picker after a click on a local model that is not on this computer: it asks first
// The main orb is open, so it is a square by default and a rectangle once a corner is dragged (SQ, 2026-12-11). The
// rectangle is made the way the app makes it: in-page pointer events drag the grip, the page sends the hub.resize
// doors, and the window takes the bounds lib/resize.js gives, as hub.js sets them.
// Its look (Sam, 2026-12-12): an open sub orb's dark glass with no water band and no rim ring, its edge and glow orange,
// the edge 3 px (twice a sub orb's) and the glow a little stronger. Each view checks the picture itself: the edge's
// pixels orange, the glow's orange past the glass, the face dark inside it.
// The main orb's page gets its state through a stand-in window.aidinal that answers the hub doors with lines made by
// lib/needs.js and shown by lib/hub-chat.js, so the page draws what the shell would give it. Nothing is started,
// downloaded or shown on screen. The lines the boards draw from the main orb to other orbs are left out on purpose:
// the main orb holds only Needs you and the chat (spec, "The main orb").
const path = require('path');
const needsLib = require('../../../lib/needs');
const hubChat = require('../../../lib/hub-chat');
const modelPick = require('../../../lib/model-pick');
const resize = require('../../../lib/resize');
const CFG = require('../../../models.json');

const SIDE = 580;                       // hub.js makes the main orb's window this size by default (WINDOW.side)
const ROOM = 34;                        // and the glass this far inside it (WINDOW.room)
const MIN = Object.freeze({ w: resize.LIMITS.hub.min.w + 2 * ROOM, h: resize.LIMITS.hub.min.h + 2 * ROOM });
const DRAG = Object.freeze({ corner: 'se', dx: 180, dy: -60 });   // the corner drag the rectangle comes from
const PICKER = Object.freeze({ width: 1180, height: 720 });
const SETTLE_MS = 700;
const NOW = Date.UTC(2026, 11, 9, 15, 0, 0);
// Each orb's own glass colour (lib/orb-identity.js), which its Needs you line's dot shows: three Fable orbs, three colours.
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

// Computer use's Approve for the main orb, as its shared ask holds it whole (lib/computer-rules.js sharedAsk): a long
// message the line itself shows cut.
const ASK_ID = '0123456789abcdef';
const SEND_BODY = 'Hi Pat, the drying is done and every room reads dry. The moisture readings are all in range now, and the equipment '
  + 'comes out tomorrow morning. The kitchen subfloor took two extra days, so the dehumidifier stayed on there until today. I attached '
  + 'the final readings and the drying log for your file. We will not start the rebuild until you sign the change order.';
const BOXES = Object.freeze({ [ASK_ID]: `It wants to press "Send" in Outlook.\nTo: pat@example.com\nSubject: Drying is done\nMessage: ${SEND_BODY}\nButton: Send\nWindow: Drying is done - Message` });

// A line as the Needs you list keeps it, then as the main orb's page shows it.
function lineOf(fields, i, me = 'sam') {
  const r = needsLib.validateLine({ id: `line${i}`, at: NOW - i * 60000, ...fields });
  if (!r.ok) throw new Error(`The made-up line ${i} was refused: ${r.why}`);
  return hubChat.lineView(r.line, { colorOf: orb => COLORS[String(orb)] || '', me, boxOf: id => BOXES[id] || '' });
}

const MAIN_LINES = [
  { kind: 'question', orb: 'sampc-fable-1', orbName: 'Price book: import', text: 'Price book: import has a question for you.', detail: 'Which of the two price columns is the list price?' },
  { kind: 'finished', orb: 'sampc-fable-2', orbName: 'Fable 2', text: 'Fable 2 is done.', detail: 'The mock is ready.', data: { mock: 'mock.html' } },
  { kind: 'finished', orb: 'sampc-fable-3', orbName: 'Owner report: email draft', text: 'Owner report: email draft is done.', detail: 'The draft is ready to read.', buttons: ['open-orb'] },
];
const ANSWER_LINES = [
  MAIN_LINES[0], MAIN_LINES[1],
  { kind: 'suggestion', orb: 'sampc-sonnet-2', orbName: 'Estimates: summary', from: 'Brady', fromColor: '#e3a6ff', text: 'Brady suggests a change to Estimates: summary.', detail: 'Put overhead and profit above tax.', buttons: ['yes', 'no', 'reword'] },
  { kind: 'overlap', orb: 'sampc-opus-2', orbName: 'Room scan: walls', from: 'Brady', fromColor: '#e3a6ff', text: 'Brady is already on the room scan.', detail: 'Brady is halfway through this, on step 2 of 6: wall fitting.', buttons: ['see-orb'] },
  { kind: 'failed', orb: 'sampc-fable-3', orbName: 'Owner report: email draft', text: 'The tests are red, and 3 failed.', buttons: ['open-orb'] },
];
const WORKSPACE_LINES = [MAIN_LINES[0], ANSWER_LINES[2], MAIN_LINES[1]];
const DRIVING_LINES = [
  { kind: 'approval', orb: '', orbName: 'Main orb', text: 'It wants to press "Send" in Outlook, which may send something to a person.',
    detail: 'To: pat@example.com\nNothing happens until you press Approve.', buttons: ['approve', 'deny'], data: { computer: { ask: ASK_ID } }, dedupe: `approval|computer|${ASK_ID}` },
  MAIN_LINES[0],
];

function stateOf({ space, view, lines, chat, busy = false, driving = false, me = 'sam' }) {
  const needs = lines.map((l, i) => lineOf(l, i, me));
  return {
    v: 1, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, space, view, spaces: [{ id: 'personal', label: 'Personal' }, { id: 'restomo', label: 'Restomo' }],
    busy, driving, paused: false, queued: chat.filter(m => m.queued).length, needs, needsCount: needs.length, chat, glow: needs.length ? 'needs' : busy ? 'working' : '',
    look: { jiggle: 0.4, openDepth: 0.3, view: 'plain', reduceMotion: 'system' }, talkKey: 'Alt', account: 'Main', orbs: [],
  };
}
const msg = (id, who, text, more = {}) => ({ id, who, text, at: NOW - (20 - id) * 60000, queued: false, links: [], ...more });
const VIEWS = Object.freeze([
  { file: 'hub.png', state: stateOf({ space: 'personal', view: 'mine', lines: MAIN_LINES,
    chat: [msg(1, 'person', 'What is left on the estimates tab?'), msg(2, 'main', 'Three steps: quantities, notes, then the summary.')] }) },
  { file: 'hub-answer.png', open: 'line0', state: stateOf({ space: 'restomo', view: 'everyone', lines: ANSWER_LINES, chat: [] }) },
  { file: 'hub-workspace.png', state: stateOf({ space: 'restomo', view: 'everyone', lines: WORKSPACE_LINES, busy: true,
    chat: [msg(1, 'person', 'Is Brady on the room scan?'), msg(2, 'main', 'Yes. He is on step 2 of 6, changing how walls snap to corners.'), msg(3, 'phone', 'Then start the summary.', { queued: true })] }) },
  { file: 'hub-rect.png', held: 'hub-rect-drag.png', drag: DRAG, state: stateOf({ space: 'restomo', view: 'everyone', lines: WORKSPACE_LINES,
    chat: [msg(1, 'person', 'What is left on the estimates tab?'), msg(2, 'main', 'Three steps: quantities, notes, then the summary.')] }) },
  { file: 'hub-driving.png', driving: true, state: stateOf({ space: 'personal', view: 'mine', lines: DRIVING_LINES, busy: true, driving: true,
    chat: [msg(1, 'phone', 'Send Pat the drying report from Outlook.')] }) },
  { file: 'hub-voice.png', voice: true, state: stateOf({ space: 'personal', view: 'mine', lines: MAIN_LINES,
    chat: [msg(1, 'person', 'What is left on the estimates tab?'), msg(2, 'main', 'Three steps: quantities, notes, then the summary.')] }) },
]);

// A stand-in for preload.js's window.aidinal that answers the main orb's doors and records each call.
function shellScript(state) {
  const json = JSON.stringify(state).replace(/</g, '\\u003c');
  return `(() => { const state = ${json}; const listeners = {}, calls = [];
    window.__hub = { calls, emit(name, payload) { (listeners[name] || []).forEach(cb => cb(payload)); } };
    window.aidinal = {
      call: (name, payload) => { calls.push([name, payload]); return Promise.resolve(name === 'hub.state' ? state : { ok: true }); },
      on: (name, cb) => { (listeners[name] = listeners[name] || []).push(cb); return () => {}; },
    };
  })();`;
}

const DRAWN = n => `document.querySelectorAll('#needs .line').length === ${n} && document.querySelector('#halo').style.opacity !== ''`;

// Runs in the page: the elements that must not be there, the parts wider than their room, the glass's box from the
// page's own layout and where it sits, its edge and its glow as styled, the corners of the face and of Home and Hide,
// the head's rows, and what the page says.
function looked() {
  const box = glass, rect = sel => document.querySelector(sel).getBoundingClientRect(), css = (sel, prop) => getComputedStyle(document.querySelector(sel))[prop];
  const at = rect('#blob'), halo = document.querySelector('#halo');
  const over = [...document.querySelectorAll('.inner, .lines, .talk, .line, .btns, .head')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className);
  const face = rect('#face'), inFace = r => (!r.width && !r.height) || (r.left >= face.left - 1 && r.right <= face.right + 1 && r.top >= face.top - 1 && r.bottom <= face.bottom + 1);
  const outside = ['.title', '.where', '#home', '#hide', '#box', '#needs', '#talk'].filter(s => !inFace(rect(s)));
  const reply = document.querySelector('.reply input');
  const list = document.querySelector('#needs'), edge = list.getBoundingClientRect().bottom;
  const boxes = [...list.querySelectorAll('.line')].map(li => li.getBoundingClientRect());
  return {
    whole: boxes.filter(r => r.bottom <= edge + 1).length, cut: boxes.some(r => r.top < edge - 1 && r.bottom > edge + 1), fades: list.classList.contains('fade-bottom'),
    rows: [...list.querySelectorAll('.btns')].map(b => Math.round(b.getBoundingClientRect().height / 20)).filter(n => n > 1).length,
    list: !!document.querySelector('#list'), lines: !!document.querySelector('#lines'), canvas: document.querySelectorAll('canvas').length, over,
    ring: getComputedStyle(document.querySelector('#blob'), '::before').content, edge: { width: css('#face', 'borderTopWidth'), color: css('#face', 'borderTopColor') },
    halo: { opacity: Number(halo.style.opacity), far: Number(halo.style.getPropertyValue('--far') || 0) },
    top: [at.left + at.width / 2, at.top], scale: devicePixelRatio,
    window: [innerWidth, innerHeight], glass: [box.w, box.h, box.round], blob: [Math.round(at.width), Math.round(at.height)],
    faceRound: css('#face', 'borderTopLeftRadius'), rim: css('#blob', 'borderTopLeftRadius'), buttonRound: [css('#home', 'borderTopLeftRadius'), css('#hide', 'borderTopLeftRadius')],
    oneRow: Math.abs(rect('.where').top - rect('.title').top) < 12, outside, grips: [...document.querySelectorAll('.grip.on')].map(x => x.dataset.corner),
    count: document.querySelector('#count').textContent, title: document.querySelector('.title').textContent, views: !document.querySelector('#views').hidden,
    buttons: [...document.querySelectorAll('#needs .btn')].map(b => b.textContent), box: document.querySelector('#box').placeholder, reply: !!reply, focused: !!reply && document.activeElement === reply,
    replyHint: reply ? reply.placeholder : '',
    live: !document.querySelector('#live').hidden, approveAsleep: [...document.querySelectorAll('#needs button[data-b="approve"]')].some(b => b.disabled),
    whole: (() => { const d = document.querySelector('.detail.whole'); return d ? { scrolls: d.scrollHeight > d.clientHeight + 1, text: d.textContent } : null; })(),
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

function judge(kit, file, seen, errors) {
  if (seen.list || seen.lines) kit.fail(`${file} has the old list of orbs or the lines to them.`);
  judgeLook(kit, file, seen);
  if (seen.over.length) kit.fail(`${file} is wider than its room in: ${seen.over.join(', ')}.`);
  if (seen.outside.length) kit.fail(`${file} draws ${seen.outside.join(', ')} outside the face.`);
  if (seen.cut && !seen.fades) kit.fail(`${file} cuts a line at the edge of Needs you with no fade to say there is more.`);
  if (seen.title !== 'Main orb') kit.fail(`${file} is headed ${JSON.stringify(seen.title)}.`);
  const [w, h] = seen.window;
  if (seen.glass[0] !== w - 2 * ROOM || seen.glass[1] !== h - 2 * ROOM || seen.blob[0] !== seen.glass[0] || seen.blob[1] !== seen.glass[1]) {
    kit.fail(`${file} lays its glass out as ${seen.glass.join(' by ')} (drawn ${seen.blob.join(' by ')}) in a ${w} by ${h} window.`);
  }
  if (seen.rim !== `${seen.glass[2]}px` || seen.faceRound !== seen.rim) kit.fail(`${file} is not a rounded rectangle the face fills: glass ${seen.rim}, face ${seen.faceRound}.`);
  if (seen.buttonRound.some(x => x !== '7px')) kit.fail(`${file} draws Home and Hide with corners ${seen.buttonRound.join(' and ')}, not 7 px.`);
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
  const sent = await page.js(resizeCalls);
  const drag = (sent.find(c => c[0] === 'hub.resize.drag') || [])[1] || {};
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

async function shoot(kit, spec) {
  const page = await kit.open({ path: '/hub?test', width: SIDE, height: SIDE, transparent: true, inject: [shellScript(spec.state)] });
  await page.until(DRAWN(spec.state.needs.length));
  if (spec.open) {
    await page.js(`(() => { const li = [...document.querySelectorAll('.line')].find(x => x.dataset.id === ${JSON.stringify(spec.open)}); li.querySelector('button[data-b="answer"]').click(); return true; })()`);
    await page.until("!!document.querySelector('.reply input')");
  }
  const dragged = spec.drag ? await dragCorner(kit, page, spec) : null;
  await page.wait(SETTLE_MS);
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
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  page.close();
  judge(kit, spec.file, seen, errors);
  if (spec.open && !(seen.reply && seen.focused)) kit.fail(`${spec.file} did not open the question in place with its box focused.`);
  if (!spec.drag && (seen.window[0] !== seen.window[1] || seen.glass[0] !== seen.glass[1])) kit.fail(`${spec.file} is not square by default: ${seen.glass.join(' by ')}.`);
  if (dragged && (seen.glass[0] === seen.glass[1] || !seen.oneRow)) kit.fail(`${spec.file} after a corner drag is ${seen.glass.join(' by ')}, its head ${seen.oneRow ? 'in one row' : 'in two rows'}.`);
  // The talk hint shows once, in the box the held words land in: the open answer's, or else the message box.
  const HINT = 'Hold anywhere or hold Alt to talk', where = seen.reply ? seen.replyHint : seen.box;
  if (where !== HINT) kit.fail(`${spec.file} gives the talk hint where held words land as ${JSON.stringify(where)}.`);
  if (seen.reply && seen.box === HINT) kit.fail(`${spec.file} shows the talk hint twice while an answer is open.`);
  if (seen.live !== Boolean(spec.driving)) kit.fail(`${spec.file} ${seen.live ? 'shows' : 'does not show'} the driving bar with Stop.`);
  if (spec.driving && !(seen.whole && seen.whole.text.includes('We will not start the rebuild until you sign the change order.'))) {
    kit.fail(`${spec.file} does not show computer use's whole message in its Approve line.`);
  }
  if (spec.driving && seen.approveAsleep) kit.fail(`${spec.file}: Approve is still asleep after its moment.`);
  return { file: path.basename(shot.file), width: shot.width, height: shot.height, ...seen, ...(dragged ? { dragged } : {}) };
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
  kit.route('POST /api/models/pull', (url, req) => { pulls.push(url.pathname); return { ok: true }; });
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
  const rest = views.find(v => v.file === 'hub.png'), loud = views.find(v => v.file === 'hub-voice.png');
  if (!rest || !loud) return;
  if (!(loud.halo.far > 0.9) || rest.halo.far !== 0) kit.fail(`The voice does not spread the glow: --far ${rest.halo.far} at rest and ${loud.halo.far} while talking.`);
  if (!(loud.pixels.far[0] >= rest.pixels.far[0] + TINT)) kit.fail(`The voice does not show further out: ${rest.pixels.far.join(',')} at rest, ${loud.pixels.far.join(',')} while talking.`);
}

module.exports = async function hubScreen(kit) {
  const views = [];
  for (const spec of VIEWS) views.push(await shoot(kit, spec));
  judgeVoice(kit, views);
  const pick = await picker(kit);
  kit.write('hub.json', { views, picker: pick });
  return { views: views.map(v => ({ file: v.file, window: v.window, glass: v.glass, faceRound: v.faceRound, oneRow: v.oneRow, buttons: v.buttons, over: v.over,
    edge: v.edge, halo: v.halo, pixels: v.pixels, whole: v.whole, cut: v.cut, fades: v.fades, rows: v.rows, ...(v.dragged ? { dragged: v.dragged.held, calls: v.dragged.calls } : {}) })), picker: pick };
};
