' Starts Aidinal from the folder this file is in. No folder is named here, so the repo can live anywhere.
' Double-click to open it. "cscript //nologo aidinal.vbs /plan" prints what it would run and starts nothing.
Option Explicit
Dim fso, sh, here, electron, command
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
here = fso.GetParentFolderName(WScript.ScriptFullName)
electron = fso.BuildPath(here, "node_modules\electron\dist\electron.exe")
command = """" & electron & """ """ & here & """"

If WScript.Arguments.Named.Exists("plan") Then
  WScript.Echo "cwd " & here
  WScript.Echo "run " & command
  WScript.Quit 0
End If

If Not fso.FileExists(electron) Then
  MsgBox "Aidinal could not start because Electron is not installed in " & here & ". Run npm install in that folder, then open Aidinal again.", vbExclamation, "Aidinal"
  WScript.Quit 1
End If

sh.CurrentDirectory = here
sh.Run command, 1, False
