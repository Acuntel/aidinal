'use strict';
// What a paired device (the remote: a phone, an iPad, another computer's browser) may do with each Settings row, as
// RM.md 2.2 decides it. Four answers: yes (the remote changes it through the same code as the computer), read (the
// remote shows it), computer (only a person at the computer does it, with the reason) and never (the row is not sent,
// such as the live pairing code). Three rules from the check hold here: a remote may make an ask or a visible Stop
// stricter and never looser (one-way rows take only their `only` values); the trust roots stay at the computer (pairing,
// who you are, whose a new sign-in is); and folders and the private repo's address are chosen at the computer. A row
// this table does not name is read-only until it is decided, and test/remote-policy-keys.test.js fails on any row key
// in the code that the table does not decide. Pure: nothing here reads a file or changes a setting.

const DNS_PAGE = 'https://login.tailscale.com/admin/dns';
const SEG = '[A-Za-z][A-Za-z0-9_]{0,40}';
const LOOSEN = 'Loosen it at the computer.';

const SAY = Object.freeze({
  unknown: 'Change it on the computer for now.',
  loosen: LOOSEN,
  person: 'Who you are decides whose accounts are yours and who this computer writes to the workspace as, so it changes only at the computer.',
  switchAutomatically: `Off, an orb asks before it moves to another account, and another device may add that ask but never take it away. ${LOOSEN}`,
  folder: 'Folders are picked at the computer, so a lost device can never point your orbs or your sign-ins at another computer\'s folder.',
  whose: 'A new sign-in is made at the computer, so whose it is gets decided there.',
  commands: 'The Commands list opens here, since the button opens a window on the computer.',
  liveEnabled: `The corner panel with Stop is what a person at the computer sees while an orb drives the screen, so another device may turn it on but never off. ${LOOSEN}`,
  memoryHold: `Another device may turn the memory hold on but never off. ${LOOSEN}`,
  dns: 'This button opens a browser on the computer, so open the Tailscale DNS page on this device instead.',
  connectOn: 'A device reaches Covort only while phone access is on, so it is turned on at the computer.',
  qr: 'Open this address on another device, then pair it with a code made at the computer.',
  pair: 'Codes are made only at the computer, so one lost device can never pair others.',
  code: 'The pairing code shows only on the computer.',
  phoneEnabled: 'Another device may turn phone access off but never on. Turn it on at the computer.',
  mainAccount: 'The main orb moves to another account from its usage-limit line in Needs you.',
  mainModel: 'The model chip on the main orb switches it.',
  remote: 'A new address disconnects this computer from the workspace until Connect is pressed at the computer, so it changes there.',
  connect: 'Connecting may open a GitHub sign-in on the computer that only a person there can answer.',
  gate: `Another device may set Always ask but never let orbs ship without a person's Approve. ${LOOSEN}`,
  newWorkspace: 'A new workspace is made at the computer.',
  repos: 'Which code repos a workspace shares decides who gets access to code, so it changes at the computer.',
  create: 'Making the private repo uses your GitHub sign-in on the computer, so it is done there.',
  invite: 'Inviting gives a person access to private repos, so it is done at the computer.',
  copyLine: 'Copying puts the line on the computer\'s clipboard, so it is done at the computer.',
  removePerson: 'Removing a person changes who can reach private repos, so it is done at the computer.',
  confirmPhoneOff: 'Turn off phone access? Every paired device loses its access until it is turned on again at the computer.',
  confirmRemove: 'Remove this paired device? It is signed out at once and pairs again only with a new code from the computer.',
  confirmRemoveSelf: 'Remove this device? It is signed out at once and pairs again only with a new code from the computer.',
  restartAll: 'Restart all your terminals? Each one resumes where it was.',
});

// A confirm the row itself words (Restart all terminals names how many terminals restart and how many wait for their
// turn), taken only when it is one plain sentence or two; otherwise the entry's own words. Only an entry that names
// this takes a row's confirm, so no other row can word its own.
const CONFIRM_TEXT = /^[A-Z0-9][^\u0000-\u001f\u007f<>\u2014!]{0,398}[.?]$/;
const confirmOf = (k, row) => (k.confirmFromRow === true && row && typeof row.confirm === 'string' && CONFIRM_TEXT.test(row.confirm) ? row.confirm : k.confirm);

const exact = key => new RegExp(`^${key.replace(/\./g, '\\.')}$`);
const yes = (kinds, more = {}) => ({ remote: 'yes', why: '', kinds, ...more });
const read = (why = '') => ({ remote: 'read', why });
const computer = (why, more = {}) => ({ remote: 'computer', why, ...more });

// The 2.2 table. name: the key, with <id> where it varies; re: the keys it decides; kinds: the row kinds a yes entry
// changes (any other kind fails closed to read).
const TABLE = [
  ['person', null, read(SAY.person)],
  ['accounts.switchAutomatically', null, yes(['toggle'], { only: [false], why: SAY.switchAutomatically })],
  ['accounts.slotsDir', null, read(SAY.folder)],
  ['accounts.slot.<id>', `^accounts\\.slot\\.${SEG}$`, read()],
  ['accounts.whose.<slot>', `^accounts\\.whose\\.${SEG}$`, computer(SAY.whose)],
  ['accounts.pool.<id>', `^accounts\\.pool\\.${SEG}$`, yes(['toggle'])],
  ['look.jiggle', null, yes(['slider'])],
  ['workdir', null, read(SAY.folder)],
  ['orb.userSettings', null, yes(['toggle'])],
  ['orb.hookNotices', null, yes(['toggle'])],
  ['orb.todoTools', null, yes(['toggle'])],
  ['engine.talkKey', null, read()],
  ['voice.transcribe.cmd', null, read()],
  ['shortcuts.runAhk', null, yes(['toggle'])],
  ['commands', null, read(SAY.commands)],
  ['live.enabled', null, yes(['toggle'], { only: [true], why: SAY.liveEnabled })],
  ['live.corner', null, yes(['choice'])],
  ['memory.hold', null, yes(['toggle'], { only: [true], why: SAY.memoryHold })],
  ['memory.keepFreeGb', null, read()],
  ['memory.maxWaitMin', null, read()],
  ['memory.freeNow', null, read()],
  ['devices.computer.name', null, read()],
  ['devices.computer.id', null, read()],
  ['devices.computer.dictation', null, read()],
  ['phone.connect', null, read()],
  ['phone.connect.check', null, yes(['button'])],
  ['phone.connect.dns', null, computer(SAY.dns, { link: DNS_PAGE })],
  ['phone.connect.on', null, computer(SAY.connectOn)],
  ['phone.connect.qr', null, read(SAY.qr)],
  ['phone.pair', null, computer(SAY.pair)],
  ['phone.code', null, { remote: 'never', why: SAY.code }],
  ['phone.enabled', null, yes(['toggle'], { only: [false], why: SAY.phoneEnabled, confirm: SAY.confirmPhoneOff })],
  ['phone.remove.d<id>', '^phone\\.remove\\.d[A-Za-z0-9_]{1,40}$', yes(['button'], { confirm: SAY.confirmRemove })],
  ['devices.peer.n<i>', '^devices\\.peer\\.n[A-Za-z0-9_]{1,40}$', read()],
  ['devices.peers.none', null, read()],
  ['main.space', null, yes(['choice'])],
  ['main.account', null, read(SAY.mainAccount)],
  ['main.model', null, read(SAY.mainModel)],
  // Restart all terminals (PXR): an action on your own orbs and the main orb, as Stop and Start again are, asked first.
  ['terminals.restartAll', null, yes(['button'], { confirm: SAY.restartAll, confirmFromRow: true })],
  ['workspace.<id>.remote', `^workspace\\.${SEG}\\.remote$`, read(SAY.remote)],
  ['workspace.<id>.connect', `^workspace\\.${SEG}\\.connect$`, computer(SAY.connect)],
  ['workspace.<id>.state', `^workspace\\.${SEG}\\.state$`, read()],
  ['workspace.<id>.gate', `^workspace\\.${SEG}\\.gate$`, yes(['choice'], { only: ['ask'], why: SAY.gate })],
  ['workspace.<id>.mine', `^workspace\\.${SEG}\\.mine$`, yes(['choice'], { only: ['ask'], why: SAY.gate })],
  ['workspace.<id>.show', `^workspace\\.${SEG}\\.show$`, yes(['choice'])],
  ['workspace.<id>.syncOn', `^workspace\\.${SEG}\\.syncOn$`, yes(['toggle'])],
  // Who reaches a workspace's private repos (WS brief decision 11): made, given and taken at the computer only.
  ['workspace.new', null, computer(SAY.newWorkspace)],
  ['workspace.add', null, computer(SAY.newWorkspace)],
  ['workspace.<id>.repos', `^workspace\\.${SEG}\\.repos$`, computer(SAY.repos)],
  ['workspace.<id>.create', `^workspace\\.${SEG}\\.create$`, computer(SAY.create)],
  ['workspace.<id>.inviteWho', `^workspace\\.${SEG}\\.inviteWho$`, computer(SAY.invite)],
  ['workspace.<id>.give.<repo>', `^workspace\\.${SEG}\\.give\\.${SEG}$`, computer(SAY.invite)],
  ['workspace.<id>.invite', `^workspace\\.${SEG}\\.invite$`, computer(SAY.invite)],
  ['workspace.<id>.remove.<login>', `^workspace\\.${SEG}\\.remove\\.${SEG}$`, computer(SAY.removePerson)],
  ['workspace.<id>.joinPrompt', `^workspace\\.${SEG}\\.joinPrompt$`, read()],
  ['workspace.<id>.copyPrompt', `^workspace\\.${SEG}\\.copyPrompt$`, computer(SAY.copyLine)],
  ['workspace.<id>.person.<login>', `^workspace\\.${SEG}\\.person\\.${SEG}$`, read()],
  ['workspace.<id>.githubToo', `^workspace\\.${SEG}\\.githubToo$`, read()],
];

function entry([name, pattern, d]) {
  const kinds = d.kinds ? Object.freeze([...d.kinds]) : undefined;
  const only = d.only ? Object.freeze([...d.only]) : undefined;
  return Object.freeze({ ...d, name, re: pattern ? new RegExp(pattern) : exact(name), ...(kinds ? { kinds } : {}), ...(only ? { only } : {}) });
}

/** The 2.2 table as data: each entry's name, the keys it decides (re), and what the remote may do with them. */
const KNOWN = Object.freeze(TABLE.map(entry));

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const FACTS = Object.freeze(['shown', 'qr']);

/**
 * The table's entry for a key, or null when the table does not decide it.
 * @param {*} key
 * @returns {object|null}
 */
function entryOf(key) {
  if (typeof key !== 'string' || !key) return null;
  return KNOWN.find(k => k.re.test(key)) || null;
}

// A decision as the routes use it: plain fields only, and the lists frozen so no caller can widen them. A confirm the
// entry words from its row is read from the row as it is now.
function decision(k, row) {
  const confirm = confirmOf(k, row);
  return Object.freeze({
    remote: k.remote, why: k.why,
    ...(confirm ? { confirm } : {}), ...(k.only ? { only: k.only } : {}), ...(k.link ? { link: k.link } : {}),
  });
}

const unknownFor = row => Object.freeze({ remote: 'read', why: isObj(row) && FACTS.includes(row.kind) ? '' : SAY.unknown });

/**
 * What the remote may do with one Settings row as it is now: 'never' for a private row (it is not sent), else the
 * table's answer, and read-only for a row the table does not name or a kind its entry does not change.
 * @param {*} row a row as the settings model gives it ({key, kind, private?, ...})
 * @returns {{remote: 'yes'|'read'|'computer'|'never', why: string, confirm?: string, only?: ReadonlyArray, link?: string}}
 */
function decide(row) {
  if (!isObj(row)) return unknownFor(null);
  if (row.private === true) return Object.freeze({ remote: 'never', why: '' });
  const k = entryOf(row.key);
  if (!k) return unknownFor(row);
  if (k.remote === 'yes' && !k.kinds.includes(row.kind)) return unknownFor(row);
  return decision(k, row);
}

/**
 * Whether the remote may set this value on a row it decided: only a yes row, and a one-way row only to one of its
 * `only` values. The row itself still checks the value (a slider's range, a choice's options).
 * @param {*} d a decision from decide
 * @param {*} value
 * @returns {boolean}
 */
function allows(d, value) {
  if (!isObj(d) || d.remote !== 'yes') return false;
  if (d.only === undefined) return true;
  return Array.isArray(d.only) && d.only.some(v => Object.is(v, value));
}

module.exports = { decide, allows, entryOf, KNOWN, SAY, DNS_PAGE };
