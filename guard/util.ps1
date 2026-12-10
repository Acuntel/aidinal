# Small helpers every part of the guard uses: reading JSON safely, hashing, the environment, verdicts.

# ---------- small helpers ----------

function Get-Prop($obj, [string]$name) {
  if ($null -eq $obj) { return $null }
  if ($obj -is [System.Collections.IDictionary]) { if ($obj.Contains($name)) { return $obj[$name] }; return $null }
  if ($obj -isnot [System.Management.Automation.PSCustomObject]) { return $null }
  $p = $obj.PSObject.Properties[$name]
  if ($null -eq $p) { return $null }
  return $p.Value
}

function Get-Str($obj, [string]$name) {
  $v = Get-Prop $obj $name
  if ($v -is [string]) { return $v }
  return $null
}

function Test-IsNumber($v) { return ($v -is [int] -or $v -is [long] -or $v -is [double] -or $v -is [decimal]) }

function ConvertFrom-JsonSafe([string]$text) {
  if ([string]::IsNullOrWhiteSpace($text)) { return $null }
  try { $o = ConvertFrom-Json -InputObject $text } catch { return $null }
  if ($o -is [System.Management.Automation.PSCustomObject]) { return $o }
  return $null
}

function Read-JsonFile([string]$file) {
  try {
    if (-not [IO.File]::Exists($file)) { return $null }
    return (ConvertFrom-JsonSafe ([IO.File]::ReadAllText($file, $script:Utf8)))
  } catch { return $null }
}

function Read-Stdin {
  $ms = New-Object System.IO.MemoryStream
  [Console]::OpenStandardInput().CopyTo($ms)
  return $script:Utf8.GetString($ms.ToArray()).TrimStart([char]0xFEFF)
}

function Write-Stream([string]$text, [bool]$isError) {
  $stream = if ($isError) { [Console]::OpenStandardError() } else { [Console]::OpenStandardOutput() }
  $w = New-Object System.IO.StreamWriter($stream, $script:Utf8)
  $w.WriteLine($text)
  $w.Flush()
}

function Get-Sha12([string]$text) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { $bytes = $sha.ComputeHash($script:Utf8.GetBytes($text)) } finally { $sha.Dispose() }
  return (-join ($bytes | ForEach-Object { $_.ToString('x2') })).Substring(0, 12)
}

function Get-ProcessEnv {
  $h = @{}
  foreach ($e in [Environment]::GetEnvironmentVariables().GetEnumerator()) { $h[[string]$e.Key] = [string]$e.Value }
  return $h
}

function Get-EnvValue($ctx, [string]$name) {
  $v = $ctx.Env[$name]
  if ($null -eq $v) { return '' }
  return [string]$v
}

function New-Context($envTable, [string]$cwd) {
  $dir = $null
  # The session's own folder, read without a cmdlet (Get-Location costs as much as the rest of this).
  $here = $ExecutionContext.SessionState.Path.CurrentFileSystemLocation.ProviderPath
  if ($cwd) { $dir = Resolve-PathFrom $here $cwd }
  if (-not $dir) { $dir = $here }
  return @{ Env = $envTable; Cwd = $dir; Now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); Git = @{}; Real = @{} }
}

function New-Verdict([string]$verdict, [string]$why, [string]$say) { return @{ verdict = $verdict; why = $why; say = $say; lease = $false } }

function Split-Words([string]$s) {
  $t = [regex]::Replace($s, '([a-z0-9])([A-Z])', '$1 $2').ToLowerInvariant()
  return @($t -split '[^a-z0-9]+' | Where-Object { $_ })
}
