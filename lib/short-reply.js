'use strict';
// Whether a prompt is a reply to an orb ("yes", "go ahead", "2", "Did the tests pass?", "/compact") or a new request,
// so the task the orb works on, its name and its board line stay what it was asked. A prompt has to prove it is a new
// request: a request verb with an object of its own ("Add storm items"), or a sentence of more than eight words that is
// not a question. A question is a reply unless it asks for work politely ("Can you add the storm items?"). Only the
// first sentence of the first line decides, the sentence lib/orb-name.js names an orb by. Covort's own typed lines are
// replies, known by the openings the modules that write them export: the restore line, Stop's TaskStop line
// (lib/stop-plan.js), the moved-chat summary (lib/account-switch.js) and Suggest's own words (lib/needs.js). Pure.
const { STOP_OPENING } = require('./stop-plan.js');
const { MOVED } = require('./account-switch.js');
const { SUGGEST_OPENING } = require('./needs.js');

const RESTORE_LINE = 'Continue where you left off.';  // main.js and parts/30-accounts.js type it into an orb brought back
const LONG_WORDS = 8;                                 // a sentence of more words than this, not a question, is new work
const WORD = /[\p{L}\p{N}]+(?:['-][\p{L}\p{N}]+)*/gu;

const text = v => (typeof v === 'string' ? v.trim() : '');
const wordsOf = s => [...s.replace(/[‘’]/g, "'").toLowerCase().matchAll(WORD)].map(m => m[0]);
// The words each of Covort's own typed lines opens with.
const OWN_OPENINGS = Object.freeze([RESTORE_LINE, STOP_OPENING, MOVED, SUGGEST_OPENING].map(wordsOf));

const phrases = list => Object.freeze(list.map(p => p.split(' ')).sort((a, b) => b.length - a.length));
// Reply words and phrases, stripped from the start and the end of a sentence before the rest is judged.
const REPLY_PHRASES = phrases([
  'thank you so much', 'thank you', 'sounds good', 'looks good', 'go ahead', 'keep going', 'carry on', 'go on', 'do it',
  'do that', 'got it', 'all right', 'sure thing', 'of course', 'that works', 'makes sense',
  'yes', 'yeah', 'yep', 'yup', 'no', 'nope', 'nah', 'ok', 'okay', 'k', 'sure', 'thanks', 'thx', 'ty', 'please', 'pls',
  'continue', 'proceed', 'alright', 'agreed', 'approved', 'lgtm', 'perfect', 'great', 'good', 'nice', 'cool', 'fine',
  'right', 'correct', 'exactly', 'absolutely', 'definitely', 'now', 'then', 'and', 'so', 'just', 'again', 'too', 'also',
]);
// Openers that pick among what the orb offered ("Go with option 2"), stripped from the start only.
const CHOICE_OPENERS = phrases(['go with', 'go for', "let's go with", "let's do", "let's", "i'll take", "i'll go with",
  "i'd go with", 'i choose', 'i pick', 'pick', 'choose', 'take']);
// Openers that ask for work politely. A question that starts with one can still be a new request.
const POLITE_OPENERS = phrases(['can you', 'could you', 'would you', 'will you', 'can we', 'could we']);
const HEAD_PHRASES = Object.freeze([...REPLY_PHRASES, ...CHOICE_OPENERS, ...POLITE_OPENERS].sort((a, b) => b.length - a.length));
// Words that ask for work. With an object of their own they make a new request ("Add storm items").
const REQUEST_VERBS = new Set(['add', 'analyze', 'audit', 'build', 'change', 'check', 'clean', 'commit', 'compare',
  'configure', 'convert', 'create', 'debug', 'delete', 'deploy', 'design', 'document', 'draft', 'draw', 'explain', 'find',
  'fix', 'generate', 'help', 'implement', 'improve', 'install', 'investigate', 'list', 'look', 'make', 'measure', 'merge',
  'migrate', 'mock', 'move', 'open', 'plan', 'port', 'publish', 'push', 'read', 'redesign', 'refactor', 'release', 'remove',
  'rename', 'render', 'replace', 'research', 'restyle', 'review', 'rewrite', 'run', 'search', 'set', 'ship', 'show',
  'sort', 'split', 'start', 'summarize', 'test', 'translate', 'try', 'update', 'upgrade', 'use', 'wire', 'write']);
// Words that are no object of their own: what the orb already has ("fix it"), the small words around it, the choices it
// offered ("use option 2"), and the routine steps of any work ("run the tests").
const NOT_OBJECTS = new Set(['it', 'that', 'this', 'them', 'those', 'these', 'one', 'ones', 'again', 'now', 'please', 'too',
  'also', 'then', 'so', 'just', 'all', 'both', 'same', 'there', 'here', 'ahead', 'instead', 'up', 'out', 'on', 'the', 'a',
  'an', 'and', 'or', 'of', 'to', 'for', 'with', 'in', 'at', 'by', 'from', 'my', 'your', 'our', 'its', 'me', 'us', 'you',
  'we', 'i', 'option', 'options', 'choice', 'number', 'first', 'second', 'third', 'fourth', 'last', 'other', 'left',
  'right', 'top', 'bottom', 'middle', 'former', 'latter', 'test', 'tests', 'build', 'builds', 'checks', 'suite', 'lint',
  'typecheck']);

/**
 * The first sentence of the first line, without markdown marks or end marks.
 * @param {*} raw
 * @returns {string}
 */
function firstSentence(raw) {
  return rawSentence(raw).replace(/[\s.?!:;,]+$/, '');
}

// The first sentence of the first line, without markdown marks but with its end marks.
function rawSentence(raw) {
  const line = text(raw).split(/\r?\n/).find(l => l.trim()) || '';
  const plain = line.replace(/[#*_`>~[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  return plain.split(/(?<=[.?!])\s/)[0] || '';
}

const startsWith = (words, phrase) => phrase.every((w, i) => words[i] === w);
const endsWith = (words, phrase) => words.length >= phrase.length && startsWith(words.slice(words.length - phrase.length), phrase);

// The words left once reply words and openers are taken off the start, and whether a polite opener was among them.
function stripHead(words, polite = false) {
  const head = HEAD_PHRASES.find(p => startsWith(words, p));
  if (!head) return { words, polite };
  return stripHead(words.slice(head.length), polite || POLITE_OPENERS.includes(head));
}

// The words left once reply phrases are taken off the end.
function stripTail(words) {
  const tail = REPLY_PHRASES.find(p => endsWith(words, p));
  return tail ? stripTail(words.slice(0, words.length - tail.length)) : words;
}

// Whether a request verb has an object of its own among the words.
const asksFor = rest => rest.some(w => REQUEST_VERBS.has(w))
  && rest.some(w => !REQUEST_VERBS.has(w) && !NOT_OBJECTS.has(w) && !/^\p{N}+$/u.test(w) && !/^\p{L}$/u.test(w));

// Whether a sentence proves it is a new request.
function readsAsRequest(sentence) {
  const question = /\?[\s.!?]*$/.test(sentence);
  const { words, polite } = stripHead(wordsOf(sentence));
  const rest = stripTail(words);
  if (question && !polite) return false;
  if (asksFor(rest)) return true;
  return !question && rest.length > LONG_WORDS;
}

// Whether the prompt is one of Covort's own typed lines.
const isOwnLine = prompt => {
  const words = wordsOf(text(prompt));
  return OWN_OPENINGS.some(opening => startsWith(words, opening));
};

/**
 * A reply to an orb rather than a new request: a slash command, one of Covort's own typed lines, a sentence of only
 * reply words ("Yes, go ahead, thanks"), a question ("Did the tests pass?"), a choice ("Go with option 2"), a request
 * verb aimed only at what the orb already has ("fix it") or at a routine step ("run the tests"), and any sentence of
 * eight words or fewer without a request verb of its own. Anything not text, or empty, is a reply too.
 * @param {*} prompt
 * @returns {boolean}
 */
function isReply(prompt) {
  if (text(prompt).startsWith('/') || isOwnLine(prompt)) return true;
  const sentence = rawSentence(prompt);
  return !/\p{L}/u.test(sentence) || !readsAsRequest(sentence);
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
