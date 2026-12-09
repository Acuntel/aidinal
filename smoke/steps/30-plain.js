'use strict';
// The orb's face in the running app: orb.html with lib/plain-model.js, web/plain.js and parts/35-views.js. Opened, an
// orb starts the fake Claude Code once and shows its terminal until the first hook event, then Plain: the step of its
// plan and what it has done, built only from its status. Words in the box reach Claude Code as a paste and then Enter;
// Shift with Enter sends nothing. Keys, a question with a picker and a crash each turn the face to the real terminal;
// after the crash nothing starts Claude Code again, not even opening the orb once more, until Restart in Plain or
// Enter in the terminal asks. OSC 8 links in the terminal go through the link door: an https link, a typed web address and a temp .html file
// reach openExternal, which this step catches, and a .bat file is refused in a sentence. Every key is a KeyboardEvent
// made inside the page on xterm's own textarea or the box, never the computer's input and never a window's focus:
// Ctrl+T reaches Claude Code, and Ctrl+Shift+T switches the view and reaches nothing. A drop round the orb answers a
// click through the sat.open door. With the real Claude Code, or with --no-prompt, nothing is started or typed: the
// page is told Claude Code runs, hook lines written by hand drive Plain and the terminal, and what the terminal would
// send is read inside the page.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const S = require('./20-status.js');

const MODEL = 'sonnet';
const START_MS = 60000;
const JOB_MS = 120000;
const QUIET_MS = 1500;                       // a crashed orb is watched this long for a start nobody asked for
const NOTHING_MS = 400;                      // after a key that must reach nothing, how long to look
const SESSION = 'smoke-plain';
const PLAN = 'Smoke plain run [plan create 3] [plan update 1 completed] [bash] [edit]';
const ASK = '[ask Which way should the summary go?|Up|Down]';
// The fake's own [keys] runs npm run deploy, which the guard stops in a self-check before any picker; an MCP server
// asking for input is the other dialog that needs keys.
const KEYS = '[keys elicitation]';
const WEB = 'https://example.com/smoke-plain';
const TYPED = 'https://example.com/smoke-typed';
const LABELS = Object.freeze({ web: 'Open the web page', file: 'Open the page file', bat: 'Run the script file' });
const REFUSED = 'That file runs a program or a script, so it does not open from an orb.';

const VIEW = "document.body.classList.contains('plain') ? 'plain' : 'terminal'";
const PLAIN = "document.querySelector('#plain').textContent";
const SAY = "document.querySelector('#say').textContent";
const BOOTED = "typeof M !== 'undefined' && !!M && typeof openOrb === 'function'";
// What xterm sends on, recorded inside the page; the box's paste markers are left out.
const RECORD = "window.__sent = []; term.onData(d => window.__sent.push(d)); true";
const SENT = "window.__sent.join('').replace(/\\x1b\\[20[01]~/g, '')";

const click = (h, rec, selector) => h.js(rec.win, `document.querySelector(${JSON.stringify(selector)}).click(); true`);
const viewIs = (h, rec, want, what) => h.until(async () => (await h.js(rec.win, VIEW)) === want, { timeout: JOB_MS, what });
const PAGE = "JSON.stringify({ ready: document.readyState, model: typeof M === 'undefined' ? 'not yet' : M ? M.id : 'none', body: document.body ? document.body.className : '' })";
const booted = (h, rec) => h.until(() => h.js(rec.win, BOOTED).catch(() => false), { timeout: START_MS, what: 'the orb page to start' }).catch(async e => {
  const page = await h.js(rec.win, PAGE).catch(x => `unreadable (${x.message})`);
  throw new Error(`${e.message} The page was ${page}.`);
});

// keyCode as Chromium gives it: xterm reads it for Enter, digits and Ctrl with a letter.
const codeOf = key => (key === 'Enter' ? 13 : /^[0-9a-z]$/i.test(key) ? key.toUpperCase().charCodeAt(0) : 0);
const physical = key => (key === 'Enter' ? 'Enter' : /^[0-9]$/.test(key) ? 'Digit' + key : 'Key' + key.toUpperCase());

/** A key pressed inside the page: keydown and keyup on xterm's textarea or the box. Never the computer's input. */
function press(h, rec, where, key, mods = {}) {
  const init = { key, code: physical(key), ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, altKey: false, metaKey: false, bubbles: true, cancelable: true, composed: true };
  const el = where === 'term' ? 'term.textarea' : "document.querySelector('#box')";
  return h.js(rec.win, `(() => {
    const el = ${el}, code = ${codeOf(key)};
    for (const type of ['keydown', 'keyup']) {
      const e = new KeyboardEvent(type, ${JSON.stringify(init)});
      Object.defineProperty(e, 'keyCode', { get: () => code }); Object.defineProperty(e, 'which', { get: () => code });
      el.dispatchEvent(e);
    }
    return true;
  })()`);
}

/** Words written into the box and sent with Enter; gives the number of event lines there were before them. */
async function sendFromBox(h, rec, text) {
  const from = S.linesOf(rec).length, sent = (await h.js(rec.win, SENT)).length;
  await h.js(rec.win, `(() => { const b = document.querySelector('#box'); b.value = ${JSON.stringify(text)}; b.dispatchEvent(new Event('input')); return true; })()`);
  await press(h, rec, 'box', 'Enter');
  const left = await h.js(rec.win, "document.querySelector('#box').value");
  h.assert(left === '', `The box kept ${JSON.stringify(left)} after Enter sent it.`);
  await h.until(async () => (await h.js(rec.win, SENT)).slice(sent).endsWith(text + '\r'), { what: 'the box words, then Enter, to leave the terminal' });
  return from;
}

// Shift with Enter in the box is a new line: nothing is sent and the words stay.
async function shiftEnter(h, rec) {
  const before = await h.js(rec.win, SENT);
  await h.js(rec.win, "document.querySelector('#box').value = 'Two lines'; true");
  await press(h, rec, 'box', 'Enter', { shift: true });
  await h.wait(NOTHING_MS);
  const [kept, after] = [await h.js(rec.win, "document.querySelector('#box').value"), await h.js(rec.win, SENT)];
  h.assert(kept === 'Two lines' && after === before, `Shift with Enter sent the box (${JSON.stringify(kept)} left).`);
  await h.js(rec.win, "document.querySelector('#box').value = ''; true");
}

/** Plain shows every one of the texts. */
const plainShows = (h, rec, texts, what) => h.until(async () => {
  const t = await h.js(rec.win, PLAIN);
  return texts.every(x => t.includes(x)) ? t : '';
}, { timeout: JOB_MS, what });

// ---------- with the fake Claude Code ----------

async function openWithFake(h, rec) {
  let out = '';
  const stop = h.ctx.bus.on('term-data', (r, d) => { if (r === rec) out += d; });
  await booted(h, rec);
  await h.js(rec.win, 'openOrb().then(() => true)');
  const first = await h.js(rec.win, VIEW);
  await h.js(rec.win, RECORD);
  await h.until(() => rec.term && /> $/.test(out), { timeout: START_MS, what: 'the fake Claude Code to start once the orb opened' }).catch(e => {
    const refusal = h.ctx.gate.refusal();
    throw new Error(refusal ? `${e.message} The start gate refused it: ${refusal}` : e.message);
  });
  await h.until(() => rec.ready, { timeout: START_MS, what: 'the orb to see its session start' });
  h.assert(first === 'terminal', `Before its first hook event the face showed ${first}, not the terminal.`);
  await viewIs(h, rec, 'plain', 'Plain once the first hook event came');
  return { screen: () => out, stop };
}

async function planTurn(h, rec) {
  const heads = new Set();
  const from = await sendFromBox(h, rec, PLAN);
  const t = await h.until(async () => {
    heads.add(await h.js(rec.win, "(document.querySelector('#plain .head') || {}).textContent || ''"));
    const now = S.turnAfter(rec, from);
    return now.folded && now.status.state === 'done' && S.wordOf(rec) === 'done' ? now : null;
  }, { timeout: JOB_MS, what: 'the plan turn to be done' });
  h.assert(t.prompt && String(t.prompt.task).includes('Smoke plain run'), `The prompt line is ${JSON.stringify(t.prompt)}.`);
  const { step, done } = t.status;
  h.assert(step && step.n === 1 && step.of === 3, `The step is ${JSON.stringify(step)}, not 1 of 3.`);
  h.assert(done.includes('Step 1.'), `The done list is ${JSON.stringify(done)}, without Step 1.`);
  await plainShows(h, rec, ['Step 1 of 3', ...done.slice(-2)], 'Plain to show the step and the done list');
  h.note(`The box sent its words with Enter. Plain showed ${[...heads].filter(Boolean).map(x => JSON.stringify(x)).join(', ')} and then Step 1 of 3 with: ${done.join(' ')}`);
}

// A marker whose turn waits on the person: the face turns to the terminal, 1 answers Claude Code's own picker there
// once it is drawn, and Plain comes back.
async function waitsInTerminal(h, rec, marker, waiting, screen) {
  const out = screen().length;
  const from = await sendFromBox(h, rec, marker);
  await h.until(async () => (S.statusOf(rec) || {}).waiting === waiting && screen().slice(out).includes('  2. ') && (await h.js(rec.win, VIEW)) === 'terminal',
    { timeout: JOB_MS, what: `the terminal while Claude Code waits for ${waiting}` }).catch(async e => {
    const s = S.statusOf(rec) || {}, seen = { state: s.state, waiting: s.waiting, view: await h.js(rec.win, VIEW), screen: screen().slice(out).slice(-300) };
    throw new Error(`${e.message} It saw ${JSON.stringify(seen)}.`);
  });
  await press(h, rec, 'term', '1');
  await S.doneAfter(h, rec, from, `the ${marker} turn to be done`);
  await viewIs(h, rec, 'plain', `Plain once the ${waiting} were answered in the terminal`);
}

// [crash 3] sent from Plain: the failed line comes and the face turns to the terminal.
async function crashed(h, rec) {
  await click(h, rec, '#vPlain');
  await viewIs(h, rec, 'plain', 'Plain, where the box is');
  await sendFromBox(h, rec, '[crash 3]');
  await h.until(() => S.needsFor(h.ctx, rec, 'failed').find(l => /exit code 3\.$/.test(l.text)), { timeout: JOB_MS, what: 'the failed line' });
  await h.until(async () => !rec.term && (await h.js(rec.win, VIEW)) === 'terminal', { what: 'the terminal once Claude Code ended' });
}

// What the person does to start Claude Code again, and the new start's prompt and session.
async function startsAgain(h, rec, run, ask, how) {
  const from = run.screen().length;
  await ask();
  await h.until(() => rec.term && /> $/.test(run.screen().slice(from)), { timeout: START_MS, what: `${how} to start Claude Code again` });
  await h.until(() => rec.ready, { timeout: START_MS, what: `the start from ${how} to see its session` });
}

async function crashThenAsk(h, rec, run) {
  await crashed(h, rec);
  await h.js(rec.win, 'foldOrb().then(() => openOrb()).then(() => true)');
  await h.wait(QUIET_MS);
  h.assert(!rec.term, 'Claude Code started again without being asked.');
  await click(h, rec, '#vPlain');
  await viewIs(h, rec, 'plain', 'Plain once picked after the crash');
  await plainShows(h, rec, ['exit code 3', 'Restart Claude Code'], 'Plain to say why it stopped, with Restart');
  await startsAgain(h, rec, run, () => click(h, rec, '#plain [data-act="restart"]'), 'Restart in Plain');
  await viewIs(h, rec, 'plain', 'Plain once the new start wrote its first hook line');
  await crashed(h, rec);
  await startsAgain(h, rec, run, () => press(h, rec, 'term', 'Enter'), 'Enter in the terminal');
  h.note('[crash 3] turned the face to the terminal; folded, opened and left alone it started nothing; Plain said why, and its Restart started Claude Code again; after a second [crash 3], Enter in the terminal did.');
}

async function withFake(h) {
  const rec = h.ctx.openOrb(MODEL, { quiet: true });
  let run = null;
  try {
    run = await openWithFake(h, rec);
    await shiftEnter(h, rec);
    await planTurn(h, rec);
    await waitsInTerminal(h, rec, KEYS, 'keys', run.screen);
    await waitsInTerminal(h, rec, ASK, 'question', run.screen);
    h.note(`${KEYS} and [ask] each turned the face to the terminal, 1 answered there, and Plain came back.`);
    await linksAndKeys(h, rec, run.screen);
    await crashThenAsk(h, rec, run);
    await dropDoor(h, rec);
  } finally {
    if (run) run.stop();
    await S.closeOrb(h, rec);
  }
}

// ---------- shared: links, keys and a drop ----------

const osc8 = (uri, label) => `\x1b]8;;${uri}\x07${label}\x1b]8;;\x07`;

// Runs in the page: moves over the label in the terminal, presses and lets go there, as a mouse would.
const clickLabel = label => `(() => {
  const b = term.buffer.active, el = term.element && term.element.querySelector('.xterm-screen');
  if (!el) return 'no screen';
  for (let i = 0; i < term.rows; i++) {
    const line = b.getLine(b.viewportY + i), at = line ? line.translateToString(true).indexOf(${JSON.stringify(label)}) : -1;
    if (at < 0) continue;
    const r = el.getBoundingClientRect(), w = r.width / term.cols, ht = r.height / term.rows;
    const init = { bubbles: true, cancelable: true, composed: true, view: window, button: 0, clientX: r.left + (at + 1.5) * w, clientY: r.top + (i + 0.5) * ht };
    el.dispatchEvent(new MouseEvent('mousemove', { ...init, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('mousedown', { ...init, buttons: 1 }));
    el.dispatchEvent(new MouseEvent('mouseup', { ...init, buttons: 0 }));
    return 'clicked';
  }
  return 'not on screen';
})()`;

/** Swaps the self-check's trapped openExternal for one that writes down what it was asked to open. */
function catchOpens(h) {
  const shell = h.electron.shell, trapped = shell.openExternal, calls = [];
  shell.openExternal = url => { calls.push(String(url)); return Promise.resolve(); };
  return { calls, restore: () => { shell.openExternal = trapped; } };
}

async function clickLink(h, rec, label, caught, want) {
  const how = await h.js(rec.win, clickLabel(label));
  h.assert(how === 'clicked', `The link ${label} was ${how}.`);
  await h.until(() => caught.calls.length >= want, { what: `${label} to reach openExternal` });
}

async function links(h, rec) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidinal-p14-links-'));
  const caught = catchOpens(h);
  try {
    const page = path.join(dir, 'smoke page.html'), bat = path.join(dir, 'run.bat');
    fs.writeFileSync(page, '<!doctype html><title>Smoke</title>\n');
    fs.writeFileSync(bat, 'rem smoke\r\n');
    const to = { web: WEB, file: pathToFileURL(page).href, bat: pathToFileURL(bat).href };
    const text = ['', osc8(to.web, LABELS.web), osc8(to.file, LABELS.file), osc8(to.bat, LABELS.bat), `See ${TYPED} for more.`, ''].join('\r\n');
    await h.js(rec.win, `new Promise(r => term.write(${JSON.stringify(text)}, () => r(true)))`);
    await clickLink(h, rec, LABELS.web, caught, 1);
    await clickLink(h, rec, LABELS.file, caught, 2);
    h.assert(await h.js(rec.win, "typeof WebLinksAddon === 'object'"), 'The link addon did not load from /vendor.');
    await clickLink(h, rec, TYPED, caught, 3);
    const how = await h.js(rec.win, clickLabel(LABELS.bat));
    h.assert(how === 'clicked', `The link ${LABELS.bat} was ${how}.`);
    await h.until(async () => (await h.js(rec.win, SAY)) === REFUSED, { what: 'the .bat link to be refused in a sentence' });
    await h.wait(NOTHING_MS);
    h.assert(JSON.stringify(caught.calls) === JSON.stringify([to.web, to.file, TYPED]), `openExternal was asked for ${caught.calls.join(', ')}.`);
    h.note(`OSC 8 links opened ${to.web} and a temp .html file, the link addon opened a typed address, and the .bat file was refused: ${REFUSED}`);
  } finally {
    caught.restore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Ctrl+T reaches xterm and Claude Code; Ctrl+Shift+T switches the view and reaches neither, both ways.
async function ctrlKeys(h, rec, screen) {
  // In the capture phase, as xterm's own listener is: xterm stops the key going further once it has taken it.
  await h.js(rec.win, "window.__reached = []; term.textarea.addEventListener('keydown', e => window.__reached.push((e.ctrlKey ? 'Ctrl+' : '') + (e.shiftKey ? 'Shift+' : '') + e.key), true); true");
  const sent = await h.js(rec.win, 'window.__sent.length'), out = screen ? screen().length : 0;
  await press(h, rec, 'term', 't', { ctrl: true });
  await h.until(async () => (await h.js(rec.win, `window.__sent.slice(${sent})`)).includes('\x14'), { what: 'Ctrl+T to leave the terminal' });
  if (screen) await h.until(() => screen().slice(out).includes('(key Ctrl+T)'), { what: 'Ctrl+T to reach Claude Code' });
  await press(h, rec, 'term', 'T', { ctrl: true, shift: true });
  await viewIs(h, rec, 'plain', 'Ctrl+Shift+T to switch to Plain');
  await press(h, rec, 'term', 'T', { ctrl: true, shift: true });
  await viewIs(h, rec, 'terminal', 'Ctrl+Shift+T to switch back to the terminal');
  await h.wait(NOTHING_MS);
  const [reached, after] = [await h.js(rec.win, 'window.__reached'), await h.js(rec.win, `window.__sent.slice(${sent})`)];
  h.assert(JSON.stringify(reached) === '["Ctrl+t"]', `The keys that reached xterm's textarea were ${reached.join(', ')}.`);
  h.assert(JSON.stringify(after) === JSON.stringify(['\x14']), `The terminal sent ${JSON.stringify(after)}, not only Ctrl+T.`);
  if (screen) h.assert((screen().slice(out).match(/\(key /g) || []).length === 1, 'Claude Code heard a key besides Ctrl+T.');
  h.note('Ctrl+T reached the terminal' + (screen ? ' and Claude Code' : '') + '; Ctrl+Shift+T switched the view twice and reached nothing.');
}

async function linksAndKeys(h, rec, screen) {
  await click(h, rec, '#vTerm');
  await viewIs(h, rec, 'terminal', 'the terminal once its tab was pressed');
  const hidden = await h.js(rec.win, "(() => { document.body.classList.add('plain'); const s = getComputedStyle(document.querySelector('#screen')).visibility, w = term.element.getBoundingClientRect().width; document.body.classList.remove('plain'); return s === 'hidden' && w > 0; })()");
  h.assert(hidden, 'In Plain the terminal is not kept laid out and hidden.');
  await links(h, rec);
  await ctrlKeys(h, rec, screen);
}

// A drop round the orb: its button calls sat.open, which the viewer part answers; until it is there the door says so.
async function dropDoor(h, rec) {
  const { local, ...shown } = S.statusOf(rec) || {};
  const sat = { id: 'smoke-drop', kind: 'agent', parent: '', monitor: false, state: 'running', bg: true, say: 'Look through the code', type: '', model: '', step: '', done: [], startedAt: Date.now(), endedAt: 0 };
  // Sent again until drawn: the status part's own next status would take the made-up drop away.
  await h.until(async () => {
    if (await h.js(rec.win, "!!document.querySelector('#satbtns .sat') && document.querySelectorAll('#sats canvas').length === 1")) return true;
    h.ctx.send(rec, 'status', { ...shown, satellites: [sat] });
    return false;
  }, { what: 'the drop and its button' });
  if (h.ctx.doors.has('sat.open')) { h.note('A drop was drawn with its button; sat.open belongs to the viewer part, which answers it.'); return; }
  await click(h, rec, '#satbtns .sat');
  const said = await h.until(async () => { const t = await h.js(rec.win, SAY); return /sat\.open/.test(t) ? t : ''; }, { what: 'the drop to answer through the sat.open door' });
  h.note(`A drop was drawn with its button, and a click on it answered: ${said}`);
}

// ---------- --no-prompt and the real Claude Code: nothing is started or typed ----------

/** Appends lines a quiet orb's hooks would write, each a moment after the last. */
function handWriter(rec) {
  const file = path.join(rec.dir, 'events.jsonl');
  let t = 0;
  return lines => fs.appendFileSync(file, lines.map(l => { t = Math.max(t + 1, Date.now()); return JSON.stringify({ t, ...l }) + '\n'; }).join(''));
}

async function byHandViews(h, rec, write) {
  write([{ e: 'session', session: SESSION, source: 'startup' }, { e: 'prompt', session: SESSION, task: 'Smoke plain run' },
    ...['1', '2', '3'].map(id => ({ e: 'task', plan: { op: 'create', taskId: id, subject: `Step ${id}` } })), { e: 'task', plan: { op: 'complete', taskId: '1', subject: 'Step 1' } },
    { e: 'pre', id: 'toolu_p14a', tool: 'Bash', say: 'Run the tests' }, { e: 'post', id: 'toolu_p14a', tool: 'Bash', ok: true }, { e: 'stop', session: SESSION, did: ['Ran the tests.'] }]);
  await viewIs(h, rec, 'plain', 'Plain once the first hook line came');
  await plainShows(h, rec, ['Step 1 of 3', 'Step 1.'], 'Plain to show the step and the done list');
  const waits = [
    { why: 'keys', lines: [{ e: 'notify', kind: 'permission_prompt' }], after: [{ e: 'pre', id: 'toolu_p14k', tool: 'Bash', say: 'Deploy the site' }, { e: 'post', id: 'toolu_p14k', tool: 'Bash', ok: true }] },
    { why: 'a picker', lines: [{ e: 'pre', id: 'toolu_p14q', tool: 'AskUserQuestion', ask: 'Which way should the summary go?', options: ['Up', 'Down'] }], after: [{ e: 'post', id: 'toolu_p14q', tool: 'AskUserQuestion', ok: true }] },
    { why: 'a sign-in', lines: [{ e: 'stopfail', session: SESSION, err: 'auth' }], after: [{ e: 'prompt', session: SESSION, task: 'Try again' }] },
  ];
  for (const w of waits) {
    write([{ e: 'prompt', session: SESSION, task: 'Smoke wait' }, ...w.lines]);
    await viewIs(h, rec, 'terminal', `the terminal for ${w.why}`);
    write([...w.after, { e: 'stop', session: SESSION }]);
    await viewIs(h, rec, 'plain', `Plain once ${w.why} was dealt with`);
  }
  h.note('Hook lines by hand: Plain showed Step 1 of 3 and its done list; keys, a picker and a sign-in each turned the face to the terminal, and Plain came back.');
}

async function byHand(h) {
  const rec = h.ctx.openOrb(MODEL, { quiet: true });
  try {
    await booted(h, rec);
    await h.js(rec.win, 'started = true; startedAt = 1; openOrb().then(() => true)');
    await h.js(rec.win, RECORD);
    h.assert(!rec.term, 'Opening the orb started Claude Code with --no-prompt.');
    h.assert((await h.js(rec.win, VIEW)) === 'terminal', 'Before its first hook event the face did not show the terminal.');
    await byHandViews(h, rec, handWriter(rec));
    await shiftEnter(h, rec);
    await sendFromBox(h, rec, 'Smoke plain words');
    h.note('The box words, then Enter, left the terminal; Shift with Enter sent nothing.');
    await linksAndKeys(h, rec, null);
    await dropDoor(h, rec);
    h.assert(!rec.term, 'Claude Code was started with --no-prompt.');
  } finally {
    await S.closeOrb(h, rec);
  }
}

module.exports = {
  timeout: 300000,
  async run(h) {
    if (S.noPrompt(h)) await byHand(h);
    else await withFake(h);
  },
  booted, press, BOOTED,
};
