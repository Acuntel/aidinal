'use strict';
// Join in Needs you (WS brief decision 9, and the trust rules of 2026-12-18 14:20), rendered hidden (see
// tools/render/harness.js):
//   wsj-hub-join.png      the main orb's Needs you with a Join line: "GitHub user sam-dev invited you to Restomo in
//                         example-org.", what Join does and to check who and where, with Join and Dismiss
//   wsj-hub-ask.png       the separate yes for an owner this computer does not work with yet: "Join Restomo in
//                         example-org? None of your workspaces or code repos are there yet.", with Join and Dismiss
//   wsj-hub-joining.png   while a Join runs: "Covort is joining Restomo in example-org." and what it is doing
//   wsj-hub-joined.png    done: "You joined Restomo. Covort syncs it now, and Restomo orbs get its context."
//   wsj-hub-errors.png    two Joins that could not finish: gh not on this computer, and an invitation that expired
//   wsj-phone-needs.png   the phone's Needs you at 390 by 844: the same Join line with Dismiss only, never Join
// Every line is made by lib/ws-join.js, as parts/46-workspace-join.js makes it, and drawn through lib/hub-chat.js
// lineView (the computer) and lib/phone-server.js phoneState (the phone). Each view checks its words and buttons and
// that nothing is cut. Nothing calls GitHub, nothing listens on the phone port, and nothing is shown on screen.
const fs = require('fs');
const path = require('path');
const { phoneState } = require('../../../lib/phone-server');
const needsLib = require('../../../lib/needs');
const hubChat = require('../../../lib/hub-chat');
const github = require('../../../lib/github');
const join = require('../../../lib/ws-join');
const HT = require('../../../web/hub-term.js');
const SAMPLE = require('../hub-sample.js');
const MODELS = require('../model-shots.js');
const { PALETTE } = require('../../../lib/orb-identity.js');

const ROOT = path.join(__dirname, '..', '..', '..');
const PHONE = Object.freeze({ width: 390, height: 844 });
const HUB_SIDE = 580;
const SETTLE_MS = 700;
const MINUTE = 60 * 1000;
const REPO = 'example-org/restomo-covort';
const FIELD = 'example-org/field-ops-covort';

const RESTOMO = Object.freeze({ repo: REPO, owner: 'example-org', name: 'Restomo', dedupe: `join|${REPO}`, invitation: { id: 7, inviter: { login: 'sam-dev', name: 'Sam' } } });
// The workspace.json the joined view's notice reads its checks from.
const CHECKED = Object.freeze({ projects: [{ id: 'restomo', remotes: [`github.com/example-org/restomo`], checks: ['npm test'], selfChecking: [] }] });
const FIELD_OPS = Object.freeze({ repo: FIELD, owner: 'example-org', name: 'Field-ops', dedupe: `join|${FIELD}`, invitation: { id: 9, inviter: { login: 'lee-dev', name: '' } } });

// The lines of each view, as the part adds them, with an id and a time as the Needs you list gives them.
function linesOf(view, now) {
  const at = (line, id, ago) => ({ ...line, id, at: now - ago * MINUTE });
  const me = { id: 'pat', login: 'pat-dev' };
  if (view === 'join') return [at(join.lineFor(RESTOMO, { me }), 'j1', 1)];
  if (view === 'ask') return [at(join.askLine(RESTOMO, 'Restomo'), 'j4', 0)];
  if (view === 'joining') return [at(join.joiningLine(RESTOMO, 'Restomo'), 'j2', 0)];
  if (view === 'joined') return [at(join.joinedLine(RESTOMO, 'Restomo', [join.checksNote(CHECKED, 'Restomo')]), 'j3', 0)];
  return [
    at(join.failedLine(FIELD_OPS, 'Field Ops', github.sentences.noGh('Join')), 'e1', 1),
    at(join.failedLine(RESTOMO, 'Restomo', join.SAY.gone(REPO, join.whoWords(RESTOMO.invitation.inviter))), 'e2', 2),
  ];
}

const WANT = Object.freeze({
  join: { words: ['GitHub user sam-dev invited you to Restomo in example-org.', 'Join connects this computer to example-org/restomo-covort',
    'Its rules, checks and ship gate steer your Restomo orbs', 'Covort shows its checks once you join.',
    'Press it only if you know who invited you and expected a workspace in example-org.'], buttons: ['Join', 'Dismiss'] },
  ask: { words: ['Join Restomo in example-org? None of your workspaces or code repos are there yet.', 'example-org owns example-org/restomo-covort.',
    'Press Join again only if you expected a workspace in example-org.'], buttons: ['Join', 'Dismiss'] },
  joining: { words: ['Covort is joining Restomo in example-org.', 'This line goes when it is done.'], buttons: ['Dismiss'] },
  joined: { words: ['You joined Restomo. Covort syncs it now, and Restomo orbs get its context.', 'Its checks are npm test.',
    'Your Restomo orbs ask you before anything ships until you change Your own rule in Settings > Workspace.'], buttons: ['Dismiss'] },
  errors: { words: ['Covort could not join Field Ops.', 'it is not on this computer', 'then press Join again.', 'Covort could not join Restomo.',
    'The invitation to example-org/restomo-covort has expired or was taken back', 'Ask GitHub user sam-dev to invite you again. Press Join again when it shows.'],
  buttons: ['Dismiss', 'Dismiss'] },
});

// ---------- the main orb ----------

function hubShell(hubState) {
  const doors = { 'hub.state': hubState, 'hub.feed': { v: 1, items: [], earlier: [] }, 'hub.term.replay': SAMPLE.REPLAY, 'hub.term.start': { ok: true },
    'hub.models': MODELS.menuFor({ main: true }), 'shortcuts.get': { timings: {}, shortcuts: HT.DEFAULT_KEYS.shortcuts, engine: { talkKey: 'LeftAlt', askKey: '' } } };
  const json = JSON.stringify(doors).replace(/</g, '\\u003c');
  return `(() => { const doors = ${json}; const calls = [];
    window.__hub = { calls };
    window.aidinal = { call: (name, payload) => { calls.push([name, payload]); return Promise.resolve(Object.prototype.hasOwnProperty.call(doors, name) ? doors[name] : { ok: true }); },
      on: () => () => {}, copy: () => {}, clip: () => Promise.resolve({}) };
  })();`;
}

function hubState(lines, now) {
  const needs = lines.map(l => { const r = needsLib.validateLine(l); if (!r.ok) throw new Error(`${l.text} was refused: ${r.why}`); return hubChat.lineView(r.line, { me: 'pat' }); });
  return { v: 2, person: { id: 'pat', name: 'Pat', color: '#e3a6ff' }, space: 'personal', view: 'mine', spaces: [{ id: 'personal', label: 'Personal' }], busy: false, driving: false, paused: false,
    needs, needsCount: needs.length, glow: 'needs', tab: 'needs', waiting: '', term: { running: true, ready: true, startedAt: now - 600000, ended: 0, pending: 0 }, feedAt: now,
    look: { jiggle: 0.4, openDepth: 0.3, view: 'plain', reduceMotion: 'system' }, talkKey: 'Alt', account: 'Main', orbs: [], model: { id: 'fable', short: 'Fable', pending: '', pendingShort: '' } };
}

const READ_HUB = `(() => {
  const list = document.querySelector('#needs');
  const cut = [...list.querySelectorAll('.text, .detail, .btn, .name')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent);
  const buttons = [...list.querySelectorAll('.btn')].map(b => ({ text: b.textContent, h: Math.round(b.getBoundingClientRect().height), face: getComputedStyle(b).fontFamily }));
  return { text: list.innerText, buttons, cut, wide: list.scrollWidth > list.clientWidth + 1 };
})()`;

function judge(kit, file, want, seen) {
  want.words.forEach(w => { if (!seen.text.includes(w)) kit.fail(`${file}: Needs you does not say ${JSON.stringify(w)}.`); });
  const labels = seen.buttons.map(b => b.text);
  if (JSON.stringify(labels) !== JSON.stringify(want.buttons)) kit.fail(`${file}: the buttons are ${JSON.stringify(labels)}, not ${JSON.stringify(want.buttons)}.`);
  if (seen.cut.length || seen.wide) kit.fail(`${file}: words are cut or the list is too wide: ${JSON.stringify(seen.cut)}.`);
  if (/[\u2013\u2014!]/.test(seen.text)) kit.fail(`${file}: an em dash or an exclamation mark is shown.`);
}

async function hubView(kit, view, now) {
  const lines = linesOf(view, now);
  const page = await kit.open({ path: '/hub?test', width: HUB_SIDE, height: HUB_SIDE, transparent: true, inject: [hubShell(hubState(lines, now))] });
  await page.until(`document.querySelectorAll('#needs .line').length === ${lines.length}`);
  await page.wait(SETTLE_MS);
  const seen = await page.js(READ_HUB);
  const file = `wsj-hub-${view}.png`;
  const shot = await page.shot(file);
  judge(kit, file, WANT[view], seen);
  if (view === 'join') {
    await page.js(`document.querySelector('#needs .line[data-id="j1"] button[data-b="join"]').click(); true`);
    await page.until(`window.__hub.calls.some(c => c[0] === 'hub.act')`);
    const acts = await page.js('window.__hub.calls.filter(c => c[0] === "hub.act")');
    if (JSON.stringify(acts) !== JSON.stringify([['hub.act', { id: 'j1', button: 'join' }]])) kit.fail(`${file}: Join asked ${JSON.stringify(acts)}.`);
  }
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  if (errors.length) kit.fail(`${file}: the main orb's page logged errors: ${errors.join(' ')}`);
  page.close();
  return { shot: shot.file, ...seen };
}

// ---------- the phone ----------

function phoneRoutes(kit, now) {
  const file = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const models = JSON.parse(file('models.json')).models;
  const orb = { id: 'o1', name: 'Estimates: room quantities', model: { id: 'fable', name: 'Fable' }, color: PALETTE[0], number: 1, workspace: 'personal', state: 'idle', at: now - MINUTE };
  const state = phoneState({
    now, person: { id: 'pat', name: 'Pat', color: '#e3a6ff' }, spaces: [{ id: 'personal', name: 'Personal' }], space: 'personal', view: 'mine', models, own: [orb], peers: [], colors: {},
    lines: linesOf('join', now), mockable: new Set(), hub: { busy: false, chat: [] },
  });
  kit.route('GET /phone.js', () => ({ type: 'text/javascript', body: file('web/phone.js') }));
  kit.route('GET /phone.webmanifest', () => ({ type: 'application/manifest+json', body: file('web/phone.webmanifest') }));
  kit.route('GET /api/phone/events', () => ({ sse: true }));
  kit.route('GET /api/phone/state', () => state);
  for (const id of ['o1', 'main']) {
    kit.route(`GET /api/phone/orb/${id}/feed`, () => ({ v: 1, orb: id, items: [], earlier: [] }));
    kit.route(`GET /api/phone/orb/${id}/term`, () => ({ status: 200, type: 'text/event-stream', body: 'retry: 600000\n\n' }));
  }
  return state;
}

async function phoneView(kit, now) {
  const state = phoneRoutes(kit, now);
  const line = state.needs[0];
  if (!line || JSON.stringify(line.buttons) !== JSON.stringify(['dismiss'])) kit.fail(`wsj-phone-needs.png: the phone was given ${JSON.stringify(line && line.buttons)}, not Dismiss only.`);
  const page = await kit.open({ path: '/phone', width: PHONE.width, height: PHONE.height, background: '#0a0f0e' });
  await page.until(`document.getElementById('app').dataset.mode === 'online' && document.querySelectorAll('.needs .line').length === 1`);
  await page.js(`document.querySelector('.needs').scrollIntoView({ block: 'start' }); true`);
  await page.wait(SETTLE_MS);
  const seen = await page.js(`(() => { const n = document.querySelector('.needs');
    return { text: n.innerText, buttons: [...n.querySelectorAll('button')].map(b => ({ text: b.textContent.trim(), button: b.dataset.button || '' })),
      cut: [...n.querySelectorAll('.line-text, .line-detail, .btn')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent),
      wide: document.documentElement.scrollWidth > innerWidth }; })()`);
  const shot = await page.shot('wsj-phone-needs.png');
  if (!seen.text.includes('GitHub user sam-dev invited you to Restomo in example-org.')) kit.fail(`wsj-phone-needs.png: the line is missing: ${seen.text}`);
  if (seen.buttons.some(b => b.button === 'join' || /^Join$/.test(b.text))) kit.fail('wsj-phone-needs.png: the phone offers Join.');
  if (!seen.buttons.some(b => b.button === 'dismiss')) kit.fail(`wsj-phone-needs.png: the phone offers no Dismiss: ${JSON.stringify(seen.buttons)}.`);
  if (seen.cut.length || seen.wide) kit.fail(`wsj-phone-needs.png: words are cut or the page is too wide: ${JSON.stringify(seen.cut)}.`);
  const errors = page.logs.filter(l => l.level === 'error' && !/phone-sw\.js|phone-icon-180\.png|ServiceWorker/i.test(l.message)).map(l => l.message);
  if (errors.length) kit.fail(`wsj-phone-needs.png: the phone page logged errors: ${errors.join(' ')}`);
  page.close();
  return { shot: shot.file, ...seen };
}

module.exports = async function workspaceJoin(kit) {
  const now = Date.now();
  const hub = {};
  for (const view of ['join', 'ask', 'joining', 'joined', 'errors']) hub[view] = await hubView(kit, view, now);
  const phone = await phoneView(kit, now);
  kit.write('wsj-summary.json', { hub, phone });
  return { hub, phone };
};
