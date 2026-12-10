# Write then run (R1): a shell, an interpreter or a tool that runs a file the same command wrote, appended to or
# copied runs code the guard has not read, so the command is unsure. That covers a script run by a shell (bash s.sh,
# source s.sh, . s.sh, ./s.sh, cmd /c s.cmd, powershell -File s.ps1, & ./s.ps1), by an interpreter (node s.js, python
# s.py, perl, ruby, php), a git hook (.git/hooks/*, or any folder when the command names core.hooksPath) before a git
# command that runs hooks, package.json before a package manager, and a Makefile before make. A file the command did
# not write keeps today's verdict: the guard reads the command, not the files it names.

# Interpreters whose first plain word is a script file, and the options each takes a separate value after. An option
# that takes the code itself (-c, -e, --eval) means no script file follows.
$script:RunScriptRx = New-Regex '^(?:python[\d.]*|py|pythonw|node|nodejs|perl|ruby|php|deno|bun|tsx|ts-node|rscript|lua|tclsh|wish)$'
$script:RunValueOptions = @('-m', '-W', '-X', '-I', '-r', '--require', '--import', '--loader', '--experimental-loader', '--input-type', '-C', '-E', '-c',
  '--conditions', '--rcfile', '--init-file', '-o', '+o', '-O', '+O', '-z', '-t', '--encoding')
$script:RunCodeRx = New-Regex '^(?:-[a-zA-Z]*[ceE]|--eval|--print|-p|-m)(?:=.*)?$'
# Options whose value is itself a file that runs (node -r ./s.js, bash --rcfile s.sh).
$script:RunFileOptions = @('-r', '--require', '--import', '--loader', '--experimental-loader', '--rcfile', '--init-file')
# git commands that run no hook: readers and git's own setup.
$script:GitNoHookSubs = @('', 'status', 'diff', 'log', 'show', 'blame', 'ls-files', 'grep', 'add', 'rev-parse', 'config', 'remote', 'describe', 'cat-file',
  'ls-tree', 'help', 'version', 'shortlog', 'reflog')
$script:PackageManagers = @('npm', 'pnpm', 'yarn', 'bun', 'npx', 'pnpx', 'bunx')
$script:MakefileNames = @('makefile', 'gnumakefile', 'bsdmakefile')
# Programs that change a file's mode, times or folder but not its text.
$script:MetaWriters = @('chmod', 'attrib', 'touch', 'mkdir', 'md', 'chown', 'chgrp')

# The files written so far in the command and in the text that runs it, as lowercase paths with forward slashes.
# '*' stands for a file whose name the guard cannot read. With $k, only the redirections of the commands before
# command $k count: a write after the run (bash s.sh; echo x > s.sh) changes nothing that ran.
function Get-WrittenPaths($rt, [int]$k = -1) {
  $out = [System.Collections.ArrayList]::new()
  foreach ($w in @($rt.read.writes) + @($rt.writes)) {
    if ($w['hint'] -or $w['any'] -or $w['meta']) { continue }
    if ($k -ge 0 -and $null -ne $w['at'] -and [int]$w['at'] -ge $k) { continue }
    $p = (ConvertFrom-RuleText ([string]$w.path)).Trim().Trim('"', "'").Replace('\', '/').ToLowerInvariant()
    if (-not $p -or $script:NullDeviceRx.IsMatch($p)) { continue }
    [void]$out.Add($(if ($p.Contains($script:ANY)) { '*' } else { $p }))
  }
  if ($null -ne $rt.ctx -and $rt.ctx['Written']) { $out.AddRange(@($rt.ctx.Written)) }
  return , $out
}

# The last part of a path, in lower case.
function Get-RunLeaf([string]$p) {
  $q = (ConvertFrom-RuleText $p).Trim().Trim('"', "'").Replace('\', '/').TrimEnd('/').ToLowerInvariant()
  return $q.Substring($q.LastIndexOf('/') + 1)
}

# Suffixes cmd and PowerShell add to a name run without one (PATHEXT): cmd /c s runs s.cmd, .\s runs s.ps1.
$script:PathExtRx = New-Regex '\.(?:cmd|bat|ps1|com|exe)$'

# Whether a file run by name is one of the written paths (by its last part, or any written path the guard cannot read).
function Test-WrittenLeaf($written, [string]$file) {
  $leaf = Get-RunLeaf $file
  if (-not $leaf) { return $false }
  foreach ($p in $written) {
    if ($p -eq '*') { return $true }
    $wl = $p.Substring($p.LastIndexOf('/') + 1)
    if ($wl -eq $leaf -or ($leaf.IndexOf('.') -lt 0 -and $script:PathExtRx.Replace($wl, '') -eq $leaf -and $wl -ne $leaf)) { return $true }
  }
  return $false
}

# Whether a script word is one the guard cannot resolve: an expansion, a command substitution, a glob, or find's {}.
function Test-UnresolvedScript([string]$f) {
  $s = ConvertFrom-RuleText $f
  return ($f.Contains($script:ANY) -or $s.Contains('{}') -or $s.IndexOfAny([char[]]'*?[') -ge 0 -or $s.Contains('$'))
}

# The script files one simple command runs: a sourced file, a program named by its path, a shell's or an
# interpreter's script word (and the files its options load), powershell -File, and a cmd command run by name.
function Get-RunFiles($words, [int]$i, [string]$name, [string]$shell) {
  $w0 = [string]$words[$i]
  if ($i -gt 0 -and [string]$words[$i - 1] -eq '.') { return , @($w0) }
  if ($w0.IndexOfAny($script:SlashChars) -ge 0 -or $shell -eq 'cmd') { return , @($w0) }
  if ($name -eq 'source') { return , @(Get-WordsFrom $words ($i + 1) | Select-Object -First 1) }
  if ($name -in 'powershell', 'pwsh') { return (Get-PsRunFiles $words $i $name) }
  if ($script:ShellNames -notcontains $name -and -not $script:RunScriptRx.IsMatch($name)) { return , @() }
  $table = Get-InterpTable $name
  if ($table) { return (Get-TableRunFiles $words ($i + 1) $table) }
  $out = [System.Collections.ArrayList]::new()
  $j = $i + 1
  if ($name -in 'deno', 'bun' -and $j -lt $words.Count -and [string]$words[$j] -eq 'run') { $j++ }
  for (; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    if ($w -eq '--') { continue }
    if ($script:RunFileOptions -ccontains $w -and $j + 1 -lt $words.Count) { [void]$out.Add([string]$words[$j + 1]); $j++; continue }
    if ($name -in 'perl', 'ruby' -and (Test-GluedValueGroup $w $name)) { continue }
    if ($script:RunCodeRx.IsMatch($w) -and -not ($script:ShellNames -contains $name -and $w -cmatch '^-[a-zA-Z]*[eE]$')) { break }
    if ($script:RunValueOptions -ccontains $w) { $j++; continue }
    if ($w.StartsWith('-') -or $w.StartsWith('+')) { continue }
    [void]$out.Add($w); break
  }
  return , @($out)
}

# Each interpreter's own options, case counting, as its help on this PC shows them: the letters that give the code
# itself (no script word follows), read stdin, take a value (the rest of the word, or the next word), take only the
# rest of the word, or take the digits after them; the letters whose value is a file that runs; and the long options
# that give code, take a value, or name a file that runs. Every other option is a flag (bash -E, -C, -p, -m, -P).
$script:InterpTables = @{
  shell = @{ code = 'c'; stdin = 's'; next = 'oO'; rest = ''; digits = ''; file = ''; plus = $true; longCode = @(); longValue = @('--rcfile', '--init-file'); longFile = @('--rcfile', '--init-file') }
  python = @{ code = 'cm'; stdin = ''; next = 'WX'; rest = ''; digits = ''; file = ''; plus = $false; longCode = @(); longValue = @('--check-hash-based-pycs'); longFile = @() }
  perl = @{ code = 'eE'; stdin = ''; next = ''; rest = 'iIMmxdDFV'; digits = '0lC'; file = ''; plus = $false; longCode = @(); longValue = @(); longFile = @() }
  node = @{ code = 'ep'; stdin = ''; next = 'rC'; rest = ''; digits = ''; file = 'r'; plus = $false; longCode = @('--eval', '--print')
    longValue = @('--require', '--import', '--loader', '--experimental-loader', '--conditions', '--input-type'); longFile = @('--require', '--import', '--loader', '--experimental-loader') }
  ruby = @{ code = 'e'; stdin = ''; next = 'rICE'; rest = 'FWxTK'; digits = '0'; file = 'r'; plus = $false; longCode = @(); longValue = @(); longFile = @() }
  php = @{ code = 'rRBE'; stdin = ''; next = 'dcfFz'; rest = ''; digits = ''; file = 'fF'; plus = $false; longCode = @(); longValue = @(); longFile = @() }
}

# The option table of an interpreter, or $null for one the guard reads the generic way.
function Get-InterpTable([string]$name) {
  if ($script:ShellNames -contains $name) { return $script:InterpTables.shell }
  if ($name -match '^(?:python[\d.]*|py|pythonw)$') { return $script:InterpTables.python }
  if ($name -in 'node', 'nodejs') { return $script:InterpTables.node }
  if ($name -in 'perl', 'ruby', 'php') { return $script:InterpTables[$name] }
  return $null
}

# One short option group read with a table: @{ code; stdin; next (a value follows as the next word); value; file }.
function Read-ShortGroup([string]$w, $t) {
  $r = @{ code = $false; stdin = $false; next = $false; value = ''; file = $false }
  for ($q = 1; $q -lt $w.Length; $q++) {
    $c = $w[$q]
    if ($t.code.IndexOf($c) -ge 0) { $r.code = $true; return $r }
    if ($t.stdin.IndexOf($c) -ge 0) { $r.stdin = $true; continue }
    if ($t.next.IndexOf($c) -ge 0) { $r.file = $t.file.IndexOf($c) -ge 0; if ($q + 1 -lt $w.Length) { $r.value = $w.Substring($q + 1) } else { $r.next = $true }; return $r }
    if ($t.rest.IndexOf($c) -ge 0) { return $r }
    if ($t.digits.IndexOf($c) -ge 0) { while ($q + 1 -lt $w.Length -and [char]::IsLetterOrDigit($w[$q + 1]) -and ([char]::IsDigit($w[$q + 1]) -or ($c -eq '0' -and $w[$q + 1] -eq 'x'))) { $q++ } }
  }
  return $r
}

# The files an interpreter runs, read with its table: the files its options load, and its script word (none after
# code, stdin or -).
function Get-TableRunFiles($words, [int]$j, $t) {
  $out = [System.Collections.ArrayList]::new(); $stdin = $false
  for (; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    if ($w -eq '--') { if (-not $stdin -and $j + 1 -lt $words.Count) { [void]$out.Add([string]$words[$j + 1]) }; break }
    if ($w -eq '-') { break }
    if ($w.StartsWith('--')) {
      $nm = $w.Split('=')[0]
      if ($t.longCode -ccontains $nm) { break }
      if ($t.longValue -ccontains $nm) {
        $v = if ($w.Contains('=')) { $w.Substring($w.IndexOf('=') + 1) } elseif ($j + 1 -lt $words.Count) { $j++; [string]$words[$j] } else { '' }
        if ($v -and $t.longFile -ccontains $nm) { [void]$out.Add($v) }
      }
      continue
    }
    if ($w.Length -gt 1 -and ($w.StartsWith('-') -or ($t.plus -and $w.StartsWith('+')))) {
      $r = Read-ShortGroup $w $t
      if ($r.code) { break }
      $v = $r.value
      if ($r.next -and $j + 1 -lt $words.Count) { $j++; $v = [string]$words[$j] }
      if ($v -and $r.file) { [void]$out.Add($v) }
      if ($r.stdin) { $stdin = $true }
      continue
    }
    if (-not $stdin) { [void]$out.Add($w) }
    break
  }
  return , @($out)
}

# powershell -File s.ps1 (any start of -File), and pwsh's first plain word, which pwsh runs as a file.
function Get-PsRunFiles($words, [int]$i, [string]$name) {
  for ($j = $i + 1; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    $o = Get-PsOption $w
    if ($o -eq 'file') { return , @(Get-WordsFrom $words ($j + 1) | Select-Object -First 1) }
    if ($o -in 'command', 'encodedcommand') { return , @() }
    if ($o -and $o -ne 'switch') { $j++; continue }
    if ($o) { continue }
    if ($name -eq 'pwsh') { return , @($w) }
    return , @()
  }
  return , @()
}

# Whether one simple command runs a file the command wrote (see the top of this file).
function Test-RunsWritten($rt, $words, [int]$i, [string]$name, [int]$k = -1) {
  if ($rt.read.writes.Count + $rt.writes.Count -eq 0 -and -not ($null -ne $rt.ctx -and $rt.ctx['Written'])) { return $false }
  $written = Get-WrittenPaths $rt $k
  if ($written.Count -eq 0) { return $false }
  # A shell or an interpreter that reads its code on stdin from a file the command wrote (bash < s.sh).
  $in = if ($k -ge 0) { $rt.read.inputs[$k] } else { $null }
  $runs = $script:ShellNames -contains $name -or $script:RunScriptRx.IsMatch($name) -or $name -in 'cmd', 'powershell', 'pwsh', 'source'
  if ($in -and $in.kind -eq 'file' -and $in['path'] -and $runs -and (Test-WrittenLeaf $written ([string]$in.path))) { return $true }
  # A script word the guard cannot resolve ("$f", $(ls s.sh), ./*.sh, find's {}) may be any file written here.
  $dot = $i -gt 0 -and [string]$words[$i - 1] -eq '.'
  foreach ($f in (Get-RunFiles $words $i $name $rt.shell)) {
    if (-not $f) { continue }
    if (($runs -or $dot) -and (Test-UnresolvedScript ([string]$f))) { return $true }
    if (Test-WrittenLeaf $written ([string]$f)) { return $true }
  }
  if ($script:PackageManagers -contains $name) { return (Test-WrittenLeaf $written 'package.json') }
  if ($name -in 'make', 'gmake', 'nmake') { return (Test-MakeWritten $written $words $i) }
  if ($name -eq 'git') { return ((Test-GitConfigWritten $written) -or (Test-HookWritten $rt $written $words $i)) }
  return $false
}

# A file written straight into one git reads its config from (.git/config, config.worktree, ~/.gitconfig, the XDG git
# config, /etc/gitconfig): the git command after it runs with config the guard has not read.
$script:GitConfigWrittenRx = New-Regex '(?:^|/)\.?gitconfig$|(?:^|/)config\.worktree$|(?:^|/)git/config$|(?:^|/)\.git/(?:[^/]+/)*config$'
function Test-GitConfigWritten($written) {
  foreach ($p in $written) { if ($script:GitConfigWrittenRx.IsMatch($p)) { return $true } }
  return $false
}

# make reads a Makefile, or the file -f names.
function Test-MakeWritten($written, $words, [int]$i) {
  foreach ($m in $script:MakefileNames) { if (Test-WrittenLeaf $written $m) { return $true } }
  for ($j = $i + 1; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    if ($w -cin '-f', '--file', '--makefile' -and $j + 1 -lt $words.Count -and (Test-WrittenLeaf $written ([string]$words[$j + 1]))) { return $true }
    if ($w -cmatch '^(?:-f|--file=|--makefile=)(?<v>.+)$' -and (Test-WrittenLeaf $written $Matches['v'])) { return $true }
  }
  return $false
}

# A git command that may run hooks, after a write into a hooks folder (or anywhere, when the command names
# core.hooksPath, which can make any folder the hooks folder).
function Test-HookWritten($rt, $written, $words, [int]$i) {
  $sub = ([string](Get-GitSubcommand $words ($i + 1))).ToLowerInvariant()
  if ($script:GitNoHookSubs -contains $sub) { return $false }
  foreach ($p in $written) { if ($p -eq '*' -or $script:GitHooksDirRx.IsMatch($p)) { return $true } }
  $dirs = Get-HookDirs $rt
  if ($dirs.Count -eq 0) { return $false }
  $base = if ($null -ne $rt.ctx -and -not $rt.st.lost) { Get-WriteBase $rt.st.cds $rt.ctx } else { $null }
  foreach ($d in $dirs) {
    if ($d -eq '*' -or -not $base) { return $true }
    $full = Resolve-PathFrom $base $d
    if (-not $full) { return $true }
    $full = $full.Replace('\', '/').TrimEnd('/').ToLowerInvariant() + '/'
    foreach ($p in $written) {
      $fp = Resolve-PathFrom $base $p
      if ($fp -and $fp.Replace('\', '/').ToLowerInvariant().StartsWith($full)) { return $true }
    }
  }
  return $false
}

# A path in a repo's own hooks folder: .git/hooks, or a linked worktree's shared repo's (.git/worktrees/x/../../hooks
# is .git/hooks too), or a submodule's (.git/modules/x/hooks).
$script:GitHooksDirRx = New-Regex '(?:^|/)\.git/(?:modules/[^/]+/)*hooks/'
# git config core.hooksPath X and git -c core.hooksPath=X in the command: the folder each names.
$script:HooksPathSetRx = New-Regex '\bgit\b[^\n;&|]*?(?:\s-c\s*["'']?core\.hookspath=(?<v>"[^"]*"|''[^'']*''|[^\s;&|]+)|\sconfig\s+(?:--?[\w-]+\s+)*["'']?core\.hookspath["'']?\s+(?<v>"[^"]*"|''[^'']*''|[^\s;&|]+))'

# The hooks folders a git command in this text may use besides .git/hooks: the repo's own core.hooksPath (read from
# the config the push and alias checks read, so no new git process) and each one the command sets. '*' for one the
# guard cannot read.
function Get-HookDirs($rt) {
  $out = [System.Collections.ArrayList]::new()
  if ($rt.cmd.IndexOf('hookspath', [StringComparison]::OrdinalIgnoreCase) -ge 0) {
    foreach ($m in $script:HooksPathSetRx.Matches($rt.cmd)) {
      $v = $m.Groups['v'].Value.Trim('"', "'")
      [void]$out.Add($(if ($v.IndexOfAny([char[]]'$`') -ge 0) { '*' } else { $v }))
    }
  }
  if ($null -ne $rt.ctx -and -not $rt.st.lost) {
    $dir = Get-WriteBase $rt.st.cds $rt.ctx
    $cfg = if ($dir) { Get-PushConfig $dir @() $rt.ctx } else { $null }
    if ($null -ne $cfg) { $hp = Get-ConfigLast $cfg 'core.hookspath'; if ($hp) { [void]$out.Add($hp) } }
  }
  return , $out
}
