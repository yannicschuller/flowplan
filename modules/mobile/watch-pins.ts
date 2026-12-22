// "Pin to watch" (#1471, docs/specs/watch.md §3): the database properties a
// person lets the Apple Watch change – one record's property, a property of
// the first records of a view, or a habit database (its checkboxes per day).
// The watch's quick.set (modules/mobile/watch-actions.ts) changes only what is pinned
// here, and only what the person may change on the web: every pin is
// checked when it is made and again whenever it is shown or used.
import { z } from "zod";
import { all, id, lockFor, one, run, transaction } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { cellText } from "@/modules/shared/cell-text";
import { unwritableFieldIds } from "@/modules/record-access/field-access";
import { assertRowAccess } from "@/modules/record-access/row-access";
import { isOneOf } from "@/modules/shared/is-one-of";
import type { JsonValue } from "@/modules/shared/json-value";
import { clip, habitDay, pageAccess, parse, rank, rowTitle, untitled } from "./mobile-widgets";
import { decodeWidgetRow, isWidgetNumber, loadView, type StoredWidgetRow } from "./widget-data";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

export const MAX_PINS = 20;
// The records of a view pin the watch gets.
export const VIEW_PIN_ROWS = 8;
export const QUICK_KINDS = ["checkbox", "select", "number", "text"] as const;
export type QuickKind = (typeof QUICK_KINDS)[number];
const uuid = z.uuid();
const fieldId = z.string().min(1).max(100);
const label = z.string().trim().max(60).default("");

export const pinInput = z.union([
  z.object({ kind: z.literal("field").optional(), pageId: uuid, rowId: uuid, fieldId, label }).strict(),
  z.object({ kind: z.literal("view").optional(), pageId: uuid, viewId: z.string().min(1).max(100), fieldId, label }).strict(),
  z.object({ kind: z.literal("habits"), pageId: uuid, label }).strict(),
]);

type PinRow = { id: string; kind: "field" | "view" | "habits"; page_id: string; row_id: string | null; view_id: string | null; field_id: string | null; label: string; created_at: number };
const view = (p: PinRow) => ({
  id: p.id,
  kind: p.kind,
  pageId: p.page_id,
  ...(!!p.row_id && { rowId: p.row_id }),
  ...(!!p.view_id && { viewId: p.view_id }),
  ...(!!p.field_id && { fieldId: p.field_id }),
  label: p.label,
  createdAt: Number(p.created_at),
});

export const quickKind = (field: Field): QuickKind | null => isOneOf(QUICK_KINDS, field.type) ? field.type : null;

// The database of a pin as the person sees it now: readable, not behind a
// PIN, not end-to-end encrypted (the server cannot write those).
async function pinnedDatabase(user: Identity, pageId: string) {
  const access = await pageAccess(user, pageId);
  if (!access || access.page.kind !== "database") throw new HttpError(404, ct("Datenbank nicht gefunden.", "Database not found."));
  if (access.encrypted) throw new HttpError(409, ct("Für verschlüsselte Seiten nicht verfügbar.", "Not available for encrypted pages."));
  if (access.locked) throw new HttpError(423, ct("Dieses Journal ist gesperrt.", "This journal is locked."));
  return access;
}

// The property of a pin, when the person may write it.
async function writableField(user: Identity, page: Page, fields: Field[], shown: Field[], wanted: string) {
  const field = shown.find((f) => f.id === wanted);
  if (!field) throw new HttpError(404, ct("Eigenschaft nicht gefunden.", "Property not found."));
  if (!quickKind(field)) throw new HttpError(400, ct("Diese Eigenschaft lässt sich auf der Uhr nicht ändern.", "This property cannot be changed on the watch."));
  if ((await unwritableFieldIds(user, page, fields)).has(field.id)) throw new HttpError(403, ct("Diese Eigenschaft darfst du nicht ändern.", "You may not change this property."));
  return field;
}

export async function addPin(user: Identity, input: JsonValue) {
  if (user.apiScope && user.apiScope !== "read") throw new HttpError(403, ct("Mit einem API-Token nicht erlaubt.", "Not allowed with an API token."));
  const b = pinInput.parse(input);
  const access = await pinnedDatabase(user, b.pageId);
  if (rank[access.role] < 2 || access.page.locked) throw new HttpError(403, ct("Keine Berechtigung für diese Seite.", "No permission for this page."));
  const kind = b.kind ?? ("rowId" in b ? "field" : "view");
  let rowId: string | null = null,
    viewId: string | null = null,
    field: string | null = null;
  if (b.kind === "habits") {
    const { dateField, checks } = await habitDay(user, access.page, "2000-01-01");
    if (!dateField || !checks.length) throw new HttpError(400, ct("Diese Datenbank hat keine Gewohnheiten (Datum und Kontrollkästchen).", "This database has no habits (a date and checkboxes)."));
  } else {
    const loaded = await loadView(user, access.page, "viewId" in b ? b.viewId : undefined);
    field = (await writableField(user, access.page, loaded.fields, loaded.shown, b.fieldId)).id;
    if ("rowId" in b) {
      const row = await one<Row>("SELECT * FROM rows WHERE id=? AND page_id=?", b.rowId, access.page.id);
      if (!row) throw new HttpError(404, ct("Datensatz nicht gefunden.", "Record not found."));
      await assertRowAccess(user, access.page, row, true);
      rowId = row.id;
    } else viewId = loaded.view.id;
  }
  return await transaction(async () => {
    await lockFor(`watch-pins:${user.id}`);
    if (Number((await one<{ n: number }>("SELECT COUNT(*) n FROM watch_pins WHERE user_id=?", user.id))?.n || 0) >= MAX_PINS)
      throw new HttpError(409, ct(`Höchstens ${MAX_PINS} Schnellaktionen.`, `At most ${MAX_PINS} quick actions.`));
    const same = await one<PinRow>(
      "SELECT * FROM watch_pins WHERE user_id=? AND kind=? AND page_id=? AND COALESCE(row_id,'')=? AND COALESCE(view_id,'')=? AND COALESCE(field_id,'')=?",
      user.id,
      kind,
      access.page.id,
      rowId ?? "",
      viewId ?? "",
      field ?? "",
    );
    if (same) return { pin: view(same) };
    const pin: PinRow = { id: id(), kind, page_id: access.page.id, row_id: rowId, view_id: viewId, field_id: field, label: b.label, created_at: Date.now() };
    await run(
      "INSERT INTO watch_pins(id,user_id,kind,page_id,row_id,view_id,field_id,label,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
      pin.id,
      user.id,
      pin.kind,
      pin.page_id,
      pin.row_id,
      pin.view_id,
      pin.field_id,
      pin.label,
      pin.created_at,
    );
    return { pin: view(pin) };
  }, user);
}

// With the names the settings show: the database and the property, as far
// as the person may still read them (an encrypted space's names stay out).
export async function listPins(user: Identity) {
  const pins = [];
  for (const pin of await all<PinRow>("SELECT * FROM watch_pins WHERE user_id=? ORDER BY created_at", user.id)) {
    const access = await pageAccess(user, pin.page_id);
    const readable = !!access && !access.encrypted && !access.locked;
    const fields = readable && pin.field_id ? parse<Field[]>((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pin.page_id))?.fields, []) : [];
    pins.push({
      ...view(pin),
      database: readable ? clip(access!.page.title || untitled(), 60) : "",
      field: clip(fields.find((f) => f.id === pin.field_id)?.name || "", 40),
    });
  }
  return { pins };
}

export async function removePin(user: Identity, pinId: JsonValue | undefined) {
  if (user.apiScope && user.apiScope !== "read") throw new HttpError(403, ct("Mit einem API-Token nicht erlaubt.", "Not allowed with an API token."));
  const removed = Number((await run("DELETE FROM watch_pins WHERE id=? AND user_id=?", z.string().min(1).max(100).parse(pinId), user.id)).changes) > 0;
  return { ok: true, removed };
}

const pinOf = async (user: Identity, pinId: string) => await one<PinRow>("SELECT * FROM watch_pins WHERE id=? AND user_id=?", pinId, user.id);

// The quick actions of the snapshot: every pinned field with its current
// value, for the records the person may still read. A pin that no longer
// resolves (page gone, property gone or no longer writable) is left out.
export type QuickEntry = {
  pinId: string;
  pageId: string;
  rowId: string;
  fieldId: string;
  label: string;
  record: string;
  database: string;
  kind: QuickKind;
  value: string | number | boolean | null;
  options?: string[];
  canEdit: boolean;
};
export async function quickEntries(user: Identity, max = 40): Promise<QuickEntry[]> {
  const out: QuickEntry[] = [];
  for (const pin of await all<PinRow>("SELECT * FROM watch_pins WHERE user_id=? AND kind<>'habits' ORDER BY created_at", user.id)) {
    if (out.length >= max) break;
    try {
      const access = await pinnedDatabase(user, pin.page_id);
      const loaded = await loadView(user, access.page, pin.view_id || undefined);
      const field = loaded.shown.find((f) => f.id === pin.field_id);
      if (!field || !quickKind(field)) continue;
      const blocked = (await unwritableFieldIds(user, access.page, loaded.fields)).has(field.id);
      const rows = pin.row_id ? loaded.rows.filter((r) => r.id === pin.row_id) : loaded.rows.slice(0, VIEW_PIN_ROWS);
      // A record pin outside the default view's filters is still the record.
      if (pin.row_id && !rows.length) {
        const row = await one<StoredWidgetRow>("SELECT * FROM rows WHERE id=? AND page_id=?", pin.row_id, access.page.id);
        if (!row) continue;
        const parsed = decodeWidgetRow(row);
        try {
          await assertRowAccess(user, access.page, parsed, false);
        } catch {
          continue;
        }
        rows.push(parsed);
      }
      for (const row of rows) {
        if (out.length >= max) break;
        let writable = !blocked && rank[access.role] >= 2 && !access.page.locked;
        if (writable)
          try {
            await assertRowAccess(user, access.page, row, true);
          } catch {
            writable = false;
          }
        const raw = row.cells[field.id];
        out.push({
          pinId: pin.id,
          pageId: access.page.id,
          rowId: row.id,
          fieldId: field.id,
          label: clip(pin.label || field.name, 40),
          record: clip(rowTitle(loaded, row) || untitled(), 60),
          database: clip(access.page.title || untitled(), 40),
          kind: quickKind(field)!,
          value: field.type === "checkbox" ? raw === true : field.type === "number" ? (isWidgetNumber(raw) ? raw : null) : raw == null || raw === "" ? null : clip(cellText(raw), 200),
          ...(field.type === "select" && { options: (field.options || []).slice(0, 20) }),
          canEdit: writable,
        });
      }
    } catch {
      continue;
    }
  }
  return out;
}

// The pinned habit databases with today's checks.
export async function habitEntries(user: Identity, today: string) {
  const out: { pinId: string; pageId: string; name: string; done: number; total: number; canWrite: boolean; items: { fieldId: string; name: string; done: boolean }[] }[] = [];
  for (const pin of await all<PinRow>("SELECT * FROM watch_pins WHERE user_id=? AND kind='habits' ORDER BY created_at LIMIT 5", user.id)) {
    try {
      const access = await pinnedDatabase(user, pin.page_id);
      const { checks, row, dateField } = await habitDay(user, access.page, today);
      if (!dateField || !checks.length) continue;
      out.push({
        pinId: pin.id,
        pageId: access.page.id,
        name: clip(pin.label || access.page.title || untitled(), 40),
        done: checks.filter((f) => row?.cells[f.id] === true).length,
        total: checks.length,
        canWrite: rank[row?.role || access.role] >= 2 && !access.page.locked,
        items: checks.map((f) => ({ fieldId: f.id, name: clip(f.name, 30), done: row?.cells[f.id] === true })),
      });
    } catch {
      continue;
    }
  }
  return out;
}

export async function requireHabitPin(user: Identity, pageId: string) {
  if (!(await one("SELECT 1 FROM watch_pins WHERE user_id=? AND kind='habits' AND page_id=?", user.id, pageId)))
    throw new HttpError(403, ct("Diese Datenbank ist nicht für die Uhr angeheftet.", "This database is not pinned for the watch."));
}

// quick.set: the pinned field of this record, writable for the person.
export async function requireQuickTarget(user: Identity, pinId: string, rowId: string) {
  const pin = await pinOf(user, pinId);
  const notPinned = () => new HttpError(403, ct("Dieses Feld ist nicht für die Uhr angeheftet.", "This field is not pinned for the watch."));
  if (!pin || pin.kind === "habits" || !pin.field_id) throw notPinned();
  const access = await pinnedDatabase(user, pin.page_id);
  if (rank[access.role] < 2 || access.page.locked) throw new HttpError(403, ct("Keine Berechtigung für diese Seite.", "No permission for this page."));
  const loaded = await loadView(user, access.page, pin.view_id || undefined);
  if (pin.row_id ? pin.row_id !== rowId : !loaded.rows.slice(0, VIEW_PIN_ROWS).some((r) => r.id === rowId)) throw notPinned();
  const field = await writableField(user, access.page, loaded.fields, loaded.shown, pin.field_id);
  return { page: access.page, field };
}
