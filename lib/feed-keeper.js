'use strict';
// Each open orb's Plain feed (lib/plain-feed.js), kept for the status part (parts/20-status.js), which calls it with
// every line it folds. When an orb opens, its feed is rebuilt from the end of its own events.jsonl, so the history
// survives a restart. After each Stop the turn's summary (from the main agent's last message, which the part reads in
// the session transcript) and the tokens the turn took (meter.json at the Stop less at the prompt) are written as a sum
// line, through the part's own writer, and folded in. The newest part goes to the orb's page as the event 'feed'
// whenever it changes; /api/state?orb= carries the whole feed for a page that just opened; ctx.feeds.of(rec) gives it to
// the phone. The feed never leaves the computer from here.
const path = require('path');
const atomic = require('./atomic.js');
const feedLib = require('./plain-feed.js');
const { lastLines } = require('./tail.js');

const FILES = Object.freeze({ events: 'events.jsonl', meter: 'meter.json' });
const REPLAY_BYTES = 256 * 1024;   // the end of the saved lines a feed is rebuilt from, as the part reads to name an orb

const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const count = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const dirOf = t => (isObj(t) && isObj(t.rec) && typeof t.rec.dir === 'string' && path.isAbsolute(t.rec.dir) ? t.rec.dir : '');

/**
 * The tokens meter.json says the session used so far, or null when it says nothing readable.
 * @param {string} dir the orb's folder
 * @returns {number|null}
 */
function meterTotal(dir) {
  const m = dir ? atomic.readJson(path.join(dir, FILES.meter), null) : null;
  return isObj(m) && m.v === 1 && isObj(m.tokens) && count(m.tokens.in) && count(m.tokens.out) ? m.tokens.in + m.tokens.out : null;
}

const turnTokens = (before, after) => (before !== null && after !== null && after > before ? after - before : 0);

/**
 * The feeds of the status part's trackers. Each tracker t ({rec, status}) gets t.feed and the keeper's own fields.
 * @param {object} ctx the shell context: send, extendState; ctx.feeds is set here
 * @param {{write: (t: object, line: object) => void, reply: (t: object, at: number) => string, tracker: (key: string) => object|undefined}} deps
 *   write adds a line to the orb's events.jsonl; reply gives the main agent's last message of the turn a Stop ended;
 *   tracker finds an open orb's tracker by its key
 * @returns {{open: Function, fold: Function, publish: Function, of: Function}}
 */
function createFeeds(ctx, deps) {
  if (!isObj(ctx) || !isObj(deps) || typeof deps.write !== 'function' || typeof deps.reply !== 'function' || typeof deps.tracker !== 'function') {
    throw new Error('The Plain feeds need the shell, a line writer, the replies and the trackers.');
  }
  const has = t => isObj(t) && isObj(t.feed);

  // The feed again from the end of the orb's saved lines.
  function open(t) {
    const dir = dirOf(t);
    if (!dir) return;
    t.feed = feedLib.rebuild(lastLines(path.join(dir, FILES.events), REPLAY_BYTES));
    t.feedSent = '';
    t.feedTokens = null;
  }

  // The summary and tokens of the turn a Stop ended, written after it and folded in.
  function summed(t, stop) {
    const line = feedLib.sumLine(stop, deps.reply(t, stop.t), turnTokens(t.feedTokens, meterTotal(dirOf(t))));
    if (!line) return;
    deps.write(t, line);
    t.feed = feedLib.fold(t.feed, line, t.status);
  }

  function fold(t, ev) {
    if (!has(t) || !isObj(ev)) return;
    if (ev.e === 'prompt') t.feedTokens = meterTotal(dirOf(t));
    t.feed = feedLib.fold(t.feed, ev, t.status);
    if (ev.e === 'stop') summed(t, ev);
  }

  // The newest part to the orb's page, when it changed; a refused event goes again on the next beat.
  function publish(t) {
    if (!has(t)) return;
    const part = feedLib.tail(t.feed), text = JSON.stringify(part);
    if (text !== t.feedSent && ctx.send(t.rec, 'feed', part) !== 0) t.feedSent = text;
  }

  const of = rec => { const t = isObj(rec) ? deps.tracker(rec.key) : null; return has(t) ? feedLib.wire(t.feed) : []; };
  if (typeof ctx.extendState === 'function') ctx.extendState(rec => (isObj(rec) && has(deps.tracker(rec.key)) ? { feed: of(rec) } : {}));
  ctx.feeds = { of };
  return { open, fold, publish, of };
}

module.exports = { createFeeds, meterTotal, REPLAY_BYTES };
