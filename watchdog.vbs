' Runs watchdog.ps1 from the folder this file is in, with no window. Windows runs this every five minutes.
' "cscript //nologo watchdog.vbs /plan" prints what it would run and starts nothing.
Option Explicit
Dim fso, sh, here, powershell, command
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
here = fso.GetParentFolderName(WScript.ScriptFullName)
powershell = fso.BuildPath(sh.ExpandEnvironmentStrings("%SystemRoot%"), "System32\WindowsPowerShell\v1.0\powershell.exe")
command = """" & powershell & """ -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & fso.BuildPath(here, "watchdog.ps1") & """"

If WScript.Arguments.Named.Exists("plan") Then
  WScript.Echo "cwd " & here
  WScript.Echo "run " & command
  WScript.Quit 0
End If

sh.CurrentDirectory = here
sh.Run command, 0, False
