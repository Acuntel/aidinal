// The phone terminal's status line (TC decision 12, C13): one line under Covort's box inside the terminal's frame, with
// four live facts from Claude Code's own status, as the terminal stream's meter event carries them (lib/phone-meter.js):
// "{model} · {tokens} tokens · {effort} effort · {percent} context". Tokens as the computer's footer prints them
// (lib/statusline.js), except 1.0M where the footer would read 1000.0k; the percent whole, rounded half up, and <1%
// above 0 and under 1; a fact Claude Code has not reported is left out with its separator, never guessed; never money
// or limits. Off, it says Covort's status line is turned off; with nothing true to say (no meter from this start,
// Claude Code not running, no stream yet) it is empty and keeps its 16 px, so the box above it never moves. Under 320 px
// of line width the word "effort" drops; past that only the model's name is cut. A screen reader hears the facts as
// sentences, on demand: neither part is a live region, so it never reads out the tokens after every answer. Every word
// is set as text. When the stream breaks the last line stays, dimmed, until the next replay. In a page this is
// window.AidinalPhoneTermStatus.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPhoneTermStatus = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const STYLE_ID = 'aidinal-phone-term-status';
  const SAY = Object.freeze({ off: 'Covort\'s status line is turned off.' });
  const SEP = ' \u00b7 ';
  const THOUSAND = 1000;
  const MILLION = 1000000;
  const TOKENS_MAX = 1e12;
  const MODEL_MAX = 40;
  const PCT_MAX = 999.9;
  const EFFORT = /^[a-z]{1,12}$/;
  const NOT_PLAIN = /[@/\\$\u0000-\u001f\u007f-\u009f]/;   // what lib/phone-meter.js never lets through as a model's name
  const WHY = Object.freeze(['none', 'off', 'stopped']);
  const CLASS = Object.freeze({ model: 'term-status-model', sep: 'term-status-sep', num: 'term-status-num', word: 'term-status-word',
    drop: 'term-status-word term-status-drop' });
  const NUMBERS = 'Consolas, ui-monospace, "SF Mono", Menlo, monospace';
  const STYLE = [
    // one line, 16 px tall whatever it holds and never shrunk by the frame's column, so the box above it never jumps; its
    // own width is what the container query measures
    '.term-status{position:relative;box-sizing:content-box;flex:none;height:16px;margin:6px 0 0;padding:0 8px;overflow:hidden;container-type:inline-size;',
    'font:11.5px/16px "Segoe UI", system-ui, sans-serif;color:var(--muted);white-space:nowrap;-webkit-user-select:none;user-select:none;cursor:default;',
    'transition:opacity .15s}',
    '.term-status[data-stale]{opacity:.55}',
    '.term-status-line{display:flex;align-items:baseline;min-width:0;height:16px}',
    // every part keeps its spaces and is never cut, but the model's name
    '.term-status-line>span{flex:none;white-space:pre}',
    '.term-status-line>.term-status-model{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}',
    // numbers on one baseline with the words: on the words' 16 px lines a monospace face would hang below the line, so
    // their own line is the font's size
    `.term-status-num{font-family:${NUMBERS};font-variant-numeric:tabular-nums;color:var(--soft);line-height:1}`,
    '@container (max-width:319.98px){.term-status-drop{display:none}}',
    '@media (prefers-reduced-motion:reduce){.term-status{transition:none}}',
  ].join('');

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const has = (o, k) => isObj(o) && typeof o[k] === 'function';
  const isCount = v => Number.isInteger(v) && v >= 0 && v <= TOKENS_MAX;
  const isModel = v => typeof v === 'string' && v.length <= MODEL_MAX && !NOT_PLAIN.test(v);
  const isEffort = v => v === '' || (typeof v === 'string' && EFFORT.test(v));
  const isContext = v => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= PCT_MAX);
  const grouped = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

  function liveOk(p) {
    return p.v === 1 && p.live === true && isModel(p.model) && isCount(p.tokens) && isEffort(p.effort) && isContext(p.context);
  }

  /**
   * What a payload says the line is: 'live', 'off', 'stopped', or 'none' for none and anything that is not a payload.
   * @param {*} payload the meter event's data
   * @returns {'live'|'none'|'off'|'stopped'}
   */
  function stateOf(payload) {
    if (!isObj(payload)) return 'none';
    if (payload.live === true) return liveOk(payload) ? 'live' : 'none';
    return payload.v === 1 && payload.live === false && WHY.includes(payload.why) ? payload.why : 'none';
  }

  /**
   * Tokens as lib/statusline.js prints them: the number under 1,000, then k, then M, to a tenth; where the footer's
   * k would read 1000.0k (999,950 to 999,999) this says 1.0M.
   * @param {number} n
   * @returns {string}
   */
  function tokensText(n) {
    if (n < THOUSAND) return String(n);
    const k = (n / THOUSAND).toFixed(1);
    return n < MILLION && k !== '1000.0' ? `${k}k` : `${(n / MILLION).toFixed(1)}M`;
  }

  /**
   * A context percentage: whole, rounded half up; <1% above 0 and under 1; '' for no number.
   * @param {number|null} v
   * @returns {string}
   */
  function percentText(v) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return '';
    if (v > 0 && v < 1) return '<1%';
    return `${Math.floor(v + 0.5)}%`;
  }

  function heardPercent(v) {
    return v > 0 && v < 1 ? 'Under 1 percent of the context used.' : `${Math.floor(v + 0.5)} percent of the context used.`;
  }

  // Each fact present as its parts and its sentence, in order: model, tokens, effort, context.
  function factsOf(p) {
    return [
      p.model ? { parts: [{ kind: 'model', text: p.model }], heard: `Model: ${p.model}.` } : null,
      { parts: [{ kind: 'num', text: tokensText(p.tokens) }, { kind: 'word', text: ' tokens' }], heard: `${grouped(p.tokens)} tokens.` },
      p.effort ? { parts: [{ kind: 'word', text: p.effort }, { kind: 'drop', text: ' effort' }], heard: `Effort: ${p.effort}.` } : null,
      p.context === null ? null : { parts: [{ kind: 'num', text: percentText(p.context) }, { kind: 'word', text: ' context' }], heard: heardPercent(p.context) },
    ].filter(Boolean);
  }

  /**
   * The line a payload shows and the sentences a screen reader hears.
   * @param {*} payload the meter event's data
   * @returns {{parts: Array<{kind: 'model'|'sep'|'num'|'word'|'drop', text: string}>, heard: string}}
   */
  function lineOf(payload) {
    const state = stateOf(payload);
    if (state === 'off') return { parts: [{ kind: 'word', text: SAY.off }], heard: SAY.off };
    if (state !== 'live') return { parts: [], heard: '' };
    const facts = factsOf(payload);
    const parts = facts.flatMap((f, i) => (i === 0 ? f.parts : [{ kind: 'sep', text: SEP }, ...f.parts]));
    return { parts, heard: facts.map(f => f.heard).join(' ') };
  }

  /**
   * Adds the status line's look to a document once; a page that cannot be asked whether it has it gets none.
   * @param {Document} doc
   * @returns {boolean} whether the look is in the page
   */
  function style(doc) {
    if (!isObj(doc) || !has(doc, 'createElement') || !has(doc, 'getElementById') || !isObj(doc.head)) return false;
    if (doc.getElementById(STYLE_ID)) return true;
    const el = doc.createElement('style');
    el.id = STYLE_ID;
    el.textContent = STYLE;
    doc.head.append(el);
    return true;
  }

  function span(doc, className, text) {
    const el = doc.createElement('span');
    el.className = className;
    el.textContent = text;
    return el;
  }

  /**
   * The status line element and its doors.
   * @param {{doc: Document}} opts
   * @returns {{el: HTMLElement, set: (payload: *) => void, stale: (on: boolean) => void, stop: () => void}}
   */
  function createTermStatus(opts) {
    const doc = isObj(opts) ? opts.doc : null;
    if (!isObj(doc) || !has(doc, 'createElement')) throw new Error('The status line needs the page to draw in.');
    style(doc);
    const el = doc.createElement('p');
    el.className = 'term-status';
    el.setAttribute('data-state', 'none');
    const line = doc.createElement('span');
    line.className = 'term-status-line';
    line.setAttribute('aria-hidden', 'true');
    const heard = doc.createElement('span');
    heard.className = 'vh';
    el.append(line, heard);
    let drawn = '', stopped = false;

    function set(payload) {
      if (stopped) return;
      const next = lineOf(payload);
      const state = stateOf(payload);
      const key = JSON.stringify([state, next]);
      if (key === drawn) return;
      drawn = key;
      el.setAttribute('data-state', state);
      [...line.children].forEach(c => c.remove());
      next.parts.forEach(p => line.append(span(doc, CLASS[p.kind], p.text)));
      heard.textContent = next.heard;
    }

    function stale(on) {
      if (stopped) return;
      if (on) el.setAttribute('data-stale', '');
      else el.removeAttribute('data-stale');
    }

    return { el, set, stale, stop() { stopped = true; } };
  }

  return Object.freeze({ createTermStatus, lineOf, stateOf, tokensText, percentText, style, STYLE, STYLE_ID, SAY });
}));
