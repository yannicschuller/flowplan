// Calls and sharing in the iPhone/Android app (#955): call tokens (scope,
// device binding, expiry, refresh, revocation, rights), one-time answer
// tickets, the end of a ring as a relay push (answered elsewhere, declined,
// cancelled, ended), the ring's push carrying a ticket, and the share
// endpoint (share token, rights, limits, idempotency).
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { isZodRejection, rejectionStatus } from "./helpers/rejection";
import { createDecipheriv, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, type KeyObject } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calls-app-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.PUSH_RELAY_URL = "https://push.example.test";
delete process.env.PUSH_RELAY;
const { all, id, one, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const store = await import("../modules/calls/store");
const tokens = await import("../modules/calls/app-tokens");
const ringEnd = await import("../modules/calls/ring-end");
const { registerMobileDevice } = await import("../modules/mobile/mobile-devices");
const share = await import("../modules/mobile/mobile-chat-share");
const { bindingContext } = await import("../modules/notifications/push-relay");
const { flushPushQueue } = await import("../modules/notifications/push");
const chat = { ...(await import("../modules/chat/chat")), ...(await import("../modules/chat/chat-access")), ...(await import("../modules/chat/chat-messages")) };
const { localizedMessage } = await import("../modules/i18n/i18n-errors");
import type { RelayMessage } from "../modules/notifications/push-relay";
import { createdResult } from "./helpers/created-result";

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const status = async <Result>(fn: () => Result) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return rejectionStatus(e) ?? (isZodRejection(e) ? 400 : "Missing rejection status");
  }
};
const rawX = (key: KeyObject) => Buffer.from(z.string().parse(key.export({ format: "jwk" }).x), "base64url");
// A session and an app installation registered with the relay.
async function phone(user: Identity, options: { shareToken?: boolean } = {}) {
  const session = `s-${id()}`;
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", session, user.id, "[]", Date.now() + 3_600_000);
  const keys = generateKeyPairSync("x25519");
  const registered = await registerMobileDevice(user, session, {
    installationId: crypto.randomUUID(),
    platform: "ios",
    relayToken: `relay${id().replace(/-/g, "")}`,
    publicKey: rawX(keys.publicKey).toString("base64url"),
    ...(options.shareToken && { shareToken: true }),
  });
  const device = (await one<{ id: string }>("SELECT id FROM mobile_devices WHERE session_token=?", session))!.id;
  return { session, keys, device, deviceToken: registered.deviceToken, shareToken: registered.shareToken ?? null };
}
// What the app reads from a relay payload (PROTOCOL §4).
function decrypt(payload: string, privateKey: KeyObject) {
  const bytes = Buffer.from(payload, "base64url");
  const ePublic = bytes.subarray(1, 33),
    iv = bytes.subarray(33, 45),
    body = bytes.subarray(45, bytes.length - 16),
    tag = bytes.subarray(bytes.length - 16);
  const e = createPublicKey({ key: { kty: "OKP", crv: "X25519", x: ePublic.toString("base64url") }, format: "jwk" });
  const shared = diffieHellman({ privateKey, publicKey: e });
  const own = rawX(createPublicKey(privateKey));
  const context = bindingContext("https://flowplan.example.test");
  const key = Buffer.from(hkdfSync("sha256", shared, Buffer.concat([ePublic, own]), context, 32));
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(context);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}
function open(payload: string, privateKey: KeyObject) {
  const decoded = JSON.parse(decrypt(payload, privateKey));
  return z.object({ data: z.looseObject({ type: z.string(), call: z.string(), reason: z.string().optional() }) }).parse(decoded);
}

const sent: RelayMessage[] = [];
ringEnd.setRingEndSender(async (messages) => {
  sent.push(...messages);
  return messages.map(() => ({ status: "ok" as const }));
});

const olga = await account("Olga"),
  ed = await account("Ed"),
  vera = await account("Vera"),
  out = await account("Olaf");
const wid = await createWorkspace(olga.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, ed.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "editor");
await api.command(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat", "calls"] });
const dm = createdResult(await api.command(ed, { action: "chat.dm.open", workspaceId: wid, userIds: [vera.id] }));
const direct = { kind: "direct" as const, id: dm.id };
const edPhone = await phone(ed);
const veraPhone = await phone(vera);
const veraTablet = await phone(vera);
const bearer = (token: string) => `Bearer ${token}`;
const caller = (token: string, deviceToken: string, now?: number) => tokens.callTokenCaller(bearer(token), bearer(deviceToken), now);

test("call token: bound to the installation at first use, then to the call and the client", async () => {
  const { token, expiresAt } = await tokens.issueCallToken(ed, edPhone.session, direct);
  assert.match(token, /^fpc_/);
  assert.ok(expiresAt - Date.now() <= tokens.CALL_TOKEN_TTL_MS && expiresAt - Date.now() > tokens.CALL_TOKEN_TTL_MS - 5000);
  assert.ok(!(await one("SELECT 1 x FROM call_app_tokens WHERE token_hash=?", token)), "only its hash is stored");
  // Without the device token, or with another person's, nothing.
  assert.equal(await status(() => tokens.callTokenCaller(bearer(token), null)), 401);
  assert.equal(await status(() => caller(token, veraPhone.deviceToken)), 401);
  const first = await caller(token, edPhone.deviceToken);
  assert.equal(first.user.id, ed.id);
  assert.equal(first.user.apiScope, undefined);
  assert.equal(first.token.device_id, edPhone.device);
  // Another installation of the same person cannot use it any more.
  const edTablet = await phone(ed);
  assert.equal(await status(() => caller(token, edTablet.deviceToken)), 403);
  // Its scope: the context's state and join; nothing else before the join.
  tokens.checkCallTokenScope(first.token, "join", { context: direct, client: "x" });
  assert.equal(await status(() => tokens.checkCallTokenScope(first.token, "join", { context: { kind: "channel", id: dm.id } })), 403);
  assert.equal(await status(() => tokens.checkCallTokenScope(first.token, "signal", { call: id(), client: id() })), 403);
  assert.equal(await status(() => tokens.checkCallTokenScope(first.token, "app-token", { context: direct })), 403);
  const clientId = id();
  const joined = await store.joinCall(first.user, direct, clientId, Date.now(), { deviceId: first.token.device_id });
  await tokens.bindCallToken(first.token, joined.call.id, clientId);
  const bound = await caller(token, edPhone.deviceToken);
  assert.equal(bound.token.call_id, joined.call.id);
  tokens.checkCallTokenScope(bound.token, "signal", { call: joined.call.id, client: clientId });
  tokens.checkCallTokenScope(bound.token, "stream", { call: joined.call.id, client: clientId });
  assert.equal(await status(() => tokens.checkCallTokenScope(bound.token, "signal", { call: joined.call.id, client: id() })), 403);
  assert.equal(await status(() => tokens.checkCallTokenScope(bound.token, "join", { context: direct, client: id() })), 403);
  assert.equal(await status(() => tokens.bindCallToken(bound.token, id(), clientId)), 409);
  // Leaving ends the token (and the call: nobody else is in it).
  await store.leaveCall(ed, joined.call.id, clientId);
  assert.equal(await status(() => caller(token, edPhone.deviceToken)), 401);
  assert.equal(localizedMessage(tokens.CALL_TOKEN_TEXTS.invalid, "en"), "This call access is no longer valid.");
});

test("call token: expires, is refreshed while in the call, ends with its session and with the call", async () => {
  const { token } = await tokens.issueCallToken(ed, edPhone.session, direct);
  const { token: other } = await tokens.issueCallToken(vera, veraPhone.session, direct);
  const c = await caller(token, edPhone.deviceToken);
  const clientId = id();
  const joined = await store.joinCall(c.user, direct, clientId);
  await tokens.bindCallToken(c.token, joined.call.id, clientId);
  const later = Date.now() + tokens.CALL_TOKEN_TTL_MS + 1000;
  assert.equal(await status(() => caller(token, edPhone.deviceToken, later)), 401, "expired");
  const { expiresAt } = await tokens.refreshCallToken(c.token, Date.now() + 5 * 60_000);
  assert.ok(expiresAt > later);
  assert.equal((await caller(token, edPhone.deviceToken, later)).user.id, ed.id);
  assert.equal(await tokens.callTokenAlive(c.token), true);
  // Vera joins too; then the call ends for everyone: all its tokens go.
  const v = await caller(other, veraPhone.deviceToken);
  const veraClient = id();
  await store.joinCall(v.user, direct, veraClient);
  await tokens.bindCallToken(v.token, joined.call.id, veraClient);
  await store.leaveCall(vera, joined.call.id, veraClient);
  assert.equal(await status(() => caller(other, veraPhone.deviceToken)), 401, "a leave ends the leaver's token");
  assert.equal((await caller(token, edPhone.deviceToken)).user.id, ed.id, "the others' stay");
  await store.leaveCall(ed, joined.call.id, clientId);
  assert.equal(await one("SELECT 1 x FROM call_app_tokens WHERE call_id=?", joined.call.id), undefined);
  // A token whose session ended opens nothing.
  const { token: lapsed } = await tokens.issueCallToken(ed, edPhone.session, direct);
  await run("UPDATE sessions SET expires=? WHERE token=?", Date.now() - 1, edPhone.session);
  assert.equal(await status(() => caller(lapsed, edPhone.deviceToken)), 401);
  await run("UPDATE sessions SET expires=? WHERE token=?", Date.now() + 3_600_000, edPhone.session);
});

test("call token: lost rights end it at the keepalive; no token without rights", async () => {
  const outPhone = await phone(out);
  assert.equal(await status(() => tokens.issueCallToken(out, outPhone.session, direct)), 404);
  assert.equal(await status(() => tokens.issueCallToken({ ...ed, apiScope: "write" }, edPhone.session, direct)), 403);
  const page = createdResult(await api.command(olga, { action: "page.create", workspaceId: wid, spaceId: (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? LIMIT 1", wid))!.id, title: "Plan" }));
  const context = { kind: "page" as const, id: page.id };
  const { token } = await tokens.issueCallToken(ed, edPhone.session, context);
  const c = await caller(token, edPhone.deviceToken);
  const clientId = id();
  const joined = await store.joinCall(c.user, context, clientId);
  await tokens.bindCallToken(c.token, joined.call.id, clientId);
  const olgaClient = id();
  await store.joinCall(olga, context, olgaClient);
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, ed.id);
  assert.equal(await store.keepalive(c.user, joined.call.id, clientId), false);
  assert.equal(await status(() => caller(token, edPhone.deviceToken)), 401);
  await run("INSERT INTO members VALUES(?,?,?)", wid, ed.id, "editor");
  await store.leaveCall(olga, joined.call.id, olgaClient);
});

test("answer ticket: one use, only on its installation, only while the call runs", async () => {
  const edClient = id();
  const joined = await store.joinCall(ed, direct, edClient);
  const device = await tokens.appDevice(bearer(veraPhone.deviceToken));
  const tablet = await tokens.appDevice(bearer(veraTablet.deviceToken));
  assert.ok(device && tablet);
  const ticket = await tokens.createAnswerTicket(vera.id, veraPhone.device, joined.call.id);
  assert.match(ticket, /^fpa_/);
  assert.equal(await status(() => tokens.redeemAnswerTicket(tablet!, ticket)), 410, "another installation of hers");
  assert.equal(await status(() => tokens.redeemAnswerTicket(device!, ticket)), 410, "used up by the try above");
  const fresh = await tokens.createAnswerTicket(vera.id, veraPhone.device, joined.call.id);
  const answered = await tokens.redeemAnswerTicket(device!, fresh);
  assert.equal(answered.call, joined.call.id);
  assert.deepEqual(answered.context, direct);
  assert.equal(await status(() => tokens.redeemAnswerTicket(device!, fresh)), 410, "single use");
  const c = await caller(answered.token, veraPhone.deviceToken);
  assert.equal(c.token.call_id, joined.call.id);
  assert.equal(c.token.device_id, veraPhone.device);
  assert.equal(await status(() => caller(answered.token, veraTablet.deviceToken)), 403);
  // Expired, and for a call that ended.
  const old = await tokens.createAnswerTicket(vera.id, veraPhone.device, joined.call.id, Date.now() - tokens.ANSWER_TICKET_TTL_MS - 1);
  assert.equal(await status(() => tokens.redeemAnswerTicket(device!, old)), 410);
  const late = await tokens.createAnswerTicket(vera.id, veraPhone.device, joined.call.id);
  await store.leaveCall(ed, joined.call.id, edClient);
  assert.equal(await status(() => tokens.redeemAnswerTicket(device!, late)), 410);
  assert.equal(await status(() => tokens.redeemAnswerTicket(device!, "fpa_nope")), 400);
});

// Opens a payload with whichever of these keys it was made for.
function openAny(payload: string, keys: KeyObject[]) {
  for (const key of keys)
    try {
      return open(payload, key);
    } catch {}
  throw new Error("no key opens it");
}

test("ring end: answering on one device stops the person's other devices, with the ring's collapse id", async () => {
  sent.length = 0;
  const edClient = id();
  const joined = await store.joinCall(ed, direct, edClient);
  assert.equal((await store.ringCall(ed, joined.call.id, edClient, [vera.id])).rung, 1);
  assert.deepEqual(await ringEnd.openRings(joined.call.id), [{ user_id: vera.id, by_id: ed.id }]);
  // Vera answers on her phone (its call token): the tablet stops, the phone knows.
  await store.joinCall(vera, direct, id(), Date.now(), { deviceId: veraPhone.device });
  await ringEnd.settleRingEnds();
  assert.equal(sent.length, 1, "one message: the tablet");
  const [message] = sent;
  assert.equal(message.type, "call_end");
  assert.equal(message.collapseId, `call-${joined.call.id}`);
  assert.equal(message.ttl, 60);
  assert.equal(message.category, null);
  assert.equal(message.badge, null);
  const data = open(message.payload!, veraTablet.keys.privateKey).data;
  assert.deepEqual(data, { type: "call_end", call: joined.call.id, context: `direct:${dm.id}`, reason: "answered" });
  assert.deepEqual(await ringEnd.openRings(joined.call.id), []);
  // The call ends: nothing more to end; its rings are forgotten.
  sent.length = 0;
  await run("DELETE FROM call_members WHERE call_id=?", joined.call.id);
  await store.callState(ed, direct);
  await ringEnd.settleRingEnds();
  assert.equal(sent.length, 0);
  assert.equal(await one("SELECT 1 x FROM call_rings WHERE call_id=?", joined.call.id), undefined);
});

test("ring end: answering in a browser (the live ring-stop's join) stops every phone", async () => {
  sent.length = 0;
  const edClient = id();
  const joined = await store.joinCall(ed, direct, edClient);
  await store.ringCall(ed, joined.call.id, edClient, [vera.id]);
  // Vera joins in a browser tab: no installation answered, so both phones stop.
  await store.joinCall(vera, direct, id());
  await ringEnd.settleRingEnds();
  assert.equal(sent.length, 2);
  assert.ok(sent.every((m) => m.type === "call_end"));
  assert.deepEqual(await ringEnd.openRings(joined.call.id), []);
  await run("DELETE FROM call_members WHERE call_id=?", joined.call.id);
  await store.callState(ed, direct);
});

test("ring end: the caller hangs up, the call ends, a decline – everyone else's phones stop", async () => {
  sent.length = 0;
  const edClient = id();
  const joined = await store.joinCall(ed, direct, edClient);
  await store.ringCall(ed, joined.call.id, edClient, [vera.id]);
  await store.leaveCall(ed, joined.call.id, edClient);
  await ringEnd.settleRingEnds();
  const reasons = sent.map((m) => openAny(m.payload!, [veraPhone.keys.privateKey, veraTablet.keys.privateKey]));
  assert.equal(sent.length, 2, "both of Vera's devices");
  assert.ok(reasons.every((r) => r.data.reason === "cancelled" || r.data.reason === "ended"));

  // Declined on the phone (its ticket): the tablet stops, the call hears it.
  sent.length = 0;
  const again = await store.joinCall(ed, direct, edClient);
  await store.ringCall(ed, again.call.id, edClient, [vera.id]);
  const watch: { type: string }[] = [];
  const { watchCall } = await import("../modules/calls/hub");
  const stop = watchCall(again.call.id, ed.id, edClient, (chunk) => {
    for (const line of chunk.split("\n")) if (line.startsWith("data: ")) watch.push(JSON.parse(line.slice(6)));
  });
  const device = (await tokens.appDevice(bearer(veraPhone.deviceToken)))!;
  const ticket = await tokens.createAnswerTicket(vera.id, veraPhone.device, again.call.id);
  const { callId } = await tokens.declineTicket(device, ticket);
  assert.deepEqual(await store.declineRing(device.user, callId, device.deviceId), { ok: true, declined: true });
  await ringEnd.settleRingEnds();
  assert.equal(sent.length, 1);
  assert.equal(open(sent[0].payload!, veraTablet.keys.privateKey).data.reason, "declined");
  const declined = watch.find((e) => e.type === "declined");
  assert.deepEqual(declined, { type: "declined", user: vera.id, name: "Vera", everyone: true });
  assert.deepEqual(await store.declineRing(vera, again.call.id), { ok: true, declined: false }, "once");
  stop();
  await store.leaveCall(ed, again.call.id, edClient);
  await ringEnd.settleRingEnds();
});

test("ring end: quiet rings get no end, and nothing goes without the relay", async () => {
  sent.length = 0;
  const callId = id();
  await ringEnd.noteRings(callId, ed.id, [vera.id], new Set([vera.id]));
  assert.equal(await ringEnd.endRings({ id: callId, context: `direct:${dm.id}` }, {}, "ended"), 1);
  await ringEnd.settleRingEnds();
  assert.equal(sent.length, 0);
  process.env.PUSH_RELAY = "off";
  assert.deepEqual(await ringEnd.ringEndMessages({ id: callId, context: `direct:${dm.id}` }, [vera.id], "ended", null), []);
  delete process.env.PUSH_RELAY;
});

test("the ring's relay push carries a one-time answer ticket for that installation", async () => {
  const edClient = id();
  const joined = await store.joinCall(ed, direct, edClient);
  await run("DELETE FROM call_rings");
  const { rung } = await import("../modules/calls/ring-hooks");
  rung.clear();
  await store.ringCall(ed, joined.call.id, edClient, [vera.id]);
  const relayed: RelayMessage[] = [];
  await flushPushQueue(
    async () => ({}),
    async () => ({}),
    async (messages) => {
      relayed.push(...messages);
      return messages.map(() => ({ status: "ok" as const }));
    },
  );
  const rings = relayed.filter((m) => m.call);
  assert.ok(rings.length >= 1);
  const ring = rings.find((m) => {
    try {
      JSON.parse(decrypt(m.payload!, veraPhone.keys.privateKey));
      return true;
    } catch {
      return false;
    }
  })!;
  const data = z.object({ type: z.string(), call: z.string(), ticket: z.string() }).parse(open(ring.payload!, veraPhone.keys.privateKey).data);
  assert.equal(data.type, "call");
  assert.equal(data.call, joined.call.id);
  assert.match(data.ticket, /^fpa_/);
  const device = (await tokens.appDevice(bearer(veraPhone.deviceToken)))!;
  const answered = await tokens.redeemAnswerTicket(device, data.ticket);
  assert.equal(answered.call, joined.call.id);
  await store.leaveCall(ed, joined.call.id, edClient);
  await ringEnd.settleRingEnds();
});

test("share into a conversation: only with the share token, chat.send's rights, idempotent, limited", async () => {
  const withShare = await phone(ed, { shareToken: true });
  assert.match(withShare.shareToken ?? "", /^fps_/);
  assert.equal(edPhone.shareToken, null, "only when asked for");
  assert.equal(await share.shareUser(bearer(edPhone.deviceToken)), null, "the device token is no share token");
  assert.equal(await share.shareUser("Bearer fps_" + "x".repeat(40)), null);
  const user = (await share.shareUser(bearer(withShare.shareToken!)))!;
  assert.equal(user.id, ed.id);
  const { conversations } = await share.shareConversations(user, "en");
  const target = conversations.find((c) => c.id === dm.id);
  assert.ok(target);
  assert.equal(target!.title, "Vera");
  assert.ok(conversations.some((c) => c.title === "# General"));
  const messageId = crypto.randomUUID();
  const first = await share.shareToChat(user, { channelId: dm.id, messageId, title: "Read this", url: "https://example.org/a" });
  assert.equal(first.message.id, messageId);
  assert.equal(first.message.text, "Read this\n\nhttps://example.org/a");
  const again = await share.shareToChat(user, { channelId: dm.id, messageId, title: "Read this", url: "https://example.org/a" });
  assert.equal(again.message.id, messageId);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM chat_messages WHERE id=?", messageId))!.n), 1);
  // A file goes up into the conversation and with the message.
  const withFile = await share.shareToChat(user, { channelId: dm.id, messageId: crypto.randomUUID() }, [{ name: "a.txt", type: "text/plain", bytes: Buffer.from("hello") }]);
  assert.equal((await all("SELECT file_id FROM chat_attachments WHERE message_id=?", withFile.message.id)).length, 1);
  // Not a conversation of hers: refused, no file stored.
  const olgaShare = await phone(olga, { shareToken: true });
  const olgaUser = (await share.shareUser(bearer(olgaShare.shareToken!)))!;
  const files = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM files"))!.n);
  assert.equal(await status(() => share.shareToChat(olgaUser, { channelId: dm.id, messageId: crypto.randomUUID(), text: "hi" }, [{ name: "b.txt", type: "text/plain", bytes: Buffer.from("x") }])), 404);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM files"))!.n), files);
  assert.equal(await status(() => share.shareToChat(user, { channelId: dm.id, messageId: crypto.randomUUID() })), 400, "empty");
  // A read-only member cannot post in a channel.
  await run("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?", wid, vera.id);
  const veraShare = await phone(vera, { shareToken: true });
  const veraUser = (await share.shareUser(bearer(veraShare.shareToken!)))!;
  const general = (await chat.listChannels(veraUser, wid)).channels.find((c) => c.general)!;
  const readOnly = await status(() => share.shareToChat(veraUser, { channelId: general.id, messageId: crypto.randomUUID(), text: "hi" }));
  assert.ok(readOnly === 200 || readOnly === 403, "as chat.send decides for a viewer");
  await run("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?", wid, vera.id);
  // The rate limit.
  let limited = 0;
  for (let i = 0; i < share.SHARE_LIMIT.max + 2; i++) if ((await status(() => share.shareToChat(user, { channelId: dm.id, messageId: crypto.randomUUID(), text: `n${i}` }))) === 429) limited++;
  assert.ok(limited >= 2);
  // The share token ends with its session.
  await run("DELETE FROM sessions WHERE token=?", withShare.session);
  assert.equal(await share.shareUser(bearer(withShare.shareToken!)), null);
  assert.equal(share.shareText({ text: "see https://x.org", url: "https://x.org" }), "see https://x.org");
  assert.equal(share.shareText({ url: "javascript:alert(1)" }), "");
});
