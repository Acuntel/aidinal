'use strict';
// Photos and files on the phone (PY decisions 7 and 9, web/phone-attach.js), rendered hidden (see
// tools/render/harness.js) at 390 by 844. The page is made up here: phone.html's own styles, an orb sheet with the C1
// field (the + at the left, the words, the mic and send) in its full-bleed bar, or a terminal view with the C2 dock
// (the + then the mic at its bottom right) around a stand-in for xterm's rows; neither field nor dock exists on this
// package's base, so their look here is close to PYC's and PYT's, not theirs. web/phone-attach.js is loaded as the page
// loads it and boots itself. XMLHttpRequest is a stand-in the screen answers, so nothing is sent; the photos are drawn
// in the page, so each goes through the real preparation (its header read, decoded straight to 2048 px, saved as JPEG).
//   py-attach-ready.png        a photo ready with its thumbnail, a text file going at 30 percent, a PDF waiting its turn
//   py-attach-chips.png        a ready photo with its thumbnail, a text file that was not sent (the row slid so its Try
//                              again is in view, and why under the chips), and a PDF going at 45 percent with the + ring
//   py-attach-chips-slid.png   the same row slid sideways to its end: the PDF going, its progress under it
//   py-attach-sending.png      a photo going at 70 percent with its thumbnail, a PDF waiting its turn, the + ring
//   py-attach-term.png         the terminal's + sending a photo: its ring, and "Sending the photo." under the terminal
//   py-attach-term-refused.png the terminal turned a file away while it waited for a choice: the line says why
// Each picture is checked: the chips at the top of the form, the states, 44 px hit areas, the thumbnail as a 96 px
// data: image under the page's own CSP, what went up (its type, name and size), the ring, the line, no chips in the
// terminal, one 16 px hidden file input, and no page errors.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const PHONE = Object.freeze({ width: 390, height: 844 });
const SETTLE_MS = 500;
const TAP_MIN_PX = 44;
const LONG_SIDE = 2048;
const ID = n => String.fromCharCode(65 + n).repeat(22);

// phone.html's own policy and styles, so the made-up page looks and loads as the phone's does.
function phoneParts() {
  const html = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  const csp = (/<meta http-equiv="Content-Security-Policy"[^>]*>/i.exec(html) || [''])[0];
  const css = (/<style>([\s\S]*?)<\/style>/i.exec(html) || ['', ''])[1];
  return { csp, css };
}

const ICON = Object.freeze({
  plus: '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.2v11.6M4.2 10h11.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  mic: '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="2.6" width="6" height="9.8" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/>'
    + '<path d="M4.7 9.4a5.3 5.3 0 0 0 10.6 0M10 14.8v2.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  send: '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 15.6V4.6M5.4 9.2L10 4.6l4.6 4.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
});

// The made-up sheet, bar, field and dock (close to C1 and C2, built here only).
const MADE_UP_CSS = `
body { overflow:hidden; }
.pya { height:100vh; display:flex; flex-direction:column; padding:max(20px, env(safe-area-inset-top)) 16px 0; }
.pya-title { margin:6px 0 14px; font:normal 24px/1.15 Georgia, serif; letter-spacing:-.01em; }
.pya-tabs { display:grid; grid-template-columns:1fr 1fr; padding:4px; border:1px solid var(--line); border-radius:14px; background:var(--panel); margin-bottom:14px; }
.pya-tabs span { display:grid; place-items:center; min-height:40px; border-radius:10px; color:var(--muted); font-weight:600; font-size:15px; }
.pya-tabs .on { background:#18261f; color:var(--text); box-shadow:inset 0 0 0 1px var(--edge); }
.pya-feed { flex:1; min-height:0; overflow:hidden; padding:0 2px; font-size:15px; }
.pya-feed p { margin:0 0 12px; }
.pya-feed .you { color:var(--soft); }
.pya-feed .step { color:var(--muted); font-size:14px; }
.pya-feed .meta { font:12.5px Consolas, monospace; color:var(--muted); }
.pya-bar { margin:0 -16px; padding:8px 8px max(8px, env(safe-area-inset-bottom)); background:#0a0f0ee0; -webkit-backdrop-filter:blur(14px); backdrop-filter:blur(14px); border-top:1px solid #ffffff0a; }
form.composer { display:flex; flex-direction:column; align-items:stretch; gap:8px; }
.composer-field { position:relative; display:flex; align-items:flex-end; gap:4px; min-height:48px; padding:5px; border:1px solid var(--edge); border-radius:24px; background:var(--panel); }
.composer-field textarea { flex:1; min-width:0; min-height:36px; height:36px; margin:0; padding:7px 4px; border:0; border-radius:0; background:transparent; font-size:16px; line-height:22px; }
.composer-field .attach, .composer-field .voice-mic, .composer-field .send { flex:none; position:relative; display:grid; place-items:center; width:36px; height:36px; padding:0; border:0; border-radius:50%; }
.composer-field .attach, .composer-field .voice-mic { background:transparent; box-shadow:none; color:var(--soft); }
.composer-field .send { background:var(--mint); color:var(--ink); }
.composer-field :is(.attach, .voice-mic, .send)::before { content:""; position:absolute; inset:-4px; border-radius:50%; }
.composer-field .icon { width:20px; height:20px; }
.pya-term .term-view { flex:1; min-height:0; padding-bottom:max(16px, env(safe-area-inset-bottom)); }
.pya-lines { margin:0; font:12.5px/17px Consolas, "SF Mono", Menlo, monospace; color:#d6ded9; white-space:pre; }
.pya-lines .dim { color:#7f9389; } .pya-lines .ok { color:var(--mint); }
.term-dock .term-attach { flex:none; position:relative; display:grid; place-items:center; width:44px; height:44px; margin-left:auto; padding:0; border:0; border-radius:50%;
  background:transparent; color:var(--soft); pointer-events:auto; }
.term-dock .term-attach::before { content:""; position:absolute; left:4px; top:4px; width:36px; height:36px; box-sizing:border-box; border-radius:50%; border:1px solid var(--edge); background:transparent; }
.term-dock .term-attach .icon { position:relative; width:18px; height:18px; }
.term-dock .term-voice { margin-left:0; }
`;

function pageHtml(mode) {
  const { csp, css } = phoneParts();
  const head = `<!doctype html><html lang="en"><head><meta charset="utf-8">${csp}<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`
    + `<meta name="color-scheme" content="dark"><title>Covort</title><style>${css}</style><style>${MADE_UP_CSS}</style>`
    + '<script src="/py-attach-stub.js"></script><script src="/web/phone-attach.js"></script></head>';
  const top = `<h1 class="pya-title">Estimates: room quantities</h1><div class="pya-tabs"><span${mode === 'term' ? '' : ' class="on"'}>Plain</span><span${mode === 'term' ? ' class="on"' : ''}>Terminal</span></div>`;
  if (mode === 'term') {
    const lines = ['<span class="ok">●</span> I read the scope and the room table.', '  The kitchen is 12 by 14 feet, 8 foot ceiling.', '',
      '<span class="ok">●</span> Update(src/rooms.ts)', '  <span class="dim">⎿  Updated 3 lines in the kitchen row</span>', '',
      '<span class="ok">●</span> The kitchen now takes its size from the scan.', '  Send me a photo of the water line and I will', '  add the drying lines.', '',
      '<span class="dim">╭──────────────────────────────────────────╮</span>', '<span class="dim">│</span> &gt; Price the drying from this photo:      <span class="dim">│</span>',
      '<span class="dim">╰──────────────────────────────────────────╯</span>', '  <span class="dim">? for shortcuts</span>'];
    return `${head}<body><div class="pya pya-term">${top}<div class="term-view"><div class="term-frame"><div class="term-box"><pre class="pya-lines">${lines.join('\n')}</pre></div>`
      + '<div class="term-dock"><button type="button" class="term-attach" data-attach data-attach-into="term" data-orb="o1" aria-label="Add a photo or file to the terminal">'
      + `${ICON.plus}</button><button type="button" class="term-copy" hidden>Copy all</button><div class="term-voice"><button type="button" class="voice-mic" aria-label="Speak your message">${ICON.mic}</button></div></div>`
      + '</div><p class="term-note" role="status" hidden></p></div></div></body></html>';
  }
  const feed = '<p class="you">Price the kitchen from the scan and the photos.</p><p class="step">Read 3 files · Edited the room table · Ran the tests</p>'
    + '<p>The kitchen now takes its size from the scan: 12 by 14 feet, 8 foot ceiling. Send me photos of the water line and I will add the drying lines.</p>'
    + '<p class="meta">2 min · 8.1k tokens</p>';
  return `${head}<body><div class="pya">${top}<main class="pya-feed">${feed}</main><div class="pya-bar">`
    + '<form class="composer" data-act="tell" data-orb="o1"><label class="vh" for="tell-text">Message Estimates</label><div class="composer-field">'
    + `<button type="button" class="attach" data-attach aria-label="Add a photo or file">${ICON.plus}</button>`
    + '<textarea id="tell-text" name="text" rows="1" placeholder="Message Estimates" data-grow data-voice></textarea>'
    + `<button type="button" class="voice-mic" aria-label="Speak your message">${ICON.mic}</button>`
    + `<button type="submit" class="send" data-send aria-label="Send">${ICON.send}</button></div></form></div></div></body></html>`;
}

// The page's stand-ins: XMLHttpRequest the screen answers, a note of any CSP refusal, the terminal's line as PYT's view
// shows it, and a made-up photo of a room drawn in the page.
function stubScript() {
  return `(function () {
  const all = [];
  class StandInXHR {
    constructor() { this.upload = {}; this.headers = {}; this.resHeaders = {}; this.status = 0; this.responseText = ''; all.push(this); }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(k, v) { this.headers[k.toLowerCase()] = v; }
    send(body) { this.body = body; }
    getResponseHeader(n) { return Object.prototype.hasOwnProperty.call(this.resHeaders, n.toLowerCase()) ? this.resHeaders[n.toLowerCase()] : null; }
    abort() { this.aborted = true; if (this.onabort) this.onabort(); }
    progress(share) { if (this.upload.onprogress) this.upload.onprogress({ lengthComputable: true, loaded: Math.round(share * 1000), total: 1000 }); }
    respond(status, json, headers) { this.status = status; this.responseText = JSON.stringify(json); this.resHeaders = headers || {}; this.onload(); }
  }
  window.XMLHttpRequest = StandInXHR;
  window.__xhrs = all;
  window.__csp = [];
  document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
  document.addEventListener('aidinal-attach', e => {
    const view = e.target.closest('.term-view'), note = view && view.querySelector('.term-note');
    if (note) { note.textContent = e.detail.text; note.hidden = !e.detail.text; }
  });
  window.__photo = (w, h, name, tint) => new Promise(resolve => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    const wall = g.createLinearGradient(0, 0, 0, h * 0.68); wall.addColorStop(0, tint[0]); wall.addColorStop(1, tint[1]);
    g.fillStyle = wall; g.fillRect(0, 0, w, h * 0.68);
    const floor = g.createLinearGradient(0, h * 0.68, 0, h); floor.addColorStop(0, '#6b5640'); floor.addColorStop(1, '#3d3024');
    g.fillStyle = floor; g.fillRect(0, h * 0.68, w, h * 0.32);
    const light = g.createRadialGradient(w * 0.7, h * 0.3, 10, w * 0.7, h * 0.3, w * 0.45); light.addColorStop(0, '#fff6dcb0'); light.addColorStop(1, '#fff6dc00');
    g.fillStyle = '#dfe9ee'; g.fillRect(w * 0.58, h * 0.14, w * 0.24, h * 0.32);
    g.fillStyle = light; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffffff'; g.fillRect(w * 0.12, h * 0.36, w * 0.3, h * 0.32);
    g.fillStyle = '#c9c2b6'; g.fillRect(w * 0.12, h * 0.33, w * 0.3, h * 0.035);
    g.fillStyle = '#5a4a3a40'; g.fillRect(0, h * 0.6, w, h * 0.08);
    g.strokeStyle = '#2b3b4e'; g.lineWidth = Math.max(4, w / 400); g.beginPath(); g.moveTo(0, h * 0.6); g.bezierCurveTo(w * 0.3, h * 0.58, w * 0.6, h * 0.62, w, h * 0.59); g.stroke();
    c.toBlob(b => { c.width = 0; c.height = 0; resolve(new File([b], name, { type: 'image/jpeg' })); }, 'image/jpeg', 0.92);
  });
})();`;
}

function routes(kit) {
  kit.route('GET /py-attach', url => pageHtml(url.searchParams.get('mode') || 'sheet'));
  kit.route('GET /py-attach-stub.js', () => ({ type: 'text/javascript', body: stubScript() }));
}

// What the page shows now: the chips, the +, the line, the input and anything the page refused.
const LOOK = `(() => {
  const r = el => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; };
  const form = document.querySelector('form.composer');
  const chips = [...document.querySelectorAll('.attach-chip')];
  const plus = document.querySelector('[data-attach]');
  const inputs = [...document.querySelectorAll('input[type="file"]')];
  const note = document.querySelector('.attach-note'), line = document.querySelector('.term-note');
  return {
    first: form ? form.firstElementChild && form.firstElementChild.className : '',
    chips: chips.map(c => ({ state: c.dataset.state, name: c.querySelector('.attach-name').textContent, nameSize: getComputedStyle(c.querySelector('.attach-name')).fontSize,
      progress: c.style.getPropertyValue('--attach-progress'), box: r(c), remove: r(c.querySelector('.attach-remove')),
      retry: c.querySelector('.attach-retry').hidden ? null : { box: r(c.querySelector('.attach-retry')), text: c.querySelector('.attach-retry').textContent },
      thumb: c.querySelector('img') ? { src: c.querySelector('img').getAttribute('src').slice(0, 23), w: c.querySelector('img').naturalWidth } : null })),
    row: document.querySelector('.attach-row') ? { ...r(document.querySelector('.attach-row')), scrollWidth: document.querySelector('.attach-row').scrollWidth,
      overflow: getComputedStyle(document.querySelector('.attach-row')).overflowX } : null,
    plus: plus ? { state: plus.getAttribute('data-attach-state'), progress: plus.style.getPropertyValue('--attach-progress'), box: r(plus) } : null,
    mic: r(document.querySelector('.term-voice .voice-mic')),
    note: note && !note.hidden ? note.textContent : '', line: line && !line.hidden ? line.textContent : '',
    inputs: inputs.map(i => ({ size: getComputedStyle(i).fontSize, onBody: i.parentNode === document.body, multiple: i.multiple, capture: i.hasAttribute('capture') })),
    csp: window.__csp.slice(), sent: window.__xhrs.map(x => ({ url: x.url, type: x.headers['content-type'], name: x.headers['x-aidinal-name'] || '', size: x.body ? x.body.size : 0 })),
  };
})()`;

function checkCommon(kit, file, seen, page) {
  if (seen.inputs.length !== 1 || seen.inputs[0].size !== '16px' || !seen.inputs[0].onBody || !seen.inputs[0].multiple || seen.inputs[0].capture) {
    kit.fail(`${file}: the hidden file input is not one 16 px input on the body: ${JSON.stringify(seen.inputs)}.`);
  }
  if (seen.csp.length) kit.fail(`${file}: the page's policy refused ${seen.csp.join(', ')}.`);
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
}

const small = box => !box || box.w < TAP_MIN_PX || box.h < TAP_MIN_PX;

function checkChips(kit, file, seen, states) {
  if (seen.first !== 'attach-chips') kit.fail(`${file}: the chips are not the form's first child (${seen.first}).`);
  const got = seen.chips.map(c => c.state);
  if (JSON.stringify(got) !== JSON.stringify(states)) kit.fail(`${file}: the chips are ${got.join(', ')}, not ${states.join(', ')}.`);
  seen.chips.forEach(c => {
    if (small(c.remove)) kit.fail(`${file}: ${c.name}'s Remove is smaller than 44 px: ${JSON.stringify(c.remove)}.`);
    if (c.retry && c.retry.box.h < TAP_MIN_PX) kit.fail(`${file}: ${c.name}'s Try again is shorter than 44 px.`);
    if (c.nameSize !== '14px') kit.fail(`${file}: a chip's name is ${c.nameSize}, not 14px.`);
  });
  const slid = seen.chips.some(c => c.state === 'failed');   // a chip that failed slides its row to show its Try again
  if (!slid && seen.chips[0] && (seen.chips[0].box.x < 0 || seen.chips[0].box.x > 24)) kit.fail(`${file}: the first chip does not start at the bar's edge: ${JSON.stringify(seen.chips[0].box)}.`);
  if (!seen.row || seen.row.x < 0 || seen.row.x + seen.row.w > PHONE.width || (seen.row.scrollWidth > seen.row.w && seen.row.overflow !== 'auto')) {
    kit.fail(`${file}: the chips' row is not one row inside the screen that slides sideways: ${JSON.stringify(seen.row)}.`);
  }
}

// A photo drawn in the page, picked into a box, and waited for until it goes up.
async function pickPhotos(page, key, files) {
  await page.js(`(async () => { const made = []; for (const f of ${JSON.stringify(files)}) made.push(f.photo ? await window.__photo(f.w, f.h, f.name, f.tint)
    : new File([f.text], f.name, { type: f.type })); window.__picked = made.map(f => f.size); window.AidinalPhoneAttach.pick(${JSON.stringify(key)}, made); return true; })()`);
}

const decoded = (page, i) => page.js(`createImageBitmap(window.__xhrs[${i}].body).then(b => { const s = [b.width, b.height]; b.close(); return s; })`);

async function chipsScreen(kit, out) {
  const page = await kit.open({ path: '/py-attach?mode=sheet', ...PHONE });
  await page.until('window.AidinalPhoneAttach && document.querySelector(\'input[type="file"]\')');
  await pickPhotos(page, 'tell:o1', [{ photo: true, w: 3200, h: 2400, name: 'IMG_4411.JPG', tint: ['#c9cfc8', '#9aa59c'] },
    { name: 'Room notes.md', type: '', text: 'Kitchen: 12 by 14 feet.\n' }, { name: 'Lincoln Park scope.pdf', type: 'application/pdf', text: '%PDF-1.7\n%%EOF\n' }]);
  await page.until('window.__xhrs.length >= 1', 20000);
  const size = await decoded(page, 0);
  await page.js('window.__xhrs[0].progress(0.6)');
  await page.js(`window.__xhrs[0].respond(200, { id: '${ID(0)}', kind: 'photo', name: 'IMG_4411', size: window.__xhrs[0].body.size })`);
  await page.until('window.__xhrs.length >= 2');
  await page.js('window.__xhrs[1].progress(0.3)');
  await page.until('document.querySelector(\'.attach-chip img\') && document.querySelector(\'.attach-chip img\').complete');
  await page.wait(SETTLE_MS);
  const before = await page.js(LOOK);
  await page.shot('py-attach-ready.png');
  checkChips(kit, 'py-attach-ready.png', before, ['ready', 'sending', 'waiting']);
  if (!before.chips[0].thumb || before.chips[0].box.x < 0) kit.fail('py-attach-ready.png: the ready photo\'s thumbnail is not in view.');
  await page.js('window.__xhrs[1].respond(413, { error: \'Text files can be up to 2 MB, so this one was not sent.\' })');
  await page.until('window.__xhrs.length >= 3');
  await page.js('window.__xhrs[2].progress(0.45)');
  await page.until('document.querySelector(\'.attach-chip img\') && document.querySelector(\'.attach-chip img\').complete');
  await page.wait(SETTLE_MS);
  const seen = await page.js(LOOK);
  const picked = await page.js('window.__picked');
  await page.shot('py-attach-chips.png');
  await page.js('(() => { const row = document.querySelector(\'.attach-row\'); row.scrollLeft = row.scrollWidth; return row.scrollLeft; })()');
  await page.wait(SETTLE_MS);
  const slid = await page.js(LOOK);
  await page.shot('py-attach-chips-slid.png');
  const lastChip = slid.chips[slid.chips.length - 1];
  if (!lastChip || lastChip.box.x + lastChip.box.w > PHONE.width) kit.fail(`py-attach-chips-slid.png: the last chip is not in view once the row slides: ${JSON.stringify(lastChip && lastChip.box)}.`);
  checkCommon(kit, 'py-attach-chips.png', seen, page);
  checkChips(kit, 'py-attach-chips.png', seen, ['ready', 'failed', 'sending']);
  const [photo, text, pdf] = seen.chips;
  if (text && text.retry && text.retry.box.x + text.retry.box.w > PHONE.width) kit.fail(`py-attach-chips.png: the failed chip's Try again is out of view: ${JSON.stringify(text.retry.box)}.`);
  if (!photo || !photo.thumb || photo.thumb.src !== 'data:image/jpeg;base64,' || photo.thumb.w !== 96) kit.fail(`py-attach-chips.png: the photo's thumbnail is not a 96 px data: JPEG: ${JSON.stringify(photo && photo.thumb)}.`);
  if (!text || !text.retry || text.retry.text !== 'Try again') kit.fail('py-attach-chips.png: the failed text file has no Try again.');
  if (seen.note !== 'Text files can be up to 2 MB, so this one was not sent.') kit.fail(`py-attach-chips.png: the line under the chips says "${seen.note}".`);
  if (!pdf || pdf.progress !== '0.45') kit.fail(`py-attach-chips.png: the PDF's progress is ${pdf && pdf.progress}, not 0.45.`);
  if (!seen.plus || seen.plus.state !== 'sending') kit.fail(`py-attach-chips.png: the + shows no ring while the PDF goes: ${JSON.stringify(seen.plus)}.`);
  const [first, second, third] = seen.sent;
  if (first.url !== '/api/phone/orb/o1/files' || first.type !== 'image/jpeg' || first.name !== 'IMG_4411.JPG') kit.fail(`py-attach-chips.png: the photo went as ${JSON.stringify(first)}.`);
  if (Math.max(...size) > LONG_SIDE || first.size >= picked[0]) kit.fail(`py-attach-chips.png: the photo was not prepared: ${size.join(' by ')}, ${first.size} bytes from ${picked[0]}.`);
  if (second.type !== 'text/markdown' || third.type !== 'application/pdf') kit.fail(`py-attach-chips.png: the files went as ${second.type} and ${third.type}.`);
  out.chips = { before, seen, slid, decoded: size, picked };
  page.close();
}

async function sendingScreen(kit, out) {
  const page = await kit.open({ path: '/py-attach?mode=sheet', ...PHONE });
  await page.until('window.AidinalPhoneAttach && document.querySelector(\'input[type="file"]\')');
  await pickPhotos(page, 'tell:o1', [{ photo: true, w: 4000, h: 3000, name: 'IMG_4412.JPG', tint: ['#bfc9d1', '#8e9aa3'] },
    { name: 'Moisture readings.pdf', type: 'application/pdf', text: '%PDF-1.7\n%%EOF\n' }]);
  await page.until('window.__xhrs.length >= 1', 20000);
  await page.js('window.__xhrs[0].progress(0.7)');
  await page.until('document.querySelector(\'.attach-chip img\') && document.querySelector(\'.attach-chip img\').complete');
  await page.wait(SETTLE_MS);
  const seen = await page.js(LOOK);
  await page.shot('py-attach-sending.png');
  checkCommon(kit, 'py-attach-sending.png', seen, page);
  checkChips(kit, 'py-attach-sending.png', seen, ['sending', 'waiting']);
  if (!seen.chips[0] || seen.chips[0].progress !== '0.7' || !seen.chips[0].thumb) kit.fail(`py-attach-sending.png: the photo going shows ${JSON.stringify(seen.chips[0])}.`);
  if (!seen.plus || seen.plus.state !== 'sending' || seen.plus.progress !== '0.35') kit.fail(`py-attach-sending.png: the + ring is ${JSON.stringify(seen.plus)}, not 0.35 of the two files.`);
  out.sending = seen;
  page.close();
}

async function termScreen(kit, out) {
  const page = await kit.open({ path: '/py-attach?mode=term', ...PHONE });
  await page.until('window.AidinalPhoneAttach && document.querySelector(\'input[type="file"]\')');
  await pickPhotos(page, 'term:o1', [{ photo: true, w: 3000, h: 4000, name: 'IMG_4413.JPG', tint: ['#cdd3cc', '#a2ab9f'] }]);
  await page.until('window.__xhrs.length >= 1', 20000);
  await page.js('window.__xhrs[0].progress(0.6)');
  await page.wait(SETTLE_MS);
  const seen = await page.js(LOOK);
  await page.shot('py-attach-term.png');
  checkCommon(kit, 'py-attach-term.png', seen, page);
  if (seen.chips.length) kit.fail('py-attach-term.png: the terminal shows chips.');
  if (seen.line !== 'Sending the photo.') kit.fail(`py-attach-term.png: the line under the terminal says "${seen.line}".`);
  if (!seen.plus || seen.plus.state !== 'sending' || seen.plus.progress !== '0.6') kit.fail(`py-attach-term.png: the + ring is ${JSON.stringify(seen.plus)}.`);
  if (small(seen.plus && seen.plus.box)) kit.fail('py-attach-term.png: the terminal\'s + is smaller than 44 px.');
  if (seen.mic && seen.plus && Math.abs(seen.mic.x - (seen.plus.box.x + seen.plus.box.w) - 8) > 1) kit.fail(`py-attach-term.png: the + and the mic are not 8 px apart: ${JSON.stringify([seen.plus.box, seen.mic])}.`);
  if (seen.sent[0].url !== '/api/phone/orb/o1/files?into=term') kit.fail(`py-attach-term.png: the photo went to ${seen.sent[0].url}.`);
  const tall = await decoded(page, 0);
  if (tall[1] !== LONG_SIDE || tall[0] >= tall[1]) kit.fail(`py-attach-term.png: a photo standing up came out ${tall.join(' by ')}.`);
  await page.js(`window.__xhrs[0].respond(200, { id: '${ID(1)}', kind: 'photo', name: 'IMG_4413', size: 1 })`);
  await page.wait(100);
  const done = await page.js(LOOK);
  if (done.line !== '' || (done.plus && done.plus.state)) kit.fail(`py-attach-term.png: after it went, the line says "${done.line}" and the + is ${JSON.stringify(done.plus)}.`);
  await pickPhotos(page, 'term:o1', [{ name: 'Scope.pdf', type: 'application/pdf', text: '%PDF-1.7\n%%EOF\n' }]);
  await page.until('window.__xhrs.length >= 2');
  await page.js('window.__xhrs[1].respond(409, { error: \'The terminal is waiting for a choice, so pick one first, then add the file.\' })');
  await page.wait(SETTLE_MS);
  const refused = await page.js(LOOK);
  await page.shot('py-attach-term-refused.png');
  if (refused.line !== 'The terminal is waiting for a choice, so pick one first, then add the file.') kit.fail(`py-attach-term-refused.png: the line says "${refused.line}".`);
  out.term = { seen, decoded: tall, done, refused };
  page.close();
}

module.exports = async function pyAttachScreen(kit) {
  routes(kit);
  const out = {};
  await chipsScreen(kit, out);
  await sendingScreen(kit, out);
  await termScreen(kit, out);
  kit.write('py-attach.json', out);
  return out;
};
