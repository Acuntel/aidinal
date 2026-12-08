'use strict';
// lib/copy.js: the copy rules applied at display time to words a model wrote.
// No em dashes, no exclamation marks, no emoji, and code spans are left exactly as they are.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FILE = path.join(__dirname, '..', 'lib', 'copy.js');
const { plain, isFullSentence } = require(FILE);

const EM = '\u{2014}';
// The lookahead names the marks too, so a run is judged whole and never by backtracking to its first mark.
const BROKEN_RULES = /[\u{2014}\u{FE0F}\p{Emoji_Presentation}]|[\p{L}\p{N}]!+(?![=\p{L}\p{N}!])/u;

test('em dashes become commas', () => {
  assert.equal(plain(`The orb ${EM} the water one ${EM} is done.`), 'The orb, the water one, is done.');
  assert.equal(plain(`Tests pass${EM}ship it.`), 'Tests pass, ship it.');
  assert.equal(plain(`Two dashes ${EM}${EM} still one comma.`), 'Two dashes, still one comma.');
  assert.equal(plain(`Spaced ${EM} ${EM} pair.`), 'Spaced, pair.');
});

test('an em dash next to other punctuation or a line edge leaves no stray comma', () => {
  assert.equal(plain(`${EM} First item`), 'First item');
  assert.equal(plain(`  ${EM} Indented item`), '  Indented item');
  assert.equal(plain(`It waits ${EM}`), 'It waits');
  assert.equal(plain(`It waits ${EM}.`), 'It waits.');
  assert.equal(plain(`One, ${EM} two.`), 'One, two.');
  assert.equal(plain(`(${EM} aside)`), '(aside)');
  assert.equal(plain(`Line one ${EM}\nLine two.`), 'Line one\nLine two.');
  assert.equal(plain(`Line one.\n${EM} Line two.`), 'Line one.\nLine two.');
});

test('other long dashes count as em dashes', () => {
  assert.equal(plain('Now \u{2015} later.'), 'Now, later.');
  assert.equal(plain('Now \u{2E3A} later.'), 'Now, later.');
});

test('sentence-ending exclamation marks become periods', () => {
  assert.equal(plain('Done!'), 'Done.');
  assert.equal(plain('Done! Next step.'), 'Done. Next step.');
  assert.equal(plain('All green!!!'), 'All green.');
  assert.equal(plain('Shipped!\nNow the docs.'), 'Shipped.\nNow the docs.');
  assert.equal(plain('It works (finally!)'), 'It works (finally.)');
  assert.equal(plain('He said "yes!" and left.'), 'He said "yes." and left.');
  assert.equal(plain('**Done!**'), '**Done.**');
  assert.equal(plain('Fixed it\u{FF01}'), 'Fixed it.');
  assert.equal(plain('Fixed it\u{203C}'), 'Fixed it.');
});

test('mixed and doubled marks keep one honest mark', () => {
  assert.equal(plain('Really?!'), 'Really?');
  assert.equal(plain('Really!?'), 'Really?');
  assert.equal(plain('Wait...!'), 'Wait...');
  assert.equal(plain('Done!.'), 'Done.');
  assert.equal(plain('Yes!, I mean it.'), 'Yes, I mean it.');
});

test('exclamation marks that are not punctuation stay', () => {
  assert.equal(plain('Use x != y here.'), 'Use x != y here.');
  assert.equal(plain('Check a!==b first.'), 'Check a!==b first.');
  assert.equal(plain('Keep !important in the CSS.'), 'Keep !important in the CSS.');
  assert.equal(plain('The script starts with #!/bin/sh as usual.'), 'The script starts with #!/bin/sh as usual.');
  assert.equal(plain('Run it with !! in bash.'), 'Run it with !! in bash.');
});

test('emoji are removed and the spaces around them closed up', () => {
  assert.equal(plain('Done \u{1F389}'), 'Done');
  assert.equal(plain('\u{1F389} Done.'), 'Done.');
  assert.equal(plain('Fix \u{2705} now.'), 'Fix now.');
  assert.equal(plain('Tests pass \u{1F680}.'), 'Tests pass.');
  assert.equal(plain('Two\u{1F525}\u{1F525}words.'), 'Two words.');
  assert.equal(plain('  \u{1F4CC} Pinned note.'), '  Pinned note.');
});

test('emoji sequences go as a whole: variation selector, skin tone, joiner, flag and keycap', () => {
  assert.equal(plain('I \u{2764}\u{FE0F} it.'), 'I it.');
  assert.equal(plain('Team \u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467} is here.'), 'Team is here.');
  assert.equal(plain('Thumbs \u{1F44D}\u{1F3FD} up.'), 'Thumbs up.');
  assert.equal(plain('Made in \u{1F1FA}\u{1F1F8} today.'), 'Made in today.');
  assert.equal(plain('Step 1\u{FE0F}\u{20E3} first.'), 'Step first.');
  assert.equal(plain('Rainbow \u{1F3F3}\u{FE0F}\u{200D}\u{1F308} flag.'), 'Rainbow flag.');
  assert.equal(plain('Stray\u{FE0F} selector.'), 'Stray selector.');
});

test('text symbols that are not emoji stay', () => {
  for (const s of ['\u{2605} Pinned.', '\u{2606} Not pinned.', 'Close \u{2715}.', '\u{A9} 2026 Aidinal.', 'Aidinal\u{2122} runs.', 'A \u{2192} B.', 'Step #1 of 3.']) {
    assert.equal(plain(s), s);
  }
});

test('inline code spans are untouched', () => {
  const span = '`echo hi \u{2014} there!`';
  assert.equal(plain(`Run ${span} now!`), `Run ${span} now.`);
  assert.equal(plain('Run `npm test`!'), 'Run `npm test`.');
  assert.equal(plain('Two ``code ` with \u{2014} tick!`` spans!'), 'Two ``code ` with \u{2014} tick!`` spans.');
  assert.equal(plain('Keep `\u{1F389}` in code \u{1F389}.'), 'Keep `\u{1F389}` in code.');
});

test('fenced code blocks are untouched', () => {
  const block = '```js\nconst a = b \u{2014} c; // done!\n```';
  assert.equal(plain(`Here it is!\n${block}\nThat is all!`), `Here it is.\n${block}\nThat is all.`);
  const tilde = '~~~\nx \u{2014} y!\n~~~';
  assert.equal(plain(`${tilde}\nAfter!`), `${tilde}\nAfter.`);
});

test('an unclosed fence runs to the end and an unmatched backtick is plain text', () => {
  const open = '```\nstill code \u{2014} here!';
  assert.equal(plain(`Look!\n${open}`), `Look.\n${open}`);
  assert.equal(plain('A lone ` tick \u{2014} here!'), 'A lone ` tick, here.');
});

test('private-use characters in the input do not confuse the code masking', () => {
  const odd = 'Odd \u{E000} 1\u{E001} text `code!` done!';
  const out = plain(odd);
  assert.ok(out.includes('`code!`'));
  assert.ok(out.endsWith('done.'));
});

test('plain takes anything and always returns a string', () => {
  assert.equal(plain(null), '');
  assert.equal(plain(undefined), '');
  assert.equal(plain(''), '');
  assert.equal(plain(42), '42');
  assert.equal(plain('Already plain words.'), 'Already plain words.');
});

test('plain is idempotent and its output never breaks the copy rule outside code', () => {
  const pool = ['Done', 'it', 'works', EM, `${EM}${EM}`, '!', '!!', '?!', '\u{1F389}', '\u{2764}\u{FE0F}', '\u{1F44D}\u{1F3FD}',
    '\u{1F1FA}\u{1F1F8}', 'x', 'y.', ',', '(', ')', '"', 'Next', 'step', '\n', '  ', 'ok!', 'great!!', 'a!=b', '\u{FE0F}'];
  let seed = 7;
  const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed; };
  for (let run = 0; run < 400; run += 1) {
    const words = [];
    const count = 1 + (next() % 12);
    for (let i = 0; i < count; i += 1) words.push(pool[next() % pool.length]);
    const text = words.join(next() % 2 ? ' ' : '');
    const once = plain(text);
    assert.equal(plain(once), once, `not idempotent for ${JSON.stringify(text)}`);
    assert.doesNotMatch(once, BROKEN_RULES, `rule broken for ${JSON.stringify(text)}`);
  }
});

test('isFullSentence needs a capital start and an end mark', () => {
  assert.equal(isFullSentence('Done.'), true);
  assert.equal(isFullSentence('Is it done?'), true);
  assert.equal(isFullSentence('Three agents are running, two are done.'), true);
  assert.equal(isFullSentence('done.'), false);
  assert.equal(isFullSentence('Done'), false);
  assert.equal(isFullSentence('3 agents are running.'), false);
});

test('isFullSentence reads past quotes, brackets and emphasis at either end', () => {
  assert.equal(isFullSentence('"Fable" is done.'), true);
  assert.equal(isFullSentence('He said "Done."'), true);
  assert.equal(isFullSentence('(See the list.)'), true);
  assert.equal(isFullSentence('**Done.**'), true);
  assert.equal(isFullSentence('  Done.  '), true);
  assert.equal(isFullSentence('\u{C9}cole is open.'), true);
  assert.equal(isFullSentence('Run `npm test`.'), true);
  assert.equal(isFullSentence('Run `npm test`'), false);
});

test('isFullSentence refuses exclamation marks, trailing ellipses and empty input', () => {
  assert.equal(isFullSentence('Done!'), false);
  assert.equal(isFullSentence('Working on it...'), false);
  assert.equal(isFullSentence('Working on it\u{2026}'), false);
  assert.equal(isFullSentence(''), false);
  assert.equal(isFullSentence('   '), false);
  assert.equal(isFullSentence(null), false);
  assert.equal(isFullSentence(12), false);
});

test('copy.js is page-safe: marked, no require, no lookbehind, and it loads as a plain script', () => {
  const src = fs.readFileSync(FILE, 'utf8');
  assert.equal(src.split(/\r?\n/)[0], '// page-safe');
  assert.doesNotMatch(src, /\brequire\s*\(/);
  assert.doesNotMatch(src, /\(\?<[=!]/, 'lookbehind breaks older Safari on the phone');
  const page = {};
  vm.runInNewContext(src, page, { filename: 'copy.js' });
  assert.equal(typeof page.AidinalCopy.plain, 'function');
  assert.equal(page.AidinalCopy.plain(`Hi ${EM} there!`), 'Hi, there.');
  assert.equal(page.AidinalCopy.isFullSentence('Done.'), true);
});

test('a page that also has a module object still gets window.AidinalCopy', () => {
  const src = fs.readFileSync(FILE, 'utf8');
  const page = { module: { exports: {} } };
  page.window = page;
  vm.runInNewContext(src, page, { filename: 'copy.js' });
  assert.equal(typeof page.AidinalCopy.plain, 'function');
  assert.equal(typeof page.module.exports.plain, 'function');
});
