'use strict';
// The phone's microphone, its page side (TB decision 4, web/phone-voice.js createVoice), in the made-up browser of
// test/fixtures/phone/voice-dom.js: a mic before the send button of every data-voice box, now and added later; a tap
// asks for the microphone in the tap itself, with the audio resumed there too, as an iPhone needs; the level and the
// timer in the box with Stop and Cancel; Stop says "Writing it down." and puts the words in at the cursor, never sent;
// the microphone let go (tracks stopped, audio closed) whenever it ends, a hidden page included; parts of 110 seconds in
// order, the end at 10 minutes; the plain sentences when the microphone is refused or the computer cannot write it down,
// with Try again. Made-up sound and answers only: no microphone, no sound and no network.
const test = require('node:test');
const assert = require('node:assert/strict');
const voice = require('../web/phone-voice.js');
const { fakeWindow, fakeStream, flush } = require('./fixtures/phone/voice-dom');

const TAU = Math.PI * 2;
const tone = (seconds, rate = 48000, amp = 0.3) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => amp * Math.sin(TAU * 220 * i / rate));
const SAY = 'Check the tax table, then send me the total.';

// A page with the home's box and its send button, as TBG marks them, and the module started on it.
function page(t, opts = {}) {
  const w = fakeWindow(opts);
  const form = w.build(['form', { class: 'composer', 'data-act': 'say' },
    ['textarea', { id: 'say-text', 'data-voice': '', value: opts.value || '' }],
    ['button', { type: 'submit', class: 'send', 'data-send': '' }]]);
  w.doc.body.append(form);
  const v = voice.createVoice({ win: w.win, doc: w.doc });
  v.scan();
  t.after(() => v.destroy());
  const box = () => w.doc.querySelector('#say-text');
  const scope = () => box().closest('form');
  const part = cls => scope().querySelector(`.${cls}`);
  const submits = [];
  form.addEventListener('submit', e => submits.push(e));
  // The line under the box: its own element, just after the box's form.
  const note = () => w.doc.querySelector('.voice-note');
  return { ...w, v, box, scope, part, note, submits };
}

// Taps the mic and lets the microphone open with a made-up stream.
async function recording(p) {
  p.part('voice-mic').click();
  const stream = fakeStream();
  p.asks[p.asks.length - 1].resolve(stream);
  await flush();
  return stream;
}

const inputs = box => { let n = 0; box.addEventListener('input', () => { n += 1; }); return () => n; };

// ---------- the button ----------

test('a mic goes before the send button of every data-voice box, now and added later, once, and never on anything else', t => {
  const p = page(t);
  const kids = p.scope().children.map(c => c.className || c.tagName.toLowerCase());
  assert.deepEqual(kids.filter(k => !/voice-(pill|stop)/.test(k)).slice(-2), ['voice-mic', 'send'], 'the mic sits just before send');
  const mic = p.part('voice-mic');
  assert.equal(mic.tagName, 'BUTTON');
  assert.equal(mic.getAttribute('type'), 'button', 'a tap never sends the form');
  assert.equal(mic.getAttribute('aria-label'), 'Speak your message');
  assert.equal(mic.hasAttribute('data-act'), false, 'the page\'s own taps never take it');
  assert.ok(mic.shown && !p.part('voice-pill').shown && !p.part('voice-stop').shown);
  p.v.scan();
  assert.equal(p.doc.querySelectorAll('.voice-mic').length, 1, 'scanning again adds nothing');
  const sheet = p.build(['div', { class: 'tell-bar' }, ['form', { 'data-orb': 'o1' }, ['input', { id: 'tell-text', type: 'text', 'data-voice': '' }], ['button', { 'data-send': '' }]]]);
  const lone = p.build(['div', {}, ['textarea', { id: 'first', 'data-voice': '' }], ['button', { class: 'other' }]]);
  const notBox = p.build(['div', { 'data-voice': '' }]);
  p.doc.body.append(sheet, lone, notBox);
  p.v.scan();
  assert.equal(p.doc.querySelectorAll('.voice-mic').length, 3);
  const order = sheet.querySelector('form').children.filter(c => !/voice-(pill|stop)/.test(c.className)).map(c => c.className || c.tagName.toLowerCase());
  assert.deepEqual(order, ['input', 'voice-mic', 'button'], 'before its send');
  const box = lone.querySelector('#first');
  assert.equal(lone.children[lone.children.indexOf(box) + 1].className, 'voice-mic', 'with no send button, just after the box');
  assert.equal(notBox.querySelector('.voice-mic'), null);
});

test('a page that cannot record gets no mic at all, so no button does nothing', t => {
  const w = fakeWindow();
  w.win.navigator = { mediaDevices: undefined };
  w.doc.body.append(w.build(['form', {}, ['textarea', { 'data-voice': '' }], ['button', { 'data-send': '' }]]));
  const v = voice.createVoice({ win: w.win, doc: w.doc });
  v.scan();
  t.after(() => v.destroy());
  assert.equal(w.doc.querySelector('.voice-mic'), null);
  const insecure = fakeWindow();
  insecure.win.isSecureContext = false;
  insecure.doc.body.append(insecure.build(['form', {}, ['textarea', { 'data-voice': '' }]]));
  const v2 = voice.createVoice({ win: insecure.win, doc: insecure.doc });
  v2.scan();
  t.after(() => v2.destroy());
  assert.equal(insecure.doc.querySelector('.voice-mic'), null, 'getUserMedia needs HTTPS, as tailscale serve gives');
});

// ---------- recording ----------

test('a tap starts the audio and asks for the microphone in the tap itself, then shows the level and timer with Stop and Cancel', async t => {
  const p = page(t);
  p.part('voice-mic').click();
  assert.deepEqual(p.log, ['context', 'resume', 'addModule /web/phone-voice.js', 'getUserMedia'], 'the AudioContext is made and resumed in the tap, its worklet loaded, then the microphone asked for');
  const asked = p.asks[0].constraints.audio;
  assert.equal(asked.channelCount, 1);
  assert.ok(p.part('voice-pill').shown && !p.box().shown && p.part('voice-stop').disabled, 'waiting for the microphone, Stop waits too');
  const stream = fakeStream();
  p.asks[0].resolve(stream);
  await flush();
  const ctx = p.audio.made[0];
  const node = ctx.nodes.find(n => n.kind === 'worklet');
  assert.ok(ctx.nodes.find(n => n.kind === 'source').stream === stream);
  assert.equal(node.name, 'covort-voice', 'the sound is taken on the audio thread, so a busy page drops none of it');
  assert.deepEqual([node.opts.channelCount, node.opts.channelCountMode], [1, 'explicit'], 'one channel, the phone\'s own mix');
  assert.ok(node.to[0] === ctx.destination, 'it runs, its output silent');
  assert.equal(ctx.nodes.some(n => n.kind === 'processor'), false);
  assert.ok(p.part('voice-stop').disabled && p.part('voice-time').textContent === '0:00', 'no sound has come yet: it is not recording yet');
  p.advance(1500);
  assert.equal(p.part('voice-time').textContent, '0:00', 'the timer waits for the sound');
  p.audio.feed(tone(0.05, 48000, 0.002));
  assert.ok(p.part('voice-stop').shown && !p.part('voice-stop').disabled && !p.scope().querySelector('[data-send]').shown, 'Stop takes the send button\'s place');
  assert.ok(p.part('voice-cancel').shown && !p.part('voice-mic').shown);
  assert.equal(p.part('voice-stop').getAttribute('aria-label'), 'Stop and write it down');
  assert.equal(p.part('voice-cancel').getAttribute('aria-label'), 'Cancel the recording');
  assert.equal(p.part('voice-time').textContent, '0:00');
  assert.equal(p.part('voice-status').textContent, 'Recording.');
  p.advance(7400);
  assert.equal(p.part('voice-time').textContent, '0:07');
  const bars = () => p.scope().querySelectorAll('.voice-bar').map(b => Number((/scaleY\(([\d.]+)\)/.exec(b.style.transform) || [0, 0])[1]));
  p.audio.feed(tone(0.5, 48000, 0.002));
  p.advance(500);
  const quiet = Math.max(...bars());
  p.audio.feed(tone(0.5, 48000, 0.3));
  p.advance(500);
  const loud = Math.max(...bars());
  assert.ok(loud > quiet + 0.4, `a voice moves the level: ${quiet} then ${loud}`);
  assert.ok(bars().length >= 20);
});

test('Stop writes it down: "Writing it down.", the tracks stopped and the audio closed, then the words go in at the cursor, not sent', async t => {
  const p = page(t, { value: 'Then ' });
  p.box().setSelectionRange(5, 5);
  const count = inputs(p.box());
  const stream = await recording(p);
  p.audio.feed(tone(1));
  p.part('voice-stop').click();
  assert.equal(stream.tracks[0].stopped, true, 'the phone\'s microphone light goes off at once');
  assert.deepEqual(p.audio.made[0].nodes.find(n => n.kind === 'worklet').port.posted, ['stop'], 'the worklet hands over what it holds');
  await flush();
  assert.equal(p.audio.made[0].state, 'closed');
  assert.ok(p.audio.made[0].nodes.every(n => !n.connected), 'every node let go');
  assert.equal(p.part('voice-writing').textContent, 'Writing it down.');
  assert.ok(p.part('voice-writing').shown && !p.part('voice-stop').shown && !p.part('voice-meter').shown);
  assert.ok(p.scope().querySelector('[data-send]').classList.contains('voice-hold'), 'send waits for the words');
  assert.equal(p.part('voice-status').textContent, 'Writing it down.');
  await flush();
  assert.equal(p.fetches.length, 1, 'the part goes as soon as it is whole');
  const f = p.fetches[0];
  assert.equal(f.url, '/api/phone/voice');
  assert.equal(f.init.method, 'POST');
  assert.equal(f.init.headers['content-type'], 'audio/wav');
  assert.equal(f.init.credentials, 'same-origin');
  const body = f.init.body;
  assert.ok(body instanceof Uint8Array);
  const samples = (body.length - 44) / 2;
  assert.ok(Math.abs(samples - 16000) <= 1, `one second at 16 kHz: ${samples} samples`);
  assert.deepEqual([...body.subarray(0, 44)], [...voice.wavHeader(samples * 2)]);
  p.answer(0, 200, { text: SAY });
  await flush();
  assert.equal(p.box().value, `Then ${SAY}`);
  assert.deepEqual([p.box().selectionStart, p.box().selectionEnd], [5 + SAY.length, 5 + SAY.length]);
  assert.equal(count(), 1, 'the box hears it as typing, so it grows');
  assert.equal(p.submits.length, 0, 'never sent');
  assert.ok(p.box().shown && p.part('voice-mic').shown && !p.part('voice-pill').shown && p.scope().querySelector('[data-send]').shown);
  assert.equal(p.v.busy(), false);
  assert.equal(p.note().hidden, true, 'nothing to say');
});

test('Cancel throws the recording away: nothing is posted or put in, and the microphone is let go; before it opened too', async t => {
  const p = page(t, { value: 'Keep this.' });
  const stream = await recording(p);
  p.audio.feed(tone(2));
  p.part('voice-cancel').click();
  assert.equal(stream.tracks[0].stopped, true);
  assert.equal(p.audio.made[0].state, 'closed');
  await flush();
  assert.deepEqual([p.fetches.length, p.box().value], [0, 'Keep this.']);
  assert.ok(p.box().shown && p.part('voice-mic').shown && !p.part('voice-pill').shown);
  p.part('voice-mic').click();
  p.part('voice-cancel').click();
  const late = fakeStream();
  p.asks[1].resolve(late);
  await flush();
  assert.equal(late.tracks[0].stopped, true, 'a microphone that opens after Cancel is let go at once');
  assert.equal(p.audio.made[1].state, 'closed');
  assert.equal(p.v.busy(), false);
});

test('Cancel while it is being written down drops the words that come back', async t => {
  const p = page(t);
  await recording(p);
  p.audio.feed(tone(1));
  p.part('voice-stop').click();
  p.part('voice-cancel').click();
  await flush();
  assert.equal(p.box().value, '');
  assert.ok(p.part('voice-mic').shown && !p.part('voice-pill').shown);
});

test('a refused microphone says how to allow it under the box, and the box comes back as it was', async t => {
  const p = page(t, { value: 'Draft' });
  p.part('voice-mic').click();
  p.asks[0].reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
  await flush();
  const note = p.note();
  assert.equal(p.scope().parentNode.children[p.scope().parentNode.children.indexOf(p.scope()) + 1], note, 'just under the box');
  assert.equal(note.querySelector('.voice-note-text').textContent, 'Covort needs the microphone. Allow it in Settings for this app, then try again.');
  assert.ok(note.shown && note.getAttribute('role') === 'alert');
  assert.ok(!note.querySelector('.voice-retry').shown, 'nothing to try again with');
  assert.equal(p.audio.made[0].state, 'closed');
  assert.ok(p.box().shown && p.box().value === 'Draft' && p.part('voice-mic').shown);
  p.part('voice-mic').click();
  assert.ok(!note.shown, 'the next tap clears it');
});

test('a hidden page stops the recording cleanly: the microphone is let go and what it heard is written down', async t => {
  const p = page(t);
  const stream = await recording(p);
  p.audio.feed(tone(1.5));
  p.doc.hidden = true;
  p.doc.fire('visibilitychange');
  assert.equal(stream.tracks[0].stopped, true);
  await flush();
  assert.equal(p.audio.made[0].state, 'closed');
  assert.equal(p.fetches.length, 1);
  p.doc.hidden = false;
  p.answer(0, 200, { text: SAY });
  await flush();
  assert.equal(p.box().value, SAY);
  const q = page(t);
  q.part('voice-mic').click();
  q.win.fire('pagehide');
  assert.equal(q.audio.made[0].state, 'closed', 'hidden before the microphone opened: nothing to write down');
  q.asks[0].resolve(fakeStream());
  await flush();
  assert.equal(q.fetches.length, 0);
});

test('without AudioWorklet (an older iPhone) a script processor takes the sound, and Stop writes it down the same', async t => {
  const p = page(t, { worklet: false });
  const stream = await recording(p);
  assert.deepEqual(p.log.slice(0, 3), ['context', 'resume', 'getUserMedia']);
  const proc = p.audio.made[0].nodes.find(n => n.kind === 'processor');
  assert.ok(proc && proc.size === 4096 && proc.to[0] === p.audio.made[0].destination);
  p.audio.feed(tone(1));
  p.part('voice-stop').click();
  assert.equal(stream.tracks[0].stopped, true);
  assert.equal(p.audio.made[0].state, 'closed', 'nothing to hand over, so it ends at once');
  await flush();
  assert.ok(Math.abs((p.fetches[0].init.body.length - 44) / 2 - 16000) <= 1);
  p.answer(0, 200, { text: SAY });
  await flush();
  assert.equal(p.box().value, SAY);
});

test('a worklet that never answers (a page put away mid-stop) is let go after a moment, and what came is written down', async t => {
  const p = page(t, { stall: true });
  await recording(p);
  p.audio.feed(tone(1));
  p.part('voice-stop').click();
  await flush();
  assert.equal(p.fetches.length, 0, 'it waits for the worklet first');
  p.advance(700);
  await flush();
  assert.equal(p.audio.made[0].state, 'closed');
  assert.equal(p.fetches.length, 1);
});

test('the worklet, loaded as the same file, hands its sound over in pieces of 2048, and all it holds when told to stop', () => {
  const made = [];
  class Base { constructor() { this.port = { posted: [], onmessage: null, postMessage(m) { this.posted.push(m); } }; } }
  voice.registerWorklet((name, Processor) => made.push([name, Processor]), Base);
  assert.equal(made[0][0], 'covort-voice');
  const w = new made[0][1]();
  const quantum = n => [[Float32Array.from({ length: 128 }, (_, i) => n * 128 + i)]];
  for (let n = 0; n < 20; n++) assert.equal(w.process(quantum(n)), true);
  assert.deepEqual(w.port.posted.map(p => p.length), [2048], 'one piece of 2048 so far, 512 held');
  assert.equal(w.port.posted[0][2047], 2047);
  assert.equal(w.process([[]]), true, 'no input yet is fine');
  w.port.onmessage({ data: 'stop' });
  assert.deepEqual(w.port.posted.slice(1).map(p => (typeof p === 'string' ? p : p.length)), [512, 'done']);
  assert.equal(w.port.posted[1][0], 2048);
  assert.equal(w.process(quantum(21)), false, 'stopped: it lets itself go');
});

test('a microphone that opens but gives no sound in 4 seconds says it could not start, and is let go', async t => {
  const p = page(t);
  const stream = await recording(p);
  p.advance(3900);
  assert.equal(p.part('voice-pill').getAttribute('data-phase'), 'starting');
  p.advance(200);
  assert.equal(stream.tracks[0].stopped, true);
  assert.equal(p.audio.made[0].state, 'closed');
  assert.equal(p.note().querySelector('.voice-note-text').textContent, 'Covort could not start the microphone on this device, so type your message.');
  assert.ok(p.part('voice-mic').shown);
});

test('a microphone that ends by itself (a call came in) stops the recording as Stop does', async t => {
  const p = page(t);
  const stream = await recording(p);
  p.audio.feed(tone(1));
  stream.tracks[0].end();
  await flush();
  assert.equal(p.fetches.length, 1);
  assert.equal(p.audio.made[0].state, 'closed');
});

// ---------- parts and the limit ----------

test('a long recording goes in parts of 110 seconds, one after another, and stops by itself at 10 minutes', async t => {
  const p = page(t, { rate: 16000 });
  const stream = await recording(p);
  const minute = new Float32Array(60 * 16000).fill(0.01);
  for (let m = 0; m < 10; m++) { p.audio.feed(minute, 160000); p.advance(10); }
  assert.equal(stream.tracks[0].stopped, true, 'it stopped by itself at 10 minutes');
  await flush();
  assert.equal(p.fetches.length, 1, 'one part at a time');
  const sizes = [];
  for (let i = 0; i < 6; i++) {
    await flush();
    assert.equal(p.fetches.length, i + 1, `part ${i + 1} goes once part ${i} came back`);
    sizes.push((p.fetches[i].init.body.length - 44) / 2 / 16000);
    p.answer(i, 200, { text: `Part ${i + 1}.` });
  }
  await flush();
  assert.deepEqual(sizes, [110, 110, 110, 110, 110, 50]);
  assert.equal(p.box().value, 'Part 1. Part 2. Part 3. Part 4. Part 5. Part 6.');
  assert.equal(p.note().querySelector('.voice-note-text').textContent, 'A recording stops at 10 minutes, so this one stopped there.');
});

// ---------- when it cannot be written down ----------

test('a part the computer could not write down says why, keeps the recording, and Try again sends what was left', async t => {
  const p = page(t, { rate: 16000 });
  await recording(p);
  p.audio.feed(new Float32Array(130 * 16000).fill(0.01), 160000);
  p.part('voice-stop').click();
  await flush();
  p.answer(0, 200, { text: 'First part.' });
  await flush();
  p.answer(1, 503, { error: 'Covort could not write this down because the speech model on the computer is not running.' });
  await flush();
  const note = p.note();
  assert.equal(note.querySelector('.voice-note-text').textContent, 'Covort could not write this down because the speech model on the computer is not running.');
  assert.ok(note.querySelector('.voice-retry').shown);
  assert.equal(p.box().value, '', 'nothing half put in');
  assert.ok(p.part('voice-mic').shown && !p.part('voice-pill').shown);
  note.querySelector('.voice-retry').click();
  assert.equal(p.part('voice-writing').textContent, 'Writing it down.');
  assert.ok(p.part('voice-writing').shown);
  await flush();
  assert.equal(p.fetches.length, 3, 'only the part that failed goes again');
  assert.equal((p.fetches[2].init.body.length - 44) / 2 / 16000, 20);
  p.answer(2, 200, { text: 'Second part.' });
  await flush();
  assert.equal(p.box().value, 'First part. Second part.');
  assert.ok(!note.shown);
});

test('with the computer out of reach it says so, and a refusal that would happen again has no Try again', async t => {
  const p = page(t);
  await recording(p);
  p.audio.feed(tone(1));
  p.part('voice-stop').click();
  await flush();
  p.fetches[0].reject(new TypeError('Failed to fetch'));
  await flush();
  const note = p.note();
  assert.equal(note.querySelector('.voice-note-text').textContent, 'Covort cannot be reached right now, so the recording was not written down.');
  assert.ok(note.querySelector('.voice-retry').shown);
  const q = page(t);
  await recording(q);
  q.audio.feed(tone(1));
  q.part('voice-stop').click();
  await flush();
  q.answer(0, 413, { error: 'A part of a recording is at most 110 seconds, so Covort could not write this one down.' });
  await flush();
  assert.ok(!q.note().querySelector('.voice-retry').shown);
  const r = page(t);
  await recording(r);
  r.audio.feed(tone(1));
  r.part('voice-stop').click();
  await flush();
  r.answer(0, 500, null);
  await flush();
  assert.equal(r.note().querySelector('.voice-note-text').textContent, 'Something went wrong in Covort, so the recording was not written down.');
});

test('a part that has to wait its turn on the computer is sent again by itself after the wait it was told', async t => {
  const p = page(t);
  await recording(p);
  p.audio.feed(tone(1));
  p.part('voice-stop').click();
  await flush();
  p.answer(0, 429, { error: 'Covort is still writing down this device\'s last part, so wait a moment and try again.' }, { 'retry-after': '2' });
  await flush();
  assert.equal(p.fetches.length, 1, 'it waits first');
  assert.equal(p.part('voice-writing').textContent, 'Writing it down.');
  p.advance(2000);
  await flush();
  assert.equal(p.fetches.length, 2, 'then the same part goes again');
  assert.deepEqual(p.fetches[1].init.body, p.fetches[0].init.body);
  p.answer(1, 200, { text: SAY });
  await flush();
  assert.equal(p.box().value, SAY);
  assert.equal(p.note().hidden, true);
});

test('no words heard says so and changes nothing; a tap of Stop at once posts nothing', async t => {
  const p = page(t, { value: 'Draft' });
  await recording(p);
  p.audio.feed(tone(1));
  p.part('voice-stop').click();
  await flush();
  p.answer(0, 200, { text: '' });
  await flush();
  assert.equal(p.box().value, 'Draft');
  assert.equal(p.note().querySelector('.voice-note-text').textContent, 'Covort did not hear any words, so nothing was added.');
  const q = page(t);
  await recording(q);
  q.audio.feed(tone(0.1));
  q.part('voice-stop').click();
  await flush();
  assert.equal(q.fetches.length, 0);
  assert.equal(q.note().querySelector('.voice-note-text').textContent, 'Covort did not hear any words, so nothing was added.');
});

// ---------- the page around it ----------

test('a box written again while it records keeps the recording, and the words go into the box on the page now', async t => {
  const p = page(t);
  await recording(p);
  p.audio.feed(tone(1));
  const old = p.scope();
  const fresh = p.build(['form', { class: 'composer' }, ['textarea', { id: 'say-text', 'data-voice': '', value: 'Again ' }], ['button', { 'data-send': '' }]]);
  old.replaceWith(fresh);
  p.v.scan();
  assert.ok(fresh.querySelector('.voice-pill').shown && !fresh.querySelector('textarea').shown, 'the new box shows the recording');
  fresh.querySelector('textarea').setSelectionRange(6, 6);
  p.advance(2000);
  assert.equal(fresh.querySelector('.voice-time').textContent, '0:02');
  fresh.querySelector('.voice-stop').click();
  await flush();
  p.answer(0, 200, { text: SAY });
  await flush();
  assert.equal(fresh.querySelector('textarea').value, `Again ${SAY}`);
});

test('a box that goes away while it records stops it, and the words wait for that box to come back', async t => {
  const p = page(t);
  const stream = await recording(p);
  p.audio.feed(tone(1));
  const form = p.scope();
  form.remove();
  p.v.scan();
  assert.equal(stream.tracks[0].stopped, true, 'no microphone stays on with nothing on screen');
  await flush();
  p.answer(0, 200, { text: SAY });
  await flush();
  p.doc.body.append(form);
  p.v.scan();
  assert.equal(form.querySelector('textarea').value, SAY);
});

test('while one box records, every other mic waits; a disabled box\'s mic is disabled too', async t => {
  const p = page(t);
  const other = p.build(['form', { 'data-orb': 'o1' }, ['textarea', { id: 'tell-text', 'data-voice': '' }], ['button', { 'data-send': '' }]]);
  const off = p.build(['form', {}, ['textarea', { id: 'off', 'data-voice': '', disabled: true }], ['button', { 'data-send': '' }]]);
  p.doc.body.append(other, off);
  p.v.scan();
  assert.equal(off.querySelector('.voice-mic').disabled, true);
  assert.equal(other.querySelector('.voice-mic').disabled, false);
  await recording(p);
  assert.equal(other.querySelector('.voice-mic').disabled, true);
  other.querySelector('.voice-mic').click();
  assert.equal(p.asks.length, 1, 'one recording at a time');
  p.part('voice-cancel').click();
  assert.equal(other.querySelector('.voice-mic').disabled, false);
});

test('under reduced motion the level holds still between slow steps', async t => {
  const p = page(t, { reduced: true });
  await recording(p);
  const heights = () => p.scope().querySelectorAll('.voice-bar').map(b => b.style.transform);
  p.audio.feed(tone(0.3, 48000, 0.3));
  p.advance(400);
  const first = heights();
  assert.equal(new Set(first).size, 1, 'one level across, not a moving line');
  p.audio.feed(tone(0.1, 48000, 0.001));
  p.advance(100);
  assert.deepEqual(heights(), first, 'not every frame');
});
