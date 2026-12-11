'use strict';
// The orb's Plain face and its satellite drops, rendered hidden (see tools/render/harness.js):
//   plain-460.png, plain-540.png, plain-640.png  the open orb in Plain while it works through a plan, at each size
//   plain-question.png, plain-failed.png        a question asked in words, and Claude Code ended, with Restart
//   terminal-keys.png                            the real terminal, which opens by itself when Claude Code needs keys
//   sats-open.png, sats-small.png                3 running, 2 done and 30 workflow drops round the open and small orb
//   say-460.png, say-small.png                   the longest sentence the orb says for a moment, open at 460 and small
//   bench.json                                   300 frames of the open 540 orb with its 35 drops, dragged while a voice
//                                                talks into it: the talk key's listening, and the page's own meter on a
//                                                made-up microphone (voice.js), so it measures the per-frame meter too
// Every line of words on the face must sit inside the face's circle, and nothing in Plain may be cut off. Every sentence
// the orb says for a moment (tell) fits whole in its line, open at 460 and under the small orb.
const SAT = require('../../../lib/satellite-model');
const VOICE = require('./voice');

const SIZES = Object.freeze([460, 540, 640]);
const BENCH = Object.freeze({ frames: 300, warmup: 60, dragUntil: 240, jsMean: 6, jsP99: 12 });
const AREA = Object.freeze({ width: 1920, height: 1040 });
// main.js: an open orb's window is its size plus 48 by its size plus 78, and its glass is the size less 22.
const openWindow = size => ({ width: size + 48, height: size + 78, glass: size - 22 });
const SMALL = Object.freeze({ width: 230, height: 204, glass: 116 });

const MODEL = Object.freeze({ id: 'fable', name: 'Fable' });
const COUNTS = Object.freeze({ agents: { running: 0, done: 0 }, shells: { running: 0, done: 0 } });
const WORKING = Object.freeze({ v: 2, id: 'pcone_orb_1', name: 'Estimates: room quantities', model: MODEL, state: 'working', waiting: null, mainFailed: '',
  doing: 'Wiring quantities to the room size', step: { n: 4, of: 7 }, minutes: 6, sats: COUNTS, satellites: [], question: '', options: [], failed: '',
  done: ['Added the line item table to the Estimates tab.', 'Moved tax to the summary row.', 'Ran the tests. 212 passed.'] });
const QUESTION = Object.freeze({ ...WORKING, state: 'question', waiting: 'question', doing: '', question: 'Should overhead and profit sit above tax in the summary, or below it?' });
const FAILED = Object.freeze({ ...WORKING, state: 'failed', doing: '', mainFailed: 'Claude Code stopped unexpectedly with exit code 3.', failed: 'Claude Code stopped unexpectedly with exit code 3.' });
const KEYS = Object.freeze({ ...WORKING, state: 'keys', waiting: 'keys', doing: 'Deploying the site' });
const METER = Object.freeze({ v: 1, at: 1, model: 'Fable', tokens: { in: 48000, out: 210 } });
const KEYS_SCREEN = '> deploy the site\r\n\r\n* Bash(npm run deploy)\r\n  Deploy the site\r\n\r\n  Do you want to proceed?\r\n  \x1b[36m> 1. Yes\x1b[0m\r\n    2. No, and tell Claude what to do differently\r\n';

// 3 running agents, 2 done, and a workflow of 30: the workflow itself and 29 agents it runs, most still running.
function satellites() {
  const at = 1000, agent = (id, fields) => ({ id, kind: 'agent', parent: '', monitor: false, state: 'running', bg: false, type: '', model: '', step: '', done: [], startedAt: at, endedAt: 0, ...fields });
  return [
    agent('a1', { say: 'Look through the scan files', model: 'claude-sonnet-4-5' }), agent('a2', { say: 'Check the tax table', model: 'claude-opus-4-1' }),
    agent('a3', { say: 'Read the price book' }), agent('a4', { state: 'done', say: 'List the rooms', endedAt: at + 60000 }),
    agent('a5', { state: 'done', say: 'Find the old estimate', endedAt: at + 90000 }),
    { ...agent('w1', { say: 'Review every room estimate' }), kind: 'workflow' },
    ...Array.from({ length: 29 }, (_, i) => agent('w1-' + (i + 1), { parent: 'w1', say: 'Room ' + (i + 1), state: i % 3 === 2 ? 'done' : 'running' })),
  ];
}
const withSats = status => ({ ...status, sats: { agents: { running: 23, done: 11 }, shells: COUNTS.shells }, satellites: satellites() });
const STATE_EXTRAS = Object.freeze({ meter: METER, status: null, view: 'plain' });

// Runs in the page: the status part's event, timed after this page started Claude Code, so Plain can show it.
const emitStatus = status => `window.__render.emit('status', Object.assign(${JSON.stringify(status)}, { at: Date.now() + 600000 })); true`;

// Runs in the page: every line of words on the face, as the rectangles it is drawn in, that leaves the face's circle,
// and every line Plain cuts off at its bottom.
function wordsOutside() {
  const face = document.querySelector('#face').getBoundingClientRect(), cx = face.left + face.width / 2, cy = face.top + face.height / 2, R = face.width / 2;
  const plain = document.querySelector('#plain').getBoundingClientRect(), out = [], cut = [];
  let lines = 0;
  for (const root of document.querySelectorAll('#face .cap, #face .views, #face .plainwrap, #face .meter, #face .say')) {
    if (!root.getClientRects().length) continue;
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const b of range.getClientRects()) {
        lines++;
        const corners = [[b.left, b.top], [b.right, b.top], [b.left, b.bottom], [b.right, b.bottom]];
        if (corners.some(([x, y]) => Math.hypot(x - cx, y - cy) > R + 0.5)) out.push(n.textContent.trim().slice(0, 40));
        if (root.matches('.plainwrap') && n.parentElement.closest('#plain') && b.bottom > plain.bottom + 0.5) cut.push(n.textContent.trim().slice(0, 40));
      }
    }
  }
  const box = document.querySelector('#box').getBoundingClientRect(), boxOut = document.body.classList.contains('plain') &&
    [[box.left, box.top], [box.right, box.top], [box.left, box.bottom], [box.right, box.bottom]].some(([x, y]) => Math.hypot(x - cx, y - cy) > R + 0.5);
  return { lines, out, cut, boxOut, view: document.body.classList.contains('plain') ? 'plain' : 'terminal' };
}
const CHECK = '(' + wordsOutside.toString() + ')()';
const OPENED = "!document.body.classList.contains('small') && document.querySelector('#water').width > 0 && typeof term === 'object' && !!term";

async function openAt(kit, size, extra = 0, inject = []) {
  const w = openWindow(size);
  const page = await kit.open({ path: '/orb?id=fable&open&test', width: w.width + 2 * extra, height: w.height + 2 * extra, transparent: true, inject: [kit.shell({ glass: w.glass }), ...inject] });
  await page.until(OPENED);
  return page;
}

// One view of the open orb: its picture and whether every line sits inside the face.
async function look(kit, page, name, want) {
  await page.wait(250);
  const got = await page.js(CHECK), shot = await page.shot(name);
  const problems = [...got.out.map(t => 'outside the face: ' + t), ...got.cut.map(t => 'cut off: ' + t), ...(got.boxOut ? ['the box leaves the face'] : []),
    ...(got.view === want ? [] : ['it shows ' + got.view + ', not ' + want]), ...(got.lines > 4 ? [] : ['only ' + got.lines + ' lines of words'])];
  if (problems.length) kit.fail(name + ': ' + problems.join('; ') + '.');
  return { shot: shot.file, view: got.view, lines: got.lines, problems };
}

async function sizes(kit) {
  const out = [];
  for (const size of SIZES) {
    const page = await openAt(kit, size);
    await page.js(emitStatus(WORKING));
    out.push({ size, ...(await look(kit, page, 'plain-' + size + '.png', 'plain')) });
    if (size === 540) out.push(...(await states(kit, page)));
    page.close();
  }
  return out;
}

async function states(kit, page) {
  const shots = [];
  await page.js(emitStatus(QUESTION));
  shots.push({ state: 'question', ...(await look(kit, page, 'plain-question.png', 'plain')) });
  await page.js(emitStatus(KEYS));
  await page.js('term.write(' + JSON.stringify(KEYS_SCREEN) + '); true');
  shots.push({ state: 'keys', ...(await look(kit, page, 'terminal-keys.png', 'terminal')) });
  // Claude Code ends: the terminal shows where it ended; back in Plain the failure is a sentence with Restart.
  await page.js(emitStatus(FAILED));
  await page.js("window.__render.emit('termExit'); true");
  const ended = await page.js("document.body.classList.contains('plain') ? 'plain' : 'terminal'");
  if (ended !== 'terminal') kit.fail('After Claude Code ended, the orb showed ' + ended + ', not its terminal.');
  const starts = await page.js("window.__render.calls.filter(c => c[0] === 'termStart').length");
  await page.js("setChoice({ set: 'plain' }, true); true");
  const failed = await look(kit, page, 'plain-failed.png', 'plain');
  const restart = await page.js("!!document.querySelector('#plain [data-act=\"restart\"]')");
  if (!restart) kit.fail('Plain showed no Restart after Claude Code ended.');
  const again = await page.js("window.__render.calls.filter(c => c[0] === 'termStart').length");
  if (again !== starts) kit.fail('Claude Code was started again without being asked.');
  shots.push({ state: 'failed', ended, restart, ...failed });
  return shots;
}

// Runs in the page: times every frame callback while the orb is dragged and a voice talks into it. The talk key's
// listening goes on before the warm-up, so the microphone has opened before timing starts; the page's meter then reads
// the made-up microphone every frame and pushes the water by its loudness, and the listening goes off after the last frame.
function benchScript(cfg) {
  const raf = window.requestAnimationFrame.bind(window), work = new Map();
  window.requestAnimationFrame = cb => raf(t => { const s = performance.now(); try { cb(t); } finally { work.set(t, (work.get(t) || 0) + performance.now() - s); } });
  const blob = document.querySelector('#blob'), face = document.querySelector('#face'), r = blob.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const pointer = (type, x, y) => blob.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: 'mouse',
    isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: cx + r.width * .475, clientY: cy, screenX: x, screenY: y }));
  const pathAt = f => [1000 + 160 * Math.sin(f * .11) + 3 * f, 500 + 90 * Math.sin(f * .07)];
  const warm = frames => new Promise(resolve => { let k = 0; const tick = () => (++k < frames ? raf(tick) : resolve(true)); raf(tick); });
  function run() {
    return new Promise(resolve => {
      const times = [], rects = [];
      let f = 0;
      work.clear();
      const step = t => {
        const began = performance.now();
        if (f === 0) pointer('pointerdown', ...pathAt(0));
        else if (f < cfg.dragUntil) pointer('pointermove', ...pathAt(f));
        else if (f === cfg.dragUntil) pointer('pointerup', ...pathAt(f));
        work.set(t, (work.get(t) || 0) + performance.now() - began);
        const b = face.getBoundingClientRect();
        times.push(t); rects.push([b.x, b.y, b.width, b.height].join(','));
        if (++f < cfg.frames) { raf(step); return; }
        const heard = voice.active();
        window.__render.emit('listening', { on: false });
        resolve({ work: times.map(t2 => work.get(t2) || 0), changed: rects.filter(x => x !== rects[0]).length, drops: sats.drops.length, pushes, level, heard, counters: { ...counters } });
      };
      raf(step);
    });
  }
  window.__bench = { warm, run };
}

const sorted = list => [...list].sort((a, b) => a - b);
const at = (list, q) => (list.length ? sorted(list)[Math.min(list.length - 1, Math.floor(q * list.length))] : 0);
const round = n => Math.round(n * 1000) / 1000;

// Runs in the page: where the drops are, and whether each sits inside the window and outside the glass.
function dropsDrawn() {
  const glass = document.querySelector('#blob').getBoundingClientRect(), R = glass.width / 2, cx = glass.left + R, cy = glass.top + R;
  const canvases = [...document.querySelectorAll('#sats canvas')], buttons = [...document.querySelectorAll('#satbtns .sat')];
  const outside = buttons.filter(b => { const r = b.getBoundingClientRect(); return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight; }).length;
  const onGlass = buttons.filter(b => { const r = b.getBoundingClientRect(); return Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy) < R; }).length;
  return { canvases: canvases.length, drawn: canvases.filter(c => c.width > 0).length, buttons: buttons.length, outside, onGlass, pad: sats.pad, rings: new Set(sats.drops.map(d => d.ring)).size };
}

function padFor(win, sats) {
  const base = { width: win.width, height: win.height }, center = { x: win.width / 2, y: win.height / 2 - 15 };
  return SAT.layout(sats, { glass: win.glass, base, center, area: AREA }).pad + 8;
}

async function drops(kit) {
  const list = satellites(), open = openWindow(540), pad = padFor(open, list);
  const page = await openAt(kit, 540, pad, [VOICE.micScript(VOICE.trackOf(VOICE.LEVELS.normal))]);
  await page.js(emitStatus(withSats(WORKING)));
  await page.wait(1800);   // the drops arrive with a small knock each, and settle
  const drawn = await page.js('(' + dropsDrawn.toString() + ')()');
  const shot = await page.shot('sats-open.png');
  await page.js('(' + benchScript.toString() + ')(' + JSON.stringify(BENCH) + '); true');
  await page.js("window.__render.emit('listening', { on: true }); true");
  await page.js('window.__bench.warm(' + BENCH.warmup + ')');
  const result = await page.js('window.__bench.run()');
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  page.close();
  const js = result.work, bench = { frames: js.length, drops: result.drops, pushes: result.pushes, heard: result.heard, level: result.level, stepDowns: result.counters.stepDowns || 0,
    js: { mean: round(js.reduce((a, b) => a + b, 0) / Math.max(1, js.length)), p50: round(at(js, .5)), p99: round(at(js, .99)), max: round(Math.max(...js)) }, faceChanged: result.changed, pageErrors: errors };
  // The voice must have moved the water through the page's own meter, on the talk key's microphone.
  bench.checks = { jsMean: bench.js.mean < BENCH.jsMean, jsP99: bench.js.p99 < BENCH.jsP99, drops: result.drops === list.length, face: result.changed === 0, noErrors: errors.length === 0,
    stepDowns: bench.stepDowns === 0, voice: result.pushes > 0 && result.heard === 'key' };
  bench.ok = Object.values(bench.checks).every(Boolean);
  kit.write('bench.json', bench);
  if (!bench.ok) kit.fail('The bench with drops missed: ' + Object.entries(bench.checks).filter(([, ok]) => !ok).map(([k]) => k).join(', ') + '.');
  const want = list.length;
  if (drawn.canvases !== want || drawn.drawn !== want || drawn.buttons !== want || drawn.outside || drawn.onGlass) kit.fail('The open orb drew its drops wrong: ' + JSON.stringify(drawn) + '.');
  return { shot: shot.file, drawn, bench };
}

// Runs in the page: every sentence tell() may show, each told in turn, and whether it fits whole in its line. Open, the
// line sits low in the face, so it must also stay out of the meter's line; small, the name tag must stay in the window.
const TELLS = "[...Object.values(P.WHY), P.sendPlan('').why, P.sendPlan('x'.repeat(P.MAX_SEND + 1)).why, ...Object.values(BOX_SAYS)]";
function toldFits(sentences) {
  const line = document.querySelector(isOpen ? '#say' : '#state'), meter = document.querySelector('#meter'), tag = document.querySelector('.tag span');
  const across = (a, b) => a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
  return sentences.map(text => {
    tell(text);
    const r = line.getBoundingClientRect(), t = tag.getBoundingClientRect(), m = meter.getBoundingClientRect();
    const box = b => `${Math.round(b.left)} to ${Math.round(b.right)} across, ${b.top.toFixed(1)} to ${b.bottom.toFixed(1)} down`;
    const problems = [line.scrollWidth > line.clientWidth && 'too wide', line.scrollHeight > line.clientHeight && 'cut after two lines',
      isOpen && getComputedStyle(meter).visibility !== 'hidden' && across(r, m) && 'over the meter',
      !isOpen && (t.left < 0 || t.top < 0 || t.right > innerWidth || t.bottom > innerHeight) && `out of the ${innerWidth} by ${innerHeight} window (${box(t)})`,
      !isOpen && line.title !== text && 'no title'].filter(Boolean);
    return { text, lines: Math.round(r.height / parseFloat(getComputedStyle(line).lineHeight)), problems };
  });
}

async function tells(kit) {
  const out = {};
  const open = await openAt(kit, SIZES[0]);
  await open.js(emitStatus(WORKING));
  out.open = await toldSentences(kit, open, 'say-460.png');
  open.close();
  const small = await kit.open({ path: '/orb?id=fable&test', width: SMALL.width, height: SMALL.height, transparent: true, inject: [kit.shell({})] });
  await small.until("!!document.querySelector('#title') && document.querySelector('#title').textContent.length > 0");
  await small.js(emitStatus(WORKING));
  await small.wait(250);   // the keys the page loads after it boots paint the name tag once more
  out.small = await toldSentences(kit, small, 'say-small.png');
  small.close();
  return out;
}

// Each sentence told in the page, then the longest told again for its picture; open, the face's words are checked too.
async function toldSentences(kit, page, name) {
  const sentences = await page.js(TELLS);
  const fits = await page.js('(' + toldFits.toString() + ')(' + JSON.stringify(sentences) + ')');
  const longest = sentences.reduce((a, b) => (b.length > a.length ? b : a), '');
  await page.js('tell(' + JSON.stringify(longest) + '); true');
  await page.wait(250);    // a frame painted with it, as look() waits for one
  const face = await page.js("isOpen ? (" + wordsOutside.toString() + ")() : null");
  const told = await page.js(`document.querySelector(isOpen ? '#say' : '#state').textContent === ${JSON.stringify(longest)}`);
  const shot = await page.shot(name);
  const bad = fits.filter(f => f.problems.length).map(f => `${JSON.stringify(f.text)} ${f.problems.join(', ')}`);
  if (face && face.out.length) bad.push('outside the face: ' + face.out.join(', '));
  if (!told) bad.push('the picture does not hold the sentence');
  if (bad.length) kit.fail(name + ': ' + bad.join('; ') + '.');
  return { shot: shot.file, longest, lines: (fits.find(f => f.text === longest) || {}).lines, told: fits.length, problems: bad };
}

async function smallDrops(kit) {
  const list = satellites(), pad = padFor(SMALL, list);
  const page = await kit.open({ path: '/orb?id=fable&test', width: SMALL.width + 2 * pad, height: SMALL.height + 2 * pad, transparent: true, inject: [kit.shell({})] });
  await page.until("!!document.querySelector('#title') && document.querySelector('#title').textContent.length > 0");
  await page.js(emitStatus(withSats(WORKING)));
  await page.wait(1800);
  const drawn = await page.js('(' + dropsDrawn.toString() + ')()'), shot = await page.shot('sats-small.png');
  const asked = await page.js("window.__render.calls.filter(c => c[0] === 'call' && c[1] === 'views.pad').map(c => c[2].pad)");
  page.close();
  if (drawn.buttons !== list.length || drawn.outside || drawn.onGlass) kit.fail('The small orb drew its drops wrong: ' + JSON.stringify(drawn) + '.');
  if (!asked.length || asked[asked.length - 1] <= 0) kit.fail('The small orb never asked for room for its drops.');
  return { shot: shot.file, drawn, asked };
}

module.exports = async function plain(kit) {
  kit.route('GET /api/state', () => kit.state(STATE_EXTRAS));
  const shots = await sizes(kit);
  return { shots, open: await drops(kit), small: await smallDrops(kit), told: await tells(kit) };
};
