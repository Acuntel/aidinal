'use strict';
// Helpers for the server's tests: a request that always names a Host and gives status, text and parsed JSON, and a
// server started on a fake ctx with its voice.json in a temp folder, no polling, and closed after the test. Nothing
// here ever touches the real voice.json, Ollama or a dictation program.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const server = require('../../../server');
const { fakeCtx } = require('../../../test-support/fake-ctx');

/**
 * One request to 127.0.0.1:port. payload is sent as JSON unless it is a string or a Buffer.
 * @returns {Promise<{status: number, headers: object, text: string, json: *}>}
 */
function request(port, { method = 'GET', route = '/', headers = {}, payload } = {}) {
  const data = payload === undefined ? '' : typeof payload === 'string' || Buffer.isBuffer(payload) ? payload : JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: route,
      headers: { host: `127.0.0.1:${port}`, ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}), ...headers } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', d => { text += d; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    req.end(data);
  });
}

/** A temp folder removed after the test. */
function tempDir(t, prefix = 'aidinal-p10-server-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

/**
 * Starts the server on a fake ctx. ctx gives members to the fake; opts are start's options.
 * @returns {Promise<{s: object, ctx: object, dir: string, voiceFile: string, get: Function, post: Function}>}
 */
async function startServer(t, { ctx: members = {}, opts = {} } = {}) {
  const dir = tempDir(t);
  const voiceFile = path.join(dir, 'voice.json');
  const ctx = fakeCtx(members);
  // No Ollama, no program run, and a made-up machine with no dictation program, unless the test gives its own.
  const offline = () => Promise.reject(new Error('Ollama is not reached in tests.'));
  const noRun = (file, args, o, cb) => { if (typeof cb === 'function') cb(new Error('Nothing is run in tests.')); };
  const noSpawn = () => { throw new Error('Nothing is started in tests.'); };
  const s = await server.start(ctx, { port: 0, voiceFile, poll: false, fetch: offline, execFile: noRun, spawn: noSpawn, env: {}, home: dir, ...opts });
  t.after(() => s.close());
  const auth = { 'x-aidinal': s.token };
  const get = (route, headers = auth) => request(s.port, { route, headers });
  const post = (route, payload, headers = auth) => request(s.port, { method: 'POST', route, payload: payload === undefined ? {} : payload, headers });
  return { s, ctx, dir, voiceFile, get, post };
}

module.exports = { request, tempDir, startServer };
