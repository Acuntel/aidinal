# The rule text: a command rebuilt from its words, one simple command after another with their operators, for the
# patterns of guard-rules.json. Each simple command is read on its words (see programs.ps1); the texts it runs
# (bash -c, eval, a heredoc on a shell's stdin, a value git runs as a command) are kept aside as nested texts; the
# files it writes are kept as writes; the folder state follows each cd the guard can follow.

# Variables whose value a program runs as shell text: git runs GIT_SSH_COMMAND, GIT_EXTERNAL_DIFF and the like
# through sh, and an editor or pager (GIT_PAGER, then PAGER) is started the same way.
$script:EnvCommandNames = @{}
foreach ($script:n0 in @('GIT_SSH_COMMAND', 'GIT_SSH', 'GIT_EXTERNAL_DIFF', 'GIT_EDITOR', 'GIT_SEQUENCE_EDITOR', 'EDITOR', 'VISUAL', 'GIT_ASKPASS',
    'SSH_ASKPASS', 'GIT_PROXY_COMMAND', 'GIT_PAGER', 'PAGER', 'MANPAGER', 'PROMPT_COMMAND', 'PS0', 'PS1', 'PS2', 'PS4', 'LESSOPEN',
    'LESSCLOSE', 'BROWSER', 'GH_BROWSER', 'GH_EDITOR', 'GH_PAGER', 'GIT_ALLOW_PROTOCOL')) { $script:EnvCommandNames[$script:n0] = $true }
# Variables an interpreter reads its own options from: node's NODE_OPTIONS (--import, --require, --loader), perl's
# PERL5OPT (-M, -m) and ruby's RUBYOPT (-r) load code given there, as the same options on the command line do. perl's
# PERL5DB is code itself, which perl -d runs (perl-code).
$script:EnvCodeNames = @{ 'NODE_OPTIONS' = 'node'; 'PERL5OPT' = 'perl'; 'RUBYOPT' = 'ruby'; 'PERL5DB' = 'perl-code' }
# less runs LESSOPEN and LESSCLOSE as shell text after the | or - that may start them.
$script:LessPipeRx = New-Regex '^\s*[|-]+'
# Variables that name a script a shell runs before its own text (bash's BASH_ENV, sh's ENV).
$script:EnvScriptNames = @('BASH_ENV', 'ENV')
# Commands that export the names they are given (export X=1, declare -x X=1).
$script:ExportNames = @('export', 'declare', 'typeset', 'readonly', 'local')
# Written into the rule text before a command after which git's config may have changed (git config run inside
# eval or bash -c, a write to .git/config): a push after it reads as one after git config (see Test-PushUnknown).
$script:CONFIG_CHANGED = 'git config ; '
# A file git reads its config from: .git/config, config.worktree, ~/.gitconfig, $XDG_CONFIG_HOME/git/config.
$script:GitConfigFileRx = New-Regex '(?:^|/)\.gitconfig$|(?:^|/)config\.worktree$|(?:^|/)git/config$|\.git/(?:[^/]+/)*config$'

# The command rebuilt from its words (see the top of this file). Returns @{ text; nested; writes; unsure; send }:
# nested holds each text a word runs (@{ text; shell; mode; cds; lost }); writes holds each path a command or
# redirection writes, as @{ path; reach; literal; cds; lost; ix; drives; after } (see Test-ShellWrites), ix being
# where its command starts in the text and after saying a command before it ran in a folder the guard did not
# follow (env -C); unsure says the guard cannot tell everything the command runs. $ctx resolves expansions and gives
# the folder state nested text starts in.
function Get-RuleText([string]$cmd, [string]$shell, $rules, $ctx = $null) {
  $read = Read-ShellText $cmd $shell $ctx
  $rt = New-RuleState $cmd $shell $rules $ctx $read
  for ($k = 0; $k -lt $read.parts.Count; $k++) {
    $p = $read.parts[$k]
    if ($p -is [string]) { Add-RuleOperator $rt $p; continue }
    Add-RuleCommand $rt $p $k
  }
  Add-RuleTail $rt
  if ($shell -eq 'bash' -and $script:LoopRx.IsMatch($cmd)) { Add-LoopTexts $rt }
  $text = $rt.sb.ToString()
  # A GIT_CONFIG_* name split by quotes (export GIT_CONFIG''_PARAMETERS=...) is whole once its quotes are gone.
  if ($text.IndexOf('GIT_CONFIG', [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $script:GitConfigVarRx.IsMatch($text)) { $rt.unsure = $true }
  return @{ text = $text; nested = @($rt.nested); writes = @($rt.writes); unsure = $rt.unsure; send = [bool]$read['send']; gits = @($rt.gits); written = (Get-WrittenPaths $rt) }
}

# The texts an environment value runs: a command a program runs through a shell (see EnvCommandNames), or the code an
# interpreter loads from the options it reads there (see EnvCodeNames). A value the guard cannot read, or code it
# cannot decode, is a command it cannot read (ANY). @() for any other name.
function Get-EnvValueNested([string]$name, [string]$value) {
  $n = $name.ToUpperInvariant()
  if (-not $value) { return , @() }
  # GIT_ALLOW_PROTOCOL holding ext lets git's ext:: transport run a command the guard has not read.
  if ($n -eq 'GIT_ALLOW_PROTOCOL') { if ($value -match '(?i)(?:^|:)ext(?::|$)' -or $value.Contains($script:ANY)) { return , @(@{ text = $script:ANY; shell = 'bash'; mode = 'full' }) }; return , @() }
  if ($script:EnvCommandNames.ContainsKey($n)) {
    $t = if ($n.StartsWith('LESS')) { $script:LessPipeRx.Replace($value, '') } else { $value }
    return , @(@{ text = $t; shell = 'bash'; mode = 'full' })
  }
  if (-not $script:EnvCodeNames.ContainsKey($n)) { return , @() }
  $lang = $script:EnvCodeNames[$n]
  $unread = @{ text = $script:ANY; shell = 'bash'; mode = 'full' }
  if ($value.Contains($script:ANY)) { return , @($unread) }
  if ($lang -eq 'perl-code') { $list = Get-CodeNested $value 'perl'; return , $list }
  # node reads NODE_OPTIONS with double quotes keeping a value whole; perl splits PERL5OPT at each space.
  if ($lang -eq 'perl') { $words = @($value.Trim() -split '\s+') } else { $words = Split-ArgvText $value }
  $code = [System.Text.StringBuilder]::new()
  for ($j = 0; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    # PERL5OPT may leave out the - before a switch (Mstrict).
    if ($lang -eq 'perl' -and -not $w.StartsWith('-')) { $w = '-' + $w }
    $l = Get-LoadedCode $w $(if ($j + 1 -lt $words.Count) { [string]$words[$j + 1] } else { '' }) $lang
    if (-not $l) { continue }
    if ($l.code -eq $script:ANY) { return , @($unread) }
    [void]$code.Append($l.code); $j += $l.used
  }
  if ($code.Length -eq 0) { return , @() }
  $list = Get-CodeNested $code.ToString() $lang
  return , $list
}

# What one reading of a text keeps as it goes: the rule text so far, nested texts, writes, the folder state and what
# makes the whole text unsure.
function New-RuleState([string]$cmd, [string]$shell, $rules, $ctx, $read) {
  $rt = @{ cmd = $cmd; shell = $shell; rules = $rules; ctx = $ctx; read = $read; sb = [System.Text.StringBuilder]::new()
    nested = [System.Collections.ArrayList]::new(); writes = [System.Collections.ArrayList]::new(); looseCount = 0; drives = $false
    prev = $null; after = $false; before = @{}; saved = [System.Collections.Stack]::new(); envScript = ''; vars = @{}; allExport = $false; cfgAt = @{}; moveAt = @{}; cfgRedir = @{}
    gits = [System.Collections.ArrayList]::new(); looseMode = ($null -ne $ctx -and [bool]$ctx['Loose']); wroteText = @{}; redirAt = @{} }
  foreach ($r in $read.writes) { if ($null -ne $r['at']) { $rt.redirAt[[int]$r.at] = $true } }
  $rt.unsure = [bool]$read.unsure -or ($cmd.IndexOf('GIT_CONFIG', [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $script:GitConfigVarRx.IsMatch($cmd)) -or
    ($cmd.IndexOf('alias:', [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $script:AliasDriveRx.IsMatch($cmd)) -or
    ($cmd.IndexOf('Action', [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $script:LookupActionRx.IsMatch($cmd))
  # Only a command that may ship under the checks gate needs to know whether text it runs inside writes first (see
  # Add-NestedHint and Test-WritesBefore).
  $rt.mayShip = $null -ne $ctx -and ([string]$ctx.Env['AIDINAL_SHIP_GATE']).Trim() -eq 'checks' -and $rules.Ship.anyRx.IsMatch($cmd)
  $rt.st = @{ cds = @(); lost = ($null -ne $ctx -and [bool]$ctx['Lost']); prev = $null }
  # PowerShell's reader marks the commands after which the folder is one the guard did not follow (-1: from the start).
  $rt.psLost = $read['lost']
  if ($rt.psLost -and $rt.psLost.ContainsKey(-1)) { $rt.st.lost = $true }
  # A bash function or alias defined in the command (cd() { builtin cd guard; }) may change the folder wherever it is
  # called: with a folder change anywhere in the text, no folder is followed.
  if ($shell -eq 'bash' -and $cmd.IndexOf('(') + $cmd.IndexOf('alias') + $cmd.IndexOf('function') -gt -3 -and $script:BashDefRx.IsMatch($cmd) -and $script:FolderWordRx.IsMatch($cmd)) { $rt.st.lost = $true; $rt.st['sticky'] = $true }
  $rt.cdpath = $cmd -match '\bCDPATH\s*=' -or ($null -ne $ctx -and ([bool]$ctx['CdPath'] -or [bool](Get-EnvValue $ctx 'CDPATH')))
  Set-RuleRemap $rt
  Set-ConfigPlaces $rt
  # Text whose place the guard does not know (a PowerShell function or & { } block) that runs git config: the config
  # may have changed from the start.
  if ($rt.cfgAt.ContainsKey(-1)) { [void]$rt.gits.Add(@{ sub = 'config'; cfg = $true; ix = 0 }); [void]$rt.sb.Append($script:CONFIG_CHANGED) }
  if ($rt.moveAt.ContainsKey(-1)) { [void]$rt.gits.Add((New-UnknownMove 0)) }
  return $rt
}

# A branch move inside text the guard reads apart (bash -c 'git checkout main'): HEAD may name any branch after it,
# and a branch made there may track another.
function New-UnknownMove([int]$ix) { return @{ sub = 'checkout'; cfg = $false; move = $true; head = '?'; verify = $false; track = $true; ix = $ix } }

# A name the guard could not read may be a GIT_CONFIG_* one, which can make any git command another (an alias), or
# bash's BASH_CMDS or BASH_ALIASES, which can make any name run another program.
function Set-RuleRemap($rt) {
  $ctx = $rt.ctx
  $rt.wild = $null -ne $ctx -and $ctx['Assigned'] -and $ctx.Assigned.ContainsKey('*')
  $rt.remap = $rt.wild -and $rt.shell -eq 'bash'
  if ($rt.shell -ne 'bash' -or $null -eq $ctx -or -not $ctx['Assigned']) { return }
  foreach ($n in $script:BashMapNames) { if ($ctx.Assigned.ContainsKey($n)) { $rt.unsure = $true } }
  if ($rt.remap -and $rt.cmd -match 'expand_aliases|\bbash\s+(?:-\w+\s+)*-\w*i') { $rt.unsure = $true }
}

# The commands after which git's config may have changed, as far as the text's own redirections and the texts its
# words run ($( ), <( )) show: a redirection into a git config file, or git config run inside. A relative file named
# like one (config) is judged once the folder it is written from is known (see Add-RuleWrites).
function Set-ConfigPlaces($rt) {
  foreach ($r in $rt.read.writes) {
    $p = [string]$r.path
    if ($p.IndexOf('config', [StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
    if (Test-GitConfigPath $p) { $rt.cfgAt[$r.at] = $true; continue }
    if (-not $rt.cfgRedir.ContainsKey($r.at)) { $rt.cfgRedir[$r.at] = [System.Collections.ArrayList]::new() }
    [void]$rt.cfgRedir[$r.at].Add($p)
  }
  # Text run inside ($( ), a PowerShell block or function) that runs git config, writes a git config file or moves the
  # branch (see guard/gitstate.ps1).
  foreach ($n in $rt.read.nested) {
    $s = Get-NestedGitState $n $rt.rules
    if ($s.cfg) { $rt.cfgAt[$n.at] = $true }
    if ($s.move) { $rt.moveAt[$n.at] = $true }
  }
}

# Whether a path is one git reads config from (an unreadable folder before /config counts).
function Test-GitConfigPath([string]$path) {
  $p = (ConvertFrom-RuleText $path).Trim().Replace('\', '/')
  if (-not $p) { return $false }
  if ($p.Contains($script:ANY) -and $p.EndsWith('config', [StringComparison]::OrdinalIgnoreCase)) { return $true }
  return $script:GitConfigFileRx.IsMatch($p)
}

# A relative path whose last part is a git config file's name (config, config.worktree).
$script:ConfigLeafRx = New-Regex '(?:^|/)config(?:\.worktree)?$'

# Whether a write lands in a file git reads its config from: as written (.git/config, ~/.gitconfig), or once placed in
# the folder the command writes from (cd .git && echo x >> config). A config file in a folder the guard did not
# follow counts.
function Test-GitConfigWrite([string]$path, $st, $ctx) {
  if ($path.IndexOf('config', [StringComparison]::OrdinalIgnoreCase) -lt 0) { return $false }
  if (Test-GitConfigPath $path) { return $true }
  $p = (ConvertFrom-RuleText $path).Trim().Replace('\', '/')
  if (-not $script:ConfigLeafRx.IsMatch($p) -or $p -match '^(?:/|[A-Za-z]:|~)') { return $false }
  if ($st.lost -or $null -eq $ctx) { return $true }
  $base = Get-WriteBase $st.cds $ctx
  $full = if ($base) { Resolve-PathFrom $base $p } else { $null }
  if (-not $full) { return $true }
  return $script:GitConfigFileRx.IsMatch($full.Replace('\', '/'))
}


# An operator between commands. A bash subshell's folder changes end at its ).
function Add-RuleOperator($rt, [string]$p) {
  if ($rt.shell -eq 'bash' -and $p -eq '(') { $rt.saved.Push($rt.st.Clone()) }
  elseif ($rt.shell -eq 'bash' -and $p -eq ')' -and $rt.saved.Count -gt 0) { $rt.st = $rt.saved.Pop() }
  if ($p -ne '|') { $rt.prev = $null }
  [void]$rt.sb.Append($(if ($script:OpText.ContainsKey($p)) { $script:OpText[$p] } else { ' ; ' }))
}

# One simple command: what it runs, what it writes, where the folder is after it, and its words in the rule text.
function Add-RuleCommand($rt, $p, [int]$k) {
  $st = $rt.st
  $rt.before[$k] = @{ cds = $st.cds; lost = $st.lost; ix = $rt.sb.Length; drives = $rt.drives; after = $rt.after }
  # The folder a package script is looked up in (see Test-PackageScriptReads).
  $script:RunDir = if ($null -ne $rt.ctx -and -not $st.lost) { [string](Get-WriteBase $st.cds $rt.ctx) } else { '' }
  $c = Convert-SimpleCommand $p $rt.shell $rt.rules
  $i = Find-ProgramIndex $c.words
  $name = if ($i -ge 0) { Get-ProgramName ([string]$c.words[$i]) } else { '' }
  # A file the command wrote, run in the same command, is code the guard has not read (R1).
  if ($i -ge 0 -and (Test-RunsWritten $rt $c.words $i $name $k)) { $rt.unsure = $true }
  # The checks below run for every command, so each is tried only when a cheap look says it can matter.
  $joined = $c.words -join ' '
  if ($c.unsure -or $rt.wild -or $name -eq 'git' -or $joined.IndexOf($script:ANY) -ge 0 -or $script:AliasPrograms -contains $name -or $joined.IndexOfAny($script:GlobChars) -ge 0 -or
    ($rt.shell -eq 'powershell' -and $joined.IndexOf('Diagnostics.Process', [StringComparison]::OrdinalIgnoreCase) -ge 0)) {
    if (Test-RuleUnsure $rt $c $k $name) { $rt.unsure = $true }
  }
  $n0 = $rt.nested.Count; $w0 = $rt.writes.Count
  $stdin = if ($i -ne 0 -or $rt.envScript -or $name -eq 'set' -or $script:ExportNames -contains $name) { Add-EnvTexts $rt $c $i $name $k } else { $null }
  $hereMoved = if ($c.nested.Count -gt 0 -or $c.stdin -or $stdin) { Add-RuleNested $rt $c $k $stdin } else { $false }
  if ($rt.redirAt.ContainsKey($k)) { Save-WroteText $rt $c $i $name $k }
  if ($i -ge 0 -and $rt.shell -eq 'powershell') { Add-PsEnvItemTexts $rt $c.words $i $name }
  if ($i -ge 0 -and (Test-SchedulesTask $c.words $i $name)) { $rt.unsure = $true }
  if ($name -eq 'sed') { Add-SedRuns $rt $c $i $k }
  if (-not $c.stdin -and -not $stdin -and ($rt.prev -or $rt.read.inputs.ContainsKey($k))) { Add-LooseStdin $rt $c $i $k }
  # What it writes to a pipe matters only when a pipe follows.
  $rt.prev = $null
  $parts = $rt.read.parts
  if ($k + 1 -lt $parts.Count -and $parts[$k + 1] -is [string] -and $parts[$k + 1] -eq '|') { $rt.prev = Get-OutputText $c.words ($rt.read.quoted.ContainsKey($k)) $rt.read.inputs[$k] $rt.shell }
  foreach ($w in $p) { if (([string]$w).IndexOfAny($script:LooseChars) -ge 0) { Add-LooseWords $rt $p $c; break } }
  $cfg = Add-RuleWrites $rt $c $i $name $k $n0 $w0
  $wasLost = $st.lost
  if ($hereMoved -or $rt.psLost -or $script:FolderPrograms.ContainsKey($name) -or ($rt.shell -eq 'bash' -and ($name -eq 'source' -or $i -gt 0))) { $wasLost = Update-RuleFolder $rt $c $i $name $k $hereMoved }
  if ($cfg) { [void]$rt.gits.Add(@{ sub = 'config'; cfg = $true; ix = $rt.sb.Length }); [void]$rt.sb.Append($script:CONFIG_CHANGED) }
  if ($c.moved -or ($rt.st.lost -and -not $wasLost)) { [void]$rt.sb.Append($script:UNFOLLOWED) }
  if ($c.moved) { $rt.after = $true }
  if ($script:DrivePrograms -contains $name) { $rt.drives = $true }
  $g = $null
  if ($name -eq 'git') {
    $g = Get-GitCall $c.words $i; $g['ix'] = $rt.sb.Length
    # The folder a branch move happens in, when the guard follows it (git -C elsewhere is not followed here).
    if ($g['move'] -and -not $st.lost -and -not $c.moved -and $null -ne $rt.ctx -and ($c.words -cnotcontains '-C')) { $g['dir'] = Get-WriteBase $st.cds $rt.ctx }
    [void]$rt.gits.Add($g)
  }
  # Each word as Format-RuleWord writes it (inline: this runs for every word of every command). Where git's own word
  # stands is kept, so a push is known to be git's (see Test-GitPushAt).
  $sb = $rt.sb; $sep = ''; $ws = @($c.words)
  for ($x = 0; $x -lt $ws.Count; $x++) {
    $s = [string]$ws[$x]
    if ($s -eq '') { $s = [string][char]0xE100 } elseif ($script:RuleCharRx.IsMatch($s)) { $s = $script:RuleCharRx.Replace($s, $script:RuleCharEval) }
    [void]$sb.Append($sep)
    if ($null -ne $g -and $x -eq $i) { $g['at'] = $sb.Length; $g['end'] = $sb.Length + $s.Length }
    [void]$sb.Append($s); $sep = ' '
  }
}

# What one command writes (the paths a known file tool writes, and every argument of any other writer), each placed
# in the folder state before it. Returns whether git's config may have changed after it: a write by the command or
# its redirections into a git config file, or git config run in text it runs.
function Add-RuleWrites($rt, $c, [int]$i, [string]$name, [int]$k, [int]$n0, [int]$w0) {
  $st = $rt.st; $ix = $rt.sb.Length
  if ($name) {
    # A write that changes no file's text (chmod, touch, rm) makes no script the guard has not read (see guard/runwritten.ps1).
    $meta = $script:MetaWriters -contains $name -or $script:WritePrograms[$name] -eq 'remove'
    foreach ($w in (Get-CommandWrites $c.words $rt.shell $i $name)) {
      [void]$rt.writes.Add($w + @{ cds = $st.cds; lost = ($st.lost -or $c.moved); ix = $ix; drives = $rt.drives; after = $rt.after; meta = $meta })
    }
  }
  # Text this command runs (bash -c, eval, a heredoc fed to a shell, interpreter code) that runs git config, writes a
  # git config file or moves the branch (see guard/gitstate.ps1).
  $cfg = [bool]$rt.cfgAt[$k]; $move = [bool]$rt.moveAt[$k]
  for ($x = $n0; $x -lt $rt.nested.Count; $x++) {
    $s = Get-NestedGitState $rt.nested[$x] $rt.rules
    if ($s.cfg) { $cfg = $true }
    if ($s.move) { $move = $true }
  }
  if ($move) { [void]$rt.gits.Add((New-UnknownMove $ix)) }
  if ($cfg) { return $true }
  $place = if ($c.moved) { @{ cds = $st.cds; lost = $true } } else { $st }
  if ($rt.cfgRedir.ContainsKey($k)) { foreach ($q in $rt.cfgRedir[$k]) { if (Test-GitConfigWrite ([string]$q) $place $rt.ctx) { return $true } } }
  for ($x = $w0; $x -lt $rt.writes.Count; $x++) {
    $q = [string]$rt.writes[$x].path
    if ($q.IndexOf('config', [StringComparison]::OrdinalIgnoreCase) -ge 0 -and (Test-GitConfigWrite $q $place $rt.ctx)) { return $true }
  }
  return $false
}

# git as the program of one command (see Find-Ships): its subcommand, and whether it changes the config a push reads
# (git config, git remote, git branch --set-upstream-to or -u).
$script:SetUpstreamRx = New-Object Text.RegularExpressions.Regex('^(?:--set-upstream-to|--set-upstream)(?:=|$)|^-[a-zA-Z]*u',
  [Text.RegularExpressions.RegexOptions]::CultureInvariant, $script:REGEX_TIMEOUT)
function Get-GitCall($words, [int]$i) {
  $sub = ([string](Get-GitSubcommand $words ($i + 1))).ToLowerInvariant()
  $cfg = $sub -in 'config', 'remote'
  if ($sub -eq 'branch') { foreach ($w in $words) { if ($script:SetUpstreamRx.IsMatch([string]$w)) { $cfg = $true; break } } }
  $g = @{ sub = $sub; cfg = $cfg }
  # A branch move (git checkout main) or a tracking branch made (see guard/gitstate.ps1).
  $mv = Get-GitMove $words $i $sub
  if ($mv) { $g['move'] = $true; $g['head'] = $mv.head; $g['verify'] = $mv.verify; $g['track'] = $mv.track }
  return $g
}

# The characters a glob holds (see Test-GlobWord): a glob may stand in a deciding place.
$script:GlobChars = [char[]]'*?['
# The characters that make a word one a loose reading may need (see Add-LooseWords).
$script:LooseChars = [char[]]" `t;&|"

# Whether one command leaves the guard unsure what runs: a reader could not finish, an expansion stands in a deciding
# place (see Test-UnsureWords), a name the guard could not read may remap git or any program, or PowerShell builds a
# .NET process by hand.
function Test-RuleUnsure($rt, $c, [int]$k, [string]$name) {
  if ($c.unsure) { return $true }
  $joined = $c.words -join ' '
  # Only a command holding an expansion, or one that can name another program (git -c alias., alias), can be unsure.
  if (($joined.Contains($script:ANY) -or $name -eq 'git' -or $script:AliasPrograms -contains $name -or $joined.IndexOfAny($script:GlobChars) -ge 0) -and
    (Test-UnsureWords $c.words $rt.shell $rt.rules ($rt.read.calls.ContainsKey($k)) $rt.looseMode $(if ($null -ne $rt.ctx -and -not $rt.st.lost -and $name -eq 'pnpm') { [string](Get-WriteBase $rt.st.cds $rt.ctx) } else { '' }))) { return $true }
  if ($rt.wild -and $name -eq 'git') { return $true }
  if ($rt.remap -and (Test-RemapShips $c.words $rt.rules)) { return $true }
  if ($rt.shell -eq 'powershell' -and $joined.IndexOf('Diagnostics.Process', [StringComparison]::OrdinalIgnoreCase) -ge 0) {
    foreach ($w in $c.words) { if ($script:ProcessTypeRx.IsMatch([string]$w)) { return $true } }
  }
  return $false
}

# The texts a command runs, from its words and from its stdin, as nested texts in the folder it runs in. Returns
# whether text it runs in this shell (eval, source, iex) changes the folder.
function Add-RuleNested($rt, $c, [int]$k, $envStdin) {
  $st = $rt.st; $hereMoved = $false
  # Shell text a command's words run (bash -c, env -S) reads that command's stdin (bash -c 'bash -s' <<< text).
  $inherit = $null
  foreach ($n in $c.nested) { if ($n.mode -eq 'full') { $s = Get-CommandStdin $rt $k; if ($s.text -or $s.unsure) { $inherit = $s }; break } }
  foreach ($n in $c.nested) {
    # A value git runs at the repository's top, named inside loose text (an argument that may be a command, such as a
    # log line that quotes git config core.pager 'git push'), is judged in the loose text's own folder: the loose text is
    # a guess, and its push is judged by where it goes.
    $moved = [bool]$n['moved'] -and -not ($rt.looseMode -and $n['value'])
    [void]$rt.nested.Add(@{ text = $n.text; shell = $n.shell; mode = $n.mode; cds = $st.cds; lost = ($st.lost -or $moved); args = $n['args']; lang = $n['lang']; stdin = $inherit })
    if ($rt.mayShip) { Add-NestedHint $rt.writes $n $rt.before[$k] $rt.rules $rt.ctx }
    if ($n['here'] -and $script:FolderWordRx.IsMatch($n.text)) { $hereMoved = $true }
  }
  $how = if ($c.stdin) { $c.stdin } else { $envStdin }
  if (-not $how) { return $hereMoved }
  $src = Get-CommandStdin $rt $k
  if ($src.unsure) { $rt.unsure = $true; return $hereMoved }
  if (-not $src.text) { return $hereMoved }
  foreach ($n in (Get-StdinNested $src.text $how)) {
    if ($n['here'] -and $script:FolderWordRx.IsMatch($n.text)) { $hereMoved = $true }
    [void]$rt.nested.Add($n + @{ cds = $st.cds; lost = ($st.lost -or [bool]$n['moved'] -or $c.moved) })
    if ($rt.mayShip) { Add-NestedHint $rt.writes $n $rt.before[$k] $rt.rules $rt.ctx }
  }
  return $hereMoved
}

# What one command reads on stdin (see Get-StdinText). A command of nested text with no input of its own reads the
# stdin that text was given (see Add-RuleNested and Get-NestedContext).
function Get-CommandStdin($rt, [int]$k) {
  $src = Get-StdinText $rt.read $k $rt.prev $rt.shell $rt.rules $rt.ctx
  if ($src.text -or $src.unsure -or $null -eq $rt.ctx -or -not $rt.ctx['Stdin']) { return $src }
  if ($rt.read.inputs.ContainsKey($k) -or $rt.read.psubs.ContainsKey($k) -or $rt.prev) { return $src }
  return $rt.ctx.Stdin
}

# Values a program runs as shell text, given on the command (GIT_SSH_COMMAND=... git fetch, export GIT_EDITOR=...):
# read as nested texts. BASH_ENV or ENV given to a shell names a script it runs first: stdin (/dev/stdin, a <( )) is
# read as the shell's stdin, an expansion the guard cannot read or a file the same command writes leaves it unsure.
# Returns the stdin a shell reads that way, or $null.
function Add-EnvTexts($rt, $c, [int]$i, [string]$name, [int]$k) {
  if ($rt.shell -ne 'bash') { return $null }
  if ($name -eq 'set') { Set-AllExport $rt $c.words $i; return $null }
  $export = $script:ExportNames -contains $name
  $to = if ($i -lt 0 -or $export) { $c.words.Count } else { $i }
  $script0 = ''
  for ($x = 0; $x -lt $to; $x++) {
    $w = [string]$c.words[$x]; $e = $w.IndexOf('=')
    # export BASH_ENV exports the value a plain BASH_ENV=... gave it before.
    if ($e -lt 0 -and $export -and $x -gt $i) { $n = $w.ToUpperInvariant(); if ($script:EnvScriptNames -contains $n -and $rt.vars.ContainsKey($n)) { $rt.envScript = $rt.vars[$n] }; continue }
    if ($e -le 0 -or -not $script:AssignRx.IsMatch($w)) { continue }
    $n = $w.Substring(0, $e).ToUpperInvariant(); $v = $w.Substring($e + 1)
    if ($script:EnvCommandNames.ContainsKey($n) -or $script:EnvCodeNames.ContainsKey($n)) {
      foreach ($t in (Get-EnvValueNested $n $v)) { [void]$rt.nested.Add($t + @{ cds = $rt.st.cds; lost = $rt.st.lost }) }
      continue
    }
    if ($script:EnvScriptNames -notcontains $n) { continue }
    # A plain assignment is the shell's own variable: exported later (export BASH_ENV), or at once under set -a.
    if ($i -lt 0) { $rt.vars[$n] = $v; if ($rt.allExport) { $rt.envScript = $v } }
    elseif ($export) { $rt.envScript = $v } else { $script0 = $v }
  }
  if (-not $script0) { $script0 = $rt.envScript }
  if (-not $script0 -or $script:ShellNames -notcontains $name) { return $null }
  if ($rt.read.psubs.ContainsKey($k) -or $script:StdinDevRx.IsMatch($script0)) { return @{ shell = 'bash'; mode = 'full' } }
  if ($script0.Contains($script:ANY) -or (Test-WrittenHere $rt $script0)) { $rt.unsure = $true }
  return $null
}

# set -a (set -o allexport) exports every plain assignment after it; set +a stops that.
function Set-AllExport($rt, $words, [int]$i) {
  for ($x = $i + 1; $x -lt $words.Count; $x++) {
    $w = [string]$words[$x]
    if ($w -cmatch '^-[a-zA-Z]*a' -or ($w -eq '-o' -and $x + 1 -lt $words.Count -and [string]$words[$x + 1] -eq 'allexport')) { $rt.allExport = $true }
    elseif ($w -cmatch '^\+[a-zA-Z]*a' -or ($w -eq '+o' -and $x + 1 -lt $words.Count -and [string]$words[$x + 1] -eq 'allexport')) { $rt.allExport = $false }
  }
}

# Whether the text writes a file with the same name as $path (a redirection anywhere in it, or a command before).
# The text echo, printf or cat of a heredoc writes into a file by a redirection, kept by the file's name, so a sed
# script the same command writes (echo 's/a/b/' > p.sed && sed -f p.sed x) is read as sed reads it. A file written
# twice, or with text the guard cannot read, keeps $null.
function Save-WroteText($rt, $c, [int]$i, [string]$name, [int]$k) {
  $o = if ($i -ge 0 -and $name -in 'echo', 'printf', 'cat') { Get-OutputText (Get-WordsFrom $c.words $i) ($rt.read.quoted.ContainsKey($k)) $rt.read.inputs[$k] $rt.shell } else { $null }
  foreach ($r in $rt.read.writes) {
    if ($null -eq $r['at'] -or [int]$r.at -ne $k) { continue }
    $leaf = [IO.Path]::GetFileName((ConvertFrom-RuleText ([string]$r.path)).Replace('/', '\')).ToLowerInvariant()
    $known = $null -ne $o -and -not $o.unsure -and $null -ne $o.text -and -not $rt.wroteText.ContainsKey($leaf)
    $rt.wroteText[$leaf] = $(if ($known) { [string]$o.text } else { $null })
  }
}

# The text a redirection of this command wrote into a file of this name, or $null when the guard cannot tell (see
# Save-WroteText); a file any other command writes is never known.
function Get-WroteText($rt, [string]$path) {
  $leaf = [IO.Path]::GetFileName($path.Replace('/', '\')).ToLowerInvariant()
  if (-not $leaf -or -not $rt.wroteText.ContainsKey($leaf)) { return $null }
  foreach ($w in $rt.writes) { if ([IO.Path]::GetFileName((ConvertFrom-RuleText ([string]$w.path)).Replace('/', '\')).Equals($leaf, [StringComparison]::OrdinalIgnoreCase)) { return $null } }
  return $rt.wroteText[$leaf]
}

function Test-WrittenHere($rt, [string]$path) {
  $leaf = [IO.Path]::GetFileName($path.Replace('/', '\'))
  if (-not $leaf) { return $true }
  $all = @($rt.read.writes) + @($rt.writes)
  foreach ($w in $all) {
    $p = (ConvertFrom-RuleText ([string]$w.path)).Replace('/', '\')
    if ($p.Contains($script:ANY) -or [IO.Path]::GetFileName($p).Equals($leaf, [StringComparison]::OrdinalIgnoreCase)) { return $true }
  }
  return $false
}

# Where the folder is after one command: a cd the guard follows, and lost after one it cannot (cd - once OLDPWD or
# DIRSTACK is set, pushd, popd, a sourced file, text run here that changes the folder). Returns whether the folder
# was lost before it.
function Update-RuleFolder($rt, $c, [int]$i, [string]$name, [int]$k, [bool]$hereMoved) {
  $st = $rt.st; $wasLost = $st.lost; $ctx = $rt.ctx
  if ($script:FolderPrograms.ContainsKey($name)) {
    $fc = Get-FolderChange $c.words $rt.shell
    # A bare cd goes to $HOME, and cd - to $OLDPWD, which the command may set itself.
    if ($fc -and $fc['dir'] -eq '~' -and $null -ne $ctx -and (Test-Assigned $ctx 'HOME')) { $fc = @{ kind = 'lost' } }
    if ($fc -and $fc.kind -eq 'back' -and $null -ne $ctx -and ((Test-Assigned $ctx 'OLDPWD') -or (Test-Assigned $ctx 'DIRSTACK'))) { $fc = @{ kind = 'lost' } }
    if ($fc) { Update-FolderState $st $fc $rt.cdpath }
    if ($st['sticky']) { $st.lost = $true }
  }
  if ($rt.psLost -and $rt.psLost.ContainsKey($k)) { $st.lost = $true }
  if ($hereMoved -or (Test-SourcedFile $c.words $i $name $rt.shell)) { $st.lost = $true }
  return $wasLost
}

# Whether bash runs a file in this shell (source FILE, . FILE): what it does to the folder cannot be read. A file
# that is the shell's stdin is read as text (see Read-Source).
function Test-SourcedFile($words, [int]$i, [string]$name, [string]$shell) {
  if ($shell -ne 'bash' -or $i -lt 0) { return $false }
  $file = if ($i -gt 0 -and [string]$words[$i - 1] -eq '.') { [string]$words[$i] } elseif ($name -eq 'source' -and $i + 1 -lt $words.Count) { [string]$words[$i + 1] } else { '' }
  return ($file -and -not (Test-StdinScript $file))
}

# Folder state, as the shell keeps it: the folder changes so far (cds), whether the guard lost track (lost) and the
# folder before the last cd (for cd -). pushd and popd move to a folder the guard does not follow (R5).
function Update-FolderState($st, $fc, [bool]$cdpath) {
  switch ($fc.kind) {
    'cd' { Set-FolderTo $st $fc.dir $cdpath }
    'back' {
      if ($null -eq $st.prev) { $st.lost = $true; return }
      $cur = @{ cds = $st.cds; lost = $st.lost }; $st.cds = $st.prev.cds; $st.lost = $st.prev.lost; $st.prev = $cur
    }
    default { $st.prev = @{ cds = $st.cds; lost = $st.lost }; $st.lost = $true }
  }
}

# A cd to one folder. A folder the guard cannot read ($(pwd)/x, $X), or one CDPATH may send elsewhere, loses track.
function Set-FolderTo($st, [string]$dir, [bool]$cdpath) {
  $st.prev = @{ cds = $st.cds; lost = $st.lost }
  if ($dir.Contains($script:ANY) -or $dir.Contains($script:NUM)) { $st.lost = $true; return }
  $rooted = $dir -match '^(?:[\\/~]|[A-Za-z]:)'
  if ($cdpath -and -not $rooted -and $dir -notmatch '^\.\.?(?:[\\/]|$)') { $st.lost = $true; return }
  if ($rooted) { $st.cds = @($dir); $st.lost = $false; return }
  $st.cds = @($st.cds) + @($dir)
}

# The text's redirections and the texts its words run inside ($( ), <( )), each placed where its command starts.
function Add-RuleTail($rt) {
  $st = $rt.st
  foreach ($r in $rt.read.writes) {
    $b = if ($rt.before.ContainsKey($r.at)) { $rt.before[$r.at] } else { @{ cds = $st.cds; lost = $st.lost; ix = $rt.sb.Length; drives = $rt.drives; after = $rt.after } }
    [void]$rt.writes.Add(@{ path = $r.path; reach = $false; literal = $false; cds = $b.cds; lost = $b.lost; ix = $b.ix; drives = $b.drives; after = $b.after })
  }
  foreach ($n in $rt.read.nested) {
    $b = if ($rt.before.ContainsKey($n.at)) { $rt.before[$n.at] } else { @{ cds = $st.cds; lost = $st.lost; ix = $rt.sb.Length } }
    [void]$rt.nested.Add(@{ text = $n.text; shell = $n.shell; mode = $n.mode; cds = $b.cds; lost = ($b.lost -or [bool]$n['moved']); lang = $n['lang']; args = $n['args'] })
    if ($rt.mayShip) { Add-NestedHint $rt.writes $n $b $rt.rules $rt.ctx }
  }
}

# Words of a command that may hold a command's text (trap 'git "push" origin main' EXIT, ssh -o 'ProxyCommand=...',
# an interpreter's arguments after its code): every word no reader took as its own text, that has a space or an
# operator in it, and that its shell changed (quotes, escapes, an expansion) or that still holds a quote or an
# escape, is judged for what it would send, spend or ship. Past LOOSE_MAX of them the guard is unsure.
function Add-LooseWords($rt, $words, $c) {
  $i = Find-ProgramIndex $words
  if ($i -lt 0) { return }
  # A program known to treat its words as data (echo, grep, a commit message) runs none of them; git's own options
  # before its subcommand (git -c core.pager=...) are read all the same.
  $to = Get-LooseEnd $words $i
  $taken = @{}
  foreach ($n in $c.nested) { $taken[[string]$n.text] = $true }
  foreach ($t in @($c['taken'])) { if ($null -ne $t) { $taken[[string]$t] = $true } }
  for ($j = $i + 1; $j -lt $to; $j++) {
    $s = [string]$words[$j]
    if (-not $script:LooseRx.IsMatch($s) -or $taken.ContainsKey($s)) { continue }
    Add-LooseText $rt $s
    if ($rt.unsure) { return }
  }
}

# One text that may be a command's, judged for what it would send, spend or ship; past LOOSE_MAX of them, unsure.
function Add-LooseText($rt, [string]$s) {
  $rt.looseCount++
  if ($rt.looseCount -gt $script:LOOSE_MAX) { $rt.unsure = $true; return }
  [void]$rt.nested.Add(@{ text = $s; shell = 'bash'; mode = 'loose'; cds = $rt.st.cds; lost = $rt.st.lost })
}

# The text a program is given on stdin (a heredoc, a here-string, what a command pipes into it) when the guard does not
# know it to run that text (a shell's or an interpreter's stdin is read as code, see Add-RuleNested) nor to treat it
# as data (cat, tee, grep, git commit -F -): judged as loose text, as at now <<< '...' runs it.
function Add-LooseStdin($rt, $c, [int]$i, [int]$k) {
  if ($i -lt 0 -or (Test-DataCall $c.words $i)) { return }
  # A shell given its text another way (bash -c) hands its stdin to that text (see Get-CommandStdin), which is read
  # as such.
  $name = Get-ProgramName ([string]$c.words[$i])
  if ($script:ShellNames -contains $name -or $name -in 'cmd', 'powershell', 'pwsh') { return }
  $in = $rt.read.inputs[$k]
  $text = if ($in -and $in.kind -eq 'text') { [string]$in.text } elseif ($rt.prev -and $rt.prev.text) { [string]$rt.prev.text } else { '' }
  # awk whose program runs a command (system, a pipe) hands its input lines to a shell (R2): read them in full mode.
  if ($text -and $name -match '^[gmn]?awk$' -and (Test-AwkRunsInput $c.words $i)) {
    [void]$rt.nested.Add(@{ text = $text; shell = 'bash'; mode = 'full'; cds = $rt.st.cds; lost = $rt.st.lost }); return
  }
  if ($text -and $script:LooseRx.IsMatch($text)) { Add-LooseText $rt $text }
}

# When text a command runs inside ($( ), eval, a heredoc fed to bash) writes a file, or runs anything but a reader,
# a listed check or a build (R9), a hint goes with the command's writes: no path to judge as protected (that is the
# nested text's own reading), but a ship after it in the same command does not publish the folder that was checked
# (see Test-WritesBefore).
function Add-NestedHint($writes, $n, $b, $rules, $ctx = $null) {
  if ($n.mode -ne 'full') { return }
  $only = $null -ne $ctx -and $n.shell -eq 'bash' -and (Test-OnlyChecksBefore ([string]$n.text) $ctx)
  if ($only -and -not (Test-TextWrites $n.text $n.shell $rules 0)) { return }
  # The text a command's words or heredoc run is run before the command itself (vercel --prod <<EOF $(npm i) EOF).
  [void]$writes.Add(@{ path = $script:ANY; hint = $true; reach = $false; literal = $false; cds = $b.cds; lost = $b.lost; ix = ($b.ix - 1); drives = $false; after = $false })
}

# Whether a text writes a file: a redirection to one, a command that writes (see Get-CommandWrites), or text it
# runs that does, NEST_MAX levels down at most.
function Test-TextWrites([string]$text, [string]$shell, $rules, [int]$depth) {
  if ($depth -ge $script:NEST_MAX) { return $true }
  $r = Read-ShellText $text $shell
  foreach ($w in $r.writes) { if (-not $script:NullDeviceRx.IsMatch(([string]$w.path).Trim())) { return $true } }
  $inner = [System.Collections.ArrayList]::new()
  foreach ($p in $r.parts) {
    if ($p -is [string]) { continue }
    $c = Convert-SimpleCommand $p $shell $rules
    if ($c.stdin) { return $true }
    $i = Find-ProgramIndex $c.words
    if ($i -ge 0 -and $script:WritePrograms.ContainsKey((Get-ProgramName ([string]$c.words[$i]))) -and (Get-CommandWrites $c.words $shell).Count -gt 0) { return $true }
    foreach ($n in $c.nested) { [void]$inner.Add($n) }
  }
  foreach ($n in @($r.nested) + @($inner)) { if ($n.mode -eq 'full' -and (Test-TextWrites $n.text $n.shell $rules ($depth + 1))) { return $true } }
  return $false
}

# The texts a stdin-fed program runs: a shell's script, or an interpreter's code (see Get-CodeNested).
function Get-StdinNested([string]$text, $how) {
  if ($how.mode -eq 'code') { return (Get-CodeNested $text ([string]$how['lang'])) }
  return , @(@{ text = $text; shell = $how.shell; mode = 'full'; here = [bool]$how['here'] })
}
