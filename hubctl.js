// The Updates orb's hands. Its Claude Code runs this to see and steer the other orbs.
//   node hubctl.js list | tell "<orb>" "<message>" | open <model id> "<message>" | stop "<orb>" | close "<orb>" | mock "<orb>"
'use strict';
const [cmd, a, b] = process.argv.slice(2);
const port = process.env.AIDINAL_PORT, token = process.env.AIDINAL_TOKEN;
if (!port || !token) { console.log('This only works from inside the Updates orb.'); process.exit(1); }
if (!cmd) { console.log('Say what to do: list, tell, open, stop, close or mock.'); process.exit(1); }
fetch(`http://127.0.0.1:${port}/api/hub/${encodeURIComponent(cmd)}`, { method: 'POST', headers: { 'x-aidinal': token, 'content-type': 'application/json' }, body: JSON.stringify({ a: a || '', b: b || '' }), signal: AbortSignal.timeout(15000) })
  .then(async r => { const j = await r.json().catch(() => ({})); console.log(j.say || j.error || 'No answer.'); process.exit(r.ok && !j.error ? 0 : 1); })
  .catch(e => { console.log('Aidinal did not answer: ' + e.message); process.exit(1); });
