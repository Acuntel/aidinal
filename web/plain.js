// The Plain face of an orb, drawn from data: lib/plain-model.js view() gives what to say, and render(state) gives the
// HTML: the step of its plan as words and a bar, what it is doing, what it waits on in a full sentence, the choices of
// a picker, its helpers counted, Restart when Claude Code ended, and what it has done so far. Nothing here reads the
// page or the clock, so tests run it under Node and the phone can draw the same face; everything shown is escaped.
// The one state class is needs, on a sentence that waits on the person, which the finish colours orange. In a page this
// is window.AidinalPlainPage.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalPlainPage = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
  const BAR_MOST = 12;                         // a longer plan is drawn on 12 segments
  const WORDS = Object.freeze({
    soFar: 'Done so far',
    restart: 'Restart Claude Code',
    restartSay: 'Start Claude Code in this orb again.',
    choose: 'Choose an answer in the terminal.',
  });

  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC[c]);
  const textOf = v => (typeof v === 'string' ? v : '');
  const listOf = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x) : []);

  function stepHtml(step) {
    if (!isObj(step) || !Number.isFinite(step.n) || !Number.isFinite(step.of) || step.of < 1) return '';
    const segments = Math.min(Math.floor(step.of), BAR_MOST);
    const lit = Math.round((Math.min(Math.max(step.n, 0), step.of) / step.of) * segments);
    const bar = Array.from({ length: segments }, (_, i) => `<i${i < lit ? ' class="on"' : ''}></i>`).join('');
    const label = textOf(step.label) || `Step ${step.n} of ${step.of}`;
    return `<div class="plan"><span class="num">${esc(label)}</span><span class="bar" aria-hidden="true">${bar}</span></div>`;
  }

  function optionsHtml(options) {
    const list = listOf(options);
    if (!list.length) return '';
    return `<ol class="opts">${list.map(o => `<li>${esc(o)}</li>`).join('')}</ol><p class="hint">${esc(WORDS.choose)}</p>`;
  }

  function doneHtml(done, shown) {
    const all = listOf(done);
    const keep = Number.isFinite(shown) ? Math.max(0, Math.floor(shown)) : all.length;
    const list = keep ? all.slice(-keep) : [];
    if (!list.length) return '';
    return `<section class="sofar"><h3>${esc(WORDS.soFar)}</h3><ul>${list.map(d => `<li>${esc(d)}</li>`).join('')}</ul></section>`;
  }

  /**
   * The Plain face's HTML.
   * @param {{view?: object, ended?: boolean, doneShown?: number}} state view: lib/plain-model.js view(); ended: Claude
   *   Code is not running after it ran, so Restart shows; doneShown: how many of the latest done lines fit
   * @returns {string}
   */
  function render(state) {
    const s = isObj(state) ? state : {};
    const v = isObj(s.view) ? s.view : {};
    const say = textOf(v.say), counts = textOf(v.counts);
    const tone = ['working', 'waiting', 'idle'].includes(v.tone) ? v.tone : 'idle';
    return [
      stepHtml(v.step),
      `<h2 class="head">${esc(textOf(v.heading))}</h2>`,
      say ? `<p class="said${tone === 'waiting' ? ' needs' : ''}">${esc(say)}</p>` : '',
      optionsHtml(v.options),
      counts ? `<p class="count">${esc(counts)}</p>` : '',
      s.ended === true ? `<p class="again"><button type="button" class="restart" data-act="restart" title="${esc(WORDS.restartSay)}">${esc(WORDS.restart)}</button></p>` : '',
      doneHtml(v.done, s.doneShown),
    ].join('');
  }

  return Object.freeze({ render, esc, BAR_MOST, WORDS });
}));
