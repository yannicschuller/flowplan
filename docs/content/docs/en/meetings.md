---
keywords: meeting, minutes, transcript, recording, zoom, teams
---

# Meetings

Type **/meet** in a document or a record's document. The block records a meeting, writes the transcript and then summarises it automatically.

**Header**

- **Event ▾**: a small menu at the calendar icon lists the day's events from your calendars – calendar databases (with a calendar view, including ones synced from Google or Microsoft 365) and calendar subscriptions – grouped by calendar, with the time first. Dated records of other databases (such as a sync log or tasks) appear only under **Other entries of this day**. An event fills in title, date and attendees.
- **Title** (default "New meeting"), the **date** as a date mention, **attendees** (+): the plus opens a search – type a name or e-mail address, pick with ↑ ↓ and Enter. Members become mentions; when nobody matches, the last row **Add guest "…"** adds the person by name.
- **Expand to full page** enlarges the block, **Back** at the top left or <kbd>Esc</kbd> makes it small again {since=0.18.0}. **Settings** (gear) opens a menu – a bottom sheet on phones:
  - **Continue recording** (red dot), **Re-generate summary**, **Transcribe again** (while the audio is kept),
  - the meeting's **Language** (for transcription and summary; *Automatic* = the interface language), **Instructions** (presets or *Custom …* with your own text), **Consent** (confirm before recording, notice text, play the notice – applies to the whole workspace), **Upload recording …**, **One combined track** (when the meeting's sound is recorded too),
  - **Copy link to meeting**,
  - **Delete audio now …** and **Delete transcript …** (red, asks first; the transcript comes back with ++⌘ Z++ / ++Ctrl Z++).

  Menus and pickers float above the content; the block does not move. Escape closes them and returns the focus to their button.

**Three tabs**

- **Summary**: always in the same order – first the **action items** as "Owner: task": real tasks you can tick off, with a due date only when a date was said. The owner is whoever is explicitly named as responsible in the meeting or the notes – or whoever takes the task on themselves ("I'll take care of it", "I'll send the estimate"): that speaker becomes the owner. Otherwise the task has no owner; Flowplan never guesses. {since=0.9.6} When the owner is a member who can read the page, they are mentioned and the task appears in their **My tasks**. They are notified only once someone confirms it: below the summary the block then says "The AI summary gave tasks to …" with **Notify assignees** and **Don’t notify** – the AI chooses the owners from what was said and written, and that should not send notifications unasked. Anyone who may edit the page can confirm (not through an API token); each person is notified once, for their tasks still open then. When you write or change a task with @person yourself, they are notified right away as usual. {since=0.10.0} Then the **decisions** (with the reason below when one was given), the **open questions** (with their context) and finally the **summary by topic**.
- **Notes** (formerly "Agenda"): your own notes – before, during and after the meeting, editable at any time. The summary takes them into account.
- **Transcript**: every passage with time and speaker. It is **locked**, so reading, selecting and copying change nothing. **Edit transcript** (lock) unlocks it: corrected passages get a ✎, and Flowplan remembers that you corrected them. Unlocked, **Find and replace** works across the whole transcript (e.g. "Mayr" → "Maier"), with **Add to the glossary** so speech recognition spells the name right next time (owners only). Lines that speech recognition makes up in silence or noise ("Thanks for watching", "Untertitel im Auftrag des ZDF", "Sous-titres réalisés par …", a lone "Thank you.", the same line many times in a row) are marked *no speech*, hidden and left out of the summary – nothing is deleted: **Show N hidden lines** shows them.

**Sources**: every item of the summary ends with up to three sources – small timestamps like `08:17` that show where the passage starts in the transcript (`1:02:05` from an hour on). Hover over one to see the passage; a click opens the transcript there and plays the recording from that point if it is kept. Exports, published pages and printouts show the same times. {since=0.9.6}

**Recording**

- **Start recording**, **Pause**, **Resume**, **Stop** (asks once "End the meeting?" – then it is transcribed and summarised). While recording, a small **level meter** per source (microphone, system sound) shows that sound arrives; when one source stays silent for more than 30 seconds while the other has sound (a muted or wrong microphone, a tab shared without audio), the block says so. **Continue recording** (in the menu) picks the meeting up later – the transcript continues. When a recording ended unexpectedly (window closed, connection lost), the block offers **Continue**.

Which sound is recorded depends on where you record:

::: tabs
== Desktop app
In the **desktop app** (Windows 10+, macOS 13+, Linux from desktop app 1.3.17) the microphone and the **system sound** are recorded as two separate tracks: the microphone is you (your name), the system sound is everyone else ("Others"). With `WHISPER_DIARIZE=on` and a service that separates speakers, the others are told apart ("Others 1", "Others 2"). macOS asks once for "Screen & System Audio Recording"; without it Flowplan records the microphone only and says where to allow it. On Linux the system sound comes through PulseAudio – PipeWire's PulseAudio server (`pipewire-pulse`, the default on current distributions) is enough; there is nothing to allow and no picker, also under Wayland. Without PulseAudio or PipeWire (ALSA or JACK alone) Flowplan records the microphone only and says so.
== Browser
In the **browser**, **Start recording** records the microphone (everyone in the room on one track); in Chrome and Edge the block points this out first. In **Chrome and Edge**, **Record all participants** also records a tab's or the screen's sound: in the sharing dialog pick the video call's tab (or the screen) and tick the box to share the sound (for a tab, “Share tab audio”); Flowplan drops the picture at once. Firefox and Safari pass no sound there – use the desktop app (also for the sound of other programs).
== Mobile apps
The apps for iPhone, iPad and Android record the microphone only.
:::

- **Headphones** work best. With loudspeakers the microphone hears the others too; Flowplan removes such duplicate passages from the microphone track (same time, nearly the same words).
- **One combined track** (menu): microphone and meeting sound are mixed into one track instead of two. Speakers are then only told apart by the Whisper service (`WHISPER_DIARIZE=on`); separate tracks stay the default.
- The recording goes to the server in 30-second pieces; when the connection drops, the pieces stay in the browser and are sent later. Up to 3 hours per meeting. The server transcribes the pieces **while you record** – after you stop, only the last piece and the summary are left, so the result is there much sooner. When that does not work (another format, the service briefly unavailable), the whole recording is transcribed at the end; the audio is never lost. Each person can record at most three meetings at the same time; Flowplan refuses a fourth. Pieces that are not fully uploaded yet already count against your storage – together with unfinished notebook recordings and transcriptions. {since=0.11.5}
- **Your own microphone recognised on the device:** if the Flowplan app can recognise speech itself (this needs a version that supports it), your device writes down your track and the server only the others'. Your track then does not count towards the transcription minutes. The recording is uploaded as before. {since=0.16.0}
- **Upload recording …** (menu): M4A, MP3, WAV, AAC or WebM – one file with everyone, or two files (the microphone first, then the meeting's sound). If the connection drops, the upload goes on by itself afterwards; **Cancel** stops it and leaves the meeting as it was. {since=0.18.0}

**While it is processed**, the same line says how many pieces are still to be uploaded, and then how long the transcription has been running and how long the recording is (“Transcribing a 62 min recording, for 4 min now”). When a large recording goes to the service in parts (`WHISPER_UPLOAD_MAX_MB`), you see the share in per cent instead. {since=0.18.0}

**After the recording**: the block goes quiet – no big button any more, just a line like "41:21 recorded · transcribed · summarised". When processing fails, the error shows there with **Process again**, which only processes what is missing – a track that was already transcribed is not sent again. Instance admins also see the exact cause below it (e.g. "no answer within 504 s", "ECONNREFUSED" or the Whisper service's answer). **Transcribe again** (menu, only while the audio is kept) sends the recording to speech recognition once more, e.g. after adding to the glossary or changing the Whisper service, and then writes the summary anew; the previous one stays in the page's version history. When passages were corrected, Flowplan asks whether to **keep** them (the default) or **replace** them.

**Summary**: written after you stop, in the meeting's language, by your instance's AI provider. It needs at least one minute of recording and reads the transcript **and the notes** – including notes you add after the meeting: **Re-generate summary** always uses the current state. **Instructions**: Automatic, Status meeting, 1:1, Workshop, Customer call, or your own. **Re-generate summary** uses other instructions without transcribing again. **Ask this meeting** answers only from this block's transcript and notes, with source chips.

**Summary languages**: German, English, French, Polish, Portuguese, Chinese, Russian and now Spanish, Italian, Dutch, Czech, Turkish and Japanese. {since=0.12.4} Hindi {since=0.15.0} and Korean as well. {since=0.17.1} Flowplan detects the language from the transcript, and the headings (Action items, Decisions, Open questions, Summary) are in the same language. When it is not clear, the block's language applies. With the workspace's **Meeting languages** (below), Flowplan only chooses among those.

**In a database**: when the block is in a record's document (e.g. a "Meetings" database), Flowplan fills existing properties after processing: date, attendees (person), duration (number, minutes) and status (an option such as "Done").

**From the journal**: the meeting note of a journal day's event ends with a meeting block holding the event's title, date and attendees. When the event is a record named after a linked record, that name is only used if everyone with the journal may read it; otherwise the note is called “Meeting”. {since=0.18.0}

**Settings → Workspace → Meetings** (owners):

- **Instructions**: the default for new blocks.
- **Meeting languages** {since=0.12.4}: the languages your meetings are held in. None selected: the language is detected among all of them (as before). One: the summary is always in that language, without detection, and the speech recognition is told it as well – unless the instance sets `WHISPER_LANGUAGE`, which comes first. Several: only those are detected. The block's language menu then offers only those languages.
- **Vocabulary → Glossary**: names, acronyms and terms speech recognition should spell right – one per line or separated by commas. Flowplan passes them, together with the instance's `WHISPER_PROMPT`, to Whisper as a hint; Whisper reads only about 224 tokens of it (some 550 characters), the rest is cut after the last whole term.
- **Results** {since=0.16.0}: suggested tasks, decisions, records and follow-ups from meetings and recordings – off, on a button or prepared automatically; see [results from transcripts](/ai-actions#results-from-transcripts-and-texts).
- **Keep audio**: *Delete after the transcript* (default), *Delete after some days* or *Keep*. Kept audio counts against the storage.
- **Consent required** with your own **notice text**: before recording the notice appears with "Everyone being transcribed has agreed"; **Play consent notice** reads it aloud. Who confirmed is stored.

**Who may do what**: whoever can read the page sees the block – guests only on pages shared with them. Recording and processing need edit rights. Locked pages, journals behind a PIN (while locked) and end-to-end encrypted spaces: no recording (the server would hear the audio). Transcription needs `WHISPER_URL`, the summary your instance's AI; neither leaves your server or your configured provider.

## API and MCP

API tokens have a new permission **"AI and transcription"** (Settings → API & AI assistants, when creating a token; off by default). Only tokens with it reach the AI features (`/api/ai/run`, `ask`, `write`, `summarize`), transcription (`/api/transcribe`) and meetings. Administrators can switch the permission off for the whole instance (Settings → Instance → AI → "API tokens with 'AI and transcription'"). Requests count against the same AI limits as the interface.

```bash
curl -X POST https://flowplan.example/api/meetings \
  -H "Authorization: Bearer fp_…" \
  -F pageId=<page id> \          # or databaseId=<database id>
  -F title="Kick-off" -F date=2026-11-11 \
  -F attendees='["Ben","anna@example.org"]' \
  -F instructions=status \
  -F me=@microphone.webm -F others=@system.webm   # or -F audio=@everyone.m4a
```

Answer `202 { id, pageId, rowId, status: "transcribing", statusUrl }`. `GET /api/meetings/{id}?content=1` returns the status, the summary (Markdown), `agenda` (the block's Notes) and the transcript. Instead of audio you can send `transcript` as text (one passage per line, optionally `Name: text`). When the workspace requires consent, send `consent=true`. More: `POST /api/meetings/{id}/summarize` (summarise again), `POST /api/meetings/{id}/retranscribe` (transcribe the kept audio again; `{"dryRun": true}` only counts the corrected passages, `{"force": true}` replaces them too), `POST /api/meetings/{id}/ask`. In the transcript (`content=1`) passages carry `hallucination` (no speech) and `edited` (corrected); `errorDetail` is shown to instance admins only.

MCP: **`create_meeting_note`** (audio as base64 in `audio` or `me` + `others`, or `transcript`; target `pageId` or `databaseId`) and **`get_meeting_note`** – only with a write token that has "AI and transcription".

Environment: `FLOWPLAN_AI_TOKENS=off` switches the token permission off by default (until an administrator saves the AI settings).
