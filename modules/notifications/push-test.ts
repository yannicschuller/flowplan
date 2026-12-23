// "Send test notification" in the settings (Settings → Notifications →
// Push): a test to every push target of the signed-in person – Web Push
// subscriptions of their browsers and their app installations, through the
// push relay (end-to-end encrypted) or Expo – with the outcome per target.
//
// The test takes the real way: one row per target in push_tests, sent by
// the push worker (flushPushQueue in modules/notifications/push.ts) with the same senders,
// keys and consequences as every notification, flushed at once; the request
// waits up to ten seconds for the results. No inbox entry is created. A
// test ignores the person's notification settings and quiet hours (it is
// asked for), not the device's own permission or Focus.
//
// Only for oneself (the session's person; never with an API token), five
// tests per person in ten minutes. The answer carries codes, names the
// person gave their devices and the browser kind – never a token, key or
// push address. Administrators also get a line of diagnostics.
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { and, asc, eq, exists, gt, isNull, notLike, or, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { mobileDevicesTable } from "@/modules/platform/db-schema/mobile-devices";
import { pushSubscriptionsTable } from "@/modules/platform/db-schema/push-subscriptions";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { pushTestsTable } from "./db-schema/push-tests";
import { adminGroup } from "@/modules/instance/admin-ids";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { ct } from "@/modules/platform/content-locale";
import { deviceName, shownDevice } from "@/modules/shared/device-name";
import { focusActive } from "./mobile-focus";
import { mobilePushEnabled } from "./push-endpoints";
import { relayConfig } from "./push-relay";
import { relaySetup } from "./push-status";
import { dispatchPush, EXPO_ENDPOINT, RELAY_ENDPOINT } from "./push";
import type { Identity } from "@/modules/shared/types";
import { mapAsync } from "@/modules/shared/each-async";

export const PUSH_TEST_LIMIT = { max: 5, windowMs: 10 * 60_000 };
export const PUSH_TEST_TIMEOUT_MS = 10_000;

const pushTestStatus = z.enum([
  "delivered",
  "pending",
  "push-disabled",
  // An app profile that is not the active one (`push: false`): it shows
  // widgets, notifications go to the active profile.
  "widgets-only",
  "app-push-off",
  "relay-off",
  "relay-unreachable",
  "relay-signature",
  "relay-blocked",
  "relay-rejected",
  "relay-unexpected",
  "relay-upstream",
  // The relay could not fetch this instance's keys (#414).
  "relay-keys",
  "relay-rate-limited",
  "relay-registration",
  "expo-gone",
  "expo-error",
  "web-gone",
  "web-error",
  "web-unreachable",
]);
const pushTestChannel = z.enum(["relay", "expo", "web"]);
const pushTestNote = z.enum(["relay-off", "relay-registration"]);
export type PushTestStatus = z.infer<typeof pushTestStatus>;
export type PushTestTarget = {
  // A key for the list only (the test row's random id), nothing to sign in with.
  key: string;
  kind: "browser" | "app";
  // The browser and system, or the name of the app installation.
  name: string;
  platform: string | null;
  // The push service of a browser: apple, google, mozilla, microsoft.
  service: string | null;
  // This browser (the session that asked).
  current: boolean;
  channel: z.infer<typeof pushTestChannel> | null;
  status: PushTestStatus;
  // HTTP status, Expo's error name, a relay reason, seconds to wait.
  detail: string | null;
  // The app went through Expo because the relay is off or refused it.
  note: z.infer<typeof pushTestNote> | null;
  // A Focus with a Flowplan filter is on for this device.
  focus: boolean;
};
export type PushTestReport = {
  targets: PushTestTarget[];
  // instance: this instance's public origin as the relay knows it.
  relay: { enabled: boolean; reason: "off" | "relay-url" | "instance-url" | null; instance: string | null };
  diagnostics?: { relayUrl: string | null; wellKnown: boolean; instance: string | null; mobilePush: boolean };
};

const serviceOf = (endpoint: string) => {
  let host = "";
  try {
    host = new URL(endpoint).hostname;
  } catch {}
  return host === "web.push.apple.com" ? "apple" : host === "fcm.googleapis.com" ? "google" : host.endsWith(".mozilla.com") ? "mozilla" : host.endsWith(".notify.windows.com") ? "microsoft" : null;
};
const browserLabel = (agent: string) => {
  const d = deviceName(agent || "");
  return [shownDevice(d.app) || d.browser, d.system].filter(Boolean).join(" · ");
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type PushTestOptions = {
  // Sends what is queued (default: the push worker, modules/notifications/push.ts).
  flush?: () => Promise<void>;
  timeoutMs?: number;
};

export async function sendTestPush(user: Identity, sessionToken: string, options: PushTestOptions = {}): Promise<PushTestReport> {
  if (user.apiScope) throw new HttpError(403, ct("Mit einem API-Token nicht erlaubt.", "Not allowed with an API token."));
  const se = sessionsTable,
    ps = pushSubscriptionsTable,
    md = mobileDevicesTable,
    pt = pushTestsTable;
  if (!(await orm.select({ one: sql`1` }).from(se).where(and(eq(se.token, sessionToken), eq(se.user_id, user.id), gt(se.expires, Date.now()))).limit(1)).length)
    throw new HttpError(401, ct("Sitzung abgelaufen.", "Session expired."));
  if (!allow(`push-test:${user.id}`, PUSH_TEST_LIMIT.max, PUSH_TEST_LIMIT.windowMs))
    throw new HttpError(429, ct("Höchstens 5 Testbenachrichtigungen in 10 Minuten. Bitte warte kurz.", "At most 5 test notifications in 10 minutes. Please wait a moment."));
  const now = Date.now();
  const runId = randomUUID();
  const relay = relayConfig();
  const mobilePush = mobilePushEnabled();
  type Pending = Omit<PushTestTarget, "status" | "channel" | "detail" | "note"> & { subscription: string | null; status?: PushTestStatus };
  const targets: Pending[] = [];

  // Browsers (Web Push) of live sessions.
  for (const s of await orm
    .select({ id: ps.id, endpoint: ps.endpoint, session_token: ps.session_token, agent: se.agent })
    .from(ps)
    .innerJoin(se, eq(se.token, ps.session_token))
    .where(and(eq(ps.user_id, user.id), gt(se.expires, now), notLike(ps.endpoint, `${EXPO_ENDPOINT}%`), notLike(ps.endpoint, `${RELAY_ENDPOINT}%`)))
    .orderBy(asc(ps.created_at)))
    targets.push({
      key: randomUUID(),
      kind: "browser",
      name: browserLabel(s.agent || ""),
      platform: null,
      service: serviceOf(s.endpoint),
      current: s.session_token === sessionToken,
      focus: false,
      subscription: s.id,
    });
  // App installations, also those without push (permission not given).
  for (const d of await orm
    .select({ id: md.id, name: md.name, platform: md.platform, push_subscription_id: ps.id, push_enabled: md.push_enabled })
    .from(md)
    .innerJoin(se, eq(se.token, md.session_token))
    .leftJoin(ps, eq(ps.id, md.push_subscription_id))
    .where(and(eq(md.user_id, user.id), gt(se.expires, now)))
    .orderBy(asc(md.created_at)))
    targets.push({
      key: randomUUID(),
      kind: "app",
      name: d.name.slice(0, 80),
      platform: d.platform,
      service: null,
      current: false,
      focus: await focusActive(d.id, now),
      subscription: Number(d.push_enabled) === 0 ? null : d.push_subscription_id,
      ...(Number(d.push_enabled) === 0
        ? { status: "widgets-only" as const }
        : d.push_subscription_id
          ? {}
          : { status: mobilePush ? ("push-disabled" as const) : ("app-push-off" as const) }),
    });

  for (const target of targets)
    if (target.subscription)
      await orm.insert(pt).values({ id: target.key, run_id: runId, user_id: user.id, subscription_id: target.subscription, created_at: now });

  const waiting = async () =>
    (await orm
      .select({ one: sql`1` })
      .from(pt)
      .where(
        and(
          eq(pt.run_id, runId),
          or(eq(pt.status, "sending"), and(isNull(pt.status), exists(orm.select({ one: sql`1` }).from(ps).where(eq(ps.id, pt.subscription_id))))),
        ),
      )
      .limit(1)).length > 0;
  if (targets.some((t) => t.subscription)) {
    const flush = options.flush ?? dispatchPush;
    const deadline = now + (options.timeoutMs ?? PUSH_TEST_TIMEOUT_MS);
    // The worker may be busy with an earlier run: flush until this test's
    // rows are answered or the time is up.
    while (await waiting() && Date.now() < deadline) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([Promise.allSettled([flush()]), new Promise((resolve) => (timer = setTimeout(resolve, Math.max(0, deadline - Date.now()))))]);
      clearTimeout(timer);
      if (await waiting() && Date.now() < deadline) await sleep(100);
    }
  }
  const rows = new Map(
    (await orm.select({ id: pt.id, status: pt.status, channel: pt.channel, detail: pt.detail, note: pt.note }).from(pt).where(eq(pt.run_id, runId))).map((r) => [r.id, r]),
  );
  await orm.delete(pt).where(eq(pt.run_id, runId));

  const report: PushTestReport = {
    targets: await mapAsync(targets, async ({ subscription, status, ...target }) => {
      const row = rows.get(target.key);
      const answered = pushTestStatus.safeParse(row?.status).data;
      // Not answered and the subscription gone meanwhile (session ended).
      const vanished = !!row && !row.status && !(await orm.select({ one: sql`1` }).from(ps).where(eq(ps.id, subscription!)).limit(1)).length;
      return {
        ...target,
        channel: pushTestChannel.safeParse(row?.channel).data ?? (target.kind === "browser" ? "web" : null),
        status: status ?? answered ?? (vanished ? (target.kind === "browser" ? "web-gone" : "relay-registration") : "pending"),
        detail: row?.detail ?? null,
        note: pushTestNote.safeParse(row?.note).data ?? null,
      };
    }),
    relay: { enabled: relay.enabled, reason: relay.enabled ? null : relay.reason, instance: relay.enabled ? relay.instance : null },
  };
  if (!user.demo && user.groups.includes(adminGroup())) {
    // The same facts as Administration → Push (modules/notifications/push-status.ts).
    const setup = relaySetup();
    report.diagnostics = { relayUrl: setup.url, wellKnown: setup.wellKnown, instance: setup.instance, mobilePush };
  }
  return report;
}
