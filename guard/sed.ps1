# sed: what its scripts write and run, read as GNU sed reads them. A script is each -e (--expression) value, or the
# first word that is no option when none is given; -f (--file) names a file of script. The w and W commands and the
# s///w flag write the file they name (to the end of the line, the space after w optional); the e command runs its
# text as a shell command, and e with no text and the s///e flag run the pattern space, which the guard cannot read.
# A script this reader does not parse leaves the guard unsure (R1).

# Commands that take nothing after them.
$script:SedPlainCommands = '{=dDgGhHnNpPxzF'
# The s command's flags besides w and e (and a number).
$script:SedFlagChars = 'gpiImM'

# The scripts and script files one sed command is given (its words after sed): @{ scripts; files }.
function Get-SedSources($args2) {
  $scripts = [System.Collections.ArrayList]::new(); $files = [System.Collections.ArrayList]::new(); $first = $null; $opts = $true
  for ($k = 0; $k -lt $args2.Count; $k++) {
    $w = [string]$args2[$k]
    if ($opts -and $w -eq '--') { $opts = $false; continue }
    $o = if ($opts) { Read-SedOption $w } else { $null }
    if ($null -eq $o) { if ($null -eq $first) { $first = $w }; continue }
    if (-not $o.kind) { continue }
    $v = $o.v
    if ($null -eq $v) { if ($k + 1 -ge $args2.Count) { continue }; $k++; $v = [string]$args2[$k] }
    if ($o.kind -eq 'e') { [void]$scripts.Add($v) } elseif ($o.kind -eq 'f') { [void]$files.Add($v) }
  }
  if ($scripts.Count -eq 0 -and $files.Count -eq 0 -and $null -ne $first) { [void]$scripts.Add($first) }
  return @{ scripts = @($scripts); files = @($files) }
}

# One word read as a sed option: $null for an operand, else @{ kind; v }: kind e (a script), f (a script file), l (a
# line length) or '' (a switch); v the value inside the word, or $null when it is the next word. A long option may be
# any unambiguous start of its name (--expr=...), as getopt reads it.
function Read-SedOption([string]$w) {
  if (-not $w.StartsWith('-') -or $w -eq '-') { return $null }
  if (-not $w.StartsWith('--')) { return (Read-SedShortGroup $w) }
  $eq = $w.IndexOf('=')
  $n = if ($eq -ge 0) { $w.Substring(2, $eq - 2) } else { $w.Substring(2) }
  $v = if ($eq -ge 0) { $w.Substring($eq + 1) } else { $null }
  if ($n.Length -ge 1 -and 'expression'.StartsWith($n)) { return @{ kind = 'e'; v = $v } }
  if ($n.Length -ge 2 -and 'file'.StartsWith($n)) { return @{ kind = 'f'; v = $v } }
  if ($n.Length -ge 1 -and 'line-length'.StartsWith($n)) { return @{ kind = 'l'; v = $v } }
  return @{ kind = ''; v = $null }
}

# A short option group (-n, -ne SCRIPT, -nfFILE, -i.bak, -l5): e, f and l take the rest of the group or the next word;
# i takes the rest of the group as its suffix (so -ie is -i with the suffix e).
function Read-SedShortGroup([string]$w) {
  for ($q = 1; $q -lt $w.Length; $q++) {
    $ch = [string]$w[$q]
    if ($ch -ceq 'i') { break }
    if ($ch -ceq 'e' -or $ch -ceq 'f' -or $ch -ceq 'l') {
      $rest = $w.Substring($q + 1)
      return @{ kind = $ch; v = $(if ($rest) { $rest } else { $null }) }
    }
  }
  return @{ kind = ''; v = $null }
}

# What one sed script does: @{ writes; runs; unsure }. writes holds the files its w and W commands and s///w flags
# name, runs the text of each e command; unsure says it runs its pattern space (e alone, s///e) or holds what this
# reader does not parse.
function Read-SedScript([string]$s) {
  $r = @{ writes = [System.Collections.ArrayList]::new(); runs = [System.Collections.ArrayList]::new(); unsure = $false }
  $p = 0; $n = $s.Length
  while ($p -lt $n) {
    $ch = $s[$p]
    if ([char]::IsWhiteSpace($ch) -or $ch -eq ';' -or $ch -eq '}') { $p++; continue }
    if ($ch -eq '#') { $p = Get-SedLineEnd $s $p; continue }
    $p = Skip-SedAddresses $s $p
    if ($p -ge 0) { $p = Skip-SedBlanks $s $p }
    if ($p -ge 0 -and $p -lt $n -and $s[$p] -eq '!') { $p = Skip-SedBlanks $s ($p + 1) }
    if ($p -ge 0 -and $p -lt $n) { $p = Read-SedCommand $s $p $r } else { $p = -1 }
    if ($p -lt 0) { $r.unsure = $true; return $r }
  }
  return $r
}

# One command at $p (its address already read). Returns where the next command may start, or -1 when it cannot be read.
function Read-SedCommand([string]$s, [int]$p, $r) {
  $c = [string]$s[$p]; $p++
  if ($script:SedPlainCommands.Contains($c)) { return $p }
  if ($c -ceq 'w' -or $c -ceq 'W') { return (Add-SedFile $s $p $r) }
  if ($c -ceq 'r' -or $c -ceq 'R') { return (Get-SedLineEnd $s $p) }
  if ($c -ceq 'e') {
    $end = Skip-SedText $s $p
    $t = $s.Substring($p, $end - $p).Trim()
    if ($t) { [void]$r.runs.Add($t) } else { $r.unsure = $true }
    return $end
  }
  if ('aic'.Contains($c)) { return (Skip-SedText $s $p) }
  if ($c -ceq 's') { return (Read-SedSubst $s $p $r) }
  if ($c -ceq 'y') { if ($p -ge $s.Length) { return -1 }; $q = Skip-SedDelimited $s ($p + 1) $s[$p]; if ($q -lt 0) { return -1 }; return (Skip-SedDelimited $s $q $s[$p]) }
  if ('btT:v'.Contains($c)) { return (Skip-SedLabel $s $p) }
  if ('qQlL'.Contains($c)) { $p = Skip-SedBlanks $s $p; while ($p -lt $s.Length -and [char]::IsDigit($s[$p])) { $p++ }; return $p }
  return -1
}

# s/regex/replacement/flags with any delimiter: w FILE among the flags writes FILE; e runs the pattern space. Any
# other character after the flags but a space, ;, } or # is an error sed stops on, read as unsure.
function Read-SedSubst([string]$s, [int]$p, $r) {
  if ($p -ge $s.Length -or $s[$p] -eq "`n" -or $s[$p] -eq '\') { return -1 }
  $d = $s[$p]
  $p = Skip-SedRegex $s ($p + 1) $d
  if ($p -ge 0) { $p = Skip-SedDelimited $s $p $d }
  if ($p -lt 0) { return -1 }
  while ($p -lt $s.Length) {
    $f = [string]$s[$p]
    if ($f -ceq 'w') { return (Add-SedFile $s ($p + 1) $r) }
    if ($f -ceq 'e') { $r.unsure = $true }
    elseif (-not ($script:SedFlagChars.Contains($f) -or [char]::IsDigit($s[$p]))) { break }
    $p++
  }
  if ($p -lt $s.Length -and -not ([char]::IsWhiteSpace($s[$p]) -or ';}#'.Contains([string]$s[$p]))) { return -1 }
  return $p
}

# The file name after w or W (spaces before it skipped), to the end of the line. -1 when there is none.
function Add-SedFile([string]$s, [int]$p, $r) {
  $p = Skip-SedBlanks $s $p
  $end = Get-SedLineEnd $s $p
  $f = $s.Substring($p, $end - $p).Trim()
  if (-not $f) { return -1 }
  [void]$r.writes.Add($f)
  return $end
}

# Past one address or a range (1, $, /re/, \%re%, first~step, 0,/re/, addr,+N, addr,~N), with GNU's I and M after a
# regex. An expansion the guard cannot read stands for an address. -1 when a regex is never closed.
function Skip-SedAddresses([string]$s, [int]$p) {
  $p = Skip-SedAddress $s $p
  if ($p -lt 0) { return -1 }
  $q = Skip-SedBlanks $s $p
  if ($q -ge $s.Length -or $s[$q] -ne ',') { return $p }
  $q = Skip-SedBlanks $s ($q + 1)
  if ($q -lt $s.Length -and ($s[$q] -eq '+' -or $s[$q] -eq '~')) { $q++; while ($q -lt $s.Length -and [char]::IsDigit($s[$q])) { $q++ }; return $q }
  return (Skip-SedAddress $s $q)
}

function Skip-SedAddress([string]$s, [int]$p) {
  if ($p -ge $s.Length) { return $p }
  $ch = $s[$p]
  if ($ch -eq '/' -or $ch -eq '\') {
    if ($ch -eq '\') { $p++; if ($p -ge $s.Length) { return -1 } }
    $p = Skip-SedRegex $s ($p + 1) $s[$p]
    while ($p -ge 0 -and $p -lt $s.Length -and ($s[$p] -ceq 'I' -or $s[$p] -ceq 'M')) { $p++ }
    return $p
  }
  if ($ch -eq '$') { return $p + 1 }
  while ($p -lt $s.Length -and ([char]::IsDigit($s[$p]) -or $s[$p] -eq '~' -or $s[$p] -eq [char]0xE0FF -or $s[$p] -eq [char]0xE0FE)) { $p++ }
  return $p
}

# Past a part closed by the delimiter $d (a backslash takes the next character as it is); -1 when it is never closed
# or a line ends inside it. The replacement of s and the parts of y are read so.
function Skip-SedDelimited([string]$s, [int]$p, [char]$d) {
  while ($p -lt $s.Length) {
    $ch = $s[$p]
    if ($ch -eq '\') { $p += 2; continue }
    if ($ch -ceq $d) { return $p + 1 }
    if ($ch -eq "`n") { return -1 }
    $p++
  }
  return -1
}

# Past a regex closed by the delimiter $d, as GNU sed reads one: the delimiter inside a bracket expression ([/]) does
# not close it.
function Skip-SedRegex([string]$s, [int]$p, [char]$d) {
  while ($p -lt $s.Length) {
    $ch = $s[$p]
    if ($ch -eq '\') { $p += 2; continue }
    if ($ch -ceq $d) { return $p + 1 }
    if ($ch -eq "`n") { return -1 }
    if ($ch -eq '[') { $p = Skip-SedBracket $s ($p + 1); if ($p -lt 0) { return -1 }; continue }
    $p++
  }
  return -1
}

# Past a bracket expression from just after its [: a ] first (or after ^) is one of its characters, [:class:], [.x.]
# and [=x=] are read whole, and a backslash is a character like any other.
function Skip-SedBracket([string]$s, [int]$p) {
  if ($p -lt $s.Length -and $s[$p] -eq '^') { $p++ }
  if ($p -lt $s.Length -and $s[$p] -eq ']') { $p++ }
  while ($p -lt $s.Length) {
    $ch = $s[$p]
    if ($ch -eq ']') { return $p + 1 }
    if ($ch -eq "`n") { return -1 }
    if ($ch -eq '[' -and $p + 1 -lt $s.Length -and ':.='.Contains([string]$s[$p + 1])) {
      $close = $s.IndexOf([string]$s[$p + 1] + ']', $p + 2)
      if ($close -lt 0) { return -1 }
      $p = $close + 2; continue
    }
    $p++
  }
  return -1
}

# Past the text of a, i, c or e: to the end of the line, a line that ends in a backslash going on to the next.
function Skip-SedText([string]$s, [int]$p) {
  while ($p -lt $s.Length) {
    $e = $s.IndexOf("`n", $p)
    if ($e -lt 0) { return $s.Length }
    if ($e -gt $p -and $s[$e - 1] -eq '\') { $p = $e + 1; continue }
    return $e
  }
  return $s.Length
}

# Past a label (b, t, T, : and v): to a space, a ; or the end of the line.
function Skip-SedLabel([string]$s, [int]$p) {
  $p = Skip-SedBlanks $s $p
  while ($p -lt $s.Length -and -not [char]::IsWhiteSpace($s[$p]) -and $s[$p] -ne ';') { $p++ }
  return $p
}

function Skip-SedBlanks([string]$s, [int]$p) {
  while ($p -lt $s.Length -and ($s[$p] -eq ' ' -or $s[$p] -eq "`t")) { $p++ }
  return $p
}

function Get-SedLineEnd([string]$s, [int]$p) {
  $e = $s.IndexOf("`n", $p)
  if ($e -lt 0) { return $s.Length }
  return $e
}

# What one sed command runs and writes beyond its words' own reading (see Add-SedWrites in guard/writes.ps1): the text
# of each e command as a nested shell text, and each script it reads from stdin (-f -, -f /dev/stdin, -f <( )), read
# as sed reads it. A script file the same command writes, or one the guard cannot name, leaves it unsure; a script
# file that was there before the command is not read.
function Add-SedRuns($rt, $c, [int]$i, [int]$k) {
  $src = Get-SedSources (Get-WordsFrom $c.words ($i + 1))
  foreach ($s in $src.scripts) { Add-SedEffects $rt (Read-SedScript ([string]$s)) $false }
  foreach ($f in $src.files) {
    $f = [string]$f
    if ($script:StdinDevRx.IsMatch($f) -or ($f.Contains($script:ANY) -and $rt.read.psubs.ContainsKey($k))) {
      $in = Get-StdinText $rt.read $k $rt.prev $rt.shell $rt.rules $rt.ctx
      if ($in.unsure) { $rt.unsure = $true } elseif ($in.text) { Add-SedEffects $rt (Read-SedScript ([string]$in.text)) $true }
      continue
    }
    if ($f.Contains($script:ANY)) { $rt.unsure = $true; continue }
    if (-not (Test-WrittenHere $rt $f)) { continue }
    # A script the same command wrote with text the guard can read is read as sed reads it.
    $known = Get-WroteText $rt $f
    if ($null -eq $known) { $rt.unsure = $true } else { Add-SedEffects $rt (Read-SedScript $known) $true }
  }
}

# One script's effects: its e commands as nested shell texts, unsure when it runs its pattern space or could not be
# read, and (for a script the words do not show) the files it writes.
function Add-SedEffects($rt, $read, [bool]$withWrites) {
  if ($read.unsure) { $rt.unsure = $true }
  foreach ($t in $read.runs) { [void]$rt.nested.Add(@{ text = [string]$t; shell = 'bash'; mode = 'full'; cds = $rt.st.cds; lost = $rt.st.lost }) }
  if (-not $withWrites) { return }
  foreach ($w in $read.writes) {
    [void]$rt.writes.Add(@{ path = [string]$w; reach = $false; literal = $false; cds = $rt.st.cds; lost = $rt.st.lost; ix = $rt.sb.Length; drives = $rt.drives; after = $rt.after })
  }
}
