'use strict';
// The phone page, rendered hidden (see tools/render/harness.js) in a window the size of a phone, 390 by 844:
//   phone-online.png   online: your orbs with their counts and models, the space switch, Needs you with its most
//                      relevant line and See 2 more (PX decision 2), and the main orb with its model chip, as the
//                      PhoneMain board lays them out, without Hold to answer or Hold to talk; the main orb's tabs sit
//                      just above the box with no sliver of its panel between them (every shot checks that)
//   phone-home-plain.png  the same scrolled to its foot (PF3): the main orb's own Plain and Terminal tabs right on the
//                      home, its Plain mid-turn (Earlier, a whole answer with its link, a long message from the phone
//                      with all its lines, a plan at 2 of 5) with its drop of water at the foot beside the step it is
//                      on, and no status word
//   phone-home-term.png   the home's Terminal tab: the main orb's live terminal, filling the card, typed straight into,
//                      with nothing but its + and its microphone at its bottom right, in the place of the page's box (PX
//                      decision 4, PY decision 2), its words a selectable layer over xterm's rows
//   phone-approve.png  asks waiting for Approve at the top of the Needs you page, as the Guard board has it: who wants what,
//                      To, exactly what will run, Deny and Approve and send (awake after its moment asleep); the
//                      guard's send, and computer use's Send in Outlook with its dot in its orb's own colour
//   phone-approve-2.png  the same, scrolled to computer use's ask: exactly what it will do on the screen, whole
//   phone-offline.png  a cold open while the computer cannot be reached: Offline, and when Covort was last seen
//   phone-lost.png     the page that was online when the computer went away: what it last saw, dimmed, under Offline
//   phone-answer.png   a question opened in place on the Needs you page, with its box to answer in
//   phone-orb.png      an orb tapped: its Plain tab, the feed its route gives (PF1: a long history, its plan at 4 of 7, a
//                      workflow running, an agent done, the step it is on), scrolled to its newest line, with a box to
//                      message it, which takes the focus and gives it back on Escape
//   phone-orb-term.png the same orb on its Terminal tab: its Claude Code at 64 columns, the size the computer holds,
//                      drawn by xterm from the replay and fitted to the phone's width by font size; it is typed
//                      straight into, its + and microphone in place of the message box (tools/render/screens/phone-terminal.js
//                      draws the grid the phone takes for itself, and the caret, a selection, a scroll and a picker)
//   phone-main.png     the main orb's row tapped: its sheet on Plain, its Earlier messages, then its feed and answer
//   phone-main-term.png  the main orb on Terminal: its Claude Code at 72 columns, after it told an orb something
//   phone-wide-term.png  an orb opened wide on the computer, 110 columns: drawn at 9 px and scrolled sideways
//   phone-mock.png     Open mock: the finished line's page in its sandbox, in the same kind of sheet
//   phone-pair.png     the first open in the installed app: the six digits of the pairing code
//   phone-update-held.png  a new shell arrives while the main orb's terminal is typed in (xterm's own box focused):
//                      the page waits
//   phone-update.png   typing stopped: the page reloaded itself once, the Terminal tab kept;
//                      a second new worker within 30 s reloads nothing (no loop)
//   phone-narrow-plain.png, phone-narrow-term.png  the home's main orb at 320 by 568, the narrowest phone, on both tabs
//   phone-same.png     three Fable orbs, each drawn in its own colour, two named by their number, and Brady's orb with
//                      his name in his colour under it
//   phone-theirs.png   Brady's orb tapped: its sheet names him in his colour too, its feed made from its public view, on
//                      Plain only: no tabs and no terminal
// Every orb's drop is its own glass colour (lib/orb-identity.js); a teammate's orb carries its owner's name.
// The state is lib/phone-server.js phoneState from made-up orbs, lines and chat. The page gets it from the harness's
// own server at /api/phone/state, so nothing listens on the phone port, no phone is paired and Tailscale never runs.
// The service worker is not served here (test/phone-offline.test.js runs it): the page goes on without it, as it does
// in any browser that has none. Last seen 4 minutes ago comes from IndexedDB, written in the page beforehand. The PY
// modules (the visible part of the screen, the terminal's text layer, picker and look, and the + for files) load as
// phone.html loads them; the composer checks measure the home's bar, whose ground reaches both edges.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const asks = require('../../../lib/asks');
const computerRules = require('../../../lib/computer-rules');
const computerTools = require('../../../lib/computer-tools');
const FEED = require('../feed-sample');
const TERM = require('../term-sample');
const { PEEK_PX } = require('../../../web/phone-main.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const WIDTH = 390;            // the PhoneMain board, an iPhone's width in CSS px
const HEIGHT = 844;
const NARROW = Object.freeze({ width: 320, height: 568 });   // the narrowest phone the page is drawn for
const SETTLE_MS = 700;        // the drops draw and the page settles
const SEEN_AGO_MS = 4 * 60 * 1000;
const FIELD_MIN_PX = 16;      // a smaller box or switch makes an iPhone zoom the page in when it is tapped
const TERM_MIN_PX = 9;        // the smallest the phone's terminal draws at (web/phone-term.js), as smaller does not read
const EDGE_BAND = 16;         // CSS px at each side of the screen, where the outer drops' glow fades out
const STEP_MAX = 6;           // the most two neighbouring pixels of a fading glow differ by, in any colour channel
const NEVER = Object.freeze(['Hold to answer', 'Hold to talk']);
// The guard's own sample send (guard/window.ps1 Get-SampleCall), as its Approve window would write it for the phone.
const SAMPLE_SEND = "Send-MailMessage -To owner@example.com -Subject 'Your weekly report' -Body 'Last week you closed 4 jobs and collected $18,240. "
  + "Two jobs are waiting on an adjuster.' -SmtpServer smtp.example.com";
const APPROVE_WORDS = Object.freeze(['Needs you', 'Owner report: email draft', 'Sonnet wants to send an email.', 'This looks like sending a message to a person.',
  'To', 'owner@example.com', 'Exactly what will run', '1 line', 'Nothing leaves this computer until you approve.', 'Deny', 'Approve and send',
  'Estimates: room quantities wants to press "Send" in Outlook.', 'pat@example.com', 'Button: Send']);
// The home's Needs you shows its most relevant line, Brady's suggestion, then See 2 more (PX decision 2).
const ONLINE_WORDS = Object.freeze(['Updates', 'Restomo', 'Needs you', 'From Brady', 'Put overhead and profit above tax.', 'Yes', 'No', 'Reword', 'See 2 more',
  'Message the main orb', '2 running', 'Main orb', 'Open', 'Plain', 'Terminal']);
const PAGE_WORDS = Object.freeze(['Price book: import', 'Which price column is the list price?', 'Calendar: sync button', 'The mock is ready to open.', 'Open mock']);
const NEEDS_PAGE = '.sheet.is-needs';
// The Needs you page opened from See more, every line on it.
async function needsPageOpen(page) {
  await page.js(`document.querySelector('[data-act="needs-more"]').click(); true`);
  await page.until(`document.querySelectorAll('${NEEDS_PAGE} .line').length > 1`);
}
const escape = page => page.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
// What the phone never says as a state (PF3): an orb at work is its drop of water.
const STATUS = /\bis working\b|\bIt is done\b|\bWorking\.|\bFinished\b|\bis done\b/;
const NOW_MAIN = 'Reading the report draft';
// The main orb's Plain feed, as its route gives it: its older messages, its last turn with its answer whole and its link,
// then a message from the phone it is working on now.
const MAIN_FEED = Object.freeze({
  v: 1, orb: 'main',
  earlier: [{ who: 'you', text: 'Start a Sonnet orb for the owner report.' }, { who: 'main', text: 'Started Sonnet. It is writing the owner report now.' }],
  items: [{ id: 'y1', t: 1, k: 'you', text: 'Is Brady on the room scan, and how far is the estimate?' }, { id: 's1', t: 2, k: 'step', dot: 'ok', text: 'Looked at the orbs · Told Estimates' },
    { id: 'e1', t: 3, k: 'end', dot: 'ok', text: 'Brady is on step 2 of 6 of the room scan, changing how walls snap to corners.\n\nThe estimate is on step 4 of 7, and I told it to check the tax table next.',
      meta: '40 s · 3.2k tokens', links: ['https://example.com/restomo/estimate-4471.pdf'] },
    { id: 'y2', t: 4, k: 'you', who: 'phone', text: 'Start a Sonnet orb for the owner report and send me the draft. Use last week\'s jobs and payments, '
      + 'match each payment to its job, and put the two jobs still waiting on an adjuster at the top so I can call them first.' },
    { id: 'p2', t: 5, k: 'plan', title: 'Owner report', n: 2, of: 5 }, { id: 's2', t: 6, k: 'step', dot: 'ok', text: 'Started Sonnet · Told Owner report' },
    { id: 's3', t: 7, k: 'step', dot: 'run', text: NOW_MAIN }],
});
const MINUTE = 60 * 1000;

const sats = (ar, ad, sr, sd) => ({ agents: { running: ar, done: ad }, shells: { running: sr, done: sd } });
// lib/orb-identity.js PALETTE: each orb's own glass colour on this computer, the first ones the most different.
const { PALETTE } = require('../../../lib/orb-identity.js');
// Brady's orb, in the colour his own computer gave it (his fifth open orb there). Sam's own orbs take the first slots, in
// the order this computer hands them out.
const brady = now => ({ id: 'b1', owner: 'brady', ownerName: 'Brady', name: 'Owner report', workspace: 'restomo', state: 'working', model: { id: 'sonnet', name: 'Sonnet' },
  color: PALETTE[4], number: 1, step: { n: 2, of: 6 }, sats: sats(2, 1, 0, 0), at: now - MINUTE,
  doing: 'Writing the owner report', done: ['Pulled last week\'s jobs and payments.', 'Matched each payment to its job.'] });

// Three of Sam's Fable orbs, each its own colour, two that nothing named yet called by their number, beside Brady's.
function sameState(now) {
  const fable = (id, name, slot, n, state) => ({ id, name, model: { id: 'fable', name: 'Fable' }, color: PALETTE[slot], number: n, workspace: 'restomo', state, at: now - MINUTE });
  return phoneState({
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }],
    space: 'restomo', view: 'everyone', models: JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models,
    own: [fable('o1', 'Estimates: room quantities', 0, 1, 'working'), fable('o4', 'Fable 2', 1, 2, 'question'), fable('o5', 'Fable 3', 2, 3, 'idle')],
    peers: [brady(now)], colors: { brady: '#e3a6ff' }, lines: [], mockable: new Set(), hub: { busy: false, chat: [] },
  });
}

// Two sends waiting for Approve: one as the guard writes it while its window is open, and one from computer use, raised
// the way lib/computer-ask.js raises it (lib/computer-rules.js sharedAsk) for Sam's Estimates orb pressing Send in
// Outlook. phoneState draws each ask's dot in its orb's own colour.
function sampleAsks(now, models) {
  const sonnet = models.find(m => m.id === 'sonnet') || {};
  const guard = asks.validAsk({
    v: 1, id: 'a1b2c3d4e5f60718', pid: 1, at: now - 20000, why: 'send', tool: 'PowerShell', orb: '', header: `Owner report: email draft ${String.fromCharCode(0xb7)} Sonnet`,
    color: /^#[0-9a-f]{6}$/i.test(String(sonnet.color)) ? sonnet.color : '#8fa59a', title: 'Sonnet wants to send an email',
    reason: 'This looks like sending a message to a person.', approve: 'Approve and send', box: SAMPLE_SEND, lines: '1 line', cut: false, phone: true,
  });
  const outlook = { hwnd: 1, pid: 2, process: 'olk', cls: '', title: 'Room quantities - Message', element: { name: 'Send', type: 'button', label: 'Send', value: '' } };
  const shared = computerRules.sharedAsk({ ask: computerRules.askFor(computerTools.parseCall('click', { x: 10, y: 10 }).command, outlook), place: outlook,
    orbName: 'Estimates: room quantities', orbId: 'o1', model: 'Fable', color: PALETTE[0], tool: 'click',
    context: { to: 'pat@example.com', subject: 'Room quantities', body: 'The living room is 14 by 16 feet.' }, typed: '' });
  const computer = asks.validAsk({ ...shared, v: 1, id: '0f1e2d3c4b5a6978', pid: 1, at: now - 10000 });
  return [guard, computer].map(asks.phoneView);
}

// Sam's orbs in the Restomo workspace and one of Brady's, the three lines of the board, and the board's chat. With
// waiting, one send also waits for Approve.
function boardState(now, waiting = false) {
  const models = JSON.parse(fs.readFileSync(path.join(ROOT, 'models.json'), 'utf8')).models;
  return phoneState({
    asks: waiting ? sampleAsks(now, models) : [],
    now, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }],
    space: 'restomo', view: 'everyone', models,
    own: [
      { id: 'o1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'restomo', state: 'working', step: { n: 3, of: 7 },
        doing: 'Reading the room sizes', done: ['Added the rooms'], sats: sats(1, 0, 1, 1), tokens: 48210, minutes: 6, at: now - MINUTE, feed: FEED.HISTORY },
      { id: 'o2', name: 'Calendar: sync button', model: { id: 'opus', name: 'Opus' }, color: PALETTE[1], number: 1, workspace: 'restomo', state: 'done', done: ['Built the sync button'], at: now - 3 * MINUTE },
      { id: 'o3', name: 'Price book: import', model: { id: 'qwen27', name: 'Qwen Coder' }, color: PALETTE[2], number: 1, workspace: 'restomo', state: 'question', waiting: 'question',
        question: 'Which price column is the list price?', at: now - 2 * MINUTE },
    ],
    peers: [brady(now)],
    colors: { brady: '#e3a6ff' },
    lines: [
      { id: 'l1', kind: 'question', orb: 'o3', orbName: 'Price book: import', text: 'Price book: import has a question for you.', detail: 'Which price column is the list price?', options: [], buttons: ['answer'], data: {}, at: now - 2 * MINUTE },
      { id: 'l2', kind: 'finished', orb: 'o2', orbName: 'Calendar: sync button', text: 'Calendar is done.', detail: '', options: [], buttons: ['open-mock'], data: {}, at: now - 3 * MINUTE },
      { id: 'l3', kind: 'suggestion', orb: 'o1', orbName: 'Estimates: room quantities', from: 'Brady', fromColor: '#e3a6ff', text: 'Put overhead and profit above tax.',
        detail: 'Put overhead and profit above tax.', options: [], buttons: ['yes', 'no', 'reword'], data: {}, at: now - MINUTE },
    ],
    mockable: new Set(['l2']),
    hub: { busy: true, chat: [
      { id: 1, who: 'person', text: 'Is Brady on the room scan?', at: now - 5 * MINUTE, queued: false },
      { id: 2, who: 'main', text: 'Yes. He is on step 2 of 6, changing how walls snap to corners.', at: now - 5 * MINUTE + 4000, queued: false },
    ] },
  });
}

// What the state route answers: the board online, a computer that cannot be reached (503, as the worker answers when
// the network fails), or a phone that is not paired yet (401).
function routes(kit, how) {
  const file = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: file('web/phone.js') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: file('web/phone.webmanifest') }));
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  // An orb's Plain feed and the main orb's, and their terminals: the replay, then the stream ends with a long retry.
  kit.route('GET /api/phone/orb/o1/feed', () => ({ v: 1, orb: 'o1', items: FEED.HISTORY, earlier: [] }));
  kit.route('GET /api/phone/orb/main/feed', () => MAIN_FEED);
  kit.route('GET /api/phone/orb/o1/term', () => ({ status: 200, type: 'text/event-stream', body: TERM.stream(TERM.SUB) }));
  kit.route('GET /api/phone/orb/main/term', () => ({ status: 200, type: 'text/event-stream', body: TERM.stream(TERM.MAIN_BUSY) }));
  kit.route('GET /api/phone/orb/o2/term', () => ({ status: 200, type: 'text/event-stream', body: TERM.stream(TERM.WIDE) }));
  // The size a terminal on screen asks for, taken (the stream never redraws at it, so the computer's grid is what
  // shows here), and keys typed into it.
  for (const orb of ['o1', 'o2', 'main']) ['size', 'keys'].forEach(what => kit.route(`POST /api/phone/orb/${orb}/${what}`, () => ({ ok: true })));
  // What an orb's controls ask for (the remote's routes): its model chip's menu and its account pill's.
  const menu = current => ({ current, items: [{ id: 'fable', name: 'Claude Fable 5.2', short: 'Fable', color: '#e2620e', kind: 'claude', on: true, say: '' },
    { id: 'opus', name: 'Claude Opus 5.6', short: 'Opus', color: '#7c3aed', kind: 'claude', on: true, say: '' }] });
  for (const orb of ['o1', 'o2', 'o3', 'main']) kit.route(`GET /api/phone/orb/${orb}/model`, () => menu(orb === 'main' ? 'opus' : 'fable'));
  for (const orb of ['o1', 'o2', 'o3']) {
    kit.route(`GET /api/phone/orb/${orb}/account`, () => ({ current: 'sam-main', items: [{ id: 'sam-main', label: 'Main', tag: 'Yours', group: 'yours', owner: 'sam', on: true, say: '' }],
      usage: { account: { id: 'sam-main' }, week: { used: 0.41 } } }));
  }
  kit.route('GET /api/phone/models', () => ({ v: 1, space: { id: 'restomo', name: 'Restomo', view: 'everyone' }, spaces: [{ id: 'personal', name: 'Personal' }, { id: 'restomo', name: 'Restomo' }],
    memory: { used: 0, total: 0 }, items: [], accounts: [] }));
  // The finished line's mock, as an orb would have made it: a page of its own, light, in the sandbox.
  kit.route('GET /api/phone/mock/l2', () => '<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>'
    + 'body{margin:0;padding:28px 22px;font:16px/1.5 Georgia,serif;background:#f7f5f0;color:#1f2a24}h1{margin:0 0 6px;font-weight:normal;font-size:26px}'
    + 'p{margin:0 0 18px;color:#4b5a52}button{font:15px "Segoe UI",sans-serif;padding:10px 18px;border-radius:9px;border:0;background:#1f6f54;color:#fff}'
    + '</style></head><body><h1>Calendar</h1><p>Your calendar syncs with Google every five minutes, or now.</p><button>Sync now</button></body></html>');
  kit.route('GET /api/phone/state', () => {
    if (how.mode === 'offline') return { status: 503, body: { error: 'Covort cannot be reached right now.' } };
    if (how.mode === 'pair') return { status: 401, body: { error: 'Pair this device first: make a code in Covort on the computer and type it here.' } };
    return how.mode === 'same' ? sameState(Date.now()) : boardState(Date.now(), how.asks === true);
  });
}

const modeIs = mode => `document.getElementById('app').dataset.mode === ${JSON.stringify(mode)}`;
const seedSeen = at => `new Promise(resolve => { const o = indexedDB.open('aidinal-phone', 1); o.onupgradeneeded = () => o.result.createObjectStore('seen');
  o.onsuccess = () => { const tx = o.result.transaction('seen', 'readwrite'); tx.objectStore('seen').put(${at}, 'lastOkAt'); tx.oncomplete = () => { o.result.close(); resolve(true); }; }; })`;

// Words that must show whole: everything but an orb's name and count, a line's title and a sheet's title, which may end
// in an ellipsis when they are long.
const WHOLE = '.line-text, .line-detail, .line-note, .msg, .net span, .net b, .cold p, .sheet-meta, .plain .fd-st, .plain .fd-sum, .plain .fd-q, .plain li, .btn, '
  + '.ask-said, .ask-to span, .ask-label span, .plain .fd-you';
// Words that must show all their lines: what you said, which a feed on the computer cuts to two (PF3: a phone cannot
// hover for the rest).
const ALL_LINES = '.plain .fd-you';

// Runs in the page: overflow, words cut off, what the page says, the fonts in use, and whether every drop drew.
function measureScript() {
  return `(() => {
    const doc = document.documentElement, text = document.body.innerText, font = sel => { const e = document.querySelector(sel); return e ? getComputedStyle(e).fontFamily : ''; };
    const clipped = [...[...document.querySelectorAll(${JSON.stringify(WHOLE)})].filter(e => e.scrollWidth > e.clientWidth + 1),
      ...[...document.querySelectorAll(${JSON.stringify(ALL_LINES)})].filter(e => e.scrollHeight > e.clientHeight + 1)].map(e => e.textContent);
    const inked = c => { try { const g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return true; } catch { return false; } return false; };
    const drops = [...document.querySelectorAll('canvas[data-drop], canvas[data-cold]')];
    // a field marked data-zoom-held (the terminal's own typing line, PZ C6) is let off only while the page's viewport tag
    // holds maximum-scale=1, which stops an iPhone zooming in on it
    const held = ((document.querySelector('meta[name=viewport]') || {}).content || '').includes('maximum-scale=1');
    const small = [...document.querySelectorAll('input, select, textarea')].filter(e => parseFloat(getComputedStyle(e).fontSize) < ${FIELD_MIN_PX} && !(held && e.hasAttribute('data-zoom-held')));
    const first = document.querySelector('canvas[data-drop]'), box = first ? first.getBoundingClientRect() : null;
    const panel = document.querySelector('[data-part="chat"] .main-panel'), bar = document.querySelector('#app > [data-part="composer"]');
    const foot = bar && bar.querySelector('.composer, .say-wait') ? bar : null;   // the bar's own top: its ground runs edge to edge above the field
    const peek = panel && foot ? { room: Math.round(foot.getBoundingClientRect().top - panel.getBoundingClientRect().top), opacity: getComputedStyle(panel).opacity } : null;
    return { height: Math.ceil(doc.scrollHeight), pageWidth: doc.clientWidth, overflow: doc.scrollWidth > innerWidth, clipped, text, drops: drops.length, inked: drops.filter(inked).length, peek,
      small: small.map(e => (e.id || e.name || e.tagName.toLowerCase()) + ' at ' + getComputedStyle(e).fontSize), dropRow: box ? box.top + box.height / 2 : null,
      fonts: { title: font('.title'), body: getComputedStyle(document.body).fontFamily, count: font('.orbs .count'), badge: font('.badge') } };
  })()`;
}

// Where, in the row through the drops' middles, the outer drops' glow stops in a straight line within EDGE_BAND of
// either side of the screen, as CSS px from the left: a glow pixel right beside bare page (the colour of the shot's
// top left corner), with a bigger jump than a fade has. The right side is the page's own: when the page is taller than
// the phone, the window draws a scrollbar there, which a phone lays over the page instead. Electron is loaded here
// only, inside the harness.
function edgeCuts(file, row, scale, pageWidth) {
  const { nativeImage } = require('electron');
  const img = nativeImage.createFromPath(file);
  const { height } = img.getSize();
  const width = Math.min(img.getSize().width, Math.round(pageWidth * scale));
  const y = Math.round(row * scale), band = Math.round(EDGE_BAND * scale), bmp = img.toBitmap();
  const stride = img.getSize().width;
  if (!(y >= 0 && y < height)) return [];
  const at = (x, yy) => { const i = (yy * stride + x) * 4; return [bmp[i], bmp[i + 1], bmp[i + 2]]; };
  const near = (a, b, most) => a.every((v, k) => Math.abs(v - b[k]) <= most);
  const page = at(0, 0);
  const cut = x => { const a = at(x, y), b = at(x + 1, y); return !near(a, b, STEP_MAX) && (near(a, page, 1) || near(b, page, 1)); };
  const xs = [...Array.from({ length: band }, (_, i) => i), ...Array.from({ length: band }, (_, i) => width - band - 1 + i)];
  return xs.filter(cut).map(x => Math.round((x + 1) / scale));
}

async function shoot(kit, page, file) {
  await page.wait(SETTLE_MS);
  const seen = await page.js(measureScript());
  const shot = await page.shot(file);
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  return { file, shot, seen, errors };
}

function judge(kit, r, wanted) {
  const { seen } = r;
  if (seen.overflow) kit.fail(`${r.file}: the page is wider than the phone.`);
  if (seen.clipped.length) kit.fail(`${r.file}: words are cut off: ${seen.clipped.join(' | ')}.`);
  NEVER.forEach(w => { if (seen.text.includes(w)) kit.fail(`${r.file}: the phone shows ${w}, which stays on the computer.`); });
  if (STATUS.test(seen.text)) kit.fail(`${r.file}: the phone says a state in words: ${JSON.stringify((STATUS.exec(seen.text) || [''])[0])}.`);
  wanted.forEach(w => { if (!seen.text.includes(w)) kit.fail(`${r.file}: the page does not say ${JSON.stringify(w)}.`); });
  if (seen.inked !== seen.drops) kit.fail(`${r.file}: ${seen.drops - seen.inked} of ${seen.drops} water drops drew nothing.`);
  if (seen.small.length) kit.fail(`${r.file}: these fields are under ${FIELD_MIN_PX} px, so an iPhone zooms in when one is tapped: ${seen.small.join(', ')}.`);
  if (!/Georgia/.test(seen.fonts.title) || !/Segoe UI/.test(seen.fonts.body)) kit.fail(`${r.file}: the fonts are ${JSON.stringify(seen.fonts)}.`);
  if (r.errors.length) kit.fail(`${r.file}: the page logged errors: ${r.errors.join(' ')}`);
  judgePeek(kit, r.file, seen.peek);
}

// The home's panel above the box: under PEEK_PX of it is a sliver that reads as a cut line, so none of it shows; with
// more room it shows.
function judgePeek(kit, file, peek) {
  if (!peek || peek.room <= 0) return;
  if (peek.room < PEEK_PX && peek.opacity !== '0') kit.fail(`${file}: a sliver of the main orb's panel, ${peek.room} px, shows above the box.`);
  if (peek.room >= PEEK_PX && peek.opacity !== '1') kit.fail(`${file}: the main orb's panel has ${peek.room} px above the box but is drawn at ${peek.opacity}.`);
}

async function online(kit, how) {
  how.mode = 'online';
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e' });
  await page.until(`${modeIs('online')} && document.querySelectorAll('canvas[data-drop]').length === 4`);
  const r = await shoot(kit, page, 'phone-online.png');
  judge(kit, r, ONLINE_WORDS);
  if (!/Consolas/.test(r.seen.fonts.count)) kit.fail(`phone-online.png: the orbs' counts are in ${r.seen.fonts.count}, not Consolas.`);
  const cuts = edgeCuts(r.shot.file, r.seen.dropRow, kit.scale, r.seen.pageWidth);
  if (cuts.length) kit.fail(`phone-online.png: the outer drops' glow stops in a straight line at x ${cuts.join(', ')} instead of fading out.`);
  const home = await homeTabs(kit, page, 'phone-home');
  // A question opened in place on the Needs you page: its box, with Send and Cancel.
  await needsPageOpen(page);
  await page.js(`document.querySelector('${NEEDS_PAGE} [data-act="open"][data-id="l1"]').click(); true`);
  await page.until(`document.activeElement && document.activeElement.matches('${NEEDS_PAGE} form.reply input')`);
  const answer = await shoot(kit, page, 'phone-answer.png');
  judge(kit, answer, ['Needs you', 'Close', 'Send', 'Cancel', 'Which price column is the list price?', ...PAGE_WORDS.slice(2), 'From Brady']);
  await page.js(`document.querySelector('${NEEDS_PAGE} [data-act="cancel"]').click(); document.activeElement && document.activeElement.blur(); true`);
  await escape(page);
  await page.until(`!document.querySelector('.sheet')`);
  const orb = await sheet(kit, page, '[data-act="orb"][data-orb="0"]', 'phone-orb.png', ['Estimates: room quantities', 'Wire quantities to the room size', '4 of 7',
    'Agent done:', '12 of 30', FEED.NOW_WORDS, 'Close', 'Plain', 'Terminal'], true, FEED.NOW_WORDS);
  const tabs = [
    await tabbed(kit, page, '[data-act="orb"][data-orb="0"]', 'term', 'phone-orb-term.png', ['Estimates: room quantities', 'Welcome to Claude Code', 'Running the tests']),
    await tabbed(kit, page, '[data-act="main"]', 'plain', 'phone-main.png', ['Main orb', 'Earlier', 'Start a Sonnet orb for the owner report.', 'Looked at the orbs · Told Estimates',
      'The estimate is on step 4 of 7, and I told it to check the tax table next.', 'Message the main orb']),
    await tabbed(kit, page, '[data-act="main"]', 'term', 'phone-main-term.png', ['Main orb', 'Told Estimates.']),
    await tabbed(kit, page, '[data-act="orb"][data-orb="1"]', 'term', 'phone-wide-term.png', ['Calendar: sync button', 'Welcome to Claude Code'], true),
  ];
  const mock = await mocked(kit, page);
  const approve = await asked(kit, page, how);
  // The computer goes away: the event stream breaks or the next look fails, and what the page last saw stays, dimmed.
  how.mode = 'offline';
  await page.js(`window.dispatchEvent(new Event('online')); true`);
  await page.until(modeIs('offline'));
  const lost = await shoot(kit, page, 'phone-lost.png');
  judge(kit, lost, ['Offline', 'Last seen less than a minute ago.', 'Try again', 'Estimates']);
  await page.js(seedSeen(`Date.now() - ${SEEN_AGO_MS}`));
  page.close();
  return [r, ...home, ...approve, answer, orb, ...tabs, mock, lost];
}

// Runs in the page: in a part (the home's main orb, or the open sheet), the drop at the foot of its Plain and whether
// it drew, and the step beside it.
const roomScript = part => `(() => {
  const root = document.querySelector(${JSON.stringify(part)}), at = el => el.getBoundingClientRect();
  const inked = c => { try { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return true; } catch { return false; } return false; };
  const drop = root.querySelector('.drop-slot canvas');
  return { drop: drop ? { inked: inked(drop), seen: at(drop).bottom <= innerHeight && at(drop).top >= 0 } : null, doing: (root.querySelector('.fd-doing') || {}).textContent || '' };
})()`;

// The drop drew, is on screen, and stands beside the step the orb is on; nothing in words says it works.
function judgeDrop(kit, file, room, words) {
  if (!room.drop || !room.drop.inked || !room.drop.seen) kit.fail(`${file}: the drop of water at the foot of Plain is missing, blank or off screen: ${JSON.stringify(room)}.`);
  if (words && room.doing !== words) kit.fail(`${file}: the drop stands beside ${JSON.stringify(room.doing)}, not ${JSON.stringify(words)}.`);
}

// Runs in the page: the terminal that shows in a part, how much of its room it fills, its microphone in the dock at its
// foot, whether it is typed into as a terminal, and whether the page's own box (pageBox) still shows below it.
const termScript = (part, pageBox) => `(() => {
  const root = document.querySelector(${JSON.stringify(part)}), at = el => el.getBoundingClientRect();
  const box = root && root.querySelector('.term-box'), screen = box && box.querySelector('.xterm-screen'), dock = root && root.querySelector('.term-dock');
  if (!box || !screen || !dock) return null;
  const area = box.querySelector('textarea.xterm-helper-textarea'), rows = box.querySelectorAll('.xterm-rows > div').length, page = document.querySelector(${JSON.stringify(pageBox)});
  const mic = dock.querySelector('.term-voice .voice-mic'), plus = dock.querySelector('.term-attach'), cs = getComputedStyle(box);
  const keys = [...root.querySelectorAll('.term-key')].filter(k => at(k).width > 0 && getComputedStyle(k).display !== 'none');
  return { room: box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom), screen: Math.round(at(screen).height), row: Math.round(at(screen).height / Math.max(1, rows)),
    mic: Boolean(mic) && Math.round(at(mic).width) >= 44, micBottom: mic ? Math.round(at(mic).bottom) : 0, micClear: Boolean(mic) && at(mic).top >= at(screen).bottom - 1, view: innerHeight,
    plus: Boolean(plus) && Math.round(at(plus).width) >= 44 && Boolean(mic) && at(plus).right <= at(mic).left, keys: keys.length, layer: Boolean(box.querySelector('.term-text .tt-row')),
    oldPad: Boolean(root.querySelector('.term-pad, .term-line, .term-keys')),
    typable: Boolean(area) && !area.readOnly && area.getAttribute('autocapitalize') === 'off' && area.getAttribute('enterkeyhint') === 'send',
    pageBox: Boolean(page) && getComputedStyle(page).display !== 'none' && at(page).height > 0 };
})()`;

// The terminal fills its room, typed straight into, with no key bar and no box, its + and microphone on screen in the
// room it keeps clear at its foot, no key at all while nothing waits, its words a selectable layer over xterm's rows,
// and the page's own message box gone (PX decision 4, PY decision 2).
function judgeTerm(kit, file, t) {
  if (!t) { kit.fail(`${file}: the terminal, its screen or its dock are missing.`); return; }
  const why = [];
  if (t.screen < t.room - t.row - 8) why.push('the terminal does not fill its room');
  if (!t.mic || !t.micClear) why.push('its microphone is missing, or covers part of the terminal');
  if (t.micBottom > t.view + 1) why.push(`its microphone ends at ${t.micBottom} px, below the ${t.view} px on screen`);
  if (t.oldPad || t.keys || !t.typable) why.push('it is not typed straight into: a key bar or a box shows, or its own text box is not set as a terminal\'s');
  if (!t.plus) why.push('its + is missing, under 44 px, or not left of the microphone');
  if (!t.layer) why.push('its words are not a selectable layer over xterm\'s rows');
  if (t.pageBox) why.push('the page\'s message box still shows under it');
  why.forEach(w => kit.fail(`${file}: ${w}. ${JSON.stringify(t)}`));
}

const scrolledToFoot = "window.scrollTo(0, document.documentElement.scrollHeight); new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))";

// The home's main orb on its two tabs, scrolled to the foot of the page: Plain mid-turn with its drop, then Terminal
// filling its card down to its foot. Back on Plain and at the top after, as the rest of the screen expects.
async function homeTabs(kit, page, name) {
  await page.until(`document.querySelector('[data-part="chat"] .plain') && document.querySelector('[data-part="chat"] .plain').textContent.includes(${JSON.stringify(MAIN_FEED.items[3].text)})`);
  await page.js(scrolledToFoot);
  const plain = await shoot(kit, page, `${name}-plain.png`);
  judge(kit, plain, ['Main orb', 'Open', 'Plain', 'Terminal', 'Earlier', 'Looked at the orbs · Told Estimates', 'Open estimate-4471.pdf', 'From your phone', '2 of 5', NOW_MAIN, 'Message the main orb']);
  plain.room = await page.js(roomScript('[data-part="chat"]'));
  judgeDrop(kit, plain.file, plain.room, NOW_MAIN);
  await page.js(`document.querySelector('[data-act="main-tab"][data-tab="term"]').click(); true`);
  await page.until("(() => { const r = document.querySelector('[data-part=\"chat\"] .xterm-rows'); return Boolean(r && r.textContent.includes('Reading the report draft')); })()", 20000);
  await page.js(scrolledToFoot);
  const term = await shoot(kit, page, `${name}-term.png`);
  judge(kit, term, ['Main orb', 'Plain', 'Terminal']);
  term.term = await page.js(termScript('[data-part="chat"]', '[data-part="composer"] .composer'));
  judgeTerm(kit, term.file, term.term);
  await page.js(`document.querySelector('[data-act="main-tab"][data-tab="plain"]').click(); window.scrollTo(0, 0); true`);
  return [plain, term];
}

// A stand-in for the phone's service worker, run before the page's own scripts on every load: one that already controls
// the page, whose new shell the screen announces (controllerchange), and a count of the page's loads.
const FAKE_WORKER = `(() => {
  sessionStorage.setItem('render-loads', String(Number(sessionStorage.getItem('render-loads') || 0) + 1));
  const sw = new EventTarget(), reg = { update: () => Promise.resolve() };
  Object.defineProperty(sw, 'controller', { value: { state: 'activated' } });
  sw.register = () => Promise.resolve(reg);
  Object.defineProperty(Navigator.prototype, 'serviceWorker', { configurable: true, get: () => sw });
  window.__render_worker = { change: () => sw.dispatchEvent(new Event('controllerchange')) };
})();`;
const LOADS = "Number(sessionStorage.getItem('render-loads'))";
const TERM_AREA = '[data-part="chat"] textarea.xterm-helper-textarea';   // the home terminal's own text box, typed straight into

// A page in the middle of a reload answers nothing for a moment; this waits through it.
async function untilAfterReload(page, code, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    if (await page.js(code).catch(() => false)) return true;
    if (Date.now() > end) throw new Error(`The page never got to: ${code}`);
    await page.wait(100);
  }
}

// A new shell arrives while the main orb's terminal is typed in (its own text box focused, on Terminal): the page waits.
// Typing stops: it reloads once, and the tab comes back. A second new worker within 30 s reloads nothing.
async function updated(kit, how) {
  how.mode = 'online';
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e', inject: [FAKE_WORKER] });
  await page.until(`${modeIs('online')} && document.querySelectorAll('canvas[data-drop]').length === 4`);
  await page.js(`document.querySelector('[data-act="main-tab"][data-tab="term"]').click(); true`);
  await page.until(`!!document.querySelector(${JSON.stringify(TERM_AREA)})`, 20000);
  await page.js(`(() => { const i = document.querySelector(${JSON.stringify(TERM_AREA)}); i.focus({ preventScroll: true }); return document.activeElement === i; })()`);
  await page.js('window.__render_worker.change(); true');
  await page.wait(SETTLE_MS);
  await page.js(scrolledToFoot);
  const held = await shoot(kit, page, 'phone-update-held.png');
  if (await page.js(LOADS) !== 1) kit.fail('phone-update-held.png: the page reloaded under words being typed.');
  await page.js('document.activeElement.blur(); true');
  const back = `${LOADS} === 2 && ${modeIs('online')}`;
  await untilAfterReload(page, back, 20000).catch(async e => {
    const seen = await page.js(`({ loads: ${LOADS}, mode: document.getElementById('app').dataset.mode })`).catch(() => null);
    throw new Error(`${e.message} The page: ${JSON.stringify(seen)}`);
  });
  await untilAfterReload(page, "Boolean(document.querySelector('[data-part=\"chat\"] .xterm-rows'))", 20000);
  await page.js('window.__render_worker.change(); true');
  await page.wait(1500);
  await page.js(scrolledToFoot);
  const after = await shoot(kit, page, 'phone-update.png');
  judge(kit, after, ['Main orb', 'Terminal']);
  const loads = await page.js(LOADS);
  if (loads !== 2) kit.fail(`phone-update.png: the page loaded ${loads} times, not twice (once, then once for the new shell).`);
  const tab = await page.js("document.querySelector('#home-tab-term').getAttribute('aria-selected')");
  if (tab !== 'true') kit.fail('phone-update.png: the Terminal tab did not come back after the reload.');
  await page.js(`document.querySelector('[data-act="main-tab"][data-tab="plain"]').click(); true`);
  page.close();
  return [held, after];
}

// The narrowest phone: the home's main orb on both tabs at 320 by 568.
async function narrow(kit, how) {
  how.mode = 'online';
  const page = await kit.open({ path: '/phone', width: NARROW.width, height: NARROW.height, background: '#0a0f0e' });
  await page.until(`${modeIs('online')} && document.querySelectorAll('canvas[data-drop]').length === 4`);
  const shots = await homeTabs(kit, page, 'phone-narrow');
  page.close();
  return shots;
}

// Runs in the page: the open sheet's tabs, and its terminal's fit (the font xterm draws at, whether it scrolls sideways,
// whether its text box can take the keyboard).
const SHEET_SCRIPT = `(() => {
  const box = document.querySelector('.sheet .term-box'), rows = box && box.querySelector('.xterm-rows'), screen = box && box.querySelector('.xterm-screen');
  const area = box && box.querySelector('textarea');
  return { tabs: [...document.querySelectorAll('.sheet [role="tab"]')].map(t => [t.textContent, t.getAttribute('aria-selected')]),
    font: rows ? parseFloat(getComputedStyle(rows).fontSize) : 0, sideways: box ? box.scrollWidth > box.clientWidth + 1 : null,
    screen: screen ? Math.round(screen.getBoundingClientRect().width) : 0, box: box ? box.clientWidth : 0, typable: area ? !area.readOnly : null };
})()`;

// A sheet opened on one of its tabs: Plain, its feed from the route, or Terminal, its made-up screen drawn by xterm from
// the replay at the size the computer holds. The terminal is drawn at 9 px or more (smaller does not read on a phone)
// and takes keys like a terminal; it scrolls sideways only at 9 px, the last resort, as a wide one must. Back on Plain
// and closed after, so the next sheet opens on Plain.
async function tabbed(kit, page, opener, tab, file, words, wide = false) {
  await page.js(`document.querySelector('${opener}').click(); true`);
  await page.until(`!!document.querySelector('.sheet [role="tablist"]')`);
  await page.js(`document.querySelector('.sheet [data-tab="${tab}"]').click(); true`);
  const drawn = tab === 'term' ? "(() => { const r = document.querySelector('.sheet .xterm-rows'); return Boolean(r && r.textContent.includes('Welcome to Claude Code')); })()"
    : `document.querySelector('.sheet .plain') && document.querySelector('.sheet .plain').textContent.includes(${JSON.stringify(words[words.length - 2])})`;
  await page.until(drawn, 20000);
  const r = await shoot(kit, page, file);
  judge(kit, r, words);
  const seen = await page.js(SHEET_SCRIPT);
  const want = [['Plain', String(tab === 'plain')], ['Terminal', String(tab === 'term')]];
  if (JSON.stringify(seen.tabs) !== JSON.stringify(want)) kit.fail(`${file}: the tabs are ${JSON.stringify(seen.tabs)}.`);
  const fits = seen.font >= TERM_MIN_PX && (seen.font === TERM_MIN_PX || seen.sideways === false) && (!wide || seen.sideways === true);
  if (tab === 'term' && (!fits || seen.typable !== true)) kit.fail(`${file}: the terminal should ${wide ? 'be 9 px and scroll sideways' : 'be 9 px or more, scrolling sideways only at 9 px,'} and take keys: ${JSON.stringify(seen)}.`);
  r.sheet = seen;
  if (tab === 'term') { r.term = await page.js(termScript('.sheet', '.sheet .tell-bar')); judgeTerm(kit, file, r.term); }
  await page.js(`document.querySelector('.sheet [data-tab="plain"]').click(); true`);
  await page.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
  await page.until(`!document.querySelector('.sheet')`);
  return r;
}

// A send comes to wait for Approve: it leads Needs you, its Approve asleep at first and awake a moment later. Then it
// is answered on the computer and leaves.
async function asked(kit, page, how) {
  how.asks = true;
  await page.js(`window.dispatchEvent(new Event('online')); true`);
  await page.until(`(() => { const b = document.querySelector('.ask [data-answer="approve"]'); return Boolean(b && b.disabled); })()`);
  await page.until(`(() => { const b = document.querySelector('.ask [data-answer="approve"]'); return Boolean(b && !b.disabled); })()`);
  // Both asks lead the Needs you page, the newest first (PX decision 2); the home shows the newest with See more.
  await needsPageOpen(page);
  await page.until(`document.querySelectorAll('${NEEDS_PAGE} .ask').length === 2`);
  const shot = await shoot(kit, page, 'phone-approve.png');
  judge(kit, shot, APPROVE_WORDS);
  const dots = await page.js(`[...document.querySelectorAll('${NEEDS_PAGE} .ask .line-head')].map(h => h.style.getPropertyValue('--c').trim().toLowerCase())`);
  if (!dots.includes(PALETTE[0].toLowerCase())) kit.fail(`phone-approve.png: computer use's ask is not drawn in its orb's own colour: ${JSON.stringify(dots)}.`);
  // Computer use's ask scrolled into view: who asks, what it will press, the whole message, and Approve and send.
  const found = await page.js(`(() => { const a = [...document.querySelectorAll('${NEEDS_PAGE} .ask')].find(x => x.textContent.includes('Exactly what it will do on the screen')); if (a) a.scrollIntoView({ block: 'start' }); return Boolean(a); })()`);
  if (!found) kit.fail('phone-approve-2.png: computer use\'s ask does not say it shows what it will do on the screen.');
  const screenAsk = await shoot(kit, page, 'phone-approve-2.png');
  judge(kit, screenAsk, ['Estimates: room quantities', 'Exactly what it will do on the screen', 'Approve and send']);
  await escape(page);
  await page.until(`!document.querySelector('.sheet')`);
  await page.js('window.scrollTo(0, 0); true');
  how.asks = false;
  await page.js(`window.dispatchEvent(new Event('online')); true`);
  await page.until(`!document.querySelector('.ask')`);
  return [shot, screenAsk];
}

// Open mock on the Needs you page: the finished line's page in its sandbox, in the same kind of sheet; Escape closes it.
async function mocked(kit, page) {
  await needsPageOpen(page);
  await page.js(`document.querySelector('${NEEDS_PAGE} [data-act="mock"][data-id="l2"]').click(); true`);
  await page.until(`document.activeElement !== null && document.activeElement.matches('.sheet.is-mock [data-act="close"]')`);
  const r = await shoot(kit, page, 'phone-mock.png');
  judge(kit, r, ['Calendar: sync button', 'Close']);
  await escape(page);
  await page.until(`!document.querySelector('.sheet')`);
  return r;
}

// A sheet opened from the page: its picture, the focus on its Close button, and the focus back where it came from. With
// a feed, the feed scrolls on its own and shows its newest line, and says no status word.
async function sheet(kit, page, opener, file, words, feed = false, now = '') {
  await page.js(`document.querySelector('${opener}').click(); true`);
  await page.until(`document.activeElement !== null && document.activeElement.matches('.sheet [data-act="close"]')`);
  const r = await shoot(kit, page, file);
  judge(kit, r, words);
  const f = feed ? await page.js("(() => { const p = document.querySelector('.sheet .plain'); return p ? { scrolls: p.scrollHeight > p.clientHeight + 1, end: p.scrollTop + p.clientHeight >= p.scrollHeight - 1, words: /It is working|It is done|Working\\.|Ready\\./.test(p.textContent),"
    + " cutNames: [...p.querySelectorAll('.fd-label')].filter(l => l.scrollWidth > l.clientWidth).map(l => l.textContent) } : null; })()") : null;
  if (feed && (!f || !f.scrolls || !f.end || f.words)) kit.fail(`${file}: the feed should scroll on its own, show its newest line and say no status word: ${JSON.stringify(f)}.`);
  if (feed && f && f.cutNames.length) kit.fail(`${file}: a plan's or a workflow's name is cut: ${f.cutNames.join(' | ')}.`);
  if (now) { r.room = await page.js(roomScript('.sheet')); judgeDrop(kit, file, r.room, now); }
  await page.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`);
  await page.until(`!document.querySelector('.sheet') && document.activeElement !== null && document.activeElement.matches('${opener}')`);
  return r;
}

async function offline(kit, how) {
  how.mode = 'offline';
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e' });
  await page.until(`${modeIs('offline')} && document.querySelector('[data-part="net"]').textContent.includes('Last seen 4 minutes ago.')`);
  const r = await shoot(kit, page, 'phone-offline.png');
  judge(kit, r, ['Offline', 'Last seen 4 minutes ago.', 'Try again']);
  page.close();
  return r;
}

// Three orbs of one model, each its own colour and named by number when nothing names them, and a teammate's orb with
// its owner's name in their colour (ID, 2026-12-11).
async function same(kit, how) {
  how.mode = 'same';
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e' });
  await page.until(`${modeIs('online')} && document.querySelectorAll('canvas[data-drop]').length === 4`);
  const r = await shoot(kit, page, 'phone-same.png');
  judge(kit, r, ['Estimates', 'Fable 2', 'Fable 3', 'Owner report', 'Brady']);
  const labels = await page.js("[...document.querySelectorAll('.orb:not(.rm-new-orb)')].map(o => (o.querySelector('.owner') || {}).textContent || '')");
  if (JSON.stringify(labels) !== JSON.stringify(['', '', '', 'Brady'])) kit.fail('phone-same.png: only the teammate\'s orb should carry its owner\'s name: ' + JSON.stringify(labels));
  // Brady's orb opened: its sheet names him in his colour too.
  const theirs = await sheet(kit, page, '[data-act="orb"][data-orb="3"]', 'phone-theirs.png', ['Owner report', 'Brady', '2 of 6', 'Close'], false, 'Writing the owner report');
  await page.js(`document.querySelector('[data-act="orb"][data-orb="3"]').click(); true`);
  await page.until(`!!document.querySelector('.sheet .sheet-meta')`);
  const chip = await page.js("(() => { const o = document.querySelector('.sheet .sheet-meta .owner'); return o ? [o.textContent, getComputedStyle(o).color] : null; })()");
  if (!chip || chip[0] !== 'Brady' || chip[1] !== 'rgb(227, 166, 255)') kit.fail('phone-theirs.png: the teammate\'s sheet should name Brady in his colour: ' + JSON.stringify(chip));
  const plainOnly = await page.js("document.querySelectorAll('.sheet [role=\"tablist\"], .sheet .term-slot, .sheet .term-box, .sheet [data-act=\"tell\"]').length");
  if (plainOnly !== 0) kit.fail('phone-theirs.png: a teammate\'s orb shows Plain only, with no tabs, no terminal and no box.');
  page.close();
  return [r, theirs];
}

async function pair(kit, how) {
  how.mode = 'pair';
  const page = await kit.open({ path: '/phone', width: WIDTH, height: HEIGHT, background: '#0a0f0e' });
  await page.until(modeIs('pair'));
  const r = await shoot(kit, page, 'phone-pair.png');
  judge(kit, r, ['Pair this device', 'Pair']);
  page.close();
  return r;
}

module.exports = async function phoneScreen(kit) {
  const how = { mode: 'online' };
  routes(kit, how);
  // same, updated and narrow before online(), which leaves Last seen 4 minutes ago for the cold open
  const first = [...await same(kit, how), ...await updated(kit, how), ...await narrow(kit, how)];
  const shots = [...first, ...await online(kit, how), await offline(kit, how), await pair(kit, how)];
  const summary = shots.map(r => ({ file: r.file, width: r.shot.width, height: r.shot.height, pageHeight: r.seen.height, drops: r.seen.drops, fonts: r.seen.fonts,
    ...(r.sheet ? { sheet: r.sheet } : {}), ...(r.room ? { room: r.room } : {}), ...(r.seen.peek ? { peek: r.seen.peek } : {}) }));
  kit.write('phone.json', { window: { width: WIDTH, height: HEIGHT, scale: kit.scale }, shots: summary });
  return { shots: summary };
};
