import { errorMessage } from "@/modules/platform/error-message";
import { notificationUrl } from "@/modules/ui/page-location";
import { silencedNow } from "@/modules/notifications/do-not-disturb";
import * as webpush from "web-push";
import { createECDH } from "node:crypto";
import { request as httpsRequest } from "node:https";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { and, asc, count, eq, inArray, isNull, lt, lte, or, sql as q } from "drizzle-orm";
import { one, run, id, nowText, sql } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { inlineThreadsTable } from "@/modules/platform/db-schema/inline-threads";
import { mobileDevicesTable } from "@/modules/platform/db-schema/mobile-devices";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { pushDeliveriesTable } from "@/modules/platform/db-schema/push-deliveries";
import { pushSubscriptionsTable } from "@/modules/platform/db-schema/push-subscriptions";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { usersTable } from "@/modules/platform/db-schema/users";
import { mobilePushRelayTable } from "./db-schema/mobile-push-relay";
import { pushLiveQueueTable } from "./db-schema/push-live-queue";
import { pushTestsTable } from "./db-schema/push-tests";

const ps = pushSubscriptionsTable,
  pd = pushDeliveriesTable,
  md = mobileDevicesTable,
  relayRows = mobilePushRelayTable;
const deleteSubscription = async (subscriptionId: string) => await orm.delete(ps).where(eq(ps.id, subscriptionId));
const deleteDelivery = async (deliveryId: number) => await orm.delete(pd).where(eq(pd.id, deliveryId));
const delivered = async (deliveryId: number) => await orm.update(pd).set({ delivered_at: Date.now(), last_error: null }).where(eq(pd.id, deliveryId));
const deleteDevice = async (deviceId: string | null) => await orm.delete(md).where(eq(md.id, deviceId!));
import { HttpError } from "@/modules/platform/http-error";
import { pageRole } from "@/modules/workspaces/permissions";
import type { Identity, Page } from "@/modules/shared/types";
import { userLocale } from "@/modules/platform/user-locale";
import { notificationBody } from "./notification-body";
import { userClockHours } from "@/modules/notifications/user-clock";
import { translate, type Locale } from "@/modules/i18n/i18n";
import { focusSilences } from "./mobile-focus";
import { lockedNotification } from "./locked-notification";
import { openSecret } from "@/modules/platform/secret-box";
import { notePushResult, type PushResult } from "@/modules/platform/metrics";
import { NOTIFICATION_CATEGORIES, notificationCategory, openApprovalOf, type NotificationCategory } from "./notification-targets";
import { pushGroup } from "./push-group";
import { encryptForDevice, plaintextJson, pushContent, relayConfig, relayTokenAad, sendBatched, sendToRelay, type RelayCategory, type RelayMessage, type RelayResult, type RelaySender } from "./push-relay";
import { forEachAsync } from "@/modules/shared/each-async";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { setPushDispatcher } from "./push-dispatch";
const runtime: typeof globalThis & {
  flowplanPushTimer?: ReturnType<typeof setInterval>;
  flowplanPushRun?: Promise<void>;
} = globalThis;
const keyPart = z.string().optional().catch(undefined);
const vapidKeys = z.looseObject({ publicKey: keyPart, privateKey: keyPart }).catch({});
const readPushKeys = (file: string) => vapidKeys.parse(JSON.parse(readFileSync(file, "utf8")));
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
    return readPushKeys(path);
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error) || error.code !== "ENOENT") throw error;
    const keys = webpush.generateVAPIDKeys();
    try {
      writeFileSync(path, JSON.stringify(keys), { flag: "wx", mode: 0o600 });
      return keys;
    } catch (error) {
      if (!(error instanceof Error) || !("code" in error) || error.code !== "EEXIST") throw error;
      return readPushKeys(path);
    }
  }
}
export function validatePushSubscription(input: webpush.PushSubscription) {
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
  input: webpush.PushSubscription,
) {
  if (
    !(await orm
      .select({ token: sessionsTable.token })
      .from(sessionsTable)
      .where(and(eq(sessionsTable.token, sessionToken), eq(sessionsTable.user_id, user.id), q`${sessionsTable.expires} > ${Date.now()}`))
      .limit(1)).length
  )
    throw new HttpError(401, "Sitzung abgelaufen.");
  const sub = validatePushSubscription(input);
  const [existing] = await orm.select({ id: ps.id, p256dh: ps.p256dh, auth: ps.auth }).from(ps).where(eq(ps.endpoint, sub.endpoint)).limit(1);
  if (
    existing &&
    (existing.p256dh !== sub.keys.p256dh || existing.auth !== sub.keys.auth)
  )
    throw new HttpError(409, "Push-Abonnement stimmt nicht überein.");
  if (
    !existing &&
    Number(
      (await orm.select({ count: count() }).from(ps).where(eq(ps.user_id, user.id)))[0]!.count,
    ) >= 20
  )
    throw new HttpError(429, "Höchstens 20 Push-Geräte pro Konto.");
  // Rebinding a browser after login discards deliveries addressed to its previous session.
  if (existing) await deleteSubscription(existing.id);
  await orm.insert(ps).values({ id: id(), user_id: user.id, session_token: sessionToken, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth });
  return { ok: true };
}
export async function unsubscribePush(user: Identity, endpoint: string) {
  await orm.delete(ps).where(and(eq(ps.user_id, user.id), eq(ps.endpoint, z.string().max(2048).parse(endpoint))));
  return { ok: true };
}
type PushReceipt = Pick<webpush.SendResult, "statusCode" | "body">;
type Sender = (
  sub: webpush.PushSubscription,
  payload: string,
  options: WebPushOptions,
) => Promise<void | Partial<PushReceipt>>;
import { EXPO_ENDPOINT, RELAY_ENDPOINT, RING_TTL_S } from "./push-endpoints";
import { notificationHooks } from "./notification-hooks";
export { EXPO_ENDPOINT, RELAY_ENDPOINT };
const isMobile = (endpoint: string) => endpoint.startsWith(EXPO_ENDPOINT) || endpoint.startsWith(RELAY_ENDPOINT);
const RELAY_CATEGORY = {
  [NOTIFICATION_CATEGORIES.task]: "task",
  [NOTIFICATION_CATEGORIES.comment]: "comment",
  [NOTIFICATION_CATEGORIES.read]: "default",
  // The relay knows only its three; the buttons come from the encrypted category.
  [NOTIFICATION_CATEGORIES.workflowApproval]: "default",
} satisfies Record<NotificationCategory, RelayCategory>;
// What the buttons of an approval need besides the notification's id: the
// approval's id (never a secret; the instance acts on the notification's own).
const approvalData = async (category: NotificationCategory, notificationId: string) =>
  category === NOTIFICATION_CATEGORIES.workflowApproval ? await openApprovalOf(notificationId) : null;
// The general text of a push notification, in the person's language. A
// study reminder is not in the inbox (modules/study/study-reminders.ts).
async function inboxNotice(userId: string, kind?: string | null) {
  const say = translate(await userLocale(userId));
  if (kind === "study") return say("Deine Lernkarten warten auf dich.", "Your flashcards are waiting for you.");
  return say("Du hast eine neue Benachrichtigung im Posteingang.", "You have a new notification in your inbox.");
}
// The notification's text in the person's language and clock (#1157).
async function pushText(job: { user_id: string; body: string | null; subtype?: string | null; params?: string | null }, locale: Locale) {
  return notificationBody(job, locale, await userClockHours(job.user_id, locale));
}
// One message to the apps through Expo's push service (modules/mobile/mobile-devices.ts).
export type ExpoMessage = {
  to: string;
  title: string;
  body: string;
  // notificationId: for the buttons (modules/notifications/notification-actions.ts);
  // approvalId: on a workflow approval's notification.
  data: { url: string; notificationId?: string; approvalId?: string; type?: "call" };
  // The buttons the notification shows (modules/notifications/notification-targets.ts).
  categoryId?: NotificationCategory;
  sound: "default";
  badge: number;
  channelId: string;
  ttl: number;
  priority: "high";
};
type ExpoSender = (message: ExpoMessage) => Promise<void | Partial<PushReceipt>>;
export class PushGoneError extends Error {
  statusCode = 410;
}
const expoResponse = z.object({
  data: z.object({
    status: z.string().optional().catch(undefined),
    details: z.object({ error: z.unknown() }).optional().catch(undefined),
  }),
});
export async function sendExpoPush(message: ExpoMessage) {
  const response = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(5000),
  });
  const result: z.JSONType = await response.json().catch(() => ({}));
  if (result === null) throw new TypeError("Cannot read properties of null (reading 'data')");
  const ticket = expoResponse.safeParse(result).data?.data;
  const error = ticket?.details?.error;
  if (error === "DeviceNotRegistered") throw new PushGoneError("DeviceNotRegistered");
  if (!response.ok || ticket?.status !== "ok")
    throw Object.assign(new Error(String(error || "Expo push failed")), { statusCode: response.status || 502 });
}
declare module "web-push" {
  function generateRequestDetails(
    subscription: PushSubscription,
    payload: string,
    options: Omit<RequestOptions, "vapidDetails"> & { vapidDetails: null },
  ): RequestDetails;
}
// Sends one Web Push message like web-push's sendNotification, whose
// request reads the endpoint with the legacy url.parse() – Node.js reports
// that as "[DEP0169] DeprecationWarning" in the log (#195). The encrypted
// body and the headers still come from web-push (generateRequestDetails,
// without VAPID, which would parse the address the same way); the VAPID
// header gets the endpoint's origin from the WHATWG URL. Errors carry
// statusCode as before (WebPushError).
type WebPushOptions = Omit<webpush.RequestOptions, "vapidDetails"> & {
  vapidDetails?: Partial<webpush.VapidKeys> & { subject: string };
};
export function sendWebPush(sub: webpush.PushSubscription, payload: string, options: WebPushOptions) {
  const { vapidDetails, timeout, ...rest } = options;
  const details = webpush.generateRequestDetails(sub, payload, { ...rest, vapidDetails: null });
  const endpoint = new URL(details.endpoint);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(details.headers)) headers[name] = String(value);
  if (vapidDetails) {
    const vapid = webpush.getVapidHeaders(
      endpoint.origin,
      vapidDetails.subject,
      vapidDetails.publicKey ?? "",
      vapidDetails.privateKey ?? "",
      options.contentEncoding || "aes128gcm",
    );
    headers.Authorization = vapid.Authorization;
    if (vapid["Crypto-Key"]) headers["Crypto-Key"] = headers["Crypto-Key"] ? `${headers["Crypto-Key"]};${vapid["Crypto-Key"]}` : vapid["Crypto-Key"];
  }
  return new Promise<PushReceipt>((resolve, reject) => {
    const req = httpsRequest(endpoint, { method: details.method, headers, timeout }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => (body += chunk));
      res.on("end", () => {
        const status = res.statusCode || 0;
        if (status < 200 || status > 299) {
          const failure = new webpush.WebPushError("Received unexpected response code", status, {}, body, details.endpoint);
          reject(Object.assign(failure, { headers: res.headers }));
        } else resolve({ statusCode: status, body });
      });
    });
    req.on("timeout", () => req.destroy(new Error("Socket timeout")));
    req.on("error", reject);
    if (details.body) req.write(details.body);
    req.end();
  });
}
function webPushOptions(keys: Partial<webpush.VapidKeys>): WebPushOptions {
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
  Number(
    (await orm
      .select({ n: count() })
      .from(notificationsTable)
      .where(and(eq(notificationsTable.user_id, userId), isNull(notificationsTable.read_at), isNull(notificationsTable.push_only))))[0]?.n || 0,
  );
const backoff = (attempts: number) => Math.min(600000, 30000 * 2 ** attempts);
function statusOf(cause: unknown) {
  if (cause == null) throw new TypeError(`Cannot read properties of ${cause} (reading 'statusCode')`);
  return (z.util.isObject(cause) || cause instanceof Object) && "statusCode" in cause ? Number(cause.statusCode || 0) : 0;
}
// Counts a Web Push or Expo answer for the push status (modules/platform/metrics.ts):
// ok, or the failure by HTTP status (404/410 gone, 403 forbidden, 429
// rate limited) with the status or Expo's error name as its code.
async function countPush(channel: "web" | "expo", cause?: unknown) {
  try {
    if (cause === undefined) return await notePushResult(channel, "ok");
    const status = cause === null ? 0 : statusOf(cause);
    const result: PushResult =
      cause instanceof PushGoneError || status === 404 || status === 410 ? "gone" : status === 403 ? "forbidden" : status === 429 ? "rate_limited" : "error";
    const name = channel === "expo" ? expoErrorName(cause) : null;
    await notePushResult(channel, result, name || (status ? `HTTP ${status}` : "unreachable"));
  } catch {}
}

export async function flushPushQueue(
  send: Sender = sendWebPush,
  sendExpo: ExpoSender = sendExpoPush,
  sendRelay: RelaySender = sendToRelay,
) {
  if (await workersPaused()) return;
  const now = Date.now();
  await orm
    .delete(ps)
    .where(
      or(
        inArray(ps.session_token, orm.select({ token: sessionsTable.token }).from(sessionsTable).where(lte(sessionsTable.expires, now))),
        inArray(ps.user_id, orm.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.disabled, 1))),
      ),
    );
  await orm
    .delete(pd)
    .where(inArray(pd.notification_id, orm.select({ id: notificationsTable.id }).from(notificationsTable).where(lt(notificationsTable.created_at, nowText(Date.now() - 604_800_000)))));
  const n = notificationsTable;
  const jobs = await orm
    .select({
      id: pd.id,
      subscription_id: pd.subscription_id,
      notification_id: pd.notification_id,
      attempts: pd.attempts,
      user_id: ps.user_id,
      endpoint: ps.endpoint,
      p256dh: ps.p256dh,
      auth: ps.auth,
      page_id: n.page_id,
      row_id: n.row_id,
      thread_id: n.thread_id,
      read_at: n.read_at,
      body: n.body,
      kind: n.kind,
      link: n.link,
      subtype: n.subtype,
      params: n.params,
      actor_id: n.actor_id,
      excerpt: n.excerpt,
      device_id: md.id,
      relay_token: relayRows.relay_token,
      public_key: relayRows.public_key,
      push_enabled: md.push_enabled,
    })
    .from(pd)
    .innerJoin(ps, eq(ps.id, pd.subscription_id))
    .innerJoin(n, eq(n.id, pd.notification_id))
    .leftJoin(md, eq(md.push_subscription_id, ps.id))
    .leftJoin(relayRows, eq(relayRows.device_id, md.id))
    .where(and(isNull(pd.delivered_at), lt(pd.attempts, 5), lte(pd.available_at, now)))
    .orderBy(asc(pd.id))
    .limit(20);
  const relay = relayConfig();
  // Test notifications from the settings (modules/notifications/push-test.ts) go first.
  await flushPushTests(send, sendExpo, sendRelay, relay);
  // Live Activities (modules/mobile/live-activity-push.ts) – loaded only when some exist.
  const live = relay.enabled && (await orm.select({ one: q`1` }).from(pushLiveQueueTable).where(lte(pushLiveQueueTable.available_at, now)).limit(1)).length > 0;
  // Widget pushes (modules/mobile/widget-push-flush.ts) – likewise.
  const widgets = relay.enabled && (await notificationHooks().mobile.widgetPushWaiting(now));
  if (!jobs.length) {
    if (live) await notificationHooks().mobile.flushLiveActivities(sendRelay, now);
    if (widgets) await notificationHooks().mobile.flushWidgetPushes(sendRelay, now);
    return;
  }
  const keys = pushKeys();
  // Notifications for the relay, sent together after the loop (≤ 100 per request).
  const viaRelay: { job: (typeof jobs)[number]; message: RelayMessage }[] = [];
  await Promise.all(
    jobs.map(async (job) => {
      if (
        !(await changes(
          orm
            .update(pd)
            .set({ available_at: now + 60000, attempts: q`${pd.attempts} + 1` })
            .where(and(eq(pd.id, job.id), lte(pd.available_at, now), isNull(pd.delivered_at))),
        ))
      )
        return;
      // An app profile that is not the active one: summary and widgets
      // only, no notifications (modules/mobile/mobile-devices.ts, `push: false`).
      if (job.device_id && Number(job.push_enabled) === 0) {
        await deleteDelivery(job.id);
        return;
      }
      // The whole page row goes to pageRole: raw, so no column is left out.
      const page = job.page_id
        ? (await one<Page>("SELECT * FROM pages WHERE id=?", job.page_id))
        : undefined;
      if (
        job.read_at ||
        (job.row_id &&
          !(await orm.select({ id: rowsTable.id }).from(rowsTable).where(and(eq(rowsTable.id, job.row_id), eq(rowsTable.page_id, job.page_id!))).limit(1)).length) ||
        (job.thread_id &&
          !(await orm
            .select({ id: inlineThreadsTable.id })
            .from(inlineThreadsTable)
            .where(and(eq(inlineThreadsTable.id, job.thread_id), eq(inlineThreadsTable.page_id, job.page_id!), q`${inlineThreadsTable.row_id} is not distinct from ${job.row_id}`))
            .limit(1)).length) ||
        (job.page_id &&
          (!page ||
            page.deleted_at ||
            !(await pageRole({ id: job.user_id, name: "", email: "", created_at: "", disabled: 0, groups: [], isAdmin: false }, page))))
      ) {
        await deleteDelivery(job.id);
        return;
      }
      // A chat message (#951): only while it is there and the recipient may
      // still read its conversation; a call's ring only while the call
      // runs without them (modules/chat/chat-calls.ts).
      if (
        !job.page_id &&
        job.link?.startsWith("#chat/") &&
        !(job.subtype === "call_ring"
          ? await notificationHooks().chat.ringStillOn(job.user_id, job.link)
          : await notificationHooks().chat.linkReadable(job.user_id, job.link))
      ) {
        await deleteDelivery(job.id);
        return;
      }
      // Do not disturb or quiet hours (#951, modules/chat/chat-presence.ts): no push;
      // the inbox still has it.
      if (await silencedNow(job.user_id, now)) {
        await deleteDelivery(job.id);
        return;
      }
      // A Focus filter of the app holds other workspaces back (modules/notifications/mobile-focus.ts).
      if (isMobile(job.endpoint) && await focusSilences(job.subscription_id, page?.workspace_id, now)) {
        await deleteDelivery(job.id);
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
        if (!job.relay_token) await deleteSubscription(job.subscription_id);
        else await deleteDelivery(job.id);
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
            title: "K-Note",
            body: content && job.body && !(await (await lockedNotification())(job)) ? (await pushText(job, locale)).slice(0, 300) : (await inboxNotice(job.user_id, job.kind)),
            // A ring (#951): marked as a call, so the app can show a call screen.
            data: { url: notificationUrl(job), notificationId: job.notification_id, ...(!!approvalId && { approvalId }), ...(job.subtype === "call_ring" && ((await ringData(job)) ?? { type: "call" as const })) },
            categoryId,
            sound: "default",
            badge: unread,
            channelId: "inbox",
            // A ring is worth nothing a minute later.
            ttl: job.subtype === "call_ring" ? 60 : 86400,
            priority: "high",
          });
          await countPush("expo");
          await delivered(job.id);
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
            title: "K-Note",
            body: await inboxNotice(job.user_id, job.kind),
            url: notificationUrl(job),
            tag: `flowplan-${job.notification_id}`,
            ...(job.subtype === "call_ring" && { type: "call" }),
          }),
          webPushOptions(keys),
        );
        await countPush("web");
        await delivered(job.id);
      } catch (error) {
        await countPush(job.endpoint.startsWith(EXPO_ENDPOINT) ? "expo" : "web", error);
        const status = statusOf(error);
        if (status === 404 || status === 410)
          await deleteSubscription(job.subscription_id);
        else
          await orm
            .update(pd)
            .set({ available_at: Date.now() + backoff(job.attempts ?? 0), last_error: status ? `HTTP ${status}` : "Senden fehlgeschlagen" })
            .where(eq(pd.id, job.id));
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
  if (live) await notificationHooks().mobile.flushLiveActivities(sendRelay, Date.now());
  if (widgets) await notificationHooks().mobile.flushWidgetPushes(sendRelay, Date.now());
}
type RelayJob = {
  id: number;
  subscription_id: string;
  notification_id: string;
  attempts: number | null;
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
    // Stacked in the app by conversation or workspace (modules/notifications/push-group.ts).
    group = pushGroup(job, workspaceId);
  const token = openSecret(job.relay_token!, relayTokenAad(job.device_id!));
  // Behind a journal PIN not entered: only the general notice.
  const withText = !!(content && job.body && !(await (await lockedNotification())(job)));
  // A chat message or mention as a conversation (#1468, modules/notifications/push-conversation.ts).
  const chat = withText && !ring ? await (await import("./push-conversation")).pushConversation(job, locale) : null;
  const plaintext = plaintextJson({
    title: "K-Note",
    body: withText ? (await pushText(job, locale)).slice(0, 300) : (await inboxNotice(job.user_id, job.kind)),
    url: new URL(notificationUrl(job), `${instance}/`).toString(),
    id: job.notification_id,
    category,
    // A ring (#955) always carries its call, context and caller – also when
    // the notification has no kind (the app shows its call screen from it).
    // A ring's one-time answer ticket for this installation only (#955,
    // modules/calls/app-tokens.ts): the app answers or declines from the lock
    // screen without the web view's session.
    data:
      ring
        ? { ...(!!job.kind && { kind: job.kind }), ...ring, ticket: await notificationHooks().calls.createAnswerTicket(job.user_id, job.device_id!, ring.call) }
        : job.kind || approvalId || group
          ? { ...(!!job.kind && { kind: job.kind }), ...(!!approvalId && { approvalId }), ...(!!group && { group }), ...(!!chat && { chat }) }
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
    ...(!!ring && { call: true }),
    liveActivity: null,
  };
}
// The call a ring's push is about (modules/chat/chat-calls.ts ringPushData), with
// the caller's name from the notification's params.
const ringParams = z.object({ actor: z.string() });
async function ringData(job: { subtype?: string | null; link: string | null; notification_id: string }) {
  if (job.subtype !== "call_ring") return null;
  const [row] = await orm.select({ params: notificationsTable.params }).from(notificationsTable).where(eq(notificationsTable.id, job.notification_id)).limit(1);
  let actor: string | null = null;
  try {
    if (row?.params) actor = ringParams.safeParse(JSON.parse(row.params)).data?.actor ?? null;
  } catch {}
  return await notificationHooks().chat.ringPushData(job.link, actor);
}

// The relay refused the device (forbidden, invalid) or its token cannot be
// opened: its relay part goes; with an Expo token the delivery is tried
// again through Expo right away, otherwise the subscription goes.
async function dropRelay(job: RelayJob, status = "unreadable") {
  if (await dropRelayPart(job, status))
    // Raw: GREATEST is the dialect's (MAX on SQLite), with its NULL handling.
    await run(`UPDATE push_deliveries SET available_at=?,attempts=${sql.greatest("0", "attempts-1")} WHERE id=?`, Date.now(), job.id);
}
// The relay part of an installation goes; true when an Expo token remains.
async function dropRelayPart(job: { device_id: string | null; endpoint: string; subscription_id: string }, status: string) {
  console.warn(`push relay: removed the relay registration of an app installation (${status})`);
  await orm.delete(relayRows).where(eq(relayRows.device_id, job.device_id!));
  if (job.endpoint.startsWith(EXPO_ENDPOINT)) return true;
  await deleteSubscription(job.subscription_id);
  return false;
}

async function relayOutcome(job: RelayJob, result: RelayResult) {
  switch (result.status) {
    case "ok":
      await delivered(job.id);
      return;
    case "gone":
      // The app is no longer reachable (uninstalled, token revoked): the
      // installation goes with its push subscription.
      await deleteDevice(job.device_id);
      await deleteSubscription(job.subscription_id);
      return;
    case "rate_limited":
      // Not a failed attempt: again once the relay allows it.
      // Raw: GREATEST is the dialect's (MAX on SQLite), with its NULL handling.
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
      await orm.update(pd).set({ available_at: Date.now() + backoff(job.attempts ?? 0), last_error: "Relay: error" }).where(eq(pd.id, job.id));
  }
}
// ---- Test notifications (modules/notifications/push-test.ts) ----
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
// The outcome of one target, as modules/notifications/push-test.ts reads it: never a token,
// key or address – only codes, an HTTP status or Expo's error name.
async function testResult(job: TestJob, status: string, channel: string | null, detail: string | null = null, note: string | null = null) {
  const t = pushTestsTable;
  await orm.update(t).set({ status, channel, detail, note: q`coalesce(${note}, ${t.note})` }).where(eq(t.id, job.id));
}
const expoErrorName = (cause: unknown) => {
  const message = errorMessage(cause) || "";
  return /^[A-Za-z]{1,40}$/.test(message) ? message : null;
};
async function testViaExpo(job: TestJob, sendExpo: ExpoSender, note: string | null) {
  try {
    await sendExpo({
      to: job.endpoint.slice(EXPO_ENDPOINT.length),
      title: "K-Note",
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
    if (error instanceof PushGoneError || statusOf(error) === 410) {
      // As for every notification: the app is not reachable through Expo any more.
      await deleteSubscription(job.subscription_id);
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
  const t = pushTestsTable;
  await orm.delete(t).where(lt(t.created_at, Date.now() - 3_600_000));
  const tests: TestJob[] = await orm
    .select({
      id: t.id,
      user_id: t.user_id,
      subscription_id: t.subscription_id,
      endpoint: ps.endpoint,
      p256dh: ps.p256dh,
      auth: ps.auth,
      device_id: md.id,
      relay_token: relayRows.relay_token,
      public_key: relayRows.public_key,
    })
    .from(t)
    .innerJoin(ps, and(eq(ps.id, t.subscription_id), eq(ps.user_id, t.user_id)))
    .leftJoin(md, eq(md.push_subscription_id, ps.id))
    .leftJoin(relayRows, eq(relayRows.device_id, md.id))
    .where(isNull(t.status))
    .orderBy(asc(t.created_at))
    .limit(50);
  if (!tests.length) return;
  const viaRelay: { job: TestJob; message: RelayMessage }[] = [];
  let keys: Awaited<ReturnType<typeof pushKeys>> | undefined;
  await Promise.all(
    tests.map(async (job) => {
      if (!(await changes(orm.update(t).set({ status: "sending" }).where(and(eq(t.id, job.id), isNull(t.status)))))) return;
      if (relay.enabled && job.device_id && job.relay_token && job.public_key) {
        try {
          const token = openSecret(job.relay_token, relayTokenAad(job.device_id));
          const plaintext = plaintextJson({
            title: "K-Note",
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
          JSON.stringify({ title: "K-Note", body: await pushTestText(job.user_id), url: PUSH_TEST_URL, tag: "flowplan-test" }),
          { ...webPushOptions(keys), TTL: 600 },
        );
        await countPush("web");
        await testResult(job, "delivered", "web");
      } catch (error) {
        await countPush("web", error);
        const status = statusOf(error);
        if (status === 404 || status === 410) {
          await deleteSubscription(job.subscription_id);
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
          await deleteDevice(job.device_id);
          await deleteSubscription(job.subscription_id);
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
  // Chat apps (modules/notifications/messengers.ts) are queued by the same notifications:
  // sent right away too, not only by their worker's next round.
  import("./messengers").then((m) => m.dispatchMessengers()).catch(() => console.error("Messenger dispatch failed"));
  if (!runtime.flowplanPushRun)
    runtime.flowplanPushRun = Promise.allSettled([flushPushQueue()]).then(() => {
      runtime.flowplanPushRun = undefined;
    });
  return runtime.flowplanPushRun;
}
// Registered at load for the security detection rules, which call
// through modules/notifications/push-dispatch.ts instead of importing
// this file (see the slot's own note on queued delivery).
setPushDispatcher(dispatchPush);
export function startPushWorker() {
  if (runtime.flowplanPushTimer) return;
  const runWorker = () => {
    dispatchPush().catch(() => console.error("Push dispatch failed"));
  };
  runtime.flowplanPushTimer = setInterval(runWorker, 30000);
  runtime.flowplanPushTimer.unref();
  runWorker();
}
