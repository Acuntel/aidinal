# Tab keeper: `restart` (terminal) and /restart (Claude Code).
# Reopens the terminal tabs that were lost when Terminal or the PC went down:
# same folder, same AI tool, same conversation.
#   restart            reopen the most recent lost set that has not been reopened yet
#   restart -Again     reopen the most recent lost set even if it was reopened before
#   restart -List      show what is saved, without opening anything
#   restart -DryRun    show what would be opened, without opening anything
# Plain ASCII only (Windows PowerShell 5.1).
param([switch]$List, [switch]$Again, [switch]$DryRun, [switch]$Auto, [string]$Batch)

. (Join-Path $PSScriptRoot 'lib.ps1')

# Catch anything that died in the last few seconds, before the watcher's next pass.
if (-not $Batch) { [void](Invoke-TKSweep -Deep) }

function Get-TKBatchTabs([string]$Dir) {
    @(Get-ChildItem -LiteralPath $Dir -Filter '*.json' -File -ErrorAction SilentlyContinue | ForEach-Object { Read-TKJson $_.FullName } | Where-Object { $_ } | Sort-Object { "$($_.shellStart)".PadLeft(24, '0') })
}

$batches = @(Get-ChildItem -LiteralPath $TK.Lost -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending)

if ($List) {
    if (-not $batches) { 'Nothing is saved: no terminal tabs have been lost.'; return }
    foreach ($b in $batches) {
        $done = Test-Path -LiteralPath (Join-Path $b.FullName '.restored')
        "Lost $($b.Name)$(if ($done) { '  (already reopened)' })"
        foreach ($t in (Get-TKBatchTabs $b.FullName)) { $p = Get-TKRestorePlan $t; "   {0}   [{1}]   {2}" -f $(if ($p.Line) { $p.Line } else { '(empty tab)' }), $p.Cwd, $p.Note }
    }
    return
}

# Pick the set: the newest one that still has something worth reopening.
$chosen = $null
if ($Batch) { $chosen = Get-Item -LiteralPath $Batch -ErrorAction SilentlyContinue }
else {
    foreach ($b in $batches) {
        if (-not $Again -and (Test-Path -LiteralPath (Join-Path $b.FullName '.restored'))) { continue }
        if (@(Get-TKBatchTabs $b.FullName | Where-Object { $_.cmd }).Count -gt 0) { $chosen = $b; break }
    }
}
if (-not $chosen) {
    'Nothing to bring back: no lost terminal tabs are waiting.'
    if ($batches -and -not $Again) { 'The last lost set was already reopened; "restart -Again" opens it once more, "restart -List" shows what is saved.' }
    return
}
if ($Auto -and (Test-Path -LiteralPath (Join-Path $chosen.FullName '.restored'))) { return }

$tabs = Get-TKBatchTabs $chosen.FullName
$wtArgs = @('-w', '0')
$report = @()
$i = 0
foreach ($t in $tabs) {
    $p = Get-TKRestorePlan $t
    $script = $null
    if ($p.Kind -eq 'ai') {
        $script = "Invoke-TabKeepRun '" + $p.Line.Replace("'", "''") + "'"
    } elseif ($p.Kind -eq 'other') {
        $q = $p.Line.Replace("'", "''")
        $script = "Write-Host ''; Write-Host '  This tab was running:  $q'; Write-Host '  Press the Up arrow, then Enter, to run it again.'; Write-Host ''; try { [Microsoft.PowerShell.PSConsoleReadLine]::AddToHistory('$q') } catch {}"
    }
    if ($i -gt 0) { $wtArgs += ';' }
    $wtArgs += @('new-tab', '-d', $p.Cwd, 'powershell.exe')
    if ($script) { $wtArgs += @('-NoExit', '-EncodedCommand', [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))) }
    $i++
    $report += "  {0}. {1}   [{2}]   {3}" -f $i, $(if ($p.Line) { $p.Line } else { '(empty tab)' }), $p.Cwd, $p.Note
}

if ($DryRun) {
    "Would reopen $i tab(s) lost at $($chosen.Name):"
    $report
    return
}

# Mark it first, so a second `restart` cannot open everything twice.
Set-Content -LiteralPath (Join-Path $chosen.FullName '.restored') -Value (Get-Date).ToString('o')
# The new tabs must not think they are part of the tab this was typed in.
Remove-Item Env:TABKEEP_TAB -ErrorAction SilentlyContinue
& wt.exe @wtArgs
Write-TKLog "Reopened $i tab(s) from $($chosen.FullName)$(if ($Auto) { ' (automatic, after a Terminal update)' })"
"Reopened $i tab(s) lost at $($chosen.Name):"
$report
