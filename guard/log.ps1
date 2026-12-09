# The guard log. It never holds the command itself, only a sha256 prefix of it.

# ---------- the log and the driving lease ----------

function Add-LogLine([string]$file, [string]$line) {
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
  if ((Test-Path -LiteralPath $file -PathType Leaf) -and (Get-Item -LiteralPath $file).Length -gt $script:LOG_MAX_BYTES) {
    Move-Item -LiteralPath $file -Destination ($file + '.old') -Force
  }
  for ($i = 0; $i -lt 5; $i++) {
    try { [IO.File]::AppendAllText($file, $line + "`r`n", $script:Utf8); return } catch { Start-Sleep -Milliseconds 40 }
  }
  Write-Stream 'The guard could not write its log line.' $true
}

# <ISO time>  APPROVED|DENIED|BLOCKED  <why>  <tool>  sha256:<12 hex>. Never the command itself.
function Write-GuardLog($ctx, [string]$verdict, [string]$why, [string]$tool, [string]$subject) {
  $data = if ($ctx) { Get-EnvValue $ctx 'AIDINAL_DATA' } else { [string][Environment]::GetEnvironmentVariable('AIDINAL_DATA') }
  if (-not $data.Trim()) { return }
  $name = $tool -replace '\s+', '_'
  if ($name.Length -gt 120) { $name = $name.Substring(0, 120) }
  $time = [DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", [Globalization.CultureInfo]::InvariantCulture)
  Add-LogLine (Join-Path $data 'guard-log.txt') ('{0}  {1}  {2}  {3}  sha256:{4}' -f $time, $verdict, $why, $name, (Get-Sha12 $subject))
}
