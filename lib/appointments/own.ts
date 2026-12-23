// Whose booking page and types a command may change (#1655): everyone their
// own, full members only, while the block is on.
import { z } from "zod";
import { HttpError } from "../auth";
import { one } from "../db";
import { fullMember } from "../scheduling/meetings";
import type { Identity } from "../types";
import { requireModuleIn } from "../workspace-modules";
import type { TypeRow } from "./store";

export const uuid = z.uuid();
export const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};
export async function requireOwn(user: Identity, workspaceId: string) {
  if (!(await fullMember(user, workspaceId))) fail(403, "Keine Berechtigung für diesen Arbeitsbereich.");
  await requireModuleIn("appointments", workspaceId);
}
export async function ownType(user: Identity, typeId: string) {
  const row = await one<TypeRow & { workspace_id: string }>("SELECT t.*,p.workspace_id FROM appt_types t JOIN appt_pages p ON p.id=t.page_id WHERE t.id=? AND p.user_id=?", typeId, user.id);
  if (!row) return fail(404, "Diese Terminart gibt es nicht (mehr).");
  await requireOwn(user, row.workspace_id);
  return row;
}
