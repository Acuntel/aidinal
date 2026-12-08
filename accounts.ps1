# Aidinal account pool: Claude and OpenAI sign-ins, each saved in its own profile folder.
#   accounts.ps1 signin 1..5            sign a Claude account in (once; it stays signed in)
#   accounts.ps1 signin 1..5 openai     sign an OpenAI (Codex) account in
#   accounts.ps1 status                 show every slot
# Nothing here reads, prints or copies a sign-in token. Each program keeps its own in the profile folder.
param(
  [Parameter(Position = 0)][ValidateSet('signin', 'status')][string]$Action = 'status',
  [Parameter(Position = 1)][ValidateRange(1, 5)][int]$Number = 1,
  [Parameter(Position = 2)][ValidateSet('claude', 'openai')][string]$Provider = 'claude'
)

$root = Join-Path $env:USERPROFILE '.claude-accounts'
$codexExe = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\OpenAI.Codex_*\codex-*-pc-windows-msvc.exe" -ErrorAction SilentlyContinue |
  Select-Object -First 1 -ExpandProperty FullName

function Get-ProfileDir([string]$provider, [int]$n) {
  if ($provider -eq 'claude') { Join-Path $root "account-$n" } else { Join-Path $root "openai-$n" }
}

function Invoke-InProfile([string]$provider, [int]$n, [string[]]$toolArgs) {
  $dir = Get-ProfileDir $provider $n
  New-Item -ItemType Directory -Force $dir | Out-Null
  $name = if ($provider -eq 'claude') { 'CLAUDE_CONFIG_DIR' } else { 'CODEX_HOME' }
  $old = [Environment]::GetEnvironmentVariable($name, 'Process')
  [Environment]::SetEnvironmentVariable($name, $dir, 'Process')
  try {
    if ($provider -eq 'claude') { & claude @toolArgs }
    elseif ($codexExe) { & $codexExe @toolArgs }
    else { Write-Host 'Codex is not installed (winget install OpenAI.Codex).' }
  } finally { [Environment]::SetEnvironmentVariable($name, $old, 'Process') }
}

if ($Action -eq 'signin') {
  Write-Host "$Provider account $Number - a browser page opens. Sign in with the account you want in this slot."
  if ($Provider -eq 'claude') { Invoke-InProfile claude $Number @('auth', 'login'); Invoke-InProfile claude $Number @('auth', 'status') }
  else { Invoke-InProfile openai $Number @('login'); Invoke-InProfile openai $Number @('login', 'status') }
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
