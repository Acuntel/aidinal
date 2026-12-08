; Double-tap "/" in the terminal -> clear everything typed at the prompt.
; Included by shortcuts.ahk (which supplies Log and Tip).
;
; It only clears when ALL of these are true, so that ordinary typing such as
; "https://site" or "a/b/c" does not wipe the line:
;   - the two "/" taps are close together, with no other key between them
;   - there was no "/" just before them (three in a row is not a double tap)
;   - nothing else is typed for a moment afterwards
;   - the second "/" is not being held down

SlashTapMs := 300       ; the two taps must be this close together
SlashSettleMs := 250    ; ...and no other key may follow within this long
slLast := 0
slPrev := 0
slReleased := true
slHook := 0             ; notices any other key pressed after a "/"

; These two are variables so the test script can swap them out.
SlashInTerminal := () => WinActive("ahk_exe WindowsTerminal.exe")
SlashDoClear := SlashSendClear

SlashWatch() {
    global slHook
    if slHook
        slHook.Stop()
    h := InputHook("V T1")          ; V = keys still reach the app; gives up after 1 s
    h.KeyOpt("{All}", "E")          ; any key ends it...
    h.KeyOpt("/", "-E")             ; ...except "/" itself
    slHook := h
    h.Start()
}

SlashDown() {
    global slLast, slPrev, slReleased, slHook, SlashTapMs, SlashSettleMs
    if !slReleased {                ; key held down (auto-repeat), not a new tap
        SetTimer SlashFire, 0
        return
    }
    slReleased := false
    now := A_TickCount
    gap := now - slLast
    prevGap := slLast - slPrev
    slPrev := slLast
    slLast := now
    otherKeyBetween := slHook && !slHook.InProgress
    SetTimer SlashFire, 0           ; a further tap cancels a clear that was about to happen
    SlashWatch()
    if gap <= SlashTapMs && prevGap > SlashTapMs && !otherKeyBetween
        SetTimer SlashFire, -SlashSettleMs
}

SlashUp() {
    global slReleased
    slReleased := true
}

SlashFire() {
    global slReleased, slHook, SlashInTerminal, SlashDoClear
    stillQuiet := slHook && slHook.InProgress
    if slHook
        slHook.Stop()
    if !slReleased || !stillQuiet || !SlashInTerminal()
        return
    SlashDoClear()
}

SlashSendClear() {
    ; Space: makes sure the box is not empty (in Claude, Esc Esc on an empty box
    ; opens the Rewind menu). Three Esc: the first may only close a pop-up menu.
    SetKeyDelay 30, 20
    SendEvent "{Space}{Esc}{Esc}{Esc}"
    Log("double-tap slash: cleared input")
    Tip("Cleared")
}
