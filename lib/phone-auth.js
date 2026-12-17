'use strict';
// Pairing a phone with Covort. The computer shows a six-digit code that works once, for 5 minutes; the phone types it
// and gets its own long token in a cookie. Five wrong codes lock pairing for 10 minutes. Only SHA-256 hashes of codes
// and tokens are kept (phone.json: code {hash, until, tries} and devices [{id, name, hash, pairedAt, lastSeen}]), a
// token is checked in constant time, and one phone can be removed without the others. Nothing here touches a file.
const crypto = require('crypto');

const CODE_DIGITS = 6;
const CODE_SPAN = 10 ** CODE_DIGITS;
const CODE_MS = 5 * 60 * 1000;
const MAX_TRIES = 5;
const LOCK_MS = 10 * 60 * 1000;
const TOKEN_BYTES = 32;
const ID_BYTES = 8;
const UINT32 = 2 ** 32;
const NAME_MAX = 40;
const COOKIE = 'aidinal_phone';
const COOKIE_FLAGS = 'HttpOnly; Secure; SameSite=Strict; Max-Age=31536000';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const HASH = /^[0-9a-f]{64}$/;
const LOCKED = `Pairing is locked for 10 minutes after ${MAX_TRIES} wrong codes, so wait and make a new code then.`;
const USED = 'That code is used up or too old, so make a new one on the computer.';
const WRONG = 'That code is not right, so check it and try again.';

const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const defaultRng = n => crypto.randomBytes(n);
const bytes = (rng, n) => Buffer.from(rng(n));

/** The SHA-256 of a code or token, as hex. */
function hash(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex');
}

function sameHash(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !HASH.test(a) || !HASH.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

/** True while pairing is locked after too many wrong codes. */
function locked(state, now) {
  return isPlain(state) && Number(state.tries) >= MAX_TRIES && now < Number(state.until);
}

// A whole number below CODE_SPAN with no bias: draws that would favour low numbers are drawn again.
function uniformCode(rng) {
  const top = Math.floor(UINT32 / CODE_SPAN) * CODE_SPAN;
  for (let i = 0; i < 64; i += 1) {
    const n = bytes(rng, 4).readUInt32BE(0);
    if (n < top) return n % CODE_SPAN;
  }
  throw new Error('The random numbers for a pairing code ran out');
}

/**
 * A new pairing code, good once for 5 minutes. Only its hash goes in the state. Refused while pairing is locked.
 * @param {number} now ms
 * @param {(n: number) => Buffer} [rng]
 * @param {object|null} [current] the code state phone.json keeps now
 * @returns {{code: string, state: {hash: string, until: number, tries: number}}|{error: string}}
 */
function newCode(now, rng = defaultRng, current = null) {
  if (locked(current, now)) return { error: LOCKED };
  const code = String(uniformCode(rng)).padStart(CODE_DIGITS, '0');
  return { code, state: { hash: hash(code), until: now + CODE_MS, tries: 0 } };
}

/**
 * Tries a code a phone typed. A right code works once; each wrong one counts, and the fifth locks pairing for 10 minutes.
 * @param {object|null} state {hash, until, tries}
 * @param {string} code
 * @param {number} now ms
 * @returns {{ok: boolean, state: object, say: string}}
 */
function redeem(state, code, now) {
  const s = isPlain(state) ? { hash: String(state.hash || ''), until: Number(state.until) || 0, tries: Number(state.tries) || 0 } : { hash: '', until: 0, tries: 0 };
  if (locked(s, now)) return { ok: false, state: s, say: LOCKED };
  if (!s.hash || now > s.until) return { ok: false, state: { ...s, hash: '' }, say: USED };
  const given = typeof code === 'string' ? code.trim() : '';
  if (/^\d{6}$/.test(given) && sameHash(hash(given), s.hash)) return { ok: true, state: { hash: '', until: 0, tries: 0 }, say: '' };
  const tries = s.tries + 1;
  if (tries >= MAX_TRIES) return { ok: false, state: { hash: '', until: now + LOCK_MS, tries }, say: LOCKED };
  return { ok: false, state: { ...s, tries }, say: WRONG };
}

/** A new token for one phone: 32 random bytes, base64url. */
function newDeviceToken(rng = defaultRng) {
  return bytes(rng, TOKEN_BYTES).toString('base64url');
}

/**
 * The record kept for a paired phone: its id, name, the token's hash and when it paired. The token itself is not kept.
 * @param {{name?: string, token: string, now: number, rng?: Function}} opts
 * @returns {{id: string, name: string, hash: string, pairedAt: number, lastSeen: number}}
 */
function newDevice({ name = '', token, now, rng = defaultRng }) {
  if (typeof token !== 'string' || !TOKEN.test(token)) throw new Error('That is not a phone token.');
  const clean = String(name || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, NAME_MAX);
  return { id: bytes(rng, ID_BYTES).toString('hex'), name: clean || 'Phone', hash: hash(token), pairedAt: now, lastSeen: now };
}

// The kinds of device a browser says it runs on, first match wins: an iPhone also says "like Mac OS X". An Android phone
// says Mobile and a tablet does not. Since iPadOS 13 an iPad says it is a Mac, and only its touch screen tells (a Mac has
// none), so a Mac with touch is an iPad.
const DEVICE_KINDS = Object.freeze([[/\b(?:iPhone|iPod)\b/, () => 'iPhone'], [/\biPad\b/, () => 'iPad'],
  [/\bAndroid\b/, ua => (/\bMobile\b/.test(ua) ? 'Android phone' : 'Android tablet')],
  [/\bMacintosh\b|\bMac OS X\b/, (ua, touch) => (touch ? 'iPad' : 'Mac')], [/\bWindows\b/, () => 'Windows computer']]);
const UA_MAX = 512;

/**
 * A paired device's name, picked from its browser's User-Agent into a fixed list (briefs/RM.md D11): iPhone, iPad,
 * Android phone, Android tablet, Mac, Windows computer, else Browser. Never free text, so "Changed from iPhone." always
 * names a kind.
 * @param {*} userAgent the pairing request's User-Agent header
 * @param {{touch?: boolean}} [o] touch: the page says its screen takes touch (only true counts)
 * @returns {string}
 */
function deviceName(userAgent, o = {}) {
  const ua = typeof userAgent === 'string' ? userAgent.slice(0, UA_MAX) : '';
  const hit = DEVICE_KINDS.find(([re]) => re.test(ua));
  return hit ? hit[1](ua, isPlain(o) && o.touch === true) : 'Browser';
}

function tokenFrom(cookieHeader) {
  const parts = String(cookieHeader || '').split(';').map(p => p.trim());
  const found = parts.find(p => p.startsWith(`${COOKIE}=`));
  const token = found ? found.slice(COOKIE.length + 1) : '';
  return TOKEN.test(token) ? token : '';
}

/**
 * The paired phone a request's Cookie header belongs to, or null. Every hash is compared in constant time.
 * @param {string} cookieHeader
 * @param {object[]} devices
 * @returns {object|null}
 */
function check(cookieHeader, devices) {
  const token = tokenFrom(cookieHeader);
  if (!token || !Array.isArray(devices)) return null;
  const want = hash(token);
  return devices.reduce((found, d) => (isPlain(d) && sameHash(want, d.hash) && !found ? d : found), null);
}

/** The phones without one of them; the list given is not changed. */
function revoke(devices, id) {
  return (Array.isArray(devices) ? devices : []).filter(d => !(isPlain(d) && d.id === id));
}

/** The Set-Cookie value for a phone's token, as formats.md writes it. */
function cookieFor(token) {
  if (typeof token !== 'string' || !TOKEN.test(token)) throw new Error('That is not a phone token.');
  return `${COOKIE}=${token}; ${COOKIE_FLAGS}`;
}

module.exports = { newCode, redeem, locked, hash, newDeviceToken, newDevice, deviceName, check, revoke, cookieFor, CODE_MS, LOCK_MS, MAX_TRIES };
