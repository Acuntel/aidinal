'use strict';
// The page states web/phone.js render(ui) is checked over, byte for byte, with no plug-in: every mode, the home on both
// tabs, an open reply, asks (one asleep, one for the screen, one the phone may not approve), each kind of sheet, and the
// boxes' said and refused lines. test/fixtures/phone/render-digests.json holds the digest of each part of each, taken
// from the page before RM0 moved its Needs you and drops into their own files; test/phone-plugin.test.js compares. RM9
// changed one part on purpose: the pairing form's title, "Pair this device" (briefs/RM.md D11), and its review fix the
// pairing form's sentence, which no longer names a row the computer calls Pair another phone once one is paired. PXX
// added the menu part (the model menu over the home, which comes with the remote), empty in every case here. PY
// (decision 8, contract C1) changed every message box on purpose: one field holds the + for photos and files, the words
// and send, so the composer part of 21 cases and the sheet part of 5 (the own orb and main orb sheets) were taken again.
// TD (decisions 13 and 14, contract C8) made every message box the terminal's box on purpose: the words, the +, then a
// voice part holding the hidden box the microphone writes into and send, inside .msg-box, so the same 21 composer parts
// and 5 sheet parts were taken again.
const { onlineUi, madeUpState, sats } = require('./stand-ins');

const ASK = Object.freeze({
  id: '0123456789abcdef', orb: 'o2', title: 'Fable 2', color: '#e2620e', said: 'Fable 2 wants to press "Send" in Outlook', reason: 'This may send something to a person.',
  to: 'pat@example.com', text: 'It wants to press "Send" in Outlook.\nTo: pat@example.com', lines: '2 lines', approve: 'Approve and send', can: true, note: '', at: 1, screen: true,
});
const GUARDED = Object.freeze({ ...ASK, id: 'fedcba9876543210', orb: '', title: 'Main orb', can: false, screen: false, note: 'A protected file is approved only on the computer.',
  text: '<img src=x onerror=alert(1)>' });
const FEED = Object.freeze({ key: 'main', items: [{ id: 'y1', t: 1, k: 'you', text: 'How far is the estimate?' }, { id: 's1', t: 2, k: 'step', dot: 'run', text: 'Reading the report' }],
  earlier: [{ who: 'you', text: 'Start a Sonnet orb.' }, { who: 'main', text: 'Started Sonnet.' }] });

const own = (over = {}) => ({ kind: 'orb', id: 'o1', owner: 'sam', title: 'Estimates', ...over });

/**
 * Each case: a name and the ui render(ui) is given.
 * @returns {Array<{name: string, ui: object}>}
 */
function renderCases() {
  const s = madeUpState();
  const empty = madeUpState({ own: [], peers: [] });
  return [
    { name: 'online', ui: onlineUi(s) },
    { name: 'online, home on Terminal', ui: onlineUi(s, { tab: 'term' }) },
    { name: 'online, main orb busy with its feed', ui: onlineUi(madeUpState({ hub: { busy: true, chat: [] } }), { mainFeed: FEED }) },
    { name: 'online, a reply open with a draft', ui: onlineUi(s, { open: { id: 'l1', button: 'answer' }, drafts: { l1: 'The <second> one' }, busy: {}, errors: {} }) },
    { name: 'online, a reword open', ui: onlineUi(s, { open: { id: 'l3', button: 'reword' } }) },
    { name: 'online, a line busy and one refused', ui: onlineUi(s, { busy: { l3: true }, errors: { l1: 'That line is no longer in the list.' } }) },
    { name: 'online, asks', ui: onlineUi(madeUpState({ asks: [ASK, GUARDED] }), { waking: { [ASK.id]: true } }) },
    { name: 'online, no orbs', ui: onlineUi(empty) },
    { name: 'online, no main orb', ui: onlineUi(madeUpState({ hub: null })) },
    { name: 'online, main orb waits for a key', ui: onlineUi(madeUpState({ hub: { busy: true, chat: [], waiting: 'keys' } })) },
    { name: 'online, say refused and said', ui: onlineUi(s, { say: { error: 'The main orb did not take that message.', busy: false, said: '' } }) },
    { name: 'online, say said', ui: onlineUi(s, { say: { error: '', busy: false, said: 'It did not start. Your message goes in once the main orb starts.' } }) },
    { name: 'sheet: own orb on Plain', ui: onlineUi(s, { sheet: own() }) },
    { name: 'sheet: own orb on Terminal, told', ui: onlineUi(s, { sheet: own({ tab: 'term' }), tell: { orb: 'o1', busy: false, error: '', said: 'Sent.' } }) },
    { name: 'sheet: own orb waits for a choice', ui: onlineUi(s, { sheet: own({ id: 'o2', title: 'Price book: import' }) }) },
    { name: 'sheet: main orb', ui: onlineUi(s, { sheet: { kind: 'main', id: 'main', title: 'Main orb', tab: 'plain' }, feed: FEED }) },
    { name: 'sheet: main orb on Terminal', ui: onlineUi(s, { sheet: { kind: 'main', id: 'main', title: 'Main orb', tab: 'term' } }) },
    { name: 'sheet: a teammate\'s orb', ui: onlineUi(s, { sheet: { kind: 'orb', id: 'b1', owner: 'brady', title: 'Owner report' } }) },
    { name: 'sheet: a mock', ui: onlineUi(s, { sheet: { kind: 'mock', id: 'l2', title: 'Calendar: sync button' } }) },
    { name: 'sheet: an orb that closed', ui: onlineUi(s, { sheet: own({ id: 'gone1' }) }) },
    { name: 'offline with a state', ui: { ...onlineUi(s), mode: 'offline', lastSeen: 'Last seen 4 minutes ago.' } },
    { name: 'offline, cold', ui: { ...onlineUi(null), mode: 'offline', lastSeen: 'Last seen 4 minutes ago.' } },
    { name: 'pair, refused', ui: { ...onlineUi(null), mode: 'pair', pair: { error: 'That code is not right, so check it and try again.', busy: false } } },
    { name: 'loading', ui: { mode: 'loading', state: null } },
    { name: 'wait', ui: { mode: 'wait', state: null } },
    { name: 'error with a state', ui: { ...onlineUi(madeUpState({ own: [{ id: 'o9', name: 'Notes', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'done', sats: sats(0, 2, 0, 1), at: 1 }] })), mode: 'error' } },
    { name: 'nothing given', ui: null },
  ];
}

module.exports = { renderCases, ASK, GUARDED, FEED };
