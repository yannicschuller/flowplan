// Protected pages (#950): a lock on the server, like the PIN of a journal
// (modules/journal/journal-extras.ts) – not encryption. Who manages a space gives it a
// protection password ("Schutzpasswort"); who may edit a page of the space
// marks it "Geschützt". Until a session unlocks the space – with the
// password or with a passkey of the person (Face ID, Touch ID, Windows
// Hello, Android) – the server delivers nothing of the page and of what lies
// below it (sub-pages, records and their documents): the lock checks of the
// journal PIN (lockingJournal, requireUnlocked, lockedPageIds, inPinJournal
// …) cover protected pages as well. API tokens, MCP, workflows and
// background work never unlock: they have no session.
//
// The password is stored as a scrypt hash. Wrong passwords count like wrong
// journal PINs: 5 per 5 minutes and 20 per day for each person and space,
// in login_failures (key "pin:<user>:<space>", so a restart hands out no
// fresh attempts); after the fifth in a row the space's managers hear of it.
// An unlock lasts 15 minutes and is renewed while the person opens the
// space's protected pages (15 minutes of inactivity); "Sperren" ends it.
//
// Search never holds the content of a protected page, its records, comments
// or files (modules/search/search-index.ts) – only its title.
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { and, asc, count, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { all, audit, id, lockFor, nowText, one, refuseKeeping, run } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { loginFailuresTable } from "@/modules/platform/db-schema/login-failures";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { passkeysTable } from "@/modules/platform/db-schema/passkeys";
import { spaceProtectionTable } from "@/modules/platform/db-schema/space-protection";
import { spaceUnlocksTable } from "@/modules/platform/db-schema/space-unlocks";
import { usersTable } from "@/modules/platform/db-schema/users";
import { JOURNAL_TREE as TREE } from "./lock-descendants";
import { protectingRoot, underProtection } from "@/modules/workspaces/lock-ancestors";
import { anyProtected, lockedProtectedRoots, protectedRoots, protectedTreeIds, withDescendants } from "@/modules/workspaces/protected-tree";
import { protectedPages } from "@/modules/workspaces/page-locks-indexes";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { failuresSince } from "@/modules/auth/local-auth";
import { isGuest, memberRole, pageRole, spaceRole } from "@/modules/workspaces/permissions";
import type { Identity, Page, Space } from "@/modules/shared/types";
import { PROTECTED_LOCKED, PROTECTED_TOKEN, spaceUnlocked, unlockedUntil } from "@/modules/workspaces/page-lock-check";
import { PROTECTABLE_KINDS } from "./protected-kinds";
import { appUnlockInfo, dropAppUnlockTarget } from "@/modules/auth/app-unlock";
import { closeUnlockedStreams } from "@/modules/workspaces/unlock-streams";
import { pagesChanged } from "@/modules/workspaces/workspace-live";

// Whether a protected space is unlocked in this session (and the wording
// for a page still closed) lives in modules/page-locks/page-lock-check.ts,
// which the lock checks import without loading this module; re-exported
// here for this module's callers.
export { PROTECTED_LOCKED, PROTECTED_TOKEN, spaceUnlocked, unlockedUntil };
// The space's protection password and the checks for pages going into
// another space live in ./protected-move.ts, which the record pages and
// the sub-space emptying import without loading this module; re-exported
// here for this module's callers.
import { spaceProtection } from "./protected-move";
export { requireProtectedMovable, requireProtectionIn, spaceProtection } from "./protected-move";
// The protected pages of a workspace and their trees live in
// ./protected-tree.ts, which ./page-locks.ts imports without loading this
// module; re-exported here for this module's callers.
export { anyProtected, lockedProtectedRoots, protectedRoots, protectedTreeIds, withDescendants };

export const PROTECT_UNLOCK_MS = 15 * 60_000;
// Renewed at most once a minute while the person keeps opening the pages.
const RENEW_AFTER_MS = 60_000;
const BURST = 5,
  BURST_MS = 5 * 60_000,
  PER_DAY = 20,
  DAY_MS = 86_400_000;

export const PROTECTION_RESET_STEP_UP = "Bitte bestätige das Zurücksetzen des Schutzpassworts zur Sicherheit noch einmal.";
export const PROTECTION_SESSION_ONLY = "Entsperren geht nur im Browser oder in der App, nicht mit einem API-Token.";
export const NO_PROTECTION_PASSWORD = "Dieser Bereich hat kein Schutzpasswort.";
export const PROTECTED_NO_TEMPLATE = "Eine geschützte Seite lässt sich nicht als Vorlage speichern.";

export const protectionPasswordSchema = z
  .string()
  .min(8, "Das Schutzpasswort hat mindestens 8 Zeichen.")
  .max(200, "Das Schutzpasswort hat höchstens 200 Zeichen.");

function passwordHash(password: string, salt = randomBytes(16).toString("hex")) {
  return `${salt}:${scryptSync(password.normalize("NFC"), salt, 32).toString("hex")}`;
}
function checkPassword(stored: string, password: string) {
  const [salt, expected] = stored.split(":");
  if (!salt || !expected) return false;
  const actual = scryptSync(password.normalize("NFC"), salt, 32);
  const wanted = Buffer.from(expected, "hex");
  return wanted.length === actual.length && timingSafeEqual(actual, wanted);
}

// ---- Who may do what ----

const workspaceOwner = async (user: Identity, workspaceId: string) =>
  (await memberRole(user, workspaceId)) === "owner" && !(await isGuest(user, workspaceId));
// Sets, changes and removes the password: who manages the space (its owner,
// owners of spaces above it, workspace owners – modules/workspaces/space-manage.ts).
export async function mayManageProtection(user: Identity, space: Space) {
  if (user.apiScope) return false;
  // Loaded when needed, as before: the manage check
  // (modules/workspaces/space-manage.ts) is not loaded with this module.
  const { canManageSpace } = await import("@/modules/workspaces/space-manage");
  return await canManageSpace(user, space);
}
// Removes a password nobody knows any more (a reset): workspace owners,
// confirmed once more (modules/auth/step-up.ts).
export async function mayResetProtection(user: Identity, space: Pick<Space, "workspace_id">) {
  return !user.apiScope && (await workspaceOwner(user, space.workspace_id));
}
async function spaceRow(spaceId: string) {
  // Raw: read as a Space.
  const space = await one<Space>("SELECT * FROM spaces WHERE id=?", spaceId);
  if (!space) throw new HttpError(404, "Bereich nicht gefunden.");
  return space;
}

// ---- Unlocking ----

async function unlockFor(user: Identity, spaceId: string, now = Date.now()) {
  if (!user.unlockKey || user.apiScope) throw new HttpError(403, PROTECTION_SESSION_ONLY);
  await orm.delete(spaceUnlocksTable).where(lt(spaceUnlocksTable.until, now));
  await orm
    .insert(spaceUnlocksTable)
    .values({ session_key: user.unlockKey, space_id: spaceId, user_id: user.id, until: now + PROTECT_UNLOCK_MS })
    .onConflictDoUpdate({
      target: [spaceUnlocksTable.session_key, spaceUnlocksTable.space_id],
      set: { until: sql`excluded.until`, user_id: sql`excluded.user_id` },
    });
  return now + PROTECT_UNLOCK_MS;
}
// Opening a protected page keeps the space unlocked: the 15 minutes count
// from the last time (at most one write a minute). Best effort – a refusal
// to write (a read-only instance) leaves the unlock as it is.
export async function renewUnlock(user: Identity, spaceId: string, now = Date.now()) {
  if (user.apiScope || !user.unlockKey) return;
  try {
    await orm
      .update(spaceUnlocksTable)
      .set({ until: now + PROTECT_UNLOCK_MS })
      .where(
        and(
          eq(spaceUnlocksTable.session_key, user.unlockKey),
          eq(spaceUnlocksTable.space_id, spaceId),
          eq(spaceUnlocksTable.user_id, user.id),
          gt(spaceUnlocksTable.until, now),
          lt(spaceUnlocksTable.until, now + PROTECT_UNLOCK_MS - RENEW_AFTER_MS),
        ),
      );
  } catch {}
}
// Writing on a protected page (a command checked with write() in
// modules/api/api.ts) counts as activity too – not the timed refreshes and live
// streams, so an open tab alone does not keep the space open.
export async function renewWhileEditing(user: Identity, page: Pick<Page, "id">) {
  if (user.apiScope || !user.unlockKey || !(await anyProtected())) return;
  const root = await protectingRoot(page.id);
  if (root) await renewUnlock(user, root.space_id);
}
// Unlocking opens nothing by itself – each page still needs its role – but
// only who may read the space, or at least one of its protected pages (one
// shared with them from a space they cannot see), may try its password.
// Anyone else hears the same as for a space that does not exist, so
// neither the space nor its password can be probed.
async function requireReader(user: Identity, space: Space) {
  const missing = new HttpError(404, "Bereich nicht gefunden.");
  if (space.deleted_at || !(await memberRole(user, space.workspace_id))) throw missing;
  if (await spaceRole(user, space)) return;
  // Raw: read as a Page.
  for (const page of await all<Page>("SELECT * FROM pages WHERE space_id=? AND protected_at IS NOT NULL AND deleted_at IS NULL", space.id))
    if (await pageRole(user, page)) return;
  throw missing;
}
// The counter of a person's attempts at a space's password; also the lock
// the command takes for them (modules/api/api.ts KEEPS_REFUSALS). The same form as
// the journal PIN's (modules/journal/journal-extras.ts pinAttemptKey), so the day's
// count survives the pruning of sign-in failures (modules/auth/local-auth.ts).
export const protectionAttemptKey = (user: Pick<Identity, "id">, spaceId: string) => `pin:${user.id}:${spaceId}`;
// A password entered for a space, under the limits. Runs inside the
// command's transaction: parallel attempts take turns (lockFor), a wrong
// one is refused with refuseKeeping so its failure row and the alert stay.
async function checkAttempt(user: Identity, space: Space, stored: string, password: string, wrong: string, now = Date.now()) {
  const key = protectionAttemptKey(user, space.id);
  await lockFor(key);
  await orm.delete(loginFailuresTable).where(and(eq(loginFailuresTable.key, key), lt(loginFailuresTable.at, now - DAY_MS)));
  if ((await failuresSince(key, DAY_MS, now)) >= PER_DAY)
    throw new HttpError(429, "Zu viele Versuche für heute. Bitte morgen erneut versuchen.");
  const burst = await failuresSince(key, BURST_MS, now);
  if (burst >= BURST) throw new HttpError(429, "Zu viele Versuche. Warte ein paar Minuten.");
  if (checkPassword(stored, password)) {
    await orm.delete(loginFailuresTable).where(eq(loginFailuresTable.key, key));
    return;
  }
  // Raw: refuseKeeping takes the statements as text.
  await refuseKeeping(
    new HttpError(403, wrong),
    ["INSERT INTO login_failures(key,at) VALUES(?,?)", key, now],
    ...(burst + 1 === BURST ? await attemptsAlert(user, space) : []),
  );
}
// Who manages the space hears when someone keeps entering a wrong password
// (once per burst; their own typos stay quiet): the space's owner and who
// set the password.
async function managersToTell(space: Space, except: string) {
  const protection = await spaceProtection(space.id);
  const ids = [...new Set([space.owner_id, protection?.set_by].filter((v): v is string => !!v && v !== except))];
  const out: string[] = [];
  for (const userId of ids)
    if ((await orm.select({ one: sql`1` }).from(usersTable).where(and(eq(usersTable.id, userId), eq(usersTable.disabled, 0))).limit(1)).length) out.push(userId);
  return out;
}
async function firstProtectedPage(spaceId: string) {
  const [page] = await orm
    .select({ id: pagesTable.id })
    .from(pagesTable)
    .where(and(eq(pagesTable.space_id, spaceId), protectedPages()))
    .orderBy(asc(pagesTable.id))
    .limit(1);
  return page?.id ?? null;
}
// Raw: refuseKeeping (checkAttempt) takes the statements as text.
async function attemptsAlert(user: Identity, space: Space): Promise<[string, ...(string | null)[]][]> {
  const pageId = await firstProtectedPage(space.id);
  return (await managersToTell(space, user.id)).map((to) => [
    "INSERT INTO notifications(id,user_id,body,page_id,kind) VALUES(?,?,?,?,'security')",
    id(),
    to,
    ct(
      `${user.name} hat mehrmals ein falsches Schutzpasswort für den Bereich „${space.name}“ eingegeben`,
      `${user.name} entered a wrong protection password for the space “${space.name}” several times`,
    ),
    pageId,
  ]);
}
export async function unlockSpace(user: Identity, spaceId: string, password: string, now = Date.now()) {
  if (!user.unlockKey || user.apiScope) throw new HttpError(403, PROTECTION_SESSION_ONLY);
  const space = await spaceRow(spaceId);
  await requireReader(user, space);
  const protection = await spaceProtection(space.id);
  if (!protection) throw new HttpError(409, NO_PROTECTION_PASSWORD);
  await checkAttempt(user, space, protection.hash, password, "Das Schutzpasswort stimmt nicht.", now);
  return { until: await unlockFor(user, space.id, now) };
}
// After the person confirmed with one of their passkeys (with user
// verification: Face ID, Touch ID, Windows Hello, the device PIN; checked
// in modules/auth/local-auth.ts passkeyUnlock).
export async function unlockSpaceWithPasskey(user: Identity, spaceId: string, now = Date.now()) {
  if (!user.unlockKey || user.apiScope) throw new HttpError(403, PROTECTION_SESSION_ONLY);
  const space = await spaceRow(spaceId);
  await requireReader(user, space);
  if (!(await spaceProtection(space.id))) throw new HttpError(409, NO_PROTECTION_PASSWORD);
  return { until: await unlockFor(user, space.id, now) };
}
// "Sperren": this session's unlock of the space (or of all spaces) ends.
export async function lockSpaceNow(user: Identity, spaceId: string | null) {
  if (!user.unlockKey) return;
  const spaces = spaceId
    ? [spaceId]
    : (await orm.select({ space_id: spaceUnlocksTable.space_id }).from(spaceUnlocksTable).where(eq(spaceUnlocksTable.session_key, user.unlockKey))).map((r) => r.space_id);
  if (spaceId) await orm.delete(spaceUnlocksTable).where(and(eq(spaceUnlocksTable.session_key, user.unlockKey), eq(spaceUnlocksTable.space_id, spaceId)));
  else await orm.delete(spaceUnlocksTable).where(eq(spaceUnlocksTable.session_key, user.unlockKey));
  // Its live streams of the space's pages close at once (modules/page-locks/unlock-streams.ts).
  closeUnlockedStreams(user.unlockKey, spaceId);
  await signalLocked(spaces);
}
// Pages without a live stream of their own – a database, a record's page
// – learn of a lock through the workspace's live signal: the tabs that
// have one of the spaces' protected pages open fetch it again and get the
// lock screen (modules/workspaces/workspace-live.ts, modules/ui/ui/use-workspace-signals.ts).
// Locked in another tab with BroadcastChannel, on another device or through
// the API alike.
async function signalLocked(spaceIds: string[]) {
  if (!spaceIds.length) return;
  const roots = (await orm.select({ id: pagesTable.id }).from(pagesTable).where(and(inArray(pagesTable.space_id, spaceIds), protectedPages()))).map((r) => r.id);
  if (roots.length) pagesChanged(await withDescendants(roots));
}

// ---- The space's password ----

export async function protectionStatus(user: Identity, spaceId: string) {
  const space = await spaceRow(spaceId);
  if (!(await spaceRole(user, space))) throw new HttpError(403, "Keine Berechtigung für diesen Bereich.");
  const protection = await spaceProtection(space.id);
  const setBy = protection?.set_by
    ? (await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, protection.set_by)).limit(1))[0]
    : undefined;
  return {
    set: !!protection,
    setBy: setBy?.name ?? null,
    setAt: protection ? Number(protection.set_at) : null,
    pages: Number(
      (await orm.select({ n: count() }).from(pagesTable).where(and(eq(pagesTable.space_id, space.id), protectedPages(), isNull(pagesTable.deleted_at))))[0]?.n || 0,
    ),
    manage: await mayManageProtection(user, space),
    reset: !!protection && (await mayResetProtection(user, space)),
    unlockedUntil: await unlockedUntil(user, space.id),
  };
}
// Sets (`next`), changes (`next` and `current`) or removes (`next` null
// and `current`) the space's password; a workspace owner removes one
// nobody knows without `current` (a reset, confirmed with stepUp). Removing
// it opens every protected page of the space again (their mark goes).
export async function setSpaceProtection(user: Identity, spaceId: string, next: string | null, current?: string) {
  const space = await spaceRow(spaceId);
  if (!(await mayManageProtection(user, space)))
    throw new HttpError(403, "Das Schutzpasswort setzen nur, wer den Bereich verwaltet.");
  if (space.deleted_at) throw new HttpError(409, "Der Bereich liegt im Papierkorb.");
  const protection = await spaceProtection(space.id);
  if (next !== null) next = protectionPasswordSchema.parse(next);
  const reset = !!protection && next === null && !current && (await mayResetProtection(user, space));
  if (protection && !reset) await checkAttempt(user, space, protection.hash, current || "", "Das bisherige Schutzpasswort stimmt nicht.");
  if (reset && !user.stepUp) throw new HttpError(403, PROTECTION_RESET_STEP_UP);
  if (!protection && next === null) return { set: false, unprotected: 0 };
  // Face ID in the app (modules/auth/app-unlock.ts) was set up with the old password.
  await dropAppUnlockTarget({ kind: "space", id: space.id });
  let unprotected = 0;
  if (next === null) {
    if (reset) {
      await audit(user.id, "protection.reset", space.id, space.name.slice(0, 200));
      const pageId = await firstProtectedPage(space.id);
      for (const to of await managersToTell(space, user.id))
        await orm.insert(notificationsTable).values({
          id: id(),
          user_id: to,
          body: ct(
            `${user.name} hat das Schutzpasswort des Bereichs „${space.name}“ zurückgesetzt – seine geschützten Seiten sind wieder offen`,
            `${user.name} reset the protection password of the space “${space.name}” – its protected pages are open again`,
          ),
          page_id: pageId,
          kind: "security",
        });
    } else await audit(user.id, "protection.remove", space.id, space.name.slice(0, 200));
    unprotected = await changes(orm.update(pagesTable).set({ protected_at: null }).where(and(eq(pagesTable.space_id, space.id), protectedPages())));
    await orm.delete(spaceProtectionTable).where(eq(spaceProtectionTable.space_id, space.id));
    await orm.delete(spaceUnlocksTable).where(eq(spaceUnlocksTable.space_id, space.id));
    if (unprotected) await markSpaceDirty(space.id);
    return { set: false, unprotected: Number(unprotected) };
  }
  await orm
    .insert(spaceProtectionTable)
    .values({ space_id: space.id, hash: passwordHash(next), set_by: user.id, set_at: Date.now() })
    .onConflictDoUpdate({
      target: spaceProtectionTable.space_id,
      set: { hash: sql`excluded.hash`, set_by: sql`excluded.set_by`, set_at: sql`excluded.set_at` },
    });
  await audit(user.id, protection ? "protection.change" : "protection.set", space.id, space.name.slice(0, 200));
  // A new password: every other session locks again (their live streams
  // close); this one is open.
  await orm.delete(spaceUnlocksTable).where(eq(spaceUnlocksTable.space_id, space.id));
  closeUnlockedStreams(null, space.id);
  if (user.unlockKey) await unlockFor(user, space.id);
  await signalLocked([space.id]);
  return { set: true, unprotected: 0 };
}

// ---- Marking pages ----

// The search index drops (or takes back) the content of the tree: pages,
// records, comments, text comments and files (modules/search/search-index.ts).
async function markTreeDirty(rootId: string) {
  await run(`${TREE} INSERT INTO search_dirty SELECT id,'' FROM tree WHERE true ON CONFLICT DO NOTHING`, rootId);
  await run(`${TREE} INSERT INTO search_dirty SELECT page_id,id FROM rows WHERE page_id IN (SELECT id FROM tree) ON CONFLICT DO NOTHING`, rootId);
  await run(`${TREE} INSERT INTO search_dirty SELECT page_id,'c:'||id FROM comments WHERE page_id IN (SELECT id FROM tree) ON CONFLICT DO NOTHING`, rootId);
  await run(
    `${TREE} INSERT INTO search_dirty SELECT t.page_id,'m:'||m.id FROM inline_messages m JOIN inline_threads t ON t.id=m.thread_id WHERE t.page_id IN (SELECT id FROM tree) ON CONFLICT DO NOTHING`,
    rootId,
  );
  await run(`${TREE} INSERT INTO search_dirty SELECT page_id,'f:'||id FROM files WHERE page_id IN (SELECT id FROM tree) ON CONFLICT DO NOTHING`, rootId);
  // The AI's meaning search embeds them again – or drops them (modules/ai/semantic.ts).
  await run(`${TREE} INSERT INTO ai_embed_dirty(page_id,row_id) SELECT id,'' FROM tree WHERE true ON CONFLICT DO NOTHING`, rootId);
}
async function markSpaceDirty(spaceId: string) {
  for (const page of await orm.select({ id: pagesTable.id }).from(pagesTable).where(and(eq(pagesTable.space_id, spaceId), isNull(pagesTable.parent_id))))
    await markTreeDirty(page.id);
}
// Marks the page "Geschützt" (on) or takes the mark away (off). Marking
// needs the space's password to exist and ends every public way in (share
// links, publications, public forms – like a journal PIN); taking it away
// needs the space unlocked in this session. `revokePublicAccess` is the
// journal's (modules/journal/journal-extras.ts), which this layer cannot
// import: modules/api/api.ts, the only caller, passes it.
export async function setPageProtected(
  user: Identity,
  page: Page,
  on: boolean,
  revokePublicAccess: (user: Identity, page: Page, action: string) => Promise<number>,
) {
  if (user.apiScope) throw new HttpError(403, PROTECTION_SESSION_ONLY);
  const role = await pageRole(user, page);
  if (role !== "editor" && role !== "owner") throw new HttpError(403, "Keine Berechtigung für diese Seite.");
  if (!PROTECTABLE_KINDS.includes(page.kind))
    throw new HttpError(400, "Diese Art von Seite lässt sich nicht schützen.");
  if (on) {
    if (page.protected_at) return { protected: true, revoked: 0 };
    if (!(await spaceProtection(page.space_id)))
      throw new HttpError(409, "Lege zuerst in den Einstellungen des Bereichs ein Schutzpasswort fest.");
    await orm.update(pagesTable).set({ protected_at: nowText() }).where(eq(pagesTable.id, page.id));
    await audit(user.id, "page.protect", page.id, (page.title || "").slice(0, 200));
    const revoked = await revokePublicAccess(user, page, "protection.revoke");
    await markTreeDirty(page.id);
    return { protected: true, revoked };
  }
  if (!page.protected_at) {
    if (page.parent_id && await underProtection(page.parent_id)) throw new HttpError(409, "Diese Seite ist über eine übergeordnete Seite geschützt.");
    return { protected: false, revoked: 0 };
  }
  if (!(await spaceUnlocked(user, page.space_id)))
    throw new HttpError(423, "Entsperre zuerst den Bereich, um den Schutz aufzuheben.");
  await orm.update(pagesTable).set({ protected_at: null }).where(eq(pagesTable.id, page.id));
  await audit(user.id, "page.unprotect", page.id, (page.title || "").slice(0, 200));
  await markTreeDirty(page.id);
  return { protected: false, revoked: 0 };
}
// ---- Moving and copying ----

// After copying pages (modules/documents/page-tree.ts duplicatePages; the copier has
// unlocked every source): the copies of protected pages are protected too.
// Copied into a space without a password (a duplicated space), that space
// takes the source space's password, so the copies open as the originals.
export async function keepProtection(sources: Pick<Page, "id" | "space_id" | "protected_at">[], copies: Map<string, string>, spaceId: string) {
  const marked = sources.filter((p) => p.protected_at && copies.has(p.id));
  if (!marked.length) return;
  if (!(await spaceProtection(spaceId))) {
    const from = await spaceProtection(marked[0].space_id);
    if (from)
      await orm
        .insert(spaceProtectionTable)
        .values({ space_id: spaceId, hash: from.hash, set_by: from.set_by, set_at: Date.now() })
        .onConflictDoNothing({ target: spaceProtectionTable.space_id });
  }
  for (const page of marked) await orm.update(pagesTable).set({ protected_at: nowText() }).where(eq(pagesTable.id, copies.get(page.id)!));
  // The copies' content entered the search index as plain pages.
  for (const page of marked) await markTreeDirty(copies.get(page.id)!);
}
// After a move: the search index drops (or takes back) the content of the
// moved pages when they came under protection (or left it).
export async function reindexIfShielded(pageId: string, wasShielded: boolean) {
  if (wasShielded || (await underProtection(pageId)) || (await one(`${TREE} SELECT 1 FROM pages WHERE id IN (SELECT id FROM tree) AND protected_at IS NOT NULL LIMIT 1`, pageId)))
    await markTreeDirty(pageId);
}

// ---- For the page ----

// What the lock screen of a protected page needs: the space, whether it
// has a password (a page marked in a space whose password went stays shut
// until one is set again), whether the person has a passkey to unlock with,
// and whether they may reset the password.
export async function protectedLockInfo(user: Identity, spaceId: string) {
  // Raw: read as a Space.
  const space = await one<Space>("SELECT * FROM spaces WHERE id=?", spaceId);
  const protection = await spaceProtection(spaceId);
  return {
    spaceId,
    spaceName: space?.name ?? "",
    password: !!protection,
    passkey: !user.apiScope && (await orm.select({ one: sql`1` }).from(passkeysTable).where(eq(passkeysTable.user_id, user.id)).limit(1)).length > 0,
    // Face ID, Touch ID or the fingerprint in the app (modules/auth/app-unlock.ts).
    appUnlock: await appUnlockInfo(user, { kind: "space", id: spaceId }, !!protection),
    canReset: !!space && !!protection && (await mayResetProtection(user, space)),
    canManage: !!space && (await mayManageProtection(user, space)),
  };
}
// The routes below /api/pages/{id}/… (records, files, notebook, study,
// shares …): nothing of a protected page while its space is locked for
// this session – a safety net besides each route's own check.
export async function requireOpenProtected(user: Identity, pageId: string) {
  if (!z.uuid().safeParse(pageId).success || !(await anyProtected())) return;
  const root = await protectingRoot(pageId);
  if (root && !(await spaceUnlocked(user, root.space_id))) throw new HttpError(423, user.apiScope ? PROTECTED_TOKEN : PROTECTED_LOCKED);
}
// What a live stream of the page (its document, a record's, the board's
// cursors) depends on: the session's unlock of the protecting space – the
// stream closes when it ends (modules/page-locks/unlock-streams.ts). null: the page is
// not protected.
export async function streamProtection(user: Identity, pageId: string) {
  if (!(await anyProtected())) return null;
  const root = await protectingRoot(pageId);
  if (!root) return null;
  return {
    unlockKey: user.unlockKey || "",
    spaceId: root.space_id,
    until: (await unlockedUntil(user, root.space_id)) ?? 0,
    recheck: async () => await unlockedUntil(user, root.space_id),
  };
}
// Whether answers about the page must not be kept in the offline copy of
// the service worker (public/sw.js: X-Flowplan-No-Copy).
export async function noOfflineCopy(pageId: string) {
  return z.uuid().safeParse(pageId).success && (await anyProtected()) && !!(await protectingRoot(pageId));
}
// An open protected page: its space and until when it stays unlocked;
// opening it (`renew`) counts as activity.
export async function openProtection(user: Identity, page: Pick<Page, "id" | "protected_at" | "parent_id">, renew: boolean) {
  if (!page.protected_at && !page.parent_id) return null;
  const root = await protectingRoot(page.id);
  if (!root) return null;
  if (renew) await renewUnlock(user, root.space_id);
  return { spaceId: root.space_id, rootId: root.id, until: await unlockedUntil(user, root.space_id) };
}
