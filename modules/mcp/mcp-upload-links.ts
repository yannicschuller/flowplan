// A link to send one file (#1751): the MCP tool create_upload_link makes it
// and an assistant that can run commands sends the file there itself (PUT
// /api/mcp/upload/{token}, the raw file as the body), so a file on the
// person's computer needs neither base64 through the model nor a public
// address, and no API token in a command.
//
// The link is the key: 256 random bits, of which only the hash is stored.
// It takes one file with the name given when it was made, for one page, for
// ten minutes, and gives nothing back but the answer of upload_file. It acts
// with the API token that made it: revoked, expired or its person switched
// off, and the link is dead too (the row goes with the token). Rights,
// limits and the type are checked like any upload (modules/databases/upload-request.ts),
// when the link is made and again when the file comes.
//
// Single use: a request claims the link before it reads the file, so two at
// once cannot both store one. A refused or broken upload gives it back, so
// the assistant can try again until it ends.
import { createHash, randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { and, count, eq, gt, lte } from "drizzle-orm";
import { z } from "zod";
import { allow } from "@/modules/platform/action-limits";
import { apiTokenIdentity } from "@/modules/auth/api-tokens";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { mcpUploadLinksTable } from "@/modules/platform/db-schema/mcp-upload-links";
import { orm } from "@/modules/platform/orm";
import { mimeOf } from "@/modules/import-export/importers/html";
import { changeablePage } from "./mcp-page-access";
import { uploadAnswer, type StoredUpload } from "./mcp-upload-answer";
import { receiveBody } from "@/modules/files/multipart-stream";
import { ipKey } from "@/modules/calls/tokens";
import { uploadsDir } from "@/modules/platform/storage";
import type { Identity } from "@/modules/shared/types";
import { acceptUpload, checkUploadStart, uploadTooLarge } from "@/modules/databases/upload-request";
import { maxUploadMbFor } from "@/modules/admin/user-limits";

export const UPLOAD_LINK_MINUTES = 10;
// Links of one person that wait for their file at the same time.
export const UPLOAD_LINKS_OPEN = 100;
// Requests per address and minute, whatever the link.
const PER_MINUTE = 120;

export const uploadLinkInput = z.object({
  pageId: z.uuid().describe("Page the file belongs to (a document, database or whiteboard you may edit), or a folder"),
  name: z.string().trim().min(1).max(255).describe("File name with extension, e.g. flipchart.jpg"),
  alt: z.string().trim().max(500).optional().describe("Alternative text of an image in the returned markdown (default: the name)"),
});
export const UPLOAD_LINK_DESCRIPTION =
  "Returns a link that takes one file from the computer you run on: use it instead of upload_file for local files (photos, PDFs, Office files) when you can run commands. " +
  "Send the file itself as the body with PUT, e.g. `curl -sS -T \"<path of the file>\" \"<uploadUrl>\"` (no form, no API token); the file never passes through this conversation. " +
  "The answer is the one of upload_file, with the ready `markdown` to put into the page with update_page or append_to_page. " +
  `The link works once and for ${UPLOAD_LINK_MINUTES} minutes; after a refused upload you can try again. One link per file. ` +
  "Whoever has the link can send the file, so do not write it into a page or pass it on. Needs edit rights on the page (not locked or encrypted pages); size, storage and type are checked as for every upload.";

const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const GONE = "Dieser Upload-Link gilt nicht (mehr). Erstelle mit create_upload_link einen neuen.";
const l = mcpUploadLinksTable;

export async function createUploadLink(user: Identity, args: z.infer<typeof uploadLinkInput>, now = Date.now()) {
  if (!user.apiTokenId || user.apiScope !== "write") throw new HttpError(403, "Upload-Links gibt es nur mit einem API-Token zum Lesen und Schreiben.");
  const page = await changeablePage(user, args.pageId);
  await orm.delete(l).where(lte(l.expires_at, now));
  const [open] = await orm.select({ n: count() }).from(l).where(eq(l.user_id, user.id));
  if ((open?.n ?? 0) >= UPLOAD_LINKS_OPEN) throw new HttpError(429, "Zu viele offene Upload-Links. Nutze die vorhandenen oder warte, bis sie ablaufen.");
  const token = randomBytes(32).toString("base64url");
  const expires = now + UPLOAD_LINK_MINUTES * 60_000;
  await orm.insert(l).values({
    link_hash: digest(token),
    token_id: user.apiTokenId,
    user_id: user.id,
    page_id: page.id,
    name: args.name,
    alt: args.alt ?? null,
    expires_at: expires,
  });
  return {
    uploadUrl: `${appUrl().replace(/\/$/, "")}/api/mcp/upload/${token}`,
    method: "PUT",
    name: args.name,
    pageId: page.id,
    maxMb: await maxUploadMbFor(user),
    expiresAt: new Date(expires).toISOString(),
  };
}

// The file of a link: its answer is the one of upload_file.
export async function receiveUploadLink(req: Request, token: string, now = Date.now()) {
  const address = ipKey(req.headers);
  if (address && !allow(`mcp-upload:${address}`, PER_MINUTE, 60_000, now)) throw new HttpError(429, "Zu viele Anfragen. Bitte warte eine Minute.");
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new HttpError(404, GONE);
  // A form around the file would end up inside it.
  if (/^multipart\//i.test(req.headers.get("content-type") || "")) throw new HttpError(415, "Sende die Datei selbst als Inhalt der Anfrage (PUT), nicht als Formular.");
  const hash = digest(token);
  const [link] = await orm
    .update(l)
    .set({ claimed: 1 })
    .where(and(eq(l.link_hash, hash), eq(l.claimed, 0), gt(l.expires_at, now)))
    .returning({ token_id: l.token_id, page_id: l.page_id, name: l.name, alt: l.alt });
  if (!link) throw new HttpError(404, GONE);
  let stored: StoredUpload | undefined;
  try {
    const user = await apiTokenIdentity(link.token_id, now);
    if (!user || user.apiScope !== "write") throw new HttpError(404, GONE);
    const page = await changeablePage(user, link.page_id);
    const fields = new Map([["pageId", page.id]]);
    const type = mimeOf(link.name).toLowerCase();
    const length = req.headers.get("content-length");
    const said = length && /^\d{1,15}$/.test(length) ? Number(length) : null;
    // What is known before the file is read: rights, size and room.
    await checkUploadStart(user, fields, { size: said ?? 0, type });
    const maxMb = await maxUploadMbFor(user);
    const file = await receiveBody(req, { uploads: uploadsDir(), prefix: "mcp", maxBytes: maxMb * 1024 * 1024 });
    if (!file) throw uploadTooLarge(maxMb, user);
    try {
      if (!file.size) throw new HttpError(400, "Die Datei ist leer.");
      if (said !== null && said !== file.size) throw new HttpError(400, "Die Datei ist nicht vollständig angekommen.");
      const upload = { name: link.name, type, ...file };
      stored = await acceptUpload(user, fields, upload);
      return uploadAnswer(stored, { claimed: type, size: upload.size, pageId: page.id, alt: link.alt ?? undefined });
    } finally {
      rmSync(file.path, { force: true });
    }
  } finally {
    // Used up with the file, given back without one.
    if (stored) await orm.delete(l).where(eq(l.link_hash, hash));
    else await orm.update(l).set({ claimed: 0 }).where(eq(l.link_hash, hash));
  }
}
