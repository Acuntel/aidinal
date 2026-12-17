'use strict';
// Links on the phone's Plain (lib/phone-orbs.js, PT decision 6(a)): your own orbs' answers reach the phone with their
// web links, as the main orb's do (same caps), from the links the board keeps for each answer; a real claude.ai artifact
// link (its UUID reads as a key to looksSecret) survives the secret checks and path cutting in a link and in an answer's
// words, while a file on the computer, a secret in a link and a script never leave. Port 0, made-up orbs and phones.
const test = require('node:test');
const assert = require('node:assert/strict');
const { phoneCtx, startServer, pairPhone, ask, addOrb, sats } = require('./fixtures/phone/stand-ins');
const { mainHub } = require('./fixtures/phone/orb-routes');
const orbs = require('../lib/phone-orbs');

const KEY = ['s', 'k-ant-', 'api03-', 'Z9'.repeat(24)].join('');
const SHORT = 'https://claude.ai/artifact/XWVaU5EF6df1Z3nTMJAReM';
const PUBLIC = 'https://claude.ai/public/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c';
const userPath = (...parts) => ['C:', 'Users', 'pat', ...parts].join('\\');

function withOrb(t) {
  const ctx = phoneCtx(t);
  const made = addOrb(ctx, { model: 'fable', orbId: 'sampc1_estimates', status: { name: 'Estimates', model: { id: 'fable', name: 'Fable' }, workspace: 'restomo', state: 'idle', sats: sats(0, 0, 0, 0), at: 1 } });
  ctx.orbs.set(made.key, { ...made, term: {}, startedAt: 1 });
  return { ctx, key: made.key };
}

test('webLinks keeps real artifact links, written one way, and still keeps files, secrets and scripts out', () => {
  assert.deepEqual(orbs.webLinks([PUBLIC, SHORT, 'http://www.claude.ai/public/artifacts/00000000-0000-4E8A-9B1C-2D3E4F5A6B7C', userPath('x.html'),
    `https://example.com/?key=${KEY}`, `${PUBLIC}?k=${KEY}`, 'javascript:alert(1)', 'https://example.com/a']), [PUBLIC, SHORT, 'https://example.com/a']);
});

test('phoneFeed keeps an answer\'s links for your own orbs too, and an answer that names an artifact link is not hidden as private', () => {
  const items = orbs.phoneFeed([
    { id: 'e1', t: 5, k: 'end', dot: 'ok', text: `Your page is ready at ${PUBLIC}.`, meta: '1 min', links: [PUBLIC, userPath('x.html')] },
    { id: 'e2', t: 6, k: 'end', dot: 'ok', text: `The key is ${KEY}.`, meta: '' },
  ]);
  assert.equal(items[0].text, `Your page is ready at ${PUBLIC}.`);
  assert.deepEqual(items[0].links, [PUBLIC]);
  assert.equal(items[1].text, '', 'a secret is still left out');
  assert.equal(items[1].links, undefined);
});

test('your own orb\'s answers reach the phone with the web links the board kept for each, newest turns first to fit', async t => {
  const { ctx, key } = withOrb(t);
  ctx.feeds = { of: () => [
    { id: 'y1', t: 1, k: 'you', text: 'Make the estimate page' },
    { id: 'e2', t: 2, k: 'end', dot: 'ok', text: 'Made the page.', meta: '' },
    { id: 'y3', t: 3, k: 'you', text: 'And the summary' },
    { id: 'e4', t: 4, k: 'end', dot: 'ok', text: 'Made the summary.', meta: '' },
    { id: 'e9', t: 9, k: 'end', dot: 'ok', text: 'An answer the board has no links for.', meta: '' },
  ] };
  ctx.board = { read: () => ({ orbs: { [key]: { name: 'Estimates', answers: [
    { at: 2, links: [PUBLIC, 'https://example.com/estimate', userPath('page.html')] },
    { at: 4, links: [SHORT, `https://example.com/?key=${KEY}`] },
    { at: 7, links: ['https://example.com/no-such-turn'] },
    'junk',
  ] } } }) };
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const r = await ask(port, { path: '/api/phone/orb/sampc1_estimates/feed', cookie });
  assert.equal(r.status, 200, r.text);
  const links = Object.fromEntries(r.json.items.filter(i => i.k === 'end').map(i => [i.id, i.links || []]));
  assert.deepEqual(links, { e2: [PUBLIC, 'https://example.com/estimate'], e4: [SHORT], e9: [] });
  assert.ok(!r.text.includes('pat') && !r.text.includes(KEY.slice(10)) && !r.text.includes('no-such-turn'), r.text);
});

test('the board read failing, or no board at all, leaves the feed as it was', async t => {
  const { ctx } = withOrb(t);
  ctx.feeds = { of: () => [{ id: 'e2', t: 2, k: 'end', dot: 'ok', text: 'Made the page.', meta: '' }] };
  ctx.board = { read: () => { throw new Error('busy'); } };
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const r = await ask(port, { path: '/api/phone/orb/sampc1_estimates/feed', cookie });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.items, [{ id: 'e2', t: 2, k: 'end', dot: 'ok', text: 'Made the page.', meta: '' }]);
  ctx.board = null;
  assert.equal((await ask(port, { path: '/api/phone/orb/sampc1_estimates/feed', cookie })).status, 200);
});

test('the main orb\'s answer that holds a real artifact link shows whole, with the link as a button', async t => {
  const { ctx } = withOrb(t);
  const answer = `I published the page.\n\nOpen ${PUBLIC} to review it.`;
  ctx.hub = mainHub({ feed: () => ({ v: 1, items: [{ id: 'e1', t: 2, k: 'end', dot: 'ok', text: answer, meta: '', links: [PUBLIC] }],
    earlier: [{ who: 'main', text: `Earlier page: ${SHORT}`, links: [SHORT] }] }) });
  const { port } = await startServer(t, ctx);
  const { cookie } = await pairPhone(ctx, port);
  const r = await ask(port, { path: '/api/phone/orb/main/feed', cookie });
  assert.equal(r.json.items[0].text, answer);
  assert.deepEqual(r.json.items[0].links, [PUBLIC]);
  assert.deepEqual(r.json.earlier, [{ who: 'main', text: `Earlier page: ${SHORT}`, links: [SHORT] }]);
});
