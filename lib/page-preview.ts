import { journalLocked } from "./journal-extras";
import { one } from "./db";
import { requirePage } from "./permissions";
import { hiddenRowIds } from "./row-access";
import { excerptText } from "./search-index";
import { documentPreview } from "./document-preview";
import { isEncryptedPage } from "./e2ee-server";
import { labelsFor } from "./link-labels-server";
import { withRecordValues } from "./record-values-server";
import { recordTitle } from "./record-title";
import { requireRow } from "./row-documents";
import type { Field } from "./types";

const PREVIEW_LENGTH = 240;
const shortened = (text: string) => [...text].slice(0, PREVIEW_LENGTH).join("") + ([...text].length > PREVIEW_LENGTH ? "…" : "");

// Small summary for hover cards; the full page is loaded only on click.
// With `full` (#549, large page cards on whiteboards): a document's whole
// content too, as sanitized read-only HTML (lib/document-preview.ts, the
// HTML the database feed shows) – never for pages of an end-to-end
// encrypted space (`encrypted`) or behind a journal PIN (`locked`).
export async function pagePreview(
  user: Parameters<typeof requirePage>[0],
  pageId: string,
  options: { full?: boolean } = {},
) {
  const page = await requirePage(user, pageId);
  const locked = await journalLocked(user, page);
  const encrypted = options.full && page.kind === "document" ? await isEncryptedPage(page) : false;
  const space = await one<{ name: string }>(
    "SELECT name FROM spaces WHERE id=?",
    page.space_id,
  );
  const stored =
    page.kind === "document" && !locked && !encrypted
      ? (await one<{ html: string }>(
          "SELECT html FROM documents WHERE page_id=?",
          page.id,
        ))?.html || ""
      : "";
  const html = await labelsFor(user, stored);
  // Only the records this person sees count (none behind a journal PIN).
  const rows =
    page.kind === "database" && !locked
      ? Math.max(
          0,
          Number(
            (await one<{ n: number }>(
              "SELECT COUNT(*) n FROM rows WHERE page_id=?",
              page.id,
            ))?.n || 0,
          ) - (await hiddenRowIds(user, page)).size,
        )
      : 0;
  const text = excerptText(await withRecordValues(user, html));
  return {
    id: page.id,
    title: page.title,
    icon: page.icon,
    kind: page.kind,
    space: space?.name || "",
    excerpt: shortened(text),
    rows,
    updatedAt: page.updated_at,
    ...(options.full && page.kind === "document"
      ? { html: html ? documentPreview(html).html : "", ...(encrypted ? { encrypted: true } : {}), ...(locked ? { locked: true } : {}) }
      : {}),
  };
}

// The same for a link to a record (#2146): its title and the beginning of
// its text, with its database in the place of the space. Refused like the
// record itself; in an encrypted space, where the server knows neither, the
// database as before.
export async function recordPreview(user: Parameters<typeof requirePage>[0], pageId: string, rowId: string) {
  const { page, row } = await requireRow(user, pageId, rowId);
  if (await isEncryptedPage(page)) return await pagePreview(user, pageId);
  const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))?.fields || "[]") as Field[];
  const html = (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", row.id))?.html ?? ((row.content as string | null) || "");
  return {
    id: page.id,
    rowId: row.id,
    title: await recordTitle(fields, JSON.parse(row.cells as unknown as string) as Record<string, unknown>, undefined, { reader: user }),
    icon: row.icon || "",
    kind: "record",
    space: page.title,
    excerpt: shortened(excerptText(await withRecordValues(user, await labelsFor(user, html)))),
    rows: 0,
    updatedAt: row.updated_at,
  };
}
