// Whether a page is behind a lock the person has not opened: a journal's
// PIN or a protected page (#950). Every feature that reads pages asks here;
// setting and entering a journal's PIN stays with the journal
// (modules/journal/journal-extras.ts), the protection password with
// ./protected-pages.ts.
import { and, eq, gt, inArray, isNotNull, notExists, sql } from "drizzle-orm";
import { all } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { journalSettingsTable } from "@/modules/platform/db-schema/journal-settings";
import { journalUnlocksTable } from "@/modules/platform/db-schema/journal-unlocks";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { encryptedPageIds } from "./e2ee-encrypted";
import type { Identity, Page } from "@/modules/shared/types";
import { someAsync } from "@/modules/shared/each-async";
import { JOURNAL_TREE } from "./lock-descendants";
import { enclosingLocks } from "./lock-ancestors";
import { journalLocked, requireUnlocked, settingsRow, type PageLock, journalUnlock, lockingJournal, pageLock } from "./page-lock-check";
import { lockedProtectedRoots, protectedTreeIds } from "./protected-tree";

// The lock checks themselves (a page's lock, a journal PIN's unlock) live in
// modules/page-locks/page-lock-check.ts, which the record and comment
// readers import without loading this module's protected-pages machinery;
// this module re-exports them for its other callers. The protected pages
// themselves (./protected-tree.ts) and the encrypted pages
// (modules/auth/e2ee-encrypted.ts) are leaves for the same reason: asking
// here for the locked pages loads neither protected-pages.ts (the password
// and marking machinery) nor e2ee-server.ts (the keys and commands).
export { settingsRow, journalLocked, requireUnlocked, journalUnlock, lockingJournal, pageLock, type PageLock };

// Whether the page is a journal with a PIN, one of its days or a page
// below it – or a protected page (#950) or one below it. Such pages are not
// shared or published (modules/publishing/share-links.ts, modules/publishing/publication.ts) – whether or
// not the person has entered the PIN or unlocked the space.
export async function inPinJournal(page: Pick<Page, "id">) {
  return await someAsync(await enclosingLocks(page.id), async (lock) => !!lock.protected_at || !!(await settingsRow(lock.id))?.lock_hash);
}
// Ids of every page in a journal with a PIN in the workspace, and of every
// protected page and the pages below it (#950).
export async function pinJournalPageIds(workspaceId: string) {
  const journals = await orm
    .select({ id: pagesTable.id })
    .from(pagesTable)
    .innerJoin(journalSettingsTable, eq(journalSettingsTable.page_id, pagesTable.id))
    .where(and(eq(pagesTable.workspace_id, workspaceId), isNotNull(journalSettingsTable.lock_hash)));
  const ids = new Set<string>();
  for (const journal of journals)
    // Raw: WITH RECURSIVE (the query builder has none).
    for (const page of await all<{ id: string }>(`${JOURNAL_TREE} SELECT id FROM tree`, journal.id)) ids.add(page.id);
  for (const pageId of await protectedTreeIds(workspaceId)) ids.add(pageId);
  return ids;
}
export const PIN_JOURNAL_NOT_SHARED = "Ein Journal mit PIN oder eine geschützte Seite lässt sich nicht freigeben oder veröffentlichen.";
// The locks a page lies behind, whoever asks: journals with a PIN
// ("journal:<id>") and protected pages (#950) by their space
// ("protected:<space>" – one unlock opens all of a space's).
async function pageShields(pageId: string) {
  const out = new Set<string>();
  for (const lock of await enclosingLocks(pageId)) {
    if (lock.protected_at) out.add(`protected:${lock.space_id}`);
    if (lock.kind === "journal" && (await settingsRow(lock.id))?.lock_hash) out.add(`journal:${lock.id}`);
  }
  return out;
}
// Whether a file of page `ownerId` may be shown on page `shownOnId` (a
// media library link, a reused upload, a merge – modules/files/file-links.ts): every
// lock the owner lies behind keeps the other page shut too. Otherwise its
// readers, API tokens and share links would get the file of a PIN journal
// or a protected page without its PIN or password.
export async function shieldsCover(ownerId: string, shownOnId: string) {
  if (ownerId === shownOnId) return true;
  const own = await pageShields(ownerId);
  if (!own.size) return true;
  const there = await pageShields(shownOnId);
  return [...own].every((shield) => there.has(shield));
}
// Whether a page lies behind a protection password or a journal PIN at all:
// its files are not shown outside such a lock (chat attachments, #951).
export async function pageShielded(pageId: string) {
  return (await pageShields(pageId)).size > 0;
}
export const SHIELDED_FILE ="Diese Datei liegt auf einer geschützten Seite oder in einem Journal mit PIN und lässt sich nur dort verwenden.";
// Ids of all pages behind a PIN the person has not entered (for API tokens
// and AI clients: every PIN journal), or below a protected page of a space
// this session has not unlocked (#950).
// `titles`: protected pages stay in (search, whose index holds only their
// titles – modules/search/search-index.ts).
export async function lockedPageIds(user: Identity, workspaceId: string, options: { titles?: boolean } = {}) {
  const unlocked = orm
    .select({ one: sql`1` })
    .from(journalUnlocksTable)
    .where(and(eq(journalUnlocksTable.page_id, pagesTable.id), eq(journalUnlocksTable.user_id, user.id), gt(journalUnlocksTable.until, Date.now())));
  const pinned = (await orm
    .select({ id: pagesTable.id })
    .from(pagesTable)
    .innerJoin(journalSettingsTable, eq(journalSettingsTable.page_id, pagesTable.id))
    .where(and(eq(pagesTable.workspace_id, workspaceId), isNotNull(journalSettingsTable.lock_hash), user.apiScope ? undefined : notExists(unlocked)))).map((r) => r.id);
  const locked = options.titles ? pinned : [...pinned, ...(await lockedProtectedRoots(user, workspaceId))];
  // Pages of end-to-end encrypted spaces count as locked too: the server
  // holds no plaintext of them for search, exports, previews or the AI
  // (modules/auth/e2ee-server.ts). Their sub-pages are in the same space.
  const encrypted = await encryptedPageIds(workspaceId);
  if (!locked.length) return encrypted;
  // The journals, their days and every page below them.
  const ids = new Set([...locked, ...encrypted]);
  let level = locked;
  for (let depth = 0; level.length && depth < 64; depth++) {
    level = (await orm.select({ id: pagesTable.id }).from(pagesTable).where(inArray(pagesTable.parent_id, level)))
      .map((r) => r.id)
      .filter((id) => !ids.has(id));
    for (const id of level) ids.add(id);
  }
  return ids;
}
