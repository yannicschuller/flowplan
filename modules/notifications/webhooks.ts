// Webhooks: workspace owners (in the settings, or with a write API token,
// e.g. the n8n community node) register an address that receives a POST for
// selected events (new, changed or finished records, form answers, new
// pages, comments, mentions, a daily digest of due records). Each delivery
// is signed (X-Flowplan-Signature: sha256=HMAC of the body with the
// webhook's secret), queued and retried. Internal addresses are refused
// unless FLOWPLAN_WEBHOOK_ALLOW_PRIVATE=true (e.g. Home Assistant or n8n in
// the same network).
//
// Besides the JSON envelope a webhook can speak a chat platform's format
// (Slack, Matrix, Microsoft Teams, Discord): the message is rendered from
// the event at delivery time with the webhook's templates
// (modules/notifications/notification-templates.ts). Credentials for the Matrix client API
// and Slack's chat.postMessage are sealed (modules/platform/secrets.ts), and so are
// the signing secret and the address (the credential itself for Slack,
// Discord and Teams incoming webhooks) – modules/platform/sealed-values.ts.
//
// A webhook speaks for the person who set it up: it only receives what
// they may read (pages, private spaces, private records); properties with
// a read rule are never sent at all. Bookings (#1657) go only to webhooks of
// somebody who may follow them (modules/appointments/follow.ts), so nobody else
// can add these events to a webhook, or change one that has them.
import { errorMessage } from "@/modules/platform/error-message";
import { isBookingEvent, type WebhookEvent } from "@/modules/notifications/webhook-events";
export { webhookEvents, type BookingEvent, type WebhookEvent } from "@/modules/notifications/webhook-events";
import { createHmac, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { z } from "zod";
import { and, asc, count, desc, eq, isNotNull, isNull, like, lt, lte, sql } from "drizzle-orm";
import { id, lockFor, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { webhookDeliveriesTable } from "@/modules/platform/db-schema/webhook-deliveries";
import { webhookMessagesTable } from "@/modules/platform/db-schema/webhook-messages";
import { webhooksTable } from "@/modules/platform/db-schema/webhooks";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { HttpError } from "@/modules/platform/http-error";
import { privateAddress, safeSend } from "@/modules/platform/safe-fetch";
import { openWebhookSecret, openWebhookUrl, sealWebhookSecret, sealWebhookUrl } from "@/modules/platform/sealed-values";
import { openSecret, sealSecret } from "@/modules/platform/secrets";
import {
  chatFormats,
  hookConfigSchema,
  matrixSendUrl,
  matrixWebhookBody,
  noticeEvents,
  renderPayload,
  renderMatrix,
  sampleNotice,
  SLACK_POST_MESSAGE,
  templatesSchema,
  type ChatFormat,
  type HookConfig,
  type Templates,
} from "./notification-templates";
import { dueItems, localClock, recordUrl } from "./notification-events";
import { type DeliveryEnvelope, hookReader, parseConfig, queueDelivery, registerMentionEvent, registerWebhookDispatch, requireHookPage, requireOwner, runtime } from "./webhook-emit";
import type { Identity } from "@/modules/shared/types";
import { mapAsync } from "@/modules/shared/each-async";
import { notificationHooks } from "./notification-hooks";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { ensureCatalog } from "@/modules/i18n/i18n-catalogs-server";

// The emit leaf (./webhook-emit) queues events without loading the delivery
// path; registering here keeps its in-process dispatch and the workflow
// mention trigger (modules/workflows/hooks.ts) working for its callers.
registerWebhookDispatch(dispatchWebhooks);
// Wrapped: hooks.ts may not have evaluated yet when this module loads in a
// cycle (its triggers reach this leaf first); the binding reads at call time.
registerMentionEvent((pageId, rowId, userId, actorId) => notificationHooks().workflows.mentionEvent(pageId, rowId, userId, actorId));
export { emitBookingWebhook, emitWebhook, mentionWebhook, queueWorkflowMessage, quietly } from "./webhook-emit";

const eventIds = noticeEvents;
const allowPrivate = () => process.env.FLOWPLAN_WEBHOOK_ALLOW_PRIVATE === "true";

type Credentials = { token?: string; signingSecret?: string };
type HookRow = {
  id: string;
  workspace_id: string;
  created_by: string | null;
  url: string;
  secret: string;
  format: ChatFormat;
  config: string;
  templates: string;
  credentials: string | null;
};
const w = webhooksTable,
  wd = webhookDeliveriesTable;
// Every column of HookRow.
const HOOK_ROW = { id: w.id, workspace_id: w.workspace_id, created_by: w.created_by, url: w.url, secret: w.secret, format: sql<ChatFormat>`${w.format}`, config: w.config, templates: w.templates, credentials: w.credentials };
// A workspace's webhook as HookRow.
const hookOf = async (hookId: string, workspaceId: string): Promise<HookRow | undefined> =>
  (await orm.select(HOOK_ROW).from(w).where(and(eq(w.id, hookId), eq(w.workspace_id, workspaceId))).limit(1))[0];

// Address and signing secret; unsealed values from before are read as
// they are. Throws when they were sealed with a key that is not here.
const hookUrl = (hook: { id: string; url: string }) => openWebhookUrl(hook);
function shownUrl(hook: { id: string; url: string }) {
  try {
    return hookUrl(hook);
  } catch {
    return "";
  }
}

async function checkTarget(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError(400, "Ungültige Adresse.");
  }
  if (url.protocol !== "https:" && !(allowPrivate() && url.protocol === "http:"))
    throw new HttpError(400, "Webhooks brauchen eine HTTPS-Adresse.");
  if (url.username || url.password) throw new HttpError(400, "Zugangsdaten gehören nicht in die Adresse.");
  if (allowPrivate()) return url;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (!addresses.length) throw new HttpError(400, "Die Adresse ist nicht erreichbar.");
  if (addresses.some(privateAddress))
    throw new HttpError(400, "Interne Adressen sind für Webhooks gesperrt (FLOWPLAN_WEBHOOK_ALLOW_PRIVATE).");
  return url;
}

const sealedFor = (hookId: string) => `webhook:${hookId}`;
function openCredentials(hook: { id: string; credentials: string | null }): Credentials {
  if (!hook.credentials) return {};
  try {
    return JSON.parse(openSecret(hook.credentials, sealedFor(hook.id)));
  } catch {
    return {};
  }
}
const parseTemplates = (raw: string): Templates => {
  const parsed = templatesSchema.safeParse(JSON.parse(raw || "{}"));
  return parsed.success ? parsed.data : {};
};

const credentialsInput = z.object({
  token: z.string().trim().min(8).max(500).optional(),
  signingSecret: z.string().trim().min(8).max(200).optional(),
});
const hookFields = {
  events: z.array(z.enum(eventIds)).min(1),
  pageId: z.uuid().nullable().optional(),
  format: z.enum(chatFormats).default("json"),
  templates: templatesSchema.default({}),
  config: hookConfigSchema.prefault({}),
};
const createInput = z.object({ workspaceId: z.uuid(), url: z.string().max(2000), ...hookFields, credentials: credentialsInput.optional() });
const updateInput = z.object({
  workspaceId: z.uuid(),
  id: z.string().max(60),
  url: z.string().max(2000).optional(),
  ...hookFields,
  // Left out: unchanged; null: removed; given: replaced (empty parts keep
  // what was stored).
  credentials: credentialsInput.nullable().optional(),
});

// The address a webhook sends to, and the checks per format.
function resolveTarget(format: ChatFormat, url: string, config: HookConfig, credentials: Credentials) {
  if (format === "slack" && credentials.token) {
    if (!config.slackChannel) throw new HttpError(400, "Mit einem Bot-Token braucht Slack eine Kanal-ID.");
    return SLACK_POST_MESSAGE;
  }
  if (format === "matrix" && credentials.token && !config.matrixRoom)
    throw new HttpError(400, "Mit einem Zugriffstoken braucht Matrix einen Raum (!id:server oder #alias:server).");
  if (credentials.signingSecret && !(format === "slack" && credentials.token))
    throw new HttpError(400, "Antworten aus Slack brauchen einen Bot-Token.");
  return url;
}
// An address as it is stored (normalized), "" when it is none.
function normalizedAddress(raw: string) {
  try {
    return new URL(raw).href;
  } catch {
    return "";
  }
}
function storedCredentials(format: ChatFormat, credentials: Credentials) {
  const kept: Credentials = {};
  if (credentials.token && (format === "slack" || format === "matrix")) kept.token = credentials.token;
  if (credentials.signingSecret && format === "slack" && kept.token) kept.signingSecret = credentials.signingSecret;
  return kept;
}

export async function createWebhook(user: Identity, input: Parameters<typeof createInput.parse>[0]) {
  const b = createInput.parse(input);
  // Write tokens of an owner may register webhooks (e.g. the n8n trigger
  // node registers and removes its own); read tokens may not.
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  await requireOwner(user, b.workspaceId);
  await requireHookPage(user, b.workspaceId, b.pageId);
  const credentials = storedCredentials(b.format, b.credentials || {});
  const url = await checkTarget(resolveTarget(b.format, b.url, b.config, credentials));
  // Counted and written in one go (one workspace's webhooks take turns).
  const secret = randomBytes(24).toString("base64url");
  const hookId = id();
  await transaction(async () => {
    await lockFor(`webhooks:${b.workspaceId}`);
    if (Number((await orm.select({ n: count() }).from(w).where(eq(w.workspace_id, b.workspaceId)))[0]?.n) >= 20)
      throw new HttpError(409, "Höchstens 20 Webhooks pro Arbeitsbereich.");
    await orm.insert(w).values({
      id: hookId,
      workspace_id: b.workspaceId,
      url: sealWebhookUrl(hookId, url.href),
      events: JSON.stringify(b.events),
      page_id: b.pageId || null,
      secret: sealWebhookSecret(hookId, secret),
      created_by: user.id,
      created_at: Date.now(),
      format: b.format,
      templates: JSON.stringify(b.templates),
      config: JSON.stringify(b.config),
      credentials: Object.keys(credentials).length ? sealSecret(JSON.stringify(credentials), sealedFor(hookId)) : null,
    });
  }, user);
  return { id: hookId, secret };
}

// Changes events, format, templates, settings, credentials and (checked
// again) the address of a webhook; its secret stays.
export async function updateWebhook(user: Identity, input: Parameters<typeof updateInput.parse>[0]) {
  const b = updateInput.parse(input);
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  await requireOwner(user, b.workspaceId);
  const hook = await hookOf(b.id, b.workspaceId);
  if (!hook) throw new HttpError(404, "Unbekannter Webhook.");
  // It speaks for who set it up, also about bookings only they may see.
  if (hook.created_by !== user.id && b.events.some(isBookingEvent)) throw new HttpError(403, "Buchungen bekommt nur ein Webhook, den du selbst angelegt hast.");
  await requireHookPage(user, b.workspaceId, b.pageId);
  const previous = openCredentials(hook);
  const merged = b.credentials === null ? {} : b.credentials ? { ...previous, ...b.credentials } : previous;
  let credentials = storedCredentials(b.format, merged);
  const stored = shownUrl(hook);
  let target = resolveTarget(b.format, b.url ?? stored, b.config, credentials);
  // A stored token stays with the server and platform it was entered for
  // (as for issue sync and messengers): another address or format needs it
  // again. Compared by where it would be sent, so a Slack bot-token hook
  // (always slack.com) keeps it.
  if (b.format !== hook.format || normalizedAddress(target) !== stored) {
    if (credentials.token && credentials.token === previous.token)
      throw new HttpError(400, "Für eine neue Adresse oder ein anderes Format bitte die Zugangsdaten erneut eingeben.");
    // A new token: nothing of the old credentials comes along.
    credentials = storedCredentials(b.format, b.credentials || {});
    target = resolveTarget(b.format, b.url ?? stored, b.config, credentials);
  }
  const url = stored && target === stored ? stored : (await checkTarget(target)).href;
  await orm
    .update(w)
    .set({
      url: sealWebhookUrl(hook.id, url),
      events: JSON.stringify(b.events),
      page_id: b.pageId || null,
      format: b.format,
      templates: JSON.stringify(b.templates),
      config: JSON.stringify(b.config),
      credentials: Object.keys(credentials).length ? sealSecret(JSON.stringify(credentials), sealedFor(hook.id)) : null,
    })
    .where(eq(w.id, hook.id));
  return { ok: true };
}

const appBase = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
export async function listWebhooks(user: Identity, workspaceId: string) {
  await requireOwner(user, workspaceId);
  const hooks = await orm
    .select({ ...HOOK_ROW, events: w.events, page_id: w.page_id, created_at: w.created_at })
    .from(w)
    .where(eq(w.workspace_id, workspaceId))
    .orderBy(asc(w.created_at));
  return await mapAsync(hooks, async (h) => {
    const [last] = await orm
      .select({ status: wd.status, error: wd.error, delivered_at: wd.delivered_at })
      .from(wd)
      .where(eq(wd.webhook_id, h.id))
      .orderBy(desc(wd.created_at))
      .limit(1);
    const [lastError] = await orm
      .select({ error: wd.error, created_at: wd.created_at })
      .from(wd)
      .where(and(eq(wd.webhook_id, h.id), isNotNull(wd.error)))
      .orderBy(desc(wd.created_at))
      .limit(1);
    const credentials = openCredentials(h);
    const events: WebhookEvent[] = JSON.parse(h.events);
    return {
      id: h.id,
      url: shownUrl(h),
      events,
      page_id: h.page_id,
      created_at: h.created_at,
      format: h.format,
      templates: parseTemplates(h.templates),
      config: parseConfig(h.config),
      credentials: { token: !!credentials.token, signingSecret: !!credentials.signingSecret },
      // Slack's Event Subscriptions "Request URL" for thread replies.
      repliesUrl: credentials.signingSecret ? `${appBase()}/api/webhooks/slack/${h.id}` : null,
      last: last || null,
      lastError: lastError?.error ? { error: lastError.error, at: lastError.created_at } : null,
    };
  });
}

const deleteInput = z.object({ workspaceId: z.uuid(), id: z.string() });
export async function deleteWebhook(user: Identity, input: Parameters<typeof deleteInput.parse>[0]) {
  const b = deleteInput.parse(input);
  await requireOwner(user, b.workspaceId);
  await orm.delete(w).where(and(eq(w.id, b.id), eq(w.workspace_id, b.workspaceId)));
}

type Delivery = HookRow & { delivery_id: string; body: string; attempts: number };

type DeliveryResult = { status: number | null; error: string | null };
type SlackReply = { ok?: boolean; error?: string; ts?: string };

// Sends one delivery; resolves with the status and an error text (or null).
async function deliver(delivery: Delivery): Promise<DeliveryResult> {
  const envelope: DeliveryEnvelope = JSON.parse(delivery.body);
  const credentials = openCredentials(delivery);
  const secret = openWebhookSecret(delivery);
  const headers: Parameters<typeof safeSend>[2] = { "Content-Type": "application/json; charset=utf-8", "User-Agent": "Flowplan-Webhook/1.0" };
  const address = hookUrl(delivery);
  let url = address,
    body = delivery.body,
    method: "POST" | "PUT" = "POST";
  const config = parseConfig(delivery.config);
  // The hook's language: the templates render synchronously.
  await ensureCatalog(config.language);
  const options = { templates: parseTemplates(delivery.templates), config };
  const format = delivery.format;
  if (format === "json" || !envelope.notice) {
    headers["X-Flowplan-Signature"] = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
    headers["X-Flowplan-Event"] = envelope.event;
  } else if (format === "slack" && credentials.token && config.slackChannel) {
    url = SLACK_POST_MESSAGE;
    headers.Authorization = `Bearer ${credentials.token}`;
    body = JSON.stringify({ channel: config.slackChannel, ...renderPayload("slack", envelope.notice, options) });
  } else if (format === "matrix") {
    const content = renderMatrix(envelope.notice, options);
    if (credentials.token && config.matrixRoom) {
      url = matrixSendUrl(address, config.matrixRoom, delivery.delivery_id);
      method = "PUT";
      headers.Authorization = `Bearer ${credentials.token}`;
      body = JSON.stringify(content);
    } else body = JSON.stringify(matrixWebhookBody(content));
  } else body = JSON.stringify(renderPayload(format, envelope.notice, options));
  if (!headers.Authorization && format !== "json")
    headers["X-Flowplan-Signature"] = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  // The address is checked again: DNS may point elsewhere by now.
  await checkTarget(url);
  // Sent to the address that was checked (pinned DNS, no redirects).
  const slackApi = url === SLACK_POST_MESSAGE;
  const response = await safeSend(url, body, headers, { method, allowPrivate: allowPrivate(), maxBytes: slackApi ? 20_000 : 0 });
  if (response.status < 200 || response.status >= 300) return { status: response.status, error: `HTTP ${response.status}` };
  if (slackApi) {
    // chat.postMessage answers 200 with ok:false on errors.
    let answer: SlackReply = {};
    try {
      answer = JSON.parse(response.body);
    } catch {}
    if (!answer.ok) return { status: response.status, error: `Slack: ${String(answer.error || "unknown_error").slice(0, 100)}` };
    const pageId = z.string().safeParse(envelope.data?.pageId).data;
    if (answer.ts && pageId !== undefined && credentials.signingSecret && envelope.event !== "digest.due" && envelope.event !== "test")
      // One row when the page exists (pages.id is its key).
      await orm
        .insert(webhookMessagesTable)
        .select(
          orm
            .select({
              webhook_id: sql<string>`${delivery.id}`.as("webhook_id"),
              ts: sql<string>`${answer.ts}`.as("ts"),
              page_id: pagesTable.id,
              row_id: sql<string | null>`${z.string().safeParse(envelope.data.rowId).data ?? null}`.as("row_id"),
              created_at: sql<number>`${Date.now()}`.as("created_at"),
            })
            .from(pagesTable)
            .where(eq(pagesTable.id, pageId)),
        )
        .onConflictDoNothing();
  }
  return { status: response.status, error: null };
}

async function deliverAndRecord(delivery: Delivery) {
  let result: DeliveryResult;
  try {
    result = await deliver(delivery);
  } catch (e) {
    result = { status: null, error: (errorMessage(e) || "Unknown error").slice(0, 300) };
  }
  if (!result.error)
    await orm.update(wd).set({ delivered_at: Date.now(), status: result.status, error: null }).where(eq(wd.id, delivery.delivery_id));
  else {
    const attempts = delivery.attempts + 1;
    await orm
      .update(wd)
      .set({ attempts, status: result.status, error: result.error, next_at: Date.now() + Math.min(3600_000, 30_000 * 2 ** attempts) })
      .where(eq(wd.id, delivery.delivery_id));
  }
  return result;
}

const deliveryColumns = { delivery_id: wd.id, body: wd.body, attempts: wd.attempts, ...HOOK_ROW };
const deliveries = () => orm.select(deliveryColumns).from(wd).innerJoin(w, eq(w.id, wd.webhook_id));
export async function flushWebhooks(now = Date.now()) {
  if (await workersPaused()) return;
  const due = await deliveries()
    .where(and(isNull(wd.delivered_at), lt(wd.attempts, 6), lte(wd.next_at, now)))
    .orderBy(asc(wd.next_at))
    .limit(50);
  for (const delivery of due) {
    // Claimed first, so parallel runs never deliver twice.
    if (!(await changes(orm.update(wd).set({ next_at: Date.now() + 10 * 60_000 }).where(and(eq(wd.id, delivery.delivery_id), isNull(wd.delivered_at), lte(wd.next_at, now))))))
      continue;
    await deliverAndRecord(delivery);
  }
  await orm.delete(wd).where(lt(wd.created_at, now - 7 * 86400_000));
  await orm.delete(webhookMessagesTable).where(lt(webhookMessagesTable.created_at, now - 30 * 86400_000));
}

// "Testnachricht senden": a sample message, sent right away and not retried.
const testInput = z.object({ workspaceId: z.uuid(), id: z.string().max(60) });
export async function testWebhook(user: Identity, input: Parameters<typeof testInput.parse>[0]) {
  const b = testInput.parse(input);
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  await requireOwner(user, b.workspaceId);
  const hook = await hookOf(b.id, b.workspaceId);
  if (!hook) throw new HttpError(404, "Unbekannter Webhook.");
  const [workspace] = await orm.select({ name: workspacesTable.name }).from(workspacesTable).where(eq(workspacesTable.id, b.workspaceId)).limit(1);
  const lang = parseConfig(hook.config).language;
  await ensureCatalog(lang);
  const deliveryId = await queueDelivery(hook, b.workspaceId, "test", { workspace: workspace?.name || "" }, () => ({
    ...sampleNotice("test", lang),
    title: workspace?.name || "K-Note",
    url: appBase(),
    actor: user.name,
  }));
  // Only this attempt: a failed test is not retried.
  await orm.update(wd).set({ attempts: 5, next_at: Date.now() + 10 * 60_000 }).where(eq(wd.id, deliveryId));
  const [delivery] = await deliveries().where(eq(wd.id, deliveryId)).limit(1);
  const result = await deliverAndRecord(delivery);
  return { ok: !result.error, status: result.status, error: result.error };
}

// The daily digest: once per local day, after the configured time, a list
// of due and overdue open records (nothing is sent when there are none).
export async function processDigests(now = Date.now()) {
  let queued = 0;
  for (const hook of await orm
    .select({ id: w.id, workspace_id: w.workspace_id, page_id: w.page_id, events: w.events, format: w.format, config: w.config, digest_day: w.digest_day, created_by: w.created_by })
    .from(w)
    .where(like(w.events, "%digest.due%"))) {
    const events: WebhookEvent[] = JSON.parse(hook.events);
    if (!events.includes("digest.due")) continue;
    const config = parseConfig(hook.config);
    const clock = localClock(now, config.timeZone);
    if (clock.time < config.digestTime || hook.digest_day === clock.day) continue;
    if (!(await changes(orm.update(w).set({ digest_day: clock.day }).where(and(eq(w.id, hook.id), sql`${w.digest_day} is distinct from ${clock.day}`))))) continue;
    // Only databases and records the webhook's owner may read.
    const reader = await hookReader(hook);
    if (!reader) continue;
    const items = await dueItems(hook.workspace_id, hook.page_id, clock.day, 100, reader);
    if (!items.length) continue;
    const data = { date: clock.day, ...(!!hook.page_id && { pageId: hook.page_id }), items };
    await queueDelivery(hook, hook.workspace_id, "digest.due", data, () => ({
      event: "digest.due",
      title: "",
      page: "",
      url: hook.page_id ? recordUrl(hook.page_id) : appBase(),
      actor: "K-Note",
      at: new Date(now).toISOString(),
      changes: [],
      items: items.map(({ title, page, due, url, overdue }) => ({ title, page, due, url, overdue })),
      date: clock.day,
    }));
    queued++;
  }
  return queued;
}

export function dispatchWebhooks() {
  runtime.flowplanHookRun ??= flushWebhooks()
    .catch((error) => console.error("Webhook-Zustellung fehlgeschlagen", error))
    .finally(() => {
      runtime.flowplanHookRun = undefined;
    });
  return runtime.flowplanHookRun;
}

export function startWebhookWorker() {
  if (runtime.flowplanHookTimer) return;
  runtime.flowplanHookTimer = setInterval(async () => {
    if (await workersPaused()) return;
    try {
      await transaction(async () => await processDigests());
    } catch (error) {
      console.error("Webhook-Übersicht fehlgeschlagen", error);
    }
    await dispatchWebhooks();
  }, 30_000);
  runtime.flowplanHookTimer.unref?.();
}

// The chat webhooks an owner released for workflows (config.workflows,
// docs/specs/workflows.md §6.4): what the "Chat message" node may post to.
export async function workflowChatHooks(workspaceId: string) {
  const rows = await orm.select({ id: w.id, format: w.format, config: w.config, url: w.url }).from(w).where(eq(w.workspace_id, workspaceId)).orderBy(asc(w.created_at));
  return rows
    .filter((r) => parseConfig(r.config).workflows === true)
    .map((r) => {
      let host = "";
      try {
        host = new URL(hookUrl(r)).hostname;
      } catch {}
      return { id: r.id, format: r.format, host };
    });
}
