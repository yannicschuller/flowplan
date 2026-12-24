// Read a linked file only through a visible page or conversation that still uses it.
import { asc, eq } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { filesTable } from "@/modules/platform/db-schema/files";
import { fileLinksTable } from "./db-schema/file-links";
import { pageRole } from "@/modules/workspaces/permissions";
import { journalLocked, shieldsCover } from "@/modules/page-locks/page-locks";
import { fileContainers, hiddenRowFileIds } from "./file-containers";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { pageUsesFile } from "@/modules/workspaces/file-usage";
import type { Identity, Page } from "@/modules/shared/types";

export type LinkedFile = { id: string; page_id: string | null; name: string; mime: string; size: number; content_key?: string | null; deleted_at?: string | null };

// Whether the person may read the file through one of its links.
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
  // Asked through the registered chat (modules/files/file-containers.ts): modules/chat/chat-access.ts reaches modules/files/file-access.ts.
  return await fileContainers().readableThroughChat(user, file.id, owner);
}
