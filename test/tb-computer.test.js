'use strict';
// TB decisions 1 to 3 on the computer. The main orb's Plain box and its Needs you box, and an orb's Plain box, grow
// with their words through web/grow.js (no cap of three lines), keep Enter to send and Shift with Enter for a new line
// (lib/orb-keys.js, as before), and empty back to one line once sent. The main orb's and an orb's terminal get Jump to
// the newest line in their corner (web/jump.js); their Plain feeds get it from web/plain-feed.js. Settings > Context's
// Paste text grows from one line too (web/context-page.js). The pages are read as text and their functions run in a
// sandbox with stand-ins; nothing opens a window.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ctxPage = require('../web/context-page.js');

const ROOT = path.join(__dirname, '..');
const HUB = fs.readFileSync(path.join(ROOT, 'hub.html'), 'utf8').replace(/\r\n/g, '\n');
const ORB = fs.readFileSync(path.join(ROOT, 'orb.html'), 'utf8').replace(/\r\n/g, '\n');
const scripts = page => [...page.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
const fnOf = (page, name) => { const m = new RegExp(`\\n(?:async )?function ${name}\\([^)]*\\) \\{[^\\n]*(?:\\n(?!function |const |let |\\$\\(|/\\*)[^\\n]*)*`).exec(page); assert.ok(m, name); return m[0]; };

for (const [name, page] of [['hub.html', HUB], ['orb.html', ORB]]) {
  test(`${name} loads the growing box and the jump button, the jump after the feed it draws with`, () => {
    const srcs = scripts(page);
    assert.ok(srcs.includes('/web/grow.js'), 'grow');
    assert.ok(srcs.indexOf('/web/plain-feed.js') >= 0 && srcs.indexOf('/web/plain-feed.js') < srcs.indexOf('/web/jump.js'), 'jump after the feed');
  });

  test(`${name}: the Plain box grows from one line with no three-line cap, and is fitted by web/grow.js`, () => {
    assert.match(page, /<textarea class="box" id="box" rows="1" data-grow/);
    const style = /<style>([\s\S]*?)<\/style>/.exec(page)[1];
    assert.doesNotMatch(style, /max-height:calc\(3 \*/, 'no cap of three lines');
    assert.match(fnOf(page, 'fitBox'), /AidinalGrow|GROW\.fit/);
  });

  test(`${name}: its terminal gets Jump to the newest line in its corner`, () => {
    const mounted = name === 'hub.html' ? /HT\.createTerm\(\{[^\n]*jump: window\.AidinalJump, jumpHost: \$\('#pTerm'\), still,/
      : /window\.AidinalJump\.mountTermJump\(\{ term, host: \$\('#screen'\), doc: document, win: window, still \}\)/;
    assert.match(page, mounted);
  });
}

test('the main orb\'s terminal mounts its button in its pane\'s corner, going at once under reduced motion', () => {
  const HT = require('../web/hub-term.js');
  const got = [], win = {}, host = { ownerDocument: { defaultView: win } };
  class Terminal { open() {} onData() {} onResize() {} attachCustomKeyEventHandler() {} loadAddon() {} }
  const still = () => true;
  const base = { el: {}, Terminal, call: async () => ({}), on: () => {}, plain: { pasteText: x => x } };
  const t = HT.createTerm({ ...base, still, jumpHost: host, jump: { mountTermJump: o => { got.push(o); return { stop() {} }; } } });
  assert.equal(got.length, 1);
  assert.deepEqual([got[0].term === t.term, got[0].host, got[0].doc, got[0].win, got[0].still], [true, host, host.ownerDocument, win, still]);
  assert.ok(t.jump);
  assert.equal(HT.createTerm(base).jump, null, 'without web/jump.js, no button');
});

test('hub.html: the Needs you box is a growing box too, and every box is fitted as it is shown, typed in or emptied', () => {
  assert.match(HUB, /<textarea class="box" id="nbox" rows="1" data-grow maxlength="4000"[^>]*aria-label="A message for the main orb\. Enter sends it, and Shift with Enter starts a new line\."[^>]*hidden><\/textarea>/);
  const fitted = [];
  const boxes = { '#box': { id: 'box' }, '#nbox': { id: 'nbox' } };
  const sandbox = { window: { AidinalGrow: { fit: (el, win) => fitted.push([el.id, win === sandbox.window]), wire: w => { sandbox.wired = w; } } }, $: s => boxes[s] };
  vm.runInNewContext(`${fnOf(HUB, 'fitBox')}\nfitBox();`, sandbox);
  assert.deepEqual(fitted, [['box', true], ['nbox', true]]);
  assert.equal(sandbox.wired, sandbox.window, 'web/grow.js fits a box as it is typed in and when the window changes');
  assert.match(fnOf(HUB, 'sendNeeds'), /box\.value = ''; fitBox\(\);/, 'the Needs you box empties to one line');
  assert.match(fnOf(HUB, 'showTab'), /fitBox\(\)/, 'a box shown is fitted to its words');
});

test('the terminal\'s button sits clear of its scroll bar, and a feed\'s at the foot of the view', () => {
  const JUMP = require('../web/jump.js');
  assert.match(JUMP.STYLE, /\.jump-bar\.is-over \.jump\{right:14px;bottom:12px\}/);
});

test('Settings > Context: Paste text grows from one line with its words, fitted by web/grow.js, loaded once when the page lacks it', () => {
  const view = ctxPage.createView({ call: async () => ({}), draw: () => {} });
  assert.equal(typeof ctxPage.growPaste, 'function');
  const html = ctxPage.pasteBoxHtml('personal', 'One\nTwo');
  assert.match(html, /<textarea id="cpx-personal" class="ctx-field ctx-paste-text" data-ctx="pasteText" data-id="personal" rows="1" data-grow style="min-height:0;resize:none" spellcheck="true">One\nTwo<\/textarea>/);
  assert.ok(view);
  // With web/grow.js on the page, the paste box is wired to it; without, the page loads it once beside this file.
  const wired = [];
  const withGrow = { AidinalGrow: { wire: w => { wired.push(w); return true; } } };
  assert.equal(ctxPage.growPaste(withGrow, { createElement: () => { throw new Error('no script needed'); } }, 'web/context-page.js'), 'wired');
  assert.deepEqual(wired, [withGrow]);
  const added = [];
  const doc = { head: { append: el => added.push(el) }, createElement: tag => ({ tag }) };
  const win = {};
  assert.equal(ctxPage.growPaste(win, doc, 'file:///app/web/context-page.js'), 'loading');
  assert.equal(added.length, 1);
  assert.equal(added[0].tag, 'script');
  assert.equal(added[0].src, 'file:///app/web/grow.js', 'beside this file');
  win.AidinalGrow = { wire: w => { wired.push(w); return true; } };
  added[0].onload();
  assert.equal(wired.at(-1), win, 'wired once it loads');
  assert.equal(ctxPage.growPaste(win, doc, 'file:///app/web/context-page.js'), 'wired');
  assert.equal(ctxPage.growPaste({}, doc, ''), 'none', 'with no place to load it from, the box stays as it is');
});
