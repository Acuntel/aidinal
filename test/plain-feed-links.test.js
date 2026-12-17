'use strict';
// An answer's links in the Plain feed (web/plain-feed.js, PT decision 6a): an end item draws its web links as buttons
// whenever it has them, as the main orb's whole answers always did, so your own orbs' answers show theirs on the phone
// (lib/phone-orbs.js gives them). On the computer only the main orb's items carry links, so its orbs' Plain is as before.
const test = require('node:test');
const assert = require('node:assert/strict');
const FEED = require('../web/plain-feed.js');
const feedLib = require('../lib/plain-feed.js');

const PUBLIC = 'https://claude.ai/public/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c';
const end = more => ({ id: 'e1', t: 2, k: 'end', dot: 'ok', text: 'Published the page.', meta: '1 min', ...more });
const linksIn = html => [...html.matchAll(/data-link="([^"]*)"/g)].map(m => m[1]);

test('an own orb\'s answer draws its links as buttons, not only a whole answer', () => {
  assert.deepEqual(linksIn(FEED.render({ items: [end({ links: [PUBLIC, 'https://example.com/a'] })], mine: true })), [PUBLIC, 'https://example.com/a']);
  assert.deepEqual(linksIn(FEED.render({ items: [end({ links: [PUBLIC] })], mine: true, whole: true })), [PUBLIC], 'the main orb\'s, as before');
  assert.deepEqual(linksIn(FEED.render({ items: [end({})], mine: true })), [], 'no links, no buttons');
});

test('a sub orb\'s feed on the computer carries no links, so its Plain draws none', () => {
  const stop = { t: 10, e: 'stop' };
  let f = feedLib.empty();
  f = feedLib.fold(f, { t: 5, e: 'prompt', task: 'Make a page' }, null);
  f = feedLib.fold(f, stop, null);
  f = feedLib.fold(f, feedLib.sumLine(stop, `Published it at ${PUBLIC}.`, 10), null);
  const items = feedLib.wire(f);
  assert.ok(items.some(i => i.k === 'end') && items.every(i => i.links === undefined), JSON.stringify(items));
  assert.deepEqual(linksIn(FEED.render({ items, mine: true })), []);
});

test('an artifact link\'s button names the page by where it opens, never by its id', () => {
  assert.equal(FEED.linkLabel(PUBLIC), 'claude.ai page');
  assert.equal(FEED.linkLabel('https://claude.ai/artifact/XWVaU5EF6df1Z3nTMJAReM'), 'claude.ai page');
  assert.equal(FEED.linkLabel('https://claude.site/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c'), 'claude.site page');
  assert.equal(FEED.linkLabel('https://claude.ai/chat/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c'), '00000000-0000-4e8a-9b1c-2d3e4f5a6b7c', 'other claude.ai pages as before');
  assert.equal(FEED.linkLabel('https://claude.ai.example.com/artifact/XWVaU5EF6df1Z3nTMJAReM'), 'XWVaU5EF6df1Z3nTMJAReM', 'another host is not a claude.ai page');
  assert.match(FEED.render({ items: [end({ links: [PUBLIC] })], mine: true }), />Open claude\.ai page<svg/);
});
