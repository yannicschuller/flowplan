// Shared mailboxes, server side (docs/specs/mail.md "Shared mailboxes"). A
// person who connected a mail account shares it with chosen people or with
// every member of a workspace. The browser encrypts the account (host, user
// name, password or refresh token) with a random mailbox key and seals that
// key for the vault of each person with access (modules/mail/mail-vault.ts). This
// file stores what the browsers made – the encrypted account, the sealed
// keys, who has access – and checks who may read and change which; it never
// holds a key that opens any of it.
//
// GET  /api/mail/shares               → { shares: SharedMailbox[] }
// GET  /api/mail/shares?candidates=1  → { people, workspaces } to share with
// POST /api/mail/shares { action, … } → see mailShareCommand
//
// Access: the owner; the people it is shared with (mail_share_people); with
// a workspace set, every member of that workspace who is not a guest. Owner:
// shares, removes, deletes. Member: uses it (reads, sends as its address,
// moves and flags) – and may write the encrypted account back (OAuth
// refresh tokens change when they are used). Key rows of people who lost
// access are deleted when anyone with access reads the list, and the
// mailbox then needs a new key (rotate_pending, done by the next browser
// that has it).
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { all, one, run, transaction } from "@/modules/platform/db";
import { sealedKey } from "@/modules/auth/e2ee-server";
import { mailPublicKey } from "./mail-vault-server";
import type { Identity } from "@/modules/shared/types";

export const MAIL_SHARE_MAX_BYTES = 64 * 1024;
// Shared mailboxes one person may own, people per mailbox.
export const MAIL_SHARES_PER_OWNER = 20;
export const MAIL_SHARE_PEOPLE_MAX = 500;
// The pending list (access, a vault key, no sealed key yet) per answer.
const PENDING_MAX = 500;

const uuid = z.string().uuid();
const b64 = (max: number) => z.string().max(max).regex(/^[A-Za-z0-9+/]*={0,2}$/);
const shareData = z.object({ alg: z.literal("AES-256-GCM"), v: z.number().int().min(1).max(10), iv: b64(32), ct: b64(MAIL_SHARE_MAX_BYTES) }).strict();
// The team inbox (#1442, modules/mail/mail-share-inbox.ts): assignments, statuses and
// internal notes of a shared mailbox, one encrypted document.
export const MAIL_SHARE_INBOX_MAX_BYTES = 512 * 1024;
export const shareInboxData = z.object({ alg: z.literal("AES-256-GCM"), v: z.number().int().min(1).max(10), iv: b64(32), ct: b64(MAIL_SHARE_INBOX_MAX_BYTES) }).strict();
const keyFor = z.object({ userId: uuid, sealed: sealedKey }).strict();

type ShareRow = {
  id: string;
  owner_id: string;
  workspace_id: string | null;
  key_version: number;
  rotate_pending: number;
  version: number;
  ciphertext: string;
  updated_at: number;
};

export type MailSharePerson = { userId: string; name: string };
export type SharedMailboxInfo = {
  id: string;
  role: "owner" | "member";
  owner: MailSharePerson;
  workspace: { id: string; name: string } | null;
  keyVersion: number;
  rotatePending: boolean;
  version: number;
  updatedAt: number;
  data: z.infer<typeof shareData>;
  // The mailbox key sealed for my vault (null: not yet – someone with it
  // seals it when they open mail).
  myKey: z.infer<typeof sealedKey> | null;
  // The people it is shared with by name (not the workspace's members).
  people: MailSharePerson[];
  // Everyone holding the current key, with the public key to seal a new one.
  holders: (MailSharePerson & { publicKey: string })[];
  // Access, a vault key, no sealed key yet: any holder seals for them.
  pending: (MailSharePerson & { publicKey: string })[];
  // Access but no mail vault (or none unlocked since shared mailboxes).
  waiting: MailSharePerson[];
};

// Members of a workspace who are not guests and not disabled.
const WORKSPACE_MEMBER = `EXISTS(SELECT 1 FROM members m JOIN users mu ON mu.id=m.user_id WHERE m.workspace_id=s.workspace_id AND m.user_id=? AND mu.disabled=0
  AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=m.workspace_id AND g.user_id=m.user_id))`;
const ACCESS = `(s.owner_id=? OR EXISTS(SELECT 1 FROM mail_share_people p WHERE p.share_id=s.id AND p.user_id=?) OR (s.workspace_id IS NOT NULL AND ${WORKSPACE_MEMBER}))`;

async function shareWithAccess(userId: string, shareId: string): Promise<ShareRow | null> {
  return (await one<ShareRow>(`SELECT s.* FROM mail_shares s WHERE s.id=? AND ${ACCESS}`, shareId, userId, userId, userId)) ?? null;
}
export async function hasMailShareAccess(userId: string, shareId: string) {
  return !!(await shareWithAccess(userId, shareId));
}
// 404 for anyone without access (nothing tells that it exists).
async function requireAccess(user: Pick<Identity, "id">, shareId: string) {
  const share = await shareWithAccess(user.id, shareId);
  if (!share) throw new HttpError(404, "Nicht gefunden.");
  return share;
}
async function requireOwner(user: Pick<Identity, "id">, shareId: string) {
  const share = await requireAccess(user, shareId);
  if (share.owner_id !== user.id) throw new HttpError(403, "Nur die Eigentümerin oder der Eigentümer des Postfachs darf das.");
  return share;
}
async function requireHolder(user: Pick<Identity, "id">, share: ShareRow) {
  if (!(await one("SELECT 1 FROM mail_share_keys WHERE share_id=? AND user_id=? AND key_version=?", share.id, user.id, share.key_version)))
    throw new HttpError(409, "Dir fehlt der Schlüssel dieses Postfachs. Bitte neu laden.");
}

// The mailbox for someone holding its current key (the team inbox's writes).
export async function requireMailShareHolder(user: Pick<Identity, "id">, shareId: string) {
  const share = await requireAccess(user, shareId);
  await requireHolder(user, share);
  return { id: share.id, keyVersion: Number(share.key_version) };
}
export async function requireMailShareAccess(user: Pick<Identity, "id">, shareId: string) {
  const share = await requireAccess(user, shareId);
  return { id: share.id, keyVersion: Number(share.key_version) };
}

// Everyone with access to a mailbox: owner, people, the workspace's members.
async function accessIds(share: Pick<ShareRow, "id" | "owner_id" | "workspace_id">): Promise<string[]> {
  const ids = new Set<string>([share.owner_id]);
  for (const p of await all<{ user_id: string }>("SELECT user_id FROM mail_share_people WHERE share_id=?", share.id)) ids.add(p.user_id);
  if (share.workspace_id)
    for (const m of await all<{ user_id: string }>(
      `SELECT m.user_id FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND u.disabled=0
       AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=m.workspace_id AND g.user_id=m.user_id)`,
      share.workspace_id,
    ))
      ids.add(m.user_id);
  return [...ids];
}

// Sealed keys of people without access any more (removed from the
// workspace, the share narrowed) go; the mailbox then needs a new key.
async function dropStaleKeys(share: ShareRow) {
  const access = new Set(await accessIds(share));
  const keyed = await all<{ user_id: string; key_version: number }>("SELECT user_id,key_version FROM mail_share_keys WHERE share_id=?", share.id);
  let dropped = false;
  for (const k of keyed)
    if (!access.has(k.user_id) || Number(k.key_version) !== Number(share.key_version)) {
      await run("DELETE FROM mail_share_keys WHERE share_id=? AND user_id=?", share.id, k.user_id);
      if (!access.has(k.user_id)) dropped = true;
    }
  if (dropped && !share.rotate_pending) {
    await run("UPDATE mail_shares SET rotate_pending=1 WHERE id=?", share.id);
    share.rotate_pending = 1;
  }
  return access;
}

async function names(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const id of ids) {
    const row = await one<{ name: string }>("SELECT name FROM users WHERE id=?", id);
    out.set(id, row?.name ?? "");
  }
  return out;
}

async function describe(user: Pick<Identity, "id">, share: ShareRow): Promise<SharedMailboxInfo> {
  const access = await dropStaleKeys(share);
  const keys = await all<{ user_id: string; sealed: string }>("SELECT user_id,sealed FROM mail_share_keys WHERE share_id=? AND key_version=?", share.id, share.key_version);
  const keyed = new Set(keys.map((k) => k.user_id));
  const people = (await all<{ user_id: string }>("SELECT user_id FROM mail_share_people WHERE share_id=? ORDER BY created_at", share.id)).map((p) => p.user_id);
  const ids = [...access];
  const named = await names([...new Set([share.owner_id, ...ids])]);
  const publicKeys = new Map<string, string | null>();
  for (const id of ids) publicKeys.set(id, await mailPublicKey(id));
  const person = (id: string) => ({ userId: id, name: named.get(id) ?? "" });
  const mine = keys.find((k) => k.user_id === user.id);
  const workspace = share.workspace_id ? await one<{ id: string; name: string }>("SELECT id,name FROM workspaces WHERE id=?", share.workspace_id) : null;
  return {
    id: share.id,
    role: share.owner_id === user.id ? "owner" : "member",
    owner: person(share.owner_id),
    workspace: workspace ? { id: workspace.id, name: workspace.name } : null,
    keyVersion: Number(share.key_version),
    rotatePending: !!share.rotate_pending,
    version: Number(share.version),
    updatedAt: Number(share.updated_at),
    data: JSON.parse(share.ciphertext),
    myKey: mine ? JSON.parse(mine.sealed) : null,
    people: people.map(person),
    holders: ids.filter((id) => keyed.has(id) && publicKeys.get(id)).map((id) => ({ ...person(id), publicKey: publicKeys.get(id)! })),
    pending: ids
      .filter((id) => !keyed.has(id) && publicKeys.get(id))
      .slice(0, PENDING_MAX)
      .map((id) => ({ ...person(id), publicKey: publicKeys.get(id)! })),
    waiting: ids.filter((id) => !keyed.has(id) && !publicKeys.get(id)).map(person),
  };
}

export async function listMailShares(user: Pick<Identity, "id">): Promise<SharedMailboxInfo[]> {
  const rows = await all<ShareRow>(`SELECT s.* FROM mail_shares s WHERE ${ACCESS} ORDER BY s.created_at`, user.id, user.id, user.id);
  const out: SharedMailboxInfo[] = [];
  for (const row of rows) out.push(await describe(user, row));
  return out;
}

// Whom I can share with: people I share a workspace with (members, not
// guests), and those workspaces. Whether they have a mail vault yet: a
// public key or not (without one they get the mailbox once they set up
// mail and someone with it opens mail). Public keys are public: the
// browser seals the mailbox key for them.
export async function mailShareCandidates(user: Pick<Identity, "id">) {
  const workspaces = await all<{ id: string; name: string }>(
    `SELECT w.id,w.name FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=?
     AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=m.workspace_id AND g.user_id=m.user_id) ORDER BY w.name`,
    user.id,
  );
  const people = new Map<string, { userId: string; name: string; email: string; publicKey: string | null }>();
  for (const w of workspaces)
    for (const p of await all<{ id: string; name: string; email: string; public_key: string | null }>(
      `SELECT u.id,u.name,u.email,v.public_key FROM members m JOIN users u ON u.id=m.user_id LEFT JOIN mail_vault v ON v.user_id=u.id
       WHERE m.workspace_id=? AND u.disabled=0 AND u.id<>? AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=m.workspace_id AND g.user_id=m.user_id)
       ORDER BY u.name`,
      w.id,
      user.id,
    ))
      people.set(p.id, { userId: p.id, name: p.name, email: p.email, publicKey: p.public_key ?? null });
  return { people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)), workspaces: workspaces.map((w) => ({ id: w.id, name: w.name })) };
}

async function sharesAWorkspace(a: string, b: string) {
  return !!(await one(
    `SELECT 1 FROM members m1 JOIN members m2 ON m2.workspace_id=m1.workspace_id JOIN users u ON u.id=m2.user_id
     WHERE m1.user_id=? AND m2.user_id=? AND u.disabled=0
     AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=m1.workspace_id AND g.user_id IN (m1.user_id,m2.user_id))`,
    a,
    b,
  ));
}

const createInput = z.object({ action: z.literal("create"), id: uuid, data: shareData, key: sealedKey }).strict();
const peopleInput = z.object({ action: z.literal("people.add"), shareId: uuid, keyVersion: z.number().int().min(1), people: z.array(z.object({ userId: uuid, sealed: sealedKey.nullable() }).strict()).min(1).max(100) }).strict();
const workspaceInput = z.object({ action: z.literal("workspace.set"), shareId: uuid, workspaceId: uuid.nullable() }).strict();
const removeInput = z.object({ action: z.literal("people.remove"), shareId: uuid, userId: uuid }).strict();
const sealInput = z.object({ action: z.literal("keys.seal"), shareId: uuid, keyVersion: z.number().int().min(1), keys: z.array(keyFor).min(1).max(PENDING_MAX) }).strict();
const rotateInput = z
  .object({
    action: z.literal("rotate"),
    shareId: uuid,
    keyVersion: z.number().int().min(2),
    baseVersion: z.number().int().min(1),
    data: shareData,
    keys: z.array(keyFor).min(1).max(10000),
    // The team inbox encrypted again with the new key (required when there is one).
    inbox: z.object({ baseVersion: z.number().int().min(1), data: shareInboxData }).strict().optional(),
  })
  .strict();
const updateInput = z.object({ action: z.literal("update"), shareId: uuid, keyVersion: z.number().int().min(1), baseVersion: z.number().int().min(1), data: shareData }).strict();
const deleteInput = z.object({ action: z.literal("delete"), shareId: uuid }).strict();
export const mailShareInput = z.discriminatedUnion("action", [createInput, peopleInput, workspaceInput, removeInput, sealInput, rotateInput, updateInput, deleteInput]);
export type MailShareInput = z.infer<typeof mailShareInput>;

const conflict = () => new HttpError(409, "Das geteilte Postfach wurde inzwischen geändert. Bitte neu laden.");
const sizeOf = (data: z.infer<typeof shareData>) => JSON.stringify(data).length;

// The changes. `allowSharing`: the instance setting "Postfächer teilen
// erlauben" – off, nothing new is shared (existing shares keep working
// until their owners end them).
export async function mailShareCommand(user: Pick<Identity, "id">, b: MailShareInput, allowSharing: boolean, now = Date.now()) {
  const refuseSharing = () => {
    if (!allowSharing) throw new HttpError(403, "Postfächer zu teilen ist auf dieser Instanz ausgeschaltet.");
  };
  switch (b.action) {
    case "create": {
      refuseSharing();
      if (!(await mailPublicKey(user.id))) throw new HttpError(409, "Entsperre zuerst deinen Mail-Tresor.");
      if (sizeOf(b.data) > MAIL_SHARE_MAX_BYTES) throw new HttpError(413, "Das Postfach ist zu groß.");
      return await transaction(async () => {
        const count = Number((await one<{ n: number }>("SELECT COUNT(*) AS n FROM mail_shares WHERE owner_id=?", user.id))?.n ?? 0);
        if (count >= MAIL_SHARES_PER_OWNER) throw new HttpError(409, "Höchstens 20 geteilte Postfächer je Person.");
        if (await one("SELECT 1 FROM mail_shares WHERE id=?", b.id)) throw conflict();
        await run(
          "INSERT INTO mail_shares(id,owner_id,workspace_id,key_version,rotate_pending,version,ciphertext,size,created_at,updated_at) VALUES(?,?,NULL,1,0,1,?,?,?,?)",
          b.id,
          user.id,
          JSON.stringify(b.data),
          sizeOf(b.data),
          now,
          now,
        );
        await run("INSERT INTO mail_share_keys(share_id,user_id,key_version,sealed,created_at) VALUES(?,?,1,?,?)", b.id, user.id, JSON.stringify(b.key), now);
        return { id: b.id, version: 1, keyVersion: 1 };
      });
    }
    case "people.add": {
      refuseSharing();
      const share = await requireOwner(user, b.shareId);
      if (b.keyVersion !== Number(share.key_version)) throw conflict();
      const count = Number((await one<{ n: number }>("SELECT COUNT(*) AS n FROM mail_share_people WHERE share_id=?", share.id))?.n ?? 0);
      if (count + b.people.length > MAIL_SHARE_PEOPLE_MAX) throw new HttpError(409, "Höchstens 500 Personen je Postfach.");
      for (const p of b.people) {
        if (p.userId === user.id) throw new HttpError(400, "Ungültige Eingabe.");
        // Only people I share a workspace with (no guessing of ids).
        if (!(await sharesAWorkspace(user.id, p.userId))) throw new HttpError(404, "Person nicht gefunden.");
        if (p.sealed && !(await mailPublicKey(p.userId))) throw new HttpError(409, "Diese Person hat noch keinen Mail-Tresor.");
      }
      for (const p of b.people) {
        await run("INSERT INTO mail_share_people(share_id,user_id,created_at) VALUES(?,?,?) ON CONFLICT(share_id,user_id) DO NOTHING", share.id, p.userId, now);
        if (p.sealed)
          await run(
            "INSERT INTO mail_share_keys(share_id,user_id,key_version,sealed,created_at) VALUES(?,?,?,?,?) ON CONFLICT(share_id,user_id) DO UPDATE SET key_version=excluded.key_version,sealed=excluded.sealed",
            share.id,
            p.userId,
            share.key_version,
            JSON.stringify(p.sealed),
            now,
          );
      }
      return { ok: true };
    }
    case "workspace.set": {
      const share = await requireOwner(user, b.shareId);
      if (b.workspaceId) {
        refuseSharing();
        const member = await one(
          `SELECT 1 FROM members m WHERE m.workspace_id=? AND m.user_id=? AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=m.workspace_id AND g.user_id=m.user_id)`,
          b.workspaceId,
          user.id,
        );
        if (!member) throw new HttpError(404, "Arbeitsbereich nicht gefunden.");
      }
      await run("UPDATE mail_shares SET workspace_id=?,updated_at=? WHERE id=?", b.workspaceId, now, share.id);
      // Narrowed: who lost access loses the key, and the mailbox a new one.
      const access = await dropStaleKeys({ ...share, workspace_id: b.workspaceId });
      const rotate = !!(await one<{ rotate_pending: number }>("SELECT rotate_pending FROM mail_shares WHERE id=?", share.id))?.rotate_pending;
      return { ok: true, rotate, access: access.size };
    }
    case "people.remove": {
      const share = await requireAccess(user, b.shareId);
      const self = b.userId === user.id;
      if (!self && share.owner_id !== user.id) throw new HttpError(403, "Nur die Eigentümerin oder der Eigentümer des Postfachs darf das.");
      if (b.userId === share.owner_id) throw new HttpError(409, "Die Eigentümerin oder der Eigentümer bleibt. Beende das Teilen stattdessen.");
      await run("DELETE FROM mail_share_people WHERE share_id=? AND user_id=?", share.id, b.userId);
      const access = await accessIds(share);
      // Still a member of the shared workspace: keeps access (and the key).
      if (access.includes(b.userId)) return { ok: true, rotate: false, stillHasAccess: true };
      const removed = Number((await run("DELETE FROM mail_share_keys WHERE share_id=? AND user_id=?", share.id, b.userId)).changes) > 0;
      if (removed) await run("UPDATE mail_shares SET rotate_pending=1 WHERE id=?", share.id);
      return { ok: true, rotate: removed, stillHasAccess: false };
    }
    case "keys.seal": {
      const share = await requireAccess(user, b.shareId);
      if (b.keyVersion !== Number(share.key_version)) throw conflict();
      await requireHolder(user, share);
      const access = new Set(await accessIds(share));
      for (const k of b.keys) {
        if (!access.has(k.userId)) throw new HttpError(404, "Person nicht gefunden.");
        if (!(await mailPublicKey(k.userId))) throw new HttpError(409, "Diese Person hat noch keinen Mail-Tresor.");
      }
      for (const k of b.keys)
        await run(
          "INSERT INTO mail_share_keys(share_id,user_id,key_version,sealed,created_at) VALUES(?,?,?,?,?) ON CONFLICT(share_id,user_id) DO NOTHING",
          share.id,
          k.userId,
          share.key_version,
          JSON.stringify(k.sealed),
          now,
        );
      return { ok: true };
    }
    case "rotate": {
      const share = await requireAccess(user, b.shareId);
      await requireHolder(user, share);
      if (b.keyVersion !== Number(share.key_version) + 1 || b.baseVersion !== Number(share.version)) throw conflict();
      if (sizeOf(b.data) > MAIL_SHARE_MAX_BYTES) throw new HttpError(413, "Das Postfach ist zu groß.");
      // Exactly everyone who holds the current key and still has access.
      const access = await dropStaleKeys(share);
      const expected = (await all<{ user_id: string }>("SELECT user_id FROM mail_share_keys WHERE share_id=? AND key_version=?", share.id, share.key_version))
        .map((k) => k.user_id)
        .filter((id) => access.has(id))
        .sort();
      const given = [...new Set(b.keys.map((k) => k.userId))].sort();
      if (given.length !== b.keys.length || given.join() !== expected.join()) throw conflict();
      if (b.inbox && sizeOf(b.inbox.data) > MAIL_SHARE_INBOX_MAX_BYTES) throw new HttpError(413, "Die Zuweisungen und Notizen dieses Postfachs sind zu groß.");
      await transaction(async () => {
        // The team inbox moves to the new key with it, from the version read.
        const inbox = await one<{ version: number }>("SELECT version FROM mail_share_inbox WHERE share_id=?", share.id);
        if (inbox ? !b.inbox || b.inbox.baseVersion !== Number(inbox.version) : b.inbox) throw conflict();
        const changed = await run(
          "UPDATE mail_shares SET key_version=?,version=version+1,rotate_pending=0,ciphertext=?,size=?,updated_at=? WHERE id=? AND key_version=? AND version=?",
          b.keyVersion,
          JSON.stringify(b.data),
          sizeOf(b.data),
          now,
          share.id,
          share.key_version,
          share.version,
        );
        if (!Number(changed.changes)) throw conflict();
        if (b.inbox) {
          const moved = await run(
            "UPDATE mail_share_inbox SET key_version=?,version=version+1,ciphertext=?,size=?,updated_at=? WHERE share_id=? AND version=?",
            b.keyVersion,
            JSON.stringify(b.inbox.data),
            sizeOf(b.inbox.data),
            now,
            share.id,
            b.inbox.baseVersion,
          );
          if (!Number(moved.changes)) throw conflict();
        }
        await run("DELETE FROM mail_share_keys WHERE share_id=?", share.id);
        for (const k of b.keys)
          await run("INSERT INTO mail_share_keys(share_id,user_id,key_version,sealed,created_at) VALUES(?,?,?,?,?)", share.id, k.userId, b.keyVersion, JSON.stringify(k.sealed), now);
      });
      return { ok: true, version: Number(share.version) + 1, keyVersion: b.keyVersion };
    }
    case "update": {
      const share = await requireAccess(user, b.shareId);
      await requireHolder(user, share);
      if (b.keyVersion !== Number(share.key_version)) throw conflict();
      if (sizeOf(b.data) > MAIL_SHARE_MAX_BYTES) throw new HttpError(413, "Das Postfach ist zu groß.");
      const changed = await run(
        "UPDATE mail_shares SET version=version+1,ciphertext=?,size=?,updated_at=? WHERE id=? AND version=? AND key_version=?",
        JSON.stringify(b.data),
        sizeOf(b.data),
        now,
        share.id,
        b.baseVersion,
        b.keyVersion,
      );
      if (!Number(changed.changes)) throw conflict();
      return { ok: true, version: b.baseVersion + 1 };
    }
    case "delete": {
      const share = await requireOwner(user, b.shareId);
      await run("DELETE FROM mail_shares WHERE id=?", share.id);
      return { ok: true };
    }
  }
}
