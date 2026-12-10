# Programs that run other text or move the folder: env (which can change the folder where the guard does not
# follow), shells started with a command string (bash -c, cmd /c, powershell -Command and
# -EncodedCommand) or fed one on stdin, and interpreters given code to run (python -c, node -e, perl -e, ruby -e,
# or code on stdin). Their text is judged as a command of its own, and no local check covers what it ships.

$script:ShellNames = @('bash', 'sh', 'zsh', 'dash', 'ksh', 'ash', 'fish')
$script:InterpreterRx = New-Regex '^(?:python[\d.]*|py|pythonw|node|nodejs|perl|ruby|php|[gmn]?awk)$'
$script:CmdRunRx = New-Regex '^/{1,2}[ckr](?<t>.*)$'
# A script word that is the program's own stdin: -, /dev/stdin, /dev/fd/N, /proc/self/fd/N or /proc/<pid>/fd/N (a
# heredoc or here-string may stand on any of those numbers).
$script:StdinDevRx = New-Regex '^(?:-|/dev/stdin|/dev/fd/\d+|/proc/(?:self|thread-self|\d+|\$\$|\uE0FE)/fd/\d+)$'
# PowerShell's own options that take a value (-ExecutionPolicy Bypass, -WindowStyle Hidden and the like).
$script:PsValueOptions = @('executionpolicy', 'windowstyle', 'version', 'inputformat', 'outputformat', 'psconsolefile', 'configurationname',
  'settingsfile', 'custompipename')
$script:PsShortNames = @{ 'ep' = 'executionpolicy'; 'ex' = 'executionpolicy'; 'w' = 'windowstyle'; 'v' = 'version'; 'if' = 'inputformat'
  'of' = 'outputformat'; 'wd' = 'workingdirectory'; 'c' = 'command'; 'e' = 'encodedcommand'; 'ec' = 'encodedcommand'; 'f' = 'file' }
$script:PsOptionRx = New-Regex '^[-/\u2013](?<n>[a-z]+)$'
# An interpreter's options: those that take the code next (python -c, -Ic; node -e, -p, -pe; perl -e, -ne; ruby -e),
# those with the code attached (-c"code", -e'code'), and those that take some other value.
$script:PyCodeRx = New-Object Text.RegularExpressions.Regex('^-[bBdEhiIOqsSuvx]*c(?<v>[\s\S]+)?$', [Text.RegularExpressions.RegexOptions]::CultureInvariant, $script:REGEX_TIMEOUT)
# A bare -p takes code only in node (node -p code): perl's and ruby's -p and -l are switches (perl -l -p -e code).
$script:CodeRx = New-Object Text.RegularExpressions.Regex('^-[a-zA-Z]*[eE]$|^-[eE](?<v>[\s\S]+)$|^--(?:eval|print)(?:=(?<v>[\s\S]*))?$',
  [Text.RegularExpressions.RegexOptions]::CultureInvariant, $script:REGEX_TIMEOUT)
# The options each language takes a separate value after (python -W ignore, -X utf8; node --input-type module;
# perl -I lib; ruby -I lib, -C dir). Every other option is a switch, so it never swallows the code option after it:
# python -I and -x, and perl -W, -X and -x, take no value. -m (python's module) ends the reading (see
# Read-InterpreterRun).
$script:InterpValueOptions = @{
  python = @('-m', '-W', '-X', '--check-hash-based-pycs')
  node = @('-r', '--require', '--import', '--loader', '--experimental-loader', '--input-type', '-C', '--conditions')
  perl = @('-I')
  ruby = @('-I', '-r', '-C', '-X', '-E', '--encoding')
  php = @('-c', '-z', '-t')
}
# A folder change in code (os.chdir, process.chdir, Dir.chdir, chdir(...)): what it runs after that is in a folder
# the guard cannot follow.
$script:CodeChdirRx = New-Regex '(?:^|[^\w])(?:chdir|cd)\s*\('
# A quoted string in code: each one is judged as a command too (os.system('git push origin main')).
$script:CodeStringRx = New-Regex '''((?:[^''\\\r\n]|\\.)*)''|"((?:[^"\\\r\n]|\\.)*)"'
# Where code joins two strings ('git pu' + 'sh', "a" . "b", 'a' 'b', `a` + `b`): the quotes and the + between them.
$script:CodeJoinRx = New-Regex '(?<q>[''"`])\s*[+.]?\s*\k<q>'
# Code that runs a program (os.system, subprocess, child_process, exec, spawn, system, qx) and builds text the guard
# cannot read: a format ('%s' % x, '{}'.format(x), f'{x}', `${x}`), a join, or a string joined with a name.
$script:CodeRunRx = New-Regex '\bos\.(?:system|popen|exec\w*|spawn\w*)|\bsubprocess\b|\bPopen\b|\bchild_process\b|\b(?:exec(?:Sync|File(?:Sync)?)?|spawn(?:Sync)?|system)\s*\(|\bqx\b|%x\('
$script:CodeBuildRx = New-Regex ('[''"`]\s*%\s*[^\s=]|\.format\s*\(|\b(?:[fF]|[rR][fF]|[fF][rR])[''"]|\$\{|\.join\s*\(' +
  '|[''"`]\s*\+\s*[A-Za-z_(]|[A-Za-z_)\]]\s*\+\s*[''"`]')

# A powershell.exe option's full name from its word (-c, -Com, -EncodedCommand, -wd), or '' for any other word.
function Get-PsOption([string]$w) {
  $m = $script:PsOptionRx.Match($w)
  if (-not $m.Success) { return '' }
  $n = $m.Groups['n'].Value.ToLowerInvariant()
  if ($script:PsShortNames.ContainsKey($n)) { return $script:PsShortNames[$n] }
  foreach ($full in @('command', 'encodedcommand', 'file', 'workingdirectory') + $script:PsValueOptions) { if ($full.StartsWith($n)) { return $full } }
  return 'switch'
}

# The texts one piece of code runs, with the strings it joins read as one ('git pu' + 'sh' as 'git push'): the code
# itself and a copy with its quotes, commas, brackets and statement ends as spaces (subprocess.run(['git','push',
# 'origin','main']) reads as git push origin main, a=['git','push']; run(a+['origin','main']) as git push ... origin
# main), both for what they would send, spend or ship; and each quoted string in it, as a command of its own, in a
# folder the guard cannot follow when the code changes folder.
function Get-CodeNested([string]$text, [string]$lang = '', [bool]$hasArgs = $false) {
  $moved = $script:CodeChdirRx.IsMatch($text)
  $code = $script:CodeJoinRx.Replace($text, '')
  $out = [System.Collections.ArrayList]::new()
  # A program run with text built at run time could be any program: judged as a command the guard cannot read.
  if ($script:CodeRunRx.IsMatch($code) -and $script:CodeBuildRx.IsMatch($code)) { [void]$out.Add(@{ text = $script:ANY; shell = 'bash'; mode = 'full' }) }
  [void]$out.Add(@{ text = $code; shell = 'bash'; mode = 'code' })
  [void]$out.Add(@{ text = ($code -replace '[''"`,\[\](){};\r\n]', ' '); shell = 'bash'; mode = 'code' })
  foreach ($m in $script:CodeStringRx.Matches($code)) {
    $s = if ($m.Groups[1].Success) { $m.Groups[1].Value } else { $m.Groups[2].Value }
    [void]$out.Add(@{ text = ($s -replace '\\(.)', '$1'); shell = 'bash'; mode = 'full'; moved = $moved })
  }
  # Last, so a send or spend the passes above name keeps its own reason: the capability scan reads the code as it is
  # written (see guard/capscan.ps1).
  [void]$out.Add(@{ text = $text; shell = 'bash'; mode = 'scan'; lang = $lang; args = $hasArgs })
  return , @($out)
}

# env [-i] [-u NAME] [-C DIR | --chdir DIR] [-S TEXT] [NAME=VALUE]... program: the program runs, in another folder after -C.
function Read-Env($words, [int]$i) {
  $j = $i + 1; $moved = $false; $keep = [System.Collections.ArrayList]::new(); $nested = [System.Collections.ArrayList]::new()
  while ($j -lt $words.Count) {
    $w = [string]$words[$j]
    if ($w -eq '--') { $j++; break }
    if ($w -cmatch '^(?:-[a-zA-Z]*C|--chdir)$') { $moved = $true; $j += 2; continue }
    if ($w -cmatch '^(?:-[a-zA-Z]*C.|--chdir=)') { $moved = $true; $j++; continue }
    if ($w -cmatch '^(?:-[a-zA-Z]*S|--split-string)$' -and $j + 1 -lt $words.Count) { [void]$nested.Add(@{ text = [string]$words[$j + 1]; shell = 'bash'; mode = 'full' }); $j = $words.Count; break }
    if ($w -cmatch '^(?:-[a-zA-Z]*S|--split-string=)(?<t>[\s\S]+)$') { [void]$nested.Add(@{ text = (@($Matches['t']) + (Get-WordsFrom $words ($j + 1))) -join ' '; shell = 'bash'; mode = 'full' }); $j = $words.Count; break }
    if ($w -cin '-u', '--unset') { $j += 2; continue }
    if ($w.StartsWith('-')) { $j++; continue }
    if ($script:AssignRx.IsMatch($w)) { [void]$keep.Add($w); $j++; continue }
    break
  }
  if ($nested.Count -gt 0) { return @{ words = $null; nested = @($nested); moved = $moved } }
  return @{ words = @((Get-WordsBefore $words $i) + @($keep) + (Get-WordsFrom $words $j)); nested = @(); moved = $moved }
}

# The words from $from on, joined with spaces, as a shell given them as its command line reads them.
function Join-RestWords($words, [int]$from) { return ((Get-WordsFrom $words $from) -join ' ') }

# bash -c 'text' (with options before it: -o pipefail, +o history, --rcfile x, -lc): the first word after the
# options runs as a bash command. With no -c and no script, or with -s, bash runs what it reads on stdin.
function Read-ShellRun($words, [int]$i) {
  $hasC = $false; $hasS = $false; $j = $i + 1
  for (; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    if ($w -eq '--' -or $w -eq '-') { $j++; break }
    if ($w -cmatch '^[-+][oO]$' -or $w -in '--rcfile', '--init-file') { $j++; continue }
    if ($w -cmatch '^-[a-zA-Z]+$') { if ($w.Contains('c')) { $hasC = $true }; if ($w.Contains('s')) { $hasS = $true }; continue }
    if ($w -cmatch '^\+[a-zA-Z]+$' -or $w.StartsWith('--')) { continue }
    break
  }
  if ($hasC) {
    if ($j -lt $words.Count) { return @{ words = $null; nested = @(@{ text = [string]$words[$j]; shell = 'bash'; mode = 'full' }) } }
    return @{ words = $null; nested = @() }
  }
  if ($hasS -or $j -ge $words.Count -or (Test-StdinScript ([string]$words[$j]))) { return @{ words = $null; nested = @(); stdin = @{ shell = 'bash'; mode = 'full' } } }
  return $null
}

# Whether a script word is text the program reads from its stdin: a stdin device, or a <( ) the guard read as ANY.
function Test-StdinScript([string]$w) { return ($w.Contains($script:ANY) -or $script:StdinDevRx.IsMatch($w)) }

# cmd /c text (or /k, /r, //c from Git Bash, with /d, /s and the like before it): the rest of the line runs as a
# cmd command. With no /c, cmd runs what it reads on stdin.
function Read-CmdRun($words, [int]$i) {
  for ($j = $i + 1; $j -lt $words.Count; $j++) {
    $m = $script:CmdRunRx.Match([string]$words[$j])
    if ($m.Success) {
      $text = (@($m.Groups['t'].Value) + (Get-WordsFrom $words ($j + 1)) | Where-Object { $_ -ne '' }) -join ' '
      return @{ words = $null; nested = @(@{ text = $text; shell = 'cmd'; mode = 'full' }) }
    }
    if (-not ([string]$words[$j]).StartsWith('/')) { return $null }
  }
  return @{ words = $null; nested = @(); stdin = @{ shell = 'cmd'; mode = 'full' } }
}

# The text an -EncodedCommand holds (base64 of UTF-16), or $null when it is not one.
function ConvertFrom-EncodedCommand([string]$b64) {
  try { return [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($b64)) } catch { return $null }
}

# powershell -Command text, -EncodedCommand base64, or a first word that is not an option: that text runs as a
# PowerShell command. -Command - (or no command at all) runs what it reads on stdin. -WorkingDirectory moves the
# folder; -File runs a script the guard cannot read.
function Read-PowerShellRun($words, [int]$i) {
  $moved = $false
  $stdin = @{ shell = 'powershell'; mode = 'full' }
  for ($j = $i + 1; $j -lt $words.Count; $j++) {
    $o = Get-PsOption ([string]$words[$j])
    if ($o -eq 'command') {
      $text = Join-RestWords $words ($j + 1)
      if ($text.Trim() -eq '-' -or -not $text.Trim()) { return @{ words = $null; nested = @(); moved = $moved; stdin = $stdin } }
      # Text built at run time (-c $s, -c "$(echo git) push") is text the guard cannot read.
      return @{ words = $null; nested = @(@{ text = $text; shell = 'powershell'; mode = 'full' }); moved = $moved; unsure = $text.Contains($script:ANY) }
    }
    if ($o -eq 'encodedcommand') {
      $raw = if ($j + 1 -lt $words.Count) { [string]$words[$j + 1] } else { '' }
      $text = if ($raw -and -not $raw.Contains($script:ANY)) { ConvertFrom-EncodedCommand $raw } else { $null }
      if (-not $text) { return @{ words = $null; nested = @(); moved = $moved; unsure = $true } }
      return @{ words = $null; nested = @(@{ text = $text; shell = 'powershell'; mode = 'full' }); moved = $moved; unsure = $text.Contains($script:ANY) }
    }
    if ($o -eq 'file') {
      if ($j + 1 -lt $words.Count -and [string]$words[$j + 1] -eq '-') { return @{ words = $null; nested = @(); moved = $moved; stdin = $stdin } }
      return @{ words = $null; nested = @(); moved = $moved }
    }
    if ($o -eq 'workingdirectory') { $moved = $true; $j++; continue }
    if ($script:PsValueOptions -contains $o) { $j++; continue }
    if ($o) { continue }
    if ([string]$words[$j] -eq '-') { return @{ words = $null; nested = @(); moved = $moved; stdin = $stdin } }
    $rest = Join-RestWords $words $j
    return @{ words = $null; nested = @(@{ text = $rest; shell = 'powershell'; mode = 'full' }); moved = $moved; unsure = $rest.Contains($script:ANY) }
  }
  return @{ words = $null; nested = @(); moved = $moved; stdin = $stdin }
}

# Code an interpreter loads with an option before its own code, written as code the capability scan reads with it:
# perl -M and -m (the whole value: -Mstrict;system(...) runs as use strict;system(...)), ruby -r, and node's -r,
# --require, --import, --loader and --experimental-loader. A value that is a plain module name or path loads that
# module; any other value (a data: URL) is code itself, and one the guard cannot decode (base64) is unread code.
$script:PerlModuleRx = New-Regex '^-(?:M-?|m)(?<v>[\s\S]+)$'
$script:RubyModuleRx = New-Object Text.RegularExpressions.Regex('^-r(?<v>[\w:./@-]+)$', [Text.RegularExpressions.RegexOptions]::CultureInvariant, $script:REGEX_TIMEOUT)
$script:NodeLoadOptions = @('-r', '--require', '--import', '--loader', '--experimental-loader')
$script:NodeLoadGluedRx = New-Object Text.RegularExpressions.Regex('^--(?:require|import|loader|experimental-loader)=(?<v>[\s\S]*)$', [Text.RegularExpressions.RegexOptions]::CultureInvariant, $script:REGEX_TIMEOUT)
$script:PlainModuleRx = New-Regex '^(?!data:)[\w@./\\:~+-]+$'
# php -B, -R and -E run code before, for and after each input line; -r runs it once.
$script:PhpCodeOptions = @('-r', '-B', '-R', '-E')
# php -d auto_prepend_file=FILE (auto_append_file) runs FILE before (after) the code: a data: URL there is code.
$script:PhpIniCodeRx = New-Regex '^\s*auto_(?:prepend|append)_file\s*=\s*(?<v>[\s\S]+)$'

# The code one option of an interpreter loads, or $null when the word is no such option. $next is the word after it.
function Get-LoadedCode([string]$w, [string]$next, [string]$lang) {
  if ($lang -eq 'perl') { $m = $script:PerlModuleRx.Match($w); if ($m.Success) { return @{ code = ('use ' + $m.Groups['v'].Value + ";`n"); used = 0 } }; return $null }
  if ($lang -eq 'ruby') { $m = $script:RubyModuleRx.Match($w); if ($m.Success) { return @{ code = ("require '" + $m.Groups['v'].Value + "';`n"); used = 0 } }; return $null }
  if ($lang -eq 'php') {
    if ($w -cnotmatch '^-d(?<v>[\s\S]*)$') { return $null }
    $glued = $Matches['v']
    return @{ code = (Get-PhpIniCode $(if ($glued) { $glued } else { $next })); used = $(if ($glued) { 0 } else { 1 }) }
  }
  if ($lang -ne 'node') { return $null }
  $m = $script:NodeLoadGluedRx.Match($w)
  if ($m.Success) { return @{ code = (ConvertTo-LoadedCode $m.Groups['v'].Value); used = 0 } }
  if ($script:NodeLoadOptions -ccontains $w) { return @{ code = (ConvertTo-LoadedCode $next); used = 1 } }
  return $null
}

# The code a php -d setting loads (auto_prepend_file or auto_append_file given a data: URL), ANY when it cannot be
# decoded, '' for any other setting (a file named there was there before the command, and is not read).
function Get-PhpIniCode([string]$v) {
  $m = $script:PhpIniCodeRx.Match($v)
  if (-not $m.Success) { return '' }
  $f = $m.Groups['v'].Value.Trim().Trim('"', "'")
  if ($f -notmatch '^data:') { return '' }
  return (ConvertTo-LoadedCode $f)
}

# A module node loads: require('name') for a plain name or path, the code of a data: URL, or ANY for code it cannot read.
function ConvertTo-LoadedCode([string]$v) {
  if ($script:PlainModuleRx.IsMatch($v)) { return "require('$v');`n" }
  if ($v -match '^data:[^,]*;base64,') { return $script:ANY }
  if ($v -match '^data:[^,]*,(?<c>[\s\S]*)$') { try { return [Uri]::UnescapeDataString($Matches['c']) + "`n" } catch { return $script:ANY } }
  return $v + "`n"
}

# The code word of a code option (-c code, -e code, -ecode, --eval=code), or $null when the word is none: @{ code; used }.
function Get-CodeOption([string]$w, [string]$next, [bool]$isPython, [string]$lang, [bool]$hasNext) {
  # php -r'code' (and -B, -R, -E): the code glued to its option.
  if ($lang -eq 'php' -and $w -cmatch '^-[rBRE](?<v>[\s\S]+)$') { return @{ code = $Matches['v']; used = 0 } }
  # An option whose glued value ends in e (ruby -rtime, perl -Mautodie, -ie, -Fe) is no code option.
  if ($lang -in 'perl', 'ruby' -and (Test-GluedValueGroup $w $lang)) { return $null }
  $m = if ($isPython) { $script:PyCodeRx.Match($w) }
  elseif (($lang -eq 'php' -and $script:PhpCodeOptions -ccontains $w) -or ($lang -eq 'node' -and $w -ceq '-p')) { $script:CodeRx.Match('-e') }
  else { $script:CodeRx.Match($w) }
  if (-not $m.Success) { return $null }
  if ($m.Groups['v'].Success) { return @{ code = $m.Groups['v'].Value; used = 0 } }
  if (-not $hasNext) { return @{ code = $null; used = 0 } }
  return @{ code = $next; used = 1 }
}

# The letters of perl's and ruby's short options that take the rest of their word as a value (perl -Mmod, -Idir,
# -i.bak, -F:, -xdir, -C; ruby -rlib, -Idir, -Cdir, -Eenc, -xdir, -F:, -i.bak), those that take only digits (perl -l0,
# -0777; ruby -W2, -T1, -0), and ruby's -K, which takes one letter (-Ke is EUC, not code).
$script:GluedRestLetters = @{ perl = 'IMmiFxC'; ruby = 'rICExFi' }
$script:GluedDigitLetters = @{ perl = 'l0'; ruby = 'WT0' }

# Whether a short-option group's last e belongs to a value glued to an earlier letter (see GluedRestLetters).
function Test-GluedValueGroup([string]$w, [string]$lang) {
  if ($w -cnotmatch '^-[a-zA-Z0-9]' -or $w.StartsWith('--') -or -not $w.EndsWith('e', [StringComparison]::OrdinalIgnoreCase)) { return $false }
  $rest = $script:GluedRestLetters[$lang]; $digits = $script:GluedDigitLetters[$lang]; $last = $w.Length - 1
  for ($k = 1; $k -lt $last; $k++) {
    $c = $w[$k]
    if ($rest.IndexOf($c) -ge 0) { return $true }
    if ($lang -eq 'ruby' -and $c -ceq 'K') { if ($k + 1 -eq $last) { return $true }; $k++; continue }
    if ($lang -eq 'perl' -and $c -ceq 'd' -and $w[$k + 1] -eq ':') { return $true }
    if ($digits.IndexOf($c) -ge 0) { while ($k + 1 -lt $last -and [char]::IsDigit($w[$k + 1])) { $k++ } }
  }
  return $false
}

# python -c code (-Ic, -c"code"), node -e or -p code (--eval=code), perl -e code (-ne, -e'code', more than one),
# ruby -e code, php -r, -B, -R and -E: every piece of code the options give is judged together (see Get-CodeNested),
# with the code loaded by -M, -r or --import. Words after the code are its arguments. With - or no script at all,
# the interpreter runs the code it reads on stdin; with a script file, it runs that file, which is not read.
function Read-InterpreterRun($words, [int]$i, [string]$name) {
  $isPython = $name.StartsWith('py')
  $lang = Get-CodeLang $name
  $code = [System.Text.StringBuilder]::new(); $taken = [System.Collections.ArrayList]::new(); $found = $false; $unread = $false
  for ($j = $i + 1; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]; $has = $j + 1 -lt $words.Count
    $next = if ($has) { [string]$words[$j + 1] } else { '' }
    $o = Get-CodeOption $w $next $isPython $lang $has
    if ($o) {
      if ($null -eq $o.code) { return $null }
      [void]$code.Append($o.code).Append("`n"); [void]$taken.Add($o.code); $found = $true; $j += $o.used
      if ($isPython) { $j++; break }
      continue
    }
    $l = Get-LoadedCode $w $next $lang
    if ($l) { if ($l.code -eq $script:ANY) { $unread = $true } else { [void]$code.Append($l.code) }; $j += $l.used; continue }
    if ($script:InterpValueOptions.ContainsKey($lang) -and $script:InterpValueOptions[$lang] -ccontains $w) {
      if ($w -ceq '-m') { return $null }
      $j++; continue
    }
    if ($found -or -not $w.StartsWith('-') -or (Test-StdinScript $w)) { break }
  }
  if ($found) { return @{ words = $null; nested = (Get-CodeNested $code.ToString() $lang ($j -lt $words.Count)); taken = @($taken); unsure = $unread } }
  if ($j -lt $words.Count -and -not (Test-StdinScript ([string]$words[$j]))) { return (Get-ScriptRun $words $j $lang $code $unread) }
  $r = New-CodeStdin $lang $code.ToString()
  $r['unsure'] = $unread
  return $r
}

# An interpreter given a script file, which is not read (see the threat model): the code its options load first (perl
# -M, node --import, php -d auto_prepend_file) is judged all the same. When the word taken for the script may be the
# value of an option the reader does not know (node --title x -e code), the guard cannot tell which runs. Python's and
# perl's options are all known.
function Get-ScriptRun($words, [int]$j, [string]$lang, $code, [bool]$unread) {
  if ($unread -or ($lang -notin 'python', 'perl' -and (Test-CodeAfterValue $words $j $lang))) { return @{ words = $null; nested = @(); unsure = $true } }
  if ($code.Length -eq 0) { return $null }
  $list = Get-CodeNested $code.ToString() $lang
  return @{ words = $null; nested = $list }
}

# Whether the word at $j follows an option that may take it as its value, and a code option comes after it.
function Test-CodeAfterValue($words, [int]$j, [string]$lang) {
  if ($j -lt 1) { return $false }
  $prev = [string]$words[$j - 1]
  if (-not $prev.StartsWith('-') -or $prev.Contains('=') -or $prev -eq '-' -or $prev -eq '--') { return $false }
  for ($k = $j + 1; $k -lt $words.Count; $k++) { if (Get-CodeOption ([string]$words[$k]) 'x' $false $lang $true) { return $true } }
  return $false
}

# An interpreter that runs the code it reads on stdin. Code it loads first (perl -M, node --import) is judged too.
function New-CodeStdin([string]$lang, [string]$loaded = '') {
  $r = @{ words = $null; nested = @(); stdin = @{ shell = 'bash'; mode = 'code'; lang = $lang } }
  if ($loaded) { $r.nested = (Get-CodeNested $loaded $lang) }
  return $r
}

# bun -e, --eval, -p or --print CODE, and deno eval [-p] CODE or deno repl --eval CODE: the code runs as node's does
# (see Get-CodeNested). bun - , bun run - and deno run ... - run the code they read on stdin. Anything else (bun run
# build, bun x, bun install, deno run file.ts) runs as written.
function Read-JsRuntime($words, [int]$i, [string]$name) {
  $code = [System.Collections.ArrayList]::new(); $sub = ''; $stdin = $false
  for ($j = $i + 1; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    if ($w -cin '-e', '--eval', '-p', '--print') { if ($j + 1 -lt $words.Count) { $j++; [void]$code.Add([string]$words[$j]) }; continue }
    if ($w -cmatch '^--(?:eval|print)=(?<v>[\s\S]*)$') { [void]$code.Add($Matches['v']); continue }
    if ($w -eq '-') { $stdin = $true; continue }
    if ($w.StartsWith('-')) { continue }
    if (-not $sub) { $sub = $w.ToLowerInvariant(); if ($name -eq 'bun' -and $sub -ne 'run') { break }; continue }
    # deno eval CODE: every word after eval that is no option is read as its code.
    if ($name -eq 'deno' -and $sub -eq 'eval') { [void]$code.Add($w); continue }
    if ($name -eq 'bun' -or $sub -ne 'run') { break }
  }
  if ($code.Count -gt 0) { return @{ words = $null; nested = (Get-CodeNested ($code -join "`n") 'node'); taken = @($code) } }
  if ($stdin) { return (New-CodeStdin 'node') }
  return $null
}

# A shell or an interpreter given text to run, read by its kind; $null for any other program.
function Read-NestedProgram($words, [int]$i, [string]$name) {
  if ($script:ShellNames -contains $name) { return (Read-ShellRun $words $i) }
  if ($name -eq 'cmd') { return (Read-CmdRun $words $i) }
  if ($name -in 'powershell', 'pwsh', 'powershell_ise') { return (Read-PowerShellRun $words $i) }
  if ($name -match '^[gmn]?awk$') { return (Read-AwkRun $words $i) }
  if ($script:InterpreterRx.IsMatch($name)) { return (Read-InterpreterRun $words $i $name) }
  return $null
}

# awk's program is its first word after the options (-F x, -v a=b); with -f it comes from a file, which is not read.
function Read-AwkRun($words, [int]$i) {
  for ($j = $i + 1; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    if ($w -ceq '-f' -or $w -like '--file*' -or $w -clike '-f?*') { return $null }
    if ($w -ceq '-F' -or $w -ceq '-v' -or $w -ceq '--assign' -or $w -ceq '--field-separator') { $j++; continue }
    if ($w -eq '--') { continue }
    if ($w.StartsWith('-') -and $w.Length -gt 1) { continue }
    return @{ words = $null; nested = (Get-CodeNested $w 'awk') }
  }
  return $null
}
