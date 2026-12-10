# Shell words: a command split into simple commands and words the way its shell will read it (bash or cmd here;
# PowerShell through its own parser, see psread.ps1 and pswalk.ps1). Quotes and escapes are taken off each word, redirections drop out with their targets, comments end where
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
  cmd = New-Regex ('\G(?:[ \t]+|\^\r?\n)*(?:(?<rd>\d?(?:>>|>&|<&|>|<))|(?<op>&&|\|\||[&|()\n]|\r\n?)' +
    '|(?<wd>(?:"[^"\r\n]*(?:"|(?=[\r\n])|$)|\^[\s\S]|[^\s"^&|()<>])+)|(?<bad>[\s\S]+)|$)')
}
# A word without these characters is already as its program receives it, and runs no text of its own.
$script:SpecialChars = @{ bash = [char[]]('''"\$`'); powershell = [char[]]('''"`$@' + [char]0x2018 + [char]0x2019 + [char]0x201A + [char]0x201B + [char]0x201C + [char]0x201D + [char]0x201E)
  cmd = [char[]]'"^%!' }
$script:InnerChars = [char[]]'$`'
# A bash word with none of these but double quotes, or none of these but single quotes, needs only its quotes taken off.
$script:DqOnlyChars = [char[]]'''\$`'
$script:SqOnlyChars = [char[]]'"\$`'
# Text run by the command itself in bash: $( ... ) and `...`.
$script:InnerRx = @{
  bash = New-Regex ('\$\((?<t>(?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)|`(?<t>(?:[^`\\]|\\[\s\S])*)`')
  cmd = $null
}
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
  if ($x.StartsWith('$(')) {
    if ($x -match '^\$\(\s*\)$') { return '' }
    $safe = Resolve-SafeCommand $x.Substring(2, $x.Length - 3).Trim() $ctx
    if ($null -ne $safe) { return $safe }
    return $script:ANY
  }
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

# A command substitution whose output the guard knows: $(pwd) is the folder it runs in, $(mktemp -d) a new empty
# temp folder, and $(git rev-parse --show-toplevel) the top of the working folder's repo when nothing in the command
# moves the folder first (TopOk, see Test-Command). $null for any other.
$script:PwdRx = New-Regex '^pwd(?:\s+-[LP])?$'
$script:MktempRx = New-Regex '^mktemp\s+(?:-q\s+)?(?:-d|--directory|-dq|-qd)(?:\s+-q)?(?:\s+(?:-t|--tmpdir)\s+[\w.-]+)?$|^mktemp\s+-dt\s+[\w.-]+$'
$script:TopRx = New-Regex '^git\s+rev-parse\s+--show-toplevel$'
function Resolve-SafeCommand([string]$inner, $ctx) {
  if ($script:PwdRx.IsMatch($inner)) { return '.' }
  if ($script:MktempRx.IsMatch($inner)) {
    # TMPDIR set by the command itself moves where mktemp makes its folder.
    if (Test-Assigned $ctx 'TMPDIR') { return $null }
    $tmp = Get-EnvValue $ctx 'TMPDIR'; if (-not $tmp) { $tmp = [IO.Path]::GetTempPath() }
    return ($tmp.TrimEnd('\', '/') + '/tmp.' + [guid]::NewGuid().ToString('N').Substring(0, 10))
  }
  if ($script:TopRx.IsMatch($inner) -and $ctx['TopOk']) { $g = Get-GitInfo $ctx.Cwd $ctx; if ($g -and $g.top) { return [string]$g.top } }
  return $null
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
  $sb = [System.Text.StringBuilder]::new()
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
  $sb = [System.Text.StringBuilder]::new()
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
  $sb = [System.Text.StringBuilder]::new()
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
  $sb = [System.Text.StringBuilder]::new()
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
  $depth = 0; $open = -1; $cuts = [System.Collections.ArrayList]::new(); $i = 0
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
          $items = [System.Collections.ArrayList]::new(); $from = $open + 1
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
  $out = [System.Collections.ArrayList]::new()
  for ($v = $x; ($dir -gt 0 -and $v -le $y) -or ($dir -lt 0 -and $v -ge $y); $v += $dir * $step) {
    if ($out.Count -ge $script:BRACE_MAX) { [void]$out.Add($script:ANY); break }
    [void]$out.Add($(if ($isNum) { [string]$v } else { [string][char]$v }))
  }
  return , @($out)
}

# A raw bash word with its brace lists expanded, as raw words (at most BRACE_MAX). The words past the limit become
# one word the guard cannot know (ANY), so a limit never hides what runs.
function Expand-BashBraces([string]$raw) {
  $out = [System.Collections.ArrayList]::new()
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

# The bodies of the heredocs waiting at a line break, read from $pos; returns the position after the last. The shell
# runs each $( ) and backticks in the body of a heredoc whose delimiter is not quoted (<<EOF, not <<'EOF'), before the
# command it feeds: those are nested texts of that command.
function Read-HereDocs([string]$text, [int]$pos, $docs, $inputs, $nested = $null, [bool]$expands = $false) {
  foreach ($d in $docs) {
    $lines = [System.Collections.ArrayList]::new()
    while ($pos -lt $text.Length) {
      $nl = $text.IndexOf("`n", $pos)
      $line = if ($nl -lt 0) { $text.Substring($pos) } else { $text.Substring($pos, $nl - $pos) }
      $pos = if ($nl -lt 0) { $text.Length } else { $nl + 1 }
      $cmp = $line.TrimEnd("`r"); if ($d.strip) { $cmp = $cmp.TrimStart("`t") }
      if ($cmp -ceq $d.delim) { break }
      [void]$lines.Add($line.TrimEnd("`r"))
    }
    $body = $lines -join "`n"
    $inputs[$d.at] = @{ text = $body; kind = 'text' }
    if ($expands -and $d['expand'] -and $body.IndexOfAny($script:InnerChars) -ge 0) {
      foreach ($n in (Get-InnerTexts $body 'bash')) { [void]$nested.Add($n + @{ at = $d.at }) }
    }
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
  if ($shell -eq 'powershell') { return (Read-PsText $text $ctx) }
  if ($shell -eq 'bash' -and $text.IndexOf('(') -ge 0) { $text = $script:ExtGlobRx.Replace($text, '*') }
  $parts = [System.Collections.ArrayList]::new(); $nested = [System.Collections.ArrayList]::new()
  $writes = [System.Collections.ArrayList]::new(); $inputs = @{}; $quoted = @{}; $psubs = @{}; $calls = @{}; $unsure = $false
  $docs = [System.Collections.ArrayList]::new()
  $words = [System.Collections.ArrayList]::new(); $target = ''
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
      if ($words.Count -gt 0) { [void]$parts.Add(@($words)); $words = [System.Collections.ArrayList]::new() }
      [void]$parts.Add($op); $target = ''
      if ($docs.Count -gt 0 -and $op -match '\n') { $pos = Read-HereDocs $text $pos $docs $inputs $nested ($shell -eq 'bash') }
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
      if (-not $psubs.ContainsKey($parts.Count)) { $psubs[$parts.Count] = [System.Collections.ArrayList]::new() }
      [void]$psubs[$parts.Count].Add($inner)
      if ($target -eq 'r') { $inputs[$parts.Count] = @{ text = $null; kind = 'psub'; source = $inner } }
      if ($target) { $target = ''; continue }
      [void]$words.Add($script:ANY); continue
    }
    $wd = $g['wd']
    if (-not $wd.Success) { $wd = $g['bad'] }
    if (-not $wd.Success) { continue }
    $raw = $wd.Value
    if ($tilde -and $shell -eq 'bash' -and $raw.Length -gt 0 -and $raw[0] -eq '~') { $raw = Resolve-BashTilde $raw $ctx }
    if ($raw.IndexOfAny($script:InnerChars) -ge 0) { foreach ($n in (Get-InnerTexts $raw $shell)) { [void]$nested.Add($n + @{ at = $parts.Count }) } }
    if ($target) {
      $t = $target; $target = ''
      if ($t -eq 'w' -and $raw -notmatch '^(?:\d+|-)$') { [void]$writes.Add(@{ path = (ConvertFrom-ShellWord $raw $shell $ctx); at = $parts.Count }) }
      elseif ($t -eq 'h') { [void]$docs.Add(@{ at = $parts.Count; delim = ($raw -replace '[''"\\]', ''); strip = ($text.Substring(0, $wd.Index) -match '<<-\s*$'); expand = ($raw.IndexOfAny([char[]]'''"\') -lt 0) }) }
      elseif ($t -eq 's') { $inputs[$parts.Count] = @{ text = (ConvertFrom-ShellWord $raw $shell $ctx); kind = 'text' } }
      elseif ($t -eq 'r') { $inputs[$parts.Count] = @{ text = $null; kind = 'file'; path = (ConvertFrom-ShellWord $raw $shell $ctx) } }
      continue
    }
    if ($words.Count -eq 0 -and $raw.Length -gt 0 -and ('''"@' + [char]0x2018 + [char]0x201C).Contains([string]$raw[0])) { $quoted[$parts.Count] = $true }
    if ($g['bad'].Success) { [void]$words.Add(($raw -replace '["''\u2018\u2019\u201A\u201B\u201C\u201D\u201E]', '')); continue }
    if ($raw.IndexOfAny($special) -lt 0 -and -not ($shell -eq 'bash' -and $raw.IndexOf('{') -ge 0)) { [void]$words.Add($raw); continue }
    if ($shell -eq 'bash' -and $raw.IndexOf('{') -ge 0 -and ($raw.IndexOf(',') -ge 0 -or $raw.Contains('..'))) {
      foreach ($b in (Expand-BashBraces $raw)) { $v = ConvertFrom-ShellWord $b $shell $ctx; if ($v -ne '' -or $b -match '[''"]') { [void]$words.Add($v) } }
      continue
    }
    # A bash word whose only specials are double quotes (k="v 1") or only single quotes is its text without them.
    if ($shell -eq 'bash' -and $raw.IndexOf('{') -lt 0 -and $raw.IndexOfAny($script:DqOnlyChars) -lt 0) { [void]$words.Add($raw.Replace('"', '')); continue }
    if ($shell -eq 'bash' -and $raw.IndexOf('{') -lt 0 -and $raw.IndexOfAny($script:SqOnlyChars) -lt 0) { [void]$words.Add($raw.Replace("'", '')); continue }
    [void]$words.Add((ConvertFrom-ShellWord $raw $shell $ctx))
  }
  if ($docs.Count -gt 0) { foreach ($d in $docs) { $inputs[$d.at] = @{ text = ''; kind = 'text' } } }
  if ($words.Count -gt 0) { [void]$parts.Add(@($words)) }
  return @{ parts = $parts; nested = $nested; writes = $writes; inputs = $inputs; quoted = $quoted; psubs = $psubs; calls = $calls; unsure = $unsure }
}
