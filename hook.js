// Claude Code runs this from its hooks inside an Aidinal orb. It does two jobs:
//  1. tells the orb what its Claude Code is doing (working, done, waiting on Brady);
//  2. keeps the team board, so every orb knows what the others were asked, what they did, and any notes sent to it.
// Outside Aidinal (no AIDINAL_ORB_KEY) it does nothing.
'use strict';
const fs = require('fs');
const event = process.argv[2] || '';
const KEY = process.env.AIDINAL_ORB_KEY, NAME = process.env.AIDINAL_ORB_NAME || 'Orb', BOARD = process.env.AIDINAL_BOARD, STATE = process.env.AIDINAL_ORB_STATE;
if (!KEY) process.exit(0);

const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const setState = s => { if (STATE) { try { fs.writeFileSync(STATE, s + ' ' + Date.now()); } catch { } } };
function load() { try { const b = JSON.parse(fs.readFileSync(BOARD, 'utf8')); return { orbs: b.orbs || {}, notes: Array.isArray(b.notes) ? b.notes : [], inbox: b.inbox || {} }; } catch { return { orbs: {}, notes: [], inbox: {} }; } }
function save(b) { if (!BOARD) return; b.notes = b.notes.slice(-40); const tmp = BOARD + '.' + process.pid + '.tmp'; try { fs.writeFileSync(tmp, JSON.stringify(b)); fs.renameSync(tmp, BOARD); } catch { try { fs.unlinkSync(tmp); } catch { } } }
function section(text, title) {
  const m = new RegExp('\\*\\*' + title + '\\*\\*:?\\s*\\n((?:\\s*[-*] .*(?:\\n|$))+)', 'i').exec(text || '');
  return m ? m[1].split('\n').map(l => l.replace(/^\s*[-*]\s+/, '').trim()).filter(Boolean) : [];
}
// The last thing the model wrote this turn: given directly by newer Claude Code, else read from the session's own log.
function lastReply(input) {
  if (typeof input.last_assistant_message === 'string' && input.last_assistant_message) return input.last_assistant_message;
  try {
    const lines = fs.readFileSync(input.transcript_path, 'utf8').trimEnd().split('\n');
    for (let i = lines.length - 1; i >= 0 && i > lines.length - 60; i--) {
      const o = JSON.parse(lines[i]); if (o.type !== 'assistant' || !o.message) continue;
      const t = (o.message.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim(); if (t) return t;
    }
  } catch { }
  return '';
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { raw += d; });
process.stdin.on('end', () => {
  let input = {}; try { input = JSON.parse(raw); } catch { }
  const now = Date.now();

  if (event === 'prompt') {
    setState('working');
    const b = load();
    const mine = b.inbox[KEY] || []; delete b.inbox[KEY];
    b.orbs[KEY] = { ...(b.orbs[KEY] || {}), name: NAME, task: clip(input.prompt, 160), status: 'working', session: input.session_id || (b.orbs[KEY] || {}).session || '', at: now };
    save(b);
    const others = Object.entries(b.orbs).filter(([k, o]) => k !== KEY && now - (o.at || 0) < 12 * 3600 * 1000 && (o.task || o.last));
    const out = [];
    if (others.length) { out.push('Other agents working for Brady in Aidinal right now:'); for (const [, o] of others) out.push(`- ${o.name} (${o.status === 'working' ? 'working now' : 'idle'})` + (o.task ? `: asked to "${o.task}"` : '') + (o.last ? `. Its last result: ${o.last}` : '')); }
    const notes = b.notes.filter(n => !n.to).slice(-10);
    if (notes.length) { out.push('Notes the team has posted:'); for (const n of notes) out.push(`- ${n.from}: ${n.text}`); }
    if (mine.length) { out.push('Messages sent to you by other agents:'); for (const n of mine) out.push(`- ${n.from}: ${n.text}`); }
    if (out.length) {
      const roster = others.map(([, o]) => o.name).join(', ');
      process.stdout.write(`<team-board>\nYou are ${NAME}.` + (roster ? ` You can message these agents with an @Name line: ${roster}.` : '') + `\n${out.join('\n')}\n</team-board>\n`);
    }
    return;
  }

  if (event === 'stop') {
    setState('done');
    const text = lastReply(input), b = load(), did = section(text, 'Did');
    const plain = String(text).split(/\*\*For the team\*\*/i)[0].replace(/\*\*/g, '').replace(/^\s*[-*]\s+/gm, '');
    b.orbs[KEY] = { ...(b.orbs[KEY] || {}), name: NAME, last: did.length ? clip(did.join('; '), 320) : clip(plain, 220), status: 'idle', at: now };
    for (const line of section(text, 'For the team')) {
      const to = /^@([^:]+):\s*(.+)$/.exec(line);
      if (to) {
        const want = to[1].trim().toLowerCase();
        const hit = Object.entries(b.orbs).find(([k, o]) => k !== KEY && o.name && (o.name.toLowerCase() === want || o.name.toLowerCase().startsWith(want)));
        if (hit) { (b.inbox[hit[0]] = b.inbox[hit[0]] || []).push({ from: NAME, text: clip(to[2], 400), at: now }); b.notes.push({ from: NAME, to: hit[1].name, text: clip(to[2], 300), at: now }); continue; }
      }
      b.notes.push({ from: NAME, text: clip(line, 300), at: now });
    }
    save(b);
    return;
  }

  // The orb wrote or changed a page: remember it as this orb's last mock, so a double-click can open it.
  if (event === 'tool') {
    const f = String((input.tool_input || {}).file_path || '');
    if (/\.html?$/i.test(f)) { const b = load(); b.orbs[KEY] = { ...(b.orbs[KEY] || {}), name: NAME, mock: f, mockAt: now }; save(b); }
    return;
  }

  if (event === 'notify') {
    // "Claude is waiting for your input" after a finished turn is not a question: the orb stays "done".
    const idle = input.notification_type === 'idle_prompt' || /waiting for your input/i.test(input.message || '');
    if (!idle) setState('waiting');
  }
});
