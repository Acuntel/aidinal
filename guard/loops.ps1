# Loops and the text tools that only read (R7). A for or select loop's variable is bound to its word list: a body
# command that is no reader and takes "$f" is judged as if each word stood there (for f in lib/*.js; do npx prettier
# --write "$f"; done reads as npx prettier --write lib/*.js). sort, uniq, cut, awk, nl, tac, od, xxd, strings, base64,
# column, comm, paste, fold, iconv, perl -n, eslint, prettier --check and tsc --noEmit read their files, unless an
# option makes them write one.

# A for or select loop with a word list.
$script:LoopRx = New-Regex '(?:^|[\s;&|({])(?:for|select)\s+[A-Za-z_]\w*\s+in\b'
# How many words of a loop's list are judged one by one; past it the rest are judged as one word the guard cannot read.
$script:LOOP_WORDS_MAX = 16

# Text tools that read only, with the test that tells when an option makes one write (see Test-TextToolReads).
$script:TextTools = @{}
foreach ($script:tt0 in @('sort', 'uniq', 'cut', 'awk', 'gawk', 'mawk', 'nawk', 'nl', 'tac', 'od', 'xxd', 'strings', 'base64', 'column', 'comm',
    'paste', 'fold', 'iconv', 'perl', 'eslint', 'prettier', 'tsc', 'get-unique', 'format-hex')) { $script:TextTools[$script:tt0] = $true }
$script:XxdValues = @('-c', '-cols', '-g', '-groupsize', '-l', '-len', '-s', '-seek', '-o', '-offset', '-n', '-name')
$script:UniqValues = @('-f', '-s', '-w', '--skip-fields', '--skip-chars', '--check-chars')
# Short options of sort and iconv: the flags, and the letters that take a value (the rest of the word, or the next
# word). -o names the file the tool writes; any other letter is one the guard does not know.
$script:ShortOpts = @{
  sort = @{ flags = 'bdfghiMmnRrVcCsuz'; values = 'ktST'; write = 'o' }
  iconv = @{ flags = 'csl'; values = 'ft'; write = 'o' }
}
# GNU's long options take any unique start: --o, --out=, --outp FILE are --output. sort --compress-program runs a program.
$script:OutputLongRx = New-Regex '^--o(?:u(?:t(?:p(?:u(?:t)?)?)?)?)?(?:=.*)?$'
$script:SortRunsRx = New-Regex '^--com(?:p(?:r(?:e(?:s(?:s(?:-(?:p(?:r(?:o(?:g(?:r(?:a(?:m)?)?)?)?)?)?)?)?)?)?)?)?)?(?:=.*)?$'
# awk's program as a reader: no system, no pipe (print | "cmd", "cmd" | getline), no > or >> into a file, no @ directive
# (@include, @load), no getline from a command. A > after print or printf is a redirection; one in a pattern or
# condition (NR>=10, $1 > 5) compares; || is a logical or.
$script:AwkUnsafeRx = New-Regex 'system|(?<!\|)\|(?!\|)|\bprintf?\b[^;}]*>|@|getline'
# perl -n and -p code that writes or runs, beside the capability scan's own perl markers: $^I (in place), any open or
# sysopen, unlink, rename, truncate, system, exec, backticks, qx and pipe.
$script:PerlUnsafeRx = New-Regex '\$\^I|\$\{\^|\bopen\b|\bsysopen\b|\bunlink\b|\brename\b|\btruncate\b|\bsystem\b|\bexec\b|`|\bqx\b|\bpipe\b'
# eslint, prettier and tsc options that name a file or folder they write, or make them write one.
$script:EslintWriteRx = New-Regex '^(?:--fix(?:-type)?|--cache-location|--cache-file|--output-file|-o)(?:=.*)?$|^-o.+$'
$script:PrettierWriteRx = New-Regex '^(?:--write|-w|--cache-location)(?:=.*)?$'
$script:TscWriteRx = New-Object Text.RegularExpressions.Regex('^(?:--outDir|--outFile|--out|--declarationDir|--tsBuildInfoFile|--generateCpuProfile|--generateTrace|--incremental|--composite|--build|-b|-i|--declaration|-d|--sourceMap|--emitDeclarationOnly)(?:=.*)?$',
  ([Text.RegularExpressions.RegexOptions]::CultureInvariant -bor [Text.RegularExpressions.RegexOptions]::IgnoreCase), $script:REGEX_TIMEOUT)

# Whether a text tool only reads here (see the top of this file).
function Test-TextToolReads($words, [int]$i, [string]$name) {
  $a = @(foreach ($x in (Get-WordsFrom $words ($i + 1))) { ConvertFrom-RuleText ([string]$x) })
  switch -Regex ($name) {
    '^(?:sort|iconv)$' { return (Test-ShortLongReads $a $name) }
    '^uniq$' { return ((Get-PlainCount $a $script:UniqValues) -le 1) }
    '^[gmn]?awk$' { return (Test-AwkReads $a) }
    '^xxd$' { return (-not (Test-AnyWord $a '^-(?:r|revert)$') -and (Get-PlainCount $a $script:XxdValues) -le 1) }
    '^base64$' { return (-not (Test-AnyWord $a '^(?:-o.*|--o[a-z]*(?:=.*)?)$')) }
    '^perl$' { return (Test-PerlReads $a) }
    '^eslint$' { return (-not (Test-RxWord $a $script:EslintWriteRx)) }
    '^prettier$' { return ((Test-AnyWord $a '^(?:--check|-c|--list-different|-l)$') -and -not (Test-RxWord $a $script:PrettierWriteRx)) }
    '^tsc$' { return (Test-TscReads $a) }
  }
  return $true
}

# Whether any word matches a built pattern.
function Test-RxWord($a, $rx) {
  foreach ($x in $a) { if ($rx.IsMatch($x)) { return $true } }
  return $false
}

# sort and iconv: every short option group made of known letters with no -o, no long option that starts --output,
# and no sort --compress-program.
function Test-ShortLongReads($a, [string]$name) {
  $o = $script:ShortOpts[$name]
  for ($k = 0; $k -lt $a.Count; $k++) {
    $w = $a[$k]
    if ($w -eq '--') { return $true }
    if ($w.StartsWith('--')) { if ($script:OutputLongRx.IsMatch($w) -or $script:SortRunsRx.IsMatch($w)) { return $false }; continue }
    if (-not $w.StartsWith('-') -or $w.Length -lt 2) { continue }
    for ($q = 1; $q -lt $w.Length; $q++) {
      $c = [string]$w[$q]
      if ($o.write.Contains($c)) { return $false }
      if ($o.values.Contains($c)) { if ($q + 1 -ge $w.Length) { $k++ }; break }
      if (-not $o.flags.Contains($c)) { return $false }
    }
  }
  return $true
}

# awk is a reader only with -F, -v and -- for options (glued or with the next word) and a program with no system,
# pipe, redirection, @ directive or getline. Any other option (-f, -i, --include, -l, -E, -o, -d, -p, -D, -e, and every
# long one) makes it a writer judged on every argument.
function Test-AwkReads($a) {
  for ($k = 0; $k -lt $a.Count; $k++) {
    $w = $a[$k]
    if ($w -ceq '--') { $k++; break }
    if ($w -cmatch '^-[Fv]$') { $k++; continue }
    if ($w -cmatch '^-[Fv].') { continue }
    if ($w.StartsWith('-') -and $w.Length -gt 1) { return $false }
    break
  }
  if ($k -ge $a.Count) { return $false }
  return (-not $script:AwkUnsafeRx.IsMatch($a[$k]))
}

# Whether an awk call's words hold a program that runs commands: system( or a pipe.
function Test-AwkRunsInput($words, [int]$i) {
  foreach ($x in (Get-WordsFrom $words ($i + 1))) { $s = ConvertFrom-RuleText ([string]$x); if ($s.Contains('system') -or $s.Replace('||', '').Contains('|')) { return $true } }
  return $false
}

# tsc reads only with --noEmit on (not --noEmit false) and no option that names or makes an output.
function Test-TscReads($a) {
  $noEmit = $false
  for ($k = 0; $k -lt $a.Count; $k++) {
    $w = $a[$k]
    if ($script:TscWriteRx.IsMatch($w)) { return $false }
    if ($w -match '^--noEmit(?:=(.*))?$') {
      $val = if ($Matches[1]) { $Matches[1] } elseif ($k + 1 -lt $a.Count -and $a[$k + 1] -match '^(?:true|false)$') { $a[$k + 1] } else { 'true' }
      $noEmit = $val -ne 'false'
    }
  }
  return $noEmit
}

# How many words are no option nor an option's value (uniq IN OUT and xxd IN OUT write OUT).
function Get-PlainCount($a, $values) {
  $n = 0
  for ($k = 0; $k -lt $a.Count; $k++) {
    if ($values -ccontains $a[$k]) { $k++; continue }
    if ($a[$k].StartsWith('-') -and $a[$k].Length -gt 1) { continue }
    $n++
  }
  return $n
}

# perl -n or -p (alone or in a group: -ne, -lne, -0777ne) with no -i, -M or -m reads its files and writes none of
# them, when its -e code is clean: no marker of the capability scan's perl list and none of PerlUnsafeRx.
function Test-PerlReads($a) {
  $n = $false; $code = [System.Collections.ArrayList]::new()
  for ($k = 0; $k -lt $a.Count; $k++) {
    $w = $a[$k]
    if ($w -eq '--' -or -not $w.StartsWith('-')) { break }
    if ($w -cmatch '^-[a-zA-Z0-9]*[iMmIdxS]') { return $false }
    if ($w -cmatch '^-[0-9a-zA-Z]*[np]') { $n = $true }
    if ($w -cmatch '^-[0-9]*[a-zA-Z0-9]*?[eE](.*)$') {
      if ($Matches[1]) { [void]$code.Add($Matches[1]) } elseif ($k + 1 -lt $a.Count) { $k++; [void]$code.Add($a[$k]) }
    }
  }
  if (-not $n -or $code.Count -eq 0) { return $false }
  $m = $script:CodeMarks['perl']
  foreach ($c in $code) {
    if ($script:PerlUnsafeRx.IsMatch($c)) { return $false }
    foreach ($kind in 'start', 'follow', 'connect', 'write') { if ($m[$kind].IsMatch($c)) { return $false } }
  }
  return $true
}

# Each loop body command that takes a loop's variable, with each word of the loop's list in its place, as nested text
# read in full mode in the folder its command runs in. The text is read again without the call's context, so the
# loop's variables stay as written ($f) and can be found.
# The loop's variable counts in any form: copied into another variable (g="$f"), set as the positional words (set --
# "$f", then "$1"), ${f%...}, ${f:-x} and $(echo "$f"). A writer fed what a loop prints (done | xargs <writer>) is read
# with each word of the loop's list as its last word.
function Add-LoopTexts($rt) {
  $raw = Read-ShellText $rt.cmd 'bash' $null
  $vars = @{}; $last = $null; $piped = $false
  for ($k = 0; $k -lt $raw.parts.Count; $k++) {
    $p = $raw.parts[$k]
    if ($p -is [string]) { continue }
    $ws = @((Convert-SimpleCommand $p 'bash' $rt.rules).words)
    $fed = $piped; $piped = $false
    if ($ws.Count -gt 0 -and [string]$ws[0] -eq 'done') { $piped = $k + 1 -lt $raw.parts.Count -and $raw.parts[$k + 1] -is [string] -and $raw.parts[$k + 1] -eq '|'; continue }
    $i = Find-ProgramIndex $ws
    Add-LoopTaint $vars $ws $i
    if ($i -lt 0) { continue }
    $name = Get-ProgramName ([string]$ws[$i])
    if ($name -in 'for', 'select' -and $i + 2 -lt $ws.Count -and [string]$ws[$i + 2] -eq 'in') { $last = Get-LoopWords $ws ($i + 3); $vars[[string]$ws[$i + 1]] = $last; continue }
    if ($vars.Count -eq 0 -or (Test-ReaderCall $ws $i $name)) { continue }
    $b = if ($rt.before.ContainsKey($k)) { $rt.before[$k] } else { $rt.st }
    if ($fed -and $null -ne $last) { Add-LoopFed $rt $ws $last $b }
    foreach ($v in @($vars.Keys)) { Add-LoopBody $rt $ws $v $vars[$v] $b }
  }
}

# A reference to a loop variable in any form: $v, ${v}, ${v...} with an operator, ${#v}.
function Get-LoopRefRx([string]$v) {
  $e = [regex]::Escape($v)
  return (New-Object Text.RegularExpressions.Regex(('\$(?:' + $e + '(?![\w@*])|\{[#!]?' + $e + '(?:[^\w}][^}]*)?\})'), [Text.RegularExpressions.RegexOptions]::CultureInvariant))
}

# Variables a body command sets from a loop variable: NAME=...$f... before its program, and set -- ... "$f" (the
# positional words $1 to $9, $@ and $*).
function Add-LoopTaint($vars, $ws, [int]$i) {
  if ($vars.Count -eq 0) { return }
  $to = if ($i -lt 0) { $ws.Count } else { $i }
  foreach ($v in @($vars.Keys)) {
    $rx = Get-LoopRefRx $v
    for ($x = 0; $x -lt $to; $x++) {
      $s = [string]$ws[$x]
      if ($s -match '^(?<n>[A-Za-z_]\w*)=' -and $rx.IsMatch($s)) { $vars[$Matches['n']] = $vars[$v] }
    }
    if ($i -ge 0 -and [string]$ws[$i] -eq 'set') {
      foreach ($w in (Get-WordsFrom $ws ($i + 1))) { if ($rx.IsMatch([string]$w)) { foreach ($n in '1', '2', '3', '4', '5', '6', '7', '8', '9', '@', '*') { $vars[$n] = $vars[$v] }; break } }
    }
  }
}

# A writer fed a loop's output through a pipe (done | xargs npx prettier --write): its words with each list word last.
function Add-LoopFed($rt, $ws, $list, $b) {
  $keep = @(foreach ($w in $ws) { $s = [string]$w; if ($s -ne '' -and -not $s.Contains($script:ANY)) { $s } })
  foreach ($lw in $list) {
    [void]$rt.nested.Add(@{ text = (Join-QuotedWords (@($keep) + @($lw))); shell = 'bash'; mode = 'full'; cds = $b.cds; lost = [bool]$b.lost })
  }
}

# A loop's word list, as many as LOOP_WORDS_MAX words, and ANY for the rest.
function Get-LoopWords($ws, [int]$from) {
  $list = [System.Collections.ArrayList]::new()
  foreach ($w in (Get-WordsFrom $ws $from)) {
    if ($list.Count -ge $script:LOOP_WORDS_MAX) { [void]$list.Add($script:ANY); break }
    [void]$list.Add([string]$w)
  }
  return , @($list)
}

# One body command with each of a variable's words in its place: $v and ${v} are replaced where they stand, and a word
# that holds the variable in any other form (${v%.js}.js, ${v:-x}, $(echo "$v")) becomes the list word itself.
function Add-LoopBody($rt, $ws, [string]$v, $list, $b) {
  $e = [regex]::Escape($v)
  $plain = New-Object Text.RegularExpressions.Regex(('\$(?:' + $e + '(?![\w@*])|\{' + $e + '\})'), [Text.RegularExpressions.RegexOptions]::CultureInvariant)
  $any = Get-LoopRefRx $v
  $uses = $false
  foreach ($w in $ws) { if ($any.IsMatch([string]$w)) { $uses = $true; break } }
  if (-not $uses) { return }
  foreach ($lw in $list) {
    $sub = [System.Collections.ArrayList]::new()
    foreach ($w in $ws) {
      $s = [string]$w
      if (-not $any.IsMatch($s)) { [void]$sub.Add($s); continue }
      $whole = $s.Contains('$(') -or $s.Contains('`') -or $any.Matches($s).Count -ne $plain.Matches($s).Count
      [void]$sub.Add($(if ($whole) { $lw } else { $plain.Replace($s, $lw.Replace('$', '$$')) }))
    }
    [void]$rt.nested.Add(@{ text = (Join-QuotedWords $sub); shell = 'bash'; mode = 'full'; cds = $b.cds; lost = [bool]$b.lost })
  }
}
