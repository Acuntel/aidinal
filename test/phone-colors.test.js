'use strict';
// The phone draws every orb in its own glass colour (lib/orb-identity.js): its drop, its Needs you lines, the ask it
// raises for Approve, and the sheet you text it from; a teammate's orb carries its owner's name in their colour, and
// your own carry none. Computer use's Approve line is the same ask the phone shows, so it is never listed twice.
// lib/phone-server.js phoneState and web/phone.js render, from made-up facts.
const test = require('node:test');
const assert = require('node:assert/strict');
const page = require('../web/phone.js');
const { onlineUi, deepFreeze, madeUpState } = require('./fixtures/phone/stand-ins');

test('each orb on the phone carries its own glass colour and number, and its Needs lines its colour; the model\'s only without one', () => {
  const s = madeUpState({
    own: [
      { id: 'o1', name: 'Fable 1', model: { id: 'fable', name: 'Fable' }, color: '#7CC61D', number: 1, workspace: 'restomo', state: 'working', at: 1 },
      { id: 'o2', name: 'Fable 2', model: { id: 'fable', name: 'Fable' }, color: '#ed4a78', number: 2, workspace: 'restomo', state: 'question', at: 1 },
      { id: 'o3', name: 'Calendar', model: { id: 'opus', name: 'Opus' }, color: 'url(x)', workspace: 'restomo', state: 'done', at: 1 },
    ],
    peers: [{ id: 'b1', owner: 'brady', ownerName: 'Brady', name: 'Owner report', workspace: 'restomo', state: 'working', model: { id: 'sonnet', name: 'Sonnet' }, color: '#1364b0', number: 1, at: 1 }],
  });
  assert.deepEqual(s.orbs.map(o => [o.name, o.glass, o.number]), [['Fable 1', '#7cc61d', 1], ['Fable 2', '#ed4a78', 2], ['Calendar', '#7C3AED', 0], ['Owner report', '#1364b0', 1]]);
  assert.equal(s.orbs[3].color, '#e3a6ff', 'color stays the owner\'s dot');
  assert.deepEqual(s.needs.filter(l => l.kind === 'question').map(l => [l.title, l.color]), [['Price book: import', '#ed4a78'], ['Estimates', '#7cc61d']]);
});

test('an ask on the phone is drawn in its orb\'s own colour, and computer use\'s Approve line is not listed again beside its ask', () => {
  const ask = { id: '0123456789abcdef', orb: 'o2', title: 'Fable 2', color: '#e2620e', said: 'Fable 2 wants to press "Send" in Outlook', reason: 'This may send something to a person.',
    to: 'pat@example.com', text: 'It wants to press "Send" in Outlook.\nTo: pat@example.com', lines: '2 lines', approve: 'Approve and send', can: true, note: '', at: 1 };
  const guard = { ...ask, id: 'fedcba9876543210', orb: '', title: 'Main orb' };
  const approval = { id: 'l9', kind: 'approval', orb: 'o2', orbName: 'Fable 2', text: 'It wants to press "Send" in Outlook, which may send something to a person.',
    detail: 'To: pat@example.com', options: [], buttons: ['approve', 'deny'], data: { computer: { ask: ask.id } } };
  const lonely = { ...approval, id: 'l10', data: { computer: { ask: 'abcdefabcdefabcd' } } };
  const s = madeUpState({
    own: [{ id: 'o2', name: 'Fable 2', model: { id: 'fable', name: 'Fable' }, color: '#ED4A78', number: 2, workspace: 'restomo', state: 'working', at: 1 }],
    asks: [ask, guard], lines: [approval, lonely],
  });
  assert.deepEqual(s.asks.map(a => [a.id, a.color]), [[ask.id, '#ed4a78'], [guard.id, '#e2620e']], 'the orb\'s own glass, else the colour the ask came with');
  assert.deepEqual(s.needs.map(l => l.id), ['l10'], 'the line of an ask the phone shows is not shown twice; one with no ask here still says so');
  const drawn = page.render(deepFreeze(onlineUi(s, { sheet: { kind: 'needs', id: 'needs', title: 'Needs you' } }))).sheet;   // every ask, on the Needs you page (PX decision 2)
  assert.match(drawn, /<li class="line ask" data-ask="0123456789abcdef"><p class="line-head needs" style="--c:#ed4a78">/);
});

test('an Approve line whose ask was just answered is not shown again while its asker takes the answer', () => {
  const approval = { id: 'l9', kind: 'approval', orb: 'o2', orbName: 'Fable 2', text: 'It wants to press "Send" in Outlook, which may send something to a person.',
    detail: 'To: pat@example.com', options: [], buttons: ['approve', 'deny'], data: { computer: { ask: '0123456789abcdef' } } };
  const s = madeUpState({ asks: [], lines: [approval], held: new Set(['0123456789abcdef']) });
  assert.deepEqual(s.needs.map(l => l.id), [], 'its ask or answer is still in the asks folder, so the line is that ask');
  assert.deepEqual(madeUpState({ asks: [], lines: [approval], held: new Set() }).needs.map(l => l.id), ['l9'], 'with nothing left there it still shows');
});

test('a teammate\'s orb on the phone carries its owner\'s name in their colour, your own carry none, and each drop is the orb\'s own glass', () => {
  const out = page.render(deepFreeze(onlineUi(madeUpState()))).orbs;
  assert.match(out, /<li class="orb is-working theirs">[^]*?<\/button><span class="name">Owner report<\/span><span class="owner" style="--who:#e3a6ff" aria-hidden="true">Brady<\/span>/,
    'after its name for the order it is read in; phone.html sets it on the drop\'s glass');
  assert.equal((out.match(/class="owner"/g) || []).length, 1, 'only the teammate\'s orb is labelled');
  assert.doesNotMatch(out, /class="who"/, 'a name, not only a dot');
  assert.match(out, /aria-label="Owner report\. Brady&#39;s orb\. Working\."/);
  const odd = page.render(deepFreeze(onlineUi(madeUpState({ peers: [{ id: 'b1', owner: 'brady', ownerName: '', name: 'Owner report', workspace: 'restomo', state: 'idle', model: { id: 'sonnet', name: 'Sonnet' }, at: 1 }], colors: {} })))).orbs;
  assert.match(odd, /<span class="owner" style="--who:#8fa59a" aria-hidden="true">brady<\/span>/, 'no name or colour known: their id, in the plain colour');
  const state = madeUpState(), brady = state.orbs.find(o => !o.own);
  const theirs = page.render(deepFreeze(onlineUi(state, { sheet: { kind: 'orb', id: brady.id, owner: brady.owner, title: brady.name } }))).sheet;
  assert.match(theirs, /<p class="sheet-meta"><i class="glass-dot" style="--glass:#2563EB" aria-hidden="true"><\/i><span class="owner" style="--who:#e3a6ff">Brady<\/span>Sonnet<\/p>/,
    'its sheet names its owner in their colour too, beside a dot of its own glass');
  const own = state.orbs.find(o => o.own);
  const mine = page.render(deepFreeze(onlineUi(state, { sheet: { kind: 'orb', id: own.id, owner: own.owner, title: own.name } }))).sheet;
  assert.doesNotMatch(mine, /class="owner"/, 'your own orb\'s sheet carries no owner');
  assert.match(mine, /<p class="sheet-meta"><i class="glass-dot" style="--glass:#[0-9A-Fa-f]{6}" aria-hidden="true"><\/i>Fable<\/p>/,
    'the sheet you text it from shows the orb\'s own colour, as its drop does');
  assert.equal(page.dropColor({ glass: '#7cc61d', model: { color: '#D97757' } }), '#7cc61d', 'the orb\'s own glass');
  assert.equal(page.dropColor({ glass: 'url(x)', model: { color: '#D97757' } }), '#D97757', 'else its model\'s');
  for (const bad of [null, {}, { glass: 7, model: 'x' }]) assert.equal(page.dropColor(bad), '#64748B', JSON.stringify(bad));
});
