---
keywords: call, captions, live captions, subtitles, Whisper, speech recognition, poll, vote, anonymous, multiple choice, result, minutes, co-moderation, moderator, switch on microphone, switch on camera, mute, attendance, attendance list, call log, missed call, declined, share a page, follow me, guests, rights, read, comment, edit
---

# In a call: captions, polls and sharing

What you can do together in a [call](/calls): switch on captions, vote, share a page with everyone and hand out roles – and who sees afterwards who was there.

The tools are in the **Tools** tab below the tiles (also through **More → Tools**); what concerns one person is in the **People** tab. {since=0.14.1} Guests without an account see what they may do there: switch captions on and off, vote, accept a request.

## Live captions {since=0.14.0}

Under **Captions** → **Live captions for everyone** anyone in the call switches captions on or off – guests too. Everyone then sees **Captions on** at the top of the call and who switched them on; below it appears what is said, with the speaker's name. **Hide for me** hides them on your device only.

- **On your own server only:** speech recognition runs through your instance's Whisper service (`CALLS_WHISPER_URL`, or its own `WHISPER_URL` without a key). If an external service is chosen for calls, or none is set up, there are no captions – they never go to an outside service.
- **Nothing is stored:** your browser sends short pieces of your microphone to the server, only while you are saying something and your microphone is on. Neither the sound nor the text is stored; the captions are gone with the call.
- **Not everywhere:** there are no captions in encrypted spaces, where the AI is switched off for the workspace, or when the administrators switched off live transcription. They count towards your transcription minutes (a guest's towards those of whoever switched them on). [Devices that recognise speech themselves](#captions-from-your-own-device) are not bound by this.

## Captions from your own device {since=0.16.0}

If your device can recognise speech itself, it does so for your captions: only text instead of sound goes to the others in the call. This needs a version of the Flowplan app that supports it; in the browser and in older apps the server keeps recognising.

- **Mixed:** each person takes the way their device can. The captions look the same. If recognition on the device fails during the call, the server takes over.
- **Without Whisper:** captions can also be switched on when the server has no speech recognition of its own, as soon as a device in the call brings it along. Whoever has none is named below **Captions on**.
- **No minutes:** what your device recognises does not count towards your transcription minutes. AI has to be on in the workspace. Nothing is stored here either.
- **Language:** under **Tools → Captions** you choose the language you speak and download it to the device if needed.
- **Recordings too:** the same goes for [voice notes](/media-and-files#voice-notes-and-meetings) you record in the page and for your own microphone in [meeting transcripts](/meetings).
- **In encrypted spaces** captions come only from such devices, end-to-end encrypted with the space's key. For them the server gets neither sound nor text. To send and read them the space has to be unlocked; guests without an account cannot read them. There are none from people whose device does not recognise speech itself, and the call says so.
- **How fast:** your browser cuts at pauses, after about 1.5 seconds of speech, after about 3 seconds at most. The text usually appears one to three seconds after it was said. When the server cannot keep up, it skips old pieces instead of showing them late. {since=0.16.0}

## Keeping captions fast {since=0.16.0}

> [!ADMIN]
> Captions have their own queue: they never wait behind recordings, meeting transcripts or voice notes. Per person only the newest waiting piece counts; one that waited too long is dropped and does not count towards the minutes.
>
> | Variable | Default | Meaning |
> | --- | --- | --- |
> | `CALLS_CAPTION_MODEL` | `Systran/faster-whisper-base` | Model for captions only. If the service lacks it, Flowplan uses the transcripts' model. |
> | `CALLS_CAPTION_CONCURRENCY` | `2` | Captions at the service at a time, apart from `WHISPER_CONCURRENCY` (0 = no limit). |
> | `CALLS_CAPTION_MAX_AGE_SECONDS` | `8` | Older pieces are dropped. |
>
> The `whisper` service of the Compose profile `calls` (and `calls.whisper` in the Helm chart) downloads the transcripts' and the captions' model at start, computes in `int8` and keeps both in memory (`WHISPER__COMPUTE_TYPE=int8`, `WHISPER__TTL=-1`). With `base` on four cores a piece usually takes under a second. A speaches service of your own does not download models by itself: run `curl -X POST http://whisper:8000/v1/models/Systran/faster-whisper-base` once (likewise for the transcripts' model).

### Weak hardware

- **Small VPS (2 cores):** `CALLS_CAPTION_MODEL=Systran/faster-whisper-tiny`, faster and a little less accurate. With recordings also `CALLS_WHISPER_MODEL=Systran/faster-whisper-base`.
- **Raspberry Pi and the like:** instead of speaches, the `whisper-server` of [whisper.cpp](https://github.com/ggml-org/whisper.cpp) with a quantised model (such as `ggml-base-q5_1.bin` or `ggml-tiny-q5_1.bin`). It needs `--convert` (ffmpeg), since browsers send WebM, Ogg or MP4:

```sh
whisper-server -m ggml-base-q5_1.bin --host 0.0.0.0 --port 8080 \
  --inference-path /v1/audio/transcriptions --convert
```

Then `CALLS_WHISPER_URL=http://<host>:8080`. whisper.cpp always uses the model it loaded; the model variables do not change that.

## Polls {since=0.14.0}

Moderators of the call start a question with two to ten answers under **Poll** – with **Multiple choice** or a single answer, **anonymous** if you like. Everyone in the call votes, guests and listeners too, and sees the result live after voting; the vote can be changed until the end. **End poll** closes it.

- **Anonymous** means: no names are stored, and the result names nobody. Otherwise each answer shows who chose it.
- **At the end** – when someone ends the poll or the call ends – the result goes into the meeting's minutes (for a series, into those of that meeting) or as a message into the conversation of a channel or direct message. In a call on a page it stays in the call.
- Up to three polls run at once; they are deleted with the call.

## Showing a page in the call {since=0.14.0}

With **Share a page** you show everyone in the call a page – a document, a database, a whiteboard, any kind of page. Whoever may edit the page can share it; you search for it (the open one is at the top) and choose what everyone in the call may do with it: **Read**, **Comment** or **Edit**.

- The right applies to everyone in the call, guests and people who otherwise can't see the page too – **while they are in the call and the share runs**. Whoever leaves loses it at once; **Stop sharing** or the end of the call takes it from everyone. The server checks this on every access.
- The page opens beside the call for everyone. With **Follow me** (on by default) you jump along when a new page is shared; **Open** brings you back.
- Guests see the page on their guest page beside the call. This needs **Publishing & public links** – when that is off, only members get the page.
- Pages from encrypted spaces, journals with a PIN and protected pages can't be shared.
- The start and end of a share are in the audit log. Whoever shared it or moderates the call can stop it.

## Roles in a call {since=0.14.0}

In the **People** tab, moderators have these buttons next to everyone else: {since=0.14.1}

- **Co-moderation** (crown): makes someone a co-moderator for this call – with all the moderators' tools (mute everyone, polls, breakout rooms …). A second click takes it back; it ends with the call. Guests and listeners can't co-moderate.
- **Please switch on your microphone** / **Please switch on your camera**: the person sees the request with **Switch on** and **Not now**. It is switched on only if they agree – nobody switches on someone else's microphone or camera.
- **Mute everyone** stays as it was: all microphones go off, and everyone can switch theirs on again.

## Who was there {since=0.14.0}

- **Attendance after a meeting:** on the page of a [meeting](/scheduled-meetings), **Attendance** lists for each call who was there – with joining, leaving and duration, guests by the name they entered. Only the organiser and whoever may edit the meeting see it.
- **Call log in the chat:** the phone next to **Your status** in the [chat's](/chat) sidebar opens the call log: past calls in channels and direct messages with time, duration and who took part, and for you **Outgoing**, **Joined**, **Declined** or **Missed**. A number on the phone shows missed calls you haven't looked at yet. Only people who were in the call or were rung and can still read the conversation see an entry; entries are kept for 180 days.
- **Missed call:** if it rings for you and you neither answer nor decline, you get a "Missed call" notification leading to the conversation – pushed like chat messages, and in the inbox if you want chat messages there.
