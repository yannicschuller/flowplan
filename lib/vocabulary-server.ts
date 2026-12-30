// The vocabularies of a workspace for one reader (#1799, lib/vocabulary.ts):
// GET /api/vocabulary lists the terms, GET /api/vocabulary/{pageId}/{rowId}
// explains one. Always read for the person asking and only what they may
// read: the database (its space, page rights, guests, a journal's PIN, a
// protected page), each record's own permissions, and the properties not
// hidden from them. Anything else is left out without a hint – neither a
// term's name nor that there is one. Databases in encrypted spaces are no
// vocabularies: the server cannot read them.
import { DomUtils, parseDocument } from "htmlparser2";
import { recordAliases, aliasField } from "./aliases";
import { HttpError } from "./auth";
import { settingsSchema } from "./database-settings-schema";
import { all, one } from "./db";
import { documentPreview } from "./document-preview";
import { isEncryptedPage } from "./e2ee-server";
import { hiddenFieldsFor, unwritableFieldIds } from "./field-access";
import { readableFile } from "./file-access";
import { withLiveFileNames } from "./file-live-names-server";
import { journalLocked } from "./journal-extras";
import { pageRole } from "./permissions";
import { rowRoleResolver } from "./row-access";
import type { Field, Identity, Page } from "./types";
import { VOCABULARY_LIMITS, vocabularyColorField, vocabularyColorOf, type VocabularyAnswer, type VocabularyExplanation, type VocabularyList, type VocabularySettings } from "./vocabulary";
import { markable } from "./vocabulary-match";
import { vocabularySpacesFor } from "./vocabulary-spaces";
import { labelsFor } from "./link-labels-server";

type VocabularyPage = { page: Page; fields: Field[]; settings: VocabularySettings; role: NonNullable<Awaited<ReturnType<typeof pageRole>>> };

// The page as a vocabulary this person may read, or null.
async function readableVocabulary(user: Identity, page: Page, stored: { fields: string; settings: string }): Promise<VocabularyPage | null> {
  if (page.deleted_at || page.archived_at || page.kind !== "database" || page.synced) return null;
  const settings = vocabularyOf(stored.settings);
  if (!settings) return null;
  const role = await pageRole(user, page);
  if (!role || (await journalLocked(user, page)) || (await isEncryptedPage(page))) return null;
  const fields = JSON.parse(stored.fields || "[]") as Field[];
  return fields.length ? { page, fields, settings, role } : null;
}
function vocabularyOf(settings: string) {
  try {
    return settingsSchema.parse(JSON.parse(settings || "{}")).vocabulary;
  } catch {
    return undefined;
  }
}
const candidates = async (workspaceId: string) =>
  await all<Page & { db_fields: string; db_settings: string }>(
    `SELECT p.*,d.fields db_fields,d.settings db_settings FROM databases d JOIN pages p ON p.id=d.page_id
     WHERE p.workspace_id=? AND p.deleted_at IS NULL AND d.settings LIKE '%"vocabulary"%' ORDER BY p.created_at,p.id`,
    workspaceId,
  );
async function vocabularies(user: Identity, workspaceId: string) {
  const out: VocabularyPage[] = [];
  for (const { db_fields, db_settings, ...page } of await candidates(workspaceId)) {
    const found = await readableVocabulary(user, page as Page, { fields: db_fields, settings: db_settings });
    if (found) out.push(found);
  }
  return out;
}
// Whether there is one at all (the bootstrap): without any the app loads
// nothing of this.
export const hasVocabulary = async (user: Identity, workspaceId: string) => (await vocabularies(user, workspaceId)).length > 0;

const cellsOf = (raw: unknown): Record<string, unknown> => {
  try {
    const cells = typeof raw === "string" ? JSON.parse(raw) : raw;
    return cells && typeof cells === "object" ? (cells as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};
const titleOf = (fields: Field[], cells: Record<string, unknown>) => {
  const title = cells[fields[0].id];
  return typeof title === "string" || typeof title === "number" ? String(title).replace(/\s+/g, " ").trim() : "";
};

// Every term this person may read, compactly: no contents, no other
// properties.
export async function workspaceVocabulary(user: Identity, workspaceId: string): Promise<VocabularyAnswer> {
  const lists: VocabularyList[] = [];
  let room: number = VOCABULARY_LIMITS.terms;
  let truncated = false;
  for (const { page, fields, settings, role } of await vocabularies(user, workspaceId)) {
    const spaces = await vocabularySpacesFor(user, workspaceId, settings.spaces);
    const unwritable = await unwritableFieldIds(user, page, fields);
    const add = role !== "viewer" && !page.locked && user.apiScope !== "read" && !unwritable.has(fields[0].id);
    // Marked in no space this person sees (#1879), and nothing to add to.
    if (spaces && !spaces.length && !add) continue;
    const hidden = await hiddenFieldsFor(user, page, fields, role);
    const colorField = vocabularyColorField(fields, settings);
    const color = colorField && !hidden.has(colorField.id) ? colorField : undefined;
    const aliases = aliasField(fields);
    const readAliases = !!aliases && !hidden.has(aliases.id);
    const rows = await all<{ id: string; access: string; created_by: string; cells: string }>(
      "SELECT id,access,created_by,cells FROM rows WHERE page_id=? ORDER BY position,id LIMIT ?",
      page.id,
      room + 1,
    );
    if (rows.length > room) truncated = true;
    const mayRead = await rowRoleResolver(user, page, role);
    const terms: VocabularyList["terms"] = [];
    for (const row of rows.slice(0, room)) {
      if (!mayRead(row)) continue;
      const cells = cellsOf(row.cells);
      const title = titleOf(fields, cells);
      const names = [title, ...(readAliases ? recordAliases(fields, cells) : [])].filter(markable);
      if (!names.length) continue;
      const own = color && vocabularyColorOf(color, cells[color.id]);
      terms.push({ id: row.id, names, ...(markable(title) ? {} : { untitled: true as const }), ...(own ? { color: own } : {}) });
    }
    room -= terms.length;
    // For an explanation written while adding: where every reader sees it.
    const text = add ? fields.slice(1).find((f) => f.type === "text" && !f.access?.read && !hidden.has(f.id) && !unwritable.has(f.id)) : undefined;
    lists.push({
      id: page.id,
      title: page.title,
      style: settings.style,
      ...(settings.color ? { color: settings.color } : {}),
      ...(settings.plural ? { plural: true as const } : {}),
      ...(add ? { add: true as const } : {}),
      field: fields[0].id,
      ...(text ? { text: text.id } : {}),
      ...(spaces ? { spaces } : {}),
      terms,
    });
  }
  return { vocabularies: lists, ...(truncated ? { truncated: true as const } : {}) };
}

const MISSING = "Begriff nicht gefunden.";
// A term's explanation: the record's content, else its first text property
// with something in it. The same answer for a term that does not exist and
// one the person may not read.
export async function vocabularyExplanation(user: Identity, pageId: string, rowId: string): Promise<VocabularyExplanation> {
  const stored = await one<Page & { db_fields: string; db_settings: string }>(
    "SELECT p.*,d.fields db_fields,d.settings db_settings FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.id=?",
    pageId,
  );
  const found = stored && (await readableVocabulary(user, stored, { fields: stored.db_fields, settings: stored.db_settings }));
  const row =
    found &&
    (await one<{ id: string; access: string; created_by: string; cells: string; content: string | null; html: string | null }>(
      "SELECT r.id,r.access,r.created_by,r.cells,r.content,d.html FROM rows r LEFT JOIN row_documents d ON d.row_id=r.id WHERE r.id=? AND r.page_id=?",
      rowId,
      pageId,
    ));
  if (!found || !row || !(await rowRoleResolver(user, found.page, found.role))(row)) throw new HttpError(404, MISSING);
  const { page, fields, role } = found;
  const hidden = await hiddenFieldsFor(user, page, fields, role);
  const cells = cellsOf(row.cells);
  const aliases = aliasField(fields);
  const answer: VocabularyExplanation = {
    pageId,
    rowId,
    title: titleOf(fields, cells),
    aliases: aliases && !hidden.has(aliases.id) ? recordAliases(fields, cells) : [],
    vocabulary: page.title,
  };
  const content = firstBlocks(row.html ?? row.content ?? "");
  // Files renamed since show their current name, for files the person may read.
  const live = content.html.trim()
    ? await withLiveFileNames(await labelsFor(user, content.html), { workspaceId: page.workspace_id, readable: async (fileId) => !!(await readableFile(user, fileId).catch(() => null)) })
    : "";
  const preview = live ? documentPreview(live) : null;
  if (preview?.hasContent) return { ...answer, html: preview.html, ...(content.truncated ? { truncated: true as const } : {}) };
  for (const field of fields.slice(1)) {
    const value = field.type === "text" && !hidden.has(field.id) ? cells[field.id] : undefined;
    if (typeof value === "string" && value.trim()) return { ...answer, text: value };
  }
  return answer;
}
// The first blocks of a record's content (stored HTML, or plain text of
// old records).
function firstBlocks(source: string) {
  if (!source.trimStart().startsWith("<")) return { html: source, truncated: false };
  const nodes = parseDocument(source, { decodeEntities: true }).children;
  const truncated = nodes.length > VOCABULARY_LIMITS.blocks;
  return truncated ? { html: DomUtils.getOuterHTML(nodes.slice(0, VOCABULARY_LIMITS.blocks), { encodeEntities: "utf8" }), truncated } : { html: source, truncated };
}
