// The look of the remote's navigation (web/phone-nav.js, briefs/RM.md D8 and D9), in the phone's own finish: the round
// Settings button, the New tile's hollow ring, the read-only Settings rows a page shows without the Settings page, and
// from 760 px two panes, the column on the left and the open sheet (or the main orb) docked on the right, with the orbs
// as a list. Dark glass, Georgia names, the system face for words, Consolas for numbers; reduced motion is honoured.
// style(doc) puts it in the page once. In a page this is window.AidinalPhoneNavLook; Node loads it with require, for tests.
(function expose(root, build) {
  'use strict';
  const api = build();
  if (typeof module === 'object' && module !== null && typeof module.exports === 'object') module.exports = api;
  if (root && (typeof module !== 'object' || typeof window === 'object')) root.AidinalPhoneNavLook = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';
  const STYLE_ID = 'aidinal-phone-nav';
  const W = '.app[data-layout="wide"]', OPEN = `body:not(.has-sheet) ${W}`, SHUT = `body.has-sheet ${W}`, EASE = 'cubic-bezier(.2,.9,.25,1)';
  const CSS = [
    `.top .space { margin-left:auto; } .orbs-wrap > .empty { margin:14px var(--side-r) 10px var(--side-l); } .orbs-wrap > .rm-start { margin:0 0 16px var(--side-l); }`,
    `.rm-gear { flex:none; display:grid; place-items:center; width:44px; height:44px; padding:0; border-radius:50%; border:1px solid var(--edge); color:var(--soft);
      background:radial-gradient(120% 120% at 30% 18%, #1c2a25, var(--panel) 62%); box-shadow:0 6px 14px -9px #000, inset 0 1px 0 #ffffff10; transition:color .2s ease, transform .25s ${EASE}; }`,
    `.rm-gear svg { width:21px; height:21px; } .rm-gear:active { transform:scale(.93); color:var(--text); } body.has-sheet .rm-gear { color:var(--mint); border-color:#4d6b5b; }`,
    `.drop.rm-new { display:grid; place-items:center; } .rm-ring { display:grid; place-items:center; width:56px; height:56px; border-radius:50%; border:1.5px solid #3e5a4b; color:var(--mint);
      background:radial-gradient(70% 70% at 34% 28%, #c2efd01c, #c2efd005 58%, transparent 72%); box-shadow:inset 0 1px 0 #ffffff14, inset 0 -6px 12px -8px #000, 0 7px 8px -6px #040e17cc;
      transition:border-color .2s ease, transform .25s ${EASE}; } .rm-ring svg { width:20px; height:20px; } .rm-new:active .rm-ring { transform:scale(.94); border-color:var(--mint); }`,
    `.rm-new-orb .name { color:var(--muted); } .is-remote .rm-said { margin:14px 2px 0; font-size:14px; } .is-remote .rm-said + .btn { margin-top:12px; align-self:flex-start; }`,
    // an orb's model shows once, on its chip; a teammate's orb has no chip and keeps its line with its owner and model
    `.sheet:has(.rmt-chip) > .sheet-meta { display:none; } .sheet:has(.rmt-chip) > .hp-entry { margin-bottom:12px; }`,
    `.rm-groups { position:sticky; top:0; z-index:2; display:flex; gap:4px; margin:0 -16px 14px; padding:3px 16px 10px; overflow-x:auto; scrollbar-width:none;
      background:linear-gradient(var(--bg) 80%, #0a0f0e00); } .rm-groups::-webkit-scrollbar { display:none; }`,
    `.rm-group { flex:none; min-height:40px; padding:0 15px; border:1px solid var(--line); border-radius:20px; background:var(--panel); color:var(--muted); font:600 14px/1 "Segoe UI", system-ui, sans-serif; }
      .rm-group[aria-selected="true"] { color:var(--text); background:#1b2923; border-color:#34493f; box-shadow:0 2px 6px -1px #00000099; }`,
    `.rm-section { margin:0 0 22px; } .rm-section h3 { margin:0 0 4px; font:normal 18px/1.3 Georgia, serif; letter-spacing:-.01em; } .rm-section > .muted { margin:0 0 8px; font-size:13.5px; }
      .rm-section dl { margin:0; } .rm-row { display:grid; grid-template-columns:1fr auto; gap:2px 14px; align-items:center; min-height:48px; padding:10px 0; border-bottom:1px solid var(--line); }
      .rm-row dt { color:var(--text); } .rm-row dd { margin:0; color:var(--soft); text-align:right; overflow-wrap:anywhere; } .rm-row .muted { grid-column:1 / -1; margin:0; font-size:13px; }`,
    // two panes: the column on the left; the open sheet, or with none the main orb, docked on the right (D9)
    `${W} { --rm-max:1280px; --rm-left:clamp(360px, 31vw, 420px); --rm-gut:24px; --rm-edge:max(0px, calc((100vw - var(--rm-max)) / 2));
      --rm-pane:calc(var(--rm-edge) + var(--rm-left) + 2 * var(--rm-gut)); width:calc(var(--rm-left) + 2 * var(--rm-gut)); margin-left:var(--rm-edge); padding:20px var(--rm-gut) 24px; }
      html:has(${W}) body.has-sheet { overflow:auto; }`,
    `${W} .sheet, ${OPEN} > [data-part="chat"] { position:fixed; z-index:20; top:16px; bottom:16px; left:var(--rm-pane); right:calc(var(--rm-edge) + 16px); border:1px solid var(--line);
      border-radius:22px; background:linear-gradient(180deg, #101a17, #0b1110 42%); box-shadow:0 28px 60px -34px #000, 0 10px 24px -18px #000c, inset 0 1px 0 #ffffff0c; }
      ${W} .sheet { --sheet-pt:6px; --sheet-px:24px; --sheet-cover:#0f1816; padding:var(--sheet-pt) var(--sheet-px) 18px; overflow-y:auto; } ${W} .rm-groups { margin:0 -24px 14px; padding:3px 24px 10px; background:linear-gradient(#0f1816 80%, #0f181600); }`,
    // the main orb's bar (PY decision 8) spans the right pane at its foot, in the pane's own glass; the pane keeps room for it
    `${OPEN} > [data-part="chat"] { display:flex; flex-direction:column; padding:6px 24px calc(var(--bar-h, 72px) + 12px); overflow:hidden; } ${OPEN} .main-card { flex:1 1 auto; min-height:0; }
      ${OPEN} .main-panel { flex:1 1 0; min-height:0; } ${OPEN} > [data-part="composer"] { position:fixed; z-index:21; left:calc(var(--rm-pane) + 1px); right:calc(var(--rm-edge) + 17px);
      bottom:17px; margin:0; padding:8px; border-radius:0 0 21px 21px; background:rgb(11 17 16 / .88); }`,
    // an orb sheet's bar reaches the pane's rounded foot; with its box focused and the keyboard up the pane holds the visible part
    `${W} .sheet:has(> .tell-bar):not(:has(> .term-panel)) { padding-bottom:0; }
      html[data-keyboard="open"] ${W} .sheet:has(> .tell-bar .composer:focus-within) { top:calc(var(--vvtop, 0px) + 16px); bottom:auto; height:calc(var(--vvh, 100dvh) - 32px); }`,
    // a docked Terminal sheet, and the main orb docked with its terminal, never scroll (clip is no scroll container, so no
    // caret reveal can move them) and hold the visible part while typed in with the keyboard up; the main orb's card stays
    // in its pane, never fixed, so the terminal's columns never change with the keyboard (TD 8). With the keyboard down the
    // sheet's top and bottom (16 px) set its height, never the page's whole height, so its foot stays on the screen.
    `${W} .sheet:has(.term-panel) { overflow:hidden; overflow:clip; height:auto; }
      html[data-keyboard="open"] ${W} .sheet:has(.term-panel) { top:calc(var(--vvtop, 0px) + 16px); bottom:auto; height:calc(var(--vvh, 100dvh) - 32px); }
      ${OPEN} > [data-part="chat"]:has(.term-panel) { overflow:hidden; overflow:clip; }
      html[data-keyboard="open"] ${OPEN} > [data-part="chat"]:has(.term-view:focus-within) { top:calc(var(--vvtop, 0px) + 16px); bottom:auto; height:calc(var(--vvh, 100dvh) - 32px); }`,
    // the keyboard covers the home indicator and the home bar is away on Terminal: the pane keeps 8 px at its foot, as a
    // sheet does, and the card keeps the top it has with the keyboard down, so its title, chip and Open never move; on a
    // short pane (sideways, about 158 px) the status line under the box steps aside with the tabs, and the main orb's
    // head gives up its margin under it (its top stays where it was), so the box stays inside the terminal's frame
    `html[data-keyboard="open"] ${OPEN} > [data-part="chat"]:has(.term-view:focus-within) { padding-bottom:8px; }
      html[data-keyboard="open"] ${OPEN} .main-card:has(.term-view:focus-within) { padding-bottom:0; }
      html[data-room="short"] :is(${W} .sheet, ${OPEN} > [data-part="chat"]) .term-status { display:none; } html[data-room="short"] ${OPEN} > [data-part="chat"] .main-head { margin-bottom:0; }`,
    `${SHUT} > [data-part="composer"], ${SHUT} [data-part="chat"] :is(.tabs, .main-panel, .main-note) { display:none; } ${SHUT} > [data-part="chat"] { flex:none; }`,
    // the orbs as a list down the left: drop, name, count; the one docked on the right marked
    `${W} .orbs-wrap { --side-l:0px; --side-r:0px; margin:12px 0 0; } ${W} .orbs { flex-direction:column; gap:2px; padding:6px 0 12px; overflow:visible; scroll-snap-type:none; }
      ${W} .orb { position:relative; display:grid; grid-template-columns:56px minmax(0, 1fr) auto; align-items:center; column-gap:14px; padding:2px 10px 2px 6px; border-radius:16px;
      transition:background-color .2s ease; } ${W} .orb:hover { background:#ffffff07; } ${W} .orb .drop { margin:4px 0; } ${W} .orb .count { margin:0; } ${W} .owner { top:40px; left:34px; }
      ${W} .orb .name { max-width:none; padding:0; font-size:15.5px; text-align:left; color:var(--text); } ${W} .rm-new-orb .name { color:var(--muted); }`,
    `${Array.from({ length: 24 }, (_, i) => `${W}[data-rm-orb="${i}"] .orb:has(> .drop[data-orb="${i}"])`).join(', ')} { background:#c2efd00c; box-shadow:inset 0 0 0 1px #c2efd026; }`,
    // the chip beside a docked sheet's title (PZ decision 16) drops its words as on a phone of the pane's width: the pane
    // holds 474 px less than the window (the column, its gutters, the pane's edge and padding), so a window up to 953 px
    // is a phone up to 511, and one up to 781 a phone up to 339, where only the dot and the chevron show; the main orb's
    // as an own orb's, so its name is never cut for the word. By the window's width, never a container's, so neither the
    // bar nor the title group becomes a stacking context.
    `@media (max-width:953px) { ${W} .sheet-title .rmt-clabel { display:none; } }
      @media (max-width:781px) { ${W} .sheet-title .rmt-clabel, ${W} .sheet-title .rmt-cname { display:none; } }`,
    `@media (prefers-reduced-motion: reduce) { .rm-gear, .rm-ring, ${W} .orb { transition:none; } }`,
  ].join('\n');

  /**
   * The navigation's styles, put in the page once.
   * @param {Document} doc
   */
  function style(doc) {
    if (!doc || typeof doc !== 'object' || typeof doc.createElement !== 'function' || !doc.head || doc.getElementById(STYLE_ID)) return;
    const el = doc.createElement('style');
    el.id = STYLE_ID;
    el.textContent = CSS;
    doc.head.append(el);
  }

  return Object.freeze({ style, CSS, STYLE_ID });
}));
