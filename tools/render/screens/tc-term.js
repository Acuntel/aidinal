'use strict';
// The Terminal tab on a touch screen (TC decisions 3 to 6, 9, 11 and 13; TCV), rendered hidden (see tools/render/harness.js)
// at 390 by 844: a copy of the real phone page (phone.html with every script it loads, web/phone-term-size.js and
// web/phone-term-crop.js added before the view, and the old typing line's script left out) with an iPhone's coarse
// pointer first in its head, Claude Code 2.1.358's screens (tools/render/term-sample.js ccScreen) drawn at whatever grid
// the page claims, and plain stand-ins for Covort's own box, its typing line and its status line (TC contracts C7, C8 and
// C13 are other lanes'): a 48 px box with the + and the microphone's place, recording what it is told.
//   tc-idle.png           a fresh session: the header's rows, blank ground under them, nothing of Claude Code's box,
//                         its rules, its status row or its mode line
//   tc-worked.png         a turn done, the transcript reaching the line: "Worked for 2m 13s" on the last row above Covort's box
//   tc-working.png        working: Claude Code's spinner and its todo list on the last rows
//   tc-slash.png          live /mo: Claude Code's own menu right above Covort's box
//   tc-bash.png           bash mode: Claude Code's own "!" line is hidden, so what shows is the command in Covort's box
//                         (the stand-in holds "!git status"; the real box's stacked shape is another lane's render)
//   tc-question.png       the ? panel: no box read, the whole terminal from its first row
//   tc-keys-wait.png      a permission dialog (a keys wait): the whole terminal, the dialog at the foot whole, the box
//                         dimmed in place, the hint on answering it as a card over the terminal's top
//   tc-trust.png          the trust prompt with no wait said: a screen wait, from its first row
//   tc-model-picker.png   /model's picker, which replaces Claude Code's box: a screen wait
//   tc-normal-short.png   the normal shape (Brady's PC): the box high, right after a short transcript (it is hidden as in
//                         the fullscreen shape, so the shot reads as that transcript over blank ground; the check pins
//                         the box's row high on the screen and the rows above it top-aligned)
//   tc-normal-scrolled.png  the normal shape scrolled up into its history, with Jump to newest
//   tc-foot-taller.png    a foot of 6 (a notification row) over a reserve of 5: blank ground under the line
//   tc-normal-reserve.png the normal shape after one reserve change, to 6 (one size post)
//   tc-foot-shorter.png   a foot of 4 (no status row) under a reserve of 6: the transcript's top rows sit above the room
//   tc-selection.png      a selection in the terminal: Copy all at its bottom left, Jump at its bottom right
//   tc-keyboard-sheet.png the keyboard open on an orb's sheet: Covort's box right above it
//   tc-home.png, tc-keyboard-home.png  the home's main orb terminal, the keyboard closed and open
// Before each shot the screen asked for must show in xterm's rows (its box's top rule on the row term-sample's ccTop
// names at the grid drawn), and it must still be there at the shot. Checks on every cropped shot: no point on a hidden
// row reaches a row of the text layer (only the cover), the top edge of Claude Code's box at the box's visible bottom
// (never under it, less than a row over it), no "$" in the text layer (the hidden status row holds a made-up "$0.42"),
// no field under 16 px (the zoom check), Covort's box and its + and microphone inside the frame. And: opening the
// terminal is one claim, the resting room plus RESERVE.start (on the sheet and on the home); none when Covort's box
// grows or a note shows, one when the reserve changes; Covort's box at the same place in every shot on the sheet with
// the keyboard closed (crops, waits, the hint, notes, dialogs). Every name, path and number is made up; nothing leaves
// this computer.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const { PALETTE } = require('../../../lib/orb-identity.js');
const TERM = require('../term-sample');

const ROOT = path.join(__dirname, '..', '..', '..');
const WIDTH = 390, HEIGHT = 844;
const KEYBOARD_PX = 336;
const SETTLE_MS = 700;
const DRAWN_MS = 8000;            // how long a screen asked for may take to show in xterm's rows
const MINUTE = 60 * 1000;
const RESERVE_START = 5;
const ROW_SLACK = 0.05;           // px: a row measured from xterm's whole-px screen at one row count against another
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
    grid: orb => ({ ...gridOf(orb) }),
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
        steady: () => window.__tcSteady !== false, busy: () => false, finish: () => Promise.resolve(), stop: () => {} };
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
    composeBottom: c ? Math.round(c.bottom) : null, composeTop: c ? Math.round(c.top * 10) / 10 : null, grid: window.__tc.grid(${JSON.stringify(orb)}), view: window.visualViewport.height,
    note: (() => { const n = view.querySelector('.term-note'); return n && !n.hidden && n.textContent ? { text: n.textContent, top: Math.round(at(n).top - at(view.querySelector('.term-frame')).top) } : null; })(), focused: document.activeElement === (compose && compose.querySelector('.term-compose-box')),
    status: status ? { text: status.textContent, height: Math.round(at(status).height) } : null, waits: view.classList.contains('waits'),
    copy: (() => { const k = view.querySelector('.term-corner .term-copy'); return k && !k.hidden ? { left: Math.round(at(k).left - b.left), bottom: Math.round(b.bottom - at(k).bottom) } : null; })(),
    jump: (() => { const j = view.querySelector('.jump-bar .jump'); return j && at(j).width > 0 && getComputedStyle(j).opacity !== '0' ? { right: Math.round(b.right - at(j).right) } : null; })(),
    sizes: window.__render.sizes.filter(s => s.orb === ${JSON.stringify(orb)}).length, lastSize: window.__render.sizes.filter(s => s.orb === ${JSON.stringify(orb)}).slice(-1)[0] || null };
})()`;

function pageErrors(kit, page, file) {
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
}

// Waits until xterm's rows show the screen asked for at the grid the stand-in draws at (its box's top rule on the row
// tools/render/term-sample.js ccTop names, or none), so a shot is never of the screen before it; fails after a while.
async function drawn(kit, page, file, part, orb, screen) {
  const end = Date.now() + DRAWN_MS;
  for (;;) {
    const m = await page.js(measure(part, orb));
    const want = m && m.grid ? TERM.ccTop({ ...screen, cols: m.grid.cols, rows: m.grid.rows }) : NaN;
    if (m && m.rows === m.grid.rows && m.top === want) return want;
    if (Date.now() > end) { kit.fail(`${file}: xterm never showed the screen asked for (the box's top rule on row ${want}): ${JSON.stringify(m && { rows: m.rows, grid: m.grid, top: m.top })}.`); return want; }
    await page.wait(100);
  }
}

// o: part and orb (the sheet's o1 by default), screen (the options the screen was drawn with: waited for, and checked
// again at the shot), settle (ms after it was drawn).
async function shot(kit, page, file, o = {}) {
  const part = o.part || '.sheet', orb = o.orb || 'o1';
  const want = o.screen ? await drawn(kit, page, file, part, orb, o.screen) : null;
  await page.wait(o.settle === undefined ? SETTLE_MS : o.settle);
  const m = await page.js(measure(part, orb));
  await page.shot(file);
  pageErrors(kit, page, file);
  if (o.screen && m && m.top !== TERM.ccTop({ ...o.screen, cols: m.grid.cols, rows: m.grid.rows })) kit.fail(`${file}: the box's top rule moved to row ${m.top} before the shot (row ${want} was drawn).`);
  return { file, want, ...m };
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

// The transcript's shapes, cropped: a fresh session's header alone, then a transcript long enough to reach the line.
const LONG = 40;
const CROPPED = Object.freeze([['tc-idle.png', { kind: 'idle', fresh: true }], ['tc-worked.png', { kind: 'idle', history: LONG }], ['tc-working.png', { kind: 'working', history: LONG }],
  ['tc-slash.png', { kind: 'idle', words: '/mo', history: LONG }], ['tc-bash.png', { kind: 'bash', words: '!git status', history: LONG }]]);
async function croppedShots(kit, page) {
  const out = [];
  for (const [file, o] of CROPPED) {
    await page.js(set('o1', o));
    // bash mode: Claude Code's own "!" line is hidden, so what shows is the command in Covort's box (the stand-in holds it)
    await page.js(`document.querySelector('.sheet .term-compose-box').value = ${JSON.stringify(o.kind === 'bash' ? o.words : '')}; true`);
    const m = await shot(kit, page, file, { screen: o });
    judgeCrop(kit, m);
    out.push(m);
  }
  await page.js("document.querySelector('.sheet .term-compose-box').value = ''; true");
  return out;
}

// The size log: none when a note shows (and Covort's box stays where it was), nor when Covort's box grows.
async function sizeLog(kit, page) {
  const count = () => page.js("window.__render.sizes.filter(s => s.orb === 'o1').length");
  const top = () => page.js("Math.round(document.querySelector('.sheet .term-compose').getBoundingClientRect().top * 10) / 10");
  const before = await count(), restTop = await top();
  await page.js(`(() => { const n = document.querySelector('.sheet .term-note'); n.hidden = false; n.textContent = 'Copied the whole terminal.'; return true; })()`);
  await page.wait(400);
  const noteTop = await top();
  if (noteTop !== restTop) kit.fail(`a note moved Covort's box from ${restTop} to ${noteTop}.`);
  await page.js("(() => { document.querySelector('.sheet .term-compose-box').style.height = '120px'; return true; })()");
  await page.wait(1500);
  const grown = await count();
  await page.js(`(() => { document.querySelector('.sheet .term-compose-box').style.height = ''; const n = document.querySelector('.sheet .term-note'); n.textContent = ''; n.hidden = true; return true; })()`);
  await page.wait(1500);
  const back = await count();
  if (grown !== before || back !== before) kit.fail(`the size log moved when Covort's box grew or a note showed: ${before}, ${grown}, ${back}.`);
  return { before, grown, back, restTop, noteTop };
}

// The whole terminal: the ? panel, a keys wait (its hint card showing over the terminal's top), the trust prompt and
// /model's picker (screen waits).
async function wholeShots(kit, page) {
  const out = [];
  await page.js(set('o1', { kind: 'question' }));
  out.push(await shot(kit, page, 'tc-question.png', { screen: { kind: 'question' } }));
  judgeWhole(kit, out[out.length - 1]);
  await page.js("localStorage.removeItem('aidinal-phone-pick-hints'); true");
  await page.js(set('o1', { kind: 'keys' }));
  await page.js("window.__tc.wait('o1', 'keys')");
  const keys = await shot(kit, page, 'tc-keys-wait.png', { screen: { kind: 'keys' } });
  judgeWhole(kit, keys, { wait: true });
  if (!keys.note) kit.fail(`tc-keys-wait.png: the hint on how to answer a wait did not show, so the shot does not prove it leaves Covort's box in place: ${JSON.stringify(keys.note)}.`);
  out.push(keys);
  await page.js("window.__tc.wait('o1', '')");
  for (const [file, kind] of [['tc-trust.png', 'trust'], ['tc-model-picker.png', 'picker']]) {
    await page.js(set('o1', { kind }));
    const m = await shot(kit, page, file, { screen: { kind } });
    judgeWhole(kit, m, { wait: true, fromTop: kind === 'trust' });
    out.push(m);
  }
  return out;
}

// The normal shape: short, then scrolled up into its history with Jump; a selection with Copy all.
async function normalShots(kit, page) {
  const out = [];
  const short = { kind: 'normal', history: 4 };
  await page.js(set('o1', short));
  const high = await shot(kit, page, 'tc-normal-short.png', { screen: short });
  judgeCrop(kit, high);
  if (!(high.top < high.rows - 5 && high.boxTop === 0)) kit.fail(`tc-normal-short.png: the box is not high on the screen with the rows above it top-aligned: ${JSON.stringify({ top: high.top, rows: high.rows, boxTop: high.boxTop })}.`);
  out.push(high);
  await page.js(set('o1', { kind: 'normal', history: 60 }));
  await drawn(kit, page, 'tc-normal-scrolled.png', '.sheet', 'o1', { kind: 'normal', history: 60 });
  await page.js("(() => { const l = document.querySelector('.sheet .term-text'); l.scrollTop = Math.max(0, l.scrollTop - 30 * 15); l.dispatchEvent(new Event('scroll')); return true; })()");
  const scrolled = await shot(kit, page, 'tc-normal-scrolled.png');
  if (!scrolled.jump) kit.fail(`tc-normal-scrolled.png: Jump to newest does not show: ${JSON.stringify(scrolled)}.`);
  judgeAlways(kit, scrolled);
  out.push(scrolled);
  await page.js("(() => { const j = document.querySelector('.sheet .jump-bar .jump'); if (j) j.click(); return true; })()");
  await page.js(set('o1', { kind: 'idle' }));
  await drawn(kit, page, 'tc-selection.png', '.sheet', 'o1', { kind: 'idle' });
  await page.js("(() => { const row = [...document.querySelectorAll('.sheet .term-text .tt-row')].find(r => /Quantities/.test(r.textContent)); const g = getSelection(); g.removeAllRanges(); const r = document.createRange(); r.selectNodeContents(row); g.addRange(r); return true; })()");
  const sel = await shot(kit, page, 'tc-selection.png');
  if (!sel.copy || sel.copy.left > 12) kit.fail(`tc-selection.png: Copy all is not at the terminal's bottom left: ${JSON.stringify(sel.copy)}.`);
  judgeAlways(kit, sel);
  out.push(sel);
  await page.js('getSelection().removeAllRanges(); true');
  await page.wait(500);
  return out;
}

// A foot taller than the reserve (6 over 5: blank ground under the line), the normal shape's reserve change to that foot
// (one size post), then a foot shorter than the reserve (4 under 6: the transcript's top rows above the room), each
// transcript reaching the line. Covort's box is held unsteady for the two foot shots, so the reserve keeps still.
async function footShots(kit, page) {
  const out = [], taller = { kind: 'idle', extra: ['  A notification from Claude Code'], history: LONG }, shorter = { kind: 'idle', status: false, history: LONG };
  await page.js('window.__tcSteady = false; true');
  await page.js(set('o1', taller));
  const t = await shot(kit, page, 'tc-foot-taller.png', { screen: taller });
  judgeCrop(kit, t);
  const ground = t.visibleBottom - t.ruleTop;
  if (!(t.top === t.rows - 6 && t.boxTop === 0 && ground >= t.pitch - 0.5)) kit.fail(`tc-foot-taller.png: a foot of 6 over a reserve of 5 leaves blank ground under the line: ${JSON.stringify({ top: t.top, rows: t.rows, boxTop: t.boxTop, ground, pitch: t.pitch })}.`);
  out.push(t);
  const before = t.sizes, normal = { kind: 'normal', extra: ['  A notification from Claude Code'] };
  await page.js('window.__tcSteady = true; true');
  await page.js(set('o1', normal));
  await page.wait(2600);
  const m = await shot(kit, page, 'tc-normal-reserve.png', { screen: normal });
  if (m.sizes !== before + 1 || !m.lastSize || m.lastSize.rows !== t.lastSize.rows + 1) kit.fail(`tc-normal-reserve.png: one size post with one more hidden row was due: ${before} then ${m.sizes}, ${JSON.stringify(m.lastSize)}.`);
  judgeCrop(kit, m);
  out.push(m);
  await page.js('window.__tcSteady = false; true');
  await page.js(set('o1', shorter));
  const s1 = await shot(kit, page, 'tc-foot-shorter.png', { screen: shorter });
  judgeCrop(kit, s1);
  if (!(s1.top === s1.rows - 4 && s1.boxTop >= s1.pitch * 0.5 && s1.sizes === m.sizes)) kit.fail(`tc-foot-shorter.png: a foot of 4 under a reserve of 6 leaves the transcript's top rows above the room: ${JSON.stringify({ top: s1.top, rows: s1.rows, boxTop: s1.boxTop, pitch: s1.pitch, sizes: s1.sizes })}.`);
  out.push(s1);
  await page.js('window.__tcSteady = true; true');
  return out;
}

async function keyboardShot(kit, page, part, file, orb) {
  await page.js(`document.querySelector(${JSON.stringify(part)} + ' .term-compose-box').focus({ preventScroll: true }); window.__keyboard(${KEYBOARD_PX}); true`);
  await page.wait(1200);
  const m = await shot(kit, page, file, { part, orb });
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
    await page.wait(1500);
    const opened = await page.js("window.__render.sizes.filter(s => s.orb === 'main').length");
    if (opened !== 1) kit.fail(`the home's main orb terminal made ${opened} size posts at open; one was due.`);
    await page.js(set('main', { kind: 'idle', history: LONG }));
    await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
    const home = await shot(kit, page, 'tc-home.png', { part: '[data-part="chat"]', orb: 'main', screen: { kind: 'idle', history: LONG } });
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
    return { resting, rowPx: px, rows: Math.floor(resting / px) + ${RESERVE_START}, least: Math.floor(resting / (px + ${ROW_SLACK})) + ${RESERVE_START}, most: Math.floor(resting / (px - ${ROW_SLACK})) + ${RESERVE_START} }; })()`);
  // xterm draws its screen in whole px, so the row the claim was made by (measured at another row count) may differ
  // from this one by a few hundredths of a px
  if (claims.length !== 1 || claims[0].rows < room.least || claims[0].rows > room.most) kit.fail(`opening the terminal was not one claim of the resting room's rows plus RESERVE.start: ${JSON.stringify({ claims, room })}.`);
  const cropped = await croppedShots(kit, page);
  const log = await sizeLog(kit, page);
  const whole = await wholeShots(kit, page);
  const normal = await normalShots(kit, page);
  const sheetKeyboard = await keyboardShot(kit, page, '.sheet', 'tc-keyboard-sheet.png', 'o1');
  const foot = await footShots(kit, page);
  page.close();
  const home = await homeShots(kit);
  const shots = [...cropped, ...whole, ...normal, sheetKeyboard, ...foot, ...home];
  // Covort's box never moves on the sheet with the keyboard closed: not for the crop, a wait, its hint, a note or a dialog.
  const tops = [...cropped, ...whole, ...normal, ...foot].map(m => m.composeTop);
  if (Math.max(...tops) - Math.min(...tops) > 0.5) kit.fail(`Covort's box moved between shots on the sheet: ${JSON.stringify([...cropped, ...whole, ...normal, ...foot].map(m => [m.file, m.composeTop, m.note && m.note.text]))}.`);
  const summary = { window: { width: WIDTH, height: HEIGHT, scale: kit.scale, keyboard: KEYBOARD_PX }, reserveStart: RESERVE_START, claims, room, sizeLog: log,
    shots: shots.map(s => ({ file: s.file, cropped: s.cropped, top: s.top, want: s.want, rows: s.rows, boxTop: s.boxTop, ruleTop: s.ruleTop, visibleBottom: s.visibleBottom, composeTop: s.composeTop,
      note: s.note, reached: s.reached, dollar: s.dollar, status: s.status, sizes: s.sizes })) };
  kit.write('tc-term.json', summary);
  return { shots: shots.map(s => s.file) };
};
