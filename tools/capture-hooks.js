'use strict';
// The hand-run way to capture real hook inputs, so they can become test fixtures. Add it to a temp settings file as a
// command hook for the events to capture, set AIDINAL_CAPTURE_DIR to a temp folder, and use Claude Code as usual.
// Each input is scrubbed by tools/scrub-fixture.js and saved as <dir>/<event>-<time>-<random>.json, and only when the
// scrubbed text holds nothing it must not. It never blocks a call: it exits 0, except for a wrong command line.
// Usage: node tools/capture-hooks.js <event> < stdin
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { scrub, findProblems } = require('./scrub-fixture.js');

const USAGE = 'Usage: node tools/capture-hooks.js <event> < stdin';
const EVENT = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const NAME_BYTES = 3;
const STDIN_MAX_BYTES = 64 * 1024 * 1024;

function readAll(stream) {
  return new Promise(resolve => {
    if (!stream || typeof stream.on !== 'function') return resolve('');
    const chunks = [];
    let size = 0;
    stream.on('data', d => {
      size += d.length;
      if (size <= STDIN_MAX_BYTES) chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(String(d)));
    });
    stream.on('end', () => resolve(size <= STDIN_MAX_BYTES ? Buffer.concat(chunks).toString('utf8') : null));
    stream.on('error', () => resolve(null));
    return undefined;
  });
}

const envValue = (env, name) => {
  const key = Object.keys(env || {}).find(k => k.toUpperCase() === name);
  return key === undefined ? '' : String(env[key] || '');
};

function save(dir, event, raw) {
  let parsed;
  try {
    parsed = JSON.parse(String(raw).replace(/^﻿/, ''));
  } catch {
    return 'The hook input was not JSON, so nothing was saved.';
  }
  const body = JSON.stringify(scrub(parsed), null, 2) + '\n';
  const problems = findProblems(body);
  if (problems.length) return `The scrubbed input still holds ${problems.join(', ')}, so nothing was saved.`;
  fs.mkdirSync(dir, { recursive: true });
  const name = `${event}-${Date.now()}-${crypto.randomBytes(NAME_BYTES).toString('hex')}.json`;
  fs.writeFileSync(path.join(dir, name), body, { flag: 'wx' });
  return '';
}

/**
 * The command line: node tools/capture-hooks.js <event> < stdin. Saves the scrubbed input under AIDINAL_CAPTURE_DIR.
 * @param {string[]} argv the event name, alone
 * @param {{env: object, stdin: import('stream').Readable, stderr: {write: Function}}} io
 * @returns {Promise<number>} 0, or 1 for a wrong command line
 */
async function main(argv, io) {
  if (!Array.isArray(argv) || argv.length !== 1 || !EVENT.test(String(argv[0]))) {
    io.stderr.write(`${USAGE}\nIt saves the hook input on stdin, scrubbed, in the folder AIDINAL_CAPTURE_DIR names.\n`);
    return 1;
  }
  const raw = await readAll(io.stdin);
  const dir = envValue(io.env, 'AIDINAL_CAPTURE_DIR');
  if (!dir || !path.isAbsolute(dir)) return 0;
  try {
    const problem = raw === null ? 'The hook input was too large, so nothing was saved.' : save(dir, argv[0], raw);
    if (problem) io.stderr.write(problem + '\n');
  } catch (e) {
    io.stderr.write(`The hook input could not be saved: ${e.message}\n`);
  }
  return 0;
}

module.exports = { main };

if (require.main === module) {
  main(process.argv.slice(2), { env: process.env, stdin: process.stdin, stderr: process.stderr }).then(code => { process.exitCode = code; });
}
