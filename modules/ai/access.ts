// What the AI may read: the one place that decides whether content goes
// into a prompt. Every AI feature checks with aiMayRead / aiFilter /
// requireAiRead before it puts a page, a record or a search result into a
// prompt – also for the text a person selected in the editor.
//
// A page (and every record of a database page) is readable for the AI when
//   1. the person may read it (page permissions, record access),
//   2. it is not in the trash (nor any page above it, nor its space),
//   3. it is not inside a journal protected with a PIN or below a protected
//      page (#950) – even while unlocked,
//      nor in an end-to-end encrypted space (modules/auth/e2ee-server.ts),
//   4. no manager marked it, a page above it or its space "Für KI gesperrt"
//      (ai_blocks) – this beats every personal rule,
//   5. the person's own rules allow it: the closest rule wins
//      (page → parent pages → space → workspace), an exclusion beats an
//      inclusion on the same level; without a rule, scope "all" allows and
//      scope "selected" excludes.
// For Apple's on-device model in the apps (modules/ai/device.ts) the same
// rules apply but 3. only in part: end-to-end encrypted spaces are open to
// it – the decrypted text never leaves the device.

import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { and, asc, count, eq, sql } from "drizzle-orm";
import { audit, lockFor, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { aiAccessRulesTable } from "@/modules/platform/db-schema/ai-access-rules";
import { aiBlocksTable } from "@/modules/platform/db-schema/ai-blocks";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { memberRole, pageRole, requirePage, spaceRole } from "@/modules/workspaces/permissions";
import { canSharePage } from "@/modules/workspaces/page-share";
import { canManageSpace } from "@/modules/workspaces/space-manage";
import type { Identity, Page, Space } from "@/modules/shared/types";
import { assertSettingsCaller } from "./settings";
import { mapAsync } from "@/modules/shared/each-async";
import { aiRuleMode, allAiBlocks } from "./access-read";

export {
  AI_BLOCKED_MESSAGE,
  aiDeviceExcludedPages,
  aiExcludedPages,
  aiFilter,
  aiMayRead,
  aiPageAccess,
  aiReadablePages,
  aiSpaceOpen,
  requireAiRead,
  type AiTarget,
} from "./access-read";

const ar = aiAccessRulesTable;

// ---- The person's rules ----

const MAX_RULES = 500;
const ruleKind = z.enum(["workspace", "space", "page"]);
const ruleInput = z.object({ targetId: z.string().min(1).max(100), mode: aiRuleMode.nullable() });
export async function setAiRule(user: Identity, raw: Parameters<typeof ruleInput.parse>[0]) {
  assertSettingsCaller(user);
  const b = ruleInput.parse(raw);
  if (b.mode === null) {
    await orm.delete(ar).where(and(eq(ar.user_id, user.id), eq(ar.target_id, b.targetId)));
    return { rules: await aiRules(user) };
  }
  let kind: z.infer<typeof ruleKind>, workspaceId: string;
  // Raw: the whole space row, read as a Space for spaceRole().
  const space = await one<Space>("SELECT * FROM spaces WHERE id=?", b.targetId);
  if ((await orm.select({ one: sql`1` }).from(workspacesTable).where(eq(workspacesTable.id, b.targetId)).limit(1)).length) {
    if (!(await memberRole(user, b.targetId))) throw new HttpError(403, "Keine Berechtigung für diesen Arbeitsbereich.");
    kind = "workspace";
    workspaceId = b.targetId;
  } else if (space) {
    // Only spaces the person can open; others (private ones) do not exist
    // for them – not even by name in the answer.
    if (space.deleted_at || !(await spaceRole(user, space))) throw new HttpError(404, "Bereich nicht gefunden.");
    kind = "space";
    workspaceId = space.workspace_id;
  } else {
    const page = await requirePage(user, b.targetId);
    kind = "page";
    workspaceId = page.workspace_id;
  }
  // In the command's transaction: a person's rules are counted one at a time.
  await lockFor(`ai-access-rules:${user.id}`);
  const rules = Number((await orm.select({ n: count() }).from(ar).where(eq(ar.user_id, user.id)))[0]?.n || 0);
  if (rules >= MAX_RULES && !(await orm.select({ one: sql`1` }).from(ar).where(and(eq(ar.user_id, user.id), eq(ar.target_id, b.targetId))).limit(1)).length)
    throw new HttpError(400, "Höchstens 500 Regeln für den KI-Zugriff.");
  await orm
    .insert(ar)
    .values({ user_id: user.id, target_id: b.targetId, kind, workspace_id: workspaceId, mode: b.mode })
    .onConflictDoUpdate({ target: [ar.user_id, ar.target_id], set: { mode: sql`excluded.mode` } });
  return { rules: await aiRules(user) };
}

// The person's rules with names, for the settings – a name only where the
// person can still open the target (left a private space: no name).
async function ruleTitle(user: Identity, kind: z.infer<typeof ruleKind>, targetId: string) {
  if (kind === "workspace") {
    if (!(await memberRole(user, targetId))) return "";
    return (await orm.select({ name: workspacesTable.name }).from(workspacesTable).where(eq(workspacesTable.id, targetId)).limit(1))[0]?.name || "";
  }
  // Raw: whole space and page rows, read as a Space and a Page for
  // spaceRole() and pageRole().
  if (kind === "space") {
    const space = await one<Space>("SELECT * FROM spaces WHERE id=?", targetId);
    return space && await spaceRole(user, space) ? space.name : "";
  }
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", targetId);
  return page && await pageRole(user, page) ? page.title : "";
}
export async function aiRules(user: Identity, workspaceId?: string) {
  const rows = await orm
    .select({ target_id: ar.target_id, kind: ar.kind, workspace_id: ar.workspace_id, mode: ar.mode })
    .from(ar)
    .where(and(eq(ar.user_id, user.id), workspaceId ? eq(ar.workspace_id, workspaceId) : undefined))
    .orderBy(asc(ar.kind), asc(ar.target_id));
  return await mapAsync(rows, async (r) => {
    const kind = ruleKind.parse(r.kind);
    return {
      targetId: r.target_id,
      kind,
      workspaceId: r.workspace_id,
      mode: aiRuleMode.parse(r.mode),
      title: await ruleTitle(user, kind, r.target_id),
    };
  });
}

// ---- "Für KI gesperrt" (managers of a page or space, for everyone) ----

const blockInput = z.object({ targetId: z.uuid(), kind: z.enum(["page", "space"]), blocked: z.boolean() });
async function managedTarget(user: Identity, targetId: string, kind: "page" | "space") {
  if (kind === "space") {
    // Raw: the whole space row, read as a Space for canManageSpace().
    const space = await one<Space>("SELECT * FROM spaces WHERE id=?", targetId);
    if (!space || !(await memberRole(user, space.workspace_id))) throw new HttpError(404, "Bereich nicht gefunden.");
    return { workspaceId: space.workspace_id, spaceId: space.id, canManage: !user.apiScope && await canManageSpace(user, space), page: null };
  }
  const page = await requirePage(user, targetId);
  return { workspaceId: page.workspace_id, spaceId: page.space_id, canManage: await canSharePage(user, page), page };
}
export async function setAiBlock(user: Identity, raw: Parameters<typeof blockInput.parse>[0]) {
  assertSettingsCaller(user);
  const b = blockInput.parse(raw);
  const target = await managedTarget(user, b.targetId, b.kind);
  if (!target.canManage)
    throw new HttpError(403, "Nur Eigentümer des Arbeitsbereichs oder des Bereichs dürfen das ändern.");
  if (b.blocked)
    await orm
      .insert(aiBlocksTable)
      .values({ target_id: b.targetId, kind: b.kind, workspace_id: target.workspaceId, created_by: user.id, created_at: Date.now() })
      .onConflictDoNothing({ target: aiBlocksTable.target_id });
  else await orm.delete(aiBlocksTable).where(eq(aiBlocksTable.target_id, b.targetId));
  await audit(user.id, b.blocked ? "ai.block" : "ai.unblock", b.targetId, b.kind);
  return await aiBlockInfo(user, b.targetId, b.kind);
}
// Whether a page or space is closed to the AI, and by what.
export async function aiBlockInfo(user: Identity, targetId: string, kind: "page" | "space") {
  const target = await managedTarget(user, targetId, kind);
  const blocks = await allAiBlocks();
  let inherited: "space" | "page" | null = null;
  if (kind === "page") {
    if (blocks.has(target.spaceId)) inherited = "space";
    else {
      const seen = new Set<string>();
      // Raw: the whole page row (target.page is a Page).
      for (let p = target.page; p?.parent_id && !seen.has(p.id); p = await one<Page>("SELECT * FROM pages WHERE id=?", p.parent_id) || null) {
        seen.add(p.id);
        if (blocks.has(p.parent_id)) {
          inherited = "page";
          break;
        }
      }
    }
  }
  return { blocked: blocks.has(targetId), inherited, canManage: target.canManage };
}
