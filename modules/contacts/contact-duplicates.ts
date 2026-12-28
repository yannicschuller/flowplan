// Duplicates in a contacts database (#1444): records that are probably the
// same person – the same e-mail address, the same phone number or a similar
// name – and merging them into one.
//
// Finding (contactDuplicates): over the records and properties the person
// may read, at most SCAN_MAX records. Groups are built transitively (A and
// B share an e-mail, B and C a phone: one group of three) and say why.
//
// Merging (mergeContacts): one record stays (`keep`), the others go to the
// trash (restorable for ROW_TRASH_DAYS, modules/databases/row-trash.ts). Per property the
// value of a chosen record is taken; without a choice the kept record's
// value stays, an empty one is filled from the others. Lists – relations,
// multi-selects, files – are joined. The merged records' comments, their
// activity, their history (calls, meetings, notes, attached mails,
// modules/databases/record-entries.ts), serial mails and time entries move to the kept record, their notes
// are appended to its text, their symbol fills an empty one, and every
// relation that pointed at them – in this database and in others – points
// at the kept record. A record from the LDAP directory can only be the one
// that stays (the sync keeps its properties).
import { all, audit, nowText, one, run, sql, transaction } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { replaceRowDocument } from "@/modules/document-model/row-document";
import { requireRow } from "@/modules/record-access/require-row";
import { requireUnlocked } from "@/modules/workspaces/page-lock-check";
import { assertFieldsWritable } from "@/modules/record-access/field-access";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { autoDatabaseSnapshot } from "@/modules/databases/database-operations";
import { maintainRowOrders } from "@/modules/databases/row-order-server";
import { rowChanged } from "@/modules/workflows/automations";
import { trashRow } from "@/modules/databases/row-trash";
import { cellText } from "@/modules/shared/cell-text";
import { toPlain } from "@/modules/shared/inline-markdown";
import { afterContactWrite, deriveContactCells, newContactTitles, requireContactsDatabase } from "./contacts";
import { CONTACT_FIELDS } from "@/modules/shared/database-setup";
import { assertContactWritable } from "@/modules/record-access/contact-writable";
import { readableContactRows } from "./contacts-io";
import { mergeRecordEntries } from "@/modules/databases/record-entries";
import { refreshRecordContacts } from "@/modules/databases/record-contact-server";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

// Records looked at, groups answered, records merged at once.
export const SCAN_MAX = 5000;
const GROUPS_MAX = 200;
export const MERGE_MAX = 20;
// What Flowplan works out itself: never merged.
const COMPUTED = new Set(["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "progress", "time", "sla", "last_contact", "next_step"]);
// Lists whose values are joined.
const LISTS = new Set(["relation", "multiselect", "files"]);

type Cells = Row["cells"];
export type DuplicateReason = "email" | "phone" | "name";

/* ---------- Pure: keys and groups ---------- */

const plain = (value: Cells[string]) => toPlain(cellText(value)).trim();
export const emailKey = (value: string) => {
  const v = plain(value).toLowerCase();
  return /^[^\s@]+@[^\s@]+$/.test(v) ? v : "";
};
// The last nine digits: "+49 170 1234567", "0049 170 1234567" and
// "0170/1234567" are one number. Shorter than six digits is no number.
export const phoneKey = (value: string) => {
  const digits = plain(value).replace(/\D/g, "");
  return digits.length >= 6 ? digits.slice(-9) : "";
};
// Letters only, no accents, without initials.
const nameWords = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1 || /\p{N}/u.test(w));
// The words sorted: "Schmidt, Anna" = "anna schmidt".
export const nameKey = (name: string) => nameWords(name).sort().join(" ");
// At most one letter added, removed or changed ("Meier" / "Maier").
export function nearlySame(a: string, b: string) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1);
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

export type DuplicateCandidate = { id: string; name: string; emails: string[]; phones: string[] };
export type DuplicateGroup = { rows: string[]; reasons: DuplicateReason[] };

// Groups of records that share an e-mail address or phone number, or have a
// similar name (equal, or one letter apart from eight letters on – short
// names differ by one letter too often).
export function duplicateGroups(records: readonly DuplicateCandidate[]): DuplicateGroup[] {
  const parent = records.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const links: [number, number, DuplicateReason][] = [];
  const byKey = (reason: DuplicateReason, keys: (r: DuplicateCandidate, i: number) => string[]) => {
    const first = new Map<string, number>();
    records.forEach((r, i) => {
      for (const key of new Set(keys(r, i).filter(Boolean))) {
        const at = first.get(key);
        if (at === undefined) first.set(key, i);
        else links.push([at, i, reason]);
      }
    });
  };
  byKey("email", (r) => r.emails.map(emailKey));
  byKey("phone", (r) => r.phones.map(phoneKey));
  // Names of at least two words: equal in any order, or one letter apart
  // in the order written (compared within the same first letters).
  const unnamed = newContactTitles();
  const named = records.map((r) => (unnamed.includes(r.name.trim()) ? [] : nameWords(r.name)));
  byKey("name", (_, i) => {
    const words = named[i];
    return words.length > 1 ? [[...words].sort().join(" ")] : [];
  });
  const written = named.map((words) => (words.length > 1 ? words.join(" ") : ""));
  const blocks = new Map<string, number[]>();
  written.forEach((key, i) => {
    if (!key) return;
    const block = key.slice(0, 2);
    const list = blocks.get(block) ?? [];
    if (list.length < 500) list.push(i);
    blocks.set(block, list);
  });
  for (const list of blocks.values())
    for (let a = 0; a < list.length; a++)
      for (let b = a + 1; b < list.length; b++) {
        const [x, y] = [written[list[a]], written[list[b]]];
        if (x !== y && Math.min(x.length, y.length) >= 8 && nearlySame(x, y)) links.push([list[a], list[b], "name"]);
      }
  for (const [a, b] of links) parent[find(a)] = find(b);
  const groups = new Map<number, { rows: number[]; reasons: Set<DuplicateReason> }>();
  for (const [a, , reason] of links) {
    const root = find(a);
    const g = groups.get(root) ?? { rows: [], reasons: new Set() };
    g.reasons.add(reason);
    groups.set(root, g);
  }
  records.forEach((_, i) => groups.get(find(i))?.rows.push(i));
  const order: DuplicateReason[] = ["email", "phone", "name"];
  return [...groups.values()]
    .filter((g) => g.rows.length > 1)
    .sort((a, b) => a.rows[0] - b.rows[0])
    .map((g) => ({ rows: g.rows.map((i) => records[i].id), reasons: order.filter((r) => g.reasons.has(r)) }));
}

// The cells of the kept record after a merge (fields: those the person may
// read; the others keep the kept record's value).
export function mergedCells(fields: readonly Field[], keep: Row, others: readonly Row[], choose: Record<string, string>): Cells {
  const next: Cells = { ...keep.cells };
  const all = [keep, ...others];
  const empty = (v: Cells[string]) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);
  for (const field of fields) {
    if (COMPUTED.has(field.type)) continue;
    if (LISTS.has(field.type)) {
      // Joined, in the order of the records; a relation never to a merged one.
      const merged = new Set(others.map((r) => r.id));
      const values: unknown[] = [];
      for (const r of all) {
        const v = r.cells[field.id];
        for (const item of Array.isArray(v) ? v : empty(v) ? [] : [v])
          if (!values.some((x) => JSON.stringify(x) === JSON.stringify(item)) && !(field.type === "relation" && merged.has(String(item)))) values.push(item);
      }
      if (values.length || !empty(next[field.id])) next[field.id] = values;
      continue;
    }
    const chosen = choose[field.id] ? all.find((r) => r.id === choose[field.id]) : undefined;
    if (chosen) {
      if (empty(chosen.cells[field.id])) delete next[field.id];
      else next[field.id] = chosen.cells[field.id];
    } else if (empty(next[field.id])) {
      const filled = others.find((r) => !empty(r.cells[field.id]));
      if (filled) next[field.id] = filled.cells[field.id];
    }
  }
  return next;
}

/* ---------- Finding ---------- */

const fieldsOf = async (pageId: string): Promise<Field[]> => JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))!.fields);
// A value as a person reads it in the merge dialog.
function shown(field: Field, value: Cells[string]): string {
  if (value === undefined || value === null || value === "" || value === false) return "";
  if (value === true) return "✓";
  if (Array.isArray(value)) return field.type === "relation" || field.type === "files" || field.type === "person" ? String(value.length) : value.map((v) => plain(v)).join(", ");
  return plain(value).slice(0, 300);
}

export type DuplicateRecord = { id: string; title: string; values: Record<string, string>; updatedAt: string; comments: number; ldap: boolean; icon: string };
export type DuplicatesAnswer = {
  fields: { id: string; name: string; type: string; list: boolean }[];
  groups: (DuplicateGroup & { records: DuplicateRecord[] })[];
  scanned: number;
  truncated: boolean;
};

export async function contactDuplicates(user: Identity, pageId: string): Promise<DuplicatesAnswer> {
  const page = await requirePage(user, pageId);
  await requireUnlocked(user, page);
  await requireContactsDatabase(page.id);
  const fields = (await visibleFields(user, page, await fieldsOf(page.id))).filter((f) => !COMPUTED.has(f.type));
  const rows = await readableContactRows(user, page);
  const scanned = rows.slice(0, SCAN_MAX);
  const ids = new Set(fields.map((f) => f.id));
  const pick = (r: Row, type: string, keys: string[]) => fields.filter((f) => f.type === type || keys.includes(f.id)).map((f) => r.cells[f.id]).flatMap((v) => (Array.isArray(v) ? v : [v])).map(plain);
  const titleField = fields[0]?.id || CONTACT_FIELDS.title;
  const candidates = scanned.map((r) => ({
    id: r.id,
    name: ids.has(CONTACT_FIELDS.firstName) || ids.has(CONTACT_FIELDS.lastName)
      ? [plain(r.cells[CONTACT_FIELDS.firstName]), plain(r.cells[CONTACT_FIELDS.lastName])].filter(Boolean).join(" ") || plain(r.cells[titleField])
      : plain(r.cells[titleField]),
    emails: pick(r, "email", [CONTACT_FIELDS.email]),
    phones: pick(r, "phone", [CONTACT_FIELDS.phone, CONTACT_FIELDS.mobile]),
  }));
  const groups = duplicateGroups(candidates).slice(0, GROUPS_MAX);
  const wanted = groups.flatMap((g) => g.rows);
  const byId = new Map(scanned.map((r) => [r.id, r]));
  const comments = new Map<string, number>();
  const linked = new Set<string>();
  if (wanted.length) {
    for (const c of await all<{ row_id: string; n: number }>("SELECT row_id,COUNT(*) AS n FROM comments WHERE page_id=? AND row_id IS NOT NULL GROUP BY row_id", page.id))
      comments.set(c.row_id, Number(c.n));
    for (const l of await all<{ row_id: string }>("SELECT row_id FROM contact_ldap_links WHERE page_id=?", page.id)) linked.add(l.row_id);
  }
  return {
    fields: fields.map((f) => ({ id: f.id, name: f.name, type: f.type, list: LISTS.has(f.type) })),
    groups: groups.map((g) => ({
      ...g,
      records: g.rows.map((rid) => {
        const r = byId.get(rid)!;
        return {
          id: r.id,
          title: plain(r.cells[fields[0]?.id || CONTACT_FIELDS.title]),
          values: Object.fromEntries(fields.map((f) => [f.id, shown(f, r.cells[f.id])]).filter(([, v]) => v)),
          updatedAt: String(r.updated_at ?? ""),
          comments: comments.get(r.id) ?? 0,
          ldap: linked.has(r.id),
          icon: r.icon && /^\/api\/files\/[\w-]+$/.test(r.icon) ? r.icon : "",
        };
      }),
    })),
    scanned: scanned.length,
    truncated: rows.length > SCAN_MAX,
  };
}

/* ---------- Merging ---------- */

// Relations of every database of the workspace that point at a merged
// record point at the kept one (like a two-way relation follows its
// record, whoever may edit the other database).
async function repointRelations(page: Page, from: string, to: string) {
  const sources = await all<{ page_id: string; fields: string }>(
    "SELECT d.page_id,d.fields FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=? AND p.deleted_at IS NULL AND d.fields LIKE ?",
    page.workspace_id,
    `%${page.id}%`,
  );
  for (const source of sources) {
    const fields: Field[] = JSON.parse(source.fields);
    const relations = fields.filter((f) => f.type === "relation" && f.relationPage === page.id);
    if (!relations.length) continue;
    for (const row of await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=? AND cells LIKE ?", source.page_id, `%${from}%`)) {
      if (row.id === from) continue;
      const cells: Cells = JSON.parse(row.cells);
      let changed = false;
      for (const f of relations) {
        const v = cells[f.id];
        if (!Array.isArray(v) || !v.includes(from)) continue;
        // A record never links itself.
        const next = [...new Set(v.map((x) => (x === from ? to : x)))].filter((x) => !(row.id === to && x === to));
        cells[f.id] = next;
        changed = true;
      }
      if (changed) await run("UPDATE rows SET cells=?,updated_at=?,version=version+1 WHERE id=?", JSON.stringify(cells), nowText(), row.id);
    }
  }
}

export type MergeInput = { keep: string; merge: string[]; choose?: Record<string, string> };
export async function mergeContacts(user: Identity, pageId: string, input: MergeInput) {
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  const others = [...new Set(input.merge)].filter((r) => r !== input.keep);
  if (!others.length) throw new HttpError(400, "Wähle mindestens zwei Kontakte zum Zusammenführen.");
  if (others.length >= MERGE_MAX) throw new HttpError(400, "Höchstens 20 Kontakte auf einmal zusammenführen.");
  const page = await requirePage(user, pageId, true);
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  await requireUnlocked(user, page);
  await requireContactsDatabase(page.id);
  return await transaction(async () => {
    // All of them locked first, in one order: a history entry written meanwhile
    // (modules/databases/record-entries.ts) comes before the move or fails.
    for (const rid of [input.keep, ...others].sort()) await one(`SELECT id FROM rows WHERE id=? AND page_id=?${sql.forUpdate()}`, rid, page.id);
    const load = async (rid: string): Promise<Row> => {
      const { row } = await requireRow(user, page.id, rid, true);
      return { ...row, cells: JSON.parse(String(row.cells)) };
    };
    const keep = await load(input.keep);
    const merged: Row[] = [];
    for (const rid of others) merged.push(await load(rid));
    if (await one(`SELECT 1 FROM contact_ldap_links WHERE row_id IN (${others.map(() => "?").join(",")})`, ...others))
      throw new HttpError(409, "Ein Kontakt aus dem LDAP-Verzeichnis kann nur der bleibende sein.");
    const choose = input.choose ?? {};
    for (const rid of Object.values(choose))
      if (rid !== keep.id && !others.includes(rid)) throw new HttpError(400, "Ungültige Auswahl.");
    await autoDatabaseSnapshot(user, page);
    const fields = await fieldsOf(page.id);
    const readable = await visibleFields(user, page, fields);
    const before = keep.cells;
    let next = mergedCells(readable, keep, merged, choose);
    const changed = fields.filter((f) => JSON.stringify(before[f.id] ?? null) !== JSON.stringify(next[f.id] ?? null)).map((f) => f.id);
    await assertFieldsWritable(user, page, fields, changed);
    await assertContactWritable(page.id, keep.id, before, next);
    next = deriveContactCells(fields, before, next, changed);
    if (JSON.stringify(next).length > 200000) throw new HttpError(413, "Datensatz zu groß.");
    await run("UPDATE rows SET cells=?,updated_at=?,updated_by=?,version=version+1 WHERE id=?", JSON.stringify(next), nowText(), user.id, keep.id);
    // An empty symbol (the photo) from the first merged record that has one.
    const icon = keep.icon ? null : merged.find((r) => r.icon)?.icon;
    if (icon) await run("UPDATE rows SET icon=? WHERE id=?", icon, keep.id);
    // The notes: the merged records' texts below the kept one's.
    const docs = new Map(
      (await all<{ row_id: string; html: string }>(`SELECT row_id,html FROM row_documents WHERE row_id IN (${[keep, ...merged].map(() => "?").join(",")})`, keep.id, ...others)).map((d) => [d.row_id, d.html]),
    );
    const text = (r: Row) => (docs.get(r.id) ?? (r.content || "")).trim();
    const added = merged.map(text).filter((h) => h && h !== "<p></p>" && h !== text(keep));
    if (added.length) await replaceRowDocument(keep.id, [text(keep), ...added].filter(Boolean).join("<hr>"), user.id);
    for (const r of merged) {
      // Comments, history and time follow; relations point at the kept record.
      await run("UPDATE comments SET row_id=? WHERE page_id=? AND row_id=?", keep.id, page.id, r.id);
      await run("UPDATE shared_comments SET row_id=? WHERE page_id=? AND row_id=?", keep.id, page.id, r.id);
      await run("UPDATE row_activity SET row_id=? WHERE row_id=?", keep.id, r.id);
      await run("UPDATE time_entries SET row_id=? WHERE page_id=? AND row_id=?", keep.id, page.id, r.id);
      // Their calls, meetings, notes and attached mails (#1440), and the
      // serial mails they got – with those their unsubscribe links go on
      // working and an address that unsubscribed stays skipped (#1441).
      await mergeRecordEntries(r.id, keep.id);
      await run("UPDATE serial_mail_sends SET row_id=? WHERE row_id=?", keep.id, r.id);
      await run(
        "INSERT INTO row_favorites(user_id,row_id,page_id) SELECT user_id,?,page_id FROM row_favorites WHERE row_id=? ON CONFLICT(user_id,row_id) DO NOTHING",
        keep.id,
        r.id,
      );
      await repointRelations(page, r.id, keep.id);
    }
    await rowChanged(user, page, keep.id, before, next, fields);
    await afterContactWrite(page.id, keep.id);
    for (const r of merged) await trashRow(user, page, r.id);
    // "Letzter Kontakt" and "Nächster Schritt" with what came along.
    await refreshRecordContacts(page.id, [keep.id]);
    await maintainRowOrders(page.id);
    await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), page.id);
    await audit(user.id, "contacts.merge", page.id, JSON.stringify({ keep: keep.id, merged: others.length }));
    return { kept: keep.id, merged: others.length };
  }, user);
}
