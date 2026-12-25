'use strict';
// The Terminal tab on a touch screen (TC decisions 3 to 6, 9, 11 and 13; TCV), rendered hidden (see tools/render/harness.js)
// at 390 by 844: a copy of the real phone page (phone.html with every script it loads, web/phone-term-size.js and
// web/phone-term-crop.js added before the view, and the old typing line's script left out) with an iPhone's coarse
// pointer first in its head, Claude Code 2.1.358's screens (tools/render/term-sample.js ccScreen) drawn at whatever grid
// the page claims, and plain stand-ins for Covort's own box, its typing line and its status line (TC contracts C7, C8 and
// C13 are other lanes'): a 48 px box with the + and the microphone's place, recording what it is told.
//   tc-idle.png           a fresh session: the transcript's rows down to the line over Claude Code's box, nothing of
//                         that box, its rules, its status row or its mode line
//   tc-worked.png         a turn done: "Worked for 2m 13s" on the last row above Covort's box
//   tc-working.png        working: Claude Code's spinner and its todo list
//   tc-slash.png          live /mo: Claude Code's own menu right above Covort's box
//   tc-bash.png           bash mode
//   tc-question.png       the ? panel: no box read, the whole terminal from its first row
//   tc-keys-wait.png      a permission dialog (a keys wait): the whole terminal, the dialog at the foot whole, the box dimmed
//   tc-trust.png          the trust prompt with no wait said: a screen wait, from its first row
//   tc-model-picker.png   /model's picker, which replaces Claude Code's box: a screen wait
//   tc-normal-short.png   the normal shape (Brady's PC): the box right after a short transcript, blank rows under it
//   tc-normal-scrolled.png  the normal shape scrolled up into its history, with Jump to newest
//   tc-foot-shorter.png   a foot shorter than the reserve (no status row): the top rows sit above the room
//   tc-foot-taller.png    a foot taller than the reserve (a notification row): blank ground under the line for now
//   tc-normal-reserve.png the normal shape after one reserve change (one size post)
//   tc-selection.png      a selection in the terminal: Copy all at its bottom left, Jump at its bottom right
//   tc-keyboard-sheet.png the keyboard open on an orb's sheet: Covort's box right above it
//   tc-home.png, tc-keyboard-home.png  the home's main orb terminal, the keyboard closed and open
// Checks on every cropped shot: no point on a hidden row reaches a row of the text layer (only the cover), the top edge
// of Claude Code's box at the box's visible bottom (never under it, less than a row over it), no "$" in the text layer
// (the hidden status row holds a made-up "$0.42"), no field under 16 px (the zoom check), Covort's box and its + and
// microphone inside the frame; and the size log: one claim for the room plus RESERVE.start, none when Covort's box grows
// or a note shows, one when the reserve changes. Every name, path and number is made up; nothing leaves this computer.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const { PALETTE } = require('../../../lib/orb-identity.js');
const TERM = require('../term-sample');

const ROOT = path.join(__dirname, '..', '..', '..');
const WIDTH = 390, HEIGHT = 844;
const KEYBOARD_PX = 336;
const SETTLE_MS = 700;
const MINUTE = 60 * 1000;
const RESERVE_START = 5;
const COMPUTER = Object.freeze({ main: { cols: 72, rows: 30 }, o1: { cols: 64, rows: 24 } });
const PAGE = '/phone-tc';

// ---------- in the page, before its own scripts ----------

// An iPhone's coarse pointer; nothing else of the page changes.
function coarse() {
  const real = window.matchMedia.bind(window);
  const said = q => ({ matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  window.matchMedia = q => (/\(pointer:\s*coarse\)/.test(String(q)) ? said(q) : real(q));
}

// The terminal stream as a stand-in: the replay at the computer's grid, the phone's size taken with a redraw at it,
// window.__tc.set to change what Claude Code shows, window.__tc.wait for a key wait, and a keyboard of px.
function standIns(computer) {
  const grids = {}, live = new Map(), realFetch = window.fetch.bind(window);
  const st = { o1: { kind: 'idle', fresh: true }, main: { kind: 'idle' } };
  window.__render = Object.assign(window.__render || {}, { sizes: [], keys: [] });
  const gridOf = orb => grids[orb] || computer[orb];
  const draw = async orb => (await realFetch(`/__tc/screen?${new URLSearchParams({ ...gridOf(orb), o: JSON.stringify(st[orb]) })}`)).text();
  async function redraw(orb) { const src = live.get(orb); if (src) src.emit('data', { d: await draw(orb) }); }
  class TermSource extends EventTarget {
    constructor(url) {
      super();
      this.url = url; this.readyState = 0;
      this.orb = decodeURIComponent((/\/api\/phone\/orb\/([^/]+)\/term/.exec(url) || [])[1] || '');
      live.set(this.orb, this);
      setTimeout(async () => {
        this.readyState = 1;
        const g = gridOf(this.orb);
        this.emit('replay', { data: await draw(this.orb), running: true, startedAt: 1, ended: 0, cols: g.cols, rows: g.rows });
        this.emit('meter', { v: 1, live: true, model: 'Opus 5.6', tokens: 151348, effort: 'xhigh', context: 15 });
      }, 30);
    }
    emit(name, data) { this.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(data) })); }
    close() { this.readyState = 2; if (live.get(this.orb) === this) live.delete(this.orb); }
  }
  const RealSource = window.EventSource;
  window.EventSource = function EventSource(url, opts) { return /\/api\/phone\/orb\/[^/]+\/term(\?|$)/.test(String(url)) ? new TermSource(String(url)) : new RealSource(url, opts); };
  window.fetch = async (url, init) => {
    const res = await realFetch(url, init);
    const m = /\/api\/phone\/orb\/([^/]+)\/(size|keys)$/.exec(String(url));
    if (!m || !init || !init.body) return res;
    const orb = decodeURIComponent(m[1]), body = JSON.parse(init.body);
    if (m[2] === 'keys') { window.__render.keys.push({ orb, d: body.d }); return res; }
    window.__render.sizes.push({ orb, ...body });
    if (!body.cols) return res;
    grids[orb] = { cols: body.cols, rows: body.rows };
    const s = live.get(orb);
    if (s) setTimeout(async () => { s.emit('resize', { cols: body.cols, rows: body.rows }); s.emit('data', { d: await draw(orb) }); }, 20);
    return res;
  };
  window.__tc = {
    set: (orb, next) => { st[orb] = { ...next }; return redraw(orb).then(() => true); },
    wait: (orb, w) => { const s = live.get(orb); if (s) s.emit('wait', { wait: w }); return true; },
  };
  const vv = new EventTarget();
  let kb = 0;
  Object.defineProperties(vv, { height: { get: () => window.innerHeight - kb }, width: { get: () => window.innerWidth }, offsetTop: { get: () => 0 }, offsetLeft: { get: () => 0 }, scale: { get: () => 1 } });
  Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => vv });
  window.__keyboard = px => {
    kb = px;
    let pad = document.getElementById('render-keyboard');
    if (!pad) { pad = document.createElement('div'); pad.id = 'render-keyboard'; document.body.append(pad); }
    pad.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${px}px;z-index:99;background:linear-gradient(#2c3035,#232629);border-top:1px solid #3a3f44`;
    pad.hidden = !px;
    vv.dispatchEvent(new Event('resize'));
  };
}

// Plain stand-ins for Covort's own box, its typing line and its status line (other lanes build the real ones): the
// markup of C7 in a 48 px box, a typing line that only takes the focus, and a status line that prints what it is set.
function tcStandIns() {
  const made = window.__tcMade = { compose: [], field: [], status: [] };
  const css = document.createElement('style');
  css.textContent = '.term-compose{position:relative;display:grid;grid-template-columns:36px minmax(0,1fr) auto;align-items:end;gap:0 4px;min-height:48px;margin:2px 0 0;padding:5px;'
    + 'border:1px solid var(--edge);border-radius:24px;background:var(--panel);box-shadow:inset 0 1px 0 #ffffff08}'
    + '.term-compose-box{grid-column:2;grid-row:1;display:block;width:100%;height:36px;margin:0;padding:7px 4px;border:0;outline:none;resize:none;background:none;color:var(--text);'
    + 'font:16px/22px "Segoe UI",system-ui,sans-serif;caret-color:auto}.term-compose-box::placeholder{color:var(--muted)}'
    + '.term-compose>.attach{grid-column:1;grid-row:1}.term-compose-voice{grid-column:3;grid-row:1;display:flex;align-items:center;gap:4px}'
    + '.term-compose .voice-mic{position:relative;width:36px;height:36px;border:0;background:transparent;box-shadow:none;color:var(--soft)}'
    + '.term-status{margin:6px 0 0;height:16px;padding:0 8px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--muted);font:11.5px/16px "Segoe UI",system-ui,sans-serif}'
    + '.term-status b{font:inherit;font-family:Consolas,monospace;color:var(--soft);font-variant-numeric:tabular-nums}';
  document.head.append(css);
  const plus = '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4v12M4 10h12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  window.AidinalPhoneTermCompose = {
    createTermCompose(o) {
      const el = document.createElement('div'), area = document.createElement('textarea'), attach = document.createElement('button'), voiceWrap = document.createElement('div');
      const voice = document.createElement('textarea'), send = document.createElement('button');
      el.className = 'term-compose'; el.dataset.shape = 'row'; area.className = 'term-compose-box'; voiceWrap.className = 'term-compose-voice';
      area.rows = 1; area.placeholder = 'Message Claude Code'; area.setAttribute('aria-label', 'Your message to Claude Code. Return sends it.');
      attach.type = 'button'; attach.className = 'attach'; attach.innerHTML = plus; attach.setAttribute('aria-label', 'Add a photo or file to the terminal');
      Object.entries({ 'data-attach': '', 'data-attach-into': 'term', 'data-orb': o.orb }).forEach(([k, v]) => attach.setAttribute(k, v));
      voice.className = 'term-voice-box vh'; voice.id = `term-voice-${o.orb}`; voice.tabIndex = -1;
      Object.entries({ 'data-voice': 'term', 'aria-hidden': 'true', 'aria-label': 'Words for the terminal' }).forEach(([k, v]) => voice.setAttribute(k, v));
      send.type = 'button'; send.className = 'send'; send.hidden = true; send.setAttribute('data-send', ''); send.setAttribute('aria-label', 'Send');
      voiceWrap.append(voice, send);
      el.append(area, attach, voiceWrap);
      const hold = e => { if (e.target !== area) e.preventDefault(); };
      el.addEventListener('pointerdown', hold); el.addEventListener('mousedown', hold);
      const c = { el, area, attach, voice, send, calls: [], setOwn: t => c.calls.push(['own', t]), setMenu: i => c.calls.push(['menu', i.length]),
        setWait: on => { c.calls.push(['wait', on]); el.style.borderColor = on ? 'var(--line)' : ''; area.style.opacity = on ? '0' : ''; attach.style.visibility = on ? 'hidden' : ''; },
        relayout: () => {}, stop: () => {} };
      made.compose.push(c);
      return c;
    },
  };
  window.AidinalPhoneTermField = {
    createTermField(o) {
      const f = { el: o.compose.el, area: o.compose.area, reads: 0, waits: [], focus: opts => o.compose.area.focus(opts), focused: () => document.activeElement === o.compose.area,
        words: () => o.compose.area.value, put: w => { o.compose.area.value = w; }, insert: w => { o.compose.area.value = [o.compose.area.value, w].filter(Boolean).join(' '); },
        setWait: w => { f.waits.push(w); o.compose.setWait(Boolean(w)); }, told: () => {}, refresh: () => { f.reads += 1; }, tapRow: () => {}, tapName: () => {}, sendNow: () => {},
        steady: () => true, busy: () => false, finish: () => Promise.resolve(), stop: () => {} };
      made.field.push(f);
      return f;
    },
    busy: () => false,
    keepDock(el) { const hold = e => e.preventDefault(); el.addEventListener('pointerdown', hold); el.addEventListener('mousedown', hold); return () => {}; },
    watchVoice: () => () => {},
  };
  window.AidinalPhoneTermStatus = {
    createTermStatus() {
      const el = document.createElement('p');
      el.className = 'term-status';
      const s = { el, set(x) { el.textContent = ''; if (!x || !x.live) return; [x.model, `<b>${(x.tokens / 1000).toFixed(1)}k</b> tokens`, `${x.effort} effort`, `<b>${x.context}%</b> context`]
        .forEach((part, i) => { if (i) el.append(' \u00b7 '); const m = /^<b>(.*)<\/b>(.*)$/.exec(part); if (m) { const b = document.createElement('b'); b.textContent = m[1]; el.append(b, m[2]); } else el.append(part); }); },
        stale: on => { el.style.opacity = on ? '.55' : ''; }, stop: () => {} };
      made.status.push(s);
      return s;
    },
  };
}

// ---------- the harness's side ----------

function state(now) {
  const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'restomo', name: 'Restomo' }], space: 'restomo', view: 'everyone', models,
    own: [{ id: 'o1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: 'working', step: { n: 3, of: 7 },
      doing: 'Reading the room sizes', done: ['Added the rooms'], at: now - MINUTE }],
    peers: [], colors: {}, lines: [], mockable: new Set(), hub: { busy: false, chat: [] },
  });
}

// The real page with the coarse pointer and the stand-ins first in its head, the two new modules before the view, and
// the old typing line's script left out (its new contract is another lane's).
function pageCopy() {
  const page = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  const view = '<script src="/web/phone-term.js"></script>', old = /<script src="\/web\/phone-term-field\.js"><\/script>\r?\n?/;
  if (!page.includes(view) || !old.test(page)) return { status: 500, type: 'text/plain', body: 'phone.html no longer loads the terminal as this screen expects.' };
  const head = [coarse, standIns, tcStandIns].map(fn => `<script>(${fn.toString()})(${fn === standIns ? JSON.stringify(COMPUTER) : ''});</script>`).join('');
  return page.replace(old, '').replace(view, `<script src="/web/phone-term-size.js"></script><script src="/web/phone-term-crop.js"></script>${view}`).replace(/<head>/i, m => m + head);
}

function routes(kit) {
  const file = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: file('web/phone.js') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: file('web/phone.webmanifest') }));
  kit.route('GET /x/xterm-links.js', () => ({ type: 'text/javascript', body: file('node_modules/@xterm/addon-web-links/lib/addon-web-links.js') }));
  kit.route(`GET ${PAGE}`, () => pageCopy());
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  kit.route('GET /api/phone/state', () => state(Date.now()));
  kit.route('GET /__tc/screen', url => {
    let o = {};
    try { o = JSON.parse(url.searchParams.get('o') || '{}'); } catch { o = {}; }
    return TERM.ccScreen({ ...o, cols: Number(url.searchParams.get('cols')), rows: Number(url.searchParams.get('rows')) });
  });
  for (const orb of ['o1', 'main']) {
    kit.route(`GET /api/phone/orb/${orb}/feed`, () => ({ v: 1, orb, items: [], earlier: [] }));
    kit.route(`POST /api/phone/orb/${orb}/size`, () => ({ ok: true }));
    kit.route(`POST /api/phone/orb/${orb}/keys`, () => ({ ok: true }));
    kit.route(`GET /api/phone/orb/${orb}/model`, () => ({ current: 'fable', items: [] }));
  }
  kit.route('GET /api/phone/orb/o1/account', () => ({ current: '', items: [], usage: {} }));
  kit.route('GET /api/phone/models', () => ({ v: 1, space: { id: 'restomo', name: 'Restomo', view: 'everyone' }, spaces: [], memory: { used: 0, total: 0 }, items: [], accounts: [] }));
}

// Runs in the page: the crop, the hidden rows' hit test, the top edge of Claude Code's box against the box's visible
// bottom, the text layer's words, the zoom check, Covort's box in the frame and the size log.
const measure = (part, orb) => `(() => {
  const root = document.querySelector(${JSON.stringify(part)}), view = root && root.querySelector('.term-view');
  if (!view) return null;
  const box = view.querySelector('.term-box'), layer = view.querySelector('.term-text'), screen = view.querySelector('.xterm-screen'), at = el => el.getBoundingClientRect();
  const rows = [...view.querySelectorAll('.xterm-rows > div')].map(r => r.textContent.replace(/\\u00a0/g, ' '));
  const pitch = at(screen).height / rows.length, cs = getComputedStyle(box), b = at(box);
  let top = -1;
  for (let i = rows.length - 2; i >= 0 && top < 0; i -= 1) if (/^\\u2500{10,}\\s*$/.test(rows[i]) && /^[\\u276f!] ?/.test(rows[i + 1])) top = i;
  const cropped = view.classList.contains('is-cropped'), visibleBottom = b.bottom - parseFloat(cs.borderBottomWidth) - parseFloat(cs.paddingBottom);
  const ruleTop = at(screen).top + top * pitch;
  const reached = [];
  if (cropped && top >= 0) for (let r = top; r < rows.length; r += 1) {
    const y = at(screen).top + (r + 0.5) * pitch;
    if (y <= b.top + 1 || y >= b.bottom - 1) continue;
    const el = document.elementFromPoint(b.left + 40, y);
    if (el && el.closest('.term-text')) reached.push(r);
  }
  const held = ((document.querySelector('meta[name=viewport]') || {}).content || '').includes('maximum-scale=1');
  const small = [...document.querySelectorAll('input, select, textarea')].filter(e => parseFloat(getComputedStyle(e).fontSize) < 16 && !(held && e.hasAttribute('data-zoom-held'))).map(e => e.className || e.id);
  const frame = at(view.querySelector('.term-frame')), compose = view.querySelector('.term-compose'), c = compose ? at(compose) : null;
  const inside = (el, r) => { if (!el || !r) return false; const e = at(el); return e.width > 0 && e.left >= r.left - 0.5 && e.right <= r.right + 0.5 && e.top >= r.top - 0.5 && e.bottom <= r.bottom + 0.5; };
  const status = view.querySelector('.term-status');
  return { cropped, top, rows: rows.length, boxTop: box.scrollTop, screenTop: Math.round(at(screen).top - b.top), pitch: Math.round(pitch * 100) / 100, ruleTop: Math.round(ruleTop * 10) / 10, visibleBottom: Math.round(visibleBottom * 10) / 10,
    reached, dollar: (layer.querySelector('.tt-lines') || layer).textContent.includes('$'), small, held,
    composeInFrame: inside(compose, frame), plusIn: inside(compose && compose.querySelector('.attach'), c), micIn: inside(compose && compose.querySelector('.voice-mic'), c),
    composeBottom: c ? Math.round(c.bottom) : null, view: window.visualViewport.height, focused: document.activeElement === (compose && compose.querySelector('.term-compose-box')),
    status: status ? { text: status.textContent, height: Math.round(at(status).height) } : null, waits: view.classList.contains('waits'),
    copy: (() => { const k = view.querySelector('.term-corner .term-copy'); return k && !k.hidden ? { left: Math.round(at(k).left - b.left), bottom: Math.round(b.bottom - at(k).bottom) } : null; })(),
    jump: (() => { const j = view.querySelector('.jump-bar .jump'); return j && at(j).width > 0 && getComputedStyle(j).opacity !== '0' ? { right: Math.round(b.right - at(j).right) } : null; })(),
    sizes: window.__render.sizes.filter(s => s.orb === ${JSON.stringify(orb)}).length, lastSize: window.__render.sizes.filter(s => s.orb === ${JSON.stringify(orb)}).slice(-1)[0] || null };
})()`;

function pageErrors(kit, page, file) {
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
}

async function shot(kit, page, file, part = '.sheet', orb = 'o1') {
  await page.wait(SETTLE_MS);
  const m = await page.js(measure(part, orb));
  await page.shot(file);
  pageErrors(kit, page, file);
  return { file, ...m };
}

// A cropped shot: the hidden rows out of reach and out of sight, the box's top edge on the visible bottom, no "$".
function judgeCrop(kit, m) {
  const why = [];
  if (!m) { kit.fail('a terminal is missing.'); return; }
  if (!m.cropped) why.push('the view is not cropped');
  if (m.top < 0) why.push('Claude Code\'s box was not found in xterm\'s rows');
  if (m.reached.length) why.push(`hidden rows reach the text layer: ${m.reached.join(', ')}`);
  // the box's top edge on the visible bottom; or, with fewer rows above it than the room holds, those rows top-aligned
  if (m.top >= 0 && !(m.ruleTop <= m.visibleBottom + 0.5 && (m.visibleBottom - m.ruleTop < m.pitch + 1 || m.boxTop === 0))) why.push(`the box's top edge ${m.ruleTop} is not on the visible bottom ${m.visibleBottom}`);
  if (m.dollar) why.push('a "$" reached the text layer');
  judgeAlways(kit, m, why);
}
function judgeAlways(kit, m, why = []) {
  if (m.small.length) why.push(`fields under 16 px: ${m.small.join(', ')}`);
  if (!m.composeInFrame || !m.plusIn || !m.micIn) why.push(`Covort's box, its + or its microphone is not inside the frame (${m.composeInFrame}, ${m.plusIn}, ${m.micIn})`);
  if (!m.status || m.status.height !== 16) why.push(`the status line is not one 16 px line: ${JSON.stringify(m.status)}`);
  why.forEach(w => kit.fail(`${m.file}: ${w}. ${JSON.stringify({ ...m, small: undefined })}`));
}
// An uncropped shot: the whole terminal, from row 0 when the screen is drawn from the top.
function judgeWhole(kit, m, o = {}) {
  const why = [];
  if (m.cropped) why.push('the view is still cropped');
  if (o.wait && !m.waits) why.push('no wait is up');
  if (o.fromTop && m.boxTop !== 0) why.push(`a screen drawn from the top does not show from its first row (the box is scrolled ${m.boxTop} px)`);
  judgeAlways(kit, m, why);
}

// A page whose script errors say which script it was.
function told(page) {
  const raw = page.js;
  page.js = code => raw(code).catch(err => { throw new Error(`${err && err.message} In the page script: ${String(code).slice(0, 240)}`); });
  return page;
}

const set = (orb, o) => `window.__tc.set(${JSON.stringify(orb)}, ${JSON.stringify(o)})`;

async function openSheet(kit) {
  const page = told(await kit.open({ path: PAGE, width: WIDTH, height: HEIGHT, background: '#0a0f0e' }));
  await page.until("document.getElementById('app').dataset.mode === 'online' && document.querySelectorAll('[data-act=\"orb\"]').length >= 1");
  await page.js(`localStorage.setItem('aidinal-phone-tab', 'term'); document.querySelector('[data-act="orb"][data-orb="0"]').click(); true`);
  await page.until("!!document.querySelector('.sheet [data-act=\"tab\"][data-tab=\"term\"]')");
  await page.js(`document.querySelector('.sheet [data-act="tab"][data-tab="term"]').click(); true`);
  await page.until("(() => { const s = window.__render.sizes.filter(x => x.orb === 'o1').slice(-1)[0], r = document.querySelector('.sheet .xterm-rows'); return Boolean(s && s.cols && r && r.children.length === s.rows && document.querySelector('.sheet .term-view.is-cropped')); })()", 20000);
  return page;
}

// The transcript's shapes, cropped.
async function croppedShots(kit, page) {
  const out = [];
  for (const [file, o] of [['tc-idle.png', { kind: 'idle', fresh: true }], ['tc-worked.png', { kind: 'idle' }], ['tc-working.png', { kind: 'working' }], ['tc-slash.png', { kind: 'idle', words: '/mo' }],
    ['tc-bash.png', { kind: 'bash', words: '!' }]]) {
    await page.js(set('o1', o));
    const m = await shot(kit, page, file);
    judgeCrop(kit, m);
    out.push(m);
  }
  return out;
}

// The size log: one claim of the resting room plus RESERVE.start, and none when Covort's box grows or a note shows.
async function sizeLog(kit, page) {
  const first = await page.js("window.__render.sizes.filter(s => s.orb === 'o1').map(s => s.rows)");
  const before = first.length;
  await page.js(`(() => { const a = document.querySelector('.sheet .term-compose-box'); a.style.height = '120px'; const n = document.querySelector('.sheet .term-note'); n.hidden = false; n.textContent = 'Copied the whole terminal.'; return true; })()`);
  await page.wait(1500);
  const grown = await page.js("window.__render.sizes.filter(s => s.orb === 'o1').length");
  await page.js(`(() => { document.querySelector('.sheet .term-compose-box').style.height = ''; const n = document.querySelector('.sheet .term-note'); n.textContent = ''; n.hidden = true; return true; })()`);
  await page.wait(1500);
  const back = await page.js("window.__render.sizes.filter(s => s.orb === 'o1').length");
  if (grown !== before || back !== before) kit.fail(`the size log moved when Covort's box grew or a note showed: ${before}, ${grown}, ${back}.`);
  return { claims: first, grown, back };
}

// The whole terminal: the ? panel, a keys wait, the trust prompt and /model's picker (screen waits).
async function wholeShots(kit, page) {
  const out = [];
  await page.js(set('o1', { kind: 'question' }));
  await page.wait(400);
  out.push(await shot(kit, page, 'tc-question.png'));
  judgeWhole(kit, out[out.length - 1]);
  await page.js(set('o1', { kind: 'keys' }));
  await page.js("window.__tc.wait('o1', 'keys')");
  out.push(await shot(kit, page, 'tc-keys-wait.png'));
  judgeWhole(kit, out[out.length - 1], { wait: true });
  await page.js("window.__tc.wait('o1', '')");
  for (const [file, kind] of [['tc-trust.png', 'trust'], ['tc-model-picker.png', 'picker']]) {
    await page.js(set('o1', { kind }));
    const m = await shot(kit, page, file);
    judgeWhole(kit, m, { wait: true, fromTop: kind === 'trust' });
    out.push(m);
  }
  return out;
}

// The normal shape: short, then scrolled up into its history with Jump; a selection with Copy all.
async function normalShots(kit, page) {
  const out = [];
  await page.js(set('o1', { kind: 'normal' }));
  await page.wait(400);
  out.push(await shot(kit, page, 'tc-normal-short.png'));
  judgeCrop(kit, out[out.length - 1]);
  await page.js(set('o1', { kind: 'normal', history: 60 }));
  await page.wait(400);
  await page.js("(() => { const l = document.querySelector('.sheet .term-text'); l.scrollTop = Math.max(0, l.scrollTop - 30 * 15); l.dispatchEvent(new Event('scroll')); return true; })()");
  const scrolled = await shot(kit, page, 'tc-normal-scrolled.png');
  if (!scrolled.jump) kit.fail(`tc-normal-scrolled.png: Jump to newest does not show: ${JSON.stringify(scrolled)}.`);
  judgeAlways(kit, scrolled);
  out.push(scrolled);
  await page.js("(() => { const j = document.querySelector('.sheet .jump-bar .jump'); if (j) j.click(); return true; })()");
  await page.js(set('o1', { kind: 'idle' }));
  await page.wait(400);
  await page.js("(() => { const row = [...document.querySelectorAll('.sheet .term-text .tt-row')].find(r => /Quantities/.test(r.textContent)); const g = getSelection(); g.removeAllRanges(); const r = document.createRange(); r.selectNodeContents(row); g.addRange(r); return true; })()");
  const sel = await shot(kit, page, 'tc-selection.png');
  if (!sel.copy || sel.copy.left > 12) kit.fail(`tc-selection.png: Copy all is not at the terminal's bottom left: ${JSON.stringify(sel.copy)}.`);
  judgeAlways(kit, sel);
  out.push(sel);
  await page.js('getSelection().removeAllRanges(); true');
  await page.wait(500);
  return out;
}

// A foot shorter, then taller, than the reserve; then the normal shape's reserve change (one size post).
async function footShots(kit, page) {
  const out = [];
  await page.js(set('o1', { kind: 'idle', status: false }));
  out.push(await shot(kit, page, 'tc-foot-shorter.png'));
  judgeAlways(kit, out[out.length - 1]);
  await page.js(set('o1', { kind: 'idle', extra: ['  A notification from Claude Code'] }));
  out.push(await shot(kit, page, 'tc-foot-taller.png'));
  judgeAlways(kit, out[out.length - 1]);
  const before = out[out.length - 1].sizes;
  await page.js(set('o1', { kind: 'normal', extra: ['  A notification from Claude Code'] }));
  await page.wait(2600);
  const m = await shot(kit, page, 'tc-normal-reserve.png');
  if (m.sizes !== before + 1 || !m.lastSize || m.lastSize.rows !== out[out.length - 1].lastSize.rows + 1) kit.fail(`tc-normal-reserve.png: one size post with one more hidden row was due: ${before} then ${m.sizes}, ${JSON.stringify(m.lastSize)}.`);
  judgeCrop(kit, m);
  out.push(m);
  return out;
}

async function keyboardShot(kit, page, part, file, orb) {
  await page.js(`document.querySelector(${JSON.stringify(part)} + ' .term-compose-box').focus({ preventScroll: true }); window.__keyboard(${KEYBOARD_PX}); true`);
  await page.wait(1200);
  const m = await shot(kit, page, file, part, orb);
  if (!m.focused || m.composeBottom > m.view + 1) kit.fail(`${file}: Covort's box is not right above the keyboard, focused: ${JSON.stringify(m)}.`);
  judgeAlways(kit, m);
  await page.js('window.__keyboard(0); document.activeElement && document.activeElement.blur(); true');
  return m;
}

async function homeShots(kit) {
  const page = told(await kit.open({ path: PAGE, width: WIDTH, height: HEIGHT, background: '#0a0f0e' }));
  try {
    await page.until("document.getElementById('app').dataset.mode === 'online' && !!document.querySelector('[data-act=\"main-tab\"][data-tab=\"term\"]')");
    await page.js(`document.querySelector('[data-act="main-tab"][data-tab="term"]').click(); true`);
    await page.until("(() => { const s = window.__render.sizes.filter(x => x.orb === 'main').slice(-1)[0], r = document.querySelector('[data-part=\"chat\"] .xterm-rows'); return Boolean(s && s.cols && r && r.children.length === s.rows); })()", 20000);
    await page.js(set('main', { kind: 'idle' }));
    await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
    const home = await shot(kit, page, 'tc-home.png', '[data-part="chat"]', 'main');
    judgeCrop(kit, home);
    const kb = await keyboardShot(kit, page, '[data-part="chat"]', 'tc-keyboard-home.png', 'main');
    return [home, kb];
  } finally { page.close(); }
}

module.exports = async function tcTerm(kit) {
  routes(kit);
  const page = await openSheet(kit);
  await page.wait(1500);
  const claims = await page.js("window.__render.sizes.filter(s => s.orb === 'o1').map(s => ({ cols: s.cols, rows: s.rows }))");
  const room = await page.js(`(() => { const v = document.querySelector('.sheet .term-view'), q = s => v.querySelector(s);
    const resting = window.AidinalPhoneTermSize.restingOf(window, { view: v, frame: q('.term-frame'), box: q('.term-box'), compose: q('.term-compose'), status: q('.term-status') });
    const px = q('.xterm-screen').getBoundingClientRect().height / v.querySelectorAll('.xterm-rows > div').length;
    return { resting, rowPx: px, rows: Math.floor(resting / px) + ${RESERVE_START} }; })()`);
  if (!claims.length || claims[claims.length - 1].rows !== room.rows) kit.fail(`the claim is not the resting room's rows plus RESERVE.start: ${JSON.stringify({ claims, room })}.`);
  const cropped = await croppedShots(kit, page);
  const log = await sizeLog(kit, page);
  const whole = await wholeShots(kit, page);
  const normal = await normalShots(kit, page);
  const sheetKeyboard = await keyboardShot(kit, page, '.sheet', 'tc-keyboard-sheet.png', 'o1');
  const foot = await footShots(kit, page);
  page.close();
  const home = await homeShots(kit);
  const shots = [...cropped, ...whole, ...normal, sheetKeyboard, ...foot, ...home];
  const summary = { window: { width: WIDTH, height: HEIGHT, scale: kit.scale, keyboard: KEYBOARD_PX }, reserveStart: RESERVE_START, claims, room, sizeLog: log,
    shots: shots.map(s => ({ file: s.file, cropped: s.cropped, top: s.top, rows: s.rows, ruleTop: s.ruleTop, visibleBottom: s.visibleBottom, reached: s.reached, dollar: s.dollar, status: s.status, sizes: s.sizes })) };
  kit.write('tc-term.json', summary);
  return { shots: shots.map(s => s.file) };
};
