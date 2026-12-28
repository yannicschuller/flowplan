// The apps for iPhone, iPad and Android (flowplan-app). After signing in, the
// app registers its installation from inside its web view (same origin, the
// session cookie). The entry is bound to that session: signing out, ending
// the session in the settings or a deleted account removes it; the device
// token works while the session lives, and using it keeps a remembered
// session alive. Signing in again on the device moves the entry over to the
// new session (carryOverSession in modules/auth/auth.ts).
//
// - Push: the app's push registration becomes a push subscription, so
//   notifications reach it through the same queue, preferences and session
//   checks as Web Push (modules/notifications/push.ts). Apps since the push relay send a relay
//   token and their X25519 public key (modules/notifications/push-relay.ts): notifications go
//   end-to-end encrypted through the relay. Older apps send an Expo push
//   token only ("expo:" endpoint) and keep getting push through Expo; an app
//   that sends both gets the relay, and Expo again if the relay refuses it.
// - Widgets and the Live Activity: a device token (fpd_…, only a hash is
//   stored) lets the app read a short summary in the background – unread
//   notifications, open tasks, the running timer. It opens nothing else.
// - Profiles (schema 115): an app with several profiles keeps every
//   profile's installation registered; only the active one gets
//   notifications (`push: false` at registration, POST /api/mobile/device
//   on a switch). The others keep their device token for the summary and
//   the widgets of that profile.
// - Widget pushes (iOS 26, modules/mobile/widget-push.ts): the relay token of the
//   app's widget push registration (platform "ios-widgets" at the relay);
//   when something the widgets show changes, the instance tells iOS to
//   reload them (no content). Android (#1147): the installation's own
//   notification registration at the relay carries them (a background
//   message, modules/mobile/widget-push.ts); the app only switches them on.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { id, lockFor, one, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { mobileDevicesTable } from "@/modules/platform/db-schema/mobile-devices";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { watchTokensTable } from "@/modules/platform/db-schema/watch-tokens";
import { pushDeliveriesTable } from "@/modules/platform/db-schema/push-deliveries";
import { pushSubscriptionsTable } from "@/modules/platform/db-schema/push-subscriptions";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { timeEntriesTable } from "@/modules/platform/db-schema/time-entries";
import { usersTable } from "@/modules/platform/db-schema/users";
import { mobileLiveActivitiesTable } from "@/modules/notifications/db-schema/mobile-live-activities";
import { mobilePushRelayTable } from "@/modules/notifications/db-schema/mobile-push-relay";
import { mobileWidgetPushTable } from "@/modules/notifications/db-schema/mobile-widget-push";
import { runningTimeEntries } from "./mobile-indexes";
import { adminGroup, refuseReadToken } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { cellText } from "@/modules/shared/cell-text";
import { parseZone } from "@/modules/shared/person-day";
import { openTasksEverywhere } from "@/modules/tasks/doc-tasks";
import { sortTasks } from "@/modules/database-model/task-order";
import { pageLocationHash } from "@/modules/ui/page-location";
import { pageRole } from "@/modules/workspaces/permissions";
import { EXPO_ENDPOINT, RELAY_ENDPOINT, mobilePushEnabled } from "@/modules/notifications/push-endpoints";
import { openSecret, sealSecret } from "@/modules/platform/secret-box";
import { liveTokenAad, relayConfig, relayTokenAad, relayTokenSchema, strictOrigin, validDeviceKey } from "@/modules/notifications/push-relay";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

import { deviceTokenHash, hashToken } from "./device-session";

export { deviceFromToken, deviceIdentity, identityFromDeviceToken, type MobileDevice } from "./device-session";
import { openWidgetToken, widgetTokenAad } from "./widget-token";
export { openWidgetToken, widgetTokenAad };

const MAX_DEVICES = 20;
const devices = mobileDevicesTable,
  widgets = mobileWidgetPushTable,
  lives = mobileLiveActivitiesTable;

// mobilePushEnabled (MOBILE_PUSH=off switches the push to the apps off) is in modules/notifications/push-endpoints.ts.
export { mobilePushEnabled };
const expoToken = z.string().regex(/^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/);

// The Live Activities whose state the instance changes itself and pushes
// (modules/mobile/live-activity-push.ts).
export const LIVE_ACTIVITY_KINDS = ["focus", "timer"] as const;
export type LiveActivityKind = (typeof LIVE_ACTIVITY_KINDS)[number];
const liveTokens = z
  .object({ focus: relayTokenSchema.nullable().optional(), timer: relayTokenSchema.nullable().optional() })
  .strict();

// The app's own texts for its Live Activity views (flowplan-app
// src/activities.ts → liveActivityLabels): ActivityKit replaces the whole
// content state on a push, so the instance must send every prop the views
// read – in the app's language and time zone, which only the app knows.
// Labels only, nothing of the person's data; stored in plain text.
const label = z.string().trim().min(1).max(60);
const validFormat = (locale: string, timeZone: string) => {
  try {
    new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone }).format(0);
    return true;
  } catch {
    return false;
  }
};
export const liveLabelsSchema = z
  .object({
    locale: z.string().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/),
    timeZone: z.string().min(1).max(64),
    focus: z.object({ focus: label, break: label, until: label.refine((s) => s.includes("{time}")), stop: label }).strict(),
    timer: z.object({ label }).strict(),
  })
  .strict()
  .refine((b) => validFormat(b.locale, b.timeZone), { message: "unknown locale or time zone" });
export type LiveLabels = z.infer<typeof liveLabelsSchema>;

// Version 1 (older apps): installationId, platform, name, appVersion,
// pushToken. Version 2 adds relayToken + publicKey (both or neither),
// relayUrl and liveActivityRelayTokens; everything else is ignored as before.
const registration = z
  .object({
    installationId: z.uuid(),
    platform: z.enum(["ios", "android"]),
    name: z.string().trim().max(80).default(""),
    appVersion: z.string().trim().max(40).default(""),
    pushToken: expoToken.nullable().optional(),
    relayToken: relayTokenSchema.nullable().optional(),
    // The relay the token is from; must be this instance's relay (else the
    // relay part is left out and the answer names the right one).
    relayUrl: z.string().max(300).nullable().optional(),
    // base64url of the 32-byte X25519 public key, without padding.
    publicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/).nullable().optional(),
    liveActivityRelayTokens: liveTokens.nullable().optional(),
    // The texts of the app's Live Activity views (above); an invalid one is
    // left out rather than refusing the registration.
    liveActivityLabels: z.unknown().optional(),
    // "Approve" on a push notification (docs/specs/workflows.md §11.8):
    // base64url of SHA-256 of the installation's confirmation secret, which
    // the phone keeps behind Face ID / Touch ID / the fingerprint. Only from
    // the web view (the session cookie): a device token alone never sets it.
    approvalKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/).nullable().optional(),
    // Version 3 (multi-profile apps): false keeps the installation for the
    // summary and widgets without notifications (its profile is not the
    // active one); missing means true, as before.
    push: z.boolean().optional(),
    // The widget push registration (iOS 26): missing keeps the one stored
    // for this installation, null removes it. Android (#1147):
    // `{ platform: "android" }` switches widget pushes on through this
    // registration's relay token (relayToken, if sent, must be that one).
    widgetPush: z
      .union([
        z.object({ platform: z.literal("ios").optional(), relayToken: relayTokenSchema, relayUrl: z.string().max(300).nullable().optional() }).strict(),
        z.object({ platform: z.literal("android"), relayToken: relayTokenSchema.optional(), relayUrl: z.string().max(300).nullable().optional() }).strict(),
      ])
      .nullable()
      .optional(),
    // A share token for the app's share extension (#955,
    // modules/mobile/mobile-chat-share.ts): sharing into a conversation only. Only from
    // the web view (the session); a new registration makes a new one.
    shareToken: z.boolean().optional(),
  })
  .refine((b) => !b.relayToken === !b.publicKey, { message: "relayToken and publicKey belong together" });

const relayAad = relayTokenAad,
  liveAad = liveTokenAad;
export const openLiveToken = (deviceId: string, kind: LiveActivityKind, sealed: string) => openSecret(sealed, liveAad(deviceId, kind));
// widgetTokenAad and openWidgetToken: ./widget-token.ts, re-exported above.

// The widget push registration of an installation (null removes it).
async function storeWidgetToken(deviceId: string, token: string | null) {
  await orm.delete(widgets).where(eq(widgets.device_id, deviceId));
  if (!token) return;
  // The phone has one widget token for all its profiles: the same token
  // may stand at several installations (modules/mobile/widget-push.ts sends it once).
  await orm
    .insert(widgets)
    .values({ device_id: deviceId, relay_token: sealSecret(token, widgetTokenAad(deviceId)), token_hash: hashToken(token), created_at: Date.now() });
}
const hasWidgetPush = async (deviceId: string) =>
  (await orm.select({ one: sql`1` }).from(widgets).where(eq(widgets.device_id, deviceId)).limit(1)).length > 0;

// What the app needs to register with the relay: which relay, and the
// instance origin it signs as (the "instance" of the relay registration).
export function pushRelayInfo() {
  const config = relayConfig();
  if (!mobilePushEnabled() || !config.enabled) return null;
  return { version: 1 as const, url: config.relay, instance: config.instance };
}

const parseLabels = (value: Parameters<typeof liveLabelsSchema.safeParse>[0]): LiveLabels | null => {
  const parsed = liveLabelsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

async function storeLiveToken(deviceId: string, kind: LiveActivityKind, token: string | null, labels: LiveLabels | null) {
  await orm.delete(lives).where(and(eq(lives.device_id, deviceId), eq(lives.kind, kind)));
  if (!token) return;
  const tokenHash = hashToken(token);
  // An activity token belongs to one installation (another account on the phone before).
  await orm.delete(lives).where(eq(lives.token_hash, tokenHash));
  await orm.insert(lives).values({
    device_id: deviceId,
    kind,
    relay_token: sealSecret(token, liveAad(deviceId, kind)),
    token_hash: tokenHash,
    created_at: Date.now(),
    labels: labels ? JSON.stringify(labels) : null,
  });
}
const liveKinds = async (deviceId: string) =>
  (await orm.select({ kind: sql<LiveActivityKind>`${lives.kind}` }).from(lives).where(eq(lives.device_id, deviceId)).orderBy(asc(lives.kind))).map((r) => r.kind);

async function requireSession(user: Identity, sessionToken: string) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  const s = sessionsTable;
  if (!(await orm.select({ token: s.token }).from(s).where(and(eq(s.token, sessionToken), eq(s.user_id, user.id), gt(s.expires, Date.now()))).limit(1)).length)
    throw new HttpError(401, "Sitzung abgelaufen.");
}

// Registers (or renews) this installation for the signed-in session and
// returns a fresh device token; the previous one stops working.
export async function registerMobileDevice(user: Identity, sessionToken: string, input: Parameters<typeof registration.parse>[0]) {
  return await transaction(async () => {
    await requireSession(user, sessionToken);
    const b = registration.parse(input);
    if (b.publicKey && !validDeviceKey(b.publicKey)) throw new HttpError(400, "Ungültiger Push-Schlüssel.");
    const relay = pushRelayInfo();
    // The relay part counts only for this instance's relay.
    const relayMatches = !!relay && (!b.relayUrl || strictOrigin(b.relayUrl) === relay.url);
    // A person's apps are counted and registered one at a time.
    await lockFor(`mobile-devices:${user.id}`);
    const existing = await installation(user.id, b.installationId);
    // The widget push registration outlives a renewal unless the app sends
    // its own (re-sealed for the new entry below).
    let keptWidgetToken: string | null = null;
    let keptWidgetPush = false;
    if (existing && b.widgetPush === undefined) {
      const [stored] = await orm.select({ relay_token: widgets.relay_token }).from(widgets).where(eq(widgets.device_id, existing.id)).limit(1);
      keptWidgetPush = !!stored;
      if (stored)
        try {
          keptWidgetToken = openWidgetToken(existing.id, stored.relay_token);
        } catch {}
    }
    if (
      !existing &&
      Number((await orm.select({ n: sql<number>`count(*)` }).from(devices).where(eq(devices.user_id, user.id)))[0]?.n || 0) >= MAX_DEVICES
    )
      throw new HttpError(429, "Höchstens 20 Apps pro Konto.");
    if (existing) await removeDevice(existing);
    const deviceId = id();
    const withRelay = relayMatches && !!b.relayToken && !!b.publicKey;
    let subscription: string | null = null;
    if ((b.pushToken || withRelay) && mobilePushEnabled()) {
      // Expo stays the fallback when the relay refuses the device (modules/notifications/push.ts).
      const endpoint = b.pushToken ? `${EXPO_ENDPOINT}${b.pushToken}` : `${RELAY_ENDPOINT}${deviceId}`;
      // A phone signed in with another account before: its pushes now go here.
      await orm.delete(pushSubscriptionsTable).where(eq(pushSubscriptionsTable.endpoint, endpoint));
      subscription = id();
      await orm.insert(pushSubscriptionsTable).values({ id: subscription, user_id: user.id, session_token: sessionToken, endpoint, p256dh: "", auth: "" });
    }
    const token = `fpd_${randomBytes(30).toString("base64url")}`;
    const shareToken = b.shareToken ? `fps_${randomBytes(30).toString("base64url")}` : null;
    const now = Date.now();
    await orm.insert(devices).values({
      id: deviceId,
      user_id: user.id,
      installation_id: b.installationId,
      session_token: sessionToken,
      platform: b.platform,
      name: b.name,
      app_version: b.appVersion,
      token_hash: hashToken(token),
      push_subscription_id: subscription,
      created_at: now,
      last_seen_at: now,
      approval_key: b.approvalKey ?? null,
      push_enabled: b.push === false ? 0 : 1,
      share_token_hash: shareToken ? hashToken(shareToken) : null,
    });
    if (withRelay && subscription) {
      const relayHash = hashToken(b.relayToken!);
      // A phone signed in with another account before: its pushes now go here.
      await orm.delete(mobilePushRelayTable).where(eq(mobilePushRelayTable.token_hash, relayHash));
      await orm
        .insert(mobilePushRelayTable)
        .values({ device_id: deviceId, relay_token: sealSecret(b.relayToken!, relayAad(deviceId)), token_hash: relayHash, public_key: b.publicKey!, created_at: now });
    }
    // Live Activities need no notification permission, only the relay.
    if (relayMatches && b.liveActivityRelayTokens) {
      const labels = parseLabels(b.liveActivityLabels);
      for (const kind of LIVE_ACTIVITY_KINDS) {
        const value = b.liveActivityRelayTokens[kind];
        if (value) await storeLiveToken(deviceId, kind, value, labels);
      }
    }
    // Widget pushes need no notification permission, only the relay. On
    // Android they go through this registration's relay token (renewed
    // with it), on iOS through WidgetKit's own.
    const wp = b.widgetPush;
    const widgetToken =
      b.platform === "android"
        ? (wp === undefined ? keptWidgetPush : wp?.platform === "android" && (!wp.relayToken || wp.relayToken === b.relayToken)) && withRelay && subscription
          ? b.relayToken!
          : null
        : wp === undefined
          ? keptWidgetToken
          : wp && wp.platform !== "android" && relay && (!wp.relayUrl || strictOrigin(wp.relayUrl) === relay.url)
            ? wp.relayToken
            : null;
    if (widgetToken) await storeWidgetToken(deviceId, widgetToken);
    return {
      deviceToken: token,
      // Only when asked for (`shareToken: true`).
      ...(!!shareToken && { shareToken }),
      push: !!subscription,
      // Whether this installation gets notifications (false: `push: false`,
      // its profile is not the active one – summary and widgets only).
      pushEnabled: b.push !== false,
      // Whether the instance sends widget pushes to it (iOS 26).
      widgetPush: !!widgetToken,
      // Whether notifications go through the relay, end-to-end encrypted.
      relay: withRelay && !!subscription,
      liveActivities: await liveKinds(deviceId),
      // Whether "Approve" on push notifications can be confirmed on this
      // installation (its confirmation key was registered, §11.8).
      approvals: !!b.approvalKey,
    };
  }, user);
}

// A Live Activity started (or ended) on the phone after the registration:
// its relay token (platform "ios-liveactivity" at the relay), or null.
const liveInput = z
  .object({ kind: z.enum(LIVE_ACTIVITY_KINDS), relayToken: relayTokenSchema.nullable(), relayUrl: z.string().max(300).nullable().optional(), labels: z.unknown().optional() })
  .strict();
// The installation behind "Bearer fpd_…" while its session lives; 401 otherwise.
async function requireDevice(authorization: string | null) {
  const tokenHash = deviceTokenHash(authorization);
  const s = sessionsTable,
    u = usersTable;
  const device = tokenHash
    ? (
        await orm
          .select({ id: devices.id, user_id: devices.user_id, platform: devices.platform, push_enabled: devices.push_enabled })
          .from(devices)
          .innerJoin(s, eq(s.token, devices.session_token))
          .innerJoin(u, eq(u.id, devices.user_id))
          .where(and(eq(devices.token_hash, tokenHash), gt(s.expires, Date.now()), eq(u.disabled, 0)))
          .limit(1)
      )[0]
    : undefined;
  if (!device) throw new HttpError(401, "Bitte melde dich an.");
  return device;
}
// Writes for the installation behind the device token, in one transaction
// with a fresh look at it: the app renews its registration (which replaces
// the entry, registerMobileDevice) or signs out while it sends a widget or
// Live Activity token with the previous device token. Checked only before,
// the entry could be gone by the time its token was written – "FOREIGN KEY
// constraint failed", a 500. Now the stale token gets the 401 of a
// signed-out one (the app registers again and sends it with the new one).
// The lock is the one of the registration (PostgreSQL; SQLite has one
// writer anyway).
async function withDevice<T>(device: { user_id: string }, authorization: string | null, work: (device: Awaited<ReturnType<typeof requireDevice>>) => Promise<T>) {
  return await transaction(async () => {
    await lockFor(`mobile-devices:${device.user_id}`);
    return await work(await requireDevice(authorization));
  });
}
export async function setLiveActivityToken(authorization: string | null, input: Parameters<typeof liveInput.parse>[0]) {
  const first = await requireDevice(authorization);
  const b = liveInput.parse(input);
  return await withDevice(first, authorization, async (device) => await liveActivityToken(device, b));
}
async function liveActivityToken(device: { id: string }, b: z.infer<typeof liveInput>) {
  const relay = pushRelayInfo();
  if (b.relayToken && (!relay || (b.relayUrl && strictOrigin(b.relayUrl) !== relay.url))) return { ok: false, liveActivities: await liveKinds(device.id), pushRelay: relay };
  await storeLiveToken(device.id, b.kind, b.relayToken, parseLabels(b.labels));
  return { ok: true, liveActivities: await liveKinds(device.id), pushRelay: relay };
}

// The widget push registration of this installation (iOS 26; platform
// "ios-widgets" at the relay), sent after the registration whenever WidgetKit
// hands the app a new token: { relayToken, relayUrl? }; a null relayToken (or
// DELETE) removes it. A token from another relay is not stored.
//
// Android (#1147): { platform: "android", relayToken?, relayUrl? } switches
// widget pushes on for the installation; they go through its notification
// registration at the relay (an FCM token has one per instance), so the
// installation needs one (registered with relayToken + publicKey), and a
// relayToken sent along must be that one. { platform: "android",
// relayToken: null } (or DELETE) switches them off. Not possible: ok false
// with `reason` – "relay" (no relay, or another one), "registration" (no
// relay registration for notifications, or a different token), "platform"
// (an iPhone's installation).
const widgetInput = z.union([
  z.object({ platform: z.literal("ios").optional(), relayToken: relayTokenSchema.nullable(), relayUrl: z.string().max(300).nullable().optional() }).strict(),
  z.object({ platform: z.literal("android"), relayToken: relayTokenSchema.nullable().optional(), relayUrl: z.string().max(300).nullable().optional() }).strict(),
]);
export async function setWidgetPushToken(authorization: string | null, input: Parameters<typeof widgetInput.parse>[0]) {
  const first = await requireDevice(authorization);
  const b = widgetInput.parse(input);
  return await withDevice(first, authorization, async (device) => await widgetPushToken(device, b));
}
async function widgetPushToken(device: { id: string; platform: string }, b: z.infer<typeof widgetInput>) {
  const relay = pushRelayInfo();
  const refused = async (reason: "relay" | "registration" | "platform") => ({ ok: false, widgetPush: await hasWidgetPush(device.id), pushRelay: relay, reason });
  if (b.relayToken === null) {
    await storeWidgetToken(device.id, null);
    return { ok: true, widgetPush: false, pushRelay: relay };
  }
  if (!relay || (b.relayUrl && strictOrigin(b.relayUrl) !== relay.url)) return await refused("relay");
  if (b.platform === "android") {
    if (device.platform !== "android") return await refused("platform");
    const [registered] = await orm
      .select({ relay_token: mobilePushRelayTable.relay_token, token_hash: mobilePushRelayTable.token_hash })
      .from(mobilePushRelayTable)
      .where(eq(mobilePushRelayTable.device_id, device.id))
      .limit(1);
    if (!registered || (b.relayToken && hashToken(b.relayToken) !== registered.token_hash)) return await refused("registration");
    let token: string;
    try {
      token = openSecret(registered.relay_token, relayAad(device.id));
    } catch {
      return await refused("registration");
    }
    await storeWidgetToken(device.id, token);
    return { ok: true, widgetPush: true, pushRelay: relay };
  }
  await storeWidgetToken(device.id, b.relayToken);
  return { ok: true, widgetPush: true, pushRelay: relay };
}

// The app switched profiles: `push: false` for the installation of the
// profile that is no longer active (it keeps summary and widgets),
// `push: true` for the active one. Nothing else changes.
const deviceInput = z.object({ push: z.boolean() }).strict();
export async function setDevicePush(authorization: string | null, input: Parameters<typeof deviceInput.parse>[0]) {
  const device = await requireDevice(authorization);
  const b = deviceInput.parse(input);
  await orm.update(devices).set({ push_enabled: b.push ? 1 : 0 }).where(eq(devices.id, device.id));
  // Notifications that waited for it while it was off stay unsent.
  const p = pushDeliveriesTable;
  if (!b.push)
    await orm
      .delete(p)
      .where(
        and(
          isNull(p.delivered_at),
          inArray(p.subscription_id, orm.select({ id: devices.push_subscription_id }).from(devices).where(and(eq(devices.id, device.id), isNotNull(devices.push_subscription_id)))),
        ),
      );
  return { ok: true, pushEnabled: b.push, widgetPush: await hasWidgetPush(device.id) };
}

const installationKey = z.uuid();
export async function unregisterMobileDevice(user: Identity, installationId: Parameters<typeof installationKey.parse>[0]) {
  refuseReadToken(user);
  const device = await installation(user.id, installationKey.parse(installationId));
  if (device) await removeDevice(device);
  return { ok: true };
}

// An installation of a person, and removing one with its push subscription.
type StoredDevice = { id: string; push_subscription_id: string | null };
async function installation(userId: string, installationId: string): Promise<StoredDevice | undefined> {
  const [device] = await orm
    .select({ id: devices.id, push_subscription_id: devices.push_subscription_id })
    .from(devices)
    .where(and(eq(devices.user_id, userId), eq(devices.installation_id, installationId)))
    .limit(1);
  return device;
}
async function removeDevice(device: StoredDevice) {
  if (device.push_subscription_id) await orm.delete(pushSubscriptionsTable).where(eq(pushSubscriptionsTable.id, device.push_subscription_id));
  await orm.delete(devices).where(eq(devices.id, device.id));
}

// The app leaves the instance (another server, "forget"): its device token
// alone removes the entry, without the web view's cookie.
export async function unregisterByDeviceToken(header: string | null) {
  const tokenHash = deviceTokenHash(header);
  if (!tokenHash) return false;
  const [device] = await orm
    .select({ id: devices.id, user_id: devices.user_id, session_token: devices.session_token, push_subscription_id: devices.push_subscription_id })
    .from(devices)
    .where(eq(devices.token_hash, tokenHash))
    .limit(1);
  if (!device) return false;
  await removeDevice(device);
  // The app forgets this server: the watches it signed in with that
  // session go too (#1471, modules/mobile/watch-tokens.ts).
  await orm.delete(watchTokensTable).where(and(eq(watchTokensTable.user_id, device.user_id), eq(watchTokensTable.session_token, device.session_token)));
  return true;
}

const studyZone = z.string().max(100);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .optional();

// What the widgets and the Live Activity show. `today` is the phone's date,
// so "due today" means the person's day, not the server's. `zone` (IANA,
// optional) is the phone's time zone for the study day of flashcards.
export async function mobileSummary(user: Identity, todayInput?: Parameters<typeof day.parse>[0], zone?: string | null) {
  const now = new Date();
  const today =
    day.parse(todayInput) ||
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const n = notificationsTable;
  const unread = Number(
    (await orm.select({ n: sql<number>`count(*)` }).from(n).where(and(eq(n.user_id, user.id), isNull(n.read_at), isNull(n.push_only))))[0]?.n || 0,
  );
  // Overdue, today, upcoming, undated – as in the "Tasks" widget with "My
  // tasks": the document tasks and the open records assigned to the person
  // (myRecordTasks, loaded only for the summary).
  const { myRecordTasks } = await import("./mobile-widgets");
  const tasks = sortTasks(
    [
      ...(await openTasksEverywhere(user))
        .filter((t) => t.assigned || t.journal || t.due || t.fromMyPages)
        .map((t) => ({
          due: t.due,
          page: t.title,
          pageId: t.pageId,
          rowId: t.rowId,
          index: t.index,
          text: t.text,
          title: t.title,
          url: `/${pageLocationHash({ pageId: t.pageId, ...(!!t.rowId && { rowId: t.rowId }) })}`,
        })),
      ...(await myRecordTasks(user, () => true, { zone: parseZone(zone) ?? undefined })).map((t) => ({ ...t.order, text: t.text, title: t.page, url: t.url })),
    ],
    today,
  );
  const due = tasks.filter((t) => t.due && t.due <= today);
  // Flashcards (docs/specs/flashcards.md §10.2): only for a person with
  // decks – the field is optional, older apps ignore it.
  const { studyDueEverywhere } = await import("@/modules/study/study-stats");
  const cards = await studyDueEverywhere(user, studyZone.safeParse(zone).data);
  return {
    name: user.name,
    unread,
    tasks: {
      due: due.length,
      overdue: due.filter((t) => t.due! < today).length,
      open: tasks.length,
      items: tasks.slice(0, 8).map((t) => ({
        text: t.text.slice(0, 200),
        page: (t.title || "").slice(0, 120),
        due: t.due,
        url: t.url,
      })),
    },
    timer: await runningTimer(user),
    // deck: the one with the most left (the widget names it); remindAt: the
    // daily reminder, for the app's own reminder without push.
    ...(!!cards.decks.length && { study: { due: cards.due, new: cards.new, streak: cards.streak, deck: (cards.decks.find((d) => d.new + d.learning + d.review > 0)?.title || "").slice(0, 80), remindAt: cards.remindAt } }),
    today,
    at: Date.now(),
    // The person administers the instance: the app also shows the
    // administrators' widgets (GET /api/mobile/admin-summary).
    admin: !user.demo && user.groups.includes(adminGroup()),
  };
}

// The person's running timer (time tracking), if they may still see it.
async function runningTimer(user: Identity) {
  const t = timeEntriesTable;
  const [entry] = await orm
    .select({ page_id: t.page_id, row_id: t.row_id, start: t.start })
    .from(t)
    .where(and(eq(t.user_id, user.id), runningTimeEntries()))
    .orderBy(desc(t.start))
    .limit(1);
  if (!entry) return null;
  // Raw: the whole page row is read as a Page for pageRole().
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", entry.page_id);
  if (!page || !(await pageRole(user, page)) || (await hiddenRowIds(user, page)).has(entry.row_id)) return null;
  const [row] = await orm.select({ cells: rowsTable.cells }).from(rowsTable).where(and(eq(rowsTable.id, entry.row_id), eq(rowsTable.page_id, page.id))).limit(1);
  if (!row) return null;
  const [database] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, page.id)).limit(1);
  const fields: Field[] = JSON.parse(database?.fields || "[]");
  const cells: Row["cells"] = JSON.parse(row.cells);
  return {
    start: entry.start,
    title: (fields[0] && cellText(cells[fields[0].id]).slice(0, 120)) || "",
    database: (page.title || "").slice(0, 120),
    url: `/${pageLocationHash({ pageId: page.id, rowId: entry.row_id })}`,
  };
}

// The installations of a person, for the profile settings.
export async function listMobileDevices(user: Identity) {
  const r = mobilePushRelayTable;
  return await orm
    .select({
      installation_id: devices.installation_id,
      platform: devices.platform,
      name: devices.name,
      app_version: devices.app_version,
      created_at: devices.created_at,
      last_seen_at: devices.last_seen_at,
      push: sql<number>`(${devices.push_subscription_id} is not null)`,
      relay: sql<number>`exists(select 1 from ${r} where ${r.device_id} = "mobile_devices"."id")`,
      push_enabled: devices.push_enabled,
      widget_push: sql<number>`exists(select 1 from ${widgets} where ${widgets.device_id} = "mobile_devices"."id")`,
    })
    .from(devices)
    .where(eq(devices.user_id, user.id))
    .orderBy(desc(devices.last_seen_at));
}
