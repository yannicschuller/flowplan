---
keywords: connection lost, reconnecting, server restart, microphone unplugged, call, effects, blur background, background blur, virtual background, background image, own picture, person detection, MediaPipe, studio effects, noise suppression, RNNoise, background noise, share sound, tab audio, share screen, pointer, mark, number of people, size, 720p, audio only, privacy, security, encryption, DTLS-SRTP, IP address, STUN, TURN, coturn, Google STUN, STUN_URLS, media server
---

# In a call: effects and privacy

What happens on your device in a [call](/calls) and where sound and picture go: the background and noise suppression, a screen with sound, pointers, how big a call can get, and privacy and security.

## Blurring the background {since=0.14.0}

Under **More → Devices and settings → Video and background** {since=0.17.0} you choose **Off**, **Blur slightly** or **Blur strongly**, one of the pictures that come with Flowplan (Dawn, Forest, Sea, Studio, Night) or **your own picture**. {since=0.14.0} **More → Blur background** switches the effect you chose last on and off (while it is on, **More** carries a dot); {since=0.14.1} the device remembers the choice.

- If the camera offers a blur of its own (such as the studio effects on Windows or macOS), Flowplan uses it for blurring.
- Otherwise a person detection (MediaPipe) in the browser finds where you are and blurs or replaces only the background – along the outline of your silhouette too. It is loaded only when you switch an effect on (once, about 4 MB, from your Flowplan instance, never from someone else's server) and runs on your device; no picture leaves the browser for it. On phones it works on a smaller picture to spare the battery. {since=0.14.0}
- If it cannot be loaded, Flowplan blurs more simply: the middle of the picture – where you sit in front of the camera – stays sharp, and a picture instead of the background is not possible then. The call tells you. {since=0.14.0}
- On iPhone and iPad too, in Safari as in the app, Flowplan blurs. Where a browser cannot process a camera picture at all, the call tells you that the others see your background as it is. {since=0.14.0}

Your **own picture** stays on this device (in the browser's storage) and is never uploaded – the others only see it as part of your camera picture. The bin next to it removes it again. {since=0.14.0}

## Noise suppression (enhanced) {since=0.14.0}

Browsers already suppress noise at the microphone. **Noise suppression (enhanced)** under **Devices and settings → Audio** adds RNNoise, a small neural network that filters out typing, fans and street noise more strongly. It runs on your device, is loaded only when you switch it on (about 150 KB, from your instance) and works on what the others hear – browser to browser as with a media server. It is off by default: in a quiet room the browser's own is enough, and music sounds thinner with it. If it does not start, the browser's own stays on and the call tells you.

## Sharing a screen with sound {since=0.14.0}

With **Share sound** on under **Devices and settings → Audio** (the default), Flowplan asks for the sound too when you share. Chrome and Edge share a tab's sound – "Share tab audio" in the picker – and on Windows and ChromeOS the whole screen's; Firefox and Safari share only the picture. The browser leaves the call's own sound out where it can. Below the shared screen it then says "… is sharing their screen with sound".

Up to **three people** share at once (in breakout rooms, per room); each shared screen shows large, with pointers of its own. When three are sharing, **Share screen** is greyed out.

## Pointing at a shared screen {since=0.14.0}

A shared screen shows large, the people small beside it; several sit side by side or one below the other ([The view in a call](/calls#the-view-in-a-call)). {since=0.14.0}

Whoever shares decides whether the others point at it: below their own picture is the switch **Others may point**, off at first. When it is on, whoever may speak points at it with the mouse – everyone sees the pointer with a name – and draws with the mouse button held; the strokes fade after a few seconds. The person sharing sees pointers and strokes in their own preview, not on the real screen. With the switch off, the server refuses the pointers too. Controlling someone else's computer is not possible, on purpose. {since=0.14.0}

## When the connection drops {since=0.18.0}

- **The server is away for a moment** (an update, a network problem): the call goes on. You hear and see each other as before, because sound and picture do not run through the Flowplan server; only the chat, reactions and new people wait. When it takes longer than a few seconds, the call says **Reconnecting …**. Once the server is back, the call catches up by itself.
- **It stays away:** after a minute and a half the call ends on this device, with microphone and camera off.
- **The media server is away:** until it answers, you do not hear each other. The call says **Reconnecting …** meanwhile and connects again by itself; microphone and camera stay as they are.
- **Microphone unplugged:** the default microphone takes over; without one you are muted. An unplugged **camera** goes off, and no other one switches itself on. The call tells you about both.

## How big a call can get {since=0.14.0}

Without a media server, every browser sends its picture to every other one. So that everyone stays connected, the call adapts to its size:

| People | Picture |
| --- | --- |
| 1 to 3 | Video in full quality (up to 720p) |
| 4 to 6 | Smaller video (up to 360p, 15 frames per second) |
| 7 to 12 | Audio only – cameras and the shared screen go off |

A call holds at most 12 people. A [media server](/media-server) carries larger calls with video; from 7 people on, admins see a hint about it.

## Privacy and security {since=0.14.0}

- **Direct and encrypted:** sound, picture and screen go directly between the browsers, encrypted (DTLS-SRTP). The server sees none of it – not the chat of a page's call either, which it only passes on.
- **Hardly any data:** stored only while the call runs: who is in it, whether microphone, camera and screen are on, and raised hands. With the call it is deleted. Flowplan does not store IP addresses.
- **Rights at every step:** when you join, with every message between the browsers and every 15 seconds, the server checks that you may still read the page (or the conversation). Whoever loses the right is out of the call within 15 seconds. Whoever closes the tab is out at once; when the connection breaks off, after about a minute.
- **What the browsers learn about each other:** for the direct connection the browsers exchange their network addresses – as in any browser-to-browser call. When the connection goes through a TURN server, the others only see its address.
- **Effects on your device:** the person detection, the background pictures and the enhanced noise suppression run in the browser and come from your Flowplan instance. Your own background picture stays on the device; Flowplan gets nothing of it. {since=0.14.0}
- **Google's STUN server:** without the instance's own STUN or TURN server, the browsers find each other through Google's STUN server, which sees your IP address – the call says so under **Devices and settings → General**. Admins replace it with a server of their own or switch STUN off with `STUN_URLS=none` ([STUN and TURN](/media-server#for-admins-stun-and-turn)). {since=0.14.0}
- **Flowplan only:** only Flowplan itself may ask for camera, microphone and screen sharing, never an embedded video or a block extension.
- **With a media server:** sound and picture go encrypted to the instance's media server, which passes them on; it stores nothing itself. Flowplan grants access with a key that is valid for five minutes to connect and allows only what your right in the call allows – a listener cannot send anything. Only a recording everyone agreed to is stored, and a webinar's questions while it runs. {since=0.14.0}

**Statistics for the admins:** the instance counts calls, minutes and people per day without names ([Monitoring](/monitoring#chat-calls)); your browser reports once per call only whether its connection runs over a TURN relay – yes or no, never an address. {since=0.14.0}
