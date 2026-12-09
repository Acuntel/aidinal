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
    'hostname', 'uname', 'printenv', 'export', 'unset', 'set', 'declare', 'local', 'read', 'shift', 'exit', 'return', 'jq',
    'write-host', 'write-output', 'write-verbose', 'write-debug', 'write-warning', 'write-information', 'write-error',
    'out-null', 'out-string', 'out-host', 'out-default', 'start-sleep', 'echo.', 'cls', 'clear', 'tree', 'du', 'df')) { $script:ReaderPrograms[$n] = $true }
$script:ReaderVerbRx = New-Regex '^(?:get|test|select|measure|format|convertfrom|convertto|compare|find|search|show|resolve|join|split|where|foreach|sort|group)-[a-z]+$'
$script:GitReaders = @('status', 'diff', 'log', 'show', 'blame', 'ls-files', 'grep', 'add', 'commit')
# The guard's own test modes: powershell -File <root>/guard.ps1 -Check, -Words or -Sample.
$script:GuardTestRx = New-Regex '^-(?:Check|Words|Sample)$'
# A word that names no path: a URL, git's src:dst, a name=value, an option, or a word with :: or a leading :
# (perl's LWP::Simple, parallel's :::).
$script:NotPathRx = New-Regex '^[a-z][a-z0-9+.-]*://|^[^\\/:]+:[^\\/]|^[\w.-]+=|^-|::|^:'
# A statement of a text, as R9 reads it: a redirection such as 2>&1 or &> stays inside it.
$script:CheckStatementRx = New-Regex '\G(?:"[^"]*"|''[^'']*''|[<>]&|&>|[^\n;&|)])*'
# How many words of a statement R9 reads to name its program (a listed check is never longer).
$script:CHECK_WORDS_MAX = 16
# Builds that may run before a folder ship under the checks gate.
$script:BuildRx = New-Regex '^(?:(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?\s+run\s+build|(?:npx\s+|pnpx\s+|bunx\s+)?(?:tsc\b.*|vite\s+build|next\s+build))\s*$'

# Whether a simple command reads only, or writes no file.
function Test-ReaderCall($words, [int]$i, [string]$name) {
  if ($script:ReaderPrograms.ContainsKey($name) -or $script:FolderPrograms.ContainsKey($name)) { return $true }
  if ($script:ReaderVerbRx.IsMatch($name)) { return $true }
  if ($name -eq 'git') { $sub = Get-GitSubcommand $words ($i + 1); return ($script:GitReaders -contains $sub) }
  if ($name -in 'node', 'nodejs') { return (@(Get-WordsFrom $words ($i + 1) | Where-Object { [string]$_ -in '--check', '-c', '--test' }).Count -gt 0) }
  if ($name -in 'powershell', 'pwsh') { return (Test-GuardTestRun $words $i) }
  # find only lists, unless it deletes or prints into a file (what -exec runs is judged as its own command).
  if ($name -eq 'find') { return (@(Get-WordsFrom $words ($i + 1) | Where-Object { [string]$_ -match '^-(?:delete|fprint\w*|fls)$' }).Count -eq 0) }
  return $false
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
  $seen = @{}; foreach ($w in $out) { $seen[[string]$w.path] = $true }
  $args2 = Get-WordsFrom $words $from
  $list = Get-PathWords $args2 $shell ($script:WinSwitchPrograms -contains $name -or $name -eq 'cmd')
  # 7z x -oDIR: the folder is inside the option.
  if ($name -match '^7z[ar]?$') { $list = @($list) + @(foreach ($a in $args2) { if ([string]$a -cmatch '^-o(?<v>.+)$') { $Matches['v'] } }) }
  foreach ($p in $list) {
    # A word with quotes, pipes or line breaks is text a program runs, not a path (bash -c 'git "push" ...').
    if (-not $p -or $seen.ContainsKey($p) -or $p.Contains($script:ANY) -or $p.Length -gt 400 -or $p.IndexOfAny([char[]]"`r`n`t""<>|") -ge 0) { continue }
    if ($script:NotPathRx.IsMatch($p) -and $p -notmatch '^[A-Za-z]:[\\/]') { continue }
    $seen[$p] = $true
    [void]$out.Add(@{ path = $p; reach = 'yes'; literal = $false; any = $true })
  }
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
# a build, a folder change or only names.
function Test-OnlyChecksBefore([string]$before, $ctx) {
  $checks = Get-ListedChecks $ctx
  $pos = 0
  while ($pos -lt $before.Length) {
    $m = $script:CheckStatementRx.Match($before, $pos)
    $pos = $m.Index + [Math]::Max($m.Length, 0) + 1
    $stmt = (ConvertFrom-RuleText $m.Value).Trim().TrimStart('(', '{', '!').Trim()
    if (-not $stmt) { continue }
    $raw = Split-ShellWords $stmt
    if ($raw.Count -eq 0) { continue }
    # Only the first words name the program; a long statement's other words matter to a few programs only.
    $n = if ($raw.Count -le $script:CHECK_WORDS_MAX) { $raw.Count } else { $script:CHECK_WORDS_MAX }
    $words = @(for ($k = 0; $k -lt $n; $k++) { ConvertFrom-RuleText ([string]$raw[$k] -replace '["'']', '') })
    # A check or a build as listed, its redirections aside (npm test > log 2>&1).
    $norm = ($words -join ' ').ToLowerInvariant()
    if ($raw.Count -le $script:CHECK_WORDS_MAX -and ($checks -contains $norm -or $script:BuildRx.IsMatch($norm))) { continue }
    $i = Find-ProgramIndex $words
    if ($i -ge 0 -and $raw.Count -gt $n -and [string]$words[$i] -match '^(?:git|node|nodejs|find|powershell|pwsh)(?:\.exe)?$') { $words = @(foreach ($x in $raw) { ConvertFrom-RuleText ([string]$x -replace '["'']', '') }) }
    if ($i -lt 0) { continue }
    if (-not (Test-ReaderCall $words $i (Get-ProgramName ([string]$words[$i])))) { return $false }
  }
  return $true
}

# The listed checks (AIDINAL_CHECKS: a JSON array or a newline list), spaces collapsed and in lower case.
function Get-ListedChecks($ctx) {
  $raw = (Get-EnvValue $ctx 'AIDINAL_CHECKS').Trim()
  if (-not $raw) { return , @() }
  $items = if ($raw.StartsWith('[')) { try { @(ConvertFrom-Json -InputObject $raw) } catch { @() } } else { $raw -split '\r?\n' }
  return , @(foreach ($x in $items) { if ($x -is [string] -and $x.Trim()) { ($x -replace '\s+', ' ').Trim().ToLowerInvariant() } })
}
