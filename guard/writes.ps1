# Writes by shell commands: the paths a command writes, removes, moves or renames (redirections, Set-Content,
# Out-File, Copy-Item, rm, mv, tee, sed -i, dd of= and the like), so a write to a protected path asks as the Write
# tool's does. Read on the words of each simple command, after the folder changes before it.

# How each program writes: all (every argument may be a path it changes), dest (only where it copies to), rename
# (the new name sits in the old one's folder), sed (only with -i), dd (of=), out (an output option).
$script:WritePrograms = @{
  'rm' = 'all'; 'rmdir' = 'all'; 'unlink' = 'all'; 'shred' = 'all'; 'truncate' = 'all'; 'touch' = 'all'; 'mkdir' = 'all'; 'ln' = 'all'
  'tee' = 'all'; 'chmod' = 'all'; 'mv' = 'all'; 'del' = 'all'; 'erase' = 'all'; 'rd' = 'all'; 'md' = 'all'; 'move' = 'all'; 'mi' = 'all'
  'move-item' = 'all'; 'remove-item' = 'all'; 'ri' = 'all'; 'new-item' = 'all'; 'ni' = 'all'; 'set-content' = 'all'; 'sc' = 'all'
  'add-content' = 'all'; 'ac' = 'all'; 'out-file' = 'all'; 'clear-content' = 'all'; 'clc' = 'all'; 'tee-object' = 'all'; 'mklink' = 'all'
  'attrib' = 'all'; 'robocopy' = 'all'
  'cp' = 'dest'; 'copy' = 'dest'; 'cpi' = 'dest'; 'copy-item' = 'dest'; 'xcopy' = 'dest'; 'install' = 'dest'
  'ren' = 'rename'; 'rename' = 'rename'; 'rename-item' = 'rename'; 'rni' = 'rename'
  'sed' = 'sed'; 'dd' = 'dd'; 'curl' = 'out'; 'wget' = 'out'; 'invoke-webrequest' = 'out'; 'iwr' = 'out'; 'invoke-restmethod' = 'out'; 'irm' = 'out'
}
# Programs that remove or move what they name: naming a folder that holds a protected file changes that file too.
$script:RemovePrograms = @('rm', 'rmdir', 'unlink', 'mv', 'del', 'erase', 'rd', 'move', 'mi', 'move-item', 'remove-item', 'ri', 'ren', 'rename',
  'rename-item', 'rni', 'robocopy')
$script:CdPrograms = @('cd', 'chdir', 'pushd', 'sl', 'set-location', 'push-location')
$script:CdLostPrograms = @('popd', 'pop-location')
$script:DestOptions = @('-destination', '-t', '--target-directory')
# curl -o, -sSo, --output; wget -O, --output-document; Invoke-WebRequest -OutFile; the value after it or inside it.
$script:OutOptionRx = New-Regex '^(?:-[a-z]*o|--output(?:-document)?|-outfile)(?:[=:](?<v>.+))?$'
$script:WILD_MAX = 2000
$script:OptValueRx = New-Regex '^(?:--?[\w-]+[=:]|of=)(?<v>.+)$'

# Whether a word is an option rather than a path.
function Test-OptionWord([string]$w, [string]$shell) {
  if ($w.StartsWith('-') -or $w -match '^[\u2013\u2014\u2015]') { return $true }
  return ($shell -eq 'cmd' -and $w -match '^/[a-z?]{1,3}(?::.*)?$')
}

# The words after the program that are not options, and the values given inside options (--x=path, -Path:path, of=path).
function Get-PathWords($args2, [string]$shell) {
  $out = New-Object System.Collections.ArrayList
  foreach ($w in $args2) {
    $s = [string]$w
    if ($s -eq '') { continue }
    $m = $script:OptValueRx.Match($s)
    if ($m.Success) { [void]$out.Add($m.Groups['v'].Value); continue }
    if (-not (Test-OptionWord $s $shell)) { [void]$out.Add($s) }
  }
  return , @($out)
}

# The value after one of the named options, or ''.
function Get-OptionValue($args2, $names) {
  for ($k = 0; $k -lt $args2.Count - 1; $k++) { if ($names -contains ([string]$args2[$k]).ToLowerInvariant()) { return [string]$args2[$k + 1] } }
  return ''
}

# The files a download writes (see OutOptionRx).
function Get-OutWords($args2) {
  $out = New-Object System.Collections.ArrayList
  for ($k = 0; $k -lt $args2.Count; $k++) {
    $m = $script:OutOptionRx.Match([string]$args2[$k])
    if (-not $m.Success) { continue }
    if ($m.Groups['v'].Success) { [void]$out.Add($m.Groups['v'].Value) } elseif ($k + 1 -lt $args2.Count) { [void]$out.Add([string]$args2[$k + 1]) }
  }
  return , @($out)
}

# Where a copy lands: the destination, and the destination joined with each source's own name.
function Get-DestWords($args2, $paths) {
  $dest = Get-OptionValue $args2 $script:DestOptions
  $sources = @($paths)
  if (-not $dest -and $paths.Count -ge 2) { $dest = $paths[-1]; $sources = @($paths[0..($paths.Count - 2)]) }
  if (-not $dest) { return , @() }
  $out = @($dest)
  foreach ($s in $sources) { if ($s -ne $dest) { $out += ($dest.TrimEnd('\', '/') + '/' + ($s -split '[\\/]')[-1]) } }
  return , $out
}

# The paths one simple command writes. Returns @{ paths; removes }: removes says naming a folder changes what it holds.
function Get-CommandWrites($words, [string]$shell) {
  $i = Find-ProgramIndex $words
  if ($i -lt 0) { return @{ paths = @(); removes = $false } }
  $name = Get-ProgramName ([string]$words[$i])
  $kind = $script:WritePrograms[$name]
  if (-not $kind) { return @{ paths = @(); removes = $false } }
  $args2 = Get-WordsFrom $words ($i + 1)
  $paths = Get-PathWords $args2 $shell
  $out = switch ($kind) {
    'dest' { Get-DestWords $args2 $paths }
    'rename' { $all = @($paths); if ($paths.Count -ge 2) { $dir = [IO.Path]::GetDirectoryName($paths[0].Replace('/', '\')); foreach ($p in $paths[1..($paths.Count - 1)]) { $all += $(if ($dir) { Join-Path $dir $p } else { $p }) } }; , $all }
    'sed' { if (@($args2 | Where-Object { [string]$_ -cmatch '^(?:-[a-zA-Z]*i|--in-place)' }).Count -gt 0) { , $paths } else { , @() } }
    'dd' { , @($args2 | Where-Object { ([string]$_).StartsWith('of=') } | ForEach-Object { ([string]$_).Substring(3) }) }
    'out' { Get-OutWords $args2 }
    default { , $paths }
  }
  return @{ paths = @($out); removes = ($script:RemovePrograms -contains $name) }
}

# A folder change made by one simple command: @{ dir } for cd and its kin with one folder, @{ lost } when the guard
# cannot tell where it goes (popd, cd -, cd with no folder), or $null when the command changes no folder.
function Get-FolderChange($words, [string]$shell) {
  $i = Find-ProgramIndex $words
  if ($i -lt 0) { return $null }
  $name = Get-ProgramName ([string]$words[$i])
  if ($script:CdLostPrograms -contains $name) { return @{ lost = $true } }
  if ($script:CdPrograms -notcontains $name) { return $null }
  $dirs = @(Get-PathWords (Get-WordsFrom $words ($i + 1)) $shell | Where-Object { $_ -ne '/d' -and $_ -ne '/D' })
  if ($dirs.Count -ne 1 -or $dirs[0] -eq '-') { return @{ lost = $true } }
  return @{ dir = $dirs[0] }
}

# The folder a relative write lands in: the working folder with each folder change before it applied, or $null.
function Get-WriteBase($cds, $ctx) {
  $base = $ctx.Cwd
  foreach ($d in $cds) { $base = Resolve-PathFrom $base $d; if (-not $base) { return $null } }
  return $base
}

# The full paths a write names. A wildcard in the last part (rm *.log) names the entries it matches in that folder,
# as the shell expands it. Returns @{ fulls; unsure }: unsure when the guard cannot tell (a wildcard in a folder
# part, a folder it cannot list, more than WILD_MAX entries, a path it cannot read).
function Expand-WritePath([string]$base, [string]$p) {
  if ($p.IndexOfAny([char[]]'*?') -lt 0) {
    $f = Resolve-PathFrom $base $p
    return @{ fulls = @($f | Where-Object { $_ }); unsure = (-not $f) }
  }
  $cut = [Math]::Max($p.LastIndexOf('/'), $p.LastIndexOf('\'))
  $leaf = $p.Substring($cut + 1)
  $dirPart = if ($cut -ge 0) { $p.Substring(0, $cut + 1) } else { '.' }
  if ($dirPart.IndexOfAny([char[]]'*?') -ge 0) { return @{ fulls = @(); unsure = $true } }
  $dir = Resolve-PathFrom $base $dirPart
  if (-not $dir) { return @{ fulls = @(); unsure = $true } }
  if (-not [IO.Directory]::Exists($dir)) { return @{ fulls = @(); unsure = $false } }
  $list = New-Object System.Collections.ArrayList
  try {
    foreach ($e in [IO.Directory]::EnumerateFileSystemEntries($dir, $leaf)) {
      if ($list.Count -ge $script:WILD_MAX) { return @{ fulls = @(); unsure = $true } }
      [void]$list.Add($e.TrimEnd('\'))
    }
  } catch { return @{ fulls = @(); unsure = $true } }
  return @{ fulls = @($list); unsure = $false }
}

# Whether a folder holds one of the folders the protected lists are read from (so removing it removes them).
function Test-HoldsProtected([string]$full, $rules, $ctx) {
  foreach ($s in (Get-ProtectedSets $rules $ctx $false)) {
    if ($s.base.Equals($full, [StringComparison]::OrdinalIgnoreCase) -or $s.base.StartsWith($full.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { return $true }
  }
  return $false
}

# The verdict for the writes of one command read (see Get-RuleText): ask when any lands on a protected path, or
# when it follows a folder change the guard cannot follow and its name could be a protected item's.
function Test-ShellWrites($writes, $rules, $ctx) {
  foreach ($w in $writes) {
    $p = (ConvertFrom-RuleText $w.path).Trim()
    if (-not $p -or $p -match '^(?:/dev/|nul$|NUL$|\$null$|con$)') { continue }
    $rooted = $p -match '^(?:[\\/]|[A-Za-z]:|~)'
    $base = if ($rooted) { $ctx.Cwd } else { Get-WriteBase $w.cds $ctx }
    $found = if ($base) { Expand-WritePath $base $p } else { @{ fulls = @(); unsure = $true } }
    if ($found.unsure) { return (New-Verdict 'ask' 'protected' $rules.Protected.say) }
    foreach ($full in $found.fulls) {
      $say = Get-ProtectedSay $full $rules $ctx
      if (-not $say -and $w.removes -and (Test-HoldsProtected $full $rules $ctx)) { $say = $rules.Protected.say }
      if ($say) { return (New-Verdict 'ask' 'protected' $say) }
    }
    if ($w.lost -and -not $rooted -and (Test-TailProtected $p $rules)) { return (New-Verdict 'ask' 'protected' $rules.Protected.say) }
  }
  return (New-Verdict 'allow' '' '')
}
