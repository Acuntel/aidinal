# --- AI shortcuts -----------------------------------------------------------
# c  -> Claude Code on Claude's top model
# ch -> ChatGPT (OpenAI Codex CLI) with approvals and sandbox bypassed
# Use the native Claude launcher so new tabs can update while older tabs are open.
$claudeBin = Join-Path $HOME '.local\bin'
if ((Test-Path -LiteralPath "$claudeBin\claude.exe") -and ($env:Path -split ';')[0] -ne $claudeBin) {
    $env:Path = "$claudeBin;$env:Path"
}
function c  {
    # Claude never remembers "trust this folder" for the home folder itself,
    # so from there start in a dedicated work folder where the answer is saved.
    if ((Get-Location).Path -eq $HOME) {
        $work = Join-Path $HOME 'Claude'
        if (-not (Test-Path $work)) { New-Item -ItemType Directory -Path $work | Out-Null }
        Set-Location $work
    }
    Set-BrandColor 208 '3a1f0d'   # Claude: orange
    try { claude --model fable @args } finally { Reset-BrandColor }
}
function codex {
    $standalone = Join-Path $env:LOCALAPPDATA 'Programs\OpenAI\Codex\bin\codex.exe'
    if (Test-Path -LiteralPath $standalone) {
        & $standalone @args
        return
    }
    # winget could not create the "codex" link, so find the real program.
    $exe = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\OpenAI.Codex_*\codex-*-pc-windows-msvc.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $exe) { Write-Host 'Codex CLI is not installed (winget install OpenAI.Codex).'; return }
    & $exe.FullName @args
}
function Get-BestCodexModel {
    # Newest "Astra" (OpenAI's most capable tier) from the model list Codex
    # keeps up to date on this PC; falls back to a known one if that fails.
    $best = 'gpt-6.2-astra'
    try {
        $cache = Get-Content "$HOME\.codex\models_cache.json" -Raw -ErrorAction Stop | ConvertFrom-Json
        $top = $cache.models | Where-Object { $_.visibility -eq 'list' -and $_.slug -match '^gpt-([\d.]+)-astra$' } |
            Sort-Object { $v = $_.slug -replace '^gpt-([\d.]+)-astra$', '$1'; if ($v -notmatch '\.') { $v += '.0' }; [version]$v } -Descending |
            Select-Object -First 1
        if ($top) { $best = $top.slug }
    } catch {}
    $best
}
function ch {
    Set-BrandColor 33 '0d1f3a'    # ChatGPT: blue
    try { codex --model (Get-BestCodexModel) --dangerously-bypass-approvals-and-sandbox @args } finally { Reset-BrandColor }
}
# g -> opens the Grok Bot desktop app (xAI's cloud agents; it has no terminal mode).
#      Grok Build, xAI's terminal coding agent, is also installed: type `grok`.
function g {
    $exe = Join-Path $env:LOCALAPPDATA 'Programs\Grok Bot\Grok Bot.exe'
    if (-not (Test-Path $exe)) { Write-Host 'The Grok Bot app is not installed.'; return }
    Start-Process $exe
}

# --- Local (free, offline) models through Ollama ------------------------------
# q  -> newest Qwen (kept current by ~\.local-ai\update-models.ps1)
# qc -> Qwen3-Coder-Next      o -> OpenAI's open gpt-oss 120b
$OllamaExe = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
function Get-FreeGB { [math]::Round((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1MB, 1) }
function Get-LoadedModels {
    # Models Ollama currently holds in memory: name and size in GB.
    try {
        & $OllamaExe ps 2>$null | Select-Object -Skip 1 | ForEach-Object {
            $t = $_ -split '\s+'
            if ($t[0]) { [pscustomobject]@{ Name = $t[0]; GB = $(if ($t[3] -eq 'MB') { [math]::Round([double]$t[2] / 1024, 1) } else { [double]$t[2] }) } }
        }
    } catch {}
}
# panel / mem -> clickable window: open any model, see memory, close things.
# ss           -> prints the path of the newest screenshot.
function panel { Start-Process powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile', '-File', "`"$HOME\.local-ai\panel.ps1`"" }
function mem { panel }
function ss { Get-Content "$HOME\.local-ai\last-screenshot.txt" -ErrorAction SilentlyContinue }
# memtext -> the same memory list as plain text, closing things by number.
function memtext {
    $protected = '^(System|Idle|Registry|Memory Compression|Secure System|csrss|wininit|winlogon|services|lsass|smss|svchost|dwm|explorer|fontdrvhost|MsMpEng|powershell|pwsh|WindowsTerminal|OpenConsole|conhost|ollama.*|claude|codex.*)$'
    while ($true) {
        $items = @()
        foreach ($m in @(Get-LoadedModels)) { $items += [pscustomobject]@{ Kind = 'AI model'; Name = $m.Name; GB = $m.GB } }
        $items += Get-Process | Group-Object ProcessName | ForEach-Object {
            [pscustomobject]@{ Kind = 'App'; Name = $_.Name; GB = [math]::Round((($_.Group | Measure-Object WorkingSet64 -Sum).Sum) / 1GB, 1) }
        } | Where-Object { $_.GB -ge 0.3 -and $_.Name -notmatch $protected } | Sort-Object GB -Descending | Select-Object -First 12
        Write-Host "`n  Memory free: $(Get-FreeGB) GB. Using the most right now:`n"
        if (-not $items) { Write-Host '  Nothing large is open.'; return }
        for ($n = 0; $n -lt $items.Count; $n++) {
            Write-Host ("  [{0,2}] {1,-9} {2,-34} {3,6} GB" -f ($n + 1), $items[$n].Kind, $items[$n].Name, $items[$n].GB)
        }
        $pick = Read-Host "`n  Number to close (unsaved work in that app is lost), or Enter to finish"
        if (-not $pick) { return }
        $n = 0
        if (-not [int]::TryParse($pick, [ref]$n) -or $n -lt 1 -or $n -gt $items.Count) { Write-Host '  Not one of the numbers.'; continue }
        $target = $items[$n - 1]
        if ($target.Kind -eq 'AI model') { & $OllamaExe stop $target.Name | Out-Null }
        else { Stop-Process -Name $target.Name -Force -ErrorAction SilentlyContinue }
        Write-Host "  Closed $($target.Name)."
        Start-Sleep -Seconds 2
    }
}
function Test-MemoryFor($model, $modelGB) {
    # True if there is room to load the model (or it is already loaded).
    if (@(Get-LoadedModels | ForEach-Object Name) -contains $model) { return $true }
    $need = [math]::Ceiling($modelGB * 1.15)   # model plus working room
    while ($need -gt (Get-FreeGB)) {
        Write-Host "`n  Not enough memory to open ${model}: it needs about $need GB and only $(Get-FreeGB) GB is free." -ForegroundColor Yellow
        $answer = Read-Host '  [M] open the panel to close things   [F] open anyway   [Enter] cancel'
        if ($answer -match '^[mM]') { panel; [void](Read-Host '  Close what you want in the panel, then press Enter here to check again') }
        elseif ($answer -match '^[fF]') { return $true }
        else { return $false }
    }
    $true
}
# Codex's plugins, apps and browser/computer tools add ~120,000 tokens of
# instructions to every chat. A cloud model shrugs that off; a local model
# spends minutes reading it and freezes the PC. Every local shortcut switches
# them off (measured: first reply 332 s -> 27 s). `ch` still has them all.
# Local models also think at "medium": the ChatGPT setting is xhigh, far too slow here.
$LocalCodexArgs = @(@('plugins', 'apps', 'computer_use', 'browser_use', 'browser_use_external', 'image_generation', 'skill_search', 'tool_suggest', 'in_app_browser') | ForEach-Object { '--disable'; $_ }) +
    @('-c', 'mcp_servers={}', '-c', 'model_reasoning_effort=medium', '--dangerously-bypass-approvals-and-sandbox')
function Start-LocalAI($model, $modelGB, $tabIndex, $bgHex, $rest) {
    if (-not (Test-MemoryFor $model $modelGB)) { return }
    Set-BrandColor $tabIndex $bgHex
    # A 65,536-token window, matching OLLAMA_CONTEXT_LENGTH, so Codex tidies up
    # long chats before Ollama would silently cut them off.
    try { codex --oss --local-provider ollama --model $model @LocalCodexArgs -c 'model_context_window=65536' -c "model_auto_compact_token_limit=$(Get-CompactLimit 65536)" @rest }
    finally { Reset-BrandColor }
}
# When Codex tidies up (summarises) a long chat. Left alone it waits until the
# window is about 90% full, and the reply has to fit in what is left: on
# 2026-11-30 that was 4,400 tokens, and a long file write was cut off halfway
# ("Incomplete response returned, reason: max_output_tokens"). Tidying up
# earlier always keeps this much room for one reply: 32,768 tokens on a big
# window, 20,000 on Ollama's 65,536.
function Get-CompactLimit([int]$window) {
    if ($window -ge 100000) { $window - 32768 } elseif ($window -ge 60000) { $window - 20000 } else { [int]($window * 0.6) }
}
# e -> Qwen 27B on Emerald, Ben Goldfeder's engine built for this chip
#      (github.com/BenGoldfeder17/Emerald). It runs its own server instead of
#      Ollama; `e stop` shuts that down. emerald-update installs his newest
#      release (also done daily by the "Emerald update" scheduled task).
#      e keep "task" runs one long task until it is finished: when a round
#      stops for any reason (reply cut off, Emerald crashed or updated), it
#      starts Emerald again and carries on in a fresh chat from its own notes.
#      e keep alone carries on with the newest unfinished task.
function Get-EmeraldCodexArgs($server) {
    @('--model', $server.Model, '-c', 'model_provider=emerald', '-c', 'model_providers.emerald.name=Emerald',
      '-c', "model_providers.emerald.base_url=$($server.Url)", '-c', 'model_providers.emerald.wire_api=responses',
      '-c', "model_context_window=$($server.Context)", '-c', "model_auto_compact_token_limit=$(Get-CompactLimit $server.Context)") + $LocalCodexArgs
}
function e {
    $start = "$HOME\.local-ai\emerald\start-emerald.ps1"
    if ($args.Count -eq 1 -and $args[0] -eq 'stop') { & $start -Stop; return }
    if ($args.Count -ge 1 -and $args[0] -eq 'keep') {
        Set-BrandColor 35 '0d3a2c'
        try { & "$HOME\.local-ai\emerald\keep-going.ps1" -Task (($args | Select-Object -Skip 1) -join ' ') } finally { Reset-BrandColor }
        return
    }
    $server = & $start
    if (-not $server) { return }
    Set-BrandColor 35 '0d3a2c'    # Emerald: emerald green
    try {
        $codexArgs = @(Get-EmeraldCodexArgs $server)
        codex @codexArgs @args
    } finally { Reset-BrandColor }
}
function emerald-update { & "$HOME\.local-ai\emerald\update-emerald.ps1" }
function q {
    $model = 'qwen3.8:27b-q8_0'; $gb = 30
    try {
        $s = Get-Content "$HOME\.local-ai\models.json" -Raw -ErrorAction Stop | ConvertFrom-Json
        if ($s.qwen) { $model = $s.qwen }
        if ($s.qwenGB) { $gb = $s.qwenGB }
    } catch {}
    Start-LocalAI $model $gb 129 '260d3a' $args     # Qwen: purple
}
function qc { Start-LocalAI 'qwen3-coder-next:latest' 52 201 '3a0d33' $args }   # Qwen coder: pink
function o  { Start-LocalAI 'gpt-oss:120b' 65 46 '0d3a14' $args }               # gpt-oss: green

# --- Power shortcuts --------------------------------------------------------
# awake -> the computer never falls asleep
# sleep -> the computer falls asleep after 15 idle minutes
#          (sleep <seconds> still pauses a script, as before)
function awake {
    # Same script as /awake in Claude: also keeps the screen on, because on this
    # laptop "screen off after idle" is standby, and standby is when Windows
    # installs app updates that close Terminal and every tab in it.
    & "$HOME\.claude\scripts\awake.ps1"
}
Remove-Item Alias:sleep -Force -ErrorAction SilentlyContinue
function sleep {
    if ($args.Count) { Start-Sleep @args; return }
    & "$HOME\.claude\scripts\asleep.ps1" -NoSleep | Out-Null   # undo awake (screen, lid) first
    powercfg /change standby-timeout-ac 15; powercfg /change standby-timeout-dc 15
    Write-Host 'Sleep mode: this computer will fall asleep after 15 idle minutes.'
}

# --- Terminal colors by AI brand ---------------------------------------------
# Each AI command colors the tab and the terminal background while it runs,
# then puts the normal look back when it exits. (Windows Terminal only.)
function Set-BrandColor($tabIndex, $bgHex) {
    if (-not $env:WT_SESSION) { return }
    $esc = [char]27
    Write-Host -NoNewline "$esc[2;15;$tabIndex,|"
    Write-Host -NoNewline "$esc]11;rgb:$($bgHex.Substring(0,2))/$($bgHex.Substring(2,2))/$($bgHex.Substring(4,2))$esc\"
}
function Reset-BrandColor {
    if (-not $env:WT_SESSION) { return }
    $esc = [char]27
    Write-Host -NoNewline "$esc[2;15;238,|"
    Write-Host -NoNewline "$esc]111$esc\"
}

# --- Startup menu: every AI command, in its color ------------------------------
# Type `ai` to show it again.
function ai {
    $esc = [char]27
    $qName = 'qwen3.8:27b-q8_0'; $qGB = 30
    try {
        $s = Get-Content "$HOME\.local-ai\models.json" -Raw -ErrorAction Stop | ConvertFrom-Json
        if ($s.qwen) { $qName = $s.qwen }
        if ($s.qwenGB) { $qGB = $s.qwenGB }
    } catch {}
    $rows = @(
        @('c',  208, 'Claude (Fable)',     'Anthropic, cloud', 'none',     'Strongest overall; best for hard coding and big tasks.'),
        @('ch', 33,  'ChatGPT (Astra)',    'OpenAI, cloud',    'none',     'OpenAI''s most capable model, through Codex.'),
        @('g',  250, 'Grok Bot',           'xAI, cloud',       'none',     'Opens the Grok Bot app (your phone bots); not in the terminal.'),
        @('q',  129, $qName,              'Alibaba, local',   "$qGB GB",  'Newest Qwen; light, quick, free and offline.'),
        @('e',  35,  'Qwen 27B on Emerald', 'Alibaba, local',  '25 GB',    'Ben Goldfeder''s engine for this chip; fastest local.'),
        @('qc', 201, 'qwen3-coder-next',   'Alibaba, local',   '52 GB',    'Qwen built for coding agents; free and offline.'),
        @('o',  46,  'gpt-oss 120b',       'OpenAI, local',    '65 GB',    'OpenAI''s open model; biggest local brain, slowest.')
    )
    Write-Host ''
    Write-Host ("  {0,-4} {1,-20} {2,-18} {3,-8} {4}" -f 'TYPE', 'MODEL', 'FROM', 'MEMORY', 'WHAT IT IS')
    foreach ($r in $rows) {
        Write-Host ("$esc[38;5;$($r[1])m  {0,-4} {1,-20} {2,-18} {3,-8} {4}$esc[0m" -f $r[0], $r[2], $r[3], $r[4], $r[5])
    }
    try {
        $os = Get-CimInstance Win32_OperatingSystem -ErrorAction Stop
        $total = [math]::Round($os.TotalVisibleMemorySize / 1MB); $free = [math]::Round($os.FreePhysicalMemory / 1MB)
        Write-Host "`n  This PC: $total GB memory, $free GB free right now. Local models use the MEMORY shown while open."
    } catch {}
    Write-Host "  Also: awake (never sleep)   sleep (sleep after 15 min)   panel (clickable models + memory)   ai (show this list)"
    Write-Host "        e stop (close Emerald)   emerald-update (get Ben's newest Emerald)`n"
}
# --- Tab keeper ---------------------------------------------------------------
# Every tab notes its folder and what it is running (~\.tabkeep). After a crash,
# an update or a restart, `restart` reopens the lost tabs: same folder, same AI,
# same conversation. (`restart -List` shows what is saved; /restart in Claude.)
if (Test-Path "$HOME\.tabkeep\shell.ps1") { . "$HOME\.tabkeep\shell.ps1" }
function restart { & "$HOME\.tabkeep\restore.ps1" @args }

# Update on a new Terminal tab, including tabs opened by the panel or restored with -NoExit.
$shellArgs = [Environment]::GetCommandLineArgs()
if ($Host.Name -eq 'ConsoleHost' -and $env:WT_SESSION -and
    $shellArgs -notcontains '-NonInteractive' -and
    ($shellArgs -contains '-NoExit' -or -not ($shellArgs -match '^-(c|command|f|file|e|enc|encodedcommand)$'))) {
    $updater = Join-Path $HOME 'PCSetup\update-terminal-ai.ps1'
    if (Test-Path -LiteralPath $updater) { & $updater }
}

# Show the menu when a terminal is opened by hand (not when a script starts PowerShell).
if ($Host.Name -eq 'ConsoleHost' -and -not ([Environment]::GetCommandLineArgs() -match '^-(c|command|f|file|e|enc|encodedcommand)$')) { ai }
