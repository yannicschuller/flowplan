// WOPI (#1664): the requests an office server sends while a file is open in
// its editor (app/api/wopi/files). Written after Microsoft's description of
// the protocol (Office-Online-Test-Tools-and-Documentation, docs/rest) and
// what Collabora Online and OnlyOffice Docs send according to their sources.
//
//   GET  /api/wopi/files/<id>            CheckFileInfo
//   GET  /api/wopi/files/<id>/contents   GetFile
//   POST /api/wopi/files/<id>/contents   PutFile
//   POST /api/wopi/files/<id>            X-WOPI-Override: LOCK, UNLOCK,
//        REFRESH_LOCK, GET_LOCK, LOCK with X-WOPI-OldLock (UnlockAndRelock)
//
// Every request is checked from the start, whatever came before it:
//   1. there is an office server at all, else 404;
//   2. the token is one for this very file, its session still lasts and the
//      account is active (lib/office-sessions.ts), else 401;
//   3. the request is signed by the office server, where it signs
//      (lib/office-proof.ts), else 500, as the protocol wants it;
//   4. the person may still read the file, and change it for everything
//      that changes something (officeAccess), else 404.
// No answer says more than the protocol asks for, and the address with the
// token in it is never logged (lib/request-context.ts keeps route names).
//
// Saving as another file and renaming (PutRelativeFile, RenameFile) are not
// offered: CheckFileInfo says so, and asked for anyway they answer 501.
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { open } from "node:fs/promises";
import { resolve } from "node:path";
import { HttpError, refuseWhileReadOnly } from "./auth";
import { fileResponse } from "./file-response";
import { fileRow, replaceFileContent, VERSION_CONFLICT } from "./file-versions";
import { incomingDir, sweepIncoming } from "./multipart-stream";
import { currentLock, lockFile, noteSaved, refreshLock, relockFile, unlockFile, type LockAnswer } from "./office-locks";
import { proofValid, type Proof } from "./office-proof";
import { discovery, officeServer, officeWopiBase, renewedDiscovery, type OfficeServer } from "./office-server";
import { officeAccess, officeToken, type OfficeAccess, type OfficeToken } from "./office-sessions";
import { serverError } from "./request-context";
import { securityEvent } from "./security-events";
import { uploadsDir } from "./storage";
import { maxUploadMbFor } from "./user-limits";

// "Document changed externally in storage" (Collabora Online,
// StorageBase::COOLStatusCode::DOC_CHANGED): its editor asks the person
// which content to keep.
export const COLLABORA_DOC_CHANGED = 1010;
const NO_STORE = { "Cache-Control": "private, no-store" };

const empty = (status: number, headers: Record<string, string> = {}) => new Response(null, { status, headers: { ...NO_STORE, ...headers } });
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { ...NO_STORE, "Content-Type": "application/json", ...headers } });
class Refusal extends Error {
  constructor(readonly response: Response) {
    super("WOPI request refused");
  }
}
const refuse = (status: number, headers?: Record<string, string>): never => {
  throw new Refusal(empty(status, headers));
};

const tokenOf = (req: Request) => new URL(req.url).searchParams.get("access_token") || /^Bearer (.+)$/.exec(req.headers.get("authorization") || "")?.[1] || "";
// The address the office server asked and signed: the one it was given
// (wopiSource), with whatever it added – not the one a reverse proxy made of it.
function askedAddress(req: Request) {
  const url = new URL(req.url);
  return `${officeWopiBase()}${url.pathname}${url.search}`;
}
async function signed(server: OfficeServer, req: Request, token: string) {
  const given: Proof = { token, url: askedAddress(req), timestamp: req.headers.get("x-wopi-timestamp"), proof: req.headers.get("x-wopi-proof"), proofOld: req.headers.get("x-wopi-proofold") };
  const known = await discovery(server);
  // Nothing known of the server's keys: nothing is believed.
  if (!known) return false;
  if (!known.proof || proofValid(known.proof, given)) return true;
  const renewed = await renewedDiscovery(server);
  return !!renewed && renewed !== known && (!renewed.proof || proofValid(renewed.proof, given));
}

type Asked = { token: OfficeToken; access: OfficeAccess };
async function admitted(req: Request, fileId: string): Promise<Asked> {
  const server = await officeServer();
  if (!server) return refuse(404);
  const raw = tokenOf(req);
  const token = await officeToken(raw, fileId);
  if (!token) return refuse(401);
  if (!(await signed(server, req, raw))) {
    securityEvent("office.proof", { headers: req.headers, detail: new URL(server.url).host });
    return refuse(500);
  }
  try {
    return { token, access: await officeAccess(token.user, fileId) };
  } catch (error) {
    if (error instanceof HttpError && error.status < 500) return refuse(404);
    throw error;
  }
}
const mayWrite = ({ token, access }: Asked) => token.mayEdit && access.canEdit;
// Something that changes the file, for someone who may (no longer).
async function admittedToWrite(req: Request, fileId: string) {
  const asked = await admitted(req, fileId);
  if (!mayWrite(asked)) refuse(404);
  // While the instance moves nothing is written (lib/instance-move.ts).
  await refuseWhileReadOnly(req);
  return asked;
}

// When the content was last changed; the same text in CheckFileInfo and
// after a save, since the office servers compare it.
const modifiedAt = (file: { content_at: number | null; created_at: string }) =>
  new Date(file.content_at ? Number(file.content_at) : Date.parse(`${file.created_at.replace(" ", "T").replace(/Z$/, "")}Z`) || 0).toISOString();

async function checkFileInfo(req: Request, fileId: string) {
  const asked = await admitted(req, fileId);
  const { token, access } = asked,
    { file } = access;
  const write = mayWrite(asked);
  return json({
    BaseFileName: file.name,
    OwnerId: file.created_by || "flowplan",
    Size: file.size,
    UserId: token.user.id,
    UserFriendlyName: token.user.name,
    Version: String(file.version),
    LastModifiedTime: modifiedAt(file),
    UserCanWrite: write,
    ReadOnly: !write,
    SupportsUpdate: true,
    SupportsLocks: true,
    SupportsGetLock: true,
    SupportsExtendedLockLength: true,
    // No "Save as" beside the file, no renaming from the editor.
    UserCanNotWriteRelative: true,
    SupportsRename: false,
    UserCanRename: false,
    SupportsDeleteFile: false,
    EnableOwnerTermination: false,
    IsAnonymousUser: false,
    // Messages go to the page that shows the editor, and nowhere else.
    PostMessageOrigin: token.origin,
    ClosePostMessage: true,
  });
}

async function getFile(req: Request, fileId: string) {
  const { access } = await admitted(req, fileId);
  const limit = Number(req.headers.get("x-wopi-maxexpectedsize") || 0);
  if (limit > 0 && access.file.size > limit) return empty(412);
  const answer = await fileResponse(new Request(req.url, { headers: {} }), access.file);
  const headers = new Headers(answer.headers);
  headers.set("Content-Type", "application/octet-stream");
  headers.set("Cache-Control", NO_STORE["Cache-Control"]);
  headers.set("X-WOPI-ItemVersion", String(access.file.version));
  return new Response(answer.body, { status: answer.status, headers });
}

// The body next to the uploads, never held in memory; null: too large.
async function receive(req: Request, maxBytes: number): Promise<{ path: string; size: number; head: Buffer } | null> {
  if (Number(req.headers.get("content-length") || 0) > maxBytes) return null;
  sweepIncoming(uploadsDir());
  mkdirSync(incomingDir(uploadsDir()), { recursive: true });
  const path = resolve(incomingDir(uploadsDir()), `office-${randomBytes(12).toString("hex")}`);
  const handle = await open(path, "wx", 0o600);
  let size = 0,
    head = Buffer.alloc(0),
    done = false;
  try {
    const reader = req.body?.getReader();
    while (reader) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > maxBytes) {
        void reader.cancel().catch(() => {});
        return null;
      }
      if (head.length < 8) head = Buffer.concat([head, part.value.subarray(0, 8)]);
      for (let at = 0; at < part.value.length; ) at += (await handle.write(part.value, at)).bytesWritten;
    }
    done = true;
  } finally {
    await handle.close();
    if (!done) rmSync(path, { force: true });
  }
  return { path, size, head };
}
// Every format here is a ZIP archive or, the old ones and those with a
// password, a compound file. Anything else is no office file.
const isOfficeContent = (head: Buffer) => head.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 3, 4])) || head.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]));

async function putFile(req: Request, fileId: string) {
  const override = (req.headers.get("x-wopi-override") || "PUT").toUpperCase();
  if (override !== "PUT") return empty(501);
  const asked = await admittedToWrite(req, fileId);
  const { user } = asked.token;
  const named = req.headers.get("x-wopi-lock") || "";
  const conflict = (current: string) => empty(409, { "X-WOPI-Lock": current, "X-WOPI-LockFailureReason": current ? "Locked by another session" : "Not locked" });
  const held = async (size: number) => {
    const lock = await currentLock(fileId);
    // Without a lock only the first content of an empty file.
    if (lock ? lock.lock_id !== named : size > 0) return { refused: conflict(lock?.lock_id ?? "") };
    return { lock };
  };
  const before = await held(asked.access.file.size);
  if (before.refused) return before.refused;
  // Collabora names the time of the content it works on: another one means
  // that somebody uploaded a new version meanwhile, and it asks the person.
  const basis = req.headers.get("x-cool-wopi-timestamp") || req.headers.get("x-lool-wopi-timestamp");
  const changed = () => json({ COOLStatusCode: COLLABORA_DOC_CHANGED }, 409, { "X-WOPI-Lock": named });
  if (basis && Date.parse(basis) !== Date.parse(modifiedAt(asked.access.file))) return changed();

  const incoming = await receive(req, (await maxUploadMbFor(user)) * 1024 * 1024);
  if (!incoming) return empty(413);
  try {
    // An empty or broken body never takes a content's place.
    if (!isOfficeContent(incoming.head)) return empty(400);
    // The lock again: the body may have taken a while.
    const now = await held(asked.access.file.size);
    if (now.refused) return now.refused;
    const { lock } = now;
    const file = (await fileRow(fileId))!;
    const save = (expected: number | null) =>
      replaceFileContent(user, fileId, { path: incoming.path, name: file.name, mime: file.mime, size: incoming.size }, { session: lock?.session ?? null, expected });
    let saved;
    try {
      saved = await save(lock?.version ?? null);
    } catch (error) {
      if (!(error instanceof HttpError) || error.message !== VERSION_CONFLICT) throw error;
      if (basis) return changed();
      // OnlyOffice cannot ask: what it holds becomes the current version,
      // the one uploaded meanwhile stays among the earlier ones.
      saved = await save(null);
    }
    if (lock) await noteSaved(fileId, lock.session, saved.version);
    // Typing here keeps a protected page open, as in Flowplan itself.
    if (!saved.unchanged) await (await import("./protected-pages")).renewWhileEditing(user, asked.access.page);
    return json({ LastModifiedTime: modifiedAt((await fileRow(fileId)) as unknown as Parameters<typeof modifiedAt>[0]) }, 200, { "X-WOPI-ItemVersion": String(saved.version) });
  } catch (error) {
    // Too much for the workspace or the person, no longer allowed.
    if (error instanceof HttpError && error.status < 500) return empty(error.status === 413 ? 413 : error.status === 423 ? 500 : 404);
    throw error;
  } finally {
    rmSync(incoming.path, { force: true });
  }
}

// Lock ids: up to 1024 printable ASCII characters.
const lockIdOf = (req: Request, header: string) => {
  const value = req.headers.get(header) || "";
  return /^[\x20-\x7e]{1,1024}$/.test(value) ? value : refuse(400);
};
const lockAnswer = async (answer: Promise<LockAnswer>, version: number) => {
  const result = await answer;
  return result.ok ? empty(200, { "X-WOPI-ItemVersion": String(version) }) : empty(409, { "X-WOPI-Lock": result.current, "X-WOPI-LockFailureReason": result.current ? "Locked by another session" : "Not locked" });
};
async function fileOperation(req: Request, fileId: string) {
  switch ((req.headers.get("x-wopi-override") || "").toUpperCase()) {
    case "LOCK": {
      const { access } = await admittedToWrite(req, fileId);
      const lock = lockIdOf(req, "x-wopi-lock");
      return await lockAnswer(req.headers.has("x-wopi-oldlock") ? relockFile(fileId, lock, lockIdOf(req, "x-wopi-oldlock")) : lockFile(fileId, lock), access.file.version);
    }
    case "REFRESH_LOCK": {
      const { access } = await admittedToWrite(req, fileId);
      return await lockAnswer(refreshLock(fileId, lockIdOf(req, "x-wopi-lock")), access.file.version);
    }
    case "UNLOCK": {
      const { access } = await admittedToWrite(req, fileId);
      return await lockAnswer(unlockFile(fileId, lockIdOf(req, "x-wopi-lock")), access.file.version);
    }
    case "GET_LOCK": {
      await admitted(req, fileId);
      return empty(200, { "X-WOPI-Lock": (await currentLock(fileId))?.lock_id ?? "" });
    }
    default:
      // PUT_RELATIVE, RENAME_FILE, DELETE and whatever else there is.
      await admitted(req, fileId);
      return empty(501);
  }
}

async function answered(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Refusal) return error.response;
    // Read-only while the instance moves: the office server tries again.
    if (error instanceof HttpError && error.status < 500) return empty(error.status === 423 ? 500 : 404);
    console.error("WOPI:", error instanceof Error ? error.message : error);
    return empty(serverError(error));
  }
}
const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function wopiRequest(req: Request, fileId: string, rest: string[]): Promise<Response> {
  const contents = rest.length === 1 && rest[0] === "contents";
  if (!FILE_ID.test(fileId) || (rest.length && !contents)) return empty(404);
  return await answered(() => (req.method === "GET" ? (contents ? getFile(req, fileId) : checkFileInfo(req, fileId)) : contents ? putFile(req, fileId) : fileOperation(req, fileId)));
}
