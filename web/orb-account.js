// The open orb's account, wired to its page (orb.html): the pill at the right of the foot, which says the account the
// orb uses, and the menu of accounts it opens upward. The accounts part's doors give the account, the menu and the
// usage lines, which web/viewer.js draws; each person's dot is their own colour. A switch is the accounts part's to make
// (it restarts the orb and resumes once): this only asks for it, closes the menu, as a menu does, and says what the
// switch did in the orb's own line. The doors are asked again every minute while the orb is open. A menu taller than
// the room under Plain and Terminal covers them, and they step aside while it does (menu-over).
// In a page this is window.AidinalOrbAccount (it uses window.AidinalViewerPage, so /web/viewer.js loads first); Node
// loads it with require, and the tests give it a made-up page.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const api = build();
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalOrbAccount = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const ACCOUNT_MS = 60000;                       // the doors are asked again this often while the orb is open
  const TIMERS = Object.freeze({ set: (fn, ms) => setTimeout(fn, ms), clear: t => clearTimeout(t) });
  const FRESH = Object.freeze({ accounts: null, usage: null, people: [], limits: false });

  const canWire = o => Boolean(o) && typeof o === 'object' && Boolean(o.doc) && typeof o.doc.querySelector === 'function'
    && Boolean(o.view) && typeof o.view.accountPill === 'function' && typeof o.call === 'function';

  /**
   * Wires the account pill (#acct) and its menu (#acwrap) on the orb's page.
   * @param {{doc: object, call: Function, view: object, local: () => boolean, open: () => boolean, me: () => object|null,
   *   tell: (text: string, cls: string) => void, changed: () => void, timers?: {set: Function, clear: Function}}} o doc the
   *   page's document; call the door call; view web/viewer.js; local whether the orb's model is local (no account); open
   *   whether the orb is open; me this person; tell the orb's own line; changed heard when the pill comes or goes
   * @returns {{load: () => Promise<void>, close: () => void, menuOpen: () => boolean}}
   * @throws {Error} when there is no page to wire
   */
  function createAccount(o) {
    if (!canWire(o)) throw new Error('The account pill needs its page, its doors and web/viewer.js.');
    const d = o.doc, $ = s => d.querySelector(s), view = o.view, timers = o.timers || TIMERS;
    const ask = (fn, fallback) => (typeof fn === 'function' ? fn() : fallback);
    let acct = FRESH, timer = 0;
    const menuOpen = () => !$('#acwrap').hidden;

    // A menu taller than the room under Plain and Terminal covers them, and they step aside while it does.
    function over() {
      const on = menuOpen();
      d.body.classList.toggle('menu-open', on);
      d.body.classList.toggle('menu-over', on && $('#acwrap').getBoundingClientRect().top < $('.views').getBoundingClientRect().bottom);
    }
    // Open, the menu shows the accounts with the keyboard on the ticked one; Limits closes with it, so each open has room.
    function setMenu(open) {
      if (!view.menuShow($('#acwrap'), $('#acct'), open ? view.accountMenu(acct) : '')) acct = { ...acct, limits: false };
      over();
    }
    function paint() {
      const pill = $('#acct'), html = ask(o.local, true) ? '' : view.accountPill(acct), had = d.body.classList.contains('has-account');
      pill.innerHTML = html; pill.hidden = !html; d.body.classList.toggle('has-account', Boolean(html));
      if (!html) setMenu(false); else if (menuOpen()) { $('#acwrap').innerHTML = view.accountMenu(acct); over(); }
      if (had !== Boolean(html) && typeof o.changed === 'function') o.changed();
    }
    // The doors' answers, each account's dot its owner's colour, asked again every minute while the orb is open.
    async function load() {
      timers.clear(timer);
      if (!ask(o.local, true)) {
        acct = { ...acct, ...(await view.accountAnswers(o.call, ask(o.me, null))) };
        timer = timers.set(() => (ask(o.open, false) ? load() : undefined), ACCOUNT_MS);
      }
      paint();
    }
    const say = (text, cls) => { if (text && typeof o.tell === 'function') o.tell(text, cls); };
    const backToPill = () => { setMenu(false); $('#acct').focus(); };
    // A pick closes the menu, as a menu does, and what the switch did is said in the orb's own line, not in the menu.
    async function pick(e) {
      if (e.target.closest('[data-act="limits"]')) {
        acct = { ...acct, limits: !acct.limits }; paint();
        const limits = $('#acwrap [data-act="limits"]');
        if (limits) limits.focus();
        return;
      }
      const b = e.target.closest('[data-account]');
      if (!b || b.disabled) return;
      if (b.getAttribute('aria-checked') === 'true') { backToPill(); return; }
      const a = await o.call('orb.switchAccount', { account: b.dataset.account });
      backToPill(); say(view.switchSaid(a), a && a.ok === true ? 'on' : 'bad');
      await load();
    }

    $('#acct').addEventListener('click', () => { if (menuOpen()) { setMenu(false); return undefined; } setMenu(true); return load(); });
    $('#acwrap').addEventListener('click', pick);
    // As a menu: Escape closes it, and Up and Down move between the accounts that can be picked.
    $('#acwrap').addEventListener('keydown', e => { if (view.menuKey(e, $('#acwrap'), d.activeElement) === 'close') backToPill(); });
    d.addEventListener('pointerdown', e => { if (menuOpen() && !e.target.closest('#acwrap, #acct')) setMenu(false); }, true);
    return { load, close: () => setMenu(false), menuOpen };
  }

  return Object.freeze({ ACCOUNT_MS, createAccount });
}));
