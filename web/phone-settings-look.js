// The look of Settings on the remote (web/phone-settings.js, briefs/RM.md D9), in the phone's own finish: dark glass,
// Georgia headings, the system face for words and Consolas for numbers. At phone width the sheet's title and Close and
// the five groups are one block that stays put while the rows scroll, on a solid ground that covers the status bar's
// safe area of an iPhone's Home Screen app, so no row ever shows above or under it; only the row of groups inside it
// scrolls sideways, its edges faded. From 620 px of its own width the groups are a list down the left. Rows are 48 px
// at least; a switch is iOS's, a slider shows its number, a short choice is segmented and a long one a list with a check.
// A sheet that sets --sheet-pt and --sheet-px (its top and side padding) and --sheet-cover (its ground) is followed.
// style(doc) puts it in the page once. In a page this is window.AidinalPhoneSettingsLook; Node loads it with require.
(function expose(root, build) {
  'use strict';
  const api = build();
  if (typeof module === 'object' && module !== null && typeof module.exports === 'object') module.exports = api;
  if (root && (typeof module !== 'object' || typeof window === 'object')) root.AidinalPhoneSettingsLook = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';
  const STYLE_ID = 'rs-style', FACE = '"Segoe UI",system-ui,sans-serif', EASE = 'cubic-bezier(.2,.9,.25,1)';
  const PT = 'var(--sheet-pt,10px)', PX = 'var(--sheet-px,16px)', COVER = 'var(--sheet-cover,var(--bg))', BAR = 'var(--rs-bar,56px)';
  const FADE = 'linear-gradient(to right,transparent,#000 12px,#000 calc(100% - 36px),transparent)';
  // The phone page's colours (phone.html :root): --bg, --panel, --line, --edge, --text, --muted, --soft, --mint, --bad.
  const STYLE = [
    '.rs{container:rs/inline-size}.rs .num{font-family:Consolas,ui-monospace,monospace;font-variant-numeric:tabular-nums}',
    // The sheet's title and Close stay at the top, over the safe area its own top padding leaves for the status bar
    `.sheet:has(> .rs) > .sheet-bar{position:sticky;top:calc(-1 * ${PT});z-index:5;min-height:calc(${BAR} + ${PT});margin:calc(-1 * ${PT}) calc(-1 * ${PX}) 0;`,
    `padding:${PT} ${PX} 0;background:${COVER}}`,
    // The groups right under it, on the same solid ground, with a short fade below; only the row inside scrolls sideways
    `.rs-groups{position:sticky;top:calc(${BAR} - 1px);z-index:4;margin:0 calc(-1 * ${PX}) 4px;padding:6px ${PX} 10px;background:${COVER}}`,
    `.rs-groups::after{content:"";position:absolute;left:0;right:0;top:100%;height:10px;background:linear-gradient(${COVER},transparent);pointer-events:none}`,
    `.rs-scroll{margin:0 calc(-1 * ${PX});padding:0 ${PX};overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:none;-webkit-mask-image:${FADE};mask-image:${FADE}}`,
    '.rs-scroll::-webkit-scrollbar{display:none}',
    '.rs-seg{display:flex;gap:2px;width:max-content;min-width:100%;padding:3px;border:1px solid var(--line);border-radius:13px;background:var(--panel);box-shadow:inset 0 1px 0 #ffffff06}',
    `.rs-tab{flex:1 0 auto;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:40px;padding:0 14px;border:0;border-radius:10px;background:none;color:var(--muted);`,
    `font:600 14px/1 ${FACE};white-space:nowrap;transition:color .2s ease,background-color .28s ${EASE},box-shadow .28s ${EASE}}.rs-tab:focus-visible{outline-offset:-2px}.rs-tab-hint{display:none}`,
    '.rs-tab[aria-selected="true"]{color:var(--text);background:#1b2923;box-shadow:0 2px 6px -1px #00000099,inset 0 0 0 1px #34493f}',
    '.rs-pane-head{margin:2px 4px 20px}.rs-pane-title{display:none;margin:0 0 6px;font:normal 25px/1.2 Georgia,serif;letter-spacing:-.02em;color:var(--text)}',
    '.rs-pane-say,.rs-sec-say{margin:0;max-width:62ch;color:var(--muted);font-size:13.5px;line-height:1.45}.rs-sec-say{margin:0 4px 10px;font-size:13px}',
    // Sections: a Georgia heading over one panel of rows, each 48 px at least
    '.rs-sec{margin:0 0 28px}.rs-sec-h{margin:0 4px 3px;font:normal 17px/1.3 Georgia,serif;letter-spacing:-.01em;color:var(--soft)}',
    '.rs-rows{list-style:none;margin:0;padding:0 14px;border:1px solid var(--line);border-radius:14px;background:linear-gradient(180deg,#111b18,#0c1312);box-shadow:0 14px 28px -22px #000,inset 0 1px 0 #ffffff0a}',
    '.rs-row{display:flex;flex-wrap:wrap;align-items:center;column-gap:14px;row-gap:10px;min-height:48px;padding:12px 0;border-bottom:1px solid #1d2925}.rs-row:last-child{border-bottom:0}',
    '.rs-what{flex:1 1 150px;min-width:0;display:flex;flex-direction:column;gap:3px}.rs-label{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;font-size:15px;line-height:1.3;color:var(--text)}',
    '.rs-say,.rs-note,.rs-why,.rs-loosen{font-size:13px;line-height:1.45;overflow-wrap:anywhere}.rs-say,.rs-why{color:var(--muted)}.rs-note{color:var(--soft)}.rs-loosen{color:#c9b089}',
    '.rs-why{display:flex;align-items:flex-start;gap:7px}.rs-why svg{flex:none;width:14px;height:14px;margin-top:2px;fill:none;stroke:currentColor;stroke-width:1.3;stroke-linecap:round;stroke-linejoin:round}',
    '.rs-ctl{flex:0 1 auto;display:flex;align-items:center;justify-content:flex-end;gap:10px;min-width:0;max-width:100%}.rs-stack .rs-ctl{flex:1 1 100%;justify-content:stretch}',
    '.rs-value{font-size:14.5px;line-height:1.35;color:var(--soft);text-align:right;overflow-wrap:anywhere}.rs-stack .rs-value,.rs-value.rs-sub{text-align:left}.rs-ctl:empty{display:none}',
    '.rs-btn{min-height:40px;text-decoration:none}.rs-btn:disabled{opacity:.45}',
    `.rs-tag{padding:2px 8px 3px;border:1px solid #3e6a53;border-radius:999px;color:var(--mint);font:600 11px/1.2 ${FACE}}.rs-dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--dot)}`,
    // An iOS switch, a slider with its number, a segmented choice whose thumb slides, a list with a check
    '.rs-switch{position:relative;flex:none;width:51px;height:31px;padding:0;border:0;border-radius:999px;background:#26332e;box-shadow:inset 0 0 0 1px #34463e;transition:background-color .25s ease}',
    `.rs-knob{position:absolute;top:2px;left:2px;width:27px;height:27px;border-radius:50%;background:#eef3f0;box-shadow:0 3px 8px #00000066,0 1px 1px #00000040;transition:transform .3s ${EASE}}`,
    '.rs-switch[aria-checked="true"]{background:var(--mint);box-shadow:none}.rs-switch[aria-checked="true"] .rs-knob{transform:translateX(20px);background:#fff}.rs-switch:disabled{opacity:.4;cursor:default}',
    '.rs-slide{display:flex;align-items:center;gap:14px;width:100%}.rs-range{flex:1;min-width:0;height:30px;margin:0;background:none;-webkit-appearance:none;appearance:none}',
    '.rs-range::-webkit-slider-runnable-track{height:4px;border-radius:999px;background:linear-gradient(to right,var(--mint) var(--fill,0%),#2a3833 var(--fill,0%))}',
    '.rs-range::-webkit-slider-thumb{-webkit-appearance:none;width:26px;height:26px;margin-top:-11px;border-radius:50%;background:#eef3f0;box-shadow:0 3px 8px #00000073,0 0 0 .5px #00000059}',
    '.rs-range::-moz-range-track{height:4px;border-radius:999px;background:#2a3833}.rs-range::-moz-range-progress{height:4px;border-radius:999px;background:var(--mint)}',
    '.rs-range::-moz-range-thumb{width:26px;height:26px;border:0;border-radius:50%;background:#eef3f0;box-shadow:0 3px 8px #00000073}.rs-range:focus-visible{outline-offset:4px}',
    '.rs-out{min-width:3.2ch;font-size:15px;color:var(--text);text-align:right}',
    '.rs-segs{position:relative;display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr));width:100%;padding:3px;border:1px solid var(--line);border-radius:12px;background:#0a100f}',
    '.rs-segs::before{content:"";position:absolute;top:3px;bottom:3px;left:3px;width:calc((100% - 6px) / var(--n));border-radius:9px;background:#1d2c26;',
    `box-shadow:0 2px 6px -1px #000000a6,inset 0 0 0 1px #3a5246;transform:translateX(calc(var(--at) * 100%));transition:transform .32s ${EASE}}.rs-segs.rs-none::before{display:none}`,
    `.rs-opt{position:relative;z-index:1;min-height:42px;padding:6px 8px;border:0;border-radius:9px;background:none;color:var(--muted);font:600 13.5px/1.25 ${FACE};text-wrap:balance}`,
    '.rs-opt[aria-checked="true"]{color:var(--text)}.rs-opt:disabled,.rs-item:disabled{color:#5f7269;cursor:default}.rs-opt[aria-checked="true"]:disabled{color:#a3b5ac}',
    '.rs-list{display:flex;flex-direction:column;width:100%;border:1px solid var(--line);border-radius:12px;background:#0a100f;overflow:hidden}',
    '.rs-item{display:flex;align-items:center;gap:10px;min-height:46px;padding:0 14px;border:0;border-bottom:1px solid #1d2925;background:none;color:var(--text);font-size:15px;text-align:left}',
    '.rs-item:last-child{border-bottom:0}.rs-item:active{background:#16211d}.rs-item[aria-checked="true"] .rs-check{opacity:1}',
    '.rs-check{width:16px;height:16px;margin-left:auto;fill:none;stroke:var(--mint);stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;opacity:0}',
    // A text box with Save, what was said under a row, and a confirm that opens in place: Cancel, then the action
    '.rs-text{display:flex;gap:10px;width:100%}.rs-field{flex:1;min-width:0;height:44px;padding:0 14px;border:1px solid var(--edge);border-radius:11px;background:var(--panel);color:var(--text);font-size:16px}',
    '.rs-field:focus{outline:none;border-color:var(--mint);box-shadow:0 0 0 3px #c2efd02e}.rs-field[aria-invalid="true"]{border-color:var(--bad)}',
    '.rs-said{flex:1 1 100%;margin:-2px 0 0;font-size:13px;line-height:1.45}.rs-said[data-tone="error"]{color:var(--bad)}.rs-said[data-tone="busy"]{color:var(--soft)}',
    '.rs-confirm{flex:1 1 100%;padding:13px 14px 14px;border:1px solid #4d3a2c;border-radius:12px;background:linear-gradient(180deg,#1b1511,#120f0c);box-shadow:0 12px 24px -18px #000;',
    'animation:rs-in .28s cubic-bezier(.16,1,.3,1)}@keyframes rs-in{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}',
    '.rs-confirm p{margin:0 0 12px;font-size:14.5px;line-height:1.45;color:var(--text)}.rs-acts{display:flex;justify-content:flex-end;gap:9px}',
    // the remote's one way to draw an action that ends or removes something (web/phone-orb-tools.js and phone-helpers.js too)
    '.rs-danger{border-color:#8a5140;background:#2a1713;color:#ffc4b6;font-weight:600}.rs-danger:active{background:#361d17}',
    '.rs-wait{margin:8px 4px 14px;color:var(--muted)}.rs-error{margin:8px 4px 12px;color:var(--bad)}',
    '@media (hover:hover){.rs-tab:hover{color:var(--text)}.rs-item:not(:disabled):hover,.rs-opt:not(:disabled):hover{color:var(--text);background:#ffffff08}}',
    // Wide (an iPad, another computer's browser): the groups as a list down the left, as the computer's Settings window has them
    '@container rs (min-width:620px){.rs-in{display:grid;grid-template-columns:180px minmax(0,1fr);gap:30px;align-items:start;max-width:980px;margin:0 auto}',
    `.rs-groups{top:calc(${BAR} + 12px);margin:0;padding:0;background:none}.rs-groups::after{display:none}`,
    '.rs-scroll{margin:0;padding:0;overflow:visible;-webkit-mask-image:none;mask-image:none}',
    '.rs-seg{flex-direction:column;gap:4px;width:auto;min-width:0;padding:0;border:0;background:none;box-shadow:none}',
    '.rs-tab{align-items:flex-start;gap:4px;min-height:54px;padding:10px 12px 11px;text-align:left;white-space:normal}.rs-tab-name{font:normal 16px/1.2 Georgia,serif;color:#c9d5cf}',
    `.rs-tab-hint{display:block;font:12px/1.3 ${FACE};color:var(--muted)}.rs-pane-title{display:block}.rs-stack .rs-what{flex-basis:100%}.rs-stack .rs-ctl{max-width:520px}`,
    '.rs-tab[aria-selected="true"]{background:linear-gradient(180deg,#16201e,#111917);box-shadow:inset 0 0 0 1px var(--line),0 6px 18px -10px #000000e6}.rs-tab[aria-selected="true"] .rs-tab-name{color:#f4f8f6}}',
    '@media (prefers-reduced-motion:reduce){.rs-switch,.rs-knob,.rs-segs::before,.rs-tab{transition:none}.rs-confirm{animation:none}}',
  ].join('');

  /**
   * Settings' styles, put in the page once.
   * @param {Document} doc
   * @returns {boolean} whether they were added now
   */
  function style(doc) {
    if (!doc || typeof doc.getElementById !== 'function' || typeof doc.createElement !== 'function' || !doc.head || doc.getElementById(STYLE_ID)) return false;
    const el = doc.createElement('style');
    el.id = STYLE_ID; el.textContent = STYLE;
    doc.head.append(el);
    return true;
  }

  return Object.freeze({ style, STYLE, STYLE_ID });
}));
