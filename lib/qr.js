// page-safe
// A QR code for a short text, such as the phone page's address on the Connect your phone card: byte mode (UTF-8),
// error correction L or M, versions 1 to 10 (up to 213 bytes at M), every mask tried and the one with the lowest
// penalty kept. It follows the standard (ISO/IEC 18004) the way Project Nayuki's public QR generator lays it out,
// written small for this one use. encode() builds its grid in local arrays and gives back a frozen symbol; nothing
// outside it is changed. In a page this is window.AidinalQr; Node loads it with require.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalQr = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const MAX_VERSION = 10;
  // Per level: the format bits, and for versions 1 to 10 the error correction codewords per block and the blocks.
  const LEVELS = Object.freeze({
    L: Object.freeze({ bits: 1, ecc: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18], blocks: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4] }),
    M: Object.freeze({ bits: 0, ecc: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26], blocks: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5] }),
  });
  const GF_POLY = 0x11d;
  const FORMAT_POLY = 0x537;
  const FORMAT_MASK = 0x5412;
  const VERSION_POLY = 0x1f25;
  const BYTE_MODE = 0x4;
  const PADS = Object.freeze([0xec, 0x11]);
  const QUIET = 4;
  const PENALTY = Object.freeze({ run: 3, box: 3, finder: 40, balance: 10 });
  const FINDER_LIKE = Object.freeze([[true, false, true, true, true, false, true, false, false, false, false],
    [false, false, false, false, true, false, true, true, true, false, true]]);
  const MASKS = Object.freeze([
    (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, x => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ]);

  const bit = (value, i) => ((value >>> i) & 1) !== 0;

  // ---------- arithmetic: GF(256) and the BCH codes ----------

  function gfMul(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * GF_POLY);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }

  function divisorOf(degree) {
    let result = [...Array(degree - 1).fill(0), 1];
    let root = 1;
    for (let i = 0; i < degree; i++) {
      result = result.map((c, j) => gfMul(c, root) ^ (j + 1 < result.length ? result[j + 1] : 0));
      root = gfMul(root, 2);
    }
    return result;
  }

  /**
   * The Reed-Solomon error correction codewords for one block of data codewords.
   * @param {number[]} data bytes
   * @param {number} degree how many codewords to make
   * @returns {number[]}
   */
  function eccOf(data, degree) {
    const divisor = divisorOf(degree);
    return data.reduce((rem, b) => {
      const factor = b ^ rem[0];
      const shifted = [...rem.slice(1), 0];
      return shifted.map((r, i) => r ^ gfMul(divisor[i], factor));
    }, Array(degree).fill(0));
  }

  /**
   * The 15 format bits for a level and a mask, masked as the standard says.
   * @param {'L'|'M'} level
   * @param {number} mask 0 to 7
   * @returns {number}
   */
  function formatBits(level, mask) {
    const data = (LEVELS[level].bits << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * FORMAT_POLY);
    return ((data << 10) | rem) ^ FORMAT_MASK;
  }

  /**
   * The 18 version bits drawn from version 7 on.
   * @param {number} version
   * @returns {number}
   */
  function versionBits(version) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * VERSION_POLY);
    return (version << 12) | rem;
  }

  // ---------- sizes ----------

  const sizeOf = version => version * 4 + 17;

  function rawModules(version) {
    let result = (16 * version + 128) * version + 64;
    if (version >= 2) {
      const n = Math.floor(version / 7) + 2;
      result -= (25 * n - 10) * n - 55;
      if (version >= 7) result -= 36;
    }
    return result;
  }

  const totalCodewords = version => Math.floor(rawModules(version) / 8);
  const dataCodewords = (version, level) => totalCodewords(version) - LEVELS[level].ecc[version] * LEVELS[level].blocks[version];
  const countBits = version => (version <= 9 ? 8 : 16);

  function alignPositions(version) {
    if (version === 1) return [];
    const n = Math.floor(version / 7) + 2;
    const step = Math.ceil((version * 4 + 4) / (n * 2 - 2)) * 2;
    const rest = Array.from({ length: n - 1 }, (_, i) => version * 4 + 10 - i * step).reverse();
    return [6, ...rest];
  }

  // ---------- the data ----------

  function bitsOf(bytes, version) {
    const out = [];
    const push = (value, len) => { for (let i = len - 1; i >= 0; i--) out.push(bit(value, i)); };
    push(BYTE_MODE, 4);
    push(bytes.length, countBits(version));
    bytes.forEach(b => push(b, 8));
    return out;
  }

  function codewordsOf(bytes, version, level) {
    const capacity = dataCodewords(version, level) * 8;
    const bits = bitsOf(bytes, version);
    const ended = [...bits, ...Array(Math.min(4, capacity - bits.length)).fill(false)];
    const whole = [...ended, ...Array((8 - (ended.length % 8)) % 8).fill(false)];
    const words = Array.from({ length: whole.length / 8 }, (_, i) => whole.slice(i * 8, i * 8 + 8).reduce((acc, b) => (acc << 1) | (b ? 1 : 0), 0));
    const pads = Array.from({ length: capacity / 8 - words.length }, (_, i) => PADS[i % 2]);
    return [...words, ...pads];
  }

  function interleaved(data, version, level) {
    const count = LEVELS[level].blocks[version];
    const ecc = LEVELS[level].ecc[version];
    const total = totalCodewords(version);
    const shortCount = count - (total % count);
    const shortLen = Math.floor(total / count);
    let at = 0;
    const blocks = Array.from({ length: count }, (_, i) => {
      const len = shortLen - ecc + (i < shortCount ? 0 : 1);
      const dat = data.slice(at, at + len);
      at += len;
      return { dat, ecc: eccOf(dat, ecc) };
    });
    const longest = shortLen - ecc + 1;
    const dataPart = Array.from({ length: longest }, (_, i) => blocks.filter(b => i < b.dat.length).map(b => b.dat[i])).flat();
    const eccPart = Array.from({ length: ecc }, (_, i) => blocks.map(b => b.ecc[i])).flat();
    return [...dataPart, ...eccPart];
  }

  // ---------- the grid: drawn into local arrays only ----------

  function newGrid(size) {
    return { size, dark: Array.from({ length: size }, () => Array(size).fill(false)), fixed: Array.from({ length: size }, () => Array(size).fill(false)) };
  }

  function put(g, x, y, dark) {
    g.dark[y][x] = dark;
    g.fixed[y][x] = true;
  }

  function drawFinder(g, cx, cy) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy, ring = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < g.size && y >= 0 && y < g.size) put(g, x, y, ring !== 2 && ring !== 4);
      }
    }
  }

  function drawAlign(g, cx, cy) {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) put(g, cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }

  function drawFormat(g, level, mask) {
    const bits = formatBits(level, mask), n = g.size;
    for (let i = 0; i <= 5; i++) put(g, 8, i, bit(bits, i));
    put(g, 8, 7, bit(bits, 6));
    put(g, 8, 8, bit(bits, 7));
    put(g, 7, 8, bit(bits, 8));
    for (let i = 9; i < 15; i++) put(g, 14 - i, 8, bit(bits, i));
    for (let i = 0; i < 8; i++) put(g, n - 1 - i, 8, bit(bits, i));
    for (let i = 8; i < 15; i++) put(g, 8, n - 15 + i, bit(bits, i));
    put(g, 8, n - 8, true);
  }

  function drawVersion(g, version) {
    if (version < 7) return;
    const bits = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const a = g.size - 11 + (i % 3), b = Math.floor(i / 3);
      put(g, a, b, bit(bits, i));
      put(g, b, a, bit(bits, i));
    }
  }

  function drawFunctions(g, version, level) {
    for (let i = 0; i < g.size; i++) { put(g, 6, i, i % 2 === 0); put(g, i, 6, i % 2 === 0); }
    drawFinder(g, 3, 3);
    drawFinder(g, g.size - 4, 3);
    drawFinder(g, 3, g.size - 4);
    const align = alignPositions(version), last = align.length - 1;
    align.forEach((y, i) => align.forEach((x, j) => {
      if (!((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0))) drawAlign(g, x, y);
    }));
    drawFormat(g, level, 0);
    drawVersion(g, version);
  }

  function drawData(g, words) {
    const n = g.size;
    let i = 0;
    for (let right = n - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < n; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j, up = ((right + 1) & 2) === 0, y = up ? n - 1 - vert : vert;
          if (!g.fixed[y][x] && i < words.length * 8) { g.dark[y][x] = bit(words[i >>> 3], 7 - (i & 7)); i += 1; }
        }
      }
    }
  }

  function applyMask(g, mask) {
    for (let y = 0; y < g.size; y++) for (let x = 0; x < g.size; x++) if (!g.fixed[y][x] && MASKS[mask](x, y)) g.dark[y][x] = !g.dark[y][x];
  }

  // ---------- the penalty of a masked grid ----------

  function linesOf(dark) {
    const n = dark.length;
    const cols = Array.from({ length: n }, (_, x) => dark.map(row => row[x]));
    return [...dark, ...cols];
  }

  function runScore(line) {
    let score = 0, run = 1;
    for (let i = 1; i <= line.length; i++) {
      if (i < line.length && line[i] === line[i - 1]) { run += 1; continue; }
      if (run >= 5) score += PENALTY.run + run - 5;
      run = 1;
    }
    return score;
  }

  function finderScore(line) {
    let score = 0;
    for (let i = 0; i + 11 <= line.length; i++) {
      if (FINDER_LIKE.some(p => p.every((v, k) => line[i + k] === v))) score += PENALTY.finder;
    }
    return score;
  }

  function penaltyOf(dark) {
    const n = dark.length;
    const lines = linesOf(dark);
    let score = lines.reduce((s, line) => s + runScore(line) + finderScore(line), 0);
    for (let y = 0; y + 1 < n; y++) {
      for (let x = 0; x + 1 < n; x++) {
        const c = dark[y][x];
        if (c === dark[y][x + 1] && c === dark[y + 1][x] && c === dark[y + 1][x + 1]) score += PENALTY.box;
      }
    }
    const total = n * n, darkCount = dark.reduce((s, row) => s + row.filter(Boolean).length, 0);
    return score + Math.max(0, Math.ceil(Math.abs(darkCount * 20 - total * 10) / total) - 1) * PENALTY.balance;
  }

  // ---------- encoding ----------

  // UTF-8, by hand, so the page and Node agree without TextEncoder.
  function bytesOf(text) {
    if (typeof text !== 'string' || !text) throw new Error('A QR code needs some text.');
    return [...text].flatMap(ch => {
      const c = ch.codePointAt(0);
      if (c < 0x80) return [c];
      if (c < 0x800) return [0xc0 | (c >> 6), 0x80 | (c & 63)];
      if (c < 0x10000) return [0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)];
      return [0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63)];
    });
  }

  function levelOf(opts) {
    const level = opts && typeof opts === 'object' && opts.level !== undefined ? opts.level : 'M';
    if (!Object.prototype.hasOwnProperty.call(LEVELS, level)) throw new Error('A QR code here uses error correction level L or M.');
    return level;
  }

  function versionFor(bytes, level) {
    for (let v = 1; v <= MAX_VERSION; v++) if (4 + countBits(v) + bytes.length * 8 <= dataCodewords(v, level) * 8) return v;
    throw new Error(`That text is too long for a QR code here: it holds ${bytes.length} bytes, and at most 213 fit.`);
  }

  // The grid with its data drawn and no mask yet, and a way to try each mask on a copy of it.
  function unmasked(text, opts) {
    const level = levelOf(opts);
    const bytes = bytesOf(text);
    const version = versionFor(bytes, level);
    const g = newGrid(sizeOf(version));
    drawFunctions(g, version, level);
    drawData(g, interleaved(codewordsOf(bytes, version, level), version, level));
    const masked = mask => {
      const copy = { size: g.size, dark: g.dark.map(row => [...row]), fixed: g.fixed.map(row => [...row]) };
      applyMask(copy, mask);
      drawFormat(copy, level, mask);
      return copy;
    };
    return { level, version, masked };
  }

  /**
   * The penalty of each of the eight masks for a text, in mask order.
   * @param {string} text
   * @param {{level?: 'L'|'M'}} [opts]
   * @returns {number[]}
   */
  function penalties(text, opts) {
    const u = unmasked(text, opts);
    return MASKS.map((_, m) => penaltyOf(u.masked(m).dark));
  }

  /**
   * A QR code for text: its version, level, mask, size and rows of modules (true is dark). Frozen.
   * @param {string} text 1 to 213 bytes of UTF-8 at level M
   * @param {{level?: 'L'|'M'}} [opts] the error correction level, M unless told
   * @returns {{version: number, level: string, mask: number, size: number, modules: ReadonlyArray<ReadonlyArray<boolean>>}}
   */
  function encode(text, opts) {
    const u = unmasked(text, opts);
    const tried = MASKS.map((_, m) => ({ m, g: u.masked(m) })).map(t => ({ ...t, score: penaltyOf(t.g.dark) }));
    const best = tried.reduce((a, b) => (b.score < a.score ? b : a));
    const modules = Object.freeze(best.g.dark.map(row => Object.freeze([...row])));
    return Object.freeze({ version: u.version, level: u.level, mask: best.m, size: best.g.size, modules });
  }

  /**
   * An SVG path of a symbol's dark modules, one run at a time, in a box of size plus twice the quiet zone.
   * @param {{size: number, modules: ReadonlyArray<ReadonlyArray<boolean>>}} sym
   * @param {number} [margin] the quiet zone in modules, 4 unless told
   * @returns {string}
   */
  function pathOf(sym, margin = QUIET) {
    const parts = [];
    sym.modules.forEach((row, y) => {
      let x = 0;
      while (x < row.length) {
        if (!row[x]) { x += 1; continue; }
        const start = x;
        while (x < row.length && row[x]) x += 1;
        const len = x - start;
        parts.push(`M${start + margin} ${y + margin}h${len}v1h-${len}z`);
      }
    });
    return parts.join('');
  }

  return Object.freeze({ encode, pathOf, penalties, eccOf, formatBits, versionBits, QUIET, MAX_VERSION });
}));
