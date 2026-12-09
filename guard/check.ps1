# -Check (test only): one verdict per case line, nothing opened, nothing approved, nothing logged.

# ---------- -Check (test only) ----------

# A place's text inside a JSON string (paths, commit ids and process stamps hold no control characters).
function ConvertTo-JsonInner([string]$s) { return $s.Replace('\', '\\').Replace('"', '\"') }

# {root}, {tmp}, {orb}, {repo}, {head} and {tree} in a case line become real paths, the current commit and the
# working folder's fingerprint ({tree} needs {repo} or {head} on the same line). {ppid} and {ppidstamp} are the
# process id and start stamp of the process that started this run, a live process other than the guard.
function Expand-Places([string]$line, [string]$tmp, [string]$orb, $places) {
  $map = @{ '{root}' = $places['root']; '{tmp}' = $tmp.Replace('\', '/'); '{orb}' = $orb.Replace('\', '/') }
  if ($line.Contains('{ppid}')) {
    if (-not $places.ContainsKey('ppid')) { $places['ppid'] = Get-ParentStamp }
    $map['{ppid}'] = $places['ppid'].id; $map['{ppidstamp}'] = $places['ppid'].stamp
  }
  if ($line.Contains('{repo}') -or $line.Contains('{head}')) {
    if (-not $places.ContainsKey('repo')) {
      $g = Get-GitInfo (Get-Location).ProviderPath @{ Git = @{} }
      $places['repo'] = $(if ($g) { $g.top } else { '' }); $places['head'] = $(if ($g) { $g.head } else { '' })
    }
    $map['{repo}'] = $places['repo']; $map['{head}'] = $places['head']
  }
  if ($line.Contains('{tree}')) {
    if (-not $places.ContainsKey('tree')) { $places['tree'] = Get-GitTree $places['repo'] @{ Git = @{}; Env = (Get-ProcessEnv) } }
    $map['{tree}'] = $places['tree']
  }
  $text = $line
  foreach ($k in $map.Keys) { if ($text.Contains($k)) { $text = $text.Replace($k, (ConvertTo-JsonInner $map[$k])) } }
  return $text
}

# The id and start stamp of the process that started this one.
function Get-ParentStamp {
  $id = [int](Get-CimInstance Win32_Process -Filter "ProcessId = $PID").ParentProcessId
  return @{ id = [string]$id; stamp = (Get-ProcessStamp (Get-Process -Id $id)) }
}

$script:CaseEnvBase = $null

# The case runs with no AIDINAL_ setting from outside: only its own env, and its own temp orb folder.
function Get-CaseEnv($case, [string]$orb) {
  if ($null -eq $script:CaseEnvBase) {
    $script:CaseEnvBase = @{}
    foreach ($kv in (Get-ProcessEnv).GetEnumerator()) { if ($kv.Key -notlike 'AIDINAL_*') { $script:CaseEnvBase[$kv.Key] = $kv.Value } }
  }
  $e = $script:CaseEnvBase.Clone()
  $e['AIDINAL_ORB_DIR'] = $orb
  $caseEnv = Get-Prop $case 'env'
  if ($caseEnv -is [System.Management.Automation.PSCustomObject]) {
    foreach ($p in $caseEnv.PSObject.Properties) { if ($null -eq $p.Value) { $e.Remove($p.Name) } else { $e[$p.Name] = [string]$p.Value } }
  }
  return $e
}

# A file's "at" of 0 or less means that many milliseconds before now.
function Resolve-CaseTimes($obj) {
  $copy = [ordered]@{}
  foreach ($p in $obj.PSObject.Properties) { $copy[$p.Name] = $p.Value }
  if ($copy.Contains('at') -and (Test-IsNumber $copy['at']) -and $copy['at'] -le 0) { $copy['at'] = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + [long]$copy['at'] }
  return $copy
}

# Each file goes into the case's orb folder, except guard-open/<name>, an open-window marker, which goes under
# AIDINAL_DATA as the hook writes it.
function Write-CaseFiles($case, $envTable) {
  $files = Get-Prop $case 'files'
  $orb = [string]$envTable['AIDINAL_ORB_DIR']
  if (-not $orb -or $files -isnot [System.Management.Automation.PSCustomObject]) { return }
  [void][IO.Directory]::CreateDirectory($orb)
  foreach ($p in $files.PSObject.Properties) {
    $text = if ($p.Value -is [string]) { $p.Value } else { ConvertTo-Json -InputObject (Resolve-CaseTimes $p.Value) -Depth 10 -Compress }
    $file = Join-Path $orb $p.Name
    if ($p.Name -match '^guard-open/[\w.-]+$' -and $envTable['AIDINAL_DATA']) { $file = Join-Path ([string]$envTable['AIDINAL_DATA']) $p.Name }
    elseif ($p.Name -notmatch '^[\w.-]+$') { throw 'A case file name must be a plain file name.' }
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
    [IO.File]::WriteAllText($file, $text, $script:Utf8)
  }
}

function Invoke-CheckCase([string]$line, $rules, $places) {
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('aidinal-guard-check-' + [guid]::NewGuid().ToString('N').Substring(0, 12))
  $orb = Join-Path $tmp 'orb'
  try {
    $case = ConvertFrom-JsonSafe (Expand-Places $line $tmp $orb $places)
    if ($null -eq $case) { return (New-Verdict 'block' 'unreadable' '') }
    $envTable = Get-CaseEnv $case $orb
    Write-CaseFiles $case $envTable
    $ctx = New-Context $envTable ([string](Get-Str $case 'cwd'))
    # One -Check run reads one unchanging repo, so what git says is kept across its cases.
    $ctx.Git = $places['git']
    return (Get-Decision $case $rules $ctx)
  } finally { if ([IO.Directory]::Exists($tmp)) { try { [IO.Directory]::Delete($tmp, $true) } catch { $null = $_ } } }
}

# Prints {"verdict","why"} for each case line. Never shows a window, never approves, never logs.
function Invoke-CheckFile([string]$file) {
  $script:Mode = 'check'
  $rules = Read-Rules
  $lines = [IO.File]::ReadAllLines((Resolve-PathFrom (Get-Location).ProviderPath $file), $script:Utf8)
  $places = @{ root = ($script:Root -replace '\\', '/'); git = @{} }
  $out = New-Object System.Collections.ArrayList
  foreach ($line in $lines) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    $d = Invoke-CheckCase $line $rules $places
    [void]$out.Add((ConvertTo-Json ([ordered]@{ verdict = $d.verdict; why = $d.why }) -Compress))
  }
  Write-Stream ($out -join [Environment]::NewLine) $false
  return 0
}

# ---------- -Words (test only) ----------

# The simple commands of a text as lists of words, for the tokenizer table. Assign it; never wrap it in @().
function Get-ShellWords([string]$text, [string]$shell, $rules) {
  $read = Read-ShellText $text $shell
  return , @(foreach ($p in $read.parts) { if ($p -isnot [string]) { , (Convert-SimpleCommand $p $shell $rules).words } })
}

# Prints, for each {"shell","command"} line, one JSON array: each simple command's words. Opens nothing.
function Invoke-WordsFile([string]$file) {
  $script:Mode = 'check'
  $rules = Read-Rules
  $out = New-Object System.Collections.ArrayList
  foreach ($line in [IO.File]::ReadAllLines((Resolve-PathFrom (Get-Location).ProviderPath $file), $script:Utf8)) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    $o = ConvertFrom-JsonSafe $line
    $shell = [string](Get-Str $o 'shell'); $cmd = Get-Str $o 'command'
    if ($null -eq $cmd -or -not $script:TokenRx.ContainsKey($shell)) { throw 'A words line needs a shell (bash, powershell or cmd) and a command.' }
    $cmds = Get-ShellWords $cmd $shell $rules
    $json = '[' + (@(foreach ($c in $cmds) { '[' + (@(foreach ($w in $c) { ConvertTo-Json -InputObject ([string]$w) -Compress }) -join ',') + ']' }) -join ',') + ']'
    [void]$out.Add($json)
  }
  Write-Stream ($out -join [Environment]::NewLine) $false
  return 0
}
