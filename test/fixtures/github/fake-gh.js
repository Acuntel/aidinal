'use strict';
// A stand-in for the GitHub CLI, for test/github.test.js and the tests of the parts built on lib/github.js. It answers
// `gh api -i` calls from a table the test gives, in gh's own -i layout (the status line, the headers, a blank line,
// then the body), and records every call. Nothing runs, nothing goes on the network and no real sign-in is read.
// Logins and orgs in the tables are made up (pat-dev, example-org).
const os = require('node:os');
const path = require('node:path');

/** A full path for makeGh's file option: the run is faked, so nothing is ever started from it. */
const GH_FILE = path.join(os.tmpdir(), 'aidinal-fake-gh', process.platform === 'win32' ? 'gh.exe' : 'gh');

const REASONS = Object.freeze({
  200: 'OK', 201: 'Created', 204: 'No Content', 301: 'Moved Permanently', 302: 'Found', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found',
  422: 'Unprocessable Entity', 500: 'Internal Server Error',
});

/**
 * What `gh api -i` prints for one answer: "HTTP/2.0 <status> <reason>", the headers sorted, a blank line and the body.
 * @param {number} status
 * @param {{headers?: object, body?: *}} [o] body: an object or list is sent as JSON, a string as it is
 * @returns {string}
 */
function printed(status, { headers = {}, body = '' } = {}) {
  const head = Object.entries({ 'Content-Type': 'application/json; charset=utf-8', ...headers })
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}: ${v}\r\n`).join('');
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return `HTTP/2.0 ${status} ${REASONS[status] || 'Status'}\n${head}\r\n${status === 204 ? '' : text}`;
}

// The request a gh api call stands for: method, route, fields and the Accept header.
function requestOf(args) {
  const req = { method: 'GET', route: '', fields: {}, typed: {}, accept: '', hostname: '', include: false, args: [...args] };
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === '-i' || a === '--include') req.include = true;
    else if (a === '--hostname') req.hostname = args[++i];
    else if (a === '-X' || a === '--method') req.method = String(args[++i]).toUpperCase();
    else if (a === '-H' || a === '--header') {
      const h = String(args[++i]);
      if (/^accept:/i.test(h)) req.accept = h.replace(/^accept:\s*/i, '');
    } else if (a === '-f' || a === '-F') {
      const kv = String(args[++i]);
      const at = kv.indexOf('=');
      const into = a === '-f' ? req.fields : req.typed;
      into[kv.slice(0, at)] = kv.slice(at + 1);
    } else if (!a.startsWith('-')) req.route = a;
  }
  return req;
}

/**
 * A run function for makeGh({run}). Each call is looked up in table by "METHOD route" (the route as sent, with its
 * query): the value is a reply, a list of replies used in turn (the last one repeats), or a function of the request
 * giving a reply. A reply is {status, headers, body} for an HTTP answer, or {code, stdout, stderr, timedOut} for what
 * gh itself said. A call the table does not know gets 404, as GitHub answers for a repo you cannot see.
 * @param {object|Function} table
 * @param {{calls?: object[]}} [o] calls: where each call is recorded as {file, args, env, cwd, timeout, req}
 * @returns {(file: string, args: string[], opts: object) => Promise<object>}
 */
function fakeGh(table = {}, { calls = [] } = {}) {
  const used = new Map();
  const replyFor = req => {
    if (typeof table === 'function') return table(req);
    const key = `${req.method} ${req.route}`;
    const entry = table[key];
    if (Array.isArray(entry)) {
      const n = used.get(key) || 0;
      used.set(key, n + 1);
      return entry[Math.min(n, entry.length - 1)];
    }
    return typeof entry === 'function' ? entry(req) : entry;
  };
  return async (file, args, opts = {}) => {
    const req = requestOf(args);
    calls.push({ file, args: [...args], env: opts.env, cwd: opts.cwd, timeout: opts.timeout, req });
    const reply = replyFor(req) || { status: 404, body: { message: 'Not Found', documentation_url: 'https://docs.github.com/rest' } };
    if (reply.code !== undefined || reply.timedOut) return { code: -1, stdout: '', stderr: '', timedOut: false, ...reply };
    const status = reply.status || 200;
    const failed = status >= 400;
    const message = reply.body && typeof reply.body === 'object' && !Array.isArray(reply.body) ? reply.body.message : '';
    return {
      code: failed ? 1 : 0,
      stdout: printed(status, reply),
      stderr: failed ? `gh: ${message || REASONS[status] || 'Error'} (HTTP ${status})\n` : '',
      timedOut: false,
    };
  };
}

/** The scopes header of a classic gh sign-in. */
const SCOPES = Object.freeze({ 'X-Oauth-Scopes': 'gist, read:org, repo' });

module.exports = { fakeGh, printed, requestOf, GH_FILE, SCOPES };
