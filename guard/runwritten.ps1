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
# '*' stands for a file whose name the guard cannot read.
function Get-WrittenPaths($rt) {
  $out = [System.Collections.ArrayList]::new()
  foreach ($w in @($rt.read.writes) + @($rt.writes)) {
    if ($w['hint'] -or $w['any'] -or $w['meta']) { continue }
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

# Whether a file run by name is one of the written paths (by its last part, or any written path the guard cannot read).
function Test-WrittenLeaf($written, [string]$file) {
  $leaf = Get-RunLeaf $file
  if (-not $leaf) { return $false }
  foreach ($p in $written) { if ($p -eq '*' -or $p.Substring($p.LastIndexOf('/') + 1) -eq $leaf) { return $true } }
  return $false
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
  $written = Get-WrittenPaths $rt
  if ($written.Count -eq 0) { return $false }
  # A shell or an interpreter that reads its code on stdin from a file the command wrote (bash < s.sh).
  $in = if ($k -ge 0) { $rt.read.inputs[$k] } else { $null }
  if ($in -and $in.kind -eq 'file' -and $in['path'] -and ($script:ShellNames -contains $name -or $script:RunScriptRx.IsMatch($name) -or $name -in 'cmd', 'powershell', 'pwsh', 'source') -and (Test-WrittenLeaf $written ([string]$in.path))) { return $true }
  foreach ($f in (Get-RunFiles $words $i $name $rt.shell)) { if ($f -and (Test-WrittenLeaf $written ([string]$f))) { return $true } }
  if ($script:PackageManagers -contains $name) { return (Test-WrittenLeaf $written 'package.json') }
  if ($name -in 'make', 'gmake', 'nmake') { return (Test-MakeWritten $written $words $i) }
  if ($name -eq 'git') { return (Test-HookWritten $rt $written $words $i) }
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
  if ($rt.cmd.IndexOf('hookspath', [StringComparison]::OrdinalIgnoreCase) -ge 0) { return $true }
  foreach ($p in $written) { if ($p -eq '*' -or ('/' + $p + '/').Contains('/hooks/')) { return $true } }
  return $false
}
