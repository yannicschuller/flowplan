// The common output types of workflow nodes (docs/specs/workflows.md §6):
// record, page and person, as the person a run runs as may see them –
// properties with a read rule they may not read are left out.
import { z } from "zod";
import { and, asc, eq, sql } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pageTagLinksTable } from "@/modules/platform/db-schema/page-tag-links";
import { pageTagsTable } from "@/modules/platform/db-schema/page-tags";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { usersTable } from "@/modules/platform/db-schema/users";
import { computedCells } from "@/modules/database-model/database";
import { relatedForRows } from "@/modules/database-model/related-data";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { rowRole } from "@/modules/record-access/row-access";
import { cellText } from "@/modules/shared/cell-text";
import { recordUrl } from "@/modules/notifications/notification-events";
import { plainText, type RenderScope } from "../placeholders";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

export type PersonValue = { id: string; name: string; email?: string };
export type PageRef = { id: string; title: string; url: string };
export type PageValue = PageRef & {
  link: { type: "page"; id: string; title: string; url: string };
  kind: string;
  parent: PageRef | null;
  space: { id: string; name: string } | null;
  tags: string[];
  text: string;
  createdAt: string | null;
  createdBy: PersonValue | null;
  updatedAt: string | null;
};
export type RecordValue = {
  id: string;
  url: string;
  title: string;
  number: number | null;
  database: PageRef;
  fields: Row["cells"];
  createdAt: string | null;
  createdBy: PersonValue | null;
  updatedAt: string | null;
};

export const isWorkflowText = (value: RenderScope["values"][string]): value is string => z.util.getParsedType(value) === "string";
export const isNumericCell = (value: Row["cells"][string]): value is number => Number.isNaN(value) || z.util.getParsedType(value) === "number";

const iso = (v: Page["created_at"] | number) => {
  if (v === null || v === undefined || v === "") return null;
  if (isNumericCell(v)) return new Date(v).toISOString();
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? `${s.replace(" ", "T")}Z` : s;
};

// A person; the address only for members of the workspace (as in the member list).
export async function personValue(userId: string | null | undefined, workspaceId?: string): Promise<PersonValue | null> {
  if (!userId) return null;
  const users = usersTable;
  const [u] = await orm.select({ id: users.id, name: users.name, email: users.email }).from(users).where(eq(users.id, userId)).limit(1);
  if (!u) return null;
  const m = membersTable;
  const member = workspaceId ? (await orm.select({ one: sql`1` }).from(m).where(and(eq(m.workspace_id, workspaceId), eq(m.user_id, userId))).limit(1))[0] : null;
  return { id: u.id, name: u.name, ...(!!member && { email: u.email }) };
}
export const pageRef = (p: Pick<Page, "id" | "title">): PageRef => ({ id: p.id, title: p.title || "", url: recordUrl(p.id) });

export async function databaseFields(pageId: string): Promise<Field[]> {
  const [raw] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  return raw ? JSON.parse(raw.fields) : [];
}

export async function pageValue(pageId: string, options: { text?: boolean } = {}): Promise<PageValue | null> {
  // raw: a whole-row read of the page (Page), as other modules read it
  const p = await one<Page & { created_at?: string | null }>("SELECT * FROM pages WHERE id=?", pageId);
  if (!p) return null;
  const pages = pagesTable;
  const [parent] = p.parent_id ? await orm.select({ id: pages.id, title: pages.title }).from(pages).where(eq(pages.id, p.parent_id)).limit(1) : [];
  const [space] = await orm.select({ id: spacesTable.id, name: spacesTable.name }).from(spacesTable).where(eq(spacesTable.id, p.space_id)).limit(1);
  const l = pageTagLinksTable;
  const t = pageTagsTable;
  const tags = (await orm.select({ name: t.name }).from(l).innerJoin(t, eq(t.id, l.tag_id)).where(eq(l.page_id, p.id)).orderBy(asc(l.position), asc(t.name))).map((tag) => tag.name);
  let text = "";
  if (options.text !== false) {
    const [doc] = await orm.select({ html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, p.id)).limit(1);
    text = plainText(doc?.html || "").slice(0, 50_000);
  }
  const ref = pageRef(p);
  return {
    ...ref,
    link: { type: "page", ...ref },
    kind: p.kind,
    parent: parent ? pageRef(parent) : null,
    space: space ? { id: space.id, name: space.name } : null,
    tags,
    text,
    createdAt: iso(p.created_at),
    createdBy: await personValue(p.created_by, p.workspace_id),
    updatedAt: iso(p.updated_at),
  };
}

// A record as `who` sees it (computed properties included, hidden ones left
// out), null when they may not see it.
export async function recordValue(who: Identity | null, rowId: string, override?: Row["cells"]): Promise<RecordValue | null> {
  // raw: whole-row reads of the record and its database (Row, Page), as other modules read them
  const raw = await one<Omit<Row, "cells"> & { cells: string }>("SELECT * FROM rows WHERE id=?", rowId);
  if (!raw) return null;
  const db = await one<Page>("SELECT * FROM pages WHERE id=?", raw.page_id);
  if (!db) return null;
  // A record hidden from `who` (private, no grant) is none for them.
  if (who && !(await rowRole(who, db, raw))) return null;
  const fields = await databaseFields(db.id);
  const row: Row = { ...raw, cells: { ...JSON.parse(raw.cells), ...override } };
  // Rollups with the linked records `who` may read (#1726).
  const linked = who ? await relatedForRows(who, db, fields, [row]) : null;
  const cells = computedCells(row, fields, linked?.related, linked?.relatedSchemas);
  const hidden = who ? await hiddenFieldsFor(who, db, fields) : new Set<string>();
  const shown: Row["cells"] = {};
  for (const f of fields) if (!hidden.has(f.id)) shown[f.id] = cells[f.id] ?? null;
  return {
    id: row.id,
    url: recordUrl(db.id, row.id),
    title: cellText(cells[fields[0]?.id || "title"]).trim(),
    number: raw.number ?? null,
    database: pageRef(db),
    fields: shown,
    createdAt: iso(raw.created_at),
    createdBy: await personValue(raw.created_by, db.workspace_id),
    updatedAt: iso(raw.updated_at),
  };
}

// An id from a value: a text id, or an object with one (a record, a page, a person).
export function refId(value: RenderScope["values"][string]): string | null {
  if (isWorkflowText(value)) {
    const m = /#page=([0-9a-f-]{36})(?:&row=([0-9a-f-]{36}))?/i.exec(value);
    if (m) return m[2] || m[1];
    return value.trim() || null;
  }
  if (Array.isArray(value)) return refId(value[0]);
  if (z.util.isObject(value) && isWorkflowText(value.id)) return value.id;
  return null;
}
