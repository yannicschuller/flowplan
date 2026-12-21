---
keywords: media server, LiveKit, SFU, large calls, webinar, recording, egress, transcript, Whisper, faster-whisper, speaches, speech recognition, sizing, bandwidth, UDP, ports, Helm, Docker Compose, webhook, breakout, breakout rooms, video conference, large meetings, Zoom, Teams, STUN, TURN, coturn, Google STUN, Compose profile calls
---

# Media server

Without a media server, [calls](/calls) go straight from browser to browser – [up to 12 people, video up to 6](/call-effects-and-privacy#how-big-a-call-can-get). A media server (LiveKit) carries larger calls with video, webinars, breakout rooms in rooms of their own, and recordings with a transcript and an AI summary. It is optional; without it everything stays as it is.

## What changes with the media server {since=0.14.0}

- **Large calls:** up to `CALLS_MAX_PARTICIPANTS` people (100 by default), video at any size. Every browser sends once (in several quality layers) and receives only what it shows – so a call stays smooth even with little bandwidth.
- **Recording** with everyone's consent, as MP4 or audio only (with LiveKit Egress), stored as a file of the call's page or conversation; **transcript and summary** next to it.
- **Webinars** with a stage, an audience and a questions list; **moderating** (mute everyone, lower hands, remove).
- **Rights stay in Flowplan:** Flowplan issues every person an access key for exactly one room, valid for five minutes to connect, with exactly the rights from the call – a listener may only receive. Nobody gets administration, recording or data channel rights on LiveKit.
- **Several devices of one person:** each added device connects under its own identity (account and device). When it takes over from the main device, it fetches a new key and briefly reconnects under the account's identity; the others do not see the person leave. {since=0.14.0}

Without a media server, these tools are greyed out in the call, with a hint for the administrators. Breakout rooms work without it as well.

## Media server only with a plan {since=0.14.0}

With `CALLS_DEFAULT_MEDIA_SERVER=off`, a call uses the media server only when whoever starts it has [Media server for calls](/account-limits#media-server-for-calls) – then for everyone in it. Other calls run from browser to browser.

## Setting it up with Docker Compose {since=0.14.0}

> [!ADMIN]
> Next to coturn ([STUN and TURN](#for-admins-stun-and-turn)), the Compose profile `calls` starts LiveKit, Valkey (Redis-compatible) for LiveKit and local speech recognition (Whisper). The profile `recording` adds LiveKit Egress for recordings.

::: steps

1. Create a key and a secret (at least 32 characters) and write them with the address into `.env`:

   ```bash
   LIVEKIT_URL=wss://livekit.example.org
   LIVEKIT_API_KEY=flowplan
   LIVEKIT_API_SECRET=$(openssl rand -hex 32)
   LIVEKIT_API_URL=http://livekit:7880
   ```

2. In the reverse proxy, forward `livekit.example.org` to `127.0.0.1:7880`, with WebSockets (with Caddy: `livekit.example.org { reverse_proxy 127.0.0.1:7880 }`).
3. Open **7882/UDP** (sound and picture of all calls through one port) and **7881/TCP** (the fallback behind strict firewalls) in the firewall. When the server is behind NAT, set `LIVEKIT_NODE_IP` to its public address.
4. Start:

   ```bash
   docker compose --profile calls up -d
   ```

:::

LiveKit reports rooms, people and recordings by webhook to `http://flowplan:3000/api/webhooks/livekit`; Flowplan checks the signature of every report with the secret. Your own LiveKit server (or LiveKit Cloud) connects the same way: the three variables, and its webhook at `https://<your-domain>/api/webhooks/livekit`.

Flowplan allows `LIVEKIT_URL` in the content security policy (`connect-src`) only when the media server is set up.

## Recordings {since=0.14.0}

> [!ADMIN]
> LiveKit Egress composes a room into a video (a grid) with a windowless browser and writes it as MP4 – or only the sound as OGG – into a folder Egress and Flowplan share. Flowplan takes every finished file into its storage (local or S3) and deletes it from the shared folder.

```bash
# in .env
LIVEKIT_EGRESS=on
LIVEKIT_EGRESS_DIR=/app/call-recordings
```

```bash
docker compose --profile calls --profile recording up -d
```

- **Consent:** only moderators record, and only once everyone in the call – guests too – has agreed ([Recording](#recording)). {since=0.14.0}
- **Retention:** under **Settings → Instance → Name & version → Calls → Keep recordings** (30 days by default, 0 = until someone deletes them). Then Flowplan deletes the file; a transcript stays.
- **Storage:** the recording counts against the storage of the person who asked for it and the workspace's quota.

### Record is greyed out or does not start {since=0.16.0}

> [!ADMIN]
> - `LIVEKIT_EGRESS=on` or `LIVEKIT_EGRESS_DIR` (an absolute path) is missing.
> - Egress is not running: Compose without `--profile recording`, or the container crashed (`docker compose logs egress`). It needs `SYS_ADMIN` and 2–4 cores per recording.
> - The call runs without the media server: whoever started it has no [media server for calls](/account-limits#media-server-for-calls) (`CALLS_DEFAULT_MEDIA_SERVER=off`).
> - Encrypted space, or you do not moderate.
> - No file: LiveKit cannot reach `/api/webhooks/livekit`, or Egress does not see the folder at `/out` (Kubernetes: `LIVEKIT_EGRESS_PATH`).
>
> Check: the **Media server** tile of [Monitoring](/monitoring) shows whether recordings are on; then record **Audio only** briefly.

## Transcript and summary {since=0.14.0}

> [!ADMIN]
> Under **Settings → Instance → Name & version → Calls → Speech recognition for transcripts** you choose who transcribes the recording:
>
> - **Local (Whisper):** faster-whisper on your own server – nothing leaves it. The profile `calls` brings the service `whisper` (speaches, model `small`): set `CALLS_WHISPER_URL=http://whisper:8000`. Without that variable, Flowplan uses `WHISPER_URL` when it needs no API key.
> - **External service:** an OpenAI-compatible service (`POST /v1/audio/transcriptions`) with `CALLS_TRANSCRIBE_URL` (`https://` only), `CALLS_TRANSCRIBE_API_KEY` and `CALLS_TRANSCRIBE_MODEL`. Only the sound goes there – with the model, the language and the format, without names, titles or a word list.
> - **Off.**

A transcript is made only where the workspace has the AI switched on. The summary is written by the instance's AI with the AI rights of the person who asked for the recording – its switches, access rules and quotas apply. Without an AI, the transcript stays without a summary.

## Kubernetes (Helm) {since=0.14.0}

> [!ADMIN]
> LiveKit runs with its own charts ([livekit-helm](https://github.com/livekit/livekit-helm): `livekit-server`, and `egress` for recordings). Flowplan's chart connects to it: `calls.livekit.url` (the address for browsers), `calls.livekit.apiUrl` (the API inside the cluster), `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in `existingSecret`. For recordings, `calls.egress.enabled` with a ReadWriteMany volume (`calls.egress.existingClaim`) the egress pods write into; `calls.whisper.enabled` starts local speech recognition, `calls.transcribe.url` names an external service ([Kubernetes](/kubernetes)).

## Planning the size {since=0.14.0}

A media server needs CPU of its own and above all bandwidth. Rough values for one call at a time with video (audio-only calls need a fraction):

| Meeting | CPU | RAM | Bandwidth |
| --- | --- | --- | --- |
| 10 people | 2 cores | 2 GB | ~20 Mbit/s |
| 25 people | 2–4 cores | 4 GB | 50–75 Mbit/s |
| 50 people | 4 cores | 8 GB | 100–150 Mbit/s |
| 100 people | 8 cores | 16 GB | 250–300 Mbit/s |
| 150+ people | 16 cores | 16+ GB | 400+ Mbit/s |

| Webinar (few presenters) | CPU | Bandwidth |
| --- | --- | --- |
| 100 viewers | 2–4 cores | 150–250 Mbit/s |
| 500 viewers | 8 cores | 0.8–1.2 Gbit/s |
| 1,000 viewers | 16 cores | 1.5–2.5 Gbit/s |
| 3,000+ viewers | several LiveKit nodes | |

- **Recording:** every running recording needs 2–4 cores for Egress.
- **Speech recognition:** Whisper with the model `small` transcribes an hour of sound in about 15–30 minutes on 4 cores.
- More on the size of the instance itself: [Sizing](/sizing).

## Monitoring {since=0.14.0}

The [monitoring](/monitoring) shows a **Media server** tile: reachable (LiveKit's API answers), how many rooms are running, the version (as browsers learn it when they connect) and whether recordings are on. The admin API's answer carries it as the field `health.mediaServer`.

## Variables {since=0.14.0}

| Variable | Default | Meaning |
| --- | --- | --- |
| `LIVEKIT_URL` | *empty* | The address browsers reach (`wss://…`; `ws://` only for `localhost`). With key and secret it switches the media server on. |
| `LIVEKIT_API_KEY` | *empty* | A key of LiveKit's `keys`. |
| `LIVEKIT_API_SECRET` | *empty* | Its secret (at least 32 characters). Environment only, never stored. |
| `LIVEKIT_API_URL` | from `LIVEKIT_URL` | How Flowplan reaches LiveKit's API, e.g. `http://livekit:7880`. |
| `LIVEKIT_NODE_IP` | *empty* | Compose profile `calls` only: LiveKit's public address behind NAT. |
| `CALLS_MAX_PARTICIPANTS` | `100` | People per call with the media server (2 to 5000). Without one it stays at 12. |
| `LIVEKIT_EGRESS` | *off* | `on`: recordings with LiveKit Egress. |
| `LIVEKIT_EGRESS_DIR` | *empty* | The shared folder as Flowplan sees it (Compose: `/app/call-recordings`). |
| `LIVEKIT_EGRESS_PATH` | `/out` | The same folder as Egress sees it. |
| `CALLS_WHISPER_URL` | *empty* | Local speech recognition (OpenAI-compatible), e.g. `http://whisper:8000`. |
| `CALLS_WHISPER_MODEL` | `Systran/faster-whisper-small` | Its model. |
| `CALLS_TRANSCRIBE_URL` | *empty* | An external OpenAI-compatible service (`https://`). |
| `CALLS_TRANSCRIBE_API_KEY` | *empty* | Its key – a secret, environment only. |
| `CALLS_TRANSCRIBE_MODEL` | `whisper-1` | Its model. |
| `CALLS_TRANSCRIBE_UPLOAD_MAX_MB` | `25` | The largest file the service takes; longer recordings go in parts. |

## For admins: STUN and TURN {since=0.14.0}

> [!ADMIN]
> To find each other, two browsers ask a STUN server for their public address. Without further settings that is `stun:stun.l.google.com:19302`. That is enough behind most routers. Behind strict firewalls (some company and hotel networks) a direct connection does not come about; then a **TURN server** relays the encrypted data. Without TURN the call shows "No connection to …" with the hint that the administrators can set up a TURN server. Flowplan counts such failures per day (only the number); without TURN, the [monitoring](/monitoring) then recommends setting one up. Flowplan itself never relays sound or picture.
>
> Google's STUN server sees the participants' IP addresses: then the calls settings show a hint, and the [monitoring](/monitoring) recommends your own TURN/STUN (Compose profile `calls`) or `STUN_URLS=none`. {since=0.14.0}

With Docker Compose, Flowplan brings coturn in the profile `calls`:

::: steps

1. Create a secret and write it, with the server's address, into `.env`:

   ```bash
   TURN_SECRET=$(openssl rand -hex 32)
   TURN_URLS=turn:turn.example.org:3478?transport=udp,turn:turn.example.org:3478?transport=tcp
   TURN_RELAY_IP=203.0.113.7,2001:db8::7
   ```

2. Open 3478 (UDP and TCP) and the relay ports 49160–49200/UDP in the firewall.
3. Start it:

   ```bash
   docker compose --profile calls up -d
   ```

:::

Flowplan never hands out the secret: everyone gets credentials when joining that expire after 12 hours (`TURN_TTL`), in coturn's REST format. The username contains no account, so coturn's log does not learn who is calling. coturn runs in the host's network and never relays to private addresses (`denied-peer-ip` for 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 127.0.0.0/8, 100.64.0.0/10, 169.254.0.0/16 and the private IPv6 networks) – so nothing in the server's network can be reached through it. Your own TURN server instead of the profile works the same way – with `use-auth-secret` and the same `static-auth-secret`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `TURN_URLS` | *empty* | Addresses of the TURN server, comma-separated, e.g. `turn:turn.example.org:3478?transport=udp,turn:turn.example.org:3478?transport=tcp` (also `turns:`). Only together with `TURN_SECRET`; without it, calls stay with STUN. |
| `TURN_SECRET` | *empty* | coturn's `static-auth-secret`, e.g. from `openssl rand -hex 32`. |
| `TURN_TTL` | `43200` | How long the credentials hold, in seconds (600 to 172800). |
| `STUN_URLS` | *empty* | STUN servers, comma-separated. Empty: the TURN server's address when one is set, else `stun:stun.l.google.com:19302`. `none` switches STUN off – then only browsers in the same network connect. |
| `TURN_EXTERNAL_IP` | *empty* | Only for the Compose profile `calls`: the public address browsers reach coturn on when the host is behind NAT (coturn's `external-ip`). |
| `TURN_RELAY_IP` | *empty* | Only for the Compose profile `calls`: the host's public addresses coturn listens and relays on, comma-separated, IPv4 and/or IPv6 (`relay-ip`, `listening-ip`). Unset, coturn also relays on Docker's bridges, and such calls fail. Behind NAT: the private one, plus `TURN_EXTERNAL_IP=<public>/<private>`. {since=0.14.0} |
| `TURN_REALM` | `flowplan` | Only for the Compose profile `calls`: coturn's `realm`. |

## In the call {since=0.14.0}

When the instance has a [media server](/media-server) (LiveKit), every browser sends its picture only once, to the media server, which passes it on. The call itself stays the same – the same buttons, the same rights – but:

- **Size:** up to 100 people (the administrators can change that), video at any size. Many people are spread over pages of tiles (**‹** and **›**); whoever is speaking shows large above them.
- **Tools:** the **Tools** tab holds recording, breakout rooms and webinar, the **People** tab moderating. {since=0.14.1} What needs a media server is greyed out without one, with a hint for the administrators.

### Moderating

Whoever started a call moderates it – on a page, everyone with edit rights does as well. In the **People** tab:

- **Mute everyone:** switches every microphone off. Everyone can switch theirs on again.
- **Lower all hands.**
- **Remove** (next to a name): the person is out at once and cannot join this call again while it runs.

### Recording

Under **Tools → Record**, whoever moderates the call (started it, organises the meeting or may edit the page) {since=0.14.0} chooses **Video and audio (MP4)** or **Audio only** and optionally **With transcript and summary**, then **Ask everyone to agree**.

- **Everyone must agree:** everyone in the call sees the request with **Agree** and **Decline**. Recording starts only when all have agreed. If someone declines, or not everyone answers within two minutes, nothing is recorded – nobody learns who declined.
- **Whoever comes later** sees before joining that the call is being recorded, and joins only with **Agree and join**.
- **Guests** of a [guest link](/scheduled-meetings#guest-links-and-the-waiting-room) are asked on their guest page like members and join a recorded call only by agreeing; declining stays anonymous. {since=0.14.0}
- **Visible:** while recording, **Recording** shows in the call and in the small bar. Anyone in the call can **Stop recording**.
- **Where it goes:** the recording becomes a file of the call's page – with its rights, in the instance's storage. In a channel's or direct message's call it is posted as a message in the conversation. After the instance's retention time (30 days by default) it is deleted.
- **Transcript and summary:** with a transcript, a page **Call – … – date** appears below the page, with the AI's summary, a link to the recording and the transcript with time stamps (in a conversation, as a Markdown file). This needs speech recognition on the instance and the AI switched on in the workspace; the summary runs through the instance's AI with your AI rights.
- **Not recorded** in end-to-end encrypted spaces – the server would store what it must not read.

### Breakout rooms

Under **Tools → Breakout rooms**, a moderator splits everyone into several rooms: the number of rooms, optionally a time in minutes and a task, then **Split evenly**. Moderators stay in the main room and move anyone, themselves too, with the choice below their name in the **People** tab.

- In each room, only the people of that room hear and see each other; chat, reactions and pointers stay in the room too. At the top it says which room you are in, with the time left.
- **Message to all rooms** shows in every room.
- **Bring everyone back** – or the end of the time – brings everyone into the main room.

**A whiteboard area per room:** when the call runs on a whiteboard, **Each room gets a frame on this whiteboard** is ticked: Flowplan adds a frame per room in a free area, named after the room, and everyone's whiteboard jumps to their room's frame; pointers from other rooms do not show there. On a page without a whiteboard, or in a channel of a space, **Create a whiteboard for the rooms** creates a new whiteboard with the same rights – below the page or in the channel's space (**To your room's frame** in the call). Frames are created by moderators who may edit the whiteboard; anyone who may edit it draws, the others watch. After **Bring everyone back** the whiteboard shows what it showed before; the frames stay. {since=0.14.0}

Without a media server, each breakout room is a small call from browser to browser.

### Webinar

For large audiences (about 100 people and more), a moderator switches under **Tools → Webinar**: only the people on stage send video and audio – whoever started the call and whoever the moderators bring up. Everyone else watches and listens; below the stage a count shows the audience.

- **Questions:** everyone asks in the **Questions** tab and upvotes others with **↑**. Open questions with the most votes come first. Moderators mark them as answered or delete them; everyone deletes their own. The list goes with the call.
- **Chat in the call:** stays for everyone who may comment.
- **On stage:** moderators bring a raised hand up with **Bring on stage**; **Back to listening** takes it back.
- **Registration through a meeting's guest link**, **recording** and **transcript** work as above.
