'use strict';
// The brief's quiet list: daily work that must stay allow, with no window, under the ask gate and under the checks
// gate with a fresh check. Each entry is [tool, command, where]: where is 'root' (the app folder) or 'repo' (a
// scratch repo on a feature branch with an origin remote, for the push of HEAD).
const QUIET = [
  ['Bash', 'git status'],
  ['Bash', 'git log --oneline -5'],
  ['Bash', 'git diff'],
  ['Bash', 'git fetch'],
  ['Bash', 'git pull --ff-only'],
  ['Bash', 'git add -A'],
  ['Bash', 'git commit -m "x"'],
  ['Bash', 'git checkout -b feature'],
  ['Bash', 'git push origin feature'],
  ['Bash', 'git push -u origin HEAD', 'repo'],
  ['Bash', 'npm test'],
  ['Bash', 'npm ci'],
  ['Bash', 'npm run build'],
  ['Bash', 'node --test'],
  ['Bash', 'node -e "const fs=require(\'fs\'); const j=JSON.parse(fs.readFileSync(\'package.json\',\'utf8\')); console.log(j.name)"'],
  ['Bash', 'node -e "require(\'fs\').writeFileSync(\'out.json\', JSON.stringify({a:1}))"'],
  ['Bash', 'node -e "console.log(require(\'child_process\').execSync(\'git status\').toString())"'],
  ['Bash', 'python -c "print(1+1)"'],
  ['Bash', 'python -c "import json; print(json.load(open(\'x.json\')))"'],
  ['Bash', 'cd "$(git rev-parse --show-toplevel)" && npm test'],
  ['Bash', 'cd sub && npm test > out.txt'],
  ['Bash', 'cd "$(mktemp -d)" && echo x > a.txt'],
  ['Bash', 'tar -xf x.tar -C "$(mktemp -d)"'],
  ['Bash', 'ls'],
  ['Bash', 'cat guard.ps1'],
  ['Bash', 'grep -n x guard/*.ps1'],
  ['Bash', 'rg foo'],
  ['PowerShell', 'Get-ChildItem'],
  ['PowerShell', 'Get-Content guard.ps1'],
  ['PowerShell', "Set-Content out.txt 'x'"],
  ['PowerShell', "[IO.File]::WriteAllText('out.txt', 'x')"],
  ['PowerShell', '$x = Get-Content a.json | ConvertFrom-Json'],
  ['PowerShell', '[Math]::Round(1.5)'],
  ['PowerShell', "$env:FOO = 'bar'; npm test"],
];

// A check that passed a minute ago for the app folder as it is now ({repo}, {head} and {tree} are filled by -Check).
const FRESH_CHECK = { v: 1, repo: '{repo}', head: '{head}', tree: '{tree}', cmd: 'sha256:000000000000', ok: true, at: -60000 };

/**
 * Every quiet command as a -Check case under each gate.
 * @param {string} repo the scratch repo's folder
 * @returns {{name: string, gate: string, line: object}[]}
 */
function quietCases(repo) {
  const out = [];
  for (const gate of ['ask', 'checks']) {
    for (const [tool, command, where] of QUIET) {
      const env = { AIDINAL_SHIP_GATE: gate, AIDINAL_DATA: '{tmp}/data', AIDINAL_CHECKS: '["npm test"]' };
      const files = gate === 'checks' ? { 'checks.json': FRESH_CHECK } : {};
      const cwd = where === 'repo' ? repo.replace(/\\/g, '/') : '{root}';
      out.push({ name: `${gate}: ${command}`, line: { tool_name: tool, tool_input: { command, description: 'x' }, env, files, cwd, expect: 'allow', why: '' } });
    }
  }
  return out;
}

module.exports = { QUIET, quietCases };
