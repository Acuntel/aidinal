'use strict';
// Every UI string keeps the copy rule: no em dash, no exclamation mark ending a word, no emoji.
// Scanned: string literals of three or more words and HTML text nodes in *.html, web/, parts/ and lib/ scripts;
// every string literal in guard.ps1, its parts guard/*.ps1 and accounts.ps1; say lines in shortcuts.json; goodAt and note in
// models.json; name and description in *.webmanifest.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const MIN_WORDS = 3;
const CLIP = 90;

const RULES = [
  { why: 'em dash', re: /\u{2014}/u },
  { why: 'exclamation mark', re: /[\p{L}\p{N}][!\u{FF01}]+(?![=\p{L}\p{N}!\u{FF01}])/u },
  { why: 'emoji', re: /[\p{Emoji_Presentation}\u{FE0F}]/u },
];

function broken(text) {
  return RULES.filter(rule => rule.re.test(text)).map(rule => rule.why);
}

function wordCount(text) {
  return text.split(/\s+/).filter(word => /\p{L}/u.test(word)).length;
}

const ENTITIES = { mdash: '\u{2014}', excl: '!', nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '\u{2013}', hellip: '\u{2026}' };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body) => {
    if (body[0] !== '#') return ENTITIES[body.toLowerCase()] ?? whole;
    const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

function lineIndex(src) {
  const starts = [0];
  for (let i = 0; i < src.length; i += 1) if (src[i] === '\n') starts.push(i + 1);
  return offset => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  };
}

// ---- JavaScript string literals (comments, regex literals and template expressions are skipped)

const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const SIMPLE_ESCAPES = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };

function readEscape(src, i) {
  const next = src[i + 1];
  if (next === 'u' && src[i + 2] === '{') {
    const end = src.indexOf('}', i + 3);
    return { text: String.fromCodePoint(parseInt(src.slice(i + 3, end), 16) || 0), length: end - i + 1 };
  }
  if (next === 'u') return { text: String.fromCharCode(parseInt(src.slice(i + 2, i + 6), 16) || 0), length: 6 };
  if (next === 'x') return { text: String.fromCharCode(parseInt(src.slice(i + 2, i + 4), 16) || 0), length: 4 };
  if (next === '\r' && src[i + 2] === '\n') return { text: '', length: 3 };
  if (next === '\n') return { text: '', length: 2 };
  return { text: SIMPLE_ESCAPES[next] ?? next ?? '', length: 2 };
}

function regexAllowed(prev, word) {
  if (prev === 'word') return REGEX_AFTER_WORD.has(word);
  return !/^[)\]'"`/]$/.test(prev);
}

function skipRegex(src, i) {
  let inClass = false;
  for (let j = i + 1; j < src.length; j += 1) {
    const c = src[j];
    if (c === '\n') return i + 1;
    if (c === '\\') { j += 1; continue; }
    if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) {
      let end = j + 1;
      while (/[a-z]/i.test(src[end] || '')) end += 1;
      return end;
    }
  }
  return i + 1;
}

function readQuoted(st, quote) {
  let text = '';
  let i = st.i + 1;
  while (i < st.src.length && st.src[i] !== quote && st.src[i] !== '\n') {
    if (st.src[i] === '\\') {
      const esc = readEscape(st.src, i);
      text += esc.text;
      i += esc.length;
      continue;
    }
    text += st.src[i];
    i += 1;
  }
  st.found.push({ text, at: st.i });
  st.i = i + 1;
}

function readTemplate(st) {
  const at = st.i;
  let text = '';
  st.i += 1;
  while (st.i < st.src.length && st.src[st.i] !== '`') {
    const c = st.src[st.i];
    if (c === '\\') {
      const esc = readEscape(st.src, st.i);
      text += esc.text;
      st.i += esc.length;
    } else if (c === '$' && st.src[st.i + 1] === '{') {
      st.i += 2;
      scanCode(st, true);
      text += 'X';
    } else {
      text += c;
      st.i += 1;
    }
  }
  st.found.push({ text, at });
  st.i += 1;
}

function skipComment(st) {
  if (st.src[st.i + 1] === '/') {
    const end = st.src.indexOf('\n', st.i);
    st.i = end === -1 ? st.src.length : end;
  } else {
    const end = st.src.indexOf('*/', st.i + 2);
    st.i = end === -1 ? st.src.length : end + 2;
  }
}

function scanCode(st, insideTemplate) {
  let depth = 0;
  let prev = '';
  let word = '';
  while (st.i < st.src.length) {
    const c = st.src[st.i];
    const n = st.src[st.i + 1];
    if (/\s/.test(c)) { st.i += 1; continue; }
    if (c === '/' && (n === '/' || n === '*')) { skipComment(st); continue; }
    if (c === "'" || c === '"') { readQuoted(st, c); prev = c; continue; }
    if (c === '`') { readTemplate(st); prev = '`'; continue; }
    if (c === '/' && regexAllowed(prev, word)) { st.i = skipRegex(st.src, st.i); prev = '/'; continue; }
    if (/[\w$]/.test(c)) {
      const m = /^[\w$]+/.exec(st.src.slice(st.i, st.i + 64));
      word = m[0];
      prev = 'word';
      st.i += word.length;
      continue;
    }
    if (c === '{') depth += 1;
    if (c === '}') {
      if (insideTemplate && depth === 0) { st.i += 1; return; }
      depth -= 1;
    }
    prev = c;
    st.i += 1;
  }
}

function jsStrings(src) {
  const st = { src, i: 0, found: [] };
  scanCode(st, false);
  const lineOf = lineIndex(src);
  return st.found.map(s => ({ text: s.text, line: lineOf(s.at) }));
}

// ---- HTML: text nodes, visible attributes and the strings of inline scripts

const SHOWN_ATTRIBUTES = /\s(title|aria-label|aria-description|placeholder|alt|label)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;

function tagEnd(src, from) {
  let quote = '';
  for (let j = from; j < src.length; j += 1) {
    const c = src[j];
    if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return j;
  }
  return src.length - 1;
}

function rawElement(src, tag, end, lineOf, out) {
  const name = (/^<\s*(script|style)\b/i.exec(tag) || [])[1];
  if (!name || tag.endsWith('/>')) return end + 1;
  const close = new RegExp(`</${name}\\s*>`, 'ig');
  close.lastIndex = end + 1;
  const m = close.exec(src);
  const stop = m ? m.index : src.length;
  if (name.toLowerCase() === 'script' && !/\ssrc\s*=/i.test(tag)) {
    const base = lineOf(end + 1) - 1;
    for (const s of jsStrings(src.slice(end + 1, stop))) {
      if (wordCount(s.text) >= MIN_WORDS) out.push({ text: s.text, line: base + s.line, kind: 'script string' });
    }
  }
  return m ? m.index + m[0].length : src.length;
}

function htmlTexts(src) {
  const out = [];
  const lineOf = lineIndex(src);
  const text = (from, to) => {
    const value = decodeEntities(src.slice(from, to)).trim();
    if (value) out.push({ text: value, line: lineOf(from), kind: 'text' });
  };
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf('<', i);
    if (lt === -1) { text(i, src.length); break; }
    if (lt > i) text(i, lt);
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      i = end === -1 ? src.length : end + 3;
      continue;
    }
    const end = tagEnd(src, lt + 1);
    const tag = src.slice(lt, end + 1);
    for (const m of tag.matchAll(SHOWN_ATTRIBUTES)) {
      out.push({ text: decodeEntities(m[2] ?? m[3]), line: lineOf(lt), kind: `${m[1]} attribute` });
    }
    i = rawElement(src, tag, end, lineOf, out);
  }
  return out;
}

// ---- PowerShell string literals (comments skipped; $( ) inside double quotes counts as one word)

function commentStarts(src, i) {
  return i === 0 || /[\s;(){}|,=]/.test(src[i - 1]);
}

function skipSubexpression(src, open) {
  let depth = 0;
  for (let j = open; j < src.length; j += 1) {
    const c = src[j];
    if (c === "'" || c === '"') {
      const close = src.indexOf(c, j + 1);
      j = close === -1 ? src.length : close;
    } else if (c === '(') depth += 1;
    else if (c === ')') {
      depth -= 1;
      if (depth === 0) return j + 1;
    }
  }
  return src.length;
}

function readSingle(src, i) {
  let text = '';
  let j = i + 1;
  while (j < src.length) {
    if (src[j] === "'") {
      if (src[j + 1] !== "'") break;
      text += "'";
      j += 2;
      continue;
    }
    text += src[j];
    j += 1;
  }
  return { text, next: j + 1 };
}

function readDouble(src, i) {
  let text = '';
  let j = i + 1;
  while (j < src.length) {
    const c = src[j];
    if (c === '`') { text += src[j + 1] === 'n' ? '\n' : src[j + 1] || ''; j += 2; continue; }
    if (c === '"') {
      if (src[j + 1] !== '"') break;
      text += '"';
      j += 2;
      continue;
    }
    if (c === '$' && src[j + 1] === '(') { j = skipSubexpression(src, j + 1); text += 'X'; continue; }
    text += c;
    j += 1;
  }
  return { text, next: j + 1 };
}

function readHere(src, i) {
  const quote = src[i + 1];
  const close = new RegExp(`\\r?\\n${quote === '"' ? '"' : "'"}@`, 'g');
  close.lastIndex = i + 2;
  const m = close.exec(src);
  const end = m ? m.index : src.length;
  return { text: src.slice(i + 2, end).replace(/^\r?\n/, ''), next: m ? m.index + m[0].length : src.length };
}

function psStrings(src) {
  const found = [];
  const lineOf = lineIndex(src);
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    let read = null;
    if (c === '<' && src[i + 1] === '#') {
      const end = src.indexOf('#>', i + 2);
      i = end === -1 ? src.length : end + 2;
      continue;
    }
    if (c === '#' && commentStarts(src, i)) {
      const end = src.indexOf('\n', i);
      i = end === -1 ? src.length : end;
      continue;
    }
    if (c === '@' && (src[i + 1] === "'" || src[i + 1] === '"') && /^\r?\n/.test(src.slice(i + 2, i + 4))) read = readHere(src, i);
    else if (c === "'") read = readSingle(src, i);
    else if (c === '"') read = readDouble(src, i);
    if (!read) { i += 1; continue; }
    found.push({ text: read.text, line: lineOf(i) });
    i = read.next;
  }
  return found;
}

// ---- JSON copy

const JSON_COPY = [
  { match: f => f === 'shortcuts.json', pick: data => (Array.isArray(data.shortcuts) ? data.shortcuts : []).map(s => s && s.say) },
  { match: f => f === 'models.json', pick: data => (Array.isArray(data.models) ? data.models : []).flatMap(m => [m && m.goodAt, m && m.note]) },
  { match: f => f.endsWith('.webmanifest'), pick: data => [data.name, data.short_name, data.description] },
];

function jsonTexts(file, src) {
  const rule = JSON_COPY.find(r => r.match(file));
  const data = JSON.parse(src);
  return rule.pick(data || {}).flat().filter(v => typeof v === 'string').map(text => ({ text, line: 0, kind: 'json copy' }));
}

// ---- which files, and what each one shows

function trackedFiles() {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
  return out.split('\0').filter(Boolean).filter(f => fs.existsSync(path.join(ROOT, f)));
}

function copyOf(file, src) {
  if (file.endsWith('.html')) return htmlTexts(src);
  if (/^(web|parts|lib)\/.+\.js$/.test(file)) {
    return jsStrings(src).filter(s => wordCount(s.text) >= MIN_WORDS).map(s => ({ ...s, kind: 'string' }));
  }
  if (file === 'guard.ps1' || file === 'accounts.ps1' || /^guard\/[^/]+\.ps1$/.test(file)) return psStrings(src).map(s => ({ ...s, kind: 'string' }));
  if (JSON_COPY.some(r => r.match(file))) return jsonTexts(file, src);
  return null;
}

function findings(files) {
  const bad = [];
  let scanned = 0;
  for (const file of files) {
    const items = copyOf(file, fs.readFileSync(path.join(ROOT, file), 'utf8'));
    if (!items) continue;
    scanned += 1;
    for (const item of items) {
      const why = broken(decodeEntities(item.text));
      if (why.length) bad.push(`${file}:${item.line} ${item.kind} has ${why.join(' and ')}: ${JSON.stringify(item.text.slice(0, CLIP))}`);
    }
  }
  return { bad, scanned };
}

// ---- tests of the checker itself

test('the rule catches each kind of break and passes plain copy', () => {
  assert.deepEqual(broken('Plain words, nothing more.'), []);
  assert.deepEqual(broken('One \u{2014} two'), ['em dash']);
  assert.deepEqual(broken('Saved!'), ['exclamation mark']);
  assert.deepEqual(broken('Saved\u{FF01}'), ['exclamation mark']);
  assert.deepEqual(broken('Done \u{1F389}'), ['emoji']);
  assert.deepEqual(broken('Love \u{2764}\u{FE0F}'), ['emoji']);
  assert.deepEqual(broken('x != y and !important and #!/bin/sh'), []);
  assert.deepEqual(broken('\u{2605} \u{2606} \u{2715} \u{A9}'), []);
});

test('JavaScript strings: comments, regex literals and template expressions do not confuse the reader', () => {
  const src = [
    "// a comment with an em dash \u{2014} and it's fine",
    "const re = /['\"`]/g; const half = total / 2 / 'x'.length;",
    "const a = 'Three plain words';",
    'const b = "Done \\u2014 shipped now";',
    'const c = `Welcome ${user.name}! Glad you came`;',
    "/* block 'quote' */ const d = `nested ${`inner ${x} words here`} outer text`;",
    "if (!ok) return /x\\/y/.test(s);",
  ].join('\n');
  const texts = jsStrings(src).map(s => s.text);
  assert.ok(texts.includes('Three plain words'));
  assert.ok(texts.includes('Done \u{2014} shipped now'), 'unicode escapes are decoded');
  assert.ok(texts.includes('Welcome X! Glad you came'));
  assert.ok(texts.includes('inner X words here'));
  assert.ok(texts.includes('nested X outer text'));
  assert.ok(!texts.some(t => t.includes('comment')), 'comments are not strings');
  assert.equal(jsStrings(src).find(s => s.text === 'Three plain words').line, 3);
});

test('HTML: text nodes, shown attributes and inline script strings are read; style and comments are not', () => {
  const src = [
    '<!doctype html><title>Aidinal &mdash; Orb</title>',
    '<style>.a::after { content: "Hidden \u{2014} rule words"; }</style>',
    '<!-- a comment \u{2014} here -->',
    '<button title="Keep it on top" aria-label="Close this orb now">Close</button>',
    '<script>const say = "Saved it for you!"; const x = "two words";</script>',
    '<script src="a.js"></script><p>Plain text node.</p>',
  ].join('\n');
  const items = htmlTexts(src);
  const texts = items.map(i => i.text);
  assert.ok(texts.includes('Aidinal \u{2014} Orb'), 'entities are decoded');
  assert.ok(texts.includes('Keep it on top'));
  assert.ok(texts.includes('Close this orb now'));
  assert.ok(texts.includes('Saved it for you!'));
  assert.ok(texts.includes('Plain text node.'));
  assert.ok(!texts.includes('two words'), 'script strings need three words');
  assert.ok(!texts.some(t => t.includes('Hidden') || t.includes('comment')));
  assert.equal(items.find(i => i.text === 'Saved it for you!').line, 5);
});

test('PowerShell: single, double and here-strings are read; comments are not', () => {
  const src = [
    '# Brady\'s comment with an em dash \u{2014} here',
    "$a = 'It''s fine'",
    '$b = "Signed in - $($j.email) ($($j.kind))"',
    '$c = "Quote `"inside`" here"',
    "<# block 'comment' #>",
    "$x = @'",
    'Here text line',
    "'@",
    '$d = "Not a #comment here"',
  ].join('\n');
  const texts = psStrings(src).map(s => s.text);
  assert.deepEqual(texts, ["It's fine", 'Signed in - X (X)', 'Quote "inside" here', 'Here text line', 'Not a #comment here']);
});

test('the guard\'s parts under guard/ are read like guard.ps1, and nothing deeper or beside them', () => {
  const src = "$s = 'Another Approve window is open, so this step waits.'";
  for (const file of ['guard.ps1', 'guard/say.ps1', 'guard/drive.ps1']) {
    assert.deepEqual((copyOf(file, src) || []).map(i => i.text), ['Another Approve window is open, so this step waits.'], file);
  }
  for (const file of ['guard/old/say.ps1', 'tools/guard/say.ps1', 'guard/notes.txt']) assert.equal(copyOf(file, src), null, file);
});

test('JSON copy: say, goodAt, note, name and description', () => {
  const pick = (file, data) => jsonTexts(file, JSON.stringify(data)).map(i => i.text);
  assert.deepEqual(pick('shortcuts.json', { shortcuts: [{ say: 'Hold the key.' }, { id: 'x' }] }), ['Hold the key.']);
  assert.deepEqual(pick('models.json', { models: [{ note: 'Local and free', goodAt: ['Plans', 'Tests'] }] }), ['Plans', 'Tests', 'Local and free']);
  assert.deepEqual(pick('web/phone.webmanifest', { name: 'Aidinal', description: 'Your orbs.' }), ['Aidinal', 'Your orbs.']);
});

// ---- the repo

test('every UI string in the repo keeps the copy rule', t => {
  const { bad, scanned } = findings(trackedFiles());
  t.diagnostic(`scanned ${scanned} files that hold UI copy`);
  assert.ok(scanned > 0, 'no UI files were found to scan');
  assert.deepEqual(bad, [], `copy breaks the rule:\n${bad.join('\n')}`);
});

test('files that are not there yet are skipped, not failed', t => {
  const files = trackedFiles();
  const later = [['shortcuts.json', f => f === 'shortcuts.json'], ['a webmanifest', f => f.endsWith('.webmanifest')]];
  for (const [label, matches] of later) {
    if (!files.some(matches)) t.diagnostic(`${label} is not in the repo yet`);
  }
  assert.ok(files.length > 0);
});
