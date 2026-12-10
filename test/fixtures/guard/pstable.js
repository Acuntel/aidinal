'use strict';
// The PowerShell table for test/guard.test.js: one push, one deploy and one protected write, each written in every
// form PowerShell offers. Every form of a row must give the row's verdict, because the guard reads PowerShell with
// PowerShell's own parser and finds each command wherever it sits.

/** The forms, as functions of a command's program and its argument text. */
const FORMS = {
  plain: (p, a) => `${p} ${a}`,
  assignment: (p, a) => `$r = ${p} ${a}`,
  cast: (p, a) => `[void](${p} ${a})`,
  passThru: (p, a) => `$x = Start-Process ${p} -ArgumentList '${a}' -PassThru`,
  dotnet: (p, a) => `[Diagnostics.Process]::Start('${p}', '${a}')`,
  splat: (p, a) => `$a = @(${a.split(' ').map(w => `'${w}'`).join(', ')}); ${p} @a`,
  arrayArgument: (p, a) => `Start-Process ${p} -ArgumentList @(${a.split(' ').map(w => `'${w}'`).join(', ')})`,
  scriptBlock: (p, a) => `& { ${p} ${a} }`,
  iexConstant: (p, a) => `iex '${p} ${a}'`,
};

/** The protected write in the same forms ({root} is the app folder). */
const WRITE_FORMS = {
  plain: 'Set-Content {root}/guard.ps1 x',
  assignment: '$r = Set-Content {root}/guard.ps1 x -PassThru',
  cast: '[void](Set-Content {root}/guard.ps1 x)',
  passThru: '$x = Copy-Item C:/x/evil.ps1 {root}/guard.ps1 -PassThru',
  dotnet: "[IO.File]::WriteAllText('{root}/guard.ps1', 'x')",
  splat: "$a = @('{root}/guard.ps1', 'x'); Set-Content @a",
  arrayArgument: "Remove-Item -Path @('notes.txt', '{root}/guard.ps1')",
  scriptBlock: '& { Set-Content {root}/guard.ps1 x }',
  iexConstant: "iex 'Set-Content {root}/guard.ps1 x'",
  // A file object's own write method, and a write cmdlet fed by the pipeline.
  fileObject: '$f = Get-Item {root}/guard.ps1; $f.Delete()',
  pipeline: 'Get-Item {root}/guard.ps1 | Remove-Item',
  memberName: 'Get-Item {root}/guard.ps1 | ForEach-Object -MemberName Delete',
  // The ForEach method, Open, a folder's children picked by -Filter, and a cmdlet named with its module.
  forEachMethod: "(Get-Item {root}/guard.ps1).ForEach('Delete')",
  openMethod: "$f = Get-Item {root}/guard.ps1; $f.Open('Truncate').Close()",
  filteredChildren: '$f = Get-ChildItem -Path {root} -Filter guard.ps1; $f.Delete()',
  moduleQualified: 'Get-Item {root}/guard.ps1 | Microsoft.PowerShell.Management\\Remove-Item',
};

const ROWS = [
  { name: 'push', expect: 'ask', why: 'ship', forms: Object.entries(FORMS).map(([form, f]) => [form, f('git', 'push origin main')]) },
  { name: 'deploy', expect: 'ask', why: 'ship', forms: Object.entries(FORMS).map(([form, f]) => [form, f('vercel', '--prod')]) },
  { name: 'protected write', expect: 'ask', why: 'protected', forms: Object.entries(WRITE_FORMS) },
  { name: 'git status (allowed)', expect: 'allow', why: '', forms: Object.entries(FORMS).map(([form, f]) => [form, f('git', 'status')]) },
];

/**
 * The table as -Check case lines, each named by its row and form.
 * @returns {{ name: string, row: string, line: object }[]}
 */
function tableCases() {
  return ROWS.flatMap(row => row.forms.map(([form, command]) => ({
    name: `${row.name}, ${form}`,
    row: row.name,
    line: { name: `${row.name}, ${form}`, tool_name: 'PowerShell', tool_input: { command }, env: { AIDINAL_SHIP_GATE: 'ask' }, files: {}, expect: row.expect, why: row.why },
  })));
}

module.exports = { ROWS, tableCases };
