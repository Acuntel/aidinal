# Undoes awake.ps1: puts the power settings back, then makes closing the lid hibernate
# (this laptop's normal "sleep" is Modern Standby, which keeps draining the battery; hibernate uses none).
# It does NOT turn the computer off now. -Now also hibernates immediately.
param([switch]$Now)

$stateFile = Join-Path $PSScriptRoot 'awake-state.json'

if (Test-Path $stateFile) {
    $saved = Get-Content $stateFile -Raw | ConvertFrom-Json
    foreach ($s in $saved) {
        powercfg /setacvalueindex SCHEME_CURRENT $s.sub $s.setting $s.ac | Out-Null
        powercfg /setdcvalueindex SCHEME_CURRENT $s.sub $s.setting $s.dc | Out-Null
    }
    Remove-Item $stateFile -Confirm:$false
    Write-Output 'Restored your previous power settings.'
} else {
    powercfg /setacvalueindex SCHEME_CURRENT SUB_SLEEP STANDBYIDLE 1800 | Out-Null
    powercfg /setdcvalueindex SCHEME_CURRENT SUB_SLEEP STANDBYIDLE 900 | Out-Null
    Write-Output 'Normal sleep timers set (30 min plugged in, 15 min on battery).'
}

# Lid closed = hibernate, plugged in or not. 3 = hibernate.
powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 3 | Out-Null
powercfg /setdcvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 3 | Out-Null
# If it dozes off on its own on battery, it hibernates 30 minutes later instead of draining.
powercfg /setdcvalueindex SCHEME_CURRENT SUB_SLEEP HIBERNATEIDLE 1800 | Out-Null
powercfg /setactive SCHEME_CURRENT
Write-Output 'Closing the lid now hibernates: no battery used, your apps come back when you open it.'

if ($Now) { Write-Output 'Hibernating now.'; shutdown /h }
