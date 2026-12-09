'use strict';
// Accounts as sign-in slots (formats.md "Accounts, slots and usage"). An account is a label on a slot: the person's own
// ~/.claude (slot '') or a folder <slots>/account-<n> where someone signed in once with accounts.ps1. The menu lists
// your own accounts, then teammates' pooled ones, with the three tags; pooling exists only inside a workspace, and a
// teammate's account works here only once it is linked to a slot on this computer. A sign-in is never copied or sent:
// what leaves the computer (publishable) is an id, a label and a provider. Nothing here starts a program.
const fs = require('fs');
const path = require('path');
const atomic = require('./atomic');

const FILE = 'accounts.json';
const BAD_SUFFIX = '.bad';
const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const SLOT = /^[a-z0-9][a-z0-9-]{0,40}$/i;
const PROVIDER = /^[a-z]{2,20}$/;
const FOUND_SLOT = /^account-([1-9][0-9]?)$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const LABEL_MAX = 40;
const NAME_MAX = 40;
const MAX_ACCOUNTS = 50;
const MAX_PEERS = 20;
const PERSONAL = 'personal';
const CLAUDE = 'claude';
const MAIN_LABEL = 'Main';

const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const isLabel = v => typeof v === 'string' && v.trim().length > 0 && v.length <= LABEL_MAX && !CONTROL.test(v);
const upperFirst = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');

/** An account in its saved shape, or null when it is not valid. */
function clean(a) {
  if (!isObj(a) || !ID.test(str(a.id)) || !isLabel(a.label) || !ID.test(str(a.owner))) return null;
  const provider = str(a.provider) || CLAUDE;
  const slot = str(a.slot);
  if (!PROVIDER.test(provider) || (slot !== '' && !SLOT.test(slot))) return null;
  return { id: a.id, label: a.label.trim(), provider, slot, owner: a.owner, pooled: a.pooled === true };
}

const docOf = list => ({ v: 1, accounts: list });
const listOf = doc => (isObj(doc) && Array.isArray(doc.accounts) ? doc.accounts : Array.isArray(doc) ? doc : []);
const cleanList = list => {
  const seen = new Set();
  return list.map(clean).filter(a => a && !seen.has(a.id) && seen.add(a.id)).slice(0, MAX_ACCOUNTS);
};

/**
 * The account list in <dataDir>/accounts.json. A missing file is an empty list; a file that cannot be read is kept as
 * accounts.json.bad and named in problem, so the next save never writes over it unseen.
 * @param {string} dataDir
 * @returns {{v: number, accounts: object[], problem?: string}}
 */
function load(dataDir) {
  const file = path.join(dataDir, FILE);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    return e && e.code === 'ENOENT' ? docOf([]) : { ...docOf([]), problem: `The account list could not be read (${why(e)}).` };
  }
  let raw = null;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { raw = null; }
  if (isObj(raw) && Array.isArray(raw.accounts)) return docOf(cleanList(raw.accounts));
  try { fs.renameSync(file, file + BAD_SUFFIX); } catch { /* it stays where it is and is written over at the next save */ }
  return { ...docOf([]), problem: `The account list could not be read, so it was kept as ${FILE}${BAD_SUFFIX} and the list starts again.` };
}

/**
 * Writes the account list whole, through a temp file and a rename.
 * @param {string} dataDir
 * @param {object} doc
 * @returns {string} the file
 */
function save(dataDir, doc) {
  return atomic.writeJsonAtomic(path.join(dataDir, FILE), docOf(cleanList(listOf(doc))));
}

const slotNumber = slot => Number((FOUND_SLOT.exec(slot) || [])[1] || 0);
const bySlot = (a, b) => slotNumber(a) - slotNumber(b) || a.localeCompare(b);

/**
 * The account-<n> folders in the slots folder, in number order. A missing folder has none.
 * @param {string} slotsDir
 * @returns {string[]}
 */
function findSlots(slotsDir) {
  let entries = [];
  try { entries = fs.readdirSync(slotsDir, { withFileTypes: true }); } catch { return []; }
  return entries.filter(e => e.isDirectory() && FOUND_SLOT.test(e.name)).map(e => e.name).sort(bySlot);
}

/**
 * The list with the person's own Main account and an account for every slot folder that no account uses yet. The list
 * given is never changed; nothing new gives the same list back.
 * @param {object} doc
 * @param {string} me the person's id
 * @param {string[]} slotNames folders found by findSlots
 * @returns {object}
 */
function ensure(doc, me, slotNames = []) {
  const list = cleanList(listOf(doc));
  const used = new Set(list.map(a => a.slot));
  const main = list.some(a => a.owner === me && a.slot === '') ? [] : [{ id: `${me}-main`, label: MAIN_LABEL, provider: CLAUDE, slot: '', owner: me, pooled: false }];
  const found = [...slotNames].filter(s => FOUND_SLOT.test(s) && !used.has(s))
    .map(s => ({ id: `${me}-${slotNumber(s)}`, label: `Account ${slotNumber(s)}`, provider: CLAUDE, slot: s, owner: me, pooled: false }))
    .filter(a => !list.some(x => x.id === a.id));
  if (!main.length && !found.length && isObj(doc) && listOf(doc).length === list.length) return doc;
  const ownOrder = (a, b) => (a.slot === '' ? -1 : b.slot === '' ? 1 : bySlot(a.slot, b.slot));
  const own = [...main, ...list.filter(a => a.owner === me), ...found].sort(ownOrder);
  return docOf([...own, ...list.filter(a => a.owner !== me)]);
}

/** The slots folder: the one in settings, else .claude-accounts in the home folder. */
function slotsDirFor(config, home) {
  const given = isObj(config) && isObj(config.accounts) ? str(config.accounts.slotsDir) : '';
  return given || path.join(home, '.claude-accounts');
}

const inWorkspace = space => typeof space === 'string' && space !== '' && space !== PERSONAL;

function nameOf(owner, members, peerName) {
  const member = (Array.isArray(members) ? members : []).find(m => isObj(m) && m.id === owner && isLabel(m.name));
  return member ? member.name : peerName || upperFirst(owner);
}

function ownItem(a, { space, signedIn }) {
  const signed = signedIn[a.id] !== false;
  return {
    id: a.id, label: a.label, provider: a.provider, slot: a.slot, owner: a.owner, group: 'yours',
    tag: inWorkspace(space) && a.pooled ? 'Yours, pooled' : 'Yours', on: signed, signedIn: signed,
    say: signed ? '' : 'This account is signed out on this computer. Sign in to it again with accounts.ps1 signin.',
  };
}

function pooledItem(entry, peer, { local, signedIn, members }) {
  const name = nameOf(peer.owner, members, peer.name);
  const linked = local.find(a => a.id === entry.id && a.owner === peer.owner && a.slot !== '');
  const signed = Boolean(linked) && signedIn[entry.id] !== false;
  let say = '';
  if (!linked) say = `${name} signs in to this account once on this computer, and then it works here.`;
  else if (!signed) say = `This account is signed out on this computer, so ${name} signs in to it here again.`;
  return {
    id: entry.id, label: entry.label, provider: entry.provider, slot: linked ? linked.slot : '', owner: peer.owner, group: 'pooled',
    tag: `Pooled, from ${name}`, on: signed, signedIn: signed, say,
  };
}

/**
 * The account menu: your own accounts first, then teammates' pooled ones inside a workspace. A teammate's account that
 * is not in their pooled list now never appears, even when it was linked here once.
 * @param {{me: string, space: string, accounts: object, peerPooled?: object[], signedIn?: object, members?: object[], provider?: string}} o
 * @returns {object[]} items {id, label, provider, slot, owner, group, tag, on, signedIn, say}
 */
function menuFor({ me, space, accounts, peerPooled = [], signedIn = {}, members = [], provider = CLAUDE }) {
  const local = cleanList(listOf(accounts)).filter(a => a.provider === provider);
  const signed = isObj(signedIn) ? signedIn : {};
  const own = local.filter(a => a.owner === me).map(a => ownItem(a, { space, signedIn: signed }));
  if (!inWorkspace(space)) return own;
  const peers = (Array.isArray(peerPooled) ? peerPooled : []).filter(p => isObj(p) && ID.test(str(p.owner)) && p.owner !== me);
  const pooled = peers.flatMap(peer => (Array.isArray(peer.pooled) ? peer.pooled : [])
    .filter(e => isObj(e) && ID.test(str(e.id)) && isLabel(e.label) && (str(e.provider) || CLAUDE) === provider && !own.some(o => o.id === e.id))
    .map(e => pooledItem({ id: e.id, label: e.label.trim(), provider }, peer, { local, signedIn: signed, members })));
  return [...own, ...pooled];
}

/**
 * The list with one of your own accounts pooled or not. Refused with a sentence for an account that is not there, or
 * that belongs to someone else when me is given.
 * @returns {object} a new list
 */
function setPooled(doc, id, on, me) {
  const list = cleanList(listOf(doc));
  const a = list.find(x => x.id === id);
  if (!a) throw new Error(`There is no account called ${String(id).slice(0, 40)}.`);
  if (me && a.owner !== me) throw new Error(`Only ${upperFirst(a.owner)} can choose whether ${a.label} is pooled.`);
  return docOf(list.map(x => (x.id === id ? { ...x, pooled: on === true } : x)));
}

/**
 * The list with a teammate's pooled account linked to a slot on this computer, where they signed in once. The slot
 * belongs to that account from now on, so an account found there before gives it up.
 * @param {object} doc
 * @param {{id: string, label: string, provider?: string, owner: string}} peerAccount
 * @param {string} slot a folder name in the slots folder
 * @returns {object} a new list
 */
function link(doc, peerAccount, slot) {
  if (typeof slot !== 'string' || !SLOT.test(slot)) throw new Error('The slot to link must be a folder name such as account-3.');
  const entry = clean({ ...(isObj(peerAccount) ? peerAccount : {}), slot, pooled: true });
  if (!entry) throw new Error('The account to link needs an id, a label and its owner.');
  const rest = cleanList(listOf(doc)).filter(a => a.slot !== slot && !(a.id === entry.id && a.owner === entry.owner));
  return docOf([...rest, entry]);
}

/**
 * The variables that put Claude Code on an account: none for the person's own ~/.claude, CLAUDE_CONFIG_DIR for a slot.
 * @param {object} account
 * @param {string} slotsDir
 * @returns {object}
 */
function envFor(account, slotsDir) {
  const a = isObj(account) ? account : {};
  const label = isLabel(a.label) ? a.label : 'with no name';
  if ((str(a.provider) || CLAUDE) !== CLAUDE) throw new Error(`The account ${label} is not a Claude account.`);
  if (str(a.slot) === '') return {};
  if (!SLOT.test(a.slot)) throw new Error(`The account ${label} has a slot name that is not valid.`);
  if (!path.isAbsolute(str(slotsDir))) throw new Error('The slots folder must be a full path.');
  return { CLAUDE_CONFIG_DIR: path.join(slotsDir, a.slot) };
}

/** What goes to the workspace mailbox: your own pooled accounts as id, label and provider, and nothing else. */
function publishable(doc, me) {
  return cleanList(listOf(doc)).filter(a => a.owner === me && a.pooled).map(a => ({ id: a.id, label: a.label, provider: a.provider }));
}

function peerEntry(owner, value) {
  const v = isObj(value) ? value : { pooled: value };
  const name = isLabel(v.name) && v.name.length <= NAME_MAX ? v.name.trim() : '';
  const pooled = (Array.isArray(v.pooled) ? v.pooled : [])
    .filter(e => isObj(e) && ID.test(str(e.id)) && isLabel(e.label) && PROVIDER.test(str(e.provider) || CLAUDE))
    .map(e => ({ id: e.id, label: e.label.trim(), provider: str(e.provider) || CLAUDE })).slice(0, MAX_ACCOUNTS);
  return ID.test(str(owner)) ? { owner, name, pooled } : null;
}

/**
 * Teammates' pooled lists, as P15 copies them to <userData>/peer-accounts.json: {v:1, peers: {<person>: {name, pooled}}}
 * or {v:1, peers: [{person, name, pooled}]}. Anything not valid is left out; a missing file has none.
 * @param {string} file
 * @returns {Array<{owner: string, name: string, pooled: object[]}>}
 */
function readPeers(file) {
  const raw = atomic.readJson(file, null);
  const peers = isObj(raw) ? raw.peers || raw.people : null;
  const pairs = Array.isArray(peers) ? peers.filter(isObj).map(p => [str(p.person || p.owner || p.id), p])
    : isObj(peers) ? Object.entries(peers) : [];
  return pairs.slice(0, MAX_PEERS).map(([owner, v]) => peerEntry(owner, v)).filter(Boolean);
}

/** The account with this id in the list, or null. */
function byId(doc, id) {
  return cleanList(listOf(doc)).find(a => a.id === id) || null;
}

module.exports = {
  load, save, ensure, findSlots, slotsDirFor, menuFor, setPooled, link, envFor, publishable, readPeers, byId, inWorkspace, FILE,
};
