// "Neue Mails auf dem Server abrufen" (#1981, docs/specs/mail.md "Fetching on
// the server"). The mail client's vault opens only in the browser; for an
// account whose owner switches this on, the browser hands the sign-in over
// and the server checks the inbox every few minutes, so the unread count
// shows while mail is locked. A second switch saves the attachments of mail
// that arrives from then on as files in the person's private space.
//
// The sign-in is sealed with the instance's key (lib/secret-box.ts), bound
// to person and account. No API returns it and nothing logs it. It goes when
// the person switches off, removes or shares the account or deletes the
// vault, and when their account is disabled, merged or deleted. Only the
// person's own browser session reaches this (app/api/mail/fetch/handler.ts).
//
// Reading only: STATUS, EXAMINE and BODY.PEEK, so nothing is marked as read.
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { adminUserIds, HttpError } from "./auth";
import { leaderDuty } from "./cluster/leader";
import { ct, withContentLocale } from "./content-locale";
import { all, lockFor, one, run, transaction } from "./db";
import { requireFolder } from "./folders";
import { workersPaused } from "./instance-read-only";
import { enforceQuota } from "./instance-ops";
import { mailClientPolicy, mailFetchForcedOff, type MailClientPolicy } from "./mail-client-config";
import { MailFetchError, withMailbox, type MailFetchFailure, type MailSignIn } from "./mail-fetch-imap";
import { savedParts, type SavedPart } from "./mail-fetch-parts";
import type { ImapClient } from "./mail/imap";
import { decodeTransfer } from "./mail/partial";
import { incomingDir } from "./multipart-stream";
import { requireMember } from "./permissions";
import { openSecret, sealSecret } from "./secret-box";
import { sha256File } from "./file-hashes";
import { SPACE_ORDER } from "./space-order";
import { uploadsDir } from "./storage";
import type { Identity, Page } from "./types";
import { acceptUpload } from "./upload-request";
import { enforceUserStorage, maxUploadMbFor } from "./user-limits";
import { userLocale } from "./user-locale";
import { requireModuleIn } from "./workspace-modules";

const MINUTE = 60_000;
/** How often a mailbox is checked; after failures less and less, at least every six hours. */
export const CHECK_EVERY = 5 * MINUTE;
const SLOWEST = 6 * 60 * MINUTE;
/** One check, attachments included, ends after this. */
const DEADLINE = 10 * MINUTE;
/** … and its row is not due again before then, whatever happens to it. */
const CLAIM = DEADLINE + 2 * MINUTE;
const PARALLEL = 4;
const PER_ROUND = 200;
export const ACCOUNTS_PER_PERSON = 20;
const MAILS_PER_CHECK = 50;
/** The IMAP client takes answers up to 64 MB. */
const PART_MAX = 60 * 1024 * 1024;
/** After this many failed checks a mail that breaks them is left out. */
const GIVE_UP = 3;

export type MailFetchState = "ok" | Exclude<MailFetchFailure, "busy">;
// Why attachments wait ("storage", "target") or one was left out ("size", "failed").
export type MailFetchNote = "storage" | "target" | "size" | "failed";
type Row = {
  user_id: string;
  account_id: string;
  signin: string;
  state: MailFetchState;
  failures: number;
  unread: number;
  checked_at: number | null;
  next_at: number;
  attachments: number;
  workspace_id: string | null;
  folder_id: string | null;
  uid_validity: number | null;
  last_uid: number | null;
  note: MailFetchNote | null;
};
// What the mail settings show; never the sign-in.
export type MailFetchStatus = { accountId: string; state: MailFetchState; unread: number; checkedAt: number; attachments: boolean; note: MailFetchNote | null; folder: { id: string; title: string } | null };

const accountId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const line = (max: number) => z.string().min(1).max(max).regex(/^[^\r\n\0]+$/);
const signIn = { accountId, host: line(253), user: line(320), password: line(1000) };
export const mailFetchInput = z.discriminatedUnion("action", [
  // Switched on: the account's sign-in from the unlocked vault.
  z.object({ action: z.literal("on"), ...signIn }).strict(),
  // The vault was unlocked or the account changed: only for one that is on.
  z.object({ action: z.literal("renew"), ...signIn }).strict(),
  z.object({ action: z.literal("off"), accountId }).strict(),
  z.object({ action: z.literal("attachments"), accountId, on: z.boolean(), workspaceId: z.uuid().optional() }).strict(),
]);
export type MailFetchInput = z.infer<typeof mailFetchInput>;

const place = (userId: string, account: string) => `mail-fetch:${userId}:${account}`;
const rowOf = (userId: string, account: string) => one<Row>("SELECT * FROM mail_fetch WHERE user_id=? AND account_id=?", userId, account);
// null: the instance's key is another one (a backup restored elsewhere).
function openSignIn(row: Row): MailSignIn | null {
  try {
    return JSON.parse(openSecret(row.signin, place(row.user_id, row.account_id))) as MailSignIn;
  } catch {
    return null;
  }
}

export async function mailFetchStatus(userId: string): Promise<MailFetchStatus[]> {
  const rows = await all<Row & { folder_title: string | null }>(
    "SELECT m.*,p.title folder_title FROM mail_fetch m LEFT JOIN pages p ON p.id=m.folder_id AND p.deleted_at IS NULL WHERE m.user_id=? ORDER BY m.account_id",
    userId,
  );
  return rows.map((r) => ({
    accountId: r.account_id,
    state: r.state,
    unread: Number(r.unread),
    checkedAt: Number(r.checked_at ?? 0),
    attachments: !!r.attachments,
    note: r.attachments ? r.note : null,
    folder: r.attachments && r.folder_id && r.folder_title !== null ? { id: r.folder_id, title: r.folder_title } : null,
  }));
}

const REFUSED: Record<MailFetchFailure, string> = {
  auth: "Der Mailserver hat die Anmeldung abgelehnt.",
  tls: "Das Zertifikat des Mailservers wurde abgelehnt.",
  host: "Der Flowplan-Server darf sich mit diesem Mailserver nicht verbinden.",
  network: "Der Mailserver ist vom Flowplan-Server aus nicht erreichbar.",
  busy: "Das Mail-Limit ist gerade ausgeschöpft. Bitte später erneut versuchen.",
};

export async function changeMailFetch(user: Identity, policy: MailClientPolicy, input: MailFetchInput, now = Date.now()): Promise<MailFetchStatus[]> {
  if (input.action === "off") await run("DELETE FROM mail_fetch WHERE user_id=? AND account_id=?", user.id, input.accountId);
  else if (mailFetchForcedOff()) throw new HttpError(403, "Der Mail-Abruf auf dem Server ist auf dieser Instanz ausgeschaltet.");
  else if (input.action === "attachments") await switchAttachments(user, policy, input);
  else await handOver(user, policy, input, now);
  return await mailFetchStatus(user.id);
}

async function handOver(user: Identity, policy: MailClientPolicy, input: Extract<MailFetchInput, { action: "on" | "renew" }>, now: number) {
  const next: MailSignIn = { host: input.host.trim().toLowerCase(), user: input.user, password: input.password };
  const before = await rowOf(user.id, input.accountId);
  const old = before && openSignIn(before);
  if (input.action === "renew") {
    if (!before) return;
    // Nothing new and nothing wrong: the regular check goes on.
    if (before.state !== "auth" && old && old.host === next.host && old.user === next.user && old.password === next.password) return;
  } else if (!before) {
    const count = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM mail_fetch WHERE user_id=?", user.id))?.n ?? 0);
    if (count >= ACCOUNTS_PER_PERSON) throw new HttpError(409, "Mehr Mailkonten kann der Server nicht abrufen.");
  }
  let state: MailFetchState = "ok";
  let unread: number | null = null;
  try {
    unread = await withMailbox(user.id, policy, next, MINUTE, async (client) => (await client.status("INBOX")).unseen ?? 0);
  } catch (error) {
    if (!(error instanceof MailFetchError)) throw error;
    // Switched on: nothing is kept of a sign-in that does not work.
    if (input.action === "on") throw new HttpError(400, REFUSED[error.state]);
    if (error.state === "busy") return;
    state = error.state;
  }
  const sealed = sealSecret(JSON.stringify(next), place(user.id, input.accountId));
  if (!before)
    await run(
      "INSERT INTO mail_fetch(user_id,account_id,signin,unread,checked_at,next_at,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id,account_id) DO UPDATE SET signin=excluded.signin,state='ok',failures=0,unread=excluded.unread,checked_at=excluded.checked_at,next_at=excluded.next_at",
      user.id,
      input.accountId,
      sealed,
      unread ?? 0,
      now,
      now + CHECK_EVERY,
      now,
    );
  else {
    // An UPDATE: switched off meanwhile in another tab, it stays off.
    await run(
      "UPDATE mail_fetch SET signin=?,state=?,failures=0,unread=?,checked_at=?,next_at=? WHERE user_id=? AND account_id=?",
      sealed,
      state,
      unread ?? before.unread,
      unread === null ? before.checked_at : now,
      now + CHECK_EVERY,
      user.id,
      input.accountId,
    );
    // Another mailbox under the same account: its mails are counted anew.
    if (!old || old.host !== next.host || old.user !== next.user) await run("UPDATE mail_fetch SET uid_validity=NULL,last_uid=NULL WHERE user_id=? AND account_id=?", user.id, input.accountId);
  }
}

async function switchAttachments(user: Identity, policy: MailClientPolicy, input: Extract<MailFetchInput, { action: "attachments" }>) {
  if (!input.on) return void (await run("UPDATE mail_fetch SET attachments=0,note=NULL,uid_validity=NULL,last_uid=NULL WHERE user_id=? AND account_id=?", user.id, input.accountId));
  const row = await rowOf(user.id, input.accountId);
  if (!row) throw new HttpError(409, "Schalte zuerst den Mail-Abruf auf dem Server ein.");
  if (row.attachments) return;
  const signIn = openSignIn(row);
  if (!signIn) throw new HttpError(409, REFUSED.auth);
  const workspaceId = z.uuid().parse(input.workspaceId);
  // From here on: what is in the inbox now stays out.
  let from: { uidNext: number | null; uidValidity: number | null };
  try {
    from = await withMailbox(user.id, policy, signIn, MINUTE, (client) => client.status("INBOX"));
  } catch (error) {
    throw error instanceof MailFetchError ? new HttpError(400, REFUSED[error.state]) : error;
  }
  const folder = await attachmentFolder(user, workspaceId, null);
  await run(
    "UPDATE mail_fetch SET attachments=1,note=NULL,workspace_id=?,folder_id=?,uid_validity=?,last_uid=? WHERE user_id=? AND account_id=?",
    workspaceId,
    folder,
    from.uidNext === null ? null : from.uidValidity,
    from.uidNext === null ? null : from.uidNext - 1,
    user.id,
    input.accountId,
  );
}

/* ---------- The folder ---------- */

// Nobody else sees what is in this space: private, the person's own, and
// neither it nor a page above the folder shared or published.
const UNSHARED = `NOT EXISTS (SELECT 1 FROM grants g WHERE g.resource_id=s.id AND (g.user_id IS NULL OR g.user_id<>s.owner_id))`;
async function seenOnlyBy(user: Identity, folder: Page): Promise<boolean> {
  const space = await one(`SELECT 1 FROM spaces s WHERE s.id=? AND s.owner_id=? AND s.visibility='private' AND s.parent_id IS NULL AND s.deleted_at IS NULL AND ${UNSHARED}`, folder.space_id, user.id);
  if (!space) return false;
  let page: Pick<Page, "id" | "parent_id"> | undefined = folder;
  for (let depth = 0; page && depth < 100; depth++) {
    if (await one("SELECT 1 FROM grants WHERE resource_id=? AND (user_id IS NULL OR user_id<>?)", page.id, user.id)) return false;
    if (await one("SELECT 1 FROM publications WHERE page_id=? UNION ALL SELECT 1 FROM publication_pages WHERE page_id=?", page.id, page.id)) return false;
    page = page.parent_id ? await one<Pick<Page, "id" | "parent_id">>("SELECT id,parent_id FROM pages WHERE id=?", page.parent_id) : undefined;
  }
  return true;
}
async function usableFolder(user: Identity, folderId: string, workspaceId: string): Promise<boolean> {
  try {
    const page = await requireFolder(user, folderId, true);
    return !page.locked && page.workspace_id === workspaceId && (await seenOnlyBy(user, page));
  } catch (error) {
    if (error instanceof HttpError) return false;
    throw error;
  }
}
// The folder used so far, wherever the person moved it in their private
// spaces; else "Mail-Anhänge" at the top of the first one nobody else sees,
// made when it is missing. Shared since, it takes no more mail: a new one is
// made where only the person looks.
async function attachmentFolder(user: Identity, workspaceId: string, current: string | null): Promise<string> {
  await requireMember(user, workspaceId, "editor");
  await requireModuleIn("folders", workspaceId);
  if (current && (await usableFolder(user, current, workspaceId))) return current;
  const { command } = await import("./api");
  return await transaction(async () => {
    // Two accounts at once make one folder (PostgreSQL).
    await lockFor(`mail-attachments:${user.id}:${workspaceId}`);
    const title = ct("Mail-Anhänge", "Mail attachments");
    let space = (
      await one<{ id: string }>(
        `SELECT s.id FROM spaces s WHERE s.workspace_id=? AND s.owner_id=? AND s.visibility='private' AND s.deleted_at IS NULL AND COALESCE(s.encrypted,0)=0 AND COALESCE(s.library,0)=0 AND s.parent_id IS NULL AND ${UNSHARED}
         ORDER BY ${SPACE_ORDER} LIMIT 1`,
        workspaceId,
        user.id,
      )
    )?.id;
    if (space) {
      const found = await all<{ id: string }>("SELECT id FROM pages WHERE space_id=? AND kind='folder' AND title=? AND parent_id IS NULL AND parent_row_id IS NULL AND deleted_at IS NULL AND archived_at IS NULL AND locked=0 ORDER BY created_at,id LIMIT 20", space, title);
      for (const folder of found) if (await usableFolder(user, folder.id, workspaceId)) return folder.id;
    } else space = ((await command(user, { action: "space.create", workspaceId, name: ct("Privat", "Private"), private: true }, true)) as { id: string }).id;
    return ((await command(user, { action: "page.create", workspaceId, spaceId: space, title, kind: "folder" }, true)) as { id: string }).id;
  }, user);
}

/* ---------- Attachments ---------- */

const contentOf = (bytes: Uint8Array, encoding: string) => (encoding.toLowerCase() === "base64" ? Buffer.from(Buffer.from(bytes).toString("latin1"), "base64") : Buffer.from(decodeTransfer(bytes, encoding)));

// One attachment like an upload into the folder (lib/upload-request.ts: size,
// quota, storage, type by content, no location in photos, free name). The
// same content already there is not saved twice: a check that broke off, or
// a mail moved out of the inbox and back.
async function saveAttachment(user: Identity, folder: string, part: SavedPart, content: Buffer) {
  const dir = incomingDir(uploadsDir());
  mkdirSync(dir, { recursive: true });
  const path = resolve(dir, `mail-${randomBytes(12).toString("hex")}`);
  writeFileSync(path, content, { flag: "wx", mode: 0o600 });
  try {
    const sha256 = await sha256File(path);
    if (await one("SELECT 1 FROM files WHERE page_id=? AND in_folder=1 AND deleted_at IS NULL AND (sha256=? OR source_sha256=?)", folder, sha256, sha256)) return;
    const fields = new Map([["pageId", folder]]);
    await acceptUpload(user, { get: (name) => fields.get(name), has: (name) => fields.has(name) }, { name: part.name, type: part.type, path, size: content.length, head: content.subarray(0, 4100) });
  } finally {
    rmSync(path, { force: true });
  }
}

type Progress = { uid: number | null };
// The attachments of the mails since the last check. Answers what to tell
// the person; throws only when the connection or the server fails.
async function saveNew(client: ImapClient, user: Identity, row: Row, uidNext: number, progress: Progress): Promise<MailFetchNote | null> {
  const last = Number(row.last_uid);
  if (uidNext - 1 <= last) return row.note;
  let folder: string;
  try {
    folder = await attachmentFolder(user, row.workspace_id || "", row.folder_id);
  } catch (error) {
    if (error instanceof HttpError) return "target";
    throw error;
  }
  const still = () => one<{ attachments: number }>("SELECT attachments FROM mail_fetch WHERE user_id=? AND account_id=? AND signin=? AND attachments=1", row.user_id, row.account_id, row.signin);
  const done = async (uid: number) => {
    progress.uid = null;
    await run("UPDATE mail_fetch SET last_uid=?,folder_id=? WHERE user_id=? AND account_id=? AND signin=? AND attachments=1", uid, folder, row.user_id, row.account_id, row.signin);
  };
  const limit = Math.min(PART_MAX, (await maxUploadMbFor(user)) * 1024 * 1024);
  await client.examine("INBOX");
  const uids = (await client.search({ uid: `${last + 1}:${uidNext - 1}` })).filter((uid) => uid > last && uid < uidNext).sort((a, b) => a - b);
  let note: MailFetchNote | null = row.note === "size" || row.note === "failed" ? row.note : null;
  for (const uid of uids.slice(0, MAILS_PER_CHECK)) {
    progress.uid = uid;
    const [mail] = await client.fetch(String(uid), ["BODYSTRUCTURE"]);
    const parts = mail?.bodyStructure ? savedParts(mail.bodyStructure) : [];
    const fitting = parts.filter((p) => p.size <= limit && p.transfer <= PART_MAX);
    if (fitting.length < parts.length) note = "size";
    if (fitting.length) {
      try {
        // Room for all of them before any is fetched: a full storage waits
        // here, at the same mail, until there is space again.
        const total = fitting.reduce((sum, p) => sum + p.size, 0);
        await enforceQuota(row.workspace_id!, total);
        await enforceUserStorage(user, total);
        for (const part of fitting) {
          if (!(await still())) return note;
          const bytes = await client.fetchBody(uid, { section: part.section });
          if (bytes) await saveAttachment(user, folder, part, contentOf(bytes, part.encoding));
        }
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        progress.uid = null;
        return error.status === 413 ? "storage" : "target";
      }
      if (fitting.length === parts.length) note = null;
    }
    await done(uid);
  }
  if (uids.length <= MAILS_PER_CHECK) await done(uidNext - 1);
  return note;
}

/* ---------- The checks ---------- */

async function identityOf(userId: string): Promise<Identity | null> {
  const account = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0 AND demo_until IS NULL", userId);
  if (!account) return null;
  const groups = (await all<{ group_id: string }>("SELECT group_id FROM group_members WHERE user_id=?", userId)).map((g) => g.group_id);
  // Administrators have no storage limit (lib/user-limits.ts), here as in the browser.
  return { ...account, groups, isAdmin: (await adminUserIds()).includes(userId) } as Identity;
}

async function check(row: Row, policy: MailClientPolicy, now: number) {
  const own = [row.user_id, row.account_id, row.signin] as const;
  const user = await identityOf(row.user_id);
  if (!user) return void (await run("DELETE FROM mail_fetch WHERE user_id=?", row.user_id));
  const signIn = openSignIn(row);
  if (!signIn) return void (await run("UPDATE mail_fetch SET state='auth' WHERE user_id=? AND account_id=? AND signin=?", ...own));
  const progress: Progress = { uid: null };
  try {
    await withMailbox(row.user_id, policy, signIn, DEADLINE, async (client) => {
      const inbox = await client.status("INBOX");
      await run("UPDATE mail_fetch SET state='ok',unread=?,checked_at=? WHERE user_id=? AND account_id=? AND signin=?", inbox.unseen ?? 0, now, ...own);
      if (!row.attachments || inbox.uidNext === null) return;
      if (row.last_uid === null || row.uid_validity === null || Number(row.uid_validity) !== inbox.uidValidity) {
        // The first look, or the provider numbered the mailbox anew: from here on.
        await run("UPDATE mail_fetch SET uid_validity=?,last_uid=? WHERE user_id=? AND account_id=? AND signin=?", inbox.uidValidity, inbox.uidNext - 1, ...own);
        return;
      }
      const note = await withContentLocale(await userLocale(user.id), () => saveNew(client, user, row, inbox.uidNext!, progress));
      await run("UPDATE mail_fetch SET note=? WHERE user_id=? AND account_id=? AND signin=? AND attachments=1", note, ...own);
    });
    await run("UPDATE mail_fetch SET failures=0,next_at=? WHERE user_id=? AND account_id=? AND signin=?", now + CHECK_EVERY, ...own);
  } catch (error) {
    // Only the kind of a failure of our own code, nothing of the mail.
    if (!(error instanceof MailFetchError)) console.error("[mail-fetch] check failed:", error instanceof Error ? error.name : "error");
    const state = error instanceof MailFetchError ? error.state : "network";
    if (state === "busy") return void (await run("UPDATE mail_fetch SET next_at=? WHERE user_id=? AND account_id=? AND signin=?", now + CHECK_EVERY, ...own));
    const failures = Number(row.failures) + 1;
    const wait = Math.min(SLOWEST, CHECK_EVERY * 2 ** Math.min(failures, 10));
    await run("UPDATE mail_fetch SET state=?,failures=?,next_at=? WHERE user_id=? AND account_id=? AND signin=?", state, failures, now + wait, ...own);
    if (progress.uid !== null && failures >= GIVE_UP)
      await run("UPDATE mail_fetch SET last_uid=?,note='failed' WHERE user_id=? AND account_id=? AND signin=? AND attachments=1", progress.uid, ...own);
  }
}

// One round: the mailboxes that are due, a few at a time.
export async function mailFetchRound(now = Date.now()) {
  if (mailFetchForcedOff()) {
    // Forbidden by the operator: no sign-in is kept.
    await run("DELETE FROM mail_fetch");
    return 0;
  }
  await run("DELETE FROM mail_fetch WHERE user_id IN (SELECT id FROM users WHERE disabled=1)");
  // The mail client switched off in the administration: paused until it is on again.
  const policy = await mailClientPolicy();
  if (!policy) return 0;
  const due = await all<Row>("SELECT * FROM mail_fetch WHERE state<>'auth' AND next_at<=? ORDER BY next_at LIMIT ?", now, PER_ROUND);
  let checked = 0;
  const next = async (): Promise<void> => {
    for (let row = due.shift(); row; row = due.shift()) {
      if (await workersPaused()) return;
      // Taken before it starts, so no mailbox is ever checked twice at once.
      const { changes } = await run("UPDATE mail_fetch SET next_at=? WHERE user_id=? AND account_id=? AND signin=? AND next_at=?", now + CLAIM, row.user_id, row.account_id, row.signin, row.next_at);
      if (!Number(changes)) continue;
      checked++;
      await check(row, policy, now);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, next));
  return checked;
}

const holder = globalThis as unknown as { flowplanMailFetch?: { timer: ReturnType<typeof setInterval>; busy: boolean } };
export function startMailFetchWorker() {
  if (holder.flowplanMailFetch) return;
  const state = {
    busy: false,
    timer: setInterval(() => {
      if (state.busy) return;
      state.busy = true;
      void leaderDuty("mail-fetch", async () => ((await workersPaused()) ? 0 : await mailFetchRound()))
        .catch((error) => console.error("[mail-fetch] round failed:", error instanceof Error ? error.name : "error"))
        .finally(() => (state.busy = false));
    }, MINUTE),
  };
  state.timer.unref?.();
  holder.flowplanMailFetch = state;
}
