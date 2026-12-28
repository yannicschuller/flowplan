// A new text document, spreadsheet or presentation in a folder, empty or
// with something to start from (`start`, modules/office/office-start/; `today`: the day it is where the person is)
// (#1664, POST /api/office/new), stored like an upload: the folder's rights,
// names, quota and storage (modules/files/page-upload.ts). Only while there is an
// office server that can edit it.
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { registeredCommandRunner, type CommandRunner } from "@/modules/platform/command-runner";
import { all, id, one, run } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { contentLocale } from "@/modules/platform/content-locale";
import { sanitizeFileName } from "@/modules/shared/file-name";
import { requireFolder } from "./folders";
import { requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import { incomingDir } from "@/modules/files/multipart-stream";
import { blankOfficeFile } from "@/modules/office/office-blank";
import { newOfficeExtension, newOfficeKinds, OFFICE_KINDS, OFFICE_START_IDS, officeStarts } from "@/modules/files/office-edit";
import { OFFICE_MIMES } from "@/modules/shared/office-formats";
import { NEW_FILE_SESSION } from "@/modules/office/office-locks";
import { OFFICE_TEXTS } from "@/modules/instance/office-server-address";
import { officeOffer } from "@/modules/office/office-server";
import { storeUploadFile } from "@/modules/files/page-upload";
import { uploadsDir } from "@/modules/platform/storage";
import { pagesChanged } from "@/modules/workspaces/workspace-live";
import type { Identity } from "@/modules/shared/types";

const input = z.object({ pageId: z.uuid().optional(), spaceId: z.uuid().optional(), kind: z.enum(OFFICE_KINDS), name: z.string().trim().min(1).max(190), start: z.enum(OFFICE_START_IDS).optional(), today: z.iso.date().optional() });
const blankExtension = z.enum(["docx", "xlsx", "pptx", "odt", "ods", "odp"]);
export async function newOfficeFile(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const { pageId: into, spaceId, kind, name, start, today } = input.parse(raw);
  if (start && !officeStarts(kind).includes(start)) throw new HttpError(400, "Ungültige Eingabe.");
  const pageId = into ?? (await officeFolder(user, z.uuid().parse(spaceId)));
  const page = await requireFolder(user, pageId, true);
  if (page.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  await requireModuleIn("folders", page.workspace_id);
  const offer = await officeOffer(5000);
  if (!offer || !newOfficeKinds(offer).includes(kind)) throw new HttpError(409, OFFICE_TEXTS.off);
  const extension = blankExtension.parse(newOfficeExtension(offer.newFormat, kind));
  // Another office server may want OpenDocument: those are only made empty.
  if (start && !["docx", "xlsx", "pptx"].includes(extension)) throw new HttpError(400, "Ungültige Eingabe.");
  const content = start ? (await import("@/modules/office/office-start")).startedOfficeFile(start, contentLocale(), today ? new Date(`${today}T00:00:00Z`) : undefined) : blankOfficeFile(extension);
  const file = { id: id(), name: sanitizeFileName(`${name.replace(new RegExp(`\\.${extension}$`, "i"), "")}.${extension}`), mime: OFFICE_MIMES[extension], size: content.length };
  mkdirSync(incomingDir(uploadsDir()), { recursive: true });
  const path = resolve(incomingDir(uploadsDir()), `office-${randomBytes(12).toString("hex")}`);
  writeFileSync(path, content, { flag: "wx", mode: 0o600 });
  try {
    await storeUploadFile(user, page, { ...file, path, folder: true });
  } finally {
    rmSync(path, { force: true });
  }
  // The first editing session fills it instead of adding a version.
  await run("UPDATE files SET version_session=? WHERE id=? AND version=1", `${NEW_FILE_SESSION}${file.id}`, file.id);
  pagesChanged([page.id]);
  return { id: file.id, pageId: page.id, url: `/api/files/${file.id}`, name: (await one<{ name: string }>("SELECT name FROM files WHERE id=?", file.id))!.name, mime: file.mime };
}

// "Neue Seite" → Office: the folder "Office" at the top of the space, made
// the first time. One the person may not write to does not count.
async function officeFolder(user: Identity, spaceId: string): Promise<string> {
  const space = await one<{ workspace_id: string }>("SELECT workspace_id FROM spaces WHERE id=?", spaceId);
  if (!space) throw new HttpError(404, "Bereich nicht gefunden.");
  const found = await all<{ id: string }>("SELECT id FROM pages WHERE space_id=? AND kind='folder' AND title='Office' AND parent_id IS NULL AND parent_row_id IS NULL AND deleted_at IS NULL AND archived_at IS NULL AND locked=0 ORDER BY created_at,id LIMIT 20", spaceId);
  for (const { id: folder } of found)
    try {
      return (await requireFolder(user, folder, true)).id;
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
    }
  const made = await registeredCommandRunner()(user, { action: "page.create", workspaceId: space.workspace_id, spaceId, title: "Office", kind: "folder" });
  return z.object({ id: z.string() }).parse(made).id;
}
