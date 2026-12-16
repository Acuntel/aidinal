// page-safe
// What the phone says about its connection: Online, Offline with when Covort was last seen, Pair this phone, or Wait,
// from the last answer the state route gave and when one last came back fine. The page and its service worker both use
// it, so a cold open with the computer asleep says the same as a page that lost the connection. Pure functions of data;
// in a page this is window.AidinalPhoneView.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneView = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const FETCH_LIMIT_MS = 4000;                  // every request the phone makes gives up after this long
  const RETRY_FIRST_MS = 2000;
  const RETRY_MOST_MS = 30000;
  const WAIT_MS = 60000;                        // a 429 means a minute of waiting
  const MINUTE_MS = 60 * 1000;
  const HOUR_MS = 60 * MINUTE_MS;
  const DAY_MS = 24 * HOUR_MS;
  // No answer at all (0), and what tailscale serve or a proxy says when Covort is not there behind it.
  const OFFLINE = Object.freeze([0, 502, 503, 504]);
  const SAY = Object.freeze({
    never: 'Not seen yet.',
    now: 'Last seen less than a minute ago.',
  });
  // Sent with every look the page takes: a page that reloads itself for a new shell says so, and the worker reloads a
  // page too old to (web/phone-sw.js, PAGE_HEADER).
  const PAGE_HEADERS = Object.freeze({ 'x-aidinal-page': 'reloads-itself' });

  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const counted = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  /**
   * When Covort last answered, as one sentence: 'Last seen 4 minutes ago.'
   * @param {number} at ms when the state last came back fine, or 0 when it never did
   * @param {number} now ms
   * @returns {string}
   */
  function lastSeenText(at, now) {
    if (!isNum(at) || at <= 0) return SAY.never;
    const gone = (isNum(now) ? now : at) - at;
    if (gone < MINUTE_MS) return SAY.now;
    if (gone < HOUR_MS) return `Last seen ${counted(Math.floor(gone / MINUTE_MS), 'minute', 'minutes')} ago.`;
    if (gone < DAY_MS) return `Last seen ${counted(Math.floor(gone / HOUR_MS), 'hour', 'hours')} ago.`;
    return `Last seen ${counted(Math.floor(gone / DAY_MS), 'day', 'days')} ago.`;
  }

  /** How long to wait before trying again after this many failures in a row: 2, 4, 8 and 16 s, then 30 s. */
  function retryAfter(failures) {
    const n = isNum(failures) && failures > 0 ? Math.floor(failures) : 0;
    return n ? Math.min(RETRY_MOST_MS, RETRY_FIRST_MS * 2 ** Math.min(n - 1, 8)) : 0;
  }

  /**
   * What the phone shows after an answer from the state route.
   * @param {{lastOkAt?: number, now?: number, failures?: number, httpStatus?: number}} facts httpStatus 0 means no
   *   answer came (the network failed or the 4 s limit passed)
   * @returns {{state: 'online'|'offline'|'pair'|'wait'|'error', lastSeen: string, retryMs: number}}
   */
  function decide(facts) {
    const f = facts !== null && typeof facts === 'object' ? facts : {};
    const status = isNum(f.httpStatus) ? f.httpStatus : 0;
    const lastSeen = lastSeenText(f.lastOkAt, f.now);
    if (status >= 200 && status < 300) return { state: 'online', lastSeen, retryMs: 0 };
    if (status === 401) return { state: 'pair', lastSeen, retryMs: 0 };
    if (status === 429) return { state: 'wait', lastSeen, retryMs: WAIT_MS };
    const retryMs = retryAfter(Math.max(1, isNum(f.failures) ? f.failures : 1));
    return { state: OFFLINE.includes(status) ? 'offline' : 'error', lastSeen, retryMs };
  }

  return Object.freeze({ decide, lastSeenText, retryAfter, FETCH_LIMIT_MS, OFFLINE, SAY, PAGE_HEADERS });
}));
