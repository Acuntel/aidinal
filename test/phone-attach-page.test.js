'use strict';
// Photos and files on the phone (PY decision 9, C3, web/phone-attach.js), in the made-up browser of
// test/fixtures/phone/voice-dom.js: the phone's own type map; a photo's size from its header (JPEG, PNG, GIF, WebP and
// HEIC, turned by its orientation); a photo prepared with a made-up bitmap and canvas (decoded straight to at most 2048
// px on its long side, saved as JPEG at 0.85, the bitmap closed and the canvas freed, a small PNG and any GIF sent as
// they are); the one hidden file input; chips drawn as the form's first child and again after a repaint, with Remove
// and Try again; one upload at a time with progress, a 429 with Retry-After tried again by itself up to three times;
// the C3 page API that sending reads; and the terminal's +, its ring and its line. Made-up files, bitmaps and a made-up
// XMLHttpRequest only: no picker opens, nothing is drawn and nothing leaves the test.
const test = require('node:test');
const assert = require('node:assert/strict');
const attach = require('../web/phone-attach.js');
const { fakeWindow, FakeEvent, flush } = require('./fixtures/phone/voice-dom');

const { WORDS } = attach;
const OOXML = 'application/vnd.openxmlformats-officedocument.';

// ---------- made-up headers ----------

const u16be = n => [(n >> 8) & 255, n & 255];
const u16le = n => [n & 255, (n >> 8) & 255];
const u32be = n => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const u24le = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
const bytes = (...parts) => Uint8Array.from(parts.flat());
const ascii = s => [...s].map(c => c.charCodeAt(0));

function jpegHead(w, h, orientation = 0) {
  const app0 = [0xff, 0xe0, ...u16be(16), ...ascii('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const exif = orientation ? [0xff, 0xe1, ...u16be(2 + 6 + 8 + 2 + 12 + 4), ...ascii('Exif\0\0'), ...ascii('MM'), 0, 42, ...u32be(8), ...u16be(1),
    ...u16be(0x0112), ...u16be(3), ...u32be(1), ...u16be(orientation), 0, 0, ...u32be(0)] : [];
  const sof = [0xff, 0xc2, ...u16be(17), 8, ...u16be(h), ...u16be(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  return bytes([0xff, 0xd8], app0, exif, sof, [0xff, 0xda]);
}
const pngHead = (w, h) => bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], u32be(13), ascii('IHDR'), u32be(w), u32be(h), [8, 6, 0, 0, 0]);
const gifHead = (w, h) => bytes(ascii('GIF89a'), u16le(w), u16le(h), [0, 0, 0]);
const webpLossy = (w, h) => bytes(ascii('RIFF'), [0, 0, 0, 0], ascii('WEBPVP8 '), [0, 0, 0, 0], [0, 0, 0, 0x9d, 0x01, 0x2a], u16le(w), u16le(h));
const webpLossless = (w, h) => {
  const bits = (w - 1) | ((h - 1) << 14);
  return bytes(ascii('RIFF'), [0, 0, 0, 0], ascii('WEBPVP8L'), [0, 0, 0, 0], [0x2f], [bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >>> 24) & 255]);
};
const webpExtended = (w, h) => bytes(ascii('RIFF'), [0, 0, 0, 0], ascii('WEBPVP8X'), [10, 0, 0, 0], [0, 0, 0, 0], u24le(w - 1), u24le(h - 1));
const heicHead = (sizes, turn = 0) => bytes([0, 0, 0, 24], ascii('ftypheic'), [0, 0, 0, 0], ascii('mif1heic'),
  ...sizes.map(([w, h]) => [...u32be(20), ...ascii('ispe'), 0, 0, 0, 0, ...u32be(w), ...u32be(h)]), turn ? [...u32be(9), ...ascii('irot'), turn] : []);

// A made-up File: its name, type and size, and the bytes its first part reads as.
function fakeFile(name, type, size, head = new Uint8Array(0)) {
  return { name, type, size, slice: () => ({ arrayBuffer: () => Promise.resolve(head.buffer.slice(head.byteOffset, head.byteOffset + head.byteLength)) }) };
}

// A made-up bitmap and canvas maker that keep what was done to them.
function drawing({ fail = false, width, height } = {}) {
  const log = { bitmaps: [], canvases: [], asked: [] };
  const deps = {
    createImageBitmap(file, opts) {
      log.asked.push(opts);
      if (fail) return Promise.reject(new Error('The source image could not be decoded.'));
      const w = width || opts.resizeWidth || 1200, h = height || opts.resizeHeight || 900;
      const b = { width: opts.resizeWidth ? opts.resizeWidth : w, height: opts.resizeHeight ? opts.resizeHeight : h, closed: false, close() { this.closed = true; } };
      if (opts.resizeWidth && !opts.resizeHeight && width && height) b.height = Math.round(height * opts.resizeWidth / width);
      if (opts.resizeHeight && !opts.resizeWidth && width && height) b.width = Math.round(width * opts.resizeHeight / height);
      log.bitmaps.push(b);
      return Promise.resolve(b);
    },
    canvas(w, h) {
      const c = { width: w, height: h, draws: [], made: [w, h], getContext: () => ({ drawImage: (...a) => c.draws.push(a), set imageSmoothingQuality(v) { c.quality = v; } }),
        toDataURL: (type, q) => `data:${type};base64,dGh1bWI=${q}`, toBlob: (cb, type, q) => cb({ size: 345678, type, q }) };
      log.canvases.push(c);
      return c;
    },
  };
  return { deps, log };
}

// ---------- a made-up XMLHttpRequest ----------

function fakeXhr() {
  const all = [];
  class FakeXHR {
    constructor() { this.upload = {}; this.headers = {}; this.resHeaders = {}; all.push(this); }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(k, v) { this.headers[k.toLowerCase()] = v; }
    send(body) { this.body = body; this.sent = true; }
    getResponseHeader(name) { return Object.hasOwn(this.resHeaders, name.toLowerCase()) ? this.resHeaders[name.toLowerCase()] : null; }
    abort() { this.aborted = true; if (this.onabort) this.onabort(); }
    respond(status, json, headers = {}) { this.status = status; this.responseText = JSON.stringify(json); this.resHeaders = headers; this.onload(); }
    progress(loaded, total) { this.upload.onprogress({ lengthComputable: true, loaded, total }); }
    fail() { this.onerror(); }
  }
  return { FakeXHR, all };
}

// ---------- a page with the C1 box, a sheet's box and the C2 dock ----------

// The box as web/phone-sheet.js draws it (TD contract C8): the words, the +, then the voice part with the hidden voice
// box and send, inside .msg-box.
function boxForm(w, act, orb) {
  return w.build(['form', { class: 'composer', 'data-act': act, ...(orb ? { 'data-orb': orb } : {}) },
    ['label', { class: 'vh', for: `${act}-text` }],
    ['div', { class: 'msg-box', 'data-shape': 'row' },
      ['textarea', { class: 'msg-words', id: `${act}-text`, name: 'text' }],
      ['button', { type: 'button', class: 'attach', 'data-attach': '', 'aria-label': WORDS.add }],
      ['div', { class: 'msg-voice' },
        ['textarea', { class: 'msg-voice-box vh', id: `${act}-voice`, 'data-voice': 'plain' }],
        ['button', { type: 'submit', class: 'send', 'data-send': '' }]]]]);
}

function page(t, o = {}) {
  const w = fakeWindow();
  w.doc.root.listeners = w.doc.listeners;   // the made-up document hears what bubbles, as a real one does
  const x = fakeXhr();
  const draw = drawing(o.drawing);
  w.win.XMLHttpRequest = x.FakeXHR;
  w.win.CustomEvent = class extends FakeEvent { constructor(type, init = {}) { super(type, init); this.detail = init.detail; } };
  const say = boxForm(w, 'say', 'main');
  const tell = boxForm(w, 'tell', 'pc1_orb_estimates');
  const dock = w.build(['div', { class: 'term-view' }, ['div', { class: 'term-dock' },
    ['button', { type: 'button', class: 'term-attach', 'data-attach': '', 'data-attach-into': 'term', 'data-orb': 'main', 'aria-label': WORDS.addTerm }],
    ['button', { type: 'button', class: 'term-copy', hidden: '' }], ['div', { class: 'term-voice' }]]]);
  w.doc.body.append(say, tell, dock);
  const lines = [];
  dock.addEventListener('aidinal-attach', e => lines.push(e.detail.text));
  const a = attach.createAttach({ win: w.win, doc: w.doc, ...draw.deps });
  a.scan();
  t.after(() => a.destroy());
  const chips = form => form.querySelector('.attach-chips');
  return { ...w, a, x, draw, say, tell, dock, lines, chips, termPlus: () => w.doc.querySelector('.term-attach') };
}

const pdf = (name = 'Scope.pdf', size = 3000) => fakeFile(name, 'application/pdf', size);
const photo = (name = 'IMG_4411.HEIC', type = 'image/heic', w = 4032, h = 3024) => fakeFile(name, type, 3 * 1024 * 1024, heicHead([[w, h]]));
const settleAll = async () => { await flush(10); };

// ---------- pure parts ----------

test('the phone\'s type map: the extension first, then the type, HEIC converted, anything else refused', () => {
  const t = (name, type) => attach.typeOf(name, type);
  assert.deepEqual(t('IMG_4411.HEIC', ''), { type: 'image/heic', kind: 'photo', convert: true });
  assert.deepEqual(t('image', 'image/heif'), { type: 'image/heif', kind: 'photo', convert: true });
  assert.deepEqual(t('a.JPG', ''), { type: 'image/jpeg', kind: 'photo', convert: false });
  for (const [name, type] of [['a.jpeg', 'image/jpeg'], ['a.png', 'image/png'], ['a.gif', 'image/gif'], ['a.webp', 'image/webp'], ['a.pdf', 'application/pdf'],
    ['a.txt', 'text/plain'], ['a.log', 'text/plain'], ['a.md', 'text/markdown'], ['a.markdown', 'text/markdown'], ['a.csv', 'text/csv'], ['a.json', 'application/json'],
    ['a.yaml', 'text/yaml'], ['a.yml', 'text/yaml'], ['a.docx', `${OOXML}wordprocessingml.document`], ['a.xlsx', `${OOXML}spreadsheetml.sheet`],
    ['a.pptx', `${OOXML}presentationml.presentation`]]) {
    assert.equal(t(name, '').type, type, name);
  }
  assert.equal(t('notes.md', 'application/octet-stream').type, 'text/markdown', 'iOS often gives no type or a wrong one: the extension wins');
  assert.equal(t('scan', 'application/pdf').type, 'application/pdf', 'no extension: the type');
  assert.equal(t('Budget.docx', '').kind, 'office');
  for (const [name, type] of [['a.doc', 'application/msword'], ['a.xls', ''], ['a.exe', ''], ['page.html', 'text/html'], ['logo.svg', 'image/svg+xml'], ['a.zip', 'application/zip'],
    ['a.docm', ''], ['noext', ''], ['a.mov', 'video/quicktime']]) {
    assert.equal(t(name, type), null, name);
  }
});

test('a photo\'s size from its header: JPEG (turned by EXIF), PNG, GIF, the three WebP kinds and HEIC (the largest ispe, turned by irot)', () => {
  const s = attach.photoSize;
  assert.deepEqual(s(jpegHead(4032, 3024)), { w: 4032, h: 3024 });
  assert.deepEqual(s(jpegHead(4032, 3024, 6)), { w: 3024, h: 4032 }, 'orientation 6 stands it up');
  assert.deepEqual(s(jpegHead(4032, 3024, 3)), { w: 4032, h: 3024 });
  assert.deepEqual(s(pngHead(1170, 2532)), { w: 1170, h: 2532 });
  assert.deepEqual(s(gifHead(480, 270)), { w: 480, h: 270 });
  assert.deepEqual(s(webpLossy(1600, 1200)), { w: 1600, h: 1200 });
  assert.deepEqual(s(webpLossless(800, 600)), { w: 800, h: 600 });
  assert.deepEqual(s(webpExtended(5000, 3000)), { w: 5000, h: 3000 });
  assert.deepEqual(s(heicHead([[512, 512], [8064, 6048], [320, 240]])), { w: 8064, h: 6048 });
  assert.deepEqual(s(heicHead([[8064, 6048]], 1)), { w: 6048, h: 8064 });
  for (const junk of [new Uint8Array(0), bytes([0xff, 0xd8, 0xff, 0xd9]), bytes(ascii('hello world, not a photo'))]) assert.equal(s(junk), null);
});

test('a large photo is decoded straight to 2048 px on its long side, saved as JPEG at 0.85, the bitmap closed and every canvas freed', async () => {
  const { deps, log } = drawing({ width: 8064, height: 6048 });
  const got = await attach.prepare(photo('IMG_0001.HEIC', 'image/heic', 8064, 6048), attach.typeOf('IMG_0001.HEIC', ''), deps);
  assert.deepEqual(log.asked[0], { imageOrientation: 'from-image', resizeQuality: 'high', resizeWidth: 2048 });
  assert.equal(log.bitmaps[0].closed, true);
  assert.deepEqual([got.type, got.blob.type, got.blob.q], ['image/jpeg', 'image/jpeg', 0.85]);
  assert.match(got.thumb, /^data:image\/jpeg;base64,/);
  assert.deepEqual(log.canvases.map(c => c.made), [[96, 96], [2048, 1536]], 'the thumbnail first, from the same bitmap, then the photo at its target');
  assert.ok(log.canvases.every(c => c.width === 0 && c.height === 0), 'freed');
  const tall = drawing({ width: 3024, height: 4032 });
  await attach.prepare(fakeFile('IMG_0002.JPG', 'image/jpeg', 2e6, jpegHead(4032, 3024, 6)), attach.typeOf('IMG_0002.JPG', ''), tall.deps);
  assert.deepEqual(tall.log.asked[0], { imageOrientation: 'from-image', resizeQuality: 'high', resizeHeight: 2048 }, 'a photo standing up keeps its height at 2048');
});

test('a small PNG and any GIF go as they are; a small JPEG is still saved again, so its EXIF and GPS go', async () => {
  const png = drawing();
  const file = fakeFile('Screenshot.png', 'image/png', 900 * 1024, pngHead(1000, 1800));
  const got = await attach.prepare(file, attach.typeOf('Screenshot.png', ''), png.deps);
  assert.equal(got.blob, file);
  assert.equal(got.type, 'image/png');
  assert.deepEqual(png.log.asked[0], { imageOrientation: 'from-image' });
  assert.equal(png.log.bitmaps[0].closed, true);
  const gif = drawing();
  const g = fakeFile('loop.gif', 'image/gif', 5e6, gifHead(3000, 2000));
  assert.equal((await attach.prepare(g, attach.typeOf('loop.gif', ''), gif.deps)).blob, g);
  const big = drawing({ width: 2400, height: 1600 });
  const bigPng = await attach.prepare(fakeFile('wide.png', 'image/png', 3e6, pngHead(2400, 1600)), attach.typeOf('wide.png', ''), big.deps);
  assert.equal(bigPng.type, 'image/jpeg', 'a PNG past 2048 px becomes a JPEG');
  const jpeg = drawing({ width: 1200, height: 900 });
  const small = await attach.prepare(fakeFile('a.jpg', 'image/jpeg', 2e5, jpegHead(1200, 900)), attach.typeOf('a.jpg', ''), jpeg.deps);
  assert.equal(small.type, 'image/jpeg');
  assert.notEqual(small.blob.size, 2e5);
  assert.deepEqual(jpeg.log.asked[0], { imageOrientation: 'from-image' });
});

test('a photo with no size in its header and over 8 MB, or one that cannot be decoded, is refused in plain words', async () => {
  const none = drawing();
  await assert.rejects(attach.prepare(fakeFile('odd.jpg', 'image/jpeg', 9 * 1024 * 1024), attach.typeOf('odd.jpg', ''), none.deps), { message: WORDS.tooLarge });
  assert.deepEqual(none.log.asked, [], 'never decoded');
  const bad = drawing({ fail: true });
  await assert.rejects(attach.prepare(photo(), attach.typeOf('IMG_4411.HEIC', ''), bad.deps), { message: WORDS.unreadable });
  const small = drawing();
  await attach.prepare(fakeFile('odd.jpg', 'image/jpeg', 3 * 1024 * 1024), attach.typeOf('odd.jpg', ''), small.deps);
  assert.deepEqual(small.log.asked[0], { imageOrientation: 'from-image' }, 'no size but small: decoded as it is');
});

test('keyOf names the box a + belongs to: say, tell:<orb> or term:<orb or main>', t => {
  const p = page(t);
  assert.equal(attach.keyOf(p.say.querySelector('.attach')), 'say');
  assert.equal(attach.keyOf(p.tell.querySelector('textarea')), 'tell:pc1_orb_estimates');
  assert.equal(attach.keyOf(p.termPlus()), 'term:main');
  assert.equal(attach.keyOf(p.doc.body), '');
  assert.equal(attach.keyOf(null), '');
  const odd = p.build(['form', { 'data-act': 'tell', 'data-orb': '../x' }, ['button', { 'data-attach': '' }]]);
  assert.equal(attach.keyOf(odd.querySelector('button')), '');
  assert.equal(attach.LEAD, 'I attached');
});

// ---------- the page ----------

test('one hidden file input on the body, 16 px, any number of files, no camera-only capture; a + tap opens it inside the tap', t => {
  const p = page(t);
  const inputs = p.doc.body.querySelectorAll('input');
  assert.equal(inputs.length, 1);
  const input = inputs[0];
  assert.deepEqual([input.getAttribute('type'), input.className, input.getAttribute('style'), input.hasAttribute('multiple'), input.hasAttribute('capture')],
    ['file', 'vh', 'font-size:16px', true, false]);
  assert.equal(input.getAttribute('accept'), attach.ACCEPT);
  assert.equal(attach.ACCEPT, 'image/*,application/pdf,text/plain,text/markdown,text/csv,application/json,.pdf,.txt,.md,.markdown,.csv,.json,.log,.yaml,.yml,.docx,.xlsx,.pptx');
  let opened = 0;
  input.addEventListener('click', () => { opened += 1; });
  const down = new FakeEvent('pointerdown', { bubbles: true });
  p.say.querySelector('.attach').dispatchEvent(down);
  assert.equal(down.defaultPrevented, true, 'the keyboard does not flicker');
  p.say.querySelector('.attach').click();
  assert.equal(opened, 1);
  p.a.scan();
  assert.equal(p.doc.body.querySelectorAll('input').length, 1, 'made once');
  input.files = [pdf()];
  input.value = 'C:\\fakepath\\Scope.pdf';
  input.dispatchEvent(new FakeEvent('change'));
  assert.equal(input.value, '', 'reset after each pick');
  assert.equal(p.a.count('say'), 1);
  const off = p.tell.querySelector('.attach');
  off.setAttribute('disabled', '');
  off.click();
  assert.equal(opened, 1, 'a disabled + opens nothing');
});

test('picked files show as chips at the top of the form; one goes up at a time with progress, then each is ready', async t => {
  const p = page(t);
  p.a.pick('say', [pdf('Scope.pdf'), fakeFile('Rooms.xlsx', '', 4000), fakeFile('', 'text/plain', 20)]);
  await settleAll();
  const box = p.chips(p.say);
  assert.equal(p.say.children[0], box, 'the form\'s first child');
  const chips = box.querySelectorAll('.attach-chip');
  assert.deepEqual(chips.map(c => c.querySelector('.attach-name').textContent), ['Scope.pdf', 'Rooms.xlsx', 'Text file']);
  assert.ok(box.querySelectorAll('button').every(b => b.getAttribute('type') === 'button'), 'every chip button is type=button');
  assert.deepEqual(chips.map(c => c.querySelector('.attach-remove').getAttribute('aria-label')), ['Remove Scope.pdf', 'Remove Rooms.xlsx', 'Remove Text file']);
  assert.equal(p.x.all.length, 1, 'one upload at a time');
  const [first] = p.x.all;
  assert.deepEqual([first.method, first.url, first.headers['content-type'], first.headers['x-aidinal-name'], first.timeout],
    ['POST', '/api/phone/orb/main/files', 'application/pdf', 'Scope.pdf', 120000]);
  assert.deepEqual([p.a.count('say'), p.a.sending('say'), p.a.failed('say'), p.a.busy()], [3, 3, 0, true]);
  const before = chips[0].children.length;
  first.progress(1500, 3000);
  assert.equal(chips[0].style['--attach-progress'], '0.5', 'progress is a custom property on the chip');
  assert.equal(chips[0].children.length, before, 'never its children');
  assert.equal(chips[0].getAttribute('data-state'), 'sending');
  first.respond(200, { id: 'AAAAAAAAAAAAAAAAAAAAAA', kind: 'pdf', name: 'Scope', size: 3000 });
  await settleAll();
  assert.equal(chips[0].getAttribute('data-state'), 'ready');
  assert.equal(box.querySelector('[role="status"]').textContent, 'Scope.pdf is ready.');
  assert.equal(p.x.all.length, 2, 'the next went once the first was done');
  assert.equal(p.x.all[1].headers['content-type'], `${OOXML}spreadsheetml.sheet`);
  p.x.all[1].respond(200, { id: 'BBBBBBBBBBBBBBBBBBBBBB', kind: 'excel', name: 'Rooms', size: 4000 });
  await settleAll();
  assert.equal(p.x.all[2].headers['x-aidinal-name'], undefined, 'no name, no header');
  const waited = p.a.settle('say', 120000);
  p.x.all[2].respond(200, { id: 'CCCCCCCCCCCCCCCCCCCCCC', kind: 'text', name: '', size: 20 });
  await waited;
  assert.deepEqual(p.a.ready('say'), ['AAAAAAAAAAAAAAAAAAAAAA', 'BBBBBBBBBBBBBBBBBBBBBB', 'CCCCCCCCCCCCCCCCCCCCCC']);
  assert.deepEqual([p.a.sending('say'), p.a.count('tell:pc1_orb_estimates')], [0, 0]);
  p.a.clear('say');
  assert.equal(p.a.count('say'), 0);
  assert.equal(p.chips(p.say), null, 'no chips, no row');
  assert.equal(p.a.busy(), false);
});

test('a photo is prepared before it goes: its chip has a thumbnail from a data: address, and it goes as JPEG', async t => {
  const p = page(t, { drawing: { width: 4032, height: 3024 } });
  p.a.pick('tell:pc1_orb_estimates', [photo()]);
  await settleAll();
  const chip = p.chips(p.tell).querySelector('.attach-chip');
  assert.match(chip.querySelector('img.attach-thumb').getAttribute('src'), /^data:image\/jpeg;base64,/);
  assert.equal(chip.querySelector('img').getAttribute('alt'), '');
  assert.deepEqual([p.x.all[0].url, p.x.all[0].headers['content-type'], p.x.all[0].body.type], ['/api/phone/orb/pc1_orb_estimates/files', 'image/jpeg', 'image/jpeg']);
  assert.equal(p.x.all[0].headers['x-aidinal-name'], 'IMG_4411.HEIC');
  assert.equal(p.draw.log.bitmaps[0].closed, true);
});

test('Remove takes a chip away and drops its file on the computer; Try again sends a failed one again', async t => {
  const p = page(t);
  p.a.pick('say', [pdf('One.pdf'), pdf('Two.pdf')]);
  await settleAll();
  p.x.all[0].respond(200, { id: 'AAAAAAAAAAAAAAAAAAAAAA', kind: 'pdf', name: 'One', size: 3000 });
  await settleAll();
  p.x.all[1].fail();
  await settleAll();
  const box = p.chips(p.say);
  const [one, two] = box.querySelectorAll('.attach-chip');
  assert.equal(two.getAttribute('data-state'), 'failed');
  assert.equal(box.querySelector('.attach-note').textContent, WORDS.lost);
  assert.equal(box.querySelector('[role="status"]').textContent, 'Two.pdf was not sent.');
  const retry = two.querySelector('.attach-retry');
  assert.deepEqual([retry.textContent, retry.getAttribute('aria-label'), retry.getAttribute('type')], ['Try again', 'Try sending Two.pdf again', 'button']);
  assert.deepEqual([p.a.failed('say'), p.a.sending('say')], [1, 0]);
  retry.click();
  await settleAll();
  assert.equal(p.x.all.length, 3);
  assert.equal(two.getAttribute('data-state'), 'sending');
  p.x.all[2].respond(200, { id: 'BBBBBBBBBBBBBBBBBBBBBB', kind: 'pdf', name: 'Two', size: 3000 });
  await settleAll();
  assert.equal(p.a.failed('say'), 0);
  one.querySelector('.attach-remove').click();
  await settleAll();
  assert.deepEqual(p.fetches.map(f => [f.url, f.init.method]), [['/api/phone/orb/main/files/AAAAAAAAAAAAAAAAAAAAAA/drop', 'POST']]);
  assert.deepEqual(p.a.ready('say'), ['BBBBBBBBBBBBBBBBBBBBBB']);
  assert.equal(p.chips(p.say).querySelectorAll('.attach-chip').length, 1);
});

test('Remove while a file is going stops it, and the next one goes', async t => {
  const p = page(t);
  p.a.pick('say', [pdf('One.pdf'), pdf('Two.pdf')]);
  await settleAll();
  p.chips(p.say).querySelector('.attach-remove').click();
  await settleAll();
  assert.equal(p.x.all[0].aborted, true);
  assert.equal(p.x.all.length, 2);
  assert.equal(p.x.all[1].headers['x-aidinal-name'], 'Two.pdf');
  assert.equal(p.fetches.length, 0, 'nothing to drop: it never arrived');
});

test('a 429 with Retry-After is tried again by itself up to three times, then it is not sent and says why', async t => {
  const p = page(t);
  p.a.pick('say', [pdf()]);
  await settleAll();
  for (let i = 0; i < 3; i += 1) {
    p.x.all[i].respond(429, { error: 'Another file is still on its way, so this one waits a moment.' }, { 'retry-after': '2' });
    await settleAll();
    assert.equal(p.x.all.length, i + 1, 'it waits the time it was told');
    p.advance(2000);
    await settleAll();
    assert.equal(p.x.all.length, i + 2, `try ${i + 2}`);
  }
  p.x.all[3].respond(429, { error: 'Another file is still on its way, so this one waits a moment.' }, { 'retry-after': '2' });
  await settleAll();
  p.advance(5000);
  await settleAll();
  assert.equal(p.x.all.length, 4, 'three times again, no more');
  assert.equal(p.a.failed('say'), 1);
  assert.equal(p.chips(p.say).querySelector('.attach-note').textContent, 'Another file is still on its way, so this one waits a moment.');
  const p2 = page(t);
  p2.a.pick('say', [pdf()]);
  await settleAll();
  p2.x.all[0].respond(429, { error: 'That is a lot of files in one minute. Wait a moment, then try again.' });
  await settleAll();
  assert.deepEqual([p2.x.all.length, p2.a.failed('say')], [1, 1], 'a 429 with no Retry-After is not tried again');
  p2.a.pick('say', [pdf('Again.pdf')]);
  await settleAll();
  p2.x.all[1].respond(415, { error: 'This file is not the kind it says it is, so it was not sent.' });
  await settleAll();
  assert.equal(p2.chips(p2.say).querySelector('.attach-note').textContent, 'This file is not the kind it says it is, so it was not sent.');
});

test('the phone refuses what it can tell is wrong before anything goes: the kind, too many files, a file past its cap', async t => {
  const p = page(t);
  p.a.pick('say', [fakeFile('virus.exe', 'application/octet-stream', 10), fakeFile('old.doc', 'application/msword', 10)]);
  await settleAll();
  assert.equal(p.a.count('say'), 0);
  assert.equal(p.chips(p.say).querySelector('.attach-note').textContent, WORDS.kind);
  p.a.pick('say', [pdf('1.pdf'), pdf('2.pdf'), pdf('3.pdf'), pdf('4.pdf'), pdf('5.pdf'), pdf('6.pdf')]);
  await settleAll();
  assert.equal(p.a.count('say'), 5);
  assert.equal(p.chips(p.say).querySelector('.attach-note').textContent, WORDS.most);
  p.a.pick('say', [pdf('7.pdf')]);
  assert.equal(p.a.count('say'), 5, 'still five');
  p.say.querySelector('.attach').click();
  assert.equal(p.chips(p.say).querySelector('.attach-note').textContent, WORDS.most, 'a + tap at five says so and opens nothing');
  const p2 = page(t);
  p2.a.pick('say', [fakeFile('huge.pdf', 'application/pdf', 21 * 1024 * 1024), fakeFile('big.txt', '', 3 * 1024 * 1024)]);
  await settleAll();
  assert.equal(p2.a.count('say'), 0);
  assert.equal(p2.chips(p2.say).querySelector('.attach-note').textContent, 'Text files can be up to 2 MB, so this one was not sent.');
  p2.advance(9000);
  assert.equal(p2.chips(p2.say), null, 'the line goes after a while');
});

test('chips come back after the page draws the form again, the same chips, and the voice module\'s nodes are left alone', async t => {
  const p = page(t);
  p.a.pick('say', [pdf()]);
  await settleAll();
  const chip = p.chips(p.say).querySelector('.attach-chip');
  const fresh = boxForm(p, 'say', 'main');
  p.say.replaceWith(fresh);
  p.a.scan();
  assert.equal(fresh.children[0].className, 'attach-chips');
  assert.equal(fresh.querySelector('.attach-chip'), chip, 'moved, not made again');
  const changes = p.doc.changes;
  p.a.scan();
  assert.equal(p.doc.changes, changes, 'drawing again when nothing changed touches nothing');
});

test('names are shown as text, never as markup', async t => {
  const p = page(t);
  const name = '<img src=x onerror=alert(1)>.pdf';
  p.a.pick('say', [pdf(name)]);
  await settleAll();
  const chip = p.chips(p.say).querySelector('.attach-chip');
  assert.equal(chip.querySelector('.attach-name').textContent, name);
  assert.ok(p.doc.documentElement.all().every(el => !String(el.innerHTML).includes('onerror')), 'no element was given it as HTML');
});

test('the terminal\'s +: one file goes with into=term, the + shows its ring and the line says what is going, then clears', async t => {
  const p = page(t);
  p.a.pick('term:main', [pdf('Scope.pdf')]);
  await settleAll();
  assert.equal(p.x.all[0].url, '/api/phone/orb/main/files?into=term');
  assert.equal(p.termPlus().getAttribute('data-attach-state'), 'sending');
  assert.deepEqual(p.lines, ['Sending the PDF.']);
  p.x.all[0].progress(750, 1000);
  assert.equal(p.termPlus().style['--attach-progress'], '0.75');
  p.x.all[0].respond(200, { id: 'AAAAAAAAAAAAAAAAAAAAAA', kind: 'pdf', name: 'Scope', size: 1000 });
  await settleAll();
  assert.equal(p.termPlus().getAttribute('data-attach-state'), null);
  assert.deepEqual(p.lines, ['Sending the PDF.', '']);
  assert.equal(p.a.count('term:main'), 0, 'it counts as sent');
  assert.equal(p.doc.querySelector('.attach-chips'), null, 'no chips in the terminal');
  p.a.pick('term:main', [fakeFile('a.txt', '', 10), fakeFile('b.md', '', 10)]);
  await settleAll();
  assert.equal(p.lines.at(-1), 'Sending 2 files.');
  p.x.all[1].respond(200, { id: 'BBBBBBBBBBBBBBBBBBBBBB', kind: 'text', name: 'a', size: 10 });
  await settleAll();
  assert.equal(p.lines.at(-1), 'Sending the text file.');
  p.x.all[2].respond(409, { error: 'The terminal is waiting for a choice, so pick one first, then add the file.' });
  await settleAll();
  assert.equal(p.lines.at(-1), 'The terminal is waiting for a choice, so pick one first, then add the file.');
  assert.equal(p.a.busy(), false);
  p.a.pick('term:main', [photo('IMG_1.HEIC'), fakeFile('Budget.docx', '', 10)]);
  await settleAll();
  assert.equal(p.lines.at(-1), 'Sending 2 files.');
  p.x.all[3].respond(200, { id: 'CCCCCCCCCCCCCCCCCCCCCC', kind: 'photo', name: 'IMG_1', size: 10 });
  await settleAll();
  assert.equal(p.lines.at(-1), 'Sending the document.');
});

test('the main orb\'s own sheet takes files too: its + opens the picker, the file goes to the main orb, and ready gives its id', async t => {
  const p = page(t);
  const sheet = boxForm(p, 'tell', 'main');
  p.doc.body.append(sheet);
  p.a.scan();
  const plus = sheet.querySelector('.attach');
  assert.equal(attach.keyOf(plus), 'tell:main');
  assert.equal(attach.keyOf(sheet.querySelector('textarea')), 'tell:main');
  const input = p.doc.body.querySelector('input');
  let opened = 0;
  input.addEventListener('click', () => { opened += 1; });
  plus.click();
  assert.equal(opened, 1, 'a tap opens the picker');
  input.files = [pdf('Scope.pdf')];
  input.dispatchEvent(new FakeEvent('change'));
  await settleAll();
  assert.equal(p.a.count('tell:main'), 1);
  assert.equal(p.a.count('say'), 0, 'not the home box');
  assert.equal(sheet.children[0], p.chips(sheet), 'its chips are the sheet form\'s first child');
  assert.equal(p.x.all[0].url, '/api/phone/orb/main/files');
  assert.equal(plus.getAttribute('data-attach-state'), 'sending');
  const waited = p.a.settle('tell:main', 120000);
  p.x.all[0].respond(200, { id: 'MMMMMMMMMMMMMMMMMMMMMM', kind: 'pdf', name: 'Scope', size: 3000 });
  await waited;
  assert.deepEqual(p.a.ready('tell:main'), ['MMMMMMMMMMMMMMMMMMMMMM']);
  assert.deepEqual(p.a.ready('say'), []);
});

test('a refusal in the terminal stays while the rest of its files go, and clears only when new files are picked', async t => {
  const p = page(t);
  const mismatch = 'This file is not the kind it says it is, so it was not sent.';
  p.a.pick('term:main', [pdf('Scope.pdf'), fakeFile('notes.txt', '', 10)]);
  await settleAll();
  assert.equal(p.lines.at(-1), 'Sending 2 files.');
  p.x.all[0].respond(415, { error: mismatch });
  await settleAll();
  assert.equal(p.x.all.length, 2, 'the next file went');
  assert.equal(p.lines.at(-1), mismatch, 'not written over by the file still going');
  assert.equal(p.termPlus().getAttribute('data-attach-state'), 'sending', 'the ring still shows what goes');
  p.x.all[1].respond(200, { id: 'AAAAAAAAAAAAAAAAAAAAAA', kind: 'text', name: 'notes', size: 10 });
  await settleAll();
  assert.equal(p.lines.at(-1), mismatch, 'not cleared when the rest went');
  p.a.pick('term:main', []);
  assert.equal(p.lines.at(-1), mismatch, 'a pick with no file leaves it');
  p.a.pick('term:main', [pdf('Again.pdf')]);
  await settleAll();
  assert.equal(p.lines.at(-1), 'Sending the PDF.', 'new files clear it');
  p.x.all[2].respond(200, { id: 'BBBBBBBBBBBBBBBBBBBBBB', kind: 'pdf', name: 'Again', size: 3000 });
  await settleAll();
  assert.equal(p.lines.at(-1), '');
  p.a.pick('term:main', [fakeFile('virus.exe', 'application/octet-stream', 10), pdf('Good.pdf')]);
  await settleAll();
  assert.equal(p.x.all.length, 4, 'the good one went');
  assert.equal(p.lines.at(-1), WORDS.kind, 'the refusal of the mixed pick shows while the good one goes');
  p.x.all[3].respond(200, { id: 'CCCCCCCCCCCCCCCCCCCCCC', kind: 'pdf', name: 'Good', size: 3000 });
  await settleAll();
  assert.equal(p.lines.at(-1), WORDS.kind, 'and stays after it went');
  assert.ok(!p.lines.includes('Sending the PDF.', p.lines.lastIndexOf(WORDS.kind)), 'never written over');
});

test('the page API without a page answers as if nothing is attached; style puts the look in the page once', async () => {
  assert.deepEqual([attach.count('say'), attach.sending('say'), attach.failed('say'), attach.ready('say'), attach.busy()], [0, 0, 0, [], false]);
  await attach.settle('say', 10);
  attach.clear('say');
  const w = fakeWindow();
  w.doc.head = w.doc.createElement('head');
  w.doc.getElementById = id => w.doc.documentElement.querySelector(`#${id}`);
  w.doc.documentElement.append(w.doc.head);
  attach.style(w.doc);
  attach.style(w.doc);
  const styles = w.doc.head.querySelectorAll('style');
  assert.equal(styles.length, 1);
  assert.equal(styles[0].id, 'aidinal-phone-attach');
  for (const part of ['.attach-chips', '.attach-chip', '--attach-progress', '.term-attach', '[data-attach-state="sending"]', 'prefers-reduced-motion']) assert.ok(styles[0].textContent.includes(part), part);
  assert.ok(!/!important|\banimation\b/.test(styles[0].textContent), 'nothing pulses');
});

test('watch draws again after a repaint and ignores its own chips and the microphone\'s nodes', async t => {
  const p = page(t);
  const observers = [];
  p.win.MutationObserver = class { constructor(fn) { this.fn = fn; observers.push(this); } observe(target, opts) { this.target = target; this.opts = opts; } disconnect() { this.off = true; } };
  p.a.watch();
  assert.deepEqual([observers.length, observers[0].opts], [1, { childList: true, subtree: true }]);
  p.a.watch();
  assert.equal(observers.length, 1, 'one observer');
  p.a.pick('say', [pdf()]);
  await settleAll();
  const box = p.say.querySelector('.attach-chips');
  const fresh = boxForm(p, 'say', 'main');
  p.say.replaceWith(fresh);
  const voice = p.build(['button', { class: 'voice-mic' }]);
  voice.nodeType = 1;
  observers[0].fn([{ target: box, addedNodes: [], removedNodes: [] }, { target: fresh, addedNodes: [voice], removedNodes: [] }]);
  await settleAll();
  assert.equal(fresh.querySelector('.attach-chips'), null, 'its own nodes and the microphone\'s wake nothing');
  observers[0].fn([{ target: p.doc.body, addedNodes: [fresh], removedNodes: [] }]);
  await settleAll();
  assert.equal(fresh.children[0].className, 'attach-chips', 'a repaint draws the chips again');
  p.a.destroy();
  assert.equal(observers[0].off, true);
  assert.equal(p.doc.body.querySelectorAll('input').length, 0, 'the hidden input goes with it');
});

test('boot waits for the body, puts the look in once, and the page API then answers for the page', async () => {
  const w = fakeWindow();
  w.doc.root.listeners = w.doc.listeners;
  w.doc.head = w.doc.createElement('head');
  w.doc.getElementById = id => w.doc.documentElement.querySelector(`#${id}`);
  w.doc.documentElement.append(w.doc.head);
  w.win.XMLHttpRequest = fakeXhr().FakeXHR;
  const body = w.doc.body;
  w.doc.body = null;
  assert.equal(attach.boot(w.win), null, 'no body yet');
  w.doc.body = body;
  w.doc.fire('DOMContentLoaded');
  const booted = attach.boot(w.win);
  assert.ok(booted, 'booted once the body was there');
  assert.equal(attach.boot(w.win), booted, 'once');
  assert.equal(w.doc.head.querySelectorAll('style').length, 1);
  w.doc.body.append(boxForm(w, 'say', 'main'));
  attach.pick('say', [fakeFile('Scope.pdf', 'application/pdf', 10)]);
  await settleAll();
  assert.deepEqual([attach.count('say'), attach.sending('say'), attach.failed('say'), attach.busy()], [1, 1, 0, true]);
  assert.deepEqual(attach.ready('say'), []);
  const later = attach.settle('say', 1000);
  w.advance(1000);
  await later;
  attach.clear('say');
  assert.deepEqual([attach.count('say'), attach.busy()], [0, true], 'the upload going still holds a reload');
  booted.destroy();
});

test('a chip that fails slides into view in its row, so its Try again can be seen', async t => {
  const p = page(t);
  p.a.pick('say', [pdf('One.pdf'), pdf('Two.pdf')]);
  await settleAll();
  const row = p.chips(p.say).querySelector('.attach-row');
  const [, two] = row.children;
  row.scrollLeft = 0;
  row.getBoundingClientRect = () => ({ left: 8, right: 382 });
  two.getBoundingClientRect = () => ({ left: 300 - row.scrollLeft, right: 520 - row.scrollLeft });
  p.x.all[0].respond(200, { id: 'AAAAAAAAAAAAAAAAAAAAAA', kind: 'pdf', name: 'One', size: 3000 });
  await settleAll();
  p.x.all[1].fail();
  await settleAll();
  assert.equal(row.scrollLeft, 146, 'its right edge, and 8 px, in view');
  two.getBoundingClientRect = () => ({ left: -40, right: 180 });
  two.querySelector('.attach-retry').click();
  await settleAll();
  p.x.all[2].fail();
  await settleAll();
  assert.equal(row.scrollLeft, 90, 'and back when it is off the left: 48 px and 8 more');
});
