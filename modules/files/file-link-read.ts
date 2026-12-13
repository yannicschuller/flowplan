// Whether a person may read a file through a link from another page, or
// through a chat message that shows it (the rights are stated in
// modules/files/file-links.ts). Its own leaf so that reading a file
// (modules/files/file-access.ts) does not import the file links.
import { asc, eq } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { fileLinksTable } from "./db-schema/file-links";
import { pageRole } from "@/modules/workspaces/permissions";
import { journalLocked, shieldsCover } from "@/modules/page-locks/page-locks";
import { hiddenRowFileIds } from "@/modules/databases/row-files-hidden";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { pageUsesFile } from "./file-usage";
import type { Identity, Page } from "@/modules/shared/types";

export type LinkedFile = { id: string; page_id: string; name: string; mime: string; size: number; deleted_at?: string | null };

// Whether the person may read the file through one of its links (see above).
export async function readableThroughLink(user: Identity, file: Pick<LinkedFile, "id" | "deleted_at"> & { page_id?: string | null }): Promise<boolean> {
  if (file.deleted_at) return false;
  const owner = file.page_id ?? (await orm.select({ page_id: filesTable.page_id }).from(filesTable).where(eq(filesTable.id, file.id)).limit(1))[0]?.page_id;
  if (!owner) return false;
  const l = fileLinksTable;
  const links = await orm.select({ page_id: l.page_id }).from(l).where(eq(l.file_id, file.id)).orderBy(asc(l.page_id)).limit(200);
  for (const { page_id } of links) {
    // Raw: read as a Page.
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", page_id);
    if (!page || page.deleted_at || !(await pageRole(user, page))) continue;
    if (await journalLocked(user, page)) continue;
    if (await isEncryptedPage(page)) continue;
    // A file of a protected page or a PIN journal only where the same lock
    // keeps the page shut (modules/page-locks/page-locks.ts shieldsCover).
    if (!(await shieldsCover(owner, page.id))) continue;
    if ((await hiddenRowFileIds(user, page)).has(file.id)) continue;
    if (await pageUsesFile(page.workspace_id, page.id, file.id)) return true;
  }
  // A chat message the person may read shows it (#951, modules/chat/chat.ts).
  // Loaded when needed: modules/chat/chat-access.ts reaches modules/files/file-access.ts.
  return await (await import("@/modules/chat/chat-access")).readableThroughChat(user, file.id, owner);
}
