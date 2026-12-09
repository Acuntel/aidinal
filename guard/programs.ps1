# Programs: each simple command read on its words. A package runner (npx, pnpm dlx, bunx) becomes the tool it
# runs, Start-Process becomes the program it starts, a wrapper (timeout, xargs, nice) the command it runs, and the
# rule text is rebuilt from the words so the patterns in guard-rules.json see what the shell will run, however it
# was quoted or escaped.

# Words that may come before a program's name without changing which program runs.
$script:LeadWords = @('command', 'builtin', 'exec', 'nohup', 'time', 'noglob', 'coproc', '!', '.', 'call', 'if', 'then', 'elif',
  'else', 'do', 'while', 'until', '{', '}')
# Wrappers run the command after their own options. values names the options that take a value (case matters);
# skip is how many words after the options are the wrapper's own (timeout's duration, taskset's mask).
$script:Wrappers = @{
  'timeout' = @{ values = @('-s', '-k', '--signal', '--kill-after'); skip = 1 }
  'xargs' = @{ values = @('-I', '-n', '-P', '-d', '-L', '-s', '-E', '-a', '--max-args', '--max-procs', '--delimiter', '--max-lines', '--max-chars', '--eof', '--arg-file'); skip = 0 }
  'stdbuf' = @{ values = @('-i', '-o', '-e', '--input', '--output', '--error'); skip = 0 }
  'ionice' = @{ values = @('-c', '-n', '-p', '-P', '-u', '--class', '--classdata', '--pid', '--pgid', '--uid'); skip = 0 }
  'setsid' = @{ values = @(); skip = 0 }
  'taskset' = @{ values = @(); skip = 1 }
  'chrt' = @{ values = @('-T', '-P', '-D', '--sched-runtime', '--sched-period', '--sched-deadline'); skip = 1 }
  'nice' = @{ values = @('-n', '--adjustment'); skip = 0 }
  'chronic' = @{ values = @(); skip = 0 }
  # busybox runs the applet its next word names (busybox sh -c '...').
  'busybox' = @{ values = @(); skip = 0 }
}
$script:Runners = @('npx', 'bunx', 'pnpx')
$script:ProgramExtRx = New-Regex '\.(?:exe|cmd|bat|com|ps1)$'
$script:SlashChars = [char[]]'\/'
$script:LeadSet = @{}
foreach ($script:w0 in $script:LeadWords) { $script:LeadSet[$script:w0] = $true }
$script:AssignRx = New-Regex '^[A-Za-z_][A-Za-z0-9_]*='
$script:StartNames = @('start-process', 'saps', 'start')
$script:StartParams = @('filepath', 'argumentlist', 'workingdirectory', 'verb', 'windowstyle', 'wait', 'passthru', 'nonewwindow', 'redirectstandardinput',
  'redirectstandardoutput', 'redirectstandarderror', 'credential', 'loaduserprofile', 'usenewenvironment', 'environment')
$script:StartSwitches = @('wait', 'passthru', 'nonewwindow', 'loaduserprofile', 'usenewenvironment')
$script:StartAliases = @{ 'args' = 'argumentlist'; 'path' = 'filepath'; 'pspath' = 'filepath'; 'lp' = 'filepath'; 'rso' = 'redirectstandardoutput'
  'rse' = 'redirectstandarderror'; 'rsi' = 'redirectstandardinput' }
$script:StartParamRx = New-Regex '^[-\u2013\u2014\u2015](?<n>[A-Za-z]+)(?<c>:(?<v>.*))?$'
$script:ProcessStartRx = New-Regex '^\[(?:system\.)?diagnostics\.process\]::start$'
$script:ArgvRx = New-Regex '(?:"[^"]*(?:"|$)|[^\s"])+'
# Between commands in the rule text: each operator as the old patterns read it.
$script:OpText = @{ '&&' = ' && '; '||' = ' || '; '|' = ' | '; '&' = ' & '; '(' = ' ( '; ')' = ' ) ' }
# A folder change the guard cannot follow (env -C, Start-Process -WorkingDirectory, cd to a folder it cannot read)
# is written into the rule text as popd, which moves the folder where no cd rule follows it, so no local check can
# cover what runs after it.
$script:UNFOLLOWED = 'popd ; '
# Characters that would read as quotes, operators or spaces in the rule text are written as private-use
# characters (U+E100 plus the character's code), so each word stays one word. Paths turn them back (Resolve-PathFrom).
$script:RuleCharRx = New-Regex '[\x00-\x20;&|()<>#''"`{}]'
$script:RuleCharEval = [System.Text.RegularExpressions.MatchEvaluator]{ param($m) [string][char](0xE100 + [int][char]$m.Value) }
$script:PlainCharRx = New-Regex '[\uE100-\uE17F]'
$script:PlainCharEval = [System.Text.RegularExpressions.MatchEvaluator]{ param($m) [string][char]([int][char]$m.Value - 0xE100) }
# Programs a ship can be made with. An expansion the guard cannot read where one of these could stand, or as the
# subcommand of one, or among a deploy tool's arguments, could make the command ship.
$script:ShipPrograms = @('git', 'npm', 'pnpm', 'yarn', 'bun', 'npx', 'vercel', 'netlify', 'wrangler', 'firebase', 'fly', 'flyctl', 'railway', 'serverless',
  'sls', 'cdk', 'sam', 'amplify', 'eb', 'gcloud', 'az', 'gh')
$script:SubcommandTools = @{ 'git' = 1; 'npm' = 1; 'pnpm' = 1; 'yarn' = 1; 'bun' = 1; 'gh' = 2; 'gcloud' = 2; 'az' = 2 }
$script:ScriptVerbs = @('run', 'run-script', 'rum', 'urn', 'exec', 'x', 'dlx')
$script:DeployTools = @('vercel', 'netlify', 'wrangler', 'firebase', 'fly', 'flyctl', 'railway', 'serverless', 'sls', 'cdk', 'sam', 'amplify', 'eb')
# Programs that name another program for a word (an alias, and bash's hash -p FILE NAME).
$script:AliasPrograms = @('alias', 'set-alias', 'sal', 'new-alias', 'nal', 'hash')
# PowerShell's alias: drive written ($alias:g = 'git', Set-Item alias:g git, ni alias:g -Value git): g then runs git.
$script:AliasDriveRx = New-Regex ('\$\{?alias:\w+\}?\s*[+]?=(?!=)|\b(?:Set-Item|si|New-Item|ni|Copy-Item|cpi|copy|cp|Rename-Item|rni|ren|Move-Item|mi|move|mv' +
  '|Set-Content|sc|Add-Content|ac)\b[^;&|\n]*?(?<![\w$])alias:')
# PowerShell's command lookup hooks ($ExecutionContext.InvokeCommand.PreCommandLookupAction and the like) and bash's
# BASH_CMDS (hash's table) and BASH_ALIASES (alias's) set by name: any name may then run another program.
$script:LookupActionRx = New-Regex '(?:Pre|Post)CommandLookupAction|CommandNotFoundAction'
$script:BashMapNames = @('BASH_CMDS', 'BASH_ALIASES')
# The word at each command's place in an alias's text (alias g='true; $X'): bash reads that text again when g runs.
$script:AliasCmdRx = New-Regex '(?:^|[;&|(){}\n]|\b(?:then|do|else|elif|if|while|until)\s)\s*(?:[A-Za-z_]\w*=\S*\s+)*(?<w>[^\s;&|(){}]+)'
# PowerShell's own APIs that move its location (SessionState.Path.SetLocation and the like), in a command's words:
# not followed.
$script:PsLocationApiRx = New-Regex '\.(?:SetLocation|PushCurrentLocation|PopLocation)\b'
# A bash function or alias definition: name() {, function name, alias name=.
$script:BashDefRx = New-Regex '(?:^|[\s;&|({])(?:function\s+[A-Za-z_][\w.:-]*|[A-Za-z_][\w.:-]*\s*\(\s*\)|alias\s+[^\s=]+=)'
# A folder change anywhere in a text (cd, Set-Location and the like, a .NET location change).
$script:FolderWordRx = New-Regex ('(?:^|[\s;&|({])(?:cd|chdir|sl|pushd|popd|set-location|push-location|pop-location)(?=[\s;&|)}]|$)' +
  '|SetLocation|PushCurrentLocation|PopLocation|SetCurrentDirectory|CurrentDirectory\s*=')
# git config keys that can turn a word into another command: an alias, or another config file that may hold one.
$script:GitAliasKeyRx = '^(?:alias|include|includeif)\.'
# git's config given by environment (GIT_CONFIG_PARAMETERS, GIT_CONFIG_COUNT with GIT_CONFIG_KEY_0, GIT_CONFIG_GLOBAL)
# can hold an alias too; GIT_CONFIG_NOSYSTEM only leaves a file out.
$script:GitConfigVarRx = New-Regex '\bGIT_CONFIG(?!_NOSYSTEM\b)\w*\s*\+?=|(?:env:|SetEnvironmentVariable\(\s*[''"])GIT_CONFIG(?!_NOSYSTEM\b)'
# The git commands whose files Add-GitWrites reads; any other git command is passed over before it.
$script:GitWriteRx = New-Regex '\b(?:rm|mv|checkout|restore)\b'
# A .NET process made by hand (New-Object Diagnostics.ProcessStartInfo, [Diagnostics.Process]::new()).
$script:ProcessTypeRx = New-Regex '^\[?(?:System\.)?Diagnostics\.Process(?:StartInfo)?(?:\]::new)?$'
$script:DrivePrograms = @('new-psdrive', 'ndr', 'mount', 'subst', 'net')
# Programs Read-Program reads (with the interpreters and [Diagnostics.Process]::Start); any other runs as written.
$script:ReadPrograms = @{}
@('start-process', 'saps', 'start', 'invoke-expression', 'iex', 'env', 'wsl', 'eval', 'source', 'find', 'npx', 'bunx', 'pnpx', 'pnpm', 'ssh',
    'watch', 'script', 'su', 'flock', 'sudo', 'doas', 'parallel',
    'yarn', 'npm', 'cmd', 'powershell', 'pwsh', 'powershell_ise', 'bash', 'sh', 'zsh', 'dash', 'ksh', 'ash', 'fish') + @($script:Wrappers.Keys) | ForEach-Object { $script:ReadPrograms[$_] = $true }
# Generic words that hold a command's text (watch 'git push', ssh host '...') are judged too, up to this many.
$script:LOOSE_MAX = 32
$script:LooseRx = New-Regex '[\s;&|]'
$script:HidingRx = New-Regex '[''"\\`$^{}%@\[\]]'

# A program's name as the rules read it: its file name, lower case, without .exe, .cmd, .bat, .com or .ps1.
function Get-ProgramName([string]$w) {
  $leaf = $w.Substring($w.LastIndexOfAny($script:SlashChars) + 1).ToLowerInvariant()
  if ($leaf.IndexOf('.') -lt 0) { return $leaf }
  return $script:ProgramExtRx.Replace($leaf, '')
}

# Where the program's name is among the words: after assignments and words such as sudo or exec, and after a
# function's name (function g { git "$@"; }: its body is what runs when g is called). -1 when none.
function Find-ProgramIndex($words) {
  for ($i = 0; $i -lt $words.Count; $i++) {
    $w = [string]$words[$i]
    if ($script:LeadSet.ContainsKey($w) -or ($w.IndexOf('=') -gt 0 -and $script:AssignRx.IsMatch($w))) { continue }
    if ($w -ceq 'function') { $i++; continue }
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

# Words joined into a bash command line that reads back as the same words.
function Join-QuotedWords($words) {
  return (@(foreach ($w in $words) { $s = [string]$w; if ($s -match '^[\w@%+=:./-]+$') { $s } else { "'" + $s.Replace("'", "'\''") + "'" } }) -join ' ')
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
    if ($o -cin '-c', '--call' -and $j + 1 -lt $words.Count) { [void]$nested.Add(@{ text = [string]$words[$j + 1]; shell = 'bash'; mode = 'full' }); $j += 2; continue }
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

# Start-Process git -ArgumentList 'push origin main' (or an array of them) runs git push origin main. Returns
# @{ words; moved }, where moved says -WorkingDirectory sends it to another folder.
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
    # -Name:value; -Name: value takes the next word, as -Name value does.
    if ($m.Groups['c'].Success -and $key -and $m.Groups['v'].Value -ne '') { $named[$key] = $m.Groups['v'].Value; if ($key -eq 'argumentlist') { [void]$argv.Add($m.Groups['v'].Value) }; $key = $(if ($key -eq 'argumentlist') { $key } else { '' }) }
  }
  $file = if ($named.ContainsKey('filepath')) { $named['filepath'] } elseif ($pos.Count -gt 0) { $pos[0]; $pos.RemoveAt(0) } else { '' }
  $all = @(@($argv) + @($pos) | ForEach-Object { Split-ArgvText $_ } | ForEach-Object { $_ })
  # A program the guard cannot read ((Get-Command git).Source, $exe) could be any program.
  return @{ words = @((Get-WordsBefore $words $i) + @($file) + $all); moved = $named.ContainsKey('workingdirectory'); unsure = ([string]$file).Contains($script:ANY) }
}

# timeout 60 cmd, nice -n 5 cmd, stdbuf -oL cmd, xargs -I{} cmd {}: the command they run. xargs adds the words it
# reads, which the guard cannot know (ANY), at the end or where its replace string stands.
function Read-Wrapper($words, [int]$i, [string]$name) {
  $spec = $script:Wrappers[$name]; $j = $i + 1; $replace = ''
  while ($j -lt $words.Count) {
    $w = [string]$words[$j]
    if ($w -eq '--') { $j++; break }
    if (-not $w.StartsWith('-') -or $w -eq '-') { break }
    if ($spec.values -ccontains $w) { if ($w -ceq '-I' -and $j + 1 -lt $words.Count) { $replace = [string]$words[$j + 1] }; $j += 2; continue }
    if ($name -eq 'xargs' -and $w -cmatch '^-I(.+)$') { $replace = $Matches[1] }
    elseif ($name -eq 'xargs' -and $w -cmatch '^(?:-i|--replace)(?:=(.*))?$') { $replace = $(if ($Matches[1]) { $Matches[1] } else { '{}' }) }
    $j++
  }
  $j += $spec.skip
  $rest = Get-WordsFrom $words $j
  if ($name -eq 'xargs') {
    if ($rest.Count -eq 0) { $rest = @('echo') }
    if ($replace) { $rest = @($rest | ForEach-Object { ([string]$_).Replace($replace, $script:ANY) }) } else { $rest = @($rest) + @($script:ANY) }
  }
  return @{ words = @((Get-WordsBefore $words $i) + $rest) }
}

# source FILE and . FILE run the file in this shell: when the file is the shell's stdin (/dev/stdin, a <( )), the
# text it is given runs here, folder changes and all.
function Read-Source($words, [int]$i, [string]$name) {
  $dot = $i -gt 0 -and [string]$words[$i - 1] -eq '.'
  if ($name -ne 'source' -and -not $dot) { return $null }
  $file = if ($dot) { [string]$words[$i] } elseif ($i + 1 -lt $words.Count) { [string]$words[$i + 1] } else { '' }
  if (-not $file -or -not (Test-StdinScript $file) -or $file -eq '-') { return $null }
  return @{ words = $null; nested = @(); stdin = @{ shell = 'bash'; mode = 'full'; here = $true } }
}

# eval runs its words joined as a bash command; when they hold what the guard cannot read, it cannot tell what runs.
function Read-Eval($words, [int]$i) {
  $text = (Get-WordsFrom $words ($i + 1)) -join ' '
  return @{ words = $null; nested = @(@{ text = $text; shell = 'bash'; mode = 'full'; here = $true }); unsure = $text.Contains($script:ANY) }
}

# Invoke-Expression text (iex, -Command text): the text runs as PowerShell. With no text it runs what the pipeline gives it.
function Read-InvokeExpression($words, [int]$i) {
  $rest = Get-WordsFrom $words ($i + 1); $text = $null
  for ($k = 0; $k -lt $rest.Count; $k++) {
    $w = [string]$rest[$k]
    if ($w -match '^-c(?:o(?:m(?:m(?:a(?:n(?:d)?)?)?)?)?)?(?::(?<v>[\s\S]*))?$') { if ($Matches['v']) { $text = $Matches['v'] } elseif ($k + 1 -lt $rest.Count) { $text = [string]$rest[$k + 1] }; break }
    if (-not $w.StartsWith('-')) { $text = $w; break }
  }
  if ($null -eq $text) { return @{ words = $null; nested = @(); stdin = @{ shell = 'powershell'; mode = 'full' } } }
  return @{ words = $null; nested = @(@{ text = $text; shell = 'powershell'; mode = 'full'; here = $true }); unsure = $text.Contains($script:ANY) }
}

# find ... -exec cmd {} \; (and -execdir, -ok, -okdir): each command runs as a command of its own.
function Read-FindExec($words, [int]$i) {
  $keep = New-Object System.Collections.ArrayList; $nested = New-Object System.Collections.ArrayList; $j = $i + 1
  [void]$keep.Add($words[$i])
  while ($j -lt $words.Count) {
    $w = [string]$words[$j]
    if ($w -in '-exec', '-execdir', '-ok', '-okdir') {
      $seg = New-Object System.Collections.ArrayList; $j++
      while ($j -lt $words.Count -and [string]$words[$j] -notin ';', '+') { [void]$seg.Add($words[$j]); $j++ }
      $j++
      if ($seg.Count -gt 0) { [void]$nested.Add(@{ text = (Join-QuotedWords $seg); shell = 'bash'; mode = 'full'; moved = ($w -like '*dir') }) }
      continue
    }
    [void]$keep.Add($w); $j++
  }
  if ($nested.Count -eq 0) { return $null }
  return @{ words = @((Get-WordsBefore $words $i) + @($keep)); nested = @($nested); final = $true }
}

# A simple command's words as the program will see them. Returns @{ words; nested; moved; unsure; stdin }: nested
# holds the texts it runs as commands of their own, moved says it runs in a folder the guard did not follow, unsure
# says the guard could not finish reading it, and stdin (@{ shell; mode }) says it runs what it reads on stdin.
function Convert-SimpleCommand($words, [string]$shell, $rules) {
  $out = @{ words = @($words); nested = @(); moved = $false; unsure = $false; stdin = $null }
  $nested = New-Object System.Collections.ArrayList; $done = $false
  for ($round = 0; $round -lt $script:CONVERT_MAX; $round++) {
    $i = Find-ProgramIndex $out.words
    if ($i -lt 0) { $done = $true; break }
    $step = Read-Program $out.words $i $shell $rules
    if ($null -eq $step) { $done = $true; break }
    $out.moved = $out.moved -or [bool]$step['moved']
    foreach ($n in @($step['nested'])) { if ($n) { $c = $n.Clone(); $c['moved'] = [bool]$n['moved'] -or $out.moved; [void]$nested.Add($c) } }
    if ($step['unsure']) { $out.unsure = $true }
    if ($step['stdin']) { $out.stdin = $step['stdin'] }
    if ($null -eq $step['words']) { $done = $true; break }
    $out.words = @($step['words'])
    if ($step['final']) { $done = $true; break }
  }
  # Programs handing on past CONVERT_MAX (npx npx npx ...) leave the guard unsure what finally runs.
  if (-not $done) { $out.unsure = $true }
  $out.nested = @($nested)
  return $out
}

# One program read on its words. Returns $null when it runs as written, or @{ words; nested; moved; unsure; stdin;
# final }: words is what runs instead ($null when the program runs its text as a command of its own, given in
# nested), and final says words need no further reading.
function Read-Program($words, [int]$i, [string]$shell, $rules) {
  $name = Get-ProgramName ([string]$words[$i])
  if ($shell -eq 'bash' -and $i -gt 0 -and [string]$words[$i - 1] -eq '.') { $src = Read-Source $words $i $name; if ($src) { return $src } }
  if (-not $script:ReadPrograms.ContainsKey($name) -and -not $script:InterpreterRx.IsMatch($name) -and -not $script:ProcessStartRx.IsMatch([string]$words[$i])) { return $null }
  if ($shell -eq 'powershell') {
    if ($script:StartNames -contains $name) { return (Read-StartProcess $words $i) }
    if ($script:ProcessStartRx.IsMatch([string]$words[$i])) {
      $argText = if ($i + 2 -lt $words.Count) { [string]$words[$i + 2] } else { '' }
      $file = @(if ($i + 1 -lt $words.Count) { $words[$i + 1] })
      # Start($startInfo) or a program the guard cannot read: it cannot tell what runs.
      $lost = $file.Count -eq 0 -or ([string]$file[0]).Contains($script:ANY)
      return @{ words = @((Get-WordsBefore $words $i) + $file + (Split-ArgvText $argText)); final = $true; unsure = $lost }
    }
    if ($name -in 'invoke-expression', 'iex') { return (Read-InvokeExpression $words $i) }
  }
  if ($name -eq 'env') { return (Read-Env $words $i) }
  $run = Read-Runner $words $i $name
  if ($run) { return $run }
  if ($script:Wrappers.ContainsKey($name)) { return (Read-Wrapper $words $i $name) }
  if ($name -eq 'eval' -and $shell -eq 'bash') { return (Read-Eval $words $i) }
  if ($shell -eq 'bash') { $src = Read-Source $words $i $name; if ($src) { return $src } }
  if ($name -eq 'find') { return (Read-FindExec $words $i) }
  $r = Read-PackageRunner $words $i $rules
  if ($r) { return $r }
  return (Read-NestedProgram $words $i $name)
}

# Whether a word of an alias (or hash -p's file) may name a ship program: any of its words names one (alias g='true;
# env git', Set-Alias g -Value:git), or it holds an expansion the guard cannot read (Set-Alias g $p), or a word at a
# command's place in its text is one that bash expands only when the alias runs (alias g='$X').
function Test-AliasText([string]$s) {
  if ($s.Contains($script:ANY)) { return $true }
  foreach ($t in ($s -split '[\s;&|(){}=:''"]+')) { if ($t -and $script:ShipPrograms -contains (Get-ProgramName $t)) { return $true } }
  foreach ($m in $script:AliasCmdRx.Matches(($s -split '=', 2)[-1])) { if ($m.Groups['w'].Value.IndexOfAny([char[]]'$`') -ge 0) { return $true } }
  return $false
}

# Whether a command could ship were its program another ship program, once a name the guard could not read may have
# remapped it (as BASH_CMDS or BASH_ALIASES can).
function Test-RemapShips($words, $rules) {
  $i = Find-ProgramIndex $words
  if ($i -lt 0) { return $false }
  $rest = Get-WordsFrom $words ($i + 1)
  if ($rest.Count -eq 0) { return $false }
  $tail = ($rest | ForEach-Object { Format-RuleWord ([string]$_) }) -join ' '
  foreach ($p in $script:ShipPrograms) { if (Test-ShipText ($p + ' ' + $tail) $rules) { return $true } }
  return $false
}

# Whether one simple command holds an expansion the guard cannot read where it could make the command ship: as the
# program (run by bash, or by PowerShell's &), as the subcommand of git or a package manager or the script it runs,
# among a deploy tool's arguments, or an alias (git -c alias., alias, Set-Alias) that names a ship program.
function Test-UnsureWords($words, [string]$shell, $rules, [bool]$called) {
  $i = Find-ProgramIndex $words
  if ($i -lt 0) { return $false }
  $any = $script:ANY; $prog = [string]$words[$i]
  $rest = Get-WordsFrom $words ($i + 1)
  # The program is a deciding place: one the guard cannot name could be any program.
  if ($prog.Contains($any)) { return (-not ($shell -eq 'powershell' -and -not $called)) }
  $name = Get-ProgramName $prog
  # Only hash -p names a program (hash git just looks git up).
  if ($name -eq 'hash' -and -not @($rest | Where-Object { [string]$_ -cmatch '^-[a-z]*p' }).Count) { return $false }
  if ($script:AliasPrograms -contains $name) {
    foreach ($w in $rest) { if (Test-AliasText ([string]$w)) { return $true } }
    return $false
  }
  if ($name -eq 'git') {
    for ($k = 0; $k -lt $rest.Count; $k++) {
      $s = [string]$rest[$k]
      if (($s -ceq '-c' -and $k + 1 -lt $rest.Count -and ([string]$rest[$k + 1]) -match $script:GitAliasKeyRx) -or $s -match '^--config-env=(?:alias|include|includeif)\.') { return $true }
      if (-not $s.StartsWith('-') -and ($k -eq 0 -or [string]$rest[$k - 1] -cnotin '-c', '-C')) { break }
    }
    # git config alias.p push (or an include of another config file) sets what a later git p runs.
    if ($k -lt $rest.Count -and [string]$rest[$k] -eq 'config') {
      for ($j = $k + 1; $j -lt $rest.Count - 1; $j++) { if ([string]$rest[$j] -match $script:GitAliasKeyRx) { return $true } }
    }
  }
  if ($script:SubcommandTools.ContainsKey($name)) {
    $subs = Get-SubcommandWords $rest $name ($script:SubcommandTools[$name])
    foreach ($s in $subs) { if ($s.Contains($any)) { return $true } }
    return $false
  }
  if ($script:DeployTools -contains $name) {
    $skip = $false
    foreach ($w in $rest) {
      $s = [string]$w
      if ($skip) { $skip = $false; continue }
      if ($s.StartsWith('-') -and -not $s.Contains('=') -and $rules.Ship.valueOptions -contains $s) { $skip = $true; continue }
      if ($s.Contains($any)) { return $true }
    }
  }
  return $false
}

# The first words of a tool's command that pick what it does: git's subcommand (past -c and -C values), a package
# manager's subcommand and the script it runs, gh's or az's group and action.
function Get-SubcommandWords($rest, [string]$name, [int]$count) {
  $out = New-Object System.Collections.ArrayList; $skip = $false
  foreach ($w in $rest) {
    $s = [string]$w
    if ($skip) { $skip = $false; continue }
    if ($s.StartsWith('-')) { $skip = ($name -eq 'git' -and $s -cin '-c', '-C', '--git-dir', '--work-tree', '--namespace'); continue }
    [void]$out.Add($s)
    if ($out.Count -eq 1 -and $name -in 'npm', 'pnpm', 'yarn', 'bun' -and $script:ScriptVerbs -contains $s.ToLowerInvariant()) { $count++ }
    if ($out.Count -ge $count) { break }
  }
  return , @($out)
}

# Whether a rule text would ship or send by the patterns alone (for a program the guard can only guess).
function Test-ShipText([string]$text, $rules) {
  if ($script:PushRx.IsMatch($text)) { return $true }
  foreach ($s in $rules.Ship.commands) { if ($s.regex.IsMatch($text)) { return $true } }
  foreach ($group in $rules.Commands) { foreach ($rx in $group.regex) { if ($rx.IsMatch($text)) { return $true } } }
  return $false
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

# What a command writes to its stdout when the guard can read it: echo, printf or Write-Output of literal words, a
# quoted PowerShell string, or cat of a heredoc. Returns @{ text; unsure }.
function Get-OutputText($words, [bool]$quoted, $given, [string]$shell) {
  if ($words.Count -eq 0) { return @{ text = $null; unsure = $true } }
  if ((@($words) -join ' ').Contains($script:ANY)) { return @{ text = $null; unsure = $true } }
  if ($quoted -and $shell -eq 'powershell' -and $words.Count -eq 1) { return @{ text = [string]$words[0]; unsure = $false } }
  $name = Get-ProgramName ([string]$words[0])
  $rest = Get-WordsFrom $words 1
  if ($name -in 'echo', 'write-output', 'write') { return @{ text = (@($rest | Where-Object { $_ -notmatch '^-[neE]+$' }) -join ' '); unsure = $false } }
  if ($name -eq 'printf' -and $rest.Count -gt 0) { return @{ text = (Format-Printf $rest); unsure = $false } }
  if ($name -eq 'cat' -and $rest.Count -eq 0 -and $given -and $given.kind -eq 'text') { return @{ text = $given.text; unsure = $false } }
  return @{ text = $null; unsure = $true }
}

# printf FORMAT ARGS as text: each %s (or %b, %d, %q) takes the next word; \n, \t, \\ and %% as printf reads them.
function Format-Printf($rest) {
  $fmt = [string]$rest[0]; $args2 = @($rest | Select-Object -Skip 1); $k = 0
  $sb = New-Object System.Text.StringBuilder; $last = 0
  foreach ($m in [regex]::Matches($fmt, '%[-#0 +]*\d*(?:\.\d+)?[sbdq]')) {
    [void]$sb.Append($fmt.Substring($last, $m.Index - $last))
    if ($k -lt $args2.Count) { [void]$sb.Append([string]$args2[$k]) }
    $k++; $last = $m.Index + $m.Length
  }
  [void]$sb.Append($fmt.Substring($last))
  return $sb.ToString().Replace('\n', "`n").Replace('\t', "`t").Replace('%%', '%').Replace('\\', '\')
}

# What a command that runs its stdin is given: a heredoc or here-string, a <( ) or < <( ), or the command piped into
# it. Returns @{ text; unsure }: unsure when the text comes from a command the guard cannot read (curl ... | bash).
function Get-StdinText($read, [int]$k, $prev, [string]$shell, $rules, $ctx) {
  $in = $read.inputs[$k]
  if ($in -and $in.kind -eq 'text') { return @{ text = $in.text; unsure = $false } }
  if ($in -and $in.kind -eq 'psub') { return (Get-ProducedText $in.source $rules $ctx) }
  if ($in) { return @{ text = $null; unsure = $false } }
  if ($read.psubs.ContainsKey($k)) {
    $texts = New-Object System.Collections.ArrayList
    foreach ($s in $read.psubs[$k]) { $t = Get-ProducedText $s $rules $ctx; if ($t.unsure) { return $t }; [void]$texts.Add($t.text) }
    return @{ text = ($texts -join "`n"); unsure = $false }
  }
  if ($prev) { return $prev }
  return @{ text = $null; unsure = $false }
}

# What a whole command text writes to stdout, when it is one command the guard can read (see Get-OutputText).
function Get-ProducedText([string]$text, $rules, $ctx) {
  $r = Read-ShellText $text 'bash' $ctx
  $cmds = @($r.parts | Where-Object { $_ -isnot [string] })
  if ($cmds.Count -ne 1) { return @{ text = $null; unsure = $true } }
  return (Get-OutputText (Convert-SimpleCommand $cmds[0] 'bash' $rules).words $false $r.inputs[0] 'bash')
}

# Folder state, as the shell keeps it: the folder changes so far (cds), whether the guard lost track (lost), the
# folder before the last cd (for cd -) and the pushd stack.
function Update-FolderState($st, $fc, [bool]$cdpath) {
  switch ($fc.kind) {
    'cd' { Set-FolderTo $st $fc.dir $cdpath }
    'push' { $st.stack = @(, @{ cds = $st.cds; lost = $st.lost }) + @($st.stack); Set-FolderTo $st $fc.dir $cdpath }
    'pop' {
      if (@($st.stack).Count -eq 0) { $st.lost = $true; return }
      $top = $st.stack[0]; $st.stack = @($st.stack | Select-Object -Skip 1)
      $st.prev = @{ cds = $st.cds; lost = $st.lost }; $st.cds = $top.cds; $st.lost = $top.lost
    }
    'back' {
      if ($null -eq $st.prev) { $st.lost = $true; return }
      $cur = @{ cds = $st.cds; lost = $st.lost }; $st.cds = $st.prev.cds; $st.lost = $st.prev.lost; $st.prev = $cur
    }
    default { $st.lost = $true }
  }
}

# A cd to one folder. A folder the guard cannot read ($(pwd)/x, $X), or one CDPATH may send elsewhere, loses track.
function Set-FolderTo($st, [string]$dir, [bool]$cdpath) {
  $st.prev = @{ cds = $st.cds; lost = $st.lost }
  if ($dir.Contains($script:ANY) -or $dir.Contains($script:NUM)) { $st.lost = $true; return }
  $rooted = $dir -match '^(?:[\\/~]|[A-Za-z]:)'
  if ($cdpath -and -not $rooted -and $dir -notmatch '^\.\.?(?:[\\/]|$)') { $st.lost = $true; return }
  if ($rooted) { $st.cds = @($dir); $st.lost = $false; return }
  $st.cds = @($st.cds) + @($dir)
}

# The command rebuilt from its words, one simple command after another with their operators, for the patterns of
# guard-rules.json. Returns @{ text; nested; writes; unsure }: nested holds each text a word runs (@{ text; shell;
# mode; cds; lost }); writes holds each path a command or redirection writes, as @{ path; reach; literal; cds; lost;
# ix; drives; after } (see Test-ShellWrites), ix being where its command starts in the text and after saying a
# command before it ran in a folder the guard did not follow (env -C); unsure says the guard cannot
# tell everything the command runs. $ctx resolves expansions and gives the folder state nested text starts in.
function Get-RuleText([string]$cmd, [string]$shell, $rules, $ctx = $null) {
  $read = Read-ShellText $cmd $shell $ctx
  $sb = New-Object System.Text.StringBuilder
  $nested = New-Object System.Collections.ArrayList; $writes = New-Object System.Collections.ArrayList
  $unsure = [bool]$read.unsure -or ($cmd.IndexOf('GIT_CONFIG', [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $script:GitConfigVarRx.IsMatch($cmd)) -or
    ($cmd.IndexOf('alias:', [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $script:AliasDriveRx.IsMatch($cmd)) -or
    ($cmd.IndexOf('Action', [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $script:LookupActionRx.IsMatch($cmd))
  $loose = 0; $drives = $false; $prev = $null; $after = $false
  # Only a command that may ship under the checks gate needs to know whether text it runs inside writes first (see
  # Add-NestedHint and Test-WritesBefore).
  $mayShip = $null -ne $ctx -and ([string]$ctx.Env['AIDINAL_SHIP_GATE']).Trim() -eq 'checks' -and $rules.Ship.anyRx.IsMatch($cmd)
  $st = @{ cds = @(); lost = ($null -ne $ctx -and [bool]$ctx['Lost']); prev = $null; stack = @() }
  # PowerShell's reader marks the commands after which the folder is one the guard did not follow (-1: from the start).
  $psLost = $read['lost']
  if ($psLost -and $psLost.ContainsKey(-1)) { $st.lost = $true }
  # A bash function or alias defined in the command (cd() { builtin cd guard; }) may change the folder wherever it is
  # called: with a folder change anywhere in the text, no folder is followed.
  if ($shell -eq 'bash' -and $cmd.IndexOf('(') + $cmd.IndexOf('alias') + $cmd.IndexOf('function') -gt -3 -and $script:BashDefRx.IsMatch($cmd) -and $script:FolderWordRx.IsMatch($cmd)) { $st.lost = $true; $st['sticky'] = $true }
  $cdpath = $cmd -match '\bCDPATH\s*=' -or ($null -ne $ctx -and ([bool]$ctx['CdPath'] -or [bool](Get-EnvValue $ctx 'CDPATH')))
  # A name the guard could not read may be a GIT_CONFIG_* one, which can make any git command another (an alias), or
  # bash's BASH_CMDS or BASH_ALIASES, which can make any name run another program.
  $wild = $null -ne $ctx -and $ctx['Assigned'] -and $ctx.Assigned.ContainsKey('*')
  $remap = $wild -and $shell -eq 'bash'
  if ($shell -eq 'bash' -and $null -ne $ctx -and $ctx['Assigned']) {
    foreach ($n in $script:BashMapNames) { if ($ctx.Assigned.ContainsKey($n)) { $unsure = $true } }
    if ($remap -and $cmd -match 'expand_aliases|\bbash\s+(?:-\w+\s+)*-\w*i') { $unsure = $true }
  }
  $before = @{}; $saved = New-Object System.Collections.Stack
  for ($k = 0; $k -lt $read.parts.Count; $k++) {
    $p = $read.parts[$k]
    if ($p -is [string]) {
      # A bash subshell's folder changes end at its ).
      if ($shell -eq 'bash' -and $p -eq '(') { $saved.Push($st.Clone()) }
      elseif ($shell -eq 'bash' -and $p -eq ')' -and $saved.Count -gt 0) { $st = $saved.Pop() }
      if ($p -ne '|') { $prev = $null }
      [void]$sb.Append($(if ($script:OpText.ContainsKey($p)) { $script:OpText[$p] } else { ' ; ' })); continue
    }
    $before[$k] = @{ cds = $st.cds; lost = $st.lost; ix = $sb.Length; drives = $drives; after = $after }
    $c = Convert-SimpleCommand $p $shell $rules
    $i = Find-ProgramIndex $c.words
    $name = if ($i -ge 0) { Get-ProgramName ([string]$c.words[$i]) } else { '' }
    $joined = $c.words -join ' '
    # Only a command holding an expansion, or one that can name another program (git -c alias., alias), can be unsure.
    if ($c.unsure -or (($joined.Contains($script:ANY) -or $name -eq 'git' -or $script:AliasPrograms -contains $name) -and
        (Test-UnsureWords $c.words $shell $rules ($read.calls.ContainsKey($k)))) -or ($wild -and $name -eq 'git') -or
        ($remap -and (Test-RemapShips $c.words $rules))) { $unsure = $true }
    if ($shell -eq 'powershell' -and $joined.IndexOf('Diagnostics.Process', [StringComparison]::OrdinalIgnoreCase) -ge 0) {
      foreach ($w in $c.words) { if ($script:ProcessTypeRx.IsMatch([string]$w)) { $unsure = $true } }
    }
    foreach ($n in $c.nested) {
      [void]$nested.Add(@{ text = $n.text; shell = $n.shell; mode = $n.mode; cds = $st.cds; lost = ($st.lost -or [bool]$n['moved']) })
      if ($mayShip) { Add-NestedHint $writes $n $before[$k] $rules }
    }
    $hereMoved = $false
    if ($c.stdin) {
      $src = Get-StdinText $read $k $prev $shell $rules $ctx
      if ($src.unsure) { $unsure = $true }
      elseif ($src.text) {
        foreach ($n in (Get-StdinNested $src.text $c.stdin)) {
          if ($n['here'] -and $script:FolderWordRx.IsMatch($n.text)) { $hereMoved = $true }
          [void]$nested.Add($n + @{ cds = $st.cds; lost = ($st.lost -or [bool]$n['moved'] -or $c.moved) })
          if ($mayShip) { Add-NestedHint $writes $n $before[$k] $rules }
        }
      }
    }
    # What it writes to a pipe matters only when a pipe follows.
    $prev = $null
    if ($k + 1 -lt $read.parts.Count -and $read.parts[$k + 1] -is [string] -and $read.parts[$k + 1] -eq '|') { $prev = Get-OutputText $c.words ($read.quoted.ContainsKey($k)) $read.inputs[$k] $shell }
    if ($c.nested.Count -eq 0 -and -not $c.stdin -and $script:LooseRx.IsMatch($joined)) { $loose = Add-LooseWords $c.words $nested $st $loose $cmd }
    if ($loose -gt $script:LOOSE_MAX) { $unsure = $true }
    $ix = $sb.Length
    # Of git's commands only rm, mv, checkout and restore write files the guard reads (see Add-GitWrites).
    if ($script:WritePrograms.ContainsKey($name) -and ($name -ne 'git' -or $script:GitWriteRx.IsMatch($joined))) {
      foreach ($w in (Get-CommandWrites $c.words $shell)) { [void]$writes.Add($w + @{ cds = $st.cds; lost = ($st.lost -or $c.moved); ix = $ix; drives = $drives; after = $after }) }
    }
    $wasLost = $st.lost
    if ($script:FolderPrograms.ContainsKey($name)) {
      $fc = Get-FolderChange $c.words $shell
      # A bare cd goes to $HOME, which the command may set itself.
      if ($fc -and $fc['dir'] -eq '~' -and $null -ne $ctx -and (Test-Assigned $ctx 'HOME')) { $fc = @{ kind = 'lost' } }
      if ($fc) { Update-FolderState $st $fc $cdpath }
      if ($st['sticky']) { $st.lost = $true }
    }
    if ($psLost -and $psLost.ContainsKey($k)) { $st.lost = $true }
    # Text run in this shell (eval, iex, source) that changes the folder leaves it where the guard did not follow.
    foreach ($n in $c.nested) { if ($n['here'] -and $script:FolderWordRx.IsMatch($n.text)) { $hereMoved = $true } }
    if ($hereMoved) { $st.lost = $true }
    if ($c.moved -or ($st.lost -and -not $wasLost)) { [void]$sb.Append($script:UNFOLLOWED) }
    if ($c.moved) { $after = $true }
    if ($script:DrivePrograms -contains $name) { $drives = $true }
    # Each word as Format-RuleWord writes it (inline: this runs for every word of every command).
    $sep = ''
    foreach ($w in $c.words) {
      $s = [string]$w
      if ($s -eq '') { $s = [string][char]0xE100 } elseif ($script:RuleCharRx.IsMatch($s)) { $s = $script:RuleCharRx.Replace($s, $script:RuleCharEval) }
      [void]$sb.Append($sep).Append($s); $sep = ' '
    }
  }
  foreach ($r in $read.writes) {
    $b = if ($before.ContainsKey($r.at)) { $before[$r.at] } else { @{ cds = $st.cds; lost = $st.lost; ix = $sb.Length; drives = $drives; after = $after } }
    [void]$writes.Add(@{ path = $r.path; reach = $false; literal = $false; cds = $b.cds; lost = $b.lost; ix = $b.ix; drives = $b.drives; after = $b.after })
  }
  foreach ($n in $read.nested) {
    $b = if ($before.ContainsKey($n.at)) { $before[$n.at] } else { @{ cds = $st.cds; lost = $st.lost; ix = $sb.Length } }
    [void]$nested.Add(@{ text = $n.text; shell = $n.shell; mode = $n.mode; cds = $b.cds; lost = ($b.lost -or [bool]$n['moved']) })
    if ($mayShip) { Add-NestedHint $writes $n $b $rules }
  }
  $text = $sb.ToString()
  # A GIT_CONFIG_* name split by quotes (export GIT_CONFIG''_PARAMETERS=...) is whole once its quotes are gone.
  if ($text.IndexOf('GIT_CONFIG', [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $script:GitConfigVarRx.IsMatch($text)) { $unsure = $true }
  return @{ text = $text; nested = @($nested); writes = @($writes); unsure = $unsure; send = [bool]$read['send'] }
}

# When text a command runs inside ($( ), eval, a heredoc fed to bash) writes a file, a hint goes with the command's
# writes: no path to judge as protected (that is the nested text's own reading), but a ship after it in the same
# command does not publish the folder that was checked (see Test-WritesBefore).
function Add-NestedHint($writes, $n, $b, $rules) {
  if ($n.mode -ne 'full' -or -not (Test-TextWrites $n.text $n.shell $rules 0)) { return }
  [void]$writes.Add(@{ path = $script:ANY; hint = $true; reach = $false; literal = $false; cds = $b.cds; lost = $b.lost; ix = $b.ix; drives = $false; after = $false })
}

# Whether a text writes a file: a redirection to one, a command that writes (see Get-CommandWrites), or text it
# runs that does, NEST_MAX levels down at most.
function Test-TextWrites([string]$text, [string]$shell, $rules, [int]$depth) {
  if ($depth -ge $script:NEST_MAX) { return $true }
  $r = Read-ShellText $text $shell
  foreach ($w in $r.writes) { if (-not $script:NullDeviceRx.IsMatch(([string]$w.path).Trim())) { return $true } }
  $inner = New-Object System.Collections.ArrayList
  foreach ($p in $r.parts) {
    if ($p -is [string]) { continue }
    $c = Convert-SimpleCommand $p $shell $rules
    if ($c.stdin) { return $true }
    $i = Find-ProgramIndex $c.words
    if ($i -ge 0 -and $script:WritePrograms.ContainsKey((Get-ProgramName ([string]$c.words[$i]))) -and (Get-CommandWrites $c.words $shell).Count -gt 0) { return $true }
    foreach ($n in $c.nested) { [void]$inner.Add($n) }
  }
  foreach ($n in @($r.nested) + @($inner)) { if ($n.mode -eq 'full' -and (Test-TextWrites $n.text $n.shell $rules ($depth + 1))) { return $true } }
  return $false
}

# The texts a stdin-fed program runs: a shell's script, or an interpreter's code (see Get-CodeNested).
function Get-StdinNested([string]$text, $how) {
  if ($how.mode -eq 'code') { return (Get-CodeNested $text ([string]$how['lang'])) }
  return , @(@{ text = $text; shell = $how.shell; mode = 'full'; here = [bool]$how['here'] })
}

# Arguments of a program the guard has no reader for that may hold a command's text (trap 'git "push" origin main'
# EXIT): each that its shell changed (quotes, escapes), so the raw text does not show it as it runs, is judged for
# what it would send, spend or ship. Returns the count so far.
function Add-LooseWords($words, $nested, $st, [int]$count, [string]$raw) {
  $i = Find-ProgramIndex $words
  for ($j = $i + 1; $j -lt $words.Count -and $i -ge 0; $j++) {
    $s = [string]$words[$j]
    if (-not $script:LooseRx.IsMatch($s) -or $s.Contains($script:ANY) -or $raw.Contains($s)) { continue }
    $count++
    if ($count -gt $script:LOOSE_MAX) { return $count }
    [void]$nested.Add(@{ text = $s; shell = 'bash'; mode = 'loose'; cds = $st.cds; lost = $st.lost })
  }
  return $count
}
