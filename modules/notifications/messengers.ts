// Notifications to chat apps (#63): Telegram, Gotify, ntfy and Matrix next
// to push and e-mail. Each person connects at most one target per service
// (Settings → Benachrichtigungen → Chat-Apps) and switches the channel per
// kind of notification in the same matrix as push and e-mail
// (modules/platform/notification-kinds.ts). Every notification that reaches the inbox
// is queued per connected target by a trigger (modules/platform/db.ts, schema 79) and
// sent by a worker, like push: retried with a growing pause, given up after
// MAX_ATTEMPTS, at most RATE_PER_MINUTE messages a minute per target, and a
// target that is refused (401/403/404, internal address) DISABLE_AFTER times
// in a row is turned off – the person learns it in the inbox.
//
// What a message says: like push, the notification's text (shortened) and
// the link; per person only "Neue Benachrichtigung in Flowplan" with the
// link; always only that for pages of end-to-end encrypted spaces. Never a
// token or other secret.
//
// Telegram works two ways: the instance's bot (Administration → Chat-Apps,
// or FLOWPLAN_TELEGRAM_BOT_TOKEN / FLOWPLAN_TELEGRAM_API_URL) with a one-time
// code in a t.me deep link – the worker reads the bot's updates with
// getUpdates long polling while a code waits, so no public address is
// needed – or a person's own bot token and chat id. A custom Bot API
// address serves self-hosted Bot API servers and relays.
//
// Secrets (bot, app and access tokens, passwords) are sealed like the other
// stored secrets (modules/platform/secrets.ts, bound to their connection) and never
// leave the server: the browser sees "…" plus the last four characters.
// Outgoing requests go through modules/platform/safe-fetch.ts; internal addresses are
// refused unless FLOWPLAN_MESSENGER_ALLOW_PRIVATE=true (by default the value
// of FLOWPLAN_WEBHOOK_ALLOW_PRIVATE). Administrators can switch each service
// off and restrict the server addresses people may use.
import { createHash, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { z } from "zod";
import { and, count as countRows, desc, eq, gt, gte, isNull, lt, lte, sql as q } from "drizzle-orm";
import { audit, id, one, run, sql } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { instanceSettingsTable } from "@/modules/platform/db-schema/instance-settings";
import { instanceStateTable } from "@/modules/platform/db-schema/instance-state";
import { messengerDeliveriesTable } from "@/modules/platform/db-schema/messenger-deliveries";
import { messengerTargetsTable } from "@/modules/platform/db-schema/messenger-targets";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { messengerSettingsTable } from "./db-schema/messenger-settings";
import { telegramLinksTable } from "./db-schema/telegram-links";
import { adminUserIds } from "@/modules/instance/admin-ids";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { pickLocale, translate, type Locale } from "@/modules/i18n/i18n";
import { notificationBody } from "./notification-body";
import { userClockHours } from "@/modules/notifications/user-clock";
import type { ClockHours } from "@/modules/shared/clock-pref";
import { userLocale } from "@/modules/platform/user-locale";
import { ensureCatalog } from "@/modules/i18n/i18n-catalogs-server";
import { openSecret, sealSecret, keyHint } from "@/modules/platform/secrets";
import { privateAddress } from "@/modules/platform/safe-fetch";
import { securityEvent } from "@/modules/platform/security-recorder";
import { notificationUrl } from "@/modules/ui/page-location";
import { pageRole } from "@/modules/workspaces/permissions";
import { lockedNotification } from "./locked-notification";
import { isEncryptedPage } from "@/modules/workspaces/encrypted-space";
// Registers the live nudge of a new notification (flowplanNotificationHook, which
// disableTarget's insert triggers): the route app/api/messengers loaded it through
// auth/e2ee-server before isEncryptedPage moved to encrypted-space.ts.
import "@/modules/workspaces/workspace-live";
import { instanceSettings } from "@/modules/instance/instance-settings";
import type { NotificationKind } from "@/modules/platform/notification-kinds";
import type { Identity, Page } from "@/modules/shared/types";
import {
  messengerNames,
  messengerServices,
  NTFY_DEFAULT,
  TELEGRAM_API,
  type MessengerAdminStatus,
  type MessengerOverview,
  type MessengerService,
  type MessengerTarget,
  type TelegramLink,
} from "./messenger-services";
import {
  defaultHttp,
  failureCode,
  sendMessage,
  telegramMethodUrl,
  type MessengerConfig,
  type MessengerHttp,
  type MessengerMessage,
  type MessengerSecrets,
  type SendOutcome,
} from "./messenger-send";
import { filterAsync } from "@/modules/shared/each-async";
import { dutiesStopped, isLeader, leaderDuty, leaderTerm } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";

export const MAX_ATTEMPTS = 6;
export const DISABLE_AFTER = 3;
export const RATE_PER_MINUTE = 20;
export const LINK_MINUTES = 15;
const TEST_PER_MINUTE = 5;
const DAY = 86_400_000;

const runtime: typeof globalThis & {
  flowplanMessengerHttp?: MessengerHttp;
  flowplanMessengerResolve?: (host: string) => Promise<string[]>;
  flowplanMessengerRun?: Promise<void>;
  flowplanMessengerTimer?: ReturnType<typeof setInterval>;
  flowplanTelegramPoll?: Promise<void>;
  flowplanMessengerTests?: Map<string, number[]>;
} = globalThis;

// Tests replace the network: the HTTP transport and the DNS lookup.
export function setMessengerHttp(http: MessengerHttp | undefined) {
  runtime.flowplanMessengerHttp = http;
}
export function setMessengerResolver(resolve: ((host: string) => Promise<string[]>) | undefined) {
  runtime.flowplanMessengerResolve = resolve;
}
const http = (): MessengerHttp => runtime.flowplanMessengerHttp ?? defaultHttp;
const resolveHost = (host: string) =>
  runtime.flowplanMessengerResolve ? runtime.flowplanMessengerResolve(host) : lookup(host, { all: true }).then((list) => list.map((a) => a.address));

const appUrl = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
const instanceName = async () => (await instanceSettings()).name || "K-Note";

/* ---------- Instance configuration ---------- */

type StoredConfig = {
  services?: Partial<Record<MessengerService, boolean>>;
  allowedHosts?: string[];
  // Sealed bot token (aad "messenger-bot"), its API address and @name.
  bot?: { token: string; apiUrl?: string; username?: string } | null;
};
const CONFIG_KEY = "messengers";
async function readStored(): Promise<StoredConfig> {
  const [row] = await orm.select({ value: instanceSettingsTable.value }).from(instanceSettingsTable).where(eq(instanceSettingsTable.key, CONFIG_KEY)).limit(1);
  try {
    return row ? JSON.parse(row.value) : {};
  } catch {
    return {};
  }
}
async function writeStored(config: StoredConfig) {
  await orm
    .insert(instanceSettingsTable)
    .values({ key: CONFIG_KEY, value: JSON.stringify(config) })
    .onConflictDoUpdate({ target: instanceSettingsTable.key, set: { value: q`excluded.value` } });
}
const is = instanceStateTable;
const state = async (key: string) => (await orm.select({ value: is.value }).from(is).where(eq(is.key, key)).limit(1))[0]?.value ?? null;
const setState = async (key: string, value: string | null) =>
  value === null
    ? await orm.delete(is).where(eq(is.key, key))
    : await orm.insert(is).values({ key, value }).onConflictDoUpdate({ target: is.key, set: { value: q`excluded.value` } });

// Internal addresses (Gotify or ntfy in the own network): only when the
// operator allows them, like webhooks.
export function messengerAllowPrivate() {
  const own = process.env.FLOWPLAN_MESSENGER_ALLOW_PRIVATE?.trim();
  return (own || process.env.FLOWPLAN_WEBHOOK_ALLOW_PRIVATE) === "true";
}

function byService<T>(value: (service: MessengerService) => T) {
  return { telegram: value("telegram"), gotify: value("gotify"), ntfy: value("ntfy"), matrix: value("matrix") } satisfies Record<MessengerService, T>;
}

// FLOWPLAN_MESSENGERS: the services allowed until an administrator saves
// them ("telegram,ntfy"; "off" for none; unset for all).
function envServices(): Record<MessengerService, boolean> | null {
  const raw = process.env.FLOWPLAN_MESSENGERS?.trim().toLowerCase();
  if (!raw) return null;
  const listed = raw === "off" || raw === "none" ? [] : raw.split(/[\s,]+/);
  return byService((s) => listed.includes(s));
}

type Bot = { token: string; apiUrl: string; username: string | null; source: "env" | "stored" };
export async function messengerConfig() {
  const stored = await readStored();
  const env = envServices();
  const services = byService((s) => stored.services?.[s] ?? env?.[s] ?? true);
  let bot: Bot | null = null;
  let botError: string | null = null;
  if (stored.bot?.token) {
    try {
      bot = {
        token: openSecret(stored.bot.token, "messenger-bot"),
        apiUrl: stored.bot.apiUrl || TELEGRAM_API,
        username: stored.bot.username || null,
        source: "stored",
      };
    } catch {
      // Sealed with a key this instance does not have (a restored backup).
      botError = "sealed";
    }
  } else if (process.env.FLOWPLAN_TELEGRAM_BOT_TOKEN?.trim()) {
    const token = process.env.FLOWPLAN_TELEGRAM_BOT_TOKEN.trim();
    const known = await state("telegramBot");
    let username: string | null = null;
    try {
      const parsed: { hash: string; username: string } | null = known ? JSON.parse(known) : null;
      if (parsed?.hash === tokenHash(token)) username = parsed.username;
    } catch {}
    bot = { token, apiUrl: (process.env.FLOWPLAN_TELEGRAM_API_URL?.trim() || TELEGRAM_API).replace(/\/+$/, ""), username, source: "env" };
  }
  return {
    services,
    servicesFromEnv: !stored.services && !!env,
    allowedHosts: stored.allowedHosts ?? [],
    bot,
    botError,
  };
}
const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex").slice(0, 16);
const serviceAllowed = async (service: MessengerService) => (await messengerConfig()).services[service];

/* ---------- Server addresses ---------- */

// Whether a host may be used under the administrators' restriction
// ("ntfy.example.org", "*.example.org"); the default servers always may.
export function hostAllowed(host: string, allowedHosts: string[], defaults: string[] = []) {
  const h = host.toLowerCase();
  if (!allowedHosts.length || defaults.includes(h)) return true;
  return allowedHosts.some((entry) => {
    const e = entry.trim().toLowerCase();
    return e.startsWith("*.") ? h.endsWith(e.slice(1)) && h.length > e.length - 1 : h === e;
  });
}

// A base address a person entered: https (http only where internal
// addresses are allowed), no credentials, query or fragment, an allowed
// host that does not resolve to an internal address.
export async function checkServerUrl(raw: string, defaults: string[] = []): Promise<string> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new HttpError(400, ct("Ungültige Server-Adresse.", "Invalid server address."));
  }
  const allowPrivate = messengerAllowPrivate();
  if (url.protocol !== "https:" && !(allowPrivate && url.protocol === "http:"))
    throw new HttpError(400, ct("Die Server-Adresse muss mit https:// beginnen.", "The server address must start with https://."));
  if (url.username || url.password || url.search || url.hash)
    throw new HttpError(400, ct("Zugangsdaten und Parameter gehören nicht in die Server-Adresse.", "Credentials and parameters do not belong in the server address."));
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostAllowed(host, (await messengerConfig()).allowedHosts, defaults))
    throw new HttpError(400, ct(`Server „${host}“ ist auf dieser Instanz nicht freigegeben.`, `Server “${host}” is not allowed on this instance.`));
  if (!allowPrivate) {
    const addresses = isIP(host) ? [host] : await resolveHost(host).catch(() => []);
    if (!addresses.length) throw new HttpError(400, ct(`Server „${host}“ wurde nicht gefunden.`, `Server “${host}” was not found.`));
    if (addresses.some(privateAddress)) {
      securityEvent("blocked.ssrf", { detail: `messenger ${host}` });
      throw new HttpError(400, ct("Interne Adressen sind für Chat-Apps gesperrt.", "Internal addresses are blocked for chat apps."));
    }
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

/* ---------- Connections of a person ---------- */

type TargetRow = {
  id: string;
  user_id: string;
  service: MessengerService;
  mode: "" | "bot" | "own";
  config: string;
  secret: string | null;
  secret_hint: string;
  enabled: number;
  disabled_reason: string | null;
  failures: number;
  last_error: string | null;
  last_ok_at: number | null;
};
const mt = messengerTargetsTable,
  dl = messengerDeliveriesTable;
// Every column of TargetRow.
const TARGET_ROW = {
  id: mt.id,
  user_id: mt.user_id,
  service: q<MessengerService>`${mt.service}`,
  mode: q<MessengerTarget["mode"]>`${mt.mode}`,
  config: mt.config,
  secret: mt.secret,
  secret_hint: mt.secret_hint,
  enabled: mt.enabled,
  disabled_reason: mt.disabled_reason,
  failures: mt.failures,
  last_error: mt.last_error,
  last_ok_at: mt.last_ok_at,
};
// The person's target with this id.
const ownTarget = async (targetId: string, userId: string): Promise<TargetRow | undefined> =>
  (await orm.select(TARGET_ROW).from(mt).where(and(eq(mt.id, targetId), eq(mt.user_id, userId))).limit(1))[0];
const sealedFor = (targetId: string) => `messenger:${targetId}`;
function openTargetSecrets(target: Pick<TargetRow, "id" | "secret">): MessengerSecrets {
  if (!target.secret) return {};
  try {
    return JSON.parse(openSecret(target.secret, sealedFor(target.id)));
  } catch {
    return {};
  }
}
const parseConfig = (raw: string): MessengerConfig => {
  try {
    return JSON.parse(raw || "{}");
  } catch {
    return {};
  }
};
const hostOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).host : "";
  } catch {
    return "";
  }
};
// Where messages go, for the list – never a token.
function targetDetail(t: TargetRow, bot: Bot | null): string {
  const c = parseConfig(t.config);
  switch (t.service) {
    case "telegram":
      return t.mode === "bot"
        ? `${bot?.username ? `@${bot.username}` : "Bot"} · Chat ${c.chatId}`
        : `Chat ${c.chatId}${c.apiUrl && c.apiUrl !== TELEGRAM_API ? ` · ${hostOf(c.apiUrl)}` : ""}`;
    case "gotify":
      return hostOf(c.server);
    case "ntfy":
      return `${hostOf(c.server)}/${c.topic}${c.user ? ` · ${c.user}` : ""}`;
    case "matrix":
      return `${c.room} · ${hostOf(c.homeserver)}`;
  }
}
function targetView(t: TargetRow, config: Awaited<ReturnType<typeof messengerConfig>>): MessengerTarget {
  return {
    id: t.id,
    service: t.service,
    mode: t.mode,
    detail: targetDetail(t, config.bot),
    secretHint: t.secret_hint,
    hasSecret: !!t.secret,
    enabled: !!t.enabled,
    disabledReason: t.disabled_reason,
    lastError: t.last_error,
    lastOkAt: t.last_ok_at,
    blocked: !config.services[t.service] || (t.mode === "bot" && !config.bot),
  };
}

async function personalSettings(userId: string) {
  const ms = messengerSettingsTable;
  const [row] = await orm.select({ preview: ms.preview, ops: ms.ops }).from(ms).where(eq(ms.user_id, userId)).limit(1);
  return { preview: row ? !!row.preview : true, ops: row ? !!row.ops : true };
}

export async function messengerOverview(user: Identity): Promise<MessengerOverview> {
  const config = await messengerConfig();
  const settings = await personalSettings(user.id);
  return {
    services: messengerServices.filter((s) => config.services[s]),
    bot: config.bot && config.services.telegram ? { username: config.bot.username || "" } : null,
    allowedHosts: config.allowedHosts,
    preview: settings.preview,
    ops: settings.ops,
    admin: !!user.isAdmin,
    targets: (await orm.select(TARGET_ROW).from(mt).where(eq(mt.user_id, user.id)).orderBy(mt.created_at)).map((t) => targetView(t, config)),
  };
}

function requireBrowserUser(user: Identity) {
  if (user.apiScope) throw new HttpError(403, ct("Mit einem API-Token nicht möglich.", "Not possible with an API token."));
  if (user.demo) throw new HttpError(403, ct("In der Demo nicht verfügbar.", "Not available in the demo."));
}

const secretText = z.string().trim().max(500).regex(/^\S*$/, "Ohne Leerzeichen.");
const connectInput = z.discriminatedUnion("service", [
  z.object({
    service: z.literal("telegram"),
    // The instance's bot is bound with a code (createTelegramLink).
    token: secretText.optional(),
    chatId: z.string().trim().regex(/^(-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/),
    apiUrl: z.string().trim().max(500).optional(),
  }),
  z.object({ service: z.literal("gotify"), server: z.string().trim().min(1).max(500), token: secretText.optional() }),
  z.object({
    service: z.literal("ntfy"),
    server: z.string().trim().max(500).optional(),
    topic: z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/),
    auth: z.enum(["none", "token", "basic"]).default("none"),
    token: secretText.optional(),
    user: z.string().trim().max(100).optional(),
    password: z.string().max(200).optional(),
  }),
  z.object({
    service: z.literal("matrix"),
    homeserver: z.string().trim().min(1).max(500),
    // A room id: "!opaque:server" (room versions up to 11) or, from room
    // version 12 on (Element's default), "!opaque" without a server name.
    room: z.string().trim().max(255).regex(/^![^:\s/]+(?::\S+)?$/),
    token: secretText.optional(),
  }),
]);

const TELEGRAM_TOKEN = /^\d{3,15}:[A-Za-z0-9_-]{20,100}$/;

// Connects or changes the person's target of a service. Secret fields left
// empty keep what is stored (changing the topic needs no new token).
export async function connectMessenger(user: Identity, input: Parameters<typeof connectInput.parse>[0]) {
  requireBrowserUser(user);
  const b = connectInput.parse(input);
  if (!(await serviceAllowed(b.service)))
    throw new HttpError(403, ct(`${messengerNames[b.service]} ist auf dieser Instanz ausgeschaltet.`, `${messengerNames[b.service]} is switched off on this instance.`));
  const existing = (await orm.select(TARGET_ROW).from(mt).where(and(eq(mt.user_id, user.id), eq(mt.service, b.service))).limit(1))[0];
  const previous = existing ? openTargetSecrets(existing) : {};
  const previousConfig = existing ? parseConfig(existing.config) : {};
  let config: MessengerConfig;
  const secrets: MessengerSecrets = {};
  const need = (value: string | undefined, label: [string, string]) => {
    if (!value) throw new HttpError(400, ct(`${label[0]} fehlt.`, `${label[1]} is missing.`));
    return value;
  };
  switch (b.service) {
    case "telegram": {
      const apiUrl = b.apiUrl ? await checkServerUrl(b.apiUrl, ["api.telegram.org"]) : TELEGRAM_API;
      secrets.token = need(b.token || (existing?.mode === "own" ? previous.token : undefined), ["Bot-Token", "Bot token"]);
      if (!TELEGRAM_TOKEN.test(secrets.token)) throw new HttpError(400, ct("Das sieht nicht wie ein Bot-Token aus (123456:ABC…).", "That does not look like a bot token (123456:ABC…)."));
      config = { apiUrl, chatId: b.chatId };
      break;
    }
    case "gotify":
      config = { server: await checkServerUrl(b.server) };
      secrets.token = need(b.token || (previousConfig.server === config.server ? previous.token : undefined), ["App-Token", "App token"]);
      break;
    case "ntfy": {
      const server = await checkServerUrl(b.server || NTFY_DEFAULT, ["ntfy.sh"]);
      config = { server, topic: b.topic };
      const same = previousConfig.server === server;
      if (b.auth === "token") secrets.token = need(b.token || (same ? previous.token : undefined), ["Zugriffstoken", "Access token"]);
      if (b.auth === "basic") {
        config.user = need(b.user, ["Benutzername", "User name"]);
        secrets.password = need(b.password || (same && previousConfig.user === b.user ? previous.password : undefined), ["Passwort", "Password"]);
      }
      break;
    }
    case "matrix":
      config = { homeserver: await checkServerUrl(b.homeserver), room: b.room };
      secrets.token = need(b.token || (previousConfig.homeserver === config.homeserver ? previous.token : undefined), ["Zugriffstoken", "Access token"]);
      break;
  }
  const targetId = existing?.id ?? id();
  const sealed = Object.keys(secrets).length ? sealSecret(JSON.stringify(secrets), sealedFor(targetId)) : null;
  const hint = secrets.token ? (keyHint(secrets.token) ? `…${keyHint(secrets.token)}` : "") : "";
  await saveTarget(user.id, targetId, b.service, b.service === "telegram" ? "own" : "", config, sealed, hint, !!existing);
  return await messengerOverview(user);
}

async function saveTarget(userId: string, targetId: string, service: MessengerService, mode: string, config: MessengerConfig, sealed: string | null, hint: string, existed: boolean) {
  await orm
    .insert(mt)
    .values({ id: targetId, user_id: userId, service, mode, config: JSON.stringify(config), secret: sealed, secret_hint: hint, enabled: 1, failures: 0, created_at: Date.now() })
    .onConflictDoUpdate({
      target: [mt.user_id, mt.service],
      set: {
        mode: q`excluded.mode`,
        config: q`excluded.config`,
        secret: q`excluded.secret`,
        secret_hint: q`excluded.secret_hint`,
        enabled: 1,
        disabled_reason: null,
        failures: 0,
        last_error: null,
      },
    });
  // Where it goes (host, never a token) for the person's security log.
  const where = config.server || config.homeserver || (mode === "bot" ? "bot" : config.apiUrl) || "";
  securityEvent("account.messenger_added", { actorId: userId, detail: `${service}${existed ? " (changed)" : ""} ${hostOf(where) || where}`.trim() });
  await audit(userId, "messenger.connect", targetId, service);
}

type TargetInput = { id?: unknown };
export async function removeMessenger(user: Identity, input: TargetInput) {
  requireBrowserUser(user);
  const targetId = z.string().max(60).parse(input?.id);
  const target = await ownTarget(targetId, user.id);
  if (!target) throw new HttpError(404, ct("Verbindung nicht gefunden.", "Connection not found."));
  await orm.delete(mt).where(eq(mt.id, target.id));
  securityEvent("account.messenger_removed", { actorId: user.id, detail: target.service });
  await audit(user.id, "messenger.remove", target.id, target.service);
  return await messengerOverview(user);
}

// Turned off after repeated refusals: on again (counting starts anew).
export async function enableMessenger(user: Identity, input: TargetInput) {
  requireBrowserUser(user);
  const targetId = z.string().max(60).parse(input?.id);
  if (!(await changes(orm.update(mt).set({ enabled: 1, disabled_reason: null, failures: 0 }).where(and(eq(mt.id, targetId), eq(mt.user_id, user.id))))))
    throw new HttpError(404, ct("Verbindung nicht gefunden.", "Connection not found."));
  return await messengerOverview(user);
}

const settingsInput = z.object({ preview: z.boolean().optional(), ops: z.boolean().optional() });
export async function setMessengerSettings(user: Identity, input: Parameters<typeof settingsInput.parse>[0]) {
  requireBrowserUser(user);
  const b = settingsInput.parse(input);
  const current = await personalSettings(user.id);
  await orm
    .insert(messengerSettingsTable)
    .values({ user_id: user.id, preview: (b.preview ?? current.preview) ? 1 : 0, ops: (b.ops ?? current.ops) ? 1 : 0 })
    .onConflictDoUpdate({ target: messengerSettingsTable.user_id, set: { preview: q`excluded.preview`, ops: q`excluded.ops` } });
  return await messengerOverview(user);
}

/* ---------- Messages ---------- */

// i18n-table: 1 – short names of the kinds in a message's title
const kindTitles = {
  mention: ["Erwähnung", "Mention"],
  share: ["Geteilt", "Shared"],
  share_request: ["Zugangsanfrage", "Access request"],
  comment: ["Kommentar", "Comment||noun"],
  task_due: ["Heute fällig", "Due today"],
  reminder: ["Erinnerung", "Reminder"],
  page_reminder: ["Erinnerung", "Reminder"],
  guest: ["Gast", "Guest"],
  change: ["Änderung", "Change||noun"],
  automation: ["Automation", "Automation"],
  workflow: ["Workflow", "Workflow"],
  workflow_ops: ["Workflow", "Workflow"],
  security: ["Sicherheit", "Security"],
  incident: ["Sicherheitsvorfall", "Security incident"],
  study: ["Lernen", "Study"],
  ai_quota: ["KI-Kontingent", "AI quota"],
  error_digest: ["Fehlerübersicht", "Error summary"],
  ops_warning: ["Warnung", "Warning"],
  ops_critical: ["Kritische Warnung", "Critical warning"],
  content_report: ["Meldung", "Report||content"],
  chat: ["Chat", "Chat"],
  meeting: ["Meeting", "Meeting"],
  sla: ["SLA", "SLA"],
} satisfies Record<NotificationKind, [string, string]>;
const hasKindTitle = (kind: string): kind is NotificationKind => kind in kindTitles;
const excerpt = (text: string, max = 280) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

// The message for one notification: its text, or only a hint when the
// person wants that or the page is end-to-end encrypted.
export async function notificationMessage(
  notification: { id?: string; body: string | null; kind: string | null; subtype?: string | null; params?: string | null; page_id: string | null; row_id?: string | null; thread_id?: string | null; link?: string | null },
  locale: Locale,
  options: { preview: boolean; encrypted: boolean; hours?: ClockHours },
): Promise<MessengerMessage> {
  const say = translate(locale);
  const url = `${appUrl()}${notificationUrl(notification)}`;
  const open = say("In K-Note öffnen", "Open in K-Note");
  const kind = notification.kind || "comment";
  const urgent = kind === "security" || kind === "incident" || kind === "ops_critical";
  if (!options.preview || options.encrypted || !notification.body)
    return { title: await instanceName(), text: say("Neue Benachrichtigung in K-Note", "New notification in K-Note"), url, open, urgent };
  // A task due today is no reminder (#1040): its own kind "task_due" now,
  // "reminder" with the subtype before.
  const label = notification.subtype === "task_due" ? say("Heute fällig", "Due today") : hasKindTitle(kind) ? say(...kindTitles[kind]) : "";
  return { title: label ? `${await instanceName()} · ${label}` : (await instanceName()), text: excerpt(notificationBody(notification, locale, options.hours ?? null)), url, open, urgent };
}

export async function testMessage(locale: Locale): Promise<MessengerMessage> {
  const say = translate(locale);
  return {
    title: await instanceName(),
    text: say("Testnachricht – Benachrichtigungen aus K-Note kommen hier an.", "Test message – notifications from K-Note arrive here."),
    url: `${appUrl()}/#settings/notifications/messengers`,
    open: say("Einstellungen öffnen", "Open settings"),
  };
}

// Where and with which credentials a target sends; null when it cannot
// (the instance's bot is gone, the sealed secret does not open).
function route(t: TargetRow, bot: Bot | null): { config: MessengerConfig; secrets: MessengerSecrets } | null {
  const config = parseConfig(t.config);
  if (t.service === "telegram" && t.mode === "bot") {
    if (!bot) return null;
    return { config: { apiUrl: bot.apiUrl, chatId: config.chatId }, secrets: { token: bot.token } };
  }
  const secrets = openTargetSecrets(t);
  if (t.secret && !Object.keys(secrets).length) return null;
  return { config, secrets };
}
// The instance's own bot talks to an address the administrators chose;
// people's targets only to what checkServerUrl let through.
const allowPrivateFor = (t: Pick<TargetRow, "service" | "mode">) => (t.service === "telegram" && t.mode === "bot" ? true : messengerAllowPrivate());

async function deliverTo(t: TargetRow, bot: Bot | null, message: MessengerMessage, txn: string): Promise<SendOutcome> {
  const target = route(t, bot);
  if (!target) return { ok: false, reason: "auth" };
  return sendMessage(http(), t.service, target.config, target.secrets, message, txn, allowPrivateFor(t));
}

// A test from the settings, right away: the outcome is the answer.
export async function testMessenger(user: Identity, input: TargetInput, now = Date.now()) {
  requireBrowserUser(user);
  const targetId = z.string().max(60).parse(input?.id);
  const target = await ownTarget(targetId, user.id);
  if (!target) throw new HttpError(404, ct("Verbindung nicht gefunden.", "Connection not found."));
  const config = await messengerConfig();
  if (!config.services[target.service])
    throw new HttpError(403, ct(`${messengerNames[target.service]} ist auf dieser Instanz ausgeschaltet.`, `${messengerNames[target.service]} is switched off on this instance.`));
  runtime.flowplanMessengerTests ??= new Map();
  const recent = (runtime.flowplanMessengerTests.get(user.id) || []).filter((at) => at > now - 60_000);
  if (recent.length >= TEST_PER_MINUTE) throw new HttpError(429, ct("Zu viele Testnachrichten – bitte warte eine Minute.", "Too many test messages – wait a minute."));
  runtime.flowplanMessengerTests.set(user.id, [...recent, now]);
  const outcome = await deliverTo(target, config.bot, await testMessage(await userLocale(user.id)), `test-${id()}`);
  if (outcome.ok) {
    await orm.update(mt).set({ last_ok_at: Date.now(), last_error: null }).where(eq(mt.id, target.id));
    return { ok: true as const, overview: await messengerOverview(user) };
  }
  const code = failureCode(outcome)!;
  await orm.update(mt).set({ last_error: code }).where(eq(mt.id, target.id));
  return { ok: false as const, error: code, overview: await messengerOverview(user) };
}

/* ---------- Queue ---------- */

const backoff = (attempts: number) => Math.min(3600_000, 30_000 * 2 ** attempts);
type Job = TargetRow & {
  delivery_id: number;
  attempts: number;
  notification_id: string | null;
  d_title: string | null;
  d_body: string | null;
  d_url: string | null;
  n_body: string | null;
  n_kind: string | null;
  n_subtype: string | null;
  n_params: string | null;
  n_page_id: string | null;
  n_row_id: string | null;
  n_thread_id: string | null;
  n_link: string | null;
  n_read_at: string | null;
  n_exists: number | null;
  disabled_user: number | null;
};

// Why a target was turned off, as the inbox notification says it.
async function disableTarget(t: TargetRow, outcome: SendOutcome) {
  const detail = outcome.ok ? "" : outcome.reason === "private" ? "SSRF" : `HTTP ${outcome.status ?? "?"}`;
  if (!(await changes(orm.update(mt).set({ enabled: 0, disabled_reason: failureCode(outcome) }).where(and(eq(mt.id, t.id), eq(mt.enabled, 1)))))) return;
  await orm.insert(notificationsTable).values({
    id: id(),
    user_id: t.user_id,
    body: `Chat-App ${messengerNames[t.service]} ausgeschaltet: wiederholt abgewiesen (${detail}). Bitte unter Einstellungen → Benachrichtigungen prüfen und wieder einschalten.`,
    kind: "security",
    // Leads to the connections (modules/ui/page-location.ts notificationUrl).
    link: "#settings/notifications/messengers",
  });
  // What waits for it is dropped; the notifications stay in the inbox.
  await orm.delete(dl).where(and(eq(dl.target_id, t.id), isNull(dl.delivered_at)));
}

async function sentLastMinute(targetId: string, now: number) {
  return Number(
    (await orm.select({ n: countRows() }).from(dl).where(and(eq(dl.target_id, targetId), gt(dl.delivered_at, now - 60_000))))[0]?.n || 0,
  );
}

async function handle(job: Job, bot: Bot | null, services: Record<MessengerService, boolean>, now: number) {
  const drop = async () => await orm.delete(dl).where(eq(dl.id, job.delivery_id));
  if (!job.enabled || job.disabled_user || !services[job.service]) return await drop();
  // Per target at most RATE_PER_MINUTE a minute: the rest waits, no attempt lost.
  if ((await sentLastMinute(job.id, now)) >= RATE_PER_MINUTE) {
    // Raw: GREATEST is the dialect's (MAX on SQLite).
    await run(`UPDATE messenger_deliveries SET available_at=?,attempts=${sql.greatest("0", "attempts-1")} WHERE id=?`, now + 30_000, job.delivery_id);
    return;
  }
  const locale = await userLocale(job.user_id);
  const { preview } = await personalSettings(job.user_id);
  let message: MessengerMessage;
  if (job.notification_id) {
    // Read in the app meanwhile, removed, or no longer accessible: not sent.
    if (!job.n_exists || job.n_read_at) return await drop();
    // The whole page row goes to pageRole and isEncryptedPage: raw, so no column is left out.
    const page = job.n_page_id ? (await one<Page>("SELECT * FROM pages WHERE id=?", job.n_page_id)) : undefined;
    const recipient: Identity = { id: job.user_id, disabled: job.disabled_user ?? 0, groups: [], isAdmin: false, name: "", email: "", created_at: "" };
    if (job.n_page_id && (!page || page.deleted_at || !(await pageRole(recipient, page)))) return await drop();
    if (job.n_row_id && !(await orm.select({ one: q`1` }).from(rowsTable).where(and(eq(rowsTable.id, job.n_row_id), eq(rowsTable.page_id, job.n_page_id!))).limit(1)).length)
      return await drop();
    message = await notificationMessage(
      { body: job.n_body, kind: job.n_kind, subtype: job.n_subtype, params: job.n_params, page_id: job.n_page_id, row_id: job.n_row_id, thread_id: job.n_thread_id, link: job.n_link },
      locale,
      // Behind a journal PIN not entered: only the hint, like encrypted pages.
      // A date reminder's date in the person's language and clock (#1157).
      { preview, hours: await userClockHours(job.user_id, locale), encrypted: !!page && (await isEncryptedPage(page) || await (await lockedNotification())({ page_id: job.n_page_id, kind: job.n_kind }, job.user_id)) },
    );
  } else {
    const say = translate(locale);
    message = preview
      ? { title: job.d_title || await instanceName(), text: excerpt(job.d_body || "", 500), url: job.d_url || appUrl(), open: say("In K-Note öffnen", "Open in K-Note"), urgent: true }
      : { title: await instanceName(), text: say("Neue Betriebswarnung in K-Note", "New operations alert in K-Note"), url: job.d_url || appUrl(), open: say("In K-Note öffnen", "Open in K-Note"), urgent: true };
  }
  const outcome = await deliverTo(job, bot, message, `fp-${job.delivery_id}`);
  if (outcome.ok) {
    await orm.update(dl).set({ delivered_at: Date.now(), last_error: null }).where(eq(dl.id, job.delivery_id));
    await orm.update(mt).set({ failures: 0, last_ok_at: Date.now(), last_error: null }).where(eq(mt.id, job.id));
    return;
  }
  const code = failureCode(outcome);
  await orm.update(mt).set({ last_error: code }).where(eq(mt.id, job.id));
  switch (outcome.reason) {
    case "rate_limited":
      // Not a failed attempt: again once the service allows it.
      // Raw: GREATEST is the dialect's (MAX on SQLite).
      await run(
        `UPDATE messenger_deliveries SET available_at=?,attempts=${sql.greatest("0", "attempts-1")},last_error=? WHERE id=?`,
        Date.now() + (outcome.retryAfter ?? 60) * 1000,
        code,
        job.delivery_id,
      );
      return;
    case "auth":
    case "notfound":
    case "private": {
      const failures = job.failures + 1;
      await orm.update(mt).set({ failures }).where(eq(mt.id, job.id));
      if (failures >= DISABLE_AFTER) return await disableTarget(job, outcome);
      break;
    }
    case "rejected":
      // The service will not take this message however often it comes.
      await orm.update(dl).set({ attempts: MAX_ATTEMPTS, last_error: code }).where(eq(dl.id, job.delivery_id));
      return;
  }
  await orm.update(dl).set({ available_at: Date.now() + backoff(job.attempts), last_error: code }).where(eq(dl.id, job.delivery_id));
}

export async function flushMessengerQueue(now = Date.now()) {
  if (await workersPaused()) return;
  await orm.delete(dl).where(lt(dl.created_at, now - 7 * DAY));
  const n = notificationsTable;
  const jobs = await orm
    .select({
      ...TARGET_ROW,
      delivery_id: dl.id,
      attempts: dl.attempts,
      notification_id: dl.notification_id,
      d_title: dl.title,
      d_body: dl.body,
      d_url: dl.url,
      n_body: n.body,
      n_kind: n.kind,
      n_subtype: n.subtype,
      n_params: n.params,
      n_page_id: n.page_id,
      n_row_id: n.row_id,
      n_thread_id: n.thread_id,
      n_link: n.link,
      n_read_at: n.read_at,
      n_exists: q<number>`case when ${n.id} is null then 0 else 1 end`,
      disabled_user: usersTable.disabled,
    })
    .from(dl)
    .innerJoin(mt, eq(mt.id, dl.target_id))
    .innerJoin(usersTable, eq(usersTable.id, mt.user_id))
    .leftJoin(n, eq(n.id, dl.notification_id))
    .where(and(isNull(dl.delivered_at), lt(dl.attempts, MAX_ATTEMPTS), lte(dl.available_at, now)))
    .orderBy(dl.id)
    .limit(100);
  if (!jobs.length) return;
  const config = await messengerConfig();
  // Targets in parallel, each one's messages in order.
  const byTarget = new Map<string, Job[]>();
  for (const job of jobs) byTarget.set(job.id, [...(byTarget.get(job.id) || []), job]);
  await Promise.all(
    [...byTarget.values()].map(async (list) => {
      for (const job of list) {
        // Claimed first: another run must not send the same message.
        if (
          !(await changes(
            orm
              .update(dl)
              .set({ available_at: now + 60_000, attempts: q`${dl.attempts} + 1` })
              .where(and(eq(dl.id, job.delivery_id), lte(dl.available_at, now), isNull(dl.delivered_at))),
          ))
        )
          continue;
        const [fresh] = await orm.select({ enabled: mt.enabled, failures: mt.failures }).from(mt).where(eq(mt.id, job.id)).limit(1);
        if (!fresh) continue;
        await handle({ ...job, enabled: fresh.enabled, failures: fresh.failures }, config.bot, config.services, now);
      }
    }),
  );
}

/* ---------- Operations alerts for administrators ---------- */

// Health alerts (modules/admin/admin-ops.ts) to the chat apps of administrators who
// want them. Security incidents are not sent here: they already reach the
// administrators as notifications of the kind "incident", which go to their
// chat apps through the matrix like every other kind.
export async function opsMessengerAdmins() {
  const admins = await adminUserIds();
  if (!admins.length) return [];
  return await filterAsync(admins, 
    async (userId) =>
      (await personalSettings(userId)).ops && (await orm.select({ one: q`1` }).from(mt).where(and(eq(mt.user_id, userId), eq(mt.enabled, 1))).limit(1)).length > 0,
  );
}
export async function queueOpsAlert(title: (say: (de: string, en: string) => string) => string, detail: string, now = Date.now()) {
  const services = (await messengerConfig()).services;
  let queued = 0;
  for (const userId of await opsMessengerAdmins()) {
    const say = translate(await userLocale(userId));
    for (const t of await orm.select({ id: mt.id, service: TARGET_ROW.service }).from(mt).where(and(eq(mt.user_id, userId), eq(mt.enabled, 1)))) {
      if (!services[t.service]) continue;
      await orm.insert(dl).values({
        target_id: t.id,
        title: `${await instanceName()} · ${title(say)}`,
        body: detail,
        url: `${appUrl()}/#settings/instance/monitoring`,
        available_at: now,
        created_at: now,
      });
      queued++;
    }
  }
  if (queued) startMessengerDispatch();
  return queued;
}

/* ---------- Telegram: the instance's bot ---------- */

const codeHash = (code: string) => createHash("sha256").update(`telegram-link:${code}`).digest("hex");

// A one-time code for the deep link https://t.me/<bot>?start=<code>:
// valid LINK_MINUTES, once; a new one replaces the person's earlier ones.
export async function createTelegramLink(user: Identity, now = Date.now()): Promise<TelegramLink> {
  requireBrowserUser(user);
  const config = await messengerConfig();
  if (!config.services.telegram)
    throw new HttpError(403, ct("Telegram ist auf dieser Instanz ausgeschaltet.", "Telegram is switched off on this instance."));
  if (!config.bot) throw new HttpError(400, ct("Diese Instanz hat keinen Telegram-Bot eingerichtet.", "This instance has no Telegram bot set up."));
  const tl = telegramLinksTable;
  const recent = Number((await orm.select({ n: countRows() }).from(tl).where(and(eq(tl.user_id, user.id), gt(tl.expires, now - 45 * 60_000))))[0]?.n || 0);
  if (recent >= 10) throw new HttpError(429, ct("Zu viele Verbindungscodes – bitte später erneut.", "Too many connection codes – try again later."));
  const username = config.bot.username || await refreshBotName(config.bot);
  if (!username) throw new HttpError(502, ct("Der Telegram-Bot antwortet nicht – bitte Administration prüfen.", "The Telegram bot does not answer – ask an administrator."), { service: "telegram", host: config.bot.apiUrl || TELEGRAM_API });
  await orm.delete(tl).where(and(eq(tl.user_id, user.id), isNull(tl.used_at)));
  const code = randomBytes(18).toString("base64url");
  const expires = now + LINK_MINUTES * 60_000;
  await orm.insert(tl).values({ code_hash: codeHash(code), user_id: user.id, expires });
  ensureTelegramPolling();
  return { url: `https://t.me/${username}?start=${code}`, code, expires, username };
}

export type LinkResult = { status: "linked"; userId: string } | { status: "invalid" | "expired" | "used" | "unavailable" };

// "/start <code>" from a private chat: binds that chat to the person the
// code belongs to. Unknown, used and expired codes bind nothing.
export async function consumeTelegramCode(code: string, chatId: string, now = Date.now()): Promise<LinkResult> {
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(code)) return { status: "invalid" };
  const hash = codeHash(code);
  const tl = telegramLinksTable;
  const [row] = await orm.select({ user_id: tl.user_id, expires: tl.expires, used_at: tl.used_at }).from(tl).where(eq(tl.code_hash, hash)).limit(1);
  if (!row) return { status: "invalid" };
  if (row.used_at) return { status: "used" };
  if (row.expires < now) return { status: "expired" };
  const config = await messengerConfig();
  const [person] = await orm.select({ disabled: usersTable.disabled }).from(usersTable).where(eq(usersTable.id, row.user_id)).limit(1);
  if (!config.services.telegram || !config.bot || !person || person.disabled) return { status: "unavailable" };
  // Claimed once, even when two messages carry the same code.
  if (!(await changes(orm.update(tl).set({ used_at: now, chat_id: chatId }).where(and(eq(tl.code_hash, hash), isNull(tl.used_at), gte(tl.expires, now))))))
    return { status: "used" };
  const [existing] = await orm.select({ id: mt.id }).from(mt).where(and(eq(mt.user_id, row.user_id), eq(mt.service, "telegram"))).limit(1);
  await saveTarget(row.user_id, existing?.id ?? id(), "telegram", "bot", { chatId }, null, "", !!existing);
  return { status: "linked", userId: row.user_id };
}

type TelegramUpdate = {
  update_id: number;
  message?: { text?: string; chat?: { id?: number | string; type?: string }; from?: { language_code?: string } };
};

// The answer in the chat: in the person's language once known, else in
// the language of their Telegram app.
async function linkReply(result: LinkResult, languageCode: string | undefined) {
  const locale: Locale = result.status === "linked" ? (await userLocale(result.userId)) : pickLocale(null, languageCode);
  await ensureCatalog(locale);
  const say = translate(locale);
  switch (result.status) {
    case "linked":
      return say(
        `Verbunden – Benachrichtigungen aus ${await instanceName()} kommen jetzt hier an. Was ankommt, stellst du unter Einstellungen → Benachrichtigungen ein.`,
        `Connected – notifications from ${await instanceName()} now arrive here. Choose what arrives under Settings → Notifications.`,
      );
    case "expired":
      return say("Dieser Code ist abgelaufen. Erzeuge in K-Note einen neuen Link.", "This code has expired. Create a new link in K-Note.");
    case "used":
      return say("Dieser Code wurde schon verwendet.", "This code has already been used.");
    case "unavailable":
      return say("Telegram ist auf dieser Instanz gerade nicht verfügbar.", "Telegram is not available on this instance right now.");
    default:
      return say(
        "Öffne den Link aus K-Note (Einstellungen → Benachrichtigungen → Chat-Apps), um diesen Chat zu verbinden.",
        "Open the link from K-Note (Settings → Notifications → Chat apps) to connect this chat.",
      );
  }
}

export async function handleTelegramUpdate(update: TelegramUpdate, bot: Bot, now = Date.now()) {
  const message = update.message;
  const chat = message?.chat;
  if (!message?.text || chat?.id === undefined || chat.type !== "private") return null;
  const match = /^\/start(?:@\w+)?(?:\s+(\S+))?\s*$/.exec(message.text.trim());
  if (!match) return null;
  const result: LinkResult = match[1] ? (await consumeTelegramCode(match[1], String(chat.id), now)) : { status: "invalid" };
  try {
    await http()(
      {
        url: telegramMethodUrl(bot.apiUrl, bot.token, "sendMessage"),
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({ chat_id: chat.id, text: await linkReply(result, message.from?.language_code) }),
      },
      { allowPrivate: true },
    );
  } catch {}
  return result;
}

type TelegramReply = { ok?: boolean; result?: { username?: string } | TelegramUpdate[] };
type TelegramQuery = { offset?: number; timeout?: number; allowed_updates?: string[] };
async function telegramCall(bot: Bot, method: "getMe" | "getUpdates", body: TelegramQuery, timeout = 10_000) {
  const response = await http()(
    { url: telegramMethodUrl(bot.apiUrl, bot.token, method), method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    { allowPrivate: true, timeout },
  );
  let data: TelegramReply = {};
  try {
    data = JSON.parse(response.body);
  } catch {}
  return { status: response.status, data };
}

const telegramUsername = (result: TelegramReply["result"]) => Array.isArray(result) ? undefined : result?.username;

// The bot's @name (getMe), remembered for the deep links.
async function refreshBotName(bot: Bot): Promise<string | null> {
  try {
    const { status, data } = await telegramCall(bot, "getMe", {});
    const username = status === 200 && data.ok ? telegramUsername(data.result) : null;
    if (!username) return null;
    if (bot.source === "env") await setState("telegramBot", JSON.stringify({ hash: tokenHash(bot.token), username }));
    else {
      const stored = await readStored();
      if (stored.bot) await writeStored({ ...stored, bot: { ...stored.bot, username } });
    }
    return username;
  } catch {
    return null;
  }
}

const pendingLinks = async (now = Date.now()) =>
  (await orm.select({ one: q`1` }).from(telegramLinksTable).where(and(isNull(telegramLinksTable.used_at), gt(telegramLinksTable.expires, now))).limit(1)).length > 0;

// One getUpdates round; `timeout` seconds of long polling.
export async function pollTelegram(timeout = 20, now = Date.now()) {
  const config = await messengerConfig();
  const bot = config.bot;
  if (!bot || !config.services.telegram) return [];
  const offset = Number(await state("telegramOffset") || 0);
  let answer;
  try {
    answer = await telegramCall(bot, "getUpdates", { offset: offset || undefined, timeout, allowed_updates: ["message"] }, (timeout + 10) * 1000);
  } catch (error) {
    await setState("telegramPoll", JSON.stringify({ at: now, error: "unreachable" }));
    throw error;
  }
  if (answer.status !== 200 || !answer.data.ok) {
    // 409: a webhook is set for the bot, or another program polls it.
    const error = answer.status === 409 ? "conflict" : answer.status === 401 || answer.status === 404 ? `auth:${answer.status}` : `server:${answer.status}`;
    await setState("telegramPoll", JSON.stringify({ at: now, error }));
    throw new Error(error);
  }
  await setState("telegramPoll", JSON.stringify({ at: now, error: null }));
  const updates = Array.isArray(answer.data.result) ? answer.data.result : [];
  const results: (LinkResult | null)[] = [];
  for (const update of updates) {
    const offsetId = update.update_id;
    if (Number.isFinite(offsetId) || offsetId === Infinity || offsetId === -Infinity) await setState("telegramOffset", String(offsetId + 1));
    results.push(await handleTelegramUpdate(update, bot, Date.now()));
  }
  return results;
}

// Polls while a link code waits, as the leader's duty (#897): one
// getUpdates at a time across replicas and processes. The duty – in cluster
// mode its advisory lock – is held for as long as the loop runs; the loop
// ends once no code is left, the instance is read-only or stopping, or this
// instance no longer leads. On the others nothing happens: the leader's
// worker picks a new code up within 15 s.
export async function pollTelegramLinks(timeout = 20) {
  await leaderDuty("telegram-links", async () => {
    const term = leaderTerm();
    const leading = () => isLeader() && leaderTerm() === term && !dutiesStopped();
    while (leading() && !(await workersPaused()) && (await pendingLinks())) {
      try {
        await pollTelegram(timeout);
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
    }
  });
}
// Starts the polling unless it runs already. Tests (with their own
// transport) call pollTelegram or pollTelegramLinks themselves.
export function ensureTelegramPolling() {
  if (runtime.flowplanTelegramPoll || runtime.flowplanMessengerHttp) return;
  runtime.flowplanTelegramPoll = pollTelegramLinks()
    .catch((error) => console.error("Chat-App-Verknüpfungen nicht lesbar", error))
    .finally(() => {
      runtime.flowplanTelegramPoll = undefined;
    });
}

/* ---------- Administration ---------- */

const hostEntry = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$|^\[?[0-9a-f:.]+\]?$/);
const adminInput = z.object({
  services: z.object(byService(() => z.boolean().optional())).optional(),
  allowedHosts: z.array(hostEntry).max(50).optional(),
});

// For the administration: a bot from the environment learns its @name
// (getMe) the first time the section is opened.
export async function messengerAdminStatusFresh(): Promise<MessengerAdminStatus> {
  const bot = (await messengerConfig()).bot;
  if (bot && !bot.username) await refreshBotName(bot);
  return await messengerAdminStatus();
}

export async function messengerAdminStatus(): Promise<MessengerAdminStatus> {
  const config = await messengerConfig();
  const stored = await readStored();
  let poll: { at: number; error: string | null } | null = null;
  try {
    poll = JSON.parse(await state("telegramPoll") || "null");
  } catch {}
  const counts = await orm.select({ service: mt.service, enabled: mt.enabled, n: countRows() }).from(mt).groupBy(mt.service, mt.enabled);
  const targets = byService((s) => ({
    active: counts.find((c) => c.service === s && c.enabled)?.n ?? 0,
    disabled: counts.find((c) => c.service === s && !c.enabled)?.n ?? 0,
  }));
  const count = async (where: ReturnType<typeof and>) => Number((await orm.select({ n: countRows() }).from(dl).where(where))[0]?.n || 0);
  const now = Date.now();
  return {
    services: config.services,
    servicesFromEnv: config.servicesFromEnv,
    allowedHosts: config.allowedHosts,
    allowPrivate: messengerAllowPrivate(),
    bot: {
      configured: !!config.bot,
      source: config.bot?.source ?? (stored.bot ? "stored" : null),
      tokenHint: config.bot ? `…${config.bot.token.slice(-4)}` : "",
      apiUrl: config.bot?.apiUrl ?? stored.bot?.apiUrl ?? TELEGRAM_API,
      apiUrlDefault: (config.bot?.apiUrl ?? TELEGRAM_API) === TELEGRAM_API,
      username: config.bot?.username ?? null,
      lastError: config.botError ?? poll?.error ?? null,
      lastPollAt: poll?.at ?? null,
    },
    targets,
    deliveries: {
      delivered: await count(gt(dl.delivered_at, now - DAY)),
      failed: await count(and(isNull(dl.delivered_at), gte(dl.attempts, MAX_ATTEMPTS), gt(dl.created_at, now - DAY))),
      pending: await count(and(isNull(dl.delivered_at), lt(dl.attempts, MAX_ATTEMPTS))),
      lastError:
        (await orm
          .select({ last_error: dl.last_error })
          .from(dl)
          .where(and(q`${dl.last_error} is not null`, gt(dl.created_at, now - DAY)))
          .orderBy(desc(dl.id))
          .limit(1))[0]?.last_error ?? null,
    },
  };
}

export async function saveMessengerAdmin(actor: Identity, input: Parameters<typeof adminInput.parse>[0]) {
  const b = adminInput.parse(input);
  const stored = await readStored();
  const next: StoredConfig = { ...stored };
  if (b.services) next.services = { ...(await messengerConfig()).services, ...b.services };
  if (b.allowedHosts) next.allowedHosts = [...new Set(b.allowedHosts.map((h) => h.replace(/^\[|\]$/g, "")))];
  await writeStored(next);
  const detail = `messengers ${(await filterAsync(messengerServices, async (s) => (next.services ?? (await messengerConfig()).services)[s])).join(",") || "none"}${next.allowedHosts?.length ? ` hosts:${next.allowedHosts.length}` : ""}`;
  await audit(actor.id, "admin.messengers", "instance", detail);
  securityEvent("admin.settings", { actorId: actor.id, detail });
  return await messengerAdminStatus();
}

const botInput = z.object({
  token: z.string().trim().max(200).optional(),
  apiUrl: z.string().trim().max(500).optional(),
});

// Sets or changes the instance's bot: the token is checked with getMe
// before it is stored (sealed). An empty token keeps the stored one.
export async function saveMessengerBot(actor: Identity, input: Parameters<typeof botInput.parse>[0]) {
  const b = botInput.parse(input);
  const stored = await readStored();
  const current = (await messengerConfig()).bot;
  const token = b.token || (current?.source === "stored" ? current.token : "");
  if (!token) throw new HttpError(400, ct("Bot-Token fehlt.", "Bot token is missing."));
  if (!TELEGRAM_TOKEN.test(token)) throw new HttpError(400, ct("Das sieht nicht wie ein Bot-Token aus (123456:ABC…).", "That does not look like a bot token (123456:ABC…)."));
  let apiUrl = TELEGRAM_API;
  if (b.apiUrl && b.apiUrl.replace(/\/+$/, "") !== TELEGRAM_API) {
    let url: URL;
    try {
      url = new URL(b.apiUrl);
    } catch {
      throw new HttpError(400, ct("Ungültige API-Adresse.", "Invalid API address."));
    }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash)
      throw new HttpError(400, ct("Die API-Adresse braucht http(s):// und keine Zugangsdaten oder Parameter.", "The API address needs http(s):// and no credentials or parameters."));
    apiUrl = `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  }
  const bot: Bot = { token, apiUrl, username: null, source: "stored" };
  let me;
  try {
    me = await telegramCall(bot, "getMe", {});
  } catch {
    throw new HttpError(502, ct(`Die Telegram-API unter ${hostOf(apiUrl)} ist nicht erreichbar.`, `The Telegram API at ${hostOf(apiUrl)} is not reachable.`), { service: "telegram", host: apiUrl });
  }
  if (me.status === 401 || me.status === 404) throw new HttpError(400, ct("Telegram lehnt den Bot-Token ab.", "Telegram refuses the bot token."));
  const username = me.status === 200 && me.data.ok ? telegramUsername(me.data.result) : undefined;
  if (!username) throw new HttpError(502, ct(`Die Telegram-API antwortet unerwartet (HTTP ${me.status}).`, `The Telegram API answers unexpectedly (HTTP ${me.status}).`), { service: "telegram", host: apiUrl });
  await writeStored({ ...stored, bot: { token: sealSecret(token, "messenger-bot"), apiUrl, username } });
  await setState("telegramOffset", null);
  await setState("telegramPoll", null);
  await audit(actor.id, "admin.messenger_bot", "instance", `@${username} ${hostOf(apiUrl)}`);
  securityEvent("admin.messenger_bot", { actorId: actor.id, detail: `@${username} ${hostOf(apiUrl)}` });
  return await messengerAdminStatus();
}

// Removes the stored bot (the environment's token, if any, applies again).
export async function removeMessengerBot(actor: Identity) {
  const stored = await readStored();
  if (!stored.bot) throw new HttpError(400, ct("Es ist kein Bot gespeichert.", "No bot is stored."));
  await writeStored({ ...stored, bot: null });
  await setState("telegramOffset", null);
  await setState("telegramPoll", null);
  await audit(actor.id, "admin.messenger_bot", "instance", "removed");
  securityEvent("admin.messenger_bot", { actorId: actor.id, detail: "removed" });
  return await messengerAdminStatus();
}

/* ---------- Worker ---------- */

function startMessengerDispatch() {
  runtime.flowplanMessengerRun ??= flushMessengerQueue()
    .catch((error) => console.error("Chat-App-Versand fehlgeschlagen", error))
    .finally(() => {
      runtime.flowplanMessengerRun = undefined;
    });
}

export function dispatchMessengers() {
  startMessengerDispatch();
  return runtime.flowplanMessengerRun!;
}

export function startMessengerWorker() {
  if (runtime.flowplanMessengerTimer) return;
  runtime.flowplanMessengerTimer = setInterval(() => {
    startMessengerDispatch();
    // A code may have been made by another process (several replicas):
    // the long poll runs on the leader only (pollTelegramLinks).
    ensureTelegramPolling();
  }, 15_000);
  runtime.flowplanMessengerTimer.unref?.();
  startMessengerDispatch();
}
