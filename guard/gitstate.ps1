# What a command changes about git before a push in it (R8): git's config (git config, or a write into a git config
# file, in the command or in text it runs) and the current branch (git checkout or switch), and branches made to track
# another (git checkout -b x origin/main), which push.default=upstream pushes there. Each makes a push after it go
# where the guard cannot show, unless the guard can follow the change exactly (git checkout -b feature).

# A git config file named in code (python open('.git/config', 'a'), fs.appendFileSync('.git/config', ...)).
$script:GitConfigNameRx = New-Regex '\.git[\\/]+(?:[^\s''"\\/]+[\\/]+)*config\b|\.gitconfig\b|config\.worktree\b|\bgit[\\/]+config\b'
# Shell text that may run a git command that changes config or the branch, once its quotes are gone: a quick look
# before the text is read word by word.
$script:GitStateHintRx = New-Regex '\bgit[\s\S]*?\b(?:config|remote|branch|checkout|switch|bisect|worktree)\b'
# Code that runs git to change the branch (subprocess.run(['git', 'checkout', 'main'])).
$script:CodeGitMoveRx = New-Regex '\b(?:checkout|switch|bisect|worktree|branch)\b'
# git's options that make a branch, take a value, or only read (see Get-GitMove).
$script:GitNewBranchOptions = @('-b', '-B', '--orphan', '-c', '-C', '--create', '--force-create')
$script:GitBranchCopyOptions = @('-c', '-C', '--copy', '-m', '-M', '--move')
$script:GitBranchReadOptions = @('-d', '-D', '--delete', '-l', '--list', '-a', '--all', '-r', '--remotes', '-v', '-vv', '--verbose', '--show-current',
  '--contains', '--no-contains', '--merged', '--no-merged', '--points-at', '--sort', '--format', '--column', '-u', '--set-upstream-to',
  '--unset-upstream', '--edit-description')

# How one git command moves the current branch or makes a tracking branch: @{ head; track; verify } or $null. head is
# the branch checked out after it ('?' when the guard cannot tell), verify says head is a name that may be a file
# (git checkout x), and track says a branch was made that tracks another (a start point, --track, a copy).
function Get-GitMove($words, [int]$i, [string]$sub) {
  if ($sub -notin 'checkout', 'switch', 'branch', 'worktree', 'bisect') { return $null }
  if ($sub -eq 'bisect') { return @{ head = '?'; track = $false; verify = $false } }
  $at = -1
  for ($k = $i + 1; $k -lt $words.Count; $k++) { if ([string]$words[$k] -ceq $sub) { $at = $k; break } }
  $a = Read-GitMoveArgs $words ($at + 1) ($sub -eq 'branch')
  switch ($sub) {
    'branch' {
      if ($a.read) { return $null }
      if ($a.copy) { return @{ head = $(if ($a.rename) { '?' } else { $null }); track = $true; verify = $false } }
      if ($a.pos.Count -eq 0) { return $null }
      return @{ head = $null; track = (($a.pos.Count -ge 2 -or $a.track) -and -not $a.noTrack); verify = $false }
    }
    'worktree' { if ($a.pos.Count -ge 1 -and $a.pos[0] -eq 'add' -and $a.pos.Count -ge 3) { return @{ head = $null; track = $true; verify = $false } }; return $null }
  }
  return (Get-SwitchMove $a)
}

# git checkout and git switch (see Get-GitMove).
function Get-SwitchMove($a) {
  if ($a.detach) { return @{ head = '?'; track = $false; verify = $false } }
  if ($a.new) { return @{ head = $a.new; track = (($a.pos.Count -gt 0 -or $a.track) -and -not $a.noTrack); verify = $false } }
  if ($a.paths -or $a.pos.Count -ne 1) {
    # git checkout --track origin/main makes main, tracking origin/main.
    if ($a.track -and $a.pos.Count -ge 1) { return @{ head = ([string]$a.pos[0] -replace '^[^/]+/', ''); track = $true; verify = $false } }
    return $null
  }
  $x = [string]$a.pos[0]
  if ($x -eq '-' -or $x.Contains($script:ANY)) { return @{ head = '?'; track = $false; verify = $false } }
  return @{ head = $x; track = $a.track; verify = $true }
}

# The words after git checkout, switch, branch or worktree: positional words, the new branch's name, and the options
# that track, copy, detach, only read, or start paths (--). $branch reads git branch's options (-c copies there).
function Read-GitMoveArgs($words, [int]$from, [bool]$branch) {
  $a = @{ pos = [System.Collections.ArrayList]::new(); new = ''; track = $false; noTrack = $false; detach = $false; paths = $false; read = $false; copy = $false; rename = $false }
  for ($k = $from; $k -lt $words.Count; $k++) {
    $w = [string]$words[$k]
    if ($a.paths) { continue }
    if ($w -eq '--') { $a.paths = $true; continue }
    if ($branch) {
      if ($script:GitBranchReadOptions -ccontains $w) { $a.read = $true; continue }
      if ($script:GitBranchCopyOptions -ccontains $w) { $a.copy = $true; $a.rename = $a.rename -or $w -cin '-m', '-M', '--move'; continue }
    } else {
      if ($script:GitNewBranchOptions -ccontains $w) { if ($k + 1 -lt $words.Count) { $k++; $a.new = [string]$words[$k] }; continue }
      if ($w -cmatch '^-[bB](?<v>.+)$') { $a.new = $Matches['v']; continue }
    }
    if ($w -cmatch '^(?:-t|--track)(?:=.*)?$') { $a.track = $true; continue }
    if ($w -eq '--no-track') { $a.noTrack = $true; continue }
    if ($w -in '--detach', '-d') { $a.detach = $true; continue }
    # - is the branch checked out before (git checkout -), no option.
    if ($w.StartsWith('-') -and $w -ne '-') { continue }
    [void]$a.pos.Add($w)
  }
  return $a
}

# What text a command runs changes about git (see the top of this file): @{ cfg; move }. Interpreter code counts when
# it names a git config file, or runs git with a command that moves the branch.
function Get-NestedGitState($n, $rules, [int]$depth = 0) {
  $t = [string]$n.text
  if ([string]$n.mode -in 'scan', 'code') {
    $git = $t.IndexOf('git', [StringComparison]::OrdinalIgnoreCase) -ge 0
    return @{ cfg = ($git -and $script:GitConfigNameRx.IsMatch($t)); move = ($git -and $script:CodeGitMoveRx.IsMatch($t)) }
  }
  return (Get-TextGitState $t ([string]$n.shell) $rules $depth)
}

# What shell text changes about git: git config, git remote or git branch -u run in it, a write into a git config file
# (a relative config counts: the folder it runs in is not followed here), or a command that moves the branch; NEST_MAX
# levels down. Text the guard cannot read counts as changing both.
function Get-TextGitState([string]$text, [string]$shell, $rules, [int]$depth = 0) {
  $s = @{ cfg = $false; move = $false }
  $hasCfg = $text.IndexOf('config', [StringComparison]::OrdinalIgnoreCase) -ge 0
  $hasGit = $text.IndexOf('git', [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $script:GitStateHintRx.IsMatch(($text -replace '[''"\\`]', ''))
  if (-not $hasCfg -and -not $hasGit) { return $s }
  if ($depth -ge $script:NEST_MAX -or $shell -notin 'bash', 'powershell', 'cmd') { return @{ cfg = $true; move = $hasGit } }
  $r = Read-ShellText $text $shell
  if ($r.unsure) { return @{ cfg = $true; move = $hasGit } }
  foreach ($w in $r.writes) { if (Test-ConfigLikePath ([string]$w.path)) { $s.cfg = $true } }
  for ($k = 0; $k -lt $r.parts.Count; $k++) {
    $p = $r.parts[$k]
    if ($p -is [string]) { continue }
    $c = Convert-SimpleCommand $p $shell $rules
    if ($c.unsure) { return @{ cfg = $true; move = $hasGit } }
    Add-CommandGitState $s $c $hasCfg $shell
    if ($c.stdin) { Add-GitState $s (Get-StdinGitState $r.inputs[$k] $c.stdin $rules $depth $hasCfg $hasGit) }
    foreach ($cn in $c.nested) { Add-GitState $s (Get-NestedGitState $cn $rules ($depth + 1)) }
  }
  foreach ($n in $r.nested) { Add-GitState $s (Get-NestedGitState $n $rules ($depth + 1)) }
  return $s
}

# One simple command's own part: git config or a branch move, and the git config files it writes.
function Add-CommandGitState($s, $c, [bool]$hasCfg, [string]$shell) {
  $i = Find-ProgramIndex $c.words
  if ($i -lt 0) { return }
  $name = Get-ProgramName ([string]$c.words[$i])
  if ($name -eq 'git') { $g = Get-GitCall $c.words $i; if ($g.cfg) { $s.cfg = $true }; if ($g['move']) { $s.move = $true } }
  if (-not $hasCfg) { return }
  foreach ($w in (Get-CommandWrites $c.words $shell $i $name)) { if (Test-ConfigLikePath ([string]$w.path)) { $s.cfg = $true } }
}

# What a stdin-fed program runs, as far as git goes: the text it is given, or (from a pipe) whatever the text names.
function Get-StdinGitState($in, $how, $rules, [int]$depth, [bool]$hasCfg, [bool]$hasGit) {
  if (-not $in -or -not $in.text) { return @{ cfg = $hasCfg -or $hasGit; move = $hasGit } }
  return (Get-NestedGitState @{ text = $in.text; shell = $(if ($how.shell) { $how.shell } else { 'bash' }); mode = $how.mode } $rules ($depth + 1))
}

function Add-GitState($s, $more) { if ($more.cfg) { $s.cfg = $true }; if ($more.move) { $s.move = $true } }

# Whether a path, read where the guard does not know the folder, may be a file git reads config from.
function Test-ConfigLikePath([string]$path) {
  if ($path.IndexOf('config', [StringComparison]::OrdinalIgnoreCase) -lt 0) { return $false }
  if (Test-GitConfigPath $path) { return $true }
  return $script:ConfigLeafRx.IsMatch((ConvertFrom-RuleText $path).Trim().Replace('\', '/'))
}

# ---------- at the push ----------

# The branch moves before a push at $index: @{ head; verify; dir; track }, head being the last branch checked out
# ($null when none was), track whether any tracking branch was made.
function Get-PushMove($gits, [int]$index) {
  $mv = @{ head = $null; verify = $false; dir = $null; track = $false }
  foreach ($g in $gits) {
    if ($null -eq $g -or $g.ix -ge $index) { continue }
    if ($g['track']) { $mv.track = $true }
    if ($null -ne $g['head']) { $mv.head = $g.head; $mv.verify = [bool]$g['verify']; $mv.dir = $g['dir'] }
  }
  return $mv
}

# Whether a push sends what HEAD names: no refspec (git decides from the current branch), or a refspec whose
# destination is HEAD or @.
function Test-HeadPush($spec) {
  if ($spec.all) { return $false }
  if (@($spec.specs).Count -eq 0) { return $true }
  foreach ($s in $spec.specs) {
    $r = ([string]$s).TrimStart('+'); $i = $r.LastIndexOf(':')
    $dst = if ($i -ge 0) { $r.Substring($i + 1) } else { $r }
    if ($dst -in 'HEAD', '@') { return $true }
  }
  return $false
}

# The branch a push's HEAD names after the moves before it, or '?' when the guard cannot tell: a branch made by name,
# or one checked out that exists here (or is a protected one, which git makes from the remote's); not in another folder.
function Resolve-MovedHead($mv, [string]$dir, $rules, $ctx) {
  $h = [string]$mv.head
  if ($h -eq '?' -or -not $dir -or -not $mv.dir -or -not (Test-SamePath $mv.dir $dir) -or -not $script:RefRx.IsMatch($h)) { return '?' }
  if (-not $mv.verify -or $rules.Ship.branches -contains $h) { return $h }
  $key = 'branch|' + $dir + '|' + $h
  if (-not $ctx.Git.ContainsKey($key)) { $ctx.Git[$key] = $null -ne (Invoke-Git @('-C', $dir, 'rev-parse', '--verify', '--quiet', ('refs/heads/' + $h))) }
  if ($ctx.Git[$key]) { return $h }
  return '?'
}

# Whether the branch moves before a push make its destination unknown (R8): a tracking branch made under
# push.default=upstream (or config the guard cannot read), or a HEAD the push sends that the guard cannot name.
# Returns @{ unknown; head } with head the branch HEAD names after the moves ('' when nothing moved it).
function Test-MovedPush($mv, $spec, [string]$dir, $rules, $ctx) {
  if ($mv.track) {
    $cfg = if ($dir) { Get-PushConfig $dir @() $ctx } else { $null }
    if ($null -eq $cfg -or (Get-ConfigLast $cfg 'push.default').ToLowerInvariant() -in 'upstream', 'tracking') { return @{ unknown = $true; head = '' } }
  }
  if ($null -eq $mv.head -or -not (Test-HeadPush $spec)) { return @{ unknown = $false; head = '' } }
  $h = Resolve-MovedHead $mv $dir $rules $ctx
  return @{ unknown = ($h -eq '?'); head = $(if ($h -eq '?') { '' } else { $h }) }
}

# The context a push is judged in once HEAD names another branch: git's answers for its folder, with that branch.
function New-HeadContext($ctx, [string]$dir, [string]$branch) {
  $info = Get-GitInfo $dir $ctx
  if ($null -eq $info) { return $ctx }
  $c = $ctx.Clone(); $c.Git = $ctx.Git.Clone()
  $c.Git[$dir] = @{ top = $info.top; head = $info.head; branch = $branch }
  return $c
}
