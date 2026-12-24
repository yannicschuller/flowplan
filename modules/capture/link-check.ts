// Checking the links of a bookmarks database (#1176): each record's link
// (`bm_url`) is probed on the server (modules/platform/safe-fetch.ts
// probeUrl: status and redirects, no body) and the result is written into
// the record as the person: a status (`bm_status`), the day of the check
// (`bm_checked`) and, after a redirect, the address it ends at (`bm_final`).
// The browser sends the records in batches of BATCH (POST
// /api/bookmarks/check, app/api/bookmarks/check/handler.ts).
//
// No transaction is held while probing: the records are read first, then
// probed, then each written through row.update with the version read at
// the start, so a record changed meanwhile (its link edited) answers 409
// and is reported `changed` instead of taking the old link's result.
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { probeUrl, type Probe } from "@/modules/platform/safe-fetch";
import { pageRole, requirePage, rowRoleResolver } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/workspaces/page-lock-check";
import { requirePlaintext } from "@/modules/auth/e2ee-server";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { readRestricted, unwritableFieldIds } from "@/modules/record-access/field-access";
import type { Field, Identity, View } from "@/modules/shared/types";

export const BATCH = 25;
export const LINK_STATUS = {
  ok: "OK",
  redirect: "Weiterleitung",
  notFound: "Nicht gefunden",
  unreachable: "Nicht erreichbar",
  error: "Fehler",
} as const;
export type LinkStatus = (typeof LINK_STATUS)[keyof typeof LINK_STATUS];
const STATUS_OPTIONS: string[] = Object.values(LINK_STATUS);
// The result properties, as a new bookmarks database has them
// (modules/capture/web-clip.ts BOOKMARK_FIELDS) and as a check adds them to
// an older one.
export const CHECK_FIELDS: Field[] = [
  { id: "bm_status", name: "Linkstatus", type: "select", options: STATUS_OPTIONS },
  { id: "bm_checked", name: "Geprüft", type: "date" },
  { id: "bm_final", name: "Ziel-Link", type: "url" },
];
// "Defekte Links": a view of new bookmarks databases.
export const BROKEN_LINKS_VIEW: View = {
  id: "bm_broken",
  name: "Defekte Links",
  type: "table",
  filters: [{ field: "bm_status", op: "any_of", value: "", values: [LINK_STATUS.notFound, LINK_STATUS.error] }],
  sorts: [{ field: "bm_checked", direction: "desc" }],
};

// Probes in flight in this process, across requests; and per call.
const PROCESS_PROBES = 8;
const CALL_PROBES = 4;
let running = 0;
const waiting: (() => void)[] = [];
async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= PROCESS_PROBES) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  try {
    return await work();
  } finally {
    // The slot passes straight to the next waiting probe.
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

// Same address apart from one trailing slash.
function sameAddress(a: string, b: string) {
  const plain = (raw: string) => {
    try {
      return new URL(raw).href.replace(/\/$/, "");
    } catch {
      return raw.replace(/\/$/, "");
    }
  };
  return plain(a) === plain(b);
}
export type Verdict = { status: LinkStatus; finalUrl?: string };
export function classify(url: string, probe: Probe): Verdict {
  if (probe.failure === "timeout" || probe.failure === "network") return { status: LINK_STATUS.unreachable };
  if (probe.failure || probe.status === null) return { status: LINK_STATUS.error };
  const code = probe.status;
  if (code >= 200 && code < 300)
    return probe.redirects > 0 && !sameAddress(url, probe.finalUrl)
      ? { status: LINK_STATUS.redirect, finalUrl: probe.finalUrl }
      : { status: LINK_STATUS.ok };
  if (code === 404 || code === 410) return { status: LINK_STATUS.notFound };
  if (code === 429 || code >= 500) return { status: LINK_STATUS.unreachable };
  return { status: LINK_STATUS.error };
}

export type CheckResult = { rowId: string; status: LinkStatus; finalUrl?: string; code?: number };
export type CheckAnswer = { results: CheckResult[]; skipped: string[]; changed: string[]; rateLimited?: true };
type Prober = (url: string) => Promise<Probe>;

// The link of a stored record; anything else counts as no link.
const linkCells = z.object({ bm_url: z.string().optional() }).loose();
type ResultCells = { bm_status: LinkStatus; bm_checked: string; bm_final?: string };
const sameRead = (a: Field, b: Field) => JSON.stringify(a.access?.read ?? null) === JSON.stringify(b.access?.read ?? null);

// Adds the result properties a database lacks (and missing status options)
// through database.update: the stored list as it is, the new ones at the
// end, the views unchanged, against the version read. A new `bm_final`
// takes the read rule of `bm_url`; only owners set rules, so for others a
// restricted link gets no `bm_final`.
async function ensureFields(user: Identity, pageId: string, owner: boolean) {
  const [stored] = await orm
    .select({ fields: databasesTable.fields, views: databasesTable.views, version: databasesTable.version })
    .from(databasesTable)
    .where(eq(databasesTable.page_id, pageId))
    .limit(1);
  if (!stored) throw new HttpError(404, "Datenbank nicht gefunden.");
  const fields: Field[] = JSON.parse(stored.fields);
  const views: View[] = JSON.parse(stored.views);
  const link = fields.find((f) => f.id === "bm_url");
  let changed = false;
  const next = fields.map((f) => ({ ...f }));
  for (const planned of CHECK_FIELDS) {
    const existing = next.find((f) => f.id === planned.id);
    if (existing) {
      if (existing.type !== planned.type) throw new HttpError(409, "Eine Ergebnis-Eigenschaft hat einen anderen Typ.");
      if (planned.id === "bm_status") {
        const missing = STATUS_OPTIONS.filter((o) => !(existing.options || []).includes(o));
        if (missing.length) {
          existing.options = [...(existing.options || []), ...missing];
          changed = true;
        }
      }
      continue;
    }
    if (planned.id === "bm_final" && link && readRestricted(link)) {
      if (!owner) continue;
      next.push({ ...planned, access: { read: link.access!.read } });
    } else next.push({ ...planned, ...(planned.options && { options: [...planned.options] }) });
    changed = true;
  }
  if (!changed) return next;
  try {
    await registeredCommandRunner()(user, { action: "database.update", pageId, version: stored.version, fields: next, views });
  } catch (e) {
    if (e instanceof HttpError && e.status === 409) throw new HttpError(409, "Die Datenbank wurde geändert. Bitte erneut prüfen.");
    throw e;
  }
  return next;
}

export async function checkBookmarkLinks(user: Identity, pageId: string, rowIds: string[], probe: Prober = (url) => probeUrl(url)): Promise<CheckAnswer> {
  const ids = [...new Set(rowIds)].slice(0, BATCH);
  // ---- Read ----
  const page = await requirePage(user, pageId, true);
  await requireUnlocked(user, page);
  if (page.locked) throw new HttpError(409, "Diese Seite ist gesperrt.");
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  await requirePlaintext(page);
  const role = await pageRole(user, page);
  const [stored] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  if (!stored) throw new HttpError(404, "Datenbank nicht gefunden.");
  const before: Field[] = JSON.parse(stored.fields);
  const link = (await visibleFields(user, page, before)).find((f) => f.id === "bm_url");
  if (!link || link.type !== "url") throw new HttpError(400, "Die Datenbank hat keine Link-Eigenschaft.");
  // The planned types and the rights, before anything is probed or added.
  // Names only of properties the person sees: a hidden one is not named.
  const seen = new Set((await visibleFields(user, page, before)).map((f) => f.id));
  for (const planned of CHECK_FIELDS) {
    const existing = before.find((f) => f.id === planned.id);
    if (existing && existing.type !== planned.type)
      throw new HttpError(409, seen.has(existing.id) ? `Die Eigenschaft „${existing.name}“ hat einen anderen Typ.` : "Eine Ergebnis-Eigenschaft hat einen anderen Typ.");
  }
  const unwritable = await unwritableFieldIds(user, page, before);
  for (const id of ["bm_status", "bm_checked"]) {
    const existing = before.find((f) => f.id === id);
    if (existing && (unwritable.has(id) || !seen.has(id)))
      throw new HttpError(403, seen.has(id) ? `„${existing.name}“ ist nur für bestimmte Personen bearbeitbar.` : "Eine Ergebnis-Eigenschaft ist nur für bestimmte Personen bearbeitbar.");
  }
  const roleOf = await rowRoleResolver(user, page, role);
  const storedRows = ids.length
    ? await orm
        .select({ id: rowsTable.id, version: rowsTable.version, cells: rowsTable.cells, access: rowsTable.access, created_by: rowsTable.created_by })
        .from(rowsTable)
        .where(and(eq(rowsTable.page_id, pageId), inArray(rowsTable.id, ids)))
    : [];
  const byId = new Map(storedRows.map((r) => [r.id, r]));
  const skipped: string[] = [];
  const work: { rowId: string; url: string; version: number }[] = [];
  for (const rowId of ids) {
    const row = byId.get(rowId);
    const rowRole = row && roleOf(row);
    const url = row ? (linkCells.safeParse(JSON.parse(row.cells)).data?.bm_url ?? "").trim() : "";
    if (!row || (rowRole !== "editor" && rowRole !== "owner") || !/^https?:\/\//i.test(url)) skipped.push(rowId);
    else work.push({ rowId, url, version: Number(row.version ?? 1) });
  }
  if (!work.length) return { results: [], skipped, changed: [] };
  // ---- Result properties ----
  await ensureFields(user, pageId, role === "owner");
  // Whether the redirect target may be written, decided on the properties
  // at schema version `schema`; each write holds only under that version
  // (row.update `databaseVersion`), so a read rule set on the link while the
  // probes ran answers 409 instead of writing the target.
  const [schema] = await orm
    .select({ fields: databasesTable.fields, version: databasesTable.version })
    .from(databasesTable)
    .where(eq(databasesTable.page_id, pageId))
    .limit(1);
  if (!schema) throw new HttpError(404, "Datenbank nicht gefunden.");
  const current: Field[] = JSON.parse(schema.fields);
  const now = current.find((f) => f.id === "bm_url");
  const target = current.find((f) => f.id === "bm_final");
  const writesFinal =
    !!now &&
    !!target &&
    !(await unwritableFieldIds(user, page, current)).has("bm_final") &&
    // The target never reaches more people than the link itself.
    (!readRestricted(now) || sameRead(now, target));
  // ---- Probe ----
  const probed: { rowId: string; url: string; version: number; probe: Probe }[] = [];
  // The workers stop at the first refused probe.
  const limit = { reached: false };
  let next = 0;
  const worker = async () => {
    while (!limit.reached && next < work.length) {
      const item = work[next++];
      if (!allow(`link-check:${user.id}`, 300, 10 * 60_000)) {
        limit.reached = true;
        return;
      }
      probed.push({ ...item, probe: await slot(() => probe(item.url)) });
    }
  };
  await Promise.all(Array.from({ length: Math.min(CALL_PROBES, work.length) }, worker));
  // ---- Write ----
  const today = new Date().toISOString().slice(0, 10);
  const results: CheckResult[] = [];
  const changed: string[] = [];
  const command = registeredCommandRunner();
  for (const item of work) {
    const done = probed.find((p) => p.rowId === item.rowId);
    if (!done) continue;
    const verdict = classify(item.url, done.probe);
    const cells: ResultCells = { bm_status: verdict.status, bm_checked: today };
    if (writesFinal) cells.bm_final = verdict.finalUrl ?? "";
    try {
      await command(user, {
        action: "row.update",
        pageId,
        rowId: item.rowId,
        version: item.version,
        cells,
        ...(writesFinal && { databaseVersion: Number(schema.version) }),
      });
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      if (e.status === 409) changed.push(item.rowId);
      else skipped.push(item.rowId);
      continue;
    }
    const result: CheckResult = { rowId: item.rowId, status: verdict.status };
    if (writesFinal && verdict.finalUrl) result.finalUrl = verdict.finalUrl;
    if (done.probe.status !== null) result.code = done.probe.status;
    results.push(result);
  }
  const answer: CheckAnswer = { results, skipped, changed };
  if (limit.reached) answer.rateLimited = true;
  return answer;
}
