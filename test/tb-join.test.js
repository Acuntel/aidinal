'use strict';
// Where TBG's growing boxes (web/grow.js) and TBV's microphone (web/phone-voice.js) meet, and what TBG left. TBG's own
// markup, drawn by the phone's real renders and parsed into the made-up browser of test/fixtures/phone/voice-dom.js,
// takes TBV's mic before its send button in the same form (since TD on the box's hidden voice box, whose words
// web/phone-compose.js moves into the box's words at the caret); the words a recording puts in grow the box as typed
// words do; a recording or its writing down holds a new shell's reload back; the main orb's "you" line keeps its line breaks
// from a real message to the phone's Plain, judged for secrets as on one line; and a helper's feed loads the jump
// button. Made-up pages, sound and answers only: no microphone, no network, nothing on screen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const voice = require('../web/phone-voice.js');
const compose = require('../web/phone-compose.js');
const page = require('../web/phone.js');
const sheet = require('../web/phone-sheet.js');
const keys = require('../web/phone-keys.js');
const term = require('../web/phone-term.js');
const newPage = require('../web/phone-new.js');
const { phoneFeed } = require('../lib/phone-orbs.js');
const { keep } = require('../lib/redact.js');
const hookRun = require('../lib/hook-run.js');
const feedLib = require('../lib/plain-feed.js');
const { fakeWindow, fakeStream, FakeEvent, flush } = require('./fixtures/phone/voice-dom');
const { onlineUi, madeUpState } = require('./fixtures/phone/stand-ins');
const { modelsAnswer } = require('./fixtures/phone/rm6-page');
const { bootPage } = require('./fixtures/phone/fake-page');

const ROOT = path.join(__dirname, '..');
const TAU = Math.PI * 2;
const tone = (seconds, rate = 48000) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => 0.3 * Math.sin(TAU * 220 * i / rate));
const HEARD = 'then move overhead and profit above tax and send me the new total for the Lincoln Park job.';

// ---------- TBG's markup in the made-up browser ----------

const VOID = new Set(['input', 'br', 'img', 'hr', 'meta', 'link', 'source', 'wbr']);
const TOKEN = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/g;
const unescape = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '\'').replace(/&amp;/g, '&');

// The page's HTML as elements of the made-up browser, under one div: tags, attributes (class as classes) and a
// textarea's words as its value.
function parse(doc, html) {
  const root = doc.createElement('div'), stack = [root];
  for (const m of html.matchAll(TOKEN)) {
    const top = stack[stack.length - 1];
    if (m[5] !== undefined) { if (top.tagName === 'TEXTAREA') top.value += unescape(m[5]); continue; }
    if (m[1]) { const at = stack.map(e => e.tagName).lastIndexOf(m[2].toUpperCase()); if (at > 0) stack.length = at; continue; }
    const el = doc.createElement(m[2]);
    for (const a of m[3].matchAll(/([^\s=>/]+)(?:="([^"]*)")?/g)) {
      if (a[1] === 'class') el.className = unescape(a[2] || ''); else el.setAttribute(a[1], unescape(a[2] === undefined ? '' : a[2]));
    }
    top.append(el);
    if (!m[4] && !VOID.has(m[2].toLowerCase())) stack.push(el);
  }
  return root;
}

function mount(w, html) {
  const root = parse(w.doc, html);
  w.doc.body.append(root);
  return root;
}

function voiceOn(t, w) {
  const v = voice.createVoice({ win: w.win, doc: w.doc });
  v.scan();
  t.after(() => v.destroy());
  return v;
}

// Where the mic sits for a box: before the send button in the same form, or, in a row with no send of its own, just
// after the box.
function placeOf(box) {
  const form = box.closest('form'), scope = form || box.parentElement, send = scope.querySelector('[data-send]'), mic = scope.querySelector('.voice-mic');
  const kids = mic ? mic.parentNode.children : [];
  return { form: Boolean(form), send: Boolean(send), mic: Boolean(mic), same: Boolean(mic && send && mic.parentNode === send.parentNode),
    before: Boolean(mic && send && kids.indexOf(mic) < kids.indexOf(send) && kids.slice(kids.indexOf(mic) + 1, kids.indexOf(send)).every(k => /voice-/.test(k.className))),
    afterBox: Boolean(mic && kids.indexOf(mic) > kids.indexOf(box) && mic.parentNode === box.parentNode) };
}

test('every phone and remote box TBG draws has data-voice and data-send in one form, and TBV\'s mic goes just before its send (TD: on the hidden voice box, inside the voice part)', t => {
  const w = fakeWindow();
  const s = madeUpState();
  const orb = s.orbs.find(o => o.own === true);
  const color = () => '#2563eb';
  const drawn = {
    main: page.render(onlineUi(s)).composer,
    sheet: sheet.sheetHtml(s, { sheet: { kind: 'orb', id: orb.id, owner: orb.owner, title: orb.name } }, true, color),
    mainSheet: sheet.sheetHtml({ ...s, main: { running: true, say: '' } }, { sheet: { kind: 'main', id: 'main', title: 'Main orb' } }, true, color),
  };
  const roots = Object.fromEntries(Object.entries(drawn).map(([k, html]) => [k, mount(w, html)]));
  voiceOn(t, w);
  const boxes = Object.fromEntries(Object.entries(roots).map(([k, r]) => [k, r.querySelector('textarea[data-voice]')]));
  for (const [name, box] of Object.entries(boxes)) {
    assert.ok(box && box.matches('.msg-voice-box') && box.getAttribute('data-voice') === 'plain' && !box.hasAttribute('data-grow'), `${name}: the hidden voice box carries data-voice`);
    assert.ok(box.parentNode.classList.contains('msg-voice'), `${name}: inside the voice part`);
    const words = roots[name].querySelector('.msg-words');
    assert.ok(words && !words.hasAttribute('data-grow') && !words.hasAttribute('data-voice'), `${name}: the words carry no grow or voice mark (web/phone-compose.js sizes them)`);
    assert.deepEqual(placeOf(box), { form: true, send: true, mic: true, same: true, before: true, afterBox: true }, `${name}: the mic sits after the hidden box and before send in the voice part`);
  }
  assert.equal(w.doc.querySelectorAll('.voice-mic').length, 3, 'one mic a box (the terminal has no box of its own: PX decision 4)');
});

test('the New orb first message has its mic at the end of its own row: it has no send of its own (Start is in the sheet\'s foot)', t => {
  const w = fakeWindow();
  const ui = { state: madeUpState(), sheet: { kind: 'new', id: 'new', title: 'New orb' }, rm: { newOrb: { models: modelsAnswer() } } };
  const root = mount(w, newPage.html(null, ui));
  voiceOn(t, w);
  const box = root.querySelector('#rmn-text');
  assert.ok(box && box.hasAttribute('data-voice') && box.hasAttribute('data-grow'));
  assert.ok(box.parentNode.classList.contains('composer'), 'in a composer row, laid out as the other boxes');
  assert.deepEqual(placeOf(box), { form: false, send: false, mic: true, same: false, before: false, afterBox: true });
  assert.equal(box.parentNode.children[box.parentNode.children.indexOf(box) + 1].className, 'voice-mic', 'just after the box');
});

// ---------- the words written down grow the box ----------

const LINE = 22, CHARS = 30;
const rowsOf = text => String(text).split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / CHARS)), 0);

// The made-up browser with what a page gives: no client rects while a box is not shown (as a browser gives none under
// display:none), the window's height, and events that bubble on to the document.
function growWindow() {
  const w = fakeWindow();
  w.doc.root.listeners = w.doc.listeners;
  w.win.innerHeight = 844;
  return w;
}

async function dictate(w, scope, words) {
  scope.querySelector('.voice-mic').click();
  w.asks[w.asks.length - 1].resolve(fakeStream());
  await flush();
  w.audio.feed(tone(1));
  scope.querySelector('.voice-stop').click();
  await flush();
  await flush();
  w.answer(w.fetches.length - 1, 200, { text: words });
  await flush();
}

// The shared box's words as a browser lays them out (TD decision 14): 22 px lines, 7 px of padding above and below.
function sizedWords(box) {
  Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => rowsOf(box.value) * LINE + 14 });
  box.getClientRects = () => (box.shown ? [{}] : []);
  return box;
}

test('words written down go in at the cursor of the box\'s words (moved from the hidden voice box), and the box grows with them as with typed words, and stays unsent', async t => {
  const w = growWindow();
  w.win.AidinalPhoneVoice = voice;
  assert.equal(compose.wire(w.win), true);
  const root = mount(w, page.render(onlineUi(madeUpState())).composer);
  const words = sizedWords(root.querySelector('#say-text')), hidden = root.querySelector('#say-voice');
  const form = words.closest('form'), sent = [];
  form.addEventListener('submit', e => sent.push(e));
  voiceOn(t, w);
  words.value = 'the tax table,';
  words.setSelectionRange(0, 0);
  words.dispatchEvent(new FakeEvent('input', { bubbles: true }));
  await dictate(w, form, 'Check');
  assert.equal(words.value, 'Check the tax table,', 'at the cursor, one space between');
  assert.deepEqual([words.style.height, words.closest('.msg-box').getAttribute('data-shape')], ['36px', 'stack']);
  assert.equal(hidden.value, '', 'the hidden box is empty again');
  words.setSelectionRange(words.value.length, words.value.length);
  await dictate(w, form, 'then move overhead and profit above tax please');
  assert.equal(words.value, 'Check the tax table, then move overhead and profit above tax please');
  assert.deepEqual([words.style.height, words.style.overflowY], ['80px', 'hidden'], 'three lines: the box grew to show every line');
  await dictate(w, form, HEARD);
  await dictate(w, form, HEARD);
  assert.equal(words.value.split(HEARD).length, 3, 'each recording\'s words once');
  assert.deepEqual([words.style.height, words.style.overflowY], ['146px', 'auto'], 'past six lines: capped, scrolling inside');
  assert.equal(sent.length, 0, 'never sent');
});

// PX decision 4 and PY decision 2: the terminal has no box; its microphone floats at the end of the terminal's room,
// after the + for photos and files, on a hidden box of its own, and what it writes down goes into Claude Code's input
// line as one bracketed paste with no Enter, once the computer has said no key wait is up (PYX review fix 1: a replay
// with no wait said after it).
test('the terminal\'s microphone sits at the end of its dock, and what it writes down goes into the terminal as one paste with no Enter', async t => {
  const w = fakeWindow();
  w.doc.head = w.doc.createElement('head');
  const streams = [];
  w.win.EventSource = class {
    constructor(url) { this.url = url; this.on = {}; streams.push(this); }
    addEventListener(name, fn) { this.on[name] = fn; }
    close() {}
  };
  // xterm, as little of it as the view needs to open and take a replay
  w.win.Terminal = class {
    constructor(opts) { this.options = { fontSize: opts.fontSize }; }
    open() {}
    reset() {}
    resize() {}
    write() {}
    focus() {}
    dispose() {}
  };
  w.win.getComputedStyle = () => ({});
  w.win.removeEventListener = () => {};
  const view = term.createTermView({ win: w.win, doc: w.doc, orb: 'pc1_estimates' });
  t.after(() => view.stop());
  w.doc.body.append(view.el);
  await flush();
  streams[0].on.replay({ data: JSON.stringify({ data: '> ', running: true, cols: 80, rows: 24 }) });
  w.advance(300);
  voiceOn(t, w);
  const dock = view.el.querySelector('.term-dock'), wrap = dock.querySelector('.term-voice'), box = wrap.querySelector('textarea[data-voice]');
  assert.deepEqual(placeOf(box), { form: false, send: false, mic: true, same: false, before: false, afterBox: true }, 'no send of its own: the mic just after its box');
  const laidOut = dock.children.filter(c => !c.classList.contains('voice-note'));   // the note floats above the mic when it says something
  assert.deepEqual(laidOut.map(c => c.className), ['term-attach', 'term-copy', 'term-voice'], 'the +, Copy all (only while a selection is open), then the microphone at the right end');
  assert.equal(view.el.querySelectorAll('.term-dock .term-pick').length, 0, 'no picker keys in the dock: they are kept only for a wait whose picker cannot be read');
  assert.equal(dock.querySelectorAll('.voice-mic').length, 1);
  await dictate(w, wrap, HEARD);
  const typed = w.fetches.filter(f => /\/keys$/.test(f.url)).map(f => JSON.parse(f.init.body).d);
  assert.deepEqual(typed, [`${keys.PASTE_START}${HEARD}${keys.PASTE_END}`], 'one paste, no Enter: put right, then sent with Return');
  assert.equal(box.value, '', 'the hidden box is empty again');
});

// ---------- a recording holds a new shell back ----------

function workerKit() {
  const listeners = [], store = new Map();
  let reloads = 0;
  const reg = { update: () => Promise.resolve() };
  const sw = { controller: { state: 'activated' }, addEventListener: (type, fn) => { if (type === 'controllerchange') listeners.push(fn); }, register: () => Promise.resolve(reg) };
  const win = { navigator: { serviceWorker: sw }, location: { reload: () => { reloads += 1; } },
    sessionStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) } };
  return { win, change: () => listeners.forEach(fn => fn({})), reloads: () => reloads };
}

test('a new shell never reloads the page while the mic records or its words are being written down; once done it comes', async () => {
  const k = workerKit();
  let busy = true;
  const b = bootPage({ win: { ...k.win, AidinalPhoneVoice: { busy: () => busy } } });
  await b.flush();
  b.pending('/api/phone/state')[0].answer(200, madeUpState());
  await b.flush();
  k.change();
  assert.equal(k.reloads(), 0, 'held while it records, with nothing in any box');
  b.advance(5000);
  assert.equal(k.reloads(), 0, 'still held, looked at again each second');
  busy = false;
  b.advance(1000);
  assert.equal(k.reloads(), 1, 'written down, the page reloads once');
});

test('words written down for a box that went away keep the mic busy until they are in it, so no reload loses them', async t => {
  const w = fakeWindow();
  const root = mount(w, page.render(onlineUi(madeUpState())).composer);
  const form = root.querySelector('form');
  const v = voiceOn(t, w);
  form.querySelector('.voice-mic').click();
  w.asks[0].resolve(fakeStream());
  await flush();
  w.audio.feed(tone(1));
  form.remove();
  v.scan();
  await flush();
  w.answer(0, 200, { text: HEARD });
  await flush();
  assert.equal(v.busy(), true, 'the words wait for their box');
  root.append(form);
  v.scan();
  assert.equal(form.querySelector('textarea[data-voice]').value, HEARD, 'in the box the microphone writes into (web/phone-compose.js moves them on in a page)');
  assert.equal(v.busy(), false, 'in the box, nothing is held');
});

test('a page whose microphone is not loaded, or says nothing, holds nothing', async () => {
  for (const AidinalPhoneVoice of [undefined, {}, { busy: () => false }]) {
    const k = workerKit();
    const b = bootPage({ win: { ...k.win, AidinalPhoneVoice } });
    await b.flush();
    b.pending('/api/phone/state')[0].answer(200, madeUpState());
    await b.flush();
    k.change();
    assert.equal(k.reloads(), 1, JSON.stringify(AidinalPhoneVoice));
  }
});

// ---------- a "you" line keeps its line breaks ----------

// TBG's test/tb-you-lines.test.js holds the feed and the phone keeping a "you" line's breaks; these add the main orb's.
test('the main orb\'s whole "you" line never shows the phone what the line as one would hide', () => {
  // Split over two lines this private key header is not one to the key shape; on one line it is.
  const split = 'Here it is:\n-----BEGIN\nPRIVATE KEY-----';
  assert.match(phoneFeed([{ id: 'y1', t: 1, k: 'you', text: split, who: 'phone' }], true)[0].text, /private, so it shows only on the computer/);
  assert.equal(phoneFeed([{ id: 'y1', t: 1, k: 'you', text: split }])[0].text, '', 'an orb\'s, as TBG\'s own test says');
  const kept = 'Check the tax table.\n\nThen send me the total.';
  assert.equal(phoneFeed([{ id: 'y1', t: 1, k: 'you', text: kept }], true)[0].text, kept, 'plain words keep their breaks');
});

test('the main orb\'s whole answers and its Earlier never show the phone what the text as one line would hide', async t => {
  const { phoneCtx, startServer, pairPhone, ask } = require('./fixtures/phone/stand-ins');
  const { mainHub } = require('./fixtures/phone/orb-routes');
  const PRIVATE = 'This message holds something private, so it shows only on the computer.';
  // Each is a secret only as one line: a private key's header, and a voice token's header with its value, each split.
  const split = 'Here is the key you asked for:\n-----BEGIN\nPRIVATE KEY-----';
  const header = `Send it with ${['x-aidinal', '-voice:'].join('')}\nabcdefghijkl`;
  const answer = 'The total is $12,450.75.\n\nTax now rounds half up.';
  const ctx = phoneCtx(t);
  ctx.hub = mainHub({ feed: () => ({ v: 1, items: [{ id: 'e1', t: 1, k: 'end', dot: 'ok', text: split, meta: '' }, { id: 'e2', t: 2, k: 'end', dot: 'ok', text: header, meta: '' },
    { id: 'e3', t: 3, k: 'end', dot: 'ok', text: answer, meta: '' }],
  earlier: [{ who: 'main', text: split }, { who: 'person', text: header }, { who: 'main', text: answer }] }) });
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const r = await ask(port, { path: '/api/phone/orb/main/feed', cookie });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.items.map(i => i.text), [PRIVATE, PRIVATE, answer], 'answers: the split secrets stay on the computer, plain words keep their breaks');
  assert.deepEqual(r.json.earlier.map(e => e.text), [PRIVATE, PRIVATE, answer], 'and Earlier');
  assert.ok(!r.text.includes('PRIVATE KEY') && !r.text.includes('abcdefghijkl'), r.text);
  // The main orb's chat in the phone's state (lib/phone-state.js) is judged the same way.
  const { phoneState } = require('../lib/phone-server');
  const state = phoneState({ now: 1, person: { id: 'pat', name: 'Pat', color: '#8ccbff' }, spaces: [], space: 'personal', view: 'mine', models: [], own: [], peers: [],
    colors: {}, lines: [], mockable: new Set(), hub: { busy: false, chat: [{ id: 1, who: 'main', text: split, at: 1 }, { id: 2, who: 'main', text: header, at: 2 }, { id: 3, who: 'main', text: answer, at: 3 }] } });
  assert.deepEqual(state.chat.map(m => m.text), [PRIVATE, PRIVATE, answer], 'the chat in the phone\'s state');
});

// ---------- the hook keeps a prompt's line breaks ----------

// What the hook writes as a prompt's task (lib/hook-run.js toEvent).
const hookTask = prompt => hookRun.toEvent('prompt', { session_id: 'made-up', prompt }, 1).task || '';
// A made-up key, put together at run time so no file holds it whole.
const KEY = ['s' + 'k', '-ant-api03-', 'Q7'.repeat(12)].join('');

test('the hook keeps a prompt\'s line breaks: spaces in a line made one, at most one blank line, one line as before', () => {
  assert.equal(hookTask('  Check the tax table.\n\n\n\n  Then   move\toverhead.\r\nSend it.  \n'), 'Check the tax table.\n\nThen move overhead.\nSend it.');
  for (const one of ['Plan  the\tweek', 'x', 'word '.repeat(60), '']) assert.equal(hookTask(one), keep(one, 160), JSON.stringify(one.slice(0, 20)));
});

test('the hook judges a prompt as before, on one line: a line break never lets a key through', () => {
  assert.equal(hookTask('Here it is:\n-----BEGIN\nPRIVATE KEY-----'), '', 'a key header split over two lines');
  assert.equal(hookTask(`Use this.\n${'word '.repeat(50)}\n${KEY}`), '', 'a key past the cut, judged with the margin keep reads');
  assert.equal(hookTask(`Use ${KEY.slice(0, 20)}\n${KEY.slice(20)} now`), '', 'a key cut by a line break');
});

test('the hook cuts a prompt at 160 characters as before, its line breaks counted, and reads a long paste for its breaks only as far as can show', () => {
  const long = Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of the notes.`).join('\n');
  const task = hookTask(long);
  assert.ok(task.length <= 160 && task.endsWith('\u2026') && task.includes('\n'), task);
  assert.ok(keep(long, 160).startsWith(task.slice(0, -1).replace(/\n/g, ' ')), 'the same words as the one line');
  // Words that would show only past what the hook reads for its lines: the one line, as before.
  const spaced = `Start.${'\n'.repeat(3)}${' '.repeat(9000)}${'Then the rest of it. '.repeat(10)}`;
  assert.equal(hookTask(spaced), keep(spaced, 160));
  const paste = `First line.\n${'more words here '.repeat(70000)}`;
  assert.equal(hookTask(paste).replace(/\n/g, ' '), keep(paste, 160), 'a paste of a megabyte: the same words, its first line break kept');
  assert.ok(hookTask(paste).startsWith('First line.\nmore words'));
});

test('your own orb\'s real multi-line message reaches the phone\'s Plain with its breaks: the hook, the feed, the route', () => {
  const words = 'Check the tax table.\n\nThen send me the total.';
  const feed = feedLib.fold(feedLib.empty(), hookRun.toEvent('prompt', { session_id: 'made-up', prompt: words }, 5), null);
  const items = phoneFeed(feedLib.wire(feed));
  assert.deepEqual(items.filter(i => i.k === 'you').map(i => i.text), [words]);
  assert.deepEqual(feedLib.phoneItems(feedLib.wire(feed)).filter(i => i.k === 'you').map(i => i.text), [words], 'and the phone\'s state');
  assert.match(sheet.plainHtml({ key: 'pc1_estimates', items, mine: true }), />Check the tax table\.\n\nThen send me the total\.<\/p>/);
});

// The main orb's session on the fake terminal in a temp folder: a message from the phone is typed, and the hook's
// prompt line for it (task) is written as lib/hook-run.js writes it; gives the feed's items once it has read them.
function mainHeard(words, task) {
  const fakePty = require('./fixtures/main-term/pty.js');
  const fakeClock = require('./fixtures/main-term/clock.js');
  const F = require('./fixtures/main-term/files.js');
  const hubChat = require('../lib/hub-chat.js');
  const { createMainSession } = require('../lib/main-session.js');
  const clock = fakeClock.create();
  const root = F.tempDir('tb-join');
  const dir = path.join(root, 'main-orb');
  fs.mkdirSync(dir, { recursive: true });
  const pty = fakePty.create();
  const chat = hubChat.createChat({ file: path.join(root, 'hub.json'), now: clock.now });
  const session = createMainSession({ dir, chat, clock, pty: () => pty, model: { id: 'fable', name: 'Fable' },
    spec: () => ({ file: 'claude.exe', args: [], cwd: root, env: {} }), exists: () => false });
  session.start({ cols: 100, rows: 30 });
  F.session(dir, clock.now(), {});
  clock.tick(300);
  assert.equal(session.say(words, 'phone').ok, true);
  clock.tick(600);
  F.lines(dir, { t: clock.now(), e: 'prompt', task });
  clock.tick(300);
  clock.tick(300);
  const items = session.feed().items;
  session.quit();
  return items;
}

test('a real multi-line message from the phone shows in the phone\'s Plain with its breaks: typed, heard, folded, sent and drawn', () => {
  const words = 'Check the tax table.\nThen send me the total.';
  const items = mainHeard(words, hookTask(words));
  assert.deepEqual(items.filter(i => i.k === 'you').map(i => [i.who, i.text]), [['phone', words]], 'the feed keeps the message whole');
  const shown = phoneFeed(items, true);
  assert.deepEqual(shown.filter(i => i.k === 'you').map(i => i.text), [words], 'what the phone is sent');
  const html = sheet.plainHtml({ key: 'main', items: shown, whole: true });
  assert.match(html, /<p class="fd-you"[^>]*><span class="fd-who">[^<]*<\/span>Check the tax table\.\nThen send me the total\.<\/p>/);
  assert.match(fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8'), /\.plain \.fd-you \{[^}]*white-space:pre-wrap/, 'and the phone shows its breaks');
});

test('a message longer than the hook keeps still reaches the main orb\'s feed whole, with its breaks, from the session', () => {
  const words = Array.from({ length: 12 }, (_, i) => `Line ${i + 1} of the room notes for the kitchen.`).join('\n');
  const task = hookTask(words);
  assert.ok(task.length <= 160 && task.endsWith('\u2026') && task.includes('\n'), 'the hook keeps its start, cut, with its breaks');
  assert.deepEqual(mainHeard(words, task).filter(i => i.k === 'you').map(i => i.text), [words]);
});

test('the main orb\'s whole words never carry what one line would hide: the feed keeps the hook\'s words then', () => {
  const start = 'Here is the note for the tax table and the rooms.';
  const words = `${start}\n-----BEGIN\nPRIVATE KEY-----`;
  assert.equal(hookTask(words), '', 'the real hook keeps none of it');
  assert.deepEqual(mainHeard(words, start).filter(i => i.k === 'you').map(i => [i.who, i.text]), [['phone', start]], 'a line that kept its start keeps only that');
});

// ---------- the security review's two fixes ----------

const { EventEmitter } = require('node:events');
// A request the route reads its body from, fed by hand.
function madeUpRequest() {
  const req = new EventEmitter();
  Object.assign(req, { complete: false, resume() {}, destroy() { req.destroyed = true; } });
  return req;
}

test('the microphone route reads a body sent a byte at a time in time linear in its length', async () => {
  const voiceRoute = require('../lib/phone-voice.js');
  const req = madeUpRequest();
  const N = 60000, one = Buffer.from([7]);
  const started = process.hrtime.bigint();
  const got = voiceRoute.readBytes(req, voiceRoute.MAX_PART_BYTES, 20000, 30000);
  for (let i = 0; i < N; i++) req.emit('data', one);
  req.complete = true;
  req.emit('end');
  const r = await got;
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  assert.equal(r.bytes.length, N);
  assert.ok(r.bytes.every(b => b === 7));
  assert.ok(ms < 1500, `60,000 one-byte pieces took ${Math.round(ms)} ms`);
});

test('a body that keeps trickling in is cut at its total time, not only when it stops, and says so plainly', async t => {
  const voiceRoute = require('../lib/phone-voice.js');
  const req = madeUpRequest();
  const drip = setInterval(() => req.emit('data', Buffer.from([1, 2, 3])), 20);
  t.after(() => clearInterval(drip));
  const started = Date.now();
  const r = await voiceRoute.readBytes(req, voiceRoute.MAX_PART_BYTES, 200, 300);
  clearInterval(drip);
  assert.deepEqual(r, { status: 408, error: 'The recording stopped arriving, so Covort could not write it down.', close: true });
  assert.ok(Date.now() - started < 2000, 'the idle wait never ran out, the total time did');
  const quiet = await voiceRoute.readBytes(madeUpRequest(), voiceRoute.MAX_PART_BYTES, 100, 30000);
  assert.equal(quiet.status, 408, 'a body that stops is still cut after its quiet while');
  assert.ok(voiceRoute.TOTAL_MS === 30000, 'a part has 30 seconds in all');
});

test('the main orb refuses CR, U+2028 and U+2029 in a message as it refuses other control characters, and takes CRLF as a new line', () => {
  const mainTerm = require('../lib/main-term.js');
  const { createMainSession, SAY: MAIN_SAY } = require('../lib/main-session.js');
  const fakePty = require('./fixtures/main-term/pty.js');
  const fakeClock = require('./fixtures/main-term/clock.js');
  const F = require('./fixtures/main-term/files.js');
  const hubChat = require('../lib/hub-chat.js');
  assert.equal(String(mainTerm.CONTROL), String(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]/), 'one rule for both');
  const clock = fakeClock.create();
  const root = F.tempDir('tb-join-control');
  const dir = path.join(root, 'main-orb');
  fs.mkdirSync(dir, { recursive: true });
  const pty = fakePty.create();
  const chat = hubChat.createChat({ file: path.join(root, 'hub.json'), now: clock.now });
  const session = createMainSession({ dir, chat, clock, pty: () => pty, model: { id: 'fable', name: 'Fable' },
    spec: () => ({ file: 'claude.exe', args: [], cwd: root, env: {} }), exists: () => false });
  session.start({ cols: 100, rows: 30 });
  F.session(dir, clock.now(), {});
  clock.tick(300);
  for (const odd of ['Plan.\rThen run it.', 'Plan.\u2028Then run it.', 'Plan.\u2029Then run it.', 'Plan.\u000bThen.', 'Plan.\u0085Then.']) {
    assert.deepEqual(session.say(odd, 'person'), { ok: false, error: MAIN_SAY.hidden }, JSON.stringify(odd));
  }
  assert.equal(pty.spawned.length ? pty.last().text() : '', '', 'nothing reached Claude Code');
  assert.equal(session.say('Plan the week.\r\nStart with the estimates.', 'person').ok, true, 'CRLF from a box is a new line');
  assert.equal(pty.last().text(), `${mainTerm.PASTE_START}Plan the week.\nStart with the estimates.${mainTerm.PASTE_END}`);
  session.quit();
  const term = mainTerm.createMainTerm({ pty: () => fakePty.create(), dir: F.orbDir('tb-join-term'), clock: fakeClock.create(), spec: () => ({ file: 'claude.exe', args: [], cwd: root, env: {} }) });
  for (const odd of ['a\rb', 'a\u2028b', 'a\u2029b']) assert.equal(term.type(odd).ok, false, JSON.stringify(odd));
  assert.equal(term.type('a\r\nb').ok, true, 'the engine takes CRLF as a new line too');
});

// ---------- a helper's feed ----------

test('a helper\'s feed (viewer.html) loads Jump to the newest line, as every other feed does', () => {
  const html = fs.readFileSync(path.join(ROOT, 'viewer.html'), 'utf8');
  const srcs = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
  assert.ok(srcs.includes('/web/jump.js'), srcs.join(' '));
  assert.ok(srcs.indexOf('/web/jump.js') < srcs.indexOf('/web/viewer.js'), 'before the page mounts its feed');
  assert.doesNotMatch(html, /fd-latest\{|>Latest</, 'the old Latest pill is gone');
});
