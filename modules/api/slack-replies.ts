// Thread replies from Slack back into Flowplan: a Slack webhook with a bot
// token remembers the ts of every message it posts (webhook_messages); with
// the app's signing secret, Slack's Event Subscriptions send replies in
// those threads to /api/webhooks/slack/<id>, and each one becomes a comment
// on the record (or page), written as the person who set up the webhook.
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { webhooksTable } from "@/modules/platform/db-schema/webhooks";
import { webhookMessagesTable } from "@/modules/platform/db-schema/webhook-messages";
import { groupMembersTable } from "@/modules/platform/db-schema/group-members";
import { HttpError } from "@/modules/platform/http-error";
import { command } from "./api";
import { openSecret } from "@/modules/platform/secrets";
import { quietly } from "@/modules/notifications/webhooks";
import { moduleOff } from "@/modules/feature-modules/instance-modules";
import { claimOnce } from "@/modules/platform/replay-guard";
import type { Identity } from "@/modules/shared/types";
import { z } from "zod";

// Slack's signature: v0=HMAC-SHA256("v0:<timestamp>:<body>"), at most five
// minutes old.
export function verifySlackSignature(secret: string, timestamp: string | null, signature: string | null, body: string, now = Date.now()) {
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  const expected = Buffer.from("v0=" + createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex"));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// Slack mrkdwn to plain text: <url|label> → label (url), <@U1> stays a
// handle, entities decoded.
export function slackToPlain(text: string) {
  return text
    .replace(/<([^<>|]+)\|([^<>]+)>/g, (_, url: string, label: string) => (url.startsWith("http") ? `${label} (${url})` : label))
    .replace(/<(https?:[^<>]+)>/g, "$1")
    .replace(/<[@#!]([^<>]+)>/g, "@$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
}

export async function receiveSlackEvent(hookId: string, headers: Headers, body: string) {
  const [hook] = await orm
    .select({ id: webhooksTable.id, format: webhooksTable.format, credentials: webhooksTable.credentials, created_by: webhooksTable.created_by })
    .from(webhooksTable)
    .where(eq(webhooksTable.id, hookId));
  if (!hook || hook.format !== "slack" || !hook.credentials) throw new HttpError(404, "Unbekannter Webhook.");
  let secret = "";
  try {
    const credentials: { signingSecret?: string } = JSON.parse(openSecret(hook.credentials, `webhook:${hook.id}`));
    secret = credentials.signingSecret || "";
  } catch (error) {
    if (error == null) throw error;
    const name = z.util.isObject(error) || error instanceof Function ? error.name : undefined;
    console.warn(`Slack webhook ${hook.id}: its stored credentials cannot be read (${String(name)}).`);
  }
  if (!secret) throw new HttpError(404, "Unbekannter Webhook.");
  if (!verifySlackSignature(secret, headers.get("x-slack-request-timestamp"), headers.get("x-slack-signature"), body))
    throw new HttpError(401, "Ungültige Signatur.");
  const payload: {
    type?: string;
    challenge?: string;
    event_id?: string;
    event?: { type?: string; subtype?: string; bot_id?: string; text?: string; ts?: string; thread_ts?: string };
  } = JSON.parse(body);
  if (payload.type === "url_verification") return { challenge: String(payload.challenge || "") };
  // Slack retries when the first answer was slow; the comment exists already.
  if (headers.get("x-slack-retry-num")) return { ok: true, ignored: "retry" };
  // A signature is accepted five minutes either side of its timestamp: in
  // that window each event counts once, whoever sends it again
  // (modules/platform/replay-guard.ts).
  if (payload.type === "event_callback") {
    if (!z.string().safeParse(payload.event_id).success || !payload.event_id) return { ok: true, ignored: "event" };
    if ((await claimOnce(`slack:${hook.id}:${payload.event_id.slice(0, 100)}`, "", 10 * 60_000)) !== "new") return { ok: true, ignored: "retry" };
  }
  const event = payload.event;
  if (payload.type !== "event_callback" || event?.type !== "message" || event.subtype || event.bot_id) return { ok: true, ignored: "event" };
  const reply = z.string().safeParse(event.text);
  if (!event.thread_ts || event.thread_ts === event.ts || !reply.success) return { ok: true, ignored: "not a reply" };
  const [message] = await orm
    .select({ page_id: webhookMessagesTable.page_id, row_id: webhookMessagesTable.row_id })
    .from(webhookMessagesTable)
    .where(and(eq(webhookMessagesTable.webhook_id, hook.id), eq(webhookMessagesTable.ts, event.thread_ts)));
  if (!message) return { ok: true, ignored: "unknown thread" };
  // Raw: read as an Identity (every column of users).
  const person = hook.created_by ? (await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0", hook.created_by)) : undefined;
  if (!person) return { ok: true, ignored: "no author" };
  const identity: Identity = {
    ...person,
    groups: (await orm.select({ group_id: groupMembersTable.group_id }).from(groupMembersTable).where(eq(groupMembersTable.user_id, person.id))).map((g) => g.group_id),
    isAdmin: false,
  };
  const text = slackToPlain(reply.data).slice(0, 4990);
  if (!text) return { ok: true, ignored: "empty" };
  // Comments switched off for the instance (#794): Slack is not told off.
  if (await moduleOff("comments")) return { ok: true, ignored: "comments off" };
  // As a comment of the webhook's owner (rights checked as for them); the
  // Slack webhook itself gets no echo of its own thread.
  await quietly(hook.id, async () =>
    await command(identity, { action: "comment.create", pageId: message.page_id, rowId: message.row_id || undefined, body: `Slack: ${text}` }, true),
  );
  return { ok: true };
}
