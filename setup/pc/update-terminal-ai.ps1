# Check the vendors' latest stable releases before the tab starts either CLI.
$ErrorActionPreference = 'Stop'
$updateLock = [Threading.Mutex]::new($false, "Local\TerminalAIUpdates-$([Environment]::UserName)")
try {
    try {
        $null = $updateLock.WaitOne()
    } catch [Threading.AbandonedMutexException] {
        # A previous tab closed during its check. This tab now owns the mutex.
    }

    $claudeExe = Join-Path $HOME '.local\bin\claude.exe'
    if (Test-Path -LiteralPath $claudeExe) {
        try {
            $latest = [version](Invoke-RestMethod 'https://downloads.claude.ai/claude-code-releases/latest' -TimeoutSec 5).Trim()
            $installed = [version](Get-Item -LiteralPath $claudeExe).VersionInfo.ProductVersion
            if ($latest -gt $installed) {
                Write-Host "Updating Claude Code to $latest..."
                & $claudeExe update
                if ($LASTEXITCODE -ne 0) { throw "Updater exit code $LASTEXITCODE" }
            }
        } catch {
            Write-Warning "Claude Code update check failed. The next tab will retry. $_"
        }
    }

    $codexExe = Join-Path $env:LOCALAPPDATA 'Programs\OpenAI\Codex\bin\codex.exe'
    if (Test-Path -LiteralPath $codexExe) {
        try {
            $release = Invoke-RestMethod 'https://releases.openai.com/codex/channels/latest' -TimeoutSec 5
            $latest = [version]($release.tag_name -replace '^rust-v', '')
            $installed = [version]((& $codexExe --version) -replace '^codex-cli\s+', '')
            if ($latest -gt $installed) {
                Write-Host "Updating Codex CLI to $latest..."
                & $codexExe update
                if ($LASTEXITCODE -ne 0) { throw "Updater exit code $LASTEXITCODE" }
            }
        } catch {
            Write-Warning "Codex CLI update check failed. The next tab will retry. $_"
        }
    }
} finally {
    $updateLock.ReleaseMutex()
    $updateLock.Dispose()
}
