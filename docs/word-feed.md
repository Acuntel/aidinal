# Word feed

While a person holds the talk key and speaks into a Covort window, the orb's water moves with their voice: Covort measures the microphone's loudness itself, frame by frame, while the key is down for that window. Any dictation program can make that happen: it tells Covort when the talk key goes down, when it is let go, which window it is for and when the utterance is over, and it may tell Covort how long each new word is, never what the word is. This page is the contract for those programs (engines). LocalFlow follows it today; the section on ptt-dictate is that program's brief. `tools/feed-check.js` checks an engine against this page without Covort running.

## Finding Covort

Covort writes `voice.json` when it starts and removes it when it quits:

- The file is `%LOCALAPPDATA%\Aidinal\voice.json`. The variable `AIDINAL_VOICE_FILE` names another file, for tests and for a second copy of Covort.
- It holds `{"v":1,"port":4317,"token":"<token>","pid":4242}` (the numbers here are made up).
- `port` is the loopback port Covort listens on, on 127.0.0.1 only.
- `token` is new each time Covort starts and opens `/api/voice/*` only. The token Covort's own pages use never opens the word feed, and this one opens nothing else.
- `pid` is Covort's main process. A window whose process is that pid is a Covort window.
- An engine reads at most 4096 bytes of it, and reads it again after a post fails, because Covort may have started again on another port.
- At quit Covort removes the file only while it still holds its own token, so a newer Covort's file is left alone.

## Posting

```
POST http://127.0.0.1:<port>/api/voice/words
Host: 127.0.0.1:<port>
Content-Type: application/json
x-aidinal-voice: <token>
```

- The Host header must be `127.0.0.1:<port>` or `localhost:<port>`, and a request that carries an Origin header must come from Covort's own pages, so no web page can post words.
- A body is at most 4096 bytes. More than 40 posts in a second are turned away with 429.

## Bodies

Every body has `"v":1`, `"engine"` (`localflow` or `ptt-dictate`) and `"type"`. Each type takes only its own fields; a field the format does not name is refused.

| type | its fields | when the engine sends it |
|---|---|---|
| hello | `talkKey`, `askKey` | when it starts, when Covort appears, and when the person changes a key |
| start | `utterance`, `hwnd` | the talk key went down |
| listen | `utterance` | the microphone is open and the engine is listening |
| release | `utterance` | the talk key was let go, at once, before the engine's full pass |
| words | `utterance`, `lens` | each time it hears new words |
| end | `utterance`, `reason` | the utterance is over: the text was typed, or it ended another way |

- `utterance` names one hold of the talk key: lowercase letters, a dash and up to 9 digits, such as `hold-12`. Each hold gets a new one.
- `hwnd` is the native handle of the window the words will land in, the foreground window when the key went down, or 0 when the engine does not know it.
- `lens` is 1 to 12 whole numbers, each from 1 to 30: how many letters and digits each new word has, in the order spoken. A longer word counts as 30. A token with no letter or digit is not a word.
- `talkKey` and `askKey` are key names of at most 40 letters, digits, spaces, plus signs, dashes or underscores, such as `LeftAlt`, `RightAlt`, `RightCtrl`, `CapsLock`, `ScrollLock`, `Pause` or `F13` to `F24`. Covort shows them; the engine owns them.
- `reason` is `final` (the words were typed), `cancel` (the person cancelled), `empty` (nothing was heard), `failed` (the engine could not turn speech into words) or `loading` (its speech model was not ready).

Lengths only: a body with a `text`, `words`, `word`, `transcript`, `partial` or `final` field is refused, and Covort never keeps, logs or echoes what a refused body held.

## Answers

| post | answer |
|---|---|
| hello, release, end | `{"ok":true}` |
| start | `{"ok":true,"target":true}` when the window is a Covort orb, main orb or viewer, else `{"ok":true,"target":false}` |
| listen, words | `{"ok":true,"target":true}` while the utterance's window is one, else `{"ok":true,"target":false}` |

`target` false means nobody is watching: an engine may stop its live passes for that utterance. Refusals are 400 (the body is not in the format, with a sentence in `error`), 403 (wrong token, Host or Origin), 404 (another path under `/api/voice/`), 405 (not a POST), 413 (a body past 4096 bytes) and 429 (too many posts). An engine backs off after any answer that is not 2xx; LocalFlow waits 5 seconds, then reads voice.json again.

## What Covort does with the words

- start latches the window: an orb, the main orb or a viewer whose handle is `hwnd`. With `hwnd` 0 it is the focused Covort window, when one has focus.
- listen turns on the window's listening look and opens the microphone for that window only. Its page measures the loudness with Web Audio (an AnalyserNode, the RMS of each animation frame); nothing is recorded, kept or sent for this. The page opens the microphone raw, without Chromium's gain control, echo cancelling or noise suppression, so it never changes the input level of the microphone the engine is recording, and a loud voice stays louder than a quiet one.
- release closes that microphone at once. The listening look stays on until the end, because the end comes only after the engine's full pass, its cleanup and the paste, seconds later. When the window itself sees the talk key go up (it has focus, and the key reaches it), it closes the microphone then, so an engine that does not send release yet still leaves no microphone open for long.
- While it listens the water moves by sound, the way Wispr Flow's bars move: each frame's loudness becomes a level from 0 to 1 that rises quickly and falls quickly, and the level gives one small push on the skin at a random side, jittered by a share of itself, so a louder voice moves it more. Silence and steady room noise (learned as the noise floor, and carried from one talk to the next) leave it calm. Jiggle, 0.4 by default, scales every push, and each push is scaled by the square root of the frame's length, so it moves the same on a 60, 120 or 144 Hz screen. The math is `lib/voice-level.js`.
- With reduced motion on, the drop swells a little with the loudness, slowly, and never jitters.
- end, whatever its reason, turns the listening look off and closes the microphone at once if release has not. The microphone also closes after 60 seconds, and when the window closes.
- words move nothing. Covort still takes them, so engines that send them keep working: each one keeps its utterance open and answers whether a window still watches.
- At most 8 utterances stay open; one left open for 10 minutes without a post is forgotten.
- The engine's hello is kept as `ctx.engine`, and the bus hears `engine`, so the talk key shows where the app names it.

Pasted text does not move the water either.

## LocalFlow

LocalFlow posts as `localflow` from one background thread, so dictation never waits for Covort. It sends hello when it starts and when it first finds voice.json, start with the foreground window at key-down, listen when the microphone opens, words after each live pass, release the moment the talk key is let go (before its full pass, so Covort closes the microphone at once), and end with the reason. In hands-free mode it sends release and then end together when it stops listening. It keeps its live passes going unless Covort answers `target` false. The text that lands is still its full pass after release, with its own cleanup.

## ptt-dictate: the brief

ptt-dictate (Brady's push-to-talk program) joins the feed the same way:

1. Read voice.json as above and post the same bodies with `"engine":"ptt-dictate"`: hello with its talk key at start, start at key-down with the foreground window's handle, listen once recording begins, release at key-up, end when the text has been typed (`final`) or the hold ended another way.
2. When the foreground window's process is the pid in voice.json, skip its own overlay (the pill): the orb shows the listening instead. Everywhere else the pill stays as it is.
3. ptt-dictate needs no live recognizer for the orb to move: start, listen and end are enough, because Covort moves the water by the microphone's loudness. It may send words bodies after each pass, as LocalFlow does, and Covort takes them.
4. Check it on Brady's PC with `tools/feed-check.js`, below.

## Checking an engine

```
node tools/feed-check.js --listen <voice.json> --expect <words> --out <result.json> [--timeout <ms>] [--quiet <ms>]
```

- feed-check plays Covort: it listens on 127.0.0.1 with a fresh token, writes voice.json at `--listen`, answers every start with `target` true, and records each post.
- Close Covort first, or point the engine at another file with `AIDINAL_VOICE_FILE`: feed-check will not take over a voice.json whose Covort is running.
- Hold the talk key and say a known number of words, such as "one two three four five" with `--expect 5`, then let go.
- It finishes once every utterance started has ended and the engine stayed quiet for `--quiet` ms (1500 by default), or after `--timeout` ms (60000 by default). It removes its voice.json when it finishes.
- `--out` gets `{"ok","expect","words","posts","hello","utterances","problems","at"}`. `ok` is true only when every body is in the format, none holds text, nothing is posted for an utterance after its end, the engine said hello, every utterance it started ended, and it sent exactly `--expect` words. Each problem is a sentence. The exit code is 0 when it passed and 1 otherwise.

## Holding an orb with the mouse

The other way speech reaches an orb: hold it still anywhere on it, talk, let go. That works on every orb face (small, Plain and Terminal), on the main orb and on a teammate's Suggest card, everywhere but on a control (a button, a box to type in, a link, a menu or a tab); pressing and moving instead drags the orb, scrolls or selects, as before. While it records, the water moves with the recording's own loudness, as with the talk key. The words land in the orb's box, the main orb's open answer box or message box, or the Suggest box. Covort records up to 45 seconds (16 kHz mono 16-bit) and turns it into words with the first of these this computer has:

1. The mouse-hold command from settings (`voice.transcribe`): `cmd` is the program and its arguments, `{wav}` among them is where the recording goes (added at the end when absent), `cwd` is the folder it runs in, and `tidy` asks for Covort's tidy-up. The program prints `{"text":"..."}`, as its whole output or its last line. An explicit choice wins: with a command set, nothing below is tried.
2. LocalFlow's warm door, while LocalFlow is running. Covort reads `%LOCALAPPDATA%\LocalFlow\serve.json` (the variable `LOCALFLOW_SERVE_FILE` names another file) at every hold, at most 4096 bytes, and uses it only when it holds `{"v":1,"port":…,"token":"…","pid":…}` with a port from 1 to 65535, a token of 32 to 128 hex digits and the id of a process that is running. It posts the recording, a WAV made in memory, to `http://127.0.0.1:<port>/transcribe` with the header `x-localflow-token: <token>`, and gets `{"text":"..."}` back: the recognizer LocalFlow already has loaded for its talk key, with the same full pass and cleanup, so no program starts and nothing loads. Its words come back as LocalFlow cleaned them, without Covort's tidy-up. When the door refuses, answers anything but `{"text"}`, cannot be reached or takes more than 20 seconds, the same hold goes on at once to the next of these, and serve.json is read again at the next hold. A door that is not the running LocalFlow's (it cannot be reached, never answers, answers what is not words, or refuses with 403, 404 or 405) is passed over for the rest of Covort's run until serve.json names another LocalFlow start, so no later hold waits on it, and one line in the Needs you list says so with the kind of failure and its status only; a door that answers 503 while its recognizer loads, or 400 for one odd recording, is asked again at the next hold. LocalFlow's README, "Covort's warm door", is the other side of this.
3. Handy, at `%LOCALAPPDATA%\Handy\handy.exe`, run with `--transcribe-file <wav> --json`. Its words get the tidy-up: the word list in `box/words.json`, then the small local tidy-up model when it is on this computer.
4. LocalFlow from cold, when its folder in the home folder has its own Python (`localflow\.venv\Scripts\python.exe`) and `localflow\transcribe_file.py`: `python -m localflow.transcribe_file <wav>`, run from that folder. Python starts and loads the recognizer first, so this takes seconds. Its words come back as LocalFlow cleaned them, without Covort's tidy-up.

With none of them the orb answers: "No dictation program was found on this computer. Install Handy or LocalFlow, or set a mouse-hold command in settings, or type your message." A program gets the recording as a temp WAV file, removed after every hold; the warm door never needs one. The state's `voice.engine` names what a hold will use first: `command`, `localflow-warm`, `handy` or `localflow`.

`npx electron tools/hold-bench.js --wavs <folder> --localflow <LocalFlow folder> --python <its python.exe>` times holds from letting go to the words, in a hidden window and against Covort's own server, with a warm door the bench starts itself (never the running LocalFlow): each WAV plays silently into a MediaRecorder as a microphone would, then the recording's end, the page's PCM and the POST are timed, warm and then cold. Nothing is shown, played or spent. With LocalFlow's 7-word sentences (`tools/make_tts_wavs.ps1 -Short`, about 2.7 seconds each) on Sam's PC (an i3-1215U with other work running), 20 warm holds took 285 ms from letting go to the words at the median and 382 ms at worst (the recording's end 1 ms, the PCM 17 ms, the warm door 268 ms), and 3 cold holds 5323 ms and 5859 ms, with the same words both ways. On a busier moment 10 warm holds took 628 ms and 784 ms. Those runs used the cleanup rules only. A real hold also pays LocalFlow's default cloud cleanup, a Haiku round trip of about 0.7 to 1.1 seconds on this PC, so the bench's door now cleans up the same way with a stand-in that waits 720 ms and sends nothing: on 2026-12-11, 12 warm holds took 986 ms at the median and 1031 ms at worst from letting go to the words (the warm door 964 ms), and 3 cold holds 4866 ms and 4992 ms, with the same words both ways.
