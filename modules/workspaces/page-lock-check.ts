// Whether a page is behind a lock the person has not opened, and whether a
// protected space is unlocked in this session: the lock checks the features
// ask on every read (modules/page-locks/page-locks.ts keeps the journals'
// and protected pages' own records and settings). Loading this file also
// loads ./unlock-streams, whose cluster-bus listener closes guarded live
// streams when an unlock ends – the registration importing page-locks.ts
// (through protected-pages.ts) brought with it.
import { and, eq, gt } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { journalSettingsTable } from "@/modules/platform/db-schema/journal-settings";
import { journalUnlocksTable } from "@/modules/platform/db-schema/journal-unlocks";
import { spaceUnlocksTable } from "@/modules/platform/db-schema/space-unlocks";
import { HttpError } from "@/modules/platform/http-error";
import { keepUntil } from "@/modules/platform/read-memo";
import type { Identity, Page } from "@/modules/shared/types";
import { enclosingLocks } from "./lock-ancestors";
import "./unlock-streams";

export const PROTECTED_LOCKED = "Diese Seite ist geschützt. Entsperre sie mit dem Schutzpasswort des Bereichs.";
export const PROTECTED_TOKEN = "Diese Seite ist geschützt. API-Tokens und MCP können geschützte Seiten nicht lesen.";

// ---- Unlocking a protected space ----

export async function spaceUnlocked(user: Identity, spaceId: string, now = Date.now()) {
  const until = await unlockedUntil(user, spaceId, now);
  // An answer kept for its unchanged refresh ends with the unlock.
  if (until !== null) keepUntil(until);
  return until !== null;
}
export async function unlockedUntil(user: Identity, spaceId: string, now = Date.now()) {
  if (user.apiScope || !user.unlockKey) return null;
  const [row] = await orm
    .select({ until: spaceUnlocksTable.until })
    .from(spaceUnlocksTable)
    .where(and(eq(spaceUnlocksTable.session_key, user.unlockKey), eq(spaceUnlocksTable.space_id, spaceId), eq(spaceUnlocksTable.user_id, user.id), gt(spaceUnlocksTable.until, now)))
    .limit(1);
  return row ? Number(row.until) : null;
}

// ---- What keeps a page closed ----

type SettingsRow = {
  page_id: string;
  template: string;
  trackers: string;
  lock_hash: string | null;
  // Who set the PIN (NULL for PINs set before it was stored).
  lock_set_by: string | null;
  ics_url: string | null;
  options: string;
};
export async function settingsRow(journalId: string) {
  const [row]: (SettingsRow | undefined)[] = await orm.select().from(journalSettingsTable).where(eq(journalSettingsTable.page_id, journalId)).limit(1);
  return row;
}
// What keeps the page closed for the person: a journal whose PIN they have
// not entered (the page itself, a day or any page below a journal), or a
// protected page whose space this session has not unlocked (#950) – or
// null. API tokens and connected AI clients never count as unlocked: a PIN
// entered in the browser opens the journal there, not to them.
// The person's unlock of a journal's PIN that still lasts.
async function journalUnlockRow(userId: string, journalId: string) {
  const [unlock] = await orm
    .select({ until: journalUnlocksTable.until })
    .from(journalUnlocksTable)
    .where(and(eq(journalUnlocksTable.user_id, userId), eq(journalUnlocksTable.page_id, journalId), gt(journalUnlocksTable.until, Date.now())))
    .limit(1);
  return unlock;
}
export type PageLock = { id: string; protectedSpace: string | null };
export async function pageLock(user: Identity, page: Pick<Page, "id">): Promise<PageLock | null> {
  for (const lock of await enclosingLocks(page.id)) {
    if (lock.protected_at) {
      if (!(await spaceUnlocked(user, lock.space_id))) return { id: lock.id, protectedSpace: lock.space_id };
    }
    if (lock.kind !== "journal" || !(await settingsRow(lock.id))?.lock_hash) continue;
    if (user.apiScope) return { id: lock.id, protectedSpace: null };
    const unlock = await journalUnlockRow(user.id, lock.id);
    // An answer kept for its unchanged refresh ends with the unlock (modules/platform/kept-answers.ts).
    if (unlock) keepUntil(Number(unlock.until));
    else return { id: lock.id, protectedSpace: null };
  }
  return null;
}
// An open page inside a journal with a PIN (the journal, a day, a page
// below): the journal and until when the person's unlock lasts – the
// earliest of nested ones. The client shows the lock screen then, without
// a reload. null: no PIN journal above, or not unlocked.
export async function journalUnlock(user: Identity, page: Pick<Page, "id">) {
  let out: { journalId: string; until: number } | null = null;
  for (const lock of await enclosingLocks(page.id)) {
    if (lock.kind !== "journal" || !(await settingsRow(lock.id))?.lock_hash) continue;
    if (user.apiScope) return null;
    const unlock = await journalUnlockRow(user.id, lock.id);
    if (!unlock) return null;
    if (!out || Number(unlock.until) < out.until) out = { journalId: lock.id, until: Number(unlock.until) };
  }
  return out;
}
// The journal (or protected page) that keeps the page closed for the
// person, or null.
export async function lockingJournal(user: Identity, page: Page) {
  return (await pageLock(user, page))?.id || null;
}
// Whether the page is behind a journal PIN the person has not entered, or
// a protected page of a space this session has not unlocked.
export async function journalLocked(user: Identity, page: Page) {
  return !!(await pageLock(user, page));
}
export async function requireUnlocked(user: Identity, page: Page) {
  const lock = await pageLock(user, page);
  if (lock)
    throw new HttpError(423, lock.protectedSpace ? (user.apiScope ? PROTECTED_TOKEN : PROTECTED_LOCKED) : "Dieses Journal ist gesperrt.");
}
