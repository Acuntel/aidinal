// Local model upkeep, by script. A new model replaces an old one only when it beats it on Brady's own replay tests.
//
//   node box/models.js status                         what is on disk, and each model's replay score
//   node box/models.js refresh                        re-pull every installed tag, so a republished model is current
//   node box/models.js news                           newer models in the Ollama library that are not on this computer
//   node box/models.js try <tag> <repo> [--replace <old tag>] [--limit n]
//        download <tag>, replay the repo's tasks on it, and print both scores. With --replace, the old model is
//        deleted and the model list updated, but only if the new one scored higher with nothing outside the task.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT, cfg, ENV, clip } = require('./lib');
const replay = require('./replay');

const ollama = (args, show) => spawnSync('ollama', args, { env: ENV, encoding: 'utf8', windowsHide: true, stdio: show ? 'inherit' : 'pipe' });
async function onDisk() { const t = await (await fetch(cfg.ollama + '/api/tags', { signal: AbortSignal.timeout(4000) })).json(); return Object.fromEntries((t.models || []).map(m => [m.name, Math.round(m.size / 2 ** 30)])); }
const scoreOf = tag => replay.scores().find(s => s.model === tag);

async function status() {
  const disk = await onDisk();
  for (const m of cfg.models.filter(x => x.kind === 'local')) {
    const s = scoreOf(m.model);
    console.log(m.name.padEnd(13) + (disk[m.model] !== undefined ? ('on disk, ' + disk[m.model] + ' GB').padEnd(18) : 'not downloaded'.padEnd(18)) + (s ? s.pass + ' of ' + s.tasks + ' replay tasks (' + s.rate + '%), about ' + s.seconds + ' s each' : 'no replay score yet'));
  }
}
async function refresh() { const disk = await onDisk(); for (const tag of Object.keys(disk)) { console.log('Refreshing ' + tag); ollama(['pull', tag], true); } }

async function news() {
  const have = new Set(cfg.models.map(m => m.model.split(':')[0]));
  const html = await (await fetch('https://ollama.com/library?sort=newest', { signal: AbortSignal.timeout(15000) })).text();
  const seen = new Set(), rows = [];
  for (const m of html.matchAll(/href="\/library\/([a-z0-9._-]+)"/g)) {
    const name = m[1]; if (seen.has(name)) continue; seen.add(name);
    const seg = html.slice(m.index, m.index + 4500).replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const next = seg.indexOf(' tags ', 40), text = seg.slice(0, next > 0 ? next + 60 : 400);
    if (!/\btools\b/.test(text)) continue;                                   // a coding agent needs tool calling
    rows.push({ name, have: have.has(name), cloudOnly: /\bcloud\b/.test(text) && !/\d+ tags/.test(text), text: clip(text.replace(/^href=\S+\s+class=\S+(\s+\S+=\S+)*\s*>?/, '').trim(), 150) });
    if (rows.length >= 15) break;
  }
  if (!rows.length) { console.log('The library page could not be read. Its layout may have changed.'); return; }
  for (const r of rows) console.log((r.have ? 'have   ' : r.cloudOnly ? 'cloud  ' : 'NEW    ') + r.name.padEnd(24) + r.text);
  console.log('\n"NEW" can be downloaded and tested with: node box/models.js try <name:tag> <repo>. "cloud" runs on paid servers, not here.');
}

async function tryModel(tag, repo, oldTag, limit) {
  console.log('Downloading ' + tag + ' (free; it uses disk space).'); const p = ollama(['pull', tag], true);
  if (p.status !== 0) { console.log('The download failed.'); return; }
  await replay.run(repo, tag, limit);
  const fresh = scoreOf(tag), old = oldTag ? scoreOf(oldTag) : replay.scores().filter(s => s.model !== tag)[0];
  console.log('\nNew: ' + tag + ' ' + (fresh ? fresh.rate + '% (' + fresh.pass + ' of ' + fresh.tasks + '), ' + fresh.outside + ' outside the task' : 'no score'));
  console.log('Old: ' + (old ? old.model + ' ' + old.rate + '% (' + old.pass + ' of ' + old.tasks + ')' : 'no older score to compare with'));
  if (!oldTag) return;
  const better = fresh && old && fresh.tasks >= old.tasks && fresh.rate > old.rate && fresh.outside === 0;
  if (!better) { console.log('It did not beat ' + oldTag + ', so nothing was replaced. ' + tag + ' stays on disk until you remove it: ollama rm ' + tag); return; }
  const file = path.join(ROOT, 'models.json'), list = JSON.parse(fs.readFileSync(file, 'utf8')), entry = list.models.find(m => m.model === oldTag);
  if (entry) { entry.model = tag; entry.full = tag; entry.name = clip(tag.split(':')[0], 12); entry.note = 'Local and free. Replaced ' + oldTag + ' at ' + fresh.rate + '% against ' + old.rate + '%'; fs.writeFileSync(file, JSON.stringify(list, null, 2)); }
  ollama(['rm', oldTag], true); console.log('Replaced ' + oldTag + ' with ' + tag + ' and deleted the old one.');
}

(async () => {
  const [cmd, a, b, ...rest] = process.argv.slice(2), ri = rest.indexOf('--replace'), li = rest.indexOf('--limit');
  try {
    if (cmd === 'status') await status();
    else if (cmd === 'refresh') await refresh();
    else if (cmd === 'news') await news();
    else if (cmd === 'try' && a && b) await tryModel(a, b, ri >= 0 ? rest[ri + 1] : null, li >= 0 ? Number(rest[li + 1]) : undefined);
    else console.log('Use: status | refresh | news | try <tag> <repo> [--replace <old tag>] [--limit n]');
  } catch (e) { console.log('That did not work: ' + e.message); }
})();
