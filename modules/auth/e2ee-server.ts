// End-to-end encrypted spaces, server side (docs/e2ee-design.md). The
// server stores and relays what the browsers encrypted – public keys,
// wrapped private keys, sealed space keys, encrypted Yjs updates, snapshots,
// titles and files – and never holds a key that opens any of it. Its job is
// access control, ordering, and refusing every path that would put
// plaintext of an encrypted page on the server (HTML, search, AI, exports,
// share links, publications, webhooks with content, MCP). The triggers in
// modules/platform/db.ts catch what a forgotten code path might still try.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, asc, count as countRows, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { all, audit, one, nowText, lockFor, lockMembership } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { e2eeIdentitiesTable } from "@/modules/auth/db-schema/e2ee-identities";
import { e2eeSnapshotsTable } from "@/modules/auth/db-schema/e2ee-snapshots";
import { e2eeSpaceKeysTable } from "@/modules/auth/db-schema/e2ee-space-keys";
import { e2eeUpdatesTable } from "@/modules/auth/db-schema/e2ee-updates";
import { filesTable } from "@/modules/platform/db-schema/files";
import { grantsTable } from "@/modules/platform/db-schema/grants";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { HttpError } from "@/modules/platform/http-error";
import { memberRole, pageRole, requirePage, spaceRole } from "@/modules/workspaces/permissions";
import { canManageSpace } from "@/modules/workspaces/space-manage";
import { encryptedSpace, isEncryptedPage, type SpaceFlags } from "@/modules/workspaces/encrypted-space";
import { authHooks } from "./auth-hooks";
import { documentKey } from "@/modules/shared/live-key";
import type { Identity, Page, Space } from "@/modules/shared/types";
import { ENCRYPTED_TITLE } from "./e2ee";
import { filterAsync, mapAsync } from "@/modules/shared/each-async";

export { ENCRYPTED_TITLE };
// What is encrypted (encryptedSpace, isEncryptedPage, SpaceFlags) and what a
// webhook payload may say of such a page (metadataOnly) live in
// modules/workspaces/encrypted-space.ts, which the sharing code and the
// notification senders import without loading this module; re-exported here
// for this module's callers.
export { encryptedSpace, isEncryptedPage, metadataOnly, type SpaceFlags } from "@/modules/workspaces/encrypted-space";
// encryptedPageIds lives in modules/workspaces/e2ee-encrypted.ts (the lock checks there
// need it below auth); its callers import it from there.
export const PLAINTEXT_REFUSED = "Für verschlüsselte Seiten nicht verfügbar.";
export const E2EE_GENERATION = "e2ee";
const MAX_UPDATE = 8_000_000;

const uuid = z.string().uuid();
const b64 = (max: number) => z.string().max(max).regex(/^[A-Za-z0-9+/]*={0,2}$/);
const passphraseWrap = z
  .object({
    alg: z.literal("PBKDF2-SHA256/AES-256-GCM"),
    v: z.number().int().min(1).max(10),
    salt: b64(64),
    iterations: z.number().int().min(600_000).max(10_000_000),
    iv: b64(32),
    ct: b64(512),
  })
  .strict();
const recoveryWrap = z
  .object({ alg: z.literal("HKDF-SHA256/AES-256-GCM"), v: z.number().int().min(1).max(10), salt: b64(64), iv: b64(32), ct: b64(512) })
  .strict();
export const sealedKey = z
  .object({
    alg: z.literal("X25519-HKDF-SHA256/AES-256-GCM"),
    v: z.number().int().min(1).max(10),
    epk: b64(64),
    salt: b64(64),
    iv: b64(32),
    ct: b64(128),
  })
  .strict();
const publicKey = b64(64).refine((value) => Buffer.from(value, "base64").length === 32, "Ungültiger Schlüssel.");
const cipherData = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/);
const titleCipher = z
  .string()
  .max(8000)
  .refine((value) => {
    try {
      const parsed: { v?: unknown; d?: unknown } = JSON.parse(value);
      return Number.isInteger(parsed.v) && cipherData.safeParse(parsed.d).success && Object.keys(parsed).length === 2;
    } catch {
      return false;
    }
  }, "Ungültige Eingabe.");

// ---- What is encrypted ----

// For every route that hands out or takes content as plaintext.
export async function requirePlaintext(page: Pick<Page, "space_id"> | null | undefined) {
  if (await isEncryptedPage(page)) throw new HttpError(409, PLAINTEXT_REFUSED);
}
export async function requirePlaintextSpace(space: Pick<Space, "id"> | null | undefined) {
  if (space && await encryptedSpace(space.id)) throw new HttpError(409, PLAINTEXT_REFUSED);
}

// ---- The command guard: runs before every command ----

// What a command may do with a page or space of an encrypted space. All
// other commands naming one are refused – the allow-list keeps new features
// out of encrypted spaces until they are made to work without plaintext.
const ALLOWED = new Set([
  "page.create",
  "page.update",
  "page.delete",
  "page.restore",
  "page.archive",
  "page.unarchive",
  "page.purge",
  "page.move",
  "pages.bulk",
  "favorite",
  "favorite.today",
  // A link to collect files of a folder that was there before (#1661) works
  // no more; it can still be taken away.
  "collect.delete",
  "page.follow",
  "page.owner",
  "page.review",
  "space.update",
  "space.delete",
  "space.restore",
  "space.purge",
  "e2ee.append",
  "e2ee.compact",
  "e2ee.title",
  // Files of folders (#1662, modules/encrypted-folders/e2ee-folders.ts).
  "e2ee.file.meta",
  "e2ee.file.move",
  "e2ee.member.add",
  "e2ee.member.remove",
  "e2ee.rotate",
  "notification.read",
  "notification.mark",
  "notification.delete",
  "notification.bulk",
  // Chat (#951): the name only as ciphertext (modules/chat/chat.ts createChannel).
  "chat.channel.create",
]);
const commandId = z.string().max(100);
const bulkPageId = z.string();
const PAGE_KEYS = ["pageId", "targetId", "parentId", "resourceId", "journalId", "sourcePageId", "targetPageId", "databaseId", "rootId"];
const SPACE_KEYS = ["spaceId", "resourceId", "targetSpaceId"];
export async function guardEncryptedCommand(action: string, b: Parameters<CommandRunner>[1]) {
  const ids = (keys: string[]) => keys.map((key) => b[key]).filter((value): value is string => value !== undefined && commandId.safeParse(value).success);
  const pageIds = [...ids(PAGE_KEYS), ...(Array.isArray(b.pageIds) ? b.pageIds.filter((v): v is string => bulkPageId.safeParse(v).success) : [])];
  // One read per 500 pages, not one per page (pages.bulk names up to 1000).
  const spaceOf = new Map<string, string | null>();
  const unique = [...new Set(pageIds)];
  for (let i = 0; i < unique.length; i += 500)
    for (const page of await orm.select({ id: pagesTable.id, space_id: pagesTable.space_id }).from(pagesTable).where(inArray(pagesTable.id, unique.slice(i, i + 500))))
      spaceOf.set(page.id, page.space_id);
  const touched = pageIds.flatMap((pid) => {
    const sid = spaceOf.get(pid);
    return sid === undefined ? [] : [sid];
  });
  for (const sid of ids(SPACE_KEYS))
    if ((await orm.select({ one: sql`1` }).from(spacesTable).where(eq(spacesTable.id, sid)).limit(1)).length) touched.push(sid);
  const encrypted = (await mapAsync(touched, async (sid) => await encryptedSpace(sid))).filter((s): s is SpaceFlags => !!s);
  if (!encrypted.length) return;
  if (!ALLOWED.has(action)) throw new HttpError(409, PLAINTEXT_REFUSED);
  // Everything one command touches stays inside the same encrypted space:
  // its key does not open another space, and plaintext pages never move in.
  if (new Set(touched).size > 1)
    throw new HttpError(409, "Seiten lassen sich nicht in einen verschlüsselten Bereich hinein oder aus ihm heraus verschieben.");
  const space = encrypted[0];
  if (action === "pages.bulk" && b.operation === "duplicate") throw new HttpError(409, PLAINTEXT_REFUSED);
  if (action === "space.update" && !b.private) throw new HttpError(409, "Ein verschlüsselter Bereich bleibt privat.");
  if (action === "page.create") {
    if (!["document", "folder"].includes(String(b.kind ?? "document")))
      throw new HttpError(409, "Verschlüsselte Bereiche enthalten nur Dokumente und Ordner (Datenbanken folgen später).");
    if (b.templateId || b.starterTemplate || b.aiDatabase !== undefined) throw new HttpError(409, PLAINTEXT_REFUSED);
    // The plain title never reaches the database, not even for a moment.
    if (space.encrypt_titles && b.title !== ENCRYPTED_TITLE) throw new HttpError(409, "In diesem Bereich sind Titel verschlüsselt.");
  }
  if (action === "page.update") {
    const patch: { cover?: unknown; cover_position?: unknown; title?: unknown } = b.patch ?? {};
    if (patch.cover !== undefined || patch.cover_position !== undefined) throw new HttpError(409, PLAINTEXT_REFUSED);
    if (space.encrypt_titles && patch.title !== undefined && patch.title !== ENCRYPTED_TITLE)
      throw new HttpError(409, "In diesem Bereich sind Titel verschlüsselt.");
  }
}

// ---- Identities ----

type IdentityRow = { user_id: string; public_key: string; wrapped_private: string; recovery_wrapped: string; version: number };
const ei = e2eeIdentitiesTable, sk = e2eeSpaceKeysTable, eu = e2eeUpdatesTable, es = e2eeSnapshotsTable;
const identityRow = async (userId: string): Promise<IdentityRow | undefined> =>
  (
    await orm
      .select({ user_id: ei.user_id, public_key: ei.public_key, wrapped_private: ei.wrapped_private, recovery_wrapped: ei.recovery_wrapped, version: ei.version })
      .from(ei)
      .where(eq(ei.user_id, userId))
      .limit(1)
  )[0];
const hasIdentity = async (userId: string) => !!(await orm.select({ one: sql`1` }).from(ei).where(eq(ei.user_id, userId)).limit(1)).length;
const snapshotOf = async (pageId: string) =>
  (await orm.select({ upto: es.upto, key_version: es.key_version, data: es.data }).from(es).where(eq(es.page_id, pageId)).limit(1))[0];
// My sealed keys of a space, oldest first.
const myKeys = async (spaceId: string, userId: string) =>
  await orm
    .select({ key_version: sk.key_version, sealed: sk.sealed })
    .from(sk)
    .where(and(eq(sk.space_id, spaceId), eq(sk.user_id, userId)))
    .orderBy(asc(sk.key_version));
export async function identityOf(userId: string) {
  const row = await identityRow(userId);
  return row
    ? {
        publicKey: row.public_key,
        wrappedPrivate: JSON.parse(row.wrapped_private),
        recoveryWrapped: JSON.parse(row.recovery_wrapped),
        version: row.version,
      }
    : null;
}

async function requireIdentity(userId: string) {
  const identity = await identityRow(userId);
  if (!identity) throw new HttpError(409, "Zuerst die Verschlüsselung einrichten.");
  return identity;
}

// ---- Spaces and their keys ----

async function heldVersions(spaceId: string, userId: string) {
  return (await myKeys(spaceId, userId)).map((r) => r.key_version);
}
// Removing a member and merging accounts (modules/auth/account-merge.ts) take
// turns before they count who still holds a space's current key: neither
// drops the last copy.
export const lockKeyHolders = () => lockFor("e2ee:key-holders");
async function holders(spaceId: string, version: number) {
  return (await orm.select({ user_id: sk.user_id }).from(sk).where(and(eq(sk.space_id, spaceId), eq(sk.key_version, version)))).map((r) => r.user_id);
}
async function requireEncryptedSpace(user: Identity, spaceId: string) {
  const space = await encryptedSpace(spaceId);
  if (!space || space.deleted_at) throw new HttpError(404, "Bereich nicht gefunden.");
  if (!(await spaceRole(user, space))) throw new HttpError(403, "Kein Zugriff auf Bereich.");
  return space;
}
// A new space key decides what everyone writes with from then on: the
// space's managers renew it, writers only a renewal still pending after a
// member left or was removed.
async function mayRotate(user: Identity, space: SpaceFlags) {
  if (await canManageSpace(user, space)) return true;
  if (!space.rotate_pending) return false;
  const role = await spaceRole(user, space);
  return role === "editor" || role === "owner";
}
export async function requireHolder(user: Identity, space: SpaceFlags) {
  if (!(await heldVersions(space.id, user.id)).includes(space.key_version!))
    throw new HttpError(403, "Dir fehlt der Schlüssel dieses Bereichs. Ein Mitglied muss dich hinzufügen.");
}

const encryptedSpaceInput = z.object({ key: sealedKey, encryptTitles: z.boolean().optional() });

// Called by space.create right after the space row exists.
export async function makeSpaceEncrypted(user: Identity, spaceId: string, input: Parameters<typeof encryptedSpaceInput.parse>[0]) {
  const data = encryptedSpaceInput.parse(input);
  await requireIdentity(user.id);
  await orm
    .update(spacesTable)
    .set({ encrypted: 1, key_version: 1, encrypt_titles: data.encryptTitles ? 1 : 0, visibility: "private" })
    .where(eq(spacesTable.id, spaceId));
  await orm.insert(sk).values({ space_id: spaceId, user_id: user.id, key_version: 1, sealed: JSON.stringify(data.key), sealed_by: user.id, created_at: Date.now() });
  await audit(user.id, "e2ee.space", spaceId);
}

// Called by page.create for a page of an encrypted space.
export async function afterEncryptedPageCreate(pageId: string, input: Parameters<CommandRunner>[1]) {
  // Raw: a whole-row read of pages.
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  const space = await encryptedSpace(page?.space_id);
  if (!page || !space) return;
  if (space.encrypt_titles) {
    const cipher = input.titleCipher === undefined ? null : titleCipher.parse(input.titleCipher);
    if (cipher && JSON.parse(cipher).v !== space.key_version) throw new HttpError(409, "Der Schlüssel des Bereichs wurde erneuert. Bitte neu laden.");
    await orm.update(pagesTable).set({ title: ENCRYPTED_TITLE, title_cipher: cipher }).where(eq(pagesTable.id, pageId));
  }
}

// What the browser needs to open a space: my sealed keys, the members
// holding the current key (with public keys, for sealing a new one) and
// the people who could be added.
export async function spaceKeys(user: Identity, spaceId: string) {
  const space = await requireEncryptedSpace(user, spaceId);
  const current = space.key_version!;
  const u = usersTable, m = membersTable;
  const keyHolders = await orm
    .select({ id: u.id, name: u.name, public_key: ei.public_key })
    .from(sk)
    .innerJoin(u, eq(u.id, sk.user_id))
    .leftJoin(ei, eq(ei.user_id, u.id))
    .where(and(eq(sk.space_id, space.id), eq(sk.key_version, current)))
    .orderBy(asc(u.name));
  const holderIds = new Set(keyHolders.map((h) => h.id));
  const manage = await canManageSpace(user, space);
  return {
    spaceId: space.id,
    keyVersion: current,
    encryptTitles: !!space.encrypt_titles,
    rotatePending: !!space.rotate_pending,
    mayRotate: await mayRotate(user, space),
    manage,
    ownerId: space.owner_id,
    myKeys: (await myKeys(space.id, user.id)).map((k) => ({ version: k.key_version, sealed: JSON.parse(k.sealed) })),
    holders: keyHolders.map((h) => ({ userId: h.id, name: h.name, publicKey: h.public_key })),
    // Workspace members with a key pair who do not hold the key yet.
    candidates: manage
      ? (
          await orm
            .select({ id: u.id, name: u.name, email: u.email, public_key: ei.public_key })
            .from(m)
            .innerJoin(u, eq(u.id, m.user_id))
            .innerJoin(ei, eq(ei.user_id, u.id))
            .where(
              and(
                eq(m.workspace_id, space.workspace_id),
                eq(u.disabled, 0),
                sql`not exists ${orm
                  .select({ one: sql`1` })
                  .from(workspaceGuestsTable)
                  .where(and(eq(workspaceGuestsTable.workspace_id, m.workspace_id), eq(workspaceGuestsTable.user_id, u.id)))}`,
              ),
            )
            .orderBy(asc(u.name))
        )
          .filter((u) => !holderIds.has(u.id))
          .map((u) => ({ userId: u.id, name: u.name, email: u.email, publicKey: u.public_key }))
      : [],
    // Members without a key pair cannot be added yet.
    withoutKeys: manage
      ? (
          await orm
            .select({ id: u.id, name: u.name })
            .from(m)
            .innerJoin(u, eq(u.id, m.user_id))
            .where(
              and(eq(m.workspace_id, space.workspace_id), eq(u.disabled, 0), sql`not exists ${orm.select({ one: sql`1` }).from(ei).where(eq(ei.user_id, u.id))}`),
            )
            .orderBy(asc(u.name))
        ).map((u) => ({ userId: u.id, name: u.name }))
      : [],
  };
}

// ---- Document log ----

async function requireEncryptedDocument(user: Identity, pageId: string, write: boolean) {
  const page = await requirePage(user, pageId, write);
  const space = await encryptedSpace(page.space_id);
  if (!space) throw new HttpError(400, "Keine verschlüsselte Seite.");
  if (page.kind !== "document") throw new HttpError(400, "Kein Dokument.");
  if (write && page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  return { page, space };
}
const toB64 = (data: Uint8Array) => Buffer.from(data).toString("base64");

// The snapshot (when the reader is behind it) and every update after.
export async function documentLog(user: Identity, pageId: string, after: number) {
  const { page, space } = await requireEncryptedDocument(user, pageId, false);
  return await encryptedLog(page, space, after);
}
// The same for a reader whose access the caller checked (the emergency
// access of a trusted contact, modules/auth/emergency-access.ts): ciphertext only.
export async function encryptedLog(page: Page, space: SpaceFlags, after: number) {
  const snapshot = await snapshotOf(page.id);
  const fromSnapshot = !!snapshot && after < snapshot.upto;
  const start = fromSnapshot ? snapshot!.upto : after;
  const updates = await orm
    .select({ seq: eu.seq, key_version: eu.key_version, data: eu.data })
    .from(eu)
    .where(and(eq(eu.page_id, page.id), gt(eu.seq, start)))
    .orderBy(asc(eu.seq))
    .limit(5000);
  return {
    keyVersion: space.key_version,
    snapshot: fromSnapshot ? { upto: snapshot!.upto, version: snapshot!.key_version, data: toB64(snapshot!.data) } : null,
    updates: updates.map((u) => ({ seq: u.seq, version: u.key_version, data: toB64(u.data) })),
    // More than one answer holds: ask again from the last seq.
    more: updates.length === 5000,
    pending: (await orm.select({ n: countRows() }).from(eu).where(eq(eu.page_id, page.id)))[0].n,
  };
}

const updateCipher = b64(Math.ceil((MAX_UPDATE * 4) / 3) + 4);
function ciphertext(value: Parameters<typeof updateCipher.parse>[0]) {
  const text = updateCipher.parse(value);
  const data = Buffer.from(text, "base64");
  // Format byte, IV and GCM tag at least (modules/auth/e2ee.ts encryptContent).
  if (data.length < 29 || data[0] !== 1) throw new HttpError(400, "Ungültige Eingabe.");
  return data;
}

// ---- Commands ----

export const E2EE_KEYS_STEP_UP = "Bitte bestätige die Änderung deiner Schlüssel zur Sicherheit noch einmal.";

export async function e2eeCommand(user: Identity, action: string, b: Parameters<CommandRunner>[1], afterCommit: (() => void)[]) {
  switch (action) {
    case "e2ee.file.meta":
      return await authHooks().setEncryptedFileMeta(user, b, afterCommit);
    case "e2ee.file.move":
      return await authHooks().moveEncryptedFiles(user, b, afterCommit);
    case "e2ee.identity.setup": {
      if (user.apiScope || user.demo) throw new HttpError(403, "Nicht erlaubt.");
      const data = z.object({ publicKey, wrappedPrivate: passphraseWrap, recoveryWrapped: recoveryWrap }).parse(b);
      if (await hasIdentity(user.id)) throw new HttpError(409, "Die Verschlüsselung ist bereits eingerichtet.");
      await orm.insert(ei).values({
        user_id: user.id,
        public_key: data.publicKey,
        wrapped_private: JSON.stringify(data.wrappedPrivate),
        recovery_wrapped: JSON.stringify(data.recoveryWrapped),
        version: 1,
        created_at: Date.now(),
        updated_at: Date.now(),
      });
      await audit(user.id, "e2ee.identity.setup", user.id);
      return { ok: true };
    }
    // New passphrase or new recovery key: the key pair stays, only its wraps change.
    // Replacing or deleting the key material is confirmed once more, like
    // other sensitive steps (modules/auth/step-up.ts; POST /api/auth/e2ee-identity-update
    // and /api/auth/e2ee-identity-reset set stepUp).
    case "e2ee.identity.update": {
      if (user.apiScope) throw new HttpError(403, "Nicht erlaubt.");
      if (!user.stepUp) throw new HttpError(403, E2EE_KEYS_STEP_UP);
      const data = z
        .object({ version: z.number().int(), wrappedPrivate: passphraseWrap.optional(), recoveryWrapped: recoveryWrap.optional() })
        .parse(b);
      const current = await requireIdentity(user.id);
      if (current.version !== data.version) throw new HttpError(409, "Die Schlüssel wurden inzwischen geändert. Bitte neu laden.");
      await orm
        .update(ei)
        .set({
          wrapped_private: data.wrappedPrivate ? JSON.stringify(data.wrappedPrivate) : current.wrapped_private,
          recovery_wrapped: data.recoveryWrapped ? JSON.stringify(data.recoveryWrapped) : current.recovery_wrapped,
          version: sql`${ei.version} + 1`,
          updated_at: Date.now(),
        })
        .where(eq(ei.user_id, user.id));
      await audit(user.id, "e2ee.identity.update", user.id);
      return { ok: true };
    }
    // Passphrase and recovery key both lost: start over. The keys of every
    // space are gone for this person; a member has to add them again.
    case "e2ee.identity.reset": {
      if (user.apiScope) throw new HttpError(403, "Nicht erlaubt.");
      if (!user.stepUp) throw new HttpError(403, E2EE_KEYS_STEP_UP);
      await orm.delete(sk).where(eq(sk.user_id, user.id));
      await orm.delete(ei).where(eq(ei.user_id, user.id));
      await audit(user.id, "e2ee.identity.reset", user.id);
      return { ok: true };
    }
    case "e2ee.member.add": {
      const data = z
        .object({
          spaceId: uuid,
          userId: uuid,
          role: z.enum(["editor", "viewer"]).default("editor"),
          keys: z.array(z.object({ version: z.number().int().min(1), sealed: sealedKey })).min(1).max(1000),
        })
        .parse(b);
      const space = await requireEncryptedSpace(user, data.spaceId);
      // The grant is only for a member: not while they are being removed.
      await lockMembership(space.workspace_id);
      if (!(await canManageSpace(user, space))) throw new HttpError(403, "Nur Bereichs- oder Arbeitsbereichseigentümer dürfen Mitglieder hinzufügen.");
      await requireHolder(user, space);
      if (!(await memberRole({ ...user, id: data.userId }, space.workspace_id))) throw new HttpError(400, "Mitglied fehlt.");
      if (!(await hasIdentity(data.userId)))
        throw new HttpError(409, "Diese Person hat die Verschlüsselung noch nicht eingerichtet.");
      if ((await holders(space.id, space.key_version!)).includes(data.userId)) throw new HttpError(409, "Diese Person hat den Schlüssel bereits.");
      // Every key version I hold, so the new member reads older content too.
      const mine = await heldVersions(space.id, user.id);
      const given = [...new Set(data.keys.map((k) => k.version))].sort((a, b) => a - b);
      if (given.length !== data.keys.length || given.join() !== mine.join())
        throw new HttpError(409, "Die Schlüssel des Bereichs wurden inzwischen geändert. Bitte neu laden.");
      for (const key of data.keys)
        await orm
          .insert(sk)
          .values({ space_id: space.id, user_id: data.userId, key_version: key.version, sealed: JSON.stringify(key.sealed), sealed_by: user.id, created_at: Date.now() })
          .onConflictDoUpdate({ target: [sk.space_id, sk.user_id, sk.key_version], set: { sealed: sql`excluded.sealed`, sealed_by: sql`excluded.sealed_by` } });
      const g = grantsTable;
      if (space.owner_id !== data.userId)
        await orm
          .insert(g)
          .values({ resource_id: space.id, user_id: data.userId, group_id: "", role: data.role, resource_kind: "space", workspace_id: space.workspace_id })
          .onConflictDoUpdate({
            target: [g.resource_id, g.user_id, g.group_id],
            set: { role: sql`excluded.role`, resource_kind: sql`excluded.resource_kind`, workspace_id: sql`excluded.workspace_id` },
          });
      await audit(user.id, "e2ee.member.add", space.id, data.userId);
      return { ok: true };
    }
    // Removing a member (or leaving): their grant and sealed keys go, and
    // the space needs a new key before anything new is written
    // (e2ee.rotate, done right away by the remover's browser).
    case "e2ee.member.remove": {
      const data = z.object({ spaceId: uuid, userId: uuid }).parse(b);
      // First: owner and key version as left by a merge that held the lock.
      await lockKeyHolders();
      const space = await requireEncryptedSpace(user, data.spaceId);
      if (data.userId !== user.id && !(await canManageSpace(user, space)))
        throw new HttpError(403, "Nur Bereichs- oder Arbeitsbereichseigentümer dürfen Mitglieder entfernen.");
      if (data.userId === space.owner_id) throw new HttpError(409, "Die Eigentümerin oder der Eigentümer des Bereichs bleibt Mitglied.");
      const current = await holders(space.id, space.key_version!);
      if (current.includes(data.userId) && current.every((uid) => uid === data.userId))
        throw new HttpError(409, "Nur diese Person hat den Schlüssel des Bereichs – ohne sie ließe er sich nie mehr öffnen.");
      const g = grantsTable;
      await orm.delete(g).where(and(eq(g.resource_id, space.id), eq(g.user_id, data.userId), eq(g.group_id, "")));
      await orm.delete(sk).where(and(eq(sk.space_id, space.id), eq(sk.user_id, data.userId)));
      await orm.update(spacesTable).set({ rotate_pending: 1 }).where(eq(spacesTable.id, space.id));
      await audit(user.id, "e2ee.member.remove", space.id, data.userId);
      return { ok: true, rotate: true };
    }
    // A new space key for everyone who still holds the current one.
    case "e2ee.rotate": {
      const data = z
        .object({ spaceId: uuid, version: z.number().int().min(2), keys: z.array(z.object({ userId: uuid, sealed: sealedKey })).min(1).max(10000) })
        .parse(b);
      const space = await requireEncryptedSpace(user, data.spaceId);
      await requireHolder(user, space);
      if (!(await mayRotate(user, space))) throw new HttpError(403, "Den Schlüssel des Bereichs erneuern nur Bereichs- oder Arbeitsbereichseigentümer.");
      if (data.version !== space.key_version! + 1) throw new HttpError(409, "Der Schlüssel des Bereichs wurde inzwischen erneuert. Bitte neu laden.");
      const expected = (await filterAsync(await holders(space.id, space.key_version!), async (uid) => await spaceRole({ ...user, id: uid }, space)))
        .sort();
      const given = data.keys.map((k) => k.userId).sort();
      if (new Set(given).size !== given.length || given.join() !== expected.join())
        throw new HttpError(409, "Die Mitglieder des Bereichs haben sich geändert. Bitte neu laden.");
      for (const key of data.keys)
        await orm
          .insert(sk)
          .values({ space_id: space.id, user_id: key.userId, key_version: data.version, sealed: JSON.stringify(key.sealed), sealed_by: user.id, created_at: Date.now() });
      await orm.update(spacesTable).set({ key_version: data.version, rotate_pending: 0 }).where(eq(spacesTable.id, space.id));
      await audit(user.id, "e2ee.rotate", space.id, String(data.version));
      // The space's owner learns when someone else renewed its key.
      if (space.owner_id && space.owner_id !== user.id && (await one("SELECT 1 FROM users WHERE id=? AND disabled=0", space.owner_id)))
        await orm.insert(notificationsTable).values({
          id: randomUUID(),
          user_id: space.owner_id,
          body: `${user.name} hat den Schlüssel des verschlüsselten Bereichs „${space.name || "Ohne Titel"}“ erneuert`,
          kind: "security",
        });
      return { ok: true, keyVersion: data.version };
    }
    case "e2ee.append": {
      // Asked first: without the live channel's step nothing is appended (auth-hooks.ts).
      const hooks = authHooks();
      const pageId = uuid.parse(b.pageId);
      const version = z.number().int().parse(b.version);
      const { page, space } = await requireEncryptedDocument(user, pageId, true);
      await requireHolder(user, space);
      if (space.rotate_pending) throw new HttpError(409, "Der Schlüssel des Bereichs muss erneuert werden.");
      if (version !== space.key_version) throw new HttpError(409, "Der Schlüssel des Bereichs wurde erneuert. Bitte neu laden.");
      const data = ciphertext(b.data);
      const seq = Number(
        (await orm.insert(eu).values({ page_id: page.id, key_version: version, data, created_by: user.id, created_at: Date.now() }).returning({ seq: eu.seq }))[0].seq,
      );
      await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, page.id));
      const client = b.client === undefined ? undefined : commandId.safeParse(b.client).data;
      const encoded = data.toString("base64");
      afterCommit.push(() => hooks.publishEncryptedUpdate(documentKey(page.id, null, E2EE_GENERATION), { seq, version, data: encoded }, client));
      return { seq };
    }
    // Compaction: the encrypted full state up to `upto` replaces the
    // snapshot and the updates it contains.
    case "e2ee.compact": {
      const pageId = uuid.parse(b.pageId);
      const upto = z.number().int().min(1).parse(b.upto);
      const version = z.number().int().parse(b.version);
      const { page, space } = await requireEncryptedDocument(user, pageId, true);
      await requireHolder(user, space);
      if (version !== space.key_version) throw new HttpError(409, "Der Schlüssel des Bereichs wurde erneuert. Bitte neu laden.");
      const last = (await orm.select({ seq: sql<number | null>`max(${eu.seq})` }).from(eu).where(eq(eu.page_id, page.id)))[0]?.seq;
      const current = (await orm.select({ upto: es.upto }).from(es).where(eq(es.page_id, page.id)).limit(1))[0]?.upto || 0;
      if (!last || upto > last || upto <= current) throw new HttpError(409, "Inzwischen gibt es neuere Änderungen.");
      const data = ciphertext(b.data);
      await orm
        .insert(es)
        .values({ page_id: page.id, upto, key_version: version, data, created_by: user.id, created_at: Date.now() })
        .onConflictDoUpdate({
          target: es.page_id,
          set: {
            upto: sql`excluded.upto`,
            key_version: sql`excluded.key_version`,
            data: sql`excluded.data`,
            created_by: sql`excluded.created_by`,
            created_at: sql`excluded.created_at`,
          },
        });
      await orm.delete(eu).where(and(eq(eu.page_id, page.id), lte(eu.seq, upto)));
      return { ok: true };
    }
    case "e2ee.title": {
      const pageId = uuid.parse(b.pageId);
      const page = await requirePage(user, pageId, true);
      const space = await encryptedSpace(page.space_id);
      if (!space?.encrypt_titles) throw new HttpError(400, "In diesem Bereich sind Titel nicht verschlüsselt.");
      await requireHolder(user, space);
      const cipher = titleCipher.parse(b.cipher);
      if (JSON.parse(cipher).v !== space.key_version) throw new HttpError(409, "Der Schlüssel des Bereichs wurde erneuert. Bitte neu laden.");
      await orm.update(pagesTable).set({ title: ENCRYPTED_TITLE, title_cipher: cipher, updated_at: nowText() }).where(eq(pagesTable.id, page.id));
      return { ok: true };
    }
  }
  throw new HttpError(400, "Unbekannte Aktion.");
}

// ---- Page data and the encrypted archive ----

export async function encryptedPageData(user: Identity, page: Page) {
  const space = (await encryptedSpace(page.space_id))!;
  return {
    page,
    role: await pageRole(user, page),
    encrypted: {
      spaceId: space.id,
      keyVersion: space.key_version,
      encryptTitles: !!space.encrypt_titles,
    },
    ...(page.kind === "folder" && { folder: { revision: await authHooks().folderRevision(page) } }),
    images: [],
    files: [],
    publication: null,
    shareLinks: [],
    comments: [],
    snapshots: [],
    present: [],
    backlinks: [],
    html: "",
    state: null,
    generation: E2EE_GENERATION,
  };
}

// Everything of an encrypted space as the server holds it: ciphertext,
// sealed keys and my wrapped private key. Readable later with the
// passphrase or recovery key alone (no server needed).
export async function encryptedArchive(user: Identity, spaceId: string) {
  const space = await requireEncryptedSpace(user, spaceId);
  // Raw: a whole-row read of pages (each Page goes to pageRole).
  const pages = await filterAsync(await all<Page & { title_cipher: string | null }>(
    "SELECT * FROM pages WHERE space_id=? AND deleted_at IS NULL ORDER BY position,id",
    space.id,
  ), async (page) => await pageRole(user, page));
  return {
    format: "flowplan-e2ee-1",
    exportedAt: new Date().toISOString(),
    space: { id: space.id, name: space.name, keyVersion: space.key_version, encryptTitles: !!space.encrypt_titles },
    identity: await identityOf(user.id),
    keys: (await myKeys(space.id, user.id)).map((k) => ({ version: k.key_version, sealed: JSON.parse(k.sealed) })),
    pages: await mapAsync(pages, async (page) => {
      const snapshot = await snapshotOf(page.id);
      return {
        id: page.id,
        parentId: page.parent_id,
        title: page.title,
        titleCipher: page.title_cipher,
        icon: page.icon,
        updatedAt: page.updated_at,
        snapshot: snapshot ? { upto: snapshot.upto, version: snapshot.key_version, data: toB64(snapshot.data) } : null,
        updates: (await orm.select({ seq: eu.seq, key_version: eu.key_version, data: eu.data }).from(eu).where(eq(eu.page_id, page.id)).orderBy(asc(eu.seq))).map((u) => ({ seq: u.seq, version: u.key_version, data: toB64(u.data) })),
        ...(page.kind === "folder" && { kind: "folder" }),
        // `cipher`: the encrypted name of a folder's file (#1662).
        files: (await orm.select({ id: filesTable.id, size: filesTable.size, cipher: filesTable.cipher }).from(filesTable).where(eq(filesTable.page_id, page.id))).map(({ cipher, ...file }) => (cipher ? { ...file, cipher } : file)),
      };
    }),
  };
}
