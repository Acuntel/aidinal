#!/usr/bin/env node
'use strict';
// A scripted dictation engine for tools/feed-check.js: it reads the voice.json it is given and posts one run, the way
// LocalFlow does. node fake-engine.js <voice.json> <good|text|after-end|shape>. Every run holds five words; text,
// after-end and shape each break the format once. It never reads the real voice.json.
const fs = require('fs');
const http = require('http');

const ROUTE = '/api/voice/words';
const VOICE = 'x-aidinal-voice';             // the header that carries the token from voice.json
const base = (type, extra) => ({ v: 1, engine: 'localflow', type, ...extra });
const RUN = [
  base('hello', { talkKey: 'LeftAlt', askKey: 'RightAlt' }),
  base('start', { utterance: 'hold-1', hwnd: 0 }),
  base('listen', { utterance: 'hold-1' }),
  base('words', { utterance: 'hold-1', lens: [3, 4] }),
  base('words', { utterance: 'hold-1', lens: [5, 2, 6] }),
  base('end', { utterance: 'hold-1', reason: 'final' }),
];
const SCRIPTS = {
  good: RUN,
  text: RUN.map((b, i) => (i === 3 ? { ...b, text: 'fix the login page' } : b)),
  'after-end': [...RUN, base('words', { utterance: 'hold-1', lens: [4] })],
  shape: RUN.map((b, i) => (i === 3 ? { ...b, lens: [0, 4] } : b)),
};

function post(voice, payload) {
  const data = JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: voice.port, method: 'POST', path: ROUTE,
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), [VOICE]: voice.token } }, res => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end(data);
  });
}

async function main([file, name]) {
  const script = SCRIPTS[name];
  if (!file || !script) throw new Error('Usage: node fake-engine.js <voice.json> <good|text|after-end|shape>.');
  const voice = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const payload of script) await post(voice, payload);
}

main(process.argv.slice(2)).then(() => { process.exitCode = 0; }, e => { process.stderr.write(`${e.message}\n`); process.exitCode = 1; });
