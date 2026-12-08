# Saves Brady's AWS and Apple keys where every agent on this PC finds them.
# Run it yourself in a terminal. You paste the keys here, never into a chat.
#
#   powershell -ExecutionPolicy Bypass -File "%USERPROFILE%\PCSetup\save-keys.ps1"
#
# Press Enter at any question to skip that part. Run it again any time to replace a key.

$ErrorActionPreference = 'Stop'
$me = "$env:USERDOMAIN\$env:USERNAME"

function Lock-ToMe([string]$path) {
  & icacls $path /inheritance:r /grant:r "${me}:(F)" | Out-Null
}
function Read-Secret([string]$prompt) {
  $s = Read-Host $prompt -AsSecureString
  $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($p).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) }
}
function Set-IniSection([string]$file, [string]$section, [hashtable]$values) {
  $lines = @(); if (Test-Path $file) { $lines = @(Get-Content $file) }
  $out = New-Object Collections.Generic.List[string]; $skip = $false
  foreach ($l in $lines) {
    if ($l -match '^\s*\[(.+)\]\s*$') { $skip = ($Matches[1].Trim() -eq $section) }
    if (-not $skip) { $out.Add($l) }
  }
  while ($out.Count -gt 0 -and $out[$out.Count - 1].Trim() -eq '') { $out.RemoveAt($out.Count - 1) }
  if ($out.Count -gt 0) { $out.Add('') }
  $out.Add("[$section]")
  foreach ($k in $values.Keys) { $out.Add("$k = $($values[$k])") }
  [IO.File]::WriteAllLines($file, $out, (New-Object Text.UTF8Encoding $false))
}

Write-Host ""
Write-Host "=== AWS ===" -ForegroundColor Cyan
$awsId = (Read-Host "AWS access key ID (starts AKIA; Enter to skip)").Trim()
if ($awsId) {
  if ($awsId -notmatch '^(AKIA|ASIA)[A-Z0-9]{12,}$') { Write-Host "That does not look like an access key ID. Skipping AWS." -ForegroundColor Yellow }
  else {
    $awsSecret = Read-Secret "AWS secret access key (hidden as you paste)"
    if ($awsSecret.Length -lt 30) { Write-Host "That secret is too short. Skipping AWS." -ForegroundColor Yellow }
    else {
      $prof = (Read-Host "Name for this key: restomo, stolenmule, or Enter for the default").Trim().ToLower()
      if (-not $prof) { $prof = 'default' }
      $region = (Read-Host "Region (Enter for us-east-2)").Trim(); if (-not $region) { $region = 'us-east-2' }
      $awsDir = Join-Path $env:USERPROFILE '.aws'
      New-Item -ItemType Directory -Force $awsDir | Out-Null
      $cred = Join-Path $awsDir 'credentials'; $conf = Join-Path $awsDir 'config'
      Set-IniSection $cred $prof ([ordered]@{ aws_access_key_id = $awsId; aws_secret_access_key = $awsSecret })
      $confSection = if ($prof -eq 'default') { 'default' } else { "profile $prof" }
      Set-IniSection $conf $confSection ([ordered]@{ region = $region; output = 'json' })
      Lock-ToMe $cred
      $awsSecret = $null
      Write-Host "Saved as '$prof'. Checking it..." -ForegroundColor Green
      $aws = Join-Path $env:ProgramFiles 'Amazon\AWSCLIV2\aws.exe'
      if (-not (Test-Path $aws)) { $aws = (Get-Command aws -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Path }
      if (-not $aws) { Write-Host "The AWS command line is not installed, so the key was saved but not checked." -ForegroundColor Yellow }
      else {
        try { & $aws sts get-caller-identity --profile $prof --query "[Account,Arn]" --output text } catch { Write-Host "Check failed: $($_.Exception.Message)" -ForegroundColor Red }
        if ($LASTEXITCODE -ne 0) { Write-Host "AWS did not accept the key. Run this again to replace it." -ForegroundColor Red }
      }
    }
  }
}

Write-Host ""
Write-Host "=== Apple (App Store Connect) ===" -ForegroundColor Cyan
$ascDir = Join-Path $env:USERPROFILE '.appstoreconnect'; $keyDir = Join-Path $ascDir 'private_keys'
$found = @()
foreach ($d in 'Downloads', 'Desktop', 'Documents', 'iCloudDrive', 'OneDrive') {
  $p = Join-Path $env:USERPROFILE $d
  if (Test-Path $p) { $found += @(Get-ChildItem $p -Filter 'AuthKey_*.p8' -Recurse -Depth 2 -ErrorAction SilentlyContinue) }
}
$found += @(Get-ChildItem $keyDir -Filter 'AuthKey_*.p8' -ErrorAction SilentlyContinue)
$p8 = $null
if ($found.Count -gt 0) {
  $pick = $found | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  $yn = (Read-Host "Found $($pick.FullName). Use it? (Y, or Enter to skip)").Trim()
  if ($yn -match '^[Yy]') { $p8 = $pick.FullName }
} else {
  $typed = (Read-Host "No AuthKey_*.p8 file found. Full path to it (Enter to skip)").Trim().Trim('"')
  if ($typed) { if (Test-Path $typed) { $p8 = $typed } else { Write-Host "No file at that path. Skipping Apple." -ForegroundColor Yellow } }
}
if ($p8) {
  $keyId = [IO.Path]::GetFileNameWithoutExtension($p8) -replace '^AuthKey_', ''
  $issuer = (Read-Host "Issuer ID (App Store Connect > Users and Access > Integrations; looks like xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx)").Trim()
  if ($issuer -notmatch '^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$') { Write-Host "That is not an Issuer ID. Skipping Apple." -ForegroundColor Yellow }
  else {
    New-Item -ItemType Directory -Force $keyDir | Out-Null
    $dest = Join-Path $keyDir "AuthKey_$keyId.p8"
    if ((Resolve-Path $p8).Path -ne $dest) { Move-Item $p8 $dest -Force }
    Lock-ToMe $dest
    [IO.File]::WriteAllText((Join-Path $ascDir 'config.json'), (@{ keyId = $keyId; issuerId = $issuer } | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
    Write-Host "Saved key $keyId. Checking it..." -ForegroundColor Green
    try {
      $apps = & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'asc.ps1') '/v1/apps?limit=20&fields[apps]=name,bundleId' | ConvertFrom-Json
      $apps.data | ForEach-Object { "  " + $_.attributes.name + "  (" + $_.attributes.bundleId + ")" }
      if (-not $apps.data) { Write-Host "Apple did not return any apps. The key or Issuer ID may be wrong." -ForegroundColor Red }
    } catch { Write-Host "Check failed: $($_.Exception.Message)" -ForegroundColor Red }
  }
}

Write-Host ""
Write-Host "Done. Agents on this PC read these from now on; nothing was shown or sent anywhere." -ForegroundColor Green
