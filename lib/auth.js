// The checks every request to a loopback listener passes: this computer's own Host, no other site's Origin, the token
// compared in constant time, a body that is JSON and not too large, and a cap on how often a door can be knocked on.
'use strict';
const crypto = require('crypto');

const DEFAULT_MAX_BODY = 2 * 1024 * 1024;
const DRAIN_TIMES = 8;                         // a body past its cap is read and thrown away up to this many caps, then cut
const DEFAULT_RATE = Object.freeze({ max: 60, windowMs: 1000, maxKeys: 1000 });

const digest = s => crypto.createHash('sha256').update(s, 'utf8').digest();

/**
 * Whether two tokens are the same, in time that does not depend on where they differ or how long they are.
 * @param {*} a
 * @param {*} b
 * @returns {boolean} false unless both are non-empty strings and equal
 */
function sameToken(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  return crypto.timingSafeEqual(digest(a), digest(b)) && a.length === b.length;
}

/**
 * Whether a Host header is one of the allowed hosts, such as 127.0.0.1:<port> and localhost:<port>.
 * @param {*} host
 * @param {string[]} allowed
 * @returns {boolean}
 */
function hostAllowed(host, allowed) {
  if (typeof host !== 'string' || !host || !Array.isArray(allowed)) return false;
  return allowed.some(h => typeof h === 'string' && h.toLowerCase() === host.toLowerCase());
}

/**
 * Whether an Origin header may call: none at all (the app's own pages loading and plain clients), or exactly one of
 * the allowed origins. Every other site, and the opaque origin null, is refused.
 * @param {*} origin
 * @param {string[]} allowed
 * @returns {boolean}
 */
function originAllowed(origin, allowed) {
  if (origin === undefined || origin === '') return true;
  if (typeof origin !== 'string' || !Array.isArray(allowed)) return false;
  return allowed.some(o => typeof o === 'string' && o.toLowerCase() === origin.toLowerCase());
}

/**
 * An Error with the HTTP status a request gets for it. expose marks it as a request check's own refusal, whose status
 * and words the caller may see; the server answers every other error with 500, whatever status it carries.
 * @param {number} status 400 to 499
 * @param {string} message a plain sentence
 * @returns {Error & {status: number, expose: true}}
 */
function httpError(status, message) {
  return Object.assign(new Error(message), { status, expose: true });
}

/**
 * Reads a request's JSON body. It always settles: a body past maxBytes rejects with status 413 at once (what is left is
 * read and dropped, so the answer reaches the caller), text that is not JSON rejects with 400, and a request that
 * ends early rejects with 400. An empty body is {}.
 * @param {import('http').IncomingMessage} req
 * @param {number} [maxBytes]
 * @returns {Promise<*>}
 */
function readBody(req, maxBytes = DEFAULT_MAX_BODY) {
  return new Promise((resolve, reject) => {
    const tooBig = () => httpError(413, `The request is larger than ${Math.ceil(maxBytes / 1024)} KB.`);
    let chunks = [], size = 0, settled = false, over = false;
    const settle = (fn, value) => { if (!settled) { settled = true; fn(value); } };
    const overflow = () => { over = true; chunks = []; settle(reject, tooBig()); };
    const declared = Number(req.headers && req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxBytes) overflow();
    req.on('data', chunk => {
      size += chunk.length;
      if (over) { if (size > maxBytes * DRAIN_TIMES) req.destroy(); return; }
      if (size > maxBytes) { overflow(); return; }
      chunks = [...chunks, chunk];
    });
    req.on('end', () => {
      if (over) return;
      const text = Buffer.concat(chunks).toString('utf8').replace(/^﻿/, '');
      if (!text.trim()) { settle(resolve, {}); return; }
      try { settle(resolve, JSON.parse(text)); } catch { settle(reject, httpError(400, 'The request was not valid JSON.')); }
    });
    const early = () => settle(reject, httpError(400, 'The request ended before its body arrived.'));
    req.on('aborted', early);
    req.on('error', early);
    req.on('close', () => { if (!req.complete) early(); });
  });
}

/**
 * A cap on how often each key may be used: at most max times in each window of windowMs, or, with a weight on each
 * use, at most max of what they weigh (a budget of bytes).
 * @param {{max?: number, windowMs?: number, maxKeys?: number, now?: () => number}} [opts]
 * @returns {{take: (key?: string, weight?: number) => boolean, reset: () => void}} take gives false when the key would go
 *   over its cap, and then counts nothing
 */
function rateLimiter(opts = {}) {
  const max = Number.isSafeInteger(opts.max) && opts.max > 0 ? opts.max : DEFAULT_RATE.max;
  const windowMs = Number.isFinite(opts.windowMs) && opts.windowMs > 0 ? opts.windowMs : DEFAULT_RATE.windowMs;
  const maxKeys = Number.isSafeInteger(opts.maxKeys) && opts.maxKeys > 0 ? opts.maxKeys : DEFAULT_RATE.maxKeys;
  const now = typeof opts.now === 'function' ? opts.now : Date.now;
  let seen = new Map();
  return {
    // weight: what this use counts for (bytes, for a budget of bytes); anything but a whole number above 0 counts as one
    take(key = '', weight = 1) {
      const t = now(), k = String(key), n = Number.isSafeInteger(weight) && weight > 0 ? weight : 1;
      const was = seen.get(k);
      const current = was && t - was.start < windowMs ? was : { start: t, count: 0 };
      if (current.count + n > max) return false;
      const next = new Map(seen.size >= maxKeys && !seen.has(k) ? [] : seen);
      next.set(k, { start: current.start, count: current.count + n });
      seen = next;
      return true;
    },
    reset() { seen = new Map(); },
  };
}

module.exports = { sameToken, hostAllowed, originAllowed, readBody, rateLimiter, httpError, DEFAULT_MAX_BODY };
