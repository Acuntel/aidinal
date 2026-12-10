// The main orb's hands. Its Claude Code runs this to see and steer the orbs on this computer, ask its person first,
// and write notes for the workspace.
//   node hubctl.js list | tell "<orb>" "<message>" | open <model id> "<message>" | propose <model id> "<the job>"
//                  | need "<orb>" "<one full sentence>" | note <type> "<description>" "<body>" | stop | close | mock "<orb>"
'use strict';
const [cmd, a, b, c] = process.argv.slice(2);
const port = process.env.AIDINAL_PORT, token = process.env.AIDINAL_TOKEN;
const WAIT_MS = 15000;
if (!port || !token) { console.log('This only works from inside the main orb.'); process.exit(1); }
if (!cmd) { console.log('Say what to do: list, tell, open, propose, need, note, stop, close or mock.'); process.exit(1); }
fetch(`http://127.0.0.1:${port}/api/hub/${encodeURIComponent(cmd)}`, { method: 'POST', headers: { 'x-aidinal': token, 'content-type': 'application/json' },
  body: JSON.stringify({ a: a || '', b: b || '', c: c || '' }), signal: AbortSignal.timeout(WAIT_MS) })
  .then(async r => { const j = await r.json().catch(() => ({})); console.log(j.say || j.error || 'No answer.'); process.exit(r.ok && !j.error ? 0 : 1); })
  .catch(e => { console.log('Aidinal did not answer: ' + e.message); process.exit(1); });
