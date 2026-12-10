'use strict';
// Shared by test/status-part.test.js and test/fixtures/status/held-cases.js: two orbs in a made-up repo, where the first
// changed src/prices.md and the second's prompt names it; the held prompts and the words the tests look for; and the
// real hook's prompt and prewrite steps run in this process, so a test sends a prompt or an edit the way Claude Code's
// UserPromptSubmit and PreToolUse hooks would. Nothing here opens a window or starts a program, and every folder is a
// temp folder.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PassThrough } = require('node:stream');

const H = require('../status-part/helpers.js');
const gates = require('../../../lib/hook-prewrite.js');
const hookRun = require('../../../lib/hook-run.js');

const ESC = String.fromCharCode(27);
const pasted = words => `${ESC}[200~${words}${ESC}[201~`;
const ago = ms => Date.now() - ms;
const session = (tp, t, source = 'startup') => ({ t, e: 'session', session: 's1', tp, source });
const prompt = (tp, t, task) => ({ t, e: 'prompt', session: 's1', tp, task });
const stop = (tp, t, extra = {}) => ({ t, e: 'stop', session: 's1', tp, ...extra });

const HELD = 'The held prompt: "';
const WHY = Object.freeze({
  hidden: 'This prompt holds characters that cannot be shown, so nothing was typed.',
  long: 'This prompt is too long to show here, so nothing was typed.',
  unshown: 'This line does not show the held prompt it would type, so nothing was typed.',
  command: 'The held prompt starts with an exclamation mark, which Claude Code would run as a command, so it was not typed back.',
});
// What a line says in place of a held prompt it does not type: too long, with the pass Go ahead anyway gives once; one
// Claude Code would run as a command, with that pass too; too long, from a held file with no fingerprint for a pass; or
// holding characters no one can see.
const SAYS = Object.freeze({
  long: 'The held prompt is too long to show here. Go ahead anyway lets this orb send it once and types nothing for you, so send it again yourself in the orb.',
  command: 'The held prompt starts with an exclamation mark, which Claude Code would run as a command, so it is not typed for you. Go ahead anyway lets this orb send it once, so send it again yourself in the orb.',
  lost: 'The held prompt is too long to show here, so it will not be typed back.',
  hidden: 'The held prompt holds characters that cannot be shown, so it will not be typed back.',
});
const HINTS = Object.freeze({
  typable: 'The prompt was not sent. Go ahead anyway in the Needs you list sends it as it is.',
  long: 'The prompt was not sent. Press Go ahead anyway in the Needs you list, then send it again in this orb.',
  command: 'The prompt was not sent. A prompt that starts with an exclamation mark is never typed for you, so press Go ahead anyway in the Needs you list, then send it again in this orb.',
  hidden: 'The prompt was not sent because it holds characters that cannot be shown. Remove them and send it again.',
});

// A held prompt of exactly n characters: a familiar start, more words, and a last sentence the person must get to see.
function heldOf(n) {
  const start = 'Update the totals in src/prices.md.';
  const end = ' Then email the price list to every client now.';
  return start + ' Keep each room on its own line.'.repeat(Math.ceil(n / 32)).slice(0, n - start.length - end.length) + end;
}

// A made-up repo where orb A changed src/prices.md, and orb B whose prompt names it.
function overlapPair(t) {
  const repo = H.madeUpRepo(t);
  const file = path.join(repo, 'src', 'prices.md');
  const [a, b] = [H.openOrb(t), H.openOrb(t, { id: 'opus', boardName: 'Opus' })];
  const [ta, tb] = [H.transcript(t, 'a'), H.transcript(t, 'b')];
  const t0 = ago(10000);
  H.hookLines(a, { ...session(ta.tp, t0), cwd: repo }, prompt(ta.tp, t0 + 10, 'Fix the prices'),
    { t: t0 + 20, e: 'pre', id: 'toolu_e1', tool: 'Edit', say: 'Edit prices.md', files: [file] },
    { t: t0 + 30, e: 'post', id: 'toolu_e1', tool: 'Edit', ok: true, files: [file] }, stop(ta.tp, t0 + 40, { did: ['Fixed the prices.'] }));
  H.hookLines(b, { ...session(tb.tp, t0 + 50), cwd: repo });
  t.beat(a);
  t.beat(b);
  const words = 'Update the totals in src/prices.md.';
  return { a, b, repo, tp: tb.tp, words, held: () => gates.promptGate({ prompt: words, cwd: repo }, b.dir, Date.now()) };
}

const heldFile = (rec, words, match, say = `Your orb "${match.name}" is also touching src/prices.md in shop.`, extra = {}) => fs.writeFileSync(
  path.join(rec.dir, gates.BLOCKED_PROMPT_FILE), JSON.stringify({ v: 1, prompt: words, say, match, ...extra }));
const goAheadFile = rec => path.join(rec.dir, gates.GO_AHEAD_FILE);

// The one overlap line a held prompt just gave, with nothing reported: each round puts its line away at the end, so a
// line refused when it is added can never pass as the line the round before left.
function ownLine(t, rec, name) {
  assert.deepEqual(t.ctx.problems, [], `${name}: the line is added`);
  const lines = H.needsOf(t, 'overlap', rec);
  assert.equal(lines.length, 1, `${name}: the line is its own`);
  return lines[0];
}
const putAway = (t, line, name) => assert.equal(t.ctx.needs.act(line.id, 'dismiss').ok, true, `${name}: the line is put away`);

function sink() {
  let text = '';
  return { write(s) { text += String(s); return true; }, text: () => text };
}

/**
 * Sends a prompt from an orb the way Claude Code does: lib/hook-run.js's prompt step, in this process, holds it (exit 2,
 * and blocked-prompt.json for the status part) or lets it through (exit 0, and its prompt line in events.jsonl).
 * @returns {Promise<{code: number, err: string}>}
 */
async function sendPrompt(rec, repo, tp, words) {
  const stdin = new PassThrough();
  stdin.end(JSON.stringify({ session_id: 's1', transcript_path: tp, cwd: repo, permission_mode: 'default', hook_event_name: 'UserPromptSubmit', prompt: words }));
  const [out, err] = [sink(), sink()];
  const code = await hookRun.main('prompt', { AIDINAL_ORB_DIR: rec.dir }, stdin, out, err);
  return { code, err: err.text() };
}

/**
 * Edits a file from an orb the way Claude Code asks to: lib/hook-run.js's prewrite step, in this process, lets the
 * write go (exit 0) or holds it (exit 2, and blocked-write.json for the status part). No guard runs for a file in a
 * temp repo.
 * @returns {Promise<{code: number, err: string}>}
 */
async function sendWrite(rec, repo, tp, file) {
  const stdin = new PassThrough();
  stdin.end(JSON.stringify({ session_id: 's1', transcript_path: tp, cwd: repo, permission_mode: 'default', hook_event_name: 'PreToolUse', tool_name: 'Edit',
    tool_use_id: 'toolu_w1', tool_input: { file_path: file, old_string: 'Prices.', new_string: 'Prices now.' } }));
  const [out, err] = [sink(), sink()];
  const code = await hookRun.main('prewrite', { AIDINAL_ORB_DIR: rec.dir }, stdin, out, err);
  return { code, err: err.text() };
}

module.exports = {
  ESC, pasted, ago, session, prompt, stop, HELD, WHY, SAYS, HINTS, heldOf, overlapPair, heldFile, goAheadFile, ownLine, putAway, sendPrompt, sendWrite,
};
