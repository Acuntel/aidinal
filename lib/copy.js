// page-safe
// The copy rules, applied at display time to words a model wrote: no em dashes, no exclamation marks, no emoji.
// Used for Plain, Needs, chat and the phone; never for the Terminal view, which shows the real output.
// Code spans and fenced code blocks are left exactly as they are. Pages load it from /x/copy.js and find it
// at window.AidinalCopy; Node loads it with require.
(function expose(root, build) {
  'use strict';
  const api = build();
  const hasModule = typeof module === 'object' && module !== null && typeof module.exports === 'object';
  if (hasModule) module.exports = api;
  if (!hasModule || typeof window === 'object') root.AidinalCopy = api;
}(typeof globalThis === 'object' ? globalThis : this, function build() {
  'use strict';

  const SPACE = '[ \\t\\u{A0}\\u{202F}]';
  const DASH = '[\\u{2014}\\u{2015}\\u{2E3A}\\u{2E3B}\\u{FE58}]';
  const KEYCAP = '[0-9#*]\\u{FE0F}?\\u{20E3}';
  const FLAG = '\\p{Regional_Indicator}{2}';
  const PICTURE = '(?:\\p{Emoji_Presentation}|\\p{Emoji}\\u{FE0F})(?:\\u{FE0F}|\\p{Emoji_Modifier}|[\\u{E0020}-\\u{E007F}])*';
  const EMOJI = `(?:(?:${KEYCAP}|${FLAG}|${PICTURE})(?:\\u{200D}(?:${PICTURE}|\\p{Emoji}))*|\\u{FE0F})`;
  const runOf = item => new RegExp(`(${SPACE}*)${item}(?:${SPACE}*${item})*${SPACE}*`, 'gu');

  const DASH_RUN = runOf(DASH);
  const EMOJI_RUN = runOf(EMOJI);
  const BANG_EMOJI = /[\u{203C}\u{2755}\u{2757}]\u{FE0F}?/gu;
  const QUESTION_EMOJI = /[\u{2049}\u{2753}\u{2754}]\u{FE0F}?/gu;
  const BANGS = /[!\u{FF01}\u{FE57}]+/gu;
  const INVERTED_BANG = /\u{A1}/gu;

  // Code is set aside behind private-use markers while the rules run, then put back unchanged.
  const FENCE = /^ {0,3}(?:(`{3,})[^`\n]*(?:\n[\s\S]*?)?(?:\n {0,3}\1`*[ \t]*(?=\r?\n|$)|(?![\s\S]))|(~{3,})[^\n]*(?:\n[\s\S]*?)?(?:\n {0,3}\2~*[ \t]*(?=\r?\n|$)|(?![\s\S])))/gm;
  // A code span ends at a blank line, as in Markdown, so a stray backtick cannot hide later paragraphs.
  const INLINE_CODE = /(^|[^`])(`+)(?!`)((?:(?!\r?\n[ \t]*\r?\n)[\s\S])*?[^`])\2(?!`)/g;
  const MARKERS = /[\u{E000}\u{E001}]/gu;
  const HELD = /\u{E000}([0-9a-z]+)\u{E001}/gu;
  const OPEN_MARK = '\u{E000}';
  const CLOSE_MARK = '\u{E001}';
  const REPLACEMENT = '\u{FFFD}';

  const LINE_BREAK = /[\n\r\u{2028}\u{2029}]/u;
  const BLANK = /\s/u;
  const OPENERS = /[([{\u{201C}\u{2018}\u{201E}\u{BF}\u{A1}]/u;
  const CLOSERS = /[.,;:!?)\]}\u{2026}\u{201D}\u{FF01}\u{FE57}]/u;
  const MARKS = /["'`*_\u{2019}]/u;
  const PAUSES = /[,;:.?!\u{2026}]/u;
  const ENDS_IN_SPACE = /[ \t\u{A0}\u{202F}]$/u;
  const DIGIT = /[0-9]/;
  const WORD = /[\p{L}\p{N}\p{M}\u{E001}]/u;
  const SHUTS = /["'`*_)\]}\u{2019}\u{201D}]/u;
  const STOPS = /[.?\u{2026}]/u;
  const DROPS_BEFORE = /[.?\u{2026},;:]/u;
  const EN_DASH = '\u{2013}';

  function maskCode(text) {
    const kept = [];
    const hold = code => OPEN_MARK + (kept.push(code) - 1).toString(36) + CLOSE_MARK;
    const masked = text
      .replace(FENCE, block => hold(block))
      .replace(INLINE_CODE, (whole, before, ticks, body) => before + hold(ticks + body + ticks));
    return { masked, kept };
  }

  function unmask(text, kept) {
    return text.replace(HELD, (whole, id) => {
      const held = kept[parseInt(id, 36)];
      return held === undefined ? whole : unmask(held, kept);
    });
  }

  // The first character past a run of quote and emphasis marks, walking from index by step (1 or -1).
  function pastMarks(whole, index, step) {
    let at = index;
    while (MARKS.test(whole.charAt(at))) at += step;
    return whole.charAt(at);
  }

  // What a removed run leaves behind depends on its neighbours: nothing at a line edge or next to
  // punctuation, one space after a pause, otherwise the separator the rule asks for. A quote or emphasis
  // mark touching the run belongs to what lies past it: a word there means the mark closes a span before
  // the run or opens one after it, so the run still needs its separator ("yes", and); a line edge, a
  // space or punctuation there means the mark ends or starts the text around the run, so the run just
  // goes (a dash right before the closing quote of "Wait").
  function closeUp(separator) {
    return (run, lead, offset, whole) => {
      const end = offset + run.length;
      const before = whole.charAt(offset - 1);
      const after = whole.charAt(end);
      if (!before || LINE_BREAK.test(before)) return lead;
      if (!after || LINE_BREAK.test(after) || CLOSERS.test(after) || OPENERS.test(before)) return '';
      const markBefore = !lead && MARKS.test(before);
      const markAfter = !ENDS_IN_SPACE.test(run) && MARKS.test(after);
      const farBefore = markBefore ? pastMarks(whole, offset - 1, -1) : before;
      const farAfter = markAfter ? pastMarks(whole, end, 1) : after;
      if (markBefore && (!farBefore || BLANK.test(farBefore) || OPENERS.test(farBefore))) return '';
      if (markAfter && (!farAfter || BLANK.test(farAfter) || CLOSERS.test(farAfter))) return '';
      if (PAUSES.test(farBefore)) return ' ';
      return separator(before, after, run);
    };
  }

  const dashSeparator = (before, after, run) => (DIGIT.test(before) && DIGIT.test(after) && run.trim() === run ? EN_DASH : ', ');
  const emojiSeparator = () => ' ';

  function removeEmoji(text) {
    return text.replace(EMOJI_RUN, closeUp(emojiSeparator));
  }

  function replaceDashes(text) {
    return text.replace(DASH_RUN, closeUp(dashSeparator));
  }

  // An exclamation mark that ends a word becomes a period, or goes when another mark already ends the
  // sentence. Marks that are not punctuation stay: !=, !important, #!/bin/sh, a lone !! in a command.
  function calmExclamations(text) {
    return text.replace(INVERTED_BANG, '').replace(BANGS, (run, offset, whole) => {
      const before = whole.charAt(offset - 1);
      const after = whole.charAt(offset + run.length);
      if (after === '=' || WORD.test(after)) return run;
      if (STOPS.test(before)) return '';
      if (!WORD.test(before) && !SHUTS.test(before)) return run;
      return DROPS_BEFORE.test(after) ? '' : '.';
    });
  }

  /**
   * The copy rules for model-written text shown in Plain, Needs, chat and the phone.
   * @param {unknown} text anything; null and undefined give ''
   * @returns {string} the text with em dashes as commas, exclamation marks as periods and emoji removed
   */
  function plain(text) {
    if (text === null || text === undefined) return '';
    const { masked, kept } = maskCode(String(text).replace(MARKERS, REPLACEMENT));
    const marks = masked.replace(BANG_EMOJI, '!').replace(QUESTION_EMOJI, '?');
    return unmask(calmExclamations(replaceDashes(removeEmoji(marks))), kept);
  }

  const LEADING = /^[\s"'([{*_\u{201C}\u{2018}\u{201E}\u{BF}\u{A1}]+/u;
  const TRAILING = /[\s"')\]}*_\u{201D}\u{2019}]+$/u;
  const CAPITAL = /^[\p{Lu}\p{Lt}]/u;
  const ELLIPSIS = /(?:\.\.|\u{2026})$/u;
  const END_MARK = /[.?]$/;

  /**
   * True when the text reads as one full sentence: a capital letter first and a period or question mark
   * last, reading past quotes, brackets and emphasis at either end. An exclamation mark or a trailing
   * ellipsis is not an ending.
   * @param {unknown} text
   * @returns {boolean}
   */
  function isFullSentence(text) {
    if (typeof text !== 'string') return false;
    const core = text.replace(LEADING, '').replace(TRAILING, '');
    return CAPITAL.test(core) && END_MARK.test(core) && !ELLIPSIS.test(core);
  }

  return Object.freeze({ plain, isFullSentence });
}));
