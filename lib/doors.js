'use strict';
// The one door between pages and the shell. A page calls window.aidinal.call(name, payload) (preload.js), which reaches
// run() through a single ipcMain handler, and the door's handler answers. A door is open only to the window kinds it
// names. An unknown door, a window of another kind, a payload over 64 KB, a handler that throws, and an answer that
// cannot be sent to a page each answer {error: sentence}, so a page always gets an answer it can show. Events go the
// other way, through createSender. Sizes are measured as IPC carries a message: a structured clone, as v8.serialize
// writes it, so binary data, Maps and Sets count in full.
const v8 = require('v8');

const DOOR_CHANNEL = 'door';
const EVENT_CHANNEL = 'evt';
const MAX_BYTES = 64 * 1024;
const ANY = '*';
const DOOR_NAME = /^[a-z][a-zA-Z0-9-]{0,30}(?:\.[a-z][a-zA-Z0-9-]{0,30}){0,3}$/;
const EVENT_NAME = /^[a-z][a-zA-Z0-9-]{0,30}(?:\.[a-z][a-zA-Z0-9-]{0,30}){0,3}$/;
const SHOWN_MAX = 64;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const has = (table, key) => Object.prototype.hasOwnProperty.call(table, key);
const shownName = name => (typeof name === 'string' ? name.replace(CONTROL, '').slice(0, SHOWN_MAX) || 'with no name' : 'with no name');
const refuse = sentence => ({ error: sentence });
const kb = bytes => `${Math.round(bytes / 1024)} KB`;

/**
 * The size in bytes of a message as IPC carries it (a structured clone); null when it cannot be sent at all, such as a
 * function, a window or anything holding one.
 * @param {*} payload
 * @returns {number|null}
 */
function sizeOf(payload) {
  if (payload === undefined) return 0;
  try {
    return v8.serialize(payload).length;
  } catch {
    return null;
  }
}

function checkKinds(name, kinds) {
  if (kinds === ANY) return ANY;
  const ok = Array.isArray(kinds) && kinds.length > 0 && kinds.every(k => typeof k === 'string' && k);
  if (!ok) throw new Error(`The ${name} door must name the window kinds it is open to, or '*' for every kind.`);
  return Object.freeze([...kinds]);
}

/**
 * The doors of one app.
 * @param {{kindOf: Function, callerOf?: Function, maxBytes?: number}} opts kindOf(sender) gives the calling page's window
 *   kind; callerOf(sender) gives more about the caller (its window and orb) for handlers
 * @returns {{handle: Function, has: Function, names: Function, run: Function, attach: Function}}
 */
function createDoors({ kindOf, callerOf = () => ({}), maxBytes = MAX_BYTES } = {}) {
  if (typeof kindOf !== 'function') throw new Error('The doors need a way to tell which kind of window is calling.');
  let table = {};
  let attached = false;
  const kindSafe = sender => { try { return kindOf(sender) || null; } catch { return null; } };
  const callerSafe = sender => { try { return callerOf(sender) || {}; } catch { return {}; } };

  /** Opens a door: name like app.ping, the window kinds it answers ('*' for all), and fn(payload, caller) -> answer. */
  function handle(name, kinds, fn) {
    if (typeof name !== 'string' || !DOOR_NAME.test(name)) throw new Error(`The door name ${shownName(name)} must be short words joined by dots, such as app.ping.`);
    if (has(table, name)) throw new Error(`The ${name} door is already open.`);
    if (typeof fn !== 'function') throw new Error(`The ${name} door needs a function to answer with.`);
    table = { ...table, [name]: Object.freeze({ kinds: checkKinds(name, kinds), fn }) };
  }

  /** Answers a page's call: the handler's answer, or {error: sentence}. Never rejects. */
  async function run(name, payload, sender) {
    const door = typeof name === 'string' && has(table, name) ? table[name] : null;
    if (!door) return refuse(`Aidinal has no door called ${shownName(name)}.`);
    const kind = kindSafe(sender);
    const open = door.kinds === ANY ? kind !== null : door.kinds.includes(kind);
    if (!open) return refuse(`The ${name} door is not open to this window.`);
    const size = sizeOf(payload);
    if (size === null) return refuse(`The ${name} door could not read this message.`);
    if (size > maxBytes) return refuse(`The ${name} door takes at most ${kb(maxBytes)}, and this message is larger.`);
    let answer;
    try {
      answer = await door.fn(payload, { ...callerSafe(sender), sender, kind });
    } catch (e) {
      return refuse(`The ${name} door could not answer (${why(e)}).`);
    }
    if (answer === undefined) return null;
    return sizeOf(answer) === null ? refuse(`The ${name} door gave an answer that cannot be sent to a page.`) : answer;
  }

  /** Puts every door behind one ipcMain handler, once. */
  function attach(ipcMain) {
    if (attached) throw new Error('The doors are already attached.');
    ipcMain.handle(DOOR_CHANNEL, (event, name, payload) => run(name, payload, event && event.sender));
    attached = true;
  }

  return {
    handle,
    has: name => typeof name === 'string' && has(table, name),
    names: () => Object.keys(table).sort(),
    run,
    attach,
  };
}

/**
 * The shell's way to pages: send(target, name, payload) gives an event to every window windowsOf(target) finds, after the
 * same name and size checks as doors. A refused event is not sent, and onRefuse hears why.
 * @param {{windowsOf: Function, onRefuse?: Function, maxBytes?: number}} opts
 * @returns {(target: *, name: string, payload?: *) => number} how many windows it reached
 */
function createSender({ windowsOf, onRefuse = () => {}, maxBytes = MAX_BYTES } = {}) {
  if (typeof windowsOf !== 'function') throw new Error('Events need a way to find the windows they go to.');
  return function send(target, name, payload) {
    if (typeof name !== 'string' || !EVENT_NAME.test(name)) { onRefuse(`The event name ${shownName(name)} must be short words joined by dots.`); return 0; }
    const size = sizeOf(payload);
    if (size === null || size > maxBytes) { onRefuse(`The ${name} event was not sent, because ${size === null ? 'it cannot be sent as a message' : `it is larger than ${kb(maxBytes)}`}.`); return 0; }
    const live = (windowsOf(target) || []).filter(w => w && !w.isDestroyed() && w.webContents && !(w.webContents.isDestroyed && w.webContents.isDestroyed()));
    return live.filter(w => { try { w.webContents.send(EVENT_CHANNEL, name, payload); return true; } catch { return false; } }).length;
  };
}

module.exports = { createDoors, createSender, sizeOf, DOOR_CHANNEL, EVENT_CHANNEL, MAX_BYTES, ANY };
