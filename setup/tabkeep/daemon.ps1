# Tab keeper watcher: one hidden background process (started at sign-in by the
# "Tab keeper" scheduled task, and by any new terminal tab if it is not running).
# Plain ASCII only (Windows PowerShell 5.1).
param([switch]$Once)

. (Join-Path $PSScriptRoot 'lib.ps1')

if ($Once) { Invoke-TKSweep -Deep; return }

$single = New-Object Threading.Mutex($false, 'Local\TabKeepDaemon')
$mine = $false
try { $mine = $single.WaitOne(0) } catch [Threading.AbandonedMutexException] { $mine = $true }
if (-not $mine) { return }

# True when Windows Terminal was replaced by a newer version since these tabs were
# recorded, which is what closes every tab without asking.
function Test-TKTerminalUpdated([string]$Batch) {
    $old = @(Get-ChildItem -LiteralPath $Batch -Filter '*.json' -File -ErrorAction SilentlyContinue | ForEach-Object { (Read-TKJson $_.FullName).wtPath } | Where-Object { $_ })
    if (-not $old) { return $false }
    $now = "$((Get-AppxPackage -Name Microsoft.WindowsTerminal -ErrorAction SilentlyContinue | Select-Object -First 1).InstallLocation)"
    if (-not $now) { return $false }
    foreach ($p in $old) { if ($p -like '*\WindowsApps\Microsoft.WindowsTerminal_*' -and -not $p.StartsWith($now, [StringComparison]::OrdinalIgnoreCase)) { return $true } }
    $false
}

Write-TKLog "Watcher started (process $PID)"
$n = 0; $pending = $null
while ($true) {
    try {
        $n++
        $batch = Invoke-TKSweep -Deep:(($n % 4) -eq 1)   # full look once a minute, and whenever a new tab appears
        if ($batch) { $pending = @{ Batch = $batch; Tries = 12 } }
        if ($pending) {
            # A Terminal update is the one case where the tabs are reopened without
            # being asked: nobody chose to close them and nobody may be at the PC.
            $pending.Tries--
            if (Test-TKTerminalUpdated $pending.Batch) {
                Write-TKLog "Terminal was updated; reopening $($pending.Batch)"
                Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSScriptRoot\restore.ps1`"", '-Auto', '-Batch', "`"$($pending.Batch)`""
                $pending = $null
            } elseif ($pending.Tries -le 0) { $pending = $null }
        }
        if (($n % 360) -eq 0) {   # hourly: forget batches older than two weeks
            Get-ChildItem -LiteralPath $TK.Lost -Directory -ErrorAction SilentlyContinue | Where-Object { $_.CreationTime -lt (Get-Date).AddDays(-14) } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
        }
    } catch { Write-TKLog "Watcher error: $($_.Exception.Message)" }
    Start-Sleep -Seconds 15
}
