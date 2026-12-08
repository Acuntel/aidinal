'use strict';
// The water orb, rendered hidden (see tools/render/harness.js):
//   bench.json     300 frames of the open 540 orb being dragged while words arrive, with 5 small drops drawn beside it
//   orb-open.png   the open orb while someone talks, at the open depth Sam and Brady approve
//   orb-small.png  small orbs idle, working, done, waiting on you and listening
//   picker.png     the picker's water drops
//   mock.png       Brady's voice-orb-mock.html as his own code draws it, to set beside the others
// The bench draws its five small drops in the open orb's own page, so one page does the work of six drops each frame.
// Frames reach the harness as GPU textures there, so the timing is the page's and not the cost of copying pictures.
const BENCH = Object.freeze({ frames: 300, warmup: 60, drops: 5, size: 540, dragUntil: 240, wordEvery: 18, jsMean: 6, jsP99: 12, paintMedian: 17.5, paintMax: 50, long: 33.4 });
// main.js: an open orb's window is its size plus 48 by its size plus 78, and its glass is the size less 22.
const OPEN = Object.freeze({ width: BENCH.size + 48, height: BENCH.size + 78, glass: BENCH.size - 22 });
const SMALL = Object.freeze({ width: 230, height: 204, gap: 20 });
const SHEET = Object.freeze([['sonnet', 'idle'], ['fable', 'working'], ['opus', 'done'], ['coder', 'waiting'], ['fable', 'listening']]);
// The lengths of "put overhead and profit above tax in the summary then show me the estimate for the kitchen".
const LENS = Object.freeze([3, 8, 3, 6, 5, 3, 2, 3, 7, 4, 4, 2, 3, 8, 3, 3, 7]);
const STEP_DOWN = /^Aidinal drew the water lighter/;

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

const openPage = (kit, texture) => kit.open({ path: '/orb?id=fable&open&test', width: OPEN.width, height: OPEN.height, transparent: true, texture, inject: [kit.shell({ glass: OPEN.glass })] });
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

// The open orb while someone talks, in its own window, then left alone until its loop stops by itself.
async function openOrb(kit) {
  const page = await openPage(kit, false);
  await page.until(OPENED);
  await talk(page);
  const shot = await page.shot('orb-open.png');
  const rest = await settles(page, "window.__render.emit('listening', false); true", 'frameId === 0');
  page.close();
  return { shot: shot.file, loopStopsAtRest: rest };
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
  const frames = SHEET.map(([id]) => '<iframe title="' + id + '" src="/orb?id=' + id + '&test&__render=' + safe + '"></iframe>').join('');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Small orbs</title><style>html,body{margin:0;background:#1b2a3a;overflow:hidden}' +
    '.row{display:flex;padding:' + SMALL.gap + 'px}iframe{width:' + SMALL.width + 'px;height:' + SMALL.height + 'px;border:0}</style></head><body><div class="row">' + frames + '</div></body></html>';
}

async function smallOrbs(kit) {
  kit.route('GET /__render/sheet', url => sheetHtml(url.searchParams.get('__render')));
  const page = await kit.open({ path: '/__render/sheet', width: SHEET.length * SMALL.width + 2 * SMALL.gap, height: SMALL.height + 2 * SMALL.gap, inject: [kit.shell({})] });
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
  page.close();
  return { shot: shot.file, states: SHEET.map(s => s[1]) };
}

// Runs in the page: presses the first orb, drags it 30 frames to the right and down, and lets go.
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

async function picker(kit) {
  const page = await kit.open({ path: '/?pick', width: 1180, height: 720, inject: [kit.shell({})] });
  await page.until("document.querySelectorAll('.orb canvas').length > 0 && [...document.querySelectorAll('.orb canvas')].every(c => c.width > 0)");
  const rest = await settles(page, 'true', 'frameId === 0');
  if (rest < 0) kit.fail('The picker kept drawing after everything was still.');
  const shot = await page.shot('picker.png'), drops = await page.js("document.querySelectorAll('.orb canvas').length");
  const afterDrag = await settles(page, '(' + dragFirstOrb.toString() + ')()', 'frameId === 0');
  if (afterDrag < 0) kit.fail('The picker kept drawing after an orb was dragged and let go.');
  page.close();
  return { shot: shot.file, drops, loopStopsAtRest: rest, loopStopsAfterDrag: afterDrag };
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
  const small = await smallOrbs(kit), pick = await picker(kit);
  return { bench: numbers, open, small, picker: pick, mock: await mock(kit) };
};
