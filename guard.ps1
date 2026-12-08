# Aidinal guard: a PreToolUse hook. It reads the tool call on stdin and lets it run (exit 0) unless it
# sends a message to a person, spends money, ships a change, drives the screen or browser, or changes one
# of Aidinal's own files. Those wait for the person's Approve in a dark window; Deny exits 2 and tells
# the model why. Whenever the guard cannot read or decide, it blocks (exit 2). The rules live beside it
# in guard-rules.json.
#   guard.ps1                    the hook (stdin: the tool call)
#   guard.ps1 -Check cases.jsonl test only: prints {"verdict","why"} per case, opens nothing, never approves
#   guard.ps1 -RenderTo out.png  test only: draws the Approve window off screen (-Sample call.json picks the call)
# AIDINAL_GUARD_HEADLESS=1 blocks without loading WPF. AIDINAL_GUARD_FORCE_ERROR=build makes the window
# step throw (tests only). The log is <AIDINAL_DATA>/guard-log.txt, moved to guard-log.txt.old past 1 MB,
# and it never holds the command itself, only a sha256 prefix of it. Dot-sourcing the file (tests only)
# loads its functions and runs nothing.
param([string]$Check = '', [string]$RenderTo = '', [string]$Sample = '')

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

$script:Root = $PSScriptRoot
$script:CHECK_MAX_AGE_MS = 2 * 60 * 60 * 1000     # a passing check counts for 2 hours
# A driving lease never outlives 15 minutes, because a turn the person interrupts runs no Stop to end it.
$script:LEASE_MAX_AGE_MS = 15 * 60 * 1000
$script:CLOCK_SKEW_MS = 60 * 1000
$script:ANSWER_LIMIT_S = 840                       # the hook times out at 900 s; deny cleanly before that
# Approve wakes up this long after its window is drawn or activated, so a stray or doubled click cannot land on it.
$script:APPROVE_DELAY_MS = 600
$script:WINDOW_STEP_PX = 44                        # each open window moves the next one this far, more than a button's height
$script:WINDOW_MAX_STEPS = 6
$script:EMPTY_RUN_MIN = 3                          # this many empty lines in a row fold into one visible note
$script:BOX_MAX_CHARS = 100000
$script:GIT_TIMEOUT_MS = 5000
$script:REGEX_TIMEOUT = [TimeSpan]::FromSeconds(2)
$script:LOG_MAX_BYTES = 1048576
$script:Stage = 'start'
$script:LogCtx = $null
$script:LogWhy = 'unreadable'
$script:LogTool = 'unknown'
$script:LogSubject = ''
$script:Utf8 = New-Object System.Text.UTF8Encoding($false)

# ---------- small helpers ----------

function Get-Prop($obj, [string]$name) {
  if ($null -eq $obj) { return $null }
  if ($obj -is [System.Collections.IDictionary]) { if ($obj.Contains($name)) { return $obj[$name] }; return $null }
  if ($obj -isnot [System.Management.Automation.PSCustomObject]) { return $null }
  $p = $obj.PSObject.Properties[$name]
  if ($null -eq $p) { return $null }
  return $p.Value
}

function Get-Str($obj, [string]$name) {
  $v = Get-Prop $obj $name
  if ($v -is [string]) { return $v }
  return $null
}

function Test-IsNumber($v) { return ($v -is [int] -or $v -is [long] -or $v -is [double] -or $v -is [decimal]) }

function ConvertFrom-JsonSafe([string]$text) {
  if ([string]::IsNullOrWhiteSpace($text)) { return $null }
  try { $o = ConvertFrom-Json -InputObject $text } catch { return $null }
  if ($o -is [System.Management.Automation.PSCustomObject]) { return $o }
  return $null
}

function Read-JsonFile([string]$file) {
  try {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { return $null }
    return (ConvertFrom-JsonSafe ([IO.File]::ReadAllText($file, $script:Utf8)))
  } catch { return $null }
}

function Read-Stdin {
  $ms = New-Object System.IO.MemoryStream
  [Console]::OpenStandardInput().CopyTo($ms)
  return $script:Utf8.GetString($ms.ToArray()).TrimStart([char]0xFEFF)
}

function Write-Stream([string]$text, [bool]$isError) {
  $stream = if ($isError) { [Console]::OpenStandardError() } else { [Console]::OpenStandardOutput() }
  $w = New-Object System.IO.StreamWriter($stream, $script:Utf8)
  $w.WriteLine($text)
  $w.Flush()
}

function Get-Sha12([string]$text) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { $bytes = $sha.ComputeHash($script:Utf8.GetBytes($text)) } finally { $sha.Dispose() }
  return (-join ($bytes | ForEach-Object { $_.ToString('x2') })).Substring(0, 12)
}

function Get-ProcessEnv {
  $h = @{}
  foreach ($e in [Environment]::GetEnvironmentVariables().GetEnumerator()) { $h[[string]$e.Key] = [string]$e.Value }
  return $h
}

function Get-EnvValue($ctx, [string]$name) {
  $v = $ctx.Env[$name]
  if ($null -eq $v) { return '' }
  return [string]$v
}

function New-Context($envTable, [string]$cwd) {
  $dir = $null
  if ($cwd) { $dir = Resolve-PathFrom (Get-Location).ProviderPath $cwd }
  if (-not $dir) { $dir = (Get-Location).ProviderPath }
  return @{ Env = $envTable; Cwd = $dir; Now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); Git = @{} }
}

function New-Verdict([string]$verdict, [string]$why, [string]$say) { return @{ verdict = $verdict; why = $why; say = $say; lease = $false } }

function Split-Words([string]$s) {
  $t = [regex]::Replace($s, '([a-z0-9])([A-Z])', '$1 $2').ToLowerInvariant()
  return @($t -split '[^a-z0-9]+' | Where-Object { $_ })
}

# ---------- paths ----------

function Resolve-PathFrom([string]$base, [string]$p) {
  try {
    $q = $p.Trim().Trim('"', "'")
    if (-not $q) { return $null }
    if ($q.StartsWith('\\?\')) { $q = $q.Substring(4) }
    if ($q -eq '~' -or $q.StartsWith('~/') -or $q.StartsWith('~\')) { $q = $env:USERPROFILE + $q.Substring(1) }
    if ($q -match '^/([a-zA-Z])(/|$)') { $q = $Matches[1] + ':/' + $q.Substring(3) }
    if (-not [IO.Path]::IsPathRooted($q)) { $q = [IO.Path]::Combine($base, $q) }
    return [IO.Path]::GetFullPath($q).TrimEnd('\', '/')
  } catch { return $null }
}

function Get-RelativePath([string]$base, [string]$full) {
  $b = Resolve-PathFrom $base $base
  if (-not $b) { return $null }
  if ($full.Equals($b, [StringComparison]::OrdinalIgnoreCase)) { return '' }
  if (-not $full.StartsWith($b + '\', [StringComparison]::OrdinalIgnoreCase)) { return $null }
  return $full.Substring($b.Length + 1).Replace('\', '/')
}

function Test-SamePath([string]$a, [string]$b) {
  if (-not $a -or -not $b) { return $false }
  $x = Resolve-PathFrom $a $a; $y = Resolve-PathFrom $b $b
  return ($x -and $y -and $x.Equals($y, [StringComparison]::OrdinalIgnoreCase))
}

# ---------- rules ----------

function New-Regex([string]$pattern) {
  $opts = [Text.RegularExpressions.RegexOptions]::IgnoreCase -bor [Text.RegularExpressions.RegexOptions]::CultureInvariant
  return (New-Object System.Text.RegularExpressions.Regex($pattern, $opts, $script:REGEX_TIMEOUT))
}

# Like Get-Prop, but a list comes back whole, so an empty list stays a list. Assign it; never wrap it in @().
function Get-RawProp($obj, [string]$name) {
  if ($obj -is [System.Collections.IDictionary]) { if ($obj.Contains($name)) { return , $obj[$name] }; return $null }
  if ($obj -isnot [System.Management.Automation.PSCustomObject]) { return $null }
  $p = $obj.PSObject.Properties[$name]
  if ($null -eq $p) { return $null }
  return , $p.Value
}

# A key the rules file must hold. An empty list is a value: it turns that rule off. Assign the result; never wrap it in @().
function Get-Need($obj, [string]$name) {
  $v = Get-RawProp $obj $name
  if ($null -eq $v) { throw "The rules file has no $name." }
  return , $v
}

# Returns the array itself (never unrolled): assign it or loop over it, do not wrap it in @().
function Get-NeedList($obj, [string]$name) {
  $v = Get-Need $obj $name
  if ($v -isnot [array]) { throw "The rules file has a bad entry in $name." }
  foreach ($x in $v) { if ($x -isnot [string] -or -not $x) { throw "The rules file has a bad entry in $name." } }
  return , $v
}

# A connector rule says what kind of ask it is (send, spend or ship) and what the orb wants to do. It may also
# hold "when" (ask only when that input is not empty) or "branchInput" (ask only when that input names a
# branch that ships, or is missing).
function Get-Ask($entry, [string]$name) {
  $why = Get-Str $entry 'why'; $say = Get-Str $entry 'say'
  if (-not $say -or $why -notin 'send', 'spend', 'ship') { throw "The rules file has a bad entry in $name." }
  $ask = @{ why = $why; say = $say; when = ''; branchInput = '' }
  foreach ($k in 'when', 'branchInput') {
    if ($null -eq (Get-RawProp $entry $k)) { continue }
    $ask[$k] = [string](Get-Str $entry $k)
    if (-not $ask[$k]) { throw "The rules file has a bad entry in $name." }
  }
  return $ask
}

function Get-NeedMap($obj, [string]$name) {
  $map = @{}
  foreach ($p in (Get-Need $obj $name).PSObject.Properties) { $map[$p.Name.ToLowerInvariant()] = Get-Ask $p.Value $name }
  return $map
}

function Read-CommandRules($json) {
  $groups = @()
  foreach ($g in (Get-Need $json 'commands')) {
    $why = Get-Str $g 'why'
    if ($why -ne 'send' -and $why -ne 'spend') { throw 'The rules file has a command group that is not a send or a spend.' }
    $regex = @(foreach ($p in (Get-NeedList $g 'patterns')) { New-Regex $p })
    $groups += , @{ why = $why; say = [string](Get-Need $g 'say'); regex = $regex }
  }
  if ($groups.Count -eq 0) { throw 'The rules file has no command groups.' }
  return , $groups
}

# A ship command with "checkable": false never ships the local HEAD, so a passing local check cannot cover it.
# {name} in a pattern stands for ship.parts.name, such as {exe} for a .cmd, .exe or .ps1 after a tool's name.
function Read-ShipCommand($entry, $parts) {
  $checkable = Get-RawProp $entry 'checkable'
  if ($null -ne $checkable -and $checkable -isnot [bool]) { throw 'The rules file has a bad entry in ship commands.' }
  $pattern = [string](Get-Need $entry 'pattern')
  foreach ($k in $parts.Keys) { $pattern = $pattern.Replace('{' + $k + '}', $parts[$k]) }
  return @{ say = [string](Get-Need $entry 'say'); regex = (New-Regex $pattern); checkable = ($null -eq $checkable -or $checkable) }
}

function Read-ShipRules($json) {
  $ship = Get-Need $json 'ship'
  $parts = @{}
  foreach ($p in (Get-Need $ship 'parts').PSObject.Properties) {
    if ($p.Value -isnot [string] -or -not $p.Value) { throw 'The rules file has a bad entry in ship parts.' }
    $parts[$p.Name] = $p.Value
  }
  $cmds = @(foreach ($s in (Get-Need $ship 'commands')) { Read-ShipCommand $s $parts })
  $branches = Get-NeedList $ship 'branches'
  if ($branches.Count -eq 0) { throw 'The rules file names no branch that ships.' }
  return @{ branches = $branches; pushSay = [string](Get-Need $ship 'pushSay'); commands = $cmds; placeOptions = (Get-NeedList $ship 'placeOptions') }
}

function Read-ConnectorRules($json) {
  $c = Get-Need $json 'connectors'
  $pairs = @(foreach ($p in (Get-Need $c 'pairs')) { (Get-Ask $p 'pairs') + @{ all = (Get-NeedList $p 'all') } })
  return @{ readVerbs = (Get-NeedList $c 'readVerbs'); verbs = (Get-NeedMap $c 'verbs'); names = (Get-NeedMap $c 'names'); pairs = $pairs
    spendServers = (Get-NeedList $c 'spendServers'); spendServerSay = [string](Get-Need $c 'spendServerSay') }
}

function Read-DriveRules($json) {
  $d = Get-Need $json 'drive'
  $out = @{ screenSay = [string](Get-Need $d 'screenSay'); browserSay = [string](Get-Need $d 'browserSay'); bridgeScreenPrefix = [string](Get-Need $d 'bridgeScreenPrefix') }
  foreach ($k in 'screenServers', 'browserServers', 'bridgeServers', 'actionTools', 'passiveActions', 'passiveTools') { $out[$k] = Get-NeedList $d $k }
  return $out
}

function Read-Rules([string]$dir = $script:Root) {
  $script:Stage = 'rules'
  $file = Join-Path $dir 'guard-rules.json'
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw 'The rules file guard-rules.json is missing.' }
  $json = ConvertFrom-JsonSafe ([IO.File]::ReadAllText($file, $script:Utf8))
  if ($null -eq $json) { throw 'The rules file guard-rules.json is not valid JSON.' }
  if ((Get-Prop $json 'v') -ne 1 -or -not (Test-IsNumber (Get-Prop $json 'v'))) { throw 'The rules file guard-rules.json is not version 1.' }
  $prot = Get-Need $json 'protected'
  $rules = @{ ShellTools = (Get-NeedList $json 'shellTools'); WriteTools = (Get-NeedList $json 'writeTools'); Commands = (Read-CommandRules $json)
    Ship = (Read-ShipRules $json); Connectors = (Read-ConnectorRules $json); Drive = (Read-DriveRules $json)
    Protected = @{ root = (Get-NeedList $prot 'root'); data = (Get-NeedList $prot 'data'); orb = (Get-NeedList $prot 'orb')
      anywhere = (Get-NeedList $prot 'anywhere'); say = [string](Get-Need $prot 'say'); anywhereSay = [string](Get-Need $prot 'anywhereSay') } }
  $script:Stage = 'decide'
  return $rules
}

# ---------- git, for the ship gate ----------

# git's own options before the subcommand. -C, -c (the same pattern, as every pattern ignores case), --git-dir,
# --work-tree and --namespace may take a value after a space. Each option is read one way only (an atomic
# group), so a long run of options cannot make matching slow.
$script:GitOpts = '(?<pre>(?:\s+(?>-C\s+(?:"[^"]*"|''[^'']*''|\S+)|--(?:git-dir|work-tree|namespace)\s+(?:"[^"]*"|''[^'']*''|\S+)|--?\w[\w-]*(?:=\S+)?))*)'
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
$script:CdWordRx = New-Regex '(?<![\w.-])(?:cd|chdir|pushd|popd|sl|Set-Location|Push-Location|Pop-Location)(?![\w.-])'
# A shell started with a command string (bash -c, cmd /c, pwsh -Command), or a command run on another computer
# through ssh. What runs there is out of the guard's sight. An ssh that only sets git's key (GIT_SSH_COMMAND="ssh -i k") is not one.
# The command-string flag is looked for within SHELL_FLAG_REACH characters of the shell's name, so a long command stays quick to read.
$script:SHELL_FLAG_REACH = 300
$script:NestedShellRx = New-Regex ('(?<![\w.-])(?:bash|sh|zsh|dash|ksh|cmd|powershell|pwsh)(?:\.exe)?["'']?[^\n;&|]{0,' + $script:SHELL_FLAG_REACH + '}?\s(?:-[a-z]*c|-com\w*|-e|-enc\w*|/[ckr])(?![\w-])|(?<![\w.-]|=["'']?)ssh(?:\.exe)?["'']?\s')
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

# ---------- ship ----------

# git push [options] [<remote> [<refspec>...]]: whether it pushes every branch, whether it deletes, and its refspecs.
function Read-PushArgs([string[]]$toks) {
  $pos = New-Object System.Collections.ArrayList; $all = $false; $skip = $false; $repo = $false; $delete = $false
  foreach ($t in $toks) {
    if ($skip) { $skip = $false; continue }
    if ($t -in '--all', '--mirror', '--branches') { $all = $true; continue }
    if ($t -in '-d', '--delete') { $delete = $true; continue }
    if ($t -like '--repo*') { $repo = $true; $skip = ($t -eq '--repo'); continue }
    if ($t -in '-o', '--push-option', '--receive-pack', '--exec') { $skip = $true; continue }
    if ($t.StartsWith('-')) { continue }
    [void]$pos.Add($t)
  }
  return @{ all = $all; delete = $delete; specs = @($pos | Select-Object -Skip $(if ($repo) { 0 } else { 1 })) }
}

# Which protected branches a push reaches, the local refs it would send there, and whether it deletes one.
# A branch name the guard cannot read, such as $BRANCH, counts as main.
function Get-PushTargets($spec, [string]$dir, $rules, $ctx) {
  $branches = $rules.Ship.branches; $deletes = $spec.delete
  $hit = New-Object System.Collections.ArrayList; $refs = New-Object System.Collections.ArrayList
  if ($spec.all) { [void]$hit.Add($branches[0]); $refs.AddRange(@($branches)) }
  $specs = @($spec.specs)
  if ($specs.Count -eq 0 -and -not $spec.all) { $specs = @('HEAD') }
  foreach ($s in $specs) {
    $r = $s.TrimStart('+'); $src = $r; $dst = $r; $i = $r.LastIndexOf(':')
    if ($i -ge 0) { $src = $r.Substring(0, $i); $dst = $r.Substring($i + 1) }
    $dst = $dst -replace '^refs/heads/', ''
    if ($dst -eq 'HEAD' -or $dst -eq '@') { $git = Get-GitInfo $dir $ctx; $dst = $(if ($git) { $git.branch } else { $null }) }
    if ($dst -notmatch '^[\w./-]+$') { $dst = $null }
    if ($null -ne $dst -and $branches -notcontains $dst) { continue }
    [void]$hit.Add($(if ($dst) { $dst } else { $branches[0] }))
    if (-not $src) { $deletes = $true } elseif ($src -ne 'HEAD' -and $src -ne '@') { [void]$refs.Add($src) }
  }
  return @{ branches = @($hit); refs = @($refs); deletes = $deletes }
}

# The push's words. A PowerShell block comment (<# ... #>) can hide a refspec from a reader that stops at #,
# so then every word counts, as it did before redirections and comments were read.
function Get-PushWords([string]$rest) {
  $words = if ($rest.Contains('<#')) { @([regex]::Matches($rest, '(?:"[^"]*"|''[^'']*''|[^\s"''])+') | ForEach-Object { $_.Value }) } else { Split-ShellWords $rest }
  return , @(foreach ($t in $words) { $w = $t -replace '["''\\`]', ''; if ($w) { $w } })
}

function Get-PushShip($m, [string]$cmd, $rules, $ctx) {
  $pre = $m.Groups['pre'].Value
  $dir = Resolve-CommandDir $cmd $m.Index $ctx
  $c = [regex]::Match($pre, '-C\s+("[^"]*"|''[^'']*''|\S+)')
  if ($c.Success -and $dir) { $dir = Resolve-PathFrom $dir $c.Groups[1].Value }
  if ($pre -match '--(git-dir|work-tree)' -or $cmd -match '\bGIT_(DIR|WORK_TREE)\b') { $dir = $null }
  $target = Get-PushTargets (Read-PushArgs (Get-PushWords $m.Groups['rest'].Value)) $dir $rules $ctx
  if ($target.branches.Count -eq 0) { return $null }
  return @{ say = $rules.Ship.pushSay.Replace('{branch}', $target.branches[0]); index = $m.Index; dir = $dir; refs = $target.refs; checkable = (-not $target.deletes) }
}

# Whether a ship command names another folder or config: an argument that is a path, or an option such as
# --cwd, --prefix or --config. A check of this folder's HEAD does not cover that.
function Test-OtherPlace([string]$cmd, [int]$index, $rules) {
  $words = Split-ShellWords $script:StatementRx.Match($cmd, $index).Value
  foreach ($w in @($words | Select-Object -Skip 1)) {
    $t = $w -replace '["'']', ''
    if ($rules.Ship.placeOptions -contains ($t -split '=', 2)[0]) { return $true }
    if ($t -match '[\\/]' -or $t -eq '..' -or $t.StartsWith('~')) { return $true }
  }
  return $false
}

function Find-Ships([string]$cmd, $rules, $ctx) {
  $found = New-Object System.Collections.ArrayList
  foreach ($s in $rules.Ship.commands) {
    foreach ($m in $s.regex.Matches($cmd)) {
      $checkable = $s.checkable -and -not (Test-OtherPlace $cmd $m.Index $rules)
      [void]$found.Add(@{ say = $s.say; index = $m.Index; dir = (Resolve-CommandDir $cmd $m.Index $ctx); refs = @(); checkable = $checkable })
    }
  }
  foreach ($m in $script:PushRx.Matches($cmd)) { $p = Get-PushShip $m $cmd $rules $ctx; if ($p) { [void]$found.Add($p) } }
  return , @($found | Sort-Object { $_.index })
}

function Get-SelfChecking($ctx) {
  $raw = (Get-EnvValue $ctx 'AIDINAL_SHIP_SELF_CHECKING').Trim()
  if (-not $raw) { return , @() }
  if (-not $raw.StartsWith('[')) { return , @($raw -split '\r?\n' | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }
  try { $parsed = ConvertFrom-Json -InputObject $raw } catch { return , @() }
  return , @(foreach ($x in $parsed) { if ($x -is [string] -and $x.Trim()) { $x } })
}

function Test-SelfChecking([string]$cmd, [int]$index, $entries) {
  $rest = ($cmd.Substring($index) -replace '\s+', ' ').Trim()
  foreach ($e in $entries) {
    $n = ($e -replace '\s+', ' ').Trim()
    if (-not $n -or -not $rest.StartsWith($n, [StringComparison]::OrdinalIgnoreCase)) { continue }
    if ($rest.Length -eq $n.Length -or [string]$rest[$n.Length] -match '[\s;&|)]') { return $true }
  }
  return $false
}

function Test-IsOne($v) { return ((Test-IsNumber $v) -and $v -eq 1) }

function Test-Recent($at, $ctx, [long]$maxAge) {
  if (-not (Test-IsNumber $at)) { return $false }
  $age = $ctx.Now - [double]$at
  return ($age -ge (0 - $script:CLOCK_SKEW_MS) -and $age -le $maxAge)
}

function Read-OrbJson($ctx, [string]$name) {
  $orb = Get-EnvValue $ctx 'AIDINAL_ORB_DIR'
  if (-not $orb) { return $null }
  return (Read-JsonFile (Join-Path $orb $name))
}

# checks.json passes only when ok, under 2 hours old, and for the HEAD of the repo the command runs in,
# and only when nothing earlier in the same command can move HEAD before the ship runs, change the folder
# where the guard cannot follow, or hand the ship to another shell.
function Test-FreshCheck($ship, [string]$cmd, $ctx) {
  if (-not $ship.checkable) { return $false }
  $before = $cmd.Substring(0, $ship.index)
  if ($script:MovesHeadRx.IsMatch($before) -or $script:NestedShellRx.IsMatch($before) -or (Test-UnplacedCd $cmd $ship.index)) { return $false }
  $checks = Read-OrbJson $ctx 'checks.json'
  if ($null -eq $checks -or -not (Test-IsOne (Get-Prop $checks 'v'))) { return $false }
  $ok = Get-Prop $checks 'ok'
  if ($ok -isnot [bool] -or -not $ok) { return $false }
  if (-not (Test-Recent (Get-Prop $checks 'at') $ctx $script:CHECK_MAX_AGE_MS)) { return $false }
  $git = Get-GitInfo $ship.dir $ctx
  if ($null -eq $git -or -not (Test-SamePath $git.top (Get-Str $checks 'repo'))) { return $false }
  $head = Get-Str $checks 'head'
  if (-not $head -or -not $git.head.Equals($head, [StringComparison]::OrdinalIgnoreCase)) { return $false }
  foreach ($sha in (Get-GitRefShas $ship.dir $ship.refs)) {
    if (-not $sha -or -not $git.head.Equals($sha, [StringComparison]::OrdinalIgnoreCase)) { return $false }
  }
  return $true
}

# Under the checks gate a ship passes when it is listed as self-checking, or when a fresh passing check covers
# exactly what it ships. A ship that runs on another computer ($remote, a server's shell) is never covered.
function Test-ShipGate($ships, [string]$cmd, $ctx, [bool]$remote = $false) {
  $gate = (Get-EnvValue $ctx 'AIDINAL_SHIP_GATE').Trim().ToLowerInvariant()
  if ($gate -ne 'checks') { return (New-Verdict 'ask' 'ship' $ships[0].say) }
  $self = Get-SelfChecking $ctx
  foreach ($s in $ships) {
    if (Test-SelfChecking $cmd $s.index $self) { continue }
    if ($remote -or -not (Test-FreshCheck $s $cmd $ctx)) { return (New-Verdict 'ask' 'ship-unchecked' $s.say) }
  }
  return (New-Verdict 'allow' '' '')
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

# A command with continued lines is read twice: with each continuation as spaces (PowerShell reads a ` line
# break as a space), and with it removed (Bash joins a word split by \ and a line break). Either can ask.
function Test-Command([string]$cmd, $rules, $ctx, [bool]$remote = $false) {
  $flat = Get-FlatCommand $cmd
  $texts = @($flat)
  if ($flat -cne $cmd) { $texts += ($cmd -replace '[\\`]\r?\n', '') }
  foreach ($text in $texts) {
    $v = Test-CommandText $text $rules $ctx $remote
    if ($v.verdict -ne 'allow') { return $v }
  }
  return (New-Verdict 'allow' '' '')
}

function Test-ShellCall([string]$tool, $toolInput, $rules, $ctx) {
  $cmd = Get-Str $toolInput 'command'
  if ([string]::IsNullOrWhiteSpace($cmd) -and $tool -eq 'Monitor') { $cmd = Get-Str (Get-Prop $toolInput 'ws') 'url' }
  if ([string]::IsNullOrWhiteSpace($cmd)) { return (New-Verdict 'block' 'unreadable' '') }
  return (Test-Command $cmd $rules $ctx)
}

# What the orb wants to do when it writes a protected file, or $null: one of Aidinal's own files (beside the
# guard), a file the guard relies on to allow a call (in AIDINAL_DATA or the orb's folder), or, anywhere, a
# Claude Code settings file, whose env and hooks can turn the gates off.
function Get-ProtectedSay([string]$full, $rules, $ctx) {
  $sets = @(@{ base = $script:Root; globs = $rules.Protected.root })
  foreach ($k in @(@('AIDINAL_DATA', 'data'), @('AIDINAL_ORB_DIR', 'orb'))) {
    $dir = Get-EnvValue $ctx $k[0]
    if ($dir) { $sets += , @{ base = (Resolve-PathFrom $ctx.Cwd $dir); globs = $rules.Protected[$k[1]] } }
  }
  foreach ($s in $sets) {
    if (-not $s.base) { continue }
    $rel = Get-RelativePath $s.base $full
    if (-not $rel) { continue }
    foreach ($g in $s.globs) { if ($rel -like $g) { return $rules.Protected.say } }
  }
  $slashed = $full.Replace('\', '/')
  foreach ($end in $rules.Protected.anywhere) { if ($slashed.EndsWith('/' + $end, [StringComparison]::OrdinalIgnoreCase)) { return $rules.Protected.anywhereSay } }
  return $null
}

function Test-WriteCall($toolInput, $rules, $ctx) {
  $p = Get-Str $toolInput 'file_path'
  if (-not $p) { $p = Get-Str $toolInput 'notebook_path' }
  if ([string]::IsNullOrWhiteSpace($p)) { return (New-Verdict 'block' 'unreadable' '') }
  $full = Resolve-PathFrom $ctx.Cwd $p
  if (-not $full) { return (New-Verdict 'block' 'unreadable' '') }
  $say = Get-ProtectedSay $full $rules $ctx
  if ($say) { return (New-Verdict 'ask' 'protected' $say) }
  return (New-Verdict 'allow' '' '')
}

function Get-LeaseMode($ctx) {
  $m = (Get-EnvValue $ctx 'AIDINAL_DRIVE_LEASE').Trim().ToLowerInvariant()
  if (-not $m -or $m -eq 'turn') { return 'turn' }
  return 'each'
}

# A lease counts only while no Approve window is open anywhere, so a driving orb's clicks and keys cannot
# reach another window's Approve. Without AIDINAL_DATA the guard cannot see the open windows, so no lease counts.
function Test-Lease($ctx) {
  $lease = Read-OrbJson $ctx 'drive-lease.json'
  if ($null -eq $lease -or -not (Test-IsOne (Get-Prop $lease 'v')) -or -not (Test-Recent (Get-Prop $lease 'at') $ctx $script:LEASE_MAX_AGE_MS)) { return $false }
  if (-not (Get-MarkerDir $ctx)) { return $false }
  return ((Get-LiveMarkers $ctx).Count -eq 0)
}

# A screen or browser tool: reads pass; anything that acts asks, unless this turn already has a lease.
function Test-DriveCall([string]$kind, [string]$name, $toolInput, $rules, $ctx) {
  $d = $rules.Drive
  if ($d.actionTools -contains $name) {
    $action = Get-Str $toolInput 'action'
    if ($action -and $d.passiveActions -contains $action) { return (New-Verdict 'allow' '' '') }
  } elseif ($d.passiveTools -contains $name) { return (New-Verdict 'allow' '' '') }
  $mode = Get-LeaseMode $ctx
  if ($mode -eq 'turn' -and (Test-Lease $ctx)) { return (New-Verdict 'allow' '' '') }
  $say = if ($kind -eq 'screen') { $d.screenSay } else { $d.browserSay }
  # The window offers a lease only where one can be kept (AIDINAL_ORB_DIR) and can count (AIDINAL_DATA shows the open windows).
  $canLease = ($mode -eq 'turn') -and [bool](Get-EnvValue $ctx 'AIDINAL_ORB_DIR').Trim() -and [bool](Get-MarkerDir $ctx)
  return @{ verdict = 'ask'; why = 'drive'; say = $say; lease = $canLease; kind = $kind }
}

function Test-HasValue($v) {
  if ($null -eq $v) { return $false }
  if ($v -is [string]) { return [bool]$v.Trim() }
  if ($v -is [array]) { return ($v.Count -gt 0) }
  if ($v -is [System.Management.Automation.PSCustomObject]) { return (@($v.PSObject.Properties).Count -gt 0) }
  return $true
}

# The branch a connector commit lands on when it is one that ships: its branch input, or the first shipping
# branch when the input is missing or unreadable. $null for any other branch.
function Get-ShipBranch($v, $rules) {
  $branches = $rules.Ship.branches
  if ($v -isnot [string] -or -not $v.Trim()) { return $branches[0] }
  $b = $v.Trim() -replace '^refs/heads/', ''
  foreach ($x in $branches) { if ($x -eq $b) { return $x } }
  return $null
}

# A rule's verdict for this call, or $null when the rule's condition does not hold.
function Resolve-Ask($ask, $toolInput, $rules) {
  if ($ask.when -and -not (Test-HasValue (Get-RawProp $toolInput $ask.when))) { return $null }
  if (-not $ask.branchInput) { return (New-Verdict 'ask' $ask.why $ask.say) }
  $branch = Get-ShipBranch (Get-RawProp $toolInput $ask.branchInput) $rules
  if (-not $branch) { return $null }
  return (New-Verdict 'ask' $ask.why $ask.say.Replace('{branch}', $branch))
}

function Find-ConnectorVerdict([string]$server, [string]$name, $toolInput, $rules) {
  $c = $rules.Connectors; $key = $name.ToLowerInvariant()
  if ($c.names.ContainsKey($key)) { $v = Resolve-Ask $c.names[$key] $toolInput $rules; if ($v) { return $v } }
  $words = @(Split-Words $name)
  foreach ($w in $words) {
    if ($c.readVerbs -contains $w) { return (New-Verdict 'allow' '' '') }
    if ($c.verbs.ContainsKey($w)) { $v = Resolve-Ask $c.verbs[$w] $toolInput $rules; if ($v) { return $v } }
  }
  foreach ($p in $c.pairs) {
    if (@($p.all | Where-Object { $words -notcontains $_ }).Count -gt 0) { continue }
    $v = Resolve-Ask $p $toolInput $rules
    if ($v) { return $v }
  }
  $serverWords = @(Split-Words $server)
  foreach ($s in $c.spendServers) { if ($serverWords -contains $s) { return (New-Verdict 'ask' 'spend' $c.spendServerSay) } }
  return (New-Verdict 'allow' '' '')
}

function Split-McpName([string]$tool) {
  $rest = $tool.Substring(5); $i = $rest.IndexOf('__')
  if ($i -lt 0) { return @{ server = $rest; name = '' } }
  return @{ server = $rest.Substring(0, $i); name = $rest.Substring($i + 2) }
}

# One argument of a program run without a shell, as one word for the guard's shell reader: anything but plain
# characters is quoted, so a # or a > inside it is not read as a comment or a redirection.
function Format-ExecArg([string]$a) {
  if ($a -match '^[\w./:@=+,%^~-]+$') { return $a }
  return '"' + ($a -replace '"', "'") + '"'
}

# The commands a connector tool would run: each string command, cmd or script input, followed by its args or
# arguments list when it has one, at the top level or one object down (some servers wrap it in requestBody).
function Get-McpCommandTexts($toolInput) {
  $objs = @($toolInput)
  if ($toolInput -is [System.Management.Automation.PSCustomObject]) {
    $objs += @($toolInput.PSObject.Properties | Where-Object { $_.Value -is [System.Management.Automation.PSCustomObject] } | ForEach-Object { $_.Value })
  }
  $texts = New-Object System.Collections.ArrayList
  foreach ($o in $objs) {
    foreach ($k in 'command', 'cmd', 'script') {
      $s = Get-Str $o $k
      if ([string]::IsNullOrWhiteSpace($s)) { continue }
      foreach ($listName in 'args', 'arguments') {
        $list = Get-RawProp $o $listName
        if ($list -isnot [array]) { continue }
        $words = @($list | Where-Object { $_ -is [string] -or $_ -is [ValueType] } | ForEach-Object { Format-ExecArg ([string]$_) })
        if ($words.Count -gt 0) { $s += ' ' + ($words -join ' ') }
      }
      [void]$texts.Add($s)
    }
  }
  return , @($texts)
}

# Every command a connector tool would run is judged like a shell command, whatever the tool is called. It runs
# on another computer, so its ships are never covered by a local check. $null when nothing asks.
function Test-McpCommands($toolInput, $rules, $ctx) {
  foreach ($s in (Get-McpCommandTexts $toolInput)) {
    $v = Test-Command $s $rules $ctx $true
    if ($v.verdict -ne 'allow') { return $v }
  }
  return $null
}

function Test-McpCall([string]$tool, $toolInput, $rules, $ctx) {
  $shell = Test-McpCommands $toolInput $rules $ctx
  if ($shell) { return $shell }
  $d = $rules.Drive; $n = Split-McpName $tool; $pre = $d.bridgeScreenPrefix
  if ($d.bridgeServers -contains $n.server) {
    if ($n.name.Contains('__')) { $n = Split-McpName ('mcp__' + $n.name) }
    elseif ($n.name -eq $pre) { return (Test-DriveCall 'screen' $pre $toolInput $rules $ctx) }
    elseif ($n.name.StartsWith($pre + '_')) { return (Test-DriveCall 'screen' $n.name.Substring($pre.Length + 1) $toolInput $rules $ctx) }
  }
  if ($d.screenServers -contains $n.server) { return (Test-DriveCall 'screen' $n.name $toolInput $rules $ctx) }
  if ($d.browserServers -contains $n.server) { return (Test-DriveCall 'browser' $n.name $toolInput $rules $ctx) }
  $v = Find-ConnectorVerdict $n.server $n.name $toolInput $rules
  if ($v.why -ne 'ship') { return $v }
  # A connector ships from somewhere else, so only AIDINAL_SHIP_SELF_CHECKING can let it pass the checks gate.
  return (Test-ShipGate @(@{ say = $v.say; index = 0; dir = $ctx.Cwd; refs = @(); checkable = $false }) $tool $ctx)
}

function Get-Decision($call, $rules, $ctx) {
  $tool = Get-Str $call 'tool_name'
  if (-not $tool) { return (New-Verdict 'block' 'unreadable' '') }
  $toolInput = Get-Prop $call 'tool_input'
  if ($rules.ShellTools -contains $tool) { return (Test-ShellCall $tool $toolInput $rules $ctx) }
  if ($rules.WriteTools -contains $tool) { return (Test-WriteCall $toolInput $rules $ctx) }
  if ($tool.StartsWith('mcp__', [StringComparison]::OrdinalIgnoreCase)) { return (Test-McpCall $tool $toolInput $rules $ctx) }
  return (New-Verdict 'allow' '' '')
}

# ---------- words ----------

function Get-Owner($ctx, [bool]$startOfSentence) {
  $o = if ($ctx) { Get-EnvValue $ctx 'AIDINAL_OWNER' } else { [string][Environment]::GetEnvironmentVariable('AIDINAL_OWNER') }
  if ($o.Trim()) { return $o.Trim() }
  if ($startOfSentence) { return 'The owner' }
  return 'the owner'
}

# For each kind of ask: why it asks, the quiet line under the box, the Approve button, and what the model does after a Deny.
$script:LEAVES = 'Nothing leaves this computer until you approve.'
$script:Words = @{
  'send' = @{ reason = 'This looks like sending a message to a person.'; note = $script:LEAVES; approve = 'Approve and send'
    next = 'Show {owner} the draft and what it would cost, and wait.' }
  'spend' = @{ reason = 'This looks like spending money.'; note = $script:LEAVES; approve = 'Approve and spend'
    next = 'Show {owner} what it would buy and what it would cost, and wait.' }
  'ship' = @{ reason = 'This would make a change live.'; note = $script:LEAVES; approve = 'Approve and ship'
    next = 'Tell {owner} what would go live, and wait.' }
  'ship-unchecked' = @{ reason = 'This would make a change live, and no check has passed for this exact commit in the last 2 hours.'
    note = $script:LEAVES; approve = 'Approve and ship'; next = 'Run the checks for this commit first, or tell {owner} why it should go live now, and wait.' }
  'drive' = @{ reason = 'This lets the orb click and type {where}.'; note = 'Nothing on your screen is touched until you approve.'
    approve = 'Approve for this turn'; next = 'Tell {owner} what you wanted to do on the screen, and wait.' }
  'protected' = @{ reason = "This changes a file that keeps Aidinal's guard and hooks working."; note = 'Nothing is changed until you approve.'
    approve = 'Approve the change'; next = 'Tell {owner} what you wanted to change in this file and why, and wait.' }
}

# The words for one ask. "shown" is the reason in the window, which for driving also says how long an Approve lasts.
function Get-Words($d) {
  $w = $script:Words[$d.why]
  if ($d.why -ne 'drive') { return @{ reason = $w.reason; shown = $w.reason; note = $w.note; approve = $w.approve; next = $w.next } }
  $reason = $w.reason.Replace('{where}', $(if ($d['kind'] -eq 'screen') { 'on your screen' } else { 'in your browser' }))
  # The lease has no kind yet, so one Approve covers screen and browser tools alike; the words say so.
  $span = if ($d.lease) { 'One Approve lets it click and type on your screen and in your browser for the rest of this turn.' } else { 'Each step asks again.' }
  $approve = if ($d.lease) { $w.approve } else { 'Approve this step' }
  return @{ reason = $reason; shown = "$reason $span"; note = $w.note; approve = $approve; next = $w.next }
}

function Get-RefusalText($d, $ctx, [string]$answer) {
  $w = Get-Words $d
  $first = if ($answer -eq 'timeout') { "$(Get-Owner $ctx $true) did not answer in time, so this was not approved." } else { "$(Get-Owner $ctx $true) did not approve this." }
  return "$first $($w.reason) Do not try another way to do the same thing. $($w.next.Replace('{owner}', (Get-Owner $ctx $false)))"
}

function Get-HeadlessText($d, $ctx) {
  return "$(Get-Owner $ctx $true) has not approved this, and the Approve window cannot open in this run, so it was blocked. $((Get-Words $d).reason) Do not try another way to do the same thing."
}

function Get-UnreadableText($ctx) {
  return "The guard could not read this tool call, so it blocked it. Tell $(Get-Owner $ctx $false) the guard needs a look."
}

# ---------- the log and the driving lease ----------

function Add-LogLine([string]$file, [string]$line) {
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
  if ((Test-Path -LiteralPath $file -PathType Leaf) -and (Get-Item -LiteralPath $file).Length -gt $script:LOG_MAX_BYTES) {
    Move-Item -LiteralPath $file -Destination ($file + '.old') -Force
  }
  for ($i = 0; $i -lt 5; $i++) {
    try { [IO.File]::AppendAllText($file, $line + "`r`n", $script:Utf8); return } catch { Start-Sleep -Milliseconds 40 }
  }
  Write-Stream 'The guard could not write its log line.' $true
}

# <ISO time>  APPROVED|DENIED|BLOCKED  <why>  <tool>  sha256:<12 hex>. Never the command itself.
function Write-GuardLog($ctx, [string]$verdict, [string]$why, [string]$tool, [string]$subject) {
  $data = if ($ctx) { Get-EnvValue $ctx 'AIDINAL_DATA' } else { [string][Environment]::GetEnvironmentVariable('AIDINAL_DATA') }
  if (-not $data.Trim()) { return }
  $name = $tool -replace '\s+', '_'
  if ($name.Length -gt 120) { $name = $name.Substring(0, 120) }
  $time = [DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", [Globalization.CultureInfo]::InvariantCulture)
  Add-LogLine (Join-Path $data 'guard-log.txt') ('{0}  {1}  {2}  {3}  sha256:{4}' -f $time, $verdict, $why, $name, (Get-Sha12 $subject))
}

# Any open Approve window ends every driving lease, so a driving orb cannot click Approve on it.
function Clear-DriveLeases($ctx) {
  $files = New-Object System.Collections.ArrayList
  $orb = Get-EnvValue $ctx 'AIDINAL_ORB_DIR'
  if ($orb) { [void]$files.Add((Join-Path $orb 'drive-lease.json')) }
  $data = Get-EnvValue $ctx 'AIDINAL_DATA'
  $orbs = if ($data) { Join-Path $data 'orbs' } else { '' }
  if ($orbs -and (Test-Path -LiteralPath $orbs -PathType Container)) {
    foreach ($d in [IO.Directory]::GetDirectories($orbs)) { [void]$files.Add((Join-Path $d 'drive-lease.json')) }
  }
  foreach ($f in $files) {
    try { if (Test-Path -LiteralPath $f -PathType Leaf) { Remove-Item -LiteralPath $f -Force } }
    catch { throw 'A driving lease could not be ended, so the window stayed closed' }
  }
}

# While an Approve window is open, <AIDINAL_DATA>/guard-open/<process id> holds that process's start time,
# so a marker left by a process that ended, or whose id was reused, never counts.
function Get-ProcessStamp($proc) {
  try { return [string]$proc.StartTime.ToUniversalTime().Ticks } catch { return '' }
}

function Get-MarkerDir($ctx) {
  $data = Get-EnvValue $ctx 'AIDINAL_DATA'
  if (-not $data.Trim()) { return $null }
  $base = Resolve-PathFrom $ctx.Cwd $data
  if (-not $base) { return $null }
  return (Join-Path $base 'guard-open')
}

function Test-MarkerLive([string]$file) {
  $id = 0
  if (-not [int]::TryParse([IO.Path]::GetFileName($file), [ref]$id)) { return $false }
  try { $proc = [Diagnostics.Process]::GetProcessById($id) } catch { return $false }
  try { if ($proc.HasExited) { return $false } } catch { $null = $_ }
  try { $stamp = [IO.File]::ReadAllText($file, $script:Utf8).Trim() } catch { return $true }
  $now = Get-ProcessStamp $proc
  return (-not $now -or -not $stamp -or $now -eq $stamp)
}

# The markers of Approve windows open right now. Assign the result; never wrap it in @().
function Get-LiveMarkers($ctx) {
  $dir = Get-MarkerDir $ctx
  if (-not $dir -or -not (Test-Path -LiteralPath $dir -PathType Container)) { return , @() }
  return , @([IO.Directory]::GetFiles($dir) | Where-Object { Test-MarkerLive $_ })
}

# How far this window moves from the center, one step for each other Approve window already open.
function Get-WindowOffset($ctx) {
  $live = Get-LiveMarkers $ctx
  $others = @($live | Where-Object { [IO.Path]::GetFileName($_) -ne [string]$PID }).Count
  return ([math]::Min($others, $script:WINDOW_MAX_STEPS) * $script:WINDOW_STEP_PX)
}

# Writes this process's marker (and clears markers of processes that ended). Returns its path, or $null without AIDINAL_DATA.
function Open-WindowMarker($ctx) {
  $dir = Get-MarkerDir $ctx
  if (-not $dir) { return $null }
  [void][IO.Directory]::CreateDirectory($dir)
  foreach ($f in [IO.Directory]::GetFiles($dir)) {
    if (-not (Test-MarkerLive $f)) { try { [IO.File]::Delete($f) } catch { $null = $_ } }
  }
  $file = Join-Path $dir ([string]$PID)
  [IO.File]::WriteAllText($file, (Get-ProcessStamp ([Diagnostics.Process]::GetCurrentProcess())), $script:Utf8)
  return $file
}

function Close-WindowMarker($file) {
  if (-not $file) { return }
  try { [IO.File]::Delete($file) } catch { Write-Stream 'The guard could not remove its open-window marker. It stops counting when this run ends.' $true }
}

function Write-DriveLease($ctx) {
  $orb = Get-EnvValue $ctx 'AIDINAL_ORB_DIR'
  if (-not $orb) { return }
  [void][IO.Directory]::CreateDirectory($orb)
  $file = Join-Path $orb 'drive-lease.json'; $tmp = "$file.$PID.tmp"
  [IO.File]::WriteAllText($tmp, ('{"v":1,"at":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + '}'), $script:Utf8)
  if (Test-Path -LiteralPath $file) { [IO.File]::Replace($tmp, $file, $null) } else { [IO.File]::Move($tmp, $file) }
}

# ---------- what the window shows ----------

function Format-Value($v) {
  if ($v -is [string]) { return $v }
  if ($null -eq $v) { return 'null' }
  return (ConvertTo-Json -InputObject $v -Compress -Depth 20)
}

# Exactly what will run: the command for a shell, else the tool and each of its inputs.
function Get-Subject($call, $rules) {
  $tool = [string](Get-Str $call 'tool_name'); $ti = Get-Prop $call 'tool_input'
  if ($rules.ShellTools -contains $tool) {
    $cmd = Get-Str $ti 'command'
    if ($cmd) { return $cmd }
    $url = Get-Str (Get-Prop $ti 'ws') 'url'
    if ($url) { return $url }
  }
  $lines = New-Object System.Collections.ArrayList
  [void]$lines.Add($tool)
  if ($ti -is [System.Management.Automation.PSCustomObject]) {
    foreach ($p in $ti.PSObject.Properties) { [void]$lines.Add($p.Name + ': ' + (Format-Value $p.Value)) }
  }
  return ($lines -join "`n")
}

function Find-Model([string]$raw) {
  if (-not $raw) { return $null }
  $json = Read-JsonFile (Join-Path $script:Root 'models.json')
  foreach ($m in @(Get-Prop $json 'models')) {
    foreach ($k in 'id', 'name', 'model') {
      $v = Get-Str $m $k
      if ($v -and $v.Equals($raw, [StringComparison]::OrdinalIgnoreCase)) { return @{ name = [string](Get-Str $m 'name'); color = [string](Get-Str $m 'color') } }
    }
  }
  return $null
}

function Get-OrbIdentity($ctx, [bool]$sample) {
  $name = (Get-EnvValue $ctx 'AIDINAL_ORB_NAME').Trim(); $raw = (Get-EnvValue $ctx 'AIDINAL_ORB_MODEL').Trim()
  $hub = (Get-EnvValue $ctx 'AIDINAL_HUB') -eq '1'
  if ($sample -and -not $name) { $name = 'Owner report: email draft' }
  if ($sample -and -not $raw) { $raw = 'sonnet' }
  $model = Find-Model $raw
  $modelName = if ($model -and $model.name) { $model.name } else { $raw }
  if (-not $name) { $name = if ($hub) { 'Main orb' } else { 'Claude Code' } }
  $who = if ($modelName) { $modelName } elseif ($hub) { 'The main orb' } else { 'Claude Code' }
  $header = if ($modelName) { $name + ' ' + [char]0x00B7 + ' ' + $modelName } else { $name }
  $color = if ($model -and $model.color -match '^#[0-9a-fA-F]{6}$') { $model.color } else { '#8FA59A' }
  return @{ header = $header; who = $who; color = $color }
}

# Control and format characters other than tab and newline (bidi marks, zero-width characters, and the
# invisible tag characters outside the BMP) and lone surrogates are shown as <U+202E>-style escapes, so the
# text cannot be reordered or hide anything. A pair from outside the BMP is checked whole; any other stays.
$script:HiddenCharRx = New-Regex '[\p{Cc}\p{Cf}\p{Zl}\p{Zp}-[\t\n]]|[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]'
$script:EscapeChar = [System.Text.RegularExpressions.MatchEvaluator]{
  param($m)
  $v = $m.Value
  if ($v.Length -eq 1) { return ('<U+{0:X4}>' -f [int][char]$v) }
  if ([Globalization.CharUnicodeInfo]::GetUnicodeCategory($v, 0) -ne [Globalization.UnicodeCategory]::Format) { return $v }
  return ('<U+{0:X4}>' -f [char]::ConvertToUtf32($v, 0))
}

# The text's lines (a CRLF is one break), without the empty lines at its end. Assign it; never wrap it in @().
function Get-BoxLines([string]$text) {
  $lines = ($text -replace '\r\n', "`n").Split("`n")
  $end = $lines.Count
  while ($end -gt 1 -and -not $lines[$end - 1].Trim()) { $end-- }
  return , @($lines[0..($end - 1)])
}

# What the box shows: hidden characters escaped, and each run of 3 or more empty lines folded into one visible
# note such as (14 empty lines), so the end of a long command cannot sit unseen below the fold.
function Format-Box([string]$text) {
  $lines = Get-BoxLines $script:HiddenCharRx.Replace(($text -replace '\r\n', "`n"), $script:EscapeChar)
  $out = New-Object System.Collections.ArrayList; $run = 0
  for ($i = 0; $i -le $lines.Count; $i++) {
    if ($i -lt $lines.Count -and -not $lines[$i].Trim()) { $run++; continue }
    if ($run -ge $script:EMPTY_RUN_MIN) { [void]$out.Add("($run empty lines)") } else { for ($k = 0; $k -lt $run; $k++) { [void]$out.Add('') } }
    $run = 0
    if ($i -lt $lines.Count) { [void]$out.Add($lines[$i]) }
  }
  return ($out -join "`n")
}

# The window's words. The log keeps the hash of the original subject, never this shown text.
function New-DialogView($d, [string]$subject, $ctx, [bool]$sample) {
  $id = Get-OrbIdentity $ctx $sample
  $long = $subject.Length -gt $script:BOX_MAX_CHARS
  $box = Format-Box $(if ($long) { $subject.Substring(0, $script:BOX_MAX_CHARS) } else { $subject })
  if ($long) { $box += "`n(" + ($subject.Length - $script:BOX_MAX_CHARS) + ' more characters are not shown here.)' }
  $count = (Get-BoxLines $subject).Count
  $w = Get-Words $d
  return @{ header = $id.header; color = $id.color; title = "$($id.who) wants to $($d.say)"; reason = $w.shown; box = $box
    lines = $(if ($count -eq 1) { '1 line' } else { "$count lines" }); note = $w.note; approve = $w.approve }
}

# ---------- the Approve window (the Guard screen's dark finish) ----------

$script:DialogXaml = @'
<Grid xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
      Width="580" UseLayoutRounding="True" SnapsToDevicePixels="True" TextOptions.TextFormattingMode="Ideal">
  <Grid.Resources>
    <!-- The box scrolls with a thin thumb and nothing else. -->
    <Style TargetType="ScrollBar"><Setter Property="Width" Value="8"/><Setter Property="MinWidth" Value="8"/><Setter Property="Template"><Setter.Value>
      <ControlTemplate TargetType="ScrollBar"><Track x:Name="PART_Track" IsDirectionReversed="True"><Track.Thumb><Thumb><Thumb.Template>
        <ControlTemplate TargetType="Thumb"><Border Background="#3B5346" CornerRadius="3" Margin="2"/></ControlTemplate>
      </Thumb.Template></Thumb></Track.Thumb></Track></ControlTemplate>
    </Setter.Value></Setter></Style>
    <!-- Both buttons: a rounded fill, a shade on hover and press, and a ring for keyboard focus. -->
    <Style x:Key="GuardButton" TargetType="Button">
      <Setter Property="FontFamily" Value="Segoe UI"/><Setter Property="FontSize" Value="14"/><Setter Property="Height" Value="35"/>
      <Setter Property="Padding" Value="20,0,20,1"/><Setter Property="Cursor" Value="Hand"/><Setter Property="FocusVisualStyle" Value="{x:Null}"/>
      <Setter Property="Template"><Setter.Value><ControlTemplate TargetType="Button">
        <Grid>
          <Border x:Name="Ring" Margin="-3" CornerRadius="11" BorderThickness="2" BorderBrush="#8FA59A" Opacity="0"/>
          <Border CornerRadius="8" Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}" BorderThickness="{TemplateBinding BorderThickness}"/>
          <Border x:Name="Shade" CornerRadius="8" Background="{TemplateBinding Foreground}" Opacity="0"/>
          <ContentPresenter Margin="{TemplateBinding Padding}" HorizontalAlignment="Center" VerticalAlignment="Center" RecognizesAccessKey="False"/>
        </Grid>
        <ControlTemplate.Triggers>
          <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="Shade" Property="Opacity" Value="0.07"/></Trigger>
          <Trigger Property="IsPressed" Value="True"><Setter TargetName="Shade" Property="Opacity" Value="0.14"/></Trigger>
          <Trigger Property="IsKeyboardFocused" Value="True"><Setter TargetName="Ring" Property="Opacity" Value="0.9"/></Trigger>
          <Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value="0.55"/></Trigger>
        </ControlTemplate.Triggers>
      </ControlTemplate></Setter.Value></Setter>
    </Style>
  </Grid.Resources>
  <Grid Margin="40,40,40,68">
    <Border Background="#0D1413" CornerRadius="12">
      <Border.Effect><DropShadowEffect Color="#000000" Direction="270" ShadowDepth="24" BlurRadius="80" Opacity="0.6"/></Border.Effect>
    </Border>
    <Border x:Name="Card" Background="#0D1413" BorderBrush="#3B5346" BorderThickness="1" CornerRadius="12" RenderOptions.ClearTypeHint="Enabled">
      <StackPanel>
        <Border x:Name="Header" Height="36" Background="#141D1B" CornerRadius="11,11,0,0" BorderBrush="#24322C" BorderThickness="0,0,0,1">
          <DockPanel Margin="14,0,14,0" LastChildFill="True">
            <TextBlock x:Name="Right" DockPanel.Dock="Right" Margin="16,0,0,1" VerticalAlignment="Center" FontFamily="Segoe UI" FontSize="12" Foreground="#B4C9BC" Text="Approve or deny"/>
            <Ellipse x:Name="Dot" Width="8" Height="8" Margin="0,0,8,1" VerticalAlignment="Center" Fill="#8FA59A"/>
            <TextBlock x:Name="Who" Margin="0,0,0,1" VerticalAlignment="Center" FontFamily="Segoe UI" FontSize="12" Foreground="#B4C9BC" TextTrimming="CharacterEllipsis"/>
          </DockPanel>
        </Border>
        <StackPanel Margin="22,21,22,18">
          <TextBlock x:Name="Title" FontFamily="Georgia" FontSize="22" Foreground="#EEF2ED" TextWrapping="Wrap"/>
          <TextBlock x:Name="Reason" Margin="0,8,0,0" FontFamily="Segoe UI" FontSize="13" LineHeight="19" Foreground="#B4C9BC" TextWrapping="Wrap"/>
          <DockPanel Margin="0,15,0,7" LastChildFill="True">
            <TextBlock x:Name="BoxLines" DockPanel.Dock="Right" Margin="12,0,2,0" VerticalAlignment="Bottom" FontFamily="Consolas" FontSize="12" Foreground="#8FA59A"/>
            <TextBlock x:Name="BoxLabel" FontFamily="Segoe UI" FontSize="13" Foreground="#8FA59A" Text="Exactly what will run"/>
          </DockPanel>
          <Border x:Name="Box" Background="#0A0F0E" BorderBrush="#24322C" BorderThickness="1" CornerRadius="8" Padding="12,9,4,9">
            <TextBox x:Name="Exact" FontFamily="Consolas" FontSize="13" Foreground="#EEF2ED" Background="Transparent" BorderThickness="0" Padding="0,0,6,0"
                     IsReadOnly="True" TextWrapping="Wrap" MaxHeight="190" VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Disabled"
                     SelectionBrush="#C2EFD0" SelectionOpacity="0.35" CaretBrush="#C2EFD0"/>
          </Border>
          <TextBlock x:Name="Note" Margin="0,14,0,0" FontFamily="Segoe UI" FontSize="12.5" Foreground="#8FA59A" TextWrapping="Wrap"/>
          <StackPanel Margin="0,14,0,0" Orientation="Horizontal" HorizontalAlignment="Right">
            <Button x:Name="Deny" Style="{StaticResource GuardButton}" Margin="0,0,8,0" Background="#0A0F0E" Foreground="#EEF2ED" BorderBrush="#3B5346" BorderThickness="1" IsDefault="True" IsCancel="True" Content="Deny"/>
            <!-- Approve takes no keyboard focus, so no key press can reach it: only a mouse click approves. -->
            <Button x:Name="Approve" Style="{StaticResource GuardButton}" Background="#C2EFD0" Foreground="#13221A" BorderThickness="0" Padding="21,0,21,1" Focusable="False" IsTabStop="False"/>
          </StackPanel>
        </StackPanel>
      </StackPanel>
    </Border>
  </Grid>
</Grid>
'@

function New-Brush([string]$hex) { return (New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.ColorConverter]::ConvertFromString($hex))) }

function New-DialogRoot($view) {
  Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
  $root = [System.Windows.Markup.XamlReader]::Parse($script:DialogXaml)
  $root.FindName('Dot').Fill = New-Brush $view.color
  $root.FindName('Who').Text = $view.header
  $root.FindName('Title').Text = $view.title
  $root.FindName('Reason').Text = $view.reason
  $root.FindName('Exact').Text = $view.box
  $root.FindName('BoxLines').Text = $view.lines
  $root.FindName('Note').Text = $view.note
  $root.FindName('Approve').Content = $view.approve
  return $root
}

function New-Timer([int]$ms, [scriptblock]$onTick) {
  $t = New-Object System.Windows.Threading.DispatcherTimer
  $t.Interval = [TimeSpan]::FromMilliseconds($ms)
  $t.Add_Tick($onTick)
  return $t
}

function Restart-Wake { $script:GuardApprove.IsEnabled = $false; $script:WakeTimer.Stop(); $script:WakeTimer.Start() }

# Builds the window without showing it. It opens at the center, moved $offset down and right so it never sits
# exactly on a window already open, and Approve sleeps again each time the window is activated, so a second
# click meant for the window above cannot press it.
function New-GuardWindow($view, [int]$offset) {
  $root = New-DialogRoot $view
  $script:GuardAnswer = 'deny'; $script:GuardOffset = $offset
  $script:GuardWin = New-Object System.Windows.Window
  $w = $script:GuardWin
  $w.Title = 'Aidinal: approve or deny'; $w.Content = $root
  $w.WindowStyle = 'None'; $w.AllowsTransparency = $true; $w.Background = [System.Windows.Media.Brushes]::Transparent
  $w.ResizeMode = 'NoResize'; $w.SizeToContent = 'WidthAndHeight'; $w.Topmost = $true; $w.ShowInTaskbar = $true
  $w.WindowStartupLocation = 'CenterScreen'
  $script:GuardApprove = $root.FindName('Approve'); $script:GuardDeny = $root.FindName('Deny')
  $script:GuardApprove.IsEnabled = $false
  $script:GuardApprove.Add_Click({ $script:GuardAnswer = 'approve'; $script:GuardWin.Close() })
  $script:GuardDeny.Add_Click({ $script:GuardAnswer = 'deny'; $script:GuardWin.Close() })
  $root.FindName('Header').Add_MouseLeftButtonDown({ try { $script:GuardWin.DragMove() } catch { $null = $_ } })
  $script:WakeTimer = New-Timer $script:APPROVE_DELAY_MS { $script:WakeTimer.Stop(); $script:GuardApprove.IsEnabled = $true }
  $script:LimitTimer = New-Timer ($script:ANSWER_LIMIT_S * 1000) { $script:LimitTimer.Stop(); $script:GuardAnswer = 'timeout'; $script:GuardWin.Close() }
  $w.Add_Activated({ Restart-Wake })
  $w.Add_Loaded({ if ($script:GuardOffset -gt 0) { $script:GuardWin.Left += $script:GuardOffset; $script:GuardWin.Top += $script:GuardOffset } })
  $w.Add_ContentRendered({ $script:GuardWin.Activate(); [void]$script:GuardDeny.Focus(); Restart-Wake; $script:LimitTimer.Start() })
  return $w
}

# Shows the window and waits. Returns approve, deny or timeout. Deny is the default for Enter and Esc.
function Show-Dialog($view, [int]$offset = 0) {
  $w = New-GuardWindow $view $offset
  [void]$w.ShowDialog()
  $script:WakeTimer.Stop(); $script:LimitTimer.Stop()
  return $script:GuardAnswer
}

# ---------- drawing the window off screen (test only) ----------

function Get-SampleCall {
  $cmd = 'Send-MailMessage -To owner@example.com -Subject ''Your weekly report'' -Body ''Last week you closed 4 jobs and collected $18,240. Two jobs are waiting on an adjuster.'' -SmtpServer smtp.example.com'
  return [pscustomobject]@{ tool_name = 'PowerShell'; tool_input = [pscustomobject]@{ command = $cmd } }
}

function Get-Hex($brush) { return ('#{0:X2}{1:X2}{2:X2}' -f $brush.Color.R, $brush.Color.G, $brush.Color.B) }

function Get-Part($root, [string]$name) {
  $el = $root.FindName($name)
  $pt = $el.TransformToAncestor($root).Transform((New-Object System.Windows.Point 0, 0))
  $part = [ordered]@{ x = [math]::Round($pt.X, 1); y = [math]::Round($pt.Y, 1); w = [math]::Round($el.ActualWidth, 1); h = [math]::Round($el.ActualHeight, 1) }
  if ($el -is [System.Windows.Controls.TextBlock] -or $el -is [System.Windows.Controls.TextBox]) { $part.text = $el.Text; $part.font = $el.FontFamily.Source }
  if ($el -is [System.Windows.Controls.Button]) {
    $part.text = [string]$el.Content; $part.font = $el.FontFamily.Source; $part.background = Get-Hex $el.Background
    $part.focusable = $el.Focusable; $part.tabStop = $el.IsTabStop; $part.isDefault = $el.IsDefault; $part.isCancel = $el.IsCancel
  }
  return $part
}

function Get-RenderReport($root, $size, [string]$png) {
  $sources = 0
  foreach ($s in [System.Windows.PresentationSource]::CurrentSources) { $sources++ }
  $names = [ordered]@{ header = 'Who'; right = 'Right'; title = 'Title'; reason = 'Reason'; boxLabel = 'BoxLabel'; boxLines = 'BoxLines'; box = 'Exact'
    note = 'Note'; deny = 'Deny'; approve = 'Approve'; card = 'Card'; dot = 'Dot' }
  $parts = [ordered]@{}
  foreach ($k in $names.Keys) { $parts[$k] = Get-Part $root $names[$k] }
  return [ordered]@{ ok = $true; file = $png; width = $size.w; height = $size.h; sources = $sources; parts = $parts }
}

function Save-Png($root, $size, [string]$png) {
  $back = New-Object System.Windows.Media.DrawingVisual
  $dc = $back.RenderOpen()
  $dc.DrawRectangle((New-Brush '#17212A'), $null, (New-Object System.Windows.Rect 0, 0, $size.w, $size.h))
  $dc.Close()
  $bmp = New-Object System.Windows.Media.Imaging.RenderTargetBitmap $size.w, $size.h, 96, 96, ([System.Windows.Media.PixelFormats]::Pbgra32)
  $bmp.Render($back); $bmp.Render($root)
  $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
  [void]$enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($bmp))
  $full = Resolve-PathFrom (Get-Location).ProviderPath $png
  if (-not $full) { throw 'The picture path is not valid.' }
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($full))
  $fs = [IO.File]::Create($full)
  try { $enc.Save($fs) } finally { $fs.Dispose() }
}

# Draws the Approve window for a sample call through RenderTargetBitmap. No Window is ever made.
function Invoke-Render([string]$png, [string]$samplePath) {
  $script:Mode = 'render'
  $ctx = New-Context (Get-ProcessEnv) ''
  $rules = Read-Rules
  $call = if ($samplePath) { ConvertFrom-JsonSafe ([IO.File]::ReadAllText((Resolve-PathFrom $ctx.Cwd $samplePath), $script:Utf8)) } else { Get-SampleCall }
  if ($null -eq $call) { throw 'The sample call is not valid JSON.' }
  $d = Get-Decision $call $rules $ctx
  if ($d.verdict -ne 'ask') { throw 'The sample call does not need an Approve, so there is nothing to draw.' }
  $script:Stage = 'window'
  $root = New-DialogRoot (New-DialogView $d (Get-Subject $call $rules) $ctx $true)
  $root.FindName('Approve').IsEnabled = $true
  $root.Measure((New-Object System.Windows.Size 580, ([double]::PositiveInfinity)))
  $size = @{ w = [int][math]::Ceiling($root.DesiredSize.Width); h = [int][math]::Ceiling($root.DesiredSize.Height) }
  $root.Arrange((New-Object System.Windows.Rect 0, 0, $size.w, $size.h))
  $root.UpdateLayout()
  Save-Png $root $size $png
  Write-Stream (ConvertTo-Json (Get-RenderReport $root $size $png) -Depth 6 -Compress) $false
  return 0
}

# ---------- -Check (test only) ----------

function ConvertTo-JsonInner([string]$s) { $j = ConvertTo-Json -InputObject $s -Compress; return $j.Substring(1, $j.Length - 2) }

# {root}, {tmp}, {orb}, {repo} and {head} in a case line become real paths and the current commit.
function Expand-Places([string]$line, [string]$tmp, [string]$orb, $places) {
  $map = @{ '{root}' = $places['root']; '{tmp}' = ($tmp -replace '\\', '/'); '{orb}' = ($orb -replace '\\', '/') }
  if ($line.Contains('{repo}') -or $line.Contains('{head}')) {
    if (-not $places.ContainsKey('repo')) {
      $g = Get-GitInfo (Get-Location).ProviderPath @{ Git = @{} }
      $places['repo'] = $(if ($g) { $g.top } else { '' }); $places['head'] = $(if ($g) { $g.head } else { '' })
    }
    $map['{repo}'] = $places['repo']; $map['{head}'] = $places['head']
  }
  $text = $line
  foreach ($k in $map.Keys) { $text = $text.Replace($k, (ConvertTo-JsonInner $map[$k])) }
  return $text
}

# The case runs with no AIDINAL_ setting from outside: only its own env, and its own temp orb folder.
function Get-CaseEnv($case, [string]$orb) {
  $e = @{}
  foreach ($kv in (Get-ProcessEnv).GetEnumerator()) { if ($kv.Key -notlike 'AIDINAL_*') { $e[$kv.Key] = $kv.Value } }
  $e['AIDINAL_ORB_DIR'] = $orb
  $caseEnv = Get-Prop $case 'env'
  if ($caseEnv -is [System.Management.Automation.PSCustomObject]) {
    foreach ($p in $caseEnv.PSObject.Properties) { if ($null -eq $p.Value) { $e.Remove($p.Name) } else { $e[$p.Name] = [string]$p.Value } }
  }
  return $e
}

# A file's "at" of 0 or less means that many milliseconds before now.
function Resolve-CaseTimes($obj) {
  $copy = [ordered]@{}
  foreach ($p in $obj.PSObject.Properties) { $copy[$p.Name] = $p.Value }
  if ($copy.Contains('at') -and (Test-IsNumber $copy['at']) -and $copy['at'] -le 0) { $copy['at'] = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + [long]$copy['at'] }
  return $copy
}

function Write-CaseFiles($case, $envTable) {
  $files = Get-Prop $case 'files'
  $orb = [string]$envTable['AIDINAL_ORB_DIR']
  if (-not $orb -or $files -isnot [System.Management.Automation.PSCustomObject]) { return }
  [void][IO.Directory]::CreateDirectory($orb)
  foreach ($p in $files.PSObject.Properties) {
    if ($p.Name -notmatch '^[\w.-]+$') { throw 'A case file name must be a plain file name.' }
    $text = if ($p.Value -is [string]) { $p.Value } else { ConvertTo-Json -InputObject (Resolve-CaseTimes $p.Value) -Depth 10 -Compress }
    [IO.File]::WriteAllText((Join-Path $orb $p.Name), $text, $script:Utf8)
  }
}

function Invoke-CheckCase([string]$line, $rules, $places) {
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('aidinal-guard-check-' + [guid]::NewGuid().ToString('N').Substring(0, 12))
  $orb = Join-Path $tmp 'orb'
  [void][IO.Directory]::CreateDirectory($orb)
  try {
    $case = ConvertFrom-JsonSafe (Expand-Places $line $tmp $orb $places)
    if ($null -eq $case) { return (New-Verdict 'block' 'unreadable' '') }
    $envTable = Get-CaseEnv $case $orb
    Write-CaseFiles $case $envTable
    return (Get-Decision $case $rules (New-Context $envTable ([string](Get-Str $case 'cwd'))))
  } finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
}

# Prints {"verdict","why"} for each case line. Never shows a window, never approves, never logs.
function Invoke-CheckFile([string]$file) {
  $script:Mode = 'check'
  $rules = Read-Rules
  $lines = [IO.File]::ReadAllLines((Resolve-PathFrom (Get-Location).ProviderPath $file), $script:Utf8)
  $places = @{ root = ($script:Root -replace '\\', '/') }
  $out = New-Object System.Collections.ArrayList
  foreach ($line in $lines) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    $d = Invoke-CheckCase $line $rules $places
    [void]$out.Add((ConvertTo-Json ([ordered]@{ verdict = $d.verdict; why = $d.why }) -Compress))
  }
  Write-Stream ($out -join [Environment]::NewLine) $false
  return 0
}

# ---------- the hook ----------

function Stop-Call($ctx, $d, [string]$text) {
  Write-GuardLog $ctx 'BLOCKED' $d.why $script:LogTool $script:LogSubject
  Write-Stream $text $true
  return 2
}

# While the window is open its marker stops every driving lease from counting, and leases are ended first,
# so a driving orb cannot click or type into it. If a lease cannot be ended, the window does not open.
function Invoke-Ask($d, [string]$subject, $ctx) {
  $script:Stage = 'window'
  $offset = Get-WindowOffset $ctx
  $marker = Open-WindowMarker $ctx
  try {
    Clear-DriveLeases $ctx
    if ((Get-EnvValue $ctx 'AIDINAL_GUARD_FORCE_ERROR') -eq 'build') { throw 'The window step was told to fail for a test.' }
    $answer = Show-Dialog (New-DialogView $d $subject $ctx $false) $offset
  } finally { Close-WindowMarker $marker }
  $script:Stage = 'decide'
  if ($answer -eq 'approve') {
    if ($d.why -eq 'drive' -and $d.lease) { Write-DriveLease $ctx }
    Write-GuardLog $ctx 'APPROVED' $d.why $script:LogTool $subject
    return 0
  }
  Write-GuardLog $ctx 'DENIED' $d.why $script:LogTool $subject
  Write-Stream (Get-RefusalText $d $ctx $answer) $true
  return 2
}

function Invoke-Hook {
  $script:Mode = 'hook'
  $raw = Read-Stdin
  $call = ConvertFrom-JsonSafe $raw
  $ctx = New-Context (Get-ProcessEnv) $(if ($call) { [string](Get-Str $call 'cwd') } else { '' })
  $script:LogCtx = $ctx; $script:LogSubject = $raw
  $tool = if ($call) { Get-Str $call 'tool_name' } else { $null }
  if ($tool) { $script:LogTool = $tool }
  $rules = Read-Rules
  $d = if ($tool) { Get-Decision $call $rules $ctx } else { New-Verdict 'block' 'unreadable' '' }
  if ($d.verdict -eq 'allow') { return 0 }
  $script:LogWhy = $d.why
  if ($tool) { $script:LogSubject = Get-Subject $call $rules }
  if ($d.verdict -ne 'ask') { return (Stop-Call $ctx $d (Get-UnreadableText $ctx)) }
  if ((Get-EnvValue $ctx 'AIDINAL_GUARD_HEADLESS') -eq '1') { return (Stop-Call $ctx $d (Get-HeadlessText $d $ctx)) }
  return (Invoke-Ask $d $script:LogSubject $ctx)
}

function Write-Failure($err) {
  $msg = ([string]$err.Exception.Message).Trim().TrimEnd('.')
  $first = switch ($script:Stage) {
    'rules' { 'The guard could not load its rules, so it blocked this call.' }
    'window' { 'The Approve window could not open, so this was blocked.' }
    default { 'The guard hit an error, so it blocked this call.' }
  }
  if ($script:Mode -eq 'hook') {
    try { Write-GuardLog $script:LogCtx 'BLOCKED' $script:LogWhy $script:LogTool $script:LogSubject } catch { $msg = "$msg, and the log line failed too" }
  }
  Write-Stream "$first Tell $(Get-Owner $script:LogCtx $false) the guard needs a look. The error was: $msg." $true
}

# Runs the hook or a test mode and returns the exit code. Anything that goes wrong blocks with 2.
function Invoke-Main {
  $script:Mode = 'hook'
  try {
    if ($Check) { $code = Invoke-CheckFile $Check }
    elseif ($RenderTo) { $code = Invoke-Render $RenderTo $Sample }
    else { $code = Invoke-Hook }
    if ($code -isnot [int]) { throw 'The guard reached no clear answer.' }
    return $code
  } catch {
    Write-Failure $_
    return 2
  }
}

# Dot-sourcing (tests only) loads the functions above and runs nothing.
if ($MyInvocation.InvocationName -ne '.') { exit (Invoke-Main) }
