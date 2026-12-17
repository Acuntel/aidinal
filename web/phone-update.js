// The phone keeping itself current (PF3). Its shell is served cache first (web/phone-sw.js), so a new shell reaches an
// open page only through a new worker, and an iPhone's home-screen app is seldom opened cold. When a new worker takes
// control of a page that already had one (controllerchange), the page reloads itself once: at once when nothing is held,
// else as soon as the held words are sent or emptied (the page calls check() after each paint, input and focus change,
// and it looks again every second while they hold it back, since a phone does not always say when a box lets go).
// held() is the page's own judgement: a box being typed in, or a reply or sheet box holding words. What is cheap to
// keep (the main orb's box, reply drafts, the open sheet, a terminal's one-line box by orb) goes to sessionStorage
// first and comes back once, after the reload (takeKept). The page also asks the worker to look for a new shell when it comes back to the foreground, when
// it is shown again from the back-forward cache, and every 10 minutes while it is seen. No loop: one reload a page, and
// none within 30 s of the last one, which waits those out instead. In a page this is window.AidinalPhoneUpdate; Node
// loads it with require, for tests on a made-up navigator and window.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneUpdate = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const EVERY_MS = 10 * 60 * 1000;      // a seen page asks for a new shell this often
  const HELD_MS = 1000;                 // while words hold a new shell back, it looks again this often
  const CALM_MS = 30 * 1000;            // after a reload for a new shell, none again for this long
  const KEPT_MS = 5 * 60 * 1000;        // what was kept is put back only this soon after
  const KEYS = Object.freeze({ reloaded: 'aidinal-phone-reloaded', kept: 'aidinal-phone-kept' });
  const MOST = Object.freeze({ say: 2000, draft: 4000, drafts: 30, id: 80, owner: 40, title: 200 });
  const LINE_ID = /^[A-Za-z0-9_-]{1,80}$/;

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const within = (v, most) => (typeof v === 'string' && v.length <= most ? v : '');
  const storeOf = win => { try { return isObj(win) && win.sessionStorage ? win.sessionStorage : null; } catch { return null; } };
  const NONE = Object.freeze({ watch() {}, check: () => false, pending: () => false, stop() {} });

  /**
   * Reloads the page once for a new shell, when no words would be lost.
   * @param {{win: Window, held: () => boolean, keep?: () => object|null, now?: () => number}} o held: whether words are
   *   held now; keep: what to put back after the reload ({say, drafts, sheet, lines})
   * @returns {{watch: (registration: Promise<object>|object) => void, check: () => boolean, pending: () => boolean, stop: () => void}}
   *   check() reloads now if a new shell waits and nothing is held, and says whether it did
   */
  function createUpdater(o) {
    if (!isObj(o) || !isObj(o.win) || typeof o.held !== 'function') throw new Error('The updater needs the page\'s window and a way to tell when words are held.');
    const { win } = o;
    const sw = isObj(win.navigator) && isObj(win.navigator.serviceWorker) ? win.navigator.serviceWorker : null;
    if (!sw || typeof sw.addEventListener !== 'function') return NONE;
    const doc = isObj(win.document) ? win.document : {};
    const now = typeof o.now === 'function' ? o.now : Date.now;
    const st = { had: Boolean(sw.controller), pending: false, reloading: false, reg: null, calm: 0, held: 0, stopped: false };
    const seen = () => doc.hidden !== true;

    function lookForShell() {
      if (!st.reg || typeof st.reg.update !== 'function') return;
      try { Promise.resolve(st.reg.update()).catch(() => { /* the next look tries again */ }); } catch { /* the next look tries again */ }
    }

    // How long until a reload may come again: 0 when none came in the last CALM_MS.
    function calmLeft() {
      const store = storeOf(win);
      const at = store ? Number(store.getItem(KEYS.reloaded)) : 0;
      const left = Number.isFinite(at) && at > 0 ? CALM_MS - (now() - at) : 0;
      return left > 0 ? left : 0;
    }

    function keepWords() {
      const store = storeOf(win);
      if (!store) return;
      try {
        store.setItem(KEYS.reloaded, String(now()));
        const kept = typeof o.keep === 'function' ? o.keep() : null;
        if (isObj(kept)) store.setItem(KEYS.kept, JSON.stringify({ ...kept, at: now() }));
      } catch { /* the words are only not kept */ }
    }

    // Held words: look again in a second, as well as on the page's own events, which a phone does not always send.
    function later() {
      if (!st.held) st.held = win.setTimeout(() => { st.held = 0; check(); }, HELD_MS);
      return false;
    }

    function check() {
      if (!st.pending || st.reloading || st.stopped) return false;
      if (o.held()) return later();
      const left = calmLeft();
      if (left) {
        if (!st.calm) st.calm = win.setTimeout(() => { st.calm = 0; check(); }, left);
        return false;
      }
      st.reloading = true;
      keepWords();
      win.location.reload();
      return true;
    }

    const onChange = () => { if (!st.had) { st.had = true; return; } st.pending = true; check(); };
    const onSeen = () => { if (!seen()) return; lookForShell(); check(); };
    const onShow = e => { if (isObj(e) && e.persisted === true) onSeen(); };
    sw.addEventListener('controllerchange', onChange);
    if (typeof doc.addEventListener === 'function') doc.addEventListener('visibilitychange', onSeen);
    if (typeof win.addEventListener === 'function') win.addEventListener('pageshow', onShow);
    const every = win.setInterval(() => { if (seen()) lookForShell(); }, EVERY_MS);

    return {
      watch(registration) { Promise.resolve(registration).then(r => { st.reg = isObj(r) ? r : null; }, () => { st.reg = null; }); },
      check,
      pending: () => st.pending,
      stop() {
        st.stopped = true;
        win.clearInterval(every);
        if (st.calm) win.clearTimeout(st.calm);
        if (st.held) win.clearTimeout(st.held);
        if (typeof sw.removeEventListener === 'function') sw.removeEventListener('controllerchange', onChange);
        if (typeof doc.removeEventListener === 'function') doc.removeEventListener('visibilitychange', onSeen);
        if (typeof win.removeEventListener === 'function') win.removeEventListener('pageshow', onShow);
      },
    };
  }

  // An open sheet that may come back: your orb's or the main orb's, with its tab. A mock's key ends with its page.
  function sheetOf(v) {
    if (!isObj(v) || !['orb', 'main'].includes(v.kind) || !LINE_ID.test(str(v.id))) return null;
    return { kind: v.kind, id: v.id, ...(v.kind === 'orb' ? { owner: within(v.owner, MOST.owner) } : {}), title: within(v.title, MOST.title), tab: v.tab === 'term' ? 'term' : 'plain' };
  }

  // Words by id (a reply's line, or a terminal's orb): a safe id each, none longer than a box takes, at most 30.
  const draftsOf = v => Object.fromEntries((isObj(v) ? Object.entries(v) : [])
    .filter(([id, text]) => LINE_ID.test(id) && typeof text === 'string' && text.length <= MOST.draft).slice(0, MOST.drafts));

  /**
   * What was kept before the last reload for a new shell, taken once: the main orb's box, reply drafts, the open sheet
   * and the words in a terminal's one-line box by orb (lines), each checked; null when nothing fresh was kept.
   * @param {Window} win
   * @param {number} now ms
   * @returns {{say: string, drafts: object, sheet: object|null, lines: object}|null}
   */
  function takeKept(win, now) {
    const store = storeOf(win);
    if (!store) return null;
    let raw = null;
    try { raw = store.getItem(KEYS.kept); store.removeItem(KEYS.kept); } catch { return null; }
    let v = null;
    try { v = JSON.parse(str(raw)); } catch { return null; }
    if (!isObj(v) || !Number.isFinite(v.at) || now - v.at > KEPT_MS || now < v.at - KEPT_MS) return null;
    return { say: within(v.say, MOST.say), drafts: draftsOf(v.drafts), sheet: sheetOf(v.sheet), lines: draftsOf(v.lines) };
  }

  return Object.freeze({ createUpdater, takeKept, EVERY_MS, HELD_MS, CALM_MS, KEPT_MS, KEYS });
}));
