// Security events: sign-ins, account and rights changes, exports, refused
// requests – one row each in security_events, a JSON line on stdout for the
// operator's log collection (Loki, Elastic, Graylog, fail2ban, CrowdSec), an
// OpenTelemetry log record when OTEL_EXPORTER_OTLP_ENDPOINT is set, and a
// counter for the Prometheus endpoint. The detection rules
// (modules/auth/security-detect.ts) look at every event: modules/auth/
// security-events.ts registers them here when it loads (setSecurityDetector);
// this recorder on its own writes the event without them, which is what
// modules/workflows/notices.ts (workflow.limit, workflow.auto_paused – kinds
// with no detection rule) imports.
//
// Privacy: the database keeps the network of an address (/24, /48) and a
// keyed hash of the address – enough to group and block, not the address
// itself; account names of failed sign-ins only masked. Only the log line
// on stdout carries the full address (FLOWPLAN_SECURITY_LOG=anonymous
// leaves it out, =off writes none). Events are deleted after
// FLOWPLAN_SECURITY_RETENTION_DAYS (default 90).
import { headers as requestHeaders } from "@/modules/platform/http-context";
import { createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { and, eq, gt, isNotNull, isNull, lt, lte, or } from "drizzle-orm";
import { onAudit } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { instanceSettingsTable } from "@/modules/platform/db-schema/instance-settings";
import { securityBlocksTable } from "@/modules/platform/db-schema/security-blocks";
import { securityEventsTable } from "@/modules/platform/db-schema/security-events";
import { securityIncidentsTable } from "@/modules/platform/db-schema/security-incidents";
import { afterTransaction } from "@/modules/platform/db-driver/context";
import { clientAddress } from "@/modules/platform/client-address";
import { deviceLabel } from "@/modules/shared/device-name";
import { securityKinds, type SecurityKind, type SecuritySeverity } from "@/modules/i18n/security-kinds";

export type SecurityEvent = {
  id: number;
  at: number;
  kind: SecurityKind;
  severity: SecuritySeverity;
  actorId: string | null;
  subject: string;
  subjectKey: string;
  network: string;
  addressKey: string;
  country: string;
  device: string;
  detail: string;
};
export type SecurityInput = {
  actorId?: string | null;
  // The account a sign-in was for (e-mail or name): stored masked.
  subject?: string;
  detail?: string;
  severity?: SecuritySeverity;
  // The request; without it the current HTTP request, if any.
  headers?: Headers | null;
  // The client address when the caller already has it (sign-in paths).
  address?: string;
  at?: number;
};
type Context = { address: string; agent: string; country: string };
const NONE: Context = { address: "", agent: "", country: "" };

const state: typeof globalThis & {
  flowplanSecurityPepper?: string;
  flowplanSecurityWrites?: Set<Promise<void>>;
  flowplanSecurityQueue?: { tail: Promise<boolean | void> };
  flowplanSecurityCounts?: Map<string, number>;
  flowplanSecurityOtlp?: { queue: object[]; timer: ReturnType<typeof setTimeout> | null; failed: boolean };
  flowplanSecurityBlocks?: { at: number; addresses: Set<string>; networks: Set<string> };
} = globalThis;

/* ---------- Addresses: network and keyed hash ---------- */

// A secret of this instance for the hashes, made once.
async function pepper() {
  if (state.flowplanSecurityPepper) return state.flowplanSecurityPepper;
  const is = instanceSettingsTable;
  const read = async () => (await orm.select({ value: is.value }).from(is).where(eq(is.key, "securityPepper")).limit(1))[0]?.value;
  let value = await read();
  if (!value) {
    await orm.insert(is).values({ key: "securityPepper", value: JSON.stringify(randomBytes(32).toString("hex")) }).onConflictDoNothing();
    value = await read();
  }
  const stored: string = JSON.parse(value || '""');
  return (state.flowplanSecurityPepper = stored);
}
const keyed = async (purpose: string, value: string) =>
  createHmac("sha256", await pepper()).update(`${purpose}:${value}`).digest("hex").slice(0, 32);

// "::ffff:203.0.113.7" → "203.0.113.7"; anything that is no address → "".
export function normalAddress(address: string) {
  const value = address.trim().replace(/^\[|\]$/g, "").replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i, "$1");
  return isIP(value) ? value.toLowerCase() : "";
}
// The network an address belongs to: IPv4 /24, IPv6 /48.
export function networkOf(address: string) {
  const ip = normalAddress(address);
  if (!ip) return "";
  if (isIP(ip) === 4) return `${ip.split(".").slice(0, 3).join(".")}.0/24`;
  const [head, tail = ""] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right] : left;
  return `${groups
    .slice(0, 3)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":")}::/48`;
}
export const addressHash = async (address: string) => {
  const ip = normalAddress(address);
  return ip ? (await keyed("address", ip)) : "";
};
// A keyed hash of a client address for one purpose – for limits per
// address kept in the database (modules/forms/form-protection.ts): the address
// itself is never stored. "" when the address is unknown.
export const ipKey = async (purpose: string, address: string) => {
  const ip = normalAddress(address);
  return ip ? (await keyed(purpose, ip)) : "";
};
// The same for limits: an IPv6 network of a customer (/64) counts as one
// address, as one device has any number of addresses in it.
export const limitKey = async (purpose: string, address: string) => {
  const ip = normalAddress(address);
  if (isIP(ip) !== 6) return ip ? (await keyed(purpose, ip)) : "";
  const [head, tail = ""] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return await keyed(purpose, `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`);
};
// "maria@example.com" → "ma***@example.com"; names keep two letters.
// "#…" is the hash of something that is no account here (loginKey in
// modules/auth/local-auth.ts): nothing of it is shown.
export function maskSubject(subject: string) {
  const value = subject.trim().slice(0, 200);
  if (value.startsWith("#")) return "***";
  const at = value.indexOf("@");
  if (at > 0) return `${value.slice(0, Math.min(2, at))}***${value.slice(at)}`;
  return value.length > 2 ? `${value.slice(0, 2)}***` : "***";
}
// A keyed hash of an account id for one purpose (e.g. who answered a
// form, #848) – like ipKey(), never the id itself.
export const accountKey = async (purpose: string, accountId: string) => (accountId ? (await keyed(purpose, accountId)) : "");
export const subjectHash = async (subject: string) => (subject.trim() ? (await keyed("subject", subject.trim().toLowerCase())) : "");

// The country of the request, when the proxy in front says it
// (FLOWPLAN_COUNTRY_HEADER, e.g. CF-IPCountry) – never from the client.
function countryOf(h: Headers) {
  const name = process.env.FLOWPLAN_COUNTRY_HEADER?.trim();
  if (!name) return "";
  const value = (h.get(name) || "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(value) && value !== "XX" ? value : "";
}
export const countryHeaderConfigured = () => !!process.env.FLOWPLAN_COUNTRY_HEADER?.trim();
export function requestContext(h: Headers): Context {
  return { address: clientAddress(h), agent: (h.get("user-agent") || "").slice(0, 300), country: countryOf(h) };
}

/* ---------- Recording ---------- */

// Written right after the current synchronous work: refusals usually happen
// inside a transaction that is rolled back, and the event must stay. An
// asynchronous transaction (modules/platform/db-driver) may still be open then: the
// write waits until it has ended (afterTransaction).
// Writes under way (their database round trips), for securityWritesSettled().
const writing = (state.flowplanSecurityWrites ??= new Set());
// One write after the other in a process: the detection of an event
// (modules/auth/security-detect.ts) counts the events before it and opens or counts
// an incident (select, then insert or update). Written concurrently, as on
// Postgres where every write waits for the network, an event's detection
// saw later events too (the tenth failure counted twice) and two writes
// could both open the same incident.
const queue = (state.flowplanSecurityQueue ??= { tail: Promise.resolve() });
function tracked(start: () => Promise<void>) {
  const work = queue.tail.then(start, start);
  writing.add(work);
  const settled = () => writing.delete(work);
  queue.tail = work.then(settled, settled);
  return work;
}
// Resolves once the security events recorded so far are written (tests,
// shutdown): those queued for after a transaction start a turn later.
export async function securityWritesSettled() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  while (writing.size) await Promise.allSettled(writing);
}
export function securityEvent(kind: SecurityKind, input: SecurityInput = {}) {
  const at = input.at ?? Date.now();
  const later = (context: Context) => queueMicrotask(() => afterTransaction(() => tracked(() => write(kind, { ...input, at }, context))));
  if (input.headers) return later({ ...requestContext(input.headers), ...(input.address !== undefined && { address: input.address }) });
  if (input.address !== undefined) return later({ ...NONE, address: input.address });
  // Inside a request: its address and device; elsewhere (workers, tests) none.
  let pending: Promise<Headers> | null = null;
  try {
    pending = Promise.resolve(requestHeaders());
  } catch {}
  if (!pending) return later(NONE);
  pending.then(
    (h) => afterTransaction(() => tracked(() => write(kind, { ...input, at }, requestContext(h)))),
    () => afterTransaction(() => tracked(() => write(kind, { ...input, at }, NONE))),
  );
}

// The detection rules over the written events, registered by
// modules/auth/security-events.ts when that facade loads. Without a
// registration (this recorder imported on its own) an event is written,
// logged and counted exactly as before, and no rule looks at it.
type SecurityDetector<Result> = (event: SecurityEvent) => Promise<Result>;
let detector: SecurityDetector<unknown> | undefined;
export function setSecurityDetector<Result>(fn: SecurityDetector<Result>) {
  detector = fn;
}

async function write(kind: SecurityKind, input: SecurityInput, context: Context) {
  const event: Omit<SecurityEvent, "id"> = {
    at: input.at ?? Date.now(),
    kind,
    severity: input.severity ?? securityKinds[kind].severity,
    actorId: input.actorId || null,
    subject: input.subject ? maskSubject(input.subject) : "",
    subjectKey: input.subject ? (await subjectHash(input.subject)) : "",
    network: networkOf(context.address),
    addressKey: await addressHash(context.address),
    country: context.country,
    device: context.agent ? deviceLabel(context.agent) : "",
    detail: (input.detail || "").replace(/\s+/g, " ").trim().slice(0, 500),
  };
  let rowId = 0;
  try {
    rowId = Number(
      (
        await orm
          .insert(securityEventsTable)
          .values({
            at: event.at,
            kind: event.kind,
            severity: event.severity,
            actor_id: event.actorId,
            subject: event.subject,
            subject_key: event.subjectKey,
            network: event.network,
            address_key: event.addressKey,
            country: event.country,
            device: event.device,
            detail: event.detail,
          })
          .returning({ id: securityEventsTable.id })
      )[0]!.id,
    );
  } catch (error) {
    console.error("Security event not stored", error);
    return;
  }
  const counts = (state.flowplanSecurityCounts ??= new Map());
  const counter = `${kind}|${event.severity}`;
  counts.set(counter, (counts.get(counter) || 0) + 1);
  logLine(event, normalAddress(context.address));
  exportOtlp(event, normalAddress(context.address));
  try {
    if (detector) await detector({ ...event, id: rowId });
  } catch (error) {
    console.error("Security detection failed", error);
  }
}

// Counted since the process started (Prometheus counters).
export function securityCounters() {
  return [...(state.flowplanSecurityCounts ?? new Map<string, number>()).entries()].map(([key, value]) => {
    const [kind, severity] = key.split("|");
    return { kind, severity, value };
  });
}

/* ---------- Log line and OpenTelemetry ---------- */

export function securityLogMode(): "on" | "anonymous" | "off" {
  const raw = (process.env.FLOWPLAN_SECURITY_LOG || "").trim().toLowerCase();
  if (raw === "off" || raw === "false" || raw === "0") return "off";
  if (raw === "anonymous") return "anonymous";
  if (!raw && process.env.NODE_TEST_CONTEXT) return "off";
  return "on";
}
export function securityLogRecord(event: Omit<SecurityEvent, "id">, address: string, mode = securityLogMode()) {
  return {
    ts: new Date(event.at).toISOString(),
    level: event.severity === "info" ? "info" : event.severity === "warn" ? "warn" : "error",
    logger: "flowplan.security",
    event: event.kind,
    severity: event.severity,
    ...(mode === "on" && !!address && { ip: address }),
    ...(!!event.network && { network: event.network }),
    ...(!!event.actorId && { user: event.actorId }),
    ...(!!event.subject && { subject: event.subject }),
    ...(!!event.country && { country: event.country }),
    ...(!!event.device && { device: event.device }),
    ...(!!event.detail && { detail: event.detail }),
  };
}
function logLine(event: Omit<SecurityEvent, "id">, address: string) {
  const mode = securityLogMode();
  if (mode === "off") return;
  try {
    process.stdout.write(`${JSON.stringify(securityLogRecord(event, address, mode))}\n`);
  } catch {}
}

export function otlpLogsEndpoint() {
  const logs = process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT?.trim();
  if (logs) return logs;
  const base = process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  return base ? `${base.replace(/\/+$/, "")}/v1/logs` : "";
}
// "api-key=abc,x-scope=flowplan" (the OpenTelemetry convention).
export function otlpHeaders(raw = process.env.OTEL_EXPORTER_OTLP_LOGS_HEADERS || process.env.OTEL_EXPORTER_OTLP_HEADERS || "") {
  const result: Record<string, string> = {};
  for (const part of raw.split(",")) {
    const at = part.indexOf("=");
    if (at <= 0) continue;
    try {
      result[decodeURIComponent(part.slice(0, at).trim())] = decodeURIComponent(part.slice(at + 1).trim());
    } catch {}
  }
  return result;
}
const SEVERITY_NUMBER = { info: 9, warn: 13, critical: 17 } as const;
export function otlpRecord(event: Omit<SecurityEvent, "id">, address: string) {
  const record = securityLogRecord(event, address);
  return {
    timeUnixNano: `${event.at}000000`,
    severityNumber: SEVERITY_NUMBER[event.severity],
    severityText: event.severity.toUpperCase(),
    body: { stringValue: event.kind },
    attributes: Object.entries(record)
      .filter(([key]) => !["ts", "level", "logger"].includes(key))
      .map(([key, value]) => ({ key: `flowplan.${key}`, value: { stringValue: String(value) } })),
  };
}
function exportOtlp(event: Omit<SecurityEvent, "id">, address: string) {
  const endpoint = otlpLogsEndpoint();
  if (!endpoint) return;
  const otlp = (state.flowplanSecurityOtlp ??= { queue: [], timer: null, failed: false });
  if (otlp.queue.length < 5000) otlp.queue.push(otlpRecord(event, address));
  if (otlp.timer) return;
  otlp.timer = setTimeout(flushOtlp, 2000, endpoint);
  otlp.timer.unref?.();
}
async function flushOtlp(endpoint: string) {
  const otlp = state.flowplanSecurityOtlp!;
  otlp.timer = null;
  const records = otlp.queue.splice(0, otlp.queue.length);
  if (!records.length) return;
  const body = {
    resourceLogs: [
      {
        resource: { attributes: [{ key: "service.name", value: { stringValue: process.env.OTEL_SERVICE_NAME || "flowplan" } }] },
        scopeLogs: [{ scope: { name: "flowplan.security" }, logRecords: records }],
      },
    ],
  };
  try {
    const answer = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...otlpHeaders() },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
    otlp.failed = false;
  } catch (error) {
    // Once per outage, not for every batch.
    if (!otlp.failed) console.error("OpenTelemetry export of security events failed", error);
    otlp.failed = true;
  }
}

// HTML someone sends that carries scripts, event handlers or script URLs:
// the cleaning removes them; repeated attempts open an incident. Every part
// scans in linear time: a tag's attributes end at the next "<" or ">", and
// the space around an optional quote is matched one way only.
const DANGEROUS_HTML = /<script\b|<[^<>]*\son[a-z]+\s*=|(?:href|src|action)\s*=\s*(?:["']\s*)?(?:javascript|vbscript):|srcdoc\s*=|data:text\/html/i;
export function dangerousHtml(html: string) {
  return DANGEROUS_HTML.test(html.slice(0, 2_000_000));
}
export function noteDangerousHtml(html: string, input: { actorId?: string | null; detail: string }) {
  if (dangerousHtml(html)) securityEvent("blocked.content", input);
}

/* ---------- Blocked addresses and networks ---------- */

async function blocks(now = Date.now()) {
  const cached = state.flowplanSecurityBlocks;
  if (cached && now - cached.at < 15_000) return cached;
  const b = securityBlocksTable;
  const rows = await orm.select({ kind: b.kind, value: b.value }).from(b).where(or(isNull(b.until), gt(b.until, now)));
  return (state.flowplanSecurityBlocks = {
    at: now,
    addresses: new Set(rows.filter((r) => r.kind === "address").map((r) => r.value)),
    networks: new Set(rows.filter((r) => r.kind === "network").map((r) => r.value)),
  });
}
export function invalidateSecurityBlocks() {
  state.flowplanSecurityBlocks = undefined;
}
// Whether the administrators blocked this address or its network.
export async function blockedAddress(address: string, now = Date.now()) {
  const ip = normalAddress(address);
  if (!ip) return false;
  let current;
  try {
    current = await blocks(now);
  } catch {
    return false;
  }
  if (!current.addresses.size && !current.networks.size) return false;
  return current.addresses.has(await addressHash(ip)) || current.networks.has(networkOf(ip));
}

// A request from a blocked address: counts as not signed in. Recorded once
// a minute per address, not for every request.
const lastBlockedLog = new Map<string, number>();
export async function blockedRequest(h: Headers, now = Date.now()) {
  const address = clientAddress(h);
  if (!(await blockedAddress(address, now))) return false;
  const key = await addressHash(address);
  if (now - (lastBlockedLog.get(key) || 0) >= 60_000) {
    if (lastBlockedLog.size > 5000) lastBlockedLog.clear();
    lastBlockedLog.set(key, now);
    securityEvent("security.blocked_request", { headers: h });
  }
  return true;
}

/* ---------- Retention ---------- */

export function securityRetentionDays() {
  const days = Number.parseInt(process.env.FLOWPLAN_SECURITY_RETENTION_DAYS || "", 10);
  return Number.isFinite(days) && days >= 7 ? Math.min(days, 3650) : 90;
}
export async function sweepSecurityEvents(now = Date.now()) {
  const day = 86_400_000;
  const e = securityEventsTable,
    i = securityIncidentsTable,
    b = securityBlocksTable;
  await orm.delete(e).where(lt(e.at, now - securityRetentionDays() * day));
  await orm.delete(i).where(and(isNotNull(i.resolved_at), lt(i.last_at, now - Math.max(365, securityRetentionDays()) * day)));
  if (await changes(orm.delete(b).where(and(isNotNull(b.until), lte(b.until, now))))) invalidateSecurityBlocks();
}

/* ---------- From the activity log ---------- */

// Entries of the activity log that matter for security, as events.
const ADMIN_SETTINGS = /^(ldap\.(enable|disable)|scim\.token\.(create|revoke)|admin\.(ops\.alerts|ops\.maintenance|push\.rotate|ai|metrics\.clear)|instance\.(backup|restore\.staged)|plugin\.(register|update|delete)|domain\.(add|remove)|e2ee\.identity\.reset|admin\.emergency|admin\.deadman|inbound\.rotate|contacts\.ldap\.(config|import|unsubscribe))$/;
const EXPORTS = /(\.export|^instance\.backup)$/;
const EMERGENCY_KINDS: Readonly<Record<string, SecurityKind>> = Object.freeze({
  designate: "emergency.designated",
  accept: "emergency.accepted",
  remove: "emergency.removed",
  leave: "emergency.removed",
  request: "emergency.requested",
  remind: "emergency.reminder",
  cancel: "emergency.cancelled",
  deny: "emergency.denied",
  grant: "emergency.granted",
  revoke: "emergency.revoked",
  expire: "emergency.expired",
  view: "emergency.viewed",
  export: "emergency.exported",
});
const DEADMAN_KINDS: Readonly<Record<string, SecurityKind>> = Object.freeze({
  arm: "deadman.armed",
  disarm: "deadman.disarmed",
  change: "deadman.changed",
  recipients: "deadman.recipients",
  warn: "deadman.warning",
  fire: "deadman.fired",
  checkin: "deadman.checkin",
  rearm: "deadman.rearmed",
});
export function auditToSecurity(actor: string, action: string, resource: string, detail: string): [SecurityKind, SecurityInput] | null {
  if (action === "account.delete") return ["account.deleted", { actorId: actor, detail: resource }];
  if (action === "admin.deleteUser") return ["admin.user", { actorId: actor, detail: `deleted ${resource}` }];
  if (action === "scim.user.deactivate" || action === "scim.user.delete" || action === "scim.user.activate")
    return ["admin.user", { actorId: actor || null, detail: `${action} ${resource}` }];
  // Instance move (modules/admin/instance-move.ts): token created or revoked, source
  // read-only, move started, applied or called off.
  if (action.startsWith("instance.move.")) return ["instance.move", { actorId: actor || null, detail: `${action.slice(14)}${detail ? ` ${detail}` : ""}` }];
  // A journal PIN ended its share links, publications and public forms.
  if (action === "journal.lock.revoke") return ["share.revoked", { actorId: actor, detail: `journal ${resource} ${detail}`.trim() }];
  // Marking a page protected did the same (#950); a workspace owner reset
  // a space's protection password nobody knew.
  if (action === "protection.revoke") return ["share.revoked", { actorId: actor, detail: `protected ${resource} ${detail}`.trim() }];
  // Displays (#1473, modules/displays/admin.ts); the ids, no page titles.
  if (action === "display.pair") return ["display.paired", { actorId: actor, detail: `${resource} ${detail}`.trim() }];
  if (action === "display.assign") return ["display.assigned", { actorId: actor, detail: `${resource} ${detail}`.trim() }];
  if (action === "display.decline") return ["display.declined", { actorId: actor }];
  if (action === "display.screenShare") return ["admin.settings", { actorId: actor, detail: `${resource} screen share ${detail}` }];
  if (action === "display.receiveCalls") return ["admin.settings", { actorId: actor, detail: `${resource} receive calls ${detail}` }];
  if (action === "display.remove") return ["display.revoked", { actorId: actor, detail: `removed ${resource}` }];
  if (action === "protection.reset") return ["protection.reset", { actorId: actor, detail: `${resource} ${detail}`.trim() }];
  // A link to collect files (#1661): the folder's id, never the address.
  if (action === "collect.create") return ["share.created", { actorId: actor, detail: `collect ${resource}`.trim() }];
  if (action === "share.create") return ["share.created", { actorId: actor, detail: `${resource} ${detail}`.trim() }];
  // Emergency access (modules/auth/emergency-access.ts): every step, before the
  // export rule (its export is a kind of its own).
  if (action.startsWith("emergency.")) {
    const kind = EMERGENCY_KINDS[action.slice(10)];
    return kind ? [kind, { actorId: actor || null, detail: detail || resource }] : null;
  }
  // The inactivity message (modules/auth/dead-man-switch.ts).
  if (action.startsWith("deadman.")) {
    const kind = DEADMAN_KINDS[action.slice(8)];
    return kind ? [kind, { actorId: actor || null, detail: `${resource} ${detail}`.trim() }] : null;
  }
  if (EXPORTS.test(action)) return ["data.export", { actorId: actor, detail: `${action} ${resource}`.trim() }];
  if (ADMIN_SETTINGS.test(action)) return ["admin.settings", { actorId: actor || null, detail: `${action}${detail ? ` ${detail}` : ""}` }];
  return null;
}
onAudit("security-events", (actor, action, resource, detail) => {
  const mapped = auditToSecurity(actor, action, resource, detail);
  if (mapped) securityEvent(mapped[0], mapped[1]);
});
