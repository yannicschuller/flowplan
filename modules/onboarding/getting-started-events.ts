import { z } from "zod";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import type { Field, Identity } from "@/modules/shared/types";
import { noteGettingStarted } from "./getting-started";

// A database counts as a task list when its records can be done: a
// checkbox, or a choice named like a status.
const taskLike = (fields: Field[]) =>
  fields.some((f) => f.type === "checkbox" || (f.type === "select" && /status|zustand|state/i.test(f.name)));

// After a command (modules/api/api.ts): what it means for the checklist. Cheap:
// only for the few actions below, one lookup each.
export async function gettingStartedAfterCommand(user: Identity, action: string, b: Parameters<CommandRunner>[1], result: Awaited<ReturnType<CommandRunner>>) {
  if (user.demo || user.apiScope) return;
  const created = z.util.isObject(result) ? result : {};
  switch (action) {
    case "page.create": {
      const pageId = z.string().safeParse(created.id).data;
      if (pageId === undefined) return;
      const [page] = await orm.select({ workspace_id: pagesTable.workspace_id, kind: pagesTable.kind }).from(pagesTable).where(eq(pagesTable.id, pageId)).limit(1);
      if (page?.kind === "document" && page.workspace_id !== null) await noteGettingStarted(user.id, page.workspace_id, "page");
      return;
    }
    case "row.create":
    case "capture.record": {
      const rowId = z.string().safeParse(action === "row.create" ? created.id : created.rowId).data;
      if (rowId === undefined) return;
      const [db] = await orm
        .select({ workspace_id: pagesTable.workspace_id, fields: databasesTable.fields })
        .from(rowsTable)
        .innerJoin(pagesTable, eq(pagesTable.id, rowsTable.page_id))
        .innerJoin(databasesTable, eq(databasesTable.page_id, rowsTable.page_id))
        .where(eq(rowsTable.id, rowId))
        .limit(1);
      if (db && taskLike(JSON.parse(db.fields)) && db.workspace_id !== null) await noteGettingStarted(user.id, db.workspace_id, "task");
      return;
    }
    case "task.add":
    case "member.invite":
    case "page.import": {
      const workspaceId = z.string().safeParse(b.workspaceId).data;
      if (workspaceId === undefined) return;
      const item = action === "task.add" ? "task" : action === "member.invite" ? "invite" : "import";
      await noteGettingStarted(user.id, workspaceId, item);
      return;
    }
    // A first card rated: "Lerne Flowplans Tastenkürzel" (or any deck).
    case "study.review": {
      const pageId = z.string().safeParse(b.pageId).data;
      if (pageId === undefined) return;
      const [page] = await orm.select({ workspace_id: pagesTable.workspace_id }).from(pagesTable).where(eq(pagesTable.id, pageId)).limit(1);
      if (page && page.workspace_id !== null) await noteGettingStarted(user.id, page.workspace_id, "shortcuts");
      return;
    }
  }
}
