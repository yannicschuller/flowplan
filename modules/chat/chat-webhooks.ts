// Incoming webhooks of chat channels (#1234, schema 207, modules/platform/db.ts
// migrateChatWebhooks): an address per webhook that external tools – CI,
// monitoring (Alertmanager, Uptime Kuma), backups, Forgejo/GitHub/GitLab –
// post Slack-compatible messages to, without an account.
//
//   GET /api/chat/webhooks?channel=      the channel's webhooks (channel admins)
//   chat.webhook.create {channelId, name}  a new webhook: its address, once
//   chat.webhook.regenerate {webhookId}    a new address, the old one stops at once
//   chat.webhook.revoke {webhookId}        the address stops; its messages stay
//   POST /api/chat/webhooks/<token>        a message (app/api/chat/webhooks/[token])
//
// Who: channel admins (modules/chat/chat.ts chatAccess channelAdmin – who manages the
// space, who created the channel, who was promoted) of a channel in a space
// that is not end-to-end encrypted (the server could not write there).
// Every change is in the activity log.
//
// The token (fpcw_ and 32 random bytes) is the address's only secret: it is
// shown once, on creation and regeneration; only its SHA-256 and its last
// four characters are stored. It never goes into a log: metrics and error
// reports keep a route pattern (modules/platform/metrics.ts routeKey), never the path.
//
// A delivery: application/json, or application/x-www-form-urlencoded with
// the JSON in `payload` (as Slack takes it); at most WEBHOOK_BODY_BYTES and
// WEBHOOK_RATE per webhook (modules/platform/action-limits.ts, shared in cluster mode).
// The message's author is the webhook (its name, or the payload's
// `username`) – never a person; its text never mentions anyone
// (modules/chat/chat-webhook-format.ts). Answers are plain text like Slack's: "ok", or
// an error word – invalid_token (403), invalid_payload / no_text (400),
// no_service (404: chat switched off for the instance or the workspace),
// channel_not_found / channel_is_archived (404), rate_limited (429).
// Only the app's own address takes deliveries: the address for public
// pages and custom domains answer 404 (app/api/chat/webhooks/[token]).
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { all, audit, id, one, run, transaction } from "@/modules/platform/db";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { postWebhookMessage } from "./chat-messages";
import { CHAT_TEXTS, chatEnabled, requireChannel, type ChatChannel } from "@/modules/chat/chat-access";
import { encryptedSpace } from "@/modules/auth/e2ee-server";
import { requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import { cleanName } from "./chat-slack-format";
import { parseWebhookPayload, WebhookPayloadRefused, WEBHOOK_LIMITS, type WebhookPost } from "./chat-webhook-format";
import type { JsonValue } from "@/modules/shared/json-value";
import type { Identity, Space } from "@/modules/shared/types";

export const WEBHOOK_TEXTS = {
  noManage: "Eingehende Webhooks verwalten nur Kanal-Admins.",
  notChannel: "Eingehende Webhooks gibt es nur in Kanälen.",
  encrypted: "In verschlüsselten Bereichen gibt es keine eingehenden Webhooks: Der Server kann dort nichts schreiben.",
  notFound: "Diesen Webhook gibt es nicht (mehr).",
  tooMany: "Ein Kanal hat höchstens 20 eingehende Webhooks.",
} as const;
export const WEBHOOKS_PER_CHANNEL = 20;
// Bytes of one delivery (a long Alertmanager group fits easily).
export const WEBHOOK_BODY_BYTES = 128 * 1024;
// Deliveries per webhook: a burst a minute and an hourly ceiling.
export const WEBHOOK_RATE = { minute: 60, hour: 1000 } as const;

const PREFIX = "fpcw_";
const TOKEN = /^fpcw_[A-Za-z0-9_-]{43}$/;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const newToken = () => `${PREFIX}${randomBytes(32).toString("base64url")}`;
export const webhookUrl = (token: string) => `${appUrl().replace(/\/$/, "")}/api/chat/webhooks/${token}`;

const uuid = z.uuid();
const fail = (status: number, text: string): never => {
  throw new HttpError(status, text);
};

type WebhookRow = {
  id: string;
  channel_id: string;
  name: string;
  token_hash: string;
  token_hint: string;
  created_by: string | null;
  created_at: number;
  rotated_at: number | null;
  last_used_at: number | null;
};
export type ChatWebhookView = {
  id: string;
  name: string;
  // The address's last four characters (to tell two apart).
  hint: string;
  createdBy: { id: string; name: string } | null;
  createdAt: number;
  rotatedAt: number | null;
  lastUsedAt: number | null;
};

async function view(row: WebhookRow): Promise<ChatWebhookView> {
  const creator = row.created_by ? await one<{ id: string; name: string }>("SELECT id,name FROM users WHERE id=?", row.created_by) : undefined;
  return {
    id: row.id,
    name: row.name,
    hint: row.token_hint,
    createdBy: creator ? { id: creator.id, name: creator.name } : null,
    createdAt: Number(row.created_at),
    rotatedAt: row.rotated_at == null ? null : Number(row.rotated_at),
    lastUsedAt: row.last_used_at == null ? null : Number(row.last_used_at),
  };
}

// The channel, for a channel admin of an unencrypted space; `change`: chat
// is on and the channel is not archived.
async function requireWebhookChannel(user: Identity, channelId: Parameters<typeof uuid.parse>[0], change: boolean) {
  const { channel, access } = await requireChannel(user, channelId);
  if (channel.kind !== "channel") fail(400, WEBHOOK_TEXTS.notChannel);
  if (!access.channelAdmin) fail(403, WEBHOOK_TEXTS.noManage);
  if (access.encrypted) fail(409, WEBHOOK_TEXTS.encrypted);
  if (change) {
    await requireModuleIn("chat", channel.workspace_id);
    if (channel.archived_at) fail(409, CHAT_TEXTS.archived);
  }
  return channel;
}
async function requireWebhook(user: Identity, webhookId: Parameters<typeof uuid.parse>[0], change: boolean) {
  const row = await one<WebhookRow>("SELECT * FROM chat_webhooks WHERE id=?", uuid.parse(webhookId));
  if (!row) fail(404, WEBHOOK_TEXTS.notFound);
  const channel = await requireWebhookChannel(user, row!.channel_id, change);
  return { row: row!, channel };
}

// GET /api/chat/webhooks?channel=: the channel's webhooks, newest first.
// `available`: webhooks can be made here (not in direct conversations or
// encrypted spaces) – the list is then empty.
export async function listWebhooks(user: Identity, channelId: Parameters<typeof uuid.parse>[0]) {
  const { channel, access } = await requireChannel(user, channelId);
  const none: ChatWebhookView[] = [];
  if (channel.kind !== "channel" || access.encrypted) return { available: false, webhooks: none };
  if (!access.channelAdmin) fail(403, WEBHOOK_TEXTS.noManage);
  const rows = await all<WebhookRow>("SELECT * FROM chat_webhooks WHERE channel_id=? ORDER BY created_at DESC,id", channel.id);
  const webhooks: ChatWebhookView[] = [];
  for (const row of rows) webhooks.push(await view(row));
  return { available: true, webhooks };
}

const webhookName = z
  .string()
  .transform((v) => cleanName(v, WEBHOOK_LIMITS.name))
  .pipe(z.string().min(1));

// chat.webhook.create: the webhook and its address (shown this once).
const createWebhookInput = z.object({ channelId: uuid, name: webhookName });
export async function createWebhook(user: Identity, input: Parameters<typeof createWebhookInput.parse>[0]) {
  const b = createWebhookInput.parse(input);
  const channel = await requireWebhookChannel(user, b.channelId, true);
  const count = Number((await one<{ n: number | string }>("SELECT COUNT(*) n FROM chat_webhooks WHERE channel_id=?", channel.id))?.n || 0);
  if (count >= WEBHOOKS_PER_CHANNEL) fail(409, WEBHOOK_TEXTS.tooMany);
  const token = newToken();
  const webhookId = id();
  await run(
    "INSERT INTO chat_webhooks(id,channel_id,name,token_hash,token_hint,created_by,created_at) VALUES(?,?,?,?,?,?,?)",
    webhookId,
    channel.id,
    b.name,
    hashToken(token),
    token.slice(-4),
    user.id,
    Date.now(),
  );
  await audit(user.id, "chat.webhook.create", channel.id, b.name);
  const row = (await one<WebhookRow>("SELECT * FROM chat_webhooks WHERE id=?", webhookId))!;
  return { webhook: await view(row), url: webhookUrl(token) };
}

// chat.webhook.regenerate: a new address; the old one stops at once.
const webhookInput = z.object({ webhookId: uuid });
export async function regenerateWebhook(user: Identity, input: Parameters<typeof webhookInput.parse>[0]) {
  const b = webhookInput.parse(input);
  const { row, channel } = await requireWebhook(user, b.webhookId, true);
  const token = newToken();
  await run("UPDATE chat_webhooks SET token_hash=?,token_hint=?,rotated_at=? WHERE id=?", hashToken(token), token.slice(-4), Date.now(), row.id);
  await audit(user.id, "chat.webhook.regenerate", channel.id, row.name);
  const fresh = (await one<WebhookRow>("SELECT * FROM chat_webhooks WHERE id=?", row.id))!;
  return { webhook: await view(fresh), url: webhookUrl(token) };
}

// chat.webhook.revoke: the address stops; the messages it posted stay.
// Also in an archived channel or with chat off (cleaning up stays possible).
export async function revokeWebhook(user: Identity, input: Parameters<typeof webhookInput.parse>[0]) {
  const b = webhookInput.parse(input);
  const { row, channel } = await requireWebhook(user, b.webhookId, false);
  await run("DELETE FROM chat_webhooks WHERE id=?", row.id);
  await audit(user.id, "chat.webhook.revoke", channel.id, row.name);
  return { ok: true };
}

// ---- Deliveries ----

export type WebhookAnswer = { status: number; body: string; retryAfter?: number };
const answer = (status: number, body: string, retryAfter?: number): WebhookAnswer => ({ status, body, ...(!!retryAfter && { retryAfter }) });

// The payload's JSON: the body itself, or the form field `payload`.
function payloadOf(contentType: string | null, body: Buffer): WebhookPost {
  const type = (contentType || "").split(";")[0].trim().toLowerCase();
  const text = body.toString("utf8");
  const json = type === "application/x-www-form-urlencoded" ? new URLSearchParams(text).get("payload") : text;
  if (!json) throw new WebhookPayloadRefused("invalid_payload");
  return parseWebhookPayload(jsonOf(json));
}
function jsonOf(json: string): JsonValue {
  try {
    return JSON.parse(json);
  } catch {
    throw new WebhookPayloadRefused("invalid_payload");
  }
}

// POST /api/chat/webhooks/<token>.
export async function receiveWebhook(token: string, contentType: string | null, body: Buffer, now = Date.now()): Promise<WebhookAnswer> {
  if (!TOKEN.test(token)) return answer(403, "invalid_token");
  const hook = await one<WebhookRow>("SELECT * FROM chat_webhooks WHERE token_hash=?", hashToken(token));
  if (!hook) return answer(403, "invalid_token");
  const channel = await one<ChatChannel>("SELECT * FROM chat_channels WHERE id=?", hook.channel_id);
  if (!channel || channel.kind !== "channel") return answer(404, "channel_not_found");
  if (!(await chatEnabled(channel.workspace_id))) return answer(404, "no_service");
  const space = channel.space_id ? await one<Space>("SELECT * FROM spaces WHERE id=?", channel.space_id) : undefined;
  if (!space || space.deleted_at || space.workspace_id !== channel.workspace_id || (await encryptedSpace(space.id))) return answer(404, "channel_not_found");
  if (channel.archived_at) return answer(404, "channel_is_archived");
  if (!allow(`chat-hook:${hook.id}`, WEBHOOK_RATE.minute, 60_000, now)) return answer(429, "rate_limited", 60);
  if (!allow(`chat-hook-hour:${hook.id}`, WEBHOOK_RATE.hour, 3_600_000, now)) return answer(429, "rate_limited", 3600);
  let post: WebhookPost;
  try {
    post = payloadOf(contentType, body);
  } catch (e) {
    if (e instanceof WebhookPayloadRefused) return answer(400, e.code);
    throw e;
  }
  const shown = post;
  // One transaction: the conversation's next number is taken under its row
  // lock (as modules/chat/chat.ts sendMessage inside a command).
  await transaction(async () => {
    await postWebhookMessage(channel, { webhookId: hook.id, name: shown.username || hook.name, icon: shown.icon, text: shown.text, cards: shown.cards, summary: shown.summary }, now);
    await run("UPDATE chat_webhooks SET last_used_at=? WHERE id=?", now, hook.id);
  });
  return answer(200, "ok");
}
