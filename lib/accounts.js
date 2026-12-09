'use strict';
// Accounts as sign-in slots (formats.md "Accounts, slots and usage"). An account is a label on a slot: the person's own
// ~/.claude (slot '') or a folder <slots>/account-<n> where someone signed in once with accounts.ps1. The menu lists
// your own accounts, then teammates' pooled ones, with the three tags; pooling exists only inside a workspace, and a
// teammate's account works here only once it is linked to a slot on this computer. A sign-in found in a new slot is
// nobody's until the person says it is theirs (claim) or links it to a teammate's pooled account, so until then it is
// off, never pooled and never sent. A sign-in is never copied or sent: what leaves the computer (publishable) is an id,
// a label and a provider. Nothing here starts a program.
const fs = require('fs');
const path = require('path');
const atomic = require('./atomic');

const FILE = 'accounts.json';
const BAD_SUFFIX = '.bad';
const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const SLOT = /^[a-z0-9][a-z0-9-]{0,40}$/i;
const PROVIDER = /^[a-z]{2,20}$/;
const SPACE = /^[a-z0-9-]{1,40}$/;
const FOUND_SLOT = /^account-([1-9][0-9]?)$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const LABEL_MAX = 40;
const NAME_MAX = 40;
const MAX_ACCOUNTS = 50;
const MAX_PEERS = 20;
const MAX_POOLED = MAX_PEERS * 20;
const PERSONAL = 'personal';
const CLAUDE = 'claude';
const MAIN_LABEL = 'Main';
const NEW_TAG = 'New sign-in';

const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
const isLabel = v => typeof v === 'string' && v.trim().length > 0 && v.length <= LABEL_MAX && !CONTROL.test(v);
// Words from another computer: trimmed and cut to max, or '' when they hold a control or direction character.
const plainText = (v, max) => (typeof v === 'string' && v.trim() && !CONTROL.test(v) ? v.trim().slice(0, max).trim() : '');
const upperFirst = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
const why = e => String((e && e.message) || e).replace(/[.\s]+$/, '');

/** An account in its saved shape, or null when it is not valid. found marks a sign-in nobody has said is theirs yet. */
function clean(a) {
  if (!isObj(a) || !ID.test(str(a.id)) || !isLabel(a.label) || !ID.test(str(a.owner))) return null;
  const provider = str(a.provider) || CLAUDE;
  const slot = str(a.slot);
  if (!PROVIDER.test(provider) || (slot !== '' && !SLOT.test(slot))) return null;
  return { id: a.id, label: a.label.trim(), provider, slot, owner: a.owner, pooled: a.pooled === true, ...(a.found === true && slot ? { found: true } : {}) };
}

const docOf = list => ({ v: 1, accounts: list });
const listOf = doc => (isObj(doc) && Array.isArray(doc.accounts) ? doc.accounts : Array.isArray(doc) ? doc : []);
const cleanList = list => {
  const seen = new Set();
  return list.map(clean).filter(a => a && !seen.has(a.id) && seen.add(a.id)).slice(0, MAX_ACCOUNTS);
};

/**
 * The account list in <dataDir>/accounts.json. A missing file is an empty list. One that cannot be read just now (held
 * by another program, no access) is blocked: nothing may be saved over it until a read works. One that is not an
 * account list is kept as accounts.json.bad and the list starts again; when it cannot be set aside, it is blocked too.
 * problem says what happened, for a notice.
 * @param {string} dataDir
 * @returns {{v: number, accounts: object[], problem?: string, blocked?: true}}
 */
function load(dataDir) {
  const file = path.join(dataDir, FILE);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e && e.code === 'ENOENT') return docOf([]);
    return { ...docOf([]), blocked: true, problem: `The account list could not be read (${why(e)}), so nothing is saved to it until it can be.` };
  }
  let raw = null;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { raw = null; }
  if (isObj(raw) && Array.isArray(raw.accounts)) return docOf(cleanList(raw.accounts));
  try { fs.renameSync(file, file + BAD_SUFFIX); } catch (e) {
    return { ...docOf([]), blocked: true, problem: `The account list could not be read or set aside (${why(e)}), so nothing is saved to it until it can be.` };
  }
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

// The person's id changed (Settings, person.id): what the earlier id owned on this computer is still the person's. The
// account with no slot is only ever the person's own ~/.claude, so its owner names the earlier id; a teammate's account
// linked here keeps its owner. Ids stay, so orbs keep their accounts. A second account with no slot goes, as it is the
// same ~/.claude.
function reowned(list, me) {
  const earlier = new Set(list.filter(a => a.slot === '' && a.owner !== me).map(a => a.owner));
  if (!earlier.size) return list;
  const main = list.find(a => a.slot === '' && a.owner === me) || list.find(a => a.slot === '');
  return list.filter(a => a.slot !== '' || a.id === main.id).map(a => (earlier.has(a.owner) ? { ...a, owner: me } : a));
}

/**
 * The list with the person's own Main account, what an earlier id of theirs owned given to them, and an account for
 * every slot folder that no account uses yet, marked found until they say whose sign-in it is. The list given is never
 * changed; nothing new gives the same list back.
 * @param {object} doc
 * @param {string} me the person's id
 * @param {string[]} slotNames folders found by findSlots
 * @returns {object}
 */
function ensure(doc, me, slotNames = []) {
  const cleaned = cleanList(listOf(doc));
  const list = reowned(cleaned, me);
  const used = new Set(list.map(a => a.slot));
  const main = list.some(a => a.owner === me && a.slot === '') ? [] : [{ id: `${me}-main`, label: MAIN_LABEL, provider: CLAUDE, slot: '', owner: me, pooled: false }];
  const found = [...slotNames].filter(s => FOUND_SLOT.test(s) && !used.has(s))
    .map(s => ({ id: `${me}-${slotNumber(s)}`, label: `Account ${slotNumber(s)}`, provider: CLAUDE, slot: s, owner: me, pooled: false, found: true }))
    .filter(a => !list.some(x => x.id === a.id));
  if (!main.length && !found.length && list === cleaned && isObj(doc) && listOf(doc).length === list.length) return doc;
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

/**
 * The command that signs a slot in: accounts.ps1 signin <n>, with -SlotsDir when the setting moved the slots folder.
 * @param {string} slot a folder name such as account-3
 * @param {string} [slotsDir] the slots folder from the setting, when it is set
 * @returns {string}
 */
function signinCommand(slot, slotsDir = '') {
  const n = slotNumber(str(slot));
  return `accounts.ps1 signin${n ? ` ${n}` : ''}${str(slotsDir) ? ` -SlotsDir "${slotsDir}"` : ''}`;
}

function ownSay(a, signed, slotsDir) {
  if (!signed && a.slot === '') return 'This account is signed out on this computer. Run claude in a terminal to sign in to it again.';
  if (!signed) return `This account is signed out on this computer. Sign in to it again with ${signinCommand(a.slot, slotsDir)}.`;
  if (a.found) return `Someone signed in to ${a.slot} on this computer. Say whose sign-in it is in Settings, under Accounts, and then it works here.`;
  return '';
}

function ownItem(a, { space, signedIn, slotsDir }) {
  const signed = signedIn[a.id] !== false;
  const found = a.found === true;
  return {
    id: a.id, label: a.label, provider: a.provider, slot: a.slot, owner: a.owner, group: 'yours',
    tag: found ? NEW_TAG : inWorkspace(space) && a.pooled ? 'Yours, pooled' : 'Yours', on: signed && !found, signedIn: signed,
    say: ownSay(a, signed, slotsDir),
  };
}

function pooledItem(entry, { local, signedIn, members }) {
  const name = nameOf(entry.owner, members, plainText(entry.ownerName, NAME_MAX));
  const linked = local.find(a => a.id === entry.id && a.owner === entry.owner && a.slot !== '');
  const signed = Boolean(linked) && signedIn[entry.id] !== false;
  let say = '';
  if (!linked) say = `${name} signs in to this account once on this computer, and then it works here.`;
  else if (!signed) say = `This account is signed out on this computer, so ${name} signs in to it here again.`;
  return {
    id: entry.id, label: entry.label, provider: entry.provider, slot: linked ? linked.slot : '', owner: entry.owner, group: 'pooled',
    tag: `Pooled, from ${name}`, on: signed, signedIn: signed, say,
  };
}

/**
 * The account menu: your own accounts first, then teammates' pooled ones for this space. A teammate's account that is
 * not in their pooled list for this space now never appears, even when it was linked here once.
 * @param {{me: string, space: string, accounts: object, peerPooled?: object[], signedIn?: object, members?: object[],
 *   provider?: string, slotsDir?: string}} o peerPooled as readPeers gives it; slotsDir only when the setting moved it
 * @returns {object[]} items {id, label, provider, slot, owner, group, tag, on, signedIn, say}
 */
function menuFor({ me, space, accounts, peerPooled = [], signedIn = {}, members = [], provider = CLAUDE, slotsDir = '' }) {
  const local = cleanList(listOf(accounts)).filter(a => a.provider === provider);
  const signed = isObj(signedIn) ? signedIn : {};
  const own = local.filter(a => a.owner === me).map(a => ownItem(a, { space, signedIn: signed, slotsDir }));
  if (!inWorkspace(space)) return own;
  const entries = (Array.isArray(peerPooled) ? peerPooled : []).filter(e => isObj(e) && e.workspace === space && ID.test(str(e.owner)) && e.owner !== me
    && ID.test(str(e.id)) && plainText(e.label, LABEL_MAX) && (str(e.provider) || CLAUDE) === provider && !own.some(o => o.id === e.id));
  const pooled = entries.filter((e, i) => entries.findIndex(x => x.id === e.id) === i)
    .map(e => pooledItem({ ...e, label: plainText(e.label, LABEL_MAX), provider }, { local, signedIn: signed, members }));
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
  if (a.found) throw new Error(`Say whose sign-in is in ${a.slot} first, in Settings under Accounts.`);
  return docOf(list.map(x => (x.id === id ? { ...x, pooled: on === true } : x)));
}

/**
 * The list with the sign-in found in a slot marked as the person's own: from now on it is one of their accounts.
 * @param {object} doc
 * @param {string} slot a folder name such as account-3
 * @param {string} me the person's id
 * @returns {object} a new list
 */
function claim(doc, slot, me) {
  const list = cleanList(listOf(doc));
  const a = list.find(x => x.slot === slot && x.found);
  if (!a || !ID.test(str(me))) throw new Error(`There is no new sign-in in ${String(slot).slice(0, 40)} to mark as yours.`);
  return docOf(list.map(x => (x.id === a.id ? { id: x.id, label: x.label, provider: x.provider, slot: x.slot, owner: me, pooled: false } : x)));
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
  return cleanList(listOf(doc)).filter(a => a.owner === me && a.pooled && !a.found).map(a => ({ id: a.id, label: a.label, provider: a.provider }));
}

function peerEntry(e) {
  if (!isObj(e)) return null;
  const label = plainText(e.label, LABEL_MAX);
  const provider = str(e.provider) || CLAUDE;
  const workspace = str(e.workspace);
  const ok = ID.test(str(e.id)) && label && PROVIDER.test(provider) && ID.test(str(e.owner)) && SPACE.test(workspace) && workspace !== PERSONAL;
  return ok ? { id: e.id, label, provider, owner: e.owner, ownerName: plainText(e.ownerName, NAME_MAX), workspace } : null;
}

/**
 * Teammates' pooled accounts, as the workspace part copies them to <userData>/peer-accounts.json:
 * {v:1, at, pooled:[{id, label, provider, owner, ownerName, workspace}]}. Pooling exists only inside a workspace, so an
 * entry with no workspace, or the personal space, is left out, as is anything else not valid; a missing file has none.
 * @param {string} file
 * @returns {Array<{id: string, label: string, provider: string, owner: string, ownerName: string, workspace: string}>}
 */
function readPeers(file) {
  const raw = atomic.readJson(file, null);
  const list = isObj(raw) && raw.v === 1 && Array.isArray(raw.pooled) ? raw.pooled : [];
  return list.map(peerEntry).filter(Boolean).slice(0, MAX_POOLED);
}

/** The account with this id in the list, or null. */
function byId(doc, id) {
  return cleanList(listOf(doc)).find(a => a.id === id) || null;
}

module.exports = {
  load, save, ensure, findSlots, slotsDirFor, menuFor, setPooled, claim, link, envFor, publishable, readPeers, byId, inWorkspace, nameOf,
  signinCommand, FILE,
};
