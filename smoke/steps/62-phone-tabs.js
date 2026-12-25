'use strict';
// The phone's Plain and Terminal tabs (MT.md MO6), on the phone's own page in a hidden window. The phone part listens on
// 127.0.0.1 at port 0, a phone pairs, and its page loads with that cookie in a window of its own (from the window
// factory, in a session of its own kept in memory), hidden like every window in the check. A sub orb opens with Claude
// Code running in it; with the fake and a prompt allowed it is given one prompt, and the main orb answers one message
// unless an earlier step already had it answer. With the real Claude Code, or with --no-prompt, nothing is typed: the
// sub orb meets its first screen and the main orb's Claude Code is never started.
// The routes first: each orb's feed answers, its terminal stream begins with a replay of what that terminal drew, and
// a teammate's terminal is refused, and what an orb waits for that only a key answers comes as a wait event when there
// is one. Then the page, as a person uses it: your orb's sheet on Plain (its feed) and on Terminal (its real terminal,
// typed straight into through xterm's own text box, PX decision 4 and PY decision 2: no key bar, no box, the + and the
// microphone's hidden box in the dock at its foot, and no key while nothing waits; its words a selectable layer over
// xterm's rows once the page loads web/phone-term-text.js), then the main orb's sheet on both, each drawn to a picture.
// Nothing is typed from the phone, no microphone is pressed, no file is picked, and the phone is removed at the end.
const http = require('http');
const path = require('path');
const windows = require('../../lib/windows');
const { asker, pair, mainReady, answeredWith } = require('./60-phone');

const MODEL = 'sonnet';
const ORB_WORDS = 'Read the notes for the phone check.';
const ORB_PROMPT = `${ORB_WORDS} [bash]`;
const MAIN_WORDS = 'Say hello to the phone check.';
const READY_MS = 45000, TURN_MS = 90000, PAGE_MS = 30000, HTTP_MS = 10000;
const PHONE = Object.freeze({ width: 390, height: 760 });
const SHOT_SETTLE_MS = 250;
const WAIT_LOOK_MS = 600;                        // how long after its replay a stream is read for a wait event
const SAYS_FEED = "(document.querySelector('#sheet-panel.plain') || {}).textContent || ''";
// The rows the phone's terminal shows now, one a line (its newest: an earlier step's turns may have scrolled the top off).
const SAYS_TERM = "[...document.querySelectorAll('.term-slot .xterm-rows > div')].map(d => d.textContent).join('\\n')";
const FAKE_SCREEN = /Claude Code|^>/m;           // the fake Claude Code's first line, or its prompt
const FAKE_REPLAY = /Claude Code|\n> /;           // the same in a replay, whose lines end with CR LF
const TERM_NOTE = "(document.querySelector('.term-slot .term-note') || {}).textContent || ''";
const SETTLED = "document.getAnimations().filter(a => a.playState === 'running' && a.effect && a.effect.getTiming().iterations !== Infinity).length === 0";
const PAINTED = 'new Promise(r => { requestAnimationFrame(() => requestAnimationFrame(() => r(true))); setTimeout(() => r(false), 1000); })';

const noPrompt = h => h.real || process.env.AIDINAL_SMOKE_NO_PROMPT === '1';

// The first replay a terminal stream sends (and a wait event, if one comes soon after it), or its refusal's status; the
// stream is closed once they are read.
function firstReplay(port, at, cookie) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    const req = http.request({ host: '127.0.0.1', port, path: at, headers: { host: `127.0.0.1:${port}`, cookie }, setHost: false }, res => {
      if (res.statusCode !== 200) { res.resume(); finish({ status: res.statusCode }); return; }
      let buf = '';
      res.setEncoding('utf8');
      let replay = null;
      const read = () => {
        const w = /event: wait\ndata: (.*)\n\n/.exec(buf);
        finish({ status: 200, replay, wait: w ? JSON.parse(w[1]).wait : null });
        req.destroy();
      };
      res.on('data', d => {
        buf += d;
        const m = /event: replay\ndata: (.*)\n\n/.exec(buf);
        if (m && !replay) { replay = JSON.parse(m[1]); setTimeout(read, WAIT_LOOK_MS); }
        if (replay && /event: wait\ndata: .*\n\n/.test(buf)) read();
      });
      res.on('end', () => finish({ status: 200, replay, wait: null }));
    });
    req.setTimeout(HTTP_MS, () => req.destroy(new Error(`no replay in ${HTTP_MS} ms`)));
    req.on('error', e => { if (!done) { done = true; reject(e); } });
    req.end();
  });
}

// A sub orb with Claude Code running, given one prompt when a prompt is allowed, its turn over.
async function startOrb(h, rec) {
  const { ctx } = h;
  let drew = 0;
  const off = ctx.bus.on('term-data', r => { if (r === rec) drew += 1; });
  try {
    const refused = ctx.startTerm(rec, 80, 24);
    h.assert(refused === '', `The orb's Claude Code did not start: ${refused}`);
    await h.until(() => drew > 0, { timeout: READY_MS, what: 'the orb\'s Claude Code to draw its first screen' });
  } finally { off(); }
  if (noPrompt(h)) return;
  await h.until(() => rec.ready, { timeout: READY_MS, what: 'the orb\'s Claude Code to start its session' });
  h.assert(ctx.typeWhenReady(rec, ORB_PROMPT, { enter: true }) === 'typed', 'The orb\'s prompt was not typed.');
  await h.until(() => String(rec.stateSeen || '').startsWith('done'), { timeout: TURN_MS, what: 'the orb\'s turn to end' }).catch(() => h.note('The orb\'s turn had not ended when the phone looked.'));
}

// The main orb with one answer in its Plain feed, unless no prompt is allowed.
async function mainAnswered(h) {
  const hub = h.ctx.hub;
  if (noPrompt(h)) return;
  await mainReady(h, hub);
  if (hub.chat(200).some(m => m.who === 'main')) return;
  const said = hub.say(MAIN_WORDS, { from: 'person' });
  h.assert(said.ok, `The main orb did not take the step's message: ${JSON.stringify(said)}.`);
  await h.until(() => answeredWith(hub, said.id, MAIN_WORDS), { timeout: TURN_MS, what: 'the main orb\'s answer' });
}

// The routes: each feed answers with items, each terminal stream starts with what it drew, a teammate's is refused.
async function routes(h, ask, port, cookie, rec) {
  const own = await ask({ at: `/api/phone/orb/${rec.orbId}/feed`, cookie });
  const main = await ask({ at: '/api/phone/orb/main/feed', cookie });
  h.assert(own.status === 200 && own.json.v === 1 && Array.isArray(own.json.items), `The orb's feed answered ${own.status}: ${own.text.slice(0, 200)}`);
  h.assert(main.status === 200 && Array.isArray(main.json.items) && Array.isArray(main.json.earlier), `The main orb's feed answered ${main.status}: ${main.text.slice(0, 200)}`);
  const orbTerm = await firstReplay(port, `/api/phone/orb/${rec.orbId}/term`, cookie);
  h.assert(orbTerm.status === 200 && orbTerm.replay && orbTerm.replay.running === true && orbTerm.replay.data.length > 0, `The orb's terminal stream began ${JSON.stringify(orbTerm).slice(0, 200)}.`);
  if (!h.real) h.assert(FAKE_REPLAY.test(orbTerm.replay.data), 'The orb\'s terminal replay does not hold what the fake Claude Code drew.');
  const mainTerm = await firstReplay(port, '/api/phone/orb/main/term', cookie);
  h.assert(mainTerm.status === 200 && mainTerm.replay, `The main orb's terminal stream answered ${mainTerm.status}.`);
  h.assert(noPrompt(h) ? mainTerm.replay.running === false : FAKE_REPLAY.test(mainTerm.replay.data), `The main orb's terminal replay is ${JSON.stringify(mainTerm.replay).slice(0, 200)}.`);
  const theirs = await firstReplay(port, `/api/phone/orb/${rec.orbId}/term?owner=someone-else`, cookie);
  const none = await firstReplay(port, '/api/phone/orb/main/term', 'aidinal_phone=nobody');
  h.assert(theirs.status === 403 && none.status === 401, `A teammate's terminal answered ${theirs.status} and no paired phone ${none.status}.`);
  const said = [orbTerm.wait, mainTerm.wait].filter(w => w !== null);
  h.assert(said.every(w => ['', 'keys', 'picker', 'auth'].includes(w)), `A terminal stream said it waits for ${JSON.stringify(said)}.`);
  h.note(`The routes: the orb's feed has ${own.json.items.length} items and the main orb's ${main.json.items.length} (with ${main.json.earlier.length} earlier); each terminal stream began with its replay (${orbTerm.replay.data.length} and ${mainTerm.replay.data.length} characters)${said.length ? `, then said it waits for ${said.map(w => w || 'nothing').join(' and ')}` : ', waiting for no key'}; a teammate's terminal got 403 and no paired phone 401.`);
}

// The phone's page in a hidden window of its own session, with the paired cookie.
async function phonePage(h, port, cookie) {
  const win = windows.makeWindow({ kind: 'phone-check', smoke: true, opts: { ...PHONE, show: false, title: 'Phone check',
    webPreferences: { partition: 'phone-check', contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } } });
  const origin = `http://127.0.0.1:${port}`;
  await win.webContents.session.cookies.set({ url: origin, name: 'aidinal_phone', value: cookie.slice(cookie.indexOf('=') + 1), path: '/', httpOnly: true });
  await win.loadURL(`${origin}/phone`);
  await h.until(() => h.js(win, "!!document.querySelector('[data-act=\"main\"]') && document.querySelectorAll('[data-act=\"orb\"]').length > 0").catch(() => false),
    { timeout: PAGE_MS, what: 'the phone\'s page to show the main orb and the orbs' });
  return win;
}

async function shot(h, win, name) {
  await h.until(() => h.js(win, SETTLED), { timeout: 3000, what: 'the page\'s transitions to end' }).catch(() => h.note(`A transition still ran when ${name}.png was taken.`));
  try { win.webContents.invalidate(); } catch { /* a page that is gone paints nothing */ }
  await h.js(win, PAINTED);
  await h.wait(SHOT_SETTLE_MS);
  return path.basename(await h.shot(win, name));
}

// The open sheet shows a tab the person pressed: Plain with its feed, or Terminal with what the terminal drew.
async function pressTab(h, win, tab) {
  await h.js(win, `document.querySelector('[data-act="tab"][data-tab="${tab}"]').click(); true`);
  await h.until(() => h.js(win, `(document.querySelector('[data-act="tab"][data-tab="${tab}"]') || {}).getAttribute && document.querySelector('[data-act="tab"][data-tab="${tab}"]').getAttribute('aria-selected') === 'true'`),
    { what: `the sheet's ${tab} tab to show` });
}

async function sheetTabs(h, win, { who, words, terminal, file }) {
  await pressTab(h, win, 'plain');
  await h.until(() => h.js(win, `${SAYS_FEED}.includes(${JSON.stringify(words)})`), { timeout: PAGE_MS, what: `${who}'s Plain tab to show ${JSON.stringify(words)}` });
  const plainShot = await shot(h, win, `${file}-plain`);
  await pressTab(h, win, 'term');
  const drawn = await h.until(async () => { const t = await h.js(win, `${SAYS_TERM} + '\\n' + ${TERM_NOTE}`); return terminal.test(t) ? t : ''; },
    { timeout: PAGE_MS, what: `${who}'s Terminal tab to draw its terminal` });
  // PX decision 4 and PY decision 2: your own orb's and the main orb's terminal is typed straight into, through xterm's
  // own text box with no autocorrect or capitals and Return marked send; no key bar and no box; the + and the
  // microphone's hidden box in the dock at its foot; no key showing while nothing waits (the picker keys are kept only
  // for a key wait whose picker cannot be read from the screen).
  const seen = await h.js(win, `(() => { const s = document.querySelector('.sheet .term-slot'), t = s && s.querySelector('textarea.xterm-helper-textarea'), plus = s && s.querySelector('.term-dock .term-attach');
    const keys = s ? [...s.querySelectorAll('.term-key')].filter(k => k.getBoundingClientRect().width > 0) : [];
    return { typable: Boolean(t) && !t.hasAttribute('readonly') && t.getAttribute('autocapitalize') === 'off' && t.getAttribute('enterkeyhint') === 'send',
      oldPad: Boolean(s && s.querySelector('.term-pad, .term-line, .term-keys')), voice: Boolean(s && s.querySelector('.term-dock .term-voice textarea[data-voice]')),
      mic: Boolean(s && s.querySelector('.term-dock .term-voice .voice-mic')), plus: Boolean(plus) && plus.getAttribute('data-attach-into') === 'term', keys: keys.length,
      layer: Boolean(s && s.querySelector('.term-text .tt-row')) }; })()`);
  h.assert(seen.typable && !seen.oldPad && seen.voice && seen.plus && seen.keys === 0, `${who}'s terminal on the phone is not only the terminal, typed straight into, as PY decision 2 says: ${JSON.stringify(seen)}.`);
  const rows = await h.js(win, "[...document.querySelectorAll('.term-slot .xterm-rows > div')].filter(d => d.textContent.trim()).length");
  h.note(`${who}: Plain shows its feed (${plainShot}); Terminal draws it and is typed straight into, the +${seen.mic ? ' and the microphone' : ''} at its foot${seen.layer ? ', its words selectable' : ''}, ${rows || drawn.trim() ? `${rows} rows with words` : 'with its note'} (${await shot(h, win, `${file}-term`)}).`);
}

async function onThePage(h, ask, port, cookie, rec) {
  const win = await phonePage(h, port, cookie);
  try {
    const s = (await ask({ at: '/api/phone/state', cookie })).json;
    const at = s.orbs.findIndex(o => o.own === true && o.id === rec.orbId);
    h.assert(at >= 0, `The phone's state has no orb ${rec.orbId}.`);
    await h.js(win, `document.querySelector('[data-act="orb"][data-orb="${at}"]').click(); true`);
    const fake = !h.real;
    await sheetTabs(h, win, { who: 'Your orb', words: noPrompt(h) ? '' : ORB_WORDS, terminal: fake ? FAKE_SCREEN : /\S/, file: 'phone-orb' });
    await h.js(win, "document.querySelector('[data-act=\"close\"]').click(); document.querySelector('[data-act=\"main\"]').click(); true");
    const answer = (h.ctx.hub.chat(200).filter(m => m.who === 'main').pop() || { text: '' }).text.trim().split(/\s+/).slice(0, 3).join(' ');
    await sheetTabs(h, win, { who: 'The main orb', words: noPrompt(h) ? '' : answer, terminal: noPrompt(h) ? /has not started/ : FAKE_SCREEN, file: 'phone-main' });
  } finally { win.destroy(); }
}

module.exports = {
  timeout: 300000,
  async run(h) {
    const { ctx } = h;
    h.assert(ctx.phone && typeof ctx.phone.listen === 'function' && ctx.hub && typeof ctx.hub.termTap === 'function', 'The phone part or the main orb is not running.');
    const rec = ctx.openOrb(MODEL, { quiet: true });
    try {
      await startOrb(h, rec);
      await mainAnswered(h);
      const { port } = await ctx.phone.listen({ port: 0 });
      try {
        const ask = asker(port);
        const { cookie, device } = await pair(h, ask);
        await h.until(async () => ((await ask({ at: '/api/phone/state', cookie })).json || { orbs: [] }).orbs.some(o => o.own && o.id === rec.orbId),
          { timeout: READY_MS, what: 'the orb on the phone' });
        await routes(h, ask, port, cookie, rec);
        await onThePage(h, ask, port, cookie, rec);
        ctx.phone.revoke(device);
      } finally { await ctx.phone.close(); }
    } finally {
      rec.win.close();
      await h.until(() => !ctx.orbs.has(rec.key), { what: 'the orb to close' });
    }
  },
};
