'use strict';
// lib/qr.js: the QR code the Connect your phone card shows for the phone page's address. The encoder is checked
// against the standard's own numbers (a Reed-Solomon example, the format and version bits) and by a small reader here,
// written apart from the encoder: it finds the format bits, unmasks the data in the zigzag order, checks every block's
// Reed-Solomon syndromes are zero and reads the bytes back. The addresses are made up.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const qr = require('../lib/qr');

const ROOT = path.join(__dirname, '..');
const ADDRESS = 'https://pat-pc.tail0000.ts.net:8443/phone';

// ---------- the reader: its own tables and arithmetic, not the encoder's ----------

// Data codewords and blocks per version (1 to 10) and level, from the standard's table: [total codewords, ecc per
// block, blocks].
const TOTAL = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const BLOCKS = {
  L: [null, [7, 1], [10, 1], [15, 1], [20, 1], [26, 1], [18, 2], [20, 2], [24, 2], [30, 2], [18, 4]],
  M: [null, [10, 1], [16, 1], [26, 1], [18, 2], [24, 2], [16, 4], [18, 4], [22, 4], [22, 5], [26, 5]],
};
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const LEVEL_OF_BITS = { 1: 'L', 0: 'M', 3: 'Q', 2: 'H' };
const MASKS = [
  (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function gfMul(a, b) {
  let r = 0;
  for (let i = 0; i < 8; i++) {
    if (b & (1 << i)) r ^= a << i;
  }
  for (let i = 15; i >= 8; i--) if (r & (1 << i)) r ^= 0x11d << (i - 8);
  return r;
}

function syndromesZero(block, ecc) {
  let alpha = 1;
  for (let i = 0; i < ecc; i++) {
    const s = block.reduce((acc, c) => gfMul(acc, alpha) ^ c, 0);
    if (s !== 0) return false;
    alpha = gfMul(alpha, 2);
  }
  return true;
}

function formatOf(m) {
  const n = m.length;
  const bits = [];
  for (let i = 0; i <= 5; i++) bits.push(m[i][8]);
  bits.push(m[7][8], m[8][8], m[8][7]);
  for (let i = 9; i <= 14; i++) bits.push(m[8][14 - i]);
  const value = bits.reduce((acc, b, i) => acc | ((b ? 1 : 0) << i), 0) ^ 0x5412;
  const second = [];
  for (let i = 0; i <= 7; i++) second.push(m[8][n - 1 - i]);
  for (let i = 8; i <= 14; i++) second.push(m[n - 15 + i][8]);
  const other = second.reduce((acc, b, i) => acc | ((b ? 1 : 0) << i), 0) ^ 0x5412;
  return { level: LEVEL_OF_BITS[value >>> 13], mask: (value >>> 10) & 7, same: value === other, value };
}

function reserved(version) {
  const n = 4 * version + 17;
  const r = Array.from({ length: n }, () => Array(n).fill(false));
  const box = (x0, y0, w, h) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (x >= 0 && y >= 0 && x < n && y < n) r[y][x] = true; };
  box(0, 0, 9, 9); box(n - 8, 0, 8, 9); box(0, n - 8, 9, 8);
  box(6, 0, 1, n); box(0, 6, n, 1);
  const a = ALIGN[version];
  a.forEach((cy, i) => a.forEach((cx, j) => {
    const corner = (i === 0 && j === 0) || (i === 0 && j === a.length - 1) || (i === a.length - 1 && j === 0);
    if (!corner) box(cx - 2, cy - 2, 5, 5);
  }));
  if (version >= 7) { box(n - 11, 0, 3, 6); box(0, n - 11, 6, 3); }
  return r;
}

function readBits(m, version, mask) {
  const n = m.length;
  const r = reserved(version);
  const bits = [];
  for (let right = n - 1; right >= 1; right -= 2) {
    const col = right === 6 ? 5 : right;
    if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = col - j;
        const up = ((col + 1) & 2) === 0;
        const y = up ? n - 1 - vert : vert;
        if (!r[y][x]) bits.push(m[y][x] !== MASKS[mask](x, y));
      }
    }
  }
  return bits;
}

/** Reads a symbol back: its level, mask, version, the blocks' syndromes and the text. */
function read(sym) {
  const m = sym.modules;
  const version = (m.length - 17) / 4;
  const f = formatOf(m);
  const bits = readBits(m, version, f.mask);
  const codewords = [];
  for (let i = 0; i + 8 <= bits.length && codewords.length < TOTAL[version]; i += 8) {
    codewords.push(bits.slice(i, i + 8).reduce((acc, b) => (acc << 1) | (b ? 1 : 0), 0));
  }
  const [ecc, count] = BLOCKS[f.level][version];
  const short = Math.floor(TOTAL[version] / count);
  const longOnes = TOTAL[version] % count;
  const dataLen = i => short - ecc + (i >= count - longOnes ? 1 : 0);
  const blocks = Array.from({ length: count }, () => []);
  let k = 0;
  const maxData = Math.max(...blocks.map((_, i) => dataLen(i)));
  for (let i = 0; i < maxData; i++) blocks.forEach((b, j) => { if (i < dataLen(j)) b.push(codewords[k++]); });
  for (let i = 0; i < ecc; i++) blocks.forEach(b => b.push(codewords[k++]));
  const ok = blocks.every(b => syndromesZero(b, ecc));
  const data = blocks.flatMap((b, i) => b.slice(0, dataLen(i)));
  const stream = data.flatMap(c => Array.from({ length: 8 }, (_, i) => (c >> (7 - i)) & 1));
  const take = (at, len) => stream.slice(at, at + len).reduce((acc, b) => (acc << 1) | b, 0);
  const mode = take(0, 4);
  const lenBits = version <= 9 ? 8 : 16;
  const len = take(4, lenBits);
  const bytes = Array.from({ length: len }, (_, i) => take(4 + lenBits + 8 * i, 8));
  return { level: f.level, mask: f.mask, formatsAgree: f.same, version, ok, mode, text: Buffer.from(bytes).toString('utf8') };
}

// ---------- the tests ----------

test('Reed-Solomon gives the standard example: HELLO WORLD at 1-M', () => {
  const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
  assert.deepEqual(qr.eccOf(data, 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
});

test('the format and version bits are the standard ones', () => {
  assert.equal(qr.formatBits('L', 0), 0b111011111000100);
  assert.equal(qr.formatBits('M', 0), 0b101010000010010);
  assert.equal(qr.versionBits(7), 0x07c94);
  assert.equal(qr.versionBits(10), 0x0a4d3);
});

test('an address reads back whole, with its format twice and every block checked', () => {
  const sym = qr.encode(ADDRESS);
  const got = read(sym);
  assert.deepEqual([got.text, got.ok, got.formatsAgree, got.mode, got.level], [ADDRESS, true, true, 4, 'M']);
  assert.equal(sym.size, sym.modules.length);
  assert.equal(sym.size, 4 * sym.version + 17);
  assert.equal(got.mask, sym.mask);
});

test('short, long, non-English and boundary texts read back at the version they need', () => {
  const cases = ['a', 'https://x.ts.net/phone', 'Ünïcode café naïve, Łódź and 東京', 'k'.repeat(84), 'k'.repeat(85), 'w'.repeat(154), 'q'.repeat(213)];
  for (const text of cases) {
    const sym = qr.encode(text);
    const got = read(sym);
    assert.deepEqual([got.text, got.ok, got.formatsAgree], [text, true, true], `${text.length} characters at version ${sym.version}`);
  }
  assert.equal(qr.encode('k'.repeat(84)).version, 5);
  assert.equal(qr.encode('k'.repeat(85)).version, 6);
  assert.ok(qr.encode('w'.repeat(154)).version >= 7, 'the version bits are drawn from version 7');
  assert.equal(qr.encode('q'.repeat(213)).version, 10);
});

test('level L packs more, and still reads back', () => {
  const sym = qr.encode('l'.repeat(100), { level: 'L' });
  assert.equal(sym.version, 5);
  assert.deepEqual([read(sym).text, read(sym).level, read(sym).ok], ['l'.repeat(100), 'L', true]);
});

test('the finder, timing and dark modules are where a camera looks for them', () => {
  const sym = qr.encode(ADDRESS);
  const m = sym.modules, n = sym.size;
  const finder = (x0, y0) => {
    for (let y = 0; y < 7; y++) {
      for (let x = 0; x < 7; x++) {
        const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
        assert.equal(m[y0 + y][x0 + x], ring !== 2, `finder at ${x0},${y0}`);
      }
    }
  };
  finder(0, 0); finder(n - 7, 0); finder(0, n - 7);
  for (let i = 8; i < n - 8; i++) { assert.equal(m[6][i], i % 2 === 0); assert.equal(m[i][6], i % 2 === 0); }
  assert.equal(m[n - 8][8], true, 'the dark module');
});

test('every mask is tried and the one with the lowest penalty is kept', () => {
  const sym = qr.encode(ADDRESS);
  const scores = qr.penalties(ADDRESS);
  assert.equal(scores.length, 8);
  assert.equal(scores[sym.mask], Math.min(...scores));
});

test('a text too long for version 10, or not text, is refused in a plain sentence', () => {
  assert.throws(() => qr.encode('z'.repeat(214)), /too long for a QR code/);
  assert.throws(() => qr.encode(''), /needs some text/);
  assert.throws(() => qr.encode(42), /needs some text/);
  assert.throws(() => qr.encode('a', { level: 'H' }), /level L or M/);
});

test('the symbol and its rows are frozen, so nothing can change a code once made', () => {
  const sym = qr.encode(ADDRESS);
  assert.ok(Object.isFrozen(sym) && Object.isFrozen(sym.modules) && Object.isFrozen(sym.modules[0]));
});

test('pathOf draws each row\'s dark runs inside the quiet zone, and covers exactly the dark modules', () => {
  const sym = qr.encode(ADDRESS);
  const d = qr.pathOf(sym, 4);
  assert.match(d, /^(?:M\d+ \d+h\d+v1h-\d+z)+$/);
  const covered = [...d.matchAll(/M(\d+) (\d+)h(\d+)/g)].reduce((n, r) => n + Number(r[3]), 0);
  const dark = sym.modules.reduce((n, row) => n + row.filter(Boolean).length, 0);
  assert.equal(covered, dark);
  const xs = [...d.matchAll(/M(\d+) (\d+)/g)].flatMap(r => [Number(r[1]), Number(r[2])]);
  assert.ok(Math.min(...xs) >= 4 && Math.max(...xs) < sym.size + 4);
  assert.equal(qr.pathOf(sym), qr.pathOf(sym, 4), 'the quiet zone is four modules unless told');
});

test('the file is page-safe: a page without require gets window.AidinalQr', () => {
  const code = fs.readFileSync(path.join(ROOT, 'lib', 'qr.js'), 'utf8');
  assert.match(code, /^\/\/ page-safe/);
  const sandbox = { window: {} };
  sandbox.window = sandbox;
  vm.runInNewContext(code, sandbox);
  assert.equal(typeof sandbox.AidinalQr.encode, 'function');
  assert.equal(sandbox.AidinalQr.encode('a').version, 1);
});
