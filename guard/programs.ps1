# Programs: each simple command read on its words. A package runner (npx, pnpm dlx, bunx) becomes the tool it
# runs, Start-Process becomes the program it starts, and the rule text is rebuilt from the words so the patterns
# in guard-rules.json see what the shell will run, however it was quoted or escaped.

# Words that may come before a program's name without changing which program runs.
$script:LeadWords = @('sudo', 'doas', 'command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'noglob', '!', '.', 'call', 'if', 'then', 'elif',
  'else', 'do', 'while', 'until', '{', '}')
$script:Runners = @('npx', 'bunx', 'pnpx')
$script:ProgramExtRx = New-Regex '\.(?:exe|cmd|bat|com|ps1)$'
$script:AssignRx = New-Regex '^[A-Za-z_][A-Za-z0-9_]*='
$script:StartNames = @('start-process', 'saps', 'start')
$script:StartParams = @('filepath', 'argumentlist', 'workingdirectory', 'verb', 'windowstyle', 'wait', 'passthru', 'nonewwindow', 'redirectstandardinput',
  'redirectstandardoutput', 'redirectstandarderror', 'credential', 'loaduserprofile', 'usenewenvironment', 'environment')
$script:StartSwitches = @('wait', 'passthru', 'nonewwindow', 'loaduserprofile', 'usenewenvironment')
$script:StartAliases = @{ 'args' = 'argumentlist'; 'path' = 'filepath'; 'pspath' = 'filepath'; 'lp' = 'filepath'; 'rso' = 'redirectstandardoutput'
  'rse' = 'redirectstandarderror'; 'rsi' = 'redirectstandardinput' }
$script:StartParamRx = New-Regex '^[-\u2013\u2014\u2015](?<n>[A-Za-z]+)(?<c>:(?<v>.*))?$'
$script:ArgvRx = New-Regex '(?:"[^"]*(?:"|$)|[^\s"])+'
# Between commands in the rule text: each operator as the old patterns read it.
$script:OpText = @{ '&&' = ' && '; '||' = ' || '; '|' = ' | '; '&' = ' & '; '(' = ' ( '; ')' = ' ) ' }
# A folder change the guard cannot follow (env -C, Start-Process -WorkingDirectory) is written into the rule text
# as popd, which moves the folder where no cd rule follows it, so no local check can cover what runs after it.
$script:UNFOLLOWED = 'popd ; '
# Characters that would read as quotes, operators or spaces in the rule text are written as private-use
# characters (U+E100 plus the character's code), so each word stays one word. Paths turn them back (Resolve-PathFrom).
$script:RuleCharRx = New-Regex '[\x00-\x20;&|()<>#''"`{}]'
$script:RuleCharEval = [System.Text.RegularExpressions.MatchEvaluator]{ param($m) [string][char](0xE100 + [int][char]$m.Value) }
$script:PlainCharRx = New-Regex '[\uE100-\uE17F]'
$script:PlainCharEval = [System.Text.RegularExpressions.MatchEvaluator]{ param($m) [string][char]([int][char]$m.Value - 0xE100) }

# A program's name as the rules read it: its file name, lower case, without .exe, .cmd, .bat, .com or .ps1.
function Get-ProgramName([string]$w) {
  $leaf = ($w -split '[\\/]')[-1]
  return $script:ProgramExtRx.Replace($leaf.ToLowerInvariant(), '')
}

# Where the program's name is among the words: after assignments and words such as sudo or exec. -1 when none.
function Find-ProgramIndex($words) {
  for ($i = 0; $i -lt $words.Count; $i++) {
    $w = [string]$words[$i]
    if ($script:AssignRx.IsMatch($w) -or $script:LeadWords -contains $w.ToLowerInvariant()) { continue }
    return $i
  }
  return -1
}

# The words from $from to the end, or none.
function Get-WordsFrom($words, [int]$from) {
  if ($from -ge $words.Count) { return , @() }
  return , @($words[$from..($words.Count - 1)])
}

# The words before $to, or none.
function Get-WordsBefore($words, [int]$to) {
  if ($to -le 0) { return , @() }
  return , @($words[0..($to - 1)])
}

# The tool a package runs as: its entry in ship.packages, or its own name without a version, a scope or -cli.
function Resolve-PackageTool([string]$spec, $rules) {
  $name = $spec.ToLowerInvariant()
  if ($name -match '^(@[^/@]+/[^@]+|[^@]+)') { $name = $Matches[1] }
  if ($rules.Ship.packages.ContainsKey($name)) { return $rules.Ship.packages[$name] }
  return (($name -split '/')[-1] -replace '-cli$', '')
}

# npx netlify-cli deploy runs netlify deploy; so do pnpm dlx, yarn dlx, bunx, pnpx and npm exec. Returns
# @{ words; nested } with the runner replaced by the tool, or $null when the program is not a runner.
function Read-PackageRunner($words, [int]$i, $rules) {
  $name = Get-ProgramName ([string]$words[$i]); $j = $i + 1
  $next = if ($j -lt $words.Count) { ([string]$words[$j]).ToLowerInvariant() } else { '' }
  $isRunner = ($script:Runners -contains $name) -or ($name -in 'pnpm', 'yarn' -and $next -eq 'dlx') -or ($name -eq 'npm' -and $next -in 'exec', 'x')
  if (-not $isRunner) { return $null }
  if ($script:Runners -notcontains $name) { $j++ }
  $nested = New-Object System.Collections.ArrayList
  while ($j -lt $words.Count -and ([string]$words[$j]).StartsWith('-')) {
    $o = ([string]$words[$j]).ToLowerInvariant()
    if ($o -eq '--') { $j++; break }
    if ($o -cin '-c', '--call' -and $j + 1 -lt $words.Count) { [void]$nested.Add(@{ text = [string]$words[$j + 1]; shell = 'bash' }); $j += 2; continue }
    if ($o -cin '-p', '--package') { $j += 2; continue }
    $j++
  }
  $head = Get-WordsBefore $words $i
  if ($j -ge $words.Count) { return @{ words = $head; nested = @($nested) } }
  $tool = Resolve-PackageTool ([string]$words[$j]) $rules
  return @{ words = @($head + @($tool) + (Get-WordsFrom $words ($j + 1))); nested = @($nested) }
}

# A Start-Process parameter's full name from any unambiguous start of it, or '' when the word is not one.
function Get-StartParam([string]$name) {
  $n = $name.ToLowerInvariant()
  if ($script:StartAliases.ContainsKey($n)) { return $script:StartAliases[$n] }
  if ($script:StartParams -contains $n) { return $n }
  $hits = @($script:StartParams | Where-Object { $_.StartsWith($n) })
  if ($hits.Count -eq 1) { return $hits[0] }
  return ''
}

# A command line split as a Windows program splits it: by spaces outside double quotes.
function Split-ArgvText([string]$s) {
  return , @(foreach ($m in $script:ArgvRx.Matches($s)) { $m.Value.Replace('"', '') })
}

# Start-Process git -ArgumentList 'push origin main' runs git push origin main. Returns @{ words; moved },
# where moved says -WorkingDirectory sends it to another folder.
function Read-StartProcess($words, [int]$i) {
  $named = @{}; $pos = New-Object System.Collections.ArrayList; $argv = New-Object System.Collections.ArrayList; $key = ''
  foreach ($w in (Get-WordsFrom $words ($i + 1))) {
    $m = $script:StartParamRx.Match([string]$w)
    $p = if ($m.Success) { Get-StartParam $m.Groups['n'].Value } else { '' }
    if (-not $p) {
      if ($key -eq 'argumentlist') { [void]$argv.Add([string]$w) } elseif ($key) { $named[$key] = [string]$w; $key = '' } else { [void]$pos.Add([string]$w) }
      continue
    }
    $key = if ($script:StartSwitches -contains $p) { '' } else { $p }
    if ($m.Groups['c'].Success -and $key) { $named[$key] = $m.Groups['v'].Value; if ($key -eq 'argumentlist') { [void]$argv.Add($m.Groups['v'].Value) }; $key = $(if ($key -eq 'argumentlist') { $key } else { '' }) }
  }
  $file = if ($named.ContainsKey('filepath')) { $named['filepath'] } elseif ($pos.Count -gt 0) { $pos[0]; $pos.RemoveAt(0) } else { '' }
  $all = @(@($argv) + @($pos) | ForEach-Object { Split-ArgvText $_ } | ForEach-Object { $_ })
  return @{ words = @((Get-WordsBefore $words $i) + @($file) + $all); moved = $named.ContainsKey('workingdirectory') }
}

# A simple command's words as the program will see them. Returns @{ words; nested; moved }: nested holds the
# texts it runs as commands of their own, and moved says it runs in a folder the guard did not follow.
function Convert-SimpleCommand($words, [string]$shell, $rules) {
  $out = @{ words = @($words); nested = @(); moved = $false }
  $i = Find-ProgramIndex $out.words
  $nested = New-Object System.Collections.ArrayList
  for ($round = 0; $round -lt $script:CONVERT_MAX; $round++) {
    $i = Find-ProgramIndex $out.words
    if ($i -lt 0) { break }
    $step = Read-Program $out.words $i $shell $rules
    if ($null -eq $step) { break }
    foreach ($n in @($step['nested'])) { if ($n) { [void]$nested.Add($n) } }
    $out.moved = $out.moved -or [bool]$step['moved']
    if ($null -eq $step['words']) { break }
    $out.words = @($step['words'])
  }
  $out.nested = @($nested)
  return $out
}

# One program read on its words. Returns $null when it runs as written, or @{ words; nested; moved }: words is
# what runs instead ($null when the program runs its text as a command of its own, given in nested).
function Read-Program($words, [int]$i, [string]$shell, $rules) {
  $name = Get-ProgramName ([string]$words[$i])
  if ($shell -eq 'powershell' -and $script:StartNames -contains $name) { return (Read-StartProcess $words $i) }
  if ($name -eq 'env') { return (Read-Env $words $i) }
  if ($name -eq 'wsl') { return (Read-Wsl $words $i) }
  $r = Read-PackageRunner $words $i $rules
  if ($r) { return $r }
  return (Read-NestedProgram $words $i $name)
}

# One word for the rule text: characters that would split it or read as quotes become private-use characters.
function Format-RuleWord([string]$w) {
  if ($w -eq '') { return [string][char]0xE100 }
  if (-not $script:RuleCharRx.IsMatch($w)) { return $w }
  return $script:RuleCharRx.Replace($w, $script:RuleCharEval)
}

# A rule-text word's characters as they were (Resolve-PathFrom reads paths through this).
function ConvertFrom-RuleText([string]$s) {
  if (-not $script:PlainCharRx.IsMatch($s)) { return $s }
  return $script:PlainCharRx.Replace($s, $script:PlainCharEval)
}

# The command rebuilt from its words, one simple command after another with their operators, for the patterns of
# guard-rules.json. Returns @{ text; nested; writes }: nested holds each text a word runs, with the shell that reads
# it; writes holds each path a command or redirection writes, as @{ path; cds; lost; removes } (see Test-ShellWrites).
function Get-RuleText([string]$cmd, [string]$shell, $rules) {
  $read = Read-ShellText $cmd $shell
  $sb = New-Object System.Text.StringBuilder
  $nested = New-Object System.Collections.ArrayList
  foreach ($n in $read.nested) { [void]$nested.Add($n) }
  $writes = New-Object System.Collections.ArrayList; $cds = @(); $lost = $false; $before = @{}; $saved = New-Object System.Collections.Stack
  for ($k = 0; $k -lt $read.parts.Count; $k++) {
    $p = $read.parts[$k]
    $before[$k] = @{ cds = $cds; lost = $lost }
    if ($p -is [string]) {
      # A bash subshell's folder changes end at its ).
      if ($shell -eq 'bash' -and $p -eq '(') { $saved.Push(@{ cds = $cds; lost = $lost }) }
      elseif ($shell -eq 'bash' -and $p -eq ')' -and $saved.Count -gt 0) { $st = $saved.Pop(); $cds = $st.cds; $lost = $st.lost }
      [void]$sb.Append($(if ($script:OpText.ContainsKey($p)) { $script:OpText[$p] } else { ' ; ' })); continue
    }
    $c = Convert-SimpleCommand $p $shell $rules
    foreach ($n in $c.nested) { [void]$nested.Add($n) }
    $lost = $lost -or [bool]$c.moved
    $wr = Get-CommandWrites $c.words $shell
    foreach ($w in $wr.paths) { [void]$writes.Add(@{ path = $w; cds = $cds; lost = $lost; removes = $wr.removes }) }
    $fc = Get-FolderChange $c.words $shell
    if ($fc -and $fc['lost']) { $lost = $true } elseif ($fc) { $cds = @($cds) + @($fc.dir) }
    if ($c.moved) { [void]$sb.Append($script:UNFOLLOWED) }
    $sep = ''
    foreach ($w in $c.words) {
      $s = [string]$w
      if ($s -eq '') { $s = [string][char]0xE100 } elseif ($script:RuleCharRx.IsMatch($s)) { $s = $script:RuleCharRx.Replace($s, $script:RuleCharEval) }
      [void]$sb.Append($sep).Append($s); $sep = ' '
    }
  }
  foreach ($r in $read.writes) {
    $st = if ($before.ContainsKey($r.at)) { $before[$r.at] } else { @{ cds = $cds; lost = $lost } }
    [void]$writes.Add(@{ path = $r.path; cds = $st.cds; lost = $st.lost; removes = $false })
  }
  return @{ text = $sb.ToString(); nested = @($nested); writes = @($writes) }
}
