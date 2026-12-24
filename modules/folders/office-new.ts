// A new, empty text document, spreadsheet or presentation in a folder
// (#1664, POST /api/office/new), stored like an upload: the folder's rights,
// names, quota and storage (modules/files/page-upload.ts). Only while there is an
// office server that can edit it.
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { id, one, run } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { sanitizeFileName } from "@/modules/shared/file-name";
import { requireFolder } from "./folders";
import { requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import { incomingDir } from "@/modules/files/multipart-stream";
import { blankOfficeFile } from "@/modules/office/office-blank";
import { newOfficeExtension, newOfficeKinds, OFFICE_KINDS } from "@/modules/files/office-edit";
import { OFFICE_MIMES } from "@/modules/shared/office-formats";
import { NEW_FILE_SESSION } from "@/modules/office/office-locks";
import { OFFICE_TEXTS } from "@/modules/instance/office-server-address";
import { officeOffer } from "@/modules/office/office-server";
import { storeUploadFile } from "@/modules/files/page-upload";
import { uploadsDir } from "@/modules/platform/storage";
import { pagesChanged } from "@/modules/workspaces/workspace-live";
import type { Identity } from "@/modules/shared/types";

const input = z.object({ pageId: z.uuid(), kind: z.enum(OFFICE_KINDS), name: z.string().trim().min(1).max(190) });
const blankExtension = z.enum(["docx", "xlsx", "pptx", "odt", "ods", "odp"]);
export async function newOfficeFile(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const { pageId, kind, name } = input.parse(raw);
  const page = await requireFolder(user, pageId, true);
  if (page.locked) throw new HttpError(409, "Diese Seite ist gesperrt.");
  await requireModuleIn("folders", page.workspace_id);
  const offer = await officeOffer(5000);
  if (!offer || !newOfficeKinds(offer).includes(kind)) throw new HttpError(409, OFFICE_TEXTS.off);
  const extension = blankExtension.parse(newOfficeExtension(offer.newFormat, kind));
  const content = blankOfficeFile(extension);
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
  return { id: file.id, url: `/api/files/${file.id}`, name: (await one<{ name: string }>("SELECT name FROM files WHERE id=?", file.id))!.name, mime: file.mime };
}
