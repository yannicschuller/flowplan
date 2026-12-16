// The workspace's bibliography storage (modules/documents/citations-server.ts
// resolves DOIs into it): CSL-JSON items by citation key, filled by
// BibTeX/CSL-JSON imports (Zotero). Citations in documents carry a copy of
// their item, so documents, exports and shared pages work without this table.
import { errorMessage } from "@/modules/platform/error-message";
import { z } from "zod";
import { and, asc, count as countOf, eq } from "drizzle-orm";
import { id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { bibliographyTable } from "./db-schema/bibliography";
import { HttpError } from "@/modules/platform/http-error";
import { isGuest, requireMember } from "@/modules/workspaces/permissions";
import {
  CITATION_LIMITS,
  parseReferences,
  sanitizeItem,
  type CslItem,
} from "../document-model/citations";
import type { Identity } from "@/modules/shared/types";

const MAX_LIBRARY = 5000;

export async function bibliography(user: Identity, workspaceId: string) {
  await requireMember(user, workspaceId);
  // Guests see only the pages shared with them, not the whole library.
  if (await isGuest(user, workspaceId)) return [];
  return (await orm.select({ item: bibliographyTable.item }).from(bibliographyTable).where(eq(bibliographyTable.workspace_id, workspaceId)).orderBy(asc(bibliographyTable.key))).map(
    (row) => {
      const item = sanitizeItem(JSON.parse(row.item));
      if (!item) throw new TypeError("Invalid bibliography item");
      return item;
    },
  );
}
// Adds or updates items (same key: replaced). Inside a transaction.
export async function addToBibliography(user: Identity, workspaceId: string, items: CslItem[]) {
  await requireMember(user, workspaceId, "editor");
  if (items.length > CITATION_LIMITS.items) throw new HttpError(413, "Zu viele Einträge auf einmal (höchstens 5000).");
  const count = Number((await orm.select({ n: countOf() }).from(bibliographyTable).where(eq(bibliographyTable.workspace_id, workspaceId)))[0]?.n || 0);
  let added = 0,
    updated = 0;
  const stored: CslItem[] = [];
  for (const raw of items) {
    const item = sanitizeItem(raw);
    if (!item) continue;
    const json = JSON.stringify(item);
    if (json.length > 50000) continue;
    const [existing] = await orm
      .select({ id: bibliographyTable.id })
      .from(bibliographyTable)
      .where(and(eq(bibliographyTable.workspace_id, workspaceId), eq(bibliographyTable.key, item.id)))
      .limit(1);
    if (existing) {
      await orm.update(bibliographyTable).set({ item: json }).where(eq(bibliographyTable.id, existing.id));
      updated++;
    } else {
      if (count + added >= MAX_LIBRARY)
        throw new HttpError(413, "Die Literaturliste ist voll (höchstens 5000 Einträge).");
      await orm.insert(bibliographyTable).values({ id: id(), workspace_id: workspaceId, key: item.id, item: json, created_by: user.id, created_at: Date.now() });
      added++;
    }
    stored.push(item);
  }
  return { added, updated, items: stored };
}
export async function importBibliography(user: Identity, input: { workspaceId?: unknown; text?: unknown }) {
  const { workspaceId, text } = z
    .object({ workspaceId: z.uuid(), text: z.string().min(1).max(CITATION_LIMITS.text) })
    .parse(input);
  await requireMember(user, workspaceId, "editor");
  let items: CslItem[];
  try {
    items = parseReferences(text);
  } catch (error) {
    throw new HttpError(400, errorMessage(error) || "Die Literaturdatei ist ungültig.");
  }
  if (!items.length) throw new HttpError(400, "Keine Literaturangaben gefunden (BibTeX oder CSL-JSON).");
  return await addToBibliography(user, workspaceId, items);
}
export async function removeFromBibliography(user: Identity, input: { workspaceId?: unknown; key?: unknown }) {
  const { workspaceId, key } = z.object({ workspaceId: z.uuid(), key: z.string().min(1).max(200) }).parse(input);
  await requireMember(user, workspaceId, "editor");
  await orm.delete(bibliographyTable).where(and(eq(bibliographyTable.workspace_id, workspaceId), eq(bibliographyTable.key, key)));
  return { ok: true };
}
