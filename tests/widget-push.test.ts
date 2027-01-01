// Widget pushes (lib/widget-push.ts) and app profiles that stay registered
// without notifications (lib/mobile-devices.ts, `push: false`): the
// registration, the cheap marks of the triggers (schema 115), the debounce
// and the budget of one push per device and 5 minutes, the claim that keeps
// two instances from sending the same push, and the toggle endpoint.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDecipheriv, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, randomUUID, type KeyObject } from "node:crypto";
import type { Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-widget-push-"));
process.env.APP_URL = "https://app.example.test";
// Never contacted: the tests hand their own sender to the flush.
process.env.PUSH_RELAY_URL = "http://localhost:9";
const { id, one, all, run } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { flushPushQueue } = await import("../lib/push");
const devices = await import("../lib/mobile-devices");
const { flushWidgetPushes, expandWidgetMarks, widgetPushWaiting, WIDGET_PUSH_DEBOUNCE_MS, WIDGET_PUSH_INTERVAL_MS, WIDGET_PUSH_INTERVAL_ANDROID_MS, WIDGET_PUSH_RETRY_MAX_MS } = await import("../lib/widget-push");
const { mySessions } = await import("../lib/my-sessions");
const route = await import("../app/api/mobile/[action]/handler");
import type { RelayMessage, RelayResult } from "../lib/push-relay";

const { registerMobileDevice, setWidgetPushToken, setDevicePush, mobileSummary } = devices;
const RELAY = "http://localhost:9";

async function account(name: string) {
  const uid = id(),
    token = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", token, uid, "[]", Date.now() + 3600000);
  const user = { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
  return { user, token };
}
const relayToken = () => randomBytes(32).toString("base64url");
const expoToken = () => `ExponentPushToken[${randomUUID().replaceAll("-", "").slice(0, 22)}]`;
const bearer = (t: string) => `Bearer ${t}`;
// A relay that records what it is sent.
function recorder(answer: (m: RelayMessage) => RelayResult = () => ({ status: "ok" })) {
  const sent: RelayMessage[] = [];
  const send = async (messages: RelayMessage[]) => {
    sent.push(...messages);
    return messages.map(answer);
  };
  return { sent, send };
}
const deviceOf = async (userId: string) => (await one<{ id: string }>("SELECT id FROM mobile_devices WHERE user_id=?", userId))!.id;
// Nothing waits from earlier tests.
const reset = async () => {
  await run("DELETE FROM widget_push_dirty");
  await run("UPDATE mobile_widget_push SET pending_since=NULL,sent_at=NULL");
};

test("widget push registration: at registration, by its own endpoint, kept on renewal, removed by DELETE", async () => {
  const { user, token } = await account("wp-register");
  const installationId = randomUUID();
  const widget = relayToken();
  const first = await registerMobileDevice(user, token, { installationId, platform: "ios", widgetPush: { relayToken: widget, relayUrl: RELAY } });
  assert.equal(first.widgetPush, true);
  assert.equal(first.pushEnabled, true);
  const stored = (await one<{ relay_token: string; device_id: string }>("SELECT relay_token,device_id FROM mobile_widget_push WHERE device_id=?", await deviceOf(user.id)))!;
  // Sealed, never in the clear.
  assert.notEqual(stored.relay_token, widget);
  assert.equal(devices.openWidgetToken(stored.device_id, stored.relay_token), widget);
  // A renewal without `widgetPush` keeps it (re-sealed for the new entry).
  const second = await registerMobileDevice(user, token, { installationId, platform: "ios" });
  assert.equal(second.widgetPush, true);
  const renewed = (await one<{ relay_token: string; device_id: string }>("SELECT relay_token,device_id FROM mobile_widget_push WHERE device_id=?", await deviceOf(user.id)))!;
  assert.equal(devices.openWidgetToken(renewed.device_id, renewed.relay_token), widget);
  // A token from another relay is not taken.
  const foreign = await setWidgetPushToken(bearer(second.deviceToken), { relayToken: relayToken(), relayUrl: "https://other-relay.example" });
  assert.equal(foreign.ok, false);
  assert.equal(foreign.widgetPush, true);
  // The endpoint with the device token.
  const ctx = (action: string) => ({ params: Promise.resolve({ action }) });
  const replaced = relayToken();
  const post = await route.POST(
    new Request("http://localhost/api/mobile/widget-push", { method: "POST", headers: { authorization: bearer(second.deviceToken) }, body: JSON.stringify({ relayToken: replaced, relayUrl: RELAY }) }),
    ctx("widget-push"),
  );
  assert.equal(post.status, 200);
  assert.deepEqual(await post.json(), { ok: true, widgetPush: true, pushRelay: { version: 1, url: RELAY, instance: "https://app.example.test" } });
  const now = (await one<{ relay_token: string; device_id: string }>("SELECT relay_token,device_id FROM mobile_widget_push WHERE device_id=?", await deviceOf(user.id)))!;
  assert.equal(devices.openWidgetToken(now.device_id, now.relay_token), replaced);
  // Without a device token: 401; malformed: 400.
  assert.equal((await route.POST(new Request("http://localhost/api/mobile/widget-push", { method: "POST", body: "{}" }), ctx("widget-push"))).status, 401);
  assert.equal(
    (await route.POST(new Request("http://localhost/api/mobile/widget-push", { method: "POST", headers: { authorization: bearer(second.deviceToken) }, body: JSON.stringify({ relayToken: "short" }) }), ctx("widget-push"))).status,
    400,
  );
  const removed = await route.DELETE(new Request("http://localhost/api/mobile/widget-push", { method: "DELETE", headers: { authorization: bearer(second.deviceToken) } }), ctx("widget-push"));
  assert.equal(removed.status, 200);
  assert.equal(((await removed.json()) as { widgetPush: boolean }).widgetPush, false);
  assert.equal(await one("SELECT 1 FROM mobile_widget_push WHERE device_id=?", await deviceOf(user.id)), undefined);
  // `widgetPush: null` at registration removes it too.
  await setWidgetPushToken(bearer(second.deviceToken), { relayToken: relayToken() });
  const third = await registerMobileDevice(user, token, { installationId, platform: "ios", widgetPush: null });
  assert.equal(third.widgetPush, false);
  // Older apps: nothing of this in their requests, nothing changes for them.
  const old = await registerMobileDevice(user, token, { installationId: randomUUID(), platform: "android", pushToken: expoToken() });
  assert.equal(old.push, true);
  assert.equal(old.pushEnabled, true);
  assert.equal(old.widgetPush, false);
});

test("changes mark cheaply; one debounced push per device, at most every 5 minutes, only when something changed", async () => {
  await reset();
  const anna = await account("wp-anna"),
    ben = await account("wp-ben"),
    other = await account("wp-other");
  const wid = await createWorkspace(anna.user.id, "Pushy");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.user.id, "editor");
  const page = (await bootstrap(anna.user, wid)).pages[0];
  const annaToken = relayToken(),
    benToken = relayToken(),
    otherToken = relayToken();
  await registerMobileDevice(anna.user, anna.token, { installationId: randomUUID(), platform: "ios", widgetPush: { relayToken: annaToken } });
  await registerMobileDevice(ben.user, ben.token, { installationId: randomUUID(), platform: "ios", widgetPush: { relayToken: benToken } });
  await registerMobileDevice(other.user, other.token, { installationId: randomUUID(), platform: "ios", widgetPush: { relayToken: otherToken } });

  // A change in the workspace: one mark, however many writes.
  const db = ((await command(anna.user, { action: "page.create", workspaceId: wid, spaceId: page.space_id, kind: "database", title: "Tasks" })) as { id: string }).id;
  for (let i = 0; i < 5; i++) await command(anna.user, { action: "row.create", pageId: db, cells: {} });
  const marks = await all<{ scope: string; key: string; at: number }>("SELECT scope,key,at FROM widget_push_dirty");
  assert.deepEqual(marks.map((m) => [m.scope, m.key]), [["w", wid]]);
  const t0 = Number(marks[0].at);

  // Within the debounce: nothing is sent yet.
  const relay = recorder();
  assert.equal(await flushWidgetPushes(relay.send, t0 + 1000), 0);
  assert.equal(relay.sent.length, 0);
  // After it: one push each to the members' phones, not to the outsider.
  const t1 = t0 + WIDGET_PUSH_DEBOUNCE_MS + 1;
  assert.equal(await flushWidgetPushes(relay.send, t1), 2);
  assert.deepEqual(relay.sent.map((m) => m.to).sort(), [annaToken, benToken].sort());
  assert.deepEqual(relay.sent[0], { to: relay.sent[0].to, type: "widgets", category: null, collapseId: null, badge: null, priority: "normal", ttl: 3600, liveActivity: null });
  assert.equal(relay.sent[0].payload, undefined);
  // Nothing changed: nothing more, ever.
  assert.equal(await flushWidgetPushes(relay.send, t1 + 10 * WIDGET_PUSH_INTERVAL_MS), 0);

  // A notification for Ben: his phone only – but his budget waits.
  await run("INSERT INTO notifications(id,user_id,body) VALUES(?,?,?)", id(), ben.user.id, "Ping");
  const mark = (await one<{ at: number }>("SELECT at FROM widget_push_dirty WHERE scope='u' AND key=?", ben.user.id))!;
  await run("UPDATE widget_push_dirty SET at=? WHERE scope='u' AND key=?", t1 + 1000, ben.user.id);
  assert.ok(mark);
  const t2 = t1 + 1000 + WIDGET_PUSH_DEBOUNCE_MS;
  assert.equal(await flushWidgetPushes(relay.send, t2), 0, "within 5 minutes of the last push");
  assert.ok(await one("SELECT 1 FROM mobile_widget_push WHERE device_id=? AND pending_since IS NOT NULL", await deviceOf(ben.user.id)));
  // More changes meanwhile still become one push.
  await run("INSERT INTO notifications(id,user_id,body) VALUES(?,?,?)", id(), ben.user.id, "Pong");
  await run("UPDATE widget_push_dirty SET at=? WHERE scope='u' AND key=?", t2, ben.user.id);
  const t3 = t1 + WIDGET_PUSH_INTERVAL_MS;
  const before = relay.sent.length;
  assert.equal(await flushWidgetPushes(relay.send, t3), 1);
  assert.deepEqual(relay.sent.slice(before).map((m) => m.to), [benToken]);
  assert.equal(await flushWidgetPushes(relay.send, t3 + WIDGET_PUSH_INTERVAL_MS), 0);

  // Answers: gone drops the registration, an error keeps it pending.
  await run("INSERT INTO widget_push_dirty(scope,key,at) VALUES('w',?,?)", wid, t3);
  const failing = recorder((m) => (m.to === annaToken ? { status: "gone" } : { status: "error" }));
  const t4 = t3 + 2 * WIDGET_PUSH_INTERVAL_MS;
  assert.equal(await flushWidgetPushes(failing.send, t4), 2);
  assert.equal(await one("SELECT 1 FROM mobile_widget_push WHERE device_id=?", await deviceOf(anna.user.id)), undefined);
  assert.ok(await one("SELECT 1 FROM mobile_widget_push WHERE device_id=? AND pending_since IS NOT NULL", await deviceOf(ben.user.id)));
});

test("a relay that refuses this instance is asked less and less often, and a late push still arrives", async () => {
  await reset();
  const dora = await account("wp-dora");
  const token = relayToken();
  await registerMobileDevice(dora.user, dora.token, { installationId: randomUUID(), platform: "ios", widgetPush: { relayToken: token } });
  await run("INSERT INTO widget_push_dirty(scope,key,at) VALUES('u',?,?)", dora.user.id, 1000);
  const failing = recorder(() => ({ status: "error", reason: "keys", httpStatus: 502 }));
  const start = 1000 + WIDGET_PUSH_DEBOUNCE_MS;
  const tries: number[] = [];
  // The worker's rounds of one day, every 30 seconds.
  let now = start;
  for (; now < start + 24 * 3_600_000; now += 30_000) if (await flushWidgetPushes(failing.send, now)) tries.push(now);
  assert.ok(tries.length >= 24 && tries.length <= 30, `${tries.length} tries in a day`);
  assert.equal(tries[1] - tries[0], WIDGET_PUSH_INTERVAL_MS);
  assert.ok(tries.slice(1).every((t, i) => t - tries[i] <= WIDGET_PUSH_RETRY_MAX_MS));
  // The relay answers again: sent within the hour, then the normal budget.
  const relay = recorder();
  assert.equal(await flushWidgetPushes(relay.send, now + WIDGET_PUSH_RETRY_MAX_MS), 1);
  assert.deepEqual(relay.sent.map((m) => m.to), [token]);
  assert.equal(await flushWidgetPushes(relay.send, now + 3 * WIDGET_PUSH_RETRY_MAX_MS), 0);
});

test("two instances at once: each mark and each device is claimed once", async () => {
  await reset();
  const carl = await account("wp-carl");
  const token = relayToken();
  await registerMobileDevice(carl.user, carl.token, { installationId: randomUUID(), platform: "ios", widgetPush: { relayToken: token } });
  await run("INSERT INTO widget_push_dirty(scope,key,at) VALUES('u',?,?)", carl.user.id, 1000);
  const relay = recorder();
  const now = 1000 + WIDGET_PUSH_DEBOUNCE_MS + WIDGET_PUSH_INTERVAL_MS;
  const counts = await Promise.all([flushWidgetPushes(relay.send, now), flushWidgetPushes(relay.send, now), flushWidgetPushes(relay.send, now)]);
  assert.equal(counts.reduce((a, b) => a + b, 0), 1);
  assert.deepEqual(relay.sent.map((m) => m.to), [token]);
  assert.equal(await expandWidgetMarks(now), 0);
});

test("the push worker sends widget pushes with the relay's sender; nothing without a registration", async () => {
  await reset();
  const dora = await account("wp-dora");
  const token = relayToken();
  // No registration anywhere: the triggers mark nothing.
  await run("DELETE FROM mobile_widget_push");
  await run("INSERT INTO notifications(id,user_id,body) VALUES(?,?,?)", id(), dora.user.id, "Quiet");
  assert.equal(await one("SELECT 1 FROM widget_push_dirty"), undefined);
  await registerMobileDevice(dora.user, dora.token, { installationId: randomUUID(), platform: "ios", widgetPush: { relayToken: token } });
  await run("INSERT INTO notifications(id,user_id,body) VALUES(?,?,?)", id(), dora.user.id, "Hello");
  await run("UPDATE widget_push_dirty SET at=?", Date.now() - WIDGET_PUSH_DEBOUNCE_MS - 1000);
  const relay = recorder();
  await flushPushQueue(
    async () => assert.fail("no Web Push"),
    async () => assert.fail("no Expo"),
    relay.send,
  );
  assert.deepEqual(relay.sent.filter((m) => m.type === "widgets").map((m) => m.to), [token]);
});

test("push: false keeps summary and widgets, but no notifications; POST /api/mobile/device switches", async () => {
  await reset();
  const eva = await account("wp-eva");
  const expo = expoToken();
  const registered = await registerMobileDevice(eva.user, eva.token, { installationId: randomUUID(), platform: "android", pushToken: expo, push: false });
  assert.equal(registered.push, true);
  assert.equal(registered.pushEnabled, false);
  // The device token works for the summary and the widgets.
  const user = await devices.identityFromDeviceToken(bearer(registered.deviceToken));
  assert.equal(user?.id, eva.user.id);
  await run("INSERT INTO notifications(id,user_id,body) VALUES(?,?,?)", id(), eva.user.id, "Hidden");
  assert.equal((await mobileSummary(user!)).unread, 1);
  // No notification reaches it: the delivery is dropped, not retried.
  const expoSent: unknown[] = [];
  await flushPushQueue(
    async () => assert.fail("no Web Push"),
    async (m) => {
      expoSent.push(m);
    },
  );
  assert.equal(expoSent.length, 0);
  assert.equal(await one("SELECT 1 FROM push_deliveries d JOIN push_subscriptions s ON s.id=d.subscription_id WHERE s.user_id=?", eva.user.id), undefined);
  // Settings: "widgets only" for its session.
  assert.equal((await mySessions(eva.user, undefined)).find((s) => s.widgetsOnly)?.widgetsOnly, true);

  // The app switches back to this profile.
  const ctx = { params: Promise.resolve({ action: "device" }) };
  const on = await route.POST(new Request("http://localhost/api/mobile/device", { method: "POST", headers: { authorization: bearer(registered.deviceToken) }, body: JSON.stringify({ push: true }) }), ctx);
  assert.equal(on.status, 200);
  assert.deepEqual(await on.json(), { ok: true, pushEnabled: true, widgetPush: false });
  assert.equal((await mySessions(eva.user, undefined)).some((s) => s.widgetsOnly), false);
  await run("INSERT INTO notifications(id,user_id,body) VALUES(?,?,?)", id(), eva.user.id, "Visible");
  await flushPushQueue(
    async () => assert.fail("no Web Push"),
    async (m) => {
      expoSent.push(m);
    },
  );
  assert.equal(expoSent.length, 1);
  // And away again: waiting notifications are dropped at once.
  await run("INSERT INTO notifications(id,user_id,body) VALUES(?,?,?)", id(), eva.user.id, "Waiting");
  assert.deepEqual(await setDevicePush(bearer(registered.deviceToken), { push: false }), { ok: true, pushEnabled: false, widgetPush: false });
  assert.equal(await one("SELECT 1 FROM push_deliveries d JOIN push_subscriptions s ON s.id=d.subscription_id WHERE s.user_id=? AND d.delivered_at IS NULL", eva.user.id), undefined);
  // Bad input and no device token.
  assert.equal((await route.POST(new Request("http://localhost/api/mobile/device", { method: "POST", headers: { authorization: bearer(registered.deviceToken) }, body: JSON.stringify({ push: "yes" }) }), ctx)).status, 400);
  assert.equal((await route.POST(new Request("http://localhost/api/mobile/device", { method: "POST", body: JSON.stringify({ push: true }) }), ctx)).status, 401);
  // The test notification from the settings names it, without sending.
  const { sendTestPush } = await import("../lib/push-test");
  const report = await sendTestPush(eva.user, eva.token, { flush: async () => {}, timeoutMs: 50 });
  assert.equal(report.targets.find((t) => t.kind === "app")?.status, "widgets-only");
});

test("two profiles on one phone share its widget token: one push, one budget", async () => {
  await reset();
  const work = await account("wp-work"),
    home = await account("wp-home");
  const shared = relayToken();
  await registerMobileDevice(work.user, work.token, { installationId: randomUUID(), platform: "ios", widgetPush: { relayToken: shared } });
  await registerMobileDevice(home.user, home.token, { installationId: randomUUID(), platform: "ios", push: false, widgetPush: { relayToken: shared } });
  const both = [await deviceOf(work.user.id), await deviceOf(home.user.id)];
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM mobile_widget_push WHERE device_id IN (?,?)", ...both))!.n, 2);
  await run("INSERT INTO widget_push_dirty(scope,key,at) VALUES('u',?,?)", work.user.id, 1000);
  await run("INSERT INTO widget_push_dirty(scope,key,at) VALUES('u',?,?)", home.user.id, 1000);
  const relay = recorder();
  const now = 1000 + WIDGET_PUSH_DEBOUNCE_MS + WIDGET_PUSH_INTERVAL_MS;
  assert.equal(await flushWidgetPushes(relay.send, now), 1);
  assert.deepEqual(relay.sent.map((m) => m.to), [shared]);
  // Gone for the token: both registrations go.
  await run("INSERT INTO widget_push_dirty(scope,key,at) VALUES('u',?,?)", home.user.id, now);
  const gone = recorder(() => ({ status: "gone" }));
  assert.equal(await flushWidgetPushes(gone.send, now + 2 * WIDGET_PUSH_INTERVAL_MS), 1);
  assert.equal(await one("SELECT 1 FROM mobile_widget_push WHERE device_id IN (?,?)", ...both), undefined);
});

// ---- Android (#1147): the notification registration carries the widget push ----

const INSTANCE = "https://app.example.test";
const rawX = (key: KeyObject) => Buffer.from(key.export({ format: "jwk" }).x as string, "base64url");
function deviceKeys() {
  const { privateKey, publicKey } = generateKeyPairSync("x25519");
  return { privateKey, publicKey: rawX(publicKey).toString("base64url") };
}
// PROTOCOL §4, as the app opens it.
function decrypt(devicePrivate: KeyObject, payload: string) {
  const bytes = Buffer.from(payload, "base64url");
  const ePublic = bytes.subarray(1, 33),
    nonce = bytes.subarray(33, 45),
    ct = bytes.subarray(45, bytes.length - 16),
    tag = bytes.subarray(bytes.length - 16);
  const shared = diffieHellman({ privateKey: devicePrivate, publicKey: createPublicKey({ key: { kty: "OKP", crv: "X25519", x: ePublic.toString("base64url") }, format: "jwk" }) });
  const info = Buffer.from(`flowplan-push-v1\n${INSTANCE}`, "utf8");
  const key = Buffer.from(hkdfSync("sha256", shared, Buffer.concat([ePublic, rawX(createPublicKey(devicePrivate))]), info, 32));
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAAD(info);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

test("Android: widget pushes switched on through the notification registration, sent as an encrypted background message, 2-minute budget", async () => {
  await reset();
  const fay = await account("wp-android");
  const keys = deviceKeys();
  const push = relayToken();
  const installationId = randomUUID();
  const ctx = { params: Promise.resolve({ action: "widget-push" }) };
  const post = async (deviceToken: string, body: unknown) =>
    await route.POST(new Request("http://localhost/api/mobile/widget-push", { method: "POST", headers: { authorization: bearer(deviceToken) }, body: JSON.stringify(body) }), ctx);

  // Without a relay registration for notifications: refused with a reason.
  const bare = await registerMobileDevice(fay.user, fay.token, { installationId, platform: "android" });
  assert.deepEqual(await (await post(bare.deviceToken, { platform: "android" })).json(), {
    ok: false,
    widgetPush: false,
    pushRelay: { version: 1, url: RELAY, instance: INSTANCE },
    reason: "registration",
  });
  // Registered with the relay: on by the endpoint ({ platform: "android" }).
  const registered = await registerMobileDevice(fay.user, fay.token, { installationId, platform: "android", relayToken: push, publicKey: keys.publicKey });
  assert.equal(registered.widgetPush, false);
  const on = await post(registered.deviceToken, { platform: "android", relayUrl: RELAY });
  assert.deepEqual(await on.json(), { ok: true, widgetPush: true, pushRelay: { version: 1, url: RELAY, instance: INSTANCE } });
  // Another relay token than the registration's: refused; an iPhone's
  // installation cannot ask for it.
  assert.equal(((await (await post(registered.deviceToken, { platform: "android", relayToken: relayToken() })).json()) as { reason: string }).reason, "registration");
  const iphone = await registerMobileDevice(fay.user, fay.token, { installationId: randomUUID(), platform: "ios" });
  assert.equal(((await (await post(iphone.deviceToken, { platform: "android" })).json()) as { reason: string }).reason, "platform");
  await run("DELETE FROM mobile_devices WHERE installation_id<>? AND user_id=?", installationId, fay.user.id);

  // A renewal with a new relay token keeps it on, with the new token.
  const renewedToken = relayToken();
  const renewed = await registerMobileDevice(fay.user, fay.token, { installationId, platform: "android", relayToken: renewedToken, publicKey: keys.publicKey });
  assert.equal(renewed.widgetPush, true);

  // A change: one background message to the registration, nothing to read
  // but that the widgets should reload.
  await run("INSERT INTO notifications(id,user_id,body) VALUES(?,?,?)", id(), fay.user.id, "Hello");
  const t0 = Number((await one<{ at: number }>("SELECT at FROM widget_push_dirty WHERE scope='u' AND key=?", fay.user.id))!.at);
  const relay = recorder();
  const t1 = t0 + WIDGET_PUSH_DEBOUNCE_MS + 1;
  assert.equal(await flushWidgetPushes(relay.send, t1), 1);
  const [message] = relay.sent;
  assert.deepEqual({ ...message, payload: undefined }, { to: renewedToken, type: "background", payload: undefined, category: null, collapseId: "widgets", badge: null, priority: "normal", ttl: 3600, liveActivity: null });
  const plain = JSON.parse(decrypt(keys.privateKey, message.payload!));
  assert.deepEqual(plain.data, { type: "widgets" });
  assert.equal(plain.body, "");
  assert.equal(plain.url, null);
  assert.ok(!JSON.stringify(plain).includes("Hello"));
  // The Android budget: 2 minutes (not iOS's 5).
  assert.ok(WIDGET_PUSH_INTERVAL_ANDROID_MS < WIDGET_PUSH_INTERVAL_MS);
  await run("INSERT INTO widget_push_dirty(scope,key,at) VALUES('u',?,?)", fay.user.id, t1);
  const t2 = t1 + WIDGET_PUSH_DEBOUNCE_MS;
  assert.equal(await flushWidgetPushes(relay.send, t2), 0);
  assert.equal(await widgetPushWaiting(t2), false);
  assert.equal(await widgetPushWaiting(t1 + WIDGET_PUSH_INTERVAL_ANDROID_MS), true);
  assert.equal(await flushWidgetPushes(relay.send, t1 + WIDGET_PUSH_INTERVAL_ANDROID_MS), 1);

  // The relay drops the registration ("gone"): the widget push goes; the
  // notification part is left to the notification queue.
  await run("INSERT INTO widget_push_dirty(scope,key,at) VALUES('u',?,?)", fay.user.id, t1 + WIDGET_PUSH_INTERVAL_ANDROID_MS);
  const gone = recorder(() => ({ status: "gone" }));
  assert.equal(await flushWidgetPushes(gone.send, t1 + 3 * WIDGET_PUSH_INTERVAL_ANDROID_MS), 1);
  assert.equal(await one("SELECT 1 FROM mobile_widget_push WHERE device_id=?", await deviceOf(fay.user.id)), undefined);

  // Off again: relayToken null (or DELETE).
  await post(renewed.deviceToken, { platform: "android" });
  assert.deepEqual(await (await post(renewed.deviceToken, { platform: "android", relayToken: null })).json(), { ok: true, widgetPush: false, pushRelay: { version: 1, url: RELAY, instance: INSTANCE } });
  // At registration: `widgetPush: { platform: "android" }`.
  const atRegistration = await registerMobileDevice(fay.user, fay.token, { installationId, platform: "android", relayToken: relayToken(), publicKey: keys.publicKey, widgetPush: { platform: "android" } });
  assert.equal(atRegistration.widgetPush, true);
  // Its relay registration gone meanwhile: nothing is sent, the widget push goes.
  await run("DELETE FROM mobile_push_relay WHERE device_id=?", await deviceOf(fay.user.id));
  await run("INSERT INTO widget_push_dirty(scope,key,at) VALUES('u',?,?)", fay.user.id, 1000);
  const none = recorder();
  assert.equal(await flushWidgetPushes(none.send, Date.now() + WIDGET_PUSH_INTERVAL_MS), 0);
  assert.equal(none.sent.length, 0);
  assert.equal(await one("SELECT 1 FROM mobile_widget_push WHERE device_id=?", await deviceOf(fay.user.id)), undefined);
});

// The app renews its registration (POST /api/mobile/register, which replaces
// the installation's entry) while it sends the widget token with the
// previous device token: the entry checked a moment ago is gone when the
// widget token is written – "FOREIGN KEY constraint failed", a 500. The
// stale device token is refused like a signed-out one (401), the new
// registration keeps its widget token, and nothing points at the old entry.
test("a widget token sent while the registration is renewed: 401 for the old device token, never a foreign key error", async () => {
  const { user, token } = await account("wp-renew-race");
  const installationId = randomUUID();
  const widget = relayToken();
  const first = await registerMobileDevice(user, token, { installationId, platform: "ios", widgetPush: { relayToken: widget, relayUrl: RELAY } });
  const ctx = { params: Promise.resolve({ action: "widget-push" }) };
  const post = (deviceToken: string) =>
    route.POST(
      new Request("http://localhost/api/mobile/widget-push", { method: "POST", headers: { authorization: bearer(deviceToken) }, body: JSON.stringify({ relayToken: relayToken(), relayUrl: RELAY }) }),
      ctx,
    );
  // Every interleaving of the two: one request started 0…n microtasks
  // after the other.
  const turn = () => Promise.resolve();
  let deviceToken = first.deviceToken;
  const statuses = new Set<number>();
  for (const widgetFirst of [true, false])
    for (let turns = 0; turns < 40; turns++) {
      let sending: Promise<Response>, renewal: Promise<Awaited<ReturnType<typeof registerMobileDevice>>>;
      if (widgetFirst) {
        sending = post(deviceToken);
        for (let i = 0; i < turns; i++) await turn();
        renewal = registerMobileDevice(user, token, { installationId, platform: "ios" });
      } else {
        renewal = registerMobileDevice(user, token, { installationId, platform: "ios" });
        for (let i = 0; i < turns; i++) await turn();
        sending = post(deviceToken);
      }
      const [sent, renewed] = await Promise.all([sending, renewal]);
      assert.ok(sent.status === 200 || sent.status === 401, `${widgetFirst ? "widget token" : "renewal"} first, ${turns} turns: ${sent.status} ${JSON.stringify(await sent.clone().json())}`);
      assert.equal(renewed.widgetPush, true);
      statuses.add(sent.status);
      deviceToken = renewed.deviceToken;
    }
  // Both outcomes came up: the race was run into.
  assert.deepEqual([...statuses].sort(), [200, 401]);
  const device = await deviceOf(user.id);
  assert.equal((await all("SELECT 1 FROM mobile_widget_push WHERE device_id NOT IN (SELECT id FROM mobile_devices)")).length, 0);
  assert.equal((await all("SELECT 1 FROM mobile_widget_push WHERE device_id=?", device)).length, 1);
  // An old device token is refused from now on.
  assert.equal((await post(first.deviceToken)).status, 401);
});
