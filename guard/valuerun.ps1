# Values a program runs as shell text (R2): read as nested shell text in full mode, so R8 and every quoted spelling
# apply there as at the top. git runs the values of many config keys (git config <key> <value>, git -c <key>=<value>,
# git clone -c), and of some options (git grep -O, --upload-pack, --receive-pack, --exec, submodule foreach, bisect
# run, rebase --exec); tmux runs its new-session, new-window and send-keys text, screen its command and -X stuff
# text, at and batch what they read on stdin, and Windows' start the command after its options.

# git config keys whose value git runs as a command (an alias only when its value starts with !).
# The list follows git help config on this PC (git 2.53): every key whose value is a command, a program or ! shell
# text. submodule.<name>.update runs only a value that starts with !, as an alias does.
$script:GitRunKeyRx = New-Regex ('^(?:core\.(?:fsmonitor|pager|editor|sshcommand|hookspath|askpass|gitproxy|alternaterefscommand)|diff\.external' +
  '|diff\..+\.(?:textconv|command)|filter\..+\.(?:clean|smudge|process)|merge\..+\.driver|credential(?:\..+)?\.helper|sequence\.editor' +
  '|gpg(?:\..+)?\.program|gpg\.ssh\.defaultkeycommand|pager\..+|alias\..+|uploadpack\.packobjectshook|interactive\.difffilter' +
  '|(?:diff|merge)tool\..+\.(?:cmd|path)|man\..+\.(?:cmd|path)|browser\..+\.(?:cmd|path)|web\.browser|instaweb\.browser|guitool\..+\.cmd' +
  '|trailer\..+\.(?:command|cmd)|gc\.recentobjectshook|submodule\..+\.update' +
  '|remote\..+\.(?:uploadpack|receivepack|proxy)|sendemail\..*(?:cmd|command)|init\.templatedir)$')
# Keys that make git read config, a remote or a transport the guard has not read: include.path, includeIf.*.path,
# url.*.insteadOf and pushInsteadOf, and protocol.ext.allow (the ext:: transport runs a command). protocol.allow asks
# when it is always.
$script:GitAskKeyRx = New-Regex '^(?:include\.path|includeif\..+\.path|url\..+\.(?:insteadof|pushinsteadof)|protocol\.ext\.allow)$'
# git config's options that read nothing from the key and value words, and those that take a value of their own.
$script:GitConfigReadRx = New-Regex '^(?:--get(?:-all|-regexp|-urlmatch|-color|-colorbool)?|--unset(?:-all)?|-l|--list|-e|--edit|--rename-section|--remove-section|get|list|unset|edit|rename-section|remove-section)$'
$script:GitConfigValueOptions = @('-f', '--file', '--blob', '--type', '--default', '--comment', '--value')
# Options of git's subcommands whose value git runs: name => the subcommands they belong to.
$script:GitRunOptions = [hashtable]::new([StringComparer]::Ordinal)
$script:GitRunOptions0 = @{
  '--upload-pack' = @('fetch', 'pull', 'ls-remote', 'clone'); '-u' = @('ls-remote', 'clone', 'fetch', 'pull')
  '--receive-pack' = @('push', 'send-pack'); '--exec' = @('push', 'send-pack', 'archive', 'rebase'); '-x' = @('rebase', 'difftool', 'mergetool')
  '--extcmd' = @('difftool', 'mergetool'); '-O' = @('grep'); '--open-files-in-pager' = @('grep')
  '--env-filter' = @('filter-branch'); '--tree-filter' = @('filter-branch'); '--index-filter' = @('filter-branch'); '--parent-filter' = @('filter-branch')
  '--msg-filter' = @('filter-branch'); '--commit-filter' = @('filter-branch'); '--tag-name-filter' = @('filter-branch'); '--setup' = @('filter-branch')
}
foreach ($script:k0 in $script:GitRunOptions0.Keys) { $script:GitRunOptions[$script:k0] = $script:GitRunOptions0[$script:k0] }
$script:GitOwnValueOptions = @('-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--super-prefix', '--attr-source')

# One value git runs, as shell text git hands to sh (an alias's or a helper's leading ! dropped), in a folder the guard
# does not follow (the repository's top, or the remote's).
function New-GitValueText([string]$value) {
  $t = $value.Trim()
  if ($t.StartsWith('!')) { $t = $t.Substring(1) }
  return ((New-ShellText $t $true) + @{ value = $true })
}

# The value of key=value given to git -c (or clone -c) when git runs it, or $null.
function Get-GitKeyValueText([string]$kv) {
  $e = $kv.IndexOf('=')
  # Every key git runs has a section and a name (core.pager): a word with no dot before its = is none.
  $dot = $kv.IndexOf('.')
  if ($dot -lt 0 -or ($e -ge 0 -and $dot -gt $e)) { return $null }
  $key = if ($e -gt 0) { $kv.Substring(0, $e) } else { $kv }
  $v = if ($e -ge 0) { $kv.Substring($e + 1) } else { '' }
  if ($script:GitAskKeyRx.IsMatch($key) -or ($key -match '^protocol\.allow$' -and $v -match '^\s*always\s*$')) { return (New-ShellText $script:ANY $true) }
  if (-not $script:GitRunKeyRx.IsMatch($key)) { return $null }
  if ($e -lt 0) { return $null }
  if ($key -match '^(?:alias\.|submodule\..+\.update$)' -and -not $v.TrimStart().StartsWith('!')) { return $null }
  return (New-GitValueText $v)
}

# git --config-env=<key>=<variable>: git runs the variable's value, which the guard does not read here.
function Get-GitConfigEnvText([string]$kv) {
  $key = ($kv -split '=', 2)[0]
  if (-not $script:GitRunKeyRx.IsMatch($key) -or ($key -match '^alias\.')) { return $null }
  return (New-ShellText $script:ANY $true)
}

# git config [options] [set] <key> <value>: the value, when git runs it.
function Get-GitConfigText($words, [int]$from) {
  $plain = [System.Collections.ArrayList]::new()
  for ($j = $from; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    if ($script:GitConfigReadRx.IsMatch($w) -and $plain.Count -eq 0) { return $null }
    if ($script:GitConfigValueOptions -ccontains $w) { $j++; continue }
    if ($w.StartsWith('-')) { continue }
    if ($plain.Count -eq 0 -and $w -ceq 'set') { continue }
    [void]$plain.Add($w)
    if ($plain.Count -ge 2) { break }
  }
  if ($plain.Count -lt 2) { return $null }
  return (Get-GitKeyValueText ([string]$plain[0] + '=' + [string]$plain[1]))
}

# The texts one git command runs from its words (see the top of this file). Returns a Read-Program step, or $null.
function Read-GitValues($words, [int]$i) {
  $nested = [System.Collections.ArrayList]::new(); $j = $i + 1; $n = $words.Count
  for (; $j -lt $n; $j++) {
    $w = [string]$words[$j]
    # git -c key=value (inline: a command may hold thousands of them). Every key git runs holds a dot.
    if ($w -ceq '-c' -and $j + 1 -lt $n) { $j++; $kv = [string]$words[$j]; if ($kv.IndexOf('.') -ge 0) { Add-IfText $nested (Get-GitKeyValueText $kv) }; continue }
    if (-not $w.StartsWith('-')) { break }
    if ($w -ceq '--config-env' -and $j + 1 -lt $n) { $j++; Add-IfText $nested (Get-GitConfigEnvText ([string]$words[$j])); continue }
    if ($w -cmatch '^--config-env=(?<v>.+)$') { Add-IfText $nested (Get-GitConfigEnvText $Matches['v']); continue }
    if ($script:GitOwnValueOptions -ccontains $w) { $j++ }
  }
  if ($j -lt $words.Count) {
    $sub = ([string]$words[$j]).ToLowerInvariant()
    if ($sub -eq 'config') { Add-IfText $nested (Get-GitConfigText $words ($j + 1)) }
    elseif ($sub -eq 'submodule' -and ($f = Find-SubmoduleForeach $words ($j + 1)) -ge 0) { Add-IfText $nested (Get-RestText $words ($f + 1) $true) }
    elseif ($sub -eq 'bisect' -and $j + 1 -lt $words.Count -and [string]$words[$j + 1] -eq 'run') { Add-IfText $nested (Get-RestText $words ($j + 2) $false) }
    else { Add-GitOptionTexts $nested $words ($j + 1) $sub }
  }
  if ($nested.Count -eq 0) { return $null }
  return @{ words = @($words); nested = @($nested); final = $true }
}

function Add-IfText($list, $t) { if ($null -ne $t) { [void]$list.Add($t) } }

# PowerShell's item commands on the env: drive set a variable as $env:NAME = does: New-Item, ni, Set-Item, si,
# Set-Content, sc, Add-Content and ac, with env:NAME or Env:\NAME as -Path, -LiteralPath or the first word (or -Path
# env: with -Name NAME), and the value as -Value or the next word. What the value runs is read (see Get-EnvValueNested).
$script:PsEnvItemCommands = @('new-item', 'ni', 'set-item', 'si', 'set-content', 'sc', 'add-content', 'ac')
$script:PsItemValueParams = @('path', 'literalpath', 'lp', 'pspath', 'value', 'name', 'itemtype', 'type', 'encoding', 'credential', 'filter', 'include', 'exclude', 'stream')
$script:PsEnvPathRx = New-Regex '^env:[\\/]?(?<n>[A-Za-z_]\w*)?$'
function Add-PsEnvItemTexts($rt, $words, [int]$i, [string]$name) {
  if ($rt.shell -ne 'powershell' -or $script:PsEnvItemCommands -notcontains $name) { return }
  $p = Read-PsItemArgs $words $i
  if (-not $p.path) { return }
  $m = $script:PsEnvPathRx.Match($p.path)
  if (-not $m.Success) { return }
  $n = if ($m.Groups['n'].Success) { $m.Groups['n'].Value } else { $p.name }
  if (-not $n -or $null -eq $p.value) { return }
  foreach ($t in (Get-EnvValueNested $n $p.value)) { [void]$rt.nested.Add($t + @{ cds = $rt.st.cds; lost = $rt.st.lost }) }
}

# An item command's -Path (or first word), -Name and -Value (or second word), each by any start of its name.
function Read-PsItemArgs($words, [int]$i) {
  $r = @{ path = $null; name = $null; value = $null }; $pos = [System.Collections.ArrayList]::new()
  for ($j = $i + 1; $j -lt $words.Count; $j++) {
    $w = ConvertFrom-RuleText ([string]$words[$j])
    if ($w -notmatch '^-(?<p>[A-Za-z]+)(?::(?<v>.*))?$') { [void]$pos.Add($w); continue }
    $pn = $Matches['p'].ToLowerInvariant(); $v = $Matches['v']
    $full = $null; foreach ($k in $script:PsItemValueParams) { if ($k.StartsWith($pn)) { $full = $k; break } }
    if (-not $full) { continue }
    if ($null -eq $v -and $j + 1 -lt $words.Count) { $j++; $v = ConvertFrom-RuleText ([string]$words[$j]) }
    if ($full -in 'path', 'literalpath', 'lp', 'pspath') { $r.path = $v } elseif ($full -eq 'value') { $r.value = $v } elseif ($full -eq 'name') { $r.name = $v }
  }
  if (-not $r.path -and $pos.Count -gt 0) { $r.path = $pos[0]; $pos.RemoveAt(0) }
  if ($null -eq $r.value -and $pos.Count -gt 0) { $r.value = $pos[0] }
  return $r
}

# A task the scheduler runs later, outside the guard (R1): schtasks /create (any case, / or -), Register-ScheduledTask,
# New-ScheduledTaskAction and Set-ScheduledTask.
$script:PsTaskCommands = @('register-scheduledtask', 'new-scheduledtaskaction', 'set-scheduledtask')
function Test-SchedulesTask($words, [int]$i, [string]$name) {
  if ($script:PsTaskCommands -contains $name) { return $true }
  if ($name -ne 'schtasks') { return $false }
  foreach ($w in (Get-WordsFrom $words ($i + 1))) { if ((ConvertFrom-RuleText ([string]$w)) -match '^[/-](?:create|change)$') { return $true } }
  return $false
}

# gh config set browser, pager or editor <value>, and gh alias set --shell <name> <value> (or a value that starts
# with !): gh runs the value through a shell later, read here in full mode (R2). gh alias import reads aliases from a
# file the guard does not read. Returns a Read-Program step, or $null.
$script:GhRunKeys = @('browser', 'pager', 'editor')
function Read-GhValues($words, [int]$i) {
  $plain = [System.Collections.ArrayList]::new(); $shellOpt = $false
  for ($j = $i + 1; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    if ($w -cin '-s', '--shell') { $shellOpt = $true; continue }
    if ($w -cin '-h', '--host', '-R', '--repo', '--clobber') { if ($w -cne '--clobber') { $j++ }; continue }
    if ($w.StartsWith('-')) { continue }
    [void]$plain.Add($w)
  }
  if ($plain.Count -lt 2) { return $null }
  $a = ([string]$plain[0]).ToLowerInvariant(); $b = ([string]$plain[1]).ToLowerInvariant()
  $t = $null
  if ($a -eq 'config' -and $b -eq 'set' -and $plain.Count -ge 4 -and $script:GhRunKeys -contains ([string]$plain[2]).ToLowerInvariant()) { $t = [string]$plain[3] }
  elseif ($a -eq 'alias' -and $b -eq 'import') { $t = $script:ANY }
  elseif ($a -eq 'alias' -and $b -eq 'set' -and $plain.Count -ge 4) {
    $v = [string]$plain[3]
    if ($shellOpt) { $t = $v } elseif ($v.TrimStart().StartsWith('!')) { $t = $v.TrimStart().Substring(1) }
  }
  if ($null -eq $t) { return $null }
  return @{ words = @($words); nested = @(New-ShellText $t $false); final = $true }
}

# Where foreach stands after git submodule's own options (-q, --quiet, --cached), or -1. foreach's own options
# (--recursive) are skipped by Get-RestText.
function Find-SubmoduleForeach($words, [int]$from) {
  for ($j = $from; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    if ($w -eq 'foreach') { return $j }
    if (-not $w.StartsWith('-')) { return -1 }
  }
  return -1
}

# npm pkg set scripts.<name>=<value> (and pnpm's) and npm set-script <name> <value>: the value is a script npm runs
# through a shell, read here as such in full mode (R2). Returns a Read-Program step, or $null.
function Read-NpmScriptValues($words, [int]$i) {
  $j = Skip-Options $words ($i + 1) @()
  if ($j -ge $words.Count) { return $null }
  $sub = ([string]$words[$j]).ToLowerInvariant()
  $nested = [System.Collections.ArrayList]::new()
  if ($sub -eq 'set-script') {
    $rest = @(foreach ($w in (Get-WordsFrom $words ($j + 1))) { if (-not ([string]$w).StartsWith('-')) { [string]$w } })
    if ($rest.Count -ge 2) { [void]$nested.Add((New-ShellText $rest[1] $false)) }
  } elseif ($sub -eq 'pkg' -and $j + 1 -lt $words.Count -and ([string]$words[$j + 1]).ToLowerInvariant() -eq 'set') {
    foreach ($w in (Get-WordsFrom $words ($j + 2))) {
      $s = [string]$w
      if ($s -match '^scripts(?:\.|\[)[^=]*=(?<v>[\s\S]*)$') { [void]$nested.Add((New-ShellText $Matches['v'] $false)) }
      elseif ($s -match '^scripts=') { [void]$nested.Add((New-ShellText $script:ANY $false)) }
    }
  }
  if ($nested.Count -eq 0) { return $null }
  return @{ words = @($words); nested = @($nested); final = $true }
}

# The words from $from on as one shell text: joined with spaces (git submodule foreach hands them to sh), or quoted
# so they read back as the same words (git bisect run runs them as a command).
function Get-RestText($words, [int]$from, [bool]$joined) {
  $j = $from
  while ($j -lt $words.Count -and ([string]$words[$j]).StartsWith('-') -and [string]$words[$j] -ne '--') { $j++ }
  if ($j -lt $words.Count -and [string]$words[$j] -eq '--') { $j++ }
  $rest = Get-WordsFrom $words $j
  if ($rest.Count -eq 0) { return $null }
  $text = if ($joined) { $rest -join ' ' } else { Join-QuotedWords $rest }
  return (New-ShellText $text $true)
}

# git takes any unique start of a long option (--open= is --open-files-in-pager, --upload-pac= is --upload-pack,
# --exe= is --exec): a start of one of a subcommand's run options is read as that option.
function Resolve-GitLongPrefix([string]$opt, [string]$sub) {
  if ($script:GitRunOptions.ContainsKey($opt) -or $opt.Length -lt 4) { return $opt }
  foreach ($k in $script:GitRunOptions.Keys) {
    if ($k.StartsWith('--') -and $k.StartsWith($opt, [StringComparison]::Ordinal) -and $script:GitRunOptions[$k] -contains $sub) { return $k }
  }
  return $opt
}

# A git subcommand's options whose value git runs (see GitRunOptions): --opt=value, --opt value, -Ovalue, -O value.
function Add-GitOptionTexts($nested, $words, [int]$from, [string]$sub) {
  for ($j = $from; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    if ($w -eq '--') { return }
    if ($sub -eq 'clone' -and $w -cin '-c', '--config' -and $j + 1 -lt $words.Count) { $j++; Add-IfText $nested (Get-GitKeyValueText ([string]$words[$j])); continue }
    if ($sub -eq 'clone' -and $w -cmatch '^--config=(?<v>.+)$') { Add-IfText $nested (Get-GitKeyValueText $Matches['v']); continue }
    $e = $w.IndexOf('=')
    $opt = if ($w.StartsWith('--') -and $e -gt 0) { $w.Substring(0, $e) } elseif ($w -cmatch '^-[a-zA-Z]$') { $w } elseif ($w -cmatch '^-[uxO].') { $w.Substring(0, 2) } else { $w }
    if ($opt.StartsWith('--')) { $opt = Resolve-GitLongPrefix $opt $sub }
    if (-not $script:GitRunOptions.ContainsKey($opt) -or $script:GitRunOptions[$opt] -notcontains $sub) { continue }
    $value = if ($w.StartsWith('--') -and $e -gt 0) { $w.Substring($e + 1) } elseif ($w.Length -gt 2 -and -not $w.StartsWith('--')) { $w.Substring(2) } elseif ($j + 1 -lt $words.Count) { $j++; [string]$words[$j] } else { $null }
    if ($null -ne $value) { [void]$nested.Add((New-GitValueText $value)) }
  }
}

# tmux's own options before its command, and the options of the commands that run text, that take a value.
$script:TmuxValues = @('-L', '-S', '-f', '-T')
$script:TmuxCmdValues = @('-c', '-e', '-F', '-n', '-s', '-t', '-x', '-y', '-f', '-l', '-p', '-N', '-T', '-w', '-h')
$script:TmuxRunCommands = @('new-session', 'new', 'new-window', 'neww', 'split-window', 'splitw', 'respawn-pane', 'respawnp', 'respawn-window',
  'respawnw', 'run-shell', 'run', 'send-keys', 'send', 'pipe-pane', 'pipep', 'display-popup', 'popup', 'if-shell', 'if')

# tmux new-session [options] [shell-command]: the words after the options, joined with spaces, run in a shell (as do
# new-window, split-window, respawn-*, run-shell, if-shell, display-popup and pipe-pane); send-keys types its words
# into a pane's shell. The folder is the pane's own.
function Read-Tmux($words, [int]$i) {
  $j = Skip-Options $words ($i + 1) $script:TmuxValues
  if ($j -ge $words.Count -or $script:TmuxRunCommands -notcontains ([string]$words[$j]).ToLowerInvariant()) { return $null }
  $k = Skip-Options $words ($j + 1) $script:TmuxCmdValues
  if ($k -ge $words.Count) { return @{ words = $null; nested = @() } }
  return @{ words = $null; nested = @(New-ShellText ((Get-WordsFrom $words $k) -join ' ') $true) }
}

$script:ScreenValues = @('-S', '-c', '-e', '-h', '-p', '-T', '-t', '-s', '-Logfile', '-x', '-r', '-R')
# screen [options] command [args]: the command runs as it is (in a new window); screen -X stuff text types the text
# into a window's shell, and -X exec runs a command there.
function Read-Screen($words, [int]$i) {
  for ($j = $i + 1; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    if ($w -ceq '-X' -and $j + 1 -lt $words.Count) {
      $rest = Get-WordsFrom $words ($j + 2)
      if ($rest.Count -eq 0) { return @{ words = $null; nested = @() } }
      return @{ words = $null; nested = @(New-ShellText ($rest -join ' ') $true) }
    }
    if ($script:ScreenValues -ccontains $w) { $j++; continue }
    if (-not $w.StartsWith('-')) { return @{ words = @((Get-WordsBefore $words $i) + (Get-WordsFrom $words $j)); moved = $true } }
  }
  return @{ words = $null; nested = @() }
}

# at and batch run what they read on stdin with a shell, later and in this folder; at -f FILE reads a file instead.
function Read-AtJob($words, [int]$i) {
  foreach ($w in (Get-WordsFrom $words ($i + 1))) { if ([string]$w -cmatch '^-[a-zA-Z]*[flrdc]') { return $null } }
  return (New-StdinShell $false)
}

# Windows' start (cmd's, or Git Bash's start script): start ["title"] [/d folder] [/b /min /wait ...] command args.
$script:StartValueSwitches = @('/d', '/node', '/affinity')
function Read-WinStart($words, [int]$i) {
  $moved = $false
  for ($j = $i + 1; $j -lt $words.Count; $j++) {
    $w = ([string]$words[$j]).ToLowerInvariant() -replace '^//', '/'
    # A first word that is empty or holds a space is the window's title.
    if ($j -eq $i + 1 -and ($w -eq '' -or $w.Contains(' '))) { continue }
    if ($w -in $script:StartValueSwitches) { if ($w -eq '/d') { $moved = $true }; $j++; continue }
    if ($w -match '^/d.') { $moved = $true; continue }
    if ($w -match '^/[a-z]+$') { continue }
    return @{ words = @((Get-WordsBefore $words $i) + (Get-WordsFrom $words $j)); moved = $moved }
  }
  return @{ words = $null; nested = @() }
}
