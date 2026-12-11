'use strict';
// The rows of the Devices group in settings, as plain functions of data: this computer (its name, its id in a
// workspace, who uses it and the dictation program that said hello), and each teammate's computer from the workspace
// mailbox, online or offline with when it was last seen. parts/65-devices.js gathers the facts and adds the sections;
// the phone page and its paired phones are parts/60-phone.js's own section, in the same group. Every row is shown
// only: nothing here changes a setting.
const { lastSeenText } = require('./phone-view');

const HEX = /^#[0-9a-f]{6}$/i;
const NAME_MAX = 40;
const TEXT_MAX = 80;
const PEERS_MAX = 20;
// Dictation programs Covort knows by name, as their hello names them.
const ENGINES = Object.freeze({ localflow: 'LocalFlow' });
const SAY = Object.freeze({
  name: 'Covort runs here, and orbs work in its folders.',
  id: 'Teammates see this id beside the orbs that run here.',
  noId: 'Covort gives this computer an id the first time it joins a workspace.',
  dictation: 'The program that turns your voice into words for the orbs. It says hello when it starts.',
  noDictation: 'No dictation program has said hello yet. LocalFlow does when it starts.',
  none: "Once a workspace is connected, each teammate's computer shows here, online or offline.",
});

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v : '');
// One line of plain text at most n characters long: no control characters, no line breaks.
const plain = (v, n) => str(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);
const dotOf = color => (HEX.test(str(color)) ? { dot: color } : {});
const possessive = name => (name.endsWith('s') ? `${name}'` : `${name}'s`);

function engineName(engine) {
  const id = isObj(engine) ? plain(engine.engine, NAME_MAX) : '';
  if (!id) return '';
  return ENGINES[id.toLowerCase()] || id;
}

/**
 * The rows about this computer.
 * @param {{hostname?: string, computer?: string, person?: {name?: string, color?: string}, engine?: object}} facts
 * @returns {object[]} settings rows
 */
function computerRows(facts) {
  const f = isObj(facts) ? facts : {};
  const person = isObj(f.person) ? f.person : {};
  const who = plain(person.name, NAME_MAX);
  const id = plain(f.computer, NAME_MAX);
  const dictation = engineName(f.engine);
  return [
    { key: 'devices.computer.name', label: 'This computer', kind: 'shown', value: plain(f.hostname, TEXT_MAX) || 'This computer',
      say: who ? `${who} uses this computer. ${SAY.name}` : SAY.name, ...dotOf(person.color) },
    { key: 'devices.computer.id', label: 'Computer id', kind: 'shown', value: id || 'Not set yet', say: id ? SAY.id : SAY.noId },
    { key: 'devices.computer.dictation', label: 'Dictation', kind: 'shown', value: dictation || 'Not connected', say: dictation ? SAY.dictation : SAY.noDictation },
  ];
}

function peerRow(p, i, now) {
  const name = plain(p.name, NAME_MAX) || plain(p.person, NAME_MAX);
  const computer = plain(p.computer, NAME_MAX);
  const where = computer ? `Computer ${computer}.` : '';
  const say = p.online ? `${where} ${p.working ? 'An orb is working there now.' : 'Online now.'}` : `${where} ${lastSeenText(p.beat, now)}`;
  return {
    key: `devices.peer.n${i}`, label: `${possessive(name)} computer`, kind: 'shown', value: p.online ? (p.working ? 'Online, working' : 'Online') : 'Offline',
    say: say.trim(), ...dotOf(p.color),
  };
}

/**
 * The rows about teammates' computers: one for each, online first, or one row that says there are none yet.
 * @param {Array<{person?: string, name?: string, color?: string, computer?: string, online?: boolean, working?: boolean, beat?: number}>} peers
 *   as ctx.mail.peers gives them
 * @param {number} now
 * @returns {object[]} settings rows
 */
function teammateRows(peers, now) {
  const list = (Array.isArray(peers) ? peers : [])
    .filter(p => isObj(p) && (plain(p.name, NAME_MAX) || plain(p.person, NAME_MAX)) && plain(p.computer, NAME_MAX))
    .map(p => ({ ...p, online: p.online === true, working: p.online === true && p.working === true }))
    .sort((a, b) => Number(b.online) - Number(a.online) || str(a.name).localeCompare(str(b.name)))
    .slice(0, PEERS_MAX);
  if (!list.length) return [{ key: 'devices.peers.none', label: "Teammates' computers", kind: 'shown', value: 'None yet', say: SAY.none }];
  return list.map((p, i) => peerRow(p, i, now));
}

module.exports = { computerRows, teammateRows };
