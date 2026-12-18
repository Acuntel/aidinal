'use strict';
// The phone's home while memory is low on the computer (CTX decision 12): lib/phone-state.js reads the line from
// ctx.memory (memoryOf) and the state carries it only while new work is held; web/phone-main.js draws it at the top of
// the main orb's card, its sizes and count in Consolas, as a status line. A paired device never loosens a gate, so the
// phone has no Let them run now.
const test = require('node:test');
const assert = require('node:assert/strict');
const { phoneState, memoryOf } = require('../lib/phone-state');
const mainPage = require('../web/phone-main.js');
const mw = require('../lib/memory-watch');

const GB = 1024;
const LOW = Object.freeze({ freeMb: 3.1 * GB, totalMb: 31.7 * GB, keepFreeMb: 4 * GB, holding: true, waiting: 3, letRunUntil: 0 });
const SAY = 'Memory is low, so new builds and test runs go one at a time. 3.1 GB free of 31.7 GB, keeping 4 GB free.';
const VERY_LOW = Object.freeze({ ...LOW, freeMb: 1.6 * GB });
const SAY_VERY_LOW = 'Memory is very low, so new agents, builds and orbs wait. 1.6 GB free of 31.7 GB, keeping 2 GB free for them.';

test('memoryOf reads the line from ctx.memory while new work is held, without the button, and nothing otherwise', () => {
  assert.deepEqual(memoryOf({ memory: { now: () => LOW } }), { say: SAY, waiting: '3 waiting.' });
  assert.equal(memoryOf({ memory: { now: () => ({ ...LOW, holding: false }) } }), null);
  assert.equal(memoryOf({}), null);
  assert.equal(memoryOf(null), null);
  assert.equal(memoryOf({ memory: { now: () => { throw new Error('no reading'); } } }), null);
});

test('the phone state carries the memory line only while there is one, plain and short', () => {
  const base = { now: 5, person: { id: 'sam', name: 'Sam' } };
  assert.equal(Object.prototype.hasOwnProperty.call(phoneState(base), 'memory'), false, 'no key at all with memory to spare');
  assert.deepEqual(phoneState({ ...base, memory: { say: SAY, waiting: '3 waiting.' } }).memory, { say: SAY, waiting: '3 waiting.' });
  assert.equal(phoneState({ ...base, memory: { say: '', waiting: '1 waiting.' } }).memory, undefined);
  assert.equal(phoneState({ ...base, memory: { say: 'x'.repeat(500), waiting: 7 } }).memory.say.length <= 240, true);
  assert.equal(phoneState({ ...base, memory: { say: SAY, waiting: 7 } }).memory.waiting, '');
});

const running = memory => ({ v: 1, main: { running: true }, chat: [], queued: 0, ...(memory ? { memory } : {}) });

test('the home\'s main card opens with the memory line: a status, its sizes and count in Consolas, and no button', () => {
  const html = mainPage.mainHtml(running({ say: SAY, waiting: '3 waiting.' }), {});
  const line = /<p class="main-mem"[^>]*role="status"[^>]*>([\s\S]*?)<\/p>/.exec(html);
  assert.ok(line, 'no memory line');
  assert.ok(html.indexOf('main-mem') < html.indexOf('main-open'), 'it comes first in the card');
  const text = line[1].replace(/<[^>]+>/g, '');
  assert.equal(text, `${SAY} 3 waiting.`);
  assert.deepEqual([...line[1].matchAll(/<span class="num"[^>]*>([^<]*)<\/span>/g)].map(m => m[1]), ['3.1 GB', '31.7 GB', '4 GB', '3']);
  assert.doesNotMatch(line[1], /<button|Let them run now/);
});

test('the memory line shows with the main orb off too, and not at all with memory to spare; its words are escaped', () => {
  const off = mainPage.mainHtml({ v: 1, main: { running: false, say: 'The main orb is not running.' }, chat: [], memory: { say: SAY, waiting: '' } }, {});
  assert.match(off, /class="main-mem"/);
  assert.doesNotMatch(mainPage.mainHtml(running(null), {}), /main-mem/);
  const odd = mainPage.mainHtml(running({ say: 'Memory is <b>low</b> & tight.', waiting: '' }), {});
  assert.match(odd, /Memory is &lt;b&gt;low&lt;\/b&gt; &amp; tight\./);
});

test('the phone line is the computer\'s line, word for word', () => {
  const line = mw.homeLine(LOW);
  assert.deepEqual(memoryOf({ memory: { now: () => LOW } }), { say: line.say, waiting: line.waiting });
  assert.deepEqual(memoryOf({ memory: { now: () => VERY_LOW } }), { say: SAY_VERY_LOW, waiting: '3 waiting.' });
});

test('below half the keep line the phone says agents, builds and orbs wait, its sizes in Consolas', () => {
  const html = mainPage.mainHtml(running(memoryOf({ memory: { now: () => VERY_LOW } })), {});
  const line = /<p class="main-mem"[^>]*role="status"[^>]*>([\s\S]*?)<\/p>/.exec(html);
  assert.equal(line[1].replace(/<[^>]+>/g, ''), `${SAY_VERY_LOW} 3 waiting.`);
  assert.deepEqual([...line[1].matchAll(/<span class="num"[^>]*>([^<]*)<\/span>/g)].map(m => m[1]), ['1.6 GB', '31.7 GB', '2 GB', '3']);
});
