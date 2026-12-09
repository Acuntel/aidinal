# Word feed

While a person holds the talk key and speaks into an Aidinal window, the orb's water moves once for each word heard. Any dictation program can make that happen: it tells Aidinal how long each new word is, and never what the word is. This page is the contract for those programs (engines). LocalFlow follows it today; the section on ptt-dictate is that program's brief. `tools/feed-check.js` checks an engine against this page without Aidinal running.

## Finding Aidinal

Aidinal writes `voice.json` when it starts and removes it when it quits:

- The file is `%LOCALAPPDATA%\Aidinal\voice.json`. The variable `AIDINAL_VOICE_FILE` names another file, for tests and for a second copy of Aidinal.
- It holds `{"v":1,"port":4317,"token":"<token>","pid":4242}` (the numbers here are made up).
- `port` is the loopback port Aidinal listens on, on 127.0.0.1 only.
- `token` is new each time Aidinal starts and opens `/api/voice/*` only. The token Aidinal's own pages use never opens the word feed, and this one opens nothing else.
- `pid` is Aidinal's main process. A window whose process is that pid is an Aidinal window.
- An engine reads at most 4096 bytes of it, and reads it again after a post fails, because Aidinal may have started again on another port.
- At quit Aidinal removes the file only while it still holds its own token, so a newer Aidinal's file is left alone.

## Posting

```
POST http://127.0.0.1:<port>/api/voice/words
Host: 127.0.0.1:<port>
Content-Type: application/json
x-aidinal-voice: <token>
```

- The Host header must be `127.0.0.1:<port>` or `localhost:<port>`, and a request that carries an Origin header must come from Aidinal's own pages, so no web page can post words.
- A body is at most 4096 bytes. More than 40 posts in a second are turned away with 429.

## Bodies

Every body has `"v":1`, `"engine"` (`localflow` or `ptt-dictate`) and `"type"`. Each type takes only its own fields; a field the format does not name is refused.

| type | its fields | when the engine sends it |
|---|---|---|
| hello | `talkKey`, `askKey` | when it starts, when Aidinal appears, and when the person changes a key |
| start | `utterance`, `hwnd` | the talk key went down |
| listen | `utterance` | the microphone is open and the engine is listening |
| words | `utterance`, `lens` | each time it hears new words, while the key is held |
| end | `utterance`, `reason` | the person let go, or the utterance ended another way |

- `utterance` names one hold of the talk key: lowercase letters, a dash and up to 9 digits, such as `hold-12`. Each hold gets a new one.
- `hwnd` is the native handle of the window the words will land in, the foreground window when the key went down, or 0 when the engine does not know it.
- `lens` is 1 to 12 whole numbers, each from 1 to 30: how many letters and digits each new word has, in the order spoken. A longer word counts as 30. A token with no letter or digit is not a word.
- `talkKey` and `askKey` are key names of at most 40 letters, digits, spaces, plus signs, dashes or underscores, such as `LeftAlt`, `RightAlt`, `RightCtrl`, `CapsLock`, `ScrollLock`, `Pause` or `F13` to `F24`. Aidinal shows them; the engine owns them.
- `reason` is `final` (the words were typed), `cancel` (the person cancelled), `empty` (nothing was heard), `failed` (the engine could not turn speech into words) or `loading` (its speech model was not ready).

Lengths only: a body with a `text`, `words`, `word`, `transcript`, `partial` or `final` field is refused, and Aidinal never keeps, logs or echoes what a refused body held.

## Answers

| post | answer |
|---|---|
| hello, end | `{"ok":true}` |
| start | `{"ok":true,"target":true}` when the window is an Aidinal orb, main orb or viewer, else `{"ok":true,"target":false}` |
| listen, words | `{"ok":true,"target":true}` while the utterance's window is one, else `{"ok":true,"target":false}` |

`target` false means nobody is watching: an engine may stop its live passes for that utterance. Refusals are 400 (the body is not in the format, with a sentence in `error`), 403 (wrong token, Host or Origin), 404 (another path under `/api/voice/`), 405 (not a POST), 413 (a body past 4096 bytes) and 429 (too many posts). An engine backs off after any answer that is not 2xx; LocalFlow waits 5 seconds, then reads voice.json again.

## What Aidinal does with the words

- start latches the window: an orb, the main orb or a viewer whose handle is `hwnd`. With `hwnd` 0 it is the focused Aidinal window, when one has focus.
- listen turns on the window's listening look; end turns it off.
- Each word is one push on the water, 240 to 500 ms after the push before it (the first as soon as that allows), so a pass that brings five words still moves like speech.
- At most 12 words wait. When more come, the oldest waiting are dropped and the rest move up.
- end with `final` delivers whatever still waits within 600 ms, in batches 240 ms apart, then listening goes off. Any other reason drops what waits and turns listening off at once.
- At most 8 utterances stay open; one left open for 10 minutes without a post is forgotten.
- The engine's hello is kept as `ctx.engine`, and the bus hears `engine`, so the talk key shows where the app names it.

## Pasted words

An engine without live words still moves the orbs: text pasted into an orb gives one push per word, counted the same way (`lensOf` in `lib/word-schedule.js`), but never when live words came in the last 10 seconds, so a word never moves the water twice.

## LocalFlow

LocalFlow posts as `localflow` from one background thread, so dictation never waits for Aidinal. It sends hello when it starts and when it first finds voice.json, start with the foreground window at key-down, listen when the microphone opens, words after each live pass, and end with the reason. It keeps its live passes going unless Aidinal answers `target` false. The text that lands is still its full pass after release, with its own cleanup.

## ptt-dictate: the brief

ptt-dictate (Brady's push-to-talk program) joins the feed the same way:

1. Read voice.json as above and post the same bodies with `"engine":"ptt-dictate"`: hello with its talk key at start, start at key-down with the foreground window's handle, listen once recording begins, end when the text has been typed (`final`) or the hold ended another way.
2. When the foreground window's process is the pid in voice.json, skip its own overlay (the pill): the orb shows the listening instead. Everywhere else the pill stays as it is.
3. Live words need live recognition. ptt-dictate records first and transcribes after release today, so it has no words to send while the key is held. Until it has a live recognizer of its own, it sends no words bodies; its pill stays, and orbs move only when its pasted text lands (see Pasted words). With a live recognizer, it sends words after each pass exactly as LocalFlow does.
4. Check it on Brady's PC with `tools/feed-check.js`, below.

## Checking an engine

```
node tools/feed-check.js --listen <voice.json> --expect <words> --out <result.json> [--timeout <ms>] [--quiet <ms>]
```

- feed-check plays Aidinal: it listens on 127.0.0.1 with a fresh token, writes voice.json at `--listen`, answers every start with `target` true, and records each post.
- Close Aidinal first, or point the engine at another file with `AIDINAL_VOICE_FILE`: feed-check will not take over a voice.json whose Aidinal is running.
- Hold the talk key and say a known number of words, such as "one two three four five" with `--expect 5`, then let go.
- It finishes once every utterance started has ended and the engine stayed quiet for `--quiet` ms (1500 by default), or after `--timeout` ms (60000 by default). It removes its voice.json when it finishes.
- `--out` gets `{"ok","expect","words","posts","hello","utterances","problems","at"}`. `ok` is true only when every body is in the format, none holds text, nothing is posted for an utterance after its end, the engine said hello, every utterance it started ended, and it sent exactly `--expect` words. Each problem is a sentence. The exit code is 0 when it passed and 1 otherwise.

## Holding an orb with the mouse

The other way speech reaches an orb: hold the orb, talk, let go. Aidinal records up to 45 seconds (16 kHz mono 16-bit), writes it to a temp WAV file, and turns it into words with the first of these this computer has:

1. The mouse-hold command from settings (`voice.transcribe`): `cmd` is the program and its arguments, `{wav}` among them is where the recording goes (added at the end when absent), `cwd` is the folder it runs in, and `tidy` asks for Aidinal's tidy-up. The program prints `{"text":"..."}`, as its whole output or its last line.
2. Handy, at `%LOCALAPPDATA%\Handy\handy.exe`, run with `--transcribe-file <wav> --json`. Its words get the tidy-up: the word list in `box/words.json`, then the small local tidy-up model when it is on this computer.
3. LocalFlow, when its folder in the home folder has its own Python (`localflow\.venv\Scripts\python.exe`) and `localflow\transcribe_file.py`: `python -m localflow.transcribe_file <wav>`, run from that folder. Its words come back as LocalFlow cleaned them, without Aidinal's tidy-up.

With none of them the orb answers: "No dictation program was found on this computer. Install Handy or LocalFlow, or set a mouse-hold command in settings, or type your message." The temp file is removed after every hold.
