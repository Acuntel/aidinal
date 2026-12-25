'use strict';
// TC decision 12 rendered hidden (see tools/render/harness.js): the phone terminal's status line (web/phone-term-status.js)
// under Covort's box, inside the terminal's frame, on a made-up page with phone.html's own policy and styles. The frame
// takes the terminal's look of decision 6 and the box is a plain stand-in of 48 px (TCB draws the real one); the status
// line is the real module, served as read from web/. At 320, 375, 390 and 430 px wide, 844 tall:
//   tcs-<width>-sheet.png     an orb's Terminal tab: the transcript down to "Worked for", the box, and under it
//                             "Opus 5.6 · 151.3k tokens · xhigh effort · 15% context" on one line
//   tcs-<width>-states-1.png  full; no context (before the first answer: 0 tokens); no effort; a long model name;
//                             999,999 tokens (1.0M)
//   tcs-<width>-states-2.png  <1% context; off ("Covort's status line is turned off."); none (empty, its 16 px kept);
//                             stale (the last line at 55 percent while the stream is broken)
// Checks at every width: each line 16 px tall and on one line; the numbers and the words "tokens" and "context" whole
// inside the line (only the model's name may be cut); the word "effort" dropped exactly where the line is under 320 px;
// no dollar and no "limit" anywhere on the page; the words and numbers in their fonts; no error and no refusal from the
// page's policy. Every fact here is made up; nothing reaches an orb and nothing shows on screen.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const WIDTHS = Object.freeze([320, 375, 390, 430]);
const HEIGHT = 844;
const SETTLE_MS = 400;
const LINE_PX = 16;
const DROP_UNDER_PX = 320;
const OFF = 'Covort\'s status line is turned off.';
const FULL = Object.freeze({ v: 1, live: true, model: 'Opus 5.6', tokens: 151348, effort: 'xhigh', context: 15 });
const STATES = Object.freeze([
  [
    { name: 'full', label: 'Full', payload: FULL, line: 'Opus 5.6 · 151.3k tokens · xhigh effort · 15% context' },
    { name: 'no-context', label: 'Before the first answer: no context yet', payload: { ...FULL, tokens: 0, context: null }, line: 'Opus 5.6 · 0 tokens · xhigh effort' },
    { name: 'no-effort', label: 'A model that takes no effort', payload: { ...FULL, effort: '' }, line: 'Opus 5.6 · 151.3k tokens · 15% context' },
    { name: 'long-model', label: 'A long model name', payload: { ...FULL, model: 'Claude Opus 5.6 with the long context window'.slice(0, 40), tokens: 812000, context: 81.4 },
      line: 'Claude Opus 5.6 with the long context wi · 812.0k tokens · xhigh effort · 81% context' },
    { name: 'million', label: '999,999 tokens', payload: { ...FULL, tokens: 999999, context: 99.5 }, line: 'Opus 5.6 · 1.0M tokens · xhigh effort · 100% context' },
  ],
  [
    { name: 'under-1', label: 'Under 1 percent of the context', payload: { ...FULL, tokens: 3120, context: 0.4 }, line: 'Opus 5.6 · 3.1k tokens · xhigh effort · <1% context' },
    { name: 'off', label: 'Covort\'s status line off', payload: { v: 1, live: false, why: 'off' }, line: OFF },
    { name: 'none', label: 'Nothing true to say yet', payload: { v: 1, live: false, why: 'none' }, line: '' },
    { name: 'stale', label: 'The stream broke', payload: FULL, stale: true, line: 'Opus 5.6 · 151.3k tokens · xhigh effort · 15% context' },
  ],
]);

// phone.html's own policy and styles, so the made-up page looks and loads as the phone's does.
function phoneParts() {
  const html = fs.readFileSync(path.join(ROOT, 'phone.html'), 'utf8');
  const csp = (/<meta http-equiv="Content-Security-Policy"[^>]*>/i.exec(html) || [''])[0];
  const css = (/<style>([\s\S]*?)<\/style>/i.exec(html) || ['', ''])[1];
  return { csp, css };
}

// The made-up sheet, the frame in decision 6's look, and a plain 48 px stand-in for Covort's box. The body is a sheet's
// (has-sheet), so phone.html draws no page scroll bar: an iPhone's never takes width, and the line's width decides
// whether the word effort shows.
const MADE_UP_CSS = `
body { overflow:hidden; }
.tcs { box-sizing:border-box; height:100vh; display:flex; flex-direction:column; padding:max(20px, env(safe-area-inset-top)) 16px 16px; }
.tcs-title { margin:6px 0 14px; font:normal 24px/1.15 Georgia, serif; letter-spacing:-.01em; }
.tcs-tabs { display:grid; grid-template-columns:1fr 1fr; padding:4px; border:1px solid var(--line); border-radius:14px; background:var(--panel); margin-bottom:14px; }
.tcs-tabs span { display:grid; place-items:center; min-height:40px; border-radius:10px; color:var(--muted); font-weight:600; font-size:15px; }
.tcs-tabs .on { background:#18261f; color:var(--text); box-shadow:inset 0 0 0 1px var(--edge); }
.tcs-cases { display:flex; flex-direction:column; gap:12px; }
.tcs-cap { margin:0 0 6px 2px; font:12px/14px "Segoe UI", system-ui, sans-serif; color:var(--muted); }
.term-view.has-compose .term-frame { box-sizing:border-box; padding:0 8px 8px; border:1px solid var(--line); border-radius:14px; background:#060a09;
  box-shadow:inset 0 1px 0 #ffffff08, 0 10px 24px -18px #000; }
.term-view.has-compose .term-box { display:flex; flex-direction:column; justify-content:flex-end; overflow:hidden; padding:10px 1px 6px; border:0; border-radius:0;
  background:none; box-shadow:none; }
.tcs-case .term-view, .tcs-case .term-frame, .tcs-case .term-box { flex:none; }
.tcs-lines { margin:0; padding:0 8px; font:12px/13.44px Consolas, monospace; color:#d6ded9; white-space:pre; overflow:hidden; }
.tcs-lines .ok { color:var(--mint); } .tcs-lines .dim { color:#7f9389; } .tcs-lines .work { color:#e8a87c; }
.tcs-compose { box-sizing:border-box; display:grid; grid-template-columns:36px minmax(0,1fr) auto; column-gap:4px; align-items:center; min-height:48px; margin:2px 0 0;
  padding:5px; border:1px solid var(--edge); border-radius:24px; background:var(--panel); box-shadow:inset 0 1px 0 #ffffff08; }
.tcs-words { padding:7px 4px; font:16px/22px "Segoe UI", system-ui, sans-serif; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.tcs-compose span.tcs-btn { display:grid; place-items:center; width:36px; height:36px; border-radius:50%; color:var(--soft); }
.tcs-compose .icon { width:20px; height:20px; }
`;

function pageHtml() {
  const { csp, css } = phoneParts();
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${csp}<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">`
    + `<meta name="color-scheme" content="dark"><title>Covort</title><style>${css}</style><style>${MADE_UP_CSS}</style>`
    + '<script src="/tc-status/module.js"></script><script src="/tc-status/page.js"></script></head><body class="has-sheet"><div class="tcs" id="tcs"></div></body></html>';
}

// Runs in the page: builds the sheet or the cases with the real status module, every word as text.
function pageScript() {
  const PLUS = '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4.2v11.6M4.2 10h11.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  const MIC = '<svg class="icon" viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="2.6" width="6" height="9.8" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/>'
    + '<path d="M4.7 9.4a5.3 5.3 0 0 0 10.6 0M10 14.8v2.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  // at most 36 columns, as Claude Code wraps them at a 320 px phone's grid
  const LINES = [['ok', '● '], ['', 'I read the scope and the rooms.'], ['', '\n  The kitchen is 12 by 14 feet.\n\n'],
    ['ok', '● '], ['', 'Update(src/rooms.ts)\n'], ['dim', '  ⎿  Updated 3 lines in the kitchen\n\n'], ['ok', '● '],
    ['', 'The kitchen takes its size from\n  the scan now. Send me a photo of\n  the water line for the drying.\n\n'], ['work', '✻ '], ['dim', 'Worked for 2m 13s']];
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  function lines(only) {
    const pre = el('pre', 'tcs-lines');
    (only ? LINES.slice(-2) : LINES).forEach(([cls, text]) => pre.append(cls ? el('span', cls, text) : document.createTextNode(text)));
    return pre;
  }
  function compose() {
    const box = el('div', 'tcs-compose');
    const plus = el('span', 'tcs-btn'); plus.innerHTML = PLUS;
    const mic = el('span', 'tcs-btn'); mic.innerHTML = MIC;
    box.append(plus, el('div', 'tcs-words', 'Message Claude Code'), mic);
    return box;
  }
  function terminal(payload, stale, only) {
    const view = el('div', 'term-view has-compose'), frame = el('div', 'term-frame'), box = el('div', 'term-box');
    const status = window.AidinalPhoneTermStatus.createTermStatus({ doc: document });
    status.set(payload);
    if (stale) status.stale(true);
    box.append(lines(only));
    frame.append(box, compose(), status.el);
    view.append(frame);
    return view;
  }
  const root = () => { const r = document.getElementById('tcs'); r.replaceChildren(); return r; };
  window.__tcs = {
    sheet(payload) {
      const r = root();
      const tabs = el('div', 'tcs-tabs');
      tabs.append(el('span', '', 'Plain'), el('span', 'on', 'Terminal'));
      r.append(el('h1', 'tcs-title', 'Estimates: room quantities'), tabs, terminal(payload, false, false));
    },
    cases(list) {
      const wrap = el('div', 'tcs-cases');
      list.forEach(c => { const one = el('section', 'tcs-case'); one.append(el('p', 'tcs-cap', c.label), terminal(c.payload, c.stale, true)); wrap.append(one); });
      root().append(wrap);
    },
  };
  window.__csp = [];
  document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
}

// Runs in the page: every status line as drawn.
const LOOK = `(() => {
  const r = e => e.getBoundingClientRect();
  const shown = e => getComputedStyle(e).display !== 'none';
  return [...document.querySelectorAll('.term-status')].map(p => {
    const box = r(p), cs = getComputedStyle(p), line = p.querySelector('.term-status-line');
    const right = box.right - parseFloat(cs.paddingRight), left = box.left + parseFloat(cs.paddingLeft);
    const kids = [...line.children].filter(shown);
    const model = p.querySelector('.term-status-model'), drop = p.querySelector('.term-status-drop'), num = p.querySelector('.term-status-num');
    return {
      state: p.getAttribute('data-state'), text: kids.map(k => k.textContent).join(''), height: Math.round(box.height * 100) / 100, width: Math.round((right - left) * 100) / 100,
      inside: kids.every(k => r(k).top >= box.top - 0.5 && r(k).bottom <= box.bottom + 0.5), tallest: Math.max(0, ...kids.map(k => r(k).height)),
      whole: kids.filter(k => !k.classList.contains('term-status-model')).every(k => r(k).right <= right + 0.5 && r(k).left >= left - 0.5),
      cut: kids.filter(k => !k.classList.contains('term-status-model') && (r(k).right > right + 0.5)).map(k => k.textContent),
      modelCut: model ? model.scrollWidth > model.clientWidth + 0.5 : false, dropShown: drop ? shown(drop) : null,
      opacity: Number(cs.opacity), font: cs.fontFamily, size: cs.fontSize, numFont: num ? getComputedStyle(num).fontFamily : '', numVariant: num ? getComputedStyle(num).fontVariantNumeric : '',
      heard: p.querySelector('.vh').textContent, aria: [p.getAttribute('role'), p.getAttribute('aria-live'), line.getAttribute('aria-hidden')],
    };
  });
})()`;

const PAGE_TEXT = '(document.body.textContent || \'\') + \' \' + (document.body.innerText || \'\')';

function checkLine(kit, file, seen, want) {
  const where = `${file} (${want.name})`;
  if (seen.height !== LINE_PX) kit.fail(`${where}: the status line is ${seen.height} px tall, not ${LINE_PX}.`);
  // one line: every part inside the line's own 16 px (a part that wrapped would lie under it); the parts sit on one baseline,
  // so a number's top may differ from a word's by a fraction of a pixel
  if (!seen.inside || seen.tallest > LINE_PX + 0.5) kit.fail(`${where}: the status line is not one line (${seen.tallest} px).`);
  if (!seen.whole) kit.fail(`${where}: these are cut at the line's end: ${JSON.stringify(seen.cut)}.`);
  if (/[$]|limit/i.test(seen.text + seen.heard)) kit.fail(`${where}: the status line holds money or a limit: ${seen.text}.`);
  if (!/Segoe UI/.test(seen.font) || seen.size !== '11.5px') kit.fail(`${where}: the line's words are ${seen.size} ${seen.font}.`);
  if (seen.numFont && (!/Consolas/.test(seen.numFont) || !/tabular-nums/.test(seen.numVariant))) kit.fail(`${where}: the numbers are ${seen.numFont} ${seen.numVariant}.`);
  if (seen.aria[0] !== null || seen.aria[1] !== null || seen.aria[2] !== 'true') kit.fail(`${where}: the line is a live region or is not hidden from screen readers: ${JSON.stringify(seen.aria)}.`);
  const narrow = seen.width < DROP_UNDER_PX;
  const expected = narrow ? want.line.replace(' effort ·', ' ·').replace(/ effort$/, '') : want.line;
  if (!seen.modelCut && seen.text !== expected) kit.fail(`${where}: the line reads "${seen.text}", not "${expected}".`);
  if (seen.dropShown !== null && seen.dropShown === narrow) kit.fail(`${where}: the word effort is ${seen.dropShown ? 'shown' : 'dropped'} on a line ${seen.width} px wide.`);
  if (want.stale && Math.abs(seen.opacity - 0.55) > 0.01) kit.fail(`${where}: a stale line is at ${seen.opacity}, not 0.55.`);
  if (!want.stale && seen.opacity !== 1) kit.fail(`${where}: a line that is not stale is at ${seen.opacity}.`);
}

function checkPage(kit, file, page, csp, text) {
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  if (errors.length) kit.fail(`${file}: the page logged errors: ${errors.join(' ')}`);
  if (csp.length) kit.fail(`${file}: the page's policy refused ${csp.join(', ')}.`);
  if (/[$]|limit/i.test(text)) kit.fail(`${file}: the page shows money or a limit.`);
}

async function oneWidth(kit, width) {
  const page = await kit.open({ path: '/tc-status', width, height: HEIGHT });
  await page.until('Boolean(window.__tcs && window.AidinalPhoneTermStatus)');
  const out = {};
  await page.js(`window.__tcs.sheet(${JSON.stringify(FULL)})`);
  await page.wait(SETTLE_MS);
  const sheetFile = `tcs-${width}-sheet.png`;
  const [sheet] = await page.js(LOOK);
  await page.shot(sheetFile);
  checkLine(kit, sheetFile, sheet, STATES[0][0]);
  checkPage(kit, sheetFile, page, await page.js('window.__csp'), await page.js(PAGE_TEXT));
  out.sheet = sheet;
  for (const [i, list] of STATES.entries()) {
    const file = `tcs-${width}-states-${i + 1}.png`;
    await page.js(`window.__tcs.cases(${JSON.stringify(list)})`);
    await page.wait(SETTLE_MS);
    const seen = await page.js(LOOK);
    await page.shot(file);
    if (seen.length !== list.length) kit.fail(`${file}: ${seen.length} status lines, not ${list.length}.`);
    list.forEach((want, j) => { if (seen[j]) checkLine(kit, file, seen[j], want); });
    const long = list.findIndex(w => w.name === 'long-model');
    if (long >= 0 && seen[long] && !seen[long].modelCut && seen[long].text !== list[long].line) kit.fail(`${file}: the long model name is neither whole nor cut.`);
    checkPage(kit, file, page, await page.js('window.__csp'), await page.js(PAGE_TEXT));
    out[`states${i + 1}`] = seen;
  }
  page.close();
  return out;
}

module.exports = async function tcStatusScreen(kit) {
  kit.route('GET /tc-status', () => pageHtml());
  kit.route('GET /tc-status/module.js', () => ({ type: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'web', 'phone-term-status.js'), 'utf8') }));
  kit.route('GET /tc-status/page.js', () => ({ type: 'text/javascript', body: '(' + pageScript.toString() + ')();' }));
  const out = {};
  for (const width of WIDTHS) out[width] = await oneWidth(kit, width);
  kit.write('tc-status.json', out);
  return out;
};
