# Keeps the computer on: no sleep or hibernate on idle, closing the lid does nothing,
# and the screen never switches itself off.
# The screen matters: on this laptop "screen off after idle" IS standby (Modern
# Standby). Programs are frozen there, and Windows uses that moment to install app
# updates, which is how Terminal and every tab in it got closed on 2026-11-29.
# Saves the previous settings so asleep.ps1 can put them back.
$stateFile = Join-Path $PSScriptRoot 'awake-state.json'
$settings = @(
    @{ sub = 'SUB_BUTTONS'; setting = 'LIDACTION' },
    @{ sub = 'SUB_SLEEP';   setting = 'STANDBYIDLE' },
    @{ sub = 'SUB_SLEEP';   setting = 'HIBERNATEIDLE' },
    @{ sub = 'SUB_VIDEO';   setting = 'VIDEOIDLE' },      # screen off after idle
    @{ sub = 'SUB_VIDEO';   setting = 'VIDEOCONLOCK' }    # screen off on the lock screen
)

# Save each original once, so running /awake twice doesn't overwrite it with zeros.
$saved = @()
if (Test-Path $stateFile) { (Get-Content $stateFile -Raw | ConvertFrom-Json) | ForEach-Object { $saved += $_ } }
foreach ($s in $settings) {
    if ($saved | Where-Object { $_.sub -eq $s.sub -and $_.setting -eq $s.setting }) { continue }
    $out = (powercfg /qh SCHEME_CURRENT $s.sub $s.setting) -join "`n"
    $ac = [regex]::Match($out, 'AC Power Setting Index:\s*0x([0-9a-fA-F]+)')
    $dc = [regex]::Match($out, 'DC Power Setting Index:\s*0x([0-9a-fA-F]+)')
    if ($ac.Success -and $dc.Success) {
        $saved += [pscustomobject]@{
            sub     = $s.sub
            setting = $s.setting
            ac      = [Convert]::ToInt64($ac.Groups[1].Value, 16)
            dc      = [Convert]::ToInt64($dc.Groups[1].Value, 16)
        }
    }
}
ConvertTo-Json -InputObject $saved | Set-Content -Path $stateFile -Encoding utf8

foreach ($s in $settings) {
    powercfg /setacvalueindex SCHEME_CURRENT $s.sub $s.setting 0 | Out-Null
    powercfg /setdcvalueindex SCHEME_CURRENT $s.sub $s.setting 0 | Out-Null
}
powercfg /setactive SCHEME_CURRENT

Write-Output 'AWAKE: no sleep, no hibernate, the screen stays on, and closing the lid does nothing (plugged in and on battery).'
