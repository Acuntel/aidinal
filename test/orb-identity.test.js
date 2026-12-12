'use strict';
// Each orb's own colour and number (lib/orb-identity.js): a palette of 12 colours far apart from each other and from the
// state and person colours, the lowest free slot and number, kept across restarts, and the rule for a prompt too vague to
// name an orb by.
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../lib/orb-identity.js');

const STATE_AND_PEOPLE = ['#c2efd0', '#ff8a1f', '#ffffff', '#8ccbff', '#e3a6ff'];
const pairs = list => list.flatMap((a, i) => list.slice(i + 1).map(b => [a, b]));
const hueOf = hex => { const [, a, b] = I.oklab(hex); return (Math.atan2(b, a) * 180 / Math.PI + 360) % 360; };
const hueGap = (x, y) => { const d = Math.abs(hueOf(x) - hueOf(y)); return Math.min(d, 360 - d); };

test('the palette holds 12 different #rrggbb colours, frozen', () => {
  assert.equal(I.PALETTE.length, 12);
  assert.ok(Object.isFrozen(I.PALETTE));
  assert.ok(I.PALETTE.every(c => /^#[0-9a-f]{6}$/.test(c)), 'lowercase hex');
  assert.equal(new Set(I.PALETTE).size, 12);
});

test('every two palette colours are far apart in OKLab and in hue, and the first few are the farthest apart', () => {
  const nearest = list => Math.min(...pairs(list).map(([a, b]) => I.distance(a, b)));
  assert.ok(nearest(I.PALETTE) >= 0.13, `the closest two are ${nearest(I.PALETTE).toFixed(3)} apart`);
  assert.ok(pairs(I.PALETTE).every(([a, b]) => hueGap(a, b) >= 16), 'no two share a hue');
  assert.ok(nearest(I.PALETTE.slice(0, 3)) >= 0.3, 'the first three never look alike');
  assert.ok(nearest(I.PALETTE.slice(0, 4)) >= 0.16, 'nor the first four');
  // A reviewer: OKLab counts lightness as much as hue, so a dark green fourth beside a lime second was "the green one"
  // twice. The first four are told apart by hue first, and the first six keep a clear hue each.
  const hueSpread = list => Math.min(...pairs(list).map(([a, b]) => hueGap(a, b)));
  assert.ok(hueSpread(I.PALETTE.slice(0, 4)) >= 50, `the first four are ${hueSpread(I.PALETTE.slice(0, 4)).toFixed(0)} degrees apart at least`);
  assert.ok(hueSpread(I.PALETTE.slice(0, 6)) >= 25, `the first six are ${hueSpread(I.PALETTE.slice(0, 6)).toFixed(0)} degrees apart at least`);
  // Each next colour is the one farthest from those before it, so a prefix is never closer than the whole.
  for (let n = 3; n <= 12; n += 1) assert.ok(nearest(I.PALETTE.slice(0, n)) >= nearest(I.PALETTE) - 1e-9);
});

test('no palette colour is near the state colours, white or the person dots', () => {
  for (const c of I.PALETTE) {
    for (const r of STATE_AND_PEOPLE) assert.ok(I.distance(c, r) >= 0.17, `${c} is ${I.distance(c, r).toFixed(3)} from ${r}`);
    assert.ok(hueGap(c, '#ff8a1f') >= 24, `${c} shares the hue of the orange that means needs you`);
  }
  assert.deepEqual(Object.values(I.RESERVED).sort(), [...STATE_AND_PEOPLE].sort());
});

test('the colours nearest a person dot and the red that could read as an alarm are the last ones handed out', () => {
  const nearPerson = c => Math.min(I.distance(c, '#8ccbff'), I.distance(c, '#e3a6ff'));
  const order = [...I.PALETTE].sort((a, b) => nearPerson(a) - nearPerson(b));
  assert.ok(I.PALETTE.indexOf(order[0]) >= 9 && I.PALETTE.indexOf(order[1]) >= 9, `${order[0]} and ${order[1]} sit nearest a person dot`);
  const red = I.PALETTE.find(c => { const h = hueOf(c); return h >= 15 && h < 40; });
  assert.equal(I.PALETTE.indexOf(red), 11, 'the red is last');
});

test('each palette colour is good as water on the dark glass: not too dark, not too light, not grey', () => {
  for (const c of I.PALETTE) {
    const [L, a, b] = I.oklab(c);
    assert.ok(L >= 0.48 && L <= 0.8, `${c} has lightness ${L.toFixed(2)}`);
    assert.ok(Math.hypot(a, b) >= 0.12, `${c} is too grey`);
  }
});

test('oklab and distance measure as OKLab does, and refuse what is not a colour', () => {
  const white = I.oklab('#ffffff');
  assert.ok(Math.abs(white[0] - 1) < 1e-3 && Math.abs(white[1]) < 1e-3 && Math.abs(white[2]) < 1e-3);
  assert.ok(Math.abs(I.oklab('#000000')[0]) < 1e-9);
  assert.equal(I.distance('#123456', '#123456'), 0);
  assert.ok(I.distance('#ff0000', '#00ff00') > 0.5);
  assert.equal(I.oklab('red'), null);
  assert.ok(Number.isNaN(I.distance('#ff0000', 'nope')));
});

test('slotFor picks the lowest slot no other open orb uses', () => {
  assert.equal(I.slotFor([]), 0);
  assert.equal(I.slotFor([0]), 1);
  assert.equal(I.slotFor([0, 1, 3]), 2);
  assert.equal(I.slotFor([1, 2]), 0, 'a slot freed by a closed orb is used again');
  assert.equal(I.slotFor([0, 'x', -1, 99, 1.5, null]), 1, 'what is not a slot counts for nothing');
  assert.equal(I.slotFor(undefined), 0);
});

test('slotFor with every slot taken picks the slot fewest open orbs use, the lowest first', () => {
  const all = [...Array(12).keys()];
  assert.equal(I.slotFor(all), 0);
  assert.equal(I.slotFor([...all, 0, 1]), 2);
  assert.equal(I.slotFor([...all, ...all, 5]), 0);
  assert.equal(I.slotFor([...all, ...all.filter(s => s !== 7)]), 7);
});

test('slotFor keeps the slot an orb was saved with while no other open orb has it', () => {
  assert.equal(I.slotFor([], 4), 4, 'a restored orb keeps its colour across a restart');
  assert.equal(I.slotFor([0, 1], 5), 5);
  assert.equal(I.slotFor([4], 4), 0, 'taken by another, so the lowest free one');
  assert.equal(I.slotFor([], 12), 0, 'a saved slot past the palette is not kept');
  assert.equal(I.slotFor([], '3'), 0);
  const all = [...Array(12).keys()];
  assert.equal(I.slotFor([...all, 0], 6), 6, 'with all taken, a saved slot among the fewest used is kept');
  assert.equal(I.slotFor([...all, 6], 6), 0);
});

test('colorOf gives the palette colour of a slot, and the first one for anything else', () => {
  assert.equal(I.colorOf(0), I.PALETTE[0]);
  assert.equal(I.colorOf(11), I.PALETTE[11]);
  assert.equal(I.colorOf(12), I.PALETTE[0]);
  assert.equal(I.colorOf('2'), I.PALETTE[0]);
});

test('numberFor picks the lowest number no other open orb of the model uses, and keeps a saved free one', () => {
  assert.equal(I.numberFor([]), 1);
  assert.equal(I.numberFor([1]), 2);
  assert.equal(I.numberFor([1, 3]), 2);
  assert.equal(I.numberFor([2, 3]), 1);
  assert.equal(I.numberFor([1, 'x', 0, -2, 2.5]), 2);
  assert.equal(I.numberFor([], 3), 3, 'a restored orb keeps its number');
  assert.equal(I.numberFor([3], 3), 1);
  assert.equal(I.numberFor([], 0), 1);
  assert.equal(I.numberFor([], 1e9), 1, 'a number past what an orb could hold is not kept');
  assert.equal(I.numberFor(null, '2'), 1);
});

test('assign gives a new orb its slot, colour and number among the orbs open now, and keeps what it was saved with', () => {
  const open = [{ id: 'fable', slot: 0, number: 1 }, { id: 'opus', slot: 1, number: 1 }, { id: 'fable', slot: 3, number: 3 }];
  assert.deepEqual(I.assign(open, 'fable'), { slot: 2, color: I.PALETTE[2], number: 2 });
  assert.deepEqual(I.assign(open, 'sonnet'), { slot: 2, color: I.PALETTE[2], number: 1 }, 'numbers count per model');
  assert.deepEqual(I.assign(open, 'fable', { slot: 7, number: 5 }), { slot: 7, color: I.PALETTE[7], number: 5 }, 'a restored orb keeps both');
  assert.deepEqual(I.assign(open, 'fable', { slot: 1, number: 3 }), { slot: 2, color: I.PALETTE[2], number: 2 }, 'both taken, so the first free ones');
  assert.deepEqual(I.assign([], 'fable'), { slot: 0, color: I.PALETTE[0], number: 1 });
  assert.deepEqual(I.assign([null, 'x', { id: 'fable' }], 'fable', null), { slot: 0, color: I.PALETTE[0], number: 1 }, 'what is not an orb counts for nothing');
  Object.freeze(open);
  I.assign(open, 'fable');
});

test('numbered names an orb after its model and number', () => {
  assert.equal(I.numbered('Fable', 1), 'Fable 1');
  assert.equal(I.numbered('Qwen 27B', 2), 'Qwen 27B 2');
  assert.equal(I.numbered('Fable', 0), 'Fable');
  assert.equal(I.numbered('', 3), '');
  assert.equal(I.numbered(' Opus ', 4), 'Opus 4');
});

test('clean values: a colour as lowercase #rrggbb, a number from 1 up, a slot inside the palette', () => {
  assert.equal(I.cleanColor('#AABBCC'), '#aabbcc');
  assert.equal(I.cleanColor('#abc'), '');
  assert.equal(I.cleanColor('red'), '');
  assert.equal(I.cleanColor(null), '');
  assert.equal(I.cleanNumber(3), 3);
  for (const bad of [0, -1, 2.5, '3', NaN, Infinity, 1e9]) assert.equal(I.cleanNumber(bad), 0, String(bad));
  assert.equal(I.cleanSlot(0), 0);
  assert.equal(I.cleanSlot(11), 11);
  for (const bad of [12, -1, 1.5, '1', null]) assert.equal(I.cleanSlot(bad), -1, String(bad));
});

test('a prompt is too vague to name an orb by: none, a greeting, one stray word, a bare reply, a slash command', () => {
  for (const vague of [undefined, null, '', '   ', 'hi', 'Hi!', 'hello there', 'hey claude', 'Good morning.', 'ji', 'jkjk', 'yes',
    'ok go ahead', 'thanks', '2', '1234', 'fix it', 'do that again', 'hmm', 'lol', '/compact', '/clear now please', 'Continue where you left off.',
    '???', 'hi, ji']) {
    assert.equal(I.tooVague(vague), true, String(vague));
  }
});

test('a prompt with words of its own names the orb, as Sam\'s orbs were asked', () => {
  for (const named of ['wheres the head model', 'Add storm items', 'Fix the login bug', 'hi, fix the login bug',
    'Estimates: room quantities', 'Can you check the build?', 'Yes, add the storm items to the price book', 'Run the tests',
    'Hello, how are the storm items priced', 'test the hub', 'why is the build red', 'Hey, can you hear the hold bench now']) {
    assert.equal(I.tooVague(named), false, named);
  }
});

// The first things said to a new orb by voice, as a reviewer found them naming orbs.
test('small talk, mic checks and stretched greetings are too vague to name an orb by', () => {
  for (const vague of ['how are you', 'hey whats up', "what's up", 'hello how are you doing today', "how's it going", 'how is it going',
    'can you hear me', 'hello can you hear me', 'are you there', 'test', 'testing', 'testing testing', 'test test test', 'one two three',
    'mic check', 'hey there buddy', 'sure thing buddy', 'helo', 'hii', 'hiii', 'heyy', 'Hellooo!', 'yooo', 'Bonjour', 'hola', 'cześć',
    'dzień dobry', 'um so like', 'lmao', 'what can you do']) {
    assert.equal(I.tooVague(vague), true, vague);
  }
});

test('bare control words and bare replies are too vague to name an orb by', () => {
  for (const vague of ['more', 'm', 'stop', 'wait', 'cancel', 'never mind', 'nevermind', 'undo', 'hold on', 'one sec', 'help', 'status',
    'what', 'whats next', 'see above', 'what happened', 'nice work', 'lead agent', 'the lead agent', 'a file', 'option 2', 'asdf',
    'Totals', 'Estimates.', 'Raport', 'Deploy', 'resume', 'retry']) {
    assert.equal(I.tooVague(vague), true, vague);
  }
});
