'use strict';
// Made-up terminal screens for the phone's Terminal tab in the render screens (tools/render/screens/phone.js, ccScreen for
// tools/render/screens/tc-term.js with Claude Code 2.1.358's fullscreen shape at any grid, and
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

// ---------- Claude Code 2.1.358's fullscreen shape (TC) ----------
// As the lead's real probe saw it: the alternate buffer, the transcript at the top, and at the screen's foot the input
// box between two rules (a NO-BREAK SPACE after the live prompt row's mark, a dim placeholder when empty), the status
// line command's row and the mode line; the slash menu drawn ABOVE the top rule; the ? panel moving the box up; /model's
// picker replacing the box; the trust prompt drawn from the top of the normal buffer. Drawn at whatever grid is claimed.
const NB = '\u00a0';
const TC_HEADER = ['', '           Claude Code v2.1.358', ' \u2590\u259b\u2588\u2588\u2588\u259c\u258c   Opus 5.6 with xhigh effort', '\u259d\u259c\u2588\u2588\u2588\u2588\u2588\u259b\u2598  Example Plan',
  ' \u2598\u2598 \u259d\u259d   ~\\estimates', ''];
const TC_SAID = ['\u276f Wire the quantities to the room size, then the tax', '', `${paint(GREEN, '\u25cf')} Read(lib/estimate/rooms.js)`, '  \u23bf  Read 182 lines', '',
  `${paint(GREEN, '\u25cf')} Update(lib/estimate/rooms.js)`, '  \u23bf  Updated rooms.js with 14 additions and 3 removals', '', `${paint(GREEN, '\u25cf')} Bash(npm test -- rooms)`, '  \u23bf  42 passing', '',
  '\u25cf Quantities now come from each room, and the tax is taken once on the summed materials.', ''];
const TC_WORKED = [`${paint(GRAY, '\u273b Worked for 2m 13s')}`];
const TC_WORKING = [`${paint(ORANGE, '\u2736')} Pricing the drying\u2026 ${paint(DIM, '(31s \u00b7 1.4k tokens \u00b7 esc to interrupt)')}`, '  \u23bf  \u2612 Read the rooms',
  '     \u2612 Price the walls', '     \u2610 Price the drying', '     \u2610 Write the summary'];
const TC_STATUS = '  Sonnet 5  12.4k tokens  $0.42';   // made up; hidden under Covort's box, so its "$" never reaches the page
const TC_PLACEHOLDER = 'Try "fix typecheck errors"';
const TC_MENU = Object.freeze([['/model', 'Switch model (currently Opus 5.6)'], ['/mobile', 'Show QR code to download the Claude mobile app']]);
const TC_PANEL = ['  ! for       esc twice to      ctrl+shift+_', '  shell mode  clear input       to undo', '  / for       shift+tab to      alt+v to', '  commands    cycle modes       paste images',
  '  @ for file  shift+\u2191/\u2193 to      alt+p to', '  paths       change effort     switch model', '  /btw for    ctrl+o to see     ctrl+s to', '  side        full transcript   stash prompt'];
const TC_DIALOG = [paint(ORANGE, ' Bash command'), '', '   npm test -- rooms', '   Run the room tests', '', ' Do you want to proceed?', ` ${paint(ORANGE, '\u276f 1. Yes')}`,
  '   2. Yes, and do not ask again for npm test', '   3. No, and tell Claude what to do instead', '', paint(GRAY, ' Esc to cancel')];
const TC_PICKER = ['\u2594'.repeat(200), '  Select model', '  Your pick is the default for new sessions.', '', '    1.  Default              Opus 5.6', '        (recommended)',
  `  ${paint(ORANGE, '\u276f 2.  Opus 5.6 \u2714')}           For complex work`, '    3.  Fable 5.2            For your toughest work', '    4.  Sonnet 5.6           Most efficient', '    5.  Haiku 5.5            Fastest',
  '    \u25b8   More models', '', '  \u25c9 xHigh effort \u2190/\u2192 to adjust', '', '  s to use this session only \u00b7 enter to save', '  \u00b7 esc to cancel'];
const TC_TRUST = ['', paint(ORANGE, '\u2500'.repeat(200)), ' Trust this folder?', '', ` ${paint(DIM, '\u2502')} D:\\work\\example\\scratch\\folder-never-trusted`, '', ' Files here can run code without asking.',
  ' Learn more', '', ` ${paint(ORANGE, '\u276f No, exit')}`, '   Yes, I trust this folder', '', paint(GRAY, ' enter to confirm \u00b7 esc to cancel')];

// A line cut to the width (escape codes kept, visible characters counted), and a long plain one wrapped two spaces in.
function cutTo(s, cols) {
  let out = '', seen = 0;
  for (const part of s.split(/(\x1b\[[0-9;]*m)/)) {
    if (/^\x1b\[/.test(part)) { out += part; continue; }
    const take = [...part].slice(0, Math.max(0, cols - seen));
    out += take.join('');
    seen += take.length;
  }
  return out;
}
const wrapTo = (s, cols) => (s.includes('\x1b') || [...s].length <= cols ? [cutTo(s, cols)]
  : [[...s].slice(0, cols).join(''), ...wrapTo(`  ${[...s].slice(cols).join('')}`, cols)]);

// A description in two lines of at most room characters, broken between words, the second cut with an ellipsis.
function twoLines(say, room) {
  const lines = [''];
  say.split(' ').forEach(w => { const last = lines[lines.length - 1]; if (!last || (last + ' ' + w).length <= room) lines[lines.length - 1] = last ? `${last} ${w}` : w; else lines.push(w); });
  return lines.length > 2 ? [lines[0], `${lines[1].slice(0, room - 1)}\u2026`] : [lines[0], lines[1] || ''];
}

// The foot: the slash menu above the top rule, the box (or bash mode's), the status row and the mode line.
function tcFoot(cols, o) {
  const words = String(o.words || ''), bash = o.kind === 'bash', menu = /^\/\w*$/.test(words) ? TC_MENU.filter(([n]) => n.startsWith(words)) : [];
  const rows = menu.flatMap(([n, say], i) => {
    const [first, rest] = twoLines(say, Math.max(8, cols - 24));
    return [`${i === 0 ? '  \u276f ' : '    '}${n.padEnd(18)}${first}`, ...(rest ? [`${' '.repeat(22)}${rest}`] : [])];
  });
  const prompt = bash ? `${paint(PINK, '!')}${NB}${words ? words.slice(1) : paint(DIM, TC_PLACEHOLDER)}` : `\u276f${NB}${words || paint(DIM, TC_PLACEHOLDER)}`;
  const lines = [...rows.map(r => cutTo(r, cols)), rule(cols), cutTo(prompt, cols), rule(cols)];
  if (o.status !== false) lines.push(TC_STATUS);
  lines.push(paint(GRAY, bash ? '  ! for shell mode' : '  \u23f5\u23f5 bypass permissions on'), ...(o.extra || []));
  return { lines, prompt: rows.length + 1, col: 2 + (bash ? Math.max(0, words.length - 1) : words.length) };
}

// A screen drawn, and the row of its box's top rule (-1 when it draws no box: the trust prompt, /model's picker, a
// permission dialog; the ? panel's moved box counts).
function drawCc(o) {
  const cols = Math.max(20, o.cols | 0), rows = Math.max(8, o.rows | 0), kind = o.kind || 'idle';
  const earlier = Array.from({ length: o.history | 0 }, (_, i) => `  earlier output line ${i + 1}`);
  const said = [...TC_HEADER, ...earlier, ...(o.fresh ? [] : [...TC_SAID, ...(kind === 'working' ? TC_WORKING : TC_WORKED)])].flatMap(l => wrapTo(l, cols));
  const alt = `${E}?25l${E}?1049h${E}H${E}2J`, normal = `${E}?25l${E}?1049l${E}H${E}2J${E}3J`;
  const pad = (top, foot) => [...top.slice(Math.max(0, top.length - (rows - foot.length))), ...Array(Math.max(0, rows - foot.length - top.length)).fill(''), ...foot];
  if (kind === 'trust') return { out: `${normal}${TC_TRUST.map(l => cutTo(l, cols)).join('\r\n')}`, top: -1 };
  if (kind === 'picker') return { out: `${alt}${pad([...TC_HEADER, ''], TC_PICKER.map(l => cutTo(l, cols))).join('\r\n')}`, top: -1 };
  if (kind === 'keys') return { out: `${alt}${pad(said, TC_DIALOG.map(l => cutTo(l, cols))).join('\r\n')}`, top: -1 };
  const f = tcFoot(cols, o), menu = f.prompt - 1;
  if (kind === 'question') {
    const above = rows - f.lines.length - TC_PANEL.length + (o.status !== false ? 2 : 1);
    const lines = [...said.slice(Math.max(0, said.length - above)), ...Array(Math.max(0, above - said.length)).fill(''), ...f.lines.slice(0, 3), ...TC_PANEL];
    return { out: `${alt}${lines.slice(0, rows).join('\r\n')}${E}${Math.min(rows, above) + 2};3H`, top: Math.min(rows, above) };
  }
  if (kind === 'normal') {
    const lines = [...said, ...f.lines], first = Math.max(0, lines.length - rows), at = lines.length - f.lines.length + f.prompt;
    return { out: `${normal}${lines.join('\r\n')}${E}${at - first + 1};${f.col + 1}H`, top: lines.length - f.lines.length + menu - first };
  }
  return { out: `${alt}${pad(said, f.lines).join('\r\n')}${E}${rows - f.lines.length + f.prompt + 1};${f.col + 1}H`, top: rows - f.lines.length + menu };
}

/**
 * A Claude Code 2.1.358 screen at a grid: idle (the placeholder), words, a slash command with its menu above the box,
 * bash mode, working (the spinner and a todo list), the ? panel, a permission dialog at the foot (no box), /model's
 * picker (no box), the trust prompt (the normal buffer, from the top), or the normal shape (the normal buffer, the box
 * right after the transcript). history: earlier output lines after the header, so the transcript reaches the box.
 * @param {{cols: number, rows: number, kind?: string, words?: string, extra?: string[], status?: boolean, history?: number, fresh?: boolean}} o fresh: the
 *   header alone, as a new session shows it
 * @returns {string} the terminal output that draws it
 */
const ccScreen = o => drawCc(o).out;

/**
 * The screen row of the box's top rule in ccScreen's screen for the same options, -1 when it draws no box.
 * @param {object} o ccScreen's options
 * @returns {number}
 */
const ccTop = o => drawCc(o).top;

module.exports.ccScreen = ccScreen;
module.exports.ccTop = ccTop;
module.exports.TC_STATUS = TC_STATUS;
