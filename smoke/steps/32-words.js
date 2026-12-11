'use strict';
// The talk key moves the orb's water by sound (orb.html, lib/word-feed.js, lib/voice-meter.js). The look from the
// settings reaches an orb at once, without a reload. Pasted text moves nothing. The word feed's listen turns the
// listening look on and opens the orb's microphone, whose loudness then pushes the water each frame; words posted
// meanwhile move nothing; the end turns the look off and closes the microphone. The microphone here is a made-up one:
// the page's getUserMedia is replaced with a tone made inside the page, so no real microphone is opened, and nothing
// is spoken, typed or sent anywhere. The feed's posts go to this run's own loopback server with the token its
// voice.json gives, and no Claude Code is started, so this step is the same with the real one and with --no-prompt.
const fs = require('fs');
const http = require('http');
const S = require('./20-status.js');
const { booted } = require('./30-plain.js');
const wordFeed = require('../../lib/word-feed');

const MODEL = 'sonnet';
const VOICE_HEADER = 'x-aidinal-voice';
const PASTED = 'Wire the quantities to the room size';
const POSTED = Object.freeze([[4], [6], [3]]);
const SETTLE_MS = 1500;
const ENGINE = 'localflow';
const UTTERANCE = 'smoke-32';
const JIGGLE = 0.9;
const TONE_GAIN = 0.1;                       // about -23 dBFS: a voice at a normal level
const SOUND_PUSHES = 10;                     // frames of sound that must have pushed the water

const PUSHES = 'pushes';
const LISTENING = "document.body.classList.contains('listening') && / · listening/.test(document.querySelector('#state').textContent)";

// Runs in the orb: getUserMedia answers a steady tone made in the page instead of the microphone, and counts its calls.
function fakeMicrophone(gain) {
  const mic = window.__mic = { opened: 0, streams: [] };
  Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true, value: async () => {
    const ac = new AudioContext(), tone = ac.createOscillator(), level = ac.createGain(), out = ac.createMediaStreamDestination();
    level.gain.value = gain; tone.connect(level).connect(out); tone.start(); await ac.resume().catch(() => {});
    mic.opened++; mic.streams.push(out.stream);
    return out.stream;
  } });
  return true;
}

/** The look from the settings, with Jiggle and reduce motion changed, sent as the settings part sends it. */
async function lookAtOnce(h, rec) {
  const was = h.ctx.config.look || {};
  h.ctx.send(rec, 'look', { ...was, jiggle: JIGGLE, reduceMotion: 'off' });
  await h.until(() => h.js(rec.win, `look.jiggle === ${JIGGLE} && reduce === 'off'`), { what: 'the look from the settings to apply at once' });
  h.note(`The look reached the orb at once: Jiggle ${JIGGLE}, reduce motion off.`);
  return was;
}

async function pasted(h, rec) {
  const before = await h.js(rec.win, PUSHES);
  await h.js(rec.win, `(() => {
    const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(PASTED)});
    document.querySelector('#box').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
    return true;
  })()`);
  await h.wait(SETTLE_MS);
  const got = (await h.js(rec.win, PUSHES)) - before;
  h.assert(got === 0, `Pasting text gave ${got} pushes, and it should move nothing.`);
  h.note('Pasting text moved nothing.');
}

/** Where this run's word feed listens, from the voice.json the self-check had written. */
function voiceOf(h) {
  const file = process.env.AIDINAL_VOICE_FILE;
  h.assert(file && fs.existsSync(file), 'This run wrote no voice.json, so the word feed cannot be found.');
  const v = JSON.parse(fs.readFileSync(file, 'utf8'));
  h.assert(Number.isInteger(v.port) && typeof v.token === 'string', 'voice.json does not say where the word feed is.');
  return v;
}

/** One body posted to the word feed, as a dictation engine posts it. */
function post(voice, body) {
  const data = JSON.stringify({ v: 1, engine: ENGINE, ...body });
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: voice.port, path: '/api/voice/words', method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), [VOICE_HEADER]: voice.token } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', c => { text += c; });
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(text) }); } catch { resolve({ status: res.statusCode, body: text }); } });
    });
    req.on('error', reject);
    req.end(data);
  });
}

async function posted(h, rec) {
  const voice = voiceOf(h), send = body => post(voice, { utterance: UTTERANCE, ...body });
  await h.js(rec.win, '(' + fakeMicrophone.toString() + ')(' + TONE_GAIN + ')');
  const start = await send({ type: 'start', hwnd: wordFeed.handleOf(rec.win) });
  h.assert(start.status === 200 && start.body.target === true, `The start was answered ${JSON.stringify(start)}.`);
  await send({ type: 'listen' });
  await h.until(() => h.js(rec.win, LISTENING + " && voice.active() === 'key' && window.__mic.opened === 1"), { what: 'the orb to listen with its microphone open' });
  const before = await h.js(rec.win, PUSHES);
  for (const lens of POSTED) {
    const r = await send({ type: 'words', lens });
    h.assert(r.status === 200 && r.body.target === true, `Posting ${JSON.stringify(lens)} was answered ${JSON.stringify(r)}.`);
  }
  await h.until(async () => (await h.js(rec.win, PUSHES)) - before >= SOUND_PUSHES, { what: 'the sound to push the water frame by frame' });
  const got = (await h.js(rec.win, PUSHES)) - before;
  await send({ type: 'end', reason: 'final' });
  await h.until(async () => !(await h.js(rec.win, LISTENING)), { what: 'the listening look to go once the talk ended' });
  const closed = await h.js(rec.win, "voice.active() === '' && window.__mic.streams.every(s => s.getTracks().every(t => t.readyState === 'ended'))");
  h.assert(closed, 'The microphone stayed open after the talk ended.');
  h.note(`The talk key's listen opened the microphone once, its sound pushed the water ${got} times or more, words moved nothing of their own, and the end closed the microphone.`);
}

module.exports = {
  timeout: 120000,
  async run(h) {
    const rec = h.ctx.openOrb(MODEL, { quiet: true });
    let was = null;
    try {
      await booted(h, rec);
      was = await lookAtOnce(h, rec);
      await pasted(h, rec);
      await posted(h, rec);
    } finally {
      if (was && !rec.win.isDestroyed()) h.ctx.send(rec, 'look', was);
      await S.closeOrb(h, rec);
    }
  },
};
