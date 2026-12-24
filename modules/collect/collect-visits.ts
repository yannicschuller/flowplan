// The visitor's side of a link to collect files (#1661,
// modules/collect/collect-links.ts): somebody without an account opens the page, says
// who they are if they are asked, and sends files. app/api/collect/ and the
// page call these.
//
//   visit    the spam check of a public form (modules/forms/form-protection.ts), then a
//            key only this page knows: "<visit>.<secret>", stored as a hash.
//            With it the page sees what it sent itself, by name and size –
//            never a file's address, its name in the folder or anybody
//            else's. No cookie, no account.
//   start    holds the file's place: in one transaction per link, what has
//            arrived and what is on its way count together, so files sent at
//            once never go over the limits.
//   part     the bytes, through the upload in parts (modules/files/chunked-upload.ts)
//            that members use for large files.
//   complete the kind of file by its content (modules/collect/collect-types.ts), then
//            the one way uploads are stored (modules/files/page-upload.ts): type and
//            clean name (modules/files/upload-safety.ts), photos without their place,
//            the workspace's and the owner's storage, a name of its own
//            next to files that have it already. A refusal leaves nothing.
//
// Every request asks again whether the link is open. Requests are limited
// per address (hashed, in memory only) and per link. Refusals are sentences
// of COLLECT_TEXTS and nothing else: other messages could name a limit, a
// file or a person.
//
// The owner hears once per visit: when the visitor says they are done, or
// ten minutes after the last file. A visitor's e-mail address goes after 90
// days; their name stays with the files they sent, and with those it goes.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { allow } from "@/modules/platform/action-limits";
import { anonymousBytesToday, anonymousInstanceMb, takeAnonymousBudget } from "@/modules/platform/anonymous-budget";
import { HttpError } from "@/modules/platform/http-error";
import { cancelUpload, KEEP_MS, putPart, startUpload, takeUpload } from "@/modules/files/chunked-upload";
import { acceptsFile } from "./collect-types";
import { closed, openLink, unlocked, type CollectRow, type OpenLink } from "./collect-links";
import { COLLECT_EMAIL_DAYS, COLLECT_TEXTS, extensionOf, readCollectOptions, typeOfName, type CollectOptions, type CollectPage, type CollectSent } from "./collect-config";
import { all, id, lockFor, one, run, transaction } from "@/modules/platform/db";
import { sha256File } from "@/modules/files/file-hashes";
import { cleanFolderName, folderKey } from "@/modules/folders/folder-paths";
import { issueChallenge, MIN_ANSWER_MS, POW_FAILED, proofSchema, readChallenge, solves, takeChallenge, TOO_FAST } from "@/modules/forms/form-protection";
import { translate } from "@/modules/i18n/i18n";
import { ensureCatalog } from "@/modules/i18n/i18n-catalogs-server";
import { placeholderForUpload } from "@/modules/files/image-placeholders";
import { enforceQuota } from "@/modules/instance/workspace-quota";
import { moveFile } from "@/modules/admin/move-file";
import { incomingDir, sweepIncoming } from "@/modules/files/multipart-stream";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields } from "@/modules/platform/notification-fields";
import { groupsOf } from "@/modules/document-model/page-activity";
import { storeUploadFile } from "@/modules/files/page-upload";
import { pageRole } from "@/modules/workspaces/permissions";
import { createPage } from "@/modules/workspaces/seed";
import { uploadPath, uploadsDir } from "@/modules/platform/storage";
import type { Identity, Page } from "@/modules/shared/types";
import { sanitizeFileName, stripLocationFile, uploadMime } from "@/modules/files/upload-safety";
import { userLocale } from "@/modules/platform/user-locale";
import { enforceUserStorage, maxUploadMbFor } from "@/modules/admin/user-limits";
import { pagesChanged } from "@/modules/workspaces/workspace-live";

const MB = 1024 * 1024;
const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR;
// A file on its way that nothing more arrived of gives its place back.
const HOLD_MS = HOUR;
export const QUIET_MS = 10 * MINUTE;
export const COLLECT_LIMIT = { perAddress: 1200, visits: 30, starts: 600, visitsPerLink: 500 } as const;

type VisitRow = { id: string; link_id: string | null; key_hash: string; name: string; email: string; folder_id: string | null; files: number; bytes: number; told: number; created_at: number; last_at: number; done_at: number | null };
type FileRow = { id: string; visit_id: string; file_id: string | null; upload_id: string | null; name: string; size: number; at: number };

const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};
const TEXTS = new Set<string>([...Object.values(COLLECT_TEXTS), POW_FAILED, TOO_FAST]);
// What the visitor reads for an error from below: ours as it is, a full
// storage or a spent day as "no room", everything else without its words.
export function visitorError(cause: unknown): HttpError {
  if (!(cause instanceof HttpError)) return new HttpError(500, COLLECT_TEXTS.again);
  if (TEXTS.has(cause.message)) return cause;
  if (cause.status === 413) return new HttpError(413, COLLECT_TEXTS.room);
  if (cause.status === 429) return new HttpError(429, COLLECT_TEXTS.many);
  return new HttpError(cause.status >= 500 ? 500 : 409, COLLECT_TEXTS.again);
}
// `address`: ipKey() of the request, "" when unknown.
export function limitCollect(kind: string, address: string, max: number, windowMs: number, now = Date.now()) {
  if (address && !allow(`collect-${kind}:${address}`, max, windowMs, now)) fail(429, COLLECT_TEXTS.many);
}

// The link of a request: open, and its password given.
export async function visitorLink(token: string | undefined, unlock: string | undefined, now = Date.now(), { full = false } = {}): Promise<OpenLink> {
  const open = await openLink(token, now, { full });
  if (!unlocked(open.link, unlock, now)) fail(401, COLLECT_TEXTS.password);
  return open;
}

/* ---------- The page ---------- */

async function fileBytes(open: OpenLink) {
  const { options, owner } = open;
  return Math.min(await maxUploadMbFor(owner), options.fileMb ?? Infinity, options.visitMb, options.mb) * MB;
}
export type CollectView = { state: "closed" } | { state: "password" } | { state: "open"; page: CollectPage };
export async function collectPage(token: string | undefined, unlock: string | undefined, now = Date.now()): Promise<CollectView> {
  let open: OpenLink;
  try {
    open = await openLink(token, now);
  } catch (e) {
    if (e instanceof HttpError) return { state: "closed" };
    throw e;
  }
  if (!unlocked(open.link, unlock, now)) return { state: "password" };
  const { link, options } = open;
  return {
    state: "open",
    page: {
      title: link.title,
      intro: link.intro,
      name: options.name,
      email: options.email,
      types: options.types,
      files: options.visitFiles,
      bytes: options.visitMb * MB,
      fileBytes: await fileBytes(open),
      expiresAt: link.expires_at === null ? null : Number(link.expires_at),
    },
  };
}

/* ---------- A visit ---------- */

const scope = (link: CollectRow) => `collect:${link.id}`;
export async function collectChallenge(open: OpenLink, address: string, now = Date.now()) {
  limitCollect("challenge", address, 60, 10 * MINUTE, now);
  return issueChallenge(scope(open.link), now);
}

const visitInput = z.object({
  name: z.string().max(1000).default(""),
  email: z.string().max(1000).default(""),
  proof: z.unknown().optional(),
  website: z.unknown().optional(),
});
const hashOf = (secret: string) => createHash("sha256").update(secret).digest("hex");
// A name as it is shown: one line, no control or direction characters.
const personName = (value: string) =>
  value
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .trim();

export async function startVisit(open: OpenLink, body: Parameters<typeof visitInput.parse>[0], address: string, now = Date.now()): Promise<{ visit: string }> {
  const { link, options } = open;
  const input = visitInput.parse(body);
  limitCollect(`visits:${link.id}`, address, COLLECT_LIMIT.visits, 10 * MINUTE, now);
  // A field people never see.
  if (input.website) fail(400, POW_FAILED);
  const proof = proofSchema.safeParse(input.proof);
  const challenge = proof.success ? readChallenge(proof.data.challenge, scope(link), now) : null;
  if (!proof.success || !challenge || !solves(proof.data.challenge, proof.data.nonce, challenge.d)) return fail(400, POW_FAILED);
  if (now - challenge.t < MIN_ANSWER_MS) fail(429, TOO_FAST);
  // Never kept when it is not asked for.
  const name = options.name === "off" ? "" : personName(input.name);
  if (options.name === "required" && !name) fail(400, COLLECT_TEXTS.name);
  const email = options.email === "off" ? "" : input.email.trim().toLowerCase();
  if (email ? !z.email().max(254).safeParse(email).success : options.email === "required") fail(400, COLLECT_TEXTS.email);
  if (!allow(`collect-link:${link.id}`, COLLECT_LIMIT.visitsPerLink, HOUR, now)) fail(429, COLLECT_TEXTS.many);
  const visitId = id(),
    secret = randomBytes(24).toString("base64url");
  await transaction(async () => {
    // Each solved challenge is one visit.
    if (!(await takeChallenge(challenge))) fail(400, POW_FAILED);
    await run("INSERT INTO collect_visits(id,link_id,key_hash,name,email,created_at,last_at) VALUES(?,?,?,?,?,?,?)", visitId, link.id, hashOf(secret), name, email, now, now);
  });
  return { visit: `${visitId}.${secret}` };
}

const VISIT = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{32})$/;
export async function visitOf(open: OpenLink, key: string | null): Promise<VisitRow> {
  const [, visitId, secret] = (key && VISIT.exec(key)) || [];
  const visit = visitId ? await one<VisitRow>("SELECT * FROM collect_visits WHERE id=? AND link_id=?", visitId, open.link.id) : undefined;
  // Compared in constant time, also without such a visit.
  const same = timingSafeEqual(Buffer.from(hashOf(secret ?? "")), Buffer.from(visit?.key_hash ?? hashOf("-")));
  if (!visit || !same) return fail(410, COLLECT_TEXTS.gone);
  return visit;
}

// What this visit sent, for the page after a reload.
export async function sentFiles(visit: VisitRow): Promise<{ files: CollectSent[] }> {
  const files = await all<FileRow>("SELECT * FROM collect_files WHERE visit_id=? AND file_id IS NOT NULL ORDER BY at,id", visit.id);
  return { files: files.map(sent) };
}
const sent = (f: Pick<FileRow, "id" | "name" | "size">): CollectSent => ({ id: f.id, name: f.name, size: Number(f.size) });

/* ---------- A file ---------- */

const uploader = (visit: Pick<VisitRow, "id">) => `collect-visit:${visit.id}`;
const startInput = z.object({ name: z.string().min(1).max(1000), size: z.number().int().min(0), type: z.string().max(200).default("") });

// What the name alone says, before anything is sent.
const nameFits = (options: CollectOptions, name: string) => {
  if (!options.types.length || !extensionOf(name)) return true;
  const type = typeOfName(name);
  return !!type && options.types.includes(type);
};

async function dropHolds(rows: FileRow[]) {
  for (const row of rows) if (row.upload_id) await cancelUpload(uploader({ id: row.visit_id }), row.upload_id).catch((error) => console.error("A visitor's upload could not be dropped", error));
}

export async function startFile(open: OpenLink, visit: VisitRow, body: Parameters<typeof startInput.parse>[0], address: string, now = Date.now()) {
  const { link, options, owner, page } = open;
  limitCollect(`files:${link.id}`, address, COLLECT_LIMIT.starts, 10 * MINUTE, now);
  const input = startInput.parse(body);
  if (!input.size) fail(400, COLLECT_TEXTS.empty);
  const largest = await fileBytes(open);
  if (input.size > largest) fail(413, COLLECT_TEXTS.large);
  const name = sanitizeFileName(input.name);
  if (!nameFits(options, name)) fail(415, COLLECT_TEXTS.type);
  const fileId = id();
  // In turns per link: what arrived, what is on its way, and this file.
  const stale = await transaction(async () => {
    await lockFor(`collect:${link.id}`);
    const old = await all<FileRow>("SELECT f.* FROM collect_files f JOIN collect_visits v ON v.id=f.visit_id WHERE v.link_id=? AND f.file_id IS NULL AND f.at<?", link.id, now - HOLD_MS);
    for (const row of old) await run("DELETE FROM collect_files WHERE id=?", row.id);
    const state = await one<{ files: number; bytes: number }>("SELECT files,bytes FROM collect_links WHERE id=?", link.id);
    const mine = await one<{ files: number; bytes: number }>("SELECT files,bytes FROM collect_visits WHERE id=?", visit.id);
    if (!state || !mine) throw closed();
    const held = async (column: "v.id" | "v.link_id", value: string) =>
      (await one<{ n: number; b: number | null }>(`SELECT COUNT(*) n,SUM(f.size) b FROM collect_files f JOIN collect_visits v ON v.id=f.visit_id WHERE f.file_id IS NULL AND ${column}=?`, value))!;
    const visitHeld = await held("v.id", visit.id),
      linkHeld = await held("v.link_id", link.id);
    if (Number(mine.files) + Number(visitHeld.n) + 1 > options.visitFiles || Number(mine.bytes) + Number(visitHeld.b || 0) + input.size > options.visitMb * MB) fail(413, COLLECT_TEXTS.visit);
    if (Number(state.files) + Number(linkHeld.n) + 1 > options.files || Number(state.bytes) + Number(linkHeld.b || 0) + input.size > options.mb * MB) fail(413, COLLECT_TEXTS.room);
    await run("INSERT INTO collect_files(id,visit_id,name,size,at) VALUES(?,?,?,?,?)", fileId, visit.id, name, input.size, now);
    return old;
  });
  await dropHolds(stale);
  try {
    // Storage and the day's budget for uploads without an account, with
    // everything on its way: asked now so nothing is sent in vain, and
    // again, exactly, when the file is stored.
    const waiting = async (where: string, value: string) =>
      Number((await one<{ b: number | null }>(`SELECT SUM(f.size) b FROM collect_files f JOIN collect_visits v ON v.id=f.visit_id JOIN collect_links l ON l.id=v.link_id WHERE f.file_id IS NULL AND ${where}`, value))?.b || 0);
    await enforceQuota(page.workspace_id, await waiting("l.page_id=?", page.id));
    await enforceUserStorage(owner, await waiting("l.created_by=?", owner.id));
    const day = anonymousInstanceMb();
    if (day && (await anonymousBytesToday("*", now)) + (await waiting("l.id<>?", "")) > day * MB) fail(413, COLLECT_TEXTS.room);
    const upload = await startUpload(
      uploader(visit),
      { purpose: "upload", name, size: input.size, type: input.type, fields: {} },
      { maxBytes: largest, tooLarge: () => new HttpError(413, COLLECT_TEXTS.large), maxOpenBytes: options.visitMb * MB },
      now,
    );
    await run("UPDATE collect_files SET upload_id=? WHERE id=?", upload.id, fileId);
    return { id: fileId, partSize: upload.partSize };
  } catch (e) {
    await run("DELETE FROM collect_files WHERE id=? AND file_id IS NULL", fileId);
    throw e;
  }
}

const fileIdInput = z.uuid();
type FileId = Parameters<typeof fileIdInput.parse>[0];
async function fileOf(visit: VisitRow, fileId: FileId): Promise<FileRow> {
  return (await one<FileRow>("SELECT * FROM collect_files WHERE id=? AND visit_id=?", fileIdInput.parse(fileId), visit.id)) ?? fail(409, COLLECT_TEXTS.again);
}

export async function filePart(visit: VisitRow, fileId: FileId, offset: number, length: number | null, body: ReadableStream<Uint8Array> | null) {
  const file = await fileOf(visit, fileId);
  if (file.file_id || !file.upload_id) return fail(409, COLLECT_TEXTS.again);
  const answer = await putPart(uploader(visit), file.upload_id, offset, length, body);
  await run("UPDATE collect_files SET at=? WHERE id=? AND file_id IS NULL", Date.now(), file.id);
  return { received: answer.received };
}

export async function cancelFile(visit: VisitRow, fileId: FileId) {
  const file = await one<FileRow>("SELECT * FROM collect_files WHERE id=? AND visit_id=? AND file_id IS NULL", fileIdInput.parse(fileId), visit.id);
  if (file) {
    await run("DELETE FROM collect_files WHERE id=? AND file_id IS NULL", file.id);
    await dropHolds([file]);
  }
  return { ok: true };
}

export async function completeFile(open: OpenLink, visit: VisitRow, fileId: FileId, now = Date.now()): Promise<CollectSent> {
  const { link, options, owner, page } = open;
  const file = await fileOf(visit, fileId);
  // Asked again after an answer that got lost.
  if (file.file_id) return sent(file);
  if (!file.upload_id) return fail(409, COLLECT_TEXTS.again);
  const taken = await takeUpload(uploader(visit), file.upload_id, Number(file.size));
  let incoming = "";
  try {
    if (!(await acceptsFile(options.types, file.name, taken.file.path))) fail(415, COLLECT_TEXTS.type);
    sweepIncoming(uploadsDir());
    mkdirSync(incomingDir(uploadsDir()), { recursive: true });
    incoming = resolve(incomingDir(uploadsDir()), `collect-${randomBytes(12).toString("hex")}`);
    moveFile(taken.file.path, incoming);
    const mime = uploadMime(taken.file.type, file.name, taken.file.head);
    if (await stripLocationFile(incoming, mime)) taken.file.size = statSync(incoming).size;
    const size = taken.file.size,
      stored = id();
    let made = "";
    const target = await storeUploadFile(
      owner,
      {
        workspace_id: page.workspace_id,
        create: async () => {
          await lockFor(`collect:${link.id}`);
          // The link may have been paused or deleted while the file came in,
          // or another request finished the same file.
          await openLink(link.token, now, { full: true });
          if (!(await one("SELECT 1 FROM collect_files WHERE id=? AND file_id IS NULL", file.id))) fail(409, COLLECT_TEXTS.again);
          await takeAnonymousBudget(scope(link), size, options.mb, now);
          if (!options.subfolders) return page.id;
          const own = await visitFolder(open, visit.id);
          if (own.made) made = own.id;
          return own.id;
        },
      },
      {
        id: stored,
        name: file.name,
        mime,
        size,
        path: incoming,
        sha256: await sha256File(incoming),
        folder: true,
        collected: async () => {
          await run("UPDATE collect_files SET file_id=?,upload_id=NULL,size=?,at=? WHERE id=?", stored, size, now, file.id);
          await run("UPDATE collect_visits SET files=files+1,bytes=bytes+?,last_at=?,done_at=NULL WHERE id=?", size, now, visit.id);
          await run("UPDATE collect_links SET files=files+1,bytes=bytes+? WHERE id=?", size, link.id);
        },
      },
    );
    await placeholderForUpload(stored, mime, target, { size, read: () => readFileSync(uploadPath(stored)) }).catch((error) => console.error("The preview of a visitor's file failed", error));
    pagesChanged([target, ...(made ? [page.id] : [])]);
    return { id: file.id, name: file.name, size };
  } catch (e) {
    await run("DELETE FROM collect_files WHERE id=? AND file_id IS NULL", file.id);
    throw e;
  } finally {
    if (incoming) rmSync(incoming, { force: true });
    await taken.discard();
  }
}

// The visit's own subfolder, made with its first file: the name they gave,
// with a number when a page there has it already – never one that exists. Gone,
// archived or moved elsewhere since: a new one.
async function visitFolder({ page, owner }: OpenLink, visitId: string): Promise<{ id: string; made: boolean }> {
  const visit = (await one<VisitRow>("SELECT * FROM collect_visits WHERE id=?", visitId))!;
  if (visit.folder_id && (await one("SELECT 1 FROM pages WHERE id=? AND parent_id=? AND kind='folder' AND deleted_at IS NULL AND archived_at IS NULL AND COALESCE(locked,0)=0 AND protected_at IS NULL", visit.folder_id, page.id)))
    return { id: visit.folder_id, made: false };
  await lockFor(`folder-tree:${page.id}`);
  const taken = new Set((await all<{ title: string }>("SELECT title FROM pages WHERE parent_id=? AND deleted_at IS NULL", page.id)).map((p) => folderKey(p.title)));
  const locale = (await userLocale(owner.id)) ?? "de";
  await ensureCatalog(locale);
  const base = cleanFolderName(visit.name) ?? translate(locale)("Ohne Namen", "No name");
  let title = base;
  for (let n = 2; taken.has(folderKey(title)); n++) title = `${base} (${n})`;
  const folderId = await createPage(page.workspace_id, page.space_id!, owner.id, title, "folder", page.id);
  await run("UPDATE collect_visits SET folder_id=? WHERE id=?", folderId, visit.id);
  return { id: folderId, made: true };
}

/* ---------- The end of a visit ---------- */

export async function endVisit(visit: VisitRow, now = Date.now()) {
  await run("UPDATE collect_visits SET done_at=? WHERE id=?", now, visit.id);
  await tellOwner(visit.id);
  await dispatch();
  return { ok: true };
}
async function dispatch() {
  try {
    (await import("@/modules/notifications/push")).dispatchPush().catch((error) => console.error("Push dispatch failed", error));
    (await import("@/modules/notifications/mail")).dispatchMail().catch((error) => console.error("Mail dispatch failed", error));
  } catch (error) {
    console.error("A visit's messages wait for the workers", error);
  }
}

// One notification for everything of the visit nobody has heard of yet
// (kind "guest", by each person's settings): to the link's owner and, where
// the link says so, to the folder's followers – each only while they may
// open the folder.
export async function tellOwner(visitId: string) {
  return await transaction(async () => {
    const visit = await one<VisitRow>("SELECT * FROM collect_visits WHERE id=?", visitId);
    const link = visit?.link_id ? await one<CollectRow>("SELECT * FROM collect_links WHERE id=?", visit.link_id) : undefined;
    if (!visit) return 0;
    const count = Number(visit.files) - Number(visit.told);
    // Two instances at once: one of them.
    if (count <= 0 || !(await run("UPDATE collect_visits SET told=files WHERE id=? AND told=?", visit.id, visit.told)).changes || !link) return 0;
    const people = new Set<string>(link.created_by ? [link.created_by] : []);
    if (readCollectOptions(link.options).followers) for (const f of await all<{ user_id: string }>("SELECT user_id FROM page_follows WHERE page_id=?", link.page_id)) people.add(f.user_id);
    const own = visit.folder_id ? await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", visit.folder_id) : undefined;
    const page = own ?? (await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", link.page_id));
    if (!page) return 0;
    let told = 0;
    for (const person of people) {
      const user = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0", person);
      if (!user || !(await pageRole({ ...user, groups: await groupsOf(user.id), isAdmin: false }, page))) continue;
      await run(
        `INSERT INTO notifications(id,user_id,body,page_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,'guest',${NOTIFICATION_FIELD_VALUES})`,
        id(),
        user.id,
        `${visit.name || "Jemand"} hat ${count === 1 ? "eine Datei" : `${count} Dateien`} geschickt: ${link.title}`,
        page.id,
        ...notificationFields({ subtype: "files_collected", params: { guest: visit.name, count: String(count), link: link.title, page: page.title } }),
      );
      told++;
    }
    return told;
  });
}

// Every minute on the cluster's leader (modules/scheduling/reminders.ts).
export async function collectRound(now = Date.now()) {
  let told = 0;
  for (const visit of await all<{ id: string }>("SELECT id FROM collect_visits WHERE files>told AND (done_at IS NOT NULL OR last_at<?) ORDER BY last_at LIMIT 500", now - QUIET_MS)) told += await tellOwner(visit.id);
  if (told) await dispatch();
  const stale = await all<FileRow>("SELECT * FROM collect_files WHERE file_id IS NULL AND at<? LIMIT 500", now - KEEP_MS);
  for (const row of stale) await run("DELETE FROM collect_files WHERE id=? AND file_id IS NULL", row.id);
  await dropHolds(stale);
  await run("UPDATE collect_visits SET email='' WHERE email<>'' AND last_at<?", now - COLLECT_EMAIL_DAYS * DAY);
  // Without a file of theirs left, nothing of a visitor stays.
  await run("DELETE FROM collect_visits WHERE last_at<? AND NOT EXISTS(SELECT 1 FROM collect_files f WHERE f.visit_id=collect_visits.id)", now - DAY);
  return told;
}
