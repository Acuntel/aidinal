'use strict';
// The one window factory. Every window Aidinal makes comes from makeWindow, the only place that calls
// new BrowserWindow: it is hidden until its caller shows it, tagged with its kind before it returns (the self-check
// looks for stray windows on the tick after one is made), and has no menu bar, so the Alt key, which is the talk key on
// some computers, never opens a hidden one. In the self-check (AIDINAL_SMOKE=1) no window can be shown, and no page can
// open an alert or confirm box.
// It also keeps program paths out of window names: a console names itself after its program, and ConPTY sends that
// name as a terminal title, so an orb would otherwise be called after node.exe or claude.exe and its folder.

const KIND = /^[a-z][a-z0-9-]{0,30}$/;
const MAX_TITLE = 80;
const SEPARATOR = ' · ';
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const PREFIX = /^[\w ]{1,30}:\s+(?=\S)/;                     // "Administrator: " before a console's program
const ROOTED = /^(?:[a-z]:[\\/]|\\\\|\/)/i;                  // a drive, a network share, or a root folder
const PROGRAM_FILE = /\.(?:exe|cmd|bat|com)$/i;
const BARE_PROGRAM = /^[\w.-]+\.(?:exe|cmd|bat|com)$/i;
const OSC_TITLE = /\u001b\][012];([^\u0007\u001b]*)(?:\u0007|\u001b\\)/g;
const OSC_START = '\u001b]';
const MAX_HELD = 4096;                                       // a title is short: an opening this long that never ends is let go
const kinds = new WeakMap();

const isSmoke = flag => flag === true || process.env.AIDINAL_SMOKE === '1';

function withFactoryOptions(opts, smoke) {
  const given = opts && typeof opts === 'object' ? opts : {};
  const prefs = given.webPreferences && typeof given.webPreferences === 'object' ? given.webPreferences : null;
  if (!smoke) return { ...given, show: given.show === true };
  return { ...given, show: false, webPreferences: { ...(prefs || {}), disableDialogs: true } };
}

/**
 * Makes a window of a kind (orb, hub, picker, viewer, settings, or another plain name). It starts hidden unless opts.show
 * is true outside the self-check, is tagged with its kind before it returns, and has its menu bar taken away.
 * @param {{kind: string, opts?: object, smoke?: boolean, electron?: {BrowserWindow: Function}}} spec electron is the
 *   module to make it with, for callers loaded with a stand-in; Electron's own by default
 * @returns {object} the BrowserWindow
 * @throws {Error} a sentence when the kind is not a plain name
 */
function makeWindow({ kind, opts, smoke, electron } = {}) {
  if (typeof kind !== 'string' || !KIND.test(kind)) throw new Error(`${JSON.stringify(String(kind)).slice(0, 40)} is not a window kind Aidinal makes.`);
  const { BrowserWindow } = electron || require('electron');
  const win = new BrowserWindow(withFactoryOptions(opts, isSmoke(smoke)));
  kinds.set(win, kind);
  if (win.webContents && typeof win.webContents === 'object') kinds.set(win.webContents, kind);
  if (typeof win.removeMenu === 'function') win.removeMenu();
  return win;
}

/**
 * The kind a window, or its page, was made as; null for anything the factory did not make.
 * @param {object} winOrContents a BrowserWindow or its webContents
 * @returns {string|null}
 */
function kindOf(winOrContents) {
  if (!winOrContents || typeof winOrContents !== 'object') return null;
  return kinds.get(winOrContents) || null;
}

/** True for a console title that is only a program's file or path, as Windows names a console after its program. */
function isProgramTitle(text) {
  const t = String(text || '').trim();
  if (!t) return false;
  const rest = t.replace(PREFIX, '');
  if (BARE_PROGRAM.test(rest)) return true;
  return ROOTED.test(rest) && (PROGRAM_FILE.test(rest) || !/\s/.test(rest));
}

/**
 * A window name as the person should see it: control codes gone, any part that is only a program's file or path left
 * out, at most 80 characters. Parts are separated by a middle dot, as the orb page writes them.
 * @param {*} title
 * @returns {string}
 */
function cleanTitle(title) {
  const text = String(title === undefined || title === null ? '' : title).replace(ANSI, '').replace(CONTROL, '');
  const kept = text.split(SEPARATOR).map(s => s.trim()).filter(s => s && !isProgramTitle(s));
  return kept.join(SEPARATOR).slice(0, MAX_TITLE);
}

/**
 * Terminal output without the title sequences that name only a program's file or path. Claude Code's own titles pass.
 * @param {string} data
 * @returns {string}
 */
function dropProgramTitles(data) {
  const text = String(data);
  if (!text.includes('\u001b]')) return text;
  return text.replace(OSC_TITLE, (seq, title) => (isProgramTitle(title) ? '' : seq));
}

// Where the end of text starts a sequence that may still be a title: ESC ] with no BEL or ESC \ after it, or a lone ESC.
function heldFrom(text) {
  const at = text.lastIndexOf(OSC_START);
  if (at >= 0) {
    const rest = text.slice(at + OSC_START.length);
    if (!rest.includes('\u0007') && !rest.includes('\u001b\\')) return at;
  }
  return text.endsWith('\u001b') ? text.length - 1 : -1;
}

/**
 * dropProgramTitles for one terminal's output as it arrives in pieces: a title sequence split between two pieces is
 * held back until it ends, then dropped or passed whole. Colours and text are never held back.
 * @returns {(chunk: string) => string} what can go to the page now
 */
function createTitleFilter() {
  let held = '';
  return chunk => {
    const text = held + String(chunk);
    const at = heldFrom(text);
    const keep = at >= 0 && text.length - at <= MAX_HELD;
    held = keep ? text.slice(at) : '';
    return dropProgramTitles(keep ? text.slice(0, at) : text);
  };
}

module.exports = { makeWindow, kindOf, cleanTitle, dropProgramTitles, createTitleFilter, isProgramTitle };
