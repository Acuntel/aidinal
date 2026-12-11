// page-safe
// The Plain face of an orb, built only from the status the status part sends (evt 'status', formats.md "The status an
// orb publishes") and the meter Claude Code's status line keeps (meter.json): what it is doing in words, the step of
// its plan, what it has done, its tokens and minutes, and its helpers counted. Never a countdown: no limits, resets or
// money. Also when the face shows the real terminal instead, which links may open, how the box's words go to Claude
// Code, and that opening an orb starts Claude Code only the first time. Every function is a pure function of data.
// The words a model wrote go through lib/copy.js plain(), so in a page /x/copy.js loads first; this is then
// window.AidinalPlainModel. Node loads it with require.
(function expose(root, build) {
  'use strict';
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  const fromPage = root && typeof root.AidinalCopy === 'object' ? root.AidinalCopy : null;
  const copy = fromPage || (hasModule && typeof require === 'function' ? require('./copy.js') : null);
  if (!copy) throw new Error('The Plain view needs /x/copy.js, so load it first.');
  const api = build(copy);
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPlainModel = api;
}(typeof globalThis === 'object' ? globalThis : this, function build(copy) {
  'use strict';

  const STATES = Object.freeze(['idle', 'working', 'done', 'question', 'keys', 'failed']);
  const TONES = Object.freeze({ idle: 'idle', working: 'working', done: 'done', question: 'waiting', keys: 'waiting', failed: 'waiting' });
  // What the face says when no words of the orb's own fit: each a full sentence.
  const HEADINGS = Object.freeze({
    idle: 'It is ready for you.', working: 'It is working.', done: 'It is done.',
    question: 'It has a question for you.', keys: 'It needs you in the terminal.', failed: 'It stopped.',
  });
  const SAYS = Object.freeze({
    keys: 'Claude Code is waiting for you to choose in the terminal.',
    question: 'Claude Code has a question for you.',
    failed: 'Claude Code stopped with an error.',
  });
  const DONE_SHOWN = 8;
  const OPTIONS_SHOWN = 10;
  const SEP = ' · ';
  // A failure that only the terminal can answer: signing in again (lib/status.js FAIL_TEXT.auth).
  const SIGN_IN = /\bsign in\b/i;
  const VIEWS = Object.freeze(['plain', 'terminal']);

  // ---------- links ----------
  const MAX_LINK = 4096;
  // The only kinds of file a link opens: pages, pictures, PDFs and text, which their programs show and never run. Any
  // other kind may run something when Windows opens it, through whatever this computer has installed for it (a .sh
  // through Git Bash, a .py through Python, an Office file with macros), so it is refused, one no list names included.
  const OPEN_TYPES = Object.freeze(['.html', '.htm', '.pdf', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.txt', '.md', '.json', '.log']);
  const WHY = Object.freeze({
    none: 'That is not a link Covort can open.',
    long: 'That link is too long to open.',
    kind: 'Only web links and files on this computer open from an orb.',
    web: 'That web link has no address to open.',
    away: 'Files on other computers do not open from an orb.',
    where: 'That file link does not name a file on this computer.',
    type: 'Only pages, pictures, PDFs and text files open from an orb.',
    missing: 'That file is not there, so there is nothing to open.',
    look: 'Covort could not look for that file.',
  });

  // ---------- sending ----------
  const MAX_SEND = 200000;
  // The Enter follows the pasted words after this long, so Claude Code takes the paste first.
  const ENTER_AFTER_MS = 150;
  const NOTHING = 'There is nothing to send yet.';
  const TOO_LONG = 'That is too long to send at once, so send it in parts.';
  // Pasted words keep tabs and new lines; any other control would act as a key press inside the paste (ESC[201~ ends a
  // bracketed paste early), and the line separators and bidi controls hide what is sent. The set parts/20-status.js
  // TYPED_CONTROLS strips before its own paste.
  const PASTE_CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u{2028}\u{2029}\u{202a}-\u{202e}\u{2066}-\u{2069}]/gu;

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const str = v => (typeof v === 'string' ? v : '');
  const count = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  const oneLine = text => text.replace(/\s+/g, ' ').trim();
  const plainLine = v => oneLine(copy.plain(str(v)));
  const upperFirst = s => s.charAt(0).toUpperCase() + s.slice(1);
  const withCommas = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const counted = (n, one, many) => (n ? `${withCommas(n)} ${n === 1 ? one : many}` : '');

  /**
   * Words made into one full sentence by the copy rules: a capital first and a period or question mark last. A
   * trailing ellipsis or pause is no ending. When the words cannot be one, the fallback sentence is used.
   * @param {unknown} text
   * @param {string} fallback a full sentence
   * @returns {string}
   */
  function sentence(text, fallback) {
    const said = plainLine(text);
    if (!said) return fallback;
    if (copy.isFullSentence(said)) return said;
    const ended = upperFirst(said.replace(/(?:\.{2,}|[\s,;:…])+$/u, ''));
    const whole = /[.?]$/.test(ended) ? ended : `${ended}.`;
    return copy.isFullSentence(whole) ? whole : fallback;
  }

  // ---------- the counts line, as lib/status.js countsLine words it ----------

  /**
   * '1 shell running', '3 running, 2 done' (agents only), '2 agents and 1 shell running, 3 done'. The same words as
   * lib/status.js countsLine, which pages cannot load.
   * @param {{agents?: {running: number, done: number}, shells?: {running: number, done: number}}} c
   * @returns {string}
   */
  function countsLine(c) {
    const n = (g, k) => (isObj(c) && isObj(c[g]) && Number.isFinite(c[g][k]) ? c[g][k] : 0);
    const [ar, ad, sr, sd] = [n('agents', 'running'), n('agents', 'done'), n('shells', 'running'), n('shells', 'done')];
    const bare = sr + sd === 0;
    const word = (k, one, many) => (k === 1 ? one : many);
    const phrase = (a, sh) => [a ? (bare ? `${a}` : `${a} ${word(a, 'agent', 'agents')}`) : '', sh ? `${sh} ${word(sh, 'shell', 'shells')}` : '']
      .filter(Boolean).join(' and ');
    if (ar + sr) return [`${phrase(ar, sr)} running`, ad + sd ? `${ad + sd} done` : ''].filter(Boolean).join(', ');
    return ad + sd ? `${phrase(ad, sd)} done` : '';
  }

  // ---------- view ----------

  const stateOf = status => (isObj(status) && STATES.includes(status.state) ? status.state : 'idle');

  function stepOf(step) {
    if (!isObj(step) || !Number.isFinite(step.n) || !Number.isFinite(step.of) || step.of < 1) return null;
    const of = Math.floor(step.of), n = Math.min(Math.max(0, Math.floor(step.n)), of);
    return { n, of, text: `step ${n} of ${of}`, label: `Step ${n} of ${of}` };
  }

  // The meter file as lib/statusline.js writes it, or null.
  function tokensOf(meter) {
    if (!isObj(meter) || meter.v !== 1 || !isObj(meter.tokens)) return null;
    const { in: given, out } = meter.tokens;
    const ok = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
    return ok(given) && ok(out) ? Math.floor(given + out) : null;
  }

  function waitWords(status, state) {
    const waiting = status.waiting === 'keys' || state === 'keys' ? 'keys' : status.waiting === 'question' || state === 'question' ? 'question' : '';
    const failure = str(status.mainFailed) || (state === 'failed' ? str(status.failed) : '');
    if (waiting === 'keys') return SAYS.keys;
    if (waiting === 'question') return sentence(status.question, SAYS.question);
    return failure ? sentence(failure, SAYS.failed) : '';
  }

  function headingOf(status, state) {
    if (state !== 'working') return HEADINGS[state];
    return plainLine(status.doing) || HEADINGS.working;
  }

  /**
   * The Plain face of one orb.
   * @param {object|null} status the status as the status part sends it (without local)
   * @param {object|null} [meter] meter.json as lib/statusline.js writes it
   * @returns {{state: string, tone: string, name: string, model: string, heading: string, say: string, question: string,
   *   options: string[], step: ({n: number, of: number, text: string, label: string}|null), done: string[], counts: string,
   *   tokens: number, minutes: number, used: string, meter: string}} used is what it used so far (tokens and minutes),
   *   the meter that and the step
   */
  function view(status, meter) {
    const s = isObj(status) ? status : {};
    const state = stateOf(status);
    const model = plainLine(isObj(s.model) ? s.model.name : '');
    const step = stepOf(s.step);
    const metered = tokensOf(meter);
    const tokens = metered === null ? count(s.tokens) : metered;
    const minutes = count(s.minutes);
    const asked = s.waiting === 'question' || state === 'question';
    const used = [counted(tokens, 'token', 'tokens'), counted(minutes, 'minute', 'minutes')].filter(Boolean).join(SEP);
    return {
      state, tone: TONES[state], name: plainLine(s.name) || model, model,
      heading: headingOf(s, state), say: waitWords(s, state),
      question: asked ? sentence(s.question, '') : '',
      options: asked && Array.isArray(s.options) ? s.options.map(plainLine).filter(Boolean).slice(0, OPTIONS_SHOWN) : [],
      step, done: (Array.isArray(s.done) ? s.done : []).map(plainLine).filter(Boolean).slice(-DONE_SHOWN),
      counts: countsLine(s.sats), tokens, minutes, used,
      meter: [used, step ? step.text : ''].filter(Boolean).join(SEP),
    };
  }

  // ---------- when the face shows the real terminal ----------

  const isFailedSignIn = s => SIGN_IN.test(str(s.mainFailed)) || (s.state === 'failed' && SIGN_IN.test(str(s.failed)));
  const isPicker = s => (s.waiting === 'question' || s.state === 'question') && Array.isArray(s.options) && s.options.length > 0;
  const atOf = s => (isObj(s) && Number.isFinite(s.at) ? s.at : 0);

  /**
   * Why the face should show the real terminal now, or '' when Plain can say everything: 'exit' (Claude Code ended),
   * 'starting' (started, and no hook line of this start yet: a trust question or a sign-in may be waiting), 'slash'
   * (a box message starting with / and no hook line since), 'auth' (it must sign in again), 'keys' (a permission or a
   * menu) or 'picker' (an AskUserQuestion picker). A question asked in words, a usage limit and a turn's error stay in
   * Plain words.
   * @param {object|null} status the status as the status part sends it
   * @param {{started?: boolean, ended?: boolean, startedAt?: number, slashAt?: number}} [facts] the page's own facts
   * @returns {string}
   */
  function wantsTerminal(status, facts) {
    const f = isObj(facts) ? facts : {};
    const s = isObj(status) ? status : {};
    const at = atOf(status);
    if (f.ended === true && f.started !== true) return 'exit';
    if (f.started === true && (!at || (Number.isFinite(f.startedAt) && at < f.startedAt))) return 'starting';
    if (Number.isFinite(f.slashAt) && f.slashAt > 0 && at < f.slashAt) return 'slash';
    if (isFailedSignIn(s)) return 'auth';
    if (s.waiting === 'keys' || s.state === 'keys') return 'keys';
    return isPicker(s) ? 'picker' : '';
  }

  /**
   * Which view the face shows. The person's choice (chosen) holds unless the terminal is wanted for a reason they have
   * not turned away from; switching back to Plain while it is wanted turns away from that reason until a new one comes.
   * @param {{chosen?: string, dismissed?: string}|null} state what the last answer gave
   * @param {string} reason wantsTerminal's answer
   * @param {{toggle?: boolean, set?: string}} [input] the person pressed the switch or Ctrl+Shift+T, or picked a view
   * @returns {{chosen: string, dismissed: string, shown: string}}
   */
  function choose(state, reason, input) {
    const s = isObj(state) ? state : {};
    const r = str(reason);
    const dismissed = r && s.dismissed === r ? r : '';
    const chosen = VIEWS.includes(s.chosen) ? s.chosen : 'plain';
    const forced = Boolean(r) && r !== dismissed;
    const before = forced ? 'terminal' : chosen;
    const i = isObj(input) ? input : {};
    const picked = i.toggle === true ? (before === 'terminal' ? 'plain' : 'terminal') : VIEWS.includes(i.set) ? i.set : '';
    if (!picked) return { chosen, dismissed, shown: before };
    const away = forced && picked === 'plain' ? r : dismissed;
    return { chosen: picked, dismissed: away, shown: r && r !== away ? 'terminal' : picked };
  }

  /**
   * Whether opening the orb starts Claude Code: only when it never ran here. After it ended (a failed exit above all)
   * the orb shows why, and Claude Code starts again only when the person asks: Restart, or Enter in the terminal.
   * @param {{started?: boolean, ended?: boolean}|null} facts
   * @returns {boolean}
   */
  function startsOnOpen(facts) {
    const f = isObj(facts) ? facts : {};
    return f.started !== true && f.ended !== true;
  }

  // ---------- links ----------

  const refuse = why => ({ ok: false, kind: '', target: '', path: '', why });
  const typeOf = name => { const at = name.lastIndexOf('.'); return at > 0 ? name.slice(at).toLowerCase() : ''; };
  const opensAsView = p => OPEN_TYPES.includes(typeOf(p.slice(Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/')) + 1)));

  // A file URL's path as Windows names it, or '' when it names no file on this computer's drives.
  function windowsPath(url) {
    let decoded;
    try { decoded = decodeURIComponent(url.pathname); } catch { return ''; }
    const m = /^\/([A-Za-z]:)(\/.*)$/.exec(decoded);
    if (!m || /[\0:<>"|?*]/.test(m[2])) return '';
    const p = (m[1].toUpperCase() + m[2]).replace(/\//g, '\\');
    return /[\\. ]$/.test(p) ? '' : p;
  }

  function fileLink(url, facts) {
    if (url.hostname) return refuse(WHY.away);
    const p = windowsPath(url);
    if (!p) return refuse(WHY.where);
    if (!opensAsView(p)) return refuse(WHY.type);
    if (typeof facts.exists !== 'function') return refuse(WHY.look);
    let real = p;
    try {
      if (!facts.exists(p)) return refuse(WHY.missing);
      if (typeof facts.realPath === 'function') real = str(facts.realPath(p));
    } catch { return refuse(WHY.look); }
    if (!real || !opensAsView(real)) return refuse(WHY.type);
    const clean = new URL(url.href);
    clean.search = '';
    clean.hash = '';
    return { ok: true, kind: 'file', target: clean.href, path: p, why: '' };
  }

  /**
   * Whether a link from the terminal may open, and what to open: http and https, and a file on this computer that is
   * there and is a page, a picture, a PDF or text (OPEN_TYPES, checked on the link and again where it leads).
   * @param {unknown} uri
   * @param {{exists?: (path: string) => boolean, realPath?: (path: string) => string}} [facts] the shell's own checks
   * @returns {{ok: boolean, kind: string, target: string, path: string, why: string}}
   */
  function linkOk(uri, facts) {
    if (typeof uri !== 'string' || !uri.trim()) return refuse(WHY.none);
    if (uri.length > MAX_LINK) return refuse(WHY.long);
    let url;
    try { url = new URL(uri.trim()); } catch { return refuse(WHY.none); }
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return url.hostname ? { ok: true, kind: 'web', target: url.href, path: '', why: '' } : refuse(WHY.web);
    }
    if (url.protocol === 'file:') return fileLink(url, isObj(facts) ? facts : {});
    return refuse(WHY.kind);
  }

  // ---------- sending the box ----------

  /**
   * Text as it may be pasted into Claude Code: line endings as new lines, and no control but tab and new line, so
   * nothing in it acts as a key press or ends the paste early.
   * @param {unknown} text
   * @returns {string}
   */
  function pasteText(text) {
    return str(text).replace(/\r\n?/g, '\n').replace(PASTE_CONTROLS, '');
  }

  /**
   * How the box's words go to Claude Code: pasted as one paste (a new line from Shift+Enter stays inside it), then
   * Enter a moment later. slash says the words start with /, whose answer is in the terminal.
   * @param {unknown} text
   * @returns {{ok: boolean, text: string, slash: boolean, steps: Array<{paste: string}|{enter: true, after: number}>, why: string}}
   */
  function sendPlan(text) {
    const body = pasteText(text).trim();
    if (!body) return { ok: false, text: '', slash: false, steps: [], why: NOTHING };
    if (body.length > MAX_SEND) return { ok: false, text: '', slash: false, steps: [], why: TOO_LONG };
    return { ok: true, text: body, slash: body.startsWith('/'), steps: [{ paste: body }, { enter: true, after: ENTER_AFTER_MS }], why: '' };
  }

  return Object.freeze({ view, wantsTerminal, choose, startsOnOpen, linkOk, sendPlan, pasteText, countsLine, sentence, OPEN_TYPES, WHY,
    MAX_SEND, ENTER_AFTER_MS, HEADINGS, SAYS });
}));
