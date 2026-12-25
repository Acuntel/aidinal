// The main orb on the phone's home (PF3): its orange ring and name, which open it full screen (web/phone-sheet.js, the
// same tabs there), then its two tabs right there, Plain and Terminal, as the computer's main orb has them. Plain is its
// feed inline: what you said, its steps folded as on the computer, its answers whole with their links, Earlier above,
// from the feed route (the state's chat until it answers), with the small jiggling drop at its foot while it works and
// never a word that says so. Terminal is a slot the page puts its live terminal in, typed straight into (web/phone-term.js). The
// box at the foot of the page texts it, as before. mainHtml is pure. createDrop runs in a page: the one drop of water
// (web/plain-feed.js createLoader, Jiggle 0.4, still under reduced motion), kept across repaints and put in the slot
// of the Plain that shows, in its orb's colour. While memory is low on the computer the card opens with that line and how
// much waits (CTX decision 12), read-only: a paired device never lets held work run. createPeek keeps a sliver of the home's panel from showing between its
// tabs and the page's box. With the remote, the main orb's model chip sits right beside its name, with Open at the row's end
// (the page hands mainHtml the model chip module's drawing, PX decision 3, PZ decision 17). In a page this is
// window.AidinalPhoneMain; Node loads it with require.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const need = (name, file) => (root && root[name] && typeof root[name] === 'object' ? root[name] : hasModule && typeof require === 'function' ? require(file) : null);
  const deps = { feedPage: need('AidinalPlainFeed', './plain-feed.js'), sheetPage: need('AidinalPhoneSheet', './phone-sheet.js') };
  if (!deps.feedPage || !deps.sheetPage) throw new Error('The home\'s main orb needs /web/plain-feed.js and /web/phone-sheet.js, so load them first.');
  const api = build(deps);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneMain = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(deps) {
  'use strict';
  const { feedPage, sheetPage } = deps;
  const { MAIN, MAIN_COLOR } = sheetPage;

  const JIGGLE = 0.4;              // Brady's default, as every orb's water
  const COLOR = /^#[0-9a-f]{6}$/i;
  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const WORDS = Object.freeze({
    label: 'The main orb', mainOrb: 'Main orb', open: 'Open', openSay: 'Open the main orb full screen', notRunning: 'The main orb is not running.',
    queued: sheetPage.WORDS.queued,
  });
  // Two arrows apart: it opens full screen.
  const EXPAND = '<svg class="go" viewBox="0 0 14 14" aria-hidden="true"><path d="M8.3 1.9h3.8v3.8M12.1 1.9 8.2 5.8M5.7 12.1H1.9V8.3M1.9 12.1l3.9-3.9" fill="none" '
    + 'stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);

  // Memory is low on the computer: one status line, its sizes and its count in Consolas, an orange dot, no button.
  const SIZE = /(\d+(?:\.\d+)? GB)/;
  const sized = text => esc(text).split(SIZE).map((part, i) => (i % 2 ? `<span class="num">${part}</span>` : part)).join('');
  function memoryHtml(s) {
    const m = isObj(s.memory) ? s.memory : null;
    if (!m || !str(m.say)) return '';
    const [n, ...rest] = str(m.waiting).split(' ');
    const count = m.waiting ? ` <span style="color:#ffc79a;white-space:nowrap"><span class="num">${esc(n)}</span> ${esc(rest.join(' '))}</span>` : '';
    return '<p class="main-mem" role="status" style="display:flex;align-items:flex-start;gap:10px;margin:0 0 14px;padding:10px 13px 11px;border-radius:12px;'
      + 'border:1px solid rgba(255,138,31,.32);background:rgba(255,138,31,.07);color:#efe3d7;font-size:14px;line-height:1.45">'
      + '<i class="dot" aria-hidden="true" style="--c:var(--orange);margin-top:6.5px"></i>'
      + `<span>${sized(m.say)}${count}</span></p>`;
  }

  const nameHtml = () => `<i class="main-ring" aria-hidden="true"></i><span class="main-name">${WORDS.mainOrb}</span>`;
  const openHtml = () => `<button type="button" class="main-open" data-act="main" aria-label="${WORDS.openSay}">${nameHtml()}`
    + `<span class="main-go">${WORDS.open}${EXPAND}</span></button>`;
  // With the model chip (PZ decision 17): the ring and name (the one named button), the chip right beside it, and Open at
  // the row's end, a second place for a finger that screen readers and keyboards skip.
  const headHtml = chip => `<div class="main-head"><button type="button" class="main-open" data-act="main" aria-label="${WORDS.openSay}">${nameHtml()}</button>`
    + `${chip}<span class="main-go" data-act="main" aria-hidden="true">${WORDS.open}${EXPAND}</span></div>`;

  /**
   * The home's main orb: its ring and name, which open it full screen, its Plain and Terminal tabs, and the open tab's
   * panel; with no main orb, one sentence. Pure.
   * @param {object|null} s the state from /api/phone/state
   * @param {{tab?: 'plain'|'term', mainFeed?: object|null, feed?: object|null}} u what the page holds: the tab used last
   *   and the main orb's feed from its route
   * @param {{chip?: string}} [more] chip: the model chip's HTML, beside the name
   * @returns {string}
   */
  function mainHtml(s, u, more = {}) {
    if (!isObj(s)) return '';
    const ui = isObj(u) ? u : {};
    if (!sheetPage.mainRuns(s)) {
      const say = str(isObj(s.main) ? s.main.say : '') || WORDS.notRunning;
      return `<section class="chat main-card is-off" aria-label="${WORDS.label}">${memoryHtml(s)}<p class="main-off"><i class="main-ring" aria-hidden="true"></i>`
        + `<span class="main-name">${WORDS.mainOrb}</span></p><p class="muted">${esc(say)}</p></section>`;
    }
    const tab = ui.tab === 'term' ? 'term' : 'plain';
    const panel = tab === 'term' ? sheetPage.termHtml(MAIN, 'home', 'main-panel') : sheetPage.mainPlainHtml(s, ui, { scope: 'home', cls: 'main-panel' });
    const queued = Number(s.queued) > 0 ? `<p class="main-note" role="status">${WORDS.queued}</p>` : '';
    const chip = isObj(more) ? str(more.chip) : '';
    return `<section class="chat main-card" aria-label="${WORDS.label}">${memoryHtml(s)}${chip ? headHtml(chip) : openHtml()}${sheetPage.tabsHtml(tab, 'home', 'main-tab')}${panel}${queued}</section>`;
  }

  // ---------- in a page: the drop ----------

  const NO_DROP = Object.freeze({ canvas: null, place() {}, running: () => false });

  /**
   * The one drop of water at the foot of the Plain that shows: kept across repaints, moved into the slot drawn now.
   * @param {{win: Window, doc: Document, water: object|null, still?: () => boolean}} o water: lib/water.js; still:
   *   whether the person asked for reduced motion
   * @returns {{canvas: HTMLCanvasElement|null, place: (slot: HTMLElement|null, visible?: boolean) => void, running: () => boolean}}
   *   place(null) takes it out; visible false stops its frames
   */
  function createDrop(o) {
    const x = isObj(o) ? o : {};
    const { win, doc, water } = x;
    const ready = isObj(win) && isObj(doc) && typeof doc.createElement === 'function' && isObj(water) && typeof win.requestAnimationFrame === 'function';
    if (!ready) return NO_DROP;
    const canvas = doc.createElement('canvas');
    canvas.className = 'fd-drop';
    canvas.setAttribute('aria-hidden', 'true');
    let color = MAIN_COLOR;
    const loader = feedPage.createLoader({ canvas, water, color: () => color, still: typeof x.still === 'function' ? x.still : () => false, jiggle: () => JIGGLE,
      raf: cb => win.requestAnimationFrame(cb), caf: id => win.cancelAnimationFrame(id), dpr: () => win.devicePixelRatio || 1 });
    return {
      canvas,
      place(slot, visible = true) {
        if (!isObj(slot) || typeof slot.append !== 'function') {
          if (canvas.parentNode) canvas.remove();
          loader.set(false);
          return;
        }
        const named = isObj(slot.dataset) ? str(slot.dataset.color) : '';
        color = COLOR.test(named) ? named : MAIN_COLOR;
        if (canvas.parentNode !== slot) slot.append(canvas);
        loader.set(visible === true);
      },
      running: () => loader.running(),
    };
  }

  // ---------- in a page: no sliver under the box ----------

  // Less of the home's panel than this above the box reads as a cut line: the panel's top fade (18 px), one line (22 px)
  // and the part of the box's own fade above it (14 px).
  const PEEK_PX = 56;
  const NO_PEEK = Object.freeze({ watch() {} });

  /**
   * Keeps a sliver of the home's panel from showing between its tabs and the page's box, as on a cold open with Needs
   * you above it: while less than PEEK_PX of it is above the box it is drawn clear (main-peek), and it shows as soon as
   * the page scrolls to it. One look a frame on scroll and resize, and one each time the page is drawn (watch).
   * @param {{win: Window}} o
   * @returns {{watch: (panel: HTMLElement|null, box: HTMLElement|null) => void}} watch: the panel and the box on the page now
   */
  function createPeek(o) {
    const win = isObj(o) ? o.win : null;
    if (!isObj(win) || typeof win.addEventListener !== 'function' || typeof win.requestAnimationFrame !== 'function') return NO_PEEK;
    let panel = null, box = null, frame = 0;
    const placed = el => isObj(el) && typeof el.getBoundingClientRect === 'function';
    const measure = () => {
      frame = 0;
      if (!placed(panel) || !placed(box) || !isObj(panel.classList)) return;
      const room = box.getBoundingClientRect().top - panel.getBoundingClientRect().top;
      panel.classList.toggle('main-peek', room > 0 && room < PEEK_PX);
    };
    const soon = () => { if (!frame) frame = win.requestAnimationFrame(measure); };
    win.addEventListener('scroll', soon, { passive: true });
    win.addEventListener('resize', soon);
    return { watch(next, under) { panel = next || null; box = under || null; measure(); } };
  }

  return Object.freeze({ mainHtml, createDrop, createPeek, WORDS, JIGGLE, PEEK_PX });
}));
