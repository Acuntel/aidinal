# The Aidinal watchdog. A plain script, run by Windows every five minutes, with no window.
# It keeps the pieces up, starts the students when tickets are waiting, and leaves a heartbeat.
# With -Plan it only looks: it prints what it would do as one line of JSON and exits. Plan mode does not use the
# network, so it does not ask Ollama whether it is up; the real run starts the students only when Ollama answers.
param([switch]$Plan)
$ErrorActionPreference = 'SilentlyContinue'
$root = $PSScriptRoot

# Node: the portable copy in this user's programs folder first, then whatever node is on PATH.
function Find-Node {
  if ($env:LOCALAPPDATA) {
    $portable = Join-Path $env:LOCALAPPDATA 'Programs\node\node.exe'
    if (Test-Path -LiteralPath $portable -PathType Leaf) { return [ordered]@{ path = $portable; from = 'portable' } }
  }
  $found = Get-Command node -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($found) { return [ordered]@{ path = $found.Path; from = 'path' } }
  return [ordered]@{ path = $null; from = 'none' }
}

# The program a command line starts: its first token, quoted or not.
function Get-Program([string]$commandLine) {
  $line = "$commandLine".TrimStart()
  if ($line.StartsWith('"')) { return $line.Substring(1).Split('"')[0] }
  return $line.Split(' ')[0]
}

# Aidinal is running when an electron.exe from this repo's node_modules is running, judged by its path or by the
# program its command line names. A folder next door whose name starts the same (aidinal-wt) does not count.
function Test-AppRunning([string]$dir) {
  $prefix = (Join-Path $dir 'node_modules') + '\'
  foreach ($process in @(Get-CimInstance Win32_Process -Filter "Name='electron.exe'")) {
    if ("$($process.CommandLine)" -like '*--type=*') { continue }
    foreach ($exe in @("$($process.ExecutablePath)", (Get-Program $process.CommandLine))) {
      if ($exe -and $exe.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { return $true }
    }
  }
  return $false
}

# JSON with every character past ASCII escaped, so any console code page reads it the same.
function ConvertTo-AsciiJson($value) {
  $json = ConvertTo-Json -InputObject $value -Depth 5 -Compress
  return [regex]::Replace($json, '[^\x00-\x7F]', { param($m) '\u{0:x4}' -f [int][char]$m.Value })
}

$stopped = Test-Path -LiteralPath (Join-Path $root 'stopped.flag')
$paused = Test-Path -LiteralPath (Join-Path $root 'box\paused.flag')
$node = Find-Node
$running = Test-AppRunning $root
$open = @(Get-ChildItem -LiteralPath (Join-Path $root 'box\tickets') -Filter *.json -File)
$busy = [bool](Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*box*run.js*' -or $_.CommandLine -like '*box*replay.js*' })
$ollamaApp = $null
if ($env:LOCALAPPDATA) { $ollamaApp = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama app.exe' }
$hasOllamaApp = [bool]($ollamaApp -and (Test-Path -LiteralPath $ollamaApp -PathType Leaf))
$appAction = if ($running -or $stopped) { 'none' } else { 'start' }
$studentsAction = if ($open.Count -and -not $busy -and -not $paused -and $node.path) { 'start' } else { 'none' }

if ($Plan) {
  $ollamaPath = $null
  if ($hasOllamaApp) { $ollamaPath = $ollamaApp }
  ConvertTo-AsciiJson ([ordered]@{
    plan     = $true
    root     = $root
    node     = $node
    app      = [ordered]@{ running = $running; stopped = $stopped; action = $appAction }
    ollama   = [ordered]@{ app = $ollamaPath; checked = $false }
    students = [ordered]@{ tickets = $open.Count; busy = $busy; paused = $paused; action = $studentsAction }
  })
  exit 0
}

$log = Join-Path $root 'box\watchdog.log'
function Write-Note([string]$text) { Add-Content -LiteralPath $log -Value ('{0}  {1}' -f (Get-Date -Format s), $text) -Encoding utf8 }

# 1. The local model server.
$ollamaUp = $false
try { Invoke-RestMethod 'http://127.0.0.1:11434/api/version' -TimeoutSec 4 | Out-Null; $ollamaUp = $true } catch { }
if (-not $ollamaUp) {
  if ($hasOllamaApp) { Start-Process $ollamaApp; Write-Note 'Ollama was down. Started it.' } else { Write-Note 'Ollama is down and its app was not found.' }
}

# 2. Aidinal itself, unless Brady quit it on purpose.
if ($appAction -eq 'start') {
  Start-Process (Join-Path $env:SystemRoot 'System32\wscript.exe') -ArgumentList "`"$(Join-Path $root 'aidinal-quiet.vbs')`""
  Write-Note 'Aidinal was not running. Started it quietly; open orbs come back where they were.'
}

# 3. The students: if tickets are waiting and nobody is working them, start the runner.
if ($studentsAction -eq 'start' -and $ollamaUp) {
  Start-Process $node.path -ArgumentList "`"$(Join-Path $root 'box\run.js')`" --all" -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput (Join-Path $root 'box\runner.log')
  Write-Note "Started the students on $($open.Count) waiting ticket(s)."
} elseif ($open.Count -and -not $node.path) {
  Write-Note 'Tickets are waiting, but Node was not found, so the students were not started.'
}

# 4. The heartbeat, and the outside check if Brady has set one up (one address in box\alert-url.txt).
Set-Content -LiteralPath (Join-Path $root 'box\heartbeat.txt') -Value (Get-Date -Format s) -Encoding ascii
$url = Join-Path $root 'box\alert-url.txt'
if (Test-Path -LiteralPath $url) { $u = "$(Get-Content -LiteralPath $url -TotalCount 1)".Trim(); if ($u -match '^https://') { try { Invoke-WebRequest $u -UseBasicParsing -TimeoutSec 10 | Out-Null } catch { Write-Note 'The outside check could not be reached.' } } }

# Keep the log short.
if ((Get-Item -LiteralPath $log).Length -gt 200kb) { Set-Content -LiteralPath $log (Get-Content -LiteralPath $log -Tail 400) -Encoding utf8 }
