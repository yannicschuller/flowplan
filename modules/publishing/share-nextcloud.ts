// Nextcloud embeds on share links and publications (#1274): what the link shows
// may load, through modules/nextcloud/nextcloud.ts.
import { all, one } from "@/modules/platform/db";
import { allow } from "@/modules/platform/action-limits";
import { embedsIn, inputSchema, load, MINUTES_10, notOnPage, tooMany, type NextcloudDeps } from "@/modules/nextcloud/nextcloud";
import { publicTree } from "./publication";
import { recordScope, recordSharePages } from "./record-share";

// Through a link or a publication: a page of the link (its document or a
// record that is not private), or the shared record, must show it.
async function shareMayLoad(token: string, url: string) {
  const record = await recordScope(token);
  let pages: { id: string }[];
  if (record) {
    const html = (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", record.row.id))?.html || "";
    if (embedsIn(html).has(url)) return;
    pages = await recordSharePages(record);
  } else pages = (await publicTree(token)).pages;
  for (const page of pages.slice(0, 500)) {
    const own = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page.id))?.html || "";
    if (embedsIn(own).has(url)) return;
    const rows = await all<{ html: string }>("SELECT d.html FROM row_documents d JOIN rows r ON r.id=d.row_id WHERE r.page_id=? AND r.access!='private' AND d.html LIKE ?", page.id, "%data-nextcloud-embed%");
    if (rows.some((r) => embedsIn(r.html).has(url))) return;
  }
  throw notOnPage();
}

// POST /api/share/<token>/nextcloud { url, password? } – inside
// withShareRequest (a link's password, modules/publishing/share-access.ts).
export async function openNextcloudForShare(token: string, input: Parameters<typeof inputSchema.parse>[0], deps: NextcloudDeps = {}) {
  const { url, password = "" } = inputSchema.parse(input);
  await shareMayLoad(token, url);
  if (!allow(`nextcloud-share:${token}`, 60, MINUTES_10)) throw tooMany();
  return await load(`share:${token}`, url, password, (id) => `/api/share/${token}/nextcloud/${id}`, deps);
}
