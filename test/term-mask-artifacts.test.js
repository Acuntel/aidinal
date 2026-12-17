'use strict';
// The phone's Terminal tab keeps a whole claude.ai artifact link readable (lib/term-mask.js, PT decision 6): a link that
// lib/artifact-links.js isArtifactLink accepts, by its exact host and path shapes, is never masked, so a tap opens the
// real page; every other secret-looking run is still masked, a key right beside a link included. Keys are made up at run
// time, so this file holds none.
const test = require('node:test');
const assert = require('node:assert/strict');
const { maskSecrets, createMasker, DOT } = require('../lib/term-mask');
const { isArtifactLink } = require('../lib/artifact-links');

const SHORT = 'https://claude.ai/artifact/XWVaU5EF6df1Z3nTMJAReM';
const PUBLIC = 'https://claude.ai/public/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c';
const SITE = 'https://claude.site/artifacts/00000000-0000-4e8a-9b1c-2d3e4f5a6b7c';
const KEY = ['s', 'k-ant-', 'api03-', 'Q7'.repeat(24)].join('');
const MIXED = 'Zq7XAbc9Def12Ghi34Jkl56Mno78Pqr90Stu';
const ESC = '\u001b';
const dots = n => DOT.repeat(n);

test('a whole artifact link stays as it is, in plain words and among colours', () => {
  for (const link of [SHORT, PUBLIC, SITE]) {
    assert.ok(isArtifactLink(link));
    const line = `  Your page is ready: ${link}\r\n`;
    assert.equal(maskSecrets(line), line, link);
    const coloured = `${ESC}[38;2;120;180;255m${ESC}[4m${link}${ESC}[24m${ESC}[39m\r\n`;
    assert.equal(maskSecrets(coloured), coloured, `${link} in colour`);
  }
});

test('other secret-looking runs are still masked, beside a link and on its line', () => {
  assert.equal(maskSecrets(`${SHORT} ${KEY}`), `${SHORT} ${dots(KEY.length)}`);
  assert.equal(maskSecrets(`see ${PUBLIC} and ${MIXED}`), `see ${PUBLIC} and ${dots(MIXED.length)}`);
  const query = maskSecrets(`${SHORT}?k=${MIXED}`);
  assert.ok(query.startsWith(SHORT) && query.endsWith(dots(MIXED.length)), 'a key in a query after a link is masked');
});

test('only the exact shapes are spared: a longer id, another host or another path is masked as before', () => {
  for (const line of [`https://claude.ai/artifact/${MIXED}`, `https://claude.ai.example.com/artifact/${MIXED.slice(0, 22)}`,
    `https://example.com/artifact/${MIXED.slice(0, 22)}`, `https://claude.ai/chat/${MIXED}`, `https://claude.ai/artifact/XWVaU5EF6df1Z3nTMJAReMZq7XAbc9Def12Ghi34`]) {
    assert.notEqual(maskSecrets(line), line, line);
    assert.ok(maskSecrets(line).includes(DOT), line);
  }
});

test('a link a held end goes out alone on stays whole; a lone key start is still masked', () => {
  let next = 1;
  const timers = new Map(), out = [];
  const m = createMasker({ onOut: s => out.push(s), setTimeout: fn => { timers.set(next, fn); return next++; }, clearTimeout: id => timers.delete(id) });
  m.push(`  Open ${SHORT}`);
  [...timers.values()].forEach(fn => fn());
  assert.equal(out.join(''), `  Open ${SHORT}`);
  out.length = 0; timers.clear();
  m.push('the key is Zq7XAbc9Def12');
  [...timers.values()].forEach(fn => fn());
  assert.equal(out.join(''), `the key is ${dots(13)}`);
});
