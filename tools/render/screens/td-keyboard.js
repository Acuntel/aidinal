'use strict';
// What a focus does to the phone page (TD decisions 5 to 8; TDF), rendered hidden (see tools/render/harness.js) on the
// real phone page (phone.html with every script it loads) with an iPhone's coarse pointer, tc-term.js's stream stand-ins
// and a visual viewport stand-in whose height, offsetTop (iOS's pan) and keyboard picture the screen sets. Focus is
// emulated through CDP (Emulation.setFocusEmulationEnabled), so the hidden page takes the focus as a phone does. The
// keyboard's height is kept from an earlier launch (localStorage 'aidinal-phone-kb': 336 upright, 200 sideways), as
// after Sam's first keyboard. Frames are sampled after paint: a MessageChannel message posted from requestAnimationFrame,
// dropped when one of the screen's own scripts ran between the paint and the sample.
//   td-sheet-term-instant.png  the instant of a tap's focus in Covort's box on an orb's Terminal sheet: the sheet already
//                              holds the visible part, the keyboard has not come up, the page's ground under it
//   td-sheet-term-keyboard.png the same with the keyboard up: the header, the tabs and the terminal's top whole
//   td-home-term-instant.png, td-home-term-keyboard.png  the home's main orb terminal, the same two moments
//   td-sheet-plain-instant.png, td-sheet-plain-keyboard.png  an orb's Plain sheet, the same two moments
//   td-home-plain-keyboard.png the home's Plain bar on the keyboard after its glide
//   td-short-230.png           upright with a visible part of 230 px: the title bar and Covort's box, nothing else
//   td-wide-sheet.png          844 by 390 with a 200 px keyboard: an orb's Terminal sheet docked on the right
//   td-wide-main.png           844 by 390 with a 200 px keyboard: the main orb docked with its terminal, no sheet open
// Checks, each with its number in td-keyboard.json: (1) a focus with no preventScroll places the page at once (--vvh
// 508px, open, the field's bottom at or above 508.5); (2) scrollIntoView nearest and center move no ancestor after the
// next frame, and on the Plain sheet no painted frame shows it scrolled; (3) the Terminal sheet clips, and at 230 px
// nothing scrolls, the bar stays at 10, the tabs and meta step aside and Covort's box stays in view; (4) iOS's order (a
// pan to the field's rect at focus, then the resize) pans 0 and keeps the landmarks in view in every frame, and with the
// keyboard up each landmark's top is where it was before the tap, within 1 px (4b); (5) a top moved with no event is
// followed within 2 frames; (6) after a blur nothing is scrolled, the home is back where it was and the page rests; (7)
// the Plain sheet has no scroll range at the instant of the focus; (8) and (8b) the wide panes: the head where it was
// with the keyboard down, Covort's box and the status line (or the status line stepped aside) inside the terminal's
// frame, and the pane's foot on the screen with the keyboard down;
// (9) the home terminal's width with the keyboard up and down; (10) under a placed sheet or card only the page's own
// ground, in the hit test and in the PNG; (11) the home's Plain bar glides onto the keyboard with nothing moved. Every
// name, path and number is made up; nothing leaves this computer.
const fs = require('fs');
const path = require('path');
const TC = require('./tc-term');

const P = TC.parts;
const ROOT = path.join(__dirname, '..', '..', '..');
const PAGE = '/phone-td-keyboard';
const KB = 336, WIDE_KB = 200, SHORT_VVH = 230;
const NARROW = Object.freeze({ width: 390, height: 844 }), WIDE = Object.freeze({ width: 844, height: 390 });
const GUESSES = Object.freeze({ portrait: KB, landscape: WIDE_KB });
const BG = Object.freeze([10, 15, 14]), BG_SLACK = 2;   // --bg, #0a0f0e
const SLIDE_MS = 250, GLIDE_MS = 370, SETTLE_MS = 900, FRAMES_MOST = 2, HALF = 0.5;
const SHEET_MARKS = Object.freeze(['.sheet .sheet-bar', '.sheet .tabs', '.sheet .term-frame']);
const HOME_MARKS = Object.freeze(['.main-card .main-head', '.main-card .tabs', '.main-card .term-frame']);

// ---------- in the page, before its own scripts ----------

// The kept keyboard heights, the visual viewport stand-in, the frame sampler and the page's own measures (window.__td).
function tdKit(guesses) {
  try { localStorage.setItem('aidinal-phone-kb', JSON.stringify(guesses)); } catch (e) { /* the run checks the placement itself */ }
  const vv = new EventTarget(), s = { kb: 0, pan: 0, h: null }, td = { dirty: false, frames: null, spec: null, up: false, dropped: 0 };
  Object.defineProperties(vv, { height: { get: () => (s.h === null ? window.innerHeight - s.kb : s.h) }, width: { get: () => window.innerWidth },
    offsetTop: { get: () => s.pan }, offsetLeft: { get: () => 0 }, scale: { get: () => 1 }, pageTop: { get: () => s.pan + window.scrollY } });
  Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => vv });
  const pad = px => {
    let el = document.getElementById('render-keyboard');
    if (!el) { el = document.createElement('div'); el.id = 'render-keyboard'; document.body.append(el); }
    el.style.cssText = `position:fixed;left:0;right:0;bottom:0;height:${px}px;z-index:99;background:linear-gradient(#2c3035,#232629);border-top:1px solid #3a3f44`;
    el.hidden = !px;
    td.up = px > 0;
  };
  td.vv = o => { td.dirty = true; if ('kb' in o) s.kb = o.kb; if ('pan' in o) s.pan = o.pan; if ('h' in o) s.h = o.h; if ('pad' in o) pad(o.pad); (o.fire || []).forEach(n => vv.dispatchEvent(new Event(n))); return true; };
  td.keyboard = px => td.vv({ kb: px, h: null, pad: px, fire: ['resize'] });
  window.__keyboard = td.keyboard;
  td.touch = () => { td.dirty = true; return true; };
  const r1 = n => Math.round(n * 10) / 10;
  const name = el => (el ? el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + (typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '') : null);
  const see = () => ({ top: vv.offsetTop, bottom: vv.offsetTop + vv.height });
  td.rect = sel => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { top: r1(r.top), bottom: r1(r.bottom), left: r1(r.left), right: r1(r.right), width: r1(r.width), height: r1(r.height) }; };
  td.marks = sels => Object.fromEntries(sels.map(sel => {
    const el = document.querySelector(sel);
    if (!el) return [sel, null];
    const r = el.getBoundingClientRect(), v = see(), shown = getComputedStyle(el).display !== 'none' && r.height > 0;
    return [sel, { top: r1(r.top), bottom: r1(r.bottom), shown, inside: !shown || (r.top >= v.top - 0.5 && r.bottom <= v.bottom + 0.5), topInside: !shown || (r.top >= v.top - 0.5 && r.top <= v.bottom) }];
  }));
  // what lies under the visible part, every 20 px down to the window's foot, and whether it is the holder, inside it, or body
  td.under = holder => {
    const v = see(), h = document.querySelector(holder), out = [];
    for (let y = Math.ceil(v.bottom); y <= innerHeight - 1; y += 20) {
      const el = document.elementFromPoint(195, y);
      out.push({ y, el: name(el), ok: el === document.body || Boolean(h && el && h.contains(el)) });
    }
    return out;
  };
  td.chain = field => { const a = document.querySelector(field), out = []; for (let el = a && a.parentElement; el; el = el.parentElement) out.push([name(el), r1(el.scrollTop)]); return [...out, ['window', r1(window.scrollY)]]; };
  td.vars = () => { const st = document.documentElement.style, d = document.documentElement.dataset; return { vvh: st.getPropertyValue('--vvh'), vvtop: st.getPropertyValue('--vvtop'), kb: st.getPropertyValue('--kb'), keyboard: d.keyboard || '', room: d.room || '', glide: d.glide || '' }; };
  td.probe = () => {
    const sp = td.spec || {}, sheet = sp.sheet ? document.querySelector(sp.sheet) : null;
    return { up: td.up, vars: td.vars(), scrollY: r1(window.scrollY), marks: sp.marks ? td.marks(sp.marks) : null, under: sp.holder && !td.up ? td.under(sp.holder) : null,
      chain: sp.field ? td.chain(sp.field) : null, sheetTop: sheet ? sheet.scrollTop : null, bar: sp.bar ? td.rect(sp.bar) : null };
  };
  const ch = new MessageChannel();
  ch.port1.onmessage = () => { if (!td.frames) return; if (td.dirty) { td.dropped += 1; return; } td.frames.push(td.probe()); };
  const loop = () => requestAnimationFrame(() => { if (!td.frames) return; td.dirty = false; ch.port2.postMessage(0); loop(); });
  td.start = spec => { td.spec = spec; td.frames = []; td.dropped = 0; td.dirty = false; loop(); return true; };
  td.stop = () => { const out = { frames: td.frames || [], dropped: td.dropped }; td.frames = null; return out; };
  td.painted = () => new Promise(res => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => res(true); c.port2.postMessage(0); }));
  // a focus as a tap gives it (no preventScroll), and the page in that same task: where UIKit would pan to (the field's
  // rect at focus against the keyboard to come), the holder's scroll and what lies under it
  td.focusNow = (field, holder, kb, scroll) => {
    td.dirty = true;
    const a = document.querySelector(field), before = td.chain(field);
    a.focus();
    const f = a.getBoundingClientRect(), h = scroll ? document.querySelector(scroll) : null;
    return { focused: document.activeElement === a, vars: td.vars(), fieldBottom: r1(f.bottom), pan: Math.max(0, Math.round(f.bottom + 8 - (innerHeight - kb))),
      held: h ? { top: h.scrollTop, range: h.scrollHeight - h.clientHeight } : null, under: holder ? td.under(holder) : null, before, chain: td.chain(field) };
  };
  // iOS's caret reveal stood in by scrollIntoView: every ancestor's scroll before and after the next paint, then put back
  td.reveal = async (field, block, watch) => {
    td.dirty = true;
    const a = document.querySelector(field), w = watch ? document.querySelector(watch) : null, before = td.chain(field), els = [];
    for (let el = a.parentElement; el; el = el.parentElement) els.push([el, el.scrollTop]);
    const y = window.scrollY;
    a.scrollIntoView({ block });
    await td.painted();
    const after = td.chain(field), watched = w ? w.scrollTop : null;
    els.forEach(([el, t]) => { if (el.scrollTop !== t) el.scrollTop = t; });
    if (window.scrollY !== y) window.scrollTo(0, y);
    return { block, before, after, watched };
  };
  // a top iOS moves with no event (WebKit 237851): frames until the page's --vvtop says it
  td.follow = (px, most) => new Promise(res => {
    s.pan = px;
    let n = 0;
    const next = () => requestAnimationFrame(() => {
      n += 1;
      const c = new MessageChannel();
      c.port1.onmessage = () => { const v = td.vars().vvtop; if (v === `${px}px` || n >= most + 3) res({ frames: n, vvtop: v }); else next(); };
      c.port2.postMessage(0);
    });
    next();
  });
  window.__td = td;
}

// ---------- the harness's side ----------

// The real page with the coarse pointer, the stream's stand-ins and this screen's kit first in its head.
function pageCopy() {
  const page = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  const head = [[P.coarse, ''], [P.standIns, JSON.stringify(P.COMPUTER)], [tdKit, JSON.stringify(GUESSES)]].map(([fn, a]) => `<script>(${fn.toString()})(${a});</script>`).join('');
  return page.replace(/<head>/i, m => m + head);
}

const q = v => JSON.stringify(v);
const td = (page, call) => page.js(`window.__td.${call}`);

async function openPage(kit, size) {
  const page = P.told(await kit.open({ path: PAGE, width: size.width, height: size.height, background: '#0a0f0e' }));
  const dbg = page.win.webContents.debugger;
  dbg.attach('1.3');
  await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.until("document.getElementById('app').dataset.mode === 'online' && document.querySelectorAll('[data-act=\"orb\"]').length >= 1");
  return page;
}

async function openSheetTerm(page) {
  await page.js(`localStorage.setItem('aidinal-phone-tab', 'term'); document.querySelector('[data-act="orb"][data-orb="0"]').click(); true`);
  await page.until("!!document.querySelector('.sheet [data-act=\"tab\"][data-tab=\"term\"]')");
  await page.js(`document.querySelector('.sheet [data-act="tab"][data-tab="term"]').click(); true`);
  await page.until("(() => { const s = window.__render.sizes.filter(x => x.orb === 'o1').slice(-1)[0], r = document.querySelector('.sheet .xterm-rows'); return Boolean(s && s.cols && r && r.children.length === s.rows); })()", 20000);
  await page.js(P.set('o1', { kind: 'idle', history: P.LONG }));
  await page.wait(SETTLE_MS);
}

async function openHomeTerm(page) {
  await page.js(`document.querySelector('[data-act="main-tab"][data-tab="term"]').click(); true`);
  await page.until("(() => { const s = window.__render.sizes.filter(x => x.orb === 'main').slice(-1)[0], r = document.querySelector('[data-part=\"chat\"] .xterm-rows'); return Boolean(s && s.cols && r && r.children.length === s.rows); })()", 20000);
  await page.js(P.set('main', { kind: 'idle', history: P.LONG }));
  await page.wait(SETTLE_MS);
}

// The keyboard down, nothing focused, every sheet at its top; then a moment for the page to rest.
async function reset(page) {
  await page.js("window.__td.keyboard(0); window.__td.vv({ pan: 0 }); document.activeElement && document.activeElement.blur(); document.querySelectorAll('.sheet').forEach(s => { s.scrollTop = 0; }); true");
  await page.wait(SETTLE_MS);
}

// The PNG's strip under the visible part, over the page's width less its scroll bar: how many pixels lie more than
// BG_SLACK from --bg in any channel. Electron is loaded here only, inside the harness.
function stripOff(file, scale, strip) {
  const { nativeImage } = require('electron');
  const img = nativeImage.createFromPath(file), { width, height } = img.getSize(), bmp = img.toBitmap();
  let off = 0, seen = 0, worst = 0;
  const y0 = Math.ceil(strip.top * scale), y1 = Math.min(height, Math.floor(strip.bottom * scale)), x1 = Math.min(width, Math.floor(strip.right * scale));
  for (let y = y0; y < y1; y += 1) for (let x = 0; x < x1; x += 1) {
    const i = (y * width + x) * 4, d = Math.max(Math.abs(bmp[i + 2] - BG[0]), Math.abs(bmp[i + 1] - BG[1]), Math.abs(bmp[i] - BG[2]));   // BGRA
    seen += 1; worst = Math.max(worst, d); if (d > BG_SLACK) off += 1;
  }
  return { seen, off, worst };
}

// The ancestors (and the window) whose scroll differs between two chains, as words; the document's own scroller is
// left out where the page may move under a fixed card (PZ 14e puts it back).
const moves = (a, b, o = {}) => a.map((x, i) => [x, b[i]]).filter(([x, y]) => y && !(o.page && /^(html|window)/.test(x[0])) && Math.abs(x[1] - y[1]) > HALF).map(([x, y]) => `${x[0]} ${x[1]} to ${y[1]}`);
const changed = r => moves(r.before, r.after);
const fail = (kit, file, why, data) => kit.fail(`${file}: ${why}. ${JSON.stringify(data).slice(0, 900)}`);

// One placed box from its tap to the keyboard up, then the two reveals and a blur: checks (1), (2), (4), (6), (7), (10).
async function walk(kit, page, t) {
  const r = { name: t.name };
  r.scrollBefore = await page.js('window.scrollY');
  r.down = await td(page, `marks(${q(t.marks)})`);
  r.focus = await td(page, `focusNow(${q(t.field)}, ${q(t.holder)}, ${KB}, ${q(t.scroll || null)})`);
  await td(page, `start(${q({ marks: t.marks, holder: t.holder, field: t.field })})`);
  await td(page, `vv({ pan: ${r.focus.pan}, h: innerHeight, fire: ['scroll'] })`);   // UIKit's pan, the height still the window's
  await page.wait(SLIDE_MS / 2);
  const instant = await page.shot(`${t.name}-instant.png`);
  r.strip = stripOff(instant.file, kit.scale, { top: NARROW.height - KB, bottom: NARROW.height, right: await page.js('document.documentElement.clientWidth') });
  r.ground = await page.js("(() => { const c = getComputedStyle(document.body, '::after'); return { content: c.content, height: c.height, zIndex: c.zIndex, background: c.backgroundColor }; })()");
  await page.wait(SLIDE_MS / 2);
  await td(page, `vv({ kb: ${KB}, h: null, pad: ${KB}, fire: ['resize'] })`);
  await page.wait(SETTLE_MS);
  r.sampled = await td(page, 'stop()');
  r.keyboard = { vars: await td(page, 'vars()'), marks: await td(page, `marks(${q(t.marks)})`), width: await td(page, `rect(${q(t.width || t.holder)})`) };
  await page.shot(`${t.name}-keyboard.png`);
  r.nearest = await td(page, `reveal(${q(t.field)}, 'nearest')`);
  r.center = await td(page, `reveal(${q(t.field)}, 'center')`);
  await page.js('window.__td.touch(); document.activeElement && document.activeElement.blur(); window.__td.keyboard(0); true');
  await page.wait(SETTLE_MS);
  r.after = { vars: await td(page, 'vars()'), chain: await td(page, `chain(${q(t.field)})`), scrollY: await page.js('window.scrollY') };
  judgeWalk(kit, t, r);
  return r;
}

function judgeWalk(kit, t, r) {
  const f = `${t.name}-instant.png`, frames = r.sampled.frames;
  if (!r.focus.focused || r.focus.vars.vvh !== `${NARROW.height - KB}px` || r.focus.vars.keyboard !== 'open' || r.focus.fieldBottom > NARROW.height - KB + HALF) fail(kit, f, '(1) the focus did not place the page at once', r.focus);
  if (r.focus.pan !== 0) fail(kit, f, `(4) UIKit would pan ${r.focus.pan} px`, r.focus);
  if (t.scroll && (r.focus.held.range !== 0 || r.focus.held.top !== 0)) fail(kit, f, '(7) the sheet can scroll at the instant of the focus', r.focus.held);
  const badUnder = [r.focus.under, ...frames.map(x => x.under)].filter(Boolean).flat().filter(h => !h.ok);
  if (badUnder.length) fail(kit, f, '(10) something of the page shows under the placed holder', badUnder.slice(0, 6));
  if (r.strip.off > 0) fail(kit, f, `(10) ${r.strip.off} of ${r.strip.seen} pixels under it are not the page's ground (worst ${r.strip.worst})`, r.strip);
  const cut = frames.filter(x => x.marks && Object.entries(x.marks).some(([sel, m]) => m && (sel.endsWith('.term-frame') ? !m.topInside : !m.inside)));
  if (cut.length) fail(kit, f, `(4) a landmark left the visible part in ${cut.length} of ${frames.length} frames`, cut[0].marks);
  const shifted = Object.entries(r.keyboard.marks).filter(([sel, m]) => m && m.shown && r.down[sel] && r.down[sel].shown && Math.abs(m.top - r.down[sel].top) > 1);
  if (shifted.length) fail(kit, f, `(4b) ${shifted.map(([sel, m]) => `${sel} moved from ${r.down[sel].top} to ${m.top}`).join(', ')} with the keyboard up`, { down: r.down, up: r.keyboard.marks });
  const moved = [r.focus.chain, ...frames.map(x => x.chain)].filter(c => c && moves(r.focus.before, c, { page: true }).length);
  if (!frames.length || moved.length) fail(kit, f, `(4) an ancestor scrolled in ${moved.length} of ${frames.length + 1} looks`, moved.length ? moves(r.focus.before, moved[0], { page: true }) : {});
  for (const rv of [r.nearest, r.center]) if (changed(rv).length) fail(kit, f, `(2) scrollIntoView ${rv.block} moved ${changed(rv).join(', ')}`, rv);
  if (r.after.vars.vvh !== `${NARROW.height}px` || r.after.chain.some(c => !/^(html|window)/.test(c[0]) && c[1] !== 0)) fail(kit, f, '(6) after the blur the page did not rest unscrolled', r.after);
  if (typeof t.scrollBack === 'number' && Math.abs(r.after.scrollY - t.scrollBack) > 1) fail(kit, f, `(6) the home is at ${r.after.scrollY}, not back at ${t.scrollBack}`, r.after);
}

// (5): a resize read with offsetTop 0, then the pan with no event; the frames until --vvtop says it.
async function silentPan(kit, page, field) {
  await td(page, `focusNow(${q(field)}, null, ${KB}, null)`);
  await td(page, `vv({ kb: ${KB}, pan: 0, h: null, pad: ${KB}, fire: ['resize'] })`);
  await page.wait(60);
  const r = await td(page, 'follow(296, 2)');
  if (r.vvtop !== '296px' || r.frames > FRAMES_MOST) kit.fail(`(5) a pan of 296 with no event was not followed within ${FRAMES_MOST} frames: ${q(r)}.`);
  await reset(page);
  return r;
}

// (2) on the Plain sheet, frame by frame: a center reveal never paints the sheet scrolled or its bar moved.
async function plainFrames(kit, page) {
  await td(page, `start(${q({ sheet: '.sheet', bar: '.sheet .sheet-bar' })})`);
  await page.js("window.__td.touch(); document.querySelector('.sheet form.composer textarea').scrollIntoView({ block: 'center' }); true");
  await page.wait(400);
  const s = await td(page, 'stop()');
  const bad = s.frames.filter(x => x.sheetTop !== 0 || Math.abs(x.bar.top - 10) > HALF);
  if (!s.frames.length || bad.length) kit.fail(`(2) the Plain sheet painted scrolled in ${bad.length} of ${s.frames.length} frames: ${q(bad[0] || {})}.`);
  return { frames: s.frames.length, dropped: s.dropped, bad: bad.length, sheetTops: [...new Set(s.frames.map(x => x.sheetTop))], barTops: [...new Set(s.frames.map(x => x.bar.top))] };
}

// (3): the Terminal sheet at a visible part of 230 px, upright.
async function shortRoom(kit, page) {
  await page.js("document.querySelector('.sheet .term-compose-box').focus({ preventScroll: true }); true");
  await td(page, `keyboard(${NARROW.height - SHORT_VVH})`);
  await page.wait(SETTLE_MS);
  const r = await page.js(`(() => { const s = document.querySelector('.sheet'), a = document.querySelector('.sheet .term-compose-box'), shown = sel => { const e = document.querySelector(sel); return e ? getComputedStyle(e).display : 'absent'; };
    const range = s.scrollHeight - s.clientHeight; a.scrollIntoView(); const first = s.scrollTop; s.scrollTop = 40; const second = s.scrollTop;
    return { overflowY: getComputedStyle(s).overflowY, range, afterReveal: first, afterSet40: second, barTop: window.__td.rect('.sheet .sheet-bar').top, tabs: shown('.sheet .tabs'), meta: shown('.sheet .sheet-meta'),
      boxBottom: window.__td.rect('.sheet .term-compose').bottom, statusBottom: window.__td.rect('.sheet .term-status').bottom, vars: window.__td.vars() }; })()`);
  await page.shot('td-short-230.png');
  const why = [];
  if (r.overflowY !== 'clip') why.push(`overflow-y is ${r.overflowY}`);
  if (r.afterReveal !== 0 || r.afterSet40 !== 0) why.push(`it scrolled (${r.afterReveal}, ${r.afterSet40})`);
  if (Math.abs(r.barTop - 10) > HALF) why.push(`its bar is at ${r.barTop}`);
  if (r.tabs !== 'none' || !['none', 'absent'].includes(r.meta)) why.push(`the tabs (${r.tabs}) or the meta line (${r.meta}) still show`);
  if (r.boxBottom > SHORT_VVH + HALF || r.statusBottom > SHORT_VVH + HALF) why.push(`Covort's box ends at ${r.boxBottom} and its status line at ${r.statusBottom}`);
  if (r.vars.vvh !== `${SHORT_VVH}px` || r.vars.room !== 'short') why.push(`the page is not marked short at 230 (${q(r.vars)})`);
  why.forEach(w => kit.fail(`td-short-230.png: (3) ${w}. ${q(r)}`));
  await reset(page);
  return r;
}

// (11): the home's Plain bar, focused as the first tap focuses it, glides onto the keyboard with nothing moved.
async function homePlain(kit, page) {
  const y = await page.js('window.scrollY');
  await td(page, `start(${q({ marks: ['.top', '.title'] })})`);
  const focused = await page.js("(() => { window.__td.touch(); const a = document.querySelector('#say-text'); a.focus({ preventScroll: true }); return document.activeElement === a && !a.disabled; })()");
  await page.wait(GLIDE_MS);
  const bar = await td(page, "rect('#app > [data-part=\"composer\"]')");
  await td(page, `vv({ kb: ${KB}, h: null, pad: ${KB}, fire: ['resize'] })`);
  await page.wait(SETTLE_MS);
  const s = await td(page, 'stop()');
  await page.shot('td-home-plain-keyboard.png');
  const yAfter = await page.js('window.scrollY');
  const cut = s.frames.filter(x => Object.values(x.marks).some(m => m && !m.inside));
  if (!focused || yAfter !== y || cut.length || !s.frames.length || Math.abs(bar.bottom - (NARROW.height - KB)) > 1) {
    kit.fail(`td-home-plain-keyboard.png: (11) the home bar did not glide onto the keyboard with nothing moved: ${q({ focused, y, yAfter, cut: cut.length, frames: s.frames.length, bar })}.`);
  }
  await reset(page);
  return { focused, scrollY: [y, yAfter], barBottom: bar.bottom, frames: s.frames.length, dropped: s.dropped, cut: cut.length };
}

async function narrowSheet(kit, out) {
  const page = await openPage(kit, NARROW);
  try {
    out.guess = await page.js('window.AidinalPhoneViewport.keyboardGuess()');
    await openSheetTerm(page);
    const term = { name: 'td-sheet-term', field: '.sheet .term-compose-box', holder: '.sheet', marks: SHEET_MARKS };
    out.sheetTerm = await walk(kit, page, term);
    out.sheetOverflow = await page.js("getComputedStyle(document.querySelector('.sheet')).overflowY");
    if (out.sheetOverflow !== 'clip') kit.fail(`(3) the Terminal sheet's overflow-y is ${out.sheetOverflow}, not clip.`);
    out.silentPan = await silentPan(kit, page, term.field);
    out.short = await shortRoom(kit, page);
    await page.js(`document.querySelector('.sheet [data-act="tab"][data-tab="plain"]').click(); true`);
    await page.until("!!document.querySelector('.sheet form.composer textarea')", 8000);
    await page.wait(SETTLE_MS);
    const plain = { name: 'td-sheet-plain', field: '.sheet form.composer textarea', holder: '.sheet', scroll: '.sheet', marks: ['.sheet .sheet-bar', '.sheet .tabs'] };
    out.sheetPlain = await walk(kit, page, plain);
    await page.js("document.querySelector('.sheet form.composer textarea').focus({ preventScroll: true }); window.__td.keyboard(336); true");
    await page.wait(SETTLE_MS);
    out.plainFrames = await plainFrames(kit, page);
    P.pageErrors(kit, page, 'td-keyboard (sheet)');
  } finally { page.close(); }
}

async function narrowHome(kit, out) {
  const page = await openPage(kit, NARROW);
  try {
    out.homePlain = await homePlain(kit, page);
    await openHomeTerm(page);
    await page.js('window.scrollTo(0, document.documentElement.scrollHeight); true');
    await page.wait(400);
    const y = await page.js('window.scrollY');
    const down = await td(page, "rect('.main-card .term-view')");
    const t = { name: 'td-home-term', field: '[data-part="chat"] .term-compose-box', holder: '.main-card', width: '.main-card .term-view', marks: HOME_MARKS, scrollBack: y };
    out.homeTerm = await walk(kit, page, t);
    out.homeWidth = { down: down.width, up: out.homeTerm.keyboard.width.width, scrollY: y };
    if (Math.abs(down.width - out.homeTerm.keyboard.width.width) > HALF) kit.fail(`(9) the home's terminal is ${down.width} px wide with the keyboard down and ${out.homeTerm.keyboard.width.width} with it up.`);
    P.pageErrors(kit, page, 'td-keyboard (home)');
  } finally { page.close(); }
}

// (8) and (8b): a pane docked on the right holds the visible part with a 200 px keyboard, clipped, nothing scrolls.
async function widePane(kit, page, o) {
  const down = await td(page, `rect(${q(o.width)})`), headDown = await td(page, `rect(${q(o.head)})`), paneDown = await td(page, `rect(${q(o.pane)})`);
  await page.js(`document.querySelector(${q(o.field)}).focus({ preventScroll: true }); true`);
  await td(page, `keyboard(${WIDE_KB})`);
  await page.wait(SETTLE_MS);
  const r = await page.js(`(() => { const p = document.querySelector(${q(o.pane)}), shown = sel => { const e = document.querySelector(sel); return e ? getComputedStyle(e).display : 'absent'; };
    return { pane: window.__td.rect(${q(o.pane)}), overflowY: getComputedStyle(p).overflowY, head: window.__td.rect(${q(o.head)}), box: window.__td.rect(${q(o.box)}),
      card: ${o.card ? `window.__td.rect(${q(o.card)})` : 'null'}, status: window.__td.rect(${q(o.status)}), statusShown: shown(${q(o.status)}), width: window.__td.rect(${q(o.width)}), tabs: shown(${q(o.tabs)}),
      meta: shown('.sheet .sheet-meta'), frameInner: (() => { const f = p.querySelector('.term-frame'), c = getComputedStyle(f); return Math.round((f.getBoundingClientRect().bottom - parseFloat(c.borderBottomWidth) - parseFloat(c.paddingBottom)) * 10) / 10; })(),
      vars: window.__td.vars() }; })()`);
  await page.shot(o.file);
  r.reveal = await td(page, `reveal(${q(o.field)}, 'center', ${q(o.pane)})`);
  r.paneTop = r.reveal.watched;
  r.widthDown = down.width;
  r.headDown = headDown;
  r.paneDown = paneDown;
  const vvh = WIDE.height - WIDE_KB, why = [];
  if (Math.abs(r.pane.top - 16) > HALF || Math.abs(r.pane.height - (vvh - 32)) > HALF) why.push(`the pane is ${r.pane.top} to ${r.pane.bottom}, not 16 to ${vvh - 16}`);
  if (r.overflowY !== 'clip') why.push(`its overflow-y is ${r.overflowY}`);
  if (r.head.top < 16 - HALF) why.push(`its head starts at ${r.head.top}`);
  if (Math.abs(r.head.top - headDown.top) > HALF) why.push(`its head moved from ${headDown.top} to ${r.head.top} with the keyboard up`);
  if (paneDown.bottom > WIDE.height - 16 + HALF) why.push(`with the keyboard down the pane runs to ${paneDown.bottom}, past the screen's ${WIDE.height - 16}`);
  if (r.box.bottom > vvh - 16 + HALF) why.push(`Covort's box ends at ${r.box.bottom}`);
  if (r.box.bottom > r.frameInner + HALF) why.push(`Covort's box ends at ${r.box.bottom}, past the terminal frame's inside (${r.frameInner})`);
  if (r.statusShown !== 'none' && (!r.status || r.status.bottom > r.frameInner + HALF)) why.push(`the status line runs past the terminal frame's inside, ${r.frameInner} (${q(r.status)})`);
  if (r.tabs !== 'none' || !['none', 'absent'].includes(r.meta)) why.push(`the tabs (${r.tabs}) or the meta line (${r.meta}) still show`);
  if (r.card && (r.card.left < r.pane.left - HALF || r.card.right > r.pane.right + HALF || r.card.top < r.pane.top - HALF || r.card.bottom > r.pane.bottom + HALF)) why.push(`the card left its pane (${q(r.card)})`);
  if (Math.abs(r.width.width - down.width) > HALF) why.push(`the terminal is ${down.width} px wide down and ${r.width.width} up`);
  if (changed(r.reveal).length) why.push(`a center reveal moved ${changed(r.reveal).join(', ')}`);
  why.forEach(w => kit.fail(`${o.file}: (8) ${w}.`));
  await reset(page);
  return r;
}

async function wide(kit, out) {
  const page = await openPage(kit, WIDE);
  try {
    await openSheetTerm(page);
    out.wideSheet = await widePane(kit, page, { file: 'td-wide-sheet.png', pane: '.sheet', field: '.sheet .term-compose-box', head: '.sheet .sheet-bar', box: '.sheet .term-compose', status: '.sheet .term-status', tabs: '.sheet .tabs', width: '.sheet .term-view' });
    await page.js(`document.querySelector('.sheet [data-act="close"]').click(); true`);
    await page.until("!document.querySelector('.sheet')", 8000);
    await openHomeTerm(page);
    out.wideMain = await widePane(kit, page, { file: 'td-wide-main.png', pane: '.app > [data-part="chat"]', field: '[data-part="chat"] .term-compose-box', head: '.main-card .main-head',
      box: '.main-card .term-compose', status: '.main-card .term-status', tabs: '.main-card .tabs', width: '.main-card .term-view', card: '.main-card' });
    P.pageErrors(kit, page, 'td-keyboard (wide)');
  } finally { page.close(); }
}

// Each landmark's top before the tap and with the keyboard up, for the run's summary.
const stillOf = w => (w ? Object.fromEntries(Object.keys(w.down).filter(k => w.down[k] && w.keyboard.marks[k]).map(k => [k, [w.down[k].top, w.keyboard.marks[k].top]])) : null);

module.exports = async function tdKeyboard(kit) {
  P.routes(kit);
  kit.route(`GET ${PAGE}`, () => pageCopy());
  const out = { window: { narrow: NARROW, wide: WIDE, scale: kit.scale, keyboard: KB, wideKeyboard: WIDE_KB } };
  await narrowSheet(kit, out);
  if (out.guess !== KB) kit.fail(`the kept keyboard height was not read at launch: ${out.guess}.`);
  await narrowHome(kit, out);
  await wide(kit, out);
  kit.write('td-keyboard.json', out);
  const pick = w => (w ? { fieldBottom: w.focus.fieldBottom, vvh: w.focus.vars.vvh, pan: w.focus.pan, held: w.focus.held, strip: w.strip, frames: w.sampled.frames.length, dropped: w.sampled.dropped,
    nearest: changed(w.nearest), center: changed(w.center), after: w.after.vars.vvh, scrollY: w.after.scrollY } : null);
  return { sheetTerm: pick(out.sheetTerm), sheetPlain: pick(out.sheetPlain), homeTerm: pick(out.homeTerm), silentPan: out.silentPan, plainFrames: out.plainFrames, homePlain: out.homePlain,
    homeWidth: out.homeWidth, short: out.short, still: { sheetTerm: stillOf(out.sheetTerm), homeTerm: stillOf(out.homeTerm), sheetPlain: stillOf(out.sheetPlain) },
    wideSheet: out.wideSheet && { pane: out.wideSheet.pane, paneDown: out.wideSheet.paneDown, head: [out.wideSheet.headDown.top, out.wideSheet.head.top], box: out.wideSheet.box,
      status: out.wideSheet.statusShown, frameInner: out.wideSheet.frameInner, paneTop: out.wideSheet.paneTop },
    wideMain: out.wideMain && { pane: out.wideMain.pane, card: out.wideMain.card, head: [out.wideMain.headDown.top, out.wideMain.head.top], box: out.wideMain.box, status: out.wideMain.statusShown,
      frameInner: out.wideMain.frameInner, width: [out.wideMain.widthDown, out.wideMain.width.width], paneTop: out.wideMain.paneTop } };
};
