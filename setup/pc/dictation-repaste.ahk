#Requires AutoHotkey v2.0
#SingleInstance Force

; Double-tap "." -> paste the last Handy dictation again, wherever the cursor is.
;
; Starts at sign-in from the Startup folder shortcut "Dictation Repaste".
; The text comes from Handy's own history (history.db), read-only.
;
; It only fires when ALL of these are true, so ordinary typing such as
; "cd ..", "../folder", "wait..." or "end. Next" is left alone:
;   - no key was pressed for QuietMs before the first "."
;   - the second "." follows within TapMs, with no other key between
;   - no third "." and no other key follows within SettleMs
;   - the "." key is not being held down
;   - Shift, Ctrl, Alt and Win are all up
; When it fires it removes the two periods (two Backspaces), then pastes.
;
; It never records what is typed: it only notes WHEN a key went down and
; whether that key was the period key.

QuietMs := 500      ; silence needed before the first "."
TapMs := 300        ; the two taps must be this close together
SettleMs := 250     ; ...and nothing may follow within this long

HistoryDb := EnvGet("APPDATA") "\com.pais.handy\history.db"

dotRun := 0         ; how many "." taps of a possible double tap have been seen
dotFirst := 0       ; when the first one happened
dotLastKey := 0     ; when any key last went down
dotHeld := false    ; the "." key is physically down

; One key went down. isDot: it was a plain "." (no modifiers). now: tick count.
; Returns true when a double tap has just been completed and should be
; confirmed after SettleMs.
DotStep(isDot, now) {
    global dotRun, dotFirst, dotLastKey, QuietMs, TapMs
    quiet := now - dotLastKey >= QuietMs
    dotLastKey := now
    if !isDot {
        dotRun := 0
        return false
    }
    if dotRun = 1 && now - dotFirst <= TapMs {
        dotRun := 2
        return true
    }
    if quiet {
        dotRun := 1
        dotFirst := now
    } else {
        dotRun := 0
    }
    return false
}

; SettleMs after the second tap: still a clean double tap?
DotConfirm(now, held) {
    global dotRun, dotLastKey, SettleMs
    ok := dotRun = 2 && !held && now - dotLastKey >= SettleMs - 30
    dotRun := 0
    return ok
}

; The newest dictation in Handy's history ("" if none or unreadable).
LastDictation(dbPath) {
    static lib := DllCall("LoadLibrary", "Str", "winsqlite3.dll", "Ptr")
    if !lib || !FileExist(dbPath)
        return ""
    sql := "SELECT COALESCE(NULLIF(post_processed_text, ''), transcription_text) "
        . "FROM transcription_history "
        . "WHERE transcription_text != '' AND source_name IS NULL "
        . "ORDER BY timestamp DESC, id DESC LIMIT 1"
    text := ""
    db := 0, stmt := 0
    pathBuf := Buffer(StrPut(dbPath, "UTF-8"))
    StrPut(dbPath, pathBuf, "UTF-8")
    sqlBuf := Buffer(StrPut(sql, "UTF-8"))
    StrPut(sql, sqlBuf, "UTF-8")
    ; 1 = SQLITE_OPEN_READONLY
    if DllCall("winsqlite3\sqlite3_open_v2", "Ptr", pathBuf, "Ptr*", &db, "Int", 1, "Ptr", 0, "CDecl Int") = 0 {
        DllCall("winsqlite3\sqlite3_busy_timeout", "Ptr", db, "Int", 500, "CDecl Int")
        if DllCall("winsqlite3\sqlite3_prepare_v2", "Ptr", db, "Ptr", sqlBuf, "Int", -1, "Ptr*", &stmt, "Ptr", 0, "CDecl Int") = 0 {
            ; 100 = SQLITE_ROW
            if DllCall("winsqlite3\sqlite3_step", "Ptr", stmt, "CDecl Int") = 100 {
                p := DllCall("winsqlite3\sqlite3_column_text", "Ptr", stmt, "Int", 0, "CDecl Ptr")
                if p
                    text := StrGet(p, "UTF-8")
            }
            DllCall("winsqlite3\sqlite3_finalize", "Ptr", stmt, "CDecl Int")
        }
    }
    if db
        DllCall("winsqlite3\sqlite3_close", "Ptr", db, "CDecl Int")
    return text
}

RepasteTip(text) {
    ToolTip text
    SetTimer () => ToolTip(), -1200
}

RepasteNow() {
    global HistoryDb
    text := LastDictation(HistoryDb)
    if text = "" {
        RepasteTip("No dictation found")
        return
    }
    Critical "On"
    SetKeyDelay 25, 25
    SendEvent "{BS 2}"                  ; remove the two periods just typed
    saved := ClipboardAll()
    A_Clipboard := ""
    A_Clipboard := text
    if !ClipWait(1) {
        A_Clipboard := saved
        RepasteTip("Clipboard was busy")
        return
    }
    SendEvent "{LCtrl down}v{LCtrl up}"
    Sleep 400
    A_Clipboard := saved                ; put the clipboard back as it was
    RepasteTip("Pasted last dictation")
}

DotKeyDown(hook, vk, sc) {
    global dotHeld, SettleMs
    isDot := vk = 0xBE && !GetKeyState("Shift") && !GetKeyState("Ctrl")
        && !GetKeyState("Alt") && !GetKeyState("LWin") && !GetKeyState("RWin")
    if vk = 0xBE {
        if dotHeld                       ; auto-repeat while held: not a tap
            isDot := false
        dotHeld := true
    }
    SetTimer DotFire, 0                 ; any key cancels a paste about to happen
    if DotStep(isDot, A_TickCount)
        SetTimer DotFire, -SettleMs
}

DotKeyUp(hook, vk, sc) {
    global dotHeld
    if vk = 0xBE
        dotHeld := false
}

DotFire() {
    global dotHeld
    if DotConfirm(A_TickCount, dotHeld)
        RepasteNow()
}

; The test script sets this before including the file, so nothing goes live.
if !IsSet(DictationRepasteTest) {
    A_IconTip := "Dictation Repaste: double-tap . to paste the last dictation"
    dotHook := InputHook("V L0")        ; V = keys still reach the app; L0 = keep no text
    dotHook.KeyOpt("{All}", "N")        ; just tell us when a key goes down or up
    dotHook.OnKeyDown := DotKeyDown
    dotHook.OnKeyUp := DotKeyUp
    dotHook.Start()
}
