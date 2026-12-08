# Tab keeper, shell side. Loaded by the PowerShell profile in every terminal tab.
# It keeps one small file per tab: the folder the tab is in and the command it is
# running right now, so `restart` can bring the tab back after a crash.
# Plain ASCII only (Windows PowerShell 5.1).

# Restored tabs start their command through this, so the command is recorded
# the same way as one typed by hand.
function global:Invoke-TabKeepRun([string]$Line) {
    if ($global:TabKeep) { $global:TabKeep.Cmd = $Line; $global:TabKeep.CmdAt = (Get-Date).ToString('o'); Save-TabKeep }
    Invoke-Expression $Line
}

if ($Host.Name -ne 'ConsoleHost' -or -not $env:WT_SESSION) { return }
# Windows Terminal gives every tab its own WT_SESSION. A PowerShell started inside
# a tab (by an AI tool, a script) inherits both values, so it is not a tab itself.
if ($env:TABKEEP_TAB -eq $env:WT_SESSION) { return }
$env:TABKEEP_TAB = $env:WT_SESSION

$tkRoot = if ($env:TABKEEP_ROOT) { $env:TABKEEP_ROOT } else { Join-Path $HOME '.tabkeep' }
if (-not (Test-Path -LiteralPath "$tkRoot\tabs")) { New-Item -ItemType Directory -Path "$tkRoot\tabs" -Force | Out-Null }
$global:TabKeep = @{
    Id         = $env:WT_SESSION
    File       = Join-Path $tkRoot "tabs\$($env:WT_SESSION).json"
    ShellStart = $null
    Cmd        = $null
    CmdAt      = $null
    Last       = ''
}
try { $global:TabKeep.ShellStart = (Get-Process -Id $PID).StartTime.ToFileTimeUtc().ToString() } catch {}

function global:Save-TabKeep {
    $t = $global:TabKeep
    try {
        $json = [ordered]@{
            id = $t.Id; shellPid = $PID; shellStart = $t.ShellStart
            cwd = (Get-Location -PSProvider FileSystem).ProviderPath
            cmd = $t.Cmd; cmdAt = $t.CmdAt
        } | ConvertTo-Json -Compress
        if ($json -eq $t.Last) { return }
        [IO.File]::WriteAllText("$($t.File).tmp", $json)
        Move-Item -LiteralPath "$($t.File).tmp" -Destination $t.File -Force
        $t.Last = $json
    } catch {}
}

# Every command typed in this tab passes through here just before it runs.
try {
    Set-PSReadLineOption -AddToHistoryHandler {
        param([string]$line)
        try { if ($line.Trim()) { $global:TabKeep.Cmd = $line.Trim(); $global:TabKeep.CmdAt = (Get-Date).ToString('o'); Save-TabKeep } } catch {}
        return $true
    }
} catch {}

# Back at the prompt: nothing is running any more; note the folder we are in.
$global:TabKeepPrompt = $function:prompt
function global:prompt {
    $ok = $?; $code = $global:LASTEXITCODE
    $global:TabKeep.Cmd = $null; $global:TabKeep.CmdAt = $null
    Save-TabKeep
    $global:LASTEXITCODE = $code
    if ($global:TabKeepPrompt) { & $global:TabKeepPrompt } else { "PS $($executionContext.SessionState.Path.CurrentLocation)$('>' * ($nestedPromptLevel + 1)) " }
}
Save-TabKeep

# Make sure the background watcher is running (normally started at sign-in).
if (-not $env:TABKEEP_ROOT) {
    try { [Threading.Mutex]::OpenExisting('Local\TabKeepDaemon').Dispose() }
    catch { try { Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$tkRoot\daemon.ps1`"" } catch {} }
}
