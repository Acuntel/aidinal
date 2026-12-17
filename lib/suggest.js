'use strict';
// Suggestions between teammates (formats.md "Mailbox", spec "Suggest a change"): a person writes a few plain words
// about a teammate's orb; the teammate's computer shows them as a Needs line From <name> in that person's color with
// Yes, No and Reword; nothing reaches the orb until its owner answers, and then only as the owner's own instruction.
// The line names the orb as the owner's computer knows it, never with the sender's words, and words holding anything
// that is not plain and seen are never shown: the receiver answers them No. This file makes and reads the words;
// parts/40-sync.js moves them through the mailbox.
const mailbox = require('./mailbox');
const paths = require('./paths');
const statusLib = require('./status');
const { isFullSentence } = require('./needs');

const { safeText } = statusLib.text;

// The most characters a suggestion holds: the mailbox's own cap, which the viewer and the remote check before sending.
const WORDS_MAX = mailbox.LIMITS.text;
const LINE_MAX = 140;
const ORB_NAME_MAX = 60;                                 // a longer orb name is left out of a sentence
const PERSON_NAME_MAX = 40;
const COLOR = /^#[0-9a-f]{6}$/i;
const BUTTONS = Object.freeze(['yes', 'no', 'reword']);
// The line when the one naming the person cannot start a sentence (a name with a lowercase or non-ASCII first letter).
const PLAIN_LINE = 'A teammate suggests a change to one of your orbs.';
// Claude Code runs words that start with ! as a shell command and words that start with / as a slash command.
const RUNS_AS_COMMAND = /^\s*[!/]/;
const RUNS_AS_SHELL = /^\s*!/;
const RUNS_AS_SLASH = /^\s*\//;

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const oneLine = v => str(v).replace(/\s+/g, ' ').trim();
const no = why => ({ ok: false, why });
const withStop = t => (/[.?]$/.test(t) ? t : `${t}.`);

/**
 * A person's name for a sentence: the member's name, or the id with a capital first letter when the name is missing
 * or holds a hidden character.
 * @param {string} id
 * @param {{id: string, name: string}[]} members
 * @returns {string}
 */
function nameOf(id, members) {
  const member = (Array.isArray(members) ? members : []).find(m => isObj(m) && m.id === id);
  const name = member ? mailbox.plainText(member.name, PERSON_NAME_MAX) : '';
  if (name) return name;
  const plain = str(id);
  return plain ? `${plain[0].toUpperCase()}${plain.slice(1)}` : 'A teammate';
}

function colorOf(id, members) {
  const member = (Array.isArray(members) ? members : []).find(m => isObj(m) && m.id === id);
  return member && COLOR.test(str(member.color)) ? member.color.toLowerCase() : '';
}

// The orb's name as a sentence may hold it, or '' when it is too long to read well or holds a hidden character.
function orbNameIn(name) {
  const plain = oneLine(name).replace(/[.?]+$/, '');
  return plain && plain.length <= ORB_NAME_MAX && !mailbox.hasHidden(plain) ? plain : '';
}

/**
 * True when words can be typed into an orb as an instruction: not empty, and not starting with ! or /, which Claude
 * Code would run as a command.
 * @param {string} text
 * @returns {boolean}
 */
function isTypable(text) {
  return oneLine(text) !== '' && !RUNS_AS_COMMAND.test(str(text));
}

/**
 * Which of Claude Code's own commands words are: 'shell' for words that start with !, 'slash' for words that start
 * with /, '' for words that go to the model.
 * @param {unknown} text
 * @returns {''|'shell'|'slash'}
 */
function commandOf(text) {
  const s = str(text);
  if (RUNS_AS_SHELL.test(s)) return 'shell';
  return RUNS_AS_SLASH.test(s) ? 'slash' : '';
}

/**
 * True when a person's own words may go from a Plain box (the computer's main orb, or a phone's box for the main orb
 * or one of their own orbs) into Claude Code with Enter: not empty, and not a shell command. A slash command goes and
 * runs as if typed in its terminal (PT decision 5); a teammate's words are held to isTypable instead.
 * @param {unknown} text
 * @returns {boolean}
 */
function isSayable(text) {
  return oneLine(text) !== '' && commandOf(text) !== 'shell';
}

/**
 * A suggestion message, checked: plain words of at most 600 characters about a named orb, from one person to another.
 * @param {{from: string, to: string, orb: string, orbName?: string, text: string, now?: number, rand?: Function}} o
 * @returns {{ok: true, msg: object}|{ok: false, why: string}}
 */
function makeSuggestion(o) {
  const x = isObj(o) ? o : {};
  const words = oneLine(x.text);
  if (!words) return no('Write the suggestion first.');
  if (words.length > WORDS_MAX) return no('A suggestion holds at most 600 characters.');
  if (mailbox.hasHidden(words)) return no('A suggestion holds only characters that can be seen, so the orb gets exactly the words shown.');
  if (safeText(words, WORDS_MAX) !== words) return no('Write the suggestion in plain words, with no code, paths or keys, so nothing but words reaches the orb.');
  if (!isTypable(words)) return no('A suggestion cannot start with ! or /, which the orb would run as a command.');
  if (!paths.isOrbId(x.orb)) return no('A suggestion names the orb it is about.');
  if (!mailbox.PERSON.test(str(x.from)) || !mailbox.PERSON.test(str(x.to)) || x.from === x.to) return no('A suggestion goes from one person to a teammate.');
  const at = Number.isFinite(x.now) ? x.now : Date.now();
  const id = mailbox.newId(x.from, at, typeof x.rand === 'function' ? x.rand : undefined);
  return mailbox.checkMessage({ v: 1, id, from: x.from, to: x.to, kind: 'suggestion', orb: x.orb, orbName: mailbox.plainText(x.orbName, mailbox.LIMITS.name), text: words, re: '', answer: '', at });
}

/**
 * True when a suggestion that arrived keeps every rule makeSuggestion holds the sender to: one line of plain words of
 * at most 600 characters, nothing hidden in its words or its orb name, and nothing an orb would run as a command. A
 * teammate's computer may have written anything, so the receiver checks again before anything is shown.
 * @param {object} msg a message read from a teammate's folder
 * @returns {boolean}
 */
function isPlainSuggestion(msg) {
  if (!isObj(msg) || msg.kind !== 'suggestion') return false;
  const words = str(msg.text);
  if (!words || words.length > WORDS_MAX || mailbox.hasHidden(words) || mailbox.hasHidden(msg.orbName)) return false;
  return safeText(words, WORDS_MAX) === words && isTypable(words);
}

/**
 * The Needs line a suggestion becomes on the receiver's computer: From <name> in their color, Yes, No and Reword, the
 * words as the line when they are a short full sentence and always as its detail. The orb is named as this computer
 * knows it (localName), never with the orb name the sender wrote.
 * @param {object} msg a checked suggestion message
 * @param {{id: string, name: string, color: string}[]} members
 * @param {string} space the workspace it came through
 * @param {string} [localName] the name of the orb on this computer
 * @returns {object} a line for lib/needs.js
 */
function toNeedsLine(msg, members, space, localName = '') {
  const name = nameOf(msg.from, members);
  const orbName = orbNameIn(localName);
  const short = msg.text.length <= LINE_MAX && isFullSentence(msg.text);
  const named = `${name} suggests a change to ${orbName || 'one of your orbs'}.`;
  return {
    kind: 'suggestion', orb: msg.orb, orbName: mailbox.plainText(localName, mailbox.LIMITS.name), from: name, fromColor: colorOf(msg.from, members),
    text: short ? msg.text : named.length <= LINE_MAX ? named : `${name} suggests a change to one of your orbs.`,
    detail: msg.text, buttons: [...BUTTONS], data: { msgId: msg.id, from: msg.from, text: msg.text, space: str(space) }, dedupe: `suggestion|${msg.id}`,
  };
}

/**
 * What a button on a suggestion line does: the words to type into the orb (none for No), the answer to send back and
 * the edited words for Reword. Null for any other line or button.
 * @param {object} line the Needs line
 * @param {string} button
 * @param {string} [text] the edited words for Reword
 * @returns {{type: string, answer: 'yes'|'no'|'reworded', text: string}|null}
 */
function onAnswer(line, button, text = '') {
  if (!isObj(line) || line.kind !== 'suggestion' || !isObj(line.data)) return null;
  if (button === 'yes') return { type: oneLine(line.data.text) || oneLine(line.detail), answer: 'yes', text: '' };
  if (button === 'no' || button === 'dismiss') return { type: '', answer: 'no', text: '' };
  const words = oneLine(text);
  return button === 'reword' && words ? { type: words, answer: 'reworded', text: words } : null;
}

/**
 * The first words for an orb started from a teammate's orb (Start mine): what it is, where it stands and what it did,
 * from its public status only, with no code in them.
 * @param {object} view a teammate's public orb
 * @param {string} ownerName
 * @returns {string} at most 600 characters, or '' when view is not an orb
 */
function startFrom(view, ownerName) {
  const o = mailbox.cleanOrb(view);
  if (!o) return '';
  const owner = safeText(ownerName, PERSON_NAME_MAX);
  const parts = [`Start my own work like ${owner ? `${owner}'s` : 'a teammate\'s'} orb "${o.name || 'without a name'}".`];
  if (o.touching.project) parts.push(`It works in ${o.touching.project}.`);
  if (o.step) parts.push(`It is at step ${o.step.n} of ${o.step.of}.`);
  if (o.done.length) parts.push(`What it has done: ${o.done.map(withStop).join(' ')}`);
  if (o.doing) parts.push(`Now: ${withStop(o.doing)}`);
  return safeText(parts.join(' '), WORDS_MAX);
}

function told(lead, orbName, tail = '') {
  const named = orbName ? `${lead} for ${orbName}${tail}.` : '';
  return named && named.length <= LINE_MAX ? named : `${lead}${tail}.`;
}

/**
 * The notice the sender gets when a suggestion was answered Yes or No. A reworded answer is told by its reply, which
 * carries the new words, so it gives ''.
 * @param {object} msg the sender's own message, with answer
 * @param {object[]} members
 * @returns {string}
 */
function answerNotice(msg, members) {
  if (!isObj(msg) || msg.kind !== 'suggestion' || !['yes', 'no'].includes(msg.answer)) return '';
  return told(`${nameOf(msg.to, members)} said ${msg.answer} to your suggestion`, orbNameIn(msg.orbName));
}

/**
 * The notice a reply or a Start mine message gives its receiver, with the words as detail; null for a suggestion,
 * which is a Needs line of its own.
 * @param {object} msg a checked message to me
 * @param {object[]} members
 * @returns {{text: string, detail: string}|null}
 */
function messageNotice(msg, members) {
  if (!isObj(msg)) return null;
  const name = nameOf(msg.from, members);
  const orbName = orbNameIn(msg.orbName);
  const detail = mailbox.hasHidden(msg.text) ? '' : str(msg.text);
  if (msg.kind === 'reply') {
    const lead = msg.answer === 'reworded' ? `${name} reworded your suggestion` : `${name} said ${msg.answer === 'yes' ? 'yes' : 'no'} to your suggestion`;
    return { text: told(lead, orbName), detail };
  }
  if (msg.kind === 'started-from') {
    const text = orbName ? `${name} started an orb from your ${orbName}.` : `${name} started an orb from one of yours.`;
    return { text: text.length <= LINE_MAX ? text : `${name} started an orb from one of yours.`, detail };
  }
  return null;
}

/**
 * The notice of answerNotice or messageNotice without the person's name, for a name that cannot start a sentence (a
 * lowercase or non-ASCII first letter); the line still shows who it is from. '' for a message that gives none.
 * @param {object} msg
 * @returns {string}
 */
function plainNotice(msg) {
  if (!isObj(msg)) return '';
  if (msg.kind === 'suggestion') return ['yes', 'no'].includes(msg.answer) ? `A teammate said ${msg.answer} to your suggestion.` : '';
  if (msg.kind === 'reply') return msg.answer === 'reworded' ? 'A teammate reworded your suggestion.' : `A teammate said ${msg.answer === 'yes' ? 'yes' : 'no'} to your suggestion.`;
  return msg.kind === 'started-from' ? 'A teammate started an orb from one of yours.' : '';
}

module.exports = {
  makeSuggestion, isTypable, commandOf, isSayable, isPlainSuggestion, toNeedsLine, onAnswer, startFrom, answerNotice, messageNotice, plainNotice, nameOf, colorOf, BUTTONS, PLAIN_LINE,
  WORDS_MAX,
};
