'use strict';
// The orb's Plain face and its satellite drops, rendered hidden (see tools/render/harness.js). An open orb is a square
// by default and a rectangle once a corner is dragged (SQ, 2026-12-11); the small orb stays a round drop. Plain is the
// feed (PF1, 2026-12-12): a history you can scroll, two finished turns with their summaries and a seven step update
// running, its plan at 4 of 7, an agent done and a workflow at 12 of 30 (tools/render/feed-sample.js), the drop of the
// orb's own water jiggling at its foot beside the step it is on, and no status words.
//   plain-460.png, plain-540.png, plain-640.png  the open square in Plain while it works through a plan, at each size
//   plain-rect.png, plain-least.png              the same in a wide rectangle (760 by 430) and the smallest glass (340 by 260)
//   plain-scrolled.png                           scrolled back up the history, with Latest to bring it back
//   plain-question.png, plain-failed.png        a question asked in words, and Claude Code ended, with Restart
//   terminal-keys.png                            the real terminal, which opens by itself when Claude Code needs keys
//   sats-open.png, sats-rect.png, sats-small.png 3 running, 2 done and 30 workflow drops round the open square, the
//                                                rectangle (on rounded-rectangle rings) and the small orb (on circles)
//   say-460.png, say-small.png                   the longest sentence the orb says for a moment, open at 460 and small
//   bench.json                                   300 frames of the open 540 square with its 35 drops, dragged while a
//                                                voice talks into it: the talk key's listening, and the page's own meter
//                                                on a made-up microphone (voice.js), so it measures the per-frame meter too
// Every line of words on the face must sit inside the face, and nothing in Plain may be cut off. Every sentence the orb
// says for a moment (tell) fits whole in its line, open at 460 and under the small orb.
const W = require('../../../lib/water');
const VOICE = require('./voice');
const FEED = require('../feed-sample');
// The orb's own colour and number (lib/orb-identity.js): Fable 1, in the palette's first colour, its drops in it too.
const { OWN_SCRIPT, ownOf } = require('./orb-states.js');
const OWN = ownOf(0, 1);

const SIZES = Object.freeze([460, 540, 640]);
const BENCH = Object.freeze({ frames: 300, warmup: 60, dragUntil: 240, jsMean: 6, jsP99: 12 });
const AREA = Object.freeze({ width: 1920, height: 1040 });
// main.js: an open orb's window is its glass plus 70 wide and plus 100 high (the 30 px title row); a square's side is
// its glass plus 22.
const rectWindow = (w, h) => ({ width: w + 70, height: h + 100, glass: w, box: { w, h, round: W.roundOf(w, h) } });
const openWindow = size => rectWindow(size - 22, size - 22);
const RECT = Object.freeze(rectWindow(760, 430)), LEAST = Object.freeze(rectWindow(340, 260));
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
const STATE_EXTRAS = Object.freeze({ meter: METER, status: null, view: 'plain', feed: FEED.HISTORY });
const STATUS_WORDS = /It is working|It is done|It is ready for you|It has a question for you|It stopped/;

// Runs in the page: the status part's event, timed after this page started Claude Code, so Plain can show it.
const emitStatus = status => `window.__render.emit('status', Object.assign(${JSON.stringify(status)}, { at: Date.now() + 600000 })); true`;

// Runs in the page: every line of words on the face, as the rectangles it is drawn in, that leaves the face (the open
// glass, its corners rounded), every line Plain cuts off at its bottom while it follows the newest line, and lines that
// overlap. Plain scrolls, so a line of it counts only by what shows of it inside Plain.
function wordsOutside() {
  const face = document.querySelector('#face').getBoundingClientRect(), round = parseFloat(getComputedStyle(document.querySelector('#face')).borderTopLeftRadius) || 0;
  const inFace = (x, y) => { const qx = Math.max(face.left + round - x, x - face.right + round, 0), qy = Math.max(face.top + round - y, y - face.bottom + round, 0);
    return x >= face.left - 0.5 && x <= face.right + 0.5 && y >= face.top - 0.5 && y <= face.bottom + 0.5 && Math.hypot(qx, qy) <= round + 0.5; };
  const scroller = document.querySelector('#plain'), plain = scroller.getBoundingClientRect(), out = [], cut = [], boxes = [];
  const following = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
  const within = (r, c) => ({ left: Math.max(r.left, c.left), right: Math.min(r.right, c.right), top: Math.max(r.top, c.top), bottom: Math.min(r.bottom, c.bottom) });
  let lines = 0;
  for (const root of document.querySelectorAll('#face .cap, #face .plainwrap, #face .foot, #face .say')) {
    if (!root.getClientRects().length || getComputedStyle(root).visibility === 'hidden') continue;
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent.trim() || getComputedStyle(n.parentElement).visibility === 'hidden' || n.parentElement.closest('[hidden]')) continue;
      const range = document.createRange(), host = n.parentElement, clip = getComputedStyle(host).overflow === 'hidden' ? host.getBoundingClientRect() : null;
      const inPlain = Boolean(host.closest('#plain'));
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) {
        // A line cut with an ellipsis is drawn only inside its own box, and a line of Plain only inside Plain.
        const own = clip ? within(r, clip) : r, b = inPlain ? within(own, plain) : own;
        if (b.right <= b.left || b.bottom <= b.top) continue;
        lines++;
        if ([[b.left, b.top], [b.right, b.top], [b.left, b.bottom], [b.right, b.bottom]].some(([x, y]) => !inFace(x, y))) out.push(n.textContent.trim().slice(0, 40));
        if (inPlain && following && own.bottom > plain.bottom + 0.5) cut.push(n.textContent.trim().slice(0, 40));
        if (!root.matches('.plainwrap')) boxes.push({ node: n, text: n.textContent.trim().slice(0, 24), b });
      }
    }
  }
  const across = (a, c) => a.left < c.right - 0.5 && c.left < a.right - 0.5 && a.top < c.bottom - 0.5 && c.top < a.bottom - 0.5;
  const overlap = boxes.flatMap((a, i) => boxes.slice(i + 1).filter(c => c.node !== a.node && across(a.b, c.b)).map(c => a.text + ' over ' + c.text));
  const box = document.querySelector('#box').getBoundingClientRect(), boxOut = document.body.classList.contains('plain') &&
    [[box.left, box.top], [box.right, box.top], [box.left, box.bottom], [box.right, box.bottom]].some(([x, y]) => !inFace(x, y));
  return { lines, out, cut, overlap, boxOut, view: document.body.classList.contains('plain') ? 'plain' : 'terminal' };
}
const CHECK = '(' + wordsOutside.toString() + ')()';
const OPENED = "!document.body.classList.contains('small') && document.querySelector('#water').width > 0 && typeof term === 'object' && !!term";

// An open orb's page in a window of w (a square's or a rectangle's), with extra px of room on each side for its drops.
async function openWin(kit, w, extra = 0, inject = []) {
  const page = await kit.open({ path: '/orb?id=fable&open&test' + OWN, width: w.width + 2 * extra, height: w.height + 2 * extra, transparent: true, inject: [kit.shell({ glass: w.glass }), OWN_SCRIPT, ...inject] });
  await page.until(OPENED);
  return page;
}
const openAt = (kit, size, extra, inject) => openWin(kit, openWindow(size), extra, inject);

// Runs in the page: the feed as it shows. Its drop is read twice, 400 ms apart, to see it move.
async function feedFacts() {
  const el = document.querySelector('#plain'), now = el.querySelector('.fd-now'), drop = el.querySelector('.fd-drop'), pill = el.querySelector('.fd-latest');
  const first = drop.width ? drop.toDataURL() : '';
  await new Promise(done => setTimeout(done, 400));
  const chip = document.querySelector('#chip');
  return { text: el.textContent, lines: el.querySelectorAll('.fd > *').length, now: !now.hidden, doing: now.textContent, drop: drop.width,
    moved: Boolean(first) && drop.toDataURL() !== first, pill: pill.classList.contains('is-on'), atEnd: el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
    scrolls: el.scrollHeight > el.clientHeight + 1, plans: el.querySelectorAll('.fd-plan').length, blocks: el.querySelectorAll('.fd-plan .fd-blocks i.on').length,
    chip: chip.hidden ? '' : chip.textContent, tag: document.querySelector('#state').textContent,
    // An ellipsis shows for any overflow, a fraction of a pixel too; and a row's numbers must end inside the feed.
    cutNames: [...el.querySelectorAll('.fd-label')].filter(l => l.scrollWidth > l.clientWidth).map(l => l.textContent),
    cutRows: [...el.querySelectorAll('.fd-plan, .fd-bg')].filter(r => r.scrollWidth > r.clientWidth).map(r => r.textContent) };
}
const FEED_FACTS = '(' + feedFacts.toString() + ')()';
const QUIET_WORDS = /\b(?:working|done)\b/i;

// What the feed must show: no status words in it, in the head row's chip or under the glass; while it works, the drop
// at its foot moving beside the step it is on and the newest line in view; when it has more than fits, a scroll and no
// Latest while it follows; every plan's and workflow's name whole.
function feedProblems(f, working) {
  return [STATUS_WORDS.test(f.text) && 'a status word shows', f.lines < 10 && `only ${f.lines} lines in the feed`, !f.atEnd && 'it does not follow the newest line',
    f.pill && 'Latest shows while it follows the newest line', working && !f.now && 'no drop while it works', working && !(f.drop > 0) && 'the drop is not drawn',
    working && !f.moved && 'the drop does not move', working && f.doing !== FEED.NOW_WORDS && `the drop says ${JSON.stringify(f.doing)}`,
    !working && f.now && 'the drop shows while it does not work', QUIET_WORDS.test(f.chip) && `the head row says ${JSON.stringify(f.chip)}`,
    QUIET_WORDS.test(f.tag) && `the glass's tag says ${JSON.stringify(f.tag)}`, f.cutNames.length && `a name is cut: ${f.cutNames.join(' | ')}`,
    f.cutRows.length && `a row runs past the feed: ${f.cutRows.join(' | ')}`].filter(Boolean);
}

// A picture of what the page shows now: two frames asked for and a paint after them, so the capture never holds an
// older frame than the page's words that were checked.
async function freshShot(page, name) {
  const before = page.paints.length, until = Date.now() + 1500;
  await page.js('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
  while (page.paints.length <= before && Date.now() < until) await page.wait(30);
  return page.shot(name);
}

// One view of the open orb: its picture and whether every line sits inside the face, apart from every other.
async function look(kit, page, name, want, working = false) {
  await page.wait(250);
  const got = await page.js(CHECK), shot = await freshShot(page, name), feed = want === 'plain' ? await page.js(FEED_FACTS) : null;
  const problems = [...got.out.map(t => 'outside the face: ' + t), ...got.cut.map(t => 'cut off: ' + t), ...got.overlap.map(t => 'overlapping: ' + t),
    ...(got.boxOut ? ['the box leaves the face'] : []), ...(got.view === want ? [] : ['it shows ' + got.view + ', not ' + want]), ...(got.lines > 4 ? [] : ['only ' + got.lines + ' lines of words']),
    ...(feed ? feedProblems(feed, working) : [])];
  if (problems.length) kit.fail(name + ': ' + problems.join('; ') + '.');
  return { shot: shot.file, view: got.view, lines: got.lines, feed: feed ? { ...feed, text: feed.text.length } : null, problems };
}

// Scrolled back up the history: Latest shows, and pressing it brings the newest line back.
async function scrolled(kit, page) {
  await page.js("document.querySelector('#plain').scrollTop = 0; true");
  await page.wait(300);
  const shot = await page.shot('plain-scrolled.png');
  const before = await page.js(FEED_FACTS);
  await page.js("document.querySelector('.fd-latest').click(); true");
  await page.wait(900);
  const after = await page.js(FEED_FACTS);
  if (!before.pill || before.atEnd || !after.atEnd || after.pill) kit.fail('Scrolled up, Latest did not show or did not bring the newest line back: ' + JSON.stringify({ before: [before.pill, before.atEnd], after: [after.pill, after.atEnd] }) + '.');
  return { shot: shot.file, pill: before.pill, back: after.atEnd };
}

async function sizes(kit) {
  const out = [];
  for (const size of SIZES) {
    const page = await openAt(kit, size);
    await page.js(emitStatus(WORKING));
    out.push({ size, ...(await look(kit, page, 'plain-' + size + '.png', 'plain', true)) });
    if (size === 540) out.push({ scrolled: await scrolled(kit, page) }, ...(await states(kit, page)));
    page.close();
  }
  for (const [name, w] of [['rect', RECT], ['least', LEAST]]) {
    const page = await openWin(kit, w);
    await page.js(emitStatus(WORKING));
    out.push({ size: w.box.w + ' by ' + w.box.h, ...(await look(kit, page, 'plain-' + name + '.png', 'plain', true)) });
    page.close();
  }
  return out;
}

async function states(kit, page) {
  const shots = [];
  await page.js(emitStatus(QUESTION));
  await page.js(FEED.emitFeed(FEED.QUESTION));
  const asked = await look(kit, page, 'plain-question.png', 'plain');
  if (!asked.feed || asked.feed.chip !== 'Needs you') kit.fail('plain-question.png: a question shows the chip ' + JSON.stringify(asked.feed && asked.feed.chip) + ', not Needs you.');
  shots.push({ state: 'question', ...asked });
  await page.js(emitStatus(KEYS));
  await page.js('term.write(' + JSON.stringify(KEYS_SCREEN) + '); true');
  shots.push({ state: 'keys', ...(await look(kit, page, 'terminal-keys.png', 'terminal')) });
  // Claude Code ends: the terminal shows where it ended; back in Plain the failure is a sentence with Restart.
  await page.js(emitStatus(FAILED));
  await page.js(FEED.emitFeed(FEED.FAILED));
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

// Runs in the page: where the drops are, and whether each sits inside the window and outside the glass (an open orb's
// rounded rectangle, from the page's own frame; a small orb's circle).
function dropsDrawn() {
  const glass = document.querySelector('#blob').getBoundingClientRect(), R = glass.width / 2, cx = glass.left + R, cy = glass.top + glass.height / 2;
  const canvases = [...document.querySelectorAll('#sats canvas')], buttons = [...document.querySelectorAll('#satbtns .sat')];
  const outside = buttons.filter(b => { const r = b.getBoundingClientRect(); return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight; }).length;
  const on = (x, y) => (pane ? window.AidinalOrbFrame.onGlass(x, y, pane.glass, 0) : Math.hypot(x, y) < R);
  const onGlass = buttons.filter(b => { const r = b.getBoundingClientRect(); return on(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy); }).length;
  return { canvases: canvases.length, drawn: canvases.filter(c => c.width > 0).length, buttons: buttons.length, outside, onGlass, pad: sats.pad, shown: padShown,
    glass: pane ? [pane.glass.w, pane.glass.h] : [R * 2, R * 2], rings: new Set(sats.drops.map(d => d.ring)).size };
}

// An offscreen window's screen is the window itself; a page with drops is given a 1920 by 1040 display's work area, as
// the one the orbs run on, before its own scripts run, so it asks for the room its drops need.
const DISPLAY = '(() => { for (const [k, v] of [["availWidth", ' + AREA.width + '], ["availHeight", ' + AREA.height + ']]) Object.defineProperty(screen, k, { configurable: true, get: () => v }); })();';

// What the shell does with an orb's views.pad (parts/35-views.js): its window grows by twice the pad the page asked for,
// and the page sees its glass keep its size. Answers the pad.
async function givePad(page, win) {
  const asked = "window.__render.calls.filter(c => c[0] === 'call' && c[1] === 'views.pad').map(c => c[2].pad)";
  await page.until(asked + '.length > 0');
  const pad = (await page.js(asked)).pop();
  page.win.setContentSize(win.width + 2 * pad, win.height + 2 * pad);
  return pad;
}

// Drops round an open rectangle: they sit on rounded-rectangle rings just outside it, inside the window.
async function rectDrops(kit) {
  const list = satellites(), page = await openWin(kit, RECT, 0, [DISPLAY]);
  await page.js(emitStatus(withSats(WORKING)));
  await givePad(page, RECT);
  await page.wait(1800);
  const drawn = await page.js('(' + dropsDrawn.toString() + ')()'), shot = await page.shot('sats-rect.png');
  page.close();
  if (drawn.buttons !== list.length || drawn.outside || drawn.onGlass || drawn.glass.join() !== [RECT.box.w, RECT.box.h].join()) kit.fail('The open rectangle drew its drops wrong: ' + JSON.stringify(drawn) + '.');
  return { shot: shot.file, drawn };
}

async function drops(kit) {
  const list = satellites(), page = await openAt(kit, 540, 0, [DISPLAY, VOICE.micScript(VOICE.trackOf(VOICE.LEVELS.normal))]);
  await page.js(emitStatus(withSats(WORKING)));
  await givePad(page, openWindow(540));
  await page.wait(1800);   // the drops arrive with a small knock each, and settle
  const drawn = await page.js('(' + dropsDrawn.toString() + ')()');
  if (drawn.glass.join() !== '518,518') kit.fail('With room for its drops the open square\'s glass was ' + drawn.glass.join(' by ') + ', not 518 by 518.');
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

// Drops round the small round orb: on circles round its glass, its window grown by the room they need.
async function smallDrops(kit) {
  const list = satellites(), page = await kit.open({ path: '/orb?id=fable&test' + OWN, width: SMALL.width, height: SMALL.height, transparent: true, inject: [kit.shell({}), OWN_SCRIPT, DISPLAY] });
  await page.until("!!document.querySelector('#title') && document.querySelector('#title').textContent.length > 0");
  await page.js(emitStatus(withSats(WORKING)));
  await givePad(page, SMALL);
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
  return { shots, open: await drops(kit), rect: await rectDrops(kit), small: await smallDrops(kit), told: await tells(kit) };
};
