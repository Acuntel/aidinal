# Programs that run other text or move the folder: env and wsl (which can change the folder where the guard
# does not follow), shells started with a command string (bash -c, cmd /c, powershell -Command and
# -EncodedCommand), and interpreters given code to run (python -c, node -e, perl -e, ruby -e). Their text is
# judged as a command of its own, and no local check covers what it ships.

$script:ShellNames = @('bash', 'sh', 'zsh', 'dash', 'ksh', 'ash', 'fish')
$script:InterpreterRx = New-Regex '^(?:python[\d.]*|py|pythonw|node|nodejs|perl|ruby)$'
$script:ShellFlagRx = New-Regex '^-[a-z]*c[a-z]*$'
$script:CmdRunRx = New-Regex '^/[ckr](?<t>.*)$'
# PowerShell's own options that take a value (-ExecutionPolicy Bypass, -WindowStyle Hidden and the like).
$script:PsValueOptions = @('executionpolicy', 'windowstyle', 'version', 'inputformat', 'outputformat', 'psconsolefile', 'configurationname',
  'settingsfile', 'custompipename')
$script:PsShortNames = @{ 'ep' = 'executionpolicy'; 'ex' = 'executionpolicy'; 'w' = 'windowstyle'; 'v' = 'version'; 'if' = 'inputformat'
  'of' = 'outputformat'; 'wd' = 'workingdirectory'; 'c' = 'command'; 'e' = 'encodedcommand'; 'ec' = 'encodedcommand'; 'f' = 'file' }
$script:PsOptionRx = New-Regex '^[-/\u2013](?<n>[a-z]+)$'
$script:CodeFlagRx = New-Regex '^(?:-[a-z]*[eE]|--eval|-p|--print|-[a-z]*p[a-z]*e)$'
# A powershell.exe option's full name from its word (-c, -Com, -EncodedCommand, -wd), or '' for any other word.
function Get-PsOption([string]$w) {
  $m = $script:PsOptionRx.Match($w)
  if (-not $m.Success) { return '' }
  $n = $m.Groups['n'].Value.ToLowerInvariant()
  if ($script:PsShortNames.ContainsKey($n)) { return $script:PsShortNames[$n] }
  foreach ($full in @('command', 'encodedcommand', 'file', 'workingdirectory') + $script:PsValueOptions) { if ($full.StartsWith($n)) { return $full } }
  return 'switch'
}

# A quoted string in code: each one is judged as a command too (os.system('git push origin main')).
$script:CodeStringRx = New-Regex '''((?:[^''\\\r\n]|\\.)*)''|"((?:[^"\\\r\n]|\\.)*)"'

# env [-i] [-u NAME] [-C DIR | --chdir DIR] [NAME=VALUE]... program: the program runs, in another folder after -C.
function Read-Env($words, [int]$i) {
  $j = $i + 1; $moved = $false; $keep = New-Object System.Collections.ArrayList; $nested = New-Object System.Collections.ArrayList
  while ($j -lt $words.Count) {
    $w = [string]$words[$j]
    if ($w -eq '--') { $j++; break }
    if ($w -cmatch '^(?:-[a-zA-Z]*C|--chdir)$') { $moved = $true; $j += 2; continue }
    if ($w -cmatch '^(?:-[a-zA-Z]*C.|--chdir=)') { $moved = $true; $j++; continue }
    if ($w -cmatch '^(?:-S|--split-string)$' -and $j + 1 -lt $words.Count) { [void]$nested.Add(@{ text = [string]$words[$j + 1]; shell = 'bash' }); $j += 2; continue }
    if ($w -cin '-u', '--unset') { $j += 2; continue }
    if ($w.StartsWith('-')) { if ($w -cmatch '^--split-string=(.*)$') { [void]$nested.Add(@{ text = $Matches[1]; shell = 'bash' }) }; $j++; continue }
    if ($script:AssignRx.IsMatch($w)) { [void]$keep.Add($w); $j++; continue }
    break
  }
  return @{ words = @((Get-WordsBefore $words $i) + @($keep) + (Get-WordsFrom $words $j)); nested = @($nested); moved = $moved }
}

# wsl [--cd DIR] [-d NAME] [-u USER] [-e | --exec | --] command: the command runs, in another folder after --cd.
function Read-Wsl($words, [int]$i) {
  $j = $i + 1; $moved = $false
  while ($j -lt $words.Count) {
    $w = ([string]$words[$j]).ToLowerInvariant()
    if ($w -in '--', '-e', '--exec') { $j++; break }
    if ($w -in '--cd', '-cd') { $moved = $true; $j += 2; continue }
    if ($w -in '-d', '--distribution', '-u', '--user', '--shell-type') { $j += 2; continue }
    if ($w.StartsWith('-')) { $j++; continue }
    break
  }
  if ($j -ge $words.Count) { return @{ words = $null; nested = @(); moved = $moved } }
  return @{ words = @((Get-WordsBefore $words $i) + (Get-WordsFrom $words $j)); nested = @(); moved = $moved }
}

# The words from $from on, joined with spaces, as a shell given them as its command line reads them.
function Join-RestWords($words, [int]$from) { return ((Get-WordsFrom $words $from) -join ' ') }

# bash -c 'text', sh -lc 'text' and the like: the text after the flag runs as a bash command.
function Read-ShellRun($words, [int]$i) {
  for ($j = $i + 1; $j -lt $words.Count - 1; $j++) {
    $w = [string]$words[$j]
    if ($script:ShellFlagRx.IsMatch($w) -and $w -cmatch 'c') { return @{ words = $null; nested = @(@{ text = [string]$words[$j + 1]; shell = 'bash' }) } }
    if (-not $w.StartsWith('-')) { return $null }
  }
  return $null
}

# cmd /c text (or /k, /r, with /d, /s and the like before it): the rest of the line runs as a cmd command.
function Read-CmdRun($words, [int]$i) {
  for ($j = $i + 1; $j -lt $words.Count; $j++) {
    $m = $script:CmdRunRx.Match([string]$words[$j])
    if ($m.Success) {
      $text = (@($m.Groups['t'].Value) + (Get-WordsFrom $words ($j + 1)) | Where-Object { $_ -ne '' }) -join ' '
      return @{ words = $null; nested = @(@{ text = $text; shell = 'cmd' }) }
    }
    if (-not ([string]$words[$j]).StartsWith('/')) { return $null }
  }
  return $null
}

# The text an -EncodedCommand holds (base64 of UTF-16), or $null when it is not one.
function ConvertFrom-EncodedCommand([string]$b64) {
  try { return [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String($b64)) } catch { return $null }
}

# powershell -Command text, -EncodedCommand base64, or a first word that is not an option: that text runs as a
# PowerShell command. -WorkingDirectory moves the folder; -File runs a script the guard cannot read.
function Read-PowerShellRun($words, [int]$i) {
  $moved = $false
  for ($j = $i + 1; $j -lt $words.Count; $j++) {
    $o = Get-PsOption ([string]$words[$j])
    if ($o -eq 'command') { return @{ words = $null; nested = @(@{ text = (Join-RestWords $words ($j + 1)); shell = 'powershell' }); moved = $moved } }
    if ($o -eq 'encodedcommand') {
      $text = if ($j + 1 -lt $words.Count) { ConvertFrom-EncodedCommand ([string]$words[$j + 1]) } else { $null }
      $nested = if ($text) { @(@{ text = $text; shell = 'powershell' }) } else { @() }
      return @{ words = $null; nested = $nested; moved = $moved }
    }
    if ($o -eq 'file') { return @{ words = $null; nested = @(); moved = $moved } }
    if ($o -eq 'workingdirectory') { $moved = $true; $j++; continue }
    if ($script:PsValueOptions -contains $o) { $j++; continue }
    if ($o) { continue }
    return @{ words = $null; nested = @(@{ text = (Join-RestWords $words $j); shell = 'powershell' }); moved = $moved }
  }
  return @{ words = $null; nested = @(); moved = $moved }
}

# python -c code, node -e (or -p, --eval, --print) code, perl -e code, ruby -e code: the code is judged as a
# command, and so is each quoted string in it.
function Read-InterpreterRun($words, [int]$i, [string]$name) {
  $isPython = $name.StartsWith('py')
  for ($j = $i + 1; $j -lt $words.Count - 1; $j++) {
    $w = [string]$words[$j]
    if (($isPython -and $w -ceq '-c') -or (-not $isPython -and $script:CodeFlagRx.IsMatch($w))) {
      $code = [string]$words[$j + 1]
      $nested = New-Object System.Collections.ArrayList
      [void]$nested.Add(@{ text = $code; shell = 'bash' })
      foreach ($m in $script:CodeStringRx.Matches($code)) {
        $s = if ($m.Groups[1].Success) { $m.Groups[1].Value } else { $m.Groups[2].Value }
        [void]$nested.Add(@{ text = ($s -replace '\\(.)', '$1'); shell = 'bash' })
      }
      return @{ words = $null; nested = @($nested) }
    }
    if (-not $w.StartsWith('-')) { return $null }
  }
  return $null
}

# A shell or an interpreter given text to run, read by its kind; $null for any other program.
function Read-NestedProgram($words, [int]$i, [string]$name) {
  if ($script:ShellNames -contains $name) { return (Read-ShellRun $words $i) }
  if ($name -eq 'cmd') { return (Read-CmdRun $words $i) }
  if ($name -in 'powershell', 'pwsh', 'powershell_ise') { return (Read-PowerShellRun $words $i) }
  if ($script:InterpreterRx.IsMatch($name)) { return (Read-InterpreterRun $words $i $name) }
  return $null
}
