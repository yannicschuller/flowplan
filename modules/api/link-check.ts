// "Links prüfen" (#1176): whether the links in a database's URL property
// still work, on a person's request, a few records per call. The addresses
// come from the records, never from the request, and are fetched only
// through modules/platform/safe-fetch.ts (safeStatus): public http(s) addresses on the
// usual ports, every redirect checked again, no cookies or credentials, the
// body never read, short timeouts, a user agent that does not say which
// instance asks. Limits: LINK_CHECK_BATCH records per call,
// LINK_CHECKS_PER_HOUR calls per person, few requests at a time – in one
// call, to one host and in the whole process.
import { isIP } from "node:net";
import { z } from "zod";
import { allow } from "@/modules/platform/action-limits";
import { HttpError } from "@/modules/platform/http-error";
import { isCellText } from "@/modules/database-model/empty-value";
import { storedObject } from "@/modules/shared/stored-object";
import { webHref } from "@/modules/database-model/cell-links";
import { all, sql } from "@/modules/platform/db";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { requireUnlocked } from "@/modules/workspaces/page-lock-check";
import { requirePage } from "@/modules/workspaces/permissions";
import { visibleRows } from "@/modules/record-access/row-access";
import { RefusedAddress, safeStatus } from "@/modules/platform/safe-fetch";
import { privateAddress } from "@/modules/platform/ip-address";
import { LINK_CHECK_BATCH, LINK_CHECKS_PER_HOUR, type LinkCheckAnswer, type LinkReason, type LinkResult, type LinkState } from "@/modules/databases/link-check-states";
import type { Field, Identity, Row } from "@/modules/shared/types";
import { database } from "@/modules/databases/database-row";

const USER_AGENT = "Mozilla/5.0 (compatible; Flowplan-LinkCheck/1.0)";
const PORTS: ReadonlySet<string> = new Set(["80", "443", "8080", "8443"]);
const HEAD_TIMEOUT = 6_000;
const GET_TIMEOUT = 8_000;
const MAX_HOPS = 5;
// A call starts no further link after this long, and hands back the rest.
const CALL_BUDGET = 12_000;
const PER_CALL = 8;
const PER_HOST = 2;
const PER_PROCESS = 32;

type Verdict = Omit<LinkResult, "rowId" | "value">;
// `allowPrivate` only for the tests' local server.
export type LinkCheckOptions = { allowPrivate?: (url: URL) => boolean; signal?: AbortSignal; budget?: number };

// A name that never leaves the local network. Bookmarks often hold a few
// (the router, a NAS): told apart here, without asking and without a line
// in the security log.
export function localName(hostname: string) {
  const host = hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (isIP(host)) return privateAddress(host);
  return !host.includes(".") || /(^|\.)(localhost|local|lan|intranet|internal|home|corp|home\.arpa|localdomain)$/.test(host);
}

// What a status without a redirect says.
type Judged = { state: LinkState; reason?: LinkReason };
function judged(status: number) {
  if (status >= 200 && status < 300) return { state: "ok" } satisfies Judged;
  if (status === 404 || status === 410) return { state: "broken", reason: "gone" } satisfies Judged;
  if (status === 401 || status === 407) return { state: "unclear", reason: "login" } satisfies Judged;
  if (status === 403 || status === 429 || status === 451 || status === 999) return { state: "unclear", reason: "blocked" } satisfies Judged;
  return { state: "unclear", reason: "server" } satisfies Judged;
}
// Why there was no answer.
const errorCode = z.string().optional().catch(undefined);
const failure = z.looseObject({ code: errorCode, errors: z.array(z.looseObject({ code: errorCode })).optional().catch(undefined) });
export function failureReason(cause: unknown): LinkReason {
  if (cause instanceof RefusedAddress) return cause.reason === "internal" ? "internal" : "unsupported";
  const e = failure.safeParse(cause).data;
  const code = e?.code || e?.errors?.[0]?.code || "";
  // EAI_AGAIN is a name server that does not answer, not a missing name.
  if (code === "ENOTFOUND") return "name";
  if (code === "ETIMEDOUT" || code === "EAI_AGAIN" || code === "ESOCKETTIMEDOUT") return "timeout";
  if (/CERT|SELF_SIGNED|SSL|TLS|UNABLE_TO/.test(code)) return "certificate";
  if (code === "ERR_INVALID_URL") return "unsupported";
  return "connection";
}
// The last address every hop up to which said "moved for good" (301, 308):
// a temporary redirect – to a login, a language, a mirror – leaves the
// stored address the right one.
function movedTo(from: URL, hops: { status: number; url: string }[]) {
  let to: URL | null = null;
  for (const hop of hops) {
    if (hop.status !== 301 && hop.status !== 308) break;
    to = new URL(hop.url);
  }
  if (!to) return null;
  // The part after "#" is never sent; a redirect without one keeps it.
  if (!to.hash && from.hash) to.hash = from.hash;
  return to.href === from.href ? null : to;
}
const isHome = (url: URL) => url.pathname === "/" && !url.search;

// One address: HEAD, and GET only where the answer to HEAD says little –
// many servers do not know it or answer it with an error.
export async function checkLink(raw: string, { allowPrivate, signal }: LinkCheckOptions = {}): Promise<Verdict> {
  const href = webHref(raw);
  let url: URL;
  try {
    url = new URL(href || "");
  } catch {
    return { state: "unclear", reason: "unsupported" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { state: "unclear", reason: "unsupported" };
  if (localName(url.hostname) && !allowPrivate?.(url)) return { state: "unclear", reason: "internal" };
  const ask = (method: "HEAD" | "GET", timeout: number) =>
    safeStatus(url.href, { method, timeout, userAgent: USER_AGENT, ports: PORTS, maxHops: MAX_HOPS, allowPrivate, signal });
  try {
    let answer: Awaited<ReturnType<typeof ask>> | null = null;
    try {
      answer = await ask("HEAD", HEAD_TIMEOUT);
    } catch (error) {
      // Some servers hang up on HEAD.
      if (signal?.aborted || failureReason(error) !== "connection") throw error;
    }
    if (!answer || (!answer.tooMany && answer.status >= 400 && ![401, 407, 410, 429].includes(answer.status))) answer = await ask("GET", GET_TIMEOUT);
    if (answer.tooMany) return { state: "unclear", reason: "redirects", status: answer.status };
    const verdict = judged(answer.status);
    const to = verdict.state === "ok" ? movedTo(url, answer.hops) : null;
    if (!to) return { ...verdict, status: answer.status };
    return { state: "redirected", status: answer.status, address: to.href, ...(isHome(to) && !isHome(url) && { home: true as const }) };
  } catch (error) {
    const reason = failureReason(error);
    return { state: reason === "name" ? "broken" : "unclear", reason };
  }
}

// Few requests at a time to one host, and in the whole process, whoever asks.
const running = new Map<string, number>();
let total = 0;
const waiting: (() => void)[] = [];
async function turn<T>(host: string, work: () => Promise<T>): Promise<T> {
  while ((running.get(host) || 0) >= PER_HOST || total >= PER_PROCESS) await new Promise<void>((resolve) => waiting.push(resolve));
  running.set(host, (running.get(host) || 0) + 1);
  total++;
  try {
    return await work();
  } finally {
    total--;
    const left = running.get(host)! - 1;
    if (left) running.set(host, left);
    else running.delete(host);
    for (const next of waiting.splice(0)) next();
  }
}
const hostOf = (raw: string) => {
  try {
    return new URL(webHref(raw) || "").hostname.toLowerCase();
  } catch {
    return "";
  }
};
// Several addresses, each once; those not started within the budget (or
// after the person closed the dialog) are left out.
export async function checkLinks(values: Iterable<string>, options: LinkCheckOptions = {}): Promise<Map<string, Verdict>> {
  const queue = [...new Set(values)];
  const until = Date.now() + (options.budget ?? CALL_BUDGET);
  const found = new Map<string, Verdict>();
  let first = true;
  const worker = async () => {
    for (let value = queue.shift(); value !== undefined; value = queue.shift()) {
      const own = value;
      await turn(hostOf(own), async () => {
        // At least one link per call, so a client that asks again gets on.
        const go = first || Date.now() < until;
        first = false;
        if (!go || options.signal?.aborted) return;
        const verdict = await checkLink(own, options);
        if (!options.signal?.aborted) found.set(own, verdict);
      });
    }
  };
  await Promise.all(Array.from({ length: PER_CALL }, worker));
  return found;
}

// The database, for someone who may change its records.
export async function linkCheckPage(user: Identity, pageId: string) {
  const page = await requirePage(user, pageId, true);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  await requireUnlocked(user, page);
  // The server cannot read these links, and is not told them.
  if (await isEncryptedPage(page)) throw new HttpError(400, "In verschlüsselten Bereichen kann der Server keine Links prüfen.");
  return page;
}
export function linkField(fields: Field[], hidden: ReadonlySet<string>, fieldId: string) {
  const field = fields.find((f) => f.id === fieldId);
  if (!field || hidden.has(field.id) || field.type !== "url") throw new HttpError(400, "Links lassen sich nur in einer URL-Eigenschaft prüfen.");
  return field;
}
export const linkValue = (cells: Row["cells"], field: Pick<Field, "id">) => {
  const value = cells[field.id];
  return isCellText(value) ? value.trim() : "";
};

const inputSchema = z.object({ fieldId: z.string().min(1).max(100), rowIds: z.array(z.uuid()).min(1).max(LINK_CHECK_BATCH) }).strict();
// POST /api/pages/{id}/link-check
export async function checkRecordLinks(user: Identity, pageId: string, input: Parameters<typeof inputSchema.parse>[0], options: LinkCheckOptions = {}): Promise<LinkCheckAnswer> {
  // The server loads foreign addresses: not for the demo's guests.
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  const { fieldId, rowIds } = inputSchema.parse(input);
  const page = await linkCheckPage(user, pageId);
  const { fields } = await database(page.id);
  const field = linkField(fields, await hiddenFieldsFor(user, page, fields), fieldId);
  if (!allow(`record-link-check:${user.id}`, LINK_CHECKS_PER_HOUR, 3_600_000)) throw new HttpError(429, "Zu viele Links in kurzer Zeit geprüft. Bitte später erneut versuchen.");
  const stored = await all<Pick<Row, "id" | "access" | "created_by"> & { cells: string }>(`SELECT id,access,created_by,cells FROM rows WHERE page_id=? AND id IN ${sql.jsonValues()}`, page.id, JSON.stringify([...new Set(rowIds)]));
  // Only records this person sees, without cells hidden from them.
  const links = (await visibleRows(user, page, stored)).flatMap((row) => {
    const value = linkValue(storedObject.parse(JSON.parse(row.cells)), field);
    return value ? [{ rowId: row.id, value }] : [];
  });
  const found = await checkLinks(links.map((l) => l.value), options);
  return {
    results: links.flatMap((l) => (found.has(l.value) ? [{ ...l, ...found.get(l.value)! }] : [])),
    later: links.filter((l) => !found.has(l.value)).map((l) => l.rowId),
  };
}
