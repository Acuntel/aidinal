// The phone page's service worker. The shell (the page and the files it loads, none of which holds any data) is
// cached when the worker installs and served cache first, so the installed app opens even while the computer is
// asleep. Every /api request goes to the network only, gives up after 4 seconds and is never cached; when the network
// fails the page gets a 503, which it shows as Offline. Each state that comes back fine notes the time in IndexedDB,
// so a cold open can say when Covort was last seen. The event streams (the page's and an orb's terminal) and the mocks
// pass straight through. The phone listener writes the shell's version in place of __SHELL__, so a changed shell
// installs a new worker, which takes over at once; the page then reloads itself when no words would be lost
// (web/phone-update.js). A page from before that, which cannot, is known by the mark it does not send with its looks
// (lib/phone-view.js PAGE_HEADERS): the worker reloads it once, at most four pages a worker, so nothing can loop, and
// only when no words typed in it can be lost: while it is not seen, or at its first look after a quiet gap (it was
// away), never on the first look the worker hears of. The time of each old page's last look is kept in IndexedDB, as a
// phone stops an idle worker. The terminal's xterm files are in the shell, so its tab opens at once once installed.
'use strict';

const VERSION = '__SHELL__';
const CACHE_PREFIX = 'aidinal-phone-';
const CACHE = CACHE_PREFIX + VERSION;
const SHELL = Object.freeze(['/phone', '/phone.js', '/phone.webmanifest', '/phone-icon-180.png', '/icon.svg', '/x/copy.js', '/x/water.js', '/x/plain-model.js',
  '/x/phone-view.js', '/web/plain.js', '/web/plain-feed.js', '/web/phone-sheet.js', '/web/phone-term.js', '/web/phone-main.js', '/web/phone-update.js',
  '/web/phone-needs.js', '/web/phone-drops.js', '/web/phone-context.js', '/web/phone-settings-look.js', '/web/phone-settings.js', '/web/phone-new.js', '/web/phone-orb-tools.js',
  '/web/phone-helpers.js', '/web/phone-nav-look.js', '/web/phone-nav.js', '/x/xterm.js', '/x/xterm.css', '/web/phone-keys.js', '/x/xterm-links.js',
  '/web/grow.js', '/web/phone-compose.js', '/web/jump.js', '/web/phone-voice.js', '/web/phone-model-chip.js', '/web/phone-viewport.js', '/web/phone-term-text.js', '/web/phone-term-pick.js',
  '/web/phone-term-look.js', '/web/phone-term-box.js', '/web/phone-term-field.js', '/web/phone-attach.js', '/web/phone-term-size.js', '/web/phone-term-crop.js',
  '/web/phone-term-compose.js', '/web/phone-term-status.js']);
const PAGE_HEADER = 'x-aidinal-page';      // a page that reloads itself for a new shell sends this with its looks
const NUDGE_MOST = 4;                      // old pages one worker reloads, at most
const QUIET_MS = 90 * 1000;                // an old page that is seen looks every minute (and gives up in 4 s): a longer gap means it was away
const LOOKS_KEY = 'oldLooks';              // when each old page last looked, by its id, kept across the worker's restarts
const LOOKS_MOST = 8;
const nudged = new Set();
const FETCH_LIMIT_MS = 4000;
const STATE_PATH = '/api/phone/state';
const PASS_THROUGH = Object.freeze([/^\/api\/phone\/events$/, /^\/api\/phone\/mock\//, /^\/api\/phone\/orb\/[^/]+\/term$/]);
const DB = Object.freeze({ name: 'aidinal-phone', store: 'seen', key: 'lastOkAt' });
const OFFLINE_BODY = JSON.stringify({ error: 'Covort cannot be reached right now.' });

/**
 * What the worker does with a request: 'shell' (cache first), 'api' (network only, 4 s, never cached) or 'pass'
 * (left to the browser: other sites, anything but GET, the event stream, the mocks and every other path).
 * @param {{method: string, url: string, mode?: string}} request
 * @param {string} origin the worker's own origin
 * @returns {'shell'|'api'|'pass'}
 */
function kindOf(request, origin) {
  let url;
  try { url = new URL(request.url); } catch { return 'pass'; }
  if (url.origin !== origin || request.method !== 'GET') return 'pass';
  if (url.pathname.startsWith('/api/')) return PASS_THROUGH.some(re => re.test(url.pathname)) ? 'pass' : 'api';
  if (request.mode === 'navigate') return url.pathname === '/phone' ? 'shell' : 'pass';
  return SHELL.includes(url.pathname) ? 'shell' : 'pass';
}

/**
 * Whether a request comes from a phone page too old to reload itself for a new shell: a page's GET to /api (not a
 * navigation) without the mark a page that can sends.
 * @param {{method: string, url: string, mode?: string, headers?: {get: Function}}} request
 * @param {string} origin the worker's own origin
 * @returns {boolean}
 */
function fromOldPage(request, origin) {
  const h = request && request.headers;
  if (!h || typeof h.get !== 'function' || request.mode === 'navigate') return false;
  return kindOf(request, origin) === 'api' && !h.get(PAGE_HEADER);
}

/**
 * Whether the worker reloads an old page on this look: while it is not seen, or when it looks again after a quiet gap
 * (it was away, so nothing is being typed in it); never on the first look this worker hears of, as it may be in use.
 * @param {{last: number, now: number, hidden: boolean}} o last: when its look before this one came, 0 when none is known
 * @returns {boolean}
 */
function nudgeNow(o) {
  if (!o || typeof o !== 'object') return false;
  if (o.hidden === true) return true;
  return Number.isFinite(o.last) && o.last > 0 && Number.isFinite(o.now) && o.now - o.last >= QUIET_MS;
}

// The old page is reloaded from this worker's shell, once, when no words can be lost (nudgeNow); navigate() is not on
// every phone, and then it waits for its next cold open as before.
function nudge(event) {
  const id = event.clientId;
  if (!id || nudged.has(id) || nudged.size >= NUDGE_MOST) return;
  const now = Date.now();
  const phone = c => Boolean(c && c.type === 'window' && new URL(c.url).pathname === '/phone' && typeof c.navigate === 'function');
  const reload = ([last, client]) => {
    if (!phone(client) || nudged.has(id) || nudged.size >= NUDGE_MOST || !nudgeNow({ last, now, hidden: client.visibilityState === 'hidden' })) return null;
    nudged.add(id);
    return client.navigate(client.url);
  };
  event.waitUntil(Promise.all([swapLook(id, now), self.clients.get(id)]).then(reload).catch(() => null));
}

/** The cache key of a shell request: its path, without the query. */
function shellKey(request) {
  return new URL(request.url).pathname;
}

/** Old shells: every cache of this page but the one this worker filled. */
function staleCaches(names, current = CACHE) {
  return names.filter(n => typeof n === 'string' && n.startsWith(CACHE_PREFIX) && n !== current);
}

function offline() {
  return new Response(OFFLINE_BODY, { status: 503, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}

// One read-write turn in the page's IndexedDB store. use(store) starts the work and gives back what to answer once the
// turn is complete; any failure answers fallback.
function inStore(use, fallback) {
  return new Promise(resolve => {
    try {
      const open = indexedDB.open(DB.name, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(DB.store);
      open.onerror = () => resolve(fallback);
      open.onsuccess = () => {
        const db = open.result;
        try {
          const tx = db.transaction(DB.store, 'readwrite'), answer = use(tx.objectStore(DB.store));
          tx.oncomplete = () => { db.close(); resolve(answer()); };
          tx.onerror = () => { db.close(); resolve(fallback); };
        } catch { db.close(); resolve(fallback); }
      };
    } catch { resolve(fallback); }
  });
}

function saveSeen(at) {
  return inStore(store => { store.put(at, DB.key); return () => true; }, false);
}

// The newest looks only, each a page's id and a time.
const newestLooks = looks => Object.fromEntries(Object.entries(looks).filter(([, at]) => Number.isFinite(at)).sort((a, b) => b[1] - a[1]).slice(0, LOOKS_MOST));

// Notes an old page's look and answers when its look before this one came (0 when none is known, or the store failed).
function swapLook(id, at) {
  return inStore(store => {
    let last = 0;
    const req = store.get(LOOKS_KEY);
    req.onsuccess = () => {
      const looks = req.result && typeof req.result === 'object' && !Array.isArray(req.result) ? req.result : {};
      last = Number.isFinite(looks[id]) ? looks[id] : 0;
      store.put(newestLooks({ ...looks, [id]: at }), LOOKS_KEY);
    };
    return () => last;
  }, 0);
}

async function fromNetwork(event) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_LIMIT_MS);
  try {
    const res = await fetch(event.request, { signal: ctrl.signal, cache: 'no-store' });
    if (res.ok && new URL(event.request.url).pathname === STATE_PATH) event.waitUntil(saveSeen(Date.now()));
    return res;
  } catch {
    return offline();
  } finally {
    clearTimeout(timer);
  }
}

async function fromShell(event) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(shellKey(event.request), { ignoreSearch: true });
  if (hit) return hit;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_LIMIT_MS);
  try { return await fetch(event.request, { signal: ctrl.signal }); } catch { return offline(); } finally { clearTimeout(timer); }
}

function install(event) {
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(SHELL.map(at => new Request(at, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
}

function activate(event) {
  event.waitUntil(caches.keys()
    .then(names => Promise.all(staleCaches(names).map(n => caches.delete(n))))
    .then(() => self.clients.claim()));
}

function onFetch(event) {
  const kind = kindOf(event.request, self.location.origin);
  if (kind === 'api') {
    if (fromOldPage(event.request, self.location.origin)) nudge(event);
    event.respondWith(fromNetwork(event));
  } else if (kind === 'shell') event.respondWith(fromShell(event));
}

if (typeof module === 'object' && module !== null && typeof module.exports === 'object') {
  module.exports = { kindOf, fromOldPage, nudgeNow, shellKey, staleCaches, SHELL, CACHE, CACHE_PREFIX, VERSION, FETCH_LIMIT_MS, PASS_THROUGH, DB, PAGE_HEADER, NUDGE_MOST,
    QUIET_MS, LOOKS_KEY };
} else if (typeof self === 'object' && typeof self.addEventListener === 'function') {
  self.addEventListener('install', install);
  self.addEventListener('activate', activate);
  self.addEventListener('fetch', onFetch);
}
