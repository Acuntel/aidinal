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
const TOO_LARGE = `${NEXT}… (A record too large to show was left out.)`;
const NEWLINE = 0x0a;
// Escape sequences (CSI, OSC, DCS, in 7-bit and 8-bit form) and every C0 or C1 control but tab: command
// output and fetched pages decide these bytes, and in a terminal they could move the cursor, rewrite
// lines above or hide a link's real address. An OSC or DCS body stops at the next ESC, BEL or ST, so an
// unclosed one costs linear time; what is left of it is plain text once the controls are gone.
const ESCAPES = /\u001b\[[0-?]*[ -/]*[@-~]|\u009b[0-?]*[ -/]*[@-~]|(?:\u001b[\]P]|[\u009d\u0090])[^\u0007\u001b\u009c]*(?:\u0007|\u001b\\|\u009c)/g;
const CONTROLS = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f]/g;

const positive = (v, fallback) => (Number.isInteger(v) && v > 0 ? v : fallback);
const plainTerm = s => s.replace(ESCAPES, '').replace(CONTROLS, '');

// The newest whole records that fit in maxBytes, oldest first. A record bigger than the cap is stepped
// over and stands as null (one placeholder line), so the records before it still show.
function tailRecords(chunk, maxBytes) {
  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(typeof chunk === 'string' ? chunk : '', 'utf8');
  const out = [];
  let used = 0;
  for (let end = buf.length; end > 0;) {
    const start = buf.lastIndexOf(NEWLINE, end - 1) + 1;
    const size = end - start;
    if (size > maxBytes) {
      out.push(null);
      used += TOO_LARGE.length + 1;
    } else if (used + size + 1 > maxBytes) {
      break;
    } else {
      out.push(buf.toString('utf8', start, end));
      used += size + 1;
    }
    end = start - 1;
  }
  return out.reverse();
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
  const text = resultText(block).trimEnd();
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

function lineSet(raw, perResult) {
  if (raw === null) return [TOO_LARGE];
  const record = raw.trim() ? parse(raw) : null;
  return record ? recordLines(record, perResult) : [];
}

// opts: {maxBytes = 256 KB, resultLines = 40, maxLines = 2000}. Accepts a string or a Buffer.
function toLines(jsonlChunk, opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const maxBytes = positive(o.maxBytes, MAX_BYTES);
  const perResult = positive(o.resultLines, RESULT_LINES);
  const lines = tailRecords(jsonlChunk, maxBytes).flatMap(raw => lineSet(raw, perResult)).map(plainTerm);
  return capBytes(lines.slice(-positive(o.maxLines, MAX_LINES)), maxBytes);
}

module.exports = { toLines, MAX_BYTES, RESULT_LINES };
