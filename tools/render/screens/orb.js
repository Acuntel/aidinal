'use strict';
// The water orb, rendered hidden (see tools/render/harness.js):
//   bench.json     300 frames of the open 540 orb (a square) being dragged while words arrive, with 5 small drops beside it
//   orb-open.png   the open square while someone talks: dark glass with a thin edge in its own colour, a soft glow in a
//                  light tone of it, and the white Listening chip
//   orb-rect.png   the same orb after its bottom right corner was dragged into a rectangle, the grip's mark showing
//   orb-small.png  small round orbs idle, working, done, waiting on you and listening, each in its own colour
//   picker.png     the Covort home's water drops
//   mock.png       Brady's voice-orb-mock.html as his own code draws it, to set beside the others
//   orb-model-*.png the model chip after the open orb's name, its menu, a held and a pending switch, the switch done, and
//                  the menu in the smallest open glass (tools/render/model-shots.js, MS 2026-12-16)
// It also checks the small orbs' glow just past their line, the open orb's edge and glow in its own colour, the corner
// drag (sent at most once a frame, the terminal refitted to the new size), the home under reduced motion, and that the
// kit refuses whatever would put a native window on screen.
// The bench draws its five small drops in the open orb's own page, so one page does the work of six drops each frame.
// Frames reach the harness as GPU textures there, so the timing is the page's and not the cost of copying pictures.
const BENCH = Object.freeze({ frames: 300, warmup: 60, drops: 5, size: 540, dragUntil: 240, wordEvery: 18, jsMean: 6, jsP99: 12, paintMedian: 17.5, paintMax: 50, long: 33.4 });
// main.js: an open orb's window is its size plus 48 by its size plus 78, and its glass is the size less 22.
const OPEN = Object.freeze({ width: BENCH.size + 48, height: BENCH.size + 78, glass: BENCH.size - 22 });
const SMALL = Object.freeze({ width: 230, height: 204, gap: 20 });
// [model id, state, palette slot, number]: two Fable orbs, each in its own colour.
const SHEET = Object.freeze([['sonnet', 'idle', 2, 1], ['fable', 'working', 0, 1], ['opus', 'done', 4, 1], ['coder', 'waiting', 6, 1], ['fable', 'listening', 1, 2]]);
const { OWN_SCRIPT, ownOf } = require('./orb-states.js');
const { PALETTE } = require('../../../lib/orb-identity.js');
const OPEN_OWN = Object.freeze({ slot: 1, number: 2 });   // the open orb: Fable 2, in the same colour as it is small
// The lengths of "put overhead and profit above tax in the summary then show me the estimate for the kitchen".
const LENS = Object.freeze([3, 8, 3, 6, 5, 3, 2, 3, 7, 4, 4, 2, 3, 8, 3, 3, 7]);
const STEP_DOWN = /^Covort drew the water lighter/;
// OrbStates.png: about 45 percent of the state's colour 2 px past the ring, fading out over some 26 px.
const GLOW = Object.freeze({ near: [0.3, 0.62], idle: 0.05, fades: 0.5 });
const { BREATH_LOW } = require('../../../lib/orb-look.js');

const sorted = list => [...list].sort((a, b) => a - b);
const at = (list, q) => (list.length ? sorted(list)[Math.min(list.length - 1, Math.floor(q * list.length))] : 0);
const round = n => Math.round(n * 1000) / 1000;
const mean = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
const gaps = times => times.slice(1).map((t, i) => t - times[i]);

// Runs in the page. Times every frame callback the page runs (the orb and the drops), draws five small drops beside
// the orb, then drags the orb for 300 frames with in-page pointer events while words arrive. Never OS input.
function benchScript(cfg) {
  const W = window.AidinalWater, raf = window.requestAnimationFrame.bind(window), work = new Map();
  window.requestAnimationFrame = cb => raf(t => { const s = performance.now(); try { cb(t); } finally { work.set(t, (work.get(t) || 0) + performance.now() - s); } });
  const blob = document.querySelector('#blob'), face = document.querySelector('#face'), r = blob.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2, colors = ['#7C3AED', '#2563EB', '#15803D', '#B45309', '#0891B2'];
  const drops = Array.from({ length: cfg.drops }, (_, k) => {
    const c = document.createElement('canvas'), d = 34, a = Math.PI * (.6 + k * .2), R = r.width / 2;
    Object.assign(c.style, { position: 'absolute', left: (cx + R * Math.cos(a) - d * .825) + 'px', top: (cy + R * Math.sin(a) - d * .825) + 'px', width: d * 1.65 + 'px', height: d * 1.65 + 'px', pointerEvents: 'none' });
    c.className = 'bench-drop'; document.body.append(c);
    return { g: c.getContext('2d'), body: { ...W.waterBody(), x: 0, y: 0 }, k, d };
  });
  let running = false, n = 0;
  const warm = frames => new Promise(resolve => { let k = 0; running = true; requestAnimationFrame(dropsFrame); const tick = () => (++k < frames ? raf(tick) : resolve(true)); raf(tick); });
  function dropsFrame() {
    n++;
    for (const p of drops) {
      if ((n + p.k * 4) % 20 === 0) p.body = W.wordPush(p.body, 3 + ((n + p.k) % 7), {}, Math.random);
      p.body = W.stepBody(p.body, { x: 6 * Math.cos(n * .07 + p.k), y: 6 * Math.sin(n * .09 + p.k), dragging: true }, 1, { jiggle: .4 });
      const o = { diameter: p.d, dpr: devicePixelRatio, phase: n / 60, index: p.k, color: colors[p.k % colors.length] };
      W.drawGlow(p.g, p.body, 'working', { ...o, points: W.drawWater(p.g, p.body, o) });
    }
    if (running) requestAnimationFrame(dropsFrame);
  }
  const pointer = (type, x, y) => blob.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: 'mouse',
    isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: cx + r.width * .475, clientY: cy, screenX: x, screenY: y }));
  const pathAt = f => (f < 200 ? [1000 + 160 * Math.sin(f * .11) + 3 * f, 500 + 90 * Math.sin(f * .07)] : [1600 + (f - 200) * 26, 500 - (f - 200) * 4]);
  function run() {
    return new Promise(resolve => {
      const times = [], rects = [], energies = [];
      let f = 0;
      work.clear();
      const step = t => {
        const began = performance.now();   // the page's own pointer and word handlers count as that frame's work
        if (f === 0) pointer('pointerdown', ...pathAt(0));
        else if (f < cfg.dragUntil) pointer('pointermove', ...pathAt(f));
        else if (f === cfg.dragUntil) pointer('pointerup', ...pathAt(f));
        if (f % cfg.wordEvery === 5) window.__render.emit('word', cfg.lens[(f / cfg.wordEvery | 0) % cfg.lens.length]);
        work.set(t, (work.get(t) || 0) + performance.now() - began);
        const b = face.getBoundingClientRect();
        times.push(t); rects.push([b.x, b.y, b.width, b.height].join(',')); energies.push(W.energy(drop));   // drop: orb.html's own water body
        if (++f < cfg.frames) { raf(step); return; }
        running = false;
        resolve({ times, work: times.map(t2 => work.get(t2) || 0), rects, peak: Math.max(...energies), moves: window.__render.calls.filter(c => c[0] === 'move').length,
          counters: { ...counters }, level, faceTransform: getComputedStyle(face).transform });   // counters, level: orb.html's loop
      };
      raf(step);
    });
  }
  window.__bench = { warm, run };
}

const spread = list => ({ median: round(at(list, .5)), p99: round(at(list, .99)), max: round(list.length ? Math.max(...list) : 0), over50: list.filter(g => g > BENCH.paintMax).length });
const longOnes = list => list.map((ms, i) => ({ after: i, ms: round(ms) })).filter(g => g.ms > BENCH.long);

// Paint intervals: when the compositor painted each frame, if frames came as textures; otherwise when they arrived.
function benchNumbers(result, delivered, painted, logs, frames) {
  const times = painted.length > 1 ? painted.map(p => p.at) : delivered;
  const js = result.work, iv = gaps(times), first = result.rects[0], pageFrames = gaps(result.times);
  const counts = painted.map(p => p.count).filter(Number.isFinite), skipped = gaps(counts).reduce((n, d) => n + Math.max(0, d - 1), 0);
  const stepDowns = Math.max(result.counters.stepDowns || 0, logs.filter(l => STEP_DOWN.test(l.message)).length);
  const out = {
    v: 1, frames: js.length, warmup: BENCH.warmup, orbs: 1, drops: BENCH.drops, size: BENCH.size, glass: OPEN.glass,
    js: { mean: round(mean(js)), p50: round(at(js, .5)), p99: round(at(js, .99)), max: round(Math.max(...js)) },
    paint: { frames, timedBy: painted.length > 1 ? 'compositor' : 'arrival', count: times.length, ...spread(iv), long: longOnes(iv), skipped },
    arrival: { ...spread(gaps(delivered)), long: longOnes(gaps(delivered)) },
    pageFrames: { ...spread(pageFrames), long: longOnes(pageFrames) },
    stepDowns, level: result.level,
    face: { rect: first.split(',').map(Number), frames: result.rects.length, changed: result.rects.filter(x => x !== first).length, transform: result.faceTransform },
    drag: { moves: result.moves, peakEnergy: round(result.peak * 1e6) / 1e6 },
    pageErrors: logs.filter(l => l.level === 'error').map(l => l.message)
  };
  out.checks = { jsMean: out.js.mean < BENCH.jsMean, jsP99: out.js.p99 < BENCH.jsP99, paintMedian: out.paint.median <= BENCH.paintMedian,
    paintMax: out.paint.max <= BENCH.paintMax, stepDowns: stepDowns === 0, face: out.face.changed === 0 && out.face.transform === 'none',
    dragged: result.moves > 100 && result.peak > 1e-4, frames: js.length === BENCH.frames, noErrors: out.pageErrors.length === 0 };
  out.ok = Object.values(out.checks).every(Boolean);
  return out;
}

const openPage = (kit, texture) => kit.open({ path: '/orb?id=fable&open&test' + ownOf(OPEN_OWN.slot, OPEN_OWN.number), width: OPEN.width, height: OPEN.height, transparent: true, texture,
  inject: [kit.shell({ glass: OPEN.glass }), OWN_SCRIPT] });
const OPENED = "!document.body.classList.contains('small') && document.querySelector('#water').width > 0 && !!window.__render";

async function bench(kit) {
  const page = await openPage(kit, true);
  await page.until(OPENED);
  await page.js("window.__render.emit('state', 'working'); true");
  await page.wait(400);
  await page.js('(' + benchScript.toString() + ')(' + JSON.stringify({ ...BENCH, lens: LENS }) + '); true');
  await page.js('window.__bench.warm(' + BENCH.warmup + ')');
  const from = [page.paints.length, page.painted.length], result = await page.js('window.__bench.run()');
  const numbers = benchNumbers(result, page.paints.slice(from[0]), page.painted.slice(from[1]), page.logs, page.frames);
  kit.write('bench.json', numbers);
  if (!numbers.ok) kit.fail('The bench missed: ' + Object.entries(numbers.checks).filter(([, ok]) => !ok).map(([k]) => k).join(', ') + '.');
  page.close();
  return numbers;
}

// Runs in a page: how strong an orb's glow is just past its line, read from the water canvas's own pixels. Along 16
// rays from the glass's centre (the canvas's, round a drop, a square or a rectangle), the line's outer edge is the last
// pixel at full strength; the glow is read 2 px and 20 px further out, and the median of the rays is kept.
function glowAt(canvas, dpr) {
  const w = canvas.width, h = canvas.height, data = canvas.getContext('2d').getImageData(0, 0, w, h).data, mx = w / 2, my = h / 2, near = [], far = [];
  for (let k = 0; k < 16; k++) {
    const a = k * Math.PI / 8;
    const alpha = d => { const x = Math.round(mx + d * Math.cos(a)), y = Math.round(my + d * Math.sin(a)); return x >= 0 && y >= 0 && x < w && y < h ? data[(y * w + x) * 4 + 3] / 255 : 0; };
    let edge = 0;
    for (let d = 0; d < Math.hypot(mx, my); d++) if (alpha(d) >= 0.9) edge = d;
    near.push(alpha(edge + 2 * dpr)); far.push(alpha(edge + 20 * dpr));
  }
  const median = list => Math.round([...list].sort((x, y) => x - y)[list.length >> 1] * 1000) / 1000;
  return { near: median(near), far: median(far) };
}
const glowIn = win => '(' + glowAt.toString() + ')(' + win + ".document.querySelector('#water'), " + win + '.devicePixelRatio)';
// A glowing orb has about 45 percent just past its line, fading outward; an idle one has none.
function glowProblem(state, g) {
  if (state === 'idle') return g.near < GLOW.idle ? '' : 'the idle orb glows (' + g.near + ')';
  const [full, hi] = GLOW.near, lo = state === 'working' ? full * BREATH_LOW : full;   // a working glow breathes (lib/orb-look.js)
  return g.near >= lo && g.near <= hi && g.far < g.near * GLOW.fades ? '' : 'the ' + state + ' glow is ' + g.near + ' just past the line and ' + g.far + ' 20 px out';
}

// Runs in an open orb's page: its edge's colour and width, its glow's colour and strength, its water hidden, and its chip.
function openLook() {
  const face = getComputedStyle(document.querySelector('#face')), halo = getComputedStyle(document.querySelector('#halo')), chip = document.querySelector('#chip');
  return { edge: face.borderTopColor, width: parseFloat(face.borderTopWidth), glow: halo.boxShadow, opacity: Number(halo.opacity),
    water: getComputedStyle(document.querySelector('#water')).display, chip: chip.hidden ? '' : chip.textContent, name: document.querySelector('#full').textContent };
}
const OPEN_LOOK = '(' + openLook.toString() + ')()';
// An open orb (ID, 2026-12-11): no water band, its edge 1.5 px in its own colour and its glow in a light tone of it
// (lib/open-glass.js lightOf), the state in its chip (Listening while someone talks into it).
function openProblem(look, color, chip) {
  const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ');
  const rgb = rgbOf(color), glow = rgbOf(require('../../../lib/open-glass.js').lightOf(color));
  return [look.edge === 'rgb(' + rgb + ')' && look.width >= 1 && look.width <= 1.5 ? '' : 'its edge is ' + look.width + ' px of ' + look.edge + ', not 1.5 px of ' + color,   // a border is drawn in whole device pixels
    look.glow.includes('rgba(' + glow + ',') && look.opacity >= 0.3 ? '' : 'its glow is ' + look.glow + ' at ' + look.opacity + ', not a light tone of its own colour',
    look.water === 'none' ? '' : 'its water band still shows', look.chip === chip ? '' : 'its chip says ' + JSON.stringify(look.chip) + ', not ' + JSON.stringify(chip),
    /\s2$/.test(look.name) ? '' : 'its head row names it ' + JSON.stringify(look.name) + ', without its number'].filter(Boolean).join('; ');
}

// The open orb while someone talks, in its own window, then left alone until its loop stops by itself.
async function openOrb(kit) {
  const page = await openPage(kit, false);
  await page.until(OPENED);
  await talk(page);
  const shot = await page.shot('orb-open.png'), look = await page.js(OPEN_LOOK);
  const rest = await settles(page, "window.__render.emit('listening', false); true", 'frameId === 0');
  page.close();
  const problem = openProblem(look, PALETTE[OPEN_OWN.slot], 'Listening');
  if (problem) kit.fail('On the open orb, ' + problem + '.');
  return { shot: shot.file, look, loopStopsAtRest: rest };
}

// The corner drag: the bottom right grip pulled 242 px right and 88 px up over 20 frames, three pointer moves a frame.
const RECT = Object.freeze({ frames: 20, dx: 242, dy: -88, width: 830, height: 530, glass: { w: 760, h: 430 } });

// Runs in the page: presses the bottom right grip and moves it in-page (never OS input) three times a frame, counting
// what the page sent the shell's orb.resize door each frame. The grip stays held, so its mark shows; release() lets go.
function dragGrip(cfg) {
  const g = document.querySelector('.grip[data-corner="se"]'), r = g.getBoundingClientRect(), x = r.left + 10, y = r.top + 10;
  const sent = () => window.__render.calls.filter(c => c[0] === 'call' && c[1] === 'orb.resize').map(c => c[2]);
  const fire = (type, el, dx, dy) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 31, pointerType: 'mouse', isPrimary: true,
    button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x + dx, clientY: y + dy, screenX: 900 + dx, screenY: 500 + dy }));
  const cols = term ? term.cols : 0;
  window.__grip = { release: () => { fire('pointerup', window, cfg.dx, cfg.dy); return sent(); } };
  fire('pointerdown', g, 0, 0);
  return new Promise(resolve => {
    let f = 0;
    const perFrame = [];
    const step = () => {
      const before = sent().length, n = cfg.frames * 3;
      for (let k = 1; k <= 3; k++) fire('pointermove', window, (f * 3 + k) * cfg.dx / n, (f * 3 + k) * cfg.dy / n);
      requestAnimationFrame(() => { perFrame.push(sent().length - before); if (++f < cfg.frames) step(); else resolve({ cols, perFrame, sent: sent(), on: g.classList.contains('on') }); });
    };
    step();
  });
}

// The open square dragged into a rectangle by its corner: the page sends the drag, and the window takes the size the
// shell gives it (here set by the screen, as main.js sets it); the page lays itself out again from it.
async function rectOrb(kit) {
  const page = await openPage(kit, false);
  await page.until(OPENED);
  await page.js("window.__render.emit('state', 'done'); true");
  await page.wait(300);
  const drag = await page.js('(' + dragGrip.toString() + ')(' + JSON.stringify(RECT) + ')');
  page.win.setContentSize(RECT.width, RECT.height);
  await page.until('pane && pane.glass.w === ' + RECT.glass.w + ' && pane.glass.h === ' + RECT.glass.h);
  await page.wait(500);   // the terminal refits at most every 100 ms and once at the end
  const shot = await page.shot('orb-rect.png'), look = await page.js(OPEN_LOOK);
  const after = await page.js("({ cols: term.cols, face: (r => [r.width, r.height])(document.querySelector('#face').getBoundingClientRect()), sent: window.__grip.release() })");
  page.close();
  const moves = drag.sent.filter(p => p.phase === 'move'), last = moves[moves.length - 1] || {}, end = after.sent[after.sent.length - 1] || {};
  const problems = [
    drag.sent[0] && drag.sent[0].phase === 'start' && drag.sent[0].corner === 'se' ? '' : 'the drag did not start from the bottom right corner',
    drag.perFrame.every(n => n <= 1) ? '' : 'the page sent more than one move a frame (' + drag.perFrame.join(',') + ')',
    Math.round(last.dx) === RECT.dx && Math.round(last.dy) === RECT.dy ? '' : 'the last move was not where the pointer went',
    end.phase === 'end' ? '' : 'letting go sent no end',
    drag.on ? '' : 'the grip did not show it was held',
    after.cols > drag.cols ? '' : 'the terminal did not refit to the wider glass (' + drag.cols + ' to ' + after.cols + ' columns)',
    after.face.map(Math.round).join() === [RECT.glass.w, RECT.glass.h].join() ? '' : 'the face is ' + after.face.join(' by ') + ', not the whole glass',
    openProblem(look, PALETTE[OPEN_OWN.slot], 'Done')].filter(Boolean);
  if (problems.length) kit.fail('Dragging a corner: ' + problems.join('; ') + '.');
  return { shot: shot.file, perFrame: drag.perFrame, moves: moves.length, cols: [drag.cols, after.cols], face: after.face, look };
}

// Someone talking: the white listening glow and a word about every quarter second, as LocalFlow sends them.
async function talk(page) {
  await page.js("window.__render.emit('listening', true); true");
  await page.js('(' + ((lens => new Promise(resolve => {
    let i = 0;
    const t = setInterval(() => { window.__render.emit('word', lens[i % lens.length]); if (++i === 7) { clearInterval(t); setTimeout(resolve, 120); } }, 240);
  })).toString()) + ')(' + JSON.stringify(LENS) + ')');
}

// After the last thing moves, the loop must stop by itself. Answers the milliseconds it took, or -1.
async function settles(page, act, stopped) {
  await page.js(act);
  const began = Date.now();
  try { await page.until(stopped, 20000); return Date.now() - began; } catch { return -1; }
}

function sheetHtml(key) {
  const safe = String(key || '').replace(/[^a-z0-9]/g, '');
  const frames = SHEET.map(([id, , slot, n]) => '<iframe title="' + id + '" src="/orb?id=' + id + '&test' + ownOf(slot, n) + '&__render=' + safe + '"></iframe>').join('');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Small orbs</title><style>html,body{margin:0;background:#1b2a3a;overflow:hidden}' +
    '.row{display:flex;padding:' + SMALL.gap + 'px}iframe{width:' + SMALL.width + 'px;height:' + SMALL.height + 'px;border:0}</style></head><body><div class="row">' + frames + '</div></body></html>';
}

async function smallOrbs(kit) {
  kit.route('GET /__render/sheet', url => sheetHtml(url.searchParams.get('__render')));
  const page = await kit.open({ path: '/__render/sheet', width: SHEET.length * SMALL.width + 2 * SMALL.gap, height: SMALL.height + 2 * SMALL.gap, inject: [kit.shell({}), OWN_SCRIPT] });
  await page.until("[...document.querySelectorAll('iframe')].every(f => f.contentDocument && f.contentDocument.querySelector('#title') && f.contentDocument.querySelector('#title').textContent)");
  await page.js('(' + ((sheet => {
    document.querySelectorAll('iframe').forEach((f, i) => {
      const shell = f.contentWindow.__render, s = sheet[i][1];
      if (s === 'listening') { shell.emit('listening', true); shell.emit('word', [5, 8, 3]); } else if (s !== 'idle') shell.emit('state', s);
    });
    return true;
  }).toString()) + ')(' + JSON.stringify(SHEET) + ')');
  await page.wait(900);
  const shot = await page.shot('orb-small.png');
  const glows = await page.js("[...document.querySelectorAll('iframe')].map(f => " + glowIn('f.contentWindow') + ')');
  page.close();
  const problems = SHEET.map(([, state], i) => glowProblem(state, glows[i])).filter(Boolean);
  if (problems.length) kit.fail('On the small orbs, ' + problems.join('; ') + '.');
  return { shot: shot.file, states: SHEET.map(s => s[1]), glows: SHEET.map(([, state], i) => ({ state, ...glows[i] })) };
}

// Runs in the page: presses the first drop, moves the pointer 30 frames to the right and down, and lets go.
function dragFirstOrb() {
  return new Promise(resolve => {
    const b = document.querySelector('.orb'), r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const fire = (type, dx, dy) => b.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 9, pointerType: 'mouse', isPrimary: true,
      button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x + dx, clientY: y + dy }));
    let f = 0;
    const step = () => {
      if (++f <= 30) { fire('pointermove', f * 6, f * 2); requestAnimationFrame(step); return; }
      fire('pointerup', 180, 60); resolve(true);
    };
    fire('pointerdown', 0, 0); requestAnimationFrame(step);
  });
}

const PICKER_DRAWN = "document.querySelectorAll('.orb canvas').length > 0 && [...document.querySelectorAll('.orb canvas')].every(c => c.width > 0)";

async function picker(kit) {
  const page = await kit.open({ path: '/?pick', width: 1180, height: 720, inject: [kit.shell({})] });
  await page.until(PICKER_DRAWN);
  const rest = await settles(page, 'true', 'frameId === 0');
  if (rest < 0) kit.fail('The picker kept drawing after everything was still.');
  const shot = await page.shot('picker.png'), drops = await page.js("document.querySelectorAll('.orb canvas').length");
  const afterDrag = await settles(page, '(' + dragFirstOrb.toString() + ')()', 'frameId === 0');
  if (afterDrag < 0) kit.fail('The picker kept drawing after an orb was dragged and let go.');
  page.close();
  return { shot: shot.file, drops, loopStopsAtRest: rest, loopStopsAfterDrag: afterDrag };
}

// A page that asks for reduced motion is told yes, before its own scripts run.
const REDUCED_MOTION = '(() => { const real = window.matchMedia.bind(window); window.matchMedia = q => (/prefers-reduced-motion:\\s*reduce/.test(q) ? ' +
  '{ matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false } : real(q)); })();';

// Runs in the home: presses the first model's drop and lets go, the way a click is. Under reduced motion the drop is
// drawn at once and no frame loop starts. Answers whether a frame was asked for, and whether the drop is drawn.
function stillPress() {
  const b = document.querySelector('.orb'), r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  const fire = type => b.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 11, pointerType: 'mouse', isPrimary: true,
    button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y }));
  fire('pointerdown');
  const during = frameId;
  fire('pointerup');
  return { during, after: frameId, drawn: [...document.querySelectorAll('canvas')].every(c => c.width > 0) };
}

// Reduced motion stops every animation, yet every drop is still drawn, and pressing one draws it at once with no loop.
async function pickerStill(kit) {
  const page = await kit.open({ path: '/?pick', width: 1180, height: 720, inject: [kit.shell({}), REDUCED_MOTION] });
  await page.until(PICKER_DRAWN);
  const paused = await page.js('paused'), press = await page.js('(' + stillPress.toString() + ')()');
  page.close();
  const ok = paused === true && press.during === 0 && press.after === 0 && press.drawn === true;
  if (!ok) kit.fail('Under reduced motion, the home\'s drops moved or were not drawn: ' + JSON.stringify({ paused, press }) + '.');
  return { paused, press };
}
// The kit holds the line (tools/render/harness.js): a page's dialogs, print, file and colour pickers and downloads, and a
// screen's calls that would show its window, are refused and reported. Nothing is tried until every guard is seen in
// place, so a missing guard fails the run without opening anything.
const PROBE = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Probe</title></head><body><input id="file" type="file">' +
  '<label for="file"><span id="pick">Pick a file</span></label><input id="color" type="color"></body></html>';
const TRIES = Object.freeze(['show', 'showInactive', 'focus', 'maximize', 'minimize', 'restore', 'setFullScreen', 'setKiosk']);
const PAGE_GUARDED = 'window.__renderGuard === true && [window.print, window.showOpenFilePicker, window.showSaveFilePicker, window.showDirectoryPicker, ' +
  'HTMLElement.prototype.click, HTMLInputElement.prototype.showPicker, EventTarget.prototype.dispatchEvent].every(f => !!f && f.__renderGuard === true)';
// What the probe expects to be refused, by the words of each report.
const REFUSALS = Object.freeze([['print', /window\.print/, 1], ['input pickers', /showPicker/, 2], ['file system pickers', /show(Open|Save)FilePicker|showDirectoryPicker/, 3],
  ['clicks on pickers', /a click on/, 4], ['window calls', /BrowserWindow\./, TRIES.length], ['downloads', /download/, 1]]);
const EXPECTED = REFUSALS.reduce((n, r) => n + r[2], 0);

// Runs in the probe page: every way it has to open a native window. A listener on each file input cancels any click
// that reaches it, a net under the guard, and notes whether the guard had cancelled the click already. Only the click
// the label passes on should reach one, already cancelled.
function tryEverything() {
  const file = document.querySelector('#file'), color = document.querySelector('#color'), loose = document.createElement('input'), seen = [];
  loose.type = 'file';   // never put in the page, where no listener on the window sees its clicks
  for (const [name, input] of [['file', file], ['loose', loose]]) input.addEventListener('click', e => { seen.push(name + (e.defaultPrevented ? ' cancelled' : ' open')); e.preventDefault(); });
  const began = performance.now(), answer = confirm('Probe');
  alert('Probe');
  const dialogMs = Math.round(performance.now() - began);
  print();
  file.showPicker(); color.showPicker();
  const files = ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker'].map(name => window[name]().then(() => 'opened', e => e.name));
  file.click(); loose.click();
  file.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  document.querySelector('#pick').click();   // a click inside the label: the label clicks the file input itself
  return Promise.all(files).then(pickers => ({ answer, dialogMs, pickers, seen }));
}

// Takes the kit's reports until there are as many as wanted or the time is up.
async function reports(kit, want, ms) {
  const got = [], end = Date.now() + ms;
  for (;;) {
    got.push(...kit.blocked());
    if (got.length >= want || Date.now() > end) return got;
    await new Promise(r => setTimeout(r, 50));
  }
}

async function lockdown(kit) {
  const { session } = require('electron');
  kit.route('GET /__render/probe', () => PROBE);
  const page = await kit.open({ path: '/__render/probe', width: 360, height: 200 }), wc = page.win.webContents;
  const prefs = typeof wc.getLastWebPreferences === 'function' ? wc.getLastWebPreferences() || {} : {};
  const ready = { dialogs: prefs.disableDialogs === true, downloads: session.defaultSession.listenerCount('will-download') > 0,
    windows: TRIES.every(m => typeof page.win[m] === 'function' && page.win[m].__renderGuard === true), page: await page.js(PAGE_GUARDED), reports: typeof kit.blocked === 'function' };
  const missing = Object.keys(ready).filter(k => !ready[k]);
  if (missing.length) {
    page.close();
    kit.fail('The probe tried nothing, because the kit has no guard for: ' + missing.join(', ') + '.');
    return { ready };
  }
  kit.blocked().forEach(sentence => kit.fail('Before the probe, ' + sentence));   // what the other steps' pages tried still fails the run
  const tried = await page.js('(' + tryEverything.toString() + ')()');
  TRIES.forEach(m => page.win[m]());
  wc.downloadURL(kit.base + '/__render/probe');
  const said = await reports(kit, EXPECTED, 8000), counts = Object.fromEntries(REFUSALS.map(([name, re]) => [name, said.filter(s => re.test(s)).length]));
  page.close();
  const wrong = [...REFUSALS.filter(([name, , n]) => counts[name] !== n).map(([name, , n]) => name + ' ' + counts[name] + ' of ' + n),
    ...(tried.answer === false && tried.dialogMs < 1000 ? [] : ['a dialog did not answer at once']), ...(tried.pickers.every(p => p === 'AbortError') ? [] : ['a file system picker opened']),
    ...(tried.seen.length === 1 && tried.seen[0] === 'file cancelled' ? [] : ['the file inputs saw ' + (tried.seen.join(', ') || 'no click')])];
  if (wrong.length || said.length !== EXPECTED) kit.fail('The kit did not refuse everything it should: ' + [...wrong, said.length + ' reports of ' + EXPECTED].join(', ') + '.');
  return { ready, tried, counts, reports: said.length };
}

// Brady's mock as his own code draws it: the same drops the parity tests hold lib/water.js to.
async function mock(kit) {
  const page = await kit.open({ path: '/voice-orb-mock', width: 1180, height: 620 });
  await page.wait(1500);
  const shot = await page.shot('mock.png');
  page.close();
  return { shot: shot.file };
}

module.exports = async function orb(kit) {
  const numbers = await bench(kit);
  const open = await openOrb(kit);
  if (open.loopStopsAtRest < 0) kit.fail('The open orb kept drawing after everything was still.');
  const rect = await rectOrb(kit);
  const model = await require('../model-shots.js').orbShots(kit, { open: OPEN, slot: OPEN_OWN.slot, number: OPEN_OWN.number, color: PALETTE[OPEN_OWN.slot], ownOf, OWN_SCRIPT });
  const small = await smallOrbs(kit), pick = await picker(kit), still = await pickerStill(kit), drawn = await mock(kit);
  return { bench: numbers, open, rect, model, small, picker: pick, reducedMotion: still, mock: drawn, lockdown: await lockdown(kit) };
};
