# What the Approve window shows, the window itself, and drawing it off screen (test only).

# ---------- what the window shows ----------

function Format-Value($v) {
  if ($v -is [string]) { return $v }
  if ($null -eq $v) { return 'null' }
  return (ConvertTo-Json -InputObject $v -Compress -Depth 20)
}

# Exactly what will run: the command for a shell, else the tool and each of its inputs.
function Get-Subject($call, $rules) {
  $tool = [string](Get-Str $call 'tool_name'); $ti = Get-Prop $call 'tool_input'
  if ($rules.ShellTools -contains $tool) {
    $cmd = Get-Str $ti 'command'
    if ($cmd) { return $cmd }
    $url = Get-Str (Get-Prop $ti 'ws') 'url'
    if ($url) { return $url }
  }
  $lines = New-Object System.Collections.ArrayList
  [void]$lines.Add($tool)
  if ($ti -is [System.Management.Automation.PSCustomObject]) {
    foreach ($p in $ti.PSObject.Properties) { [void]$lines.Add($p.Name + ': ' + (Format-Value $p.Value)) }
  }
  return ($lines -join "`n")
}

function Find-Model([string]$raw) {
  if (-not $raw) { return $null }
  $json = Read-JsonFile (Join-Path $script:Root 'models.json')
  foreach ($m in @(Get-Prop $json 'models')) {
    foreach ($k in 'id', 'name', 'model') {
      $v = Get-Str $m $k
      if ($v -and $v.Equals($raw, [StringComparison]::OrdinalIgnoreCase)) { return @{ name = [string](Get-Str $m 'name'); color = [string](Get-Str $m 'color') } }
    }
  }
  return $null
}

function Get-OrbIdentity($ctx, [bool]$sample) {
  $name = (Get-EnvValue $ctx 'AIDINAL_ORB_NAME').Trim(); $raw = (Get-EnvValue $ctx 'AIDINAL_ORB_MODEL').Trim()
  $hub = (Get-EnvValue $ctx 'AIDINAL_HUB') -eq '1'
  if ($sample -and -not $name) { $name = 'Owner report: email draft' }
  if ($sample -and -not $raw) { $raw = 'sonnet' }
  $model = Find-Model $raw
  $modelName = if ($model -and $model.name) { $model.name } else { $raw }
  if (-not $name) { $name = if ($hub) { 'Main orb' } else { 'Claude Code' } }
  $who = if ($modelName) { $modelName } elseif ($hub) { 'The main orb' } else { 'Claude Code' }
  $header = if ($modelName) { $name + ' ' + [char]0x00B7 + ' ' + $modelName } else { $name }
  $color = if ($model -and $model.color -match '^#[0-9a-fA-F]{6}$') { $model.color } else { '#8FA59A' }
  return @{ header = $header; who = $who; color = $color }
}

# Control and format characters other than tab and newline (bidi marks, zero-width characters, and the
# invisible tag characters outside the BMP) and lone surrogates are shown as <U+202E>-style escapes, so the
# text cannot be reordered or hide anything. A pair from outside the BMP is checked whole; any other stays.
$script:HiddenCharRx = New-Regex '[\p{Cc}\p{Cf}\p{Zl}\p{Zp}-[\t\n]]|[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]'
$script:EscapeChar = [System.Text.RegularExpressions.MatchEvaluator]{
  param($m)
  $v = $m.Value
  if ($v.Length -eq 1) { return ('<U+{0:X4}>' -f [int][char]$v) }
  if ([Globalization.CharUnicodeInfo]::GetUnicodeCategory($v, 0) -ne [Globalization.UnicodeCategory]::Format) { return $v }
  return ('<U+{0:X4}>' -f [char]::ConvertToUtf32($v, 0))
}

# The text's lines (a CRLF is one break), without the empty lines at its end. Assign it; never wrap it in @().
function Get-BoxLines([string]$text) {
  $lines = ($text -replace '\r\n', "`n").Split("`n")
  $end = $lines.Count
  while ($end -gt 1 -and -not $lines[$end - 1].Trim()) { $end-- }
  return , @($lines[0..($end - 1)])
}

# What the box shows: hidden characters escaped, and each run of 3 or more empty lines folded into one visible
# note such as (14 empty lines), so the end of a long command cannot sit unseen below the fold.
function Format-Box([string]$text) {
  $lines = Get-BoxLines $script:HiddenCharRx.Replace(($text -replace '\r\n', "`n"), $script:EscapeChar)
  $out = New-Object System.Collections.ArrayList; $run = 0
  for ($i = 0; $i -le $lines.Count; $i++) {
    if ($i -lt $lines.Count -and -not $lines[$i].Trim()) { $run++; continue }
    if ($run -ge $script:EMPTY_RUN_MIN) { [void]$out.Add("($run empty lines)") } else { for ($k = 0; $k -lt $run; $k++) { [void]$out.Add('') } }
    $run = 0
    if ($i -lt $lines.Count) { [void]$out.Add($lines[$i]) }
  }
  return ($out -join "`n")
}

# The window's words. The log keeps the hash of the original subject, never this shown text.
function New-DialogView($d, [string]$subject, $ctx, [bool]$sample) {
  $id = Get-OrbIdentity $ctx $sample
  $long = $subject.Length -gt $script:BOX_MAX_CHARS
  $box = Format-Box $(if ($long) { $subject.Substring(0, $script:BOX_MAX_CHARS) } else { $subject })
  if ($long) { $box += "`n(" + ($subject.Length - $script:BOX_MAX_CHARS) + ' more characters are not shown here.)' }
  $count = (Get-BoxLines $subject).Count
  $w = Get-Words $d
  return @{ header = $id.header; color = $id.color; title = "$($id.who) wants to $($d.say)"; reason = $w.shown; box = $box
    lines = $(if ($count -eq 1) { '1 line' } else { "$count lines" }); note = $w.note; approve = $w.approve }
}

# ---------- the Approve window (the Guard screen's dark finish) ----------

$script:DialogXaml = @'
<Grid xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
      Width="580" UseLayoutRounding="True" SnapsToDevicePixels="True" TextOptions.TextFormattingMode="Ideal">
  <Grid.Resources>
    <!-- The box scrolls with a thin thumb and nothing else. -->
    <Style TargetType="ScrollBar"><Setter Property="Width" Value="8"/><Setter Property="MinWidth" Value="8"/><Setter Property="Template"><Setter.Value>
      <ControlTemplate TargetType="ScrollBar"><Track x:Name="PART_Track" IsDirectionReversed="True"><Track.Thumb><Thumb><Thumb.Template>
        <ControlTemplate TargetType="Thumb"><Border Background="#3B5346" CornerRadius="3" Margin="2"/></ControlTemplate>
      </Thumb.Template></Thumb></Track.Thumb></Track></ControlTemplate>
    </Setter.Value></Setter></Style>
    <!-- Both buttons: a rounded fill, a shade on hover and press, and a ring for keyboard focus. -->
    <Style x:Key="GuardButton" TargetType="Button">
      <Setter Property="FontFamily" Value="Segoe UI"/><Setter Property="FontSize" Value="14"/><Setter Property="Height" Value="35"/>
      <Setter Property="Padding" Value="20,0,20,1"/><Setter Property="Cursor" Value="Hand"/><Setter Property="FocusVisualStyle" Value="{x:Null}"/>
      <Setter Property="Template"><Setter.Value><ControlTemplate TargetType="Button">
        <Grid>
          <Border x:Name="Ring" Margin="-3" CornerRadius="11" BorderThickness="2" BorderBrush="#8FA59A" Opacity="0"/>
          <Border CornerRadius="8" Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}" BorderThickness="{TemplateBinding BorderThickness}"/>
          <Border x:Name="Shade" CornerRadius="8" Background="{TemplateBinding Foreground}" Opacity="0"/>
          <ContentPresenter Margin="{TemplateBinding Padding}" HorizontalAlignment="Center" VerticalAlignment="Center" RecognizesAccessKey="False"/>
        </Grid>
        <ControlTemplate.Triggers>
          <Trigger Property="IsMouseOver" Value="True"><Setter TargetName="Shade" Property="Opacity" Value="0.07"/></Trigger>
          <Trigger Property="IsPressed" Value="True"><Setter TargetName="Shade" Property="Opacity" Value="0.14"/></Trigger>
          <Trigger Property="IsKeyboardFocused" Value="True"><Setter TargetName="Ring" Property="Opacity" Value="0.9"/></Trigger>
          <Trigger Property="IsEnabled" Value="False"><Setter Property="Opacity" Value="0.55"/></Trigger>
        </ControlTemplate.Triggers>
      </ControlTemplate></Setter.Value></Setter>
    </Style>
  </Grid.Resources>
  <Grid Margin="40,40,40,68">
    <Border Background="#0D1413" CornerRadius="12">
      <Border.Effect><DropShadowEffect Color="#000000" Direction="270" ShadowDepth="24" BlurRadius="80" Opacity="0.6"/></Border.Effect>
    </Border>
    <Border x:Name="Card" Background="#0D1413" BorderBrush="#3B5346" BorderThickness="1" CornerRadius="12" RenderOptions.ClearTypeHint="Enabled">
      <StackPanel>
        <Border x:Name="Header" Height="36" Background="#141D1B" CornerRadius="11,11,0,0" BorderBrush="#24322C" BorderThickness="0,0,0,1">
          <DockPanel Margin="14,0,14,0" LastChildFill="True">
            <TextBlock x:Name="Right" DockPanel.Dock="Right" Margin="16,0,0,1" VerticalAlignment="Center" FontFamily="Segoe UI" FontSize="12" Foreground="#B4C9BC" Text="Approve or deny"/>
            <Ellipse x:Name="Dot" Width="8" Height="8" Margin="0,0,8,1" VerticalAlignment="Center" Fill="#8FA59A"/>
            <TextBlock x:Name="Who" Margin="0,0,0,1" VerticalAlignment="Center" FontFamily="Segoe UI" FontSize="12" Foreground="#B4C9BC" TextTrimming="CharacterEllipsis"/>
          </DockPanel>
        </Border>
        <StackPanel Margin="22,21,22,18">
          <TextBlock x:Name="Title" FontFamily="Georgia" FontSize="22" Foreground="#EEF2ED" TextWrapping="Wrap"/>
          <TextBlock x:Name="Reason" Margin="0,8,0,0" FontFamily="Segoe UI" FontSize="13" LineHeight="19" Foreground="#B4C9BC" TextWrapping="Wrap"/>
          <DockPanel Margin="0,15,0,7" LastChildFill="True">
            <TextBlock x:Name="BoxLines" DockPanel.Dock="Right" Margin="12,0,2,0" VerticalAlignment="Bottom" FontFamily="Consolas" FontSize="12" Foreground="#8FA59A"/>
            <TextBlock x:Name="BoxLabel" FontFamily="Segoe UI" FontSize="13" Foreground="#8FA59A" Text="Exactly what will run"/>
          </DockPanel>
          <Border x:Name="Box" Background="#0A0F0E" BorderBrush="#24322C" BorderThickness="1" CornerRadius="8" Padding="12,9,4,9">
            <TextBox x:Name="Exact" FontFamily="Consolas" FontSize="13" Foreground="#EEF2ED" Background="Transparent" BorderThickness="0" Padding="0,0,6,0"
                     IsReadOnly="True" TextWrapping="Wrap" MaxHeight="190" VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Disabled"
                     SelectionBrush="#C2EFD0" SelectionOpacity="0.35" CaretBrush="#C2EFD0"/>
          </Border>
          <TextBlock x:Name="Note" Margin="0,14,0,0" FontFamily="Segoe UI" FontSize="12.5" Foreground="#8FA59A" TextWrapping="Wrap"/>
          <StackPanel Margin="0,14,0,0" Orientation="Horizontal" HorizontalAlignment="Right">
            <Button x:Name="Deny" Style="{StaticResource GuardButton}" Margin="0,0,8,0" Background="#0A0F0E" Foreground="#EEF2ED" BorderBrush="#3B5346" BorderThickness="1" IsDefault="True" IsCancel="True" Content="Deny"/>
            <!-- Approve takes no keyboard focus, so no key press can reach it: only a mouse click approves. -->
            <Button x:Name="Approve" Style="{StaticResource GuardButton}" Background="#C2EFD0" Foreground="#13221A" BorderThickness="0" Padding="21,0,21,1" Focusable="False" IsTabStop="False"/>
          </StackPanel>
        </StackPanel>
      </StackPanel>
    </Border>
  </Grid>
</Grid>
'@

function New-Brush([string]$hex) { return (New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.ColorConverter]::ConvertFromString($hex))) }

function New-DialogRoot($view) {
  Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
  $root = [System.Windows.Markup.XamlReader]::Parse($script:DialogXaml)
  $root.FindName('Dot').Fill = New-Brush $view.color
  $root.FindName('Who').Text = $view.header
  $root.FindName('Title').Text = $view.title
  $root.FindName('Reason').Text = $view.reason
  $root.FindName('Exact').Text = $view.box
  $root.FindName('BoxLines').Text = $view.lines
  $root.FindName('Note').Text = $view.note
  $root.FindName('Approve').Content = $view.approve
  return $root
}

function New-Timer([int]$ms, [scriptblock]$onTick) {
  $t = New-Object System.Windows.Threading.DispatcherTimer
  $t.Interval = [TimeSpan]::FromMilliseconds($ms)
  $t.Add_Tick($onTick)
  return $t
}

function Restart-Wake { $script:GuardApprove.IsEnabled = $false; $script:WakeTimer.Stop(); $script:WakeTimer.Start() }

# Builds the window without showing it. It opens at the center, moved $offset down and right so it never sits
# exactly on a window already open, and Approve sleeps again each time the window is activated, so a second
# click meant for the window above cannot press it. With an ask (guard/asks.ps1), a timer looks for the phone's
# answer and closes the window with it.
function New-GuardWindow($view, [int]$offset, $ask = $null) {
  $root = New-DialogRoot $view
  $script:GuardAnswer = 'deny'; $script:GuardOffset = $offset; $script:GuardAsk = $ask
  $script:AskTimer = if ($ask) { New-Timer $script:ASK_POLL_MS { Update-FromPhone } } else { $null }
  $script:GuardWin = New-Object System.Windows.Window
  $w = $script:GuardWin
  $w.Title = 'Covort: approve or deny'; $w.Content = $root
  $w.WindowStyle = 'None'; $w.AllowsTransparency = $true; $w.Background = [System.Windows.Media.Brushes]::Transparent
  $w.ResizeMode = 'NoResize'; $w.SizeToContent = 'WidthAndHeight'; $w.Topmost = $true; $w.ShowInTaskbar = $true
  $w.WindowStartupLocation = 'CenterScreen'
  $script:GuardApprove = $root.FindName('Approve'); $script:GuardDeny = $root.FindName('Deny')
  $script:GuardApprove.IsEnabled = $false
  $script:GuardApprove.Add_Click({ $script:GuardAnswer = 'approve'; $script:GuardWin.Close() })
  $script:GuardDeny.Add_Click({ $script:GuardAnswer = 'deny'; $script:GuardWin.Close() })
  $root.FindName('Header').Add_MouseLeftButtonDown({ try { $script:GuardWin.DragMove() } catch { $null = $_ } })
  $script:WakeTimer = New-Timer $script:APPROVE_DELAY_MS { $script:WakeTimer.Stop(); $script:GuardApprove.IsEnabled = $true }
  $script:LimitTimer = New-Timer ($script:ANSWER_LIMIT_S * 1000) { $script:LimitTimer.Stop(); $script:GuardAnswer = 'timeout'; $script:GuardWin.Close() }
  $w.Add_Activated({ Restart-Wake })
  $w.Add_Loaded({ if ($script:GuardOffset -gt 0) { $script:GuardWin.Left += $script:GuardOffset; $script:GuardWin.Top += $script:GuardOffset } })
  $w.Add_ContentRendered({
    $script:GuardWin.Activate(); [void]$script:GuardDeny.Focus(); Restart-Wake; $script:LimitTimer.Start()
    if ($script:AskTimer) { $script:AskTimer.Start() }
  })
  return $w
}

# Shows the window and waits. Returns approve, deny or timeout, from the window or the phone. Deny is the default for
# Enter and Esc.
function Show-Dialog($view, [int]$offset = 0, $ask = $null) {
  $w = New-GuardWindow $view $offset $ask
  [void]$w.ShowDialog()
  $script:WakeTimer.Stop(); $script:LimitTimer.Stop()
  if ($script:AskTimer) { $script:AskTimer.Stop() }
  return $script:GuardAnswer
}

# ---------- drawing the window off screen (test only) ----------

function Get-SampleCall {
  $cmd = 'Send-MailMessage -To owner@example.com -Subject ''Your weekly report'' -Body ''Last week you closed 4 jobs and collected $18,240. Two jobs are waiting on an adjuster.'' -SmtpServer smtp.example.com'
  return [pscustomobject]@{ tool_name = 'PowerShell'; tool_input = [pscustomobject]@{ command = $cmd } }
}

function Get-Hex($brush) { return ('#{0:X2}{1:X2}{2:X2}' -f $brush.Color.R, $brush.Color.G, $brush.Color.B) }

function Get-Part($root, [string]$name) {
  $el = $root.FindName($name)
  $pt = $el.TransformToAncestor($root).Transform((New-Object System.Windows.Point 0, 0))
  $part = [ordered]@{ x = [math]::Round($pt.X, 1); y = [math]::Round($pt.Y, 1); w = [math]::Round($el.ActualWidth, 1); h = [math]::Round($el.ActualHeight, 1) }
  if ($el -is [System.Windows.Controls.TextBlock] -or $el -is [System.Windows.Controls.TextBox]) { $part.text = $el.Text; $part.font = $el.FontFamily.Source }
  if ($el -is [System.Windows.Controls.Button]) {
    $part.text = [string]$el.Content; $part.font = $el.FontFamily.Source; $part.background = Get-Hex $el.Background
    $part.focusable = $el.Focusable; $part.tabStop = $el.IsTabStop; $part.isDefault = $el.IsDefault; $part.isCancel = $el.IsCancel
  }
  return $part
}

function Get-RenderReport($root, $size, [string]$png) {
  $sources = 0
  foreach ($s in [System.Windows.PresentationSource]::CurrentSources) { $sources++ }
  $names = [ordered]@{ header = 'Who'; right = 'Right'; title = 'Title'; reason = 'Reason'; boxLabel = 'BoxLabel'; boxLines = 'BoxLines'; box = 'Exact'
    note = 'Note'; deny = 'Deny'; approve = 'Approve'; card = 'Card'; dot = 'Dot' }
  $parts = [ordered]@{}
  foreach ($k in $names.Keys) { $parts[$k] = Get-Part $root $names[$k] }
  return [ordered]@{ ok = $true; file = $png; width = $size.w; height = $size.h; sources = $sources; parts = $parts }
}

function Save-Png($root, $size, [string]$png) {
  $back = New-Object System.Windows.Media.DrawingVisual
  $dc = $back.RenderOpen()
  $dc.DrawRectangle((New-Brush '#17212A'), $null, (New-Object System.Windows.Rect 0, 0, $size.w, $size.h))
  $dc.Close()
  $bmp = New-Object System.Windows.Media.Imaging.RenderTargetBitmap $size.w, $size.h, 96, 96, ([System.Windows.Media.PixelFormats]::Pbgra32)
  $bmp.Render($back); $bmp.Render($root)
  $enc = New-Object System.Windows.Media.Imaging.PngBitmapEncoder
  [void]$enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($bmp))
  $full = Resolve-PathFrom (Get-Location).ProviderPath $png
  if (-not $full) { throw 'The picture path is not valid.' }
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($full))
  $fs = [IO.File]::Create($full)
  try { $enc.Save($fs) } finally { $fs.Dispose() }
}

# Draws the Approve window for a sample call through RenderTargetBitmap. No Window is ever made.
function Invoke-Render([string]$png, [string]$samplePath) {
  $script:Mode = 'render'
  $ctx = New-Context (Get-ProcessEnv) ''
  $rules = Read-Rules
  $call = if ($samplePath) { ConvertFrom-JsonSafe ([IO.File]::ReadAllText((Resolve-PathFrom $ctx.Cwd $samplePath), $script:Utf8)) } else { Get-SampleCall }
  if ($null -eq $call) { throw 'The sample call is not valid JSON.' }
  $d = Get-Decision $call $rules $ctx
  if ($d.verdict -ne 'ask') { throw 'The sample call does not need an Approve, so there is nothing to draw.' }
  $script:Stage = 'window'
  $root = New-DialogRoot (New-DialogView $d (Get-Subject $call $rules) $ctx $true)
  $root.FindName('Approve').IsEnabled = $true
  $root.Measure((New-Object System.Windows.Size 580, ([double]::PositiveInfinity)))
  $size = @{ w = [int][math]::Ceiling($root.DesiredSize.Width); h = [int][math]::Ceiling($root.DesiredSize.Height) }
  $root.Arrange((New-Object System.Windows.Rect 0, 0, $size.w, $size.h))
  $root.UpdateLayout()
  Save-Png $root $size $png
  Write-Stream (ConvertTo-Json (Get-RenderReport $root $size $png) -Depth 6 -Compress) $false
  return 0
}
