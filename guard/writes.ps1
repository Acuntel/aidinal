# Writes by shell commands: the paths a command writes, removes, moves, links or renames (redirections, Set-Content,
# Out-File, Copy-Item, Move-Item, New-Item, rm, mv, cp, tee, sed -i, dd of=, curl -o and -O and the like), so a
# write to a protected path asks as the Write tool's does. Read on the words of each simple command, after the
# folder changes before it.

# How each program writes: remove (every argument, and what a folder holds), all (every argument may be a path it
# changes), move and copy (sources, destination, destination/name), rename (the new name sits in the old one's
# folder), newitem (New-Item's -Path and -Name, and a link's target), sed (only with -i), dd (of=), curl (-o, -O),
# out (an output option), fsutil (hardlink create), git (rm, mv, checkout and restore; see Add-GitWrites).
$script:WritePrograms = @{
  'rm' = 'remove'; 'rmdir' = 'remove'; 'unlink' = 'remove'; 'del' = 'remove'; 'erase' = 'remove'; 'rd' = 'remove'; 'remove-item' = 'remove'
  'ri' = 'remove'; 'robocopy' = 'remove'
  'shred' = 'all'; 'truncate' = 'all'; 'touch' = 'all'; 'mkdir' = 'all'; 'ln' = 'all'; 'tee' = 'all'; 'chmod' = 'all'; 'md' = 'all'
  'set-content' = 'all'; 'sc' = 'all'; 'add-content' = 'all'; 'ac' = 'all'; 'out-file' = 'all'; 'clear-content' = 'all'; 'clc' = 'all'
  'tee-object' = 'all'; 'mklink' = 'all'; 'attrib' = 'all'
  'mv' = 'move'; 'move' = 'move'; 'mi' = 'move'; 'move-item' = 'move'
  'cp' = 'copy'; 'copy' = 'copy'; 'cpi' = 'copy'; 'copy-item' = 'copy'; 'xcopy' = 'copy'; 'install' = 'copy'
  'ren' = 'rename'; 'rename' = 'rename'; 'rename-item' = 'rename'; 'rni' = 'rename'
  'new-item' = 'newitem'; 'ni' = 'newitem'
  'sed' = 'sed'; 'dd' = 'dd'; 'curl' = 'curl'; 'wget' = 'out'; 'invoke-webrequest' = 'out'; 'iwr' = 'out'; 'invoke-restmethod' = 'out'; 'irm' = 'out'
  'fsutil' = 'fsutil'; 'git' = 'git'
}
$script:PsCmdlets = @('cpi', 'copy-item', 'mi', 'move-item', 'rni', 'rename-item', 'ni', 'new-item')
# wget -O, --output-document; Invoke-WebRequest -OutFile; the value after it or inside it.
$script:OutOptionRx = New-Regex '^(?:-[a-z]*o|--output(?:-document)?|-outfile)(?:[=:](?<v>.+))?$'
$script:WILD_MAX = 2000
$script:NamesCache = @{}
$script:OptValueRx = New-Regex '^(?:--?[\w-]+[=:]|of=)(?<v>.+)$'
$script:LinkTypeRx = New-Regex '^(?:HardLink|SymbolicLink|Junction)$'
$script:UrlRx = New-Regex '^[a-z][a-z0-9+.-]*://'
# PowerShell takes an en dash, an em dash or a horizontal bar before a parameter name as well as a hyphen.
$script:PsParamRx = New-Regex '^[-\u2013\u2014\u2015](?<n>[A-Za-z][\w-]*)(?<c>:(?<v>[\s\S]*))?$'
$script:PsCommonValues = @('erroraction', 'warningaction', 'informationaction', 'errorvariable', 'warningvariable', 'informationvariable', 'outvariable',
  'outbuffer', 'pipelinevariable', 'credential')
$script:PsCommonSwitches = @('verbose', 'debug', 'whatif', 'confirm', 'usetransaction')
# Windows programs that take /x switches from any shell (//x from Git Bash, which would turn /x into a drive path).
$script:WinSwitchPrograms = @('xcopy', 'robocopy', 'attrib', 'fsutil', 'mklink')
$script:WinSwitchRx = New-Regex '^/{1,2}[a-z?][\w?-]*(?::[\s\S]*)?$'

# The words after the program that are not options, and the values given inside options (--x=path, -Path:path, of=path).
# An option starts with a hyphen (or PowerShell's en dash, em dash or horizontal bar), or is a Windows program's /x
# switch, or cmd's /x.
function Get-PathWords($args2, [string]$shell, [bool]$win = $false) {
  $out = New-Object System.Collections.ArrayList
  $cmdShell = $shell -eq 'cmd'
  # Inline: this runs for every word of every command that may write.
  foreach ($w in $args2) {
    $s = [string]$w
    if ($s -eq '') { continue }
    $c0 = [int]$s[0]
    if ($c0 -eq 45 -or $s.StartsWith('of=')) { $m = $script:OptValueRx.Match($s); if ($m.Success) { [void]$out.Add($m.Groups['v'].Value); continue } }
    if ($c0 -eq 45 -or ($c0 -ge 0x2013 -and $c0 -le 0x2015)) { continue }
    if ($win) { if ($script:WinSwitchRx.IsMatch($s)) { continue } } elseif ($cmdShell -and $s -match '^/[a-z?]{1,3}(?::.*)?$') { continue }
    [void]$out.Add($s)
  }
  return , @($out)
}

# The values given to -LiteralPath (or -lp, -PSPath): paths PowerShell reads with no wildcard.
function Get-LiteralPaths($args2) {
  $out = New-Object System.Collections.ArrayList
  for ($k = 0; $k -lt $args2.Count; $k++) {
    $m = $script:PsParamRx.Match([string]$args2[$k])
    if (-not $m.Success) { continue }
    $n = $m.Groups['n'].Value.ToLowerInvariant()
    if (-not ('literalpath'.StartsWith($n) -or $n -in 'lp', 'pspath')) { continue }
    if ($m.Groups['c'].Success) { [void]$out.Add($m.Groups['v'].Value) } elseif ($k + 1 -lt $args2.Count) { [void]$out.Add([string]$args2[$k + 1]) }
  }
  return , @($out)
}

# A PowerShell cmdlet's arguments bound as PowerShell binds them: named values (any unambiguous start of a
# parameter's name, -Name value or -Name:value), switches, and the positional words left. ok is false when a word
# names no parameter or more than one.
function Read-PsParams($args2, $values, $switches) {
  $allV = @($values) + $script:PsCommonValues; $allS = @($switches) + $script:PsCommonSwitches; $all = @($allV) + @($allS)
  $named = @{}; $sw = New-Object System.Collections.ArrayList; $pos = New-Object System.Collections.ArrayList; $ok = $true
  for ($k = 0; $k -lt $args2.Count; $k++) {
    $w = [string]$args2[$k]
    $m = $script:PsParamRx.Match($w)
    if (-not $m.Success) { [void]$pos.Add($w); continue }
    $n = $m.Groups['n'].Value.ToLowerInvariant()
    $hits = @($all | Where-Object { $_ -eq $n })
    if ($hits.Count -eq 0) { $hits = @($all | Where-Object { $_.StartsWith($n) }) }
    if ($hits.Count -ne 1) { $ok = $false; continue }
    $p = $hits[0]
    if ($allS -contains $p) { [void]$sw.Add($p); continue }
    # -Name:value; -Name: value takes the next word, as -Name value does.
    if ($m.Groups['c'].Success -and $m.Groups['v'].Value -ne '') { $named[$p] = $m.Groups['v'].Value } elseif ($k + 1 -lt $args2.Count) { $named[$p] = [string]$args2[$k + 1]; $k++ }
  }
  return @{ named = $named; switches = @($sw); pos = @($pos); ok = $ok }
}

# Where cp, mv or install copy to when told by option: -t DIR, -tDIR, --target-directory DIR or =DIR (or any start
# of it). $null when no option names it.
function Get-TargetDir($args2) {
  for ($k = 0; $k -lt $args2.Count; $k++) {
    $w = [string]$args2[$k]
    if ($w.StartsWith('--t')) {
      $name = ($w -split '=', 2)[0]
      if (-not '--target-directory'.StartsWith($name)) { continue }
      if ($w.Contains('=')) { return ($w -split '=', 2)[1] }
      if ($k + 1 -lt $args2.Count) { return [string]$args2[$k + 1] }
      continue
    }
    if ($w.StartsWith('--')) { continue }
    if ($w -cmatch '^-[a-zA-Z]*t$') { if ($k + 1 -lt $args2.Count) { return [string]$args2[$k + 1] }; continue }
    if ($w -cmatch '^-[a-zA-Z]*t(?<v>.+)$') { return $Matches['v'] }
  }
  return $null
}

# A destination joined with a source's own name.
function Join-Leaf([string]$dest, [string]$src) {
  $leaf = ($src.TrimEnd('\', '/') -split '[\\/]')[-1]
  if (-not $leaf -or $leaf -eq '.') { return $null }
  return ($dest.TrimEnd('\', '/') + '/' + $leaf)
}

function Add-Write($out, [string]$path, $reach, [bool]$literal) {
  if ($path) { [void]$out.Add(@{ path = $path; reach = $reach; literal = $literal }) }
}

# Sources and destination of a copy or move, by shell: Copy-Item and Move-Item bind -Path, -Destination and their
# positions; cp, mv and install take -t or the last word; copy, move and xcopy the last word. A move removes its
# sources; a recursive copy or a move reaches into what its destination holds; cp -l and -s link its sources. When
# the guard cannot tell the destination, every path word counts as written.
function Add-CopyWrites($out, [string]$name, $args2, $paths, [string]$shell, [bool]$isMove) {
  $dest = $null; $sources = @(); $ok = $true; $recurse = $false; $link = $false
  # In PowerShell cp, copy, mv and move are Copy-Item and Move-Item; xcopy and install are programs.
  if (($shell -eq 'powershell' -and $name -notin 'xcopy', 'install') -or $script:PsCmdlets -contains $name) {
    $b = Read-PsParams $args2 @('path', 'literalpath', 'lp', 'pspath', 'destination', 'filter', 'include', 'exclude', 'fromsession', 'tosession') @('recurse', 'container', 'force', 'passthru')
    $recurse = $b.switches -contains 'recurse'
    $srcs = @(foreach ($k in 'path', 'literalpath', 'lp', 'pspath') { if ($b.named.ContainsKey($k)) { $b.named[$k] } })
    $pos = @($b.pos)
    if ($b.named.ContainsKey('destination')) { $dest = $b.named['destination']; $srcs += $pos }
    elseif ($srcs.Count -gt 0) { if ($pos.Count -ge 1) { $dest = $pos[0] }; if ($pos.Count -gt 1) { $ok = $false } }
    else { if ($pos.Count -ge 1) { $srcs = @($pos[0]) }; if ($pos.Count -ge 2) { $dest = $pos[1] }; if ($pos.Count -gt 2) { $ok = $false } }
    $ok = $ok -and $b.ok
    $sources = $srcs
  } else {
    $t = Get-TargetDir $args2
    $flags = (@($args2 | Where-Object { ([string]$_) -cmatch '^-[a-zA-Z]+$' }) -join '')
    $long = @($args2 | ForEach-Object { ([string]$_).ToLowerInvariant() -replace '^//', '/' })
    $recurse = ($flags -cmatch '[rRa]') -or ($long -contains '--recursive') -or ($long -contains '--archive') -or ($long -contains '/s') -or ($long -contains '/e')
    $link = ($name -eq 'cp') -and (($flags -cmatch '[ls]') -or ($long -contains '--link') -or ($long -contains '--symbolic-link'))
    if ($t) { $dest = $t; $sources = @($paths | Where-Object { $_ -ne $t }) }
    elseif ($paths.Count -ge 2) { $dest = $paths[-1]; $sources = @($paths[0..($paths.Count - 2)]) }
    else { $sources = @($paths) }
  }
  if (-not $ok) { foreach ($p in $paths) { Add-Write $out $p $(if ($isMove) { 'yes' } else { $false }) $false }; return }
  foreach ($s in $sources) { if ($isMove -or $link) { Add-Write $out $s 'yes' $false } }
  if (-not $dest) { return }
  Add-Write $out $dest $(if ($recurse) { 'yes' } elseif ($isMove) { 'new' } else { $false }) $false
  foreach ($s in $sources) { Add-Write $out (Join-Leaf $dest $s) $(if ($isMove -or $recurse) { 'yes' } else { $false }) $false }
}

# New-Item -Path DIR -Name NAME writes DIR/NAME (for each DIR of an array); a link (-ItemType HardLink, SymbolicLink or Junction) also makes its
# -Target (or -Value) another name for what it points at, and for a folder for all it holds.
function Add-NewItemWrites($out, $args2, $paths) {
  $b = Read-PsParams $args2 @('path', 'name', 'itemtype', 'type', 'value', 'target') @('force')
  if (-not $b.ok) { foreach ($p in $paths) { Add-Write $out $p $false $false }; return }
  # Every path of an array (-Path a, b or a positional a, b) is one New-Item writes.
  $pathList = @(@(if ($b.named.ContainsKey('path')) { $b.named['path'] }) + @($b.pos))
  if ($pathList.Count -eq 0) { $pathList = @('.') }
  foreach ($p in $pathList) {
    if ($b.named.ContainsKey('name')) { Add-Write $out (([string]$p).TrimEnd('\', '/') + '/' + $b.named['name']) $false $false } else { Add-Write $out $p $false $false }
  }
  $type = if ($b.named.ContainsKey('itemtype')) { $b.named['itemtype'] } elseif ($b.named.ContainsKey('type')) { $b.named['type'] } else { '' }
  if ($script:LinkTypeRx.IsMatch([string]$type)) { foreach ($k in 'target', 'value') { if ($b.named.ContainsKey($k)) { Add-Write $out $b.named[$k] 'yes' $false } } }
}

# curl -o FILE (and -sSo, --output) writes FILE; -O, --remote-name, -OJ and --remote-name-all write each URL's last
# part in the folder (or --output-dir). Case matters: -O is not -o.
function Add-CurlWrites($out, $args2) {
  $remote = $false; $dir = ''; $urls = New-Object System.Collections.ArrayList
  for ($k = 0; $k -lt $args2.Count; $k++) {
    $w = [string]$args2[$k]
    if ($w -ceq '--output-dir' -and $k + 1 -lt $args2.Count) { $dir = [string]$args2[$k + 1]; $k++; continue }
    if ($w -cmatch '^--output-dir=(?<v>.+)$') { $dir = $Matches['v']; continue }
    if (($w -ceq '--output' -or $w -cmatch '^-[a-zA-Z]*o$') -and $k + 1 -lt $args2.Count) { Add-Write $out ([string]$args2[$k + 1]) $false $false; $k++; continue }
    if ($w -cmatch '^--output=(?<v>.+)$') { Add-Write $out $Matches['v'] $false $false; continue }
    # -oFILE, and -sSoFILE: the rest of a short-option group after o is the file.
    if ($w -cmatch '^-[a-zA-Z]*o(?<v>.+)$' -and -not $w.StartsWith('--')) { Add-Write $out $Matches['v'] $false $false; continue }
    if ($w -cin '--remote-name', '--remote-name-all' -or $w -cmatch '^-[a-zA-Z]*O[a-zA-Z]*$') { $remote = $true; continue }
    if ($script:UrlRx.IsMatch($w)) { [void]$urls.Add($w) }
  }
  if (-not $remote) { return }
  foreach ($u in $urls) {
    $leaf = (($u -split '[?#]')[0] -split '/')[-1]
    if ($leaf) { Add-Write $out $(if ($dir) { $dir.TrimEnd('\', '/') + '/' + $leaf } else { $leaf }) $false $false }
  }
}

# The files a download writes (see OutOptionRx).
function Get-OutWords($args2, [bool]$wget = $false) {
  $out = New-Object System.Collections.ArrayList
  for ($k = 0; $k -lt $args2.Count; $k++) {
    # wget -OFILE: the value inside the option (wget -PDIR is read by Add-AnyArgWrites as a folder written into).
    if ($wget -and [string]$args2[$k] -cmatch '^-O(?<v>.+)$') { [void]$out.Add($Matches['v']); continue }
    $m = $script:OutOptionRx.Match([string]$args2[$k])
    if (-not $m.Success) { continue }
    if ($m.Groups['v'].Success) { [void]$out.Add($m.Groups['v'].Value) } elseif ($k + 1 -lt $args2.Count) { [void]$out.Add([string]$args2[$k + 1]) }
  }
  return , @($out)
}

# The paths one simple command writes, each as @{ path; reach; literal }: reach is 'yes' when the command also
# changes what the path holds if it is a folder (rm -r, a move, a recursive copy), 'new' when it does only if the
# path is not a folder yet (a move's destination); literal says the path has no wildcard.
function Get-CommandWrites($words, [string]$shell, [int]$i = -2, [string]$name = '') {
  $out = New-Object System.Collections.ArrayList
  if ($i -eq -2) { $i = Find-ProgramIndex $words }
  if ($i -lt 0) { return , @() }
  if (-not $name) { $name = Get-ProgramName ([string]$words[$i]) }
  Add-KnownWrites $out $words $i $name $shell
  # Every program that can write is judged on every argument too (R7, see guard/anywrite.ps1), the known file tools
  # (cp, install, mv) beside their exact reading. sed writes only with -i or a w command.
  $kind = $script:WritePrograms[$name]
  if ($kind -eq 'sed' -and $out.Count -eq 0) { return , @() }
  if (-not (Test-ReaderCall $words $i $name)) { Add-AnyArgWrites $out $words $i $name $shell }
  return , @($out)
}

# sed's w and W commands and the w flag of s write the file they name (to the end of the line): w lib/x,
# 1,5w out.txt, s/a/b/w log.
$script:SedWriteRx = New-Regex '(?:^|[;\n{}!$\d/\s])[wW][ \t]+(?<f>[^\n]+)'

# The scripts a sed command runs: each -e (--expression) value, or else its first word that is no option. A script
# read from a file (-f) is not read.
function Get-SedScripts($args2) {
  $out = New-Object System.Collections.ArrayList; $given = $false; $first = ''
  for ($k = 0; $k -lt $args2.Count; $k++) {
    $w = [string]$args2[$k]
    if ($w -cmatch '^--expression=(?<v>[\s\S]*)$') { [void]$out.Add($Matches['v']); $given = $true; continue }
    if ($w -cmatch '^-[a-zA-Z]*e(?<v>[\s\S]*)$' -and -not $w.StartsWith('--')) {
      if ($Matches['v']) { [void]$out.Add($Matches['v']) } elseif ($k + 1 -lt $args2.Count) { $k++; [void]$out.Add([string]$args2[$k]) }
      $given = $true; continue
    }
    if ($w -ceq '--expression' -and $k + 1 -lt $args2.Count) { $k++; [void]$out.Add([string]$args2[$k]); $given = $true; continue }
    if ($w -cin '-f', '--file', '-l', '--line-length') { $k++; continue }
    if ($w.StartsWith('-') -or $first) { continue }
    $first = $w
  }
  if (-not $given -and $first) { [void]$out.Add($first) }
  return , @($out)
}

# What sed writes: the files it edits with -i, and the files its w commands name.
function Add-SedWrites($out, $args2, $paths) {
  if (@(foreach ($a in $args2) { if ([string]$a -cmatch '^(?:-[a-zA-Z]*i|--in-place)') { $a } }).Count -gt 0) { foreach ($p in $paths) { Add-Write $out $p $false $false } }
  foreach ($s in (Get-SedScripts $args2)) { foreach ($m in $script:SedWriteRx.Matches($s)) { Add-Write $out $m.Groups['f'].Value.Trim() $false $false } }
}

# The paths a program the guard knows writes, read as that program reads its words.
function Add-KnownWrites($out, $words, [int]$i, [string]$name, [string]$shell) {
  $kind = $script:WritePrograms[$name]
  if (-not $kind) { return }
  if ($kind -eq 'git') { Add-GitWrites $out $words ($i + 1); return }
  $args2 = Get-WordsFrom $words ($i + 1)
  $paths = Get-PathWords $args2 $shell ($script:WinSwitchPrograms -contains $name)
  $lits = if ($shell -eq 'powershell') { Get-LiteralPaths $args2 } else { @() }
  switch ($kind) {
    'remove' { foreach ($p in $paths) { Add-Write $out $p 'yes' ($lits -contains $p) } }
    # A link (ln, mklink) to a folder is another name for all it holds.
    'all' { $reach = if ($name -in 'ln', 'mklink') { 'yes' } else { $false }; foreach ($p in $paths) { Add-Write $out $p $reach ($lits -contains $p) } }
    'move' { Add-CopyWrites $out $name $args2 $paths $shell $true }
    'copy' { Add-CopyWrites $out $name $args2 $paths $shell $false }
    'rename' {
      foreach ($p in $paths) { Add-Write $out $p $(if ($p -eq $paths[0]) { 'yes' } else { $false }) $false }
      if ($paths.Count -ge 2) { $dir = [IO.Path]::GetDirectoryName($paths[0].Replace('/', '\')); foreach ($p in $paths[1..($paths.Count - 1)]) { if ($dir) { Add-Write $out (Join-Path $dir $p) $false $false } } }
    }
    'newitem' { Add-NewItemWrites $out $args2 $paths }
    'sed' { Add-SedWrites $out $args2 $paths }
    'dd' { foreach ($a in $args2) { if (([string]$a).StartsWith('of=')) { Add-Write $out ([string]$a).Substring(3) $false $false } } }
    'curl' { Add-CurlWrites $out $args2 }
    'out' { foreach ($p in (Get-OutWords $args2 ($name -eq 'wget'))) { Add-Write $out $p $false $false } }
    'fsutil' { if ($paths.Count -ge 4 -and $paths[0] -eq 'hardlink' -and $paths[1] -eq 'create') { Add-Write $out $paths[2] $false $false; Add-Write $out $paths[3] $false $false } }
  }
}

# git rm, mv, checkout and restore change the files they name (and all a folder holds), from the folder each git -C
# reaches; a pathspec with magic (:/x from the top, :(glob)x) or read from a file could be any. git checkout NAME
# switches branch: before --, a word the guard cannot read is taken for a branch. A branch switch, a reset or a pull
# changes files the guard cannot list, and is not read here.
$script:GitPathCommands = @('rm', 'mv', 'checkout', 'restore')
$script:RootedRx = New-Regex '^(?:[\\/]|[A-Za-z]:|~)'
function Add-GitWrites($out, $words, [int]$from) {
  $dir = ''; $k = $from
  for (; $k -lt $words.Count; $k++) {
    $w = [string]$words[$k]
    if ($w -cin '-C', '-c' -and $k + 1 -lt $words.Count) {
      $k++
      if ($w -ceq '-C') { $d = [string]$words[$k]; $dir = $(if ($dir -and -not $script:RootedRx.IsMatch($d)) { $dir.TrimEnd('\', '/') + '/' + $d } else { $d }) }
      continue
    }
    if (-not $w.StartsWith('-')) { break }
  }
  if ($k -ge $words.Count -or $script:GitPathCommands -cnotcontains [string]$words[$k]) { return }
  $sub = [string]$words[$k]; $rest = Get-WordsFrom $words ($k + 1)
  $dd = [Array]::IndexOf([object[]]$rest, '--'); $end = if ($dd -ge 0) { $dd } else { $rest.Count }
  $paths = New-Object System.Collections.ArrayList
  foreach ($p in (Get-PathWords (Get-WordsBefore $rest $end) 'bash')) {
    if ($sub -eq 'checkout' -and $p.Contains($script:ANY)) { continue }
    [void]$paths.Add((Join-GitPath $p $dir))
  }
  for ($j = $end + 1; $j -lt $rest.Count; $j++) { [void]$paths.Add((Join-GitPath ([string]$rest[$j]) $dir)) }
  foreach ($w in $rest) { if (([string]$w).StartsWith('--pathspec-from-file')) { [void]$paths.Add($script:ANY) } }
  if ($sub -eq 'mv') { Add-CopyWrites $out 'mv' $rest @($paths) 'bash' $true; return }
  foreach ($p in $paths) { Add-Write $out $p 'yes' $false }
}

# A path git is given, from the folder git -C reached; pathspec magic (:/x, :(glob)x, :!x) as ANY.
function Join-GitPath([string]$p, [string]$dir) {
  if ($p.StartsWith(':')) { return $script:ANY }
  if ($dir -and -not $script:RootedRx.IsMatch($p)) { return ($dir.TrimEnd('\', '/') + '/' + $p) }
  return $p
}

$script:CdPrograms = @('cd', 'chdir', 'sl', 'set-location')
$script:PushPrograms = @('pushd', 'push-location')
$script:PopPrograms = @('popd', 'pop-location')
$script:FolderPrograms = @{}
@($script:CdPrograms) + @($script:PushPrograms) + @($script:PopPrograms) | ForEach-Object { $script:FolderPrograms[$_] = $true }

# A folder change made by one simple command: @{ kind; dir }, kind being cd, push (pushd), pop (popd), back (cd -)
# or lost (the guard cannot tell where it goes); $null when the command changes no folder.
function Get-FolderChange($words, [string]$shell) {
  $i = Find-ProgramIndex $words
  if ($i -lt 0) { return $null }
  $name = Get-ProgramName ([string]$words[$i])
  $isPop = $script:PopPrograms -contains $name; $isPush = $script:PushPrograms -contains $name
  if (-not $isPop -and -not $isPush -and $script:CdPrograms -notcontains $name) { return $null }
  $args2 = Get-WordsFrom $words ($i + 1)
  # pushd and popd +N, -N and -n turn or edit the stack, and -StackName (-s, -St:x) picks another stack: not followed.
  foreach ($a in $args2) { if ([string]$a -match '^(?:[+-]\d+|-n|[-\u2013\u2014\u2015]s(?:t\w*)?(?::[\s\S]*)?)$') { return @{ kind = 'lost' } } }
  if ($isPop) { return @{ kind = 'pop' } }
  if ($args2.Count -eq 1 -and [string]$args2[0] -eq '-') { if ($isPush) { return @{ kind = 'lost' } }; return @{ kind = 'back' } }
  $pw = Get-PathWords $args2 $shell
  $dirs = @($pw | Where-Object { $_ -ne '/d' -and $_ -ne '/D' })
  if ($dirs.Count -eq 0) {
    if ($isPush) { return @{ kind = 'lost' } }
    if ($shell -eq 'bash') { return @{ kind = 'cd'; dir = '~' } }
    return $null
  }
  if ($dirs.Count -ne 1) { return @{ kind = 'lost' } }
  return @{ kind = $(if ($isPush) { 'push' } else { 'cd' }); dir = $dirs[0] }
}

# The folder a relative write lands in: the working folder with each folder change before it applied, or $null.
function Get-WriteBase($cds, $ctx) {
  $base = $ctx.Cwd
  foreach ($d in $cds) { $base = Resolve-PathFrom $base $d; if (-not $base) { return $null } }
  return $base
}

# Whether a folder is a folder the protected lists are read from, is inside one, or holds one.
function Test-NearProtected([string]$dir, $rules, $ctx) {
  $d = $dir.TrimEnd('\')
  foreach ($s in (Get-ProtectedSets $rules $ctx $false)) {
    $b = $s.base.TrimEnd('\')
    if ($b.Equals($d, [StringComparison]::OrdinalIgnoreCase) -or $b.StartsWith($d + '\', [StringComparison]::OrdinalIgnoreCase) -or $d.StartsWith($b + '\', [StringComparison]::OrdinalIgnoreCase)) { return $true }
  }
  return $false
}

# The full paths a write names. A wildcard in the last part (rm *.log, rm guar[d].ps1) names the entries it matches
# in that folder, as the shell expands it. A wildcard in a folder part (rm -rf packages/*/dist) names nothing near a
# protected folder only when the folder before it is not near one. Returns @{ fulls; unsure }: unsure when the guard
# cannot tell (a wildcard folder near a protected one, a folder it cannot list, more than WILD_MAX entries, a path
# it cannot read).
function Expand-WritePath([string]$base, [string]$p, [bool]$literal, $rules, $ctx) {
  $q = $p.Replace($script:NUM, '*')
  if ($literal -or $q.IndexOfAny([char[]]'*?[') -lt 0) {
    $f = Resolve-PathFrom $base $q
    return @{ fulls = @($f | Where-Object { $_ }); unsure = (-not $f) }
  }
  # A bracket group ([ab], [a-c], bash's [!x] and [^x], [[:alpha:]]) matches one character: read as ?, so no
  # negation or class the shell reads its own way is missed.
  if ($q.IndexOf('[') -ge 0) { $q = $script:BracketRx.Replace($q, '?') }
  $parts = @($q -split '[\\/]')
  $first = 0
  while ($first -lt $parts.Count -and $parts[$first].IndexOfAny([char[]]'*?[') -lt 0) { $first++ }
  $pre = if ($first -gt 0) { (($parts[0..($first - 1)]) -join '/') + '/' } else { '.' }
  $dir = Resolve-PathFrom $base $pre
  if (-not $dir) { return @{ fulls = @(); unsure = $true } }
  if ($first -lt $parts.Count - 1) {
    $unsure = (Test-NearProtected $dir $rules $ctx) -or (Test-TailProtected $q $rules)
    return @{ fulls = @(); unsure = $unsure }
  }
  if (-not [IO.Directory]::Exists($dir)) { return @{ fulls = @(); unsure = $false } }
  $leaf = $parts[-1]
  $list = New-Object System.Collections.ArrayList
  try {
    $entries = if ($leaf.Contains('[')) { $pat = New-Object Management.Automation.WildcardPattern($leaf, 'IgnoreCase'); [IO.Directory]::EnumerateFileSystemEntries($dir) | Where-Object { $pat.IsMatch([IO.Path]::GetFileName($_)) } } else { [IO.Directory]::EnumerateFileSystemEntries($dir, $leaf) }
    foreach ($e in $entries) {
      if ($list.Count -ge $script:WILD_MAX) { return @{ fulls = @(); unsure = $true } }
      [void]$list.Add(([string]$e).TrimEnd('\'))
    }
  } catch { return @{ fulls = @(); unsure = $true } }
  return @{ fulls = @($list); unsure = $false }
}

# Whether removing, moving or recursively copying onto a folder changes a protected item: the folder is, or holds,
# one the protected lists are read from, or a protected glob reaches into it (lib for lib/hook-*.js, guard for
# guard/*, orbs/x for orbs/*/checks.json), or it is the first folder of an anywhere entry (.claude).
function Test-ReachesProtected([string]$full, $rules, $ctx) {
  $f = $full.TrimEnd('\')
  foreach ($s in (Get-ProtectedSets $rules $ctx $false)) {
    $b = $s.base.TrimEnd('\')
    if ($b.Equals($f, [StringComparison]::OrdinalIgnoreCase) -or $b.StartsWith($f + '\', [StringComparison]::OrdinalIgnoreCase)) { return $true }
    $rel = Get-RelativePath $s.base $f
    if (-not $rel) { continue }
    $rp = $rel.Split('/')
    foreach ($g in $s.globs) {
      $gp = $g.Split('/')
      if ($gp.Count -le $rp.Count) { continue }
      $hit = $true
      for ($k = 0; $k -lt $rp.Count; $k++) { if (-not ($rp[$k] -like $gp[$k])) { $hit = $false; break } }
      if ($hit) { return $true }
    }
  }
  $leaf = [IO.Path]::GetFileName($f)
  foreach ($e in $rules.Protected.anywhere) { if ($e.Contains('/') -and $leaf -like $e.Split('/')[0]) { return $true } }
  return $false
}

# Whether a write reaches into what its path holds (see Get-CommandWrites).
function Test-WriteReach($w, [string]$full) {
  if ($w['reach'] -eq 'yes') { return $true }
  if ($w['reach'] -eq 'new') { return (-not [IO.Directory]::Exists($full)) }
  return $false
}

$script:NullDeviceRx = New-Regex '^(?:/dev/(?:null|stdout|stderr|stdin|tty|fd/\d+)|nul:?|con:?|\$null|\\\\\.\\nul)$'
$script:BracketRx = New-Regex '\[[!^]?\]?(?:\[:[a-z]+:\]|[^\]\\/])*\]'

# The verdict for one write, or $null when it passes.
function Test-OneWrite($w, [string]$p, $rules, $ctx) {
  $ask = New-Verdict 'ask' 'protected' $rules.Protected.say
  if ($p.Contains($script:ANY)) { return $ask }
  $p = Get-CollapsedPath $p
  if ($p.Contains($script:ANY)) { return $ask }
  if ($script:NullDeviceRx.IsMatch($p)) { return $null }
  if ($p -match '^(?:Microsoft\.PowerShell\.Core\\)?FileSystem::(?<r>[\s\S]+)$') { $p = $Matches['r'] }
  elseif ($p -match '^[\w.\\-]+::') { return $ask }
  if ($w['drives'] -and $p -match '^[A-Za-z][\w-]*:') { return $ask }
  $rooted = $p -match '^(?:[\\/]|[A-Za-z]:|~)'
  # In a folder the guard did not follow, a relative write asks when its name could be a protected one.
  if ($w.lost -and -not $rooted) { if (Test-UnplacedProtected $w $p $rules $ctx) { return $ask }; return $null }
  # After a command that ran elsewhere (env -C dir cmd), a relative write asks when its name could be protected.
  if ($w['after'] -and -not $rooted -and (Test-TailProtected $p $rules)) { return $ask }
  if ($w['any'] -and -not (Test-AnyArgNear $w $p $rules $ctx)) { return $null }
  $base = if ($rooted) { $ctx.Cwd } else { Get-WriteBase $w.cds $ctx }
  if (-not $base) { return $ask }
  $found = Expand-WritePath $base $p ([bool]$w['literal']) $rules $ctx
  # An argument that is no path the guard can read (see Add-AnyArgWrites) asks only when its name could be protected.
  if ($found.unsure) { if ($w['any'] -and -not (Test-UnplacedProtected $w $p $rules $ctx)) { return $null }; return $ask }
  foreach ($full in $found.fulls) {
    $say = Get-ProtectedSay $full $rules $ctx
    if (-not $say -and (Test-WriteReach $w $full) -and (Test-ReachesProtected $full $rules $ctx)) { $say = $rules.Protected.say }
    if ($say) { return (New-Verdict 'ask' 'protected' $say) }
  }
  return $null
}

# The verdict for the writes of one command read (see Get-RuleText): ask when any lands on a protected path, reaches
# into a folder that holds one, holds what the guard cannot read, or follows a folder change the guard cannot follow.
function Test-ShellWrites($writes, $rules, $ctx) {
  foreach ($w in $writes) {
    # A hint (text run inside the command writes) is judged where that text is read, not here.
    if ($w['hint']) { continue }
    $p = (ConvertFrom-RuleText ([string]$w.path)).Trim()
    if (-not $p) { continue }
    $v = Test-OneWrite $w $p $rules $ctx
    if ($v) { return $v }
  }
  return (New-Verdict 'allow' '' '')
}

# Whether a relative write in a folder the guard did not follow could land on a protected item: its last parts match
# the last parts of a protected pattern (guard/words.ps1, lib/hook-run.js, checks.json), or its name is the name of a
# protected item or of a folder that holds one (words.ps1, hook-run.js, lib, guard, check-starts). A wildcard name
# counts when it matches one of those names; . and .. count for a write that reaches into a folder.
function Test-UnplacedProtected($w, [string]$p, $rules, $ctx) {
  if (Test-TailProtected $p $rules) { return $true }
  $parts = $p.Replace('\', '/').Split([char[]]'/', [StringSplitOptions]::RemoveEmptyEntries)
  if ($parts.Count -eq 0) { return $false }
  $leaf = $parts[$parts.Count - 1].ToLowerInvariant()
  if ($leaf -in '.', '..') { return ($w['reach'] -eq 'yes') }
  $known = Get-ProtectedNames $rules $ctx
  # A pattern PowerShell cannot read (byte[]) matches nothing, as the shell's own wildcard reading fails on it.
  if ($leaf.IndexOfAny([char[]]'*?[') -ge 0) { try { foreach ($n in $known.names.Keys) { if ($n -like $leaf) { return $true } } } catch { return $false }; return $false }
  if ($known.names.ContainsKey($leaf)) { return $true }
  foreach ($pat in $known.patterns) { if ($leaf -like $pat) { return $true } }
  return $false
}

# The names of protected items and of the folders that hold them, read once per decision: each pattern's folder
# parts, its last part when it has no wildcard, and the entries a wildcard last part matches on disk now. patterns
# keeps each wildcard last part but * (hook-*.js), which a new file's name may match.
function Get-ProtectedNames($rules, $ctx) {
  if ($ctx.Real.ContainsKey('|names')) { return $ctx.Real['|names'] }
  $names = @{}; $patterns = New-Object System.Collections.ArrayList
  $sets = New-Object System.Collections.ArrayList
  $sets.AddRange((Get-ProtectedSets $rules $ctx $false)); [void]$sets.Add(@{ base = ''; globs = $rules.Protected.anywhere })
  foreach ($s in $sets) {
    $one = Get-SetNames $s
    foreach ($n in $one.names.Keys) { $names[$n] = $true }
    foreach ($p in $one.patterns) { if (-not $patterns.Contains($p)) { [void]$patterns.Add($p) } }
  }
  $ctx.Real['|names'] = @{ names = $names; patterns = @($patterns) }
  return $ctx.Real['|names']
}

# The names one protected folder's patterns give (see Get-ProtectedNames). One run of the guard reads the same
# folders for each decision (-Check runs many): each folder is read once per run.
function Get-SetNames($s) {
  $key = [string]$s.base + [char]0 + (@($s.globs) -join '|')
  if ($script:NamesCache.ContainsKey($key)) { return $script:NamesCache[$key] }
  $names = @{}; $patterns = New-Object System.Collections.ArrayList
  foreach ($g in $s.globs) {
    $gp = $g.ToLowerInvariant().Split('/')
    for ($k = 0; $k -lt $gp.Count - 1; $k++) { if ($gp[$k].IndexOfAny([char[]]'*?[') -lt 0) { $names[$gp[$k]] = $true } }
    $last = $gp[$gp.Count - 1]
    if ($last.IndexOfAny([char[]]'*?[') -lt 0) { $names[$last] = $true; continue }
    if ($last -ne '*') { [void]$patterns.Add($last) }
    Add-ProtectedEntries $names $s.base ($gp[0..($gp.Count - 2)] -join '/') $last ($gp.Count -gt 1)
  }
  if ($script:NamesCache.Count -ge $script:SETS_CACHE_MAX) { $script:NamesCache.Clear() }
  $script:NamesCache[$key] = @{ names = $names; patterns = @($patterns) }
  return $script:NamesCache[$key]
}

# The names of the entries a wildcard matches in one protected folder, when that folder's path has no wildcard.
function Add-ProtectedEntries($names, [string]$base, [string]$dir, [string]$leaf, [bool]$hasDir) {
  if (-not $base -or ($hasDir -and $dir.IndexOfAny([char[]]'*?[') -ge 0)) { return }
  $full = if ($hasDir) { Join-Path $base $dir } else { $base }
  if (-not [IO.Directory]::Exists($full)) { return }
  $n = 0
  try {
    foreach ($e in [IO.Directory]::EnumerateFileSystemEntries($full)) {
      $name = [IO.Path]::GetFileName($e).ToLowerInvariant()
      if ($name -like $leaf) { $names[$name] = $true }
      if (++$n -ge $script:WILD_MAX) { return }
    }
  } catch { $null = $_ }
}
