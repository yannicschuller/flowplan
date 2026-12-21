// The Notion API import as the routes call it (POST /api/import/notion):
// "list" answers with the pages and databases the token sees, "import"
// reads the chosen ones (modules/import-export/importers/notion-api.ts) and writes them like
// any other import (modules/import-export/importers/write.ts), with the import report. The
// token is an argument here and nothing more: never stored, never logged.
import { IN_MEMORY_FILE_MB } from "@/modules/instance/upload-limit";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { HttpError } from "@/modules/platform/http-error";
import { jobProgress } from "@/modules/platform/background-jobs";
import { maxUploadMbFor } from "@/modules/admin/user-limits";
import { foldName } from "@/modules/shared/fold-name";
import { checkNotionToken, listNotionRoots, parseNotionApi, type NotionClientOptions } from "./notion-api";
import { requireImportParent, requireSpace, writeImport, type ImportResult } from "./write";
import type { Identity } from "@/modules/shared/types";

const refuseDemo = (user: Identity) => {
  // The server would fetch for anonymous demo guests.
  if (user.demo) throw new HttpError(403, "Hier nicht verfügbar.");
};

export async function listNotion(user: Identity, workspaceId: string, spaceId: string, token: Parameters<typeof checkNotionToken>[0], test: NotionClientOptions = {}) {
  refuseDemo(user);
  await requireSpace(user, workspaceId, spaceId);
  return { items: await listNotionRoots(checkNotionToken(token), test) };
}

export async function importNotion(
  user: Identity,
  workspaceId: string,
  spaceId: string,
  token: Parameters<typeof checkNotionToken>[0],
  items: { id: string; kind: "page" | "database" }[],
  test: NotionClientOptions = {},
  // The page the import goes below (writeImport checks it again before
  // and while writing).
  parentId?: string,
): Promise<ImportResult> {
  refuseDemo(user);
  const secret = checkNotionToken(token);
  await requireSpace(user, workspaceId, spaceId);
  if (parentId) await requireImportParent(user, workspaceId, spaceId, parentId);
  if (!items.length) throw new HttpError(400, "Bitte wähle mindestens eine Seite oder Datenbank aus.");
  // People of Notion become the workspace's members with that name or e-mail.
  const members = await orm
    .select({ id: usersTable.id, name: usersTable.name, email: usersTable.email })
    .from(usersTable)
    .innerJoin(membersTable, eq(membersTable.user_id, usersTable.id))
    .where(eq(membersTable.workspace_id, workspaceId));
  const member = (person: { name?: string; email?: string }) =>
    members.find((m) => (person.email && m.email.toLowerCase() === person.email.toLowerCase()) || (person.name && foldName(m.name) === foldName(person.name)))?.id;
  const tree = await parseNotionApi(secret, items, { ...test, member, maxFileBytes: Math.min(IN_MEMORY_FILE_MB, await maxUploadMbFor(user)) * 1024 * 1024 });
  try {
    await jobProgress(0.9);
    return await writeImport(user, workspaceId, spaceId, tree, "pages", { progress: { from: 0.9, to: 1 }, ...(parentId && { parentId }) });
  } finally {
    tree.close?.();
  }
}
