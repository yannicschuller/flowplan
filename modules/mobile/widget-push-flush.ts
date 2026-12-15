// Widget pushes (iOS 26 WidgetKit push updates) through the relay, type
// "widgets": when something a person's widgets could show changes, the
// instance tells their phones to reload the widgets. The push carries no
// content – the widgets fetch their data themselves with the device token
// (POST /api/mobile/widgets/data) – so it reveals only that something
// changed, and when.
//
// Android (#1147): the relay sends "widgets" only to WidgetKit tokens, and
// an FCM token has one relay registration per instance (the one for
// notifications). An Android installation's widget pushes therefore go to
// that registration as a "background" message – an FCM data-only message
// `{ fp, type: "background" }` at normal priority, shown by no app version
// – whose end-to-end encrypted payload (modules/notifications/push-relay.ts) holds only
// `data: { type: "widgets" }`. The same marks, debounce and claims as for
// iOS; the budget is WIDGET_PUSH_INTERVAL_ANDROID_MS.
//
// Marking is cheap and happens in the database (schema 115, modules/platform/db.ts):
// triggers on notifications, records, pages, document tasks, time entries,
// focus sessions, flashcard reviews and dashboards write one row per person
// ('u') or workspace ('w') into widget_push_dirty – never more than one per
// key, and only while some app has a widget push registration. No request
// waits for anything else.
//
// The push worker (modules/notifications/push.ts, every 30 seconds and after notifications)
// then, in each round:
// 1. takes the marks older than the debounce (WIDGET_PUSH_DEBOUNCE_MS: a
//    burst of changes becomes one), claimed by deleting them – in cluster
//    mode exactly one instance gets each – and marks the devices with a
//    widget registration of that person, or of the workspace's members, as
//    pending (mobile_widget_push.pending_since);
// 2. sends one push to each pending device whose last widget push is at
//    least WIDGET_PUSH_INTERVAL_MS ago (Apple budgets widget pushes), the
//    device claimed by one UPDATE (again exactly once across instances);
//    the others wait for their budget, still pending, so nothing is lost
//    and nothing is sent while nothing changed.
// ./widget-push.ts re-exports this file for its other callers; the push
// worker imports it directly, so flushing never loads ./mobile-devices.ts.
//
// Installations of inactive profiles (`push: false`) get widget pushes too:
// their widgets show that profile. Profiles of one phone on this instance
// share its widget token: one push (and one budget) for all of them.
import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { changes, orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { mobileDevicesTable } from "@/modules/platform/db-schema/mobile-devices";
import { widgetPushDirtyTable } from "@/modules/platform/db-schema/widget-push-dirty";
import { mobileWidgetPushTable } from "@/modules/notifications/db-schema/mobile-widget-push";
import { mobilePushRelayTable } from "@/modules/notifications/db-schema/mobile-push-relay";
import { pendingWidgetPush } from "./mobile-indexes";
import { deviceIdentity } from "./device-identity";
import { openWidgetToken } from "./widget-token";
import { encryptForDevice, plaintextJson, relayConfig, relayTokenAad, sendBatched, type RelayMessage, type RelayResult, type RelaySender } from "@/modules/notifications/push-relay";
import { openSecret } from "@/modules/platform/secret-box";
import { forEachAsync } from "@/modules/shared/each-async";

// Changes are collected this long before the devices are marked.
export const WIDGET_PUSH_DEBOUNCE_MS = 30_000;
// At most one widget push per device in this time (Apple budgets them).
export const WIDGET_PUSH_INTERVAL_MS = 5 * 60_000;
// Android has no such budget; a data message wakes the app for a moment.
export const WIDGET_PUSH_INTERVAL_ANDROID_MS = 2 * 60_000;
const BATCH = 200;
const intervalOf = (platform: string) => (platform === "android" ? WIDGET_PUSH_INTERVAL_ANDROID_MS : WIDGET_PUSH_INTERVAL_MS);

// The message for one device: no payload, normal priority (APNs priority 5
// at the relay); an hour later a reload no longer matters.
export const widgetMessage = (to: string): RelayMessage => ({
  to,
  type: "widgets",
  category: null,
  collapseId: null,
  badge: null,
  priority: "normal",
  ttl: 3600,
  liveActivity: null,
});

// The message for an Android installation: a background message to its
// notification registration, encrypted to its key (nothing in it but that
// the widgets should reload); FCM keeps only the newest ("widgets").
export function androidWidgetMessage(to: string, publicKey: string, instance: string, now = Date.now()): RelayMessage {
  const plaintext = plaintextJson({ title: "K-Note", body: "", url: null, id: `widgets-${randomUUID()}`, category: null, data: { type: "widgets" }, sentAt: Math.floor(now / 1000) });
  return {
    to,
    type: "background",
    payload: encryptForDevice(publicKey, instance, plaintext),
    category: null,
    collapseId: "widgets",
    badge: null,
    priority: "normal",
    ttl: 3600,
    liveActivity: null,
  };
}

const dirty = widgetPushDirtyTable,
  w = mobileWidgetPushTable;
// A pending registration whose budget allows a push at `now`: its device's
// own (Android or iOS); a registration without its device sends nothing.
const devicesOn = (android: boolean) =>
  orm
    .select({ id: mobileDevicesTable.id })
    .from(mobileDevicesTable)
    .where(android ? eq(mobileDevicesTable.platform, "android") : ne(mobileDevicesTable.platform, "android"));
const sendable = (now: number) =>
  and(
    pendingWidgetPush(),
    or(
      and(isNull(w.sent_at), or(inArray(w.device_id, devicesOn(true)), inArray(w.device_id, devicesOn(false)))),
      and(lte(w.sent_at, now - WIDGET_PUSH_INTERVAL_ANDROID_MS), inArray(w.device_id, devicesOn(true))),
      and(lte(w.sent_at, now - WIDGET_PUSH_INTERVAL_MS), inArray(w.device_id, devicesOn(false))),
    ),
  );

export async function widgetPushWaiting(now = Date.now()) {
  return (
    (await orm.select({ one: sql`1` }).from(dirty).where(lte(dirty.at, now - WIDGET_PUSH_DEBOUNCE_MS)).limit(1)).length > 0 ||
    (await orm.select({ one: sql`1` }).from(w).where(sendable(now)).limit(1)).length > 0
  );
}

// Step 1: the marks past the debounce become pending devices.
export async function expandWidgetMarks(now = Date.now()) {
  const marks = await orm
    .select({ scope: dirty.scope, key: dirty.key, at: dirty.at })
    .from(dirty)
    .where(lte(dirty.at, now - WIDGET_PUSH_DEBOUNCE_MS))
    .orderBy(asc(dirty.at))
    .limit(BATCH);
  const d = mobileDevicesTable,
    m = membersTable;
  let devices = 0;
  for (const mark of marks) {
    // Claimed by removing it; a change after this marks anew.
    if (!(await changes(orm.delete(dirty).where(and(eq(dirty.scope, mark.scope), eq(dirty.key, mark.key), eq(dirty.at, mark.at)))))) continue;
    const owners =
      mark.scope === "u"
        ? orm.select({ id: d.id }).from(d).where(eq(d.user_id, mark.key))
        : orm.select({ id: d.id }).from(d).innerJoin(m, eq(m.user_id, d.user_id)).where(eq(m.workspace_id, mark.key));
    devices += await changes(orm.update(w).set({ pending_since: now }).where(and(isNull(w.pending_since), inArray(w.device_id, owners))));
  }
  return devices;
}

// A registration goes, with those of the phone's other profiles (same token).
const forget = async (tokenHash: string) => await orm.delete(w).where(eq(w.token_hash, tokenHash));

// Steps 1 and 2; `send` is the relay (tests pass their own). Returns how
// many pushes went out.
export async function flushWidgetPushes(send: RelaySender, now = Date.now()) {
  await expandWidgetMarks(now);
  const d = mobileDevicesTable,
    r = mobilePushRelayTable;
  const due = await orm
    .select({
      device_id: w.device_id,
      relay_token: w.relay_token,
      token_hash: w.token_hash,
      pending_since: w.pending_since,
      platform: d.platform,
      push_token: r.relay_token,
      public_key: r.public_key,
    })
    .from(w)
    .innerJoin(d, eq(d.id, w.device_id))
    .leftJoin(r, eq(r.device_id, w.device_id))
    .where(sendable(now))
    .orderBy(asc(w.pending_since))
    .limit(BATCH);
  const relay = relayConfig();
  const batch: { tokenHash: string; pendingSince: number; interval: number; message: RelayMessage }[] = [];
  for (const item of due) {
    const interval = intervalOf(item.platform);
    // Claimed: this instance sends it, and the budget starts now.
    if (!(await changes(orm.update(w).set({ pending_since: null, sent_at: now }).where(and(eq(w.device_id, item.device_id), sendable(now))))))
      continue;
    // The phone's other profiles share the token: this push reloads their
    // widgets too and counts for their budget.
    await orm.update(w).set({ pending_since: null, sent_at: now }).where(and(eq(w.token_hash, item.token_hash), ne(w.device_id, item.device_id)));
    // The session ended (its device entry goes with it): nothing to reload.
    if (!(await deviceIdentity(item.device_id))) continue;
    let message: RelayMessage;
    try {
      if (item.platform === "android") {
        // The installation's notification registration as it is now; without
        // one (or without the relay) there is nothing to send to.
        if (!item.push_token || !item.public_key || !relay.enabled) throw new Error("no relay registration");
        message = androidWidgetMessage(openSecret(item.push_token, relayTokenAad(item.device_id)), item.public_key, relay.instance, now);
      } else message = widgetMessage(openWidgetToken(item.device_id, item.relay_token));
    } catch {
      await orm.delete(w).where(eq(w.device_id, item.device_id));
      continue;
    }
    batch.push({ tokenHash: item.token_hash, pendingSince: Number(item.pending_since), interval, message });
  }
  if (!batch.length) return 0;
  const results = await sendBatched(
    batch.map((b) => b.message),
    send,
  );
  await forEachAsync(batch, async (item, i) => await outcome(item, results[i]));
  return batch.length;
}

async function outcome(item: { tokenHash: string; pendingSince: number; interval: number }, result: RelayResult) {
  switch (result.status) {
    case "ok":
      return;
    case "gone":
    case "forbidden":
    case "invalid":
      // The widget registration is no longer valid; the app registers anew.
      await forget(item.tokenHash);
      return;
    case "rate_limited":
      // Pending again, sent once the relay allows it.
      await orm
        .update(w)
        .set({ pending_since: sql`coalesce(${w.pending_since}, ${item.pendingSince})`, sent_at: Date.now() + (result.retryAfter ?? 60) * 1000 - item.interval })
        .where(eq(w.token_hash, item.tokenHash));
      return;
    default:
      // Not delivered: still pending, tried again after the interval.
      await orm.update(w).set({ pending_since: sql`coalesce(${w.pending_since}, ${item.pendingSince})` }).where(eq(w.token_hash, item.tokenHash));
  }
}
