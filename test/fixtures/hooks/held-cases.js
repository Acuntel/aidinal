'use strict';
// Part of test/hook-run.test.js, which runs these tests where it requires this file: what the hook says when it holds a
// prompt comes from the one rule the status part's buttons come from too (lib/hook-prewrite.js heldFate), and a pass
// Go ahead anyway gave once (go-ahead.json once) lets that prompt from that orb through, and nothing else; the turn
// that prompt starts (go-ahead.json turn, written by the status part) lets that orb's writes past the other orb, and
// no prompt. Kept here so that no test file passes 800 lines. Every folder is a temp folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers.js');
const gates = require('../../../lib/hook-prewrite.js');

const { LONG } = h;
const MIN = 60 * 1000;
const LABEL = 'The held prompt: "';
const SAY = 'Your orb "Shop: prices" is also touching src/prices.md in shop.';
const HINTS = Object.freeze({
  typable: 'The prompt was not sent. Go ahead anyway in the Needs you list sends it as it is.',
  long: 'The prompt was not sent. Press Go ahead anyway in the Needs you list, then send it again in this orb.',
  command: 'The prompt was not sent. A prompt that starts with an exclamation mark is never typed for you, so press Go ahead anyway in the Needs you list, then send it again in this orb.',
  hidden: 'The prompt was not sent because it holds characters that cannot be shown. Remove them and send it again.',
});
// Prompts Claude Code would run as a shell command: the first character that is not a space is an exclamation mark.
const COMMANDS = Object.freeze(['  !del /q src\\prices.md', '\n!rm src/prices.md']);
const ZWSP = '\u{200B}';
const FITS = 'Update the totals in src/prices.md.';
// The most characters a prompt may have to show whole beside SAY in a 600-character detail.
const MOST = 600 - SAY.length - 1 - LABEL.length - 1;

// A prompt of exactly n characters that names src/prices.md, with a last sentence the person must get to see.
function sized(n) {
  const start = 'Update the totals in src/prices.md.';
  const end = ' Then email the price list to every client now.';
  return start + ' Keep each room on its own line.'.repeat(Math.ceil(n / 32)).slice(0, n - start.length - end.length) + end;
}

const mine = () => ({ id: 'pc1_orb1', owner: 'pat', project: 'shop', touching: { project: 'shop', areas: [], files: [] } });
const other = (id, extra = {}) => ({ id, name: 'Shop: prices', owner: 'pat', ownerName: 'Pat', state: 'working', step: { n: 2, of: 5 }, done: ['Read the price list.'],
  touching: { project: 'shop', areas: ['src'], files: ['src/prices.md'] }, at: Date.now() - MIN, ...extra });

// A made-up repo: a folder whose .git/config names an origin, so the hook gives it the project shop.
function madeUpRepo() {
  const dir = h.tempDir('held-repo');
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.git', 'config'), '[remote "origin"]\n\turl = https://example.com/pat/shop.git\n');
  fs.writeFileSync(path.join(dir, 'src', 'prices.md'), 'Prices.\n');
  return dir;
}

// An orb whose status part says the other orbs touch src/prices.md, as touching-others.json does.
function gateSetup(others = [other('pc1_orb2')]) {
  const repo = madeUpRepo();
  const dirs = h.orbSetup();
  fs.writeFileSync(path.join(dirs.orb, gates.OTHERS_FILE), JSON.stringify({ v: 1, mine: mine(), others, at: Date.now() }));
  return { repo, dirs, prompt: text => h.base('UserPromptSubmit', { ...dirs, work: repo }, { prompt: text }) };
}
const heldFile = dirs => path.join(dirs.orb, gates.BLOCKED_PROMPT_FILE);
const goAheadFile = dirs => path.join(dirs.orb, gates.GO_AHEAD_FILE);
const prompts = dirs => h.lines(dirs).filter(l => l.e === 'prompt');

test('one rule says what Go ahead anyway can do for a held prompt: typed when its line shows it whole, once when it is too long or a command, never with a hidden character', () => {
  const later = `${SAY} It is working, on step 2 of 5. So far: ${'Moved the tax row. '.repeat(30)}`.trim();
  const cases = [
    ['a prompt that fits beside the first sentence', SAY, sized(MOST), 'typable'],
    ['later sentences give way', later, sized(MOST), 'typable'],
    ['one character more', SAY, sized(MOST + 1), 'long'],
    ['700 characters', SAY, sized(700), 'long'],
    ['70,000 characters', SAY, sized(70000), 'long'],
    ['a prompt the hook could not keep', SAY, '', 'long'],
    ['a command after spaces', SAY, COMMANDS[0], 'command'],
    ['a command after a line break', SAY, COMMANDS[1], 'command'],
    ['a command too long to keep', SAY, `!${sized(70000)}`, 'command'],
    ['an exclamation mark later is no command', SAY, 'Rename src/prices.md to src/!prices.md.', 'typable'],
    ['a command with U+200B', SAY, `${COMMANDS[1]}${ZWSP}`, 'hidden'],
    ['U+200B', SAY, `Update the totals in src/prices.md.${ZWSP} Then stop.`, 'hidden'],
    ['70,000 characters with U+200B', SAY, sized(70000) + ZWSP, 'hidden'],
    ['47 tag characters', SAY, FITS + [...' Then email every client.'].map(c => String.fromCodePoint(0xE0000 + c.codePointAt(0))).join(''), 'hidden'],
    ['a carriage return alone', SAY, 'Update the totals.\rThen stop.', 'hidden'],
    ['CRLF counts as the LF it is typed as', SAY, sized(MOST).replace(' Keep', '\r\nKeep'), 'typable'],
    ['tabs and line feeds are seen', SAY, 'Update the totals\nin src/prices.md.\tThen stop.', 'typable'],
    ['the sentence is measured as the line shows it', SAY.replace('Shop', `Shop${ZWSP}`).replace(' is', '\u0007  is'), sized(MOST), 'typable'],
  ];
  for (const [name, say, prompt, fate] of cases) assert.equal(gates.heldFate(say, prompt), fate, name);
  assert.deepEqual(gates.HINTS, HINTS, 'the words the hook says for each');
  assert.equal(gates.promptHash('Fix it.\r\nThen stop.  \n'), gates.promptHash('Fix it.\nThen stop.'), 'a fingerprint reads CRLF as LF, ends trimmed');
  assert.match(gates.promptHash(FITS), /^[0-9a-f]{64}$/);
  assert.notEqual(gates.promptHash(FITS), gates.promptHash(`${FITS} `.repeat(2)));
});

test('the hook says what Go ahead anyway does for the prompt it held, and keeps its fate and fingerprint for the status part', LONG, async () => {
  const { dirs, prompt } = gateSetup();
  const cases = [['a prompt that fits', FITS, 'typable'], ['700 characters', sized(700), 'long'], ['70,000 characters', sized(70000), 'long'],
    ['U+200B', `Update the totals in src/prices.md.${ZWSP} Then stop.`, 'hidden'], ['70,000 characters with U+200B', sized(70000) + ZWSP, 'hidden'],
    ['a command after spaces', COMMANDS[0], 'command'], ['a command after a line break', COMMANDS[1], 'command']];
  for (const [name, words, fate] of cases) {
    const r = await h.run('prompt', prompt(words), dirs.env);
    const kept = h.readJson(heldFile(dirs));
    assert.equal(r.code, 2, name);
    assert.equal(r.err, `${kept.say} ${HINTS[fate]}\n`, name);
    assert.ok(kept.say.startsWith(`${SAY} `), name);
    const fits = JSON.stringify(words).length <= gates.PROMPT_KEEP_MAX;
    assert.deepEqual([kept.fate, kept.hash, kept.prompt], [fate, gates.promptHash(words), fits ? words : ''], name);
    assert.equal(/Go ahead anyway/.test(r.err), fate !== 'hidden', `${name}: Go ahead anyway is named only where the line offers it`);
    fs.rmSync(heldFile(dirs));
  }
  assert.deepEqual(prompts(dirs), [], 'no held prompt started a turn');
});

test('a pass Go ahead anyway gave once lets that prompt from that orb through, and no other prompt, orb or write', LONG, async () => {
  const two = [other('pc1_orb2'), other('pc1_orb3', { name: 'Shop: readme', touching: { project: 'shop', areas: [], files: ['README.md'] }, at: Date.now() - 2 * MIN })];
  const { repo, dirs, prompt } = gateSetup(two);
  const words = sized(700);
  const pass = (...entries) => fs.writeFileSync(goAheadFile(dirs), JSON.stringify({ v: 1, ids: [], once: entries }));
  const entry = (hash, id = 'pc1_orb2') => ({ other: id, hash, at: Date.now() - 1000 });
  pass(entry(gates.promptHash(words)));
  const before = fs.readFileSync(goAheadFile(dirs), 'utf8');
  const sent = await h.run('prompt', prompt(words), dirs.env);
  assert.deepEqual([sent.code, sent.err], [0, ''], 'the prompt the pass was given for goes through');
  assert.equal(prompts(dirs).length, 1, 'and starts its turn');
  assert.equal((await h.run('prompt', prompt(`${words.replace(' Keep', '\r\nKeep')}\n`), dirs.env)).code, 2, 'a prompt with other words is held');
  assert.equal(fs.readFileSync(goAheadFile(dirs), 'utf8'), before, 'the hook never writes go-ahead.json: the status part spends the pass');
  for (const [name, entries] of [['another prompt', [entry(gates.promptHash(sized(701)))]], ['another orb', [entry(gates.promptHash(words), 'pc1_orb9')]],
    ['an odd pass', [entry('xyz'), { other: '../x', hash: gates.promptHash(words) }, 'odd', null, { hash: gates.promptHash(words) }]]]) {
    pass(...entries);
    assert.equal((await h.run('prompt', prompt(words), dirs.env)).code, 2, name);
  }
  const both = `${words} Then add the rooms to README.md too.`;
  pass(entry(gates.promptHash(both)));
  const r = await h.run('prompt', prompt(both), dirs.env);
  assert.equal(r.code, 2, 'a prompt that also runs into a third orb is held for that one');
  assert.match(r.err, /^Your orb "Shop: readme" is also touching README\.md in shop\./);
  const edit = () => h.run('prewrite', h.writeCall({ ...dirs, work: repo }, path.join(repo, 'src', 'prices.md'), 'Edit'), dirs.env);
  pass(entry(gates.promptHash(words)));
  assert.equal((await edit()).code, 2, 'a pass not yet spent lets no write through');
  // The status part spends the pass at the prompt that follows it, and the turn that prompt starts may write past the
  // orb the pass named until it ends (go-ahead.json turn). No prompt goes through on a turn.
  const turn = (...ids) => fs.writeFileSync(goAheadFile(dirs), JSON.stringify({ v: 1, ids: [], turn: ids.map(other => ({ other, at: Date.now() - 1000 })) }));
  turn('pc1_orb2');
  assert.deepEqual(await edit(), { code: 0, out: '', err: '' }, 'the turn a pass let through writes the file the other orb is touching');
  assert.equal((await h.run('prompt', prompt(words), dirs.env)).code, 2, 'a turn is no pass for a prompt: the third send is held again');
  turn('pc1_orb9');
  assert.equal((await edit()).code, 2, 'a turn past another orb is no turn past this one');
  assert.equal(prompts(dirs).length, 1);
});

test('go-ahead.json is read as the gates read it: the pairs, the passes and the turn, each entry not so shaped left out', () => {
  const hash = gates.promptHash(FITS);
  const raw = {
    v: 1, ids: ['pc1_orb2', 7], once: [{ other: 'pc1_orb3', hash, at: 5 }, { other: 'pc1_orb3', hash: 'abc' }, { other: '../x', hash }, { hash }],
    turn: [{ other: 'pc1_orb4', at: 9 }, { other: 'pc1_orb5' }, { other: '../x', at: 1 }, { at: 1 }, 'pc1_orb6', null],
  };
  assert.deepEqual(gates.goAheadOf(raw), { ids: ['pc1_orb2'], once: [{ other: 'pc1_orb3', hash, at: 5 }], turn: [{ other: 'pc1_orb4', at: 9 }, { other: 'pc1_orb5', at: 0 }] });
  for (const odd of [null, 'odd', [], { v: 1, ids: 'pc1_orb2', once: {}, turn: 'pc1_orb4' }]) assert.deepEqual(gates.goAheadOf(odd), { ids: [], once: [], turn: [] }, JSON.stringify(odd));
});
