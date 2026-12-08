# Pins the taskbar layout in %USERPROFILE%\PCSetup\TaskbarLayout.xml for the current user.
# Sets two values under this user's Policies\Microsoft\Windows\Explorer key (needs one admin prompt),
# then restarts Explorer so the taskbar reloads.

$sid     = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$xmlPath = "$env:USERPROFILE\PCSetup\TaskbarLayout.xml"

if (-not (Test-Path $xmlPath)) { Write-Host "Layout file not found: $xmlPath" -ForegroundColor Red; exit 1 }

$key = "HKU\$sid\Software\Policies\Microsoft\Windows\Explorer"
$cmd = "reg add `"$key`" /v StartLayoutFile /t REG_EXPAND_SZ /d `"$xmlPath`" /f; " +
       "reg add `"$key`" /v LockedStartLayout /t REG_DWORD /d 1 /f"

try {
    Start-Process powershell -Verb RunAs -WindowStyle Hidden -Wait `
        -ArgumentList '-NoProfile', '-Command', $cmd -ErrorAction Stop
} catch {
    Write-Host "Admin prompt was declined; nothing changed." -ForegroundColor Red; exit 1
}

$set = Get-ItemProperty 'HKCU:\Software\Policies\Microsoft\Windows\Explorer' -ErrorAction SilentlyContinue
if ($set.StartLayoutFile -ne $xmlPath) { Write-Host "Policy was not written." -ForegroundColor Red; exit 1 }

Stop-Process -Name explorer -Force
Start-Sleep -Seconds 3
if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process explorer }
Write-Host "Done. The taskbar should now show the new pins." -ForegroundColor Green

