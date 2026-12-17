// The rules each orb and the main orb read (style.md and hub.md), filled from {{NAME}} placeholders.
// Later parts add their own values through ctx.rulesVars; a placeholder nothing fills is an error, never left in,
// except the two context sections (CTX): {{WORKSPACE_CONTEXT}} and {{PERSONAL_CONTEXT}} are '' until a part gives them,
// so a start with no parts, or with parts/73-personal.js missing, still writes every rules file.
'use strict';
const path = require('path');
const atomic = require('./atomic');

const SHARED_CAP = 6000;                        // the most characters of a workspace's shared rules an orb is given
const COPY_RULE = 'Write plain full sentences, with no em dashes, no exclamation marks and no emoji.';
const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
const VAR_NAME = /^[A-Z][A-Z0-9_]*$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,120}\.md$/;
const OPTIONAL = Object.freeze(['WORKSPACE_CONTEXT', 'PERSONAL_CONTEXT']);

/** The ship rule personal orbs keep: nothing reaches production without the owner's Yes. */
function shipRule(owner) {
  return `Nothing reaches production without ${owner}'s Yes on that specific change. In the Restomo repos, land only with \`npm run land\`, and follow each repo's own CLAUDE.md over anything else.`;
}

/**
 * The values every rules file can use: the owner's name, the hubctl command for this app folder, the ship rule and
 * the copy rule.
 * @param {{owner: string, root: string}} opts
 * @returns {object}
 */
function baseVars({ owner, root }) {
  const name = String(owner || '').trim() || 'the owner';
  const app = String(root || '').replace(/\\/g, '/').replace(/\/+$/, '');
  return { OWNER: name, HUBCTL: `node "${app}/hubctl.js"`, SHIP_RULE: shipRule(name), COPY_RULE };
}

function valueOf(name, vars) {
  const v = vars[name];
  const got = typeof v === 'function' ? v() : v;
  if (typeof got === 'number' && Number.isFinite(got)) return String(got);
  if (typeof got !== 'string') throw new Error(`The rules value ${name} is not text.`);
  return got;
}

/**
 * Fills every {{NAME}} from vars (text, a number, or a function that gives text). The two context sections (OPTIONAL)
 * are '' when vars has no value for them.
 * @throws when any other placeholder has no value, naming each one
 * @returns {string}
 */
function fill(template, given = {}) {
  const text = String(template);
  const vars = { ...Object.fromEntries(OPTIONAL.map(n => [n, ''])), ...given };
  const has = n => Object.prototype.hasOwnProperty.call(vars, n);
  const missing = [...new Set([...text.matchAll(PLACEHOLDER)].map(m => m[1]).filter(n => !has(n)))];
  if (missing.length) throw new Error(`Nothing fills ${missing.map(n => `{{${n}}}`).join(' and ')} in the rules file.`);
  return text.replace(PLACEHOLDER, (_, name) => valueOf(name, vars));
}

function clip(text, cap) {
  const t = String(text || '').trim();
  if (t.length <= cap) return t;
  const cut = t.slice(0, cap);
  const nl = cut.lastIndexOf('\n');
  return (nl > 0 ? cut.slice(0, nl) : cut).trimEnd();
}

/**
 * A whole rules file: the filled template, then a workspace's shared rules once, cut on a line boundary at the cap.
 * Shared rules are other people's words, so their braces are left as written.
 * @returns {string}
 */
function build({ template, vars = {}, sharedRules = '', cap = SHARED_CAP }) {
  const body = fill(template, vars).replace(/\s+$/, '') + '\n';
  const shared = clip(sharedRules, cap);
  return shared ? `${body}\n## Shared rules\n\n${shared}\n` : body;
}

/**
 * Writes a rules file to <dataDir>/generated/<name>, whole.
 * @returns {string} the file
 */
function write(dataDir, name, text) {
  if (!FILE_NAME.test(String(name))) throw new Error(`The rules file name ${name} is not allowed.`);
  return atomic.writeTextAtomic(path.join(dataDir, 'generated', name), text);
}

/**
 * The table behind ctx.rulesVars: parts add values by name, and all() gives a copy.
 * @returns {{add: (name: string, value: string|number|Function) => void, all: () => object}}
 */
function createVars() {
  let table = {};
  return {
    add(name, value) {
      if (!VAR_NAME.test(String(name))) throw new Error(`The rules value name ${name} must be capital letters, digits and underscores.`);
      if (!['string', 'number', 'function'].includes(typeof value)) throw new Error(`The rules value ${name} must be text or a function that gives text.`);
      table = { ...table, [name]: value };
    },
    all() { return { ...table }; },
  };
}

module.exports = { fill, build, write, baseVars, shipRule, createVars, COPY_RULE, SHARED_CAP, OPTIONAL };
