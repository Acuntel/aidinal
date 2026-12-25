'use strict';
// Covort's own box at the foot of the phone terminal (TC decisions 6 to 10, web/phone-term-compose.js with
// web/phone-term-field.js typing into it), rendered hidden (tools/render/harness.js) at 390, 320 and 430 by 844. The page
// is made up here: phone.html's own styles, an orb's sheet on Terminal with a static terminal frame in its touch-screen
// look (close to TCV's, which this package does not have: the frame its own stacking context, and a clear stand-in of
// the transcript's text layer at z-index 6 over the rows, as on the real page) holding a made-up transcript down to
// Claude Code's "Worked for" line, then Covort's box, then a stand-in of the status line. The real web/phone-keys.js, web/grow.js,
// web/phone-term-box.js, the box, the field, web/phone-voice.js and web/phone-attach.js are loaded by the page, each read
// from web/ here and served beside it; the terminal, its text layer and the key sender are stand-ins (the sender keeps what it would post). No
// microphone is asked for: a recording's look is set as web/phone-voice.js sets it. For each width W:
//   tc-box-empty-W.png        the box empty and focused: one row, the + | "Message Claude Code" | the mic
//   tc-box-word-W.png         one word: the words on their own line at the top, the + and the mic under them, send shown
//   tc-box-lines3-W.png       three lines: the box grown
//   tc-box-lines6-W.png       ten lines: capped at six, scrolling inside
//   tc-box-wait-lines-W.png   a key wait over the ten lines: the half-strength copy as tall as the words were, the rect unchanged
//   tc-box-keyboard-W.png     the same with the keyboard open: a shorter frame, so fewer lines
//   tc-box-wait-keyboard-W.png a key wait over them with the keyboard open: the rect unchanged
//   tc-box-own-W.png          Claude Code's own words (a + path) as the grey line, the draft empty, send shown
//   tc-box-own-draft-W.png    the grey line with a draft under it
//   tc-box-wait-W.png         a key wait: the box dimmed in place, the draft a half-strength mirror, its rect unchanged
//   tc-box-own-long-W.png     a long + path (three lines and more) as the grey line over ten lines: two whole lines, none cut
//   tc-box-own-bang-W.png     Claude Code's bash mode with an empty line: a grey "!", the draft empty, send shown
//   tc-box-rec-row-W.png      recording from the empty box: the pill across the row
//   tc-box-rec-stack-W.png    recording with words: the words at the top, the pill in the controls row
//   tc-box-writing-W.png      "Writing it down." in the controls row
//   tc-box-note-W.png         the microphone's error note above the box at its left, with Try again
//   tc-box-commands-W.png     the older shape's commands list above the box, live /m
// Since TD the box is web/phone-compose.js's one box, loaded here before it, and focus is emulated through CDP, so
// :focus-visible matches as on a phone: the focused shots show the focus look on the box's own edge (its four 2 px bands
// measured in the picture, tc-box-bands in the JSON), and each width starts with the first tap (a touch on the words
// not focused yet: its pointerdown cancelled, its click focusing them with the caret at the end, nothing scrolled).
// And tc-box.json with every check's numbers: no field under 16 px, nothing marked data-zoom-held, no mark in the box,
// the +, mic and send inside the box, the mic drawn at 36 px, every button's hit area at least 44 px, the focus kept
// through the shape change, the box's rect unchanged by a key wait (a one-line draft and a ten-line one, with the keyboard
// closed and open), the grey line at most two whole lines with no padding to show a cut one in, every command and Try
// again taking a tap at its centre over the text layer's stand-in, and no page errors. Every word, path and number is
// made up; nothing leaves this computer.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const WIDTHS = Object.freeze([390, 320, 430]);
const HEIGHT = 844;
const KEYBOARD_PX = 336;
const SETTLE_MS = 400;
const TAP_MIN_PX = 44;
const MIC_PX = 36;
const SLACK_PX = 0.5;
const MODULES = Object.freeze(['phone-keys.js', 'grow.js', 'phone-compose.js', 'phone-term-box.js', 'phone-term-compose.js', 'phone-term-field.js', 'phone-voice.js', 'phone-attach.js']);
const { bandsOf, FOCUS } = require('./td-plain');
const PATH_WORDS = '"D:\\work\\restomo\\photos\\kitchen-ceiling.jpg" ';
const LONG_PATH = '"D:\\work\\restomo\\jobs\\lincoln-park\\kitchen\\photos\\ceiling-water-stain-north-corner-before-the-drying-was-set.jpg" ';
const TEN_LINES = Array.from({ length: 10 }, (_, i) => `line ${i + 1} of the note`).join('\n');
const OWN_MOST_PX = 2 * 22;   // the grey line: two lines at most
const OWN_TOP_PX = 1 + 5 + 7; // the box's edge, its padding, then the grey line's own inset

// phone.html's own policy and styles, so the made-up page looks and loads as the phone's does.
function phoneParts() {
  const html = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  const csp = (/<meta http-equiv="Content-Security-Policy"[^>]*>/i.exec(html) || [''])[0];
  const css = (/<style>([\s\S]*?)<\/style>/i.exec(html) || ['', ''])[1];
  return { csp, css };
}

// The terminal frame in its touch-screen look (TC decision 6, drawn by TCV's web/phone-term-look.js in the real page),
// the sheet around it, the transcript's colours and a stand-in of the status line under the box.
const MADE_UP_CSS = `
body { overflow:hidden; }
.tcb { height:var(--vvh, 100vh); display:flex; flex-direction:column; padding:max(20px, env(safe-area-inset-top)) 16px max(12px, env(safe-area-inset-bottom)); }
.tcb-bar { display:flex; align-items:center; gap:12px; min-height:56px; }
.tcb-title { flex:1; margin:0; font:normal 21px/1.2 Georgia, serif; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.tcb-close { display:grid; place-items:center; width:44px; height:44px; padding:0; border:1px solid var(--line); border-radius:50%; background:var(--panel); color:var(--soft); }
.tcb-close .icon { width:18px; height:18px; }
.tcb-tabs { display:grid; grid-template-columns:1fr 1fr; padding:3px; border:1px solid var(--line); border-radius:13px; background:var(--panel); margin:0 0 14px; }
.tcb-tabs span { display:grid; place-items:center; min-height:40px; border-radius:10px; color:var(--muted); font:600 14px/1 "Segoe UI", system-ui, sans-serif; }
.tcb-tabs .on { background:#1b2923; color:var(--text); box-shadow:0 2px 6px -1px #00000099, inset 0 0 0 1px #34493f; }
.term-view.has-compose .term-frame { isolation:isolate; padding:0 8px 8px; border:1px solid var(--line); border-radius:14px; background:#060a09; box-shadow:inset 0 1px 0 #ffffff08, 0 10px 24px -18px #000; }
.term-view.has-compose .term-frame:focus-within { border-color:var(--edge); }
.term-view.has-compose .term-box { padding:10px 1px 6px; border:0; border-radius:0; background:none; box-shadow:none; overflow:hidden; display:flex; flex-direction:column; justify-content:flex-end; }
.term-view.has-compose .term-frame:focus-within .term-box { border-color:transparent; }
.term-view.has-compose .term-box { position:relative; }
.tcb-layer { position:absolute; inset:0; z-index:6; background:transparent; }
.tcb-lines { flex:none; margin:0; padding:0 8px; font:12px/13.44px Consolas, "SF Mono", Menlo, monospace; color:#e6ece8; white-space:pre-wrap; overflow-wrap:anywhere; }
.tcb-lines .dim { color:#7f9389; } .tcb-lines .ok { color:#5fd38d; } .tcb-lines .warm { color:#d7875f; } .tcb-lines .b { font-weight:700; }
.term-status { display:flex; gap:0; height:16px; margin:6px 0 0; padding:0 8px; overflow:hidden; white-space:nowrap; font:11.5px/16px "Segoe UI", system-ui, sans-serif; color:var(--muted); }
.term-status .num { font-family:Consolas, monospace; font-variant-numeric:tabular-nums; color:var(--soft); }
.term-status { container-type:inline-size; }
@container (max-width:319px) { .term-status .tcb-word { display:none; } }
`;

const TRANSCRIPT = [
  '<span class="dim">\u276f</span> Wire the room quantities to the', '  scan, then tax, then the summary', '',
  '<span class="ok">\u25cf</span> <span class="b">Read</span>(src/estimate/rooms.ts)', '  <span class="dim">\u23bf  Read 214 lines</span>', '',
  '<span class="ok">\u25cf</span> <span class="b">Update</span>(src/estimate/rooms.ts)', '  <span class="dim">\u23bf  Updated the kitchen row</span>', '',
  '<span class="ok">\u25cf</span> The kitchen takes its size from', '  the scan: 12 by 14 feet, an 8 foot', '  ceiling. Tax is computed once on', '  the summed materials.', '',
  '<span class="ok">\u25cf</span> <span class="b">Bash</span>(npm test -- rooms)', '  <span class="dim">\u23bf  48 passed, 0 failed</span>', '',
  '<span class="ok">\u25cf</span> Done. Send me the drying', '  readings next and I will add the', '  drying lines.', '',
  '<span class="warm">\u273b</span> <span class="dim">Worked for 2m 13s</span>',
];

function pageHtml() {
  const { csp, css } = phoneParts();
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' + csp
    + '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover"><meta name="color-scheme" content="dark">'
    + `<title>Covort</title><style>${css}</style><style>${MADE_UP_CSS}</style>`
    + [...MODULES.map(name => `/tc-box/web/${name}`), '/tc-box/setup.js'].map(src => `<script src="${src}"></script>`).join('') + '</head><body class="has-sheet">'
    + '<div class="tcb"><div class="tcb-bar"><h2 class="tcb-title">Estimates: room quantities</h2><button type="button" class="tcb-close" aria-label="Close"><svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></button></div>'
    + '<div class="tcb-tabs"><span>Plain</span><span class="on">Terminal</span></div>'
    + '<div class="term-panel"><div class="term-slot"><div class="term-view has-compose"><div class="term-frame"><div class="term-box">'
    + `<pre class="tcb-lines">${TRANSCRIPT.join('\n')}</pre><div class="tcb-layer" aria-hidden="true"></div></div>`
    + '<p class="term-status" aria-hidden="true"><span>Opus 5.6</span>&nbsp;\u00b7&nbsp;<span class="num">151.3k</span>&nbsp;tokens&nbsp;\u00b7&nbsp;xhigh<span class="tcb-word">&nbsp;effort</span>&nbsp;\u00b7&nbsp;'
    + '<span class="num">15%</span>&nbsp;context</p></div><p class="term-note" role="status" hidden></p></div></div></div></div></body></html>';
}

// In the page, after the modules: Covort's box in the frame before the status line, the field on it with stand-ins for
// the terminal, its text layer and the key sender, and window.__tc to drive it.
function setup() {
  const log = [];
  document.addEventListener('DOMContentLoaded', () => {
    const frame = document.querySelector('.term-frame'), status = frame.querySelector('.term-status');
    const compose = window.AidinalPhoneTermCompose.createTermCompose({ win: window, doc: document, orb: 'o1' });
    frame.insertBefore(compose.el, status);
    const sender = { send: d => log.push(d), post: d => { log.push(d); return Promise.resolve({ ok: true, status: 200 }); }, busy: () => false, finish() {}, stop() {} };
    const field = window.AidinalPhoneTermField.createTermField({ win: window, doc: document, compose, term: { modes: { applicationCursorKeysMode: false } },
      text: { scrollToBottom() {} }, keys: window.AidinalPhoneKeys, sender, waits: () => '', known: () => true, orb: 'o1' });
    const read = (words, menu, mark) => ({ box: { top: 29, bottom: 31, prompt: 30, mark: mark || '>', textCol: 2, rightCol: 45, contentRows: [30], words, lines: [words], shape: 'rules' },
      menu: menu || null, gap: words && !/\s$/.test(words) ? ' ' : '', cropped: true });
    const type = words => { compose.area.value = words; compose.area.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' })); };
    const part = sel => compose.el.querySelector(sel);
    // A recording's look as web/phone-voice.js sets it: off, 'recording' or 'writing'.
    const voice = phase => {
      const on = phase !== 'off', live = phase === 'recording';
      const pill = part('.voice-pill'), send = compose.send;
      pill.hidden = !on;
      pill.setAttribute('data-phase', on ? phase : 'idle');
      compose.voice.classList.toggle('voice-away', on);
      part('.voice-mic').hidden = on;
      part('.voice-stop').hidden = !live;
      send.classList.toggle('voice-away', live);
      send.classList.toggle('voice-hold', phase === 'writing');
      ['.voice-dot', '.voice-meter', '.voice-time'].forEach(s => { part(s).hidden = !live; });
      part('.voice-writing').hidden = phase !== 'writing';
      part('.voice-time').textContent = '0:07';
      [...compose.el.querySelectorAll('.voice-bar')].forEach((b, i) => { b.style.transform = `scaleY(${live ? (0.15 + 0.7 * Math.abs(Math.sin(i * 0.9))).toFixed(2) : 0.08})`; });
    };
    const note = (text, retry) => {
      const n = compose.el.querySelector('.voice-note');
      n.hidden = !text;
      if (text) { n.setAttribute('role', 'alert'); n.querySelector('.voice-note-text').textContent = text; n.querySelector('.voice-retry').hidden = retry !== true; }
    };
    window.__tc = { compose, field, log, read, type, voice, note };
  });
}

// What the page shows now, measured.
function look() {
  const r = el => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; };
  const shown = el => Boolean(el) && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const box = document.querySelector('.term-compose'), area = box.querySelector('.term-compose-box'), frame = document.querySelector('.term-frame');
  const held = ((document.querySelector('meta[name=viewport]') || {}).content || '').includes('maximum-scale=1');
  const small = [...document.querySelectorAll('textarea, input')].filter(e => parseFloat(getComputedStyle(e).fontSize) < 16 && !(held && e.hasAttribute('data-zoom-held')));
  const hit = el => {
    const b = el.getBoundingClientRect(), pre = getComputedStyle(el, '::before');
    const out = pre.content !== 'none' && pre.position === 'absolute' ? Math.max(0, -parseFloat(pre.top) || 0) : 0;
    return { w: b.width + 2 * out, h: Math.max(b.height, parseFloat(getComputedStyle(el).minHeight) || 0) + 2 * out };
  };
  const mic = box.querySelector('.voice-mic'), send = box.querySelector('.send'), plus = box.querySelector('.attach');
  const own = box.querySelector('.term-compose-own'), menu = box.querySelector('.term-compose-menu'), note = box.querySelector('.voice-note');
  // Whether a tap at an element's centre reaches it (and not the text layer's stand-in or anything else over it).
  const takes = el => { const b = el.getBoundingClientRect(); const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return Boolean(at) && el.contains(at); };
  const tb = document.querySelector('.term-box').getBoundingClientRect();
  const under = document.elementFromPoint(tb.left + tb.width / 2, tb.top + tb.height / 2);
  const retry = note && !note.hidden ? note.querySelector('.voice-retry') : null, held2 = box.querySelector('.term-compose-held');
  return {
    shape: box.getAttribute('data-shape'), waiting: box.classList.contains('is-waiting'), box: r(box), frame: r(frame), area: r(area),
    areaSize: getComputedStyle(area).fontSize, overflowY: area.style.overflowY, focus: document.activeElement === area,
    small: small.map(e => e.className), held: document.querySelectorAll('[data-zoom-held]').length, mark: box.textContent.includes('\u276f'),
    plus: shown(plus) ? r(plus) : null, mic: shown(mic) ? r(mic) : null, send: shown(send) ? r(send) : null,
    buttons: [...box.querySelectorAll('button')].filter(shown).map(b => ({ cls: b.className, hit: hit(b) })),
    own: own && !own.hidden ? { text: own.querySelector('.term-compose-own-words').textContent, rect: r(own), pad: getComputedStyle(own).paddingTop,
      words: r(own.querySelector('.term-compose-own-words')) } : null,
    menu: menu && !menu.hidden ? { names: [...menu.querySelectorAll('.term-compose-cmd-name')].map(n => n.textContent), rect: r(menu),
      taps: [...menu.querySelectorAll('.term-compose-cmd')].map(takes) } : null,
    note: note && !note.hidden ? { text: note.textContent, rect: r(note), retry: shown(retry) ? takes(retry) : null } : null,
    layer: Boolean(under) && under.classList.contains('tcb-layer'), heldRect: shown(held2) && !held2.hidden ? r(held2) : null,
    pill: shown(box.querySelector('.voice-pill')) ? r(box.querySelector('.voice-pill')) : null,
    sent: window.__tc.log.slice(),
  };
}

const inside = (a, b) => Boolean(a && b) && a.x >= b.x - SLACK_PX && a.y >= b.y - SLACK_PX && a.x + a.w <= b.x + b.w + SLACK_PX && a.y + a.h <= b.y + b.h + SLACK_PX;
const same = (a, b) => ['x', 'y', 'w', 'h'].every(k => Math.abs(a[k] - b[k]) <= SLACK_PX);

// The checks every picture takes.
function checkCommon(kit, file, seen) {
  if (seen.small.length) kit.fail(`${file}: a field under 16 px: ${seen.small.join(', ')}.`);
  if (seen.held) kit.fail(`${file}: ${seen.held} element(s) marked data-zoom-held.`);
  if (seen.mark) kit.fail(`${file}: the box draws a mark of its own.`);
  if (seen.areaSize !== '16px') kit.fail(`${file}: the words are ${seen.areaSize}, not 16px.`);
  for (const [name, at] of [['+', seen.plus], ['mic', seen.mic], ['send', seen.send]]) if (at && !inside(at, seen.box)) kit.fail(`${file}: the ${name} lies outside the box: ${JSON.stringify([at, seen.box])}.`);
  if (seen.mic && (Math.round(seen.mic.w) !== MIC_PX || Math.round(seen.mic.h) !== MIC_PX)) kit.fail(`${file}: the mic is drawn ${seen.mic.w} by ${seen.mic.h}, not 36.`);
  seen.buttons.filter(b => b.hit.w < TAP_MIN_PX - SLACK_PX || b.hit.h < TAP_MIN_PX - SLACK_PX).forEach(b => kit.fail(`${file}: ${b.cls}'s hit area is ${b.hit.w} by ${b.hit.h}.`));
  if (seen.box.y + seen.box.h > seen.frame.y + seen.frame.h) kit.fail(`${file}: the box runs out of the terminal's frame.`);
}

async function shot(kit, page, file, out) {
  await page.wait(SETTLE_MS);
  const seen = await page.js(`(${look.toString()})()`);
  await page.shot(file);
  checkCommon(kit, file, seen);
  out[file] = seen;
  return seen;
}

// A key wait over the draft now: the box keeps exactly its rect (the copy as tall as the words were), then thaws.
async function waitShot(kit, page, file, out, before) {
  await page.js('window.__tc.field.setWait(\'keys\')');
  const seen = await shot(kit, page, file, out);
  if (!seen.waiting || !same(seen.box, before.box) || !seen.focus) kit.fail(`${file}: the box moved or lost the focus in a key wait: ${JSON.stringify([before.box, seen.box, seen.focus])}.`);
  if (!seen.heldRect || Math.abs(seen.heldRect.h - before.area.h) > SLACK_PX) kit.fail(`${file}: the copy is ${seen.heldRect && seen.heldRect.h} px, the words were ${before.area.h}.`);
  await page.js('window.__tc.field.setWait(\'\')');
  await page.wait(SETTLE_MS);
  return seen;
}

// One width: every state in turn on one page.
// In the page: the first tap as iOS orders it (a touch pointerdown, then mousedown and click) on words not focused yet.
function firstTap() {
  const words = document.querySelector('.term-compose-box');
  words.value = 'git status';
  if (document.activeElement) document.activeElement.blur();
  const tops = () => [...document.querySelectorAll('*')].map(e => e.scrollTop).join(',') + `|${window.scrollY}`;
  const before = tops();
  const down = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true });
  words.dispatchEvent(down);
  const mouse = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  words.dispatchEvent(mouse);
  words.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  const got = { downCancelled: down.defaultPrevented, mouseCancelled: mouse.defaultPrevented, focus: document.activeElement === words, caret: [words.selectionStart, words.selectionEnd], still: tops() === before };
  words.value = '';
  words.dispatchEvent(new InputEvent('input', { bubbles: true }));
  return got;
}

// The focus look on the box's own edge: no outline, the border and a 1 px line inside it in the focus colour, and each
// of its four 2 px bands in the picture mostly that colour.
async function focusLook(kit, page, file, seen, out) {
  const look = await page.js("(() => { const cs = getComputedStyle(document.querySelector('.term-compose')); return { outline: cs.outlineStyle, border: cs.borderTopColor, shadow: cs.boxShadow }; })()");
  const bands = bandsOf(path.join(kit.out, file), seen.box, kit.scale);
  out[`tc-box-bands-${file}`] = { look, bands };
  if (look.outline !== 'none' || look.border !== 'rgb(185, 244, 207)' || !look.shadow.includes('rgb(185, 244, 207) 0px 0px 0px 1px inset') || !Object.values(bands).every(v => v >= FOCUS.share)) {
    kit.fail(`${file}: the focus look is not on the box's own edge: ${JSON.stringify({ look, bands })}.`);
  }
}

async function widthRun(kit, width, out) {
  const page = await kit.open({ path: '/tc-box', width, height: HEIGHT, background: '#0a0f0e' });
  const dbg = page.win.webContents.debugger;
  dbg.attach('1.3');
  await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.until('window.__tc && document.querySelector(".term-compose .voice-mic")', 15000);
  const name = s => `tc-box-${s}-${width}.png`;
  const tap = await page.js(`(${firstTap.toString()})()`);
  out[`tc-box-tap-${width}`] = tap;
  if (!tap.downCancelled || !tap.mouseCancelled || !tap.focus || tap.caret.join() !== '10,10' || !tap.still) kit.fail(`tc-box at ${width}: the first tap: ${JSON.stringify(tap)}.`);
  await page.js('window.__tc.compose.area.focus({ preventScroll: true })');
  const empty = await shot(kit, page, name('empty'), out);
  if (empty.shape !== 'row' || empty.send || !empty.plus || !empty.mic || Math.abs(empty.box.h - 48) > 1) kit.fail(`${name('empty')}: not one 48 px row with the + and the mic: ${JSON.stringify(empty)}.`);
  await focusLook(kit, page, name('empty'), empty, out);
  await page.js('window.__tc.type("Fix")');
  const word = await shot(kit, page, name('word'), out);
  if (word.shape !== 'stack' || !word.send || !word.focus) kit.fail(`${name('word')}: not stacked with send shown and the focus kept: ${JSON.stringify(word)}.`);
  if (word.area.y >= word.plus.y || word.area.w < word.box.w - 20) kit.fail(`${name('word')}: the words are not on their own full line above the +: ${JSON.stringify([word.area, word.plus, word.box])}.`);
  // a 1 px edge is drawn on whole device pixels (at a scale of 1.8, one device pixel), so the box may read a pixel short
  if (Math.abs(word.box.h - 84) > 1) kit.fail(`${name('word')}: one stacked line is ${word.box.h} px, not 84.`);
  await page.js('window.__tc.type("Fix the tax\\nthen the drying\\nthen the summary")');
  const three = await shot(kit, page, name('lines3'), out);
  if (Math.round(three.area.h) !== 3 * 22 + 14 || three.overflowY !== 'hidden') kit.fail(`${name('lines3')}: three lines are ${three.area.h} px (${three.overflowY}).`);
  await page.js(`window.__tc.type(${JSON.stringify(Array.from({ length: 10 }, (_, i) => `line ${i + 1} of the note`).join('\n'))})`);
  const six = await shot(kit, page, name('lines6'), out);
  if (Math.round(six.area.h) !== 6 * 22 + 14 || six.overflowY !== 'auto') kit.fail(`${name('lines6')}: ten lines are not capped at six and scrolling: ${six.area.h} px (${six.overflowY}).`);
  await waitShot(kit, page, name('wait-lines'), out, six);
  await page.js(`document.documentElement.style.setProperty('--vvh', '${HEIGHT - KEYBOARD_PX}px')`);
  const kb = await shot(kit, page, name('keyboard'), out);
  const capKb = Math.max(36, Math.min(146, Math.floor(0.4 * kb.frame.h) - 48));
  if (Math.abs(kb.area.h - capKb) > 1 || kb.area.h >= six.area.h) kit.fail(`${name('keyboard')}: with the keyboard up the words are ${kb.area.h} px, not ${capKb}.`);
  await waitShot(kit, page, name('wait-keyboard'), out, kb);
  await page.js('document.documentElement.style.removeProperty(\'--vvh\')');
  await page.js(`window.__tc.type(''); window.__tc.field.refresh(window.__tc.read(${JSON.stringify(PATH_WORDS)}))`);
  const own = await shot(kit, page, name('own'), out);
  if (!own.own || own.own.text !== PATH_WORDS || !own.send || own.shape !== 'stack') kit.fail(`${name('own')}: Claude Code's own words do not show with send: ${JSON.stringify(own)}.`);
  await page.js('window.__tc.type("and add the drying lines")');
  const ownDraft = await shot(kit, page, name('own-draft'), out);
  if (!ownDraft.own || ownDraft.own.rect.y >= ownDraft.area.y) kit.fail(`${name('own-draft')}: the grey line is not above the words.`);
  const before = ownDraft.box;
  await page.js('window.__tc.field.setWait(\'keys\')');
  const wait = await shot(kit, page, name('wait'), out);
  if (!wait.waiting || !same(wait.box, before) || !wait.focus || wait.plus || wait.send) kit.fail(`${name('wait')}: the box moved, lost the focus or kept its controls: ${JSON.stringify([before, wait.box, wait.focus])}.`);
  await page.js(`window.__tc.field.setWait(''); window.__tc.field.refresh(window.__tc.read(${JSON.stringify(LONG_PATH)})); window.__tc.type(${JSON.stringify(TEN_LINES)})`);
  const long = await shot(kit, page, name('own-long'), out);
  if (!long.own || long.own.words.h <= OWN_MOST_PX + 1) kit.fail(`${name('own-long')}: the long path does not take three lines or more: ${JSON.stringify(long.own)}.`);
  else if (long.own.pad !== '0px' || long.own.rect.h > OWN_MOST_PX + SLACK_PX || long.own.rect.y - long.box.y < OWN_TOP_PX - 1) {
    kit.fail(`${name('own-long')}: the grey line shows more than two whole lines or a cut one: ${JSON.stringify([long.own, long.box])}.`);
  }
  await page.js('window.__tc.type(\'\'); window.__tc.field.refresh(window.__tc.read(\'\', null, \'!\'))');
  const bang = await shot(kit, page, name('own-bang'), out);
  if (!bang.own || bang.own.text !== '!' || !bang.send || bang.shape !== 'stack') kit.fail(`${name('own-bang')}: bash mode with an empty line is not a grey "!" with send: ${JSON.stringify(bang.own)}.`);
  await page.js('window.__tc.field.setWait(\'\'); window.__tc.type(\'\'); window.__tc.field.refresh(window.__tc.read(\'\'))');
  await page.wait(SETTLE_MS);
  await page.js('window.__tc.voice(\'recording\')');
  const recRow = await shot(kit, page, name('rec-row'), out);
  if (recRow.shape !== 'row' || !recRow.pill || recRow.plus || !inside(recRow.pill, recRow.box) || recRow.pill.w < recRow.box.w - 60) kit.fail(`${name('rec-row')}: the pill does not span the row: ${JSON.stringify(recRow)}.`);
  await page.js('window.__tc.type("then the readings")');
  const recStack = await shot(kit, page, name('rec-stack'), out);
  if (recStack.shape !== 'stack' || !recStack.pill || recStack.pill.y <= recStack.area.y || !recStack.focus) kit.fail(`${name('rec-stack')}: the pill is not in the controls row under the words: ${JSON.stringify(recStack)}.`);
  await page.js('window.__tc.voice(\'writing\')');
  await shot(kit, page, name('writing'), out);
  await page.js('window.__tc.voice(\'off\'); window.__tc.type(\'\'); window.__tc.note(window.AidinalPhoneVoice.WORDS.offline, true)');
  const note = await shot(kit, page, name('note'), out);
  if (!note.note || note.note.rect.y + note.note.rect.h > note.box.y || note.note.rect.x < note.box.x - SLACK_PX) kit.fail(`${name('note')}: the note is not above the box at its left: ${JSON.stringify(note.note)}.`);
  if (!note.layer) kit.fail(`${name('note')}: the text layer's stand-in does not lie over the transcript, so the tap check proves nothing.`);
  if (!note.note || note.note.retry !== true) kit.fail(`${name('note')}: a tap on Try again does not reach it over the text layer: ${JSON.stringify(note.note)}.`);
  await page.js('window.__tc.note(\'\'); window.__tc.type(\'/m\')');
  const menu = { where: 'below', items: [{ name: '/model', first: 32, last: 32, selected: true, say: 'Switch model (currently Opus 5.6)' },
    { name: '/mcp', first: 33, last: 33, selected: false, say: 'Manage MCP servers' }, { name: '/memory', first: 34, last: 34, selected: false, say: 'Edit Claude memory files' }] };
  await page.js(`window.__tc.field.refresh(window.__tc.read('/m', ${JSON.stringify(menu)}))`);
  const cmds = await shot(kit, page, name('commands'), out);
  if (!cmds.menu || cmds.menu.names.join() !== '/model,/mcp,/memory' || cmds.menu.rect.y + cmds.menu.rect.h > cmds.box.y) kit.fail(`${name('commands')}: the commands list is not above the box: ${JSON.stringify(cmds.menu)}.`);
  if (cmds.sent.join('') !== '/m') kit.fail(`${name('commands')}: the live mirror sent ${JSON.stringify(cmds.sent)}.`);
  if (!cmds.menu || cmds.menu.taps.length !== 3 || !cmds.menu.taps.every(Boolean)) kit.fail(`${name('commands')}: a command does not take a tap at its centre over the text layer: ${JSON.stringify(cmds.menu)}.`);
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  if (errors.length) kit.fail(`tc-box at ${width}: the page logged errors: ${errors.join(' ')}`);
  page.close();
}

module.exports = async function tcBoxScreen(kit) {
  kit.route('GET /tc-box', () => pageHtml());
  // The modules, each read from web/ here and served beside the made-up page (a page a screen answers takes no
  // injected scripts), then the setup that puts the box in the frame.
  MODULES.forEach(name => kit.route(`GET /tc-box/web/${name}`, () => ({ type: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'web', name), 'utf8') })));
  kit.route('GET /tc-box/setup.js', () => ({ type: 'text/javascript', body: `(${setup.toString()})();` }));
  const out = {};
  for (const width of WIDTHS) await widthRun(kit, width, out);
  kit.write('tc-box.json', out);
  return { shots: Object.keys(out).length };
};
