import { requirePlaintext } from "@/modules/auth/e2ee-server";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { HttpError } from "@/modules/platform/http-error";
import type { Identity } from "@/modules/shared/types";
import { requirePage } from "@/modules/workspaces/permissions";

// A page the MCP server may change: written to by this person, behind no
// journal PIN, not locked and not end-to-end encrypted (the server holds no
// plaintext of those, modules/auth/e2ee-server.ts).
export async function changeablePage(user: Identity, pageId: string) {
  const page = await requirePage(user, pageId, true);
  await requireUnlocked(user, page);
  await requirePlaintext(page);
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  return page;
}

export async function changeableDatabase(user: Identity, databaseId: string) {
  const page = await changeablePage(user, databaseId);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  return page;
}
