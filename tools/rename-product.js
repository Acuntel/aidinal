#!/usr/bin/env node
'use strict';
// Renames the app from Aidinal to Covort in every tracked text file, as Sam asked on 2026-12-09. The whole word Aidinal
// becomes Covort, and "an Aidinal" becomes "a Covort". Upper-case AIDINAL (environment variables, the x-aidinal header)
// and lower-case aidinal (the package name and so Electron's data folder, file names such as aidinal.vbs, the phone
// cookie, temp-folder prefixes, the repo and its branches) are other words to this script, so they never change. KEEP
// lists where the capitalized word itself must stay, because another program reads it there.
// Usage: node tools/rename-product.js [repo folder]   (the repo this file is in, by default)
// It prints each file it changed with how many names it replaced there, then one sentence. Run again, it changes
// nothing. Files change byte for byte: only the name and an article before it differ, so line endings, a byte-order
// mark and every other character stay exactly as they were.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// ---- the keep-list: where the old name stays, and why. Each pattern matches the old name itself.

const KEEP = Object.freeze([
  Object.freeze({
    why: 'voice.json lives in %LOCALAPPDATA%\\Aidinal, a folder LocalFlow and ptt-dictate name in their own code, so the word feed finds it there.',
    re: /(?<=LOCALAPPDATA%?(?:\\{1,2}|\/))Aidinal\b/gi,
  }),
  Object.freeze({ why: 'The same folder in any path that ends at voice.json.', re: /\bAidinal(?=(?:\\{1,2}|\/)voice\.json\b)/g }),
  Object.freeze({
    why: 'The same folder as a quoted path part before voice.json, as path.join and os.path.join write it.',
    re: /(?<=["'`])Aidinal(?=["'`]\s*,\s*["'`]voice\.json["'`])/g,
  }),
]);
// Files that keep the old name throughout: this script names the word it looks for, and its test names it in cases.
const KEEP_FILES = Object.freeze(['tools/rename-product.js', 'test/product-name.test.js']);

const NEW = 'Covort';
// The old name as a whole word, with "an" or "An" before it when there is one: "an Aidinal window" reads "a Covort window".
const NAME = /\b(?:(an|An)(\s+))?Aidinal\b/g;
const ARTICLE = Object.freeze({ an: 'a', An: 'A' });
// Never read as text: pictures, fonts and archives by their type, and, as git judges, any file with a zero byte early on.
const BINARY_TYPES = new Set(['.png', '.ico', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.woff', '.woff2', '.ttf', '.otf', '.pdf', '.zip', '.exe', '.dll', '.node', '.wasm']);
const BINARY_SNIFF_BYTES = 8000;
const LIST_MAX_BYTES = 64 * 1024 * 1024;
const USAGE = 'Usage: node tools/rename-product.js [repo folder]';
const FAIL_EXIT = 1;
const USAGE_EXIT = 2;
const DEFAULT_ROOT = path.resolve(__dirname, '..');

// ---- one text

/** Where the keep-list holds the old name in a text: the offsets it starts at. */
function keptAt(text) {
  return new Set(KEEP.flatMap(k => [...text.matchAll(k.re)].map(m => m.index)));
}

/** Every old name in a text that the keep-list does not hold: where its match starts, the match, and its article. */
function oldNames(text) {
  const kept = keptAt(text);
  return [...text.matchAll(NAME)]
    .map(m => ({ index: m.index, match: m[0], article: m[1] || '', gap: m[2] || '' }))
    .filter(n => !kept.has(n.index + n.article.length + n.gap.length));
}

/**
 * Renames the app in one text: every whole-word Aidinal outside the keep-list becomes Covort.
 * @param {string} text
 * @returns {{text: string, count: number}} the renamed text and how many names were replaced
 */
function renameText(text) {
  const source = String(text);
  const names = oldNames(source);
  const pieces = [];
  let from = 0;
  for (const n of names) {
    pieces.push(source.slice(from, n.index), n.article ? `${ARTICLE[n.article]}${n.gap}${NEW}` : NEW);
    from = n.index + n.match.length;
  }
  pieces.push(source.slice(from));
  return { text: pieces.join(''), count: names.length };
}

/**
 * Renames the app in a file's bytes. They are read one byte to one character, so whatever is not the name, even
 * bytes that are not UTF-8, is written back exactly.
 * @param {Buffer} buf
 * @returns {{buf: Buffer, count: number}}
 */
function renameBuffer(buf) {
  const r = renameText(buf.toString('latin1'));
  return { buf: r.count ? Buffer.from(r.text, 'latin1') : buf, count: r.count };
}

// Only ASCII spaces: read one byte to one character, a line's last byte can be the end of a UTF-8 letter (0xA0 in à).
const trimAscii = s => s.replace(/^[ \t\r\f\v]+|[ \t\r\f\v]+$/g, '');

/**
 * The lines of a text that still hold the old name outside the keep-list.
 * @param {string} text
 * @returns {{line: number, text: string}[]} each such line once, numbered from 1, without spaces around it
 */
function leftovers(text) {
  return String(text).split('\n').flatMap((line, i) => (oldNames(line).length ? [{ line: i + 1, text: trimAscii(line) }] : []));
}

/**
 * Whether a file is text to rename: not a picture, font or archive, and no zero byte in its first 8000 bytes.
 * @param {string} file its path in the repo
 * @param {Buffer} buf its bytes
 * @returns {boolean}
 */
function isText(file, buf) {
  return !BINARY_TYPES.has(path.extname(file).toLowerCase()) && !buf.subarray(0, BINARY_SNIFF_BYTES).includes(0);
}

// ---- a repo

const whyGit = e => (e && e.code === 'ENOENT' ? 'Git is not installed or not on the Path'
  : String((e && (e.stderr || e.message)) || e).trim().split(/\r?\n/)[0].replace(/[.\s]+$/, ''));

/**
 * The files git tracks in a repo, in git's order, without anything under node_modules.
 * @param {string} root the repo folder
 * @returns {string[]} paths with forward slashes, from the repo folder
 * @throws {Error} a sentence when git cannot list them
 */
function trackedFiles(root) {
  let out = '';
  try {
    out = execFileSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', windowsHide: true, maxBuffer: LIST_MAX_BYTES, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    throw new Error(`Git could not list the tracked files in ${root} (${whyGit(e)}).`);
  }
  return [...new Set(out.split('\0'))].filter(f => f && !f.split('/').includes('node_modules'));
}

/** A plain file's bytes, or null when the path is gone or is not a plain file (a link or a folder). */
function readPlain(full) {
  let stat = null;
  try { stat = fs.lstatSync(full); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  return stat.isFile() ? fs.readFileSync(full) : null;
}

/** The tracked text files the rename reads, with their bytes: not the keep-list files, nothing gone, no binary file. */
function textFiles(root) {
  return trackedFiles(root).filter(f => !KEEP_FILES.includes(f)).flatMap(file => {
    const buf = readPlain(path.join(root, file));
    return buf && isText(file, buf) ? [{ file, buf }] : [];
  });
}

/** Renames one file in place and answers how many names it replaced: 0 when it is not text or holds none. */
function renameFile(root, file) {
  const full = path.join(root, file);
  const buf = readPlain(full);
  if (!buf || !isText(file, buf)) return 0;
  const r = renameBuffer(buf);
  if (r.count) fs.writeFileSync(full, r.buf);
  return r.count;
}

/**
 * Renames the app in every tracked text file of a repo and writes each file that changed.
 * @param {string} root the repo folder
 * @returns {{changed: {file: string, count: number}[], failed: {file: string, why: string}[]}} in git's order
 * @throws {Error} a sentence when git cannot list the files
 */
function renameTree(root) {
  const changed = [];
  const failed = [];
  for (const file of trackedFiles(root).filter(f => !KEEP_FILES.includes(f))) {
    try {
      const count = renameFile(root, file);
      if (count) changed.push({ file, count });
    } catch (e) {
      failed.push({ file, why: e.code || e.message });
    }
  }
  return { changed, failed };
}

/**
 * Every line of a tracked text file that still holds the old name outside the keep-list.
 * @param {string} root the repo folder
 * @returns {{file: string, line: number, text: string}[]} in git's order, then by line
 */
function scan(root) {
  return textFiles(root).flatMap(({ file, buf }) => leftovers(buf.toString('latin1'))
    .map(l => ({ file, line: l.line, text: Buffer.from(l.text, 'latin1').toString('utf8') })));
}

// ---- the command

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function summary({ changed, failed }) {
  const total = changed.reduce((n, c) => n + c.count, 0);
  if (!changed.length && !failed.length) return 'Nothing to change: every tracked text file already says Covort.';
  const done = changed.length ? `Changed ${plural(changed.length, 'file')} with ${plural(total, 'replacement')}.` : 'No file was changed.';
  return failed.length ? `${done} ${plural(failed.length, 'file')} could not be renamed.` : done;
}

/**
 * Runs the rename from the command line.
 * @param {string[]} argv an optional repo folder, else the repo this file is in
 * @param {{stdout: {write: Function}, stderr: {write: Function}}} [io]
 * @returns {number} 0 when every file was renamed, 1 when one could not be or git failed, 2 for a wrong command
 */
function main(argv, io = { stdout: process.stdout, stderr: process.stderr }) {
  const args = Array.isArray(argv) ? argv : [];
  if (args.length > 1 || String(args[0] || '').startsWith('-')) { io.stderr.write(`${USAGE}\n`); return USAGE_EXIT; }
  let result = null;
  try { result = renameTree(path.resolve(args[0] || DEFAULT_ROOT)); } catch (e) { io.stderr.write(`${e.message}\n`); return FAIL_EXIT; }
  result.changed.forEach(c => io.stdout.write(`${c.file}: ${plural(c.count, 'replacement')}\n`));
  result.failed.forEach(f => io.stderr.write(`${f.file} could not be renamed (${f.why}).\n`));
  io.stdout.write(`${summary(result)}\n`);
  return result.failed.length ? FAIL_EXIT : 0;
}

module.exports = { KEEP, KEEP_FILES, renameText, renameBuffer, leftovers, isText, trackedFiles, renameTree, scan, main };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
