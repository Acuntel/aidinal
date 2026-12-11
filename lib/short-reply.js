'use strict';
// When a prompt is a short reply to an orb ("yes", "go ahead", "2", "/compact") rather than a new request, so the
// task the orb works on, its name and its board line stay what it was asked. Only the first sentence of the first line
// decides, the sentence lib/orb-name.js names an orb by. Pure.
const RESTORE_LINE = 'continue where you left off';  // what an orb brought back is told, without its full stop
const SHORT_WORDS = 3;                                // a reply of this many words or fewer is short
// Reply words and phrases, longest first, stripped from the start and the end of a sentence before the rest is judged.
const REPLY_PHRASES = Object.freeze([
  'thank you so much', 'thank you', 'sounds good', 'looks good', 'go ahead', 'keep going', 'carry on', 'go on', 'do it',
  'do that', 'got it', 'all right', 'sure thing', 'of course', 'that works', 'makes sense',
  'yes', 'yeah', 'yep', 'yup', 'no', 'nope', 'nah', 'ok', 'okay', 'k', 'sure', 'thanks', 'thx', 'ty', 'please', 'pls',
  'continue', 'proceed', 'alright', 'agreed', 'approved', 'lgtm', 'perfect', 'great', 'good', 'nice', 'cool', 'fine',
  'right', 'correct', 'exactly', 'absolutely', 'definitely', 'now', 'then', 'and', 'so', 'just', 'again', 'too', 'also',
].map(p => p.split(' ')).sort((a, b) => b.length - a.length));
// Words that ask for work. With one of them, three words or fewer are still a new request ("Add storm items").
const REQUEST_VERBS = new Set(['add', 'analyze', 'audit', 'build', 'change', 'check', 'clean', 'commit', 'compare',
  'configure', 'convert', 'create', 'debug', 'delete', 'deploy', 'design', 'document', 'draft', 'draw', 'explain', 'find',
  'fix', 'generate', 'help', 'implement', 'improve', 'install', 'investigate', 'list', 'look', 'make', 'measure', 'merge',
  'migrate', 'mock', 'move', 'open', 'plan', 'port', 'publish', 'push', 'read', 'redesign', 'refactor', 'release', 'remove',
  'rename', 'render', 'replace', 'research', 'restyle', 'review', 'rewrite', 'run', 'search', 'set', 'ship', 'show',
  'sort', 'split', 'start', 'summarize', 'test', 'translate', 'try', 'update', 'upgrade', 'use', 'wire', 'write']);
// Words that point back at what the orb already has, so "fix it" or "run that again" names nothing new.
const POINTERS = new Set(['it', 'that', 'this', 'them', 'those', 'these', 'one', 'again', 'now', 'please', 'too', 'also',
  'then', 'so', 'just', 'all', 'both', 'same', 'there', 'here', 'ahead', 'instead', 'up', 'out', 'on']);

const text = v => (typeof v === 'string' ? v.trim() : '');

/**
 * The first sentence of the first line, without markdown marks or end marks.
 * @param {*} raw
 * @returns {string}
 */
function firstSentence(raw) {
  const line = text(raw).split(/\r?\n/).find(l => l.trim()) || '';
  const plain = line.replace(/[#*_`>~[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  return (plain.split(/(?<=[.?!])\s/)[0] || '').replace(/[\s.?!:;,]+$/, '');
}

const startsWith = (words, phrase) => phrase.every((w, i) => words[i] === w);
const endsWith = (words, phrase) => words.length >= phrase.length && startsWith(words.slice(words.length - phrase.length), phrase);

// The words left once reply phrases are taken off the start and the end.
function strip(words) {
  const head = REPLY_PHRASES.find(p => startsWith(words, p));
  if (head) return strip(words.slice(head.length));
  const tail = REPLY_PHRASES.find(p => endsWith(words, p));
  return tail ? strip(words.slice(0, words.length - tail.length)) : words;
}

/**
 * A short reply to an orb rather than a new request: a slash command, the line typed into an orb brought back, a
 * sentence of only reply words ("Yes, go ahead, thanks"), a number or letter choice, or three words or fewer left after
 * the reply words, either without a request verb ("the left one") or with one aimed only at what the orb already has
 * ("fix it"). Anything not text, or empty, is a reply too.
 * @param {*} prompt
 * @returns {boolean}
 */
function isReply(prompt) {
  if (text(prompt).startsWith('/')) return true;
  const sentence = firstSentence(prompt).toLowerCase();
  if (!/\p{L}/u.test(sentence) || sentence === RESTORE_LINE) return true;
  const rest = strip(sentence.split(/[^\p{L}\p{N}']+/u).filter(Boolean));
  if (rest.length > SHORT_WORDS) return false;
  if (!rest.some(w => REQUEST_VERBS.has(w))) return true;
  return rest.every(w => REQUEST_VERBS.has(w) || POINTERS.has(w));
}

/**
 * What the orb works on after a prompt: the prompt when the orb has no task yet or the prompt reads as a new request,
 * else the task it had. Callers cap the length.
 * @param {*} task the task the orb has
 * @param {*} prompt the prompt just sent
 * @returns {string}
 */
function taskAfter(task, prompt) {
  const had = typeof task === 'string' ? task : '';
  const asked = typeof prompt === 'string' ? prompt : '';
  return had.trim() && isReply(asked) ? had : asked;
}

module.exports = { isReply, taskAfter, firstSentence };
