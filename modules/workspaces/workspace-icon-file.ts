// GET /api/workspace-icon/<workspace id>: a workspace's uploaded symbol as
// an image, for its members and guests (the desktop app's instance rail
// fetches it with the profile's own session, modules/workspaces/desktop-identity.ts).
// Anything else – no such workspace, not a member, a symbol that is no
// image – is the same 404.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { one } from "@/modules/platform/db";
import { requireMember } from "./permissions";
import type { Identity } from "@/modules/shared/types";
import { workspaceIconFile } from "./workspace-icon";

export async function workspaceIconOf(user: Identity, workspaceId: string) {
  const missing = () => new HttpError(404, "Nicht gefunden.");
  const id = z.uuid().safeParse(workspaceId);
  if (!id.success) throw missing();
  try {
    await requireMember(user, id.data);
  } catch {
    throw missing();
  }
  const row = await one<{ icon: string | null }>("SELECT icon FROM workspaces WHERE id=?", id.data);
  const file = workspaceIconFile(row?.icon);
  if (!file) throw missing();
  return file;
}
