'use strict';
// The words of the Plain feed (lib/plain-feed.js), in as few words as they can be: a main-agent tool call sorted into a
// kind and said in the past once it finished ("Read 6 files", "Edited the estimate table", "Ran the tests"), or in the
// present while it runs; a helper's label; a turn's summary from Claude Code's last message; and the measurement line
// under it. Never a command, a path, a pattern or code: every text is judged by lib/redact.js, a file is named only by
// the words of its name, a web address by its host, numbers stay whole, and a sentence that held code, a pattern or a
// query string is left out whole. A step that did not finish says so (failText). Rule-based, with no model call, and
// linear in what it reads. Pure.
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
  sell: 'sold',
});
const VERBS = new Set(['add', 'apply', 'ask', 'call', 'capture', 'change', 'check', 'clean', 'clear', 'clone', 'close', 'commit', 'compare',
  'compile', 'confirm', 'convert', 'copy', 'count', 'create', 'debug', 'delete', 'deploy', 'describe', 'detect', 'diff', 'discard', 'display',
  'download', 'drop', 'echo', 'edit', 'ensure', 'examine', 'execute', 'explore', 'export', 'extract', 'fetch', 'filter', 'fix', 'format',
  'gather', 'generate', 'grep', 'identify', 'import', 'initialize', 'inspect', 'install', 'invoke', 'kill', 'launch', 'lint', 'list', 'load',
  'locate', 'log', 'look', 'mark', 'match', 'measure', 'merge', 'monitor', 'move', 'navigate', 'note', 'open', 'pack', 'package', 'parse',
  'patch', 'pin', 'ping', 'plan', 'poll', 'prepare', 'preview', 'print', 'probe', 'process', 'propose', 'prune', 'publish', 'pull', 'push', 'query',
  'rebase', 'record', 'refresh', 'register', 'release', 'reload', 'remove', 'rename', 'render', 'repair', 'replace', 'report', 'request',
  'resolve', 'restart', 'restore', 'resume', 'retry', 'revert', 'review', 'rotate', 'sample', 'save', 'scan', 'schedule', 'search', 'seed',
  'serve', 'ship', 'show', 'sign', 'simulate', 'skip', 'sort', 'squash', 'stage', 'start', 'stash', 'step', 'stop', 'submit', 'summarize',
  'switch', 'sync', 'tag', 'tail', 'test', 'toggle', 'touch', 'trace', 'track', 'translate', 'trigger', 'trim', 'try', 'type', 'uninstall',
  'unlock', 'unpack', 'unstage', 'unzip', 'update', 'upgrade', 'upload', 'use', 'validate', 'verify', 'view', 'visit', 'wait', 'walk',
  'warm', 'watch', 'wrap', 'zip']);
// Verbs that double their last letter before -ed and -ing; the irregular ones only before -ing.
const DOUBLES = new Set(['commit', 'drop', 'grep', 'log', 'pin', 'plan', 'scan', 'ship', 'skip', 'step', 'stop', 'submit', 'tag', 'trim', 'wrap',
  'zip', 'run', 'rerun', 'get', 'set', 'reset', 'put', 'cut', 'begin', 'spin', 'win', 'shut', 'split', 'upset']);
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

// ---------- one word at a time: numbers stay, a web address is its host, a file its words, a pattern breaks ----------
const TOKEN_MAX = 200;                                          // a longer run with no space is no word
const NUMBER = /^[$€£]?[+-]?\d[\d,]*(?:\.\d+)*%?$|^v\d+(?:\.\d+)+$/i; // money, counts, decimals, percentages, versions
const PATTERN = /[*|^]|\$(?![\d.,])|\\[bdswBDSW]|\(\?|\?\w*=/;      // a glob, a regex or a query string
const SCHEME = /^[a-z][a-z0-9+.-]{0,15}:\/\//i;
const FILE_NAME = /^[\w.\\/:-]+$/;
const EXT = /^[A-Za-z][A-Za-z0-9]{0,5}$/;
const LABEL = /^[a-z0-9-]{1,63}$/i;
// Ends of web addresses as people write them; ambiguous ones that are mostly files (md, sh, py, rs, js, ts) are left out.
const TLDS = new Set(['com', 'org', 'net', 'io', 'dev', 'app', 'ai', 'co', 'us', 'uk', 'ca', 'de', 'fr', 'eu', 'edu', 'gov', 'me', 'xyz',
  'info', 'biz', 'tv', 'cloud', 'site', 'tech', 'gg', 'fm', 'ly', 'page', 'live', 'so']);
const LEAD = new Set(['(', '"', "'", '[']);
const TRAIL = new Set([')', '"', "'", ']', '.', ',', ';', ':', '!', '?']);

const isDomain = s => { const labels = s.split('.'); return labels.length >= 2 && labels.every(l => LABEL.test(l)) && TLDS.has(labels[labels.length - 1].toLowerCase()); };

// The host of a web address ("https://app.example.com/jobs?x=1" is "app.example.com"), or '' when it is none.
function hostOf(core) {
  const rest = SCHEME.test(core) ? core.replace(SCHEME, '') : /^www\./i.test(core) || isDomain(core.split('/')[0]) ? core : '';
  const host = rest.split(/[/?#]/)[0].split('@').pop();
  return host && isDomain(host) ? host : '';
}

// One word as it may show: null breaks what holds it (a pattern, a query string, a run too long to be a word).
function wordOut(core) {
  if (NUMBER.test(core)) return core;
  if (SCHEME.test(core) || /^www\./i.test(core) || /^[\w.-]+\.[a-z]{2,}\//i.test(core)) return hostOf(core) || null;
  if (PATTERN.test(core)) return null;
  if (isDomain(core)) return core;
  const dot = core.lastIndexOf('.');
  return dot > 0 && EXT.test(core.slice(dot + 1)) && FILE_NAME.test(core) ? fileWords(core) : core;
}

function tokenOut(tok) {
  if (tok.length > TOKEN_MAX) return null;
  let a = 0, b = tok.length;
  while (a < b && LEAD.has(tok[a])) a += 1;
  while (b > a && TRAIL.has(tok[b - 1])) b -= 1;
  if (a === b) return tok;
  const said = wordOut(tok.slice(a, b));
  return said === null ? null : tok.slice(0, a) + said + tok.slice(b);
}

/**
 * Text with each word as it may show: numbers and web hosts whole, a file named by its words, and null when a word is a
 * pattern, a query string or a run too long to be a word. Linear in the text's length.
 * @param {string} text
 * @returns {string|null}
 */
function rewrite(text) {
  const parts = str(text).split(/(\s+)/);
  const out = [];
  for (const part of parts) {
    const said = /^\s*$/.test(part) ? part : tokenOut(part);
    if (said === null) return null;
    out.push(said);
  }
  return out.join('');
}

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
  const said = safe ? rewrite(safe) : '';
  return said ? oneLine(said).replace(/[\s.:;,]+$/, '') : '';
}

function regularPast(w) {
  if (w.endsWith('e')) return `${w}d`;
  if (/[^aeiou]y$/.test(w)) return `${w.slice(0, -1)}ied`;
  if (DOUBLES.has(w)) return `${w}${w.slice(-1)}ed`;
  return `${w}ed`;
}

// The past of an -ing word: "running" is "ran", "telling" "told", "updating" "updated", "stopping" "stopped", "copying"
// "copied". A stem that ends in a double letter is looked up whole first ("tell"), then with one letter ("run").
function ingPast(w) {
  const stem = w.slice(0, -3);
  const single = /([^aeiou])\1$/.test(stem) ? stem.slice(0, -1) : stem;
  const hit = own(IRREGULAR, stem) || own(IRREGULAR, single) || own(IRREGULAR, `${stem}e`);
  if (hit) return hit;
  return /[^aeiou]y$/.test(stem) ? `${stem.slice(0, -1)}ied` : `${stem}ed`;
}

// A verb compound ("type-check", "re-run") changes its last part.
function byLastPart(word, fn) {
  const at = word.lastIndexOf('-');
  if (at <= 0) return fn(word);
  const last = fn(word.slice(at + 1));
  return last ? `${word.slice(0, at + 1).toLowerCase()}${last}` : '';
}

function pastOf(word) {
  return byLastPart(word, part => {
    const w = part.toLowerCase();
    const hit = own(IRREGULAR, w);
    if (hit) return hit;
    if (VERBS.has(w)) return regularPast(w);
    if (w.length >= 5 && w.endsWith('ing') && !NOT_ING.has(w)) return ingPast(w);
    return '';
  });
}

const isIng = w => w.length >= 5 && w.toLowerCase().endsWith('ing') && !NOT_ING.has(w.toLowerCase());
const isVerb = w => VERBS.has(w) || Boolean(own(IRREGULAR, w));
const PAST_BASE = Object.freeze(Object.fromEntries(Object.entries(IRREGULAR).filter(([b, p]) => b !== p).map(([b, p]) => [p, b])));

// The base of a verb said in the past ("told" is "tell", "stopped" "stop", "closed" "close"), or '' for a word that is
// not one. Steps said in the past (the main orb's hubctl.js calls, lib/step-words.js) are said in the present this way,
// and after "Could not".
function baseOfPast(word) {
  return byLastPart(word, part => {
    const w = part.toLowerCase();
    if (isVerb(w)) return '';
    const hit = own(PAST_BASE, w);
    if (hit || !w.endsWith('ed')) return hit || '';
    const stem = w.slice(0, -2);
    const tries = [stem, `${stem}e`, /([^aeiou])\1$/.test(stem) ? stem.slice(0, -1) : '', w.endsWith('ied') ? `${w.slice(0, -3)}y` : ''];
    return tries.find(x => x && VERBS.has(x)) || '';
  });
}

// A text with its first word in the base when it was said in the past ("Told Fable 2" is "tell Fable 2"); else as given.
function baseFirst(text) {
  const words = oneLine(str(text)).split(' ').filter(Boolean);
  const base = words.length ? baseOfPast(words[0]) : '';
  return base ? [base, ...words.slice(1)].join(' ') : words.join(' ');
}

// The -ing word of a verb ("run" is "running", "make" "making"), or '' for a word that is not one.
function ingOf(word) {
  return byLastPart(word, part => {
    const w = part.toLowerCase();
    if (isIng(w)) return w;
    if (!isVerb(w)) return '';
    if (DOUBLES.has(w)) return `${w}${w.slice(-1)}ing`;
    return /[^eoy]e$/.test(w) ? `${w.slice(0, -1)}ing` : `${w}ing`;
  });
}

// A description with its first word in the present ("Run the tests" is "Running the tests", "Told Fable 2" "Telling
// Fable 2"); else as it was given.
function presentTense(text) {
  const words = oneLine(str(text)).split(' ').filter(Boolean);
  const base = words.length ? baseOfPast(words[0]) : '';
  const ing = words.length ? ingOf(words[0]) || (base ? ingOf(base) : '') : '';
  return upperFirst(ing ? [ing, ...words.slice(1)].join(' ') : words.join(' '));
}

// The first letter small, unless the first word is a short form in capitals ("AWS").
const lowerFirst = s => (s && !/^.[A-Z0-9]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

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
  return { kind: 'shell', key: `shell:${base}`, base, name: '', doing: generic ? '' : fewWords(presentTense(said)), plain: generic ? '' : fewWords(upperFirst(said)) };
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

// One call of a step as a verb and its object, small: "read a file", "edit the estimate table", "deploy to prod".
function phraseOf(step, names) {
  const kind = str(step.kind), named = new Set(list(names).filter(Boolean)), one = named.size === 1 ? [...named][0] : '';
  if (kind === 'shell') return step.plain ? lowerFirst(baseFirst(step.plain)) : step.base === SHELL_FALLBACK.PowerShell ? 'run a PowerShell command' : 'run a command';
  if (kind === 'mcp') return `use ${str(step.base) || 'a connector'}`;
  const phrases = { read: 'read a file', write: one ? `write the ${one}` : 'write a file', edit: one ? `edit the ${one}` : 'edit a file',
    search: 'search the files', web: 'read a web page', websearch: 'search the web', skill: 'use a skill' };
  return own(phrases, kind) || '';
}

/**
 * A step that did not finish, said as it ended: "Could not deploy to prod" (failed), "Not allowed to edit the estimate
 * table" (denied), "Stopped running the tests" (stopped by the person or the end of Claude Code). Never as if it worked.
 * @param {{kind: string, base?: string, plain?: string, doing?: string}|null} step what stepOf gave
 * @param {'fail'|'denied'|'intr'} how
 * @param {number} n how many calls the line holds
 * @param {string[]} names the files' words
 * @returns {string}
 */
function failText(step, how, n, names) {
  if (!step || typeof step !== 'object') return '';
  if (how === 'intr') {
    const doing = doingText(step, n, names), first = doing.split(' ')[0] || '';
    if (isIng(first)) return `Stopped ${lowerFirst(doing)}`;
    return doing ? `Stopped: ${doing}` : 'Stopped';
  }
  const phrase = phraseOf(step, names);
  if (!phrase) return '';
  return how === 'denied' ? `Not allowed to ${phrase}` : `Could not ${phrase}`;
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

const REPLY_MAX = 20000;          // the most of a reply read for its summary
const PROSE_MAX = 4000;           // the most of its prose split into sentences: two short ones are all it needs
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const DROPPED_LINE = /^\s*(?:[-*+]\s|\d+[.)]\s|#{1,6}\s|>|\||\*\*[^*]{1,200}\*\*:?\s*$)/;
const BREAK_LINE = /^ {0,3}(?:(?:[-*_] *){3,}|=+)\s*$/;
const HEADING_WORDS = 3;          // a line this short with no stop, digit or dot is a heading ("Shipped", "Worth knowing")
const CODE_SPAN = /`([^`\n]{1,300})`/g;
const BROKEN = '\u0000';
const ENDED = /[.?!]["')\]]*$/;
const SHORT_FORMS = Object.freeze({ 'e.g': 'for example', 'i.e': 'that is' });

// The lines outside code blocks: a fence opens a block that its own marker closes, or the end of the text.
function unfenced(lines) {
  const out = [];
  let fence = '';
  for (const line of lines) {
    const m = FENCE_OPEN.exec(line);
    if (fence) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.slice(m[0].length).trim()) fence = '';
    } else if (m) fence = m[1];
    out.push(fence || m ? '' : line);
  }
  return out;
}

const goesOn = l => /^\s*[a-z]/.test(str(l));
// A short line with no stop, digit or dot, that the next line does not carry on: a heading ("Shipped", "Worth knowing").
const isHeading = (l, next) => !ENDED.test(l) && !/[\d.]/.test(l) && l.trim().split(/\s+/).length <= HEADING_WORDS && !goesOn(next);
const isDropped = (l, next) => !l.trim() || DROPPED_LINE.test(l) || BREAK_LINE.test(l) || /:\s*$/.test(l) || isHeading(l, next);
const asSentence = u => (ENDED.test(u) ? u : `${u.replace(/[\s,;:]+$/, '')}.`);

// Each kept line ends as a sentence of its own, unless the next one starts small (a sentence wrapped over two lines).
function proseLines(text) {
  const lines = unfenced(str(text).slice(0, REPLY_MAX).replace(/\r\n?/g, '\n').split('\n'));
  const units = [];
  let open = false, size = 0;
  for (let i = 0; i < lines.length && size <= PROSE_MAX; i += 1) {
    if (isDropped(lines[i], lines[i + 1])) { open = false; continue; }
    const l = lines[i].trim().slice(0, PROSE_MAX);
    size += l.length;
    if (open && goesOn(l)) units[units.length - 1] = `${units[units.length - 1]} ${l}`;
    else units.push(l);
    open = !ENDED.test(l);
  }
  return units.map(asSentence);
}

// A code span is its file's words when it names a file, else it breaks its sentence, which then goes whole.
function spanWords(body) {
  const words = /^[\w.\\/:-]+\.[A-Za-z0-9]{1,6}$/.test(body.trim()) ? fileWords(body) : '';
  return words || BROKEN;
}

function unmarked(unit) {
  return unit
    .replace(CODE_SPAN, (m, body) => spanWords(body))
    .replace(/!?\[([^\]\n]{0,200})\]\([^)\n]{0,500}\)/g, '$1')
    .replace(/(\*\*|__)([^\n]{1,300}?)\1/g, '$2').replace(/(^|\W)[*_](\S[^*_\n]{0,300}?)[*_](?=\W|$)/g, '$1$2').replace(/[*_~]{2,}/g, '')
    .replace(/,?\s*\b(e\.g|i\.e)\.,?(?=\s)/gi, (m, w, at) => (at ? `, ${SHORT_FORMS[w.toLowerCase()]}` : upperFirst(SHORT_FORMS[w.toLowerCase()])));
}

// The prose, cut after its last whole sentence when it runs past PROSE_MAX.
function proseOf(text) {
  const all = proseLines(text).map(unmarked).join(' ');
  if (all.length <= PROSE_MAX) return oneLine(all);
  const cut = all.slice(0, PROSE_MAX), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return oneLine(end > 0 ? cut.slice(0, end + 1) : cut);
}

function cleanSentence(s) {
  if (s.includes(BROKEN) || /\S{201}/.test(s) || looksSecret(s) || looksLikeCode(s)) return '';
  const rewritten = rewrite(stripPaths(s));
  if (rewritten === null) return '';
  const words = oneLine(rewritten).replace(/\s+([.,;:?])/g, '$1');
  return /\p{L}{2}/u.test(words) ? upperFirst(words) : '';
}

/**
 * A turn's summary from Claude Code's last message for it: its first one or two plain sentences, at most about 25
 * words, with code blocks, code, markdown, links, lists, headings, tables and paths taken out, a web address as its
 * host, and the copy rules (lib/copy.js) applied. Each line of the message is a sentence of its own. A sentence that held
 * code, a pattern or a secret is left out whole. '' when nothing plain is left. Bounded: it reads at most the first
 * 20 KB of the message and stops at the second sentence it keeps.
 * @param {unknown} text
 * @returns {string}
 */
function summarize(text) {
  const prose = copy.plain(proseOf(text));
  const picked = [];
  let used = 0;
  for (const raw of prose.split(/(?<=[.?!])\s+/)) {
    const s = cleanSentence(raw);
    if (!s) continue;
    const n = s.split(' ').length;
    if (!picked.length && n > SUMMARY_WORDS) return s.split(' ').slice(0, SUMMARY_WORDS).join(' ').replace(/[\s.,;:]+$/, '') + ELLIPSIS;
    if (used + n > SUMMARY_WORDS) break;
    picked.push(s);
    used += n;
    if (picked.length >= SUMMARY_SENTENCES) break;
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

module.exports = { fewWords, fileWords, pastTense, presentTense, stepOf, stepText, doingText, failText, labelOf, summarize, metaOf, plainWords, rewrite, WORDS_MAX };
