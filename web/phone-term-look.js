// The phone terminal's own look for what PY added (PY decisions 2 to 7), put in the page once with style(doc), after
// phone.html's own rules, so where it overrides one of them (the dock's order, the microphone's margin, the helpers'
// layer, the Jump button's layer, xterm's own scroll bar) it wins at equal specificity. What it draws: the text layer over xterm's rows, its
// words transparent until a selection opens and then an opaque snapshot in the box's ground, its selection in the system's
// own highlight, its scroll bar hidden as xterm's is, and a swipe right left to the page while a key wait is up; the caret, a
// 2 px mint bar that blinks in whole steps (on half a second, off half a second), solid just after a key and steady
// under reduced motion, above the text layer with the patch that hides Claude Code's own block caret under it; the dock
// in the terminal's bottom line at the right, the + (a thin ring, quieter than the microphone, 36 px drawn in a 44 px
// hit area) then the microphone, 8 px apart, both gone while a key wait is up (a microphone that records stays, with
// its Stop), the + gone while the microphone records, and Copy all, one quiet pill, in their place while a selection is
// open; and the picker row of up, down, Enter and Esc, kept only for a key wait whose picker cannot be read from the
// screen, and out of the way while the microphone records. On a touch screen (TC decisions 4, 6 and 11) the frame
// takes the terminal's look, so Claude Code's transcript, Covort's own box and the status line read as one terminal;
// the box inside it has no edge of its own and no drawn scroll bar; a cover of terminal ground lies over the rows
// Covort's box hides while the view is cropped; Copy all sits at the terminal's bottom left, in a bar of no height that
// never meets Jump at its right; the picker keys lie over Covort's box; and the view's note is a card over the
// terminal's top that takes no room (the view moves it under a dialog drawn from the top); the terminal's top row fades
// into the frame's top edge (TD 11). All of it lies inside the
// terminal's frame (the note just after it), a stacking context of its own under the sheet's menus. In a page this is window.AidinalPhoneTermLook.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneTermLook = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const STYLE_ID = 'aidinal-phone-term-look';
  const EASE = 'cubic-bezier(.2,.9,.25,1)';
  const IDLE = ':not(:has(.voice-pill:not([hidden])))';   // the microphone's box while it is not recording (web/phone-voice.js)
  const STYLE = [
    // the terminal's frame is a stacking context of its own at the page's level (isolation, no z-index), so its layers
    // (the text layer 6, xterm's helpers 7, the typing line and the dock 8, Jump to newest 9) keep their order among
    // themselves and all lie under the sheet's tools (6), their menus and their scrim
    '.term-frame{position:relative;isolation:isolate}',
    // the text layer: over xterm's rows, beside .xterm (so it takes none of xterm's user-select: none)
    '.term-screen{position:relative}',
    '.term-text{position:absolute;left:0;top:0;z-index:6;overflow-x:hidden;overflow-y:auto;overflow-anchor:none;scroll-snap-type:y mandatory;scrollbar-width:none;',
    'color:transparent;white-space:pre;font-kerning:none;font-variant-ligatures:none;-webkit-user-select:text;user-select:text;-webkit-touch-callout:default;',
    '-webkit-tap-highlight-color:transparent;cursor:text}',
    '.term-text::-webkit-scrollbar{display:none;width:0;height:0}',
    '.term-text .tt-lines{position:relative}',
    '.term-text .tt-row{height:var(--term-row,15px);line-height:var(--term-row,15px);scroll-snap-align:start}',
    // the system's own highlight (blue on an iPhone and on a computer), over the page's own green, the words' colours kept
    '.term-text ::selection{background-color:Highlight;color:transparent}',
    '.term-text .tt-link{color:inherit;text-decoration:none}',
    // a selection open: an opaque snapshot of the words, so nothing moves under the handles
    '.term-text.is-frozen{background:#060a09;color:#e6ece8}',
    '.term-text.is-frozen ::selection{color:#e6ece8}',
    '.term-text.is-frozen .tt-link{text-decoration:underline;text-decoration-color:#6f8f80;text-underline-offset:2px}',
    // a swipe right is the page's while a key wait is up, unless a selection is open or the box scrolls sideways
    '.term-view.waits:not(.scrolls):not(.selecting) .term-text{touch-action:pan-y}',
    // the caret over its patch; neither takes a touch or a selection
    '.term-caret,.term-patch{position:absolute;left:0;top:0;display:none;pointer-events:none;-webkit-user-select:none;user-select:none}',
    '.term-caret{z-index:2;width:2px;border-radius:1px;background:#c2efd0;animation:term-caret-blink 1s step-end infinite}',
    '.term-patch{z-index:1;background:#060a09;color:#e6ece8;white-space:pre;overflow:hidden}',
    '.term-caret.is-on,.term-patch.is-on{display:block}',
    '.term-caret.is-solid{animation:none}',
    '@keyframes term-caret-blink{50%{opacity:0}}',
    // xterm's helpers (its text box and an IME's composition view) above the text layer, letting every touch through
    '.term-box .xterm-helpers{z-index:7;pointer-events:none}',
    // the text layer is the terminal's scroller now: xterm's own bar (drawn with inline styles) is not shown
    '.term-box .xterm-scrollable-element>.scrollbar{display:none !important}',
    '.term-box .jump-bar{z-index:9}',
    // the dock: the + then the microphone at the right of the terminal's bottom line, 8 px apart
    '.term-dock{justify-content:flex-end}',
    '.term-voice{margin-left:0}',
    '.term-attach{flex:none;position:relative;display:grid;place-items:center;width:44px;height:44px;margin:0;padding:0;border:0;border-radius:50%;background:none;',
    `color:var(--soft);cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent;transition:color .15s ease}`,
    `.term-attach::before{content:"";position:absolute;inset:4px;box-sizing:border-box;border-radius:50%;border:1px solid var(--edge);transition:border-color .15s ease,background-color .15s ease,transform .15s ${EASE}}`,
    '.term-attach .icon{position:relative;width:16px;height:16px}',
    '.term-attach:hover{color:var(--text)}.term-attach:hover::before{border-color:#6f8f80}',
    '.term-attach:active::before{background:#ffffff0a;transform:scale(.94)}',
    '.term-attach:focus-visible{outline:none}.term-attach:focus-visible::before{box-shadow:0 0 0 2px var(--focus)}',
    '.term-copy{display:none;flex:none;position:relative;align-items:center;height:36px;margin:4px 0;padding:0 16px;border:1px solid var(--line);border-radius:18px;',
    'background:var(--panel);color:var(--soft);font:500 14px/1 "Segoe UI",system-ui,sans-serif;white-space:nowrap;cursor:pointer;touch-action:manipulation;',
    '-webkit-tap-highlight-color:transparent;box-shadow:inset 0 1px 0 #ffffff0a,0 6px 14px -8px #000000f0;transition:background-color .15s ease,color .15s ease}',
    '.term-copy::before{content:"";position:absolute;inset:-5px -2px}',
    '.term-copy:active{background:#1b2923;color:var(--text)}',
    '.term-copy:focus-visible{outline:2px solid var(--focus);outline-offset:2px}',
    '.term-view.selecting .term-copy{display:inline-flex}',
    '.term-view.waits .term-attach,.term-view.selecting .term-attach{display:none}',
    // the microphone goes during a key wait or a selection only while it is idle: one that records keeps its pill and
    // Stop in sight, so it can always be seen and stopped
    `.term-view.waits .term-voice${IDLE},.term-view.selecting .term-voice${IDLE}{display:none}`,
    '.term-dock:has(.voice-pill:not([hidden])) .term-attach{display:none}',
    // the picker row, only for a key wait whose picker cannot be read: at the terminal's bottom line, as the dock
    '.term-frame>.term-pick{position:absolute;left:8px;right:8px;bottom:8px;z-index:8;height:var(--dock)}',
    `.term-pick{display:flex;align-items:center;gap:6px;min-width:0;transition:opacity .24s ${EASE},transform .24s ${EASE}}`,
    '.term-pick[hidden]{display:none}',
    // while the microphone records it has the bottom line: the keys come back once it stops
    '.term-frame:has(.voice-pill:not([hidden]))>.term-pick{display:none}',
    '@starting-style{.term-pick{opacity:0;transform:translateY(6px)}}',
    '.term-key{flex:none;display:inline-grid;place-items:center;min-width:46px;height:var(--dock);padding:0 12px;border:1px solid var(--line);border-radius:12px;',
    'background:var(--panel);color:var(--soft);font:500 13.5px/1 "Segoe UI",system-ui,sans-serif;white-space:nowrap;',
    'box-shadow:inset 0 1px 0 #ffffff0a,0 2px 5px -3px #000000e6;touch-action:manipulation;-webkit-user-select:none;user-select:none;',
    `transition:background-color .15s ease,border-color .15s ease,color .15s ease,transform .15s ${EASE}}`,
    '.term-key .icon{width:17px;height:17px}',
    '.term-key:active{background:#1b2923;border-color:var(--edge);color:var(--text);transform:translateY(1px)}',
    '.term-key-enter{color:var(--mint)}',
    // a paired computer's dock above the text layer (6) and xterm's helpers (7), which reach the box's bottom strip when
    // the layer scrolls, so its +, microphone and Copy all keep their taps (its only z-index)
    '.term-frame>.term-dock{z-index:8}',
    // a touch screen: the frame is the terminal (its edge, corner, ground and shadow), its edge lit while anything in it
    // has the focus; the box inside it keeps the text's 9 px inset and draws no scroll bar, so the columns never depend
    // on whether it scrolls
    '.term-view.has-compose .term-frame{border:1px solid var(--line);border-radius:14px;background:#060a09;box-shadow:inset 0 1px 0 #ffffff08,0 10px 24px -18px #000;',
    'padding:0 8px 8px;transition:border-color .15s ease}',
    '.term-view.has-compose .term-frame:focus-within{border-color:var(--edge)}',
    '.term-view.has-compose .term-box{border:0;border-radius:0;background:none;box-shadow:none;padding:10px 1px 6px;scrollbar-width:none}',
    '.term-view.has-compose .term-box::-webkit-scrollbar{display:none;width:0;height:0}',
    // the terminal's top row fades into the frame's top edge instead of showing a row cut in half (TD 11: a part row
    // counts, so the top row may lie partly above the room): a band of terminal ground over the box's top 10 px and its
    // text columns, drawn by the frame outside the scroller (a sticky band inside it would sit under its padding), over
    // the text layer (6) and xterm's helpers (7), under the cover (8, later), Jump and the corner (9); it takes no room
    '.term-view.has-compose .term-frame::before{content:"";position:absolute;top:0;left:9px;right:9px;height:10px;z-index:8;background:linear-gradient(#060a09,#060a0900);pointer-events:none}',
    // a short visible part (the keyboard up with the phone turned, a docked pane too) leaves room for about one row, the
    // last line, right under the frame's top edge: no band there, so it is never dimmed (the last line is never covered)
    'html[data-room="short"] .term-view.has-compose .term-frame::before{display:none}',
    // the cover over Claude Code's own box and footer: terminal ground over the text layer and xterm's helpers, under
    // Jump and the corner; a tap on it reaches the box, which puts the focus in Covort's box
    '.term-crop{position:absolute;left:0;right:0;bottom:0;z-index:8;display:none;background:#060a09;-webkit-user-select:none;user-select:none}',
    '.term-view.is-cropped .term-crop{display:block}',
    // Copy all at the terminal's bottom left while a selection is open, just above Covort's box
    '.term-corner{position:sticky;bottom:0;height:0;z-index:9;pointer-events:none}',
    '.term-corner>.term-copy{position:absolute;left:0;bottom:6px;margin:0;pointer-events:auto}',
    // the picker keys, for a wait whose picker cannot be read, over Covort's box (the status line and the frame's
    // padding under it)
    '.term-view.has-compose .term-frame>.term-pick{left:8px;right:8px;bottom:30px;height:48px}',
    // the view's note (how to answer a wait, Copied, the +'s progress, words given back) as a card over the terminal's
    // top, out of the flow, so it never changes the frame's height and Covort's box stays exactly where it is (TC 9); away
    // from a dialog's choices at the foot, Copy all and Jump; a tap goes through it to the terminal. While a dialog drawn
    // from the top rests there, the view sets its top just under the dialog's last row (web/phone-term.js placeNote)
    '.term-view.has-compose{position:relative}',
    '.term-view.has-compose>.term-note{position:absolute;left:9px;top:8px;max-width:calc(100% - 18px);margin:0;padding:8px 12px;border:1px solid var(--line);',
    'border-radius:12px;background:var(--panel);box-shadow:0 8px 20px -10px #000;pointer-events:none}',
    '@media (prefers-reduced-motion:reduce){.term-caret{animation:none}.term-view.has-compose .term-frame,.term-attach,.term-attach::before,.term-copy,.term-pick,.term-key{transition:none}',
    '.term-attach:active::before{transform:none}.term-key:active{transform:none}}',
  ].join('');

  const isObj = v => v !== null && typeof v === 'object';
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';

  /**
   * Adds the terminal's look to a document once, after the page's own rules; a page that cannot be asked whether it
   * has it gets none.
   * @param {Document} doc
   * @returns {boolean} whether the look is in the page
   */
  function style(doc) {
    if (!isObj(doc) || !has(doc, 'createElement') || !has(doc, 'getElementById') || !isObj(doc.head)) return false;
    if (doc.getElementById(STYLE_ID)) return true;
    const el = doc.createElement('style');
    el.id = STYLE_ID;
    el.textContent = STYLE;
    doc.head.append(el);
    return true;
  }

  return Object.freeze({ style, STYLE, STYLE_ID });
}));
