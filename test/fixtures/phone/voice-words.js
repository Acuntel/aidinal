'use strict';
// A made-up transcribe command for test/phone-voice-route.test.js: given a WAV's path, as lib/transcribe.js run passes
// it, it prints {"text": ...} saying how long the sound was and at what rate, read from the WAV's own header. It never
// keeps, sends or says the sound anywhere else.
const fs = require('fs');

const file = process.argv[2] || '';
const wav = fs.readFileSync(file);
const rate = wav.readUInt32LE(24);
const seconds = wav.readUInt32LE(40) / 2 / rate;
process.stdout.write(`${JSON.stringify({ text: `I heard ${seconds} seconds of sound at ${rate} Hz.` })}\n`);
