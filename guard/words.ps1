# Shell words: a command split into simple commands and words the way its shell will read it (bash, PowerShell or
# cmd). Quotes and escapes are taken off each word, redirections drop out with their targets, comments end where
# their shell ends them, and the text inside $( ), backticks and the like is kept aside to be judged on its own.
# An expansion the guard can resolve (a variable of the call's own environment, $PWD, a brace list) is resolved;
# any other becomes ANY, text the guard cannot know, which the parts that read words treat as anything at all.

$script:ANY = [string][char]0xE0FF   # an expansion the guard cannot resolve: any text, slashes and spaces included
$script:NUM = [string][char]0xE0FE   # an expansion that holds no slash ($$, $?, $#, $((...)))
$script:PAREN = '\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)'
$script:SubRx = '\$' + $script:PAREN
$script:SQ = '[''\u2018\u2019\u201A\u201B]'
$script:DQ = '["\u201C\u201D\u201E]'
# One token at a time, after any spaces: a comment, a process substitution (bash), a redirection, an operator
# between commands, a word, or (an unclosed quote) the rest of the text as one word. Every pattern reads each
# character once, so a long command stays quick.
$script:TokenRx = @{
  bash = New-Regex ('\G(?:[ \t]+|\\\r?\n)*(?:(?<cm>#[^\n]*)|(?<ps>[<>]' + $script:PAREN + ')|(?<rd>(?:\d+|&)?(?:<<<|<<-?|<>|>>|>\||>&|<&|>|<))' +
    '|(?<op>&&|\|\||;;|[;&|()\n]|\r\n?)|(?<wd>(?:''[^'']*''|\$''(?:[^''\\]|\\[\s\S])*''|"(?:[^"\\]|\\[\s\S])*"|\\[\s\S]|' +
    $script:SubRx + '|\$\{[^}]*\}|`(?:[^`\\]|\\[\s\S])*`|[^\s''"\\;&|()<>`$]|\$)+)|(?<bad>[\s\S]+)|$)')
  powershell = New-Regex ('\G(?:[ \t,]+|`\r?\n)*(?:(?<cm><#[\s\S]*?(?:#>|$)|#[^\n]*)|(?<rd>[1-6*]?>>?(?:&[12])?|<)' +
    '|(?<op>&&|\|\||[;|(){}\n&]|\r\n?)|(?<wd>(?:' + $script:SQ + '(?:[^''\u2018\u2019\u201A\u201B]|' + $script:SQ + $script:SQ + ')*' + $script:SQ +
    '|' + $script:DQ + '(?:[^"\u201C\u201D\u201E`]|`[\s\S]|' + $script:DQ + $script:DQ + ')*' + $script:DQ + '|`[\s\S]|' + $script:SubRx +
    '|\$\{[^}]*\}|[^\s''"\u2018\u2019\u201A\u201B\u201C\u201D\u201E`;|(){}<>,&#]|(?<=[^\s;|(){}<>,&])#)+)|(?<bad>[\s\S]+)|$)')
  cmd = New-Regex ('\G(?:[ \t]+|\^\r?\n)*(?:(?<rd>\d?(?:>>|>&|<&|>|<))|(?<op>&&|\|\||[&|()\n]|\r\n?)' +
    '|(?<wd>(?:"[^"\r\n]*(?:"|(?=[\r\n])|$)|\^[\s\S]|[^\s"^&|()<>])+)|(?<bad>[\s\S]+)|$)')
}
# A word without these characters is already as its program receives it, and runs no text of its own.
$script:SpecialChars = @{ bash = [char[]]('''"\$`'); powershell = [char[]]('''"`$@' + [char]0x2018 + [char]0x2019 + [char]0x201A + [char]0x201B + [char]0x201C + [char]0x201D + [char]0x201E)
  cmd = [char[]]'"^%!' }
$script:InnerChars = [char[]]'$`'
# Text run by the command itself: $( ... ) in bash and PowerShell, `...` in bash.
$script:InnerRx = @{
  bash = New-Regex ('\$\((?<t>(?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)|`(?<t>(?:[^`\\]|\\[\s\S])*)`')
  powershell = New-Regex '\$\((?<t>(?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)'
  cmd = $null
}
# PowerShell keywords whose ( ) holds a condition or a list, not an argument.
$script:PsKeywords = @('if', 'elseif', 'while', 'switch', 'foreach', 'for', 'until', 'catch', 'function', 'filter', 'param', 'trap', 'data')
$script:PsEscapes = @{ 'n' = "`n"; 'r' = "`r"; 't' = "`t"; '0' = ''; 'a' = ''; 'b' = ''; 'f' = ''; 'v' = ''; 'e' = '' }

# ---------- expansions ----------

$script:BashExpand = '\$(?:\(\((?:[^()]|\([^()]*\))*\)\)|' + $script:PAREN + '|\{[^}]*\}|[A-Za-z_]\w*|[0-9@*#?$!-])|`(?:[^`\\]|\\[\s\S])*`'
$script:PsExpand = '\$(?:\{[^}]*\}|' + $script:PAREN + '|(?:env|global|script|local|private|variable):[A-Za-z_][\w]*|[A-Za-z_]\w*|[$?^_])'
$script:NumNames = @('RANDOM', 'SECONDS', 'LINENO', 'PPID', 'UID', 'EUID', 'BASHPID', 'SRANDOM', 'EPOCHSECONDS')

# Whether the command sets $name itself (see Get-AssignedNames): a bash X and PowerShell's env:X are one variable to
# the programs it starts, and * stands for a name the guard could not read. Get-VarValue, Resolve-PsExpansion and
# Resolve-CmdVars test the same inline, as they run for every variable.
function Test-Assigned($ctx, [string]$name) {
  $a = $ctx['Assigned']
  if (-not $a) { return $false }
  $other = if ($name.StartsWith('env:')) { $name.Substring(4) } else { 'env:' + $name }
  return ($a.ContainsKey($name) -or $a.ContainsKey($other) -or $a.ContainsKey('*'))
}

# A variable's value in the call's environment, or ANY: one the command sets itself, or one the guard cannot see.
function Get-VarValue([string]$name, $ctx, [string]$shell) {
  if ($null -eq $ctx) { return $null }
  $a = $ctx['Assigned']
  if ($a -and ($a.ContainsKey($name) -or $a.ContainsKey('env:' + $name) -or $a.ContainsKey('*'))) { return $script:ANY }
  if ($name -eq 'PWD') { return '.' }
  # The shell keeps these itself (the folder before the last cd, the pushd stack); the call's environment does not.
  if ($name -in 'OLDPWD', 'DIRSTACK') { return $script:ANY }
  if ($name -eq 'HOME' -and $shell -eq 'bash') { $h = Get-EnvValue $ctx 'HOME'; if (-not $h) { $h = Get-EnvValue $ctx 'USERPROFILE' }; if ($h) { return $h }; return $script:ANY }
  if ($script:NumNames -contains $name) { return $script:NUM }
  $v = $ctx.Env[$name]
  if ($null -eq $v) { return $script:ANY }
  return [string]$v
}

# One bash expansion ($NAME, ${NAME}, $(...), `...`, $((...)), $1, $?) as text, or as written when there is no context.
function Resolve-BashExpansion([string]$x, $ctx) {
  if ($null -eq $ctx) { return $x }
  if ($x.StartsWith('$((')) { return $script:NUM }
  if ($x.StartsWith('$(')) { if ($x -match '^\$\(\s*\)$') { return '' }; return $script:ANY }
  if ($x.StartsWith('`')) { if ($x -match '^`\s*`$') { return '' }; return $script:ANY }
  if ($x.StartsWith('${')) {
    $inner = $x.Substring(2, $x.Length - 3)
    if ($inner.StartsWith('#')) { return $script:NUM }
    if ($inner -match '^[A-Za-z_]\w*$') { return (Get-VarValue $inner $ctx 'bash') }
    return $script:ANY
  }
  $n = $x.Substring(1)
  if ($n -match '^[A-Za-z_]\w*$') { return (Get-VarValue $n $ctx 'bash') }
  if ($n -match '^[#?$!-]$') { return $script:NUM }
  return $script:ANY
}

# One PowerShell variable or subexpression as text: $env:NAME from the environment, $HOME, $PWD, $null, $true and
# $false; any other is ANY. As written when there is no context.
function Resolve-PsExpansion([string]$x, $ctx) {
  if ($null -eq $ctx) { return $x }
  if ($x.StartsWith('$(')) { if ($x -match '^\$\(\s*\)$') { return '' }; return $script:ANY }
  $n = if ($x.StartsWith('${')) { $x.Substring(2, $x.Length - 3) } else { $x.Substring(1) }
  if ($n -match '^env:(?<v>\w+)$') {
    $v = $Matches['v']; $a = $ctx['Assigned']
    if ($a -and ($a.ContainsKey('env:' + $v) -or $a.ContainsKey($v) -or $a.ContainsKey('*'))) { return $script:ANY }
    $e = $ctx.Env[$v]
    if ($null -eq $e) { return $script:ANY }
    return [string]$e
  }
  switch ($n.ToLowerInvariant()) {
    'home' { $h = Get-EnvValue $ctx 'USERPROFILE'; if ($h) { return $h }; return $script:ANY }
    'pwd' { return '.' }
    'null' { return '' }
    'true' { return 'True' }
    'false' { return 'False' }
  }
  return $script:ANY
}

# ---------- one word ----------

$script:BashPieceRx = New-Regex ('''(?<s>[^'']*)''|\$''(?<c>(?:[^''\\]|\\[\s\S])*)''|\$?"(?<d>(?:[^"\\]|\\[\s\S])*)"|\\(?<e>\r?\n|[\s\S])|(?<x>' +
  $script:BashExpand + ')|(?<p>[^''"\\$`]+|[\s\S])')
$script:BashDqRx = New-Regex ('\\(?<e>\r?\n|[$`"\\])|(?<x>' + $script:BashExpand + ')|(?<p>[^\\$`]+|[\s\S])')
$script:PsPieceRx = New-Regex ($script:SQ + '(?<s>(?:[^''\u2018\u2019\u201A\u201B]|' + $script:SQ + $script:SQ + ')*)' + $script:SQ + '|' + $script:DQ +
  '(?<d>(?:[^"\u201C\u201D\u201E`]|`[\s\S]|' + $script:DQ + $script:DQ + ')*)' + $script:DQ + '|`(?<e>[\s\S])|(?<x>' + $script:PsExpand + ')|(?<p>[^''"\u2018\u2019\u201A\u201B\u201C\u201D\u201E`$]+|[\s\S])')
$script:PsDqRx = New-Regex ('`(?<e>[\s\S])|(?<q>["\u201C\u201D\u201E]{2})|(?<x>' + $script:PsExpand + ')|(?<p>[^`$"\u201C\u201D\u201E]+|[\s\S])')
$script:CmdPieceRx = New-Regex '"(?<s>[^"]*)"?|\^(?<e>[\s\S])|(?<x>%[A-Za-z_][\w()]*(?::[^%]*)?%|![A-Za-z_][\w()]*(?::[^!]*)?!)|(?<p>[^"^%!]+|[\s\S])'
# %NAME%, and %NAME:~1,3% or %NAME:a=b% (a part of it, or it changed) and !NAME! (delayed expansion), which the
# guard does not work out.
$script:CmdVarRx = New-Regex '%(?<n>[A-Za-z_][\w()]*)(?<m>:[^%]*)?%|!(?<b>[A-Za-z_][\w()]*)(?::[^!]*)?!'
$script:HereStringRx = New-Regex '^@(?<q>[''"])[ \t]*\r?\n(?<b>[\s\S]*?)\r?\n[''"]@$'
# Bash's ANSI-C escapes in $'...'; case matters (\u and \U, \e and \E).
$script:AnsiRx = New-Object Text.RegularExpressions.Regex('\\(?:x(?<x>[0-9a-fA-F]{1,2})|u(?<u4>[0-9a-fA-F]{1,4})|U(?<u8>[0-9a-fA-F]{1,8})|(?<o>[0-7]{1,3})|c(?<k>[\s\S])|(?<n>[\s\S]))',
  [Text.RegularExpressions.RegexOptions]::CultureInvariant, $script:REGEX_TIMEOUT)
$script:AnsiNamed = New-Object 'System.Collections.Generic.Dictionary[string,string]'
# (No loop variable: a part runs in the scope of whoever loads the guard.)
@(@('a', 7), @('b', 8), @('e', 27), @('E', 27), @('f', 12), @('n', 10), @('r', 13), @('t', 9), @('v', 11), @('\', 92), @('''', 39), @('"', 34), @('?', 63)) |
  ForEach-Object { $script:AnsiNamed[$_[0]] = [string][char]$_[1] }
$script:AnsiEval = [Text.RegularExpressions.MatchEvaluator]{
  param($m)
  $g = $m.Groups
  try {
    if ($g['x'].Success) { return [string][char][Convert]::ToInt32($g['x'].Value, 16) }
    if ($g['u4'].Success) { return [string][char][Convert]::ToInt32($g['u4'].Value, 16) }
    if ($g['u8'].Success) { return [char]::ConvertFromUtf32([Convert]::ToInt32($g['u8'].Value, 16)) }
    if ($g['o'].Success) { return [string][char]([Convert]::ToInt32($g['o'].Value, 8) -band 255) }
    if ($g['k'].Success) { return [string][char]([int][char]([string]$g['k'].Value).ToUpperInvariant()[0] -band 31) }
  } catch { return $script:ANY }
  $c = $g['n'].Value
  if ($script:AnsiNamed.ContainsKey($c)) { return $script:AnsiNamed[$c] }
  return '\' + $c
}

function ConvertFrom-PsEscape([string]$c) {
  if ($script:PsEscapes.ContainsKey($c)) { return $script:PsEscapes[$c] }
  if ($c -match '^\r?\n$') { return '' }
  return $c
}

function ConvertFrom-BashWord([string]$raw, $ctx) {
  $sb = New-Object System.Text.StringBuilder
  foreach ($m in $script:BashPieceRx.Matches($raw)) {
    $g = $m.Groups
    if ($g['s'].Success) { [void]$sb.Append($g['s'].Value) }
    elseif ($g['c'].Success) { [void]$sb.Append($script:AnsiRx.Replace($g['c'].Value, $script:AnsiEval)) }
    elseif ($g['d'].Success) {
      foreach ($q in $script:BashDqRx.Matches($g['d'].Value)) {
        $h = $q.Groups
        if ($h['e'].Success) { if ($h['e'].Value -notmatch '\n') { [void]$sb.Append($h['e'].Value) } }
        elseif ($h['x'].Success) { [void]$sb.Append((Resolve-BashExpansion $h['x'].Value $ctx)) }
        else { [void]$sb.Append($h['p'].Value) }
      }
    }
    elseif ($g['e'].Success) { if ($g['e'].Value -notmatch '\n') { [void]$sb.Append($g['e'].Value) } }
    elseif ($g['x'].Success) { [void]$sb.Append((Resolve-BashExpansion $g['x'].Value $ctx)) }
    else { [void]$sb.Append($g['p'].Value) }
  }
  return $sb.ToString()
}

function ConvertFrom-PsDouble([string]$s, $ctx) {
  $sb = New-Object System.Text.StringBuilder
  foreach ($q in $script:PsDqRx.Matches($s)) {
    $h = $q.Groups
    if ($h['e'].Success) { [void]$sb.Append((ConvertFrom-PsEscape $h['e'].Value)) }
    elseif ($h['q'].Success) { [void]$sb.Append('"') }
    elseif ($h['x'].Success) { [void]$sb.Append((Resolve-PsExpansion $h['x'].Value $ctx)) }
    else { [void]$sb.Append($h['p'].Value) }
  }
  return $sb.ToString()
}

function ConvertFrom-PsWord([string]$raw, $ctx) {
  $here = $script:HereStringRx.Match($raw)
  if ($here.Success) { $b = $here.Groups['b'].Value; if ($here.Groups['q'].Value -eq '"') { return (ConvertFrom-PsDouble $b $ctx) }; return $b }
  # @name passes a hashtable or array of arguments (splatting): text the guard cannot see.
  if ($null -ne $ctx -and $raw -match '^@[A-Za-z_]\w*$') { return $script:ANY }
  $sb = New-Object System.Text.StringBuilder
  foreach ($m in $script:PsPieceRx.Matches($raw)) {
    $g = $m.Groups
    if ($g['s'].Success) { [void]$sb.Append([regex]::Replace($g['s'].Value, '[''\u2018\u2019\u201A\u201B]{2}', "'")) }
    elseif ($g['d'].Success) { [void]$sb.Append((ConvertFrom-PsDouble $g['d'].Value $ctx)) }
    elseif ($g['e'].Success) { [void]$sb.Append((ConvertFrom-PsEscape $g['e'].Value)) }
    elseif ($g['x'].Success) { [void]$sb.Append((Resolve-PsExpansion $g['x'].Value $ctx)) }
    else { [void]$sb.Append($g['p'].Value) }
  }
  return $sb.ToString()
}

# %NAME% from the environment (cmd expands it inside quotes too), or ANY, as when the command sets it.
function Resolve-CmdVars([string]$s, $ctx) {
  if ($null -eq $ctx -or $s.IndexOfAny([char[]]'%!') -lt 0) { return $s }
  return $script:CmdVarRx.Replace($s, [Text.RegularExpressions.MatchEvaluator]{ param($m)
      if (-not $m.Groups['n'].Success -or $m.Groups['m'].Success) { return $script:ANY }
      $n = $m.Groups['n'].Value; $a = $ctx['Assigned']
      if ($a -and ($a.ContainsKey($n) -or $a.ContainsKey('env:' + $n) -or $a.ContainsKey('*'))) { return $script:ANY }
      $v = $ctx.Env[$n]; if ($null -eq $v) { $script:ANY } else { [string]$v } })
}

function ConvertFrom-CmdWord([string]$raw, $ctx) {
  $sb = New-Object System.Text.StringBuilder
  foreach ($m in $script:CmdPieceRx.Matches($raw)) {
    $g = $m.Groups
    if ($g['s'].Success) { [void]$sb.Append((Resolve-CmdVars $g['s'].Value $ctx)) }
    elseif ($g['e'].Success) { [void]$sb.Append($g['e'].Value) }
    elseif ($g['x'].Success) { [void]$sb.Append((Resolve-CmdVars $g['x'].Value $ctx)) }
    else { [void]$sb.Append($g['p'].Value) }
  }
  return $sb.ToString()
}

# A word's text as its program receives it: quotes off, escapes resolved, expansions resolved or ANY.
function ConvertFrom-ShellWord([string]$raw, [string]$shell, $ctx = $null) {
  if ($raw.IndexOfAny($script:SpecialChars[$shell]) -lt 0) { return $raw }
  if ($shell -eq 'bash') { return (ConvertFrom-BashWord $raw $ctx) }
  if ($shell -eq 'powershell') { return (ConvertFrom-PsWord $raw $ctx) }
  return (ConvertFrom-CmdWord $raw $ctx)
}

# A bash word that starts with a tilde: ~+ is the folder now, ~- the one before (which the guard does not keep),
# ~N, ~+N and ~-N the pushd stack, ~name that user's home folder (this user's is ~).
$script:TildeRx = New-Regex '^~(?<n>[^/\s''"\\$`]+)(?=/|$)'
function Resolve-BashTilde([string]$raw, $ctx) {
  # ~ alone is $HOME, which the command may set itself.
  if ($raw -eq '~' -or $raw.StartsWith('~/')) { if (Test-Assigned $ctx 'HOME') { return $script:ANY + $raw.Substring(1) }; return $raw }
  $m = $script:TildeRx.Match($raw)
  if (-not $m.Success) { return $raw }
  $n = $m.Groups['n'].Value; $rest = $raw.Substring($m.Length)
  if ($n -eq '+') { return '.' + $rest }
  $me = Get-EnvValue $ctx 'USERNAME'
  if ($me -and $n.Equals($me, [StringComparison]::OrdinalIgnoreCase)) { return '~' + $rest }
  return $script:ANY + $rest
}

# An extended glob (extglob: @(a|b), +(x), *(x), ?(x), !(x)) as the * it can match. A ! group where a command
# starts is bash's ! before a subshell; a group with a space, a quote or an expansion in it is never read as one.
$script:ExtGlobRx = New-Regex '(?:[?*+@]|(?<!(?:^|[;&|(\n{]|\b(?:if|then|else|elif|do|while|until|time))[ \t]*)!)\([^()\s''"$`\\]*\)'

# ---------- bash brace lists ----------

$script:BRACE_MAX = 64

# Where the first brace list of a word is ({a,b} or {1..3}, outside quotes and not ${): @{ open; close; items }, or $null.
function Find-BraceList([string]$raw) {
  $depth = 0; $open = -1; $cuts = New-Object System.Collections.ArrayList; $i = 0
  while ($i -lt $raw.Length) {
    $c = $raw[$i]
    if ($c -eq '\') { $i += 2; continue }
    if ($c -eq "'") { $e = $raw.IndexOf("'", $i + 1); if ($e -lt 0) { return $null }; $i = $e + 1; continue }
    if ($c -eq '"') { $i++; while ($i -lt $raw.Length -and $raw[$i] -ne '"') { if ($raw[$i] -eq '\') { $i++ }; $i++ }; $i++; continue }
    if ($c -eq '$' -and $i + 1 -lt $raw.Length -and '{('.Contains([string]$raw[$i + 1])) { $e = $raw.IndexOf($(if ($raw[$i + 1] -eq '{') { '}' } else { ')' }), $i + 2); if ($e -lt 0) { return $null }; $i = $e + 1; continue }
    if ($c -eq '{') { if ($depth -eq 0) { $open = $i; $cuts.Clear() }; $depth++ }
    elseif ($c -eq ',' -and $depth -eq 1) { [void]$cuts.Add($i) }
    elseif ($c -eq '}' -and $depth -gt 0) {
      $depth--
      if ($depth -eq 0) {
        $body = $raw.Substring($open + 1, $i - $open - 1)
        if ($cuts.Count -gt 0) {
          $items = New-Object System.Collections.ArrayList; $from = $open + 1
          foreach ($k in $cuts) { [void]$items.Add($raw.Substring($from, $k - $from)); $from = $k + 1 }
          [void]$items.Add($raw.Substring($from, $i - $from))
          return @{ open = $open; close = $i; items = @($items) }
        }
        $r = [regex]::Match($body, '^(-?\d+|[A-Za-z])\.\.(-?\d+|[A-Za-z])(?:\.\.(-?\d+))?$')
        if ($r.Success) { $items = Get-BraceRange $r; if ($items) { return @{ open = $open; close = $i; items = $items } } }
      }
    }
    $i++
  }
  return $null
}

function Get-BraceRange($r) {
  $a = $r.Groups[1].Value; $b = $r.Groups[2].Value
  $step = if ($r.Groups[3].Success) { [Math]::Abs([int]$r.Groups[3].Value) } else { 1 }
  if ($step -eq 0) { $step = 1 }
  $isNum = ($a -match '^-?\d+$') -and ($b -match '^-?\d+$')
  if (-not $isNum -and ($a.Length -ne 1 -or $b.Length -ne 1 -or $a -match '\d' -or $b -match '\d')) { return $null }
  $x = if ($isNum) { [long]$a } else { [int][char]$a }; $y = if ($isNum) { [long]$b } else { [int][char]$b }
  $dir = if ($y -ge $x) { 1 } else { -1 }
  $out = New-Object System.Collections.ArrayList
  for ($v = $x; ($dir -gt 0 -and $v -le $y) -or ($dir -lt 0 -and $v -ge $y); $v += $dir * $step) {
    if ($out.Count -ge $script:BRACE_MAX) { [void]$out.Add($script:ANY); break }
    [void]$out.Add($(if ($isNum) { [string]$v } else { [string][char]$v }))
  }
  return , @($out)
}

# A raw bash word with its brace lists expanded, as raw words (at most BRACE_MAX). The words past the limit become
# one word the guard cannot know (ANY), so a limit never hides what runs.
function Expand-BashBraces([string]$raw) {
  $out = New-Object System.Collections.ArrayList
  $todo = New-Object System.Collections.Queue
  $todo.Enqueue($raw); $over = $false
  while ($todo.Count -gt 0) {
    $w = [string]$todo.Dequeue()
    $b = Find-BraceList $w
    if ($null -eq $b) { [void]$out.Add($w); if ($out.Count -ge $script:BRACE_MAX) { $over = $over -or $todo.Count -gt 0; break }; continue }
    foreach ($it in $b.items) { if ($todo.Count + $out.Count -lt $script:BRACE_MAX) { $todo.Enqueue($w.Substring(0, $b.open) + $it + $w.Substring($b.close + 1)) } else { $over = $true } }
  }
  if ($over) { [void]$out.Add($script:ANY) }
  return , @($out)
}

# ---------- PowerShell expressions as arguments ----------

# The index of the ) that closes the ( at $open, past quoted text, or -1.
function Find-CloseParen([string]$text, [int]$open) {
  $depth = 0
  for ($i = $open; $i -lt $text.Length; $i++) {
    $c = $text[$i]
    if ($c -eq '`') { $i++; continue }
    if ($c -eq "'") { $e = $text.IndexOf("'", $i + 1); if ($e -lt 0) { return -1 }; $i = $e; continue }
    if ($c -eq '"') { $i++; while ($i -lt $text.Length -and $text[$i] -ne '"') { if ($text[$i] -eq '`') { $i++ }; $i++ }; continue }
    if ($c -eq '(') { $depth++ } elseif ($c -eq ')') { $depth--; if ($depth -eq 0) { return $i } }
  }
  return -1
}

$script:PsLiteralRx = New-Regex ('^\s*(?:' + $script:SQ + '(?<s>(?:[^''\u2018\u2019\u201A\u201B]|' + $script:SQ + $script:SQ + ')*)' + $script:SQ + '|' + $script:DQ + '(?<d>[^"`$\u201C\u201D\u201E]*)' + $script:DQ + '|(?<b>[\w.:\\/-]+))\s*$')

# A literal PowerShell value ('text', "text" with nothing to expand, a bare word or number), or $null.
function Get-PsLiteral([string]$s) {
  $m = $script:PsLiteralRx.Match($s)
  if (-not $m.Success) { return $null }
  if ($m.Groups['s'].Success) { return [regex]::Replace($m.Groups['s'].Value, '[''\u2018\u2019\u201A\u201B]{2}', "'") }
  if ($m.Groups['d'].Success) { return $m.Groups['d'].Value }
  if ($m.Groups['b'].Value.StartsWith('$')) { return $null }
  return $m.Groups['b'].Value
}

# The pieces of a text split at commas or plus signs outside quotes and brackets.
function Split-PsTop([string]$s, [char]$sep) {
  $out = New-Object System.Collections.ArrayList; $depth = 0; $from = 0
  for ($i = 0; $i -lt $s.Length; $i++) {
    $c = $s[$i]
    if ($c -eq "'") { $e = $s.IndexOf("'", $i + 1); if ($e -lt 0) { break }; $i = $e; continue }
    if ($c -eq '"') { $i++; while ($i -lt $s.Length -and $s[$i] -ne '"') { $i++ }; continue }
    if ('([{'.Contains([string]$c)) { $depth++ } elseif (')]}'.Contains([string]$c)) { $depth-- }
    elseif ($c -eq $sep -and $depth -eq 0) { [void]$out.Add($s.Substring($from, $i - $from)); $from = $i + 1 }
  }
  [void]$out.Add($s.Substring($from))
  return , @($out)
}

# What a PowerShell expression in an argument or the program's place gives: @{ words; nested; unsure }. A literal
# array (@('a','b') or ('a','b')) gives its items, 'a'+'b' gives one word, (Get-Command git) gives git, Join-Path
# gives the joined path, [scriptblock]::Create('text') runs its text; anything else is ANY.
function ConvertFrom-PsExpression([string]$raw, $ctx) {
  $inner = $raw
  if ($inner.StartsWith('@')) { $inner = $inner.Substring(1) }
  $inner = $inner.Substring(1, $inner.Length - 2).Trim()
  $out = @{ words = @($script:ANY); nested = @(@{ text = $inner; shell = 'powershell'; mode = 'full' }); unsure = $false }
  $items = Split-PsTop $inner ([char]',')
  if ($items.Count -gt 1 -or $raw.StartsWith('@')) {
    $vals = @(foreach ($it in $items) { if ($it.Trim()) { $v = Get-PsLiteral $it; if ($null -eq $v) { $script:ANY } else { $v } } })
    $out.words = $vals
    return $out
  }
  $sum = Split-PsTop $inner ([char]'+')
  if ($sum.Count -gt 1) {
    $vals = @(foreach ($it in $sum) { Get-PsLiteral $it })
    if (@($vals | Where-Object { $null -eq $_ }).Count -eq 0) { $out.words = @($vals -join '') }
    return $out
  }
  $m = [regex]::Match($inner, '^\[(?:System\.)?Management\.Automation\.ScriptBlock\]::Create\((?<a>[\s\S]*)\)$|^\[scriptblock\]::Create\((?<a>[\s\S]*)\)$', 'IgnoreCase')
  if ($m.Success) {
    $text = Get-PsLiteral $m.Groups['a'].Value
    $out.words = @($script:ANY)
    if ($null -eq $text) { $out.unsure = $true } else { $out.nested = @($out.nested) + @(@{ text = $text; shell = 'powershell'; mode = 'full'; run = $true }) }
    return $out
  }
  $read = Read-ShellText $inner 'powershell' $ctx
  $cmds = @($read.parts | Where-Object { $_ -isnot [string] })
  if ($cmds.Count -eq 1) {
    $w = @($cmds[0])
    $name = ([string]$w[0]).ToLowerInvariant()
    $vals = @($w | Select-Object -Skip 1 | Where-Object { $_ -notmatch '^-(?:name|path|childpath)$' })
    if ($name -in 'get-command', 'gcm' -and $vals.Count -eq 1) { $out.words = @($vals[0]); return $out }
    if ($name -eq 'join-path' -and $vals.Count -ge 2) { $out.words = @(($vals | ForEach-Object { ([string]$_).TrimEnd('\', '/') }) -join '\'); return $out }
  }
  return $out
}

# ---------- reading a whole text ----------

# Whether a redirection operator takes a target word after it (2>&1 in PowerShell does not).
function Test-NeedsTarget([string]$op, [string]$shell) {
  return -not ($shell -eq 'powershell' -and $op -match '&[12]$')
}

# The commands that a word's $( ) or backticks run, each as @{ text; shell }.
function Get-InnerTexts([string]$raw, [string]$shell) {
  $rx = $script:InnerRx[$shell]
  if ($null -eq $rx -or $raw.IndexOfAny([char[]]'$`') -lt 0) { return , @() }
  return , @(foreach ($m in $rx.Matches($raw)) { @{ text = $m.Groups['t'].Value; shell = $shell; mode = 'full' } })
}

# The bodies of the heredocs waiting at a line break, read from $pos; returns the position after the last.
function Read-HereDocs([string]$text, [int]$pos, $docs, $inputs) {
  foreach ($d in $docs) {
    $lines = New-Object System.Collections.ArrayList
    while ($pos -lt $text.Length) {
      $nl = $text.IndexOf("`n", $pos)
      $line = if ($nl -lt 0) { $text.Substring($pos) } else { $text.Substring($pos, $nl - $pos) }
      $pos = if ($nl -lt 0) { $text.Length } else { $nl + 1 }
      $cmp = $line.TrimEnd("`r"); if ($d.strip) { $cmp = $cmp.TrimStart("`t") }
      if ($cmp -ceq $d.delim) { break }
      [void]$lines.Add($line.TrimEnd("`r"))
    }
    $inputs[$d.at] = @{ text = ($lines -join "`n"); kind = 'text' }
  }
  $docs.Clear()
  return $pos
}

# The text read as one shell reads it. Returns @{ parts; nested; writes; inputs; quoted; psubs; unsure }: parts holds,
# in order, each simple command as a list of words and each operator between them as a string; nested holds the
# texts run inside words (@{ text; shell; at; mode }); writes holds each file a redirection writes, as @{ path; at },
# at being the index in parts of its command; inputs holds, by command, what a heredoc, here-string or < gives it
# on stdin (@{ text; kind; source }); quoted marks commands whose first word was quoted; psubs holds, by command,
# the text of each <( ) it is given; calls marks PowerShell commands run with &; unsure says some expression could
# not be read. $ctx (optional) resolves expansions.
function Read-ShellText([string]$text, [string]$shell, $ctx = $null) {
  if ($shell -eq 'bash' -and $text.IndexOf('(') -ge 0) { $text = $script:ExtGlobRx.Replace($text, '*') }
  $parts = New-Object System.Collections.ArrayList; $nested = New-Object System.Collections.ArrayList
  $writes = New-Object System.Collections.ArrayList; $inputs = @{}; $quoted = @{}; $psubs = @{}; $calls = @{}; $unsure = $false
  $docs = New-Object System.Collections.ArrayList
  $words = New-Object System.Collections.ArrayList; $target = ''; $call = $false
  $special = $script:SpecialChars[$shell]; $rx = $script:TokenRx[$shell]; $pos = 0
  # Only a text with a ~ has a word that starts with one (read below for each word).
  $tilde = $null -ne $ctx -and $text.IndexOf('~') -ge 0
  while ($pos -lt $text.Length) {
    $m = $rx.Match($text, $pos)
    if (-not $m.Success -or $m.Length -eq 0) { break }
    $pos = $m.Index + $m.Length
    $g = $m.Groups
    if ($g['cm'].Success) { continue }
    if ($g['op'].Success) {
      $op = $g['op'].Value
      if ($shell -eq 'powershell' -and $op -eq '(' -and ($call -or ($words.Count -gt 0 -and $script:PsKeywords -notcontains ([string]$words[0]).ToLowerInvariant()))) {
        $open = $pos - 1; $close = Find-CloseParen $text $open
        if ($close -lt 0) { $close = $text.Length - 1; $unsure = $true }
        $raw = $text.Substring($open, $close - $open + 1); $pos = $close + 1
        $api = if ($words.Count -gt 0) { Get-PsRunApi ([string]$words[$words.Count - 1]) } else { '' }
        # (Get-Command git).Path, ('a','b')[0]: a member of the value, which the guard does not work out.
        $member = $script:PsMemberRx.Match($text, $pos); if ($member.Length -gt 0) { $pos += $member.Length }
        Add-ExprWord $raw $words $nested $parts.Count $ctx ([ref]$unsure) $api $member.Value
        $call = $false; continue
      }
      if ($shell -eq 'powershell' -and $op -eq '&' -and $words.Count -eq 0) { $call = $true; $calls[$parts.Count] = $true; continue }
      if ($words.Count -gt 0) { [void]$parts.Add(@($words)); $words = New-Object System.Collections.ArrayList }
      [void]$parts.Add($op); $target = ''; $call = $false
      if ($docs.Count -gt 0 -and $op -match '\n') { $pos = Read-HereDocs $text $pos $docs $inputs }
      continue
    }
    if ($g['rd'].Success) {
      $rd = $g['rd'].Value
      $target = $(if (-not (Test-NeedsTarget $rd $shell)) { '' } elseif ($rd -match '<<<$') { 's' } elseif ($rd -match '<<-?$') { 'h' } elseif ($rd.Contains('>')) { 'w' } else { 'r' })
      continue
    }
    if ($g['ps'].Success) {
      $inner = $g['ps'].Value.Substring(2, $g['ps'].Value.Length - 3)
      [void]$nested.Add(@{ text = $inner; shell = 'bash'; at = $parts.Count; mode = 'full' })
      if (-not $psubs.ContainsKey($parts.Count)) { $psubs[$parts.Count] = New-Object System.Collections.ArrayList }
      [void]$psubs[$parts.Count].Add($inner)
      if ($target -eq 'r') { $inputs[$parts.Count] = @{ text = $null; kind = 'psub'; source = $inner } }
      if ($target) { $target = ''; continue }
      [void]$words.Add($script:ANY); continue
    }
    $wd = $g['wd']
    if (-not $wd.Success) { $wd = $g['bad'] }
    if (-not $wd.Success) { continue }
    $raw = $wd.Value
    if ($tilde -and $raw.Length -gt 0 -and ($raw[0] -eq '~' -or ($shell -eq 'powershell' -and $raw.Length -gt 1 -and $raw[1] -eq '~' -and ($raw[0] -eq '"' -or $raw[0] -eq "'")))) {
      if ($shell -eq 'bash') { $raw = Resolve-BashTilde $raw $ctx }
      # PowerShell's ~ (quoted too) is its file system provider's Home, which (Get-PSProvider FileSystem).Home = moves.
      elseif ($shell -eq 'powershell' -and (Test-Assigned $ctx 'HOME')) { $raw = $script:ANY }
    }
    if ($raw.IndexOfAny($script:InnerChars) -ge 0) { foreach ($n in (Get-InnerTexts $raw $shell)) { [void]$nested.Add($n + @{ at = $parts.Count }) } }
    if ($target) {
      $t = $target; $target = ''
      if ($t -eq 'w' -and $raw -notmatch '^(?:\d+|-)$') { [void]$writes.Add(@{ path = (ConvertFrom-ShellWord $raw $shell $ctx); at = $parts.Count }) }
      elseif ($t -eq 'h') { [void]$docs.Add(@{ at = $parts.Count; delim = ($raw -replace '[''"\\]', ''); strip = ($text.Substring(0, $wd.Index) -match '<<-\s*$') }) }
      elseif ($t -eq 's') { $inputs[$parts.Count] = @{ text = (ConvertFrom-ShellWord $raw $shell $ctx); kind = 'text' } }
      elseif ($t -eq 'r') { $inputs[$parts.Count] = @{ text = $null; kind = 'file' } }
      continue
    }
    if ($words.Count -eq 0 -and $raw.Length -gt 0 -and ('''"@' + [char]0x2018 + [char]0x201C).Contains([string]$raw[0])) { $quoted[$parts.Count] = $true }
    if ($g['bad'].Success) { [void]$words.Add(($raw -replace '["''\u2018\u2019\u201A\u201B\u201C\u201D\u201E]', '')); continue }
    if ($shell -eq 'powershell' -and $raw -eq '--%') {
      $end = $text.IndexOfAny([char[]]"|`n", $pos); if ($end -lt 0) { $end = $text.Length }
      foreach ($a in (Split-ArgvText (Resolve-CmdVars $text.Substring($pos, $end - $pos) $ctx))) { [void]$words.Add($a) }
      $pos = $end; continue
    }
    if ($shell -eq 'powershell' -and $raw -eq '@' -and $pos -lt $text.Length -and $text[$pos] -eq '(') {
      $close = Find-CloseParen $text $pos
      if ($close -lt 0) { $close = $text.Length - 1; $unsure = $true }
      $expr = '@' + $text.Substring($pos, $close - $pos + 1); $pos = $close + 1
      Add-ExprWord $expr $words $nested $parts.Count $ctx ([ref]$unsure)
      continue
    }
    $call = $false
    if ($raw.IndexOfAny($special) -lt 0 -and -not ($shell -eq 'bash' -and $raw.IndexOf('{') -ge 0)) { [void]$words.Add($raw); continue }
    if ($shell -eq 'bash' -and $raw.IndexOf('{') -ge 0 -and ($raw.IndexOf(',') -ge 0 -or $raw.Contains('..'))) {
      foreach ($b in (Expand-BashBraces $raw)) { $v = ConvertFrom-ShellWord $b $shell $ctx; if ($v -ne '' -or $b -match '[''"]') { [void]$words.Add($v) } }
      continue
    }
    [void]$words.Add((ConvertFrom-ShellWord $raw $shell $ctx))
  }
  if ($docs.Count -gt 0) { foreach ($d in $docs) { $inputs[$d.at] = @{ text = ''; kind = 'text' } } }
  if ($words.Count -gt 0) { [void]$parts.Add(@($words)) }
  return @{ parts = $parts; nested = $nested; writes = $writes; inputs = $inputs; quoted = $quoted; psubs = $psubs; calls = $calls; unsure = $unsure }
}

# Adds a PowerShell expression as the words it gives (ANY and the member's name when a member of it follows), and
# its text as a nested command. When it holds the arguments of an API that runs text ($api script:
# [scriptblock]::Create, InvokeScript, AddScript and the like), its first argument runs too; one that builds a
# command word by word ($api command: AddCommand, AddArgument) leaves the guard unsure.
function Add-ExprWord([string]$raw, $words, $nested, [int]$at, $ctx, [ref]$unsure, [string]$api = '', [string]$member = '') {
  $e = ConvertFrom-PsExpression $raw $ctx
  if ($member) { [void]$words.Add($script:ANY + $member) } else { foreach ($w in $e.words) { [void]$words.Add($w) } }
  foreach ($n in $e.nested) { [void]$nested.Add($n + @{ at = $at }) }
  if ($e.unsure -or $api -eq 'command') { $unsure.Value = $true }
  if ($api -ne 'script') { return }
  $parts = Split-PsTop $raw.Substring(1, $raw.Length - 2) ([char]',')
  $text = if ($parts.Count -gt 0) { Get-PsLiteral ([string]$parts[0]) } else { $null }
  if ($null -eq $text) { $unsure.Value = $true } else { [void]$nested.Add(@{ text = $text; shell = 'powershell'; mode = 'full'; at = $at }) }
}

$script:PsMemberRx = New-Regex '\G(?:\.[A-Za-z_]\w*|::[A-Za-z_]\w*|\[[^\]\r\n]*\])+'
$script:PsScriptApiRx = New-Regex '(?:\[(?:System\.)?(?:Management\.Automation\.)?ScriptBlock\]::Create|\.(?:InvokeScript|NewScriptBlock|ExpandString|AddScript))$'
$script:PsCommandApiRx = New-Regex '\.(?:AddCommand|AddArgument|AddParameters?|AddStatement)$'

# What a word before ( calls: script (an API that runs its text), command (one that builds a command), or ''.
function Get-PsRunApi([string]$w) {
  if ($w.IndexOf('Script', [StringComparison]::OrdinalIgnoreCase) -ge 0 -or $w.IndexOf('String', [StringComparison]::OrdinalIgnoreCase) -ge 0) {
    if ($script:PsScriptApiRx.IsMatch($w)) { return 'script' }
  }
  if ($w.IndexOf('.Add', [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $script:PsCommandApiRx.IsMatch($w)) { return 'command' }
  return ''
}
