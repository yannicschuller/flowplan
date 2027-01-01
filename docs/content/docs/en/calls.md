---
keywords: call, calls, video call, phone, huddle, channel, direct message, ring, accept, decline, do not disturb, meeting, share screen, screen sharing, microphone, camera, mute, raise hand, reactions, WebRTC, peer to peer, media server, LiveKit, recording, record, consent, transcript, summary, breakout rooms, webinar, stage, questions, Q&A, moderate, mute everyone, videocall, video conference, videoconferencing, conference call, Zoom, Teams, Google Meet, Jitsi, Slack huddle, guest link, guests without an account, voice room, voice channel, video clip, clip, video message, Loom
---

# Calls

Talk with audio, video and a shared screen right on a page or a whiteboard, in a channel or a direct message – from browser to browser, or with a [media server](/media-server) in large groups too, with recording, breakout rooms and webinars.

## Switching calls on {since=0.14.0}

Calls are a building block of their own and start switched off in every workspace. The owners switch them on under **Settings → Workspace → Features → Calls** ([Workspace features](/workspace-appearance#workspace-features)). Admins can switch them off for the whole instance ([Features of this instance](/instance-features)); the server then refuses every join as well. Whoever hides calls just for themselves sees no button for them.

## Starting a call {since=0.14.0}

- **Start:** the header of a page or whiteboard has the phone icon **Start a call**. Whoever may comment on the page can start one: editors and owners, and members with read access while comments are on.
- **Join:** whoever opens the page while a call is running sees **Call running · 3** – one click and you are in. Point at it to see the names.
- **Work beside it:** the call docks to the right of the page, and the page stays fully usable. On whiteboards the facilitation tools work as always – **Follow me**, voting, the timer and private mode ([Working together on whiteboards](/whiteboard-collaboration)).
- **As a small bar:** × or ++Esc++ turn the call into a small bar at the bottom right; the call goes on, also while you open other pages or the column is needed for a record or a PDF. **Open** brings it back, **To the page** goes to the call's page.
- **Check first, then join:** before you join, the column shows a short device check ([below](#before-you-join-the-device-check)). **Join right away** skips it. {since=0.14.0}
- **Muted at first:** unless you choose otherwise, you join with microphone and camera off and switch them on when you want to speak. The browser asks for permission the first time.
- **One place per person:** join in a second tab and the first one leaves the call.
- **In the chat:** channels and direct messages have their own call ([below](#calls-in-the-chat)).

## Before you join: the device check {since=0.14.0}

When you click **Join** or **Start a call** on a page, in the chat or in a meeting, the call opens with a short check first:

- **Camera:** switch **Without camera** to **With camera** to see your picture – the way you will appear in the call.
- **Microphone:** the level below the choice moves as soon as you speak. If it stays still, pick another microphone.
- **Speaker:** **Test sound** plays three short notes on the chosen speaker (the choice is there where the browser offers it).
- **How you join:** **Muted** or **With microphone**, **Without camera** or **With camera**. Change nothing and you join muted without camera, as before.

**Join** takes your choice along, and the browser remembers it for the next call on this device. **Join right away** joins at once – muted, without camera. Closing the column joins nothing. A call that rings you is accepted without the check. [Guests](/scheduled-meetings#guest-links-and-the-waiting-room) see the check on their start page too; for them the browser remembers nothing.

## Calls in the chat {since=0.14.0}

With [Chat](/chat) on as well, the phone **Start a call** is also in the header of a channel and a direct message. Whoever may read the conversation takes part; whoever may write there starts and speaks.

- **Direct message:** the call starts at once and rings for everyone else in the conversation.
- **Channel:** Flowplan first asks for an announcement (optional). Nothing rings in the channel – everyone just sees that a call is running. The people you mention with **@** in the announcement are rung; **@channel** rings nobody.
- **Announcement:** the start shows as a message “started a call” in the conversation, and **Call running · 2** with **Join** sits above the messages while it runs.
- **It rings:** “… is calling you” appears at the bottom with **Decline** and **Accept**, for half a minute, with your notification sound (a bell when it is off). **Accept** opens the conversation and joins. In the app the call arrives as a push.
- **Do not disturb:** with [do not disturb or quiet hours](/chat#presence-and-status) on, it rings without a sound and without a push.
- **Voice rooms:** a channel can be a [voice room](/chat#voice-rooms) – its call is always open. The phone next to it in the sidebar joins with one click, without ringing and without an announcement; who is in it shows under the channel. {since=0.14.0}

## In the call {since=0.14.0}

The controls sit in one row at the bottom of the call; point at a button to see its name. {since=0.14.1}

| Button | What it does |
| --- | --- |
| **Unmute** / **Mute** | Switches your microphone on or off. The others see on your tile when you are muted. The arrow beside it opens **Devices and settings** at **Audio**. {since=0.17.0} |
| **Camera on** / **Camera off** | Shows your camera. You see yourself mirrored, the others do not. The arrow beside it opens **Video and background**. {since=0.17.0} |
| **Share screen** | Shares a screen, a window or a tab – with its sound where the browser can. Up to three people share at once ([Sharing a screen with sound](/call-effects-and-privacy#sharing-a-screen-with-sound)). |
| **React** (smiley) | A menu with 👍 👏 ❤️ 😂 🎉 🤔 🙌 😮 – rises over the call for a few seconds – and **Raise hand** / **Lower hand**: the hand shows on your tile until you lower it or someone lets you speak. {since=0.14.1} On phones **React** and **More** open from the bottom. {since=0.18.0} |
| **More** (⋯) | **Blur background** (or **Virtual background**) on and off ([Blurring the background](/call-effects-and-privacy#blurring-the-background)), **Audio only**, **Devices and settings** and **Tools**. {since=0.14.1} |
| **Leave** (red, on the right) | Leaves the call. When the last person leaves, the call is over. |

**Devices and settings** opens a dialog over the page; people, chat and tools stay where they are. It has three sections: {since=0.17.0}

- **Audio:** microphone and – where the browser can – speaker, the enhanced noise suppression and **Share sound**.
- **Video and background:** the camera with a preview, and the background.
- **General:** **Audio only**, **Picture-in-picture** and where sound and picture go.

Every change applies at once, and the browser remembers the choice. Phones and a narrow column do not have the arrows; open the dialog from **More** there. {since=0.17.0}

### People, chat and tools {since=0.14.1}

Below the tiles are three tabs:

- **People:** everyone in the call with icons for muted, listening, a raised hand and the connection; raised hands first. Moderators find the waiting room, **Mute everyone**, **Lower all hands** and the actions per person here.
- **Chat:** the call's messages ([below](#chat-in-the-call)).
- **Tools:** captions, polls, **Share a page**, the guest link, recording, breakout rooms and webinar ([In a call: captions, polls and sharing](/call-features)).
- A webinar adds **Questions** ([Webinar](/media-server#webinar)).

Numbers on the tabs count unread messages, people waiting and raised hands. In **Show large** the tabs are a column beside the call that you can hide.

More on the background and noise suppression, a screen with sound, pointers on a shared screen, how big a call can get and privacy: [In a call: effects and privacy](/call-effects-and-privacy). {since=0.14.0}

Live captions, polls, sharing a page with everyone, co-moderation and asking someone to switch on their microphone or camera, the attendance after a meeting and the call log: [In a call: captions, polls and sharing](/call-features). {since=0.14.0}

### Listening and getting the floor

Whoever may read the page but not comment – guests of the workspace, or everyone with read access while comments are off – joins **listening**: hearing, watching, reacting and raising their hand, but not speaking, showing their camera or writing. Whoever may comment sees raised hands in the **People** tab (with their number on the tab) {since=0.14.1} and clicks **Let speak**; **Back to listening** takes it back. The server checks this with every message – not even a modified browser can send anything while listening.

### Chat in the call

On pages and whiteboards, messages in the call go to everyone in the call right now. They are stored nowhere: whoever joins later does not see earlier messages, and with the call they are gone. Listeners read along and write once they may speak.

In the call of a channel or direct message the chat writes into the conversation: the messages stay there like any other, for everyone who may read the conversation. In encrypted spaces the call's chat stays ephemeral.

## The view in a call {since=0.14.0}

- **Speaker or gallery:** the **speaker view** shows large whoever is speaking, everyone else below it as wide as the column allows. Only whoever is speaking gets a green ring. {since=0.14.1} The **gallery view** shows everyone the same size in a grid. Switch at the top of the call; the browser remembers the choice.
- **Pin:** hover over a tile and **Pin for yourself** keeps it large – only for you. A second click unpins it.
- **Spotlight for everyone:** whoever moderates the call puts a tile or a shared screen large for everyone with the star, guests included. Below it reads **Spotlit for everyone** until the moderator ends it. What you pin yourself still comes first.
- **Shared screen:** when someone shares their screen, it fills the call with the people small beside it. A double-click or **Full screen** on the tile shows it full screen. **Zoom in** and **Zoom out** on the large tile enlarge it; the arrow keys move it, as does the mouse unless it draws. {since=0.18.0} On a phone, zoom in with two fingers and move with one; turned sideways, the call uses the whole screen.
- **Show large:** the arrows at the top of the call lay it over the whole workspace – the sidebar and the page step back. There **Full screen** (<kbd>F</kbd>) goes into the browser's full screen; ++Esc++ goes back step by step to beside the page. The same works on a meeting's guest page.
- **Picture-in-picture:** when you switch tabs, Chrome or Edge show the call in a small window with microphone, camera and leave; other browsers show the video of whoever is speaking. Under **More → Devices and settings → General** you switch off **Picture-in-picture when you switch tabs**; the icon at the top of the call opens it any time.
- **Connection:** each tile shows with bars how good the connection to that person is – from packet loss, round trip and bitrate. When your own connection stays weak, Flowplan sends your video smaller and then suggests **Audio only**: no video is sent or received, the sound stays. **Video back on** switches back; **Audio only** is also under **More**. {since=0.14.1}

| Shortcut | What it does |
| --- | --- |
| ++⌘ D++ | Microphone on or off |
| ++⌘ E++ | Camera on or off – not while writing, where it stays code |
| Hold <kbd>Space</kbd> | Talk while muted; letting go mutes again |
| <kbd>F</kbd> | Full screen in **Show large** |
| <kbd>Esc</kbd> | Decline a ringing call – with the focus in its card {since=0.18.0} |

On Windows and Linux <kbd>Ctrl</kbd> stands for <kbd>⌘</kbd>. Space does nothing in text fields, on a focused button and on the whiteboard, which pans with it.

## Video clips {since=0.14.0}

Not everything needs a call: a **clip** is a short video you record and others watch when they have time – in the chat's composer with **Record a clip** ([Video clips in the chat](/chat#video-clips)) or on a page with **/Clip**. Choose **Camera**, **Screen** or **Both** (your screen with your camera in the corner), record up to five minutes, watch the preview and **Record again** or use it.

- A clip is stored as a file of its page or conversation, with their rights, and counts towards your storage and the workspace's like any upload.
- The player plays it at 1×, 1.25×, 1.5× or 2×.
- **Transcript:** only with a local speech recognition – **Local (Whisper)** under the calls' transcription in the administration (`CALLS_WHISPER_URL`, or a `WHISPER_URL` without a key) and the AI switched on for the workspace. The transcript then follows in the background below the player, and the search finds the clip by its words. With **External service** or **Off** a clip gets no transcript and is sent nowhere; in [encrypted spaces](/encrypted-spaces) never.
- Chrome, Edge and Firefox record WebM, Safari MP4.

## Bringing in guests without an account {since=0.14.0}

With the **Guest links** block on, whoever moderates the call creates a link to copy or share in the **Tools** tab under **Guest link for this call** {since=0.14.1} – on pages, whiteboards, in channels and direct messages. The rules of a [meeting's guest links](/scheduled-meetings#guest-links-and-the-waiting-room) apply: guests enter a name; in the **People** tab a coloured banner **1 waiting in the waiting room** appears with **Admit** and **Refuse** per person and **Admit everyone**, the tab shows how many are waiting, {since=0.14.1} plus a short notice with a soft sound – also while the call runs as the small bar (which shows **1 waiting**). The sound follows your notification sound and stays silent with do not disturb. {since=0.14.0} Guests speak and show their camera and screen and see nothing else of the workspace – except a page you pick under **Show to guests** through its [share link](/sharing). They agree to a recording like meeting guests. The link ends with the call; **Withdraw link** sends every guest out before that.

## On more than one device {since=0.14.0}

If you are already in a call and join it with the same account on another device or in another tab, Flowplan asks there: **You are already in this call on another device.**

- **Add this device:** both devices stay in the call. The added device comes in muted, without camera and without sound – so there is no echo when both are in the same room. It is handy for sharing a screen or for the whiteboard; switch its microphone and sound on there when you need them (**Sound on on this device**). The list shows you once, with the devices icon and the number of your devices on your tile and name; {since=0.14.1} microphone, screen and a raised hand are per device.
- **Transfer here:** the call moves to the new device. The old one shows **Transferred to another device.** and offers **Bring it back here**.

Good to know:

- You can be in the same call with at most **3 devices**. Every device counts towards the call's maximum (12 without a media server); for the picture quality an added device counts only while it sends its microphone, camera or screen.
- Your rights are the same on all devices. A moderator who removes you takes you out of the call on all of them.
- If you hang up on the main device – or its connection drops – your most recently active added device takes over: you stay in the call, and the others see you neither leave nor join. Its microphone and sound stay as they were; the device asks **You're now in the call on this device – turn the sound on?**. Only when your last device hangs up do you leave the call. {since=0.14.0}
- When a call rings on several devices and you answer on one, it stops ringing on the others.

## Calls in the apps

- **iPhone, iPad and Android:** the [app](/mobile-apps#calls-in-the-app) runs calls itself – in the background with the screen locked, like a phone call, with picture in picture and Bluetooth; incoming calls ring also with the app closed and stop on all devices as soon as you answer or decline on one; screen sharing on iPhone and iPad too.
- **Desktop app:** calls run in the window as in a browser. For **Share screen** the app asks which screen or window to show; incoming calls appear as a notification with **Accept** and **Decline** while the window is not in front ([Desktop app](/desktop-app#calls-in-the-desktop-app)).
- **Muting in the desktop app:** under **Settings → General → Calls** you set a shortcut for the microphone that works during a call even while another app is in front.

## With a media server {since=0.14.0}

With a [media server](/media-server#in-the-call) calls grow larger and get moderation, recording, breakout rooms and a webinar mode; the details are there.

**More → Send to a display** brings in a free meeting room, or lets you watch on your own TV: [Sending a call to a display](/displays#sending-a-call-to-a-display). {since=0.16.0}
