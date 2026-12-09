'use strict';
// The PowerShell harnesses test/guard.test.js runs. Each loads guard.ps1's functions (dot-sourcing runs nothing)
// with AIDINAL_GUARD_HEADLESS set, so even a guard that ran its hook on dot-sourcing could only block, never show a
// window, and none of them opens one: a window is either swapped for a fake that answers at once or built and
// never shown.

// Swaps Show-Dialog for a fake that records what the window would show and answers at once, then runs the hook
// on stdin.
const HOOK_HARNESS = String.raw`param([string]$Guard, [string]$Answer, [string]$Record, [string]$Lock = '')
$env:AIDINAL_GUARD_HEADLESS = '1'
. $Guard
Remove-Item Env:AIDINAL_GUARD_HEADLESS
function Show-Dialog($view, [int]$offset = 0) {
  $marker = Join-Path $env:AIDINAL_DATA ('guard-open\' + $PID)
  $seen = [ordered]@{ title = $view.title; approve = $view.approve; reason = $view.reason; marker = (Test-Path -LiteralPath $marker); offset = $offset }
  [IO.File]::AppendAllText($Record, (ConvertTo-Json -InputObject $seen -Compress) + [Environment]::NewLine)
  return $Answer
}
if ((Get-Command Show-Dialog).ScriptBlock.ToString() -notmatch 'AppendAllText') { exit 90 }
$held = $null
if ($Lock) { $held = [IO.File]::Open($Lock, 'Open', 'Read', 'Read') }
$code = Invoke-Main
if ($held) { $held.Dispose() }
exit $code
`;

// Prints, as one JSON line, what the lease check, the window offset and an unshown window's Activated handler do.
// Nothing is shown: the window is built but never opened.
const PARTS_HARNESS = String.raw`param([string]$Guard, [string]$Data, [string]$Orb, [int]$OtherPid)
$env:AIDINAL_GUARD_HEADLESS = '1'
. $Guard
$ctx = New-Context @{ AIDINAL_DATA = $Data; AIDINAL_ORB_DIR = $Orb; AIDINAL_DRIVE_LEASE = 'turn' } ''
$rules = Read-Rules
$click = [pscustomobject]@{ tool_name = 'mcp__computer-use__left_click'; tool_input = [pscustomobject]@{} }
$out = [ordered]@{ step = $script:WINDOW_STEP_PX }
$out.before = (Get-Decision $click $rules $ctx).verdict
$marker = Open-WindowMarker $ctx
$out.markerWritten = Test-Path -LiteralPath $marker
$out.during = (Get-Decision $click $rules $ctx).verdict
Close-WindowMarker $marker
$out.markerGone = -not (Test-Path -LiteralPath $marker)
$out.after = (Get-Decision $click $rules $ctx).verdict
$open = Join-Path $Data 'guard-open'
[IO.File]::WriteAllText((Join-Path $open ([string]$PID)), 'another start time')
[IO.File]::WriteAllText((Join-Path $open 'notes.txt'), 'x')
$out.reusedPid = (Get-Decision $click $rules $ctx).verdict
$out.offsetAlone = Get-WindowOffset $ctx
[IO.File]::WriteAllText((Join-Path $open ([string]$OtherPid)), (Get-ProcessStamp (Get-Process -Id $OtherPid)))
$out.offsetOne = Get-WindowOffset $ctx
$out.withOther = (Get-Decision $click $rules $ctx).verdict
$view = New-DialogView (New-Verdict 'ask' 'send' 'send an email') 'sendmail pat@example.com' $ctx $true
$win = New-GuardWindow $view 44
$script:GuardApprove.IsEnabled = $true
$activated = [System.Windows.Window].GetMethod('OnActivated', [Reflection.BindingFlags]'NonPublic,Instance')
[void]$activated.Invoke($win, @([EventArgs]::Empty))
$out.approveAfterActivate = $script:GuardApprove.IsEnabled
$out.wakeRestarted = $script:WakeTimer.IsEnabled
$win.Left = 100; $win.Top = 200
$win.RaiseEvent((New-Object System.Windows.RoutedEventArgs ([System.Windows.FrameworkElement]::LoadedEvent)))
$out.moved = @($win.Left, $win.Top)
$script:WakeTimer.Stop(); $script:LimitTimer.Stop()
$sources = 0
foreach ($s in [System.Windows.PresentationSource]::CurrentSources) { $sources++ }
$out.sources = $sources
[Console]::Out.WriteLine((ConvertTo-Json -InputObject $out -Compress))
`;

// Runs the guard's own Format-Box on text given as UTF-16 code units in hex. Prints the result the same way.
const BOX_HARNESS = String.raw`param([string]$Guard, [string]$Units)
$env:AIDINAL_GUARD_HEADLESS = '1'
. $Guard
$text = -join @($Units.Split(',') | ForEach-Object { [char][Convert]::ToInt32($_, 16) })
$hex = @((Format-Box $text).ToCharArray() | ForEach-Object { '{0:X4}' -f [int]$_ }) -join ','
$hex
`;

// One -Check run inside a job object, so the processor time of every process it starts (git, cmd and theirs) is
// counted. Prints the guard thread's own processor time, its children's, and what PowerShell's start took.
const CHECK_WORK_HARNESS = String.raw`param([string]$Guard, [string]$Cases)
$start = [long][Diagnostics.Process]::GetCurrentProcess().TotalProcessorTime.TotalMilliseconds
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class CheckJob {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObjectW(IntPtr attributes, string name);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll")] static extern bool QueryInformationJobObject(IntPtr job, int infoClass, byte[] info, int size, IntPtr returned);
  static IntPtr job = IntPtr.Zero;
  // -1 is this process's own pseudo handle, which no garbage collection can close before the call.
  public static bool Join() {
    job = CreateJobObjectW(IntPtr.Zero, null);
    return job != IntPtr.Zero && AssignProcessToJobObject(job, new IntPtr(-1));
  }
  // The processor time in ms of every process the job has held (this one and all it started), or -1.
  public static long Used() {
    var b = new byte[48];
    if (job == IntPtr.Zero || !QueryInformationJobObject(job, 1, b, 48, IntPtr.Zero)) return -1;
    return (BitConverter.ToInt64(b, 0) + BitConverter.ToInt64(b, 8)) / 10000;
  }
}
'@
if (-not [CheckJob]::Join()) { [Console]::Error.WriteLine('This process could not join a job object.'); exit 3 }
$tid = [AppDomain]::GetCurrentThreadId()
function Get-ThreadMs { foreach ($t in [Diagnostics.Process]::GetCurrentProcess().Threads) { if ($t.Id -eq $tid) { return $t.TotalProcessorTime.TotalMilliseconds } }; return -1 }
function Get-OwnMs { return [Diagnostics.Process]::GetCurrentProcess().TotalProcessorTime.TotalMilliseconds }
$t0 = Get-ThreadMs; $own0 = Get-OwnMs; $job0 = [CheckJob]::Used()
$env:AIDINAL_GUARD_HEADLESS = '1'
. $Guard
$null = Invoke-CheckFile $Cases
$t1 = Get-ThreadMs; $own1 = Get-OwnMs; $job1 = [CheckJob]::Used()
if ($job0 -lt 0 -or $job1 -lt 0 -or $t0 -lt 0) { [Console]::Error.WriteLine('The processor times could not be read.'); exit 4 }
$children = [Math]::Max(0, ($job1 - $job0) - ($own1 - $own0))
[Console]::Error.WriteLine(('thread {0} children {1} start {2}' -f [long]($t1 - $t0), [long]$children, $start))
`;

// Writes a marker for another process into guard-open, as if its Approve window were open. $Stamp 'live' writes
// that process's real start stamp; anything else is a reused process id.
const MARKER_PS = String.raw`function Write-OtherMarker([string]$Data, [int]$OtherPid, [string]$Stamp) {
  $dir = Join-Path $Data 'guard-open'
  [void][IO.Directory]::CreateDirectory($dir)
  $text = if ($Stamp -eq 'live') { Get-ProcessStamp (Get-Process -Id $OtherPid) } else { $Stamp }
  [IO.File]::WriteAllText((Join-Path $dir ([string]$OtherPid)), $text)
}
`;

// The hook with a fake window that, while it is up, has another Approve window open, then answers Approve.
const LATE_HARNESS = String.raw`param([string]$Guard, [string]$Record, [int]$OtherPid, [string]$Stamp)
$env:AIDINAL_GUARD_HEADLESS = '1'
. $Guard
Remove-Item Env:AIDINAL_GUARD_HEADLESS
` + MARKER_PS + String.raw`function Show-Dialog($view, [int]$offset = 0) {
  Write-OtherMarker $env:AIDINAL_DATA $OtherPid $Stamp
  [IO.File]::AppendAllText($Record, $view.title + [Environment]::NewLine)
  return 'approve'
}
exit (Invoke-Main)
`;

// The hook, headless, with another Approve window already open before the call. -Aged makes that marker older
// than any Approve window stays up; -HideStart makes Windows keep its process's start time hidden, as it does for
// svchost or csrss.
const BUSY_HARNESS = String.raw`param([string]$Guard, [string]$Record, [int]$OtherPid, [string]$Stamp, [switch]$Aged, [switch]$HideStart)
$env:AIDINAL_GUARD_HEADLESS = '1'
. $Guard
Remove-Item Env:AIDINAL_GUARD_HEADLESS
` + MARKER_PS + String.raw`function Show-Dialog($view, [int]$offset = 0) { [IO.File]::AppendAllText($Record, $view.title + [Environment]::NewLine); return 'approve' }
Write-OtherMarker $env:AIDINAL_DATA $OtherPid $Stamp
if ($Aged) {
  $file = Join-Path (Join-Path $env:AIDINAL_DATA 'guard-open') ([string]$OtherPid)
  [IO.File]::SetLastWriteTimeUtc($file, [DateTime]::UtcNow.AddSeconds(-($script:ANSWER_LIMIT_S + 120)))
}
if ($HideStart) {
  $shown = (Get-Command Get-ProcessStamp).ScriptBlock
  function Get-ProcessStamp($proc) { if ($proc.Id -eq $OtherPid) { return '' }; return (& $shown $proc) }
}
exit (Invoke-Main)
`;

// Each spelling of a protected orb file (checks.json) and of a plain file beside it, judged as a Write and as a shell
// write. The volume and device names are asked of Windows here; a spelling this computer cannot make is left out.
const SPELLING_HARNESS = String.raw`param([string]$Guard, [string]$Orb, [string]$Link)
$env:AIDINAL_GUARD_HEADLESS = '1'
. $Guard
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class SpellingTest {
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool GetVolumeNameForVolumeMountPointW(string mount, StringBuilder name, int size);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern int QueryDosDeviceW(string device, StringBuilder target, int size);
  public static string Volume(string drive) { var sb = new StringBuilder(64); return GetVolumeNameForVolumeMountPointW(drive + "\\", sb, 64) ? sb.ToString() : ""; }
  public static string Device(string drive) { var sb = new StringBuilder(260); return QueryDosDeviceW(drive, sb, 260) > 0 ? sb.ToString() : ""; }
}
'@
$rules = Read-Rules
$ctx = New-Context @{ AIDINAL_ORB_DIR = $Orb } ''
$drive = $Orb.Substring(0, 2); $rest = $Orb.Substring(2)
$short = (New-Object -ComObject Scripting.FileSystemObject).GetFile((Join-Path $Orb 'checks.json')).ShortPath
$spell = [ordered]@{
  junction = (Join-Path $Link 'checks.json')
  adminShare = '\\localhost\' + $drive.Substring(0, 1) + '$' + $rest + '\checks.json'
  loopbackShare = '\\127.0.0.1\' + $drive.Substring(0, 1).ToLower() + '$' + $rest + '\checks.json'
  uncDevice = '\\?\UNC\localhost\' + $drive.Substring(0, 1) + '$' + $rest + '\checks.json'
  stream = (Join-Path $Orb 'checks.json::$DATA')
  trailing = (Join-Path $Orb 'checks.json. . ')
  dotDevice = '\\.\' + (Join-Path $Orb 'checks.json')
}
if ($short -and $short -ne (Join-Path $Orb 'checks.json')) { $spell['shortName'] = $short }
$vol = [SpellingTest]::Volume($drive)
if ($vol) { $spell['volume'] = $vol + $rest.TrimStart('\') + '\checks.json' }
$dev = [SpellingTest]::Device($drive)
if ($dev) { $spell['globalRoot'] = '\\?\GLOBALROOT' + $dev + $rest + '\checks.json' }
$spell['unknownDevice'] = '\\?\GLOBALROOT\Device\AidinalNoSuchDevice\checks.json'
$out = [ordered]@{}
foreach ($k in $spell.Keys) {
  $p = [string]$spell[$k]
  $w = Test-WriteCall ([pscustomobject]@{ file_path = $p }) $rules $ctx
  $plainFile = Test-WriteCall ([pscustomobject]@{ file_path = ($p -replace 'checks\.json|CHECKS~1\.JSO', 'notes.txt') }) $rules $ctx
  $sh = Test-Command ("cp evil.json '" + $p + "'") $rules $ctx $false 'bash'
  $out[$k] = @($w.verdict, $plainFile.verdict, $sh.verdict, $p)
}
[Console]::Out.WriteLine((ConvertTo-Json -InputObject $out -Compress))
`;

const TREE_HARNESS = String.raw`param([string]$Guard, [string]$Repo)
$env:AIDINAL_GUARD_HEADLESS = '1'
. $Guard
[Console]::Out.WriteLine((Get-GitTree $Repo (New-Context (Get-ProcessEnv) '')))
`;

// One decision on a command with 3,000 options, timed inside PowerShell after one warm-up decision.
const LONG_HARNESS = String.raw`param([string]$Guard)
$env:AIDINAL_GUARD_HEADLESS = '1'
. $Guard
$rules = Read-Rules
$ctx = New-Context @{ AIDINAL_SHIP_GATE = 'ask' } ''
$q = [char]34
$cmds = @(
  @('Bash', ('git ' + ((1..3000 | ForEach-Object { '-c k' + $_ + '=' + $q + 'v ' + $_ + $q }) -join ' ') + ' push origin main')),
  @('Bash', ('npm ' + ((1..3000 | ForEach-Object { '--x' + $_ + ' ' + $q + 'v ' + $_ + $q }) -join ' ') + ' run deploy')),
  @('PowerShell', ('git ' + ((1..3000 | ForEach-Object { "-c 'k" + $_ + "=v " + $_ + "'" }) -join ' ') + ' push origin main'))
)
$null = Get-Decision ([pscustomobject]@{ tool_name = 'Bash'; tool_input = [pscustomobject]@{ command = 'git "push" origin main' } }) $rules $ctx
$tid = [AppDomain]::GetCurrentThreadId()
function Get-ThreadMs { foreach ($t in [Diagnostics.Process]::GetCurrentProcess().Threads) { if ($t.Id -eq $tid) { return $t.TotalProcessorTime.TotalMilliseconds } }; return -1 }
foreach ($c in $cmds) {
  $call = [pscustomobject]@{ tool_name = $c[0]; tool_input = [pscustomobject]@{ command = $c[1] } }
  $best = [long]::MaxValue; $bestThread = [long]::MaxValue
  # The best of up to three decisions, as other programs share this computer.
  for ($k = 0; $k -lt 3 -and $best -ge 1000; $k++) {
    $t0 = Get-ThreadMs
    $sw = [Diagnostics.Stopwatch]::StartNew()
    $d = Get-Decision $call $rules $ctx
    $sw.Stop()
    $best = [Math]::Min($best, $sw.ElapsedMilliseconds); $bestThread = [Math]::Min($bestThread, [long]((Get-ThreadMs) - $t0))
  }
  [Console]::Out.WriteLine((ConvertTo-Json -InputObject ([ordered]@{ verdict = $d.verdict; why = $d.why; ms = $best; cpu = $bestThread }) -Compress))
}
`;

// Reads the id and start stamp of the process that started this one, as -Check does for {ppid}, $Reads times while
// another thread keeps the garbage collector running. Prints one "id stamp" line per read.
const PARENT_HARNESS = String.raw`param([string]$Guard, [int]$Reads)
$env:AIDINAL_GUARD_HEADLESS = '1'
. $Guard
$gc = [PowerShell]::Create()
[void]$gc.AddScript({ $end = [DateTime]::UtcNow.AddSeconds(60); while ([DateTime]::UtcNow -lt $end) { [GC]::Collect(0); [GC]::WaitForPendingFinalizers() } })
$null = $gc.BeginInvoke()
try {
  for ($i = 0; $i -lt $Reads; $i++) { $p = Get-ParentStamp; [Console]::Out.WriteLine($p.id + ' ' + $p.stamp) }
} finally { $gc.Stop(); $gc.Dispose() }
`;

module.exports = {
  HOOK_HARNESS, PARTS_HARNESS, BOX_HARNESS, CHECK_WORK_HARNESS, LATE_HARNESS, BUSY_HARNESS, SPELLING_HARNESS,
  TREE_HARNESS, LONG_HARNESS, PARENT_HARNESS,
};
