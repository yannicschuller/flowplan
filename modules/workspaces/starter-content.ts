// "Startinhalt für neue Konten" (#381, Administration → Instanz): an
// administrator picks one space, and every account that gets its personal
// workspace from now on (first sign-in with e-mail and password, SSO, LDAP
// or SCIM; modules/workspaces/seed.ts ensureWorkspace) finds a copy of its pages there –
// sub-pages, databases with records, fields and views, whiteboards,
// dashboards, notebooks, workflows and their files (protected pages not,
// #950), through the same copy
// as "Seite duplizieren" (modules/documents/page-tree.ts duplicatePages). Comments,
// version history, shares and public links, permissions and presence stay
// behind: duplicatePages copies none of them. The pages are read as the
// administrator who chose the space, so nobody gets what that person
// could not read; the copy belongs to the new account.
//
// Existing accounts keep their workspaces, and demo accounts their own
// examples (modules/auth/demo.ts). If the space is gone or the copy fails, the
// account still gets its workspace, with the built-in pages, and the
// server log says why.
import { z } from "zod";
import { errorText } from "@/modules/platform/error-message";
import { HttpError } from "@/modules/platform/http-error";
import { and, asc, count, eq, isNull, ne } from "drizzle-orm";
import { all, inSavepoint, one, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { encryptedSpace } from "./encrypted-space";
import { forEachAsync } from "@/modules/shared/each-async";
import { instanceSettings, type InstanceSettings } from "@/modules/instance/instance-settings";
import { spaceRole } from "./permissions";
import { protectedTreeIds } from "./protected-tree";
import { createWorkspace, seedExamples, seedWelcome } from "./workspace-create";
import { spaceContentSteps } from "./space-content-registry";
import type { Identity, Page, Space, User } from "@/modules/shared/types";

// An account as the copy acts for it: its own page and space grants count
// (group_members), never the administration.
async function actingAs(userId: string | null | undefined): Promise<Identity | null> {
  if (!userId) return null;
  const user = await one<User>("SELECT * FROM users WHERE id=? AND disabled=0 AND demo_until IS NULL", userId);
  return user ? { ...user, groups: [], isAdmin: false } : null;
}

// Why a space cannot be starter content for `reader`, or null when it can.
type StarterProblem = "space gone" | "space end-to-end encrypted" | "space not readable by the administrator who chose it";
async function unusable(reader: Identity, space: Space | undefined): Promise<StarterProblem | null> {
  if (!space || space.deleted_at) return "space gone";
  if (await encryptedSpace(space.id)) return "space end-to-end encrypted";
  if (!(await spaceRole(reader, space))) return "space not readable by the administrator who chose it";
  return null;
}

// Spaces an administrator may choose: readable to them, not in the trash,
// not end-to-end encrypted (the server cannot read those pages).
export async function starterSpaceChoices(admin: Identity) {
  const spaces = await all<Space & { workspace_name: string; encrypted?: number }>(
    "SELECT s.*,w.name workspace_name FROM spaces s JOIN workspaces w ON w.id=s.workspace_id JOIN members m ON m.workspace_id=s.workspace_id AND m.user_id=? WHERE s.deleted_at IS NULL ORDER BY lower(w.name),lower(s.name)",
    admin.id,
  );
  const out: { id: string; name: string; workspace: string }[] = [];
  for (const s of spaces) if (!s.encrypted && (await spaceRole(admin, s))) out.push({ id: s.id, name: s.name, workspace: s.workspace_name });
  return out;
}

// The chosen space as Administration → Instanz shows it: null when none is
// chosen; `problem` when new accounts would get the built-in pages instead.
export async function starterSpaceStatus(settings?: InstanceSettings) {
  const { starterSpace, starterBy } = settings ?? (await instanceSettings());
  if (!starterSpace) return null;
  const space = await one<Space & { workspace_name: string }>(
    "SELECT s.*,w.name workspace_name FROM spaces s JOIN workspaces w ON w.id=s.workspace_id WHERE s.id=?",
    starterSpace,
  );
  const reader = await actingAs(starterBy);
  const problem: StarterProblem | "admin gone" | null = !reader ? "admin gone" : await unusable(reader, space);
  return {
    id: starterSpace,
    name: space?.name ?? null,
    workspace: space?.workspace_name ?? null,
    pages: space
      ? Number((await orm.select({ n: count() }).from(pagesTable).where(and(eq(pagesTable.space_id, space.id), isNull(pagesTable.deleted_at), isNull(pagesTable.template_draft))))[0]?.n ?? 0)
      : 0,
    problem,
  };
}

// What admin.settings may store: the chooser of a space is the
// administrator who saves it (never taken from the request), and only a
// space they may read.
const starterSettings = z.transform((input) => {
  if (!z.util.isObject(input) && !Array.isArray(input)) return input;
  const next = { ...input };
  if ("starterBy" in next) delete next.starterBy;
  return next;
});
export async function starterSettingsInput(admin: Identity, input: z.input<typeof starterSettings>) {
  const next = starterSettings.parse(input);
  if (!z.util.isObject(next) || !("starterSpace" in next)) return next;
  const chosen = next.starterSpace;
  if (chosen === null || chosen === "") {
    next.starterSpace = null;
    next.starterBy = null;
    return next;
  }
  const parsed = z.string().safeParse(chosen);
  if (!parsed.success) throw new HttpError(400, "Ungültige Eingabe.");
  const space = await one<Space>("SELECT * FROM spaces WHERE id=?", parsed.data);
  const problem = await unusable(admin, space);
  if (problem === "space end-to-end encrypted")
    throw new HttpError(409, "Ein Ende-zu-Ende-verschlüsselter Bereich kann kein Startinhalt sein.");
  if (problem) throw new HttpError(404, "Bereich nicht gefunden.");
  next.starterBy = admin.id;
  return next;
}

// Copies the chosen space's pages into `spaceId` for `owner`. False (and a
// line in the server log) when there is nothing to copy or it fails; the
// copy then leaves nothing behind.
export async function copyStarterContent(settings: InstanceSettings, owner: Identity, workspaceId: string, spaceId: string) {
  const source = settings.starterSpace;
  if (!source) return false;
  // Outside the try: a missing registration is a fault of the build, not a
  // reason to give the account the built-in pages without a word.
  const { duplicatePages } = spaceContentSteps();
  try {
    const reader = await actingAs(settings.starterBy);
    if (!reader) throw new Error("the administrator who chose the space is gone");
    const space = await one<Space>("SELECT * FROM spaces WHERE id=?", source);
    const problem = await unusable(reader, space);
    if (problem) throw new Error(problem);
    // Protected pages (#950) and everything below them stay behind: the
    // copy has no session to unlock them, and new accounts would not know
    // the password.
    const shielded = await protectedTreeIds(space!.workspace_id);
    const pages = (
      await all<Page>(
        "SELECT * FROM pages WHERE space_id=? AND workspace_id=? AND deleted_at IS NULL AND template_draft IS NULL ORDER BY position,id",
        space!.id,
        space!.workspace_id,
      )
    ).filter((p) => !shielded.has(p.id));
    // A savepoint: a failed copy is undone, the workspace stays.
    await inSavepoint(() => duplicatePages(reader, pages, workspaceId, spaceId, undefined, owner));
    return true;
  } catch (error) {
    console.error(`Starter content (space ${source}) not copied for account ${owner.id}, using the built-in pages:`, errorText(error));
    return false;
  }
}

// A new personal workspace with the starter content, or with the built-in
// welcome page and examples when none is chosen or it cannot be copied.
export async function createPersonalWorkspace(userId: string, name: string) {
  const settings = await instanceSettings();
  const owner = await one<User>("SELECT * FROM users WHERE id=?", userId);
  if (!settings.starterSpace || !owner) return await createWorkspace(userId, name, true);
  const identity: Identity = { ...owner, groups: [], isAdmin: false };
  return await transaction(async () => {
    const wid = await createWorkspace(userId, name, false, false);
    const sid = (await orm.select({ id: spacesTable.id }).from(spacesTable).where(eq(spacesTable.workspace_id, wid)).limit(1))[0]!.id;
    if (!(await copyStarterContent(settings, identity, wid, sid))) {
      await seedWelcome(wid, sid, userId);
      await seedExamples(wid, sid, userId);
      return wid;
    }
    if (settings.starterKeepWelcome) {
      // The welcome page first, then the starter pages in their order.
      const home = await seedWelcome(wid, sid, userId);
      const roots = (
        await orm
          .select({ id: pagesTable.id })
          .from(pagesTable)
          .where(and(eq(pagesTable.space_id, sid), isNull(pagesTable.parent_id), ne(pagesTable.id, home)))
          .orderBy(asc(pagesTable.position), asc(pagesTable.id))
      ).map((p) => p.id);
      await forEachAsync([home, ...roots], async (page, i) => await orm.update(pagesTable).set({ position: i }).where(eq(pagesTable.id, page)));
    }
    return wid;
  }, identity);
}
