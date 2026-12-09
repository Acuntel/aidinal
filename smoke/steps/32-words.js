'use strict';
// Words move the orb's water (orb.html, lib/word-feed.js, lib/word-schedule.js). The look from the settings reaches an
// orb at once, without a reload. Text pasted into an orb while no word feed runs pushes the skin once per word; three
// word lengths posted to the word feed, as a dictation engine posts them, push it three times; and the orb looks like
// it is listening from the feed's listen until its end. Nothing is spoken, typed or sent anywhere: the lengths go to
// this run's own loopback server with the token its voice.json gives, and no Claude Code is started, so this step is
// the same with the real one and with --no-prompt.
const fs = require('fs');
const http = require('http');
const S = require('./20-status.js');
const { booted } = require('./30-plain.js');
const wordFeed = require('../../lib/word-feed');

const MODEL = 'sonnet';
const VOICE_HEADER = 'x-aidinal-voice';
const PASTED = 'Wire the quantities to the room size';
const POSTED = Object.freeze([[4], [6], [3]]);
const SETTLE_MS = 1500;                      // longer than the widest gap between two pushes, 500 ms, and the 600 ms flush
const ENGINE = 'localflow';
const UTTERANCE = 'smoke-32';
const JIGGLE = 0.9;

const PUSHES = 'pushes';
const LISTENING = "document.body.classList.contains('listening') && / · listening/.test(document.querySelector('#state').textContent)";
const wordCount = text => text.split(/\s+/).filter(Boolean).length;

/** The look from the settings, with Jiggle and reduce motion changed, sent as the settings part sends it. */
async function lookAtOnce(h, rec) {
  const was = h.ctx.config.look || {};
  h.ctx.send(rec, 'look', { ...was, jiggle: JIGGLE, reduceMotion: 'off' });
  await h.until(() => h.js(rec.win, `look.jiggle === ${JIGGLE} && reduce === 'off'`), { what: 'the look from the settings to apply at once' });
  h.note(`The look reached the orb at once: Jiggle ${JIGGLE}, reduce motion off.`);
  return was;
}

/** Waits for the pushes to reach the number, then a while longer, and gives how many came. */
async function pushesAfter(h, rec, before, want, what) {
  await h.until(async () => (await h.js(rec.win, PUSHES)) - before >= want, { what });
  await h.wait(SETTLE_MS);
  return (await h.js(rec.win, PUSHES)) - before;
}

async function pasted(h, rec) {
  const before = await h.js(rec.win, PUSHES);
  await h.js(rec.win, `(() => {
    const d = new DataTransfer(); d.setData('text/plain', ${JSON.stringify(PASTED)});
    document.querySelector('#box').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
    return true;
  })()`);
  const want = wordCount(PASTED), got = await pushesAfter(h, rec, before, want, 'one push per pasted word');
  h.assert(got === want, `Pasting ${want} words with no feed gave ${got} pushes.`);
  h.note(`Pasting ${want} words with no word feed running gave ${got} pushes.`);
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
  const start = await send({ type: 'start', hwnd: wordFeed.handleOf(rec.win) });
  h.assert(start.status === 200 && start.body.target === true, `The start was answered ${JSON.stringify(start)}.`);
  await send({ type: 'listen' });
  await h.until(() => h.js(rec.win, LISTENING), { what: 'the orb to look like it is listening' });
  const before = await h.js(rec.win, PUSHES);
  for (const lens of POSTED) {
    const r = await send({ type: 'words', lens });
    h.assert(r.status === 200 && r.body.target === true, `Posting ${JSON.stringify(lens)} was answered ${JSON.stringify(r)}.`);
  }
  const got = await pushesAfter(h, rec, before, POSTED.length, 'one push per posted word');
  h.assert(got === POSTED.length, `${POSTED.length} posted word lengths gave ${got} pushes.`);
  await send({ type: 'end', reason: 'final' });
  await h.until(async () => !(await h.js(rec.win, LISTENING)), { what: 'the listening look to go once the words ended' });
  h.note(`${POSTED.length} posted word lengths gave ${got} pushes; the listening look came with the feed's listen and went with its end.`);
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
