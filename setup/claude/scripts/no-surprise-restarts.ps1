# One-time, needs admin. Stops the two things that close programs while /awake is on:
#  1. Windows Update restarting the computer by itself (updates still install; the restart waits for you).
#  2. Microsoft Store updating apps in the background (that is what closed Windows Terminal and every tab on 2026-11-29).
$au = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU'
New-Item -Path $au -Force | Out-Null
Set-ItemProperty $au NoAutoUpdate 0 -Type DWord
Set-ItemProperty $au AUOptions 4 -Type DWord                      # download and install automatically
Set-ItemProperty $au NoAutoRebootWithLoggedOnUsers 1 -Type DWord  # but never restart while you are signed in

$store = 'HKLM:\SOFTWARE\Policies\Microsoft\WindowsStore'
New-Item -Path $store -Force | Out-Null
Set-ItemProperty $store AutoDownload 2 -Type DWord                # Store apps update only when you open the Store

"done: " + (Get-ItemProperty $au).NoAutoRebootWithLoggedOnUsers + " " + (Get-ItemProperty $store).AutoDownload |
    Set-Content "$env:TEMP\no-surprise-restarts.txt"
