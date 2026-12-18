// The records of an open database, as the app loads them (#383, large
// databases): slim, and after the first answer only what changed.
//
// Slim records (`?rows=slim`): the app's answer leaves out what every
// record repeats or what is empty – the database's id, empty texts (content,
// icon, cover, recurrence, repeat), a missing number, the access "inherit",
// the viewer's role when it is their role on the database, an empty preview
// and the time and person of the last change when they are those of the
// creation. modules/database-model/ui/page-rows.ts puts them back. The public API
// (`GET /api/pages/{id}` without `rows`) keeps the full shape.
//
// Delta (`?rows=slim&rowsSince=<cursor>`): every answer carries a cursor –
// the database's change counter (schema 195, row_seq/row_changes, written
// by triggers whatever changes a record) and a print of what decides what
// this person sees (their role, the properties hidden from them, the grants
// of private records that match them). With a cursor the answer carries
// `rowsDelta` instead of `rows`: the records changed or added since (as
// visibleRows() gives them), and the ids of those removed – deleted, moved
// to the trash or another database, or no longer visible. A record that is
// gone or hidden is named only to whoever may have seen it: an owner of the
// database, its creator, or anyone while it was not private at some point
// after the cursor (open_seq). Anything else – an unknown, foreign or too
// old cursor, a changed print, a reset (the creator of a private record
// changed), too many changes – gets all records again.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { demoSignInAllowed } from "@/modules/platform/e2e-build";
import { all, one } from "@/modules/platform/db";
import { pageRole } from "@/modules/workspaces/permissions";
import { canManageRow, restrictedGrants, rowGrants, visibleRows } from "@/modules/record-access/row-access";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { recordPreviews } from "./record-previews";
import { documentPreview } from "@/modules/document-model/document-preview";
import { mapAsync } from "@/modules/shared/each-async";
import type { Identity, Page, Role, Row } from "@/modules/shared/types";
import { storedFieldsSchema } from "@/modules/shared/stored-fields";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { slaInfo } from "@/modules/sla/sla-server";
import { slaField, type SlaStatus } from "@/modules/sla/sla";

// More changes than this since the cursor: all records again (as cheap
// then, and one answer instead of a long list).
export const DELTA_MAX = 5000;

export type RowsDelta = { changed: Partial<Row>[]; removed: string[] };
type Cursor = { seq: number; print: string };

// The texts a slim record leaves out when empty, and the client puts back.
export const SLIM_TEXTS = ["content", "icon", "cover", "recurrence", "repeat"] as const;

// A record as the app gets it (see above).
export function slimRow<R extends Row>(row: R, role: Role | null) {
  const out: Partial<R> = {};
  for (const key in row) {
    const value = row[key];
    if (key === "page_id" || value === undefined) continue;
    if (key === "number" && value === null) continue;
    if (value === "" && SLIM_TEXTS.some((entry) => entry === key)) continue;
    if (key === "access" && value === "inherit") continue;
    if (key === "role" && value === role) continue;
    if (key === "preview" && row.preview !== undefined && !row.preview.hasContent && row.preview.html === EMPTY_PREVIEW_HTML) continue;
    if (key === "updated_at" && value === row.created_at) continue;
    if (key === "updated_by" && value === row.created_by) continue;
    out[key] = value;
  }
  return out;
}
const EMPTY_PREVIEW_HTML = documentPreview("").html;

async function slaInfoFor(user: Identity, page: Page, rows: readonly Row[]) {
  const settings = await databaseSettings(page.id);
  if (!settings.sla?.enabled || !rows.length) return new Map<string, SlaStatus>();
  const fields = storedFieldsSchema.parse(JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))?.fields || "[]"));
  const field = slaField(fields);
  if (field && (await hiddenFieldsFor(user, page, fields)).has(field.id)) return new Map<string, SlaStatus>();
  return await slaInfo(page.id, settings, rows);
}

// Records as pageData() hands them out: only those visible, without hidden
// cells, with their preview and – for whoever manages a record with its
// own access – its grants. `only`: read the previews of these records
// alone (a delta, a window), not of the whole database.
export async function presentRows<R extends Row>(user: Identity, page: Page, records: R[], options: { only?: boolean } = {}) {
  const { previews } = await recordPreviews(page.id, records, options);
  const visible = await visibleRows(user, page, records);
  // The SLA's status (#1264) of records with a clock – where the database
  // tracks it and the SLA property is not hidden from this person.
  const sla = await slaInfoFor(user, page, visible);
  return await mapAsync(visible, async (r) =>
    // (`r` is a copy of its own already.)
    Object.assign(r, {
      preview: previews.get(r.id) ?? documentPreview(""),
      ...(sla.has(r.id) && { sla: sla.get(r.id) }),
      ...(r.access !== "inherit" && (await canManageRow(user, page, r)) && { grants: await rowGrants(r.id) }),
    }),
  );
}

async function counter(pageId: string) {
  const row = await one<{ seq: number; reset: number }>("SELECT seq,reset FROM row_seq WHERE page_id=?", pageId);
  return { seq: Number(row?.seq || 0), reset: Number(row?.reset || 0) };
}
// What decides which records and cells this person sees here, as a short
// hash: their role, the properties hidden from them and the grants of
// private records that match them (directly or through a group).
async function accessPrint(user: Identity, page: Page, role: Role | null) {
  const hidden = [...(await hiddenFieldsFor(user, page, undefined, role))].sort();
  const grants = [...(await restrictedGrants(user, page.id))].map(([row, list]) => `${row}:${list.map((g) => g.role).sort().join(",")}`).sort();
  return createHash("sha256")
    .update(JSON.stringify([page.id, user.id, role, hidden, grants]))
    .digest("base64url")
    .slice(0, 16);
}
const encode = (c: Cursor) => `${c.seq}.${c.print}`;
export function parseCursor(raw: string | null | undefined): Cursor | null {
  const m = /^(\d{1,15})\.([A-Za-z0-9_-]{16})$/.exec(raw || "");
  return m ? { seq: Number(m[1]), print: m[2] } : null;
}

// The cursor of an answer, read before its records: a change after it is
// sent again with the next delta (sending a record twice is harmless,
// missing one is not).
export async function rowsCursor(user: Identity, page: Page, role?: Role | null): Promise<string> {
  const { seq } = await counter(page.id);
  return encode({ seq, print: await accessPrint(user, page, role === undefined ? await pageRole(user, page) : role) });
}

// The records changed since `since` and the ids of those removed, with the
// cursor of the answer; null when all records have to be loaded again.
export async function rowsDelta(user: Identity, page: Page, since: string, role?: Role | null): Promise<{ cursor: string; delta: RowsDelta } | null> {
  const from = parseCursor(since);
  if (!from) return null;
  if (role === undefined) role = await pageRole(user, page);
  if (!role) return null;
  const { seq, reset } = await counter(page.id);
  const print = await accessPrint(user, page, role);
  if (print !== from.print || from.seq > seq || from.seq < reset) return null;
  const cursor = encode({ seq, print });
  if (from.seq === seq) return { cursor, delta: { changed: [], removed: [] } };
  const changes = await all<Omit<Row, "cells"> & { cells: string | null; change_id: string; change_open: number; change_creator: string | null }>(
    `SELECT c.row_id AS change_id,c.open_seq AS change_open,c.creator AS change_creator,r.* FROM row_changes c
     LEFT JOIN rows r ON r.id=c.row_id AND r.page_id=c.page_id WHERE c.page_id=? AND c.seq>? ORDER BY c.seq LIMIT ?`,
    page.id,
    from.seq,
    DELTA_MAX + 1,
  );
  if (changes.length > DELTA_MAX) return null;
  // Whether this person may learn that a record is gone or hidden now.
  const mayKnow = (c: { change_open: number; change_creator: string | null }) =>
    role === "owner" || Number(c.change_open) > from.seq || (!!c.change_creator && c.change_creator === user.id);
  const present: Row[] = [];
  const removed: string[] = [];
  for (const { change_id, change_open, change_creator, ...r } of changes) {
    if (r.id) present.push({ ...r, cells: JSON.parse(r.cells || "{}") });
    else if (mayKnow({ change_open, change_creator })) removed.push(change_id);
  }
  const shown = await presentRows(user, page, present, { only: true });
  const visible = new Set(shown.map((r) => r.id));
  for (const c of changes)
    if (c.id && !visible.has(c.id) && mayKnow(c)) removed.push(c.id);
  return { cursor, delta: { changed: shown.map((r) => slimRow(r, role)), removed } };
}

// Above this many records (visible to the person) the app loads a
// database's records in windows of the view (modules/api/row-window.ts) instead of
// all at once; FLOWPLAN_ROWS_PAGE_THRESHOLD changes it. The browser specs
// lower it for one test through the file THRESHOLD_HOOK in the data folder
// – read only where the demo sign-in is allowed (`next dev`, the specs'
// build with FLOWPLAN_E2E_DEMO=1), never by a production server.
export const ROWS_PAGE_THRESHOLD = 10_000;
export const THRESHOLD_HOOK = "test-rows-page-threshold";
export function rowsPageThreshold() {
  const valid = (n: number) => Number.isInteger(n) && n > 0;
  const raw = Number(process.env.FLOWPLAN_ROWS_PAGE_THRESHOLD);
  if (valid(raw)) return raw;
  if (demoSignInAllowed()) {
    try {
      const hook = Number(readFileSync(join(/* turbopackIgnore: true */ process.env.FLOWPLAN_DATA_DIR || "./data", THRESHOLD_HOOK), "utf8").trim());
      if (valid(hook)) return hook;
    } catch {
      // No hook: the default.
    }
  }
  return ROWS_PAGE_THRESHOLD;
}
// The records of the database that this person sees, counted (`hidden`:
// hiddenRowIds() of the person).
export async function visibleRowCount(pageId: string, hidden: Set<string>) {
  const n = Number((await one<{ n: number }>("SELECT count(*) AS n FROM rows WHERE page_id=?", pageId))?.n || 0);
  return Math.max(0, n - hidden.size);
}

// The records part of the app's answer (pageData with `rows`): all of them
// slim, a delta, or – a large database in "window" mode whose views do not
// need all its records (`ownRows`: a relation back into it) – none, with
// `rowsPaged`. Always with the cursor of the answer.
export async function appRows(
  user: Identity,
  page: Page,
  role: Role | null,
  options: { rows: "slim" | "window"; rowsSince?: string; ownRows: boolean; hidden: Set<string> },
  load: () => Promise<Row[]>,
): Promise<{ rows?: Partial<Row>[]; rowsCursor: string; rowsDelta?: RowsDelta; rowsPaged?: { total: number } }> {
  if (options.rows === "window" && !options.ownRows) {
    const total = await visibleRowCount(page.id, options.hidden);
    if (total > rowsPageThreshold()) return { rows: [], rowsCursor: await rowsCursor(user, page, role), rowsPaged: { total } };
  }
  if (options.rowsSince) {
    const found = await rowsDelta(user, page, options.rowsSince, role);
    if (found) return { rowsCursor: found.cursor, rowsDelta: found.delta };
  }
  const cursor = await rowsCursor(user, page, role);
  return { rows: (await presentRows(user, page, await load())).map((r) => slimRow(r, role)), rowsCursor: cursor };
}
