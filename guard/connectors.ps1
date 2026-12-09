# Connector (MCP) tools, and the decision for any tool call.

function Test-HasValue($v) {
  if ($null -eq $v) { return $false }
  if ($v -is [string]) { return [bool]$v.Trim() }
  if ($v -is [array]) { return ($v.Count -gt 0) }
  if ($v -is [System.Management.Automation.PSCustomObject]) { return (@($v.PSObject.Properties).Count -gt 0) }
  return $true
}

# The branch a connector commit lands on when it is one that ships: its branch input, or the first shipping
# branch when the input is missing or unreadable. $null for any other branch.
function Get-ShipBranch($v, $rules) {
  $branches = $rules.Ship.branches
  if ($v -isnot [string] -or -not $v.Trim()) { return $branches[0] }
  $b = $v.Trim() -replace '^refs/heads/', ''
  foreach ($x in $branches) { if ($x -eq $b) { return $x } }
  return $null
}

# A rule's verdict for this call, or $null when the rule's condition does not hold.
function Resolve-Ask($ask, $toolInput, $rules) {
  if ($ask.when -and -not (Test-HasValue (Get-RawProp $toolInput $ask.when))) { return $null }
  if (-not $ask.branchInput) { return (New-Verdict 'ask' $ask.why $ask.say) }
  $branch = Get-ShipBranch (Get-RawProp $toolInput $ask.branchInput) $rules
  if (-not $branch) { return $null }
  return (New-Verdict 'ask' $ask.why $ask.say.Replace('{branch}', $branch))
}

function Find-ConnectorVerdict([string]$server, [string]$name, $toolInput, $rules) {
  $c = $rules.Connectors; $key = $name.ToLowerInvariant()
  if ($c.names.ContainsKey($key)) { $v = Resolve-Ask $c.names[$key] $toolInput $rules; if ($v) { return $v } }
  $words = @(Split-Words $name)
  foreach ($w in $words) {
    if ($c.readVerbs -contains $w) { return (New-Verdict 'allow' '' '') }
    if ($c.verbs.ContainsKey($w)) { $v = Resolve-Ask $c.verbs[$w] $toolInput $rules; if ($v) { return $v } }
  }
  foreach ($p in $c.pairs) {
    if (@($p.all | Where-Object { $words -notcontains $_ }).Count -gt 0) { continue }
    $v = Resolve-Ask $p $toolInput $rules
    if ($v) { return $v }
  }
  $serverWords = @(Split-Words $server)
  foreach ($s in $c.spendServers) { if ($serverWords -contains $s) { return (New-Verdict 'ask' 'spend' $c.spendServerSay) } }
  return (New-Verdict 'allow' '' '')
}

function Split-McpName([string]$tool) {
  $rest = $tool.Substring(5); $i = $rest.IndexOf('__')
  if ($i -lt 0) { return @{ server = $rest; name = '' } }
  return @{ server = $rest.Substring(0, $i); name = $rest.Substring($i + 2) }
}

# One argument of a program run without a shell, as one word for the guard's shell reader: anything but plain
# characters is quoted, so a # or a > inside it is not read as a comment or a redirection.
function Format-ExecArg([string]$a) {
  if ($a -match '^[\w./:@=+,%^~-]+$') { return $a }
  return '"' + ($a -replace '"', "'") + '"'
}

# The commands a connector tool would run: each string command, cmd or script input, followed by its args or
# arguments list when it has one, at the top level or one object down (some servers wrap it in requestBody).
function Get-McpCommandTexts($toolInput) {
  $objs = @($toolInput)
  if ($toolInput -is [System.Management.Automation.PSCustomObject]) {
    $objs += @($toolInput.PSObject.Properties | Where-Object { $_.Value -is [System.Management.Automation.PSCustomObject] } | ForEach-Object { $_.Value })
  }
  $texts = New-Object System.Collections.ArrayList
  foreach ($o in $objs) {
    foreach ($k in 'command', 'cmd', 'script') {
      $s = Get-Str $o $k
      if ([string]::IsNullOrWhiteSpace($s)) { continue }
      foreach ($listName in 'args', 'arguments') {
        $list = Get-RawProp $o $listName
        if ($list -isnot [array]) { continue }
        $words = @($list | Where-Object { $_ -is [string] -or $_ -is [ValueType] } | ForEach-Object { Format-ExecArg ([string]$_) })
        if ($words.Count -gt 0) { $s += ' ' + ($words -join ' ') }
      }
      [void]$texts.Add($s)
    }
  }
  return , @($texts)
}

# Every command a connector tool would run is judged like a shell command, whatever the tool is called. It runs
# on another computer, so its ships are never covered by a local check. $null when nothing asks.
function Test-McpCommands($toolInput, $rules, $ctx) {
  foreach ($s in (Get-McpCommandTexts $toolInput)) {
    $v = Test-Command $s $rules $ctx $true
    if ($v.verdict -ne 'allow') { return $v }
  }
  return $null
}

function Test-McpCall([string]$tool, $toolInput, $rules, $ctx) {
  $shell = Test-McpCommands $toolInput $rules $ctx
  if ($shell) { return $shell }
  $d = $rules.Drive; $n = Split-McpName $tool; $pre = $d.bridgeScreenPrefix
  if ($d.bridgeServers -contains $n.server) {
    if ($n.name.Contains('__')) { $n = Split-McpName ('mcp__' + $n.name) }
    elseif ($n.name -eq $pre) { return (Test-DriveCall 'screen' $pre $toolInput $rules $ctx) }
    elseif ($n.name.StartsWith($pre + '_')) { return (Test-DriveCall 'screen' $n.name.Substring($pre.Length + 1) $toolInput $rules $ctx) }
  }
  if ($d.screenServers -contains $n.server) { return (Test-DriveCall 'screen' $n.name $toolInput $rules $ctx) }
  if ($d.browserServers -contains $n.server) { return (Test-DriveCall 'browser' $n.name $toolInput $rules $ctx) }
  $v = Find-ConnectorVerdict $n.server $n.name $toolInput $rules
  if ($v.why -ne 'ship') { return $v }
  # A connector ships from somewhere else, so only AIDINAL_SHIP_SELF_CHECKING can let it pass the checks gate.
  return (Test-ShipGate @(@{ say = $v.say; index = 0; dir = $ctx.Cwd; refs = @(); checkable = $false }) $tool $ctx)
}

function Get-Decision($call, $rules, $ctx) {
  $tool = Get-Str $call 'tool_name'
  if (-not $tool) { return (New-Verdict 'block' 'unreadable' '') }
  $toolInput = Get-Prop $call 'tool_input'
  if ($rules.ShellTools -contains $tool) { return (Test-ShellCall $tool $toolInput $rules $ctx) }
  if ($rules.WriteTools -contains $tool) { return (Test-WriteCall $toolInput $rules $ctx) }
  if ($tool.StartsWith('mcp__', [StringComparison]::OrdinalIgnoreCase)) { return (Test-McpCall $tool $toolInput $rules $ctx) }
  return (New-Verdict 'allow' '' '')
}
