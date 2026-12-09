# Aidinal account pool: Claude and OpenAI sign-ins, each saved in its own profile folder.
#   accounts.ps1 signin 1..5            sign a Claude account in (once; it stays signed in)
#   accounts.ps1 signin 1..5 openai     sign an OpenAI (Codex) account in
#   accounts.ps1 status                 show every slot
#   accounts.ps1 status -Json           every slot and whether it is signed in, as JSON, from its files only
#   -SlotsDir <folder>                  the slots folder, when Aidinal's setting moved it from .claude-accounts in your home
# Nothing here reads, prints or copies a sign-in token. Each program keeps its own in the profile folder.
# Aidinal shares your own settings, rules, skills, agents and memory with a Claude slot before each start on it.
param(
  [Parameter(Position = 0)][ValidateSet('signin', 'status')][string]$Action = 'status',
  [Parameter(Position = 1)][ValidateRange(1, 5)][int]$Number = 1,
  [Parameter(Position = 2)][ValidateSet('claude', 'openai')][string]$Provider = 'claude',
  [switch]$Json,
  [string]$SlotsDir = ''
)

$root = if ($SlotsDir) { $SlotsDir } else { Join-Path $env:USERPROFILE '.claude-accounts' }

function Get-ProfileDir([string]$provider, [int]$n) {
  if ($provider -eq 'claude') { Join-Path $root "account-$n" } else { Join-Path $root "openai-$n" }
}

function Get-CodexExe {
  Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\OpenAI.Codex_*\codex-*-pc-windows-msvc.exe" -ErrorAction SilentlyContinue |
    Select-Object -First 1 -ExpandProperty FullName
}

function Invoke-InProfile([string]$provider, [int]$n, [string[]]$toolArgs) {
  $dir = Get-ProfileDir $provider $n
  New-Item -ItemType Directory -Force $dir | Out-Null
  $name = if ($provider -eq 'claude') { 'CLAUDE_CONFIG_DIR' } else { 'CODEX_HOME' }
  $old = [Environment]::GetEnvironmentVariable($name, 'Process')
  [Environment]::SetEnvironmentVariable($name, $dir, 'Process')
  try {
    if ($provider -eq 'claude') { & claude @toolArgs }
    else {
      $codexExe = Get-CodexExe
      if ($codexExe) { & $codexExe @toolArgs } else { Write-Host 'Codex is not installed (winget install OpenAI.Codex).' }
    }
  } finally { [Environment]::SetEnvironmentVariable($name, $old, 'Process') }
}

# Whether a Claude Code folder holds a sign-in: its .credentials.json, or an oauthAccount in its .claude.json. Only
# the file's presence and that key's name are looked at; no token, email or other value is read out.
function Test-ClaudeSignedIn([string]$configDir, [string]$globalJson) {
  if (Test-Path -LiteralPath (Join-Path $configDir '.credentials.json') -PathType Leaf) { return $true }
  if (-not (Test-Path -LiteralPath $globalJson -PathType Leaf)) { return $false }
  $text = [System.IO.File]::ReadAllText($globalJson)
  return [bool]($text -match '"oauthAccount"\s*:\s*\{')
}

function Get-SlotNumber([string]$name) { [int]($name -replace '^[a-z]+-', '') }

# Main (your own .claude) first, then each account-<n> and openai-<n> folder by number. Nothing is started.
function Get-SlotStatus {
  $home_ = $env:USERPROFILE
  $list = @([ordered]@{ slot = ''; provider = 'claude'; signedIn = (Test-ClaudeSignedIn (Join-Path $home_ '.claude') (Join-Path $home_ '.claude.json')) })
  $folders = @(Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(account|openai)-[1-9][0-9]?$' })
  foreach ($f in ($folders | Where-Object { $_.Name -like 'account-*' } | Sort-Object { Get-SlotNumber $_.Name })) {
    $list += [ordered]@{ slot = $f.Name; provider = 'claude'; signedIn = (Test-ClaudeSignedIn $f.FullName (Join-Path $f.FullName '.claude.json')) }
  }
  foreach ($f in ($folders | Where-Object { $_.Name -like 'openai-*' } | Sort-Object { Get-SlotNumber $_.Name })) {
    $list += [ordered]@{ slot = $f.Name; provider = 'openai'; signedIn = (Test-Path -LiteralPath (Join-Path $f.FullName 'auth.json') -PathType Leaf) }
  }
  return , $list
}

if ($Action -eq 'signin') {
  Write-Host "$Provider account $Number - a browser page opens. Sign in with the account you want in this slot."
  if ($Provider -eq 'claude') { Invoke-InProfile claude $Number @('auth', 'login'); Invoke-InProfile claude $Number @('auth', 'status') }
  else { Invoke-InProfile openai $Number @('login'); Invoke-InProfile openai $Number @('login', 'status') }
  return
}

if ($Json) {
  $slots = Get-SlotStatus
  [ordered]@{ v = 1; slots = $slots } | ConvertTo-Json -Depth 4 -Compress
  return
}

foreach ($n in 1..5) {
  if (-not (Test-Path (Get-ProfileDir claude $n))) { "Claude ${n}: not signed in"; continue }
  $raw = (Invoke-InProfile claude $n @('auth', 'status')) 2>$null | Out-String
  $who = 'not signed in'
  try { $j = $raw | ConvertFrom-Json; if ($j.loggedIn) { $who = "signed in - $($j.email) ($($j.subscriptionType))" } } catch {}
  "Claude ${n}: $who"
}
foreach ($n in 1..5) {
  if (-not (Test-Path (Get-ProfileDir openai $n))) { "OpenAI ${n}: not signed in"; continue }
  $raw = (Invoke-InProfile openai $n @('login', 'status')) 2>&1 | Out-String
  $who = if ($LASTEXITCODE -eq 0 -and $raw -match 'Logged in') { 'signed in' } else { 'not signed in' }
  "OpenAI ${n}: $who"
}
