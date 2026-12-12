'use strict';
// phone.json (formats.md "Phone"): the paired phones (hashes only), the pairing code's hash and the setup state.
// Read in its own shape only; while it cannot be read nothing is written back, so a passing error never unpairs the
// phones it holds. The phone listener (lib/phone-server.js) and the phone part (parts/60-phone.js) use these.
const fs = require('fs');
const atomic = require('./atomic');
const { clip } = require('./redact');
const { SETUP_STATES } = require('./tailscale');

const BOM = 0xfeff;
const UNREAD_LINE = 'Covort could not read phone.json just now, so nothing about the paired phones is saved until it can.';
const UNREAD_PHONES = 'Covort could not read the list of paired phones just now, so try again in a moment.';

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const count = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

const isDevice = d => isObj(d) && /^[0-9a-f]{16}$/.test(str(d.id)) && /^[0-9a-f]{64}$/.test(str(d.hash));
const cleanDevice = d => ({ id: d.id, name: clip(str(d.name), 40) || 'Phone', hash: d.hash, pairedAt: num(d.pairedAt), lastSeen: num(d.lastSeen) });
const cleanSetup = s => (isObj(s) && SETUP_STATES.includes(s.state) ? { state: s.state, noticeAt: num(s.noticeAt) } : null);

/**
 * The pairing code's state in its own shape: its hash, until when it works, and the tries spent on it.
 * @param {*} c
 * @returns {{hash: string, until: number, tries: number}}
 */
function cleanCode(c) {
  return isObj(c) ? { hash: /^[0-9a-f]{64}$/.test(str(c.hash)) ? c.hash : '', until: num(c.until), tries: count(c.tries) } : { hash: '', until: 0, tries: 0 };
}

const parsed = text => { try { return JSON.parse(text.charCodeAt(0) === BOM ? text.slice(1) : text); } catch { return null; } };

// The file as an object: {} when it is missing, or when it was not JSON and is now kept beside it as phone.json.bad (as
// the Needs you list does); null while it cannot be read or set aside (another program holds it).
function phoneObject(file, report) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e && e.code === 'ENOENT') return {}; report(UNREAD_LINE); return null; }
  const value = parsed(text);
  if (isObj(value)) return value;
  try { fs.renameSync(file, `${file}.bad`); } catch { report(UNREAD_LINE); return null; }
  report('phone.json was not JSON, so it was kept as phone.json.bad and no phone is paired now.');
  return {};
}

/**
 * phone.json as formats.md has it, with anything that is not its shape left out. A missing file is empty, and so is
 * one that was not JSON. While it cannot be read, unreadable is true and the lists are empty: never write that back.
 * @param {string} file
 * @param {(line: string) => void} [report] told, in a sentence, when the file could not be read or was set aside
 * @returns {{v: 1, devices: object[], code: object, setup: object|null, unreadable: boolean}}
 */
function readPhone(file, report) {
  const o = phoneObject(file, typeof report === 'function' ? report : () => {});
  return { v: 1, devices: list(o && o.devices).filter(isDevice).map(cleanDevice), code: cleanCode(o && o.code), setup: cleanSetup(o && o.setup), unreadable: !o };
}

/**
 * Writes phone.json through a temp file and a rename, in its own shape only. Data read while the file could not be
 * read is refused, so a passing error never saves an empty list over the paired phones.
 * @param {string} file
 * @param {object} data
 * @returns {void}
 */
function writePhone(file, data) {
  const d = isObj(data) ? data : {};
  if (d.unreadable === true) throw new Error(UNREAD_PHONES);
  atomic.writeJsonAtomic(file, { v: 1, devices: list(d.devices).filter(isDevice).map(cleanDevice), code: cleanCode(d.code), setup: cleanSetup(d.setup) });
}

module.exports = { readPhone, writePhone, cleanCode, UNREAD_PHONES };
