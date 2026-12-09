'use strict';
// The viewer window, teammates' orbs, the orb's account menu and Live on screen, rendered hidden (see
// tools/render/harness.js). The doors answer made-up people and numbers; nothing real is read.
//   sat-plain.png       a helper's viewer in Plain: what it was asked, its step, what it has done, whose it is, Stop
//   sat-terminal.png    the same viewer's read-only Terminal, with a shell's exact command and its output
//   sat-stop.png        what Stop answered for a helper that cannot be stopped alone, with what can be stopped instead
//   peer.png            a teammate's orb at rest, with its owner's dot
//   card.png            that orb's card in Plain only, with Suggest and Start mine
//   suggest.png         the Suggest box, with what was sent earlier
//   orb-account.png     the open orb with its account pill under the meter, and the talk hint
//   orb-accounts.png    the account menu open over the orb, with the usage lines; also at 460, the smallest open orb
//   live.png            the orb as the Live on screen panel
// Every line of words on a round face must sit inside its circle, and nothing in Plain may be cut off.

const NOW = Date.UTC(2026, 11, 9, 14, 30);
const FACE = Object.freeze({ sat: { width: 500, height: 500 }, peer: { width: 230, height: 204 }, card: { width: 380, height: 440 } });
// main.js: an open orb's window is its size plus 48 by its size plus 78, and its glass is the size less 22.
const openWindow = size => ({ width: size + 48, height: size + 78, glass: size - 22 });
const PANEL = Object.freeze({ width: 300, height: 96 });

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
const SHELL_OUT = '> web@1.4.0 build\r\n> vite build && node scripts/check-pages.js\r\n\r\nvite v6.2.0 building for production...\r\n✓ 412 modules transformed.\r\n' +
  'dist/index.html                 0.62 kB\r\ndist/assets/index-4f2a.css     18.40 kB\r\ndist/assets/index-9c1e.js     241.77 kB\r\n✓ built in 6.81s\r\n\r\nChecking 23 pages...\r\n';
const CANNOT = Object.freeze({ ok: false, how: 'cannot', why: 'This shell is part of a workflow and cannot be stopped alone. You can stop its workflow or the whole orb.',
  offer: [{ kind: 'workflow', id: 'w1' }, { kind: 'orb', id: 'pcone_orb_1' }] });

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
const USAGE = Object.freeze({ at: NOW, week: { used: 0.38, resets: NOW + 2 * 86400000 }, account: { id: 'pat-1', label: 'Pat Max 1', tag: 'Yours, pooled' },
  windows: [{ key: 'five_hour', label: 'Five-hour limit', used: 0.12, resetsAt: NOW + 3600000, say: 'Five-hour limit: 12 percent used.', models: ['fable'] },
    { key: 'seven_day', label: 'Weekly limit', used: 0.38, resetsAt: NOW + 2 * 86400000, say: 'Weekly limit: 38 percent used.', models: ['fable'] }],
  models: [{ model: 'fable', name: 'Fable', tokens: 48210, costUsd: 0, limits: [], say: 'No separate limit is reported for it.' }],
  orb: { tokens: 48210, costUsd: 0, minutes: 6, model: 'fable', account: 'pat-1' } });
const STATUS = Object.freeze({ v: 2, id: 'pcone_orb_1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, state: 'working', waiting: null, mainFailed: '',
  doing: 'Wiring quantities to the room size', step: { n: 4, of: 7 }, minutes: 6, sats: { agents: { running: 0, done: 0 }, shells: { running: 0, done: 0 } }, satellites: [],
  question: '', options: [], failed: '', done: ['Added the line item table to the Estimates tab.', 'Moved tax to the summary row.', 'Ran the tests. 212 passed.'] });
const LIVE_STATUS = Object.freeze({ ...STATUS, name: 'Calendar: sync button', doing: 'Clicking Save on the calendar settings page' });
const METER = Object.freeze({ v: 1, at: 1, model: 'Fable', tokens: { in: 48000, out: 210 } });
const KEYS = Object.freeze({ engine: { talkKey: 'RightAlt' } });

// Runs in the page before its own scripts, after the stand-in shell: the doors answer from the made-up answers given.
function doorsScript(answers) {
  const shell = window.aidinal, counts = {};
  shell.call = (name, payload) => {
    window.__render.calls.push(['call', name, payload]);
    counts[name] = (counts[name] || 0) + 1;
    const a = answers[name];
    const out = Array.isArray(a) ? a[Math.min(counts[name], a.length) - 1] : a;
    return Promise.resolve(out === undefined ? { error: 'Aidinal has no door called ' + name + '.' } : JSON.parse(JSON.stringify(out)));
  };
}
const doors = answers => '(' + doorsScript.toString() + ')(' + JSON.stringify(answers) + ');';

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

async function satViews(kit) {
  const out = [];
  const plainPage = await kit.open({ path: '/viewer?as=sat&test', ...FACE.sat, transparent: true, inject: [kit.shell({}), doors({ 'sat.view': AGENT })] });
  await plainPage.until("!!document.querySelector('#plain .head')");
  out.push({ name: 'sat-plain', ...(await look(kit, plainPage, 'sat-plain.png', '#face > *')) });
  plainPage.close();
  const page = await kit.open({ path: '/viewer?as=sat&test', ...FACE.sat, transparent: true, inject: [kit.shell({}), doors({
    'sat.view': SHELL, 'sat.terminal': [{ cmd: 'npm run build', text: SHELL_OUT, offset: SHELL_OUT.length, more: false, reset: false, live: true, say: '' },
      { cmd: 'npm run build', text: '✓ 23 pages checked.\r\n', offset: SHELL_OUT.length + 21, more: false, reset: false, live: true, say: '' },
      { cmd: 'npm run build', text: '', offset: SHELL_OUT.length + 21, more: false, reset: false, live: true, say: '' }],
    'sat.stop': CANNOT }) ] });
  await page.until("!!document.querySelector('[role=tab]')");
  await page.js("window.__viewer.showTab('terminal'); true");
  await page.until("!!(typeof term === 'object' && term && term.buffer.active.length > 10)");
  await page.wait(1300);
  const text = await page.js("Array.from({ length: term.buffer.active.length }, (_, i) => term.buffer.active.getLine(i).translateToString(true)).join('\\n')");
  if (!/\$ npm run build/.test(text) || !/23 pages checked/.test(text)) kit.fail('The Terminal did not show the command and its growing output.');
  const native = await page.js("getComputedStyle(document.querySelector('.xterm-viewport')).overflowY");
  if (native !== 'hidden') kit.fail('The read-only Terminal shows the browser\'s own scrollbar beside xterm\'s.');
  out.push({ name: 'sat-terminal', ...(await look(kit, page, 'sat-terminal.png', '#face .cap, #face .views, #face .ro, #face .meta, #face .from, #face .stoprow, #face .stopsay', 4)) });
  await page.js("window.__viewer.showTab('plain'); document.querySelector('[data-act=\"stop\"]').click(); true");
  await page.until("!!document.querySelector('.sheet')");
  out.push({ name: 'sat-stop', ...(await look(kit, page, 'sat-stop.png', '#face > *')) });
  page.close();
  return out;
}

async function peers(kit) {
  const out = [];
  const small = await kit.open({ path: '/viewer?as=peer&test', ...FACE.peer, transparent: true, inject: [kit.shell({}), doors({ 'peer.state': { as: 'peer', ...PEER } })] });
  await small.until("!!document.querySelector('.tag .dot')");
  await small.wait(300);
  out.push({ name: 'peer', shot: (await small.shot('peer.png')).file });
  small.close();
  const said = 'Lee sees it as From Pat and says yes or no. Nothing changes in the orb until then.';
  const card = await kit.open({ path: '/viewer?as=card&test', ...FACE.card, transparent: true, inject: [kit.shell({}), doors({
    'peer.state': { as: 'card', ...PEER }, 'viewer.fit': { ok: true, height: 400 }, 'peer.suggest': { ok: true, said }, 'shortcuts.get': KEYS })] });
  await card.until("!!document.querySelector('.card [data-act=\"suggest\"]')");
  await card.wait(300);
  out.push({ name: 'card', shot: (await card.shot('card.png')).file });
  const fits = await card.js("window.__render.calls.filter(c => c[1] === 'viewer.fit').length");
  if (!fits) kit.fail('The card never asked for its window to fit it.');
  await card.js("document.querySelector('[data-act=\"suggest\"]').click(); true");
  await card.until("!!document.querySelector('#words')");
  await card.js("const w = document.querySelector('#words'); w.value = 'Lead with the money collected this week, then the open jobs.'; true");
  await card.wait(200);
  const box = await card.js("({ mini: (document.querySelector('#miniGlass') || {}).width || 0, hint: ((document.querySelector('.suggest .hint') || {}).textContent || ''), foot: document.querySelector('.suggest .foot').textContent, dots: document.querySelectorAll('.suggest .dot').length })");
  if (!box.mini) kit.fail('The Suggest box did not draw the orb as a small drop of its glass.');
  if (box.dots) kit.fail('The Suggest box shows a dot, which only ever stands for a person.');
  if (box.hint !== 'Hold Right Alt to talk') kit.fail('The Suggest box gave the talk hint as: ' + box.hint);
  if (!/From Pat/.test(box.foot)) kit.fail('The Suggest box did not say the person\'s own name: ' + box.foot);
  out.push({ name: 'suggest', ...box, shot: (await card.shot('suggest.png')).file });
  card.close();
  return out;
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

// How many accounts the open menu shows whole, before its list scrolls.
const ROWS_SHOWN = "(() => { const l = document.querySelector('.aclist').getBoundingClientRect(); return [...document.querySelectorAll('.acitem')].filter(b => { const r = b.getBoundingClientRect(); return r.top >= l.top - 0.5 && r.bottom <= l.bottom + 0.5; }).length; })()";

async function accounts(kit) {
  const out = [];
  const page = await orbAt(kit, 540, {});
  const hint = await page.js("document.querySelector('#say').textContent");
  if (!/^Hold Right Alt to talk$/.test(hint)) kit.fail('The open orb did not show the talk hint, it said: ' + hint);
  const caps = await page.js("[...document.querySelectorAll('.cap > *')].map(e => e.id).join(',')");
  if (caps !== 'plus,full,pin,mini,fold,close') kit.fail('The caps read ' + caps + ', not +, the name, the star, then the window buttons.');
  const pillDot = await page.js("getComputedStyle(document.querySelector('#acct .dot')).backgroundColor");
  if (pillDot !== 'rgb(140, 203, 255)') kit.fail('The account pill\'s dot is not its owner\'s colour: ' + pillDot);
  out.push({ name: 'orb-account', size: 540, hint, ...(await look(kit, page, 'orb-account.png', '#face .cap, #face .views, #face .plainwrap, #face .meter, #face .acct, #face .say')) });
  await page.js("document.querySelector('#acct').click(); true");
  await page.until("!document.querySelector('#acwrap').hidden && !!document.querySelector('.uselines')");
  out.push({ name: 'orb-accounts', size: 540, ...(await look(kit, page, 'orb-accounts.png', '#face .cap, #face .views, #face .say')) });
  out.push({ name: 'orb-accounts-menu', size: 540, rows: await page.js(ROWS_SHOWN), ...(await look(kit, page, 'orb-accounts.png', '#acwrap', 4, '#blob')) });
  page.close();
  const small = await orbAt(kit, 460, {});
  await small.js("document.querySelector('#acct').click(); true");
  await small.until("!document.querySelector('#acwrap').hidden");
  out.push({ name: 'orb-accounts-460', size: 460, rows: await small.js(ROWS_SHOWN), ...(await look(kit, small, 'orb-accounts-460.png', '#acwrap', 4, '#blob')) });
  small.close();
  return out;
}

async function livePanel(kit) {
  kit.route('GET /api/state', () => kit.state({ meter: METER, status: null, view: 'plain' }));
  const page = await kit.open({ path: '/orb?id=opus&test', ...PANEL, transparent: true,
    inject: [kit.shell({ glass: 518 }), doors({ 'shortcuts.get': KEYS, 'orb.accounts': ACCOUNTS, 'orb.usage': USAGE, 'live.stop': { ok: true, said: 'Aidinal pressed Esc.' } })] });
  await page.until("typeof M === 'object' && !!M");
  await page.js("window.__render.emit('status', Object.assign(" + JSON.stringify({ ...LIVE_STATUS, model: { id: 'opus', name: 'Opus' } }) + ', { at: Date.now() + 600000 })); true');
  await page.js("window.__render.emit('layout', { mode: 'live', corner: 'top-right', tool: 'mcp__computer-use__left_click' }); true");
  await page.until("document.body.classList.contains('live') && !!document.querySelector('#liveGlass')");
  await page.wait(300);
  const box = await page.js("(() => { const r = document.querySelector('#live').getBoundingClientRect(); const s = document.querySelector('.lstop').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom, s.right, s.bottom]; })()");
  if (box[0] < 0 || box[1] < 0 || box[2] > PANEL.width || box[3] > PANEL.height || box[4] > PANEL.width || box[5] > PANEL.height) kit.fail('The Live panel does not fit its window: ' + box.join(', '));
  const modes = await page.js("window.__render.calls.filter(c => c[0] === 'mode').length");
  const shot = await page.shot('live.png');
  await page.js("window.__render.emit('layout', { mode: 'small', corner: 'top-right' }); true");
  const back = await page.js("!document.body.classList.contains('live') && !document.querySelector('#liveGlass')");
  if (!back) kit.fail('The orb did not come back from the Live panel.');
  page.close();
  return { name: 'live', shot: shot.file, panel: box, modeCalls: modes, back };
}

module.exports = async function viewer(kit) {
  const sat = await satViews(kit);
  const peer = await peers(kit);
  const acc = await accounts(kit);
  const live = await livePanel(kit);
  const summary = { sat, peer, accounts: acc, live };
  kit.write('summary.json', summary);
  return summary;
};
