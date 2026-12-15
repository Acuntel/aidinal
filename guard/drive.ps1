# Driving the screen or browser: leases, the open-window markers, and the decision for a driving call.

function Get-LeaseMode($ctx) {
  $m = (Get-EnvValue $ctx 'AIDINAL_DRIVE_LEASE').Trim().ToLowerInvariant()
  if (-not $m -or $m -eq 'turn') { return 'turn' }
  return 'each'
}

# A lease counts only while no Approve window is open anywhere. Without AIDINAL_DATA the guard cannot see the open
# windows, so no lease counts.
function Test-Lease($ctx) {
  $lease = Read-OrbJson $ctx 'drive-lease.json'
  if ($null -eq $lease -or -not (Test-IsOne (Get-Prop $lease 'v')) -or -not (Test-Recent (Get-Prop $lease 'at') $ctx $script:LEASE_MAX_AGE_MS)) { return $false }
  if (-not (Get-MarkerDir $ctx)) { return $false }
  return ((Get-LiveMarkers $ctx).Count -eq 0)
}

# A screen or browser tool: reads pass. While another Approve window is open, anything that acts is blocked, with
# no window and no lease, because a click or a key aimed at that window could press its Approve (the person
# approving this step cannot tell where a click lands). Otherwise it asks, unless this turn already has a lease.
function Test-DriveCall([string]$kind, [string]$name, $toolInput, $rules, $ctx) {
  $d = $rules.Drive
  if ($d.actionTools -contains $name) {
    $action = Get-Str $toolInput 'action'
    if ($action -and $d.passiveActions -contains $action) { return (New-Verdict 'allow' '' '') }
  } elseif ($d.passiveTools -contains $name) { return (New-Verdict 'allow' '' '') }
  if ((Get-OtherMarkers $ctx).Count -gt 0) { return @{ verdict = 'block'; why = 'drive'; say = ''; lease = $false; kind = $kind; busy = $true } }
  $mode = Get-LeaseMode $ctx
  if ($mode -eq 'turn' -and (Test-Lease $ctx)) { return (New-Verdict 'allow' '' '') }
  $say = if ($kind -eq 'screen') { $d.screenSay } else { $d.browserSay }
  # The window offers a lease only where one can be kept (AIDINAL_ORB_DIR) and can count (AIDINAL_DATA shows the open windows).
  $canLease = ($mode -eq 'turn') -and [bool](Get-EnvValue $ctx 'AIDINAL_ORB_DIR').Trim() -and [bool](Get-MarkerDir $ctx)
  return @{ verdict = 'ask'; why = 'drive'; say = $say; lease = $canLease; kind = $kind }
}

# Any open Approve window ends every driving lease, so no driving step runs without its own Approve while it is up:
# its own orb's, each sub orb's under <data>/orbs, and the main orb's in <data>/main-orb.
function Clear-DriveLeases($ctx) {
  $files = New-Object System.Collections.ArrayList
  $orb = Get-EnvValue $ctx 'AIDINAL_ORB_DIR'
  if ($orb) { [void]$files.Add((Join-Path $orb 'drive-lease.json')) }
  $data = Get-EnvValue $ctx 'AIDINAL_DATA'
  if ($data) { [void]$files.Add((Join-Path (Join-Path $data 'main-orb') 'drive-lease.json')) }
  $orbs = if ($data) { Join-Path $data 'orbs' } else { '' }
  if ($orbs -and (Test-Path -LiteralPath $orbs -PathType Container)) {
    foreach ($d in [IO.Directory]::GetDirectories($orbs)) { [void]$files.Add((Join-Path $d 'drive-lease.json')) }
  }
  foreach ($f in $files) {
    try { if (Test-Path -LiteralPath $f -PathType Leaf) { Remove-Item -LiteralPath $f -Force } }
    catch { throw 'A driving lease could not be ended, so the window stayed closed' }
  }
}

# While an Approve window is open, <AIDINAL_DATA>/guard-open/<process id> holds that process's start time,
# so a marker left by a process that ended, or whose id was reused, never counts.
function Get-ProcessStamp($proc) {
  try { return [string]$proc.StartTime.ToUniversalTime().Ticks } catch { return '' }
}

function Get-MarkerDir($ctx) {
  $data = Get-EnvValue $ctx 'AIDINAL_DATA'
  if (-not $data.Trim()) { return $null }
  $base = Resolve-PathFrom $ctx.Cwd $data
  if (-not $base) { return $null }
  return (Join-Path $base 'guard-open')
}

# A marker counts while its process runs with the start time it wrote. No Approve window outlives its answer limit,
# so an older marker was left by a guard that was stopped. Where a start time cannot be read (Windows hides it for
# svchost, csrss and the like), only a PowerShell process, which a guard runs in, can still hold the marker.
function Test-MarkerLive([string]$file) {
  $id = 0
  if (-not [int]::TryParse([IO.Path]::GetFileName($file), [ref]$id)) { return $false }
  try { $age = ([DateTime]::UtcNow - [IO.File]::GetLastWriteTimeUtc($file)).TotalMilliseconds } catch { return $false }
  if ($age -gt $script:MARKER_MAX_AGE_MS) { return $false }
  try { $proc = [Diagnostics.Process]::GetProcessById($id) } catch { return $false }
  try { if ($proc.HasExited) { return $false } } catch { $null = $_ }
  try { $stamp = [IO.File]::ReadAllText($file, $script:Utf8).Trim() } catch { return $true }
  $now = Get-ProcessStamp $proc
  if ($now -and $stamp) { return ($now -eq $stamp) }
  try { return ($proc.ProcessName -in 'powershell', 'pwsh') } catch { return $true }
}

# The markers of Approve windows open right now. Assign the result; never wrap it in @().
function Get-LiveMarkers($ctx) {
  $dir = Get-MarkerDir $ctx
  if (-not $dir -or -not (Test-Path -LiteralPath $dir -PathType Container)) { return , @() }
  return , @([IO.Directory]::GetFiles($dir) | Where-Object { Test-MarkerLive $_ })
}

# The markers of Approve windows other processes have open right now. Assign the result; never wrap it in @().
function Get-OtherMarkers($ctx) {
  $live = Get-LiveMarkers $ctx
  return , @($live | Where-Object { [IO.Path]::GetFileName($_) -ne [string]$PID })
}

# How far this window moves from the center, one step for each other Approve window already open.
function Get-WindowOffset($ctx) {
  $live = Get-LiveMarkers $ctx
  $others = @($live | Where-Object { [IO.Path]::GetFileName($_) -ne [string]$PID }).Count
  return ([math]::Min($others, $script:WINDOW_MAX_STEPS) * $script:WINDOW_STEP_PX)
}

# Writes this process's marker (and clears markers of processes that ended). Returns its path, or $null without AIDINAL_DATA.
function Open-WindowMarker($ctx) {
  $dir = Get-MarkerDir $ctx
  if (-not $dir) { return $null }
  [void][IO.Directory]::CreateDirectory($dir)
  foreach ($f in [IO.Directory]::GetFiles($dir)) {
    if (-not (Test-MarkerLive $f)) { try { [IO.File]::Delete($f) } catch { $null = $_ } }
  }
  $file = Join-Path $dir ([string]$PID)
  [IO.File]::WriteAllText($file, (Get-ProcessStamp ([Diagnostics.Process]::GetCurrentProcess())), $script:Utf8)
  return $file
}

function Close-WindowMarker($file) {
  if (-not $file) { return }
  try { [IO.File]::Delete($file) } catch { Write-Stream 'The guard could not remove its open-window marker. It stops counting when this run ends.' $true }
}

function Write-DriveLease($ctx) {
  $orb = Get-EnvValue $ctx 'AIDINAL_ORB_DIR'
  if (-not $orb) { return }
  [void][IO.Directory]::CreateDirectory($orb)
  $file = Join-Path $orb 'drive-lease.json'; $tmp = "$file.$PID.tmp"
  [IO.File]::WriteAllText($tmp, ('{"v":1,"at":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + '}'), $script:Utf8)
  if (Test-Path -LiteralPath $file) { [IO.File]::Replace($tmp, $file, $null) } else { [IO.File]::Move($tmp, $file) }
}
