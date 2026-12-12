'use strict';
// The words of the Plain feed (lib/plain-feed.js), in as few words as they can be: a main-agent tool call sorted into a
// kind and said in the past once it finished ("Read 6 files", "Edited the estimate table", "Ran the tests"), or in the
// present while it runs; a helper's label; a turn's summary from Claude Code's last message; and the measurement line
// under it. Never a command, a path, a pattern or code: every text is judged by lib/redact.js, a file is named only by
// the words of its name, and a sentence that held code is left out whole. Rule-based, with no model call. Pure.
const copy = require('./copy.js');
const { safeText, looksSecret, looksLikeCode, stripPaths } = require('./redact.js');

const WORDS_MAX = 6;
const SUMMARY_WORDS = 25;
const SUMMARY_SENTENCES = 2;
const NAME_WORDS = 4;
const NAME_CHARS = 32;
const SAFE_CHARS = 120;
const ELLIPSIS = '…';
const SEP = ' · ';
const THOUSAND = 1000;
const MILLION = 1000000;
const MINUTE_S = 60;

// Irregular pasts, by the base and by the -ing word; anything else in VERBS, or any -ing word, goes regular.
const IRREGULAR = Object.freeze({
  run: 'ran', rerun: 'reran', build: 'built', rebuild: 'rebuilt', make: 'made', write: 'wrote', rewrite: 'rewrote', read: 'read', find: 'found',
  get: 'got', take: 'took', give: 'gave', see: 'saw', send: 'sent', begin: 'began', do: 'did', redo: 'redid', undo: 'undid', go: 'went',
  set: 'set', reset: 'reset', put: 'put', keep: 'kept', split: 'split', cut: 'cut', choose: 'chose', bring: 'brought', catch: 'caught',
  think: 'thought', leave: 'left', hold: 'held', feed: 'fed', lead: 'led', meet: 'met', pay: 'paid', say: 'said', tell: 'told',
  sleep: 'slept', spin: 'spun', draw: 'drew', redraw: 'redrew', throw: 'threw', know: 'knew', win: 'won', shut: 'shut', upset: 'upset',
});
const VERBS = new Set(['add', 'apply', 'ask', 'call', 'capture', 'change', 'check', 'clean', 'clear', 'clone', 'close', 'commit', 'compare',
  'compile', 'confirm', 'convert', 'copy', 'count', 'create', 'debug', 'delete', 'deploy', 'diff', 'download', 'drop', 'edit', 'ensure',
  'examine', 'export', 'extract', 'fetch', 'filter', 'fix', 'format', 'generate', 'grep', 'import', 'inspect', 'install', 'kill', 'launch',
  'lint', 'list', 'load', 'locate', 'log', 'look', 'measure', 'merge', 'move', 'open', 'package', 'parse', 'patch', 'pin', 'ping', 'plan',
  'poll', 'print', 'probe', 'prune', 'publish', 'pull', 'push', 'query', 'rebase', 'record', 'reload', 'remove', 'rename', 'render',
  'repair', 'replace', 'restart', 'restore', 'retry', 'revert', 'review', 'save', 'scan', 'search', 'ship', 'show', 'skip', 'sort', 'stage',
  'start', 'step', 'stop', 'submit', 'sync', 'tag', 'test', 'touch', 'trim', 'try', 'type', 'unzip', 'update', 'upgrade', 'upload',
  'use', 'validate', 'verify', 'view', 'wait', 'walk', 'watch', 'wrap', 'zip']);
const DOUBLES = new Set(['commit', 'drop', 'log', 'pin', 'plan', 'scan', 'ship', 'skip', 'step', 'stop', 'submit', 'tag', 'trim', 'wrap', 'zip']);
const NOT_ING = new Set(['thing', 'nothing', 'something', 'anything', 'everything', 'string', 'strings', 'spring', 'during', 'morning', 'evening',
  'ceiling', 'sibling', 'ring', 'king', 'wing', 'sing', 'swing', 'sting', 'fling', 'cling', 'bring', 'ping']);
const STEP_TOOLS = Object.freeze({
  Read: 'read', NotebookRead: 'read', Write: 'write', Edit: 'edit', MultiEdit: 'edit', NotebookEdit: 'edit', Grep: 'search', Glob: 'search',
  WebFetch: 'web', WebSearch: 'websearch', Bash: 'shell', PowerShell: 'shell', Monitor: 'shell', Skill: 'skill',
});
const SHELL_FALLBACK = Object.freeze({ Bash: 'Ran a command', PowerShell: 'Ran a PowerShell command', Monitor: 'Watched a command' });
const GENERIC_LABELS = new Set(['running a workflow', 'asking a helper', 'a step', 'workflow', 'agent']);
// The words a helper's or a workflow's line starts with before its own (lib/step-words.js, lib/hook-run.js workflowSay).
const HELPER_PREFIX = /^(?:asking a helper|running a workflow):\s*/i;
const FILE_TOKEN = /(?:[A-Za-z]:)?[\w.\\/-]*[\\/]?[\w-]+\.[A-Za-z0-9]{1,6}(?![\w])/g;

const str = v => (typeof v === 'string' ? v : '');
const list = v => (Array.isArray(v) ? v : []);
const own = (table, key) => (typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined);
const upperFirst = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const oneLine = s => s.replace(/\s+/g, ' ').trim();
const count = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/**
 * At most n words of the text on one line; a longer text ends in an ellipsis after its nth word.
 * @param {unknown} text
 * @param {number} [n]
 * @returns {string}
 */
function fewWords(text, n = WORDS_MAX) {
  const words = oneLine(str(text)).split(' ').filter(Boolean);
  if (words.length <= n) return words.join(' ');
  return words.slice(0, n).join(' ').replace(/[\s.,;:]+$/, '') + ELLIPSIS;
}

/**
 * The words of a file's name, without its folder or extension ("estimate-table.js" is "estimate table"), or '' when
 * the name is not a few plain words.
 * @param {unknown} file a path or a name
 * @returns {string}
 */
function fileWords(file) {
  const base = str(file).split(/[\\/]+/).filter(Boolean).pop() || '';
  const stem = base.replace(/\.[A-Za-z0-9]{1,6}$/, '');
  const words = stem.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[\s._-]+/).filter(Boolean).map(w => w.toLowerCase());
  if (!words.length || words.length > NAME_WORDS || !words.every(w => /^[a-z]+$/.test(w))) return '';
  const said = words.join(' ');
  return said.length <= NAME_CHARS && !looksSecret(said) ? said : '';
}

// Words that may show: plain words with no secret, path or code (lib/redact.js safeText), a file named by its words.
function plainWords(text) {
  const safe = safeText(copy.plain(str(text)), SAFE_CHARS);
  return oneLine(safe.replace(FILE_TOKEN, m => fileWords(m))).replace(/[\s.:;,]+$/, '');
}

function regularPast(w) {
  if (w.endsWith('e')) return `${w}d`;
  if (/[^aeiou]y$/.test(w)) return `${w.slice(0, -1)}ied`;
  if (DOUBLES.has(w)) return `${w}${w.slice(-1)}ed`;
  return `${w}ed`;
}

// The past of an -ing word: "running" is "ran", "updating" "updated", "stopping" "stopped", "copying" "copied".
function ingPast(w) {
  const stem = w.slice(0, -3);
  const single = /([^aeiou])\1$/.test(stem) ? stem.slice(0, -1) : stem;
  const hit = own(IRREGULAR, single) || own(IRREGULAR, `${stem}e`);
  if (hit) return hit;
  return /[^aeiou]y$/.test(stem) ? `${stem.slice(0, -1)}ied` : `${stem}ed`;
}

function pastOf(word) {
  const w = word.toLowerCase();
  const hit = own(IRREGULAR, w);
  if (hit) return hit;
  if (VERBS.has(w)) return regularPast(w);
  if (w.length >= 5 && w.endsWith('ing') && !NOT_ING.has(w)) return ingPast(w);
  return '';
}

/**
 * A description of a step with its first word in the past when that word is a verb ("Run the tests" is "Ran the
 * tests"); other words stay as they are. The first letter is a capital.
 * @param {unknown} text
 * @returns {string}
 */
function pastTense(text) {
  const words = oneLine(str(text)).split(' ').filter(Boolean);
  if (!words.length) return '';
  const past = pastOf(words[0]);
  return upperFirst([past || words[0], ...words.slice(1)].join(' '));
}

function shellStep(ev) {
  const said = plainWords(ev.say);
  const generic = !said || /^running a (?:powershell )?command$|^watching a command$/i.test(said);
  const base = generic ? own(SHELL_FALLBACK, ev.tool) || SHELL_FALLBACK.Bash : fewWords(pastTense(said));
  return { kind: 'shell', key: `shell:${base}`, base, name: '', doing: generic ? '' : fewWords(upperFirst(said)) };
}

function mcpStep(tool) {
  const server = plainWords(tool.split('__')[1] || '').replace(/[-_]+/g, ' ');
  const base = fewWords(server, NAME_WORDS) || 'a connector';
  return { kind: 'mcp', key: `mcp:${base}`, base, name: '', doing: '' };
}

/**
 * What a main-agent tool call shows as in the feed: its kind, the key that runs of it fold by, and its words; null
 * for the calls other lines show (the plan, a question, an agent, a workflow) and for tools it does not name.
 * @param {{tool?: string, say?: string, files?: string[]}} ev an event line (formats.md "Hook event line")
 * @returns {{kind: string, key: string, base: string, name: string, doing: string}|null}
 */
function stepOf(ev) {
  const tool = str(ev && ev.tool);
  if (tool.startsWith('mcp__')) return mcpStep(tool);
  const kind = own(STEP_TOOLS, tool);
  if (!kind) return null;
  if (kind === 'shell') return shellStep(ev);
  const name = kind === 'edit' || kind === 'write' ? fileWords(list(ev.files)[0]) : '';
  return { kind, key: kind, base: '', name, doing: '' };
}

// A file or files by name: "the estimate table" when one named file, else counted.
function filesSaid(verb, names, n) {
  const named = new Set(list(names).filter(Boolean));
  const unnamed = list(names).filter(x => !x).length;
  if (named.size === 1 && !unnamed) return `${verb} the ${[...named][0]}`;
  const total = Math.max(named.size + unnamed, 1, Math.min(count(n), 1));
  return total === 1 ? `${verb} a file` : `${verb} ${total} files`;
}

const times = (base, n) => (n > 1 ? `${base} ${n} times` : base);

/**
 * A finished run of n calls of one kind, in the past.
 * @param {{kind: string, base?: string}} step what stepOf gave
 * @param {number} n how many calls the run holds
 * @param {string[]} names the files' words, one for each call, for edits and writes
 * @returns {string}
 */
function stepText(step, n, names) {
  const k = Math.max(1, Math.floor(count(n)) || 1);
  const said = {
    read: () => (k === 1 ? 'Read a file' : `Read ${k} files`),
    write: () => filesSaid('Wrote', names, k),
    edit: () => filesSaid('Edited', names, k),
    search: () => times('Searched the files', k),
    web: () => (k === 1 ? 'Read a web page' : `Read ${k} web pages`),
    websearch: () => times('Searched the web', k),
    shell: () => times(str(step.base) || SHELL_FALLBACK.Bash, k),
    mcp: () => times(`Used ${str(step.base) || 'a connector'}`, k),
    skill: () => times('Used a skill', k),
  };
  const fn = own(said, str(step && step.kind));
  return fn ? fn() : '';
}

/**
 * A run still going, in the present: what the drop at the bottom of the feed says beside it.
 * @param {{kind: string, base?: string, doing?: string}} step
 * @param {number} n
 * @param {string[]} names
 * @returns {string}
 */
function doingText(step, n, names) {
  const one = Math.floor(count(n)) <= 1;
  const named = new Set(list(names).filter(Boolean));
  const doing = {
    read: () => (one ? 'Reading a file' : 'Reading files'),
    write: () => (named.size === 1 ? `Writing the ${[...named][0]}` : 'Writing files'),
    edit: () => (named.size === 1 ? `Editing the ${[...named][0]}` : one ? 'Editing a file' : 'Editing files'),
    search: () => 'Searching the files', web: () => 'Reading a web page', websearch: () => 'Searching the web',
    shell: () => str(step.doing) || 'Running a command', mcp: () => `Using ${str(step.base) || 'a connector'}`, skill: () => 'Using a skill',
  };
  const fn = own(doing, str(step && step.kind));
  return fn ? fn() : '';
}

/**
 * A helper's label from what it was asked: its own words, never the generic ones the steps use.
 * @param {unknown} say a satellite's say
 * @returns {string}
 */
function labelOf(say) {
  const said = plainWords(str(say).replace(HELPER_PREFIX, ''));
  return said && !GENERIC_LABELS.has(said.toLowerCase()) ? fewWords(said) : '';
}

// ---------- a turn's summary ----------

const FENCE = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\1[^\n]*|$)/gm;
const DROPPED_LINE = /^\s*(?:[-*+]\s|\d+[.)]\s|#{1,6}\s|>|\||\*\*[^*]+\*\*:?\s*$)/;
const CODE_SPAN = /`([^`\n]+)`/g;
const BROKEN = '\u0000';

// A code span is its file's words when it names a file, else it breaks its sentence, which then goes whole.
function spanWords(body) {
  const words = /^[\w.\\/:-]+\.[A-Za-z0-9]{1,6}$/.test(body.trim()) ? fileWords(body) : '';
  return words || BROKEN;
}

function proseOf(text) {
  const lines = str(text).replace(/\r\n?/g, '\n').replace(FENCE, '\n').split('\n').filter(l => l.trim() && !DROPPED_LINE.test(l));
  return oneLine(lines.join(' ')
    .replace(CODE_SPAN, (m, body) => spanWords(body))
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, BROKEN)
    .replace(/(\*\*|__)(.+?)\1/g, '$2').replace(/(^|\W)[*_](\S[^*_]*?)[*_](?=\W|$)/g, '$1$2').replace(/[*_~]{2,}/g, ''));
}

function cleanSentence(s) {
  if (s.includes(BROKEN) || looksSecret(s) || looksLikeCode(s)) return '';
  const words = oneLine(stripPaths(s).replace(FILE_TOKEN, m => fileWords(m))).replace(/\s+([.,;:?])/g, '$1');
  return /\p{L}{2}/u.test(words) ? upperFirst(words) : '';
}

/**
 * A turn's summary from Claude Code's last message for it: its first one or two plain sentences, at most about 25
 * words, with code blocks, code, markdown, links, lists, headings, tables and paths taken out, and the copy rules
 * (lib/copy.js) applied. A sentence that held code or a secret is left out whole. '' when nothing plain is left.
 * @param {unknown} text
 * @returns {string}
 */
function summarize(text) {
  const prose = copy.plain(proseOf(text));
  const sentences = prose.split(/(?<=[.?!])\s+/).map(cleanSentence).filter(Boolean);
  const picked = [];
  for (const s of sentences) {
    const used = picked.join(' ').split(' ').filter(Boolean).length;
    const words = s.split(' ').length;
    if (!picked.length && words > SUMMARY_WORDS) return s.split(' ').slice(0, SUMMARY_WORDS).join(' ').replace(/[\s.,;:]+$/, '') + ELLIPSIS;
    if (picked.length >= SUMMARY_SENTENCES || used + words > SUMMARY_WORDS) break;
    picked.push(s);
  }
  return picked.join(' ');
}

/**
 * The time and tokens a turn took, as measurements: "4 min · 18.4k tokens", "42 s", or '' when neither is known.
 * @param {unknown} ms
 * @param {unknown} tokens
 * @returns {string}
 */
function metaOf(ms, tokens) {
  const s = Math.round(count(ms) / THOUSAND);
  const n = Math.floor(count(tokens));
  const time = s <= 0 ? '' : s < MINUTE_S ? `${s} s` : `${Math.round(s / MINUTE_S)} min`;
  const tok = !n ? '' : n < THOUSAND ? `${n} tokens` : n < MILLION ? `${(n / THOUSAND).toFixed(1)}k tokens` : `${(n / MILLION).toFixed(1)}M tokens`;
  return [time, tok].filter(Boolean).join(SEP);
}

module.exports = { fewWords, fileWords, pastTense, stepOf, stepText, doingText, labelOf, summarize, metaOf, plainWords, WORDS_MAX };
