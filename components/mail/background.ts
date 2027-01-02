// What the mail client does while unlocked, wherever the person is in
// Flowplan (docs/specs/mail.md, part 3): it locks itself after a while
// without activity (keys and contents leave memory), and new mail shows as
// a browser notification – sender and subject worked out here, never sent
// anywhere – when the person allowed notifications, switched them on in
// the mail settings and is not in "Nicht stören". In the desktop app, new
// mail of the accounts switched on there is also announced by the app while
// Flowplan is closed or mail locked (./desktop-watch.ts).
import { loadDevicePrefs, type DevicePrefs } from "@/lib/mail-app/prefs";
import { accountLabel } from "@/lib/mail-app/accounts";
import { mailHash, INBOX } from "@/lib/mail-app/route";
import { senderName } from "@/lib/mail-app/inbox";
import { tr } from "@/lib/locale-tag";
import type { MailRuntime } from "./runtime";
import { installDesktopWatch } from "./desktop-watch";
import { installAppWatchSync } from "./app-watch-sync";
import { installServerFetchSync } from "./server-fetch";
import { sayWhileSending } from "./sending";

const installed = new WeakSet<MailRuntime>();
let prefs: DevicePrefs | null = null;

export function devicePrefs(userId: string): DevicePrefs {
  if (!prefs) {
    let storage: Storage | null = null;
    try {
      storage = window.localStorage;
    } catch {}
    prefs = loadDevicePrefs(storage, userId);
  }
  return prefs;
}
export function setDevicePrefs(next: DevicePrefs) {
  prefs = next;
}

// "Nicht stören" of the chat status (GET /api/chat/status), asked at most
// once a minute; unknown counts as not silenced.
let silence: { at: number; silenced: boolean } | null = null;
async function silenced(): Promise<boolean> {
  if (silence && Date.now() - silence.at < 60_000) return silence.silenced;
  let value = false;
  try {
    const response = await fetch("/api/chat/status", { cache: "no-store", credentials: "same-origin" });
    if (response.ok) value = !!((await response.json()) as { silenced?: boolean }).silenced;
  } catch {}
  silence = { at: Date.now(), silenced: value };
  return value;
}

export function installMailBackground(runtime: MailRuntime) {
  if (installed.has(runtime) || typeof window === "undefined") return;
  installed.add(runtime);
  // The desktop app's watch while Flowplan is closed (only in the app).
  installDesktopWatch(runtime);
  // The app's own background check (iPhone, iPad, Android) follows the vault.
  installAppWatchSync(runtime);
  // … and so do the accounts the server checks (#1981).
  installServerFetchSync(runtime);

  // ---- Auto-lock ----
  let last = Date.now();
  const touch = () => {
    last = Date.now();
  };
  for (const type of ["pointerdown", "keydown", "wheel", "touchstart"]) window.addEventListener(type, touch, { passive: true, capture: true });
  setInterval(() => {
    const minutes = devicePrefs(runtime.userId).autoLockMinutes;
    // A serial mail run (runtime.hold()) keeps it open, and counts as activity;
    // so does a mail going out, whose copy and draft still need the account.
    const busy = runtime.held || runtime.sendQueue.running().length > 0;
    if (busy) touch();
    if (!minutes || !runtime.unlocked || busy) return;
    if (Date.now() - last > minutes * 60_000) runtime.lock();
  }, 20_000);
  // Mails still in their undo time go out before the page closes; the
  // browser asks whether to leave while one waits or is on its way.
  window.addEventListener("beforeunload", (event) => {
    runtime.sendQueue.flush();
    if (runtime.sendQueue.running().length) event.preventDefault();
  });
  sayWhileSending(runtime.sendQueue);

  // ---- Notifications ----
  runtime.onNewMail = (account, envelopes) => {
    if (!runtime.getSnapshot().settings.notify || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    // Looking at this inbox already: no notification.
    if (document.visibilityState === "visible" && location.hash.startsWith("#mail")) return;
    void silenced().then((quiet) => {
      if (quiet) return;
      const shown = envelopes.slice(0, 3);
      for (const envelope of shown) {
        const notification = new Notification(senderName(envelope) || accountLabel(account), {
          body: envelope.subject || tr("(ohne Betreff)", "(no subject)"),
          tag: `mail-${account.id}-${envelope.uid}`,
          silent: false,
        });
        notification.onclick = () => {
          window.focus();
          location.hash = mailHash({ account: account.id, folder: INBOX, uid: envelope.uid });
          notification.close();
        };
      }
      if (envelopes.length > shown.length)
        new Notification(accountLabel(account), { body: tr(`${envelopes.length - shown.length} weitere neue Mails`, `${envelopes.length - shown.length} more new mails`), tag: `mail-${account.id}-more` });
    });
  };
}
