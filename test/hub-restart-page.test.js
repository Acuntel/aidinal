'use strict';
// Restart all terminals on the main orb's window (web/hub-restart.js, PXR): the button beside Hide, the sheet that asks
// first with the count, the run as it goes, and hub.html wiring it without a line more. A stand-in DOM keeps only what
// the module touches; nothing opens.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const R = require('../web/hub-restart.js');

const ROOT = path.join(__dirname, '..');
const PAGE = fs.readFileSync(path.join(ROOT, 'hub.html'), 'utf8');
const PLAN = Object.freeze({ total: 3, working: 1, say: 'Restart all 3 terminals? Each one resumes where it was. 1 is working and restarts when its turn ends.',
  items: [{ key: 'a', name: 'Fable 1', color: '#ED4A78', working: false }, { key: 'b', name: 'Opus 1', color: '#7c3aed', working: true }, { key: 'main', name: 'The main orb', color: '#ff8a1f', main: true }] });
const RUNNING = Object.freeze({ id: 1, running: true, finished: false, total: 3, done: 1, failed: 0, waiting: 1, say: 'Restarted 1 of 3. Opus 1 restarts when this turn ends.',
  items: [{ key: 'a', name: 'Fable 1', color: '#ed4a78', step: 'done', say: 'Restarted.' }, { key: 'b', name: 'Opus 1', color: '#7c3aed', step: 'turn', say: 'Restarts when this turn ends.' },
    { key: 'main', name: 'The main orb', color: '#ff8a1f', step: 'restarting', say: 'Restarting.' }] });

test('the confirm: its question as the heading with the count in Consolas, the working one marked, Cancel and Restart all', () => {
  const html = R.confirmHtml(PLAN);
  assert.match(html, /<h2 class="rsa-h" id="rsa-h">Restart all <span class="num">3<\/span> terminals\?<\/h2>/);
  assert.match(html, /<p class="rsa-say">Each one resumes where it was\. <span class="num">1<\/span> is working and restarts when its turn ends\.<\/p>/);
  assert.match(html, /<li class="rsa-i is-turn"><i class="rsa-dot" style="--dot:#7c3aed"/);
  assert.match(html, /style="--dot:#ed4a78"/, 'each in its own colour, lower case');
  assert.match(html, /data-rsa="cancel">Cancel<\/button><button type="button" class="btn go" data-rsa="go">Restart all<\/button>/);
  const none = R.confirmHtml({ total: 0, say: 'No terminal of yours is running, so there is nothing to restart.', items: [] });
  assert.match(none, /nothing to restart/);
  assert.doesNotMatch(none, /data-rsa="go"/, 'nothing to press but Close');
  assert.match(R.confirmHtml(null, 'It broke.'), /It broke\./);
});

test('a name is text, never markup', () => {
  const html = R.confirmHtml({ ...PLAN, items: [{ name: '<img src=x onerror=alert(1)>', color: 'red;background:url(x)' }] });
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.doesNotMatch(html, /--dot:red/, 'only a colour like #8ccbff');
  assert.ok(R.progressHtml({ ...RUNNING, items: [{ name: '<b>x</b>', step: 'evil', say: '<i>' }] }).includes('s-queued'), 'an unknown step draws as waiting');
});

test('the run: "Restarted 1 of 3." as its heading, each terminal on its own line, and Close never stops it', () => {
  const html = R.progressHtml(RUNNING);
  assert.match(html, /aria-live="polite">Restarted <span class="num">1<\/span> of <span class="num">3<\/span>\.<\/h2>/);
  assert.match(html, /class="rsa-i s-turn".*Opus 1<\/span><span class="rsa-s">Restarts when this turn ends\.<\/span>/);
  assert.match(html, /class="rsa-i s-restarting"/);
  assert.match(html, /The run goes on if you close this\./);
  const done = R.progressHtml({ ...RUNNING, running: false, finished: true, failed: 1, say: 'Restarted 2 of 3. Opus 1 is in Needs you.',
    items: [{ name: 'Opus 1', step: 'failed', say: 'Could not resume its chat.' }] });
  assert.match(done, /<p class="rsa-say">Opus 1 is in Needs you\.<\/p>/);
  assert.match(done, /s-failed/);
  assert.doesNotMatch(done, /goes on/);
});

// ---------- the module in a page, on a stand-in DOM ----------
function el(tag) {
  const heard = {}, kids = [], attrs = {}, classes = new Set();
  const node = {
    tag, kids, attrs, heard, hidden: false, innerHTML: '', id: '', type: '', focused: 0, parent: null,
    get className() { return [...classes].join(' '); }, set className(v) { classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach(c => classes.add(c)); },
    classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c), toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); return on; } },
    setAttribute: (k, v) => { attrs[k] = String(v); }, getAttribute: k => attrs[k],
    addEventListener: (name, fn) => { (heard[name] = heard[name] || []).push(fn); },
    append: (...n) => n.forEach(x => { if (x.parent) x.parent.kids.splice(x.parent.kids.indexOf(x), 1); x.parent = node; kids.push(x); }),
    before: x => { const p = node.parent; if (x.parent) x.parent.kids.splice(x.parent.kids.indexOf(x), 1); x.parent = p; p.kids.splice(p.kids.indexOf(node), 0, x); },
    contains: x => x === node || kids.some(k => k.contains(x)),
    querySelector: sel => (/data-rsa="go"/.test(sel) && /data-rsa="go"/.test(node.innerHTML) ? { focus: () => { node.focused += 1; } } : null),
    focus: () => { node.focused += 1; },
    fire: (name, e) => (heard[name] || []).forEach(fn => fn(e)),
  };
  return node;
}
function page(doors) {
  const head = el('header'), hide = el('button'), inner = el('div'), docHeard = {}, winHeard = {}, sheetHead = el('head');
  head.append(hide);
  const calls = [], listeners = {};
  const timers = [];
  const doc = {
    head: sheetHead, createElement: el, getElementById: () => null,
    addEventListener: (n, fn) => { (docHeard[n] = docHeard[n] || []).push(fn); },
    defaultView: { addEventListener: (n, fn) => { (winHeard[n] = winHeard[n] || []).push(fn); } },
  };
  const call = async (name, payload) => { calls.push([name, payload]); const d = doors[name]; return typeof d === 'function' ? d(payload) : d; };
  const ui = R.mount({ doc, call, on: (n, fn) => { listeners[n] = fn; }, head, hide, inner, later: (fn, ms) => { timers.push([fn, ms]); return timers.length; }, cancel: () => {} });
  return { ui, head, hide, inner, calls, listeners, timers, docHeard, winHeard, doc, sheetHead };
}
const tick = () => new Promise(r => setImmediate(r));
const pressIn = (sheet, act) => sheet.fire('click', { target: { closest: () => ({ dataset: { rsa: act } }) } });

test('the button sits beside Hide in the head, labelled for what it does, and the sheet waits hidden in the glass', async () => {
  const p = page({ 'restart.state': { id: 0 } });
  const end = p.head.kids[0];
  assert.equal(end.className, 'rsa-end');
  assert.deepEqual(end.kids.map(k => k.id || k.tag), ['rsa', 'button'], 'the button, then Hide');
  assert.ok(p.head.classList.contains('rsa-on'));
  assert.equal(p.ui.button.getAttribute('aria-label'), 'Restart all terminals. Each one resumes where it was.');
  assert.equal(p.ui.button.getAttribute('aria-haspopup'), 'dialog');
  assert.equal(p.ui.sheet.hidden, true);
  assert.equal(p.inner.kids[0], p.ui.sheet);
  assert.equal(p.sheetHead.kids[0].id, 'rsa-style');
  await tick();
  assert.deepEqual(p.calls, [['restart.state', undefined]], 'it asks once whether a run is going');
});

test('pressed: it asks first with the count, Restart all runs it, and the sheet shows the run as the shell tells it', async () => {
  const p = page({ 'restart.state': { id: 0 }, 'restart.plan': PLAN, 'restart.run': { ok: true, view: { ...RUNNING, done: 0, say: 'Restarted 0 of 3.' } } });
  p.ui.button.fire('click');
  await tick();
  assert.equal(p.ui.sheet.hidden, false);
  assert.match(p.ui.sheet.innerHTML, /Restart all <span class="num">3<\/span> terminals\?/);
  assert.equal(p.ui.sheet.focused, 1, 'Restart all takes the keyboard');
  assert.equal(p.ui.button.getAttribute('aria-expanded'), 'true');
  pressIn(p.ui.sheet, 'go');
  await tick();
  assert.deepEqual(p.calls.map(c => c[0]), ['restart.state', 'restart.plan', 'restart.run']);
  assert.match(p.ui.sheet.innerHTML, /Restarted <span class="num">0<\/span> of/);
  assert.ok(p.ui.button.classList.contains('busy'), 'the arrow turns while it goes');
  p.listeners.restart(RUNNING);
  assert.match(p.ui.sheet.innerHTML, /Restarts when this turn ends\./);
  assert.match(p.ui.button.getAttribute('aria-label'), /Restarted 1 of 3\./);
  p.listeners.restart({ ...RUNNING, running: false, finished: true, done: 3, waiting: 0, say: 'Restarted 3 of 3.', items: [] });
  assert.equal(p.ui.button.classList.contains('busy'), false);
  assert.equal(p.timers.at(-1)[1], R.CLOSE_AFTER_MS, 'every terminal back: it puts itself away after a moment');
  p.timers.at(-1)[0]();
  assert.equal(p.ui.sheet.hidden, true);
});

test('Cancel, Esc and a press elsewhere put it away; pressed again during a run it shows the run, not the confirm', async () => {
  const p = page({ 'restart.state': { ...RUNNING }, 'restart.plan': PLAN });
  await tick();
  assert.ok(p.ui.button.classList.contains('busy'), 'a run going when the page opens shows');
  p.ui.button.fire('click');
  await tick();
  assert.equal(p.ui.state().mode, 'progress');
  assert.equal(p.calls.filter(c => c[0] === 'restart.plan').length, 0);
  p.winHeard.keydown.forEach(fn => fn({ key: 'Escape' }));
  assert.equal(p.ui.sheet.hidden, true);
  p.ui.button.fire('click');
  await tick();
  p.docHeard.pointerdown.forEach(fn => fn({ target: p.ui.sheet }));
  assert.equal(p.ui.sheet.hidden, false, 'a press inside keeps it');
  p.docHeard.pointerdown.forEach(fn => fn({ target: p.hide }));
  assert.equal(p.ui.sheet.hidden, true);
  const q = page({ 'restart.state': { id: 0 }, 'restart.plan': PLAN });
  q.ui.button.fire('click');
  await tick();
  pressIn(q.ui.sheet, 'cancel');
  assert.equal(q.ui.sheet.hidden, true);
  assert.ok(q.ui.button.focused >= 1, 'the keyboard goes back to the button');
});

test('a refused run or an unreachable shell says why in the sheet', async () => {
  const p = page({ 'restart.state': null, 'restart.plan': PLAN, 'restart.run': { ok: false, error: 'No terminal of yours is running, so there is nothing to restart.' } });
  p.ui.button.fire('click');
  await tick();
  pressIn(p.ui.sheet, 'go');
  await tick();
  assert.match(p.ui.sheet.innerHTML, /role="alert">No terminal of yours is running/);
  const q = page({ 'restart.state': null, 'restart.plan': () => { throw new Error('gone'); } });
  q.ui.button.fire('click');
  await tick();
  assert.match(q.ui.sheet.innerHTML, /Covort cannot be reached right now, so nothing restarted\./);
  assert.equal(R.mount({}), null, 'a page it cannot wire');
});

test('hub.html loads the module, mounts it beside Hide without a line more, and its sheet never starts a drag or talk', () => {
  assert.match(PAGE, /<script src="\/web\/orb-model\.js"><\/script><script src="\/web\/hub-restart\.js"><\/script>/);
  assert.match(PAGE, /window\.AidinalHubRestart\.mount\(\{ doc: document, call, on: [^\n]*head: \$\('#head'\), hide: \$\('#hide'\), inner: \$\('\.inner'\) \}\);/);
  assert.match(PAGE, /const NOT_BUBBLE = '\.views, \.reply, \.grip, \.rsa-pop';/);
  assert.ok(PAGE.split(/\r?\n/).length <= 650);
  const lines = fs.readFileSync(path.join(ROOT, 'web/hub-restart.js'), 'utf8').split(/\r?\n/).length;
  assert.ok(lines <= 400, `web/hub-restart.js has ${lines} lines`);
});

test('every word it shows is a plain full sentence or a button name, with no em dash or exclamation mark', () => {
  const text = [...Object.values(R.WORDS), R.confirmHtml(PLAN), R.progressHtml(RUNNING)].join(' ');
  assert.doesNotMatch(text, /[\u2014!]/);
  for (const s of [R.WORDS.button, R.WORDS.working, R.WORDS.notNow, R.WORDS.goesOn]) assert.match(s, /^[A-Z][^]*[.?]$/, s);
});
