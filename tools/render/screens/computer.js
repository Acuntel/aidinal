'use strict';
// Computer use's Approve on the main orb's page, rendered hidden (see tools/render/harness.js):
//   computer-approve.png   an orb that would press Send in Outlook waits in Needs you: who, what, the app and why, the
//                          recipient, subject and message read from the screen, with Approve and Deny
//   computer-chat.png      Enter in WhatsApp after the orb typed a message, and a spend, beside an ordinary line
//   computer-unread.png    a click Covort could not read in Slack, a button with no name in WhatsApp, and Enter on a
//                          focused Place your order button: the asks that do not wait for a word on the control
// The lines are made the way parts/82-computer.js makes them (lib/computer-rules.js approvalLine, lib/computer-tools.js
// parseCall, lib/needs.js) and shown through lib/hub-chat.js, so the page draws what the shell would give it. A
// stand-in window.aidinal answers the hub doors. Nothing is started, clicked or shown on screen.
const path = require('path');
const needsLib = require('../../../lib/needs');
const hubChat = require('../../../lib/hub-chat');
const rules = require('../../../lib/computer-rules');
const tools = require('../../../lib/computer-tools');

const SIDE = 580;
const SETTLE_MS = 700;
const NOW = Date.UTC(2026, 11, 11, 21, 0, 0);

const place = (process, title, label) => ({ hwnd: 1, pid: 2, process, cls: '', title, element: { name: label, type: 'button', label, value: '' } });
function approval(orbName, orbId, call, where, extra = {}) {
  const ask = rules.askFor(tools.parseCall(call[0], call[1]).command, where);
  if (!ask) throw new Error(`The made-up ${call[0]} would not ask.`);
  return rules.approvalLine({ ask, place: where, orbName, orbId, id: `${orbId}-ask`, context: extra.context || {}, typed: extra.typed || '' });
}

const SEND = approval('Estimates: owner email', 'sampc-fable-1', ['click', { x: 10, y: 10 }], place('olk', 'Owner report for 14 Elm Street - Message', 'Send'),
  { context: { to: 'Pat Example', subject: 'Owner report for 14 Elm Street', body: 'Hi Pat, the drying is done and the report is attached. We start the rebuild on Monday.' } });
const CHAT = approval('Fable 2', 'sampc-fable-2', ['key', { keys: 'enter' }], place('whatsapp', 'WhatsApp', 'Type a message'), { typed: 'On my way, there in 20 minutes.' });
const SPEND = approval('Supplies: dehumidifier', 'sampc-fable-3', ['click', { x: 10, y: 10 }], place('msedge', 'Checkout - Microsoft Edge', 'Place your order'));
const element = (type, label, extra = {}) => ({ name: label, type, label, value: '', ...extra });
const UNREAD = approval('Fable 2', 'sampc-fable-2', ['click', { x: 812, y: 640 }], { ...place('slack', 'general - Acme - Slack', ''), element: element('', '', { unread: true }) });
const ICON = approval('Estimates: owner email', 'sampc-fable-1', ['click', { x: 1190, y: 702 }], { ...place('whatsapp', 'WhatsApp', ''), element: element('button', '') }, { typed: 'The report is in your inbox.' });
const FOCUSED = approval('Supplies: dehumidifier', 'sampc-fable-3', ['key', { keys: 'enter' }], place('msedge', 'Your cart - Microsoft Edge', 'Place your order'));
const FINISHED = { kind: 'finished', orb: 'sampc-opus-1', orbName: 'Calendar: sync button', text: 'Calendar: sync button is done.', detail: 'The mock is ready.', data: { mock: 'mock.html' } };

// Each orb's own glass colour, in the order this computer hands them out (lib/orb-identity.js PALETTE): the dot on its
// line is that colour, as hub.js gives it.
const { PALETTE } = require('../../../lib/orb-identity');
const OWN = Object.freeze({ 'sampc-fable-1': PALETTE[0], 'sampc-fable-2': PALETTE[1], 'sampc-fable-3': PALETTE[2], 'sampc-opus-1': PALETTE[3] });

function lineOf(fields, i) {
  const r = needsLib.validateLine({ id: `line${i}`, at: NOW - i * 60000, ...fields });
  if (!r.ok) throw new Error(`The made-up line ${i} was refused: ${r.why}`);
  return hubChat.lineView(r.line, { colorOf: orbId => OWN[orbId] || '', me: 'sam' });
}
function stateOf(lines) {
  const needs = lines.map(lineOf);
  return {
    v: 2, person: { id: 'sam', name: 'Sam', color: '#8ccbff' }, space: 'personal', view: 'mine', spaces: [{ id: 'personal', label: 'Personal' }],
    busy: false, paused: false, queued: 0, needs, needsCount: needs.length, glow: 'needs',
    look: { jiggle: 0.4, openDepth: 0.3, view: 'plain', reduceMotion: 'system' }, talkKey: 'Alt', account: 'Main', orbs: [],
    // The Approve lines are in Needs you, the tab these pictures open on (hub.json's tab).
    tab: 'needs', waiting: '', term: { running: true, ready: true, startedAt: NOW - 60000, ended: 0, pending: 0, stuck: false, refused: '' }, feedAt: 0,
  };
}
const VIEWS = Object.freeze([
  { file: 'computer-approve.png', state: stateOf([SEND, FINISHED]) },
  { file: 'computer-chat.png', state: stateOf([CHAT, SPEND, FINISHED]) },
  { file: 'computer-unread.png', state: stateOf([UNREAD, ICON, FOCUSED]) },
]);

function shellScript(state) {
  const json = JSON.stringify(state).replace(/</g, '\\u003c');
  return `(() => { const state = ${json}; const calls = [];
    window.__hub = { calls };
    window.aidinal = { call: (name, payload) => { calls.push([name, payload]); return Promise.resolve(name === 'hub.state' ? state : { ok: true }); }, on: () => () => {} };
  })();`;
}

// Runs in the page: each line's name, words and buttons, which button goes, and anything wider than its room.
function looked() {
  const over = [...document.querySelectorAll('.inner, .lines, .line, .btns, .head, .text, .detail')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className);
  return {
    over,
    lines: [...document.querySelectorAll('#needs .line')].map(li => ({
      kind: li.className, name: li.querySelector('.name').textContent, text: li.querySelector('.text').textContent,
      detail: (li.querySelector('.detail') || {}).textContent || '', buttons: [...li.querySelectorAll('.btn')].map(b => `${b.textContent}${b.classList.contains('go') ? '*' : ''}`),
    })),
  };
}

async function shoot(kit, spec) {
  const page = await kit.open({ path: '/hub?test', width: SIDE, height: SIDE, transparent: true, inject: [shellScript(spec.state)] });
  // The main orb is drawn once its lines are in and its glow has its first strength (hub.html openGlow).
  await page.until(`document.querySelectorAll('#needs .line').length === ${spec.state.needs.length} && document.querySelector('#halo').style.opacity !== ''`);
  await page.wait(SETTLE_MS);
  // Approve wakes a moment after its line shows (hub.html WAKE_MS); the picture is of it awake, as the person meets it.
  await page.until("[...document.querySelectorAll('#needs button[data-b=\"approve\"]')].every(b => !b.disabled)");
  await page.wait(SETTLE_MS);
  const seen = await page.js('(' + looked.toString() + ')()');
  const shot = await page.shot(spec.file);
  const errors = page.logs.filter(l => l.level === 'error').map(l => l.message);
  page.close();
  const asks = seen.lines.filter(l => /k-approval/.test(l.kind));
  if (!asks.length) kit.fail(`${spec.file} shows no Approve line.`);
  for (const l of asks) if (JSON.stringify(l.buttons) !== JSON.stringify(['Approve*', 'Deny'])) kit.fail(`${spec.file} gives an Approve line the buttons ${l.buttons.join(', ')}.`);
  if (seen.over.length) kit.fail(`${spec.file} is wider than its room in: ${seen.over.join(', ')}.`);
  if (errors.length) kit.fail(`${spec.file} logged errors: ${errors.join(' ')}`);
  return { file: path.basename(shot.file), width: shot.width, height: shot.height, ...seen };
}

module.exports = async function computerScreen(kit) {
  const views = [];
  for (const spec of VIEWS) views.push(await shoot(kit, spec));
  kit.write('computer.json', { views });
  return { views: views.map(v => ({ file: v.file, lines: v.lines.map(l => ({ name: l.name, text: l.text, buttons: l.buttons })), over: v.over })) };
};
