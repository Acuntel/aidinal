# Shell commands: git, the folder a command runs in, shell words, and the decision for a shell call.

# ---------- git, for the ship gate ----------

# git's own options before the subcommand. -C, -c (the same pattern, as every pattern ignores case), --git-dir,
# --work-tree, --namespace, --config-env, --super-prefix and --attr-source may take a value after a space. Each option is read one way only (an atomic
# group), so a long run of options cannot make matching slow.
$script:GitOpts = '(?<pre>(?:\s+(?>-C\s+(?:"[^"]*"|''[^'']*''|\S+)|--(?:git-dir|work-tree|namespace|config-env|super-prefix|attr-source)\s+(?:"[^"]*"|''[^'']*''|\S+)|--?\w[\w-]*(?:=\S+)?))*)'
# A tool's name may end in .cmd, .exe or .ps1 (git.cmd, npm.cmd) and in the quote that closes a full path, as in guard-rules.json's {exe}.
$script:ExeRx = '(?:\.(?:cmd|exe|ps1))?["'']?'
# A package manager's options before its subcommand, each with or without a value, as in guard-rules.json's {opts}.
$script:RunnerOpts = '(?:\s+--?\w[\w-]*(?:=\S+|\s+(?!-)[^\s;&|]+)?)*'
# A push's arguments run to the end of its statement. An & or | that belongs to a redirection (2>&1, &>, >|) stays in.
$script:PushRx = New-Regex ('\bgit' + $script:ExeRx + $script:GitOpts + '\s+push(?![\w-])(?<rest>(?:[^\n;&|)]|(?<=[<>])&|&(?=>)|(?<=>)\|)*)')
# A command before the push that can move HEAD or a branch, so a check of HEAD no longer covers what is pushed.
$script:MovesHeadRx = New-Regex ('\bgit' + $script:ExeRx + $script:GitOpts + '\s+(?:commit|merge|rebase|cherry-pick|am|reset|pull|checkout|switch|revert|update-ref|symbolic-ref|branch)(?![\w-])|\b(?:npm|yarn|pnpm)' + $script:ExeRx + $script:RunnerOpts + '\s+version\b')
$script:CdRx = New-Regex '(?:^|[;&|(\n])\s*(?<cd>cd|chdir|pushd|sl|Set-Location|Push-Location)(?:\s+/d)?\s+(?:-(?:Literal)?Path\s+)?(?<path>"[^"]*"|''[^'']*''|[^\s;&|)]+)'
# Any word that changes the folder. One that CdRx did not follow ({ cd x; ...}, then cd x) leaves the folder unknown.
# A flag is looked for within this many characters of its program's name, so a long command stays quick to read.
$script:SHELL_FLAG_REACH = 300
# Options that change the folder count too: --cd and --chdir (wsl, env), env -C, and -WorkingDirectory.
$script:CdWordRx = New-Regex ('(?<![\w.-])-{0,2}(?:cd|chdir|pushd|popd|sl|Set-Location|Push-Location|Pop-Location|WorkingDirectory)(?![\w.-])' +
  '|(?<![\w.-])env(?:\.exe)?["'']?[^\n;&|]{0,' + $script:SHELL_FLAG_REACH + '}?\s-[a-z]*C(?![\w-])')
# A shell started with a command string (bash -c, cmd /c, pwsh -Command), or a command run on another computer
# through ssh. What runs there is out of the guard's sight. An ssh that only sets git's key (GIT_SSH_COMMAND="ssh -i k") is not one.
# The command-string flag is looked for within SHELL_FLAG_REACH characters of the shell's name, so a long command stays quick to read.
$script:NestedShellRx = New-Regex ('(?<![\w.-])(?:bash|sh|zsh|dash|ksh|cmd|powershell|pwsh)(?:\.exe)?["'']?[^\n;&|]{0,' + $script:SHELL_FLAG_REACH + '}?\s(?:-[a-z]*c|-com\w*|-e|-enc\w*|/[ckr])(?![\w-])|(?<![\w.-]|=["'']?)ssh(?:\.exe)?["'']?\s' +
  '|(?<![\w.-])(?:python[\d.]*|py|node|perl|ruby)(?:\.exe)?["'']?[^\n;&|]{0,' + $script:SHELL_FLAG_REACH + '}?\s(?:-[a-z]*[ce]|--eval|-p|--print)(?![\w-])')
$script:RefRx = New-Regex '^[\w./@{}^~-]+$'
# One shell word at a time: a # that starts a word (a comment), a redirection operator, a word with its quotes, or an unclosed quote to the end.
$script:ShellTokenRx = New-Regex '\G\s*(?:(?<hash>(?<![^\s])#.*)|(?<redir>(?:\d+|[&*])?(?:<<<|<<-?|<>|<&|>>|>\||>&|<|>))|(?<word>(?:"[^"]*"|''[^'']*''|[\\`][<>"''#]|[^\s"''<>])+)|(?<word>["''].*))'
# A statement from a given point to the first newline, ;, &, | or ) outside quotes.
$script:StatementRx = New-Regex '\G(?:"[^"]*"|''[^'']*''|[^\n;&|)])*'

# A statement's words as a shell reads them: quotes stay in each word; redirections (2>&1, > log, 2>$null)
# drop out with their targets; a # that starts a word ends the statement.
function Split-ShellWords([string]$s) {
  $words = New-Object System.Collections.ArrayList; $target = $false
  foreach ($m in $script:ShellTokenRx.Matches($s)) {
    if ($m.Groups['hash'].Success) { break }
    if ($m.Groups['redir'].Success) { $target = $true; continue }
    if ($target) { $target = $false; continue }
    [void]$words.Add($m.Groups['word'].Value)
  }
  return , @($words)
}

# A \ (Bash) or ` (PowerShell) that ends a line continues the command. Here each one and its line break become
# spaces of the same length, so every index still points at the same place in the original.
function Get-FlatCommand([string]$cmd) { return ($cmd -replace '[\\`]\r\n', '   ' -replace '[\\`][\r\n]', '  ') }

function Join-Args([string[]]$list) {
  $quoted = foreach ($a in $list) {
    if ($a -notmatch '[\s"]') { $a } else { '"' + ($a -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"' }
  }
  return ($quoted -join ' ')
}

# Runs git with a time limit. Returns its output, or $null when git is missing, fails or hangs.
function Invoke-Git([string[]]$gitArgs) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = 'git'; $psi.Arguments = Join-Args $gitArgs
  $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true
  $psi.EnvironmentVariables['GIT_TERMINAL_PROMPT'] = '0'
  try { $p = [System.Diagnostics.Process]::Start($psi) } catch { return $null }
  $out = $p.StandardOutput.ReadToEndAsync(); $null = $p.StandardError.ReadToEndAsync()
  if (-not $p.WaitForExit($script:GIT_TIMEOUT_MS)) { try { $p.Kill() } catch { $null = $_ }; return $null }
  if ($p.ExitCode -ne 0) { return $null }
  return $out.Result
}

function Get-GitInfo([string]$dir, $ctx) {
  if (-not $dir) { return $null }
  if ($ctx.Git.ContainsKey($dir)) { return $ctx.Git[$dir] }
  $info = $null
  $out = Invoke-Git @('-C', $dir, 'rev-parse', '--show-toplevel', 'HEAD', '--abbrev-ref', 'HEAD')
  if ($out) {
    $l = @($out -split '\r?\n' | Where-Object { $_ })
    if ($l.Count -ge 3) { $info = @{ top = $l[0]; head = $l[1]; branch = $l[2] } }
  }
  $ctx.Git[$dir] = $info
  return $info
}

# The commit each named ref points at, or $null in its place when it cannot be read.
function Get-GitRefShas([string]$dir, $refs) {
  $list = @($refs)
  if ($list.Count -eq 0) { return , @() }
  foreach ($r in $list) { if (-not $script:RefRx.IsMatch($r)) { return , @($null) } }
  $out = Invoke-Git (@('-C', $dir, 'rev-parse') + @($list | ForEach-Object { $_ + '^{commit}' }))
  if (-not $out) { return , @($null) }
  return , @($out -split '\r?\n' | Where-Object { $_ })
}

# The folder a command at $index runs in: the call's cwd, moved by any cd before it.
function Resolve-CommandDir([string]$cmd, [int]$index, $ctx) {
  $dir = $ctx.Cwd
  foreach ($m in $script:CdRx.Matches($cmd)) {
    if ($m.Index -ge $index -or $null -eq $dir) { break }
    $dir = Resolve-PathFrom $dir $m.Groups['path'].Value
  }
  return $dir
}

# Whether a word that changes the folder comes before $index where CdRx did not follow it.
function Test-UnplacedCd([string]$cmd, [int]$index) {
  $placed = @{}
  foreach ($m in $script:CdRx.Matches($cmd)) { $placed[$m.Groups['cd'].Index] = $true }
  foreach ($m in $script:CdWordRx.Matches($cmd.Substring(0, $index))) { if (-not $placed.ContainsKey($m.Index)) { return $true } }
  return $false
}

# ---------- deciding ----------

function Test-CommandText([string]$text, $rules, $ctx, [bool]$remote) {
  foreach ($group in $rules.Commands) {
    foreach ($rx in $group.regex) { if ($rx.IsMatch($text)) { return (New-Verdict 'ask' $group.why $group.say) } }
  }
  $ships = Find-Ships $text $rules $ctx
  if ($ships.Count -eq 0) { return (New-Verdict 'allow' '' '') }
  return (Test-ShipGate $ships $text $ctx $remote)
}

# A command is read three ways, and any one can ask: with each continued line as spaces (PowerShell reads a `
# line break as a space), with it removed (Bash joins a word split by \ and a line break), and as its shell reads
# its words (see Get-RuleText). A write to a protected path asks. The texts its words run inside ($( ), bash -c and the like) are judged too, as
# nested commands whose ships no local check covers.
function Test-Command([string]$cmd, $rules, $ctx, [bool]$remote = $false, [string]$shell = 'bash', [int]$depth = 0) {
  $flat = Get-FlatCommand $cmd
  $texts = @($flat)
  if ($flat -cne $cmd) { $texts += ($cmd -replace '[\\`]\r?\n', '') }
  $read = Get-RuleText $cmd $shell $rules
  if ($read.text -cne $flat) { $texts += $read.text }
  foreach ($text in $texts) {
    $v = Test-CommandText $text $rules $ctx $remote
    if ($v.verdict -ne 'allow') { return $v }
  }
  $v = Test-ShellWrites $read.writes $rules $ctx
  if ($v.verdict -ne 'allow') { return $v }
  if ($depth -ge $script:NEST_MAX) { return (New-Verdict 'allow' '' '') }
  foreach ($n in $read.nested) {
    $v = Test-Command $n.text $rules $ctx $true $n.shell ($depth + 1)
    if ($v.verdict -ne 'allow') { return $v }
  }
  return (New-Verdict 'allow' '' '')
}

function Test-ShellCall([string]$tool, $toolInput, $rules, $ctx) {
  $cmd = Get-Str $toolInput 'command'
  if ([string]::IsNullOrWhiteSpace($cmd) -and $tool -eq 'Monitor') { $cmd = Get-Str (Get-Prop $toolInput 'ws') 'url' }
  if ([string]::IsNullOrWhiteSpace($cmd)) { return (New-Verdict 'block' 'unreadable' '') }
  $shell = if ($tool -eq 'PowerShell') { 'powershell' } else { 'bash' }
  return (Test-Command $cmd $rules $ctx $false $shell)
}
