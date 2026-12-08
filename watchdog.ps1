# The Aidinal watchdog. A plain script, run by Windows every five minutes, with no window.
# It keeps the pieces up, starts the students when tickets are waiting, and leaves a heartbeat.
$ErrorActionPreference = 'SilentlyContinue'
$root = $PSScriptRoot
$node = Join-Path $env:LOCALAPPDATA 'Programs\node\node.exe'
$log = Join-Path $root 'box\watchdog.log'
function Note($t) { Add-Content -Path $log -Value ("{0}  {1}" -f (Get-Date -Format s), $t) -Encoding utf8 }

# 1. The local model server.
$ollamaUp = $false
try { Invoke-RestMethod 'http://127.0.0.1:11434/api/version' -TimeoutSec 4 | Out-Null; $ollamaUp = $true } catch { }
if (-not $ollamaUp) {
  $app = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama app.exe'
  if (Test-Path $app) { Start-Process $app; Note 'Ollama was down. Started it.' } else { Note 'Ollama is down and its app was not found.' }
}

# 2. Aidinal itself, unless Brady quit it on purpose.
$running = [bool](Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object { $_.CommandLine -like "*$root*" -and $_.CommandLine -notlike '*--type=*' })
if (-not $running -and -not (Test-Path (Join-Path $root 'stopped.flag'))) {
  Start-Process (Join-Path $env:SystemRoot 'System32\wscript.exe') -ArgumentList "`"$(Join-Path $root 'aidinal-quiet.vbs')`""
  Note 'Aidinal was not running. Started it quietly; open orbs come back where they were.'
}

# 3. The students: if tickets are waiting and nobody is working them, start the runner.
$open = @(Get-ChildItem (Join-Path $root 'box\tickets') -Filter *.json -File)
$busy = [bool](Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*box*run.js*' -or $_.CommandLine -like '*box*replay.js*' })
if ($open.Count -and -not $busy -and $ollamaUp -and -not (Test-Path (Join-Path $root 'box\paused.flag'))) {
  Start-Process $node -ArgumentList "`"$(Join-Path $root 'box\run.js')`" --all" -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput (Join-Path $root 'box\runner.log')
  Note "Started the students on $($open.Count) waiting ticket(s)."
}

# 4. The heartbeat, and the outside check if Brady has set one up (one address in box\alert-url.txt).
Set-Content -Path (Join-Path $root 'box\heartbeat.txt') -Value (Get-Date -Format s) -Encoding ascii
$url = Join-Path $root 'box\alert-url.txt'
if (Test-Path $url) { $u = (Get-Content $url -TotalCount 1).Trim(); if ($u -match '^https://') { try { Invoke-WebRequest $u -UseBasicParsing -TimeoutSec 10 | Out-Null } catch { Note 'The outside check could not be reached.' } } }

# Keep the log short.
if ((Get-Item $log).Length -gt 200kb) { Set-Content $log (Get-Content $log -Tail 400) -Encoding utf8 }
