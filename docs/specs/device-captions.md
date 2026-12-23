# Speech recognition on the device (#1481) – contract

Status: **contract v1**, implemented on the web and server side
(`modules/ui/native-speech.ts`, `modules/calls/ui/device-captions.ts`,
`modules/calls/device-captions.ts`). The iPhone, iPad and Mac app, the Android
app (flowplan-app) and the desktop app code against this file. A change of a
shape here changes all of them. No app offers it yet; without it everything
works as before.

What it is for:

- **Live captions in calls**: a device that recognises speech sends text, not
  sound. The instance's Whisper keeps doing it for everyone else.
- **Calls in encrypted spaces**: captions only this way, as end-to-end
  encrypted text.
- **Voice notes** recorded in the page and the **own microphone** of meeting
  recordings.

## 1. Rules for the shell

1. Recognition runs **on the device only**. A recogniser that may use the
   network is not offered: Apple `requiresOnDeviceRecognition = true` (or
   SpeechAnalyzer), Android `createOnDeviceSpeechRecognizer` (13+), never
   `createSpeechRecognizer`; desktop: whisper.cpp or the system's on-device
   recogniser. If a language would need the network, leave it out.
2. Neither the sound nor the text is stored, logged or sent anywhere by the
   shell. Buffers go with `stop` and `cancel`.
3. The bridge answers **only the main frame of the instance's own origin**,
   like the other bridges, never a page in an iframe or another site.
4. After `stop` has resolved, after `cancel` and after an `error` event the
   shell holds no microphone and no recogniser for that id. When the page is
   reloaded or navigates away, every running id is cancelled.

## 2. The bridge

`speech` sits beside the other bridges, on `window.FlowplanApp` (iPhone,
iPad, Mac, Android) or `window.FlowplanDesktop` (desktop), present **before**
the page's scripts run. The page uses it only if `version === 1` and
`availability`, `start`, `stop` and `cancel` are functions. A shell without
speech recognition leaves `speech` out.

```ts
type SpeechBridge = {
  version: 1;
  availability(): Promise<Availability>;
  start(request: Request, onEvent: (event: Event) => void): Promise<void>;
  stop(id: string): Promise<void>;
  cancel(id: string): void;
  audio?(id: string, base64: string): void;        // required for audio: "page"
  download?(language: string): Promise<void>;      // required if a language is ready: false
  onChange?(callback: () => void): void;
};
```

Rejected promises carry an error with a `code` from section 2.6 (an
`Error` with the property, or `{ code }`). Anything else counts as `error`.

### 2.1 `availability()`

```ts
type Availability = {
  available: boolean;
  reason?: "unsupported-os" | "device-not-eligible" | "off" | "error"; // when not available
  permission: "granted" | "prompt" | "denied";
  audio: "page" | "app";
  languages: { tag: string; ready: boolean }[];
};
```

- Never shows a permission prompt and never starts a download.
- `permission`: the weakest of what recognition needs (Apple: speech
  recognition, and the microphone with `audio: "app"`; Android: `RECORD_AUDIO`).
  `denied` means that asking again is pointless; the page then points to the
  system settings.
- `languages`: BCP 47 tags with a hyphen (`de-DE`, `zh-Hant-TW`), at most 200.
  `ready: false`: the model can be downloaded with `download`. With
  `available: true` there is at least one language.
- On Apple systems the speech recognition permission counts for every engine,
  SpeechAnalyzer included: who refused it is not recognised.
- `available` is about the device, not the permission: a denied permission
  keeps `available: true` with `permission: "denied"`.
- Answers within a second. The page asks once, again after `onChange`, when
  it becomes visible again, and after an error.

### 2.2 Where the sound comes from

- **`"page"` (preferred).** The page already has the microphone (`getUserMedia`)
  and hands its samples to `audio(id, base64)`: **16-bit signed little-endian
  PCM, mono, 16000 Hz**, 100 ms (1600 samples, 3200 bytes) per call, Base64.
  This is the chosen microphone, with the browser's echo cancellation, so the
  other people in the call are not recognised as this person. The shell opens
  no microphone.
- **`"app"`.** The shell records by itself. Only where a second recording
  beside the web view's works and has **echo cancellation** (Apple: voice
  processing), otherwise the others' voices from the loudspeaker end up under
  this person's name. The shell must not interrupt the web view's microphone.

### 2.3 `start(request, onEvent)`

```ts
type Request = {
  id: string;                          // UUID, chosen by the page
  purpose: "captions" | "transcript";
  language: string;                    // a tag from availability().languages, ready: true
  sampleRate: 16000;
};
```

- Resolves once the shell listens. May ask for the permission here (a person
  is waiting); a refusal rejects with `permission`. With `audio: "page"` the
  page keeps up to 30 seconds of sound meanwhile and hands it over at once, so
  the shell must take sound **faster than real time**.
- `purpose`: `captions` wants low latency, `transcript` accuracy. Both want
  punctuation where the recogniser offers it.
- One id at a time is enough, for the whole app: a second window gets `busy`. If the shell cannot do two, the second `start`
  rejects with `busy`; the running one goes on.
- A system limit on the length of one recognition (Apple's one minute,
  Android's end at a pause) is the shell's business: it settles what it has as
  `final` and goes on by itself under the same id, without losing sound.

### 2.4 Events

```ts
type Event =
  | { type: "partial"; text: string }
  | { type: "final"; text: string; start?: number; end?: number }
  | { type: "error"; code: ErrorCode };
```

- `partial`: the **whole** current utterance as guessed now, replacing the
  previous `partial`. As often as the recogniser changes it, at most about ten
  times a second.
- `final`: the settled utterance. The next `partial` begins a new one. Text is
  never repeated in a later utterance.
- `start`, `end`: milliseconds of **sound** since this `start` (with
  `audio: "page"`: of the samples received, not the clock). Wanted for
  `transcript`; without them (Android's recogniser gives none) the page takes
  its own clock.
- Silence brings no event, and no empty text.
- `error` ends the recognition of this id; nothing follows. It comes only
  after `start` has resolved (before that, `start` rejects).

### 2.5 `stop(id)`, `cancel(id)`, mute

- `stop`: no more sound comes; the shell settles what it has, delivers the
  last `final` **before** the promise resolves, and releases everything. At
  most 15 seconds, then the page goes on without it. An unknown id resolves.
- `cancel`: at once, without further events. Unknown ids are ignored. A `start`
  that has not resolved yet rejects with `error`; the page takes no notice of it.
- **Mute is `stop`, unmute a new `start`** with a new id. There is no paused
  state in which the shell might still listen. The same holds for the pause of
  a recording and for changing the microphone.

### 2.6 Error codes

| Code | Meaning | The page |
|---|---|---|
| `permission` | refused or withdrawn | gives up |
| `language` | not supported on this device | gives up |
| `download` | model missing, or its download failed | gives up |
| `unavailable` | switched off or no longer there | gives up |
| `busy` | something else is using the recogniser | tries again after a second |
| `interrupted` | a phone call, the app in the background, audio session lost | tries again after a second |
| `error` | anything else | tries again after a second |

"Tries again" at most twice within a minute, and once more when the page is
in front again after `interrupted`. "Gives up": the instance's
Whisper takes over for the rest of the call where it may; in an encrypted
space, or without Whisper, there are no captions of this person, and the call
says so with **Try again**.

### 2.7 `download(language)` and `onChange`

- `download` resolves when the model is ready. The shell may show progress of
  its own. Only after a click by the person.
- `onChange(callback)`: called when `availability()` would answer differently
  (permission changed, model loaded or removed). The page passes one callback.

## 3. What the page does with it

- **The path** (`modules/calls/caption-path.ts`): device, else server, else none.
  Until `availability()` has answered, nothing is sent. While the device
  recognises, no sound is sent for captions. If more than 15 seconds of speech
  bring no event, and the server can take over, it does (`audio: "page"` only,
  as only then the page hears how loud it is).
- **Language**: the one chosen on this device in the call's tools, else the
  interface's.
- **Lines** (`modules/calls/caption-lines.ts`): only finished lines leave the
  device, never a `partial`: at a `final`; after three seconds of speech
  without its last two words; after 1.5 seconds without a change. So older
  clients and room displays show them like the server's.
- **Voice notes**: words with times become the note's transcript. If the
  recognition fails on the way, the server transcribes the recording where it
  can.
- **Meeting recordings**: the own microphone's track only (`me`), never the
  others' or a mixed track. The recording is still uploaded in pieces. `POST
  /api/meetings/{id}/start` carries `device: ["me"]`, `…/finish` carries
  `transcripts: { me: [{ start, end, text }] }` (seconds). Without
  `transcripts` the server transcribes the track.

## 4. Transport of captions

`POST /api/calls/caption` with `{ call, clientId, … }` and **one** of:

| Body | Where |
|---|---|
| `{ text }`, 1 to 500 characters | ordinary spaces |
| `{ id, cipher }`, a UUID and at most 2200 characters | encrypted spaces |
| `{ audio, mime, age }` | ordinary spaces, the server's recognition, as before |

Answers `{ ok: true }`. `400`: wrong shape, plain text in an encrypted space
or encrypted text elsewhere. `409`: captions are off, AI is off in the
workspace, sound sent in an encrypted space, or the space's key was renewed
(encrypt again with the current one, once). `429`: more than 60 lines a minute
from one person or 600 in one call. Only the person's main device in the call
may send, and only while they may speak.

Everyone in the call (in the speaker's breakout room) gets the event:

```jsonc
{ "type": "caption", "from": "<person>", "name": "Ada", "text": "…", "at": 1766400000000 }              // ordinary
{ "type": "caption", "from": "<person>", "name": "Ada", "id": "…", "cipher": "…", "at": 1766400000000 } // encrypted
```

Received text is shown **as text only**, never as HTML or Markdown. The
server stores and logs none of it, and it counts toward no transcription
minutes.

**Media state.** A device that recognises for its person sets
`speech: true` in the media state it publishes (`POST /api/calls/media`), and
drops it when it cannot any more. That is how the call knows that captions
are possible without Whisper, and whose words nobody recognises.

**The call's view.** Ordinary spaces: `captions` (`{ by, byId, at }` or null)
and `captionsAvailable` as before, plus `captionInfo.server`: whether the
server's recognition can take sound. Encrypted spaces: `captions` is always
null and `captionsAvailable` false, so that a client from before never sends
sound; the real state is `captionInfo.encrypted: { spaceId, captions,
available }`.

### Encryption

The key is the space's (docs/e2ee-design.md), the same one that encrypts
documents and chat messages; nothing new is derived or exchanged.

```
cipher = JSON {"v": <key version>, "d": base64(iv[12] ‖ AES-256-GCM(text as UTF-8))}
AAD    = flowplan:e2ee:caption:v1:<callId>/<from>/<id>:<key version>
```

`id` is a fresh UUID per line. Bound to call, speaker and line, a line cannot
be shown under another name or in another call; readers ignore an id they have
seen. The server takes only the current key version, and none while the space
waits for a new key after someone left it.

## 5. Calls the app runs itself

Where the app runs the call natively (`FlowplanApp.calls`), it recognises the
microphone track of the call itself:

- **Ordinary spaces**: `{ text }` with the call's token, which includes the
  action `caption`, and `speech: true` in the media state. The rules for
  lines in section 3 and for mute in 2.5 apply. When recognition fails, it
  drops `speech` and may send sound as before if `captionInfo.server`.
- Until the page hands a call to the app, calls run in the web view and use the
  bridge of section 2; the native track needs no recognition before that.
- **Encrypted spaces: open.** The space's key lives only in the web page
  while it is unlocked, and the app has no copy. Until this is decided, a
  native call in an encrypted space sends no captions and does not set
  `speech`. It must not send sound or plain text instead (the server refuses
  both).

## 6. Checklist for an app

- [ ] `speech` present before the page loads, only for the instance's origin
- [ ] flight mode: recognition works the same
- [ ] denied permission: `availability` says `denied` without a prompt
- [ ] five minutes without a pause: no gap, no repeated text
- [ ] mute: the system's microphone indicator behaves as with the page alone,
      nothing said while muted appears
- [ ] loudspeaker: the others' words do not appear under this person's name
- [ ] an incoming phone call: `interrupted`, and captions come back afterwards
- [ ] reloading the page during recognition leaves nothing running
