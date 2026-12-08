#Requires AutoHotkey v2.0
#SingleInstance Force
A_MaxHotkeysPerInterval := 400

; Two-key combos:
;   Z + X  -> copy if something is selected, otherwise paste
;   X + C  -> new terminal window (shows the AI menu: c, ch, q, qc, o)
;   Z + C  -> screenshot (Windows snipping overlay)
;   Z + C twice quickly -> paste the newest screenshot's file path
; (Z+X+C is not possible: this keyboard does not report all three at once.)
;
; A combo fires when the two keys are hit at the same moment, OR when one is
; held down and the other is then pressed. Typed normally, Z, X and C still
; type their letters (the letter appears as the key is released).

FastMs := 70    ; second key within this many ms of the first = "pressed together"
HoldMs := 160   ; first key held at least this long before the second = "hold + press"
                ; anything in between is treated as ordinary fast typing

chords := Map("zx", "copy", "xz", "copy", "xc", "term", "cx", "term", "zc", "shot", "cz", "shot")

ActiveApp() {
    try
        return WinGetProcessName("A")
    return "?"
}

Tip(text) {
    ToolTip text
    SetTimer () => ToolTip(), -900
}

; Press Ctrl+<key> slowly enough (key held ~30 ms) that every app registers it.
CtrlKey(k) {
    SetKeyDelay 25, 25
    SendEvent "{LCtrl down}" k "{LCtrl up}"
}

Run_(action) {
    Critical "On"       ; don't let key releases interrupt the Ctrl+key being sent
    app := ActiveApp()
    if action = "term" {
        try {
            Run "wt.exe -w new"
            Log("new terminal window")
            Tip("Terminal")
        } catch as e {
            Log("could not open terminal: " e.Message)
            Tip("Could not open the terminal")
        }
    } else if action = "copy" {
        seq := DllCall("GetClipboardSequenceNumber", "UInt")
        ; In a terminal, Ctrl+C with nothing selected cancels/clears the line being
        ; typed. Ctrl+Insert copies a selection there and is otherwise harmless.
        if app = "WindowsTerminal.exe" || app = "conhost.exe" || app = "OpenConsole.exe"
            CtrlKey("{Insert}")
        else
            CtrlKey("c")
        changed := false
        Loop 25 {
            if DllCall("GetClipboardSequenceNumber", "UInt") != seq {
                changed := true
                break
            }
            Sleep 10
        }
        Log("copy in " app ": clipboard changed=" changed)
        if changed {
            Tip("Copied")
        } else {
            ; Nothing was selected, so Z+X pastes instead.
            CtrlKey("v")
            Log("nothing selected -> pasted instead")
            Tip("Pasted")
        }
    } else if action = "lastshot" {
        path := NewestScreenshot()
        if path = "" {
            Log("lastshot: no screenshot found")
            Tip("No screenshot found")
            return
        }
        ; Paste the path as one line (no Enter), then put the clipboard back.
        saved := ClipboardAll()
        A_Clipboard := ""
        A_Clipboard := '"' path '" '
        if !ClipWait(1) {
            A_Clipboard := saved
            Log("lastshot: clipboard was busy")
            Tip("Clipboard was busy")
            return
        }
        CtrlKey("v")
        Sleep 400
        A_Clipboard := saved
        Log("lastshot pasted in " app ": " path)
        Tip("Pasted last screenshot")
    } else if action = "paste" {
        hasText := DllCall("IsClipboardFormatAvailable", "UInt", 13)
        CtrlKey("v")
        Log("paste in " app ": clipboard has text=" hasText)
        Tip("Pasted")
    } else {
        Send "#+s"
        Log("screenshot")
    }
}

; Full path of the newest file in Pictures\Screenshots ("" if there is none).
NewestScreenshot() {
    dir := ""
    try dir := RegRead("HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders", "My Pictures")
    if dir = ""
        dir := EnvGet("USERPROFILE") "\Pictures"
    dir := StrReplace(dir, "%USERPROFILE%", EnvGet("USERPROFILE")) "\Screenshots"
    newest := "", newestTime := 0
    Loop Files dir "\*.*" {
        if !(A_LoopFileExt ~= "i)^(png|jpg|jpeg)$")
            continue
        if A_LoopFileTimeCreated > newestTime {
            newestTime := A_LoopFileTimeCreated
            newest := A_LoopFileFullPath
        }
    }
    if newest = ""
        try newest := Trim(FileRead(EnvGet("USERPROFILE") "\.local-ai\last-screenshot.txt", "UTF-8"), " `t`r`n")
    return newest
}

; Z+C waits this long before opening the screenshot overlay, in case a second
; Z+C tap follows (double tap = paste the last screenshot's path instead).
ShotWaitMs := 300
shotPending := false

FireShot() {
    global shotPending, lastCombo
    if !shotPending
        return
    shotPending := false
    Log("COMBO fired: shot")
    Run_("shot")
    lastCombo := A_TickCount
}

blocked := Map("z", false, "x", false, "c", false)
lastCombo := 0
pendKey := ""       ; the Z/X/C key currently held and not yet typed
pendTime := 0
pendShift := false
ih := 0             ; watches for any other key while one is pending

; Diagnostic log (only Z/X/C activity, never other keys). Set to false to turn off.
Debug := true
LogFile := A_ScriptDir "\shortcuts-log.txt"
Log(msg) {
    global Debug, LogFile
    if Debug
        try FileAppend A_TickCount " " msg "`n", LogFile
}
Log("script started")

StopHook() {
    global ih
    if ih {
        h := ih
        ih := 0
        h.Stop()
    }
}

; Type the pending key as an ordinary letter.
Flush() {
    global pendKey, pendShift
    if pendKey = ""
        return
    k := pendKey
    pendKey := ""
    StopHook()
    if pendShift && !GetKeyState("Shift")
        Send "+" k
    else
        Send "{Blind}" k
}

; Another (non Z/X/C) key was pressed while one was pending: keep the typing order.
OtherKey(h) {
    global ih
    if h.EndReason != "EndKey" || !(ih && h == ih)
        return
    k := h.EndKey
    ih := 0
    Flush()
    Send "{Blind}{" k "}"
}

Down(key) {
    global pendKey, pendTime, pendShift, ih, blocked, chords, FastMs, HoldMs, lastCombo
    global shotPending, ShotWaitMs

    if pendKey != key
        Log("down " key " pending=[" pendKey "] dt=" (pendKey != "" ? A_TickCount - pendTime : "-") " blocked=" blocked[key])
    if blocked[key]
        return

    ; Ctrl / Alt / Win held: this is a normal shortcut (Ctrl+C, Ctrl+Z ...). Pass straight through.
    if GetKeyState("Ctrl") || GetKeyState("Alt") || GetKeyState("LWin") || GetKeyState("RWin") {
        Flush()
        Log("passthrough with modifier: " key)
        Send "{Blind}" key
        return
    }

    if pendKey = key        ; keyboard auto-repeat while held
        return

    if pendKey != "" {
        dt := A_TickCount - pendTime
        if chords.Has(pendKey key) && (dt <= FastMs || dt >= HoldMs) {
            action := chords[pendKey key]
            blocked[pendKey] := true
            blocked[key] := true
            pendKey := ""
            StopHook()
            ; Second Z+C tap while the first is still waiting: paste the last screenshot.
            if action = "shot" && shotPending {
                SetTimer FireShot, 0
                shotPending := false
                Log("COMBO fired: lastshot (double Z+C)")
                Run_("lastshot")
                lastCombo := A_TickCount
                return
            }
            ; Ignore repeats queued up while the previous combo was still running.
            if A_TickCount - lastCombo < 300 {
                Log("combo ignored (too soon after the last one)")
                return
            }
            if action = "shot" {
                shotPending := true
                SetTimer FireShot, -ShotWaitMs
                return
            }
            Log("COMBO fired: " action)
            Run_(action)
            lastCombo := A_TickCount
            return
        }
        Flush()
    }

    pendKey := key
    pendTime := A_TickCount
    pendShift := GetKeyState("Shift")

    h := InputHook()
    h.KeyOpt("{All}", "ES")
    h.KeyOpt("{z}{x}{c}{LShift}{RShift}{LCtrl}{RCtrl}{LAlt}{RAlt}{LWin}{RWin}", "-E-S")
    h.OnEnd := OtherKey
    ih := h
    h.Start()
}

Up(key) {
    global pendKey, blocked
    Log("up " key)
    blocked[key] := false
    if pendKey = key
        Flush()
}

$*z::Down("z")
$*x::Down("x")
$*c::Down("c")
$*z up::Up("z")
$*x up::Up("x")
$*c up::Up("c")

; Double-tap "/" in the terminal -> clear everything typed at the prompt.
#Include double-slash.ahk

#HotIf WinActive("ahk_exe WindowsTerminal.exe")
~/::SlashDown()
~/ up::SlashUp()
#HotIf
