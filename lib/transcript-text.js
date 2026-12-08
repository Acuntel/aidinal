'use strict';
// A sub-agent's transcript (the JSONL Claude Code writes beside the session) as read-only terminal
// lines, the way it would read in a terminal. Capped: only the last 256 KB are read and each tool
// result shows 40 lines. Records it does not know are skipped. Local only: this text never leaves
// the computer and is never normalized by lib/copy.js.
const MAX_BYTES = 256 * 1024;
const RESULT_LINES = 40;
const MAX_LINES = 2000;
const INPUT_CHARS = 120;
const INPUT_KEYS = ['command', 'file_path', 'notebook_path', 'path', 'pattern', 'url', 'query', 'description', 'prompt', 'skill', 'subject'];
const ASSISTANT = '⏺ ';
const USER = '> ';
const RESULT = '  ⎿  ';
const MORE = '     ';
const NEXT = '  ';

const positive = (v, fallback) => (Number.isInteger(v) && v > 0 ? v : fallback);

// The last maxBytes of the chunk, starting at a whole line.
function tailText(chunk, maxBytes) {
  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(typeof chunk === 'string' ? chunk : '', 'utf8');
  if (buf.length <= maxBytes) return buf.toString('utf8');
  const text = buf.subarray(buf.length - maxBytes).toString('utf8');
  const cut = text.indexOf('\n');
  return cut < 0 ? '' : text.slice(cut + 1);
}

function parse(line) {
  try {
    const record = JSON.parse(line);
    return record && typeof record === 'object' && !Array.isArray(record) ? record : null;
  } catch {
    return null;
  }
}

function blocksOf(message) {
  if (!message || typeof message !== 'object') return [];
  if (typeof message.content === 'string') return [{ type: 'text', text: message.content }];
  return Array.isArray(message.content) ? message.content : [];
}

const prefixed = (text, first, rest) => text.split(/\r?\n/).map((l, i) => (i === 0 ? first : rest) + l);

function inputSummary(input) {
  if (!input || typeof input !== 'object') return '';
  const key = INPUT_KEYS.find(k => typeof input[k] === 'string' && input[k].trim());
  const one = key ? input[key].replace(/\s+/g, ' ').trim() : '';
  return one.length > INPUT_CHARS ? one.slice(0, INPUT_CHARS - 1) + '…' : one;
}

function resultText(block) {
  if (typeof block.content === 'string') return block.content;
  if (!Array.isArray(block.content)) return '';
  return block.content.filter(x => x && x.type === 'text' && typeof x.text === 'string').map(x => x.text).join('\n');
}

function resultLines(block, max) {
  const text = resultText(block).replace(/\s+$/, '');
  const all = ((block.is_error === true ? 'Error: ' : '') + (text || '(No content)')).split(/\r?\n/);
  const shown = all.slice(0, max).map((l, i) => (i === 0 ? RESULT : MORE) + l);
  return all.length > max ? [...shown, `${MORE}… +${all.length - max} lines`] : shown;
}

function blockLines(role, block, perResult) {
  if (!block || typeof block !== 'object') return [];
  if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) return prefixed(block.text.trim(), role === 'user' ? USER : ASSISTANT, NEXT);
  if (block.type === 'tool_use') return [`${ASSISTANT}${typeof block.name === 'string' && block.name ? block.name : 'Tool'}(${inputSummary(block.input)})`];
  if (block.type === 'tool_result') return resultLines(block, perResult);
  return [];
}

function recordLines(record, perResult) {
  if (record.type !== 'user' && record.type !== 'assistant') return [];
  return blocksOf(record.message).flatMap(block => blockLines(record.type, block, perResult));
}

// The newest lines that fit in maxBytes.
function capBytes(lines, maxBytes) {
  const kept = [];
  let total = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    total += Buffer.byteLength(lines[i], 'utf8') + 1;
    if (total > maxBytes) break;
    kept.push(lines[i]);
  }
  return kept.reverse();
}

// opts: {maxBytes = 256 KB, resultLines = 40, maxLines = 2000}. Accepts a string or a Buffer.
function toLines(jsonlChunk, opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const maxBytes = positive(o.maxBytes, MAX_BYTES);
  const lines = tailText(jsonlChunk, maxBytes).split(/\r?\n/).filter(l => l.trim())
    .map(parse).filter(Boolean)
    .flatMap(record => recordLines(record, positive(o.resultLines, RESULT_LINES)));
  return capBytes(lines.slice(-positive(o.maxLines, MAX_LINES)), maxBytes);
}

module.exports = { toLines, MAX_BYTES, RESULT_LINES };
