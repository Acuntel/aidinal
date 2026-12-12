# Covort's computer-use input helper: one long-lived Windows PowerShell process the main process owns
# (lib/computer-helper.js). It reads one JSON request per line on stdin and writes one JSON answer per line on stdout:
# mouse and keys through SendInput, the window and the control under a point or with the keyboard through UI
# Automation, the open windows, bringing a window to the front, and opening an app. Nothing it is asked, typed or
# reads is logged. It is per-monitor DPI aware, so every point is a physical pixel, the pixels Covort's screenshots
# map back to. No native addon and nothing x64-only: C# compiled by Add-Type, as on Windows on Arm.
# With AIDINAL_COMPUTER_DRY=1 it sends nothing, starts nothing and brings nothing forward: each input answer says what
# it would have sent, so tests run it without touching the screen.
$ErrorActionPreference = 'Stop'
$script:Dry = ($env:AIDINAL_COMPUTER_DRY -eq '1')
$utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $utf8

$source = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Automation;

public static class CovortInput {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct HARDWAREINPUT { public uint uMsg; public ushort wParamL; public ushort wParamH; }
  [StructLayout(LayoutKind.Explicit)] struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public HARDWAREINPUT hi; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public InputUnion u; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  delegate bool EnumProc(IntPtr h, IntPtr l);

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder sb, int max);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int value, int size);

  const uint INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
  const uint KEYUP = 0x0002, UNICODE = 0x0004, EXTENDED = 0x0001;
  const uint WHEEL = 0x0800, HWHEEL = 0x1000;
  const int WHEEL_DELTA = 120;
  const int UIA_MS = 900;
  const int CONTEXT_MS = 2000;           // the look for To, Subject and Message stops here with what it found
  const int CONTEXT_WAIT_MS = 2500;      // and is given up on here, when one app does not answer at all
  public static readonly List<string> Last = new List<string>();
  public static bool Dry = false;

  public static string Init() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return "per-monitor-v2"; } catch (Exception) { }
    try { if (SetThreadDpiAwarenessContext(new IntPtr(-4)) != IntPtr.Zero) return "thread-per-monitor-v2"; } catch (Exception) { }
    return "unaware";
  }

  static INPUT Mouse(uint flags, uint data) { INPUT i = new INPUT(); i.type = INPUT_MOUSE; i.u.mi.dwFlags = flags; i.u.mi.mouseData = data; return i; }
  static INPUT Key(ushort vk, ushort scan, uint flags) { INPUT i = new INPUT(); i.type = INPUT_KEYBOARD; i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; return i; }

  static string Describe(INPUT i) {
    if (i.type == INPUT_MOUSE) return "m:" + i.u.mi.dwFlags + ":" + unchecked((int)i.u.mi.mouseData);
    return "k:" + i.u.ki.wVk + ":" + i.u.ki.wScan + ":" + i.u.ki.dwFlags;
  }

  static int Send(INPUT[] inputs) {
    Last.Clear();
    foreach (INPUT i in inputs) Last.Add(Describe(i));
    if (Dry) return inputs.Length;
    uint sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
    if (sent != inputs.Length) throw new Exception("Windows took no input from Covort just now. An app running as administrator, or the lock screen, does not take it.");
    return (int)sent;
  }

  public static int MoveTo(int x, int y) {
    Last.Clear(); Last.Add("p:" + x + ":" + y);
    if (Dry) return 1;
    if (!SetCursorPos(x, y)) throw new Exception("Windows did not move the pointer. An app running as administrator, or the lock screen, does not take it.");
    return 1;
  }

  public static int Button(string button, bool down) {
    uint flags;
    if (button == "right") flags = down ? 0x0008u : 0x0010u;
    else if (button == "middle") flags = down ? 0x0020u : 0x0040u;
    else flags = down ? 0x0002u : 0x0004u;
    return Send(new INPUT[] { Mouse(flags, 0) });
  }

  public static int Wheel(string dir, int notches) {
    int n = Math.Max(1, Math.Min(notches, 20));
    bool across = dir == "left" || dir == "right";
    int delta = (dir == "up" || dir == "right") ? WHEEL_DELTA : -WHEEL_DELTA;
    INPUT[] list = new INPUT[n];
    for (int k = 0; k < n; k++) list[k] = Mouse(across ? HWHEEL : WHEEL, unchecked((uint)delta));
    return Send(list);
  }

  public static int KeyPress(int vk, bool down, bool ext) {
    ushort scan = (ushort)MapVirtualKey((uint)vk, 0);
    uint flags = (ext ? EXTENDED : 0) | (down ? 0 : KEYUP);
    return Send(new INPUT[] { Key((ushort)vk, scan, flags) });
  }

  public static int Text(int[] units) {
    INPUT[] list = new INPUT[units.Length * 2];
    for (int k = 0; k < units.Length; k++) {
      list[2 * k] = Key(0, (ushort)units[k], UNICODE);
      list[2 * k + 1] = Key(0, (ushort)units[k], UNICODE | KEYUP);
    }
    return Send(list);
  }

  // ---------- windows ----------

  static string TextOf(IntPtr h) { StringBuilder sb = new StringBuilder(512); GetWindowText(h, sb, sb.Capacity); return sb.ToString(); }
  static string ClassOf(IntPtr h) { StringBuilder sb = new StringBuilder(256); GetClassName(h, sb, sb.Capacity); return sb.ToString(); }
  static string ProcessName(uint pid) { try { return Process.GetProcessById((int)pid).ProcessName; } catch (Exception) { return ""; } }

  // A store app's frame belongs to ApplicationFrameHost; the app itself is a child window of another process.
  static uint RealPid(IntPtr h, uint pid) {
    if (!string.Equals(ProcessName(pid), "ApplicationFrameHost", StringComparison.OrdinalIgnoreCase)) return pid;
    uint found = pid;
    EnumChildWindows(h, (c, l) => { uint p; GetWindowThreadProcessId(c, out p); if (p != pid && p != 0) { found = p; return false; } return true; }, IntPtr.Zero);
    return found;
  }

  public static Dictionary<string, object> WindowInfo(IntPtr h) {
    Dictionary<string, object> w = new Dictionary<string, object>();
    uint pid; GetWindowThreadProcessId(h, out pid);
    uint real = RealPid(h, pid);
    RECT r; GetWindowRect(h, out r);
    w["hwnd"] = h.ToInt64(); w["pid"] = (long)pid; w["process"] = ProcessName(real); w["cls"] = ClassOf(h); w["title"] = TextOf(h);
    w["x"] = r.Left; w["y"] = r.Top; w["w"] = r.Right - r.Left; w["h"] = r.Bottom - r.Top; w["minimized"] = IsIconic(h);
    return w;
  }

  public static IntPtr RootAt(int x, int y) { POINT p; p.X = x; p.Y = y; IntPtr h = WindowFromPoint(p); return h == IntPtr.Zero ? h : GetAncestor(h, 2); }
  public static IntPtr Front() { return GetForegroundWindow(); }

  static bool Cloaked(IntPtr h) { int v; return DwmGetWindowAttribute(h, 14, out v, 4) == 0 && v != 0; }

  public static List<Dictionary<string, object>> Windows() {
    List<Dictionary<string, object>> list = new List<Dictionary<string, object>>();
    IntPtr front = GetForegroundWindow();
    EnumWindows((h, l) => {
      if (!IsWindowVisible(h) || Cloaked(h) || GetWindow(h, 4) != IntPtr.Zero) return true;
      int ex = GetWindowLong(h, -20);
      if ((ex & 0x80) != 0 && (ex & 0x40000) == 0) return true;
      if (TextOf(h).Length == 0) return true;
      Dictionary<string, object> w = WindowInfo(h); w["front"] = h == front; list.Add(w);
      return list.Count < 60;
    }, IntPtr.Zero);
    return list;
  }

  public static bool Activate(long handle) {
    IntPtr h = new IntPtr(handle);
    if (Dry) return true;
    if (IsIconic(h)) ShowWindow(h, 9);
    if (SetForegroundWindow(h) && GetForegroundWindow() == h) return true;
    // Windows lets a program bring a window forward right after it sent input: a tap of Alt counts.
    Send(new INPUT[] { Key(0x12, 0, 0), Key(0x12, 0, KEYUP) });
    SetForegroundWindow(h);
    return GetForegroundWindow() == h;
  }

  // ---------- UI Automation, each call given a time limit ----------

  // Each read runs on a pool thread, made per-monitor DPI aware as this process is, so a point means the same
  // physical pixel there even when only the thread could be made aware (Init's fallback).
  static T Within<T>(Func<T> f, T fallback, int ms) {
    try {
      Task<T> t = Task.Run(() => { try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { } return f(); });
      return t.Wait(ms) ? t.Result : fallback;
    } catch (Exception) { return fallback; }
  }

  // A control that could not be read in time, or at all: Covort's rules treat it as unknown, never as harmless.
  static Dictionary<string, object> Unread() {
    Dictionary<string, object> d = new Dictionary<string, object>();
    d["name"] = ""; d["type"] = ""; d["value"] = ""; d["label"] = ""; d["unread"] = true;
    return d;
  }

  static string Clean(string s) { if (string.IsNullOrEmpty(s)) return ""; string one = Regex.Replace(s, @"\s+", " ").Trim(); return one.Length > 600 ? one.Substring(0, 600) : one; }
  static string TypeOf(AutomationElement e) { try { return e.Current.ControlType.ProgrammaticName.Replace("ControlType.", "").ToLowerInvariant(); } catch (Exception) { return ""; } }
  static string ValueOf(AutomationElement e) {
    try { object p; if (e.TryGetCurrentPattern(ValuePattern.Pattern, out p)) return Clean(((ValuePattern)p).Current.Value); } catch (Exception) { }
    try { object p; if (e.TryGetCurrentPattern(TextPattern.Pattern, out p)) return Clean(((TextPattern)p).DocumentRange.GetText(600)); } catch (Exception) { }
    return "";
  }
  static readonly HashSet<string> Editable = new HashSet<string> { "edit", "document", "combobox", "slider", "scrollbar", "spinner" };

  // The name a control goes by: the first name found from it up through two parents, stopping at its window.
  static Dictionary<string, object> Describe(AutomationElement e) {
    Dictionary<string, object> d = new Dictionary<string, object>();
    d["name"] = Clean(e.Current.Name); d["type"] = TypeOf(e); d["value"] = ValueOf(e); d["label"] = "";
    AutomationElement cur = e;
    for (int k = 0; k < 3 && cur != null; k++) {
      string type = TypeOf(cur);
      if (type == "window") break;
      string name = Clean(cur.Current.Name);
      string value = Editable.Contains(type) ? "" : ValueOf(cur);
      string label = name.Length > 0 ? name : value;
      if (label.Length > 0) { d["label"] = label.Length > 60 ? label.Substring(0, 60) : label; break; }
      cur = TreeWalker.ControlViewWalker.GetParent(cur);
    }
    return d;
  }

  public static Dictionary<string, object> ElementAt(int x, int y) {
    return Within(() => Describe(AutomationElement.FromPoint(new System.Windows.Point(x, y))), Unread(), UIA_MS);
  }

  public static Dictionary<string, object> Focused() {
    return Within(() => { AutomationElement e = AutomationElement.FocusedElement; return e == null ? Unread() : Describe(e); }, Unread(), UIA_MS);
  }

  static readonly Regex ToName = new Regex(@"^(to|to:|to recipients|recipients|send to|add recipients|to field)$", RegexOptions.IgnoreCase);
  static readonly Regex SubjectName = new Regex(@"^(subject|add a subject|subject:)$", RegexOptions.IgnoreCase);
  static readonly Regex BodyName = new Regex(@"^(message body|message|body|type a message|write a message|compose|message text|type a new message|send a message)", RegexOptions.IgnoreCase);

  static string ChildNames(AutomationElement e) {
    List<string> names = new List<string>();
    AutomationElement c = TreeWalker.ControlViewWalker.GetFirstChild(e);
    while (c != null && names.Count < 6) { string n = Clean(c.Current.Name); if (n.Length > 0) names.Add(n); c = TreeWalker.ControlViewWalker.GetNextSibling(c); }
    return string.Join("; ", names.ToArray());
  }

  static bool AllFound(Dictionary<string, object> d) { return (string)d["to"] != "" && (string)d["subject"] != "" && (string)d["body"] != ""; }

  // The recipients, subject and message of a mail or chat window, as far as its controls name them. A bounded look:
  // at most 700 controls, breadth first, for at most CONTEXT_MS, giving what it found by then (each control is a
  // call into the app, so a whole compose window rarely fits in the UIA limit). A control that goes away is skipped.
  public static Dictionary<string, object> Context(long handle) {
    return Within(() => {
      Dictionary<string, object> d = new Dictionary<string, object>(); d["to"] = ""; d["subject"] = ""; d["body"] = "";
      Queue<AutomationElement> queue = new Queue<AutomationElement>();
      queue.Enqueue(AutomationElement.FromHandle(new IntPtr(handle)));
      Stopwatch clock = Stopwatch.StartNew();
      int seen = 0;
      while (queue.Count > 0 && seen < 700 && clock.ElapsedMilliseconds < CONTEXT_MS && !AllFound(d)) {
        AutomationElement e = queue.Dequeue(); seen++;
        try {
          string name = Clean(e.Current.Name);
          if ((string)d["to"] == "" && ToName.IsMatch(name)) { string v = ValueOf(e); d["to"] = v.Length > 0 ? v : ChildNames(e); }
          else if ((string)d["subject"] == "" && SubjectName.IsMatch(name)) d["subject"] = ValueOf(e);
          else if ((string)d["body"] == "" && BodyName.IsMatch(name)) d["body"] = ValueOf(e);
          AutomationElement c = TreeWalker.ControlViewWalker.GetFirstChild(e);
          while (c != null) { queue.Enqueue(c); c = TreeWalker.ControlViewWalker.GetNextSibling(c); }
        } catch (Exception) { }
      }
      return d;
    }, new Dictionary<string, object>(), CONTEXT_WAIT_MS);
  }
}
'@
Add-Type -TypeDefinition $source -ReferencedAssemblies @('UIAutomationClient', 'UIAutomationTypes', 'WindowsBase') -Language CSharp
[CovortInput]::Dry = $script:Dry
$script:Dpi = [CovortInput]::Init()

function Write-Answer($obj) {
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 6))
  [Console]::Out.Flush()
}

function Get-Int($req, [string]$name) {
  $v = $req.$name
  if ($null -eq $v) { throw "The request needs $name." }
  return [int]$v
}

function Get-Units($req, [string]$name) {
  $list = @($req.$name)
  if ($list.Count -eq 0 -or $list.Count -gt 20000) { throw "The request needs $name as a list of text units." }
  return [int[]]$list
}

function Get-Place([IntPtr]$h) {
  if ($h -eq [IntPtr]::Zero) { return @{ hwnd = 0; pid = 0; process = ''; cls = ''; title = '' } }
  return [CovortInput]::WindowInfo($h)
}

# An app by its name: a window already open for it comes forward, else the Start menu's app of that name, else the
# name as Windows' own Run would take it (App Paths, such as notepad or msedge).
function Open-App([string]$name) {
  $lower = $name.ToLowerInvariant()
  foreach ($w in [CovortInput]::Windows()) {
    if (([string]$w['process']).ToLowerInvariant() -eq $lower -or ([string]$w['title']).ToLowerInvariant().EndsWith($lower)) {
      [void][CovortInput]::Activate([long]$w['hwnd'])
      return @{ opened = [string]$w['title']; how = 'window' }
    }
  }
  $apps = @()
  try { $apps = @(Get-StartApps) } catch { $apps = @() }
  $hit = $apps | Where-Object { $_.Name -ieq $name } | Select-Object -First 1
  if (-not $hit) { $hit = $apps | Where-Object { $_.Name -like "$name*" } | Select-Object -First 1 }
  if (-not $hit) { $hit = $apps | Where-Object { $_.Name -like "*$name*" } | Select-Object -First 1 }
  if ($hit) {
    if (-not $script:Dry) { Start-Process -FilePath ('shell:AppsFolder\' + $hit.AppID) }
    return @{ opened = $hit.Name; how = 'start' }
  }
  if (-not $script:Dry) {
    try { Start-Process -FilePath $name } catch { throw "No app named $name was found. Call list_windows to see what is open." }
  }
  return @{ opened = $name; how = 'run' }
}

function Invoke-Op($req) {
  $sent = $null
  switch ([string]$req.op) {
    'ping' { return @{ pong = $true } }
    'move' { $sent = [CovortInput]::MoveTo((Get-Int $req 'x'), (Get-Int $req 'y')) }
    'button' { $sent = [CovortInput]::Button([string]$req.button, [bool]$req.down) }
    'wheel' { $sent = [CovortInput]::Wheel([string]$req.dir, (Get-Int $req 'notches')) }
    'key' { $sent = [CovortInput]::KeyPress((Get-Int $req 'vk'), [bool]$req.down, [bool]$req.ext) }
    'text' { $sent = [CovortInput]::Text((Get-Units $req 'units')) }
    'at' {
      $x = Get-Int $req 'x'; $y = Get-Int $req 'y'
      $place = Get-Place ([CovortInput]::RootAt($x, $y))
      $place['element'] = [CovortInput]::ElementAt($x, $y)
      return $place
    }
    'focus' {
      $place = Get-Place ([CovortInput]::Front())
      $place['element'] = [CovortInput]::Focused()
      return $place
    }
    'context' { return [CovortInput]::Context([long]$req.hwnd) }
    'windows' { return @{ windows = @([CovortInput]::Windows()) } }
    'activate' { return @{ front = [CovortInput]::Activate([long]$req.hwnd) } }
    'open' { return (Open-App (-join ((Get-Units $req 'name') | ForEach-Object { [char]$_ }))) }
    default { throw 'The input helper does not know that request.' }
  }
  $out = @{ sent = $sent }
  if ($script:Dry) { $out['would'] = @([CovortInput]::Last) }
  return $out
}

Write-Answer @{ id = 0; ok = $true; ready = $true; dry = $script:Dry; dpi = $script:Dpi }
$reader = New-Object System.IO.StreamReader ([Console]::OpenStandardInput()), $utf8
while ($true) {
  $line = $reader.ReadLine()
  if ($null -eq $line) { break }
  if (-not $line.Trim()) { continue }
  $id = 0
  try {
    $req = $line | ConvertFrom-Json
    $id = [int]$req.id
    $answer = Invoke-Op $req
    $answer['id'] = $id; $answer['ok'] = $true
    Write-Answer $answer
  } catch {
    $why = [string]$_.Exception.Message
    if ($_.Exception.InnerException) { $why = [string]$_.Exception.InnerException.Message }
    Write-Answer @{ id = $id; ok = $false; error = $why }
  }
}
