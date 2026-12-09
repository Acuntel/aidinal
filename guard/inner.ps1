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
$script:CodeRx = New-Object Text.RegularExpressions.Regex('^(?:-[a-zA-Z]*[eE]|-p|-[a-zA-Z]*p[a-zA-Z]*e)$|^-[eE](?<v>[\s\S]+)$|^--(?:eval|print)(?:=(?<v>[\s\S]*))?$',
  [Text.RegularExpressions.RegexOptions]::CultureInvariant, $script:REGEX_TIMEOUT)
$script:InterpValueOptions = @('-m', '-W', '-X', '-r', '--require', '-I', '--import', '--loader', '--input-type', '-x')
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
function Get-CodeNested([string]$text, [string]$lang = '') {
  $moved = $script:CodeChdirRx.IsMatch($text)
  $code = $script:CodeJoinRx.Replace($text, '')
  $out = New-Object System.Collections.ArrayList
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
  [void]$out.Add(@{ text = $text; shell = 'bash'; mode = 'scan'; lang = $lang })
  return , @($out)
}

# env [-i] [-u NAME] [-C DIR | --chdir DIR] [-S TEXT] [NAME=VALUE]... program: the program runs, in another folder after -C.
function Read-Env($words, [int]$i) {
  $j = $i + 1; $moved = $false; $keep = New-Object System.Collections.ArrayList; $nested = New-Object System.Collections.ArrayList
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
      return @{ words = $null; nested = @(@{ text = $text; shell = 'powershell'; mode = 'full' }); moved = $moved }
    }
    if ($o -eq 'encodedcommand') {
      $text = if ($j + 1 -lt $words.Count) { ConvertFrom-EncodedCommand ([string]$words[$j + 1]) } else { $null }
      $nested = if ($text) { @(@{ text = $text; shell = 'powershell'; mode = 'full' }) } else { @() }
      return @{ words = $null; nested = $nested; moved = $moved }
    }
    if ($o -eq 'file') {
      if ($j + 1 -lt $words.Count -and [string]$words[$j + 1] -eq '-') { return @{ words = $null; nested = @(); moved = $moved; stdin = $stdin } }
      return @{ words = $null; nested = @(); moved = $moved }
    }
    if ($o -eq 'workingdirectory') { $moved = $true; $j++; continue }
    if ($script:PsValueOptions -contains $o) { $j++; continue }
    if ($o) { continue }
    if ([string]$words[$j] -eq '-') { return @{ words = $null; nested = @(); moved = $moved; stdin = $stdin } }
    return @{ words = $null; nested = @(@{ text = (Join-RestWords $words $j); shell = 'powershell'; mode = 'full' }); moved = $moved }
  }
  return @{ words = $null; nested = @(); moved = $moved; stdin = $stdin }
}

# The modules an interpreter loads before the code (perl -MLWP::Simple, ruby -rnet/http, node -r x), written as the
# code that would load them, so the capability scan reads them with the code.
$script:ModuleOptionRx = New-Regex '^-(?:M-?|m)(?<v>[\w:./@-]+)|^-r(?<v>[\w:./@-]+)$'
function Get-ModuleCode($words, [int]$i, [int]$j, [string]$lang) {
  $out = ''
  for ($k = $i + 1; $k -lt $j; $k++) {
    $w = [string]$words[$k]
    $v = if (($w -ceq '-r' -or $w -ceq '--require') -and $k + 1 -lt $j) { [string]$words[$k + 1] } else { $m = $script:ModuleOptionRx.Match($w); if ($m.Success -and $lang -ne 'python') { $m.Groups['v'].Value } else { '' } }
    if (-not $v) { continue }
    $out += $(if ($lang -eq 'perl') { "use $v;`n" } else { "require '$v';`n" })
  }
  return $out
}

# python -c code (-Ic, -c"code"), node -e or -p code (--eval=code), perl -e code (-ne, -e'code'), ruby -e code: the
# code is judged (see Get-CodeNested). With - or no script at all, the interpreter runs the code it reads on stdin.
function Read-InterpreterRun($words, [int]$i, [string]$name) {
  $isPython = $name.StartsWith('py')
  $lang = Get-CodeLang $name
  $stdin = @{ words = $null; nested = @(); stdin = @{ shell = 'bash'; mode = 'code'; lang = $lang } }
  for ($j = $i + 1; $j -lt $words.Count; $j++) {
    $w = [string]$words[$j]
    $m = if ($isPython) { $script:PyCodeRx.Match($w) } elseif ($lang -eq 'php' -and $w -ceq '-r') { $script:CodeRx.Match('-e') } else { $script:CodeRx.Match($w) }
    if ($m.Success) {
      $code = if ($m.Groups['v'].Success) { $m.Groups['v'].Value } elseif ($j + 1 -lt $words.Count) { [string]$words[$j + 1] } else { $null }
      if ($null -eq $code) { return $null }
      return @{ words = $null; nested = (Get-CodeNested ((Get-ModuleCode $words $i $j $lang) + $code) $lang) }
    }
    if ($script:InterpValueOptions -ccontains $w) { if ($w -ceq '-m') { return $null }; $j++; continue }
    if (Test-StdinScript $w) { return $stdin }
    if (-not $w.StartsWith('-')) { return $null }
  }
  return $stdin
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
