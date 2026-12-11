'use strict';
// The viewer window, teammates' orbs, the orb's account menu and Live on screen, rendered hidden (see
// tools/render/harness.js). The doors answer made-up people and numbers; nothing real is read.
//   sat-plain.png       a helper's viewer in Plain: what it was asked, its step, what it has done, whose it is, Stop
//   sat-terminal.png    the same viewer's read-only Terminal, with a shell's exact command and its output
//   sat-stop.png        what Stop answered for a helper that cannot be stopped alone, with what can be stopped instead
//   sat-waiting.png     a helper whose orb waits on a menu: Stop says it cannot ask now, and offers the whole orb
//   sat-unsent.png      the same while words wait unsent in the orb's prompt, which Stop's Enter would send
//   peer.png            a teammate's orb at rest, with its owner's dot
//   card.png            that orb's card in Plain only, with Suggest and Start mine
//   suggest.png         the Suggest box, with what was sent earlier
//   orb-account.png     the open orb with its account pill under the meter, and the talk hint
//   orb-accounts.png    the account menu open over the orb, every account whole; also at 460 and 640, with five limits
//   orb-limits.png      the same menu with its Limits open, each limit on its own line
//   orb-switched-460.png  after a switch the menu has closed, and the orb's own line says what the switch did
//   live.png            the orb as the Live on screen panel
// Every line of words on a round face must sit inside its circle, and nothing in Plain may be cut off. The pages are
// also driven: an answer that changes nothing changes nothing on screen, the keyboard keeps its place through a redraw,
// the water moves while it works, clicks go through the see-through part, the Terminal reads once at a time and tries
// again after a refusal, Enter sends one suggestion, the account menu shows every account whole each time it opens
// (after a look at its limits, and after a switch), the orb's page tells what waits unsent in Claude Code's prompt, and
// the Live panel keeps its Stop while its words change.

const NOW = Date.UTC(2026, 11, 9, 14, 30);
const FACE = Object.freeze({ sat: { width: 500, height: 500 }, peer: { width: 230, height: 204 }, card: { width: 380, height: 440 } });
// main.js: an open orb's window is its size plus 48 by its size plus 78, and its glass is the size less 22.
const openWindow = size => ({ width: size + 48, height: size + 78, glass: size - 22 });
const PANEL = Object.freeze({ width: 300, height: 96 });
const STILL_MS = 250;                    // two looks at a canvas this far apart differ only if its water moves

const AGENT = Object.freeze({
  as: 'sat', id: 'a2', kind: 'agent', kindWord: 'agent', state: 'running', running: true, label: 'An agent is running.', heading: 'Check the tax table against the price book.',
  minutes: 4, model: 'Sonnet', step: { n: 2, of: 4, label: 'Step 2 of 4' }, done: ['Read the tax table.', 'Listed the 14 items with a tax code.'],
  touching: ['estimates/tax.ts', 'estimates/price-book.ts'], orb: { name: 'Estimates: room quantities', model: 'Fable' }, color: '#2563EB', glow: 'working',
  stop: { how: 'ask-orb', say: 'Stop asks the orb to end this background task and leave the rest running.', offer: [] }, terminal: 'transcript',
});
const SHELL = Object.freeze({
  ...AGENT, id: 'toolu_bg1', kind: 'shell', kindWord: 'shell', label: 'A shell is running.', heading: 'Run the build and the page tests.', minutes: 3, model: '',
  step: null, done: [], touching: ['apps/web/build.ts'], color: '#E2620E', terminal: 'live',
});
const WAITING = 'The orb is waiting for an answer, so Stop cannot ask it now. Answer it in the orb, or stop the whole orb.';
const SHELL_WAITING = Object.freeze({ ...SHELL, stop: { how: 'waiting', say: 'The orb is waiting for an answer, so Stop cannot ask it now.', offer: [{ kind: 'orb', id: 'pcone_orb_1' }] } });
const UNSENT = 'Words wait unsent in the orb\'s prompt, and Stop would send them with its own. Send or clear them in the orb, or stop the whole orb.';
const SHELL_UNSENT = Object.freeze({ ...SHELL, stop: { how: 'unsent', say: 'Words wait unsent in the orb\'s prompt, so Stop cannot ask it now.', offer: [{ kind: 'orb', id: 'pcone_orb_1' }] } });
const SHELL_OUT = '> web@1.4.0 build\r\n> vite build && node scripts/check-pages.js\r\n\r\nvite v6.2.0 building for production...\r\n✓ 412 modules transformed.\r\n' +
  'dist/index.html                 0.62 kB\r\ndist/assets/index-4f2a.css     18.40 kB\r\ndist/assets/index-9c1e.js     241.77 kB\r\n✓ built in 6.81s\r\n\r\nChecking 23 pages...\r\n';
const CHECKED = '✓ 23 pages checked.\r\n';
const CANNOT = Object.freeze({ ok: false, how: 'cannot', why: 'This shell is part of a workflow and cannot be stopped alone. You can stop its workflow or the whole orb.',
  offer: [{ kind: 'workflow', id: 'w1' }, { kind: 'orb', id: 'pcone_orb_1' }] });
// The shell's output by where a read starts, as the part answers it: from the start, from where that ended, and on.
const READS = (() => {
  const first = SHELL_OUT.length, next = first + CHECKED.length, base = { cmd: 'npm run build', more: false, reset: false, live: true, say: '' };
  return { start: { ...base, text: SHELL_OUT, offset: first }, [first]: { ...base, text: CHECKED, offset: next }, rest: { ...base, text: '', offset: next } };
})();

const LEE = Object.freeze({ id: 'lee', name: 'Lee', color: '#e3a6ff', online: true });
const PEOPLE = Object.freeze([{ id: 'pat', name: 'Pat', color: '#8ccbff' }, { id: 'lee', name: 'Lee', color: '#e3a6ff' }]);
const LEE_ORB = Object.freeze({ id: 'lee_orb_1', name: 'Owner report', model: { id: 'opus', name: 'Opus' }, state: 'working', minutes: 14, step: { n: 3, of: 5 },
  doing: 'Writing the Monday summary', done: ['Pulled last week\'s jobs and payments.', 'Drafted the layout of the email.'], touching: { files: ['reports/owner.ts'] } });
const PEER = Object.freeze({ person: LEE, orb: LEE_ORB, color: '#7C3AED', me: { id: 'pat', name: 'Pat' },
  view: { heading: 'Writing the Monday summary', step: { n: 3, of: 5, label: 'Step 3 of 5' }, done: LEE_ORB.done, say: '', tone: 'working' },
  sent: [{ text: 'Use the short job names in the table.', at: NOW - 40 * 60000 }, { text: 'Send it on Friday, not Monday.', at: NOW - 3 * 3600000 }] });

const ACCOUNTS = Object.freeze({ current: 'pat-1', items: [
  { id: 'pat-1', label: 'Pat Max 1', provider: 'claude', slot: 'account-1', owner: 'pat', group: 'yours', tag: 'Yours, pooled', on: true, signedIn: true, say: '' },
  { id: 'pat-2', label: 'Pat Max 2', provider: 'claude', slot: 'account-2', owner: 'pat', group: 'yours', tag: 'Yours', on: true, signedIn: true, say: 'Left out of the team pool.' },
  { id: 'lee-3', label: 'Lee Max 3', provider: 'claude', slot: 'account-3', owner: 'lee', group: 'pooled', tag: 'Pooled, from Lee', on: true, signedIn: true, say: '' },
  { id: 'lee-4', label: 'Lee Max 4', provider: 'claude', slot: '', owner: 'lee', group: 'pooled', tag: 'Pooled, from Lee', on: false, signedIn: false,
    say: 'Lee signs in to this account once on this computer, and then it works here.' },
] });
// Five limit windows, each its own line (approach.md risk 12), as orb.usage gives them.
const WINDOWS = Object.freeze([['five_hour', 'Five-hour limit', 0.12], ['seven_day', 'Weekly limit', 0.38], ['seven_day_opus', 'Weekly Opus limit', 0.21],
  ['seven_day_sonnet', 'Weekly Sonnet limit', 0.09], ['seven_day_oauth_apps', 'Weekly limit for connected apps', 0.02]]
  .map(([key, label, used]) => ({ key, label, used, resetsAt: NOW + 2 * 86400000, say: `${label}: ${Math.round(used * 100)} percent used.`, models: ['fable'] })));
const USAGE = Object.freeze({ at: NOW, week: { used: 0.38, resets: NOW + 2 * 86400000 }, account: { id: 'pat-1', label: 'Pat Max 1', tag: 'Yours, pooled' }, windows: WINDOWS,
  models: [{ model: 'fable', name: 'Fable', tokens: 48210, costUsd: 0, limits: [], say: 'No separate limit is reported for it.' }],
  orb: { tokens: 48210, costUsd: 0, minutes: 6, model: 'fable', account: 'pat-1' } });
const STATUS = Object.freeze({ v: 2, id: 'pcone_orb_1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, state: 'working', waiting: null, mainFailed: '',
  doing: 'Wiring quantities to the room size', step: { n: 4, of: 7 }, minutes: 6, sats: { agents: { running: 0, done: 0 }, shells: { running: 0, done: 0 } }, satellites: [],
  question: '', options: [], failed: '', done: ['Added the line item table to the Estimates tab.', 'Moved tax to the summary row.', 'Ran the tests. 212 passed.'] });
const LIVE_STATUS = Object.freeze({ ...STATUS, name: 'Calendar: sync button', doing: 'Clicking Save on the calendar settings page' });
const METER = Object.freeze({ v: 1, at: 1, model: 'Fable', tokens: { in: 48000, out: 210 } });
const KEYS = Object.freeze({ engine: { talkKey: 'RightAlt' } });

// Runs in the page before its own scripts, after the stand-in shell: the doors answer from the made-up answers given.
// An answer is one value, a list given in turn (the last one again after), or { byFrom } for the read-only Terminal,
// which answers by where a read starts (start for none, rest for any other), after failFirst refusals. opts.delay holds
// a door's answer back that many ms.
function doorsScript(answers, opts) {
  const shell = window.aidinal, counts = {}, delay = (opts && opts.delay) || {};
  const pick = (name, payload) => {
    const a = answers[name], n = (counts[name] = (counts[name] || 0) + 1);
    if (!a || typeof a !== 'object' || !a.byFrom) return Array.isArray(a) ? a[Math.min(n, a.length) - 1] : a;
    if (n <= (a.failFirst || 0)) return { error: 'The output file is in use just now.' };
    return a.byFrom[payload && Number.isInteger(payload.from) ? String(payload.from) : 'start'] || a.byFrom.rest;
  };
  shell.call = (name, payload) => {
    window.__render.calls.push(['call', name, payload]);
    const out = pick(name, payload), value = out === undefined ? { error: 'Covort has no door called ' + name + '.' } : JSON.parse(JSON.stringify(out));
    return delay[name] ? new Promise(r => setTimeout(() => r(value), delay[name])) : Promise.resolve(value);
  };
}
const doors = (answers, opts) => '(' + doorsScript.toString() + ')(' + JSON.stringify(answers) + ', ' + JSON.stringify(opts || {}) + ');';

// Runs in the page: each line of words shown inside a round face (or the glass) that leaves its circle, and each Plain
// line cut off.
function wordsOutside(sel, circle) {
  const face = document.querySelector(circle || '#face').getBoundingClientRect(), cx = face.left + face.width / 2, cy = face.top + face.height / 2, R = face.width / 2;
  const plain = document.querySelector('#plain'), pb = plain ? plain.getBoundingClientRect() : null, out = [], cut = [];
  let lines = 0;
  for (const root of document.querySelectorAll(sel)) {
    if (!root.getClientRects().length || getComputedStyle(root).visibility === 'hidden') continue;
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const box = n.parentElement.closest('.aclist'), clip = box ? box.getBoundingClientRect() : null;   // a menu scrolls what it cannot show
      for (const b of range.getClientRects()) {
        if (clip && (b.bottom <= clip.top + 0.5 || b.top >= clip.bottom - 0.5)) continue;
        lines++;
        if ([[b.left, b.top], [b.right, b.top], [b.left, b.bottom], [b.right, b.bottom]].some(([x, y]) => Math.hypot(x - cx, y - cy) > R + 0.5)) out.push(n.textContent.trim().slice(0, 40));
        if (pb && plain.contains(n) && b.bottom > pb.bottom + 0.5) cut.push(n.textContent.trim().slice(0, 40));
      }
    }
  }
  return { lines, out, cut };
}
const check = (sel, circle) => '(' + wordsOutside.toString() + ')(' + JSON.stringify(sel) + ', ' + JSON.stringify(circle || '#face') + ')';

async function look(kit, page, name, sel, least = 4, circle = '#face') {
  await page.wait(300);
  const got = await page.js(check(sel, circle)), shot = await page.shot(name);
  const problems = [...got.out.map(t => 'outside the face: ' + t), ...got.cut.map(t => 'cut off: ' + t), ...(got.lines >= least ? [] : ['only ' + got.lines + ' lines of words'])];
  if (problems.length) kit.fail(name + ': ' + problems.join('; ') + '.');
  return { shot: shot.file, lines: got.lines, problems };
}

// Whether a canvas's picture changes over STILL_MS: its water moves.
const moves = sel => `(async () => { const c = document.querySelector(${JSON.stringify(sel)}); if (!c) return null; const a = c.toDataURL(); ` +
  `await new Promise(r => setTimeout(r, ${STILL_MS})); return a !== c.toDataURL(); })()`;
// The pointer moved over each point in turn, and what the page asked of viewer.through each time.
const pointerAt = points => `(() => { for (const [x, y] of ${JSON.stringify(points)}) window.dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y })); ` +
  "return window.__render.calls.filter(c => c[1] === 'viewer.through').map(c => c[2] && c[2].on); })()";
const terminalText = "Array.from({ length: term.buffer.active.length }, (_, i) => term.buffer.active.getLine(i).translateToString(true)).join('\\n')";
const satPage = (kit, answers, opts) => kit.open({ path: '/viewer?as=sat&test', ...FACE.sat, transparent: true, inject: [kit.shell({}), doors(answers, opts)] });

async function until(kit, page, code, ms, sentence) {
  try { await page.until(code, ms); return true; } catch { kit.fail(sentence); return false; }
}

// A helper in Plain: an answer that changes nothing leaves the face as it is, a change keeps the keyboard's place, the
// water moves while it runs and stops for reduced motion, and clicks go through outside the glass.
async function satPlain(kit) {
  const page = await satPage(kit, { 'sat.view': [AGENT, AGENT, AGENT, { ...AGENT, minutes: 5 }] });
  await page.until("!!document.querySelector('#plain .head')");
  const shot = await look(kit, page, 'sat-plain.png', '#face > *');
  await page.js("window.__stop = document.querySelector('[data-act=\"stop\"]'); window.__stop.focus(); true");
  await page.wait(2400);
  if (!(await page.js("document.querySelector('[data-act=\"stop\"]') === window.__stop && document.activeElement === window.__stop"))) {
    kit.fail('The helper\'s viewer drew its face again for an answer that changed nothing, and the keyboard lost its place.');
  }
  await until(kit, page, "document.querySelector('.meta').textContent.includes('5 minutes')", 9000, 'The helper\'s viewer never showed the new minutes.');
  if (await page.js("(document.activeElement || {}).dataset ? document.activeElement.dataset.act : ''") !== 'stop') kit.fail('After the face was drawn again, the keyboard was not back on Stop.');
  const moving = await page.js(moves('#water'));
  if (!moving) kit.fail('The helper\'s water is a still frame while it runs.');
  await page.js("window.__render.emit('look', { jiggle: 0.4, openDepth: 0.3, reduceMotion: 'on' }); true");
  await page.wait(100);
  const calm = !(await page.js(moves('#water')));
  if (!calm) kit.fail('The helper\'s water kept moving with reduced motion on.');
  const through = await page.js(pointerAt([[8, 8], [250, 250], [495, 495]]));
  if (JSON.stringify(through) !== '[true,false,true]') kit.fail('The helper\'s viewer did not let clicks through outside its glass: ' + JSON.stringify(through));
  page.close();
  return { name: 'sat-plain', ...shot, moving, calm, through };
}

// The read-only Terminal: two reads asked at once write once, its output grows, and Stop answers in a sheet.
async function satTerminal(kit) {
  const page = await satPage(kit, { 'sat.view': SHELL, 'sat.terminal': { byFrom: READS }, 'sat.stop': CANNOT });
  await page.until("!!document.querySelector('[role=tab]')");
  await page.js("window.__viewer.showTab('terminal'); window.__viewer.showTab('terminal'); true");
  await until(kit, page, '!!(typeof term === \'object\' && term && /23 pages checked/.test(' + terminalText + '))', 6000, 'The Terminal did not show the command and its growing output.');
  const text = await page.js(terminalText);
  const once = (text.match(/\$ npm run build/g) || []).length === 1 && (text.match(/vite v6\.2\.0/g) || []).length === 1;
  if (!once) kit.fail('Two reads asked at once both wrote the same output in the Terminal.');
  const native = await page.js("getComputedStyle(document.querySelector('.xterm-viewport')).overflowY");
  if (native !== 'hidden') kit.fail('The read-only Terminal shows the browser\'s own scrollbar beside xterm\'s.');
  const shot = await look(kit, page, 'sat-terminal.png', '#face .cap, #face .views, #face .ro, #face .meta, #face .from, #face .stoprow, #face .stopsay', 4);
  await page.js("window.__viewer.showTab('plain'); document.querySelector('[data-act=\"stop\"]').click(); true");
  await page.until("!!document.querySelector('.sheet')");
  const stop = await look(kit, page, 'sat-stop.png', '#face > *');
  page.close();
  const retry = await satPage(kit, { 'sat.view': SHELL, 'sat.terminal': { failFirst: 1, byFrom: READS } });
  await retry.until("!!document.querySelector('[role=tab]')");
  await retry.js("window.__viewer.showTab('terminal'); true");
  const tried = await until(kit, retry, '!!(typeof term === \'object\' && term && /\\$ npm run build/.test(' + terminalText + '))', 6000,
    'The Terminal stopped for good after one refused read.');
  retry.close();
  return [{ name: 'sat-terminal', ...shot, once }, { name: 'sat-stop', ...stop }, { name: 'sat-retry', tried }];
}

// A helper whose orb cannot be asked now, since it waits on a menu or words wait unsent in its prompt: the preview says
// Stop cannot ask now, and Stop offers the whole orb.
async function satRefused(kit, name, view, why) {
  const page = await satPage(kit, { 'sat.view': view, 'sat.stop': { ok: false, how: view.stop.how, why, offer: [{ kind: 'orb', id: 'pcone_orb_1' }] } });
  await page.until("!!document.querySelector('.stopsay')");
  await page.js("document.querySelector('[data-act=\"stop\"]').click(); true");
  await page.until("!!document.querySelector('.sheet [data-act=\"stop-orb\"]')");
  const shot = await look(kit, page, name + '.png', '#face > *');
  page.close();
  return { name, ...shot };
}

async function peerSmall(kit) {
  const small = await kit.open({ path: '/viewer?as=peer&test', ...FACE.peer, transparent: true, inject: [kit.shell({}), doors({ 'peer.state': { as: 'peer', ...PEER } })] });
  await small.until("!!document.querySelector('.tag .dot')");
  await small.wait(300);
  const shot = (await small.shot('peer.png')).file;
  const moving = await small.js(moves('#water'));
  if (!moving) kit.fail('A working teammate\'s orb is a still frame.');
  const through = await small.js(pointerAt([[3, 3], [115, 87], [3, 200], [115, 166]]));
  if (JSON.stringify(through) !== '[true,false,true,false]') kit.fail('A teammate\'s orb did not let clicks through off its glass and its name: ' + JSON.stringify(through));
  small.close();
  return { name: 'peer', shot, moving, through };
}

// Enter twice, and Enter held down, send one suggestion; Send waits and says so while it goes.
async function sendOnce(kit, card) {
  await card.js("(() => { const w = document.querySelector('#words'), key = o => w.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...o })); " +
    'key({}); key({}); key({ repeat: true }); return true; })()');
  await card.wait(150);
  const sending = await card.js("(() => { const b = document.querySelector('[data-act=\"send\"]'); return { disabled: b.disabled, label: b.textContent, readOnly: document.querySelector('#words').readOnly }; })()");
  if (!sending.disabled || sending.label !== 'Sending…' || !sending.readOnly) kit.fail('While a suggestion was on its way, Send did not wait: ' + JSON.stringify(sending));
  await until(kit, card, "!!(window.__viewer.state().suggest || {}).said", 5000, 'The card never said what Suggest did.');
  const sends = await card.js("window.__render.calls.filter(c => c[1] === 'peer.suggest').length");
  if (sends !== 1) kit.fail('Enter in the Suggest box sent ' + sends + ' suggestions, not one.');
  const after = await card.js("({ words: document.querySelector('#words').value, enabled: !document.querySelector('[data-act=\"send\"]').disabled })");
  if (after.words || !after.enabled) kit.fail('After the suggestion went, the box did not clear and Send did not come back: ' + JSON.stringify(after));
  return { sending, sends, after };
}

async function peerCard(kit) {
  const said = 'Lee sees it as From Pat and says yes or no. Nothing changes in the orb until then.';
  const card = await kit.open({ path: '/viewer?as=card&test', ...FACE.card, transparent: true, inject: [kit.shell({}), doors({
    'peer.state': { as: 'card', ...PEER }, 'viewer.fit': { ok: true, height: 400 }, 'peer.suggest': { ok: true, said }, 'shortcuts.get': KEYS }, { delay: { 'peer.suggest': 700 } })] });
  await card.until("!!document.querySelector('.card [data-act=\"suggest\"]')");
  await card.wait(300);
  const shot = (await card.shot('card.png')).file;
  if (!(await card.js("window.__render.calls.filter(c => c[1] === 'viewer.fit').length"))) kit.fail('The card never asked for its window to fit it.');
  const through = await card.js(pointerAt([[2, 2], [190, 100]]));
  if (JSON.stringify(through) !== '[true,false]') kit.fail('A card did not let clicks through around it: ' + JSON.stringify(through));
  await card.js("document.querySelector('[data-act=\"suggest\"]').click(); true");
  await card.until("!!document.querySelector('#words')");
  await card.js("const w = document.querySelector('#words'); w.value = 'Lead with the money collected this week, then the open jobs.'; true");
  await card.wait(200);
  const box = await card.js("({ mini: (document.querySelector('#miniGlass') || {}).width || 0, hint: ((document.querySelector('.suggest .hint') || {}).textContent || ''), foot: document.querySelector('.suggest .foot').textContent, dots: document.querySelectorAll('.suggest .dot').length })");
  if (!box.mini) kit.fail('The Suggest box did not draw the orb as a small drop of its glass.');
  if (box.dots) kit.fail('The Suggest box shows a dot, which only ever stands for a person.');
  if (box.hint !== 'Hold anywhere or hold Right Alt to talk') kit.fail('The Suggest box gave the talk hint as: ' + box.hint);
  if (!/From Pat/.test(box.foot)) kit.fail('The Suggest box did not say the person\'s own name: ' + box.foot);
  const suggestShot = (await card.shot('suggest.png')).file;
  const sent = await sendOnce(kit, card);
  card.close();
  return [{ name: 'card', shot, through }, { name: 'suggest', ...box, shot: suggestShot, sent }];
}

async function orbAt(kit, size, extra) {
  const w = openWindow(size);
  kit.route('GET /api/state', () => kit.state({ meter: METER, status: null, view: 'plain' }));
  const page = await kit.open({ path: '/orb?id=fable&open&test', width: w.width, height: w.height, transparent: true,
    inject: [kit.shell({ glass: w.glass }), doors({ 'shortcuts.get': KEYS, 'orb.accounts': ACCOUNTS, 'orb.usage': USAGE, 'people.colors': { people: PEOPLE }, 'views.meter': { meter: METER }, ...extra })] });
  await page.until("!document.body.classList.contains('small') && typeof term === 'object' && !!term");
  await page.js("window.__render.emit('status', Object.assign(" + JSON.stringify(STATUS) + ', { at: Date.now() + 600000 })); true');
  await page.until("!document.querySelector('#acct').hidden");
  return page;
}

// How many accounts the open menu shows whole, and whether its list has to scroll for the rest.
const ROWS_SHOWN = "(() => { const l = document.querySelector('.aclist'), box = l.getBoundingClientRect(), items = [...document.querySelectorAll('.acitem')]; " +
  'return { whole: items.filter(b => { const r = b.getBoundingClientRect(); return r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5; }).length, ' +
  'all: items.length, scrolls: l.scrollHeight > l.clientHeight + 1 }; })()';
// A pooled account that is not signed in here is dimmed, but the line that says what to do keeps its full colour.
const DIMMED = "(() => { const b = document.querySelector('.acitem:disabled'), o = el => getComputedStyle(el).opacity; " +
  "return { item: o(b), name: o(b.querySelector('.aname')), say: o(b.querySelector('.asay')) }; })()";

const SWITCHED = 'The orb is starting again on that account, on the same chat.';
const PRESS_PILL = "document.querySelector('#acct').click(); true";
const MENU_OPEN = "!document.querySelector('#acwrap').hidden && !!document.querySelector('.usehead')";
const MENU_SHUT = "document.querySelector('#acwrap').hidden";
const wholeOrNot = (size, when, rows) => `At ${size}${when} the account menu shows ${rows.whole} of ${rows.all} accounts whole${rows.scrolls ? ' and scrolls' : ''}.`;

async function menuAt(kit, size) {
  const page = await orbAt(kit, size, { 'orb.switchAccount': { ok: true, did: 'resumed' } });
  await page.js(PRESS_PILL);
  await page.until(MENU_OPEN);
  const rows = await page.js(ROWS_SHOWN);
  if (rows.whole !== rows.all || rows.scrolls) kit.fail(wholeOrNot(size, '', rows));
  return { page, rows };
}

// Opened again after a look at its limits, the menu has Limits closed and every account whole: Limits closes with it.
async function reopened(kit, page, size) {
  await page.js("(() => { const b = document.querySelector('[data-act=\"limits\"]'); if (b.getAttribute('aria-expanded') !== 'true') b.click(); return true; })()");
  await until(kit, page, "!document.querySelector('#uselines').hidden", 3000, `At ${size} Limits did not open the usage lines.`);
  await page.js(PRESS_PILL);
  await until(kit, page, MENU_SHUT, 3000, `At ${size} the pill did not close the account menu.`);
  await page.js(PRESS_PILL);
  await until(kit, page, MENU_OPEN, 3000, `At ${size} the pill did not open the account menu again.`);
  const rows = await page.js(ROWS_SHOWN), limits = await page.js("document.querySelector('[data-act=\"limits\"]').getAttribute('aria-expanded')");
  if (rows.whole !== rows.all || rows.scrolls || limits !== 'false') kit.fail(wholeOrNot(size, `, opened again after a look at its limits (Limits ${limits === 'true' ? 'still open' : 'closed'}),`, rows));
  return { rows, limits };
}

// A switch closes the menu and says what it did in the orb's own line, so the menu never gives up the accounts' room.
async function switched(kit, page, size) {
  await page.js("document.querySelector('[data-account=\"pat-2\"]').click(); true");
  const said = await until(kit, page, `${MENU_SHUT} && document.querySelector('#say').textContent === ${JSON.stringify(SWITCHED)}`, 3000,
    `At ${size} a switch of account did not close the menu and say what it did in the orb's own line.`);
  const shot = said && size === 460 ? await look(kit, page, 'orb-switched-460.png', '#face .say, #face .meter, #face .acct', 1) : null;
  await page.js(PRESS_PILL);
  await until(kit, page, MENU_OPEN, 3000, `At ${size} the pill did not open the account menu after a switch.`);
  const rows = await page.js(ROWS_SHOWN);
  if (rows.whole !== rows.all || rows.scrolls) kit.fail(wholeOrNot(size, ', after a switch,', rows));
  return { said, rows, shot: shot ? shot.shot : '' };
}

async function accounts(kit) {
  const out = [];
  const page = await orbAt(kit, 540, {});
  const hint = await page.js("document.querySelector('#say').textContent");
  if (!/^Hold anywhere or hold Right Alt to talk$/.test(hint)) kit.fail('The open orb did not show the talk hint, it said: ' + hint);
  const caps = await page.js("[...document.querySelectorAll('.cap > *')].map(e => e.id).join(',')");
  if (caps !== 'plus,full,pin,mini,fold,close') kit.fail('The caps read ' + caps + ', not +, the name, the star, then the window buttons.');
  const pillDot = await page.js("getComputedStyle(document.querySelector('#acct .dot')).backgroundColor");
  if (pillDot !== 'rgb(140, 203, 255)') kit.fail('The account pill\'s dot is not its owner\'s colour: ' + pillDot);
  out.push({ name: 'orb-account', size: 540, hint, ...(await look(kit, page, 'orb-account.png', '#face .cap, #face .views, #face .plainwrap, #face .meter, #face .acct, #face .say')) });
  page.close();
  for (const size of [540, 460, 640]) {
    const { page: menu, rows } = await menuAt(kit, size), name = size === 540 ? 'orb-accounts' : 'orb-accounts-' + size;
    out.push({ name: name + '-menu', size, rows, ...(await look(kit, menu, name + '.png', '#acwrap', 4, '#blob')) });
    if (size === 540) {
      const dim = await menu.js(DIMMED);
      if (dim.item !== '1' || dim.say !== '1' || dim.name !== '0.5') kit.fail('The pooled account that is not signed in dims its how-to line: ' + JSON.stringify(dim));
      await menu.js("document.querySelector('[data-act=\"limits\"]').click(); true");
      await until(kit, menu, "!!document.querySelector('#uselines') && !document.querySelector('#uselines').hidden", 3000, 'Limits did not open the usage lines.');
      const limits = await menu.js("({ expanded: document.querySelector('[data-act=\"limits\"]').getAttribute('aria-expanded'), lines: document.querySelectorAll('#uselines li').length })");
      if (limits.expanded !== 'true' || limits.lines !== WINDOWS.length + 1) kit.fail('Limits did not open each limit on its own line: ' + JSON.stringify(limits));
      out.push({ name: 'orb-limits', size, dim, limits, ...(await look(kit, menu, 'orb-limits.png', '#acwrap', 4, '#blob')) });
    }
    out.push({ name: name + '-again', size, ...(await reopened(kit, menu, size)) }, { name: name + '-switched', size, ...(await switched(kit, menu, size)) });
    menu.close();
  }
  return out;
}

// The orb's page tells the viewer part what waits unsent in Claude Code's prompt (sat.prompt), so a helper's Stop never
// sends it: what the person types, dictates or clears in the Terminal, and Enter; nothing for keys that answer a menu
// or for the terminal's own answers to a query; and Claude Code's end empties it.
async function promptWiring(kit) {
  const page = await orbAt(kit, 540, { 'views.state': { running: true, startedAt: 1 }, 'sat.prompt': { ok: true } });
  const told = "window.__render.calls.filter(c => c[1] === 'sat.prompt').map(c => c[2])";
  const status = over => "window.__render.emit('status', Object.assign(" + JSON.stringify({ ...STATUS, ...over }) + ', { at: Date.now() + 600000 })); true';
  const steps = [
    ['typed', "term.input('Also fix the login page'); true", [{ unsent: true, sent: false }]],
    ['answers', "term.input('\\x1b[I'); term.input('\\x1b[12;1R'); term.input('\\x1b[?1;2c'); true", []],
    ['enter', "term.input('\\r'); true", [{ unsent: false, sent: true }]],
    ['menu', status({ state: 'keys', waiting: 'keys' }), []],
    ['menu keys', "term.input('2'); term.input('\\r'); true", []],
    ['dictated', status({ state: 'working', waiting: null }) + "; setChoice({ set: 'terminal' }); typeIn('check the tests'); true", [{ unsent: true, sent: false }]],
    ['cleared', 'clearBox(); true', [{ unsent: false, sent: true }]],
    ['typed again', "term.input('x'); true", [{ unsent: true, sent: false }]],
    ['ended', "window.__render.emit('termExit'); true", [{ unsent: false, sent: false }]],
    ['after the end', "term.input('y'); true", []],
  ];
  const seen = [];
  for (const [what, code, want] of steps) {
    const before = (await page.js(told)).length;
    await page.js(code);
    await page.wait(120);
    const got = (await page.js(told)).slice(before);
    seen.push({ what, got });
    if (JSON.stringify(got) !== JSON.stringify(want)) kit.fail(`The orb's page told sat.prompt ${JSON.stringify(got)} for ${what}, not ${JSON.stringify(want)}.`);
  }
  page.close();
  return { name: 'prompt', seen };
}

// The Live panel: drawn once as it starts, its words changed in place as the status comes, its glass moving and the
// hidden water left alone, then the orb back.
async function livePanel(kit) {
  kit.route('GET /api/state', () => kit.state({ meter: METER, status: null, view: 'plain' }));
  const page = await kit.open({ path: '/orb?id=opus&test', ...PANEL, transparent: true,
    inject: [kit.shell({ glass: 518 }), doors({ 'shortcuts.get': KEYS, 'orb.accounts': ACCOUNTS, 'orb.usage': USAGE, 'live.stop': { ok: true, said: 'Covort pressed Esc.' } })] });
  await page.until("typeof M === 'object' && !!M");
  const status = s => "window.__render.emit('status', Object.assign(" + JSON.stringify({ ...s, model: { id: 'opus', name: 'Opus' } }) + ', { at: Date.now() + 600000 })); true';
  await page.js(status(LIVE_STATUS));
  await page.js("window.__render.emit('layout', { mode: 'live', corner: 'top-right', tool: 'mcp__computer-use__left_click' }); true");
  await page.until("document.body.classList.contains('live') && !!document.querySelector('#liveGlass')");
  await page.wait(300);
  const box = await page.js("(() => { const r = document.querySelector('#live').getBoundingClientRect(); const s = document.querySelector('.lstop').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom, s.right, s.bottom]; })()");
  if (box[0] < 0 || box[1] < 0 || box[2] > PANEL.width || box[3] > PANEL.height || box[4] > PANEL.width || box[5] > PANEL.height) kit.fail('The Live panel does not fit its window: ' + box.join(', '));
  const modes = await page.js("window.__render.calls.filter(c => c[0] === 'mode').length");
  const shot = await page.shot('live.png');
  await page.js("window.__stop = document.querySelector('.lstop'); true");
  await page.js(status({ ...LIVE_STATUS, doing: 'Typing the new event name' }));
  const kept = await page.js("({ same: document.querySelector('.lstop') === window.__stop, doing: document.querySelector('.ldoing').textContent })");
  if (!kept.same || kept.doing !== 'Typing the new event name.') kit.fail('A status event drew the Live panel again, Stop with it: ' + JSON.stringify(kept));
  const glass = await page.js(moves('#liveGlass')), hidden = await page.js(moves('#water'));
  if (!glass) kit.fail('The Live panel\'s glass is a still frame.');
  if (hidden) kit.fail('The hidden water kept drawing while the orb was the Live panel.');
  await page.js("window.__render.emit('layout', { mode: 'small', corner: 'top-right' }); true");
  const back = await page.js("!document.body.classList.contains('live') && !document.querySelector('#liveGlass')");
  if (!back) kit.fail('The orb did not come back from the Live panel.');
  page.close();
  return { name: 'live', shot: shot.file, panel: box, modeCalls: modes, kept, glassMoves: glass, hiddenDrawn: hidden, back };
}

module.exports = async function viewer(kit) {
  const sat = [await satPlain(kit), ...(await satTerminal(kit)), await satRefused(kit, 'sat-waiting', SHELL_WAITING, WAITING),
    await satRefused(kit, 'sat-unsent', SHELL_UNSENT, UNSENT)];
  const peer = [await peerSmall(kit), ...(await peerCard(kit))];
  const acc = await accounts(kit);
  const prompt = await promptWiring(kit);
  const live = await livePanel(kit);
  const summary = { sat, peer, accounts: acc, prompt, live };
  kit.write('summary.json', summary);
  return summary;
};
