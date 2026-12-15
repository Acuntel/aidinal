// page-safe
// What an orb is called under its glass, and how its state looks on its outline. Pure.
// The title is what the orb works on: the task title its live status publishes (parts/20-status.js names it, as
// lib/orb-name.js does), else the conversation's title (the one Claude Code gives its terminal), else the model's name.
// The glow is the state: mint and breathing slowly while it works, orange and steady when it needs you (a question,
// keys, a failure, or a finished result waiting), nothing when it is idle, white while it hears you. Opening a
// finished result puts the orange out until the next turn begins.
// In a page this is window.AidinalOrbLook; in Node it is required like any other module.
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  else root.AidinalOrbLook = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const TITLE_MAX = 160;                      // the status caps its name at 80; a terminal title can say more
  const NO_TASK = 'New orb';                  // lib/orb-name.js's name for an orb with nothing to go on
  const NO_NAME = 'Orb';
  // One breath of the working glow, in seconds, and how soft its light gets at the bottom of it.
  const BREATH_S = 4.2, BREATH_LOW = 0.6;
  const TAU = Math.PI * 2;
  // The status's state words as the page shows them, and the words under the title.
  const SHOWN = Object.freeze({ idle: 'idle', working: 'working', done: 'done', question: 'waiting', keys: 'waiting', failed: 'waiting' });
  const WORDS = Object.freeze({ idle: '', working: 'working', done: 'done', waiting: 'needs you', question: 'has a question', keys: 'needs you', failed: 'stopped' });
  const PAGE_STATES = new Set(['idle', 'working', 'done', 'waiting']);
  const FRESH = Object.freeze({ state: 'idle', acked: false });

  const text = v => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX).trim() : '');
  const isObj = v => Boolean(v) && typeof v === 'object';
  const modelOf = m => (isObj(m) ? m : {});

  /**
   * The orb's title.
   * @param {{status?: object, topic?: string, model?: {name?: string, full?: string}}} o
   * @returns {string}
   */
  function titleOf(o) {
    const { status, topic, model } = isObj(o) ? o : {};
    const m = modelOf(model), modelName = text(m.name) || text(m.full);
    const named = text(isObj(status) ? status.name : '');
    if (named && named !== NO_TASK && named !== modelName && named !== text(m.full)) return named;
    return text(topic) || modelName || NO_NAME;
  }

  /**
   * The state the page shows for a status state word (question, keys and failed all need you).
   * @param {string} word
   * @returns {'idle'|'working'|'done'|'waiting'}
   */
  const shownOf = word => SHOWN[word] || 'idle';

  // Words the line under an open orb's glass leaves out while it shows Plain: its feed says both.
  const QUIET_WORDS = Object.freeze(['working', 'done']);

  /**
   * Everything the tag under the glass says: the title, the line under it, the whole of it for hover and screen
   * readers, and the window's own title for the taskbar. quiet (an open orb showing Plain) leaves working and done out
   * of the line; hover, screen readers and the taskbar keep them.
   * @param {{status?: object, topic?: string, model?: object, state?: string, listening?: boolean, quiet?: boolean}} o
   * @returns {{title: string, line: string, full: string, window: string, word: string}}
   */
  function tagOf(o) {
    const { status, model, state, listening, quiet } = isObj(o) ? o : {};
    const s = isObj(status) ? status : null, m = modelOf(model), modelName = text(m.name) || text(m.full) || NO_NAME;
    const st = s && shownOf(s.state) === state ? s.state : state;
    const word = listening ? 'listening' : WORDS[st] || '';
    const title = titleOf(o), named = title !== modelName;
    const mins = st === 'working' && s && s.minutes > 0 ? ' · ' + s.minutes + ' min' : '';
    const who = named ? modelName : m.kind === 'local' ? 'local' : 'Claude Code';
    const end = /[.?!]$/.test(title) ? ' ' : '. ';
    const shown = quiet === true && QUIET_WORDS.includes(word) ? '' : word;
    return { title, line: who + (shown ? ' · ' + shown + mins : ''), full: title + end + who + (word ? ', ' + word : '') + '.',
      window: (named ? title + ' · ' : '') + modelName + (word ? ' · ' + word : ''), word };
  }

  /**
   * The look of a shown state on the outline.
   * @param {string} state idle, working, done or waiting
   * @param {boolean} [listening]
   * @returns {''|'working'|'needs'|'listening'}
   */
  function lookOf(state, listening) {
    if (listening) return 'listening';
    if (state === 'working') return 'working';
    return state === 'done' || state === 'waiting' ? 'needs' : '';
  }

  /**
   * The glow to draw for a look at a moment: the state lib/water.js drawGlow takes, and how strong its halo is. Working
   * breathes once every BREATH_S seconds; everything else, and anything under reduced motion, holds still.
   * @param {string} look from lookOf
   * @param {number} seconds the page's clock
   * @param {boolean} paused reduced motion
   * @returns {{state: string, halo: number}}
   */
  function glowOf(look, seconds, paused) {
    if (!look) return { state: 'idle', halo: 0 };
    if (look !== 'working' || paused || !Number.isFinite(seconds)) return { state: look, halo: 1 };
    const breath = (1 + Math.cos(TAU * seconds / BREATH_S)) / 2;   // 1 at the top of a breath, 0 at the bottom
    return { state: look, halo: BREATH_LOW + (1 - BREATH_LOW) * breath };
  }

  /**
   * A state word arrives (from the shell's hooks or the status). A finished result the person already opened stays out
   * until a turn that is not done comes.
   * @param {{state: string, acked: boolean}} view
   * @param {string} word idle, working, done or waiting
   * @returns {{state: string, acked: boolean}}
   */
  function arrive(view, word) {
    const v = isObj(view) ? view : FRESH, next = PAGE_STATES.has(word) ? word : 'idle';
    if (next !== 'done') return { state: next, acked: false };
    return v.acked ? { state: 'idle', acked: true } : { state: 'done', acked: false };
  }

  /**
   * The person opened the orb or its result: a finished result no longer needs them. A question still does.
   * @param {{state: string, acked: boolean}} view
   * @returns {{state: string, acked: boolean}}
   */
  function seen(view) {
    const v = isObj(view) ? view : FRESH;
    return v.state === 'done' ? { state: 'idle', acked: true } : v;
  }

  return Object.freeze({ TITLE_MAX, BREATH_S, BREATH_LOW, FRESH, titleOf, shownOf, tagOf, lookOf, glowOf, arrive, seen });
});
