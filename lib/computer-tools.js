'use strict';
// Computer use's tools as an orb's Claude Code sees them: their names and input schemas (tools/list), each call's
// arguments checked into a command, and what a call gives back. Ported from the "command" tools of LocalFlow for Mac
// (ComputerToolSchemas.swift, ComputerCommand.swift), with Windows' own tools for windows and for the element under a
// point. The server is called computer, so the tools are mcp__computer__<name>, which the Live panel knows
// (TOOL_PATTERN) and the guard leaves to these tools' own Approve for sends and spends. Pure functions of data.
const keys = require('./computer-keys');

const SERVER_NAME = 'computer';
const TOOL_PATTERN = '^mcp__computer__';
const MAX_TYPED = 5000;
const MAX_KEYS = 100;
const MAX_NAME = 200;
const MAX_WAIT_S = 10;
const SCROLL_MAX = 20;
const SCROLL_DEFAULT = 3;
const BUTTONS = Object.freeze(['left', 'right', 'middle']);
const DIRECTIONS = Object.freeze(['up', 'down', 'left', 'right']);
const MOD_NAMES = Object.freeze({ ctrl: 'ctrl', control: 'ctrl', cmd: 'ctrl', command: 'ctrl', alt: 'alt', option: 'alt', opt: 'alt', shift: 'shift', win: 'win', windows: 'win', super: 'win', meta: 'win' });
const IRREVERSIBLE_NOTE = 'Set true when this action sends, posts, submits, buys, pays or otherwise cannot be undone; it then waits for the person to approve it.';

/** What the server tells the model once, at the start. */
const INSTRUCTIONS = 'These tools see and drive this computer. Take a screenshot first: every other tool\'s coordinates are pixels in the latest screenshot. '
  + 'A click or key that would send something to a person or spend money waits for the person to press Approve, and the tool says what happened. '
  + 'Covort\'s own windows cannot be clicked or typed into.';

const integer = (description, extra = {}) => ({ type: 'integer', minimum: 0, description, ...extra });
const irreversible = Object.freeze({ type: 'boolean', description: IRREVERSIBLE_NOTE });

function tool(name, description, properties = {}, required = []) {
  return Object.freeze({ name, description, inputSchema: { type: 'object', properties, required } });
}

/** The tools, in the order tools/list gives them. */
const TOOLS = Object.freeze([
  tool('screenshot', 'Take a screenshot of a display, or of a region of it to read small text; every other tool\'s coordinates are pixels in the latest screenshot.', {
    display: integer('Which display, from 1. The primary display when left out.', { minimum: 1 }),
    region: { type: 'object', description: 'Part of the display, in the pixels of that display\'s whole screenshot. It comes back at its real size, like a zoom.',
      properties: { x: integer('Left edge.'), y: integer('Top edge.'), width: integer('Width.', { minimum: 1 }), height: integer('Height.', { minimum: 1 }) }, required: ['x', 'y', 'width', 'height'] },
  }),
  tool('click', 'Click at a pixel in the screenshot, optionally with another button, a double or triple click, or held keys.', {
    x: integer('Pixels from the left edge of the screenshot.'), y: integer('Pixels from the top edge of the screenshot.'),
    button: { type: 'string', enum: [...BUTTONS], default: 'left' },
    clicks: { type: 'integer', enum: [1, 2, 3], default: 1, description: '2 for a double click, 3 for a triple click.' },
    modifiers: { type: 'array', description: 'Keys to hold down while clicking.', items: { type: 'string', enum: ['ctrl', 'shift', 'alt', 'win'] } },
    irreversible,
  }, ['x', 'y']),
  tool('move', 'Move the mouse pointer to a pixel in the screenshot without clicking, for example to show a hover menu.', { x: integer('Pixels from the left edge.'), y: integer('Pixels from the top edge.') }, ['x', 'y']),
  tool('drag', 'Press the left mouse button at one pixel in the screenshot, drag to another, and let go.', {
    from_x: integer('Start, pixels from the left edge.'), from_y: integer('Start, pixels from the top edge.'), to_x: integer('End, pixels from the left edge.'), to_y: integer('End, pixels from the top edge.'),
  }, ['from_x', 'from_y', 'to_x', 'to_y']),
  tool('scroll', 'Scroll the content under a pixel in the screenshot by a number of mouse wheel notches.', {
    x: integer('Pixels from the left edge.'), y: integer('Pixels from the top edge.'), direction: { type: 'string', enum: [...DIRECTIONS] },
    amount: { type: 'integer', minimum: 1, maximum: SCROLL_MAX, default: SCROLL_DEFAULT, description: 'Wheel notches to scroll.' },
  }, ['x', 'y', 'direction']),
  tool('type', 'Type text into the focused field as if on the keyboard; each line break presses Enter.', { text: { type: 'string', description: 'The text to type.' }, irreversible }, ['text']),
  tool('key', 'Press one key or shortcut, like enter, escape, tab, ctrl+shift+t, ctrl+a, alt+f4 or win.', {
    keys: { type: 'string', description: 'A key name or character, joined to ctrl, shift, alt or win with +.' }, irreversible,
  }, ['keys']),
  tool('open_app', 'Open an app, or bring it to the front if it is already open, by its name.', { name: { type: 'string', description: 'An app name like Outlook, Notepad or Microsoft Edge.' } }, ['name']),
  tool('list_windows', 'List the open windows with their apps, say which one is in front, and list the displays.'),
  tool('focus_window', 'Bring an open window to the front, found by words in its title or by its app.', {
    title: { type: 'string', description: 'Words in the window\'s title.' }, app: { type: 'string', description: 'The app, like outlook or msedge.' },
  }),
  tool('element_at', 'Say what is under a pixel in the screenshot (the control\'s name and kind, its window and its app) without clicking.', { x: integer('Pixels from the left edge.'), y: integer('Pixels from the top edge.') }, ['x', 'y']),
  tool('wait', 'Wait a few seconds for something on screen to finish, like a page loading.', { seconds: { type: 'number', minimum: 0, maximum: MAX_WAIT_S, description: 'Up to 10 seconds.' } }, ['seconds']),
]);

/** The tools that send input to the computer. The others only look. */
const ACTS = Object.freeze(new Set(['click', 'move', 'drag', 'scroll', 'type', 'key', 'open_app', 'focus_window']));

// ---------- checking arguments: each reader gives the value or throws a sentence ----------

class InputError extends Error {}
const has = (o, k) => Object.hasOwn(o, k) && o[k] !== null && o[k] !== undefined;

function reader(name, raw) {
  const v = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const coord = key => {
    if (!has(v, key)) throw new InputError(`${name} needs ${key}: a whole number of pixels in the screenshot.`);
    if (!Number.isSafeInteger(v[key])) throw new InputError(`${key} must be a whole number of pixels in the screenshot.`);
    if (v[key] < 0) throw new InputError(`${key} must be 0 or more.`);
    return v[key];
  };
  const optInt = (key, lo, hi, fallback) => {
    if (!has(v, key)) return fallback;
    if (!Number.isSafeInteger(v[key]) || v[key] < lo || v[key] > hi) throw new InputError(`${key} must be a whole number from ${lo} to ${hi}.`);
    return v[key];
  };
  const bool = key => {
    if (!has(v, key)) return false;
    if (typeof v[key] !== 'boolean') throw new InputError(`${key} must be true or false.`);
    return v[key];
  };
  const text = (key, max) => {
    if (typeof v[key] !== 'string' || !v[key]) throw new InputError(`${name} needs ${key}: a non-empty string.`);
    if (v[key].length > max) throw new InputError(`${key} is too long (over ${max} characters). Split it into several calls.`);
    return v[key];
  };
  const choice = (key, options, fallback) => {
    if (!has(v, key)) { if (fallback) return fallback; throw new InputError(`${name} needs ${key}: one of ${options.join(', ')}.`); }
    const got = typeof v[key] === 'string' ? v[key].toLowerCase() : '';
    if (!options.includes(got)) throw new InputError(`${key} must be one of ${options.join(', ')}.`);
    return got;
  };
  return { v, coord, optInt, bool, text, choice };
}

function modifiers(r) {
  if (!has(r.v, 'modifiers')) return [];
  if (!Array.isArray(r.v.modifiers)) throw new InputError('modifiers must be a list like ["ctrl", "shift"].');
  const mods = r.v.modifiers.map(m => {
    const k = typeof m === 'string' ? m.toLowerCase() : '';
    if (!Object.hasOwn(MOD_NAMES, k)) throw new InputError(`Unknown modifier "${String(m).slice(0, 20)}" in modifiers. Use ctrl, shift, alt or win.`);
    return MOD_NAMES[k];
  });
  return keys.MODIFIERS.filter(m => mods.includes(m));
}

// Files Windows runs, or opens in what runs them, when started by name: such a name would run a command past the guard.
const RUNS_AS_FILE = /\.(bat|cmd|ps1|psm1|psd1|vbs|vbe|js|jse|wsf|wsh|hta|msc|scr|com|pif|cpl|reg|msi|msp|lnk|url|jar|py|pyw|sh|appref-ms|application)$/i;

// An app is a name, never a path, a link, a command line or a script.
function appName(r) {
  const name = r.text('name', MAX_NAME).trim();
  if (!name || /[\\/:*?"<>|\u0000-\u001f]/.test(name) || name.startsWith('.')) throw new InputError('name must be an app name like Outlook or Notepad, not a path or a link.');
  if (RUNS_AS_FILE.test(name)) throw new InputError('name must be an app name like Outlook or Notepad, not a script or a file. Run a script with the orb\'s own commands instead.');
  return name;
}

function screenshotOf(r) {
  const display = r.optInt('display', 1, 16, null);
  if (!has(r.v, 'region')) return { tool: 'screenshot', display, region: null };
  const g = r.v.region;
  if (g === null || typeof g !== 'object' || Array.isArray(g)) throw new InputError('region must be an object with x, y, width and height.');
  return { tool: 'screenshot', display, region: { x: g.x, y: g.y, width: g.width, height: g.height } };
}

function keyOf(r) {
  const k = r.text('keys', MAX_KEYS).trim();
  const parsed = keys.parseKeys(k);
  if (!parsed.ok) throw new InputError(parsed.error);
  return { tool: 'key', keys: k, combo: { ...parsed.combo, mods: [...parsed.combo.mods] }, irreversible: r.bool('irreversible') };
}

function focusOf(r) {
  const title = typeof r.v.title === 'string' ? r.v.title.trim().slice(0, MAX_NAME) : '';
  const app = typeof r.v.app === 'string' ? r.v.app.trim().slice(0, MAX_NAME) : '';
  if (!title && !app) throw new InputError('focus_window needs title or app: words in the window\'s title, or its app.');
  return { tool: 'focus_window', title, app };
}

const PARSERS = Object.freeze({
  screenshot: screenshotOf,
  click: r => ({ tool: 'click', x: r.coord('x'), y: r.coord('y'), button: r.choice('button', BUTTONS, 'left'), clicks: r.optInt('clicks', 1, 3, 1), mods: modifiers(r), irreversible: r.bool('irreversible') }),
  move: r => ({ tool: 'move', x: r.coord('x'), y: r.coord('y') }),
  drag: r => ({ tool: 'drag', from: { x: r.coord('from_x'), y: r.coord('from_y') }, to: { x: r.coord('to_x'), y: r.coord('to_y') } }),
  scroll: r => ({ tool: 'scroll', x: r.coord('x'), y: r.coord('y'), direction: r.choice('direction', DIRECTIONS), amount: r.optInt('amount', 1, SCROLL_MAX, SCROLL_DEFAULT) }),
  type: r => ({ tool: 'type', text: r.text('text', MAX_TYPED), irreversible: r.bool('irreversible') }),
  key: keyOf,
  open_app: r => ({ tool: 'open_app', name: appName(r) }),
  list_windows: () => ({ tool: 'list_windows' }),
  focus_window: focusOf,
  element_at: r => ({ tool: 'element_at', x: r.coord('x'), y: r.coord('y') }),
  wait: r => {
    const s = r.v.seconds;
    if (typeof s !== 'number' || !Number.isFinite(s) || s < 0 || s > MAX_WAIT_S) throw new InputError(`seconds must be a number from 0 to ${MAX_WAIT_S}.`);
    return { tool: 'wait', seconds: s };
  },
});

/**
 * One tool call's arguments checked into a command.
 * @param {string} name the tool's name without the mcp__computer__ part
 * @param {*} args the call's arguments
 * @returns {{ok: true, command: object} | {ok: false, error: string}}
 */
function parseCall(name, args) {
  if (typeof name !== 'string' || !Object.hasOwn(PARSERS, name)) return { ok: false, error: `Unknown tool "${String(name).slice(0, 40)}".` };
  try {
    return { ok: true, command: PARSERS[name](reader(name, args)) };
  } catch (e) {
    if (e instanceof InputError) return { ok: false, error: e.message };
    throw e;
  }
}

/** @param {string} words @returns {{content: object[]}} */
const text = words => ({ content: [{ type: 'text', text: String(words) }] });
/** @param {string} words @returns {{content: object[], isError: true}} */
const error = words => ({ content: [{ type: 'text', text: String(words) }], isError: true });
/** @param {string} base64 a JPEG @param {string} note @returns {{content: object[]}} */
const image = (base64, note) => ({ content: [{ type: 'image', data: base64, mimeType: 'image/jpeg' }, { type: 'text', text: String(note) }] });

const goodItem = c => c !== null && typeof c === 'object'
  && ((c.type === 'text' && typeof c.text === 'string') || (c.type === 'image' && typeof c.data === 'string' && c.mimeType === 'image/jpeg'));

/**
 * Whether a value is a result a call may give back: content of text and JPEG items, and isError only as true.
 * @param {*} r
 * @returns {boolean}
 */
function isResult(r) {
  return r !== null && typeof r === 'object' && Array.isArray(r.content) && r.content.length > 0 && r.content.every(goodItem)
    && (r.isError === undefined || r.isError === true);
}

module.exports = { TOOLS, ACTS, SERVER_NAME, TOOL_PATTERN, INSTRUCTIONS, parseCall, text, error, image, isResult, MAX_TYPED };
