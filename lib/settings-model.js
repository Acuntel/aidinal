'use strict';
// The settings page's data. Parts add sections, each a title and rows, and the page draws whatever it is given: a
// toggle, a slider, a choice, a text line, a line that is only shown, a button, or an address shown as a QR code
// (Connect your phone). Rows may be a function, so the page
// always shows the settings as they are now. A change goes through its row: the row's own apply(config, value), or the
// config key itself, and then save(next), which in the app is ctx.setConfig (validated, written atomically, 'config'
// on the bus). A row can also run(value) for a change that is not a setting. Nothing here touches a file.
//
// Parts reach the one model of their ctx through of(ctx), so a part that starts before parts/70-settings.js can still
// add its section: of(ctx) makes the model the first time and keeps it as ctx.settings.
//
// Each section belongs to one of five groups, which the page lists on its left: Account, Preferences, Devices,
// Workspace and Context. A part names its section's group; one that names none goes in Preferences, except the few in
// GROUP_OF. Context shows what every orb is told; its pane comes from parts/72-context.js, not from rows.
const configLib = require('./config');
const qr = require('./qr');

const BRAND = Symbol.for('aidinal.settings-model');
const GROUPS = Object.freeze([
  { id: 'account', title: 'Account', say: 'Who you are, the accounts orbs sign in with, and what each one has used.' },
  { id: 'preferences', title: 'Preferences', say: 'How the orbs look and behave, the keys, and the work folder.' },
  { id: 'devices', title: 'Devices', say: "This computer, your phones, and your teammates' computers." },
  { id: 'workspace', title: 'Workspace', say: 'The space new orbs join, and the private repo a team shares.' },
  { id: 'context', title: 'Context', say: 'What every orb is told, read from where it lives. It is never sent anywhere except to your own paired devices, when you open it there.' },
].map(g => Object.freeze(g)));
const GROUP_IDS = Object.freeze(GROUPS.map(g => g.id));
const DEFAULT_GROUP = 'preferences';
// Sections whose parts name no group, and where they belong: the main orb's section picks the space orbs join.
const GROUP_OF = Object.freeze({ main: 'workspace' });
const HEX = /^#[0-9a-f]{6}$/i;
const KINDS = Object.freeze(['toggle', 'slider', 'choice', 'text', 'shown', 'button', 'qr']);
// A qr row is only shown: its value is an address the page draws as a QR code (lib/qr.js, at most 213 bytes).
const QR_MAX = 213;
const KEY = /^[a-z][a-zA-Z0-9]{0,40}(?:\.[A-Za-z][A-Za-z0-9_]{0,40}){0,4}$/;
const ID = /^[a-z][a-z0-9-]{0,30}$/;
const CONTROL = /[\u0000-\u001f\u007f]/;
const LABEL_MAX = 80;
const SAY_MAX = 400;
const VALUE_MAX = 2000;
const OPTIONS_MAX = 20;
const ROWS_MAX = 40;
const DEFAULT_ORDER = 50;
const STEP_DIGITS = 6;

const isPlain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v, max, allowEmpty = false) => typeof v === 'string' && v.length <= max && (allowEmpty || v.trim().length > 0) && !CONTROL.test(v);
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');
const shownKey = key => (typeof key === 'string' ? key.replace(CONTROL, '').slice(0, 60) : 'with no name');
const optional = (v, check) => v === undefined || check(v);

function sliderProblem(row) {
  const ok = isNum(row.min) && isNum(row.max) && row.min < row.max && isNum(row.step) && row.step > 0 && isNum(row.value);
  return ok ? '' : `The slider ${row.key} needs a minimum below its maximum, a step above 0 and a number for its value.`;
}

function choiceProblem(row) {
  const options = Array.isArray(row.options) ? row.options : [];
  const good = options.length > 0 && options.length <= OPTIONS_MAX
    && options.every(o => isPlain(o) && ['string', 'number', 'boolean'].includes(typeof o.value) && isText(o.label, LABEL_MAX) && optional(o.color, c => HEX.test(c)));
  if (!good) return `The choice ${row.key} needs between 1 and ${OPTIONS_MAX} options, each a value and a label.`;
  // '' is a choice nobody has made yet: the page shows no option pressed.
  return row.value === '' || options.some(o => o.value === row.value) ? '' : `The choice ${row.key} has a value that is not one of its options.`;
}

function kindProblem(row) {
  if (row.kind === 'toggle') return typeof row.value === 'boolean' ? '' : `The toggle ${row.key} needs a value of true or false.`;
  if (row.kind === 'slider') return sliderProblem(row);
  if (row.kind === 'choice') return choiceProblem(row);
  if (row.kind === 'qr') return isText(row.value, QR_MAX) ? '' : `The QR row ${row.key} needs an address of 1 to ${QR_MAX} characters.`;
  return isText(row.value, VALUE_MAX, true) ? '' : `The row ${row.key} needs a text value of at most ${VALUE_MAX} characters.`;
}

/**
 * What is wrong with a settings row, as one sentence, or '' when it can be shown.
 * @param {object} row {key, label, kind, value, say?, note?, disabled?, placeholder?, press?, dot?, private?,
 *   min/max/step, options}; dot is a person's color, drawn as a small dot beside the label; private marks a row the
 *   computer's own page draws and nothing else ever shows (the live pairing code): not a paired device, and not
 *   "Your Covort preferences" in Context
 * @returns {string}
 */
function validateRow(row) {
  if (!isPlain(row)) return 'A settings row must be a group of fields.';
  if (typeof row.key !== 'string' || !KEY.test(row.key)) return `The settings row ${shownKey(row.key)} needs a key such as look.jiggle.`;
  if (!isText(row.label, LABEL_MAX)) return `The settings row ${row.key} needs a label of at most ${LABEL_MAX} characters.`;
  if (!KINDS.includes(row.kind)) return `The settings row ${row.key} has a kind the page does not draw.`;
  if (!optional(row.dot, v => typeof v === 'string' && HEX.test(v))) return `The settings row ${row.key} has a dot that is not a color such as #8ccbff.`;
  const isBool = v => typeof v === 'boolean';
  const extras = optional(row.say, v => isText(v, SAY_MAX)) && optional(row.note, v => isText(v, SAY_MAX, true))
    && optional(row.placeholder, v => isText(v, LABEL_MAX, true)) && optional(row.press, v => ID.test(v)) && optional(row.disabled, isBool)
    && optional(row.private, isBool) && optional(row.apply, v => typeof v === 'function') && optional(row.run, v => typeof v === 'function');
  if (!extras) return `The settings row ${row.key} has a say, note, placeholder, press, disabled, private, apply or run that is not valid.`;
  return kindProblem(row);
}

// A qr row's code, drawn here so the page needs no encoder: the box it fills and the path of its dark modules.
function codeOf(value) {
  try {
    const sym = qr.encode(value);
    return { box: sym.size + 2 * qr.QUIET, d: qr.pathOf(sym) };
  } catch { return null; }
}

// Only data goes to the page: no functions, and only the fields it draws.
function cleanRow(row) {
  const fields = ['key', 'label', 'kind', 'value', 'say', 'note', 'disabled', 'placeholder', 'press', 'dot', 'private', 'min', 'max', 'step'];
  const out = Object.fromEntries(fields.filter(f => row[f] !== undefined).map(f => [f, row[f]]));
  if (row.kind === 'choice') out.options = row.options.map(o => ({ value: o.value, label: o.label, ...(o.color ? { color: o.color } : {}) }));
  if (row.kind === 'qr') { const code = codeOf(row.value); if (code) out.code = code; }
  return out;
}

function sectionProblem(s) {
  if (!isPlain(s)) return 'A settings section must be a group of fields.';
  if (typeof s.id !== 'string' || !ID.test(s.id)) return `The settings section ${shownKey(s.id)} needs a short lowercase id.`;
  if (!isText(s.title, LABEL_MAX)) return `The settings section ${s.id} needs a title of at most ${LABEL_MAX} characters.`;
  if (!Array.isArray(s.rows) && typeof s.rows !== 'function') return `The settings section ${s.id} needs rows, or a function that gives them.`;
  if (!optional(s.order, isNum) || !optional(s.say, v => isText(v, SAY_MAX))) return `The settings section ${s.id} has an order or a say line that is not valid.`;
  if (!optional(s.group, g => GROUP_IDS.includes(g))) return `The settings section ${s.id} names a group the page does not have.`;
  return '';
}

const has = (table, key) => Object.prototype.hasOwnProperty.call(table, key);
const groupFor = id => (has(GROUP_OF, id) ? GROUP_OF[id] : DEFAULT_GROUP);

function snap(row, value) {
  const steps = Math.round((value - row.min) / row.step);
  return Number(Math.min(row.max, Math.max(row.min, row.min + steps * row.step)).toFixed(STEP_DIGITS));
}

// The value a row takes, cleaned, or an error with a sentence that names the row.
function valueFor(row, value) {
  if (row.kind === 'toggle') {
    if (typeof value !== 'boolean') throw new Error(`${row.label} is either on or off.`);
    return value;
  }
  if (row.kind === 'slider') {
    if (!isNum(value) || value < row.min || value > row.max) throw new Error(`${row.label} takes a number from ${row.min} to ${row.max}.`);
    return snap(row, value);
  }
  if (row.kind === 'choice') {
    const option = row.options.find(o => o.value === value);
    if (!option) throw new Error(`${row.label} takes one of: ${row.options.map(o => o.label).join(', ')}.`);
    return option.value;
  }
  if (row.kind === 'text') {
    if (!isText(value, VALUE_MAX, true)) throw new Error(`${row.label} takes text of at most ${VALUE_MAX} characters on one line.`);
    return value.trim();
  }
  return true;
}

// The rows one addSection call gave, as they are now. A broken row or list is left out and named through tell.
function rowsOf(section, part, tell) {
  let rows;
  try { rows = typeof part.rows === 'function' ? part.rows() : part.rows; } catch (e) {
    tell(`The settings section ${section.title} could not show its rows (${why(e)}).`);
    return [];
  }
  if (!Array.isArray(rows)) { tell(`The settings section ${section.title} gave no list of rows.`); return []; }
  return rows.slice(0, ROWS_MAX).filter(row => {
    const problem = validateRow(row);
    if (problem) tell(problem);
    return !problem;
  });
}

// Every row now, by section. A key given more than once is shown once, where it was given last.
function liveSections(table, tell) {
  const sorted = [...table].sort((a, b) => a.order - b.order || a.first - b.first);
  const given = sorted.map(s => ({ s, rows: s.parts.flatMap(part => rowsOf(s, part, tell).map(row => ({ row, seq: part.seq }))) }));
  const last = new Map();
  given.forEach(({ rows }) => rows.forEach(({ row, seq }) => { if (!(last.get(row.key) >= seq)) last.set(row.key, seq); }));
  const shown = new Set();
  return given.map(({ s, rows }) => ({ s, rows: rows.filter(({ row, seq }) => last.get(row.key) === seq && !shown.has(row.key) && shown.add(row.key)).map(x => x.row) }));
}

function findRow(table, tell, key) {
  for (const { rows } of liveSections(table, tell)) {
    const row = rows.find(r => r.key === key);
    if (row) return row;
  }
  return null;
}

// The table with a section added, or with more rows for a section already there. The table given is never changed.
function withSection(table, section, part) {
  if (!table.some(s => s.id === section.id)) {
    const order = isNum(section.order) ? section.order : DEFAULT_ORDER;
    const group = section.group || groupFor(section.id);
    return [...table, { id: section.id, title: section.title.trim(), say: section.say, group, order, first: part.seq, parts: [part] }];
  }
  return table.map(s => (s.id !== section.id ? s : {
    ...s, title: section.title.trim(), say: section.say || s.say, group: section.group || s.group, order: isNum(section.order) ? section.order : s.order,
    parts: [...s.parts, part],
  }));
}

// Where a deep link lands: a group by its own id, or the group a section is in, with the section to bring into view.
function placeIn(table, id) {
  if (typeof id !== 'string') return null;
  if (GROUP_IDS.includes(id)) return { section: id };
  const s = table.find(x => x.id === id);
  return s ? { section: s.group, anchor: s.id } : null;
}

// Why a setting cannot be changed from the page, or '' when it can.
function unchangeable(row, key) {
  if (!row) return `There is no setting called ${shownKey(key)}.`;
  if (row.kind === 'shown' || row.kind === 'qr') return `${row.label} is shown here, and it is changed elsewhere.${row.say ? ` ${row.say}` : ''}`;
  if (row.disabled) return row.note || `${row.label} cannot be changed right now.`;
  return '';
}

// Makes a change through its row: the row's run, or its apply or the config key itself and then save.
async function change(row, key, clean, { read, save }) {
  if (typeof row.run === 'function') { await row.run(clean); return; }
  if (row.kind === 'button') throw new Error(`${row.label} has nothing to change.`);
  const current = read();
  const next = typeof row.apply === 'function' ? await row.apply(current, clean) : configLib.set(current, key, clean);
  await save(next);
}

/**
 * A settings model.
 * @param {{read?: () => object, save?: (next: object) => *, onProblem?: (line: string) => void}} deps read gives the
 *   whole config as it is now; save takes the whole next config (ctx.setConfig in the app)
 * @returns {{addSection: Function, sections: Function, set: Function, has: Function}}
 */
function createSettings({ read = () => configLib.validate({}).config, save = () => { throw new Error('Settings cannot be saved here.'); }, onProblem = () => {} } = {}) {
  let table = [];
  let added = 0;
  const told = new Set();
  const tell = line => {
    if (told.has(line)) return;
    told.add(line);
    try { onProblem(line); } catch { /* a broken listener never stops the page */ }
  };
  const rowNow = key => findRow(table, tell, key);

  /**
   * Adds a section, or more rows to a section already there. A row whose key was given before moves here: the rows
   * added last win. The section keeps its place unless the new call gives an order.
   */
  function addSection(section) {
    const problem = sectionProblem(section);
    if (problem) throw new Error(problem);
    added += 1;
    table = withSection(table, section, Object.freeze({ seq: added, rows: section.rows }));
  }

  /**
   * The sections as the page draws them, in order, each with its group and each row's value as it is now. Empty
   * sections are left out.
   */
  function sections() {
    return liveSections(table, tell).filter(x => x.rows.length)
      .map(({ s, rows }) => ({ id: s.id, title: s.title, group: s.group, ...(s.say ? { say: s.say } : {}), rows: rows.map(cleanRow) }));
  }

  /**
   * Changes one setting through its row, and gives the row as it is after the change. Refused with a sentence, and
   * nothing saved, for a key no row shows, a row that is only shown or turned off, or a value the row does not take.
   */
  async function set(key, value) {
    const row = rowNow(key);
    const problem = unchangeable(row, key);
    if (problem) throw new Error(problem);
    await change(row, key, valueFor(row, value), { read, save });
    return cleanRow(rowNow(key) || row);
  }

  return Object.freeze({
    [BRAND]: true, addSection, sections, set, has: key => rowNow(key) !== null,
    /** Where a deep link to a group or a section lands: {section: group id, anchor?: section id}, or null. */
    placeOf: id => placeIn(table, id),
  });
}

/**
 * The one settings model of a ctx: made the first time a part asks, and kept as ctx.settings. Its changes save through
 * ctx.setConfig, and a broken row is named once in ctx.problems.
 * @param {object} ctx the shell context
 * @returns {object} the model
 */
function of(ctx) {
  const have = ctx.settings;
  if (have && have[BRAND] === true) return have;
  const problems = Array.isArray(ctx.problems) ? ctx.problems : null;
  const model = createSettings({
    read: () => ctx.config,
    save: next => ctx.setConfig(next),
    onProblem: line => { if (problems && !problems.includes(line)) problems.push(line); },
  });
  ctx.settings = model;
  return model;
}

module.exports = { createSettings, validateRow, of, KINDS, GROUPS };
