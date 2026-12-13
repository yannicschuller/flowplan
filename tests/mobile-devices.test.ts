import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mobile-"));
const { id, one, run } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { htmlState } = await import("../modules/document-model/document-server");
const { flushPushQueue, PushGoneError } = await import("../modules/notifications/push");
const { registerMobileDevice, unregisterMobileDevice, unregisterByDeviceToken, identityFromDeviceToken, mobileSummary } = await import(
  "../modules/mobile/mobile-devices"
);

async function account(name: string) {
  const uid = id(),
    token = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", token, uid, "[]", Date.now() + 3600000);
  const user: Identity = { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
  return { user, token };
}
const pushToken = () => `ExponentPushToken[${randomUUID().replaceAll("-", "").slice(0, 22)}]`;
const bearer = (token: string) => `Bearer ${token}`;

test("an app registers for its session; its token only lives as long as the sign-in", async () => {
  const { user, token } = await account("phone-owner");
  const installationId = randomUUID();
  await assert.rejects(async () => await registerMobileDevice(user, "no-session", { installationId, platform: "ios" }), /Sitzung/);
  await assert.rejects(
    async () => await registerMobileDevice({ ...user, apiScope: "write" }, token, { installationId, platform: "ios" }),
    /API-Token/,
  );
  await assert.rejects(async () => await registerMobileDevice(user, token, { installationId, platform: "windows" }));
  await assert.rejects(async () => await registerMobileDevice(user, token, { installationId, platform: "ios", pushToken: "https://evil.test" }));

  const first = await registerMobileDevice(user, token, { installationId, platform: "ios", name: "iPhone", pushToken: pushToken() });
  assert.match(first.deviceToken, /^fpd_/);
  assert.equal(first.push, true);
  assert.equal((await identityFromDeviceToken(bearer(first.deviceToken)))?.id, user.id);
  assert.equal((await identityFromDeviceToken(bearer(first.deviceToken)))?.isAdmin, false);
  // API tokens and garbage are no device tokens.
  assert.equal(await identityFromDeviceToken("Bearer fp_abcdefghijklmnopqrstuvwxyz"), null);
  assert.equal(await identityFromDeviceToken(null), null);

  // Registering again replaces the entry and its token; one entry per installation.
  const second = await registerMobileDevice(user, token, { installationId, platform: "ios", pushToken: pushToken() });
  assert.equal(await identityFromDeviceToken(bearer(first.deviceToken)), null);
  assert.equal((await identityFromDeviceToken(bearer(second.deviceToken)))?.id, user.id);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM mobile_devices WHERE user_id=?", user.id))!.n, 1);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM push_subscriptions WHERE user_id=?", user.id))!.n, 1);

  // Signing out ends the token and the push subscription.
  await run("DELETE FROM sessions WHERE token=?", token);
  assert.equal(await identityFromDeviceToken(bearer(second.deviceToken)), null);
  assert.equal(await one("SELECT id FROM mobile_devices WHERE user_id=?", user.id), undefined);
  assert.equal(await one("SELECT id FROM push_subscriptions WHERE user_id=?", user.id), undefined);
});

test("a phone that switches accounts takes its push token along; unregister forgets it", async () => {
  const anna = await account("switch-anna"),
    ben = await account("switch-ben");
  const shared = pushToken(),
    installationId = randomUUID();
  await registerMobileDevice(anna.user, anna.token, { installationId, platform: "android", pushToken: shared });
  await registerMobileDevice(ben.user, ben.token, { installationId, platform: "android", pushToken: shared });
  assert.equal((await one<{ user_id: string }>("SELECT user_id FROM push_subscriptions WHERE endpoint=?", `expo:${shared}`))!.user_id, ben.user.id);
  // A read-only API token does not remove the app.
  await assert.rejects(async () => await unregisterMobileDevice({ ...ben.user, apiScope: "read" }, installationId), (e: { status?: number }) => e.status === 403);
  assert.ok(await one("SELECT id FROM mobile_devices WHERE user_id=?", ben.user.id));
  await unregisterMobileDevice(ben.user, installationId);
  assert.equal(await one("SELECT id FROM mobile_devices WHERE user_id=?", ben.user.id), undefined);
  assert.equal(await one("SELECT id FROM push_subscriptions WHERE endpoint=?", `expo:${shared}`), undefined);
  // Leaving the instance with only the device token.
  const leaving = await registerMobileDevice(ben.user, ben.token, { installationId, platform: "android", pushToken: shared });
  assert.equal(await unregisterByDeviceToken("Bearer fp_notadevicetokenatall0000"), false);
  assert.equal(await unregisterByDeviceToken(bearer(leaving.deviceToken)), true);
  assert.equal(await one("SELECT id FROM push_subscriptions WHERE endpoint=?", `expo:${shared}`), undefined);
  assert.equal(await identityFromDeviceToken(bearer(leaving.deviceToken)), null);
  assert.equal(await unregisterByDeviceToken(bearer(leaving.deviceToken)), false);
  // Without a push token (permission denied) the widgets still work.
  const quiet = await registerMobileDevice(anna.user, anna.token, { installationId: randomUUID(), platform: "ios", pushToken: null });
  assert.equal(quiet.push, false);
});

test("the summary shows unread notifications, due tasks and the running timer", async () => {
  const { user, token } = await account("summary-owner");
  const wid = await createWorkspace(user.id, "Summary"),
    boot = await bootstrap(user, wid);
  const docId = createdResult(await command(user, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Plan", kind: "document" })).id;
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", docId))!.generation);
  const task = (text: string, due: string) => `<li data-type="taskItem" data-checked="false" data-due="${due}"><p>${text}</p></li>`;
  await command(user, {
    action: "document.sync",
    workspaceId: wid,
    pageId: docId,
    generation,
    update: Buffer.from(htmlState(`<ul data-type="taskList">${task("Late", "2026-01-02")}${task("Today", "2026-03-04")}${task("Later", "2026-05-06")}</ul>`)).toString("base64"),
  });
  const dbId = createdResult(await command(user, { action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "Work" })).id;
  await command(user, {
    action: "database.update",
    pageId: dbId,
    version: (await database(dbId)).version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "spent", name: "Time", type: "time" },
    ],
    views: (await database(dbId)).views,
  });
  const rowId = createdResult(await command(user, { action: "row.create", pageId: dbId, cells: { title: "Write offer" } })).id;
  await command(user, { action: "time.start", pageId: dbId, rowId, fieldId: "spent" });
  await run("INSERT INTO notifications(id,user_id,body) VALUES(?,?,?)", id(), user.id, "Hallo");

  const { deviceToken } = await registerMobileDevice(user, token, { installationId: randomUUID(), platform: "ios" });
  const device = (await identityFromDeviceToken(bearer(deviceToken)))!;
  const summary = await mobileSummary(device, "2026-03-04");
  assert.equal(summary.unread, 1);
  assert.equal(summary.tasks.due, 2);
  assert.equal(summary.tasks.overdue, 1);
  assert.deepEqual(
    summary.tasks.items.map((t) => t.text),
    ["Late", "Today", "Later"],
  );
  assert.equal(summary.tasks.items[0].url, `/#page=${docId}`);
  assert.equal(summary.timer?.title, "Write offer");
  assert.equal(summary.timer?.database, "Work");
  assert.equal(summary.timer?.url, `/#page=${dbId}&row=${rowId}`);
  await assert.rejects(async () => await mobileSummary(device, "tomorrow"));

  await command(user, { action: "time.stop", pageId: dbId, rowId, fieldId: "spent" });
  assert.equal((await mobileSummary(device)).timer, null);
});

test("notifications reach the app through Expo, with the badge and without content", async () => {
  const owner = await account("expo-author"),
    reader = await account("expo-reader");
  const wid = await createWorkspace(owner.user.id, "Expo workspace");
  await run("INSERT INTO members VALUES(?,?,?)", wid, reader.user.id, "editor");
  const page = (await bootstrap(owner.user, wid)).pages[0];
  const token = pushToken();
  await registerMobileDevice(reader.user, reader.token, { installationId: randomUUID(), platform: "ios", pushToken: token });
  // Comments reach the page's followers (modules/document-model/comment-recipients.ts).
  await command(reader.user, { action: "page.follow", pageId: page.id, follow: true });
  await command(owner.user, { action: "comment.create", pageId: page.id, body: "Confidential document text" });
  const sent: { to: string; body: string; badge: number; data: { url: string } }[] = [];
  await flushPushQueue(
    async () => assert.fail("No Web Push for the app"),
    async (message) => {
      sent.push(message);
    },
  );
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, token);
  assert.equal(sent[0].badge, 1);
  assert.equal(sent[0].data.url, `/#page=${page.id}`);
  assert.doesNotMatch(JSON.stringify(sent[0]), /Confidential|expo-author|Expo workspace/);

  // With MOBILE_PUSH_CONTENT the notification text comes along.
  process.env.MOBILE_PUSH_CONTENT = "on";
  try {
    await command(owner.user, { action: "comment.create", pageId: page.id, body: "Second" });
    await flushPushQueue(
      async () => {},
      async (message) => {
        sent.push(message);
      },
    );
    assert.match(sent[1].body, /expo-author/);
    assert.equal(sent[1].badge, 2);
  } finally {
    delete process.env.MOBILE_PUSH_CONTENT;
  }

  // An uninstalled app: Expo answers DeviceNotRegistered, the subscription goes.
  await run("INSERT INTO notifications(id,user_id,body) VALUES(?,?,?)", randomUUID(), reader.user.id, "Ping");
  await flushPushQueue(
    async () => {},
    async () => {
      throw new PushGoneError("DeviceNotRegistered");
    },
  );
  assert.equal(await one("SELECT id FROM push_subscriptions WHERE endpoint=?", `expo:${token}`), undefined);
  assert.equal(
    (await one<{ push_subscription_id: string | null }>("SELECT push_subscription_id FROM mobile_devices WHERE user_id=?", reader.user.id))!
      .push_subscription_id,
    null,
  );
});

test("MOBILE_PUSH=off keeps registrations without push", async () => {
  const { user, token } = await account("no-push");
  process.env.MOBILE_PUSH = "off";
  try {
    const result = await registerMobileDevice(user, token, { installationId: randomUUID(), platform: "android", pushToken: pushToken() });
    assert.equal(result.push, false);
    assert.equal(await one("SELECT id FROM push_subscriptions WHERE user_id=?", user.id), undefined);
  } finally {
    delete process.env.MOBILE_PUSH;
  }
});
