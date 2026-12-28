// Opening an office file in the editor (#1664): who may, and the token the
// office server shows Flowplan with every request afterwards.
//
// A token is 32 random bytes; only its hash is stored (office_tokens). It is
// for one file and one person and tied to the web session it came from: when
// that ends – signed out, expired, the account disabled or deleted – so does
// the token, at the latest after TOKEN_MS. It carries no right of its own:
// officeAccess() asks for the person's rights anew on every request, so a
// removed member, a locked, archived or deleted page and a closed journal
// count at once.
//
// Not opened at all: files of end-to-end encrypted spaces (the server cannot
// read them), of protected pages and journals with a PIN (their unlocking
// ends after a while, and with it the editor would lose what was typed –
// and their content would lie in the office server's cache), files of chat
// messages, and for API tokens.
import { randomBytes } from "node:crypto";
import { one, run } from "@/modules/platform/db";
import { allow } from "@/modules/platform/action-limits";
import { hash, identityOfSession } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { readableFile, type StoredFile } from "@/modules/files/file-access";
import { extensionOf } from "@/modules/files/file-kinds";
import { versionChange } from "@/modules/file-versions/file-versions";
import { pageShielded } from "@/modules/workspaces/page-locks";
import { OFFICE_TEXTS } from "@/modules/instance/office-server-address";
import { discovery, editorUrl, officeOffer, officeServer, wopiSource } from "./office-server";
import { officeModeFor, type OfficeMode } from "@/modules/files/office-edit";
import { isOfficeExtension } from "@/modules/shared/office-formats";
import type { Identity, Page } from "@/modules/shared/types";

// Ten hours, as the WOPI documentation recommends: OnlyOffice cannot be
// given a new token while a document is open.
export const TOKEN_MS = 10 * 3_600_000;
export const OFFICE_REFUSALS = {
  encrypted: "Dateien in verschlüsselten Bereichen lassen sich nicht im Office-Editor öffnen.",
  shielded: "Dateien auf geschützten Seiten und in Journalen mit PIN lassen sich nicht im Office-Editor öffnen.",
  chat: "Dateien aus dem Chat lassen sich nicht im Office-Editor öffnen. Lege sie zuerst in einem Ordner ab.",
  format: "Diese Art von Datei öffnet der Office-Server nicht.",
  down: "Der Office-Server antwortet gerade nicht. Versuche es später noch einmal.",
  session: "Der Office-Editor lässt sich nur angemeldet im Browser öffnen.",
} as const;

export type OfficeAccess = { file: StoredFile & { version: number; size: number; sha256: string | null; content_at: number | null; created_at: string; created_by: string | null }; page: Page; canEdit: boolean };
// What the person may do with the file right now. 404 for whatever they may
// not read, like every other way to a file.
export async function officeAccess(user: Identity, fileId: string): Promise<OfficeAccess> {
  await readableFile(user, fileId);
  const file = await one<OfficeAccess["file"] & { deleted_at: string | null; chat_channel_id: string | null }>("SELECT * FROM files WHERE id=?", fileId);
  if (!file || file.deleted_at) throw new HttpError(404, "Datei fehlt.");
  if (!file.page_id) throw new HttpError(409, OFFICE_REFUSALS.chat);
  const page = await one<Page & { archived_at?: string | null }>("SELECT * FROM pages WHERE id=?", file.page_id);
  if (!page || page.deleted_at) throw new HttpError(404, "Datei fehlt.");
  if (await isEncryptedPage(page)) throw new HttpError(409, OFFICE_REFUSALS.encrypted);
  let canEdit = false;
  if (!page.archived_at && !user.apiScope)
    try {
      canEdit = !(await versionChange(user, fileId)).blocked;
    } catch (error) {
      // Read through another page that shows it: to look at only.
      if (!(error instanceof HttpError) || error.status !== 404) throw error;
    }
  return { file: { ...file, version: Number(file.version), size: Number(file.size || 0) }, page, canEdit };
}

// For the app: how the office server would open this file for this person;
// null where it does not (GET /api/files/<id>/name).
export async function officeModeOf(user: Identity, fileId: string, name: string): Promise<OfficeMode | null> {
  const offer = await officeOffer();
  if (!offer || user.apiScope || !officeModeFor(offer, name)) return null;
  try {
    const { page, canEdit } = await officeAccess(user, fileId);
    return (await pageShielded(page.id)) ? null : officeModeFor(offer, name, canEdit);
  } catch (error) {
    if (error instanceof HttpError) return null;
    throw error;
  }
}

export type OfficeSession = {
  name: string;
  mode: OfficeMode;
  // Where the page posts the token to, and the only origin it listens to.
  action: string;
  origin: string;
  token: string;
  // When the token ends (ms since 1970), as WOPI's access_token_ttl.
  ttl: number;
};
// How often one person may open files, in the office server's editor and in
// K-Note's own ones together.
export function limitOpening(user: Identity) {
  if (!allow(`office:${user.id}`, 300, 3_600_000)) throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
}
export async function openOfficeFile(user: Identity, sessionHash: string | null, fileId: string, options: { origin: string; language: string; dark?: boolean; view?: boolean }): Promise<OfficeSession> {
  const server = await officeServer();
  if (!server) throw new HttpError(404, OFFICE_TEXTS.off);
  if (!sessionHash || user.apiScope) throw new HttpError(403, OFFICE_REFUSALS.session);
  limitOpening(user);
  const { file, page, canEdit } = await officeAccess(user, fileId);
  if (await pageShielded(page.id)) throw new HttpError(409, OFFICE_REFUSALS.shielded);
  const extension = extensionOf(file.name);
  const found = await discovery(server);
  if (!found) throw new HttpError(503, OFFICE_REFUSALS.down, { service: "office", host: server.internal });
  const actions = isOfficeExtension(extension) ? found.actions.get(extension) : undefined;
  if (!actions) throw new HttpError(415, OFFICE_REFUSALS.format);
  const mode: OfficeMode = canEdit && !options.view && actions.edit ? "edit" : "view";
  const token = randomBytes(32).toString("base64url"),
    now = Date.now();
  await run("INSERT INTO office_tokens(id,file_id,user_id,session_hash,may_edit,origin,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)", hash(token), file.id, user.id, sessionHash, mode === "edit" ? 1 : 0, options.origin, now, now + TOKEN_MS);
  return {
    name: file.name,
    mode,
    action: editorUrl(server, (mode === "edit" ? actions.edit : (actions.view ?? actions.edit))!, { source: wopiSource(file.id), language: options.language, dark: !!options.dark }),
    origin: server.origin,
    token,
    ttl: now + TOKEN_MS,
  };
}

// The token of a WOPI request for this file: who it is for, or null. A token
// of another file, of an ended session or of a disabled account is none.
export type OfficeToken = { user: Identity; mayEdit: boolean; origin: string };
export async function officeToken(raw: string, fileId: string, now = Date.now()): Promise<OfficeToken | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(raw)) return null;
  const row = await one<{ user_id: string; session_hash: string; may_edit: number; origin: string }>("SELECT user_id,session_hash,may_edit,origin FROM office_tokens WHERE id=? AND file_id=? AND expires_at>?", hash(raw), fileId, now);
  if (!row) return null;
  const user = await identityOfSession(row.session_hash);
  if (!user || user.id !== row.user_id || user.twoFactorSetup) return null;
  return { user, mayEdit: !!row.may_edit, origin: row.origin };
}

// With the reminders' round (modules/scheduling/reminders.ts): tokens that ended
// or whose session did, and locks nobody holds any more.
export async function officeRound(now = Date.now()) {
  await run("DELETE FROM office_tokens WHERE expires_at<? OR NOT EXISTS(SELECT 1 FROM sessions s WHERE s.token=office_tokens.session_hash)", now);
  await run("DELETE FROM office_locks WHERE expires_at<?", now);
}
