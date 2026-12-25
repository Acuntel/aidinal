'use strict';
// The terminal on a touch screen through the keyboard (TD decisions 9 to 12, TDT), rendered hidden at 390 by 844 (run it
// at --scale 3): the real phone page (phone.html with every script it loads) with an iPhone's coarse pointer first in its
// head, Claude Code 2.1.358's fullscreen shape drawn by a stand-in stream whose answer to a size post can come late and
// in pieces (window.__lag), a keyboard stand-in that can slide, and a sampler that measures every painted frame of the
// sheet's and the home's terminal: a requestAnimationFrame posts a MessageChannel message, read after that frame's paint,
// and a sample where a screen script ran between the paint and the read is dropped. Between the typing line and the view
// a hook keeps each crop and xterm for the sampler and logs each read (served as a stringified function; no terminal
// module is read by this screen). What it checks:
//   (1) the size posts that change the grid: opening 1; each keyboard round (instant twice, sliding 8 by 40 ms, a 55 px
//       bar, 3 lines typed while up, one that comes back short: 844 to 508 to 820 with the focus kept, then 844) 0; a room
//       120 px shorter and back with the keyboard down 1 each; a foot of 6 with the keyboard down 1; the same foot with
//       it up 0, then 1 after it closes
//   (2) in every painted frame: the cover's top at or below the last word row's bottom less 0.02 px; that row's bottom at
//       or above the visible bottom plus 0.5; no frame with Claude Code's top rule in sight (but while a partial repaint
//       older than 300 ms has turned the crop off, by TC's design); no frame cropped with the cover hidden; the box's
//       scroll within 0.5 px of the crop's target while cropped
//   (3) the gap from the last row to Covort's box the same within 1 px on both sides of each keyboard toggle, and 0 px of
//       motion between two frames with no screen change
//   (4) a redraw in 3 pieces 120 and 150 ms late after the room comes back and after a reserve change: no words under the
//       cover in any frame
//   (5) a partial repaint after 9 s of quiet: 150 ms keeps the crop in every frame; 450 ms turns it off 300 ms (within 17)
//       after the first look that missed the box
//   (6) xterm's rows against the text layer's rows: 0 px apart at 39, 50 and 60 rows
//   (7) the fade at the terminal's top: the frame's ::before absolute, top 0, 10 px tall, the frame's padding edge on the
//       box's top within 0.5, at rest and with the box scrolled 319 px; in the picture, with a row cut 7 px by the box's
//       top, each device row of the box's top 10 px over the text columns within (y / 10) of the same row with the band
//       hidden plus 8, and that row really cut (over 60 from the ground somewhere with the band hidden)
//   (8) short sessions (Claude Code's header and a short transcript, then blank rows down to its box; TD review, lead
//       call): with the keyboard up the header's own session shows from the top ("Worked for" in view, the box not
//       scrolled), and one longer than the room rests its last line right above Covort's box (8 px, within 1), the blank
//       rows under the visible bottom; and in every painted frame, while the box is scrolled at all, no band of blank
//       rows between the last row with words and the visible bottom (more than 1.5 px)
//   (9) the text layer scrolled 2 rows into the history (the normal shape, its scrollback) with the keyboard up while
//       Claude Code's spinner writes every 150 ms: the box's scroll stays at its rest in every painted frame, the layer
//       stays where the finger left it, and back at the newest line the box is still at that rest
// Pictures to look at: td-sheet-idle.png (the crop at rest, the last line 8 px above the box), td-sheet-kbup.png and
// td-home-kbup.png (the keyboard up: the last line right above Covort's box, no rule, the top row faded),
// td-sheet-kbdown.png (the keyboard down after a round: the same lines in the same place as idle), td-sheet-midway.png (a
// redraw in pieces after the room comes back, mid-way: no rule, no words hidden), td-home-idle.png,
// td-fade-band.png / td-fade-none.png (the cut row with and without the band), td-sheet-brief-kbup.png (a new session's
// header with the keyboard up, from the top), td-sheet-half-kbup.png and td-home-half-kbup.png (a short session longer
// than the room: "Worked for" right above Covort's box) and td-sheet-layer-up.png (the layer 2 rows up while the
// spinner writes: the box where it was). Every name, path and number is made up; nothing leaves this computer.
const fs = require('fs');
const path = require('path');
const TC = require('./tc-term');

const P = TC.parts;
const ROOT = path.join(__dirname, '..', '..', '..');
const PAGE = '/phone-td';
const WIDTH = 390, HEIGHT = 844, KB = 336, BAR_PX = 55, SHORT_PX = 24;
const SHEET = '.sheet', HOME = '[data-part="chat"]';
const QUIET_MS = 9000;            // no write for this long before a partial repaint
const KEEP_MS = 300, FRAME_SLACK_MS = 17;
const CUT_PX = 7, BAND_PX = 10, BAND_SLACK = 8, CUT_SEEN = 60;
const GROUND = Object.freeze([0x06, 0x0a, 0x09]);   // the terminal's ground, #060a09, as R, G, B

// ---------- the screens (node side) ----------
const E = '\x1b[';
const paint = (code, s) => `${E}${code}m${s}${E}0m`;
const GRAY = '90', DIM = '2', GREEN = '32', ORANGE = '38;5;173';
const NB = '\u00a0';
const HEADER = ['', '           Claude Code v2.1.358', ' \u2590\u259b\u2588\u2588\u2588\u259c\u258c   Opus 5.6 with xhigh effort', '\u259d\u259c\u2588\u2588\u2588\u2588\u2588\u259b\u2598  Example Plan',
  ' \u2598\u2598 \u259d\u259d   ~\\estimates', ''];
const SAID = ['\u276f Wire the quantities to the room size, then the tax', '', `${paint(GREEN, '\u25cf')} Read(lib/estimate/rooms.js)`, '  \u23bf  Read 182 lines', '',
  '\u25cf Quantities now come from each room, and the tax is taken once on the summed materials.', ''];
const TAILS = { worked: [paint(GRAY, '\u273b Worked for 2m 13s')], working: [`${paint(ORANGE, '\u273b')} Working\u2026 ${paint(DIM, '(12s \u00b7 esc to interrupt)')}`] };
const cutTo = (s, cols) => { let out = '', seen = 0; for (const part of s.split(/(\x1b\[[0-9;]*m)/)) { if (/^\x1b\[/.test(part)) { out += part; continue; } const t = [...part].slice(0, Math.max(0, cols - seen)); out += t.join(''); seen += t.length; } return out; };
const wrapTo = (s, cols) => (s.includes('\x1b') || [...s].length <= cols ? [cutTo(s, cols)] : [[...s].slice(0, cols).join(''), ...wrapTo(`  ${[...s].slice(cols).join('')}`, cols)]);

// Claude Code's fullscreen screen at a grid: the transcript (reaching the box, or blank rows under it when shorter than
// the room), then its foot (the top rule, the prompt row with a no-break space after the mark, the bottom rule, the
// status row with a made-up "$0.42" and the mode line, and any extra rows); normal: the normal shape instead, every line
// written into the normal buffer so the earlier ones scroll into its history, the box right after the transcript.
// o: {tail, history, extra, said, normal}; said: false leaves out the exchange (a new session's header alone)
function tdScreen(o) {
  const cols = Math.max(20, o.cols | 0), rows = Math.max(8, o.rows | 0);
  const rule = paint(GRAY, '\u2500'.repeat(cols));
  const foot = [rule, `\u276f${NB}${paint(DIM, 'Try "fix typecheck errors"')}`, rule, '  Sonnet 5  12.4k tokens  $0.42', paint(GRAY, '  \u23f5\u23f5 bypass permissions on'), ...(o.extra || [])].map(l => cutTo(l, cols));
  const history = Array.from({ length: o.history | 0 }, (_, i) => `  earlier output line ${i + 1}`);
  const said = [...HEADER, ...history, ...(o.said === false ? [] : SAID), ...(TAILS[o.tail] || [])].flatMap(l => wrapTo(l, cols));
  if (o.normal) return `${E}?25l${E}?1049l${E}H${E}2J${E}3J${[...said, ...foot].join('\r\n')}${E}${rows - foot.length + 2};3H`;
  const room = rows - foot.length, top = said.slice(Math.max(0, said.length - room));
  const lines = [...top, ...Array(Math.max(0, room - top.length)).fill(''), ...foot];
  return `${E}?25l${E}?1049h${E}H${E}2J${lines.join('\r\n')}${E}${room + 2};3H`;
}

// ---------- in the page, before its own scripts ----------

// The terminal stream as a stand-in whose answer to a size post comes window.__lag.resize ms later and Claude Code's
// redraw window.__lag.data ms after that, in window.__lag.split pieces window.__lag.gap ms apart; window.__tc to change
// the screen, write raw bytes, or read the grid; a keyboard of px that can slide. Each size post is logged with the
// step it was made in; one that asks for the grid already held (the 20 s renewal) changes nothing, as a pty resized to
// its own size does not redraw. Every write and keyboard step marks the frame being sampled as one a script changed.
function standIns(computer) {
  const grids = {}, live = new Map(), realFetch = window.fetch.bind(window);
  const st = { o1: { tail: 'worked', history: 40 }, main: { tail: 'worked', history: 40 } };
  window.__render = Object.assign(window.__render || {}, { sizes: [], keys: [], streams: [], redraws: [], raws: [] });
  window.__lag = { resize: 20, data: 20, split: 1, gap: 16 };
  const touch = () => { window.__seq = (window.__seq || 0) + 1; };
  const gridOf = orb => grids[orb] || computer[orb];
  const draw = async orb => (await realFetch(`/__td/screen?${new URLSearchParams({ ...gridOf(orb), o: JSON.stringify(st[orb]) })}`)).text();
  const chunks = (d, n) => { const k = Math.max(1, n | 0), size = Math.ceil(d.length / k); return Array.from({ length: k }, (_, i) => d.slice(i * size, (i + 1) * size)).filter(Boolean); };
  async function deliver(src, d, why) {
    const parts = why === 'set' ? [d] : chunks(d, window.__lag.split);
    window.__render.redraws.push({ orb: src.orb, why, at: performance.now(), parts: parts.length, step: window.__step || '' });
    for (let i = 0; i < parts.length; i += 1) { if (i) await new Promise(r => setTimeout(r, window.__lag.gap)); src.emit('data', { d: parts[i] }); }
  }
  async function redraw(orb, why) { const src = live.get(orb); if (src) await deliver(src, await draw(orb), why); }
  class TermSource extends EventTarget {
    constructor(url) {
      super();
      this.url = url; this.readyState = 0;
      this.orb = decodeURIComponent((/\/api\/phone\/orb\/([^/]+)\/term/.exec(url) || [])[1] || '');
      window.__render.streams.push({ orb: this.orb, url });
      live.set(this.orb, this);
      setTimeout(async () => {
        this.readyState = 1;
        const g = gridOf(this.orb);
        this.emit('replay', { data: await draw(this.orb), running: true, startedAt: 1, ended: 0, cols: g.cols, rows: g.rows });
        this.emit('meter', { v: 1, live: true, model: 'Opus 5.6', tokens: 151348, effort: 'xhigh', context: 15 });
      }, 30);
    }
    emit(name, data) { touch(); this.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(data) })); }
    close() { this.readyState = 2; if (live.get(this.orb) === this) live.delete(this.orb); }
  }
  const RealSource = window.EventSource;
  window.EventSource = function EventSource(url, opts) { return /\/api\/phone\/orb\/[^/]+\/term(\?|$)/.test(String(url)) ? new TermSource(String(url)) : new RealSource(url, opts); };
  window.fetch = async (url, init) => {
    const res = await realFetch(url, init);
    const m = /\/api\/phone\/orb\/([^/]+)\/(size|keys)$/.exec(String(url));
    if (!m || !init || !init.body) return res;
    const orb = decodeURIComponent(m[1]), body = JSON.parse(init.body);
    if (m[2] === 'keys') { window.__render.keys.push({ orb, d: body.d, at: performance.now() }); return res; }
    window.__render.sizes.push({ orb, ...body, at: Math.round(performance.now()), step: window.__step || '' });
    const held = gridOf(orb);
    if (!body.cols || (held.cols === body.cols && held.rows === body.rows)) return res;
    grids[orb] = { cols: body.cols, rows: body.rows };
    const s = live.get(orb);
    if (s) setTimeout(() => { s.emit('resize', { cols: body.cols, rows: body.rows }); setTimeout(async () => deliver(s, await draw(orb), 'resize'), window.__lag.data); }, window.__lag.resize);
    return res;
  };
  window.__tc = {
    set: (orb, next) => { st[orb] = { ...next }; return redraw(orb, 'set').then(() => true); },
    raw: (orb, d) => { const s = live.get(orb); window.__render.raws.push({ orb, at: performance.now(), step: window.__step || '' }); if (s) s.emit('data', { d }); return Boolean(s); },
    grid: orb => ({ ...gridOf(orb) }),
  };
  const vv = new EventTarget();
  let kb = 0;
  Object.defineProperties(vv, { height: { get: () => window.innerHeight - kb }, width: { get: () => window.innerWidth }, offsetTop: { get: () => 0 }, offsetLeft: { get: () => 0 }, scale: { get: () => 1 } });
  Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => vv });
  const setKb = px => {
    touch();
    kb = px;
    let pad = document.getElementById('render-keyboard');
    if (!pad) { pad = document.createElement('div'); pad.id = 'render-keyboard'; document.body.append(pad); }
    pad.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${px}px;z-index:99;background:linear-gradient(#2c3035,#232629);border-top:1px solid #3a3f44`;
    pad.hidden = !px;
    vv.dispatchEvent(new Event('resize'));
  };
  // steps > 1: the keyboard slides, a visual viewport resize every `every` ms (as a phone may say it on the way)
  window.__keyboard = (px, o) => {
    const steps = (o && o.steps) || 1, every = (o && o.every) || 16, from = kb;
    if (steps === 1) { setKb(px); return; }
    for (let i = 1; i <= steps; i += 1) setTimeout(() => setKb(Math.round(from + ((px - from) * i) / steps)), every * (i - 1));
  };
}

// The sampler: after each frame is painted (a message posted from requestAnimationFrame), the numbers of each view.
function sampler() {
  window.__frames = [];
  window.__step = '';
  window.__sampling = false;
  const r2 = v => Math.round(v * 100) / 100;
  // a short signature of what xterm shows, so two frames with no screen change can be told apart from two with one
  const sigOf = texts => { let h = 0; for (const t of texts) for (let i = 0; i < t.length; i += 1) h = (h * 31 + t.charCodeAt(i)) | 0; return `${texts.length}:${h}`; };
  function one(sel, orb) {
    const root = document.querySelector(sel), view = root && root.querySelector('.term-view');
    if (!view) return null;
    const box = view.querySelector('.term-box'), b = box.getBoundingClientRect(), cs = getComputedStyle(box);
    const padB = parseFloat(cs.paddingBottom);
    const divs = [...view.querySelectorAll('.xterm-rows > div')], texts = divs.map(d => d.textContent.replace(/\u00a0/g, ' '));
    let rule = -1;
    for (let i = texts.length - 2; i >= 0 && rule < 0; i -= 1) if (/^\u2500{10,}\s*$/.test(texts[i]) && /^[\u276f!]/.test(texts[i + 1])) rule = i;
    let last = -1;
    for (let i = (rule >= 0 ? rule : texts.length) - 1; i >= 0 && last < 0; i -= 1) if (/\S/.test(texts[i])) last = i;
    const cover = view.querySelector('.term-crop'), coverOn = Boolean(cover) && !cover.hidden && getComputedStyle(cover).display !== 'none';
    const c = coverOn ? cover.getBoundingClientRect() : null, crop = (window.__crops || {})[orb];
    const compose = view.querySelector('.term-compose'), cr = compose ? compose.getBoundingClientRect() : null;
    const lastR = last >= 0 ? divs[last].getBoundingClientRect() : null, ruleR = rule >= 0 ? divs[rule].getBoundingClientRect() : null;
    const clip = b.top + box.clientTop + box.clientHeight;
    return {
      rows: texts.length, rule, last, lastText: last >= 0 ? texts[last].trim().slice(0, 28) : '', sig: sigOf(texts),
      lastBottom: lastR ? r2(lastR.bottom) : null, ruleTop: ruleR ? r2(ruleR.top) : null, coverTop: c ? r2(c.top) : null,
      cropped: view.classList.contains('is-cropped'), waits: view.classList.contains('waits'),
      scroll: r2(box.scrollTop), target: crop ? crop.target() : null, clip: r2(clip), visible: r2(clip - padB), room: r2(box.clientHeight),
      composeTop: cr ? r2(cr.top) : null, grid: window.__tc ? window.__tc.grid(orb) : null, kb: document.documentElement.dataset.keyboard || '',
      layer: r2((view.querySelector('.term-text') || { scrollTop: 0 }).scrollTop),
    };
  }
  const tick = () => requestAnimationFrame(t => {
    if (!window.__sampling) return;
    const ch = new MessageChannel(), seq = window.__seq;
    ch.port1.onmessage = () => { window.__frames.push({ t: Math.round(performance.now()), raf: Math.round(t), step: window.__step, dirty: window.__seq !== seq, sheet: one('.sheet', 'o1'), home: one('[data-part="chat"]', 'main') }); };
    ch.port2.postMessage(0);
    tick();
  });
  window.__startSampling = () => { window.__frames = []; window.__sampling = true; tick(); };
  window.__stopSampling = () => { window.__sampling = false; };
}

// Between the typing line and the view: the typing line held unsteady while window.__tcSteady is false; each crop's
// instance and xterm kept for the sampler, and each read the crop hands the view logged with its time.
function hook() {
  const realF = window.AidinalPhoneTermField, realC = window.AidinalPhoneTermCrop;
  window.__crops = {};
  window.__terms = {};
  window.__reads = [];
  window.AidinalPhoneTermField = Object.freeze({ ...realF, createTermField(o) { const f = realF.createTermField(o); return { ...f, steady: () => window.__tcSteady !== false && f.steady() }; } });
  window.AidinalPhoneTermCrop = Object.freeze({ ...realC, createCrop(o) {
    const told = o.onRead;
    const onRead = read => { window.__reads.push({ orb: o.orb, at: performance.now(), box: Boolean(read && read.box), cropped: Boolean(read && read.cropped), step: window.__step || '' }); if (typeof told === 'function') told(read); };
    const c = realC.createCrop({ ...o, onRead });
    window.__crops[o.orb] = c;
    window.__terms[o.orb] = o.term;
    return c;
  } });
}

// The real page with the coarse pointer, the stand-ins and the sampler first in its head, and the hook between the
// typing line and the view (the page itself loads every terminal module, once).
function pageCopy() {
  const page = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  const join = /(<script src="\/web\/phone-term-field\.js"><\/script>)(\r?\n<script src="\/web\/phone-term\.js"><\/script>)/;
  if (!join.test(page)) return { status: 500, type: 'text/plain', body: 'phone.html no longer loads the typing line right before the view, as this screen expects.' };
  const head = [[P.coarse, ''], [standIns, JSON.stringify(P.COMPUTER)], [sampler, '']].map(([fn, a]) => `<script>(${fn.toString()})(${a});</script>`).join('');
  return page.replace(join, (m, field, view) => `${field}<script src="/__td/hook.js"></script>${view}`).replace(/<head>/i, m => m + head);
}

// ---------- the harness's side ----------

const set = (orb, o) => `window.__tc.set(${JSON.stringify(orb)}, ${JSON.stringify(o)})`;
const step = name => `(window.__step = ${JSON.stringify(name)}, window.__seq = (window.__seq || 0) + 1, true)`;
// typed as a key is: inside a frame's input phase (a requestAnimationFrame callback), so layout, the ResizeObserver and
// the paint of that same frame follow it, and the sampler never measures a state that was not painted
const typeIn = (part, words) => `(window.__seq = (window.__seq || 0) + 1, requestAnimationFrame(() => { const a = document.querySelector(${JSON.stringify(`${part} .term-compose-box`)}); a.value = ${JSON.stringify(words)};
  a.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' })); }), true)`;
const lag = o => `(Object.assign(window.__lag, ${JSON.stringify(o)}), true)`;
const IDLE = Object.freeze({ tail: 'worked', history: 40 });
const FOOT6 = Object.freeze({ ...IDLE, extra: ['  A notification from Claude Code'] });
// short sessions: a new one's header and "Worked for" alone (fits any room), and one longer than the keyboard's room
// but shorter than the resting one (blank rows between its last line and Claude Code's box); the normal shape working
const BRIEF = Object.freeze({ tail: 'worked', history: 0, said: false });
const HALF = Object.freeze({ tail: 'worked', history: 8 });
const NORMAL = Object.freeze({ tail: 'working', history: 40, normal: true });
const LAYER_ROWS = 2, STREAM_MS = 150;

async function openPart(kit, part, orb) {
  const page = P.told(await kit.open({ path: PAGE, width: WIDTH, height: HEIGHT, background: '#0a0f0e' }));
  const tab = part === SHEET ? '.sheet [data-act="tab"][data-tab="term"]' : '[data-act="main-tab"][data-tab="term"]';
  if (part === SHEET) {
    await page.until("document.getElementById('app').dataset.mode === 'online' && document.querySelectorAll('[data-act=\"orb\"]').length >= 1");
    await page.js(`localStorage.setItem('aidinal-phone-tab', 'term'); document.querySelector('[data-act="orb"][data-orb="0"]').click(); true`);
  } else await page.until("document.getElementById('app').dataset.mode === 'online'");
  await page.until(`!!document.querySelector(${JSON.stringify(tab)})`);
  await page.js(`window.__startSampling(); ${step('open')}; document.querySelector(${JSON.stringify(tab)}).click(); true`);
  await page.until(`(() => { const s = window.__render.sizes.filter(x => x.orb === ${JSON.stringify(orb)}).slice(-1)[0], v = document.querySelector(${JSON.stringify(`${part} .term-view`)}), r = v && v.querySelector('.xterm-rows');
    return Boolean(s && s.cols && r && r.children.length === s.rows && v.classList.contains('is-cropped')); })()`, 20000);
  return page;
}

// A keyboard round: Covort's box focused as a tap focuses it, the keyboard up, three lines typed (type), the keyboard
// down and a blur. slide: {steps, every}; px: the keyboard's height; short: up, then back short of the window by
// SHORT_PX with the focus kept, then the whole window.
async function keyboardRound(page, part, tag, o = {}) {
  const sel = JSON.stringify(`${part} .term-compose-box`), slide = JSON.stringify(o.slide || {}), px = o.px || KB;
  await page.js(`${step(`${tag}focus`)}; document.querySelector(${sel}).focus({ preventScroll: true }); true`);
  await page.wait(400);
  await page.js(`${step(`${tag}kb-up`)}; window.__keyboard(${px}, ${slide}); true`);
  await page.wait(o.hold || 1500);
  if (o.shot) o.shots.push((await page.shot(o.shot)).file);
  if (o.type) {
    for (const [i, words] of [['1', 'Price the walls'], ['2', 'Price the walls\nthen the drying'], ['3', 'Price the walls\nthen the drying\nthen the summary']]) {
      await page.js(`${step(`${tag}type${i}`)}; ${typeIn(part, words)}`);
      await page.wait(500);
    }
    await page.js(`${step(`${tag}clear`)}; ${typeIn(part, '')}`);
    await page.wait(500);
  }
  if (o.short) {
    await page.js(`${step(`${tag}kb-short`)}; window.__keyboard(${SHORT_PX}); true`);
    await page.wait(1200);
  }
  await page.js(`${step(`${tag}kb-down`)}; window.__keyboard(0, ${slide}); true`);
  await page.wait(o.short ? 1200 : 400);
  await page.js(`${step(`${tag}blur`)}; document.activeElement && document.activeElement.blur(); true`);
  await page.wait(o.hold || 1500);
}

const ROUNDS = Object.freeze([['r1-', { type: true }], ['r2-', {}], ['slide-', { slide: { steps: 8, every: 40 } }], ['bar-', { px: BAR_PX }], ['short-', { short: true }]]);

// (8) A keyboard round on a short session: the screen set first (keyboard down), then a round with a shot while it is up.
async function shortRound(page, part, orb, tag, screen, shots, file) {
  await page.js(step(`${tag}set`));
  await page.js(set(orb, screen));
  await page.wait(1500);
  await keyboardRound(page, part, tag, { shots, shot: file });
}

// (9) Where the box, its rest and the text layer are, and xterm's viewport against its newest line.
const layerNow = `(() => {
  const v = document.querySelector('.sheet .term-view'), b = v.querySelector('.term-box'), l = v.querySelector('.term-text'), row = l.querySelector('.tt-row'), t = window.__terms.o1.buffer.active;
  return { box: b.scrollTop, target: window.__crops.o1.target(), layer: l.scrollTop, layerMost: l.scrollHeight - l.clientHeight, pitch: row ? row.getBoundingClientRect().height : 0,
    baseY: t.baseY, viewportY: t.viewportY, normal: t.type === 'normal', writes: window.__render.raws.filter(r => r.step === 'layer-up').length };
})()`;
// The spinner's row rewritten every STREAM_MS (a data event each time, as Claude Code's spinner sends), the cursor put
// back on the prompt row; window.__stopStream ends it.
const streamOn = `(() => {
  const g = window.__tc.grid('o1'), tail = g.rows - 5, esc = String.fromCharCode(27);
  let n = 12;
  const id = setInterval(() => { n += 1; window.__tc.raw('o1', esc + '[' + tail + ';1H' + esc + '[2K\u273b Working\u2026 (' + n + 's \u00b7 esc to interrupt)' + esc + '[' + (tail + 2) + ';3H'); }, ${STREAM_MS});
  window.__stopStream = () => clearInterval(id);
  return true;
})()`;

// (9) The normal shape with the keyboard up and Claude Code working: the text layer scrolled LAYER_ROWS rows into the
// history as a finger would, then back to the newest line, then quiet.
async function layerSteps(page, shots) {
  const sel = JSON.stringify('.sheet .term-compose-box'), out = {};
  await page.js(`${step('layer-focus')}; document.querySelector(${sel}).focus({ preventScroll: true }); window.__keyboard(${KB}); true`);
  await page.wait(800);
  await page.js(step('layer-normal'));
  await page.js(set('o1', NORMAL));
  await page.wait(1200);
  await page.js(streamOn);
  await page.wait(900);
  await page.js(step('layer-rest'));
  await page.wait(600);
  out.before = await page.js(layerNow);
  await page.js(`${step('layer-up')}; (() => { const l = document.querySelector('.sheet .term-text'), p = l.querySelector('.tt-row').getBoundingClientRect().height; l.scrollTop -= ${LAYER_ROWS} * p; return true; })()`);
  await page.wait(1500);
  out.up = await page.js(layerNow);
  shots.push((await page.shot('td-sheet-layer-up.png')).file);
  await page.js(`${step('layer-foot')}; (() => { const l = document.querySelector('.sheet .term-text'); l.scrollTop = l.scrollHeight; return true; })()`);
  await page.wait(1200);
  out.foot = await page.js(layerNow);
  await page.js(`${step('layer-quiet')}; window.__stopStream(); true`);
  await page.wait(800);
  out.quiet = await page.js(layerNow);
  await page.js(`${step('layer-down')}; window.__keyboard(0); document.activeElement && document.activeElement.blur(); true`);
  await page.wait(800);
  await page.js(step('layer-idle'));
  await page.js(set('o1', IDLE));
  await page.wait(1500);
  return out;
}

// The room made 120 px shorter with the keyboard down (as the page may make it), then given back.
async function roomSteps(page, tag) {
  await page.js(`${step(`${tag}room-smaller`)}; document.querySelector('.sheet').style.setProperty('height', 'calc(var(--vvh, 100dvh) - 120px)'); true`);
  await page.wait(1500);
  await page.js(`${step(`${tag}room-back`)}; document.querySelector('.sheet').style.removeProperty('height'); true`);
  await page.wait(1500);
}

// A foot of 6 (a notification row): with the keyboard down it grows the reserve after 1500 ms; with it up it waits
// until it closes. Then back to 5, which shrinks it after 8 s.
async function footSteps(page, tag, keyboard) {
  const sel = JSON.stringify('.sheet .term-compose-box');
  if (keyboard) {
    await page.js(`${step(`${tag}focus`)}; document.querySelector(${sel}).focus({ preventScroll: true }); window.__keyboard(${KB}); true`);
    await page.wait(600);
  }
  await page.js(step(`${tag}foot6`));
  await page.js(set('o1', FOOT6));
  await page.wait(keyboard ? 3000 : 2600);
  if (keyboard) {
    await page.js(`${step(`${tag}down`)}; window.__keyboard(0); document.activeElement && document.activeElement.blur(); true`);
    await page.wait(2600);
  }
  await page.js(step(`${tag}foot5`));
  await page.js(set('o1', IDLE));
  await page.wait(9500);
}

// A partial repaint after a quiet spell: Claude Code's bottom rule erased for ms, then the screen drawn whole again.
async function partialSteps(page) {
  for (const [name, ms] of [['partial-150', 150], ['partial-450', 450]]) {
    await page.js(step(`${name}-quiet`));
    await page.wait(QUIET_MS);
    const g = await page.js("window.__tc.grid('o1')");
    await page.js(`${step(name)}; window.__tc.raw('o1', ${JSON.stringify(`${E}${g.rows - 2};1H${E}2K${E}${g.rows - 3};3H`)})`);
    await page.wait(ms);
    await page.js(step(`${name}-back`));
    await page.js(set('o1', IDLE));
    await page.wait(900);
  }
}

// The drawn rows against the text layer's rows: their tops, at this scale.
const pitchCheck = sel => `(() => {
  const v = document.querySelector(${JSON.stringify(sel)} + ' .term-view'), xr = [...v.querySelectorAll('.xterm-rows > div')], tr = [...v.querySelectorAll('.term-text .tt-row')];
  const n = Math.min(xr.length, tr.length), diffs = Array.from({ length: n }, (_, i) => xr[i].getBoundingClientRect().top - tr[i].getBoundingClientRect().top);
  return { rows: xr.length, layerRows: tr.length, maxAbsDiff: Math.max(...diffs.map(Math.abs)) };
})()`;

// The fade's box and the frame's padding edge against the box's top; scrolled: the box's scroll set first.
const bandNow = (part, scrolled) => `(() => {
  const v = document.querySelector(${JSON.stringify(`${part} .term-view`)}), f = v.querySelector('.term-frame'), b = v.querySelector('.term-box');
  ${scrolled === undefined ? '' : `b.scrollTop = ${scrolled};`}
  const cs = getComputedStyle(f, '::before'), fr = f.getBoundingClientRect(), br = b.getBoundingClientRect();
  return { position: cs.position, top: cs.top, height: cs.height, z: cs.zIndex, padEdge: fr.top + f.clientTop, boxTop: br.top, scroll: b.scrollTop, frameLeft: fr.left, frameRight: fr.right };
})()`;

// Puts a row of words cut CUT_PX by the box's top: the box scrolled (as a finger scrolls it up, well short of the crop's
// rest, so the view does not follow back) until that row's top lies that far above the box's top. FOLLOW_MARGIN: more
// than the view's 12 px follow distance.
const FOLLOW_MARGIN = 20;
const cutRow = (part, orb) => `(() => {
  const v = document.querySelector(${JSON.stringify(`${part} .term-view`)}), b = v.querySelector('.term-box'), rows = [...v.querySelectorAll('.xterm-rows > div')];
  const top = () => b.getBoundingClientRect().top + b.clientTop, inBox = r => r.getBoundingClientRect().top - top() + b.scrollTop;
  const most = window.__crops[${JSON.stringify(orb)}].target() - ${FOLLOW_MARGIN};
  const words = rows.filter(r => /[a-z]{4}/.test(r.textContent) && inBox(r) + ${CUT_PX} <= most);
  const row = words[words.length - 1];
  b.scrollTop = inBox(row) + ${CUT_PX};
  return rows.indexOf(row);
})()`;
// Where that row and the box are now.
const cutSeen = (part, k) => `(() => {
  const v = document.querySelector(${JSON.stringify(`${part} .term-view`)}), b = v.querySelector('.term-box'), row = v.querySelectorAll('.xterm-rows > div')[${k}];
  const top = b.getBoundingClientRect().top + b.clientTop, fr = v.querySelector('.term-frame').getBoundingClientRect();
  const f = v.querySelector('.term-frame'), side = f.clientLeft;   // the text columns start at the frame's padding box
  return { row: ${k}, text: row.textContent.trim().slice(0, 30), rowTop: row.getBoundingClientRect().top - top, boxTop: top, scroll: b.scrollTop, frameLeft: fr.left + side, frameRight: fr.right - side };
})()`;

// Each device row of the box's top BAND_PX over the text columns (the frame's padding box less its 8 px padding and the
// box's 1 px): the largest channel difference from the ground.
function bandRows(file, seen, scale) {
  const { nativeImage } = require('electron');   // loaded here only, inside the harness
  const img = nativeImage.createFromPath(file), { width } = img.getSize(), bmp = img.toBitmap();
  const y0 = Math.round(seen.boxTop * scale), x0 = Math.round((seen.frameLeft + 9) * scale), x1 = Math.round((seen.frameRight - 9) * scale);
  return Array.from({ length: Math.round(BAND_PX * scale) }, (_, i) => {
    let most = 0;
    for (let x = x0; x < x1; x += 1) {
      const at = ((y0 + i) * width + x) * 4;   // BGRA
      most = Math.max(most, Math.abs(bmp[at + 2] - GROUND[0]), Math.abs(bmp[at + 1] - GROUND[1]), Math.abs(bmp[at] - GROUND[2]));
    }
    return { y: (i + 0.5) / scale, most };
  });
}

// (7): the fade's CSS at rest and scrolled 319 px with the keyboard up, then the picture of a cut row with and without it.
async function fadeSteps(kit, page, shots) {
  const out = { rest: await page.js(bandNow(SHEET)) };
  await page.js(`${step('fade-focus')}; document.querySelector('.sheet .term-compose-box').focus({ preventScroll: true }); window.__keyboard(${KB}); true`);
  await page.wait(1200);
  await page.js(step('fade-scrolled'));
  out.scrolled = await page.js(bandNow(SHEET, 319));
  await page.wait(300);
  const k = await page.js(cutRow(SHEET, 'o1'));
  await page.wait(600);
  out.cut = await page.js(cutSeen(SHEET, k));
  shots.push((await page.shot('td-fade-band.png')).file);
  await page.js("(() => { const s = document.createElement('style'); s.id = 'td-no-band'; s.textContent = '.term-view.has-compose .term-frame::before{display:none}'; document.head.append(s); return true; })()");
  await page.wait(400);
  shots.push((await page.shot('td-fade-none.png')).file);
  await page.js("(() => { document.getElementById('td-no-band').remove(); return true; })()");
  const band = bandRows(path.join(kit.out, 'td-fade-band.png'), out.cut, kit.scale), none = bandRows(path.join(kit.out, 'td-fade-none.png'), out.cut, kit.scale);
  out.rowsCompared = band.map((b, i) => ({ y: Math.round(b.y * 1000) / 1000, band: b.most, none: none[i].most, limit: Math.round(((b.y / BAND_PX) * none[i].most + BAND_SLACK) * 100) / 100 }));
  await page.js(`${step('fade-done')}; (() => { const b = document.querySelector('.sheet .term-box'); b.scrollTop = window.__crops.o1.target(); b.dispatchEvent(new Event('scroll')); return true; })()`);
  await page.js(`window.__keyboard(0); document.activeElement && document.activeElement.blur(); true`);
  await page.wait(1500);
  for (const [name, m] of [['at rest', out.rest], ['scrolled 319 px', out.scrolled]]) {
    if (m.position !== 'absolute' || m.top !== '0px' || m.height !== '10px' || Math.abs(m.padEdge - m.boxTop) > 0.5) kit.fail(`(7) the fade ${name}: not the frame's 10 px band on the box's top: ${JSON.stringify(m)}.`);
  }
  if (Math.abs(out.scrolled.scroll - 319) > 0.5) kit.fail(`(7) the box could not be scrolled 319 px with the keyboard up: ${out.scrolled.scroll}.`);
  if (Math.abs(out.cut.rowTop + CUT_PX) > 0.5) kit.fail(`(7) the row is not cut ${CUT_PX} px by the box's top: ${JSON.stringify(out.cut)}.`);
  const over = out.rowsCompared.filter(r => r.band > r.limit);
  if (over.length) kit.fail(`(7) the band does not fade the cut row: ${JSON.stringify(over)}.`);
  if (!out.rowsCompared.some(r => r.none > CUT_SEEN)) kit.fail(`(7) with the band hidden no row of the box's top is really cut (no glyph over ${CUT_SEEN}): ${JSON.stringify(out.rowsCompared)}.`);
  return out;
}

async function sheetSteps(kit, page, shots, out) {
  await page.js(step('idle'));
  await page.js(set('o1', IDLE));
  await page.wait(1500);
  shots.push((await page.shot('td-sheet-idle.png')).file);
  for (const [tag, o] of ROUNDS) await keyboardRound(page, SHEET, tag, { ...o, shots, shot: tag === 'r2-' ? 'td-sheet-kbup.png' : '' });
  shots.push((await page.shot('td-sheet-kbdown.png')).file);
  await shortRound(page, SHEET, 'o1', 'brief-', BRIEF, shots, 'td-sheet-brief-kbup.png');
  await shortRound(page, SHEET, 'o1', 'half-', HALF, shots, 'td-sheet-half-kbup.png');
  out.layer = await layerSteps(page, shots);
  await page.js(step('idle-again'));
  await page.js(set('o1', IDLE));
  await page.wait(1500);
  await roomSteps(page, '');
  await footSteps(page, 'down-', false);
  await footSteps(page, 'kbfoot-', true);
  await partialSteps(page);
  // a link that answers late: the size post's resize 120 ms later, Claude Code's redraw 150 ms after that in three pieces
  await page.js(lag({ resize: 120, data: 150, split: 3, gap: 30 }));
  await roomSteps(page, 'lag-');
  await footSteps(page, 'lag-', false);
  // mid-way through a redraw in pieces after the room comes back, for the picture (pieces 1.5 s apart)
  await page.js(lag({ resize: 20, data: 20, split: 3, gap: 1500 }));
  await page.js(`${step('mid-smaller')}; document.querySelector('.sheet').style.setProperty('height', 'calc(var(--vvh, 100dvh) - 120px)'); true`);
  await page.wait(4500);
  await page.js(`${step('mid-back')}; document.querySelector('.sheet').style.removeProperty('height'); true`);
  await page.wait(150 + 20 + 20 + 700);
  shots.push((await page.shot('td-sheet-midway.png')).file);
  await page.wait(3500);
  await page.js(lag({ resize: 20, data: 20, split: 1, gap: 16 }));
  out.fade = await fadeSteps(kit, page, shots);
}

// ---------- the analysis ----------

// Each painted frame of one view, judged; frames a script changed between paint and read are dropped. skip: steps whose
// frames are not judged (the box scrolled up on purpose for the fade's picture).
function analyse(frames, key, skip) {
  const per = new Map(), events = [];
  let prev = null;
  const bump = (s, k, px) => { s[k] = (s[k] || 0) + 1; if (px !== undefined) s[`${k}Max`] = Math.max(s[`${k}Max`] || 0, Math.round(px * 100) / 100); };
  for (const f of frames) {
    const m = f[key];
    if (!m || skip.test(f.step)) { prev = null; continue; }
    if (f.dirty) continue;
    const s = per.get(f.step) || { frames: 0, gapMin: Infinity, gapMax: -Infinity };
    s.frames += 1;
    const say = (kind, px) => { bump(s, kind, px); if (events.length < 300) events.push({ t: f.t, step: f.step, kind, px, m: { rows: m.rows, rule: m.rule, last: m.last, lastText: m.lastText, lastBottom: m.lastBottom, coverTop: m.coverTop, ruleTop: m.ruleTop, clip: m.clip, visible: m.visible, scroll: m.scroll, target: m.target, cropped: m.cropped } }); };
    // a partial repaint longer than 300 ms turns the crop off by TC's design, until the redraw is read again
    const offByDesign = !m.cropped && /^partial-450(-back)?$/.test(f.step);
    if (!m.cropped) bump(s, 'uncropped');
    if (m.cropped && m.coverTop === null) say('coverOffCropped');
    if (m.lastBottom !== null && m.coverTop !== null && m.coverTop < m.lastBottom - 0.02) say('wordsUnder', m.lastBottom - m.coverTop);
    if (m.lastBottom !== null && m.lastBottom > m.visible + 0.5) say('edgeCut', m.lastBottom - m.visible);
    if (!m.waits && !offByDesign && m.ruleTop !== null && m.ruleTop < m.clip - 0.5 && (m.coverTop === null || m.ruleTop < m.coverTop - 0.5)) say('ruleShows');
    if (m.cropped && m.target !== null && Math.abs(m.scroll - m.target) > 0.5) say('scrollOff', Math.abs(m.scroll - m.target));
    // (8) the box scrolled at all: its last row with words on the visible bottom, never blank rows between (TD review)
    if (m.cropped && m.scroll > 0.5 && m.lastBottom !== null && m.visible - m.lastBottom > 1.5) say('blankBand', m.visible - m.lastBottom);
    const gap = m.cropped && m.lastBottom !== null && m.composeTop !== null ? m.composeTop - m.lastBottom : null;
    if (gap !== null) { s.gapMin = Math.min(s.gapMin, gap); s.gapMax = Math.max(s.gapMax, gap); }
    // no screen change (xterm's rows and the room the same): the last row keeps its place against Covort's box (the
    // sampler's numbers are rounded to 0.01 px each)
    if (gap !== null && prev && prev.gap !== null && prev.sig === m.sig && prev.room === m.room && Math.abs(gap - prev.gap) > 0.02) say('stillMoved', Math.abs(gap - prev.gap));
    per.set(f.step, s);
    prev = { gap, sig: m.sig, room: m.room };
  }
  const steps = [...per.entries()].map(([name, s]) => ({ step: name, ...s, gapMin: Number.isFinite(s.gapMin) ? Math.round(s.gapMin * 100) / 100 : null, gapMax: Number.isFinite(s.gapMax) ? Math.round(s.gapMax * 100) / 100 : null }));
  return { steps, events };
}

// The size posts that changed the grid, per step (the 20 s renewals of the grid held are no claim).
function claimsByStep(sizes) {
  const out = {};
  sizes.forEach((s, i) => { if (i && s.cols === sizes[i - 1].cols && s.rows === sizes[i - 1].rows) return; out[s.step] = [...(out[s.step] || []), `${s.cols}x${s.rows}`]; });
  return out;
}
const countIn = (claims, re) => Object.entries(claims).filter(([k]) => re.test(k)).reduce((n, [, v]) => n + v.length, 0);
const sum = (steps, re, k) => steps.filter(s => re.test(s.step)).reduce((n, s) => n + (s[k] || 0), 0);

function judgeClaims(kit, where, claims, wanted) {
  for (const [label, re, n] of wanted) {
    const got = countIn(claims, re);
    if (got !== n) kit.fail(`(1) ${where}: ${label} made ${got} size posts that change the grid, not ${n}: ${JSON.stringify(claims)}.`);
  }
}

// (2), (3) and (4) over every painted frame of one view, its opening included.
function judgeFrames(kit, where, a, rounds) {
  const judged = a.steps;
  for (const [k, label] of [['wordsUnder', 'words under the cover'], ['edgeCut', 'the last row cut by the box\'s bottom'], ['ruleShows', 'Claude Code\'s top rule in sight'],
    ['coverOffCropped', 'cropped with the cover hidden'], ['scrollOff', 'the box off the crop\'s rest'], ['stillMoved', 'the last row moving against Covort\'s box with no screen change'],
    ['blankBand', 'blank rows between the last row with words and the visible bottom with the box scrolled']]) {
    const bad = judged.filter(s => s[k]);
    if (bad.length) kit.fail(`(2/3) ${where}: ${label} in ${bad.reduce((n, s) => n + s[k], 0)} frames: ${JSON.stringify(bad.map(s => [s.step, s[k], s[`${k}Max`]]))}.`);
  }
  for (const tag of rounds) {
    const own = judged.filter(s => s.step.startsWith(tag) && s.gapMin !== null);
    const lo = Math.min(...own.map(s => s.gapMin)), hi = Math.max(...own.map(s => s.gapMax));
    if (!(hi - lo <= 1)) kit.fail(`(3) ${where}: the gap from the last row to Covort's box moved ${Math.round((hi - lo) * 100) / 100} px through the round ${tag}: ${JSON.stringify(own.map(s => [s.step, s.gapMin, s.gapMax]))}.`);
  }
}

// (8) The short sessions' keyboard rounds, frame by frame: with the keyboard up, the header's own session from the top
// ("Worked for" in view, the box not scrolled) and the longer one's last line right above Covort's box (8 px, within 1);
// with the keyboard down after, the longer one from the top too (every row fits the resting room).
const SHORT_FRAMES = 20;
function judgeShort(kit, where, frames, key, wanted) {
  const out = {};
  for (const [tag, kind] of wanted) {
    const of = name => frames.filter(f => f.step === name && !f.dirty && f[key] && f[key].cropped).map(f => f[key]);
    const up = of(`${tag}kb-up`), down = of(`${tag}blur`);
    const bad = up.filter(m => !/Worked for/.test(m.lastText) || m.lastBottom > m.visible + 0.5
      || (kind === 'top' ? m.scroll > 0.5 : !(m.scroll > 0.5 && m.composeTop - m.lastBottom >= 7.5 && m.composeTop - m.lastBottom <= 9)));
    const downBad = kind === 'foot' ? down.filter(m => m.scroll > 0.5 || m.lastBottom > m.visible + 0.5) : [];
    out[tag] = { up: up.length, down: down.length, bad: bad.length, downBad: downBad.length, sample: up[0] ? { scroll: up[0].scroll, last: up[0].lastText, gap: Math.round((up[0].composeTop - up[0].lastBottom) * 100) / 100 } : null };
    if (up.length < SHORT_FRAMES || bad.length) kit.fail(`(8) ${where}: the keyboard up on ${tag} (${kind === 'top' ? 'from the top' : 'its last line right above the box'}) failed in ${bad.length} of ${up.length} frames: ${JSON.stringify(bad.slice(0, 3))}.`);
    if (downBad.length) kit.fail(`(8) ${where}: the keyboard down after ${tag}: not from the top in ${downBad.length} frames: ${JSON.stringify(downBad.slice(0, 3))}.`);
  }
  return out;
}

// (9) The layer scrolled into the history while the spinner writes: the box at its rest in every painted frame.
function judgeLayer(kit, frames, layer) {
  const rest = layer.before.box, up = frames.filter(f => f.step === 'layer-up' && !f.dirty && f.sheet).map(f => f.sheet);
  const moved = up.filter(m => Math.abs(m.scroll - rest) > 0.5);
  const out = { rest, frames: up.length, moved: moved.length, most: up.length ? Math.max(...up.map(m => Math.abs(m.scroll - rest))) : null };
  if (!layer.before.normal || !(layer.before.target > 0) || Math.abs(layer.before.target - rest) > 0.5) kit.fail(`(9) the normal shape with the keyboard up did not rest the box scrolled at its rest: ${JSON.stringify(layer.before)}.`);
  if (layer.up.viewportY !== layer.up.baseY - LAYER_ROWS || Math.abs(layer.up.layer - (layer.before.layer - LAYER_ROWS * layer.before.pitch)) > 1) kit.fail(`(9) the text layer did not stay ${LAYER_ROWS} rows into the history: ${JSON.stringify(layer)}.`);
  if (layer.up.writes < 5) kit.fail(`(9) the spinner wrote ${layer.up.writes} times while the layer was up; 5 or more were due.`);
  if (up.length < SHORT_FRAMES || moved.length) kit.fail(`(9) the box left its rest ${rest} while the layer was ${LAYER_ROWS} rows up: ${moved.length} of ${up.length} frames, most ${out.most} px.`);
  for (const k of ['up', 'foot', 'quiet']) if (Math.abs(layer[k].box - rest) > 0.5 || Math.abs(layer[k].target - rest) > 0.5) kit.fail(`(9) ${k}: the box or its rest moved from ${rest}: ${JSON.stringify(layer[k])}.`);
  return out;
}

module.exports = async function tdTerm(kit) {
  P.routes(kit);
  kit.route(`GET ${PAGE}`, () => pageCopy());
  kit.route('GET /__td/hook.js', () => ({ type: 'text/javascript', body: `(${hook.toString()})();` }));
  kit.route('GET /__td/screen', url => {
    let o = {};
    try { o = JSON.parse(url.searchParams.get('o') || '{}'); } catch { o = {}; }
    return tdScreen({ ...o, cols: Number(url.searchParams.get('cols')), rows: Number(url.searchParams.get('rows')) });
  });
  const out = { scale: kit.scale, width: WIDTH, height: HEIGHT, keyboard: KB }, shots = [];
  const rounds = ROUNDS.map(([tag]) => tag);
  // ---- the sheet ----
  const page = await openPart(kit, SHEET, 'o1');
  try {
    await page.wait(1200);
    await sheetSteps(kit, page, shots, out);
    await page.js('window.__stopSampling(); true');
    const frames = await page.js('window.__frames');
    out.sheetSizes = await page.js("window.__render.sizes.filter(s => s.orb === 'o1')");
    out.sheetClaims = claimsByStep(out.sheetSizes);
    out.sheetReads = await page.js("window.__reads.filter(r => r.orb === 'o1' && /^partial/.test(r.step))");
    out.sheetRaws = await page.js('window.__render.raws');
    out.sheet = analyse(frames, 'sheet', /^(fade-scrolled|layer-up)$/);
    out.sheetShort = judgeShort(kit, 'the sheet', frames, 'sheet', [['brief-', 'top'], ['half-', 'foot']]);
    out.layerJudged = judgeLayer(kit, frames, out.layer);
    out.pitch = [];
    for (const rows of [39, 50, 60]) {
      await page.js(`(() => { const t = window.__terms.o1; t.resize(t.cols, ${rows}); return true; })()`);
      await page.wait(600);
      out.pitch.push({ rows, ...(await page.js(pitchCheck(SHEET))) });
    }
    P.pageErrors(kit, page, 'the sheet');
  } finally { page.close(); }
  // ---- the home's main orb ----
  const home = await openPart(kit, HOME, 'main');
  try {
    await home.wait(1200);
    await home.js(step('idle'));
    await home.js(set('main', IDLE));
    await home.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
    await home.wait(1500);
    shots.push((await home.shot('td-home-idle.png')).file);
    for (const [tag, o] of ROUNDS) await keyboardRound(home, HOME, tag, { ...o, shots, shot: tag === 'r2-' ? 'td-home-kbup.png' : '' });
    await shortRound(home, HOME, 'main', 'half-', HALF, shots, 'td-home-half-kbup.png');
    await home.js('window.__stopSampling(); true');
    const frames = await home.js('window.__frames');
    out.homeShort = judgeShort(kit, 'the home', frames, 'home', [['half-', 'foot']]);
    out.homeSizes = await home.js("window.__render.sizes.filter(s => s.orb === 'main')");
    out.homeClaims = claimsByStep(out.homeSizes);
    out.home = analyse(frames, 'home', /^$/);
    P.pageErrors(kit, home, 'the home');
  } finally { home.close(); }

  // (1) the size posts
  const keyboardSteps = /^(r1|r2|slide|bar|short|brief|half|layer)-/;
  judgeClaims(kit, 'the sheet', out.sheetClaims, [['opening', /^open$/, 1], ['the keyboard rounds', keyboardSteps, 0], ['the room 120 px shorter', /^room-smaller$/, 1],
    ['the room back', /^room-back$/, 1], ['a foot of 6 with the keyboard down', /^down-foot6$/, 1], ['a foot of 6 with the keyboard up', /^kbfoot-(focus|foot6)$/, 0], ['that keyboard closing', /^kbfoot-down$/, 1]]);
  judgeClaims(kit, 'the home', out.homeClaims, [['opening', /^open$/, 1], ['the keyboard rounds', keyboardSteps, 0]]);
  // (2), (3), (4)
  judgeFrames(kit, 'the sheet', out.sheet, rounds);
  judgeFrames(kit, 'the home', out.home, rounds);
  out.lagWordsUnder = sum(out.sheet.steps, /^lag-/, 'wordsUnder');
  // the idle crop at rest: the last line 8 px above Covort's box (its 6 px padding and the box's 2 px margin, within 1)
  for (const [where, a] of [['the sheet', out.sheet], ['the home', out.home]]) {
    const idle = a.steps.find(s => s.step === 'idle');
    if (!idle || !(idle.gapMin >= 7.5 && idle.gapMax <= 9)) kit.fail(`(3) ${where}: at rest the last line is not 8 px above Covort's box: ${JSON.stringify(idle)}.`);
  }
  // (5) the partial repaints
  const partial = name => out.sheet.steps.find(s => s.step === name) || { frames: 0 };
  if (!partial('partial-150').frames || partial('partial-150').uncropped) kit.fail(`(5) a 150 ms partial repaint after a quiet spell turned the crop off: ${JSON.stringify(partial('partial-150'))}.`);
  const raw = out.sheetRaws.find(r => r.step === 'partial-450'), reads = out.sheetReads.filter(r => r.step.startsWith('partial-450'));
  const miss = raw ? reads.find(r => r.at >= raw.at && !r.box) : null, off = miss ? reads.find(r => r.at >= miss.at && !r.cropped) : null;
  out.partial450 = { raw: raw && raw.at, miss: miss && miss.at, off: off && off.at, after: miss && off ? Math.round(off.at - miss.at) : null };
  if (!(miss && off && Math.abs(off.at - miss.at - KEEP_MS) <= FRAME_SLACK_MS)) kit.fail(`(5) a 450 ms partial repaint did not turn the crop off ${KEEP_MS} ms (within ${FRAME_SLACK_MS}) after the first miss: ${JSON.stringify(out.partial450)}.`);
  // (6) the pitch
  out.pitch.forEach((p, i) => { if (!(p.rows === [39, 50, 60][i] && p.maxAbsDiff < 0.01)) kit.fail(`(6) xterm's rows and the text layer's are apart at ${p.rows} rows: ${JSON.stringify(p)}.`); });
  out.shots = shots;
  kit.write('td-term.json', out);
  return { shots, sheetClaims: out.sheetClaims, homeClaims: out.homeClaims, partial450: out.partial450, pitch: out.pitch.map(p => [p.rows, p.maxAbsDiff]), lagWordsUnder: out.lagWordsUnder,
    sheetShort: out.sheetShort, homeShort: out.homeShort, layer: out.layerJudged };
};
// td-int.js runs the same rounds and judges on the page with every lane joined (TD-INT step 6)
module.exports.parts = Object.freeze({ tdScreen, standIns, sampler, hook, analyse, claimsByStep, judgeShort, judgeLayer, judgeClaims, judgeFrames, keyboardRound, roomSteps, footSteps,
  partialSteps, pitchCheck, set, step, typeIn, lag, IDLE, FOOT6, HALF, ROUNDS, KB, KEEP_MS, FRAME_SLACK_MS, PAGE });
