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

# Whether a text tool only reads here (see the top of this file).
function Test-TextToolReads($words, [int]$i, [string]$name) {
  $a = @(foreach ($x in (Get-WordsFrom $words ($i + 1))) { [string]$x })
  switch -Regex ($name) {
    '^sort$' { return (-not (Test-AnyWord $a '^(?:-[a-zA-Z]*o.*|--output(?:=.*)?)$')) }
    '^uniq$' { return ((Get-PlainCount $a $script:UniqValues) -le 1) }
    '^[gmn]?awk$' { return (-not (Test-AnyWord $a '^(?:-i\s*inplace|-iinplace|--include=inplace)$') -and -not (Test-AwkInplace $a)) }
    '^xxd$' { return (-not (Test-AnyWord $a '^-(?:r|revert)$') -and (Get-PlainCount $a $script:XxdValues) -le 1) }
    '^(?:base64|iconv)$' { return (-not (Test-AnyWord $a '^(?:-o.*|--output(?:=.*)?)$')) }
    '^perl$' { return (Test-PerlReads $a) }
    '^eslint$' { return (-not (Test-AnyWord $a '^(?:--fix(?:-type)?(?:=.*)?|-o|--output-file(?:=.*)?)$')) }
    '^prettier$' { return ((Test-AnyWord $a '^(?:--check|-c|--list-different|-l)$') -and -not (Test-AnyWord $a '^(?:--write|-w)$')) }
    '^tsc$' { return ((Test-AnyWord $a '^--noEmit(?:=true)?$') -and -not (Test-AnyWord $a '^(?:-b|--build|--generateTrace)$')) }
  }
  return $true
}

# awk -i inplace given as two words.
function Test-AwkInplace($a) {
  for ($k = 0; $k + 1 -lt $a.Count; $k++) { if ($a[$k] -ceq '-i' -and $a[$k + 1] -eq 'inplace') { return $true } }
  return $false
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

# perl -n (alone or in a group: -ne, -lne) with no -i (-i, -pi, -i.bak) reads its files and writes none of them; the
# code given with -e is read by the capability scan.
function Test-PerlReads($a) {
  $n = $false
  for ($k = 0; $k -lt $a.Count; $k++) {
    $w = $a[$k]
    if ($w -eq '--' -or -not $w.StartsWith('-')) { break }
    if ($w -cmatch '^-[a-zA-Z0-9]*i') { return $false }
    if ($w -cmatch '^-[a-zA-Z0-9]*n') { $n = $true }
    if ($w -cmatch '^-[a-zA-Z0-9]*[eE]$') { $k++ }
  }
  return $n
}

# Each loop body command that takes a loop's variable, with each word of the loop's list in its place, as nested text
# read in full mode in the folder its command runs in. The text is read again without the call's context, so the
# loop's variables stay as written ($f) and can be found.
function Add-LoopTexts($rt) {
  $raw = Read-ShellText $rt.cmd 'bash' $null
  $vars = @{}
  for ($k = 0; $k -lt $raw.parts.Count; $k++) {
    $p = $raw.parts[$k]
    if ($p -is [string]) { continue }
    $ws = @((Convert-SimpleCommand $p 'bash' $rt.rules).words)
    $i = Find-ProgramIndex $ws
    if ($i -lt 0) { continue }
    $name = Get-ProgramName ([string]$ws[$i])
    if ($name -in 'for', 'select' -and $i + 2 -lt $ws.Count -and [string]$ws[$i + 2] -eq 'in') { $vars[[string]$ws[$i + 1]] = Get-LoopWords $ws ($i + 3); continue }
    if ($vars.Count -eq 0 -or (Test-ReaderCall $ws $i $name)) { continue }
    $b = if ($rt.before.ContainsKey($k)) { $rt.before[$k] } else { $rt.st }
    foreach ($v in $vars.Keys) { Add-LoopBody $rt $ws $v $vars[$v] $b }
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

# One body command with each of a variable's words in place of $v and ${v}.
function Add-LoopBody($rt, $ws, [string]$v, $list, $b) {
  $rx = New-Object Text.RegularExpressions.Regex(('\$(?:' + [regex]::Escape($v) + '(?!\w)|\{' + [regex]::Escape($v) + '\})'), [Text.RegularExpressions.RegexOptions]::CultureInvariant)
  $uses = $false
  foreach ($w in $ws) { if ($rx.IsMatch([string]$w)) { $uses = $true; break } }
  if (-not $uses) { return }
  foreach ($lw in $list) {
    $sub = [System.Collections.ArrayList]::new()
    foreach ($w in $ws) { [void]$sub.Add($rx.Replace([string]$w, $lw.Replace('$', '$$'))) }
    [void]$rt.nested.Add(@{ text = (Join-QuotedWords $sub); shell = 'bash'; mode = 'full'; cds = $b.cds; lost = [bool]$b.lost })
  }
}
