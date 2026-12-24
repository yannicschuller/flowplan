import { isCellText } from "@/modules/database-model/empty-value";
import { all, one, run, id, nowText } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { packVersion } from "@/modules/document-model/version-payload";
import { rowGrants } from "@/modules/record-access/row-access";
import { relationPairs } from "@/modules/database-model/relation-sync";
import { exportInlineComments } from "@/modules/document-model/inline-comment-archive";
import { versionSettings } from "./database-version-settings";
import type { Identity, Page, Row } from "@/modules/shared/types";

// Automatic database version at the start of an editing session: the first
// edit after 10 quiet minutes keeps the previous state. Whether it kept one.
export async function autoDatabaseSnapshot(user: Identity, page: Page) {
  const recent = await one(
    `SELECT 1 WHERE EXISTS(SELECT 1 FROM snapshots WHERE page_id=? AND created_at>?)
       OR EXISTS(SELECT 1 FROM pages WHERE id=? AND updated_at>?)
       OR EXISTS(SELECT 1 FROM rows WHERE page_id=? AND updated_at>?)`,
    page.id, nowText(Date.now() - 600_000),
    page.id, nowText(Date.now() - 600_000),
    page.id, nowText(Date.now() - 600_000),
  );
  if (!recent) await databaseSnapshot(user, page);
  return !recent;
}
export async function databaseSnapshot(user: Identity, page: Page) {
  const json = await databaseVersionJson(page.id);
  // Stored compressed (schema 195, modules/document-model/version-payload.ts).
  const { html_gzip, html_bytes } = await packVersion(json);
  const snapshotId = id();
  await run(
    "INSERT INTO snapshots(id,page_id,html,html_gzip,html_bytes,title,created_by) VALUES(?,?,NULL,?,?,?,?)",
    snapshotId,
    page.id,
    html_gzip,
    html_bytes,
    page.title,
    user.id,
  );
  return snapshotId;
}
// The JSON of a version of the database. The records' cells are stored as
// JSON (always written with JSON.stringify) and go into it as they are:
// parsing and writing them again took about half the time of a version of
// 70,000 records.
export async function databaseVersionJson(pageId: string) {
  const db = await one<{ fields: string; views: string; record_layout: string }>(
    "SELECT fields,views,record_layout FROM databases WHERE page_id=?",
    pageId,
  );
  // Asked for a page that is no database (rows.linkCheck on a document).
  if (!db) throw new HttpError(404, "Datenbank nicht gefunden.");
  const rows: string[] = [];
  for (const r of await all<Omit<Row, "cells"> & { cells: string }>(
    "SELECT * FROM rows WHERE page_id=? ORDER BY position",
    pageId,
  )) {
    const { cells, ...rest } = r;
    const own = r.access && r.access !== "inherit" ? { grants: await rowGrants(r.id) } : {};
    const text = isCellText(cells) && cells.startsWith("{") && cells.endsWith("}") ? cells : JSON.stringify(JSON.parse(cells));
    rows.push(`${JSON.stringify({ ...rest, ...own }).slice(0, -1)},"cells":${text}}`);
  }
  const head = JSON.stringify({
    database: {
      fields: JSON.parse(db.fields),
      views: JSON.parse(db.views),
      recordLayout: JSON.parse(db.record_layout || "{}"),
    },
    relationPairs: await relationPairs(pageId),
  });
  const tail = JSON.stringify({
    comments: await all("SELECT * FROM comments WHERE page_id=?", pageId),
    inlineThreads: await exportInlineComments(pageId),
    rowTemplates: (await all<{
      name: string;
      cells: string;
      html: string;
      is_default: number;
    }>(
      "SELECT name,cells,html,is_default FROM row_templates WHERE page_id=?",
      pageId,
    )).map((t) => ({ ...t, cells: JSON.parse(t.cells) })),
    formConfig: JSON.parse(
      String(
        (await one("SELECT config FROM forms WHERE page_id=?", pageId))?.config ||
          "{}",
      ),
    ),
    // The settings that name options, restored with them (#173).
    ...(await versionSettings(pageId)),
  });
  return `${head.slice(0, -1)},"rows":[${rows.join(",")}],${tail.slice(1)}`;
}
