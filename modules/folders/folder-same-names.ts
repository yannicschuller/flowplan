// folder.sameNames: which of these names a folder already has (the question
// before an upload into it, #1659), with what a new version would need
// (modules/file-versions/file-versions.ts).
import { z } from "zod";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { one } from "@/modules/platform/db";
import { INKED, versionChange, versionLimits } from "@/modules/file-versions/file-versions";
import { sanitizeFileName } from "@/modules/shared/file-name";
import type { Identity } from "@/modules/shared/types";
import { requireFolder } from "./folders";

export type SameName = { name: string; file: { id: string; name: string; mime: string; version: number; annotated: boolean; replaceable: boolean } };
export async function sameNames(user: Identity, input: Parameters<CommandRunner>[1]): Promise<{ files: SameName[]; limits: { max: number; days: number } }> {
  const body = z.object({ pageId: z.uuid(), names: z.array(z.string().min(1).max(1000)).min(1).max(1000) }).parse(input);
  const page = await requireFolder(user, body.pageId, true);
  const files: SameName[] = [];
  for (const name of new Set(body.names)) {
    const file = await one<{ id: string; name: string; mime: string; version: number; inked: number }>(
      `SELECT f.id,f.name,f.mime,f.version,(SELECT COUNT(*) FROM file_ink i WHERE i.file_id=f.id AND ${INKED}) inked FROM files f WHERE f.page_id=? AND f.in_folder=1 AND f.deleted_at IS NULL AND lower(f.name)=lower(?) LIMIT 1`,
      page.id,
      sanitizeFileName(name),
    );
    if (file) files.push({ name, file: { id: file.id, name: file.name, mime: file.mime, version: Number(file.version), annotated: Number(file.inked) > 0, replaceable: !(await versionChange(user, file.id)).blocked } });
  }
  return { files, limits: await versionLimits() };
}
