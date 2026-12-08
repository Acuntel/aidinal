' Starts Aidinal in the background from the folder this file is in; open orbs come back where they were.
' The watchdog runs this. "cscript //nologo aidinal-quiet.vbs /plan" prints what it would run and starts nothing.
Option Explicit
Dim fso, sh, here, electron, command
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
here = fso.GetParentFolderName(WScript.ScriptFullName)
electron = fso.BuildPath(here, "node_modules\electron\dist\electron.exe")
command = """" & electron & """ """ & here & """ --background"

If WScript.Arguments.Named.Exists("plan") Then
  WScript.Echo "cwd " & here
  WScript.Echo "run " & command
  WScript.Quit 0
End If

' No message box here: the watchdog tries again in five minutes, and a box each time would take over the screen.
If Not fso.FileExists(electron) Then WScript.Quit 1

sh.CurrentDirectory = here
sh.Run command, 1, False
