# Shell words: a command split into simple commands and words the way its shell will read it (bash, PowerShell or
# cmd). Quotes and escapes are taken off each word, redirections drop out with their targets, comments end where
# their shell ends them, and the text inside $( ), backticks and the like is kept aside to be judged on its own.

# One token at a time, after any spaces: a comment, a redirection, an operator between commands, a word, or (an
# unclosed quote) the rest of the text as one word. Every pattern reads each character once, so a long command stays quick.
$script:SubRx = '\$\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)'
$script:SQ = '[''\u2018\u2019\u201A\u201B]'
$script:DQ = '["\u201C\u201D\u201E]'
$script:TokenRx = @{
  bash = New-Regex ('\G(?:[ \t]+|\\\r?\n)*(?:(?<cm>#[^\n]*)|(?<rd>(?:\d+|&)?(?:<<<|<<-?|<>|>>|>\||>&|<&|>|<))' +
    '|(?<op>&&|\|\||;;|[;&|()\n]|\r\n?)|(?<wd>(?:''[^'']*''|\$''(?:[^''\\]|\\[\s\S])*''|"(?:[^"\\]|\\[\s\S])*"|\\[\s\S]|' +
    $script:SubRx + '|`(?:[^`\\]|\\[\s\S])*`|[^\s''"\\;&|()<>`$]|\$)+)|(?<bad>[\s\S]+)|$)')
  powershell = New-Regex ('\G(?:[ \t,]+|`\r?\n)*(?:(?<cm><#[\s\S]*?(?:#>|$)|#[^\n]*)|(?<rd>[1-6*]?>>?(?:&[12])?|<)' +
    '|(?<op>&&|\|\||[;|(){}\n&]|\r\n?)|(?<wd>(?:' + $script:SQ + '(?:[^''\u2018\u2019\u201A\u201B]|' + $script:SQ + $script:SQ + ')*' + $script:SQ +
    '|' + $script:DQ + '(?:[^"\u201C\u201D\u201E`]|`[\s\S]|' + $script:DQ + $script:DQ + ')*' + $script:DQ + '|`[\s\S]|' + $script:SubRx +
    '|[^\s''"\u2018\u2019\u201A\u201B\u201C\u201D\u201E`;|(){}<>,&#]|(?<=[^\s;|(){}<>,&])#)+)|(?<bad>[\s\S]+)|$)')
  cmd = New-Regex ('\G(?:[ \t]+|\^\r?\n)*(?:(?<rd>\d?(?:>>|>&|<&|>|<))|(?<op>&&|\|\||[&|()\n]|\r\n?)' +
    '|(?<wd>(?:"[^"\r\n]*(?:"|(?=[\r\n])|$)|\^[\s\S]|[^\s"^&|()<>])+)|(?<bad>[\s\S]+)|$)')
}
# The pieces of one word, by shell: quoted parts, escapes, command substitutions and plain runs.
$script:PieceRx = @{
  bash = New-Regex ('''(?<s>[^'']*)''|\$''(?<c>(?:[^''\\]|\\[\s\S])*)''|"(?<d>(?:[^"\\]|\\[\s\S])*)"|\\(?<e>\r?\n|[\s\S])|(?<p>[^''"\\]+|[''"\\])')
  powershell = New-Regex ($script:SQ + '(?<s>(?:[^''\u2018\u2019\u201A\u201B]|' + $script:SQ + $script:SQ + ')*)' + $script:SQ + '|' + $script:DQ +
    '(?<d>(?:[^"\u201C\u201D\u201E`]|`[\s\S]|' + $script:DQ + $script:DQ + ')*)' + $script:DQ + '|`(?<e>[\s\S])|(?<p>[^''"\u2018\u2019\u201A\u201B\u201C\u201D\u201E`]+|[\s\S])')
  cmd = New-Regex ('"(?<s>[^"]*)"?|\^(?<e>[\s\S])|(?<p>[^"^]+)')
}
# A word without these characters is already as its program receives it, and runs no text of its own.
$script:QuoteChars = @{ bash = [char[]]('''"\'); powershell = [char[]]('''"`' + [char]0x2018 + [char]0x2019 + [char]0x201A + [char]0x201B + [char]0x201C + [char]0x201D + [char]0x201E); cmd = [char[]]'"^' }
$script:InnerChars = [char[]]'$`'
# Text run by the command itself: $( ... ) in bash and PowerShell, `...` in bash.
$script:InnerRx = @{
  bash = New-Regex ('\$\((?<t>(?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)|`(?<t>(?:[^`\\]|\\[\s\S])*)`')
  powershell = New-Regex '\$\((?<t>(?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)'
  cmd = $null
}
$script:BashDqEscRx = New-Regex '\\(\r?\n|[$`"\\])'
$script:PsEscapes = @{ 'n' = "`n"; 'r' = "`r"; 't' = "`t"; '0' = ''; 'a' = ''; 'b' = ''; 'f' = ''; 'v' = ''; 'e' = '' }

# One PowerShell backtick escape: `n, `t and the like become their character, any other the character itself.
function ConvertFrom-PsEscape([string]$c) {
  if ($script:PsEscapes.ContainsKey($c)) { return $script:PsEscapes[$c] }
  if ($c -match '^\r?\n$') { return '' }
  return $c
}

$script:PsEscRx = New-Regex '`([\s\S])'
$script:PsEscEval = [System.Text.RegularExpressions.MatchEvaluator]{ param($m) ConvertFrom-PsEscape $m.Groups[1].Value }
$script:BashDqEval = [System.Text.RegularExpressions.MatchEvaluator]{ param($m) $c = $m.Groups[1].Value; if ($c -match '\n') { '' } else { $c } }

function ConvertFrom-PsDouble([string]$s) {
  $t = $script:PsEscRx.Replace($s, $script:PsEscEval)
  return [regex]::Replace($t, '["\u201C\u201D\u201E]{2}', '"')
}

# Quotes with no escape inside come off in one step; anything else is read piece by piece.
$script:PlainQuoteRx = @{
  bash = New-Regex '''(?<s>[^'']*)''|"(?<s>[^"]*)"'
  powershell = New-Regex ('[''\u2018\u2019\u201A\u201B](?<s>[^''\u2018\u2019\u201A\u201B]*)[''\u2018\u2019\u201A\u201B]|["\u201C\u201D\u201E](?<s>[^"\u201C\u201D\u201E]*)["\u201C\u201D\u201E]')
  cmd = New-Regex '"(?<s>[^"]*)"?'
}
$script:EscapeLikeRx = @{
  bash = New-Regex '[\\]|\$'''
  powershell = New-Regex '`|[''\u2018\u2019\u201A\u201B]{2}|["\u201C\u201D\u201E]{2}'
  cmd = New-Regex '\^'
}

# A word's text as its program receives it: quotes off, escapes resolved.
function ConvertFrom-ShellWord([string]$raw, [string]$shell) {
  if (-not $script:EscapeLikeRx[$shell].IsMatch($raw)) { return $script:PlainQuoteRx[$shell].Replace($raw, '${s}') }
  $sb = New-Object System.Text.StringBuilder
  foreach ($m in $script:PieceRx[$shell].Matches($raw)) {
    $g = $m.Groups
    if ($g['s'].Success) { $v = $g['s'].Value; if ($shell -eq 'powershell') { $v = [regex]::Replace($v, '[''\u2018\u2019\u201A\u201B]{2}', "'") } }
    elseif ($g['c'].Success) { $v = [regex]::Replace($g['c'].Value, '\\([\s\S])', '$1') }
    elseif ($g['d'].Success) { $v = $(if ($shell -eq 'bash') { $script:BashDqEscRx.Replace($g['d'].Value, $script:BashDqEval) } else { ConvertFrom-PsDouble $g['d'].Value }) }
    elseif ($g['e'].Success) { $v = $(if ($shell -eq 'powershell') { ConvertFrom-PsEscape $g['e'].Value } elseif ($g['e'].Value -match '\n') { '' } else { $g['e'].Value }) }
    else { $v = $g['p'].Value }
    [void]$sb.Append($v)
  }
  return $sb.ToString()
}

# The commands that a word's $( ) or backticks run, each as @{ text; shell }.
function Get-InnerTexts([string]$raw, [string]$shell) {
  $rx = $script:InnerRx[$shell]
  if ($null -eq $rx -or $raw.IndexOfAny([char[]]'$`') -lt 0) { return , @() }
  return , @(foreach ($m in $rx.Matches($raw)) { @{ text = $m.Groups['t'].Value; shell = $shell } })
}

# Whether a redirection operator takes a target word after it (2>&1 in PowerShell does not).
function Test-NeedsTarget([string]$op, [string]$shell) {
  return -not ($shell -eq 'powershell' -and $op -match '&[12]$')
}

# The text read as one shell reads it. Returns @{ parts; nested; writes }: parts holds, in order, each simple
# command as a list of words and each operator between them as a string; nested holds the texts run inside words;
# writes holds each file a redirection writes, as @{ path; at }, at being the index in parts of its command.
function Read-ShellText([string]$text, [string]$shell) {
  $parts = New-Object System.Collections.ArrayList; $nested = New-Object System.Collections.ArrayList
  $writes = New-Object System.Collections.ArrayList
  $words = New-Object System.Collections.ArrayList; $target = ''
  $quotes = $script:QuoteChars[$shell]
  foreach ($m in $script:TokenRx[$shell].Matches($text)) {
    $g = $m.Groups; $wd = $g['wd']
    if (-not $wd.Success) { $wd = $g['bad'] }
    if ($wd.Success) {
      $raw = $wd.Value
      if ($raw.IndexOfAny($script:InnerChars) -ge 0) { foreach ($n in (Get-InnerTexts $raw $shell)) { [void]$nested.Add($n) } }
      if ($target) {
        if ($target -eq 'w' -and $raw -notmatch '^(?:\d+|-)$') { [void]$writes.Add(@{ path = (ConvertFrom-ShellWord $raw $shell); at = $parts.Count }) }
        $target = ''; continue
      }
      if ($g['bad'].Success) { [void]$words.Add(($raw -replace '["''\u2018\u2019\u201A\u201B\u201C\u201D\u201E]', '')) }
      elseif ($raw.IndexOfAny($quotes) -lt 0) { [void]$words.Add($raw) }
      else { [void]$words.Add((ConvertFrom-ShellWord $raw $shell)) }
      continue
    }
    if ($g['op'].Success) {
      if ($words.Count -gt 0) { [void]$parts.Add(@($words)); $words = New-Object System.Collections.ArrayList }
      [void]$parts.Add($g['op'].Value); $target = ''; continue
    }
    if ($g['rd'].Success) { $rd = $g['rd'].Value; $target = $(if (-not (Test-NeedsTarget $rd $shell)) { '' } elseif ($rd.Contains('>')) { 'w' } else { 'r' }) }
  }
  if ($words.Count -gt 0) { [void]$parts.Add(@($words)) }
  return @{ parts = $parts; nested = $nested; writes = $writes }
}

