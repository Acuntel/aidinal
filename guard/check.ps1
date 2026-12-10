# -Check (test only): one verdict per case line, nothing opened, nothing approved, nothing logged.

# ---------- -Check (test only) ----------

$script:PlaceRx = New-Regex '\{(?:root|rootbash|tmp|orb|repo|head|tree|ppid|ppidstamp)\}'

# A place's text inside a JSON string (paths, commit ids and process stamps hold no control characters).
function ConvertTo-JsonInner([string]$s) { return $s.Replace('\', '\\').Replace('"', '\"') }

# {root}, {tmp}, {orb}, {repo}, {head} and {tree} in a case line become real paths, the current commit and the
# working folder's fingerprint ({tree} needs {repo} or {head} on the same line). {rootbash} is {root} as Git Bash
# spells it (/c/...). {ppid} and {ppidstamp} are the process id and start stamp of the process that started this
# run, a live process other than the guard.
function Expand-Places([string]$line, [string]$tmp, [string]$orb, $places) {
  if (-not $script:PlaceRx.IsMatch($line)) { return $line }
  $root = [string]$places['root']
  $map = @{ '{root}' = $root; '{tmp}' = $tmp.Replace('\', '/'); '{orb}' = $orb.Replace('\', '/')
    '{rootbash}' = $(if ($root -match '^([A-Za-z]):(.*)$') { '/' + $Matches[1].ToLowerInvariant() + $Matches[2] } else { $root }) }
  if ($line.Contains('{ppid}')) {
    if (-not $places.ContainsKey('ppid')) { $places['ppid'] = Get-ParentStamp }
    $map['{ppid}'] = $places['ppid'].id; $map['{ppidstamp}'] = $places['ppid'].stamp
  }
  # The run's own git answers (one unchanging repo), so the cases reuse them instead of asking git again.
  if ($line.Contains('{repo}') -or $line.Contains('{head}')) {
    if (-not $places.ContainsKey('repo')) {
      $g = Get-GitInfo (Get-Location).ProviderPath @{ Git = $places['git'] }
      $places['repo'] = $(if ($g) { $g.top } else { '' }); $places['head'] = $(if ($g) { $g.head } else { '' })
    }
    $map['{repo}'] = $places['repo']; $map['{head}'] = $places['head']
  }
  if ($line.Contains('{tree}')) {
    if (-not $places.ContainsKey('tree')) { $places['tree'] = Get-GitTree $places['repo'] @{ Git = $places['git']; Env = (Get-ProcessEnv) } }
    $map['{tree}'] = $places['tree']
  }
  $text = $line
  foreach ($k in $map.Keys) { if ($text.Contains($k)) { $text = $text.Replace($k, (ConvertTo-JsonInner $map[$k])) } }
  return $text
}

# The id and start stamp of the process that started this one. The id comes from Windows' own record of this
# process (PROCESS_BASIC_INFORMATION: six pointer-sized fields, the parent's id last), as WMI takes a fifth of a second.
function Get-ParentStamp {
  $asm = [AppDomain]::CurrentDomain.DefineDynamicAssembly((New-Object Reflection.AssemblyName 'AidinalGuardParent'), 'Run')
  $type = $asm.DefineDynamicModule('AidinalGuardParent').DefineType('AidinalGuardParent', 'Public, Class')
  $m = $type.DefinePInvokeMethod('NtQueryInformationProcess', 'ntdll.dll', 'Public, Static, PinvokeImpl', 'Standard', [int],
    [Type[]]@([IntPtr], [int], [byte[]], [int], [IntPtr]), 'Winapi', 'Unicode')
  $m.SetImplementationFlags('PreserveSig')
  $api = $type.CreateType()
  $size = 6 * [IntPtr]::Size
  $info = New-Object byte[] $size
  # -1 is this process's own pseudo handle. A Process object's handle closes when the garbage collector finalizes
  # the object, which can happen before the call reads it.
  $status = $api::NtQueryInformationProcess([IntPtr](-1), 0, $info, $size, [IntPtr]::Zero)
  if ($status -ne 0) { throw ('-Check could not read the process that started it (status {0:X8}).' -f $status) }
  $id = $(if ([IntPtr]::Size -eq 8) { [int][BitConverter]::ToInt64($info, 40) } else { [BitConverter]::ToInt32($info, 20) })
  return @{ id = [string]$id; stamp = $(if ($id) { Get-ProcessStamp (Get-Process -Id $id) } else { '' }) }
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
  # A case with no files needs no folder (making one for each case would double the run's time).
  if (@($files.PSObject.Properties).Count -eq 0) { return }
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

# One case: its line read, its files written and its call decided. $sw (optional) times the decision alone, not the
# case's own setup (reading its JSON, writing its files), so the timing tests measure the guard.
function Invoke-CheckCase([string]$line, $rules, $places, $sw = $null) {
  $tmp = [IO.Path]::Combine([IO.Path]::GetTempPath(), 'aidinal-guard-check-' + [guid]::NewGuid().ToString('N').Substring(0, 12))
  $orb = [IO.Path]::Combine($tmp, 'orb')
  try {
    $case = ConvertFrom-JsonSafe $(if ($script:PlaceRx.IsMatch($line)) { Expand-Places $line $tmp $orb $places } else { $line })
    if ($null -eq $case) { return (New-Verdict 'block' 'unreadable' '') }
    $envTable = Get-CaseEnv $case $orb
    Write-CaseFiles $case $envTable
    if ($sw) { $sw.Start() }
    $ctx = New-Context $envTable ([string](Get-Str $case 'cwd'))
    # One -Check run reads one unchanging repo, so what git says is kept across its cases.
    $ctx.Git = $places['git']
    $d = Get-Decision $case $rules $ctx
    if ($sw) { $sw.Stop() }
    return $d
  } finally {
    if ($sw -and $sw.IsRunning) { $sw.Stop() }
    if ([IO.Directory]::Exists($tmp)) { try { [IO.Directory]::Delete($tmp, $true) } catch { $null = $_ } }
  }
}

# ---------- the computer's own speed, for the timing tests ----------

# Rounds of the calibration loop: about 300 ms on the build PC when it is quiet (an Intel i3-1215U).
$script:CALIBRATION_ROUNDS = 8000

# One small step of guard-like work: a function call, string splitting and joining, a regex match and a table write.
function Step-Calibration([string]$s, $table, $rx) {
  $words = $s.Split(' ')
  $name = $words[0].ToLowerInvariant()
  $table[$s] = $rx.IsMatch($s) -or ($name -match '^(?:npm|pnpm)$')
  return ($words -join ' ').Length
}

# Milliseconds the calibration loop takes now. Load, slower cores and another processor slow it as they slow the
# guard, so the guard's own time divided by this stays about the same on every computer.
function Measure-Calibration([int]$rounds = $script:CALIBRATION_ROUNDS) {
  $rx = New-Regex '\bgit\s+push\b'; $table = @{}
  $sw = [Diagnostics.Stopwatch]::StartNew()
  for ($i = 0; $i -lt $rounds; $i++) {
    $n = Step-Calibration ('git push origin feature-' + ($i % 97)) $table $rx
    if ($n -lt 0) { break }
  }
  $sw.Stop()
  return [long]$sw.ElapsedMilliseconds
}

# The calibration loop is also run in this many slices spread between the cases (one loop's worth in all), so a
# load that comes and goes while the cases run slows the calibration as it slows the cases.
$script:CALIBRATION_SLICES = 20

# Prints {"verdict","why"} for each case line, then {"calibrationMs","decisionsMs"}: the largest of the calibration
# runs (before the cases, after them, and the slices spread between them, summed) and the decisions' own time (each
# case's setup aside). Never shows a window, never approves, never logs.
function Invoke-CheckFile([string]$file) {
  $script:Mode = 'check'
  $rules = Read-Rules
  $lines = [IO.File]::ReadAllLines((Resolve-PathFrom (Get-Location).ProviderPath $file), $script:Utf8)
  $places = @{ root = ($script:Root -replace '\\', '/'); git = @{} }
  $out = New-Object System.Collections.ArrayList
  $every = [Math]::Max(1, [Math]::Ceiling($lines.Count / $script:CALIBRATION_SLICES))
  $sliceRounds = [int]($script:CALIBRATION_ROUNDS / $script:CALIBRATION_SLICES)
  $spread = 0L; $slices = 0
  $before = Measure-Calibration
  $sw = New-Object Diagnostics.Stopwatch
  for ($k = 0; $k -lt $lines.Count; $k++) {
    if ($k % $every -eq 0) { $spread += Measure-Calibration $sliceRounds; $slices++ }
    $line = $lines[$k]
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    $d = Invoke-CheckCase $line $rules $places $sw
    # The same line ConvertTo-Json -Compress writes (both values are plain words), without its cost for each case.
    [void]$out.Add('{"verdict":"' + (ConvertTo-JsonInner ([string]$d.verdict)) + '","why":"' + (ConvertTo-JsonInner ([string]$d.why)) + '"}')
  }
  $after = Measure-Calibration
  # The slices, scaled to one whole loop when there were fewer of them (a short file).
  $spreadMs = if ($slices -gt 0) { [long]($spread * $script:CALIBRATION_SLICES / $slices) } else { 0L }
  [void]$out.Add('{"calibrationMs":' + [Math]::Max([Math]::Max($before, $after), $spreadMs) + ',"decisionsMs":' + [long]$sw.ElapsedMilliseconds + '}')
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
    if ($null -eq $cmd -or $shell -notin 'bash', 'powershell', 'cmd') { throw 'A words line needs a shell (bash, powershell or cmd) and a command.' }
    $cmds = Get-ShellWords $cmd $shell $rules
    $json = '[' + (@(foreach ($c in $cmds) { '[' + (@(foreach ($w in $c) { ConvertTo-Json -InputObject ([string]$w) -Compress }) -join ',') + ']' }) -join ',') + ']'
    [void]$out.Add($json)
  }
  Write-Stream ($out -join [Environment]::NewLine) $false
  return 0
}
