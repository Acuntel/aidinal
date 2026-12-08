# Tab keeper: shared code for the watcher (daemon.ps1) and `restart` (restore.ps1).
# Keep this file plain ASCII: Windows PowerShell 5.1 reads it without a BOM.
#
# How it fits together
#   shell.ps1   runs in every Windows Terminal tab (loaded by the PowerShell profile).
#               It writes tabs\<id>.json: the folder the tab is in and the command
#               it is running right now (nothing when it sits at the prompt).
#   daemon.ps1  one hidden background process. Every 10 seconds it checks which tabs
#               are still alive, notes which conversation each AI tool has open, and
#               when a tab dies together with its Terminal it moves the record to
#               lost\<time>\ (a "batch").
#   restore.ps1 reopens a batch: same folder, same tool, same conversation.

$TK = @{}
$TK.Root = if ($env:TABKEEP_ROOT) { $env:TABKEEP_ROOT } else { Join-Path $HOME '.tabkeep' }
$TK.Tabs = Join-Path $TK.Root 'tabs'
$TK.Lost = Join-Path $TK.Root 'lost'
$TK.Log  = Join-Path $TK.Root 'log.txt'
$TK.Uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
foreach ($d in $TK.Tabs, $TK.Lost) { if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null } }

function Write-TKLog([string]$Message) {
    try { Add-Content -LiteralPath $TK.Log -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $Message) -ErrorAction Stop } catch {}
}
function Read-TKJson([string]$Path) {
    try { Get-Content -LiteralPath $Path -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop } catch { $null }
}
function Write-TKJson([string]$Path, $Object) {
    $clean = [ordered]@{}
    foreach ($k in @($Object.Keys | Sort-Object)) { if ($k -ne '_dirty') { $clean[$k] = $Object[$k] } }
    $tmp = "$Path.tmp"
    [IO.File]::WriteAllText($tmp, ($clean | ConvertTo-Json -Depth 5 -Compress))
    Move-Item -LiteralPath $tmp -Destination $Path -Force
}
function ConvertTo-TKHash($Object) {
    $h = @{}
    if ($Object) { foreach ($p in $Object.PSObject.Properties) { $h[$p.Name] = $p.Value } }
    $h
}
function Set-TKField($Hash, [string]$Key, $Value) {
    if ("$($Hash[$Key])" -ne "$Value") { $Hash[$Key] = $Value; $Hash['_dirty'] = $true }
}
function Get-TKStart($ProcId) {
    try { (Get-Process -Id $ProcId -ErrorAction Stop).StartTime.ToFileTimeUtc().ToString() } catch { $null }
}
# True when that process is still running AND is the same one we recorded
# (Windows hands old process numbers to new programs).
function Test-TKAlive($ProcId, $Start) {
    if (-not $ProcId) { return $false }
    $p = Get-Process -Id $ProcId -ErrorAction SilentlyContinue
    if (-not $p) { return $false }
    if (-not $Start) { return $true }
    try { return ($p.StartTime.ToFileTimeUtc().ToString() -eq "$Start") } catch { return $true }
}

# Which AI tool a typed command starts (the shortcuts come from the PowerShell profile).
function Get-TKTool([string]$FirstWord) {
    switch -Regex ($FirstWord) {
        '^(c|claude)$'           { return 'claude' }
        '^(ch|q|qc|o|e|codex)$'  { return 'codex' }
        '^grok$'                 { return 'grok' }
        '^ollama$'               { return 'ollama' }
    }
    $null
}
function Get-TKProcKind([string]$Name) {
    if ($Name -match '^claude(\.exe)?$') { return 'claude' }
    if ($Name -match '^codex.*\.exe$' -and $Name -notmatch 'sandbox|computer|host') { return 'codex' }
    if ($Name -match '^grok(\.exe)?$') { return 'grok' }
    $null
}
# The AI tool running under a tab's shell (direct child, or one level below).
function Find-TKToolProc($ShellPid, $ByParent) {
    $kids = @($ByParent["$ShellPid"])
    foreach ($level in 1, 2) {
        foreach ($k in $kids) {
            if (-not $k) { continue }
            $kind = Get-TKProcKind $k.Name
            if ($kind) { return @{ Pid = $k.ProcessId; Kind = $kind; Cmd = "$($k.CommandLine)"; Created = $k.CreationDate } }
        }
        $next = @(); foreach ($k in $kids) { if ($k) { $next += @($ByParent["$($k.ProcessId)"]) } }
        $kids = $next
    }
    $null
}
# Claude Code keeps a small file per running process naming its conversation.
function Get-TKClaudeSession($Tool) {
    $reg = Read-TKJson (Join-Path $HOME ".claude\sessions\$($Tool.Pid).json")
    if ($reg -and $reg.sessionId) { return @{ Id = "$($reg.sessionId)"; Cwd = "$($reg.cwd)" } }
    if ($Tool.Cmd -match "(?:--resume|-r)[ =]+`"?($($TK.Uuid))") { return @{ Id = $Matches[1]; Cwd = $null } }
    $null
}
# The folder a Claude conversation belongs to, read from its saved transcript.
# Claude can only resume a conversation from the folder it was started in.
function Get-TKClaudeCwd([string]$SessionId) {
    $f = Get-Item -Path (Join-Path $HOME ".claude\projects\*\$SessionId.jsonl") -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $f) { return $null }
    foreach ($line in @(Get-Content -LiteralPath $f.FullName -TotalCount 40 -ErrorAction SilentlyContinue)) {
        if ($line -match '"cwd":"((?:[^"\\]|\\.)+)"') { return $Matches[1].Replace('\\', '\') }
    }
    $null
}
# Codex (ChatGPT and every local model) writes one "rollout" file per conversation.
# The one this process owns: created after the process started, in the same folder,
# and not already matched to another tab.
function Get-TKCodexSession($Tool, [string]$Cwd, $Claimed) {
    if ($Tool.Cmd -match "\bresume\s+`"?($($TK.Uuid))") { return $Matches[1] }
    if (-not $Tool.Created) { return $null }
    $since = ([datetime]$Tool.Created).AddSeconds(-3)
    $root = Join-Path $HOME '.codex\sessions'
    $files = @()
    for ($day = $since.Date; $day -le (Get-Date).Date; $day = $day.AddDays(1)) {
        $dir = Join-Path $root $day.ToString('yyyy\\MM\\dd')
        if (Test-Path -LiteralPath $dir) { $files += @(Get-ChildItem -LiteralPath $dir -Filter 'rollout-*.jsonl' -File -ErrorAction SilentlyContinue | Where-Object { $_.CreationTime -ge $since }) }
    }
    $needle = if ($Cwd) { '"cwd":"' + $Cwd.TrimEnd('\').Replace('\', '\\') + '"' } else { $null }
    foreach ($f in ($files | Sort-Object CreationTime)) {
        if ($f.Name -notmatch "($($TK.Uuid))\.jsonl$") { continue }
        $id = $Matches[1]
        if ($Claimed -contains $id) { continue }
        $first = $null
        try {
            $fs = New-Object IO.FileStream($f.FullName, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::ReadWrite)
            $sr = New-Object IO.StreamReader($fs)
            $first = $sr.ReadLine()
            $sr.Dispose(); $fs.Dispose()
        } catch { continue }
        if (-not $first) { continue }
        if ($first -match '"originator":"([^"]+)"' -and $Matches[1] -notmatch 'tui|cli') { continue }   # desktop app, not a terminal chat
        if ($needle -and $first.IndexOf($needle, [StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
        return $id
    }
    $null
}
# For a tab the shell hook does not cover (opened before the hook existed, or
# started some other way): work out the shortcut from the program that is running.
function Get-TKInferredCommand($Tool) {
    $cl = $Tool.Cmd
    switch ($Tool.Kind) {
        'claude' {
            $line = if ($cl -match '--model\s+fable') { 'c' } else { 'claude' }
            if ($cl -match '--dangerously-skip-permissions') { $line += ' --dangerously-skip-permissions' }
            return $line
        }
        'codex' {
            if ($cl -match 'model_provider=emerald') { return 'e' }
            if ($cl -match '--oss') {
                if ($cl -match '--model\s+"?\S*coder') { return 'qc' }
                if ($cl -match '--model\s+"?gpt-oss') { return 'o' }
                return 'q'
            }
            if ($cl -match '--dangerously-bypass-approvals-and-sandbox') { return 'ch' }
            return 'codex'
        }
        'grok' { return 'grok' }
    }
    $null
}

function Get-TKBatchDir {
    $newest = Get-ChildItem -LiteralPath $TK.Lost -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
    if ($newest -and -not (Test-Path -LiteralPath (Join-Path $newest.FullName '.restored'))) {
        $made = [datetime]::MinValue
        if ([datetime]::TryParseExact($newest.Name, 'yyyyMMdd-HHmmss', [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::None, [ref]$made) -and ((Get-Date) - $made).TotalSeconds -lt 120) { return $newest.FullName }
    }
    $dir = Join-Path $TK.Lost (Get-Date).ToString('yyyyMMdd-HHmmss')
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    $dir
}

# One pass over every recorded tab. Returns the batch folder if tabs were lost in this pass.
#   -Deep also reads the process list: finds each tab's Terminal, its AI tool and that
#         tool's conversation, and picks up tabs the shell hook does not cover.
function Invoke-TKSweep([switch]$Deep) {
    $lock = New-Object Threading.Mutex($false, 'Local\TabKeepSweep')
    $held = $false
    try { $held = $lock.WaitOne(8000) } catch [Threading.AbandonedMutexException] { $held = $true }
    if (-not $held) { return $null }
    try {
        $now = Get-Date
        $batch = $null
        $files = @(Get-ChildItem -LiteralPath $TK.Tabs -Filter '*.json' -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike '*.meta.json' })
        $tabs = @()
        foreach ($f in $files) {
            $rec = Read-TKJson $f.FullName
            if (-not $rec -or -not $rec.shellPid) {
                if (($now - $f.LastWriteTime).TotalMinutes -gt 2) { Remove-Item -LiteralPath $f.FullName -Force -ErrorAction SilentlyContinue }
                continue
            }
            $metaPath = $f.FullName -replace '\.json$', '.meta.json'
            $tabs += @{ File = $f.FullName; MetaPath = $metaPath; Rec = $rec; Meta = (ConvertTo-TKHash (Read-TKJson $metaPath)) }
        }
        foreach ($t in $tabs) { if (-not $t.Meta.wtPid -and (Test-TKAlive $t.Rec.shellPid $t.Rec.shellStart)) { $Deep = $true } }

        $byParent = $null; $byPid = $null
        if ($Deep) {
            $byParent = @{}; $byPid = @{}
            foreach ($p in @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CommandLine, CreationDate, ExecutablePath -ErrorAction SilentlyContinue)) {
                $byPid["$($p.ProcessId)"] = $p
                $key = "$($p.ParentProcessId)"
                if (-not $byParent.ContainsKey($key)) { $byParent[$key] = @() }
                $byParent[$key] += $p
            }
            # Tabs with no record of their own: adopt the ones running an AI tool.
            $known = @{}; foreach ($t in $tabs) { $known["$($t.Rec.shellPid)"] = $true }
            foreach ($wt in @($byPid.Values | Where-Object { $_.Name -eq 'WindowsTerminal.exe' })) {
                foreach ($sh in @($byParent["$($wt.ProcessId)"])) {
                    if (-not $sh -or $sh.Name -notmatch '^(powershell|pwsh|cmd)\.exe$' -or $known["$($sh.ProcessId)"]) { continue }
                    $tool = Find-TKToolProc $sh.ProcessId $byParent
                    if (-not $tool) { continue }
                    $line = Get-TKInferredCommand $tool
                    if (-not $line) { continue }
                    $rec = [pscustomobject]@{ id = "adopt-$($sh.ProcessId)"; shellPid = [int]$sh.ProcessId; shellStart = (Get-TKStart $sh.ProcessId); cwd = $null; cmd = $line; cmdAt = $now.ToString('o'); adopted = $true }
                    $file = Join-Path $TK.Tabs "$($rec.id).json"
                    Write-TKJson $file (ConvertTo-TKHash $rec)
                    $tabs += @{ File = $file; MetaPath = ($file -replace '\.json$', '.meta.json'); Rec = $rec; Meta = @{} }
                }
            }
        }
        $claimed = @(); foreach ($t in $tabs) { if ($t.Meta.toolKind -eq 'codex' -and $t.Meta.session) { $claimed += "$($t.Meta.session)" } }

        foreach ($t in $tabs) {
            $rec = $t.Rec; $meta = $t.Meta
            if (Test-TKAlive $rec.shellPid $rec.shellStart) {
                Set-TKField $meta 'goneSince' $null
                if ($Deep) {
                    $me = $byPid["$($rec.shellPid)"]
                    if ($me) {
                        $parent = $byPid["$($me.ParentProcessId)"]
                        if ($parent -and $parent.Name -eq 'WindowsTerminal.exe') {
                            $path = "$($parent.ExecutablePath)"
                            if (-not $path -and "$($parent.CommandLine)" -match '^"([^"]+)"') { $path = $Matches[1] }
                            Set-TKField $meta 'wtPid' ([int]$parent.ProcessId)
                            Set-TKField $meta 'wtStart' (Get-TKStart $parent.ProcessId)
                            Set-TKField $meta 'wtPath' $path
                        }
                    }
                    $kind = if ($rec.cmd) { Get-TKTool (("$($rec.cmd)".Trim() -split '\s+')[0]) } else { $null }
                    $tool = if ($kind -and $kind -ne 'ollama') { Find-TKToolProc $rec.shellPid $byParent } else { $null }
                    if ($tool) {
                        if ("$($meta.toolPid)" -ne "$($tool.Pid)") { Set-TKField $meta 'toolPid' ([int]$tool.Pid); Set-TKField $meta 'session' $null; Set-TKField $meta 'toolCwd' $null }
                        Set-TKField $meta 'toolKind' $tool.Kind
                        if ($tool.Kind -eq 'claude') {
                            $s = Get-TKClaudeSession $tool
                            if ($s) {
                                if ("$($meta.session)" -ne $s.Id) { Set-TKField $meta 'toolCwd' $null }
                                Set-TKField $meta 'session' $s.Id
                                if ($s.Cwd) { Set-TKField $meta 'toolCwd' $s.Cwd }
                                elseif (-not $meta.toolCwd) { Set-TKField $meta 'toolCwd' (Get-TKClaudeCwd $s.Id) }
                            }
                        } elseif ($tool.Kind -eq 'codex' -and -not $meta.session) {
                            $id = Get-TKCodexSession $tool "$($rec.cwd)" $claimed
                            if ($id) { Set-TKField $meta 'session' $id; $claimed += $id }
                        }
                    } else {
                        foreach ($k in 'toolPid', 'toolKind', 'session', 'toolCwd') { Set-TKField $meta $k $null }
                        if ($rec.adopted) {   # an adopted tab back at its prompt: nothing left to restore
                            Remove-Item -LiteralPath $t.File, $t.MetaPath -Force -ErrorAction SilentlyContinue
                            continue
                        }
                    }
                }
                if ($meta['_dirty']) { Write-TKJson $t.MetaPath $meta }
                continue
            }
            # The tab's shell is gone.
            $wtAlive = $false
            if ($meta.wtPid) { $wtAlive = Test-TKAlive $meta.wtPid $meta.wtStart }
            else {
                # The tab closed before its Terminal was noted. A Terminal that was
                # already running when the tab started is taken to be its Terminal.
                foreach ($w in @(Get-Process -Name WindowsTerminal -ErrorAction SilentlyContinue)) {
                    try { if ($w.StartTime.ToFileTimeUtc() -lt [long]"$($rec.shellStart)") { $wtAlive = $true } } catch {}
                }
            }
            if ($wtAlive) {
                # Its Terminal is still running, so somebody closed just this tab.
                # Wait one more pass in case the Terminal is on its way down too.
                if (-not $meta.goneSince) { Set-TKField $meta 'goneSince' $now.ToString('o'); Write-TKJson $t.MetaPath $meta }
                elseif (($now - [datetime]$meta.goneSince).TotalSeconds -ge 12) { Remove-Item -LiteralPath $t.File, $t.MetaPath -Force -ErrorAction SilentlyContinue }
                continue
            }
            # The Terminal died with it (crash, update, restart): keep it as lost.
            if (-not $batch) { $batch = Get-TKBatchDir }
            $merged = ConvertTo-TKHash $rec
            foreach ($k in @($meta.Keys)) { if ($k -ne '_dirty' -and $k -ne 'goneSince') { $merged[$k] = $meta[$k] } }
            $merged['lostAt'] = $now.ToString('o')
            Write-TKJson (Join-Path $batch "$($rec.id).json") $merged
            Remove-Item -LiteralPath $t.File, $t.MetaPath -Force -ErrorAction SilentlyContinue
        }
        if ($batch) { Write-TKLog "Lost tabs saved in $batch" }
        return $batch
    } finally {
        if ($held) { $lock.ReleaseMutex() }
        $lock.Dispose()
    }
}

# What to type to bring one lost tab back.
#   Kind  ai    -> run Line (it resumes the conversation)
#         other -> do not run it; show it and put it one Up-arrow away
#         idle  -> just open the folder
function Get-TKRestorePlan($Tab) {
    $cmd = "$($Tab.cmd)".Trim()
    $cwd = "$($Tab.toolCwd)"; if (-not $cwd) { $cwd = "$($Tab.cwd)" }
    if (-not $cwd -or -not (Test-Path -LiteralPath $cwd)) { $cwd = $HOME }
    if ($cwd.Length -gt 3) { $cwd = $cwd.TrimEnd('\') }
    $plan = @{ Kind = 'idle'; Line = $null; Cwd = $cwd; Note = 'empty tab' }
    if (-not $cmd) { return $plan }
    $first = ($cmd -split '\s+')[0]
    $rest = $cmd.Substring($first.Length).Trim()
    $sid = if ($Tab.session) { "$($Tab.session)" } else { $null }
    switch (Get-TKTool $first) {
        'claude' {
            $keep = ''
            if ($rest -match '--dangerously-skip-permissions') { $keep += ' --dangerously-skip-permissions' }
            if ($rest -match '--model[ =]+(\S+)') { $keep += " --model $($Matches[1])" }
            if ($rest -match '--permission-mode[ =]+(\S+)') { $keep += " --permission-mode $($Matches[1])" }
            if ($Tab.toolKind -ne 'claude') { $sid = $null }
            if (-not $sid -and $rest -match "(?:--resume|-r)[ =]+($($TK.Uuid))") { $sid = $Matches[1] }
            $plan.Kind = 'ai'
            if ($sid) { $plan.Line = "$first$keep --resume $sid"; $plan.Note = 'Claude, same conversation' }
            else { $plan.Line = "$first$keep --resume"; $plan.Note = 'Claude; pick the conversation from its list' }
        }
        'codex' {
            $base = ($cmd -replace "\s+resume(\s+--last|\s+$($TK.Uuid))?\s*$", '').Trim()
            if ($Tab.toolKind -ne 'codex') { $sid = $null }
            if (-not $sid -and $cmd -match "\sresume\s+($($TK.Uuid))") { $sid = $Matches[1] }
            $plan.Kind = 'ai'
            if ($sid) { $plan.Line = "$base resume $sid"; $plan.Note = "$first, same conversation" }
            elseif ($Tab.toolPid) { $plan.Line = $base; $plan.Note = "$first, new chat (nothing had been said in it yet)" }
            else { $plan.Line = "$base resume"; $plan.Note = "$first; pick the conversation from its list" }
        }
        'grok' {
            $base = ($cmd -replace '\s+(-c|--continue)(?=\s|$)', '').Trim()
            $plan.Kind = 'ai'; $plan.Line = "$base --continue"; $plan.Note = 'Grok, most recent conversation in that folder'
        }
        'ollama' {
            if ($rest -match '^run\b') { $plan.Kind = 'ai'; $plan.Line = $cmd; $plan.Note = 'model reopened; Ollama itself keeps no chat history' }
            else { $plan.Kind = 'other'; $plan.Line = $cmd; $plan.Note = 'was running this; not re-run automatically' }
        }
        default { $plan.Kind = 'other'; $plan.Line = $cmd; $plan.Note = 'was running this; not re-run automatically' }
    }
    $plan
}
