'use strict';
// Each orb's own identity on this computer: its glass colour, one of a palette of 12, and its number among the open orbs
// of its model ("Fable 1", "Fable 2"). Both are picked when the orb is made (main.js), kept for its whole life and across
// restarts (orbs.json's open list and its status.json), and freed when it closes. Here too is the rule for an orb with
// nothing to be named from, which is then numbered: no prompt yet, or only prompts too short or vague to name it by. Pure.
const { meaningWords, isOwnLine } = require('./short-reply.js');

// Twelve colours, each good as water on the dark glass. Every two are at least 0.13 apart in OKLab and 16 degrees apart in
// hue, each one at least 0.17 from the state colours, white and the person dots, and none shares the hue of the orange
// that means needs you. Each next colour is the one farthest from those before it, so the first few orbs, the ones open
// most of the time, look the most different (test/orb-identity.test.js measures all of this).
const PALETTE = Object.freeze([
  '#1364b0', '#7cc61d', '#ed4a78', '#05773b', '#8334b8', '#bb0a10',
  '#0f9cd0', '#6e69f3', '#1fb895', '#989401', '#ac1377', '#cd59cb',
]);
// The colours an orb's glass is never close to: the state line (mint working, orange needs you, white listening) and
// the person dots.
const RESERVED = Object.freeze({ working: '#c2efd0', needs: '#ff8a1f', listening: '#ffffff', sam: '#8ccbff', brady: '#e3a6ff' });
const HEX = /^#[0-9a-f]{6}$/i;
const NUMBER_MAX = 999;           // an orb number past this is not one this computer gave
const NAME_WORDS = 2;             // a prompt names an orb with this many words of its own,
const LONE_LETTERS = 4;           // or with one word of at least this many letters that is not stray
const STRAY = /^[a-z]+$/;         // a plain Latin word with no vowel in it is a stray one ("jkjk", "hmm")
const VOWEL = /[aeiouy]/;
// Words that say nothing of what the work is, whatever they stand beside ("fix it", "hey claude").
const FILLER = new Set(['the', 'a', 'an', 'it', 'its', 'this', 'that', 'these', 'those', 'them', 'there', 'here', 'to', 'of', 'and',
  'or', 'me', 'my', 'you', 'your', 'we', 'our', 'us', 'i', 'claude']);

const isSlot = v => Number.isInteger(v) && v >= 0 && v < PALETTE.length;
const isNumber = v => Number.isInteger(v) && v >= 1 && v <= NUMBER_MAX;
const list = v => (Array.isArray(v) ? v : []);

/**
 * A colour as lowercase #rrggbb, or '' when it is not one.
 * @param {*} v
 * @returns {string}
 */
const cleanColor = v => (typeof v === 'string' && HEX.test(v) ? v.toLowerCase() : '');

/**
 * An orb number (a whole number from 1 to 999), or 0 when it is not one.
 * @param {*} v
 * @returns {number}
 */
const cleanNumber = v => (isNumber(v) ? v : 0);

/**
 * A palette slot (0 to 11), or -1 when it is not one.
 * @param {*} v
 * @returns {number}
 */
const cleanSlot = v => (isSlot(v) ? v : -1);

const toLinear = c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/**
 * A #rrggbb colour in OKLab, [L, a, b], or null when it is not one.
 * @param {*} hex
 * @returns {number[]|null}
 */
function oklab(hex) {
  if (!cleanColor(hex)) return null;
  const [r, g, b] = [1, 3, 5].map(i => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/**
 * How far apart two colours look: their distance in OKLab, or NaN when either is not a #rrggbb colour.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function distance(a, b) {
  const x = oklab(a), y = oklab(b);
  return x && y ? Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) : NaN;
}

/**
 * The palette slot for an orb being made: the lowest slot no other open orb uses; with every slot in use, the one the
 * fewest open orbs use, the lowest first. A slot it was saved with is kept while it is among those (so a restored orb
 * keeps its colour across a restart).
 * @param {Array<*>} used the slots of the other open orbs on this computer
 * @param {*} [saved] the slot the orb was saved with
 * @returns {number} 0 to 11
 */
function slotFor(used, saved) {
  const counts = list(used).filter(isSlot).reduce((acc, s) => acc.map((n, i) => (i === s ? n + 1 : n)), PALETTE.map(() => 0));
  const fewest = Math.min(...counts);
  return isSlot(saved) && counts[saved] === fewest ? saved : counts.indexOf(fewest);
}

/**
 * The colour of a palette slot; the first colour for anything that is not a slot.
 * @param {*} slot
 * @returns {string} #rrggbb
 */
const colorOf = slot => PALETTE[isSlot(slot) ? slot : 0];

/**
 * The number for an orb being made: the lowest number from 1 no other open orb of its model on this computer uses. A
 * number it was saved with is kept while no other open orb of its model has it.
 * @param {Array<*>} used the numbers of the other open orbs of the same model
 * @param {*} [saved] the number the orb was saved with
 * @returns {number}
 */
function numberFor(used, saved) {
  const taken = new Set(list(used).filter(isNumber));
  if (isNumber(saved) && !taken.has(saved)) return saved;
  let n = 1;
  while (taken.has(n)) n += 1;
  return n;
}

/**
 * The slot, colour and number for an orb of a model being made, among the orbs open now on this computer: the lowest
 * free ones, or those it was saved with while they are free (slotFor, numberFor).
 * @param {Array<{id?: string, slot?: number, number?: number}>} open the orbs open now (their recs)
 * @param {string} model the new orb's model id
 * @param {{slot?: *, number?: *}|null} [saved] what orbs.json saved it with
 * @returns {{slot: number, color: string, number: number}}
 */
function assign(open, model, saved) {
  const others = list(open).filter(o => Boolean(o) && typeof o === 'object');
  const was = saved && typeof saved === 'object' ? saved : {};
  const slot = slotFor(others.map(o => o.slot), was.slot);
  return { slot, color: colorOf(slot), number: numberFor(others.filter(o => o.id === model).map(o => o.number), was.number) };
}

/**
 * An orb's numbered name: its model's name and its number ("Fable 1"); the model's name alone without a number.
 * @param {*} model the model's name
 * @param {*} n the orb's number
 * @returns {string}
 */
function numbered(model, n) {
  const name = typeof model === 'string' ? model.trim() : '';
  return name && isNumber(n) ? `${name} ${n}` : name;
}

// One word that says what the work is: four letters or more, and a vowel in a plain Latin word ("Totals", not "ji").
const isLoneWord = w => [...w].length >= LONE_LETTERS && !/^\p{N}+$/u.test(w) && !(STRAY.test(w) && !VOWEL.test(w));

/**
 * Whether a prompt is too short or vague to name an orb by: none, a slash command, one of Covort's own typed lines, a
 * bare reply ("yes", "ok go ahead", "2"), a greeting ("hi", "hey claude"), or one stray word ("ji", "hmm"). A prompt
 * names an orb when its first sentence that says something holds two words of its own ("lead agent",
 * "wheres the head model"), or one real word ("Totals").
 * @param {*} prompt
 * @returns {boolean}
 */
function tooVague(prompt) {
  const text = typeof prompt === 'string' ? prompt.trim() : '';
  if (!text || text.startsWith('/') || isOwnLine(text)) return true;
  const own = meaningWords(text).filter(w => !FILLER.has(w));
  return own.length < NAME_WORDS && !(own.length === 1 && isLoneWord(own[0]));
}

module.exports = {
  PALETTE, RESERVED, NUMBER_MAX, oklab, distance, slotFor, colorOf, numberFor, assign, numbered, tooVague, cleanColor, cleanNumber, cleanSlot,
};
