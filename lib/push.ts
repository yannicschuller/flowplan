import { notificationUrl } from "./page-location";
import { silencedNow } from "./chat-presence";
import { RING_TTL_S } from "./chat-calls";
import * as webpush from "web-push";
import { createECDH } from "node:crypto";
import { request as httpsRequest } from "node:https";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { all, one, run, id, nowText, sql } from "./db";
import { HttpError } from "./auth";
import { pageRole } from "./permissions";
import type { Identity, Page } from "./types";
import { userLocale } from "./user-locale";
import { notificationBody } from "./notification-body";
import { userClockHours } from "./user-clock";
import { translate, type Locale } from "./i18n";
import { focusSilences } from "./mobile-focus";
import { lockedNotification } from "./journal-extras";
import { openSecret } from "./secret-box";
import { notePushResult, type PushResult } from "./metrics";
import { NOTIFICATION_CATEGORIES, notificationCategory, openApprovalOf, type NotificationCategory } from "./notification-targets";
import { pushGroup } from "./push-group";
import { encryptForDevice, plaintextJson, pushContent, relayConfig, relayTokenAad, sendBatched, sendToRelay, type RelayCategory, type RelayMessage, type RelayResult, type RelaySender } from "./push-relay";
import { forEachAsync } from "./each-async";
import { workersPaused } from "./instance-read-only";
import { runQueue } from "./queue-runs";
const runtime = globalThis as unknown as {
  flowplanPushTimer?: ReturnType<typeof setInterval>;
};
export function pushKeys() {
  if (process.env.WEB_PUSH_PUBLIC_KEY && process.env.WEB_PUSH_PRIVATE_KEY)
    return {
      publicKey: process.env.WEB_PUSH_PUBLIC_KEY,
      privateKey: process.env.WEB_PUSH_PRIVATE_KEY,
    };
  const dir = resolve(
      /* turbopackIgnore: true */ process.env.FLOWPLAN_DATA_DIR || "./data",
    ),
    path = resolve(dir, "web-push-keys.json");
  mkdirSync(dir, { recursive: true });
  try {
    return JSON.parse(readFileSync(path, "utf8")) as {
      publicKey: string;
      privateKey: string;
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    const keys = webpush.generateVAPIDKeys();
    try {
      writeFileSync(path, JSON.stringify(keys), { flag: "wx", mode: 0o600 });
      return keys;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      return JSON.parse(readFileSync(path, "utf8")) as typeof keys;
    }
  }
}
export function validatePushSubscription(input: unknown) {
  const subscription = z
    .object({
      endpoint: z.string().url().max(2048),
      keys: z.object({
        p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}={0,2}$/),
        auth: z.string().regex(/^[A-Za-z0-9_-]{22}={0,2}$/),
      }),
    })
    .parse(input);
  const url = new URL(subscription.endpoint);
  const allowed = [
    "web.push.apple.com",
    "fcm.googleapis.com",
    "updates.push.services.mozilla.com",
  ];
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    (url.port && url.port !== "443") ||
    !(
      allowed.includes(url.hostname) ||
      url.hostname.endsWith(".notify.windows.com")
    )
  )
    throw new HttpError(400, "Unbekannter Push-Dienst.");
  try {
    const curve = createECDH("prime256v1");
    curve.generateKeys();
    curve.computeSecret(Buffer.from(subscription.keys.p256dh, "base64url"));
  } catch {
    throw new HttpError(400, "Ungültiger Push-Schlüssel.");
  }
  return subscription;
}
export async function subscribePush(
  user: Identity,
  sessionToken: string,
  input: unknown,
) {
  if (
    !(await one(
      "SELECT token FROM sessions WHERE token=? AND user_id=? AND expires>?",
      sessionToken,
      user.id,
      Date.now(),
    ))
  )
    throw new HttpError(401, "Sitzung abgelaufen.");
  const sub = validatePushSubscription(input);
  const existing = await one<{ id: string; p256dh: string; auth: string }>(
    "SELECT * FROM push_subscriptions WHERE endpoint=?",
    sub.endpoint,
  );
  if (
    existing &&
    (existing.p256dh !== sub.keys.p256dh || existing.auth !== sub.keys.auth)
  )
    throw new HttpError(409, "Push-Abonnement stimmt nicht überein.");
  if (
    !existing &&
    Number(
      (await one<{ count: number }>(
        "SELECT count(*) count FROM push_subscriptions WHERE user_id=?",
        user.id,
      ))!.count,
    ) >= 20
  )
    throw new HttpError(429, "Höchstens 20 Push-Geräte pro Konto.");
  // Rebinding a browser after login discards deliveries addressed to its previous session.
  if (existing) await run("DELETE FROM push_subscriptions WHERE id=?", existing.id);
  await run(
    "INSERT INTO push_subscriptions(id,user_id,session_token,endpoint,p256dh,auth) VALUES(?,?,?,?,?,?)",
    id(),
    user.id,
    sessionToken,
    sub.endpoint,
    sub.keys.p256dh,
    sub.keys.auth,
  );
  return { ok: true };
}
export async function unsubscribePush(user: Identity, endpoint: unknown) {
  await run(
    "DELETE FROM push_subscriptions WHERE user_id=? AND endpoint=?",
    user.id,
    z.string().max(2048).parse(endpoint),
  );
  return { ok: true };
}
type Sender = (
  sub: webpush.PushSubscription,
  payload: string,
  options: webpush.RequestOptions,
) => Promise<unknown>;
// Push subscriptions of the apps (lib/mobile-devices.ts) carry the Expo push
// token behind this prefix instead of a Web Push endpoint.
export const EXPO_ENDPOINT = "expo:";
// Apps that registered only with the push relay (no Expo token): the
// endpoint names the device; the relay token itself is stored sealed in
// mobile_push_relay (lib/mobile-devices.ts).
export const RELAY_ENDPOINT = "relay:";
const isMobile = (endpoint: string) => endpoint.startsWith(EXPO_ENDPOINT) || endpoint.startsWith(RELAY_ENDPOINT);
const RELAY_CATEGORY: Record<NotificationCategory, RelayCategory> = {
  [NOTIFICATION_CATEGORIES.task]: "task",
  [NOTIFICATION_CATEGORIES.comment]: "comment",
  [NOTIFICATION_CATEGORIES.read]: "default",
  // The relay knows only its three; the buttons come from the encrypted category.
  [NOTIFICATION_CATEGORIES.workflowApproval]: "default",
};
// What the buttons of an approval need besides the notification's id: the
// approval's id (never a secret; the instance acts on the notification's own).
const approvalData = async (category: NotificationCategory, notificationId: string) =>
  category === NOTIFICATION_CATEGORIES.workflowApproval ? await openApprovalOf(notificationId) : null;
// The general text of a push notification, in the person's language. A
// study reminder is not in the inbox (lib/study-reminders.ts).
async function inboxNotice(userId: string, kind?: string | null) {
  const say = translate(await userLocale(userId));
  if (kind === "study") return say("Deine Lernkarten warten auf dich.", "Your flashcards are waiting for you.");
  return say("Du hast eine neue Benachrichtigung im Posteingang.", "You have a new notification in your inbox.");
}
// The notification's text in the person's language and clock (#1157).
async function pushText(job: { user_id: string; body: string | null; subtype?: string | null; params?: string | null }, locale: Locale) {
  return notificationBody(job, locale, await userClockHours(job.user_id, locale));
}
// One message to the apps through Expo's push service (lib/mobile-devices.ts).
export type ExpoMessage = {
  to: string;
  title: string;
  body: string;
  // notificationId: for the buttons (lib/notification-actions.ts);
  // approvalId: on a workflow approval's notification.
  data: { url: string; notificationId?: string; approvalId?: string; type?: "call" };
  // The buttons the notification shows (lib/notification-targets.ts).
  categoryId?: NotificationCategory;
  sound: "default";
  badge: number;
  channelId: string;
  ttl: number;
  priority: "high";
};
type ExpoSender = (message: ExpoMessage) => Promise<unknown>;
export class PushGoneError extends Error {
  statusCode = 410;
}
export async function sendExpoPush(message: ExpoMessage) {
  const response = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(5000),
  });
  const result = (await response.json().catch(() => ({}))) as {
    data?: { status?: string; details?: { error?: string } };
  };
  if (result.data?.details?.error === "DeviceNotRegistered") throw new PushGoneError("DeviceNotRegistered");
  if (!response.ok || result.data?.status !== "ok")
    throw Object.assign(new Error(result.data?.details?.error || "Expo push failed"), { statusCode: response.status || 502 });
}
// Sends one Web Push message like web-push's sendNotification, whose
// request reads the endpoint with the legacy url.parse() – Node.js reports
// that as "[DEP0169] DeprecationWarning" in the log (#195). The encrypted
// body and the headers still come from web-push (generateRequestDetails,
// without VAPID, which would parse the address the same way); the VAPID
// header gets the endpoint's origin from the WHATWG URL. Errors carry
// statusCode as before (WebPushError).
export function sendWebPush(sub: webpush.PushSubscription, payload: string, options: webpush.RequestOptions) {
  const { vapidDetails, timeout, ...rest } = options;
  const details = webpush.generateRequestDetails(sub, payload, { ...rest, vapidDetails: null as never });
  const endpoint = new URL(details.endpoint);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(details.headers)) headers[name] = String(value);
  if (vapidDetails) {
    const vapid = webpush.getVapidHeaders(
      endpoint.origin,
      vapidDetails.subject,
      vapidDetails.publicKey,
      vapidDetails.privateKey,
      options.contentEncoding || "aes128gcm",
    );
    headers.Authorization = vapid.Authorization;
    if (vapid["Crypto-Key"]) headers["Crypto-Key"] = headers["Crypto-Key"] ? `${headers["Crypto-Key"]};${vapid["Crypto-Key"]}` : vapid["Crypto-Key"];
  }
  return new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
    const req = httpsRequest(endpoint, { method: details.method, headers, timeout }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => {
        const status = res.statusCode || 0;
        if (status < 200 || status > 299)
          reject(new webpush.WebPushError("Received unexpected response code", status, res.headers as webpush.Headers, body, details.endpoint));
        else resolve({ statusCode: status, body });
      });
    });
    req.on("timeout", () => req.destroy(new Error("Socket timeout")));
    req.on("error", reject);
    if (details.body) req.write(details.body);
    req.end();
  });
}
function webPushOptions(keys: { publicKey: string; privateKey: string }): webpush.RequestOptions {
  return {
    vapidDetails: {
      ...keys,
      subject: process.env.WEB_PUSH_SUBJECT || process.env.APP_URL || "https://flowplan.example.com",
    },
    TTL: 86400,
    timeout: 5000,
    contentEncoding: "aes128gcm",
    urgency: "normal",
  };
}
const unreadCount = async (userId: string) =>
  Number((await one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read_at IS NULL AND push_only IS NULL", userId))?.n || 0);
const backoff = (attempts: number) => Math.min(600000, 30000 * 2 ** attempts);
// Counts a Web Push or Expo answer for the push status (lib/metrics.ts):
// ok, or the failure by HTTP status (404/410 gone, 403 forbidden, 429
// rate limited) with the status or Expo's error name as its code.
async function countPush(channel: "web" | "expo", error?: unknown) {
  try {
    if (error === undefined) return await notePushResult(channel, "ok");
    const status = Number((error as { statusCode?: number })?.statusCode || 0);
    const result: PushResult =
      error instanceof PushGoneError || status === 404 || status === 410 ? "gone" : status === 403 ? "forbidden" : status === 429 ? "rate_limited" : "error";
    const name = channel === "expo" ? expoErrorName(error) : null;
    await notePushResult(channel, result, name || (status ? `HTTP ${status}` : "unreachable"));
  } catch {}
}

// Devices reached at once; the relay takes 100 messages in one request.
const PUSH_BATCH = 50;
// One round of what is due. True when more may be due than it took.
export async function flushPushQueue(
  send: Sender = sendWebPush,
  sendExpo: ExpoSender = sendExpoPush,
  sendRelay: RelaySender = sendToRelay,
): Promise<boolean> {
  if (await workersPaused()) return false;
  const now = Date.now();
  await run(
    "DELETE FROM push_subscriptions WHERE session_token IN (SELECT token FROM sessions WHERE expires<=?) OR user_id IN (SELECT id FROM users WHERE disabled=1)",
    now,
  );
  await run(
    "DELETE FROM push_deliveries WHERE notification_id IN (SELECT id FROM notifications WHERE created_at<?)", nowText(Date.now() - 604_800_000),
  );
  // A ring first: it is worth nothing a minute later.
  const jobs = await all<{
    id: number;
    subscription_id: string;
    notification_id: string;
    attempts: number;
    user_id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    page_id: string | null;
    row_id: string | null;
    thread_id: string | null;
    read_at: string | null;
    body: string | null;
    kind: string | null;
    link: string | null;
    subtype: string | null;
    params: string | null;
    actor_id: string | null;
    excerpt: string | null;
    device_id: string | null;
    relay_token: string | null;
    public_key: string | null;
    push_enabled: number | null;
  }>(
    "SELECT d.id,d.subscription_id,d.notification_id,d.attempts,s.user_id,s.endpoint,s.p256dh,s.auth,n.page_id,n.row_id,n.thread_id,n.read_at,n.body,n.kind,n.link,n.subtype,n.params,n.actor_id,n.excerpt,md.id device_id,r.relay_token,r.public_key,md.push_enabled FROM push_deliveries d JOIN push_subscriptions s ON s.id=d.subscription_id JOIN notifications n ON n.id=d.notification_id LEFT JOIN mobile_devices md ON md.push_subscription_id=s.id LEFT JOIN mobile_push_relay r ON r.device_id=md.id WHERE d.delivered_at IS NULL AND d.attempts<5 AND d.available_at<=? ORDER BY CASE WHEN n.subtype='call_ring' THEN 0 ELSE 1 END,d.id LIMIT ?",
    now,
    PUSH_BATCH,
  );
  const relay = relayConfig();
  // Test notifications from the settings (lib/push-test.ts) go first.
  await flushPushTests(send, sendExpo, sendRelay, relay);
  // Live Activities (lib/live-activity-push.ts) – loaded only when some exist.
  const live = relay.enabled && !!(await one("SELECT 1 FROM push_live_queue WHERE available_at<=? LIMIT 1", now));
  // Widget pushes (lib/widget-push.ts) – likewise.
  const widgets = relay.enabled && (await (await import("./widget-push")).widgetPushWaiting(now));
  if (!jobs.length) {
    if (live) await (await import("./live-activity-push")).flushLiveActivities(sendRelay, now);
    if (widgets) await (await import("./widget-push")).flushWidgetPushes(sendRelay, now);
    return false;
  }
  const keys = pushKeys();
  // Notifications for the relay, sent together after the loop (≤ 100 per request).
  const viaRelay: { job: (typeof jobs)[number]; message: RelayMessage }[] = [];
  await Promise.all(
    jobs.map(async (job) => {
      if (
        !(await run(
          "UPDATE push_deliveries SET available_at=?,attempts=attempts+1 WHERE id=? AND available_at<=? AND delivered_at IS NULL",
          now + 60000,
          job.id,
          now,
        )).changes
      )
        return;
      // An app profile that is not the active one: summary and widgets
      // only, no notifications (lib/mobile-devices.ts, `push: false`).
      if (job.device_id && Number(job.push_enabled) === 0) {
        await run("DELETE FROM push_deliveries WHERE id=?", job.id);
        return;
      }
      const page = job.page_id
        ? (await one<Page>("SELECT * FROM pages WHERE id=?", job.page_id))
        : undefined;
      if (
        job.read_at ||
        (job.row_id &&
          !(await one(
            "SELECT id FROM rows WHERE id=? AND page_id=?",
            job.row_id,
            job.page_id,
          ))) ||
        (job.thread_id &&
          !(await one(
            "SELECT id FROM inline_threads WHERE id=? AND page_id=? AND row_id IS NOT DISTINCT FROM ?",
            job.thread_id,
            job.page_id,
            job.row_id,
          ))) ||
        (job.page_id &&
          (!page ||
            page.deleted_at ||
            !(await pageRole({ id: job.user_id } as Identity, page))))
      ) {
        await run("DELETE FROM push_deliveries WHERE id=?", job.id);
        return;
      }
      // A chat message (#951): only while it is there and the recipient may
      // still read its conversation; a call's ring only while the call
      // runs without them (lib/chat-calls.ts).
      if (
        !job.page_id &&
        job.link?.startsWith("#chat/") &&
        !(job.subtype === "call_ring"
          ? await (await import("./chat-calls")).ringStillOn(job.user_id, job.link)
          : await (await import("./chat")).chatLinkReadable(job.user_id, job.link))
      ) {
        await run("DELETE FROM push_deliveries WHERE id=?", job.id);
        return;
      }
      // Do not disturb or quiet hours (#951, lib/chat-presence.ts): no push;
      // the inbox still has it.
      if (await silencedNow(job.user_id, now)) {
        await run("DELETE FROM push_deliveries WHERE id=?", job.id);
        return;
      }
      // A Focus filter of the app holds other workspaces back (lib/mobile-focus.ts).
      if (isMobile(job.endpoint) && await focusSilences(job.subscription_id, page?.workspace_id, now)) {
        await run("DELETE FROM push_deliveries WHERE id=?", job.id);
        return;
      }
      // The app registered with the relay: end-to-end encrypted through it.
      if (relay.enabled && job.device_id && job.relay_token && job.public_key) {
        try {
          viaRelay.push({ job, message: await relayAlert(job, relay.instance, page?.workspace_id) });
        } catch {
          // The sealed token or the key does not open any more: the relay part goes.
          await dropRelay(job);
        }
        return;
      }
      // Registered with the relay only, which is off now (PUSH_RELAY=off) or
      // refused the device: nothing can reach it.
      if (job.endpoint.startsWith(RELAY_ENDPOINT)) {
        if (!job.relay_token) await run("DELETE FROM push_subscriptions WHERE id=?", job.subscription_id);
        else await run("DELETE FROM push_deliveries WHERE id=?", job.id);
        return;
      }
      try {
        if (job.endpoint.startsWith(EXPO_ENDPOINT)) {
          // Older apps through Expo: the badge shows the unread notifications.
          // The text stays as general as Web Push unless the instance opts in
          // (MOBILE_PUSH_CONTENT=on), because it passes Expo, Apple and Google
          // in plain text.
          const content = pushContent("expo"),
            locale = await userLocale(job.user_id),
            unread = await unreadCount(job.user_id),
            categoryId = await notificationCategory({ ...job, id: job.notification_id }, content),
            approvalId = await approvalData(categoryId, job.notification_id);
          await sendExpo({
            to: job.endpoint.slice(EXPO_ENDPOINT.length),
            title: "Flowplan",
            body: content && job.body && !(await (await lockedNotification())(job)) ? (await pushText(job, locale)).slice(0, 300) : (await inboxNotice(job.user_id, job.kind)),
            // A ring (#951): marked as a call, so the app can show a call screen.
            data: { url: notificationUrl(job), notificationId: job.notification_id, ...(approvalId ? { approvalId } : {}), ...(job.subtype === "call_ring" ? ((await ringData(job)) ?? { type: "call" as const }) : {}) },
            categoryId,
            sound: "default",
            badge: unread,
            channelId: "inbox",
            // A ring is worth nothing a minute later.
            ttl: job.subtype === "call_ring" ? 60 : 86400,
            priority: "high",
          });
          await countPush("expo");
          await run(
            "UPDATE push_deliveries SET delivered_at=?,last_error=NULL WHERE id=?",
            Date.now(),
            job.id,
          );
          return;
        }
        validatePushSubscription({
          endpoint: job.endpoint,
          keys: { p256dh: job.p256dh, auth: job.auth },
        });
        await send(
          {
            endpoint: job.endpoint,
            keys: { p256dh: job.p256dh, auth: job.auth },
          },
          JSON.stringify({
            title: "Flowplan",
            body: await inboxNotice(job.user_id, job.kind),
            url: notificationUrl(job),
            tag: `flowplan-${job.notification_id}`,
            ...(job.subtype === "call_ring" ? { type: "call" } : {}),
          }),
          webPushOptions(keys),
        );
        await countPush("web");
        await run(
          "UPDATE push_deliveries SET delivered_at=?,last_error=NULL WHERE id=?",
          Date.now(),
          job.id,
        );
      } catch (error) {
        await countPush(job.endpoint.startsWith(EXPO_ENDPOINT) ? "expo" : "web", error);
        const status = Number(
          (error as { statusCode?: number }).statusCode || 0,
        );
        if (status === 404 || status === 410)
          await run("DELETE FROM push_subscriptions WHERE id=?", job.subscription_id);
        else
          await run(
            "UPDATE push_deliveries SET available_at=?,last_error=? WHERE id=?",
            Date.now() + backoff(job.attempts),
            status ? `HTTP ${status}` : "Senden fehlgeschlagen",
            job.id,
          );
      }
    }),
  );
  if (viaRelay.length) {
    const results = await sendBatched(
      viaRelay.map((r) => r.message),
      sendRelay,
    );
    await forEachAsync(viaRelay, async ({ job }, i) => await relayOutcome(job, results[i]));
  }
  if (live) await (await import("./live-activity-push")).flushLiveActivities(sendRelay, Date.now());
  if (widgets) await (await import("./widget-push")).flushWidgetPushes(sendRelay, Date.now());
  return jobs.length === PUSH_BATCH;
}
type RelayJob = {
  id: number;
  subscription_id: string;
  notification_id: string;
  attempts: number;
  user_id: string;
  endpoint: string;
  page_id: string | null;
  row_id: string | null;
  thread_id: string | null;
  body: string | null;
  kind: string | null;
  link: string | null;
  subtype?: string | null;
  params?: string | null;
  actor_id?: string | null;
  excerpt?: string | null;
  device_id: string | null;
  relay_token: string | null;
  public_key: string | null;
};

// One notification as an encrypted alert (PROTOCOL.md §3, §4). The text
// comes along unless MOBILE_PUSH_CONTENT=off: only the app can read it.
async function relayAlert(job: RelayJob, instance: string, workspaceId?: string | null): Promise<RelayMessage> {
  const content = pushContent("relay"),
    locale = await userLocale(job.user_id),
    category = await notificationCategory({ ...job, id: job.notification_id }, content),
    approvalId = await approvalData(category, job.notification_id),
    ring = await ringData(job),
    // Stacked in the app by conversation or workspace (lib/push-group.ts).
    group = pushGroup(job, workspaceId);
  const token = openSecret(job.relay_token!, relayTokenAad(job.device_id!));
  // Behind a journal PIN not entered: only the general notice.
  const withText = !!(content && job.body && !(await (await lockedNotification())(job)));
  // A chat message or mention as a conversation (#1468, lib/push-conversation.ts).
  const chat = withText && !ring ? await (await import("./push-conversation")).pushConversation(job, locale) : null;
  const plaintext = plaintextJson({
    title: "Flowplan",
    body: withText ? (await pushText(job, locale)).slice(0, 300) : (await inboxNotice(job.user_id, job.kind)),
    url: new URL(notificationUrl(job), `${instance}/`).toString(),
    id: job.notification_id,
    category,
    // A ring (#955) always carries its call, context and caller – also when
    // the notification has no kind (the app shows its call screen from it).
    // A ring's one-time answer ticket for this installation only (#955,
    // lib/calls/app-tokens.ts): the app answers or declines from the lock
    // screen without the web view's session.
    data:
      ring
        ? { ...(job.kind ? { kind: job.kind } : {}), ...ring, ticket: await (await import("./calls/app-tokens")).createAnswerTicket(job.user_id, job.device_id!, ring.call) }
        : job.kind || approvalId || group
          ? { ...(job.kind ? { kind: job.kind } : {}), ...(approvalId ? { approvalId } : {}), ...(group ? { group } : {}), ...(chat ? { chat } : {}) }
          : null,
    sentAt: Math.floor(Date.now() / 1000),
  });
  return {
    to: token,
    type: "alert",
    payload: encryptForDevice(job.public_key!, instance, plaintext),
    category: RELAY_CATEGORY[category],
    // A ring replaces the call's earlier one and is worth nothing a minute
    // later; the relay turns it into a VoIP push / a call message (§6.12).
    collapseId: ring ? `call-${ring.call}`.slice(0, 64) : null,
    badge: Math.min(9999, await unreadCount(job.user_id)),
    priority: "high",
    ttl: ring ? RING_TTL_S : 86400,
    ...(ring ? { call: true } : {}),
    liveActivity: null,
  };
}
// The call a ring's push is about (lib/chat-calls.ts ringPushData), with
// the caller's name from the notification's params.
async function ringData(job: { subtype?: string | null; link: string | null; notification_id: string }) {
  if (job.subtype !== "call_ring") return null;
  const row = await one<{ params: string | null }>("SELECT params FROM notifications WHERE id=?", job.notification_id);
  let actor: string | null = null;
  try {
    const params = row?.params ? (JSON.parse(row.params) as { actor?: unknown }) : null;
    actor = typeof params?.actor === "string" ? params.actor : null;
  } catch {}
  return await (await import("./chat-calls")).ringPushData(job.link, actor);
}

// The relay refused the device (forbidden, invalid) or its token cannot be
// opened: its relay part goes; with an Expo token the delivery is tried
// again through Expo right away, otherwise the subscription goes.
async function dropRelay(job: RelayJob, status = "unreadable") {
  if (await dropRelayPart(job, status))
    await run(`UPDATE push_deliveries SET available_at=?,attempts=${sql.greatest("0", "attempts-1")} WHERE id=?`, Date.now(), job.id);
}
// The relay part of an installation goes; true when an Expo token remains.
async function dropRelayPart(job: { device_id: string | null; endpoint: string; subscription_id: string }, status: string) {
  console.warn(`push relay: removed the relay registration of an app installation (${status})`);
  await run("DELETE FROM mobile_push_relay WHERE device_id=?", job.device_id);
  if (job.endpoint.startsWith(EXPO_ENDPOINT)) return true;
  await run("DELETE FROM push_subscriptions WHERE id=?", job.subscription_id);
  return false;
}

async function relayOutcome(job: RelayJob, result: RelayResult) {
  switch (result.status) {
    case "ok":
      await run("UPDATE push_deliveries SET delivered_at=?,last_error=NULL WHERE id=?", Date.now(), job.id);
      return;
    case "gone":
      // The app is no longer reachable (uninstalled, token revoked): the
      // installation goes with its push subscription.
      await run("DELETE FROM mobile_devices WHERE id=?", job.device_id);
      await run("DELETE FROM push_subscriptions WHERE id=?", job.subscription_id);
      return;
    case "rate_limited":
      // Not a failed attempt: again once the relay allows it.
      await run(
        `UPDATE push_deliveries SET available_at=?,attempts=${sql.greatest("0", "attempts-1")},last_error=? WHERE id=?`,
        Date.now() + (result.retryAfter ?? 60) * 1000,
        "Relay: rate_limited",
        job.id,
      );
      return;
    case "forbidden":
    case "invalid":
      await dropRelay(job, result.status);
      return;
    default:
      await run("UPDATE push_deliveries SET available_at=?,last_error=? WHERE id=?", Date.now() + backoff(job.attempts), "Relay: error", job.id);
  }
}
// ---- Test notifications (lib/push-test.ts) ----
// Where a tapped test notification leads: the push part of the settings.
export const PUSH_TEST_URL = "/#settings/notifications/push";
export async function pushTestText(userId: string) {
  const say = translate(await userLocale(userId));
  return say("Testbenachrichtigung – alles funktioniert.", "Test notification – everything works.");
}
type TestJob = {
  id: string;
  user_id: string;
  subscription_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  device_id: string | null;
  relay_token: string | null;
  public_key: string | null;
};
// The outcome of one target, as lib/push-test.ts reads it: never a token,
// key or address – only codes, an HTTP status or Expo's error name.
async function testResult(job: TestJob, status: string, channel: string | null, detail: string | null = null, note: string | null = null) {
  await run("UPDATE push_tests SET status=?,channel=?,detail=?,note=COALESCE(?,note) WHERE id=?", status, channel, detail, note, job.id);
}
const expoErrorName = (error: unknown) => {
  const message = (error as Error)?.message || "";
  return /^[A-Za-z]{1,40}$/.test(message) ? message : null;
};
async function testViaExpo(job: TestJob, sendExpo: ExpoSender, note: string | null) {
  try {
    await sendExpo({
      to: job.endpoint.slice(EXPO_ENDPOINT.length),
      title: "Flowplan",
      body: await pushTestText(job.user_id),
      data: { url: PUSH_TEST_URL },
      sound: "default",
      badge: await unreadCount(job.user_id),
      channelId: "inbox",
      ttl: 600,
      priority: "high",
    });
    await countPush("expo");
    await testResult(job, "delivered", "expo", null, note);
  } catch (error) {
    await countPush("expo", error);
    if (error instanceof PushGoneError || Number((error as { statusCode?: number }).statusCode) === 410) {
      // As for every notification: the app is not reachable through Expo any more.
      await run("DELETE FROM push_subscriptions WHERE id=?", job.subscription_id);
      await testResult(job, "expo-gone", "expo", null, note);
    } else await testResult(job, "expo-error", "expo", expoErrorName(error), note);
  }
}
// Sends the pending test notifications right away, through the same
// channels and with the same consequences as flushPushQueue (a gone
// subscription goes, a refused relay registration falls back to Expo), but
// once: the outcome is reported, not retried. Notification settings, quiet
// hours and Focus filters of the instance do not hold a test back; the
// device's own permission and Focus still do.
async function flushPushTests(send: Sender, sendExpo: ExpoSender, sendRelay: RelaySender, relay: Awaited<ReturnType<typeof relayConfig>>) {
  await run("DELETE FROM push_tests WHERE created_at<?", Date.now() - 3_600_000);
  const tests = await all<TestJob>(
    "SELECT t.id,t.user_id,t.subscription_id,s.endpoint,s.p256dh,s.auth,md.id device_id,r.relay_token,r.public_key FROM push_tests t JOIN push_subscriptions s ON s.id=t.subscription_id AND s.user_id=t.user_id LEFT JOIN mobile_devices md ON md.push_subscription_id=s.id LEFT JOIN mobile_push_relay r ON r.device_id=md.id WHERE t.status IS NULL ORDER BY t.created_at LIMIT 50",
  );
  if (!tests.length) return;
  const viaRelay: { job: TestJob; message: RelayMessage }[] = [];
  let keys: Awaited<ReturnType<typeof pushKeys>> | undefined;
  await Promise.all(
    tests.map(async (job) => {
      if (!(await run("UPDATE push_tests SET status='sending' WHERE id=? AND status IS NULL", job.id)).changes) return;
      if (relay.enabled && job.device_id && job.relay_token && job.public_key) {
        try {
          const token = openSecret(job.relay_token, relayTokenAad(job.device_id));
          const plaintext = plaintextJson({
            title: "Flowplan",
            body: await pushTestText(job.user_id),
            url: new URL(PUSH_TEST_URL, `${relay.instance}/`).toString(),
            id: `test-${job.id}`,
            category: null,
            data: { kind: "test" },
            sentAt: Math.floor(Date.now() / 1000),
          });
          viaRelay.push({
            job,
            message: {
              to: token,
              type: "alert",
              payload: encryptForDevice(job.public_key, relay.instance, plaintext),
              category: "default",
              collapseId: null,
              badge: Math.min(9999, await unreadCount(job.user_id)),
              priority: "high",
              ttl: 600,
              liveActivity: null,
            },
          });
        } catch {
          if (await dropRelayPart(job, "unreadable")) await testViaExpo(job, sendExpo, "relay-registration");
          else await testResult(job, "relay-registration", "relay", "unreadable");
        }
        return;
      }
      if (job.endpoint.startsWith(RELAY_ENDPOINT)) {
        // Registered with the relay only, which is off (or never got a token).
        await testResult(job, relay.enabled ? "relay-registration" : "relay-off", "relay", relay.enabled ? "missing" : relay.reason);
        return;
      }
      if (job.endpoint.startsWith(EXPO_ENDPOINT)) {
        await testViaExpo(job, sendExpo, job.relay_token && !relay.enabled ? "relay-off" : null);
        return;
      }
      try {
        validatePushSubscription({ endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth } });
        keys ??= pushKeys();
        await send(
          { endpoint: job.endpoint, keys: { p256dh: job.p256dh, auth: job.auth } },
          JSON.stringify({ title: "Flowplan", body: await pushTestText(job.user_id), url: PUSH_TEST_URL, tag: "flowplan-test" }),
          { ...webPushOptions(keys), TTL: 600 },
        );
        await countPush("web");
        await testResult(job, "delivered", "web");
      } catch (error) {
        await countPush("web", error);
        const status = Number((error as { statusCode?: number }).statusCode || 0);
        if (status === 404 || status === 410) {
          await run("DELETE FROM push_subscriptions WHERE id=?", job.subscription_id);
          await testResult(job, "web-gone", "web", `HTTP ${status}`);
        } else if (status) await testResult(job, "web-error", "web", `HTTP ${status}`);
        else await testResult(job, "web-unreachable", "web");
      }
    }),
  );
  if (!viaRelay.length) return;
  const results = await sendBatched(
    viaRelay.map((r) => r.message),
    sendRelay,
  );
  await Promise.all(
    viaRelay.map(async ({ job }, i) => {
      const result = results[i];
      switch (result.status) {
        case "ok":
          await testResult(job, "delivered", "relay");
          return;
        case "gone":
          // As for every notification: the installation goes.
          await run("DELETE FROM mobile_devices WHERE id=?", job.device_id);
          await run("DELETE FROM push_subscriptions WHERE id=?", job.subscription_id);
          await testResult(job, "relay-registration", "relay", "gone");
          return;
        case "forbidden":
        case "invalid":
          if (await dropRelayPart(job, result.status)) await testViaExpo(job, sendExpo, "relay-registration");
          else await testResult(job, "relay-registration", "relay", result.status);
          return;
        case "rate_limited":
          await testResult(job, "relay-rate-limited", "relay", result.retryAfter ? String(result.retryAfter) : null);
          return;
        default: {
          const reason = result.reason ?? "unreachable";
          const status =
            reason === "signature" ? "relay-signature" : reason === "blocked" ? "relay-blocked" : reason === "upstream" ? "relay-upstream" : reason === "keys" ? "relay-keys" : reason === "rejected" ? "relay-rejected" : reason === "response" ? "relay-unexpected" : reason === "off" ? "relay-off" : "relay-unreachable";
          await testResult(job, status, "relay", result.httpStatus ? `HTTP ${result.httpStatus}` : null);
        }
      }
    }),
  );
}
export function dispatchPush() {
  // Chat apps (lib/messengers.ts) are queued by the same notifications:
  // sent right away too, not only by their worker's next round.
  void import("./messengers").then((m) => m.dispatchMessengers()).catch(() => {});
  return runQueue("push", () => flushPushQueue());
}
export function startPushWorker() {
  if (runtime.flowplanPushTimer) return;
  runtime.flowplanPushTimer = setInterval(() => {
    void dispatchPush();
  }, 30000);
  runtime.flowplanPushTimer.unref();
  void dispatchPush();
}
