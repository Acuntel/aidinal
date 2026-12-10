# Shell commands: git, the folder a command runs in, shell words, and the decision for a shell call.

# ---------- git, for the ship gate ----------

# git's own options before the subcommand. -C, -c (the same pattern, as every pattern ignores case), --git-dir,
# --work-tree, --namespace, --config-env, --super-prefix and --attr-source may take a value after a space. Each option is read one way only (an atomic
# group), so a long run of options cannot make matching slow.
$script:GitOpts = '(?<pre>(?:\s+(?>-[Cc]\s+(?:(?:[^\s"'']*(?:"[^"]*"|''[^'']*''))+[^\s"'']*|\S+)|--(?:git-dir|work-tree|namespace|config-env|super-prefix|attr-source)\s+(?:"[^"]*"|''[^'']*''|\S+)|--?\w[\w-]*(?:=\S+)?))*)'
# A tool's name may end in .cmd, .exe or .ps1 (git.cmd, npm.cmd) and in the quote that closes a full path, as in guard-rules.json's {exe}.
$script:ExeRx = '(?:\.(?:cmd|exe|ps1))?["'']?'
# A package manager's options before its subcommand, each with or without a value, as in guard-rules.json's {opts}.
$script:RunnerOpts = '(?:\s+--?\w[\w-]*(?:=\S+|\s+(?!-)[^\s;&|]+)?)*'
# A push's arguments run to the end of its statement. An & or | that belongs to a redirection (2>&1, &>, >|) stays in.
# git send-pack is a push too: git send-pack <repository> <ref>... (R8 judges it like git push).
$script:PushRx = New-Regex ('\bgit' + $script:ExeRx + $script:GitOpts + '\s+(?:push|send-pack)(?![\w-])(?<rest>(?:[^\n;&|)]|(?<=[<>])&|&(?=>)|(?<=>)\|)*)')
# A command before the push that can move HEAD or a branch, so a check of HEAD no longer covers what is pushed.
$script:MovesHeadRx = New-Regex ('\bgit' + $script:ExeRx + $script:GitOpts + '\s+(?:commit|merge|rebase|cherry-pick|am|reset|pull|checkout|switch|revert|update-ref|symbolic-ref|branch)(?![\w-])|\b(?:npm|yarn|pnpm)' + $script:ExeRx + $script:RunnerOpts + '\s+version\b')
$script:CdRx = New-Regex '(?:^|[;&|(\n])\s*(?<cd>cd|chdir|pushd|sl|Set-Location|Push-Location)(?:\s+/d)?\s+(?:-(?:Literal)?Path\s+)?(?<path>"[^"]*"|''[^'']*''|[^\s;&|)]+)'
# Any word that changes the folder. One that CdRx did not follow ({ cd x; ...}, then cd x) leaves the folder unknown.
# A flag is looked for within this many characters of its program's name, so a long command stays quick to read.
$script:SHELL_FLAG_REACH = 300
# Options that change the folder count too: --cd and --chdir (wsl, env), env -C, and -WorkingDirectory.
$script:CdWordRx = New-Regex ('(?<![\w.-])-{0,2}(?:cd|chdir|pushd|popd|sl|Set-Location|Push-Location|Pop-Location|WorkingDirectory)(?![\w.-])|\.chdir(?![\w-])' +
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
  $words = [System.Collections.ArrayList]::new(); $target = $false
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
    $l = $out.Split([char[]]"`r`n", [StringSplitOptions]::RemoveEmptyEntries)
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

# The folder a command at $index runs in: the call's cwd, moved by any cd before it. $null when nested text runs
# in a folder the guard lost track of.
function Resolve-CommandDir([string]$cmd, [int]$index, $ctx) {
  if ($ctx['Lost']) { return $null }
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

# cd (or pushd) to the top of the repo, as Resolve-SafeCommand reads it.
$script:TopCdRx = New-Regex '(?:^|[\s;&|({])(?:cd|pushd)\s+"?\$\(\s*git\s+rev-parse\s+--show-toplevel\s*\)"?(?=[\s;&|)}]|$)'
# What a text sets in the context it is read in: the names it assigns (at the top; nested text that sets a name the
# guard cannot read adds *), CDPATH, whether it is loose text, and whether cd "$(git rev-parse --show-toplevel)" is
# followed: only when no other folder change comes in the text, and nothing in it points git elsewhere (a GIT_* name,
# HOME, XDG_CONFIG_HOME, a name the guard cannot read, git -c, git config).
function Set-CommandContext([string]$cmd, $ctx, [int]$depth, [string]$mode) {
  if ($depth -eq 0) {
    $plain = $cmd -replace '[''"\\`^]', ''
    $ctx['Assigned'] = Get-AssignedNames $cmd $plain; $ctx['CdPath'] = $script:CdPathRx.IsMatch($plain) -or $ctx.Assigned.ContainsKey('*')
  } else {
    $a0 = $ctx['Assigned']
    if (-not ($a0 -and $a0.ContainsKey('*')) -and (Test-AnyAssign $cmd)) {
      $a = if ($a0) { $a0.Clone() } else { @{} }
      $a['*'] = $true; $ctx['Assigned'] = $a; $ctx['CdPath'] = $true
    }
  }
  $ctx['Loose'] = $mode -eq 'loose'
  $ctx['TopOk'] = $cmd.IndexOf('show-toplevel') -ge 0 -and $script:FolderWordRx.Matches($cmd).Count -eq $script:TopCdRx.Matches($cmd).Count -and
    -not (Test-GitPointedElsewhere $cmd $ctx)
}

# git given config on its command line, or git config run, anywhere in a text.
$script:GitAnyConfigRx = New-Regex '\bgit(?:\.exe)?["'']?\s+(?:[^\n;&|]*\s)?(?:-c|--config-env)(?:[\s=]|$)|\bgit(?:\.exe)?["'']?\s+(?:[^\n;&|]*\s)?config\b'

# Whether a text may point git at another repository or config than the folder's own: it sets a GIT_* name, HOME,
# XDG_CONFIG_HOME or a name the guard cannot read, or runs git -c or git config.
function Test-GitPointedElsewhere([string]$cmd, $ctx) {
  $a = $ctx['Assigned']
  if ($a) {
    foreach ($k in $a.Keys) {
      $n = ([string]$k -replace '^env:', '').ToUpperInvariant()
      if ($n -eq '*' -or $n.StartsWith('GIT_') -or $n -eq 'HOME' -or $n -eq 'XDG_CONFIG_HOME') { return $true }
    }
  }
  return $script:GitAnyConfigRx.IsMatch($cmd)
}

# ---------- deciding ----------

# $writes (optional) are the writes of the command whose rule text this is, so a ship of the working folder after
# one of them does not count as checked; $gits are its git commands (see Find-Ships).
function Test-CommandText([string]$text, $rules, $ctx, [bool]$remote, $writes = $null, [bool]$rule = $true, $gits = $null) {
  if ($rules.CommandsAny -and $rules.CommandsAny.IsMatch($text)) {
    foreach ($group in $rules.Commands) {
      foreach ($rx in $group.regex) { if ($rx.IsMatch($text)) { return (New-Verdict 'ask' $group.why $group.say) } }
    }
  }
  $ships = Find-Ships $text $rules $ctx $rule $gits
  if ($ships.Count -eq 0) { return (New-Verdict 'allow' '' '') }
  return (Test-ShipGate $ships $text $ctx $remote $writes)
}

# Variables a command sets itself (X=..., X[0]=, ${X:=x}, export X=, read X Y, for X in, select X, printf -v X,
# mapfile X, getopts s X, $x = ..., $env:X = ..., ${env:X} = ..., env:X as a path, (Get-PSProvider
# FileSystem).Home = for ~, set X=): their values are not the call's own, so the guard does not read them from its
# environment.
$script:AssignedRx = @{
  bash = New-Regex ('(?:^|[\s;&|(`])(?:(?:export|local|declare|typeset|readonly)\s+(?:-\w+\s+)*)?(?<n>[A-Za-z_]\w*)(?:\[[^\]]*\])?\+?=|\$\{(?<n>[A-Za-z_]\w*):?=' +
    '|\b(?:for|select)\s+(?<n>[A-Za-z_]\w*)|\bread\s+(?:-\w+\s+(?:(?:"[^"]*"|''[^'']*'')\s+)?)*(?:(?<n>[A-Za-z_]\w*)\b[ \t]*)+|\bprintf\s+(?:-\w+\s+)*?-v\s*(?<n>[A-Za-z_]\w*)' +
    '|\b(?:mapfile|readarray)\s+(?:-\w+\s+(?:[^\s-]\S*\s+)?)*(?<n>[A-Za-z_]\w*)|\bgetopts\s+\S+\s+(?<n>[A-Za-z_]\w*)')
  powershell = New-Regex ('\$\{?(?<n>(?:env:)?[A-Za-z_]\w*)\}?\s*[-+*/]?=(?!=)|(?<![\w$])(?<!\$\{)env:[\\/]?(?<e>[A-Za-z_]\w*)|SetEnvironmentVariable\(\s*[''"](?<e>\w+)' +
    '|\.(?<n>Home)\s*=(?!=)')
  cmd = New-Regex '\bset\s+"?(?<n>[A-Za-z_]\w*)='
}

# A word that does not start with an expansion: plain characters and quoted strings, up to a space or operator.
$script:SafeWord = '(?:[^\s"''$`;&|<>()]|"[^"$`][^"]*"|''[^'']*''|"")(?:[^\s"''`;&|<>()]|"[^"]*"|''[^'']*'')*'
# A command that sets a variable whose name the guard cannot read: in bash (where a command starts, so prose such as
# a commit message does not count) a name built at run time (export "$n=x", declare $(cat x), read "$n", printf -v
# "$n", getopts s "$n") or a nameref (declare -n r=X; r=x sets X); in PowerShell the env: drive without a plain
# name ("env:$n", 'env:' + $n, ni env: -Name X, cd env:, Rename-Item env:A B, ...\Environment::X) or
# SetEnvironmentVariable with a name that is not a plain string. Then no variable keeps its value from the call.
$script:EnvDrive = '(?<![\w$])(?<!\$\{)env:'
$script:AnyAssignRx = @{
  bash = New-Regex ('(?-i)(?:^|[;&|({\n`]|\b(?:then|do|else|elif|eval|exec|command|builtin|time|nohup|sudo|if|while|until)\s+["'']?)\s*(?:[A-Za-z_]\w*=\S*\s+)*' +
    '(?:(?:export|local|declare|typeset|readonly|read|mapfile|readarray)(?>(?:\s+' + $script:SafeWord + ')*)\s+"?[$`]|printf\s+(?:\S+\s+)*?-v\s*"?[$`]' +
    '|getopts\s+\S+\s+"?[$`]|(?:declare|local|typeset)\s+(?:-[A-Za-z]+\s+)*-[A-Za-z]*n[A-Za-z]*(?=\s))')
  env = New-Regex ($script:EnvDrive + '[\\/]?(?:["'']?[$(]|["'']\s*\+)|\b(?:Rename-Item|rni|ren|Move-Item|mi|move|mv)\b[^;&|\n]*?' + $script:EnvDrive +
    '|\b(?:New-Item|ni|Set-Item|si|Set-Content|sc|Add-Content|ac|Copy-Item|cpi|copy|cp|Set-Location|cd|sl|chdir|Push-Location|pushd)\b[^;&|\n]*?' +
    $script:EnvDrive + '(?![\\/]?[A-Za-z_])|\bEnvironment::|SetEnvironmentVariable(?!\(\s*[''"]\w+[''"]\s*,)')
}

function Test-AnyAssign([string]$cmd) {
  if ($script:AnyAssignRx.bash.IsMatch($cmd)) { return $true }
  return ($cmd.IndexOf('env', [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $script:AnyAssignRx.env.IsMatch($cmd))
}

# CDPATH named in the command once its quotes and escapes are gone, however it is set (CDPATH=, +=, ${CDPATH:=x},
# read, printf -v, mapfile, export CD''PATH=, $env:CDPATH), though not where it is only read ($CDPATH, ${CDPATH:-x}),
# or bash's cdable_vars (cd X goes to $X): bash's cd may then go where the guard cannot follow (see Set-FolderTo).
$script:CdPathRx = New-Regex '(?<![\w$])(?<!\$\{)CDPATH\b|\$\{CDPATH:?=|\bcdable_vars\b'

# What a text needs for any pattern of AssignedRx to match in it, besides an =.
$script:AssignHintRx = New-Regex '\b(?:for|select|read|printf|mapfile|readarray|getopts)\b|env:|SetEnvironmentVariable'

# The names a command sets, read in the command as written and in $plain, the same with its quotes and escapes gone
# (read "X", export "X=1" and printf -v 'X' set X too). * stands for every name (see AnyAssignRx).
function Get-AssignedNames([string]$cmd, [string]$plain = '') {
  $names = @{}
  $texts = if ($plain -and $plain -cne $cmd) { @($cmd, $plain) } else { @($cmd) }
  foreach ($text in $texts) {
    if ($text.IndexOf('=') -lt 0 -and -not $script:AssignHintRx.IsMatch($text)) { continue }
    foreach ($shell in 'bash', 'powershell', 'cmd') {
      foreach ($m in $script:AssignedRx[$shell].Matches($text)) {
        foreach ($c in $m.Groups['n'].Captures) { $names[$c.Value] = $true }
        if ($m.Groups['e'].Success) { $names['env:' + $m.Groups['e'].Value] = $true }
      }
    }
  }
  if (Test-AnyAssign $cmd) { $names['*'] = $true }
  return $names
}

# The verdict when the guard cannot tell everything a command runs: it asks as a ship that no check covers.
function New-UnsureVerdict($rules, $ctx, [string]$say = '') {
  if (-not $say) { $say = $rules.Ship.unsureSay }
  $ship = @{ say = $say; index = 0; dir = $null; refs = @(); checkable = $false; kind = 'folder' }
  $v = Test-ShipGate @($ship) '' $ctx $true
  if ($v.verdict -eq 'allow') { $v = New-Verdict 'ask' 'ship' $say }
  $v['reason'] = $script:UnsureReason
  return $v
}

# The context nested text runs in: the folder its command reached, or none the guard can follow (Lost).
function Get-NestedContext($ctx, $n, $written = $null) {
  $c = $ctx.Clone()
  # The files the command that runs this text wrote: run here by name, they are code the guard has not read.
  if ($null -ne $written -and $written.Count -gt 0) { $c['Written'] = $written }
  # The stdin the nested text reads, when its command was given one (bash -c 'bash -s' <<< text).
  $c['Stdin'] = $n['stdin']
  if ($n['lost'] -or $ctx['Lost']) { $c['Lost'] = $true; return $c }
  if (@($n['cds']).Count -gt 0) { $b = Get-WriteBase $n.cds $ctx; if ($b) { $c.Cwd = $b } else { $c['Lost'] = $true } }
  return $c
}

# The texts a command's rules are matched on: the raw text (twice, for its continued lines) and the rule text, the
# words of the simple commands the reader understands. The raw text is a second net for shell text the reader
# takes for data but a program runs; the classes it once caught are read by their own rules now (a value git or a
# browser variable runs, see guard/valuerun.ps1; a file the command writes and then runs, see guard/runwritten.ps1).
# A push found only there is judged by where it goes, not by R8's unknown-destination checks (see Find-Ships), so
# a commit message or a grep pattern that names git push stays quiet. The second raw text also reads printf's and
# echo -e's escapes (\n, \t, \r) as the spaces they become: printf '#!/bin/sh\ngit push ...' > .git/hooks/post-commit.
$script:EscapeBreakRx = New-Regex '\\[ntr]'
function Get-CommandPasses([string]$cmd, $read) {
  $ruleOnly = @{ text = $read.text; writes = $read.writes; rule = $true }
  $flat = Get-FlatCommand $cmd
  $passes = [System.Collections.ArrayList]::new()
  $same = $read.text -ceq $flat
  [void]$passes.Add(@{ text = $flat; writes = $(if ($same) { $read.writes } else { $null }); rule = $same })
  $joined = $cmd -replace '[\\`]\r?\n', ''
  if ($joined.IndexOf('\') -ge 0) { $joined = $script:EscapeBreakRx.Replace($joined, '  ') }
  if ($joined -cne $flat) { [void]$passes.Add(@{ text = $joined; writes = $null; rule = $false }) }
  if (-not $same) { [void]$passes.Add($ruleOnly) }
  return , @($passes)
}

# A command is read three ways, and any one can ask: with each continued line as spaces (PowerShell reads a `
# line break as a space), with it removed (Bash joins a word split by \ and a line break), and as its shell reads
# its words (see Get-RuleText). A write to a protected path asks. The texts its words run inside ($( ), bash -c and
# the like) are judged too, as nested commands whose ships no local check covers, in the folder their command
# reached. Past NEST_MAX levels, or when the guard cannot tell what runs, it asks. $mode is full, or code
# (interpreter code) and loose (an argument that holds a command's text), which are judged only for what they
# would send, spend or ship.
function Test-Command([string]$cmd, $rules, $ctx, [bool]$remote = $false, [string]$shell = 'bash', [int]$depth = 0, [string]$mode = 'full') {
  if (-not $mode) { $mode = 'full' }
  Set-CommandContext $cmd $ctx $depth $mode
  $full = $mode -eq 'full'
  $read = Get-RuleText $cmd $shell $rules $ctx
  foreach ($p in (Get-CommandPasses $cmd $read)) {
    $gits = if ($p.rule) { , $read.gits } else { $null }
    $v = Test-CommandText $p.text $rules $ctx $remote $p.writes $p.rule $gits
    if ($v.verdict -ne 'allow') { return $v }
  }
  if ($read.send) { return (New-Verdict 'ask' 'send' $rules.Code.connectSay) }
  # The shell text a command runs is judged before its writes, as the raw text once was: a push inside it reads as the
  # ship it is, whatever else the command's arguments name.
  $loose = [System.Collections.ArrayList]::new()
  foreach ($n in $read.nested) {
    if ($n.mode -eq 'loose') { [void]$loose.Add($n); continue }
    if ($n.mode -eq 'scan') { $v = Test-CodeScan $n.text ([string]$n['lang']) $rules $ctx ([bool]$n['args']); if ($v) { return $v }; continue }
    if ($depth -ge $script:NEST_MAX) { return (New-UnsureVerdict $rules $ctx) }
    $v = Test-Command $n.text $rules (Get-NestedContext $ctx $n $read.written) $true $n.shell ($depth + 1) $(if ($full) { $n.mode } else { $mode })
    if ($v.verdict -ne 'allow') { return $v }
  }
  if ($full -and $read.writes.Count -gt 0) {
    $v = Test-ShellWrites $read.writes $rules $ctx
    if ($v.verdict -ne 'allow') { return $v }
  }
  # Unsure always asks, in full and loose mode alike (code mode is no shell text; the capability scan reads it).
  if ($mode -ne 'code' -and $read.unsure) { return (New-UnsureVerdict $rules $ctx) }
  # Words that may hold a command's text, past NEST_MAX levels, are text the guard has not read.
  if ($loose.Count -gt 0 -and $depth -ge $script:NEST_MAX) { return (New-UnsureVerdict $rules $ctx) }
  foreach ($n in $loose) {
    $v = Test-Command $n.text $rules (Get-NestedContext $ctx $n $read.written) $true $n.shell ($depth + 1) 'loose'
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
