// Capturing into a database (an inbox): share to Flowplan, the web clipper
// and quick capture create a record instead of a page. Each person can pick
// a default capture database per workspace; the database's default record
// template applies, so captured records land in the right view.
import { z } from "zod";
import { all, id, one, run } from "./db";
import { HttpError } from "./auth";
import { pageRole, requireMember, requirePage } from "./permissions";
import { journalLocked, lockedPageIds } from "./journal-extras";
import { cleanHtml } from "./document-server";
import { replaceRowDocument, selectedRowTemplate } from "./row-documents";
import { fillNewRecord } from "./record-template-apply";
import { rowCreated } from "./automations";
import { indexRowTasks } from "./doc-tasks";
import { autoDatabaseSnapshot } from "./database-operations";
import { ruledFields, stripCells, unwritableFieldIds } from "./field-access";
import { ct } from "./content-locale";
import type { Field, Identity, Page } from "./types";
import { filterAsync } from "./each-async";
import { withDefaults } from "./field-defaults";
import { parseTitleInput, titleMode } from "./title-input";

const rank: Record<string, number> = { viewer: 1, commenter: 1, editor: 2, owner: 3 };
export const writable = async (user: Identity, page: Page) =>
  !page.deleted_at && page.kind === "database" && !page.locked && rank[await pageRole(user, page) || ""] >= 2 && !(await journalLocked(user, page));

// Databases of the workspace this person may add records to.
export async function captureTargets(user: Identity, workspaceId: string) {
  await requireMember(user, workspaceId);
  const locked = await lockedPageIds(user, workspaceId);
  const spaces = new Map(
    (await all<{ id: string; name: string }>("SELECT id,name FROM spaces WHERE workspace_id=? AND deleted_at IS NULL", workspaceId)).map((s) => [s.id, s.name]),
  );
  const databases = (await filterAsync(await all<Page>(
    "SELECT * FROM pages WHERE workspace_id=? AND kind='database' AND deleted_at IS NULL AND synced=0 ORDER BY lower(title)",
    workspaceId,
  ), async (page) => spaces.has(page.space_id) && !locked.has(page.id) && await writable(user, page)))
    .map((page) => ({ id: page.id, title: page.title, icon: page.icon, space: spaces.get(page.space_id) || "" }));
  const chosen = (await one<{ page_id: string }>("SELECT page_id FROM capture_targets WHERE user_id=? AND workspace_id=?", user.id, workspaceId))?.page_id;
  return { databases, default: databases.some((d) => d.id === chosen) ? chosen! : null };
}

export async function setCaptureTarget(user: Identity, workspaceId: string, pageId: string | null) {
  await requireMember(user, workspaceId);
  if (!pageId) {
    await run("DELETE FROM capture_targets WHERE user_id=? AND workspace_id=?", user.id, workspaceId);
    return { default: null };
  }
  const page = await requirePage(user, pageId, true);
  if (page.workspace_id !== workspaceId || !(await writable(user, page))) throw new HttpError(400, "In diese Datenbank kann nicht erfasst werden.");
  await run(
    "INSERT INTO capture_targets(user_id,workspace_id,page_id) VALUES(?,?,?) ON CONFLICT(user_id,workspace_id) DO UPDATE SET page_id=excluded.page_id",
    user.id,
    workspaceId,
    page.id,
  );
  return { default: page.id };
}

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const textHtml = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");

const captureSchema = z.object({
  pageId: z.uuid(),
  rowId: z.uuid().optional(),
  title: z.string().max(300).optional(),
  text: z.string().max(20_000).optional(),
  url: z.string().max(2000).optional(),
  // Clipped article text (HTML from /api/clip).
  article: z.string().max(250_000).optional(),
  // A record template of the database instead of its default one
  // (the desktop app's quick actions, e.g. a meeting note); null: none.
  templateId: z.uuid().nullable().optional(),
  // "+ Eigenschaft" (#1936): values by property id, each checked with the
  // person's rights (lib/capture-fields.ts); a date with a time may be the
  // wall time in `timeZone`.
  fields: z.record(z.string().max(200), z.unknown()).optional(),
  timeZone: z.string().max(100).optional(),
});

// A captured item as a record: title, text and link; the link goes into the
// first URL property when there is one, otherwise into the text.
export async function captureRecord(user: Identity, raw: unknown) {
  const input = captureSchema.parse(raw);
  const page = await requirePage(user, input.pageId, true);
  if (!(await writable(user, page))) throw new HttpError(400, "In diese Datenbank kann nicht erfasst werden.");
  // Captured offline: a repeat after a lost answer creates nothing new.
  if (input.rowId) {
    const existing = await one<{ page_id: string }>("SELECT page_id FROM rows WHERE id=?", input.rowId);
    if (existing?.page_id === page.id) return { id: page.id, rowId: input.rowId };
    if (existing || await one("SELECT 1 FROM row_trash WHERE id=?", input.rowId)) throw new HttpError(409, "Diese Kennung ist bereits vergeben.");
  }
  const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))!.fields) as Field[];
  const template = await selectedRowTemplate(page.id, input.templateId);
  // Only properties this person may change (lib/field-access.ts): the
  // template's cells, the title and the URL property alike.
  const unwritable = await unwritableFieldIds(user, page, fields);
  const cells: Record<string, unknown> = template ? stripCells(JSON.parse(template.cells), unwritable) : {};
  const link = /^https?:\/\/\S+$/i.test(input.url?.trim() || "") ? input.url!.trim() : input.text?.match(/https?:\/\/\S+/)?.[0] || "";
  const text = (input.text || "").replace(link, "").trim();
  const title =
    input.title?.trim() || text.split("\n")[0].slice(0, 120) || (link ? new URL(link).hostname : "") || ct("Notiz", "Note");
  const titleId = fields[0]?.id || "title";
  // A title of another type than text (#529) – a date, a number, a select …
  // – takes what reads as its value ("23.11.2026"); anything else stays in
  // the text, as a title the person may not set does.
  let titleValue: unknown = title.slice(0, 1000);
  if (fields[0] && titleMode(fields[0]) !== "text") {
    const members =
      fields[0].type === "person"
        ? await all<{ id: string; name: string; email: string }>(
            "SELECT u.id,u.name,u.email FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=?",
            page.workspace_id,
          )
        : [];
    const typed = titleMode(fields[0]) === "typed" ? parseTitleInput(fields[0], title, { t: ct, zone: "UTC", members }) : null;
    titleValue = typed?.ok ? typed.value : undefined;
  }
  if (!unwritable.has(titleId) && titleValue !== undefined) cells[titleId] = titleValue;
  const urlField = fields.find((f) => f.type === "url" && !unwritable.has(f.id));
  if (link && urlField) cells[urlField.id] = link;
  // Set on purpose, so over the template's and the link's.
  const set = Object.keys(input.fields || {}).length
    ? await (await import("./capture-fields")).captureFieldCells(user, page, input.fields!, input.timeZone)
    : null;
  if (set) Object.assign(cells, set.cells);
  // A title the person may not set (or that is no value of its type) stays
  // in the text instead.
  const lostTitle = (unwritable.has(titleId) || titleValue === undefined) && input.title?.trim() ? textHtml(input.title.trim()) : "";
  const parts = [
    lostTitle,
    textHtml(text),
    // The link stays in the text when its property was given another one.
    link && (!urlField || (cells[urlField.id] !== link)) ? `<p><a href="${esc(link)}">${esc(link)}</a></p>` : "",
    input.article ? `${text || (link && (!urlField || cells[urlField.id] !== link)) ? "<hr>" : ""}${cleanHtml(input.article)}` : "",
  ].join("");
  const rid = input.rowId || id();
  // Contacts: the display name follows first and last name (lib/contacts.ts).
  const contacts = set ? await import("./contacts") : null;
  const values = contacts ? await contacts.contactCellsFor(page.id, fields, {}, cells, Object.keys(set!.cells)) : cells;
  await autoDatabaseSnapshot(user, page);
  await run(
    "INSERT INTO rows(id,page_id,cells,position,created_by,updated_by) VALUES(?,?,?,?,?,?)",
    rid,
    page.id,
    // Properties without a value get their default (#411).
    JSON.stringify(withDefaults(await ruledFields(user, page, fields), values, { creator: user.id })),
    Date.now(),
    user.id,
    user.id,
  );
  // The template's placeholders get this record's values (lib/record-template-apply.ts).
  const html = [template ? (await fillNewRecord({ page, rowId: rid, template, actor: user })) : "", parts].filter(Boolean).join("");
  if (html) {
    await replaceRowDocument(rid, html, user.id);
    // A captured task (the desktop app's "As a task for today") counts at once.
    if (html.includes('data-type="taskItem"')) await indexRowTasks(user, page, rid);
  }
  await contacts?.afterContactWrite(page.id, rid);
  await rowCreated(user, page, rid);
  return { id: page.id, rowId: rid, ...(set?.skipped.length ? { skipped: set.skipped } : {}) };
}
