# Every argument of a writing program (R7), and what may run before a folder ship under the checks gate (R9).
# A program that may write is judged on every argument, option value and array element: when any names a protected
# path or a folder that holds protected items, it asks protected, wherever the program would write. Readers, and
# commands that write no file, may name protected paths quietly.

# Readers, and commands that write no file. PowerShell commands whose verb only reads count too (see ReaderVerbRx).
$script:ReaderPrograms = @{}
foreach ($n in @('cat', 'type', 'get-content', 'gc', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'fgrep', 'rg', 'findstr',
    'select-string', 'sls', 'wc', 'diff', 'cmp', 'file', 'stat', 'ls', 'dir', 'get-childitem', 'gci', 'test-path', 'get-item', 'gi',
    'get-filehash', 'sha256sum', 'sha1sum', 'sha512sum', 'md5sum', 'cksum', 'b2sum', 'code', 'notepad', 'echo', 'printf', 'true',
    'false', 'test', '[', '[[', 'pwd', 'which', 'where', 'basename', 'dirname', 'realpath', 'readlink', 'sleep', 'date', 'whoami',
    'hostname', 'uname', 'logger', 'printenv', 'export', 'unset', 'set', 'declare', 'local', 'read', 'shift', 'exit', 'return', 'jq',
    'write-host', 'write-output', 'write-verbose', 'write-debug', 'write-warning', 'write-information', 'write-error',
    'out-null', 'out-string', 'out-host', 'out-default', 'start-sleep', 'echo.', 'cls', 'clear', 'tree', 'du', 'df',
    # A loop's word list (for f in guard/*.ps1) and a case's word are a shell's own words, not a program's arguments:
    # what the loop's body does with each is judged in the body (echo x > "$f").
    'for', 'select', 'case')) { $script:ReaderPrograms[$n] = $true }
$script:ReaderVerbRx = New-Regex '^(?:get|test|select|measure|format|convertfrom|convertto|compare|find|search|show|resolve|join|split|where|foreach|sort|group)-[a-z]+$'
$script:GitReaders = @('status', 'diff', 'log', 'show', 'blame', 'ls-files', 'grep', 'add', 'commit')
# The guard's own test modes: powershell -File <root>/guard.ps1 -Check, -Words or -Sample.
$script:GuardTestRx = New-Regex '^-(?:Check|Words|Sample)$'
# A word that names no path: a URL, git's src:dst, a name=value, an option, or a word with :: or a leading :
# (perl's LWP::Simple, parallel's :::).
$script:NotPathRx = New-Regex '^[a-z][a-z0-9+.-]*://|^[^\\/:]+:[^\\/]|^[\w.-]+=|^-|::|^:'
# Builds that may run before a folder ship under the checks gate.
$script:BuildRx = New-Regex '^(?:(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?\s+run\s+build|(?:npx\s+|pnpx\s+|bunx\s+)?(?:tsc\b.*|vite\s+build|next\s+build))\s*$'

# Whether a simple command reads only, or writes no file. $checks (R9) are the listed checks, which a command find
# runs may be too.
function Test-ReaderCall($words, [int]$i, [string]$name, $checks = $null) {
  if ($script:ReaderPrograms.ContainsKey($name) -or $script:FolderPrograms.ContainsKey($name)) { return $true }
  if ($script:ReaderVerbRx.IsMatch($name)) { return $true }
  if ($name -eq 'git') { $sub = Get-GitSubcommand $words ($i + 1); return ($script:GitReaders -contains $sub) }
  if ($name -in 'node', 'nodejs') { return (Test-NodeCheckRun $words $i) }
  if ($name -in 'powershell', 'pwsh') { return (Test-GuardTestRun $words $i) }
  if ($name -eq 'find') { return (Test-FindReads $words $i $checks) }
  if ($script:TextTools.ContainsKey($name)) { return (Test-TextToolReads $words $i $name) }
  if ($script:PackageManagerNames -contains $name) { return (Test-PackageScriptReads $words $i) }
  return $false
}

# The folder the command being read runs in, for a package script's own text (set where each command is read).
$script:RunDir = ''
$script:PackageManagerNames = @('npm', 'pnpm', 'yarn', 'bun')
# A script's text that is one simple command with nothing the guard would have to read apart.
$script:PlainScriptRx = New-Regex '^[^;&|`$<>(){}\r\n]+$'

# npm, pnpm, yarn or bun run <script> reads only when package.json in the folder names that script as one plain
# command that is a reader with the arguments given after it (npm run lint -- "src/**" runs eslint . src/**), or names
# no such script (nothing runs). --fix among the arguments writes. A package.json the guard cannot read keeps the
# command a writer, and so does a test script: tests run code that a listed check covers (R9).
function Test-PackageScriptReads($words, [int]$i) {
  # Each word becomes rule text only when it is read, so a command with thousands of options before a word that is not
  # run pays for none of them (converting them all took about half a second for 3,000 options).
  $rest = Get-WordsFrom $words ($i + 1)
  $k = 0; $w = ''
  while ($k -lt $rest.Count) { $w = [string](ConvertFrom-RuleText ([string]$rest[$k])); if (-not $w.StartsWith('-')) { break }; $k++ }
  if ($k -ge $rest.Count -or $w.ToLowerInvariant() -notin 'run', 'run-script', 'rum', 'urn') { return $false }
  $k++
  if ($k -ge $rest.Count) { return $false }
  $script0 = [string](ConvertFrom-RuleText ([string]$rest[$k]))
  if ($script0 -match '^test(?::|$)') { return $false }
  $args2 = @(foreach ($x in (Get-WordsFrom $rest ($k + 1))) { $t = [string](ConvertFrom-RuleText ([string]$x)); if ($t -ne '--') { $t } })
  foreach ($a in $args2) { if ($a -match '^--fix(?:-type)?(?:=|$)') { return $false } }
  if (-not $script:RunDir) { return $false }
  $pkg = Read-JsonFile (Join-Path $script:RunDir 'package.json')
  if ($null -eq $pkg) { return $false }
  $scripts = Get-Prop $pkg 'scripts'
  $text = if ($scripts -is [System.Management.Automation.PSCustomObject]) { Get-Prop $scripts $script0 } else { $null }
  if ($null -eq $text) { return $true }
  if ($text -isnot [string] -or -not $script:PlainScriptRx.IsMatch($text)) { return $false }
  $sw = @((Split-ShellWords $text) | ForEach-Object { $_.Trim('"', "'") }) + $args2
  $j = Find-ProgramIndex $sw
  if ($j -lt 0) { return $true }
  $pn = Get-ProgramName ([string]$sw[$j])
  if ($pn -in 'npx', 'pnpx', 'bunx' -and $j + 1 -lt $sw.Count) { $j++; $pn = Get-ProgramName ([string]$sw[$j]) }
  if ($script:PackageManagerNames -contains $pn) { return $false }
  return (Test-ReaderCall $sw $j $pn)
}

# A test runner's name or path filter is a pattern, not a file the command writes: npm, pnpm, yarn or bun test (or
# run test*), and jest, vitest, mocha, ava and tap, given a word with a glob or regex character (--testNamePattern=
# "guard.*", --filter "guard*", 'guard*'). Plain paths (--outputFile=lib/x.js) are judged as before.
$script:TestRunnerNames = @('jest', 'vitest', 'mocha', 'ava', 'tap')
$script:PatternWordRx = New-Regex '[*?\[\]^$|()+{}\\]'
function Test-TestRunnerCall($words, [int]$i, [string]$name) {
  if ($script:TestRunnerNames -contains $name) { return $true }
  if ($script:PackageManagerNames -notcontains $name) { return $false }
  $rest = @(foreach ($x in (Get-WordsFrom $words ($i + 1))) { [string]$x })
  $k = 0
  while ($k -lt $rest.Count -and $rest[$k].StartsWith('-')) { $k++ }
  if ($k -ge $rest.Count) { return $false }
  $sub = $rest[$k].ToLowerInvariant()
  if ($sub -in 'run', 'run-script' -and $k + 1 -lt $rest.Count) { $sub = $rest[$k + 1].ToLowerInvariant() }
  return ($sub -in 't', 'tst' -or $sub -match '^test(?::|$)' -or $script:TestRunnerNames -contains $sub)
}

# Programs that write the text they are given into files, or move files by name, and run none of it.
$script:DataWriters = @('tee', 'tee-object', 'set-content', 'sc', 'add-content', 'ac', 'out-file', 'new-item', 'ni', 'touch', 'mkdir', 'md',
  'cp', 'copy', 'copy-item', 'cpi', 'mv', 'move', 'move-item', 'mi', 'rm', 'del', 'remove-item', 'ri')
# git commands that run text they are given: rebase --exec, submodule foreach, bisect run, filter-branch's filters,
# difftool and mergetool --extcmd, send-email (which sends). Every other git command treats its words as data (a
# commit message, a grep pattern, a path).
$script:GitRunSubs = @('rebase', 'submodule', 'bisect', 'filter-branch', 'filter-repo', 'difftool', 'mergetool', 'send-email')
# gh commands whose words are titles, bodies, labels and searches.
$script:GhDataSubs = @('pr', 'issue', 'release', 'gist', 'label', 'search', 'repo', 'browse', 'status')

# Whether a command treats its words and its stdin as data, never as text to run: a reader (see Test-ReaderCall), a
# program that writes text into files, or a git command that runs nothing it is given.
function Test-DataCall($words, [int]$i) {
  $name = Get-ProgramName ([string]$words[$i])
  if ($script:DataWriters -contains $name -or (Test-ReaderCall $words $i $name)) { return $true }
  # gh pr create --title '...' --body '...': a title, a body and a search are text, not commands.
  if ($name -eq 'gh') { return ($i + 1 -lt $words.Count -and $script:GhDataSubs -contains ([string]$words[$i + 1]).ToLowerInvariant()) }
  if ($name -ne 'git') { return $false }
  $sub = ([string](Get-GitSubcommand $words ($i + 1))).ToLowerInvariant()
  return ($sub -and $script:GitRunSubs -notcontains $sub)
}

# Where the words that may hold a command's text end (see Add-LooseWords): at the program itself for a command that
# treats its words as data, at the subcommand for such a git command (git -c core.pager=... log still counts), and
# at the last word for any other.
function Get-LooseEnd($words, [int]$i) {
  if (-not (Test-DataCall $words $i)) { return $words.Count }
  if ((Get-ProgramName ([string]$words[$i])) -ne 'git') { return ($i + 1) }
  $sub = Get-GitSubcommand $words ($i + 1)
  $at = [Array]::IndexOf([object[]]@($words), $sub, $i + 1)
  return $(if ($at -ge 0) { $at } else { $words.Count })
}

# node --check or --test among node's own options, before any script or code.
function Test-NodeCheckRun($words, [int]$i) {
  for ($k = $i + 1; $k -lt $words.Count; $k++) {
    $w = [string]$words[$k]
    if (-not $w.StartsWith('-')) { return $false }
    if ($w -cin '--check', '-c', '--test') { return $true }
  }
  return $false
}

# find only lists, unless it deletes or prints into a file, or a command it runs (-exec, -execdir, -ok, -okdir) is
# no reader, listed check or build.
function Test-FindReads($words, [int]$i, $checks) {
  for ($k = $i + 1; $k -lt $words.Count; $k++) {
    $w = [string]$words[$k]
    if ($w -match '^-(?:delete|fprint\w*|fls)$') { return $false }
    if ($w -notin '-exec', '-execdir', '-ok', '-okdir') { continue }
    $seg = [System.Collections.ArrayList]::new()
    for ($k++; $k -lt $words.Count -and [string]$words[$k] -notin ';', '+'; $k++) { [void]$seg.Add([string]$words[$k]) }
    if (-not (Test-ChecksCommand $seg $checks)) { return $false }
  }
  return $true
}

# Whether one simple command's words are a reader, a listed check or a build (R9), or only names.
function Test-ChecksCommand($words, $checks) {
  $j = Find-ProgramIndex $words
  if ($j -lt 0) { return $true }
  $norm = ($words -join ' ').ToLowerInvariant()
  if ($null -ne $checks -and ($checks -contains $norm -or $script:BuildRx.IsMatch($norm))) { return $true }
  return (Test-ReaderCall $words $j (Get-ProgramName ([string]$words[$j])) $checks)
}

# git's subcommand after its own options (-C dir, -c name=value, --no-pager), or ''.
function Get-GitSubcommand($words, [int]$from) {
  for ($k = $from; $k -lt $words.Count; $k++) {
    $w = [string]$words[$k]
    if ($w -cin '-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env') { $k++; continue }
    if ($w.StartsWith('-')) { continue }
    return $w
  }
  return ''
}

# Whether powershell runs the guard's own file in a test mode.
function Test-GuardTestRun($words, [int]$i) {
  $file = $false; $mode = $false
  for ($k = $i + 1; $k -lt $words.Count; $k++) {
    $w = [string]$words[$k]
    if ($w -match '^-f(?:i(?:le?)?)?$' -and $k + 1 -lt $words.Count) { $file = ([IO.Path]::GetFileName(([string]$words[$k + 1]).Replace('/', '\')) -eq 'guard.ps1'); $k++; continue }
    if ($script:GuardTestRx.IsMatch($w)) { $mode = $true }
  }
  return ($file -and $mode)
}

# Every word of a writing program that may name a path: the words after the program and the values inside options
# (--out=lib, -Path:lib), but for git's own options before its subcommand. Each is judged as a write that reaches
# into what it holds; words the guard cannot read, URLs and src:dst words are left to the program's own reading.
function Add-AnyArgWrites($out, $words, [int]$i, [string]$name, [string]$shell) {
  $from = $i + 1
  if ($name -eq 'git') { $sub = Get-GitSubcommand $words $from; $at = [Array]::IndexOf([object[]]@($words), $sub, $from); if ($at -ge 0) { $from = $at + 1 } }
  # A path the exact reading already writes into (rm -r x) needs no second look; one it writes only by name (cp's
  # destination folder) does: the folder may hold protected items.
  $seen = @{}; foreach ($w in $out) { if ($w['reach'] -eq 'yes') { $seen[[string]$w.path] = $true } }
  $args2 = Get-WordsFrom $words $from
  $list = [System.Collections.ArrayList]::new()
  $list.AddRange((Get-PathWords $args2 $shell ($script:WinSwitchPrograms -contains $name -or $name -eq 'cmd')))
  # A value glued to a short option (tar -Clib, unzip -dlib, curl -sSolib/x, wget -Plib, 7z -oDIR): the rest of the
  # word after each letter of the option group may be the path.
  foreach ($a in $args2) { $s = [string]$a; if ($s.Length -ge 3 -and $s[0] -eq '-' -and $s[1] -ne '-') { Add-GluedValues $list $s } }
  # An archive or copy tool's folder the guard cannot read (tar -C "$(echo lib)") could be any folder (R1).
  $keepAny = Test-ArchiveWriter $name $args2
  $runner = Test-TestRunnerCall $words $i $name
  foreach ($p in $list) {
    if ($runner -and $p -and $script:PatternWordRx.IsMatch($p)) { continue }
    # A word with quotes, pipes or line breaks is text a program runs, not a path (bash -c 'git "push" ...').
    if (-not $p -or $seen.ContainsKey($p) -or ($p.Contains($script:ANY) -and -not $keepAny) -or $p.Length -gt 400 -or $p.IndexOfAny([char[]]"`r`n`t""<>|") -ge 0) { continue }
    if ($script:NotPathRx.IsMatch($p) -and $p -notmatch '^[A-Za-z]:[\\/]') { continue }
    $seen[$p] = $true
    [void]$out.Add(@{ path = $p; reach = 'yes'; literal = $false; any = $true })
  }
  # An extractor given no folder unpacks into the working folder, placed like any other write.
  if (Test-ExtractsHere $name $args2) { [void]$out.Add(@{ path = '.'; reach = 'yes'; literal = $false; any = $true }) }
  # A decompressor writes each input's path without its suffix (gunzip lib/hook-run.js.gz writes lib/hook-run.js).
  foreach ($p in (Get-DecompressedPaths $name $args2)) { [void]$out.Add(@{ path = $p; reach = $false; literal = $false; any = $true }) }
  # gunzip -N (gzip -dN) writes the name stored in the archive, which the guard cannot see: anywhere in the folder.
  if (Test-DecompressNamed $name $args2) { [void]$out.Add(@{ path = '.'; reach = 'yes'; literal = $false; any = $true }) }
}

# Programs that always decompress, and those that do with -d (--decompress, --uncompress, or d in a short group).
$script:Decompressors = @('gunzip', 'bunzip2', 'unxz', 'unlzma', 'unzstd', 'uncompress', 'unlz4', 'unpigz', 'lbunzip2')
$script:DecompressWithD = @('gzip', 'bzip2', 'xz', 'lzma', 'zstd', 'lz4', 'pigz', 'pbzip2', 'lbzip2', 'compress', 'lzip', 'plzip', 'brotli', 'lzop')
# A compressed file's suffix, and the tar suffixes that stand for .tar.gz and the like.
$script:PackedSuffixRx = New-Regex '\.(?:gz|z|bz2|bz|xz|lzma|lz|zst|zstd|lz4|br|lzo)$'
$script:PackedTarRx = New-Regex '\.t(?:gz|az|bz2?|xz|lz|zst)$'

# The files a decompressor writes: each input's path without its suffix (.tgz becomes .tar, and -S or --suffix names
# another suffix), none when it only writes to stdout, tests or lists (-c, -t, -l).
function Get-DecompressedPaths([string]$name, $args2) {
  $always = $script:Decompressors -contains $name
  if (-not $always -and $script:DecompressWithD -notcontains $name) { return , @() }
  $decompress = $always; $suffix = ''; $files = [System.Collections.ArrayList]::new()
  for ($k = 0; $k -lt $args2.Count; $k++) {
    $w = [string]$args2[$k]
    if ($w -cin '-S', '--suffix' -and $k + 1 -lt $args2.Count) { $k++; $suffix = [string]$args2[$k]; continue }
    if ($w -like '--suffix=*') { $suffix = $w.Substring(9); continue }
    if ($w -cin '--decompress', '--uncompress') { $decompress = $true; continue }
    if ($w -cin '--stdout', '--to-stdout', '--test', '--list') { return , @() }
    if ($w -cmatch '^-[a-zA-Z0-9]+$') {
      if ($w -cmatch '^-[a-zA-Z0-9]*[ctl]') { return , @() }
      if ($w.Contains('d') -or ($name -eq 'lzop' -and $w.Contains('x'))) { $decompress = $true }
      continue
    }
    if (-not $w.StartsWith('-')) { [void]$files.Add($w) }
  }
  if (-not $decompress) { return , @() }
  $out = [System.Collections.ArrayList]::new()
  foreach ($f in $files) {
    if ($suffix -and $f.EndsWith($suffix, [StringComparison]::OrdinalIgnoreCase) -and $f.Length -gt $suffix.Length) { [void]$out.Add($f.Substring(0, $f.Length - $suffix.Length)); continue }
    if ($script:PackedTarRx.IsMatch($f)) { [void]$out.Add($script:PackedTarRx.Replace($f, '.tar')); continue }
    if ($script:PackedSuffixRx.IsMatch($f)) { [void]$out.Add($script:PackedSuffixRx.Replace($f, '')) }
  }
  return , @($out)
}

# Whether a decompressor that decompresses here takes the file's name from the archive (-N, --name).
function Test-DecompressNamed([string]$name, $args2) {
  $a = @(foreach ($x in $args2) { [string]$x })
  if (-not (Test-AnyWord $a '^(?:-[a-zA-Z0-9]*N[a-zA-Z0-9]*|--name)$')) { return $false }
  if ((Get-DecompressedPaths $name $args2).Count -gt 0) { return $true }
  return ($script:Decompressors -contains $name -and -not (Test-AnyWord $a '^(?:-[a-zA-Z0-9]*[ctl][a-zA-Z0-9]*|--stdout|--to-stdout|--test|--list)$'))
}

# Whether an archive tool unpacks into the folder it runs in: tar (bsdtar, gtar) extracting with no -C or --directory,
# unzip with no -d (and not only listing, testing or printing), 7z x or e with no -o, jar x with no -C or --dir, cpio
# -i with no -D, ar x with no --output, pax -r, and Expand-Archive with no destination.
function Test-ExtractsHere([string]$name, $args2) {
  $a = @(foreach ($x in $args2) { [string]$x })
  switch -Regex ($name) {
    '^(?:tar|bsdtar|gtar)$' { return ((Test-ArchiveWriter $name $a) -and -not (Test-AnyWord $a '^(?:-C.*|--directory(?:=.*)?)$')) }
    '^unzip$' { return (-not (Test-AnyWord $a '^-(?:d.*|[a-zA-Z]*[ltpvcZ][a-zA-Z]*)$')) }
    '^7z[ar]?$' { return ((Get-FirstPlainWord $a) -in 'x', 'e' -and -not (Test-AnyWord $a '^-o.+$')) }
    '^jar$' { return ((Get-FirstPlainWord $a -dashed) -match '^(?:-?[a-wyz]*x[a-z]*|--extract)$' -and -not (Test-AnyWord $a '^(?:-C|--dir(?:=.*)?)$')) }
    # pax -r reads an archive and extracts it here; with -w too (-rw) it copies into the folder its last word names.
    '^pax$' { return ((Test-AnyWord $a '^-[a-zA-Z]*r[a-zA-Z]*$') -and -not (Test-AnyWord $a '^-[a-zA-Z]*w[a-zA-Z]*$')) }
    '^cpio$' { return ((Test-AnyWord $a '^(?:-[a-zA-Z]*i[a-zA-Z]*|--extract)$') -and -not (Test-AnyWord $a '^(?:-D.*|--directory(?:=.*)?)$')) }
    '^ar$' { return ((Get-FirstPlainWord $a -dashed) -match '^-?[a-wyz]*x[a-z]*$' -and -not (Test-AnyWord $a '^--output(?:=.*)?$')) }
    '^expand-archive$' { return (Test-ExpandHere $a) }
    # unrar x or e, unar with no -o (-output-directory), and extrac32 with no /L unpack here too.
    '^unrar$' { return ((Get-FirstPlainWord $a) -in 'x', 'e') }
    '^unar$' { return (-not (Test-AnyWord $a '^-(?:o|output-directory)(?:=.*)?$')) }
    '^extrac32$' { return (-not (@($a | Where-Object { $_ -match '^/{1,2}l$' }).Count)) }
  }
  return $false
}

# Whether any word matches a pattern (case counts: tar -C is not -c).
function Test-AnyWord($a, [string]$pattern) {
  foreach ($x in $a) { if ($x -cmatch $pattern) { return $true } }
  return $false
}

# The first word that is no option (with -dashed, the first word at all: jar -xf, ar -x).
function Get-FirstPlainWord($a, [switch]$dashed) {
  foreach ($x in $a) { if ($dashed -or -not $x.StartsWith('-')) { return $x } }
  return ''
}

# Expand-Archive x.zip with no -DestinationPath (any start of it) and no second word that is no parameter.
function Test-ExpandHere($a) {
  $plain = 0
  for ($k = 0; $k -lt $a.Count; $k++) {
    $x = $a[$k]
    if ($x -match '^-d') { return $false }
    if ($x -match '^-(?:p(?:a(?:t(?:h)?)?)?|l[a-z]*)$') { $k++; $plain++; continue }
    if ($x.StartsWith('-')) { continue }
    $plain++
  }
  return ($plain -le 1)
}

# How many letters of a short-option group are tried as the start of a glued value.
$script:GLUED_MAX = 8

# The values a short-option group may hold glued after one of its letters (-sSolib/x: Solib/x, olib/x, lib/x, ...).
function Add-GluedValues($list, [string]$s) {
  if ($s.Length -lt 3 -or $s[0] -ne '-' -or -not [char]::IsLetter($s[1])) { return }
  $end = [Math]::Min($s.Length, 2 + $script:GLUED_MAX)
  for ($q = 2; $q -lt $end; $q++) {
    if (-not [char]::IsLetter($s[$q - 1])) { return }
    [void]$list.Add($s.Substring($q))
  }
}

# The programs R7 names that unpack or copy into a folder: tar when it extracts, unzip, 7z, Expand-Archive, rsync,
# robocopy and xcopy.
$script:ArchiveWriters = @('unzip', '7z', '7za', '7zr', 'expand-archive', 'rsync', 'robocopy', 'xcopy', 'unrar', 'unar', 'extrac32')
$script:TarExtractRx = New-Object Text.RegularExpressions.Regex('^(?:-?[A-Za-wyz]*x[A-Za-z]*|--extract|--get)$', [Text.RegularExpressions.RegexOptions]::CultureInvariant, $script:REGEX_TIMEOUT)
function Test-ArchiveWriter([string]$name, $args2) {
  if ($script:ArchiveWriters -contains $name) { return $true }
  # Windows' own tar is bsdtar; gtar is GNU tar under its other name.
  if ($name -notin 'tar', 'bsdtar', 'gtar') { return $false }
  foreach ($a in $args2) { if ($script:TarExtractRx.IsMatch([string]$a)) { return $true } }
  return $false
}

# Whether an argument write (see Add-AnyArgWrites) needs a full look: its name could be protected, it climbs or is
# rooted, or the folder it is read from is near a protected folder. Most arguments of most commands are none of these.
function Test-AnyArgNear($w, [string]$p, $rules, $ctx) {
  if ($p -match '^(?:[\\/]|[A-Za-z]:|~)' -or $p -eq '.' -or $p -match '(?:^|[\\/])\.\.(?:[\\/]|$)') { return $true }
  if (Test-UnplacedProtected $w $p $rules $ctx) { return $true }
  $base = Get-WriteBase $w.cds $ctx
  if (-not $base) { return $true }
  # A path that is not there now is no protected item and holds none (its name is not a protected one, see above).
  if ($p.IndexOfAny([char[]]'*?[') -lt 0) {
    $full = Resolve-PathFrom $base $p
    if ($full -and -not [IO.File]::Exists($full) -and -not [IO.Directory]::Exists($full)) { return $false }
  }
  $key = '|near' + $base
  if (-not $ctx.Real.ContainsKey($key)) { $ctx.Real[$key] = Test-NearProtected $base $rules $ctx }
  return $ctx.Real[$key]
}

# R9: whether every command before a folder ship in the same text is a reader, a listed check (AIDINAL_CHECKS),
# a build, a folder change or only names: each simple command, every word of it read, and each command run inside
# one ($( ), backticks, <( ), >( )), NEST_MAX levels down at most.
function Test-OnlyChecksBefore([string]$before, $ctx, [int]$depth = 0) {
  if ($depth -ge $script:NEST_MAX) { return $false }
  $checks = Get-ListedChecks $ctx
  # Package scripts are looked up in the call's folder, unless the text changes folder first.
  $script:RunDir = if ($before -notmatch '\b(?:cd|pushd|chdir|Set-Location|sl)\b' -and $ctx.Cwd) { [string]$ctx.Cwd } else { '' }
  $r = Read-ShellText $before 'bash'
  foreach ($p in $r.parts) {
    if ($p -is [string]) { continue }
    $words = [System.Collections.ArrayList]::new()
    foreach ($x in $p) { [void]$words.Add((ConvertFrom-RuleText ([string]$x))) }
    # A check or a build as listed, its redirections aside (npm test > log 2>&1).
    if (-not (Test-ChecksCommand $words $checks)) { return $false }
  }
  foreach ($n in $r.nested) { if (-not (Test-OnlyChecksBefore ([string]$n.text) $ctx ($depth + 1))) { return $false } }
  return $true
}

# The listed checks (AIDINAL_CHECKS: a JSON array or a newline list), spaces collapsed and in lower case.
function Get-ListedChecks($ctx) {
  $raw = (Get-EnvValue $ctx 'AIDINAL_CHECKS').Trim()
  if (-not $raw) { return , @() }
  $items = if ($raw.StartsWith('[')) { try { @(ConvertFrom-Json -InputObject $raw) } catch { @() } } else { $raw -split '\r?\n' }
  return , @(foreach ($x in $items) { if ($x -is [string] -and $x.Trim()) { ($x -replace '\s+', ' ').Trim().ToLowerInvariant() } })
}
