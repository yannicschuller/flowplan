// The links in the text of pages and records, kept as a table for the
// backlinks (lib/text-backlinks.ts, #383) instead of a LIKE over all HTML of
// the workspace on every page GET.
//
// text_links holds, per source, what its HTML points at: `p:<id>` for each
// "#page=<id>" in it, `r:<id>` for each "row=<id>" (a record link is
// "#page=<database>&amp;row=<record>"). A source is a page's document
// (page_id, row_id '') or a record's text (page_id '', row_id: its record
// document, else the legacy rows.content) – the same HTML the scan read.
//
// Triggers (lib/db.ts, schema 107) only mark changed sources in
// text_link_dirty – whatever writes documents, records or record documents
// (saves, imports, templates, restores, older versions) – and drop the
// links of deleted ones; refreshTextLinks() reads the marked sources again
// before links are looked up. Schema 108's data step marks them all once.
import { all, inTransaction, one, run, sql, transaction } from "./db";
import { afterTransaction, readerThread } from "./db-driver/context";
import { withoutOwnRecordValues } from "./record-value-node";
import { inArea } from "./server-metrics";

// The characters of a page or record id (UUIDs); an id with others is
// looked up by the scan (lib/text-backlinks.ts).
export const LINK_ID = /^[A-Za-z0-9_-]+$/;
const PAGE_TOKEN = /#page=([A-Za-z0-9_-]+)/g;
const ROW_TOKEN = /row=([A-Za-z0-9_-]+)/g;

// What a piece of HTML links to, each target once.
export function linkTargets(html: string): string[] {
  const targets = new Set<string>();
  if (html.includes("#page=")) for (const m of html.matchAll(PAGE_TOKEN)) targets.add(`p:${m[1]}`);
  if (html.includes("row=")) for (const m of html.matchAll(ROW_TOKEN)) targets.add(`r:${m[1]}`);
  return [...targets];
}

const BATCH = 50;
const LINKS_PER_INSERT = 500;
// How long a request goes on reading sources before it leaves the rest to
// the background; it always reads one batch.
const INLINE_MS = 30;
const marks = (values: readonly unknown[]) => values.map(() => "?").join(",");
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));
type Source = { page_id: string; row_id: string; html: string | null };

// Reads up to BATCH marked sources again; false when none was marked.
async function readMarked(): Promise<boolean> {
  if (!(await one("SELECT 1 AS dirty FROM text_link_dirty LIMIT 1"))) return false;
  await transaction(async () => {
    // Locked in key order (PostgreSQL): who reads the same sources meanwhile
    // waits, and finds their marks gone.
    const sources = await all<{ page_id: string; row_id: string }>(
      `SELECT page_id,row_id FROM text_link_dirty ORDER BY page_id,row_id LIMIT ?${sql.forUpdate()}`,
      BATCH,
    );
    const links: string[][] = [];
    // The marks go first: a change that comes in meanwhile marks the source
    // again (PostgreSQL: another instance's save).
    const read = async (key: "page_id" | "row_id", other: "page_id" | "row_id", texts: string) => {
      const ids = sources.filter((s) => s[key]).map((s) => s[key]);
      if (!ids.length) return;
      for (const table of ["text_link_dirty", "text_links"]) await run(`DELETE FROM ${table} WHERE ${other}='' AND ${key} IN (${marks(ids)})`, ...ids);
      for (const source of await all<Source>(`${texts} IN (${marks(ids)})`, ...ids))
        for (const target of linkTargets(source.row_id ? withoutOwnRecordValues(source.html || "", source.row_id) : source.html || "")) links.push([source.page_id, source.row_id, target]);
    };
    await read("page_id", "row_id", "SELECT page_id,'' row_id,html FROM documents WHERE page_id");
    await read("row_id", "page_id", "SELECT '' page_id,r.id row_id,COALESCE(rd.html,r.content,'') html FROM rows r LEFT JOIN row_documents rd ON rd.row_id=r.id WHERE r.id");
    for (let i = 0; i < links.length; i += LINKS_PER_INSERT) {
      const part = links.slice(i, i + LINKS_PER_INSERT);
      await run(`INSERT INTO text_links(page_id,row_id,target) VALUES${part.map(() => "(?,?,?)").join(",")} ON CONFLICT DO NOTHING`, ...part.flat());
    }
  });
  return true;
}

// Reads all marked sources again: the table is current afterwards. Cheap
// when nothing is marked (one indexed read, no write). A worker thread
// (lib/worker-pool.ts) only reads: it takes the table as the request
// thread left it – opening a database refreshes it there before handing the
// work over (lib/page-open.ts); typing elsewhere marks sources all the time.
export async function drainTextLinks() {
  if (readerThread()) return;
  while (await readMarked()) if (!inTransaction()) await nextTurn();
}

// Brings the table up to date before links are looked up in a request: what
// was just edited, and of a large backlog (an import) as much as fits into
// INLINE_MS. The background reads the rest; until then the links of those
// texts are missing.
export async function refreshTextLinks() {
  if (readerThread()) return;
  const until = performance.now() + INLINE_MS;
  while (await readMarked())
    if (performance.now() >= until) return afterTransaction(keepTextLinks);
}
// The whole backlog in the background (lib/search-index.ts
// startSearchWorker). One drain at a time; a call during one joins it.
const runtime = globalThis as typeof globalThis & { flowplanTextLinksDrain?: Promise<void> };
export function keepTextLinks(): Promise<void> {
  return (runtime.flowplanTextLinksDrain ??= (async () => {
    do await nextTurn();
    while (await inArea("search", readMarked));
  })()
    .catch((error) => console.error("Reading the links of texts failed", error))
    .finally(() => {
      runtime.flowplanTextLinksDrain = undefined;
    }));
}

// Schema 108's data step: every source once.
export async function markAllTextLinks() {
  await run("INSERT INTO text_link_dirty(page_id,row_id) SELECT page_id,'' FROM documents WHERE true ON CONFLICT DO NOTHING");
  await run("INSERT INTO text_link_dirty(page_id,row_id) SELECT '',id FROM rows WHERE COALESCE(content,'')<>'' ON CONFLICT DO NOTHING");
  await run("INSERT INTO text_link_dirty(page_id,row_id) SELECT '',row_id FROM row_documents WHERE true ON CONFLICT DO NOTHING");
}
