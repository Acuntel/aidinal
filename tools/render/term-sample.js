'use strict';
// Made-up terminal screens for the phone's Terminal tab in the render screens (tools/render/screens/phone.js): a sub
// orb's Claude Code at 64 columns mid-turn, the main orb's at 72 columns after it told an orb something and again
// mid-turn on a message from the phone, and a wide orb's at 110 columns, with the colours Claude Code draws in. stream(screen) is the terminal route's answer: the replay, then the stream ends with a
// long retry, so the page keeps what it drew; the cursor hidden and parked at the input line, as Claude Code leaves it.
// Every path, name and number here is made up.
const E = '\x1b[';
const paint = (code, s) => `${E}${code}m${s}${E}0m`;
const ORANGE = '38;5;173', GREEN = '32', DIM = '2', GRAY = '90', BOLD = '1';

const visible = s => s.replace(/\x1b\[[0-9;]*m/g, '').length;

// A box as wide as the terminal, its sides in one colour.
function box(cols, lines, color) {
  const inner = cols - 2;
  const row = text => paint(color, '\u2502') + ` ${text}` + ' '.repeat(Math.max(0, inner - visible(` ${text}`))) + paint(color, '\u2502');
  return [paint(color, `\u256d${'\u2500'.repeat(inner)}\u256e`), ...lines.map(row), paint(color, `\u2570${'\u2500'.repeat(inner)}\u256f`)];
}

const tool = (name, arg) => `${paint(GREEN, '\u25cf')} ${paint(BOLD, name)}(${arg})`;
const result = text => `  ${paint(GRAY, '\u23bf')}  ${text}`;
const prompt = cols => [...box(cols, ['>'], GRAY), paint(GRAY, '  ? for shortcuts')];

const SUB = Object.freeze({
  cols: 64, rows: 24,
  lines: [
    ...box(64, [`${paint(ORANGE, '\u273b')} Welcome to Claude Code`, '', '  cwd: D:\\work\\restomo'], ORANGE),
    '',
    `${paint(GRAY, '>')} Wire quantities to the room size, then tax, then the summary`,
    '',
    tool('Read', 'lib/estimate/rooms.js'), result('Read 182 lines'), '',
    tool('Update', 'lib/estimate/rooms.js'), result('Updated rooms.js with 14 additions and 3 removals'), '',
    tool('Bash', 'npm test -- rooms'), result('42 passing'), '',
    `${paint(ORANGE, '\u2736')} Running the tests\u2026 ${paint(DIM, '(12s \u00b7 2.1k tokens \u00b7 esc to interrupt)')}`,
    '', ...prompt(64),
  ],
});

const MAIN = Object.freeze({
  cols: 72, rows: 24,
  lines: [
    ...box(72, [`${paint(ORANGE, '\u273b')} Welcome to Claude Code`, '', '  cwd: D:\\work'], ORANGE),
    '',
    `${paint(GRAY, '>')} Is Brady on the room scan, and how far is the estimate?`,
    '',
    tool('Bash', 'node hubctl.js list'),
    result('Estimates: room quantities   working   step 4 of 7'),
    '     Room scan, Brady             working   step 2 of 6', '',
    tool('Bash', 'node hubctl.js tell "Estimates" "Check the tax table next."'), result('Told Estimates.'), '',
    `${paint('37', '\u25cf')} Brady is on step 2 of 6 of the room scan, changing how walls snap`,
    '  to corners. The estimate is on step 4 of 7, and I told it to check',
    '  the tax table next.', '',
    ...prompt(72),
  ],
});

// The main orb mid-turn: its last answer, then a message from the phone it is working on, with Claude Code's own
// spinner line, at 72 columns and the 30 rows of its window on the computer.
const MAIN_BUSY = Object.freeze({
  cols: 72, rows: 30,
  lines: [
    ...MAIN.lines.slice(0, -prompt(72).length),
    `${paint(GRAY, '>')} Start a Sonnet orb for the owner report and send me the draft.`,
    '',
    tool('Bash', 'node hubctl.js start sonnet "Owner report"'), result('Started Sonnet.'), '',
    tool('Bash', 'node hubctl.js tell "Owner report" "Write last week\'s report."'), result('Told Owner report.'), '',
    `${paint(ORANGE, '✶')} Reading the report draft… ${paint(DIM, '(31s · 1.4k tokens · esc to interrupt)')}`,
    '', ...prompt(72),
  ],
});

// An orb opened as a wide rectangle on the computer: 110 columns, more than a phone fits even at the smallest size.
const WIDE = Object.freeze({
  cols: 110, rows: 20,
  lines: [
    ...box(110, [`${paint(ORANGE, '\u273b')} Welcome to Claude Code`, '', '  cwd: D:\\work\\calendar'], ORANGE),
    '',
    `${paint(GRAY, '>')} Add a sync button to the calendar header that pulls the latest events from Google every five minutes`,
    '',
    tool('Bash', 'npm test -- calendar'),
    result('calendar header > sync button pulls events          passed   312 ms'),
    result('calendar header > sync button shows the last sync    passed    48 ms'),
    '',
    `${paint('37', '\u25cf')} The sync button is in the calendar header. It pulls the latest events now and every five minutes after.`,
    '', ...prompt(110),
  ],
});

// Claude Code hides the terminal's cursor (DECTCEM) and parks it at its input line, just after "> " in the prompt box
// (two rows above its foot: the box's bottom edge and the status line are under it), so the phone draws its own caret
// there (PY decision 4).
const parked = screen => `${E}?25l${screen.lines.join('\r\n')}${E}${Math.min(screen.lines.length, screen.rows) - 2};5H`;

/**
 * The terminal route's answer for a screen: retry, then the replay, as lib/phone-orbs.js sends it.
 * @param {{cols: number, rows: number, lines: string[]}} screen
 * @returns {string}
 */
function stream(screen) {
  const replay = { data: parked(screen), running: true, startedAt: 1, ended: 0, cols: screen.cols, rows: screen.rows };
  return `retry: 600000\n\nevent: replay\ndata: ${JSON.stringify(replay)}\n\n`;
}

module.exports = { SUB, MAIN, MAIN_BUSY, WIDE, stream };
