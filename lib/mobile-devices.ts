// The apps for iPhone, iPad and Android (flowplan-app). After signing in, the
// app registers its installation from inside its web view (same origin, the
// session cookie). The entry is bound to that session: signing out, ending
// the session in the settings or a deleted account removes it; the device
// token works while the session lives, and using it keeps a remembered
// session alive. Signing in again on the device moves the entry over to the
// new session (carryOverSession in lib/auth.ts).
//
// - Push: the app's push registration becomes a push subscription, so
//   notifications reach it through the same queue, preferences and session
//   checks as Web Push (lib/push.ts). Apps since the push relay send a relay
//   token and their X25519 public key (lib/push-relay.ts): notifications go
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
// - Widget pushes (iOS 26, lib/widget-push.ts): the relay token of the
//   app's widget push registration (platform "ios-widgets" at the relay);
//   when something the widgets show changes, the instance tells iOS to
//   reload them (no content). Android (#1147): the installation's own
//   notification registration at the relay carries them (a background
//   message, lib/widget-push.ts); the app only switches them on.
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { recordTitle } from "./record-title";
import { all, id, lockFor, one, run, transaction } from "./db";
import { adminGroup, HttpError, refuseReadToken, touchSession } from "./auth";
import { openTasksEverywhere } from "./doc-tasks";
import { sortTasks } from "./task-order";
import { pageLocationHash } from "./page-location";
import { pageRole } from "./permissions";
import { EXPO_ENDPOINT, RELAY_ENDPOINT } from "./push";
import { openSecret, sealSecret } from "./secret-box";
import { liveTokenAad, relayConfig, relayTokenAad, relayTokenSchema, strictOrigin, validDeviceKey } from "./push-relay";
import { hiddenRowIds } from "./row-access";
import type { Field, Identity, Page, User } from "./types";
import { parseZone } from "./person-day";

const MAX_DEVICES = 20;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

// Push to the apps goes through Expo's push service (exp.host), which hands
// it to Apple and Google. MOBILE_PUSH=off switches it off for an instance.
export const mobilePushEnabled = () => !/^(0|off|false|no)$/i.test(process.env.MOBILE_PUSH || "");
const expoToken = z.string().regex(/^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/);

// The Live Activities whose state the instance changes itself and pushes
// (lib/live-activity-push.ts).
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
    // lib/mobile-chat-share.ts): sharing into a conversation only. Only from
    // the web view (the session); a new registration makes a new one.
    shareToken: z.boolean().optional(),
  })
  .refine((b) => !b.relayToken === !b.publicKey, { message: "relayToken and publicKey belong together" });

const relayAad = relayTokenAad,
  liveAad = liveTokenAad;
export const openLiveToken = (deviceId: string, kind: LiveActivityKind, sealed: string) => openSecret(sealed, liveAad(deviceId, kind));
export const widgetTokenAad = (deviceId: string) => `push-widgets:${deviceId}`;
export const openWidgetToken = (deviceId: string, sealed: string) => openSecret(sealed, widgetTokenAad(deviceId));

// The widget push registration of an installation (null removes it).
async function storeWidgetToken(deviceId: string, token: string | null) {
  await run("DELETE FROM mobile_widget_push WHERE device_id=?", deviceId);
  if (!token) return;
  // The phone has one widget token for all its profiles: the same token
  // may stand at several installations (lib/widget-push.ts sends it once).
  await run(
    "INSERT INTO mobile_widget_push(device_id,relay_token,token_hash,created_at) VALUES(?,?,?,?)",
    deviceId,
    sealSecret(token, widgetTokenAad(deviceId)),
    hashToken(token),
    Date.now(),
  );
}
const hasWidgetPush = async (deviceId: string) => !!(await one("SELECT 1 FROM mobile_widget_push WHERE device_id=?", deviceId));

// What the app needs to register with the relay: which relay, and the
// instance origin it signs as (the "instance" of the relay registration).
export function pushRelayInfo() {
  const config = relayConfig();
  if (!mobilePushEnabled() || !config.enabled) return null;
  return { version: 1 as const, url: config.relay, instance: config.instance };
}

const parseLabels = (value: unknown): LiveLabels | null => {
  const parsed = liveLabelsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

async function storeLiveToken(deviceId: string, kind: LiveActivityKind, token: string | null, labels: LiveLabels | null) {
  await run("DELETE FROM mobile_live_activities WHERE device_id=? AND kind=?", deviceId, kind);
  if (!token) return;
  const tokenHash = hashToken(token);
  // An activity token belongs to one installation (another account on the phone before).
  await run("DELETE FROM mobile_live_activities WHERE token_hash=?", tokenHash);
  await run(
    "INSERT INTO mobile_live_activities(device_id,kind,relay_token,token_hash,created_at,labels) VALUES(?,?,?,?,?,?)",
    deviceId,
    kind,
    sealSecret(token, liveAad(deviceId, kind)),
    tokenHash,
    Date.now(),
    labels ? JSON.stringify(labels) : null,
  );
}
const liveKinds = async (deviceId: string) =>
  (await all<{ kind: LiveActivityKind }>("SELECT kind FROM mobile_live_activities WHERE device_id=? ORDER BY kind", deviceId)).map((r) => r.kind);

async function requireSession(user: Identity, sessionToken: string) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
  if (!(await one("SELECT token FROM sessions WHERE token=? AND user_id=? AND expires>?", sessionToken, user.id, Date.now())))
    throw new HttpError(401, "Sitzung abgelaufen.");
}

// Registers (or renews) this installation for the signed-in session and
// returns a fresh device token; the previous one stops working.
export async function registerMobileDevice(user: Identity, sessionToken: string, input: unknown) {
  return await transaction(async () => {
    await requireSession(user, sessionToken);
    const b = registration.parse(input);
    if (b.publicKey && !validDeviceKey(b.publicKey)) throw new HttpError(400, "Ungültiger Push-Schlüssel.");
    const relay = pushRelayInfo();
    // The relay part counts only for this instance's relay.
    const relayMatches = !!relay && (!b.relayUrl || strictOrigin(b.relayUrl) === relay.url);
    // A person's apps are counted and registered one at a time.
    await lockFor(`mobile-devices:${user.id}`);
    const existing = await one<{ id: string; push_subscription_id: string | null }>(
      "SELECT id,push_subscription_id FROM mobile_devices WHERE user_id=? AND installation_id=?",
      user.id,
      b.installationId,
    );
    // The widget push registration outlives a renewal unless the app sends
    // its own (re-sealed for the new entry below).
    let keptWidgetToken: string | null = null;
    let keptWidgetPush = false;
    if (existing && b.widgetPush === undefined) {
      const stored = await one<{ relay_token: string }>("SELECT relay_token FROM mobile_widget_push WHERE device_id=?", existing.id);
      keptWidgetPush = !!stored;
      if (stored)
        try {
          keptWidgetToken = openWidgetToken(existing.id, stored.relay_token);
        } catch {}
    }
    if (
      !existing &&
      Number((await one<{ n: number }>("SELECT COUNT(*) n FROM mobile_devices WHERE user_id=?", user.id))?.n || 0) >= MAX_DEVICES
    )
      throw new HttpError(429, "Höchstens 20 Apps pro Konto.");
    if (existing) {
      if (existing.push_subscription_id) await run("DELETE FROM push_subscriptions WHERE id=?", existing.push_subscription_id);
      await run("DELETE FROM mobile_devices WHERE id=?", existing.id);
    }
    const deviceId = id();
    const withRelay = relayMatches && !!b.relayToken && !!b.publicKey;
    let subscription: string | null = null;
    if ((b.pushToken || withRelay) && mobilePushEnabled()) {
      // Expo stays the fallback when the relay refuses the device (lib/push.ts).
      const endpoint = b.pushToken ? `${EXPO_ENDPOINT}${b.pushToken}` : `${RELAY_ENDPOINT}${deviceId}`;
      // A phone signed in with another account before: its pushes now go here.
      await run("DELETE FROM push_subscriptions WHERE endpoint=?", endpoint);
      subscription = id();
      await run(
        "INSERT INTO push_subscriptions(id,user_id,session_token,endpoint,p256dh,auth) VALUES(?,?,?,?,?,?)",
        subscription,
        user.id,
        sessionToken,
        endpoint,
        "",
        "",
      );
    }
    const token = `fpd_${randomBytes(30).toString("base64url")}`;
    const shareToken = b.shareToken ? `fps_${randomBytes(30).toString("base64url")}` : null;
    const now = Date.now();
    await run(
      "INSERT INTO mobile_devices(id,user_id,installation_id,session_token,platform,name,app_version,token_hash,push_subscription_id,created_at,last_seen_at,approval_key,push_enabled,share_token_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      deviceId,
      user.id,
      b.installationId,
      sessionToken,
      b.platform,
      b.name,
      b.appVersion,
      hashToken(token),
      subscription,
      now,
      now,
      b.approvalKey ?? null,
      b.push === false ? 0 : 1,
      shareToken ? hashToken(shareToken) : null,
    );
    if (withRelay && subscription) {
      const relayHash = hashToken(b.relayToken!);
      // A phone signed in with another account before: its pushes now go here.
      await run("DELETE FROM mobile_push_relay WHERE token_hash=?", relayHash);
      await run(
        "INSERT INTO mobile_push_relay(device_id,relay_token,token_hash,public_key,created_at) VALUES(?,?,?,?,?)",
        deviceId,
        sealSecret(b.relayToken!, relayAad(deviceId)),
        relayHash,
        b.publicKey!,
        now,
      );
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
      ...(shareToken ? { shareToken } : {}),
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
  const match = authorization?.match(/^Bearer\s+(fpd_[A-Za-z0-9_-]{20,80})$/);
  const device = match
    ? (await one<{ id: string; user_id: string; platform: string; push_enabled: number }>(
        "SELECT d.id,d.user_id,d.platform,d.push_enabled FROM mobile_devices d JOIN sessions s ON s.token=d.session_token JOIN users u ON u.id=d.user_id WHERE d.token_hash=? AND s.expires>? AND u.disabled=0",
        hashToken(match[1]),
        Date.now(),
      ))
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
export async function setLiveActivityToken(authorization: string | null, input: unknown) {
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
export async function setWidgetPushToken(authorization: string | null, input: unknown) {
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
    const registered = await one<{ relay_token: string; token_hash: string }>("SELECT relay_token,token_hash FROM mobile_push_relay WHERE device_id=?", device.id);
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
export async function setDevicePush(authorization: string | null, input: unknown) {
  const device = await requireDevice(authorization);
  const b = deviceInput.parse(input);
  await run("UPDATE mobile_devices SET push_enabled=? WHERE id=?", b.push ? 1 : 0, device.id);
  // Notifications that waited for it while it was off stay unsent.
  if (!b.push)
    await run(
      "DELETE FROM push_deliveries WHERE delivered_at IS NULL AND subscription_id IN (SELECT push_subscription_id FROM mobile_devices WHERE id=? AND push_subscription_id IS NOT NULL)",
      device.id,
    );
  return { ok: true, pushEnabled: b.push, widgetPush: await hasWidgetPush(device.id) };
}

// The person behind a device, with the rights of its session, for work in
// the background (Live Activity pushes); null once the session ended.
export async function deviceIdentity(deviceId: string): Promise<Identity | null> {
  const row = await one<User & { groups_json: string }>(
    `SELECT u.*,s.groups_json FROM mobile_devices d JOIN users u ON u.id=d.user_id JOIN sessions s ON s.token=d.session_token
     WHERE d.id=? AND s.expires>? AND u.disabled=0`,
    deviceId,
    Date.now(),
  );
  if (!row) return null;
  let groups: string[] = [];
  try {
    groups = JSON.parse(row.groups_json);
  } catch {}
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    disabled: row.disabled,
    created_at: row.created_at,
    avatar: row.avatar,
    demo_until: row.demo_until ?? null,
    demo: !!row.demo_until,
    groups,
    isAdmin: false,
    apiScope: "read",
  };
}

export async function unregisterMobileDevice(user: Identity, installationId: unknown) {
  refuseReadToken(user);
  const device = await one<{ id: string; push_subscription_id: string | null }>(
    "SELECT id,push_subscription_id FROM mobile_devices WHERE user_id=? AND installation_id=?",
    user.id,
    z.uuid().parse(installationId),
  );
  if (device) {
    if (device.push_subscription_id) await run("DELETE FROM push_subscriptions WHERE id=?", device.push_subscription_id);
    await run("DELETE FROM mobile_devices WHERE id=?", device.id);
  }
  return { ok: true };
}

// The app leaves the instance (another server, "forget"): its device token
// alone removes the entry, without the web view's cookie.
export async function unregisterByDeviceToken(header: string | null) {
  const match = header?.match(/^Bearer\s+(fpd_[A-Za-z0-9_-]{20,80})$/);
  if (!match) return false;
  const device = await one<{ id: string; user_id: string; session_token: string; push_subscription_id: string | null }>(
    "SELECT id,user_id,session_token,push_subscription_id FROM mobile_devices WHERE token_hash=?",
    hashToken(match[1]),
  );
  if (!device) return false;
  if (device.push_subscription_id) await run("DELETE FROM push_subscriptions WHERE id=?", device.push_subscription_id);
  await run("DELETE FROM mobile_devices WHERE id=?", device.id);
  // The app forgets this server: the watches it signed in with that
  // session go too (#1471, lib/watch-tokens.ts).
  await run("DELETE FROM watch_tokens WHERE user_id=? AND session_token=?", device.user_id, device.session_token);
  return true;
}

// The installation behind "Authorization: Bearer fpd_…" and its person,
// while their session lasts. `lastSeenAt` is the time before this request.
export type MobileDevice = { id: string; platform: string; lastSeenAt: number; createdAt: number; approvalKey: string | null };
export async function deviceFromToken(header: string | null): Promise<{ user: Identity; device: MobileDevice } | null> {
  const match = header?.match(/^Bearer\s+(fpd_[A-Za-z0-9_-]{20,80})$/);
  if (!match) return null;
  const now = Date.now();
  const row = await one<User & { device_id: string; device_platform: string; device_created: number; approval_key: string | null; last_seen_at: number; groups_json: string; session_token: string; expires: number; session_created: number | null; remember: number; sso: number; app: number; last_seen: number | null }>(
    `SELECT u.*,d.id device_id,d.platform device_platform,d.created_at device_created,d.approval_key,d.last_seen_at,d.session_token,s.groups_json,s.expires,s.created_at session_created,s.remember,s.sso,s.app,s.last_seen FROM mobile_devices d
       JOIN users u ON u.id=d.user_id JOIN sessions s ON s.token=d.session_token
     WHERE d.token_hash=? AND s.expires>? AND u.disabled=0`,
    hashToken(match[1]),
    now,
  );
  if (!row) return null;
  if (now - row.last_seen_at > 60_000) await run("UPDATE mobile_devices SET last_seen_at=? WHERE id=?", now, row.device_id);
  // The widgets are the app in the background: they keep its session alive
  // like the app's web view does (a remembered session slides, never beyond
  // its maximum).
  await touchSession(
    { token: row.session_token, expires: row.expires, created_at: row.session_created, remember: row.remember, sso: row.sso, app: row.app, last_seen: row.last_seen, demo_until: row.demo_until },
    now,
  );
  let groups: string[] = [];
  try {
    groups = JSON.parse(row.groups_json);
  } catch {}
  return {
    user: {
      id: row.id,
      name: row.name,
      email: row.email,
      disabled: row.disabled,
      created_at: row.created_at,
      avatar: row.avatar,
      demo_until: row.demo_until ?? null,
      demo: !!row.demo_until,
      groups,
      // Rights stay those of the person; administration never comes along.
      isAdmin: false,
      apiScope: "read",
    },
    device: { id: row.device_id, platform: row.device_platform, lastSeenAt: row.last_seen_at, createdAt: row.device_created, approvalKey: row.approval_key },
  };
}

// The person behind "Authorization: Bearer fpd_…", while their session lasts.
export async function identityFromDeviceToken(header: string | null): Promise<Identity | null> {
  return (await deviceFromToken(header))?.user ?? null;
}

const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .optional();

// What the widgets and the Live Activity show. `today` is the phone's date,
// so "due today" means the person's day, not the server's. `zone` (IANA,
// optional) is the phone's time zone for the study day of flashcards.
export async function mobileSummary(user: Identity, todayInput?: unknown, zone?: string | null) {
  const now = new Date();
  const today =
    day.parse(todayInput) ||
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const unread = Number(
    (await one<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read_at IS NULL AND push_only IS NULL", user.id))?.n || 0,
  );
  // Overdue, today, upcoming, undated – as in the "Tasks" widget with "My
  // tasks": the document tasks and the open records assigned to the person
  // (myRecordTasks, loaded when used: lib/mobile-widgets.ts imports this file).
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
          url: `/${pageLocationHash({ pageId: t.pageId, ...(t.rowId ? { rowId: t.rowId } : {}) })}`,
        })),
      ...(await myRecordTasks(user, () => true, { zone: parseZone(zone) ?? undefined })).map((t) => ({ ...t.order, text: t.text, title: t.page, url: t.url })),
    ],
    today,
  );
  const due = tasks.filter((t) => t.due && t.due <= today);
  // Flashcards (docs/specs/flashcards.md §10.2): only for a person with
  // decks – the field is optional, older apps ignore it.
  const { studyDueEverywhere } = await import("./study-stats");
  const cards = await studyDueEverywhere(user, typeof zone === "string" && zone.length <= 100 ? zone : undefined);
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
    ...(cards.decks.length ? { study: { due: cards.due, new: cards.new, streak: cards.streak, deck: (cards.decks.find((d) => d.new + d.learning + d.review > 0)?.title || "").slice(0, 80), remindAt: cards.remindAt } } : {}),
    today,
    at: Date.now(),
    // The person administers the instance: the app also shows the
    // administrators' widgets (GET /api/mobile/admin-summary).
    admin: !user.demo && user.groups.includes(adminGroup()),
  };
}

// The person's running timer (time tracking), if they may still see it.
async function runningTimer(user: Identity) {
  const entry = await one<{ page_id: string; row_id: string; start: number }>(
    `SELECT page_id,row_id,start FROM time_entries WHERE user_id=? AND "end" IS NULL ORDER BY start DESC LIMIT 1`,
    user.id,
  );
  if (!entry) return null;
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", entry.page_id);
  if (!page || !(await pageRole(user, page)) || (await hiddenRowIds(user, page)).has(entry.row_id)) return null;
  const row = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=? AND page_id=?", entry.row_id, page.id);
  if (!row) return null;
  const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))?.fields || "[]") as Field[];
  const cells = JSON.parse(row.cells) as Record<string, unknown>;
  return {
    start: entry.start,
    title: (await recordTitle(fields, cells, undefined, { reader: user })).slice(0, 120),
    database: (page.title || "").slice(0, 120),
    url: `/${pageLocationHash({ pageId: page.id, rowId: entry.row_id })}`,
  };
}

// The installations of a person, for the profile settings.
export async function listMobileDevices(user: Identity) {
  return await all<{ installation_id: string; platform: string; name: string; app_version: string; created_at: number; last_seen_at: number; push: number; relay: number; push_enabled: number; widget_push: number }>(
    "SELECT installation_id,platform,name,app_version,created_at,last_seen_at,(push_subscription_id IS NOT NULL) push,EXISTS(SELECT 1 FROM mobile_push_relay r WHERE r.device_id=mobile_devices.id) relay,push_enabled,EXISTS(SELECT 1 FROM mobile_widget_push w WHERE w.device_id=mobile_devices.id) widget_push FROM mobile_devices WHERE user_id=? ORDER BY last_seen_at DESC",
    user.id,
  );
}
