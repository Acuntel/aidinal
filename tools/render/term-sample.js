'use strict';
// Made-up terminal screens for the phone's Terminal tab in the render screens (tools/render/screens/phone.js, and
// claudeScreen for tools/render/screens/pz-field.js with Claude Code 2.x's ruled input line): a sub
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

// ---------- Claude Code 2.x's input line (PZ) ----------
// 2.x is believed to draw its input line between two full rules, a pointer (or ! in bash mode) at its start, its own
// inverse caret cell after the words, a dim placeholder in an empty line, and a footer (or the slash menu) under the
// lower rule. Each sample is a whole screen at any grid, so a render can draw it again at the phone's own size.
const PINK = '38;5;211';
const rule = cols => paint(GRAY, '\u2500'.repeat(cols));
const SLASH = Object.freeze([['/model', 'Set the AI model for Claude Code'], ['/mcp', 'Manage MCP servers'], ['/memory', 'Edit Claude memory files'],
  ['/compact', 'Clear the history but keep a summary'], ['/clear', 'Clear the conversation history']]);
const PICK = Object.freeze(['Default (recommended)', 'Opus', 'Sonnet', 'Haiku']);
const HINT = 'Try "write a test for rooms.js"';

// The output above the line: the welcome box, what was said, a tool and an answer, wrapped to the width.
function body(cols) {
  const fit = s => (visible(s) > cols ? s.slice(0, cols) : s);
  return [
    ...box(cols, [`${paint(ORANGE, '\u273b')} Welcome to Claude Code`, '', '  cwd: D:\\work\\restomo'], ORANGE), '',
    fit(`${paint(GRAY, '>')} Wire quantities to the room size, then tax`), '',
    tool('Bash', 'npm test -- rooms'), result('42 passing'), '',
    fit(`${paint('37', '\u25cf')} Quantities now come from each room.`), '',
  ];
}

// The line's own row: its mark, the words, and the inverse caret cell after them (over the placeholder's first
// letter when it is empty); the column the caret is on, from 1.
function lineRow(words, placeholder) {
  const bash = words.startsWith('!'), said = bash ? words.slice(1).trimStart() : words;
  const mark = bash ? paint(PINK, '!') : paint(GRAY, '\u276f');
  if (!said && placeholder) return { row: `${mark} ${E}7m${HINT[0]}${E}27m${paint(DIM, HINT.slice(1))}`, col: 3 };
  return { row: `${mark} ${said}${E}7m ${E}27m`, col: 3 + said.length };
}

// What goes under the line: the slash menu for a slash command (its names that start with what was typed), else the
// footer.
function under(words, cols) {
  if (!words.startsWith('/')) return [paint(GRAY, words.startsWith('!') ? '  ! for bash mode' : '  ? for shortcuts')];
  const typed = words.split(' ')[0].toLowerCase(), found = SLASH.filter(([n]) => n.startsWith(typed));
  const cut = (n, say) => say.slice(0, Math.max(0, cols - 13));   // cut to the width, as Claude Code does
  return (found.length ? found : SLASH).map(([n, say], i) => (i === 0 ? paint('38;5;153', `  ${n.padEnd(10)}${cut(n, say)}`) : `  ${n.padEnd(10)}${paint(GRAY, cut(n, say))}`));
}

/**
 * A whole Claude Code screen at a grid, exactly rows lines, with its input line at the foot: the 2.x rules or the old
 * rounded box, an empty line with its placeholder, words, bash mode, a slash command with the menu under it, a picker
 * with no line, or a line in a shape Covort does not know. The cursor is hidden and parked at the line's caret.
 * @param {{cols: number, rows: number, shape?: 'rules'|'round', words?: string, kind?: 'line'|'placeholder'|'picker'|'unknown'}} o
 * @returns {string} the terminal output that draws it
 */
function claudeScreen(o) {
  const cols = Math.max(20, o.cols | 0), rows = Math.max(8, o.rows | 0), words = String(o.words || ''), kind = o.kind || 'line';
  let foot, at = 0, col = 1;
  if (kind === 'picker') {
    foot = [paint(ORANGE, ' Select model'), paint(GRAY, ' Switch between Claude models for this session.'), '',
      ...PICK.map((c, i) => (i === 1 ? `${paint(ORANGE, ' \u276f')} ${paint(ORANGE, `${i + 1}. ${c}`)}` : `   ${i + 1}. ${c}`)), '', paint(GRAY, ' Enter to confirm \u00b7 Esc to exit')];
  } else if (kind === 'unknown') {
    foot = [`${paint(GRAY, '>>>')} ${words}`, '', paint(GRAY, '  ? for shortcuts')];
  } else if (o.shape === 'round') {
    const r = lineRow(words, kind === 'placeholder');
    foot = [...box(cols, [r.row.replace('\u276f', '>')], GRAY), paint(GRAY, '  ? for shortcuts')];
    at = 1; col = r.col + 2;
  } else {
    const r = lineRow(words, kind === 'placeholder');
    foot = [rule(cols), r.row, rule(cols), ...under(words, cols)];
    at = 1; col = r.col;
  }
  const above = body(cols), room = rows - foot.length;
  const lines = [...(above.length > room ? above.slice(above.length - room) : [...above, ...Array(room - above.length).fill('')]), ...foot];
  return `${E}?25l${E}H${E}2J${lines.join('\r\n')}${E}${room + at + 1};${col}H`;
}

module.exports = { SUB, MAIN, MAIN_BUSY, WIDE, stream, claudeScreen, SLASH };
