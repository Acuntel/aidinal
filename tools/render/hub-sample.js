'use strict';
// Made-up data for the main orb's render screen (tools/render/screens/hub.js): its Needs you lines (as lib/needs.js
// keeps them), a Plain feed mid-turn as hub.feed gives it (Earlier at the top, an answer whole with its links, a message
// from the phone, a plan at 4 of 7 and the step it is on now), and two terminal replays drawn the way Claude Code draws
// its screen: a conversation at its prompt, and a picker that waits for a key. No real person, path or key.
const NOW = Date.UTC(2026, 11, 9, 15, 0, 0);

// Computer use's Approve for the main orb, as its shared ask holds it whole (lib/computer-rules.js sharedAsk): a long
// message the line itself shows cut.
const ASK_ID = '0123456789abcdef';
const SEND_BODY = 'Hi Pat, the drying is done and every room reads dry. The moisture readings are all in range now, and the equipment '
  + 'comes out tomorrow morning. The kitchen subfloor took two extra days, so the dehumidifier stayed on there until today. I attached '
  + 'the final readings and the drying log for your file. We will not start the rebuild until you sign the change order.';
const BOXES = Object.freeze({ [ASK_ID]: `It wants to press "Send" in Outlook.\nTo: pat@example.com\nSubject: Drying is done\nMessage: ${SEND_BODY}\nButton: Send\nWindow: Drying is done - Message` });

const MAIN = [
  { kind: 'question', orb: 'sampc-fable-1', orbName: 'Price book: import', text: 'Price book: import has a question for you.', detail: 'Which of the two price columns is the list price?' },
  { kind: 'finished', orb: 'sampc-fable-2', orbName: 'Fable 2', text: 'Fable 2 is done.', detail: 'The mock is ready.', data: { mock: 'mock.html' } },
  { kind: 'finished', orb: 'sampc-fable-3', orbName: 'Owner report: email draft', text: 'Owner report: email draft is done.', detail: 'The draft is ready to read.', buttons: ['open-orb'] },
];
const ANSWER = [
  MAIN[0], MAIN[1],
  { kind: 'suggestion', orb: 'sampc-sonnet-2', orbName: 'Estimates: summary', from: 'Brady', fromColor: '#e3a6ff', text: 'Brady suggests a change to Estimates: summary.', detail: 'Put overhead and profit above tax.', buttons: ['yes', 'no', 'reword'] },
  { kind: 'overlap', orb: 'sampc-opus-2', orbName: 'Room scan: walls', from: 'Brady', fromColor: '#e3a6ff', text: 'Brady is already on the room scan.', detail: 'Brady is halfway through this, on step 2 of 6: wall fitting.', buttons: ['see-orb'] },
  { kind: 'failed', orb: 'sampc-fable-3', orbName: 'Owner report: email draft', text: 'The tests are red, and 3 failed.', buttons: ['open-orb'] },
];
const DRIVING = [
  { kind: 'approval', orb: '', orbName: 'Main orb', text: 'It wants to press "Send" in Outlook, which may send something to a person.',
    detail: 'To: pat@example.com\nNothing happens until you press Approve.', buttons: ['approve', 'deny'], data: { computer: { ask: ASK_ID } }, dedupe: `approval|computer|${ASK_ID}` },
  MAIN[0],
];
const LINES = Object.freeze({ main: MAIN, answer: ANSWER, workspace: [MAIN[0], ANSWER[2], MAIN[1]], driving: DRIVING });

// ---------- Plain, mid-turn ----------
const T0 = NOW - 20 * 60000;
let seq = 0;
const item = (k, fields) => { seq += 1; return Object.freeze({ id: `${k[0]}${seq}`, t: T0 + seq * 20000, k, ...fields }); };
const FEED_MID = Object.freeze({
  v: 1,
  earlier: [
    { who: 'person', text: 'What is left on the estimates tab?', links: [] },
    { who: 'main', text: 'Three steps are left: quantities, notes, then the summary. Fable 3 is on quantities now.', links: [] },
  ],
  items: [
    item('you', { text: 'Send Pat the drying report, and show me the mock of the report page.', who: 'person' }),
    item('step', { dot: 'ok', text: 'Looked at the orbs' }),
    item('step', { dot: 'ok', text: 'Told Fable 2' }),
    item('end', { dot: 'ok', text: 'Fable 2 sent Pat the drying report from Outlook.\nThe mock of the report page is ready, with the readings in one table and the drying log under it.',
      meta: '3 min · 14.2k tokens', links: ['https://example.com/restomo/reports/drying', 'file:///D:/covort/mocks/drying-report.html'] }),
    item('you', { text: 'Have Fable 3 finish the estimate summary, then run the tests.', who: 'phone' }),
    item('step', { dot: 'ok', text: 'Looked at the orbs' }),
    item('plan', { title: 'Estimate summary', n: 4, of: 7 }),
    item('step', { dot: 'ok', text: 'Started Sonnet' }),
    item('step', { dot: 'run', text: 'Telling Fable 3' }),
  ],
});

// ---------- Terminal ----------
const ESC = '\x1b[';
const tint = (rgb, text) => `${ESC}38;2;${rgb}m${text}${ESC}0m`;
const CLAUDE = '215;119;87', DIM = '128;140;134', DOT = '194;239;208', BOLD = t => `${ESC}1m${t}${ESC}0m`;
const rule = (w, l, r) => l + '─'.repeat(w) + r;
// A line padded to its width as it shows: the colour codes in it take no room.
const shows = s => s.replace(/\x1b\[[0-9;]*m/g, '').length;
const boxed = (lines, w) => [rule(w, '╭', '╮'), ...lines.map(s => `│ ${s}${' '.repeat(Math.max(0, w - 2 - shows(s)))} │`), rule(w, '╰', '╯')];
const crlf = lines => lines.join('\r\n') + '\r\n';
const WELCOME = boxed([`${'✻'} Welcome to Claude Code`, '', '  /help for help, /status for your current setup', '', '  cwd: D:\\covort\\main-orb'], 52)
  .map(l => tint(CLAUDE, l));
const PROMPT = [...boxed(['> '], 52).map(l => tint(DIM, l)), tint(DIM, '  ? for shortcuts')];
const CONVERSATION = [
  ...WELCOME, '',
  `${BOLD('>')} Send Pat the drying report, and show me the mock.`, '',
  `${tint(DOT, '●')} ${BOLD('Bash')}(node hubctl.js list)`,
  `  ${tint(DIM, '⎿')}  5 orbs: Fable 1 to 3, Sonnet 2, Opus 2`, '',
  `${tint(DOT, '●')} ${BOLD('Bash')}(node hubctl.js tell fable-2 "Send Pat the report")`,
  `  ${tint(DIM, '⎿')}  Told Fable 2.`, '',
  `${tint(DOT, '●')} Fable 2 sent Pat the drying report from Outlook.`,
  '  The mock of the report page is ready.', '',
];
const REPLAY = Object.freeze({ data: crlf([...CONVERSATION, ...PROMPT]), running: true, startedAt: NOW - 600000, ended: 0 });
/** A live piece the screen plays after the replay, drawn over the prompt as Claude Code draws it: the next message, its
 * first step, the line that says it works, and the prompt again under them. */
const LIVE_PIECE = `${ESC}4A\r${ESC}J` + crlf([`${BOLD('>')} Have Fable 3 finish the estimate summary.`, '', `${tint(DOT, '●')} ${BOLD('Bash')}(node hubctl.js list)`,
  `  ${tint(DIM, '⎿')}  5 orbs: Fable 1 to 3, Sonnet 2, Opus 2`, '', tint(CLAUDE, '✻ Telling Fable 3… (4s · esc to interrupt)'), '', ...PROMPT]);
const PICKER = boxed(['Which account should the new Sonnet orb use?', '', `${tint(DOT, '❯')} 1. Main`, '  2. Restomo', '  3. Type something.'], 52);
const REPLAY_KEYS = Object.freeze({ data: crlf([...CONVERSATION, `${BOLD('>')} Start a Sonnet orb for the tax table.`, '', ...PICKER,
  tint(DIM, '  Enter to select · ↑/↓ to navigate · Esc to cancel')]), running: true, startedAt: NOW - 600000, ended: 0 });

module.exports = { NOW, ASK_ID, BOXES, LINES, FEED_MID, REPLAY, REPLAY_KEYS, LIVE_PIECE };
