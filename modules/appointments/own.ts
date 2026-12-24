// Whose booking page and types a command may change (#1655): everyone their
// own, full members only, while the block is on. A team's (#1656): the
// workspace's owners and whom they let manage it.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { one } from "@/modules/platform/db";
import { fullMember } from "@/modules/calls/meetings";
import type { Identity } from "@/modules/shared/types";
import { requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import { websiteOrigin } from "./embed";
import { APPOINTMENT_LIMITS } from "./shared";
import type { PageRow, TypeRow } from "./store";

export const uuid = z.uuid();
export const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};
export async function requireOwn(user: Identity, workspaceId: string) {
  if (!(await fullMember(user, workspaceId))) fail(403, "Keine Berechtigung für diesen Arbeitsbereich.");
  await requireModuleIn("appointments", workspaceId);
}
export const ownsWorkspace = async (user: Identity, workspaceId: string) => (await fullMember(user, workspaceId)) === "owner";
export async function mayManage(user: Identity, teamId: string): Promise<boolean> {
  const page = await one<{ workspace_id: string }>("SELECT workspace_id FROM appt_pages WHERE id=? AND user_id IS NULL", teamId);
  const role = page && (await fullMember(user, page.workspace_id));
  return !!role && (role === "owner" || !!(await one("SELECT 1 FROM appt_members WHERE page_id=? AND user_id=? AND manages=1", teamId, user.id)));
}
// A team page for who manages it, or only for the workspace's owners. For
// anybody else there is none.
export async function teamPage(user: Identity, teamId: string, owners = false): Promise<PageRow> {
  const page = await one<PageRow>("SELECT * FROM appt_pages WHERE id=? AND user_id IS NULL", teamId);
  if (!page || !(await mayManage(user, teamId))) return fail(404, "Diese Team-Buchungsseite gibt es nicht (mehr).");
  await requireOwn(user, page.workspace_id);
  if (owners && !(await ownsWorkspace(user, page.workspace_id))) return fail(403, "Das können nur die Eigentümer des Arbeitsbereichs.");
  return page;
}
// One's own type, or one of a team one manages.
export async function ownType(user: Identity, typeId: string) {
  const row = await one<TypeRow & { workspace_id: string; user_id: string | null }>("SELECT t.*,p.workspace_id,p.user_id FROM appt_types t JOIN appt_pages p ON p.id=t.page_id WHERE t.id=?", typeId);
  if (!row || (row.user_id ? row.user_id !== user.id : !(await mayManage(user, row.page_id)))) return fail(404, "Diese Terminart gibt es nicht (mehr).");
  await requireOwn(user, row.workspace_id);
  return { ...row, team: !row.user_id };
}
// The websites that may show the page: origins only, each once.
export const websitesInput = z
  .array(z.string().max(300))
  .max(APPOINTMENT_LIMITS.websites)
  .transform((list, ctx) =>
    [...new Set(list.map((raw) => websiteOrigin(raw) ?? (ctx.addIssue({ code: "custom", message: "Gib nur die Adresse der Website ein, mit https:// und ohne Pfad, zum Beispiel https://www.example.com." }), "")))],
  );
