---
keywords: Apple Watch, Wear OS, watch, complication, Smart Stack, Health Connect, mindful minutes, quick actions
---

# Watches: Apple Watch and Wear OS

Tick off tasks, see your events, capture by voice, reply in the chat and start timers – right on your wrist.

## Apple Watch

The Apple Watch app belongs to the iPhone app and comes to the watch with it. It shows:

- **Today:** due and overdue tasks of "My tasks" – tick them off, move them to tomorrow or next week.
- **Events** of today and tomorrow, with a meeting's join link.
- **Capture** by dictation or Scribble, into the inbox or as a task; voice notes with text where the watch recognises it. Without a connection everything waits in a queue.
- **Timer and focus** with haptics, read and answer **chat and mentions**, decide workflow **approvals**.
- **Journal:** the question of the day, your mood and a short entry; tick off **habits**.
- **Complications and Smart Stack:** next task, count for today, running timer, next event. Siri ("New task in Flowplan"), the Ultra's Action button and Double Tap to tick off or stop the timer.

**Focus as mindful minutes** (off until you switch it on) writes finished focus sessions to Apple Health. Flowplan doesn't read any health data.

### How the watch gets its data {since=0.16.0}

With the iPhone nearby, the iPhone fetches the data for the watch and passes its actions on. Without the iPhone (Wi-Fi or cellular) the watch talks to your instance directly – with a watch token of its own that the iPhone app issues for the signed-in profile. It may only do what is listed above: no pages, no search, no settings, no exports, no administration. The rights are always your own, never more.

- The token belongs to the iPhone app's sign-in: signing out in the app signs the watch out too, as do 90 days without use.
- **Settings → Account → Watches** lists your watches; **Remove** signs one out at once.
- **Approve** on the watch needs a confirmation only the unlocked watch on your wrist has; **Reject** does not.
- **End-to-end encrypted spaces** don't show on the watch, just as they don't in "My tasks" and the widgets: their tasks, chats and records stay on the iPhone and in the browser.

### Quick actions from databases {since=0.16.0}

In the iPhone app you pin a database's properties to the watch: those of one record (counting up "Water", say) or those of the first eight records of a view, and habit databases. On the watch only these can change – checkboxes, selects, numbers and short texts – and only when you may change them on the web too. What is pinned is listed under **Settings → Account → Watches**, where you can **unpin** it.

## Wear OS (Android)

Flowplan has no Wear OS app of its own: the paired watch shows the phone's notifications with their buttons. **Done**, **Tomorrow**, **Mark as read** and, on workflow approvals, **Reject** work in the background, and the watch confirms them. **Reply** takes your voice, the keyboard, the watch's suggestions or a quick reply (*Okay*, *Thanks!*, *On it*, *Later*). **Approve** opens Flowplan on the phone, where your fingerprint confirms it.

Wear OS does not pass ongoing notifications on to the watch. With **Timer and focus on the watch too** (app settings → **Watch & health**) both reach the watch as a silent notification with **Stop** or **End**; on the phone they then show without a Live Update.

**Focus as mindful minutes** (off until you switch it on) writes finished focus sessions to Health Connect: only their start and end. Flowplan doesn't read any health data. Health Connect has to know mindfulness sessions (a current version).

## For developers {since=0.16.0}

The watch's interface (`/api/watch/…`: token, snapshot, actions, voice notes, pinned fields) is in the [API description](/api-and-webhooks); a personal API token does not reach it.
