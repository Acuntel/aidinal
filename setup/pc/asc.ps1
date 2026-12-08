# App Store Connect API helper for any agent on this PC.
# Reads the key from %USERPROFILE%\.appstoreconnect and never prints it or the token.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File C:\Users\brady\PCSetup\asc.ps1 /v1/apps
#   ... asc.ps1 "/v1/builds?limit=5&sort=-uploadedDate"
#
# GET only unless -AllowWrite is passed. Writes need Brady's word first.

param(
  [Parameter(Position = 0)][string]$Path = '/v1/apps?limit=20',
  [string]$Method = 'GET',
  [string]$Body,
  [switch]$AllowWrite,
  [switch]$SelfTest,
  [string]$KeyFile, [string]$KeyId, [string]$IssuerId
)
$ErrorActionPreference = 'Stop'

function ConvertTo-B64Url([byte[]]$b) { [Convert]::ToBase64String($b).TrimEnd('=').Replace('+', '-').Replace('/', '_') }

function Get-AscKey([string]$file) {
  $pem = (Get-Content $file -Raw) -replace '-----[A-Z ]+-----', '' -replace '\s', ''
  $cng = [Security.Cryptography.CngKey]::Import([Convert]::FromBase64String($pem), [Security.Cryptography.CngKeyBlobFormat]::Pkcs8PrivateBlob)
  $ec = New-Object Security.Cryptography.ECDsaCng $cng
  $ec.HashAlgorithm = [Security.Cryptography.CngAlgorithm]::Sha256
  $ec
}

function New-AscToken($ec, [string]$kid, [string]$iss) {
  $now = [int][DateTimeOffset]::UtcNow.ToUnixTimeSeconds()   # Get-Date -UFormat %s is local time on PowerShell 5.1
  $h = ConvertTo-B64Url ([Text.Encoding]::UTF8.GetBytes((@{ alg = 'ES256'; kid = $kid; typ = 'JWT' } | ConvertTo-Json -Compress)))
  $p = ConvertTo-B64Url ([Text.Encoding]::UTF8.GetBytes((@{ iss = $iss; iat = $now; exp = $now + 900; aud = 'appstoreconnect-v1' } | ConvertTo-Json -Compress)))
  $sig = $ec.SignData([Text.Encoding]::ASCII.GetBytes("$h.$p"))
  "$h.$p." + (ConvertTo-B64Url $sig)
}

$dir = Join-Path $env:USERPROFILE '.appstoreconnect'
if (-not $KeyFile) {
  $cfgFile = Join-Path $dir 'config.json'
  if (-not (Test-Path $cfgFile)) { Write-Error "No Apple key is saved on this PC yet. Brady runs C:\Users\brady\PCSetup\save-keys.ps1 to add it."; exit 1 }
  $cfg = Get-Content $cfgFile -Raw | ConvertFrom-Json
  $KeyId = $cfg.keyId; $IssuerId = $cfg.issuerId
  $KeyFile = Join-Path $dir "private_keys\AuthKey_$KeyId.p8"
}
if (-not (Test-Path $KeyFile)) { Write-Error "Key file is missing: $KeyFile"; exit 1 }

$ec = Get-AscKey $KeyFile
$token = New-AscToken $ec $KeyId $IssuerId

if ($SelfTest) {
  $parts = $token.Split('.')
  $sig = [Convert]::FromBase64String($parts[2].Replace('-', '+').Replace('_', '/') + ('=' * ((4 - $parts[2].Length % 4) % 4)))
  $ok = $ec.VerifyData([Text.Encoding]::ASCII.GetBytes($parts[0] + '.' + $parts[1]), $sig)
  "selftest: parts=$($parts.Count) siglen=$($sig.Length) verifies=$ok"
  exit ([int](-not $ok))
}

if ($Method -ne 'GET' -and -not $AllowWrite) { Write-Error "Only GET runs without -AllowWrite. Changing anything in App Store Connect needs Brady's word first."; exit 1 }

$uri = if ($Path -match '^https://api\.appstoreconnect\.apple\.com/') { $Path } else { 'https://api.appstoreconnect.apple.com' + $Path }
$args2 = @{ Uri = $uri; Method = $Method; Headers = @{ Authorization = "Bearer $token" }; UseBasicParsing = $true }
if ($Body) { $args2.Body = $Body; $args2.ContentType = 'application/json' }
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  (Invoke-WebRequest @args2).Content
} catch {
  $r = $_.Exception.Response
  if ($r) { $sr = New-Object IO.StreamReader $r.GetResponseStream(); Write-Error ("App Store Connect said {0}: {1}" -f [int]$r.StatusCode, $sr.ReadToEnd()) } else { Write-Error $_.Exception.Message }
  exit 1
}
