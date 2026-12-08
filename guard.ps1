# Aidinal guard: a PreToolUse hook. It reads the tool call on stdin. A shell command that looks like
# sending a message to a person, or spending money, stops here until Brady reads it and clicks Approve.
# Exit 0 lets the call run. Exit 2 blocks it and tells the model why.

$ErrorActionPreference = 'Stop'
try {
  $raw = [Console]::In.ReadToEnd()
  $call = $raw | ConvertFrom-Json
} catch { exit 0 }

$cmd = ''
if ($call.tool_input) {
  if ($call.tool_input.command) { $cmd = [string]$call.tool_input.command }
}
if (-not $cmd) { exit 0 }

$send = @(
  'Send-MailMessage', '\bsendmail\b', '\bmsmtp\b', '\bmutt\b', '\bmailx?\s+-s\b', 'smtp(lib|\.|://|client)', 'mailto:',
  'signal-cli\b.*\bsend\b', 'Signal\.exe', '\btwilio\b', 'api\.twilio\.com', 'sendgrid', 'mailgun', 'postmarkapp',
  'resend\.com', '\bses(v2)?\s+send', '\bsns\s+publish', 'pinpoint.*send', 'sms-voice',
  'chat\.postMessage', 'hooks\.slack\.com', 'discord(app)?\.com/api/webhooks', 'api\.telegram\.org',
  'graph\.microsoft\.com.*sendMail', 'gmail.*(messages|drafts)/send', 'PhoneExperienceHost', 'YourPhone',
  'osascript.*(Messages|Mail)', 'imessage', 'whatsapp'
)
$spend = @(
  '\bstripe\b', 'api\.stripe\.com', 'paypal', 'braintree', 'squareup', 'checkout\.', '\bpurchase', 'buy-now',
  'register-domain', 'domains\s+register', 'savings-?plans', 'reserved-instances',
  '\baws\s+\S+\s+(run-instances|create-db-instance|create-cluster|create-nat-gateway|allocate-address|create-load-balancer)',
  'terraform\s+apply', '\bpulumi\s+up\b', 'gcloud\s+.*\bcreate\b', '\baz\s+.*\bcreate\b'
)

$why = $null
foreach ($p in $send)  { if ($cmd -match $p) { $why = 'This looks like sending a message to a person.'; break } }
if (-not $why) { foreach ($p in $spend) { if ($cmd -match $p) { $why = 'This looks like spending money.'; break } } }
if (-not $why) { exit 0 }

Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
[xml]$x = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        Title="Aidinal" Width="720" Height="520" WindowStartupLocation="CenterScreen" Topmost="True"
        Background="#F4F6F8" FontFamily="Segoe UI Variable Text, Segoe UI" ResizeMode="NoResize">
  <Grid Margin="24">
    <Grid.RowDefinitions>
      <RowDefinition Height="Auto"/><RowDefinition Height="Auto"/><RowDefinition Height="*"/><RowDefinition Height="Auto"/>
    </Grid.RowDefinitions>
    <TextBlock Grid.Row="0" Text="Approve this?" FontSize="25" FontWeight="SemiBold" Foreground="#0E141B"/>
    <TextBlock Grid.Row="1" Name="Why" Margin="0,8,0,16" FontSize="15" Foreground="#3A4657" TextWrapping="Wrap"/>
    <Border Grid.Row="2" Background="White" CornerRadius="14" Padding="16">
      <ScrollViewer VerticalScrollBarVisibility="Auto" HorizontalScrollBarVisibility="Disabled">
        <TextBlock Name="Body" FontFamily="Cascadia Mono, Consolas" FontSize="13" Foreground="#0E141B" TextWrapping="Wrap"/>
      </ScrollViewer>
    </Border>
    <Grid Grid.Row="3" Margin="0,16,0,0">
      <Grid.ColumnDefinitions><ColumnDefinition Width="*"/><ColumnDefinition Width="16"/><ColumnDefinition Width="*"/></Grid.ColumnDefinitions>
      <Button Grid.Column="0" Name="Deny" Content="Deny" Height="48" FontSize="15" FontWeight="SemiBold"
              Background="White" Foreground="#0E141B" BorderBrush="#C9D0D9" BorderThickness="1" IsDefault="True"/>
      <Button Grid.Column="2" Name="Approve" Content="Approve" Height="48" FontSize="15" FontWeight="SemiBold"
              Background="#2563EB" Foreground="White" BorderThickness="0"/>
    </Grid>
  </Grid>
</Window>
'@
$w = [Windows.Markup.XamlReader]::Load((New-Object System.Xml.XmlNodeReader $x))
$w.FindName('Why').Text = "$why Nothing runs until you choose. Read the whole command."
$w.FindName('Body').Text = $cmd
$script:ok = $false
$w.FindName('Approve').Add_Click({ $script:ok = $true; $w.Close() })
$w.FindName('Deny').Add_Click({ $w.Close() })
[void]$w.ShowDialog()

$log = Join-Path $PSScriptRoot 'guard-log.txt'
$verdict = if ($script:ok) { 'APPROVED' } else { 'DENIED' }
$one = ($cmd -replace '\s+', ' ')
Add-Content -Path $log -Value ("{0}  {1}  {2}" -f (Get-Date -Format s), $verdict, $one.Substring(0, [math]::Min(300, $one.Length))) -Encoding utf8

if ($script:ok) { exit 0 }
[Console]::Error.WriteLine("Brady did not approve this. $why Do not try another way to do the same thing. Show him the draft and what it would cost, and wait.")
exit 2
