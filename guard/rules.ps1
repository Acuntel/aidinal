# Reading guard-rules.json. A missing or broken rules file throws, which blocks every call.

# ---------- rules ----------

function New-Regex([string]$pattern) {
  $opts = [Text.RegularExpressions.RegexOptions]::IgnoreCase -bor [Text.RegularExpressions.RegexOptions]::CultureInvariant
  return (New-Object System.Text.RegularExpressions.Regex($pattern, $opts, $script:REGEX_TIMEOUT))
}

# One regex that matches wherever any of the patterns does. A pattern that names a group by number or name (\1,
# \k<name>, (?(1)...)) would point at another pattern's group once joined, so then the joined regex matches
# everything instead and each pattern is still tried on its own.
function Join-AnyRegex($patterns) {
  foreach ($p in $patterns) { if ($p -match '\\(?:[1-9]|k)|\(\?\(') { return (New-Regex '') } }
  return (New-Regex (@($patterns) -join '|'))
}

# Like Get-Prop, but a list comes back whole, so an empty list stays a list. Assign it; never wrap it in @().
function Get-RawProp($obj, [string]$name) {
  if ($obj -is [System.Collections.IDictionary]) { if ($obj.Contains($name)) { return , $obj[$name] }; return $null }
  if ($obj -isnot [System.Management.Automation.PSCustomObject]) { return $null }
  $p = $obj.PSObject.Properties[$name]
  if ($null -eq $p) { return $null }
  return , $p.Value
}

# A key the rules file must hold. An empty list is a value: it turns that rule off. Assign the result; never wrap it in @().
function Get-Need($obj, [string]$name) {
  $v = Get-RawProp $obj $name
  if ($null -eq $v) { throw "The rules file has no $name." }
  return , $v
}

# Returns the array itself (never unrolled): assign it or loop over it, do not wrap it in @().
function Get-NeedList($obj, [string]$name) {
  $v = Get-Need $obj $name
  if ($v -isnot [array]) { throw "The rules file has a bad entry in $name." }
  foreach ($x in $v) { if ($x -isnot [string] -or -not $x) { throw "The rules file has a bad entry in $name." } }
  return , $v
}

# A connector rule says what kind of ask it is (send, spend or ship) and what the orb wants to do. It may also
# hold "when" (ask only when that input is not empty) or "branchInput" (ask only when that input names a
# branch that ships, or is missing).
function Get-Ask($entry, [string]$name) {
  $why = Get-Str $entry 'why'; $say = Get-Str $entry 'say'
  if (-not $say -or $why -notin 'send', 'spend', 'ship') { throw "The rules file has a bad entry in $name." }
  $ask = @{ why = $why; say = $say; when = ''; branchInput = '' }
  foreach ($k in 'when', 'branchInput') {
    if ($null -eq (Get-RawProp $entry $k)) { continue }
    $ask[$k] = [string](Get-Str $entry $k)
    if (-not $ask[$k]) { throw "The rules file has a bad entry in $name." }
  }
  return $ask
}

function Get-NeedMap($obj, [string]$name) {
  $map = @{}
  foreach ($p in (Get-Need $obj $name).PSObject.Properties) { $map[$p.Name.ToLowerInvariant()] = Get-Ask $p.Value $name }
  return $map
}

function Read-CommandRules($json) {
  $groups = @()
  foreach ($g in (Get-Need $json 'commands')) {
    $why = Get-Str $g 'why'
    if ($why -ne 'send' -and $why -ne 'spend') { throw 'The rules file has a command group that is not a send or a spend.' }
    $regex = @(foreach ($p in (Get-NeedList $g 'patterns')) { New-Regex $p })
    $groups += , @{ why = $why; say = [string](Get-Need $g 'say'); regex = $regex }
  }
  if ($groups.Count -eq 0) { throw 'The rules file has no command groups.' }
  return , $groups
}

# A ship command with "checkable": false never ships the local HEAD, so a passing local check cannot cover it.
# {name} in a pattern stands for ship.parts.name, such as {exe} for a .cmd, .exe or .ps1 after a tool's name.
function Read-ShipCommand($entry, $parts) {
  $checkable = Get-RawProp $entry 'checkable'
  if ($null -ne $checkable -and $checkable -isnot [bool]) { throw 'The rules file has a bad entry in ship commands.' }
  $pattern = [string](Get-Need $entry 'pattern')
  foreach ($k in $parts.Keys) { $pattern = $pattern.Replace('{' + $k + '}', $parts[$k]) }
  return @{ say = [string](Get-Need $entry 'say'); regex = (New-Regex $pattern); checkable = ($null -eq $checkable -or $checkable) }
}

function Read-ShipRules($json) {
  $ship = Get-Need $json 'ship'
  $parts = @{}
  foreach ($p in (Get-Need $ship 'parts').PSObject.Properties) {
    if ($p.Value -isnot [string] -or -not $p.Value) { throw 'The rules file has a bad entry in ship parts.' }
    $parts[$p.Name] = $p.Value
  }
  $cmds = @(foreach ($s in (Get-Need $ship 'commands')) { Read-ShipCommand $s $parts })
  $branches = Get-NeedList $ship 'branches'
  if ($branches.Count -eq 0) { throw 'The rules file names no branch that ships.' }
  $packages = @{}
  foreach ($p in (Get-Need $ship 'packages').PSObject.Properties) {
    if ($p.Value -isnot [string] -or $p.Value -notmatch '^[\w.-]+$') { throw 'The rules file has a bad entry in ship packages.' }
    $packages[$p.Name.ToLowerInvariant()] = $p.Value.ToLowerInvariant()
  }
  $names = @(foreach ($n in (Get-NeedList $ship 'nameCommands')) { ($n.Trim().ToLowerInvariant() -split '\s+') -join ' ' })
  return @{ branches = $branches; pushSay = [string](Get-Need $ship 'pushSay'); commands = $cmds; placeOptions = (Get-NeedList $ship 'placeOptions')
    packages = $packages; verbs = (Get-NeedList $ship 'verbs'); valueOptions = (Get-NeedList $ship 'valueOptions'); nameCommands = $names
    unsureSay = [string](Get-Need $ship 'unsureSay') }
}

function Read-ConnectorRules($json) {
  $c = Get-Need $json 'connectors'
  $pairs = @(foreach ($p in (Get-Need $c 'pairs')) { (Get-Ask $p 'pairs') + @{ all = (Get-NeedList $p 'all') } })
  return @{ readVerbs = (Get-NeedList $c 'readVerbs'); verbs = (Get-NeedMap $c 'verbs'); names = (Get-NeedMap $c 'names'); pairs = $pairs
    spendServers = (Get-NeedList $c 'spendServers'); spendServerSay = [string](Get-Need $c 'spendServerSay') }
}

function Read-DriveRules($json) {
  $d = Get-Need $json 'drive'
  $out = @{ screenSay = [string](Get-Need $d 'screenSay'); browserSay = [string](Get-Need $d 'browserSay'); bridgeScreenPrefix = [string](Get-Need $d 'bridgeScreenPrefix') }
  foreach ($k in 'screenServers', 'browserServers', 'bridgeServers', 'actionTools', 'passiveActions', 'passiveTools') { $out[$k] = Get-NeedList $d $k }
  return $out
}

# A list that may be missing (it counts as empty); any item that is not text makes the file wrong.
function Get-OptionalList($obj, [string]$name) {
  if ($null -eq (Get-Prop $obj $name)) { return , @() }
  $list = Get-NeedList $obj $name
  return , $list
}

function Read-Rules([string]$dir = $script:Root) {
  $script:Stage = 'rules'
  $file = Join-Path $dir 'guard-rules.json'
  if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw 'The rules file guard-rules.json is missing.' }
  $json = ConvertFrom-JsonSafe ([IO.File]::ReadAllText($file, $script:Utf8))
  if ($null -eq $json) { throw 'The rules file guard-rules.json is not valid JSON.' }
  if ((Get-Prop $json 'v') -ne 1 -or -not (Test-IsNumber (Get-Prop $json 'v'))) { throw 'The rules file guard-rules.json is not version 1.' }
  $prot = Get-Need $json 'protected'
  $rules = @{ ShellTools = (Get-NeedList $json 'shellTools'); WriteTools = (Get-NeedList $json 'writeTools'); Commands = (Read-CommandRules $json)
    Ship = (Read-ShipRules $json); Code = @{ connectSay = [string](Get-Need (Get-Need $json 'code') 'connectSay'); unreadSay = [string](Get-Need (Get-Need $json 'code') 'unreadSay') }
    Connectors = (Read-ConnectorRules $json); Drive = (Read-DriveRules $json)
    Protected = @{ root = (Get-NeedList $prot 'root'); data = (Get-NeedList $prot 'data'); orb = (Get-NeedList $prot 'orb')
      anywhere = (Get-NeedList $prot 'anywhere'); say = [string](Get-Need $prot 'say'); anywhereSay = [string](Get-Need $prot 'anywhereSay')
      config = (Get-OptionalList $prot 'config') } }
  # Every command pattern as one, and every ship pattern with git push as one, so a command that matches none is
  # told apart with one match.
  $all = @(foreach ($g in $rules.Commands) { foreach ($rx in $g.regex) { '(?:' + $rx.ToString() + ')' } })
  $rules['CommandsAny'] = $(if ($all.Count -gt 0) { Join-AnyRegex $all } else { $null })
  $ships = @(foreach ($s in $rules.Ship.commands) { '(?:' + $s.regex.ToString() + ')' }) + @('(?:' + $script:PushRx.ToString() + ')')
  $rules.Ship['anyRx'] = Join-AnyRegex $ships
  $script:Stage = 'decide'
  return $rules
}
