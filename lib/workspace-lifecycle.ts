import { revokeRecordSharesOfPage } from "./record-share";
import { spacePageModeOf } from "./page-mode";
import { forgetPagePresence } from "./page-presence";
import { copyPlans, duplicatePages, plannedId } from "./page-tree";
import { placeAfter } from "./space-order";
import { claimTicketPrefix } from "./ticket-refs";
import { z } from "zod";
import { all, one, run, id, nowText, lockMembership } from "./db";
import { removePages } from "./search-store";
import { removeCellSearch } from "./cell-search";
import { HttpError } from "./auth";
import { isGuest, memberRole, requireMember, spaceRole } from "./permissions";
import type { Field, Identity, Page, Space } from "./types";
import { dropLiveProjectionsOfRoot } from "./shared-live";
import { emptyIntoParent, storedAncestors, storedDescendants } from "./subspaces";
import { pinnedIds } from "./subspace-tree";
import { fileHeirs } from "./file-usage";
import { inWorkspaceOrder } from "./user-workspace-order";
const uuid = z.string().uuid();
// Workspace owners, and editors who own the space – or, for a sub-space
// (#818), a space it sits in. Guests manage none, their own private ones
// included: they read and write there, but share nothing with the team.
export async function canManageSpace(user: Identity, space: Space) {
  const role = await memberRole(user, space.workspace_id);
  if (role === "owner") return true;
  if (role !== "editor" || (await isGuest(user, space.workspace_id))) return false;
  if (space.owner_id === user.id) return true;
  return space.parent_id ? (await storedAncestors(space)).some((s) => s.owner_id === user.id) : false;
}
export async function requireSpaceManager(user: Identity, spaceId: string) {
  const space = await one<Space>("SELECT * FROM spaces WHERE id=?", spaceId);
  if (!space) throw new HttpError(404, "Bereich nicht gefunden.");
  if (!(await canManageSpace(user, space)))
    throw new HttpError(
      403,
      "Nur Bereichs- oder Arbeitsbereichseigentümer dürfen diesen Bereich verwalten.",
    );
  return space;
}
function confirmName(input: unknown, name: string) {
  if (z.string().max(500).parse(input) !== name)
    throw new HttpError(
      409,
      "Der Name stimmt nicht mehr überein. Bitte neu laden und den aktuellen Namen bestätigen.",
    );
}
async function revokePage(pageId: string) {
  await run(
    "DELETE FROM publication_pages WHERE root_id=? OR page_id=?",
    pageId,
    pageId,
  );
  await run("DELETE FROM publications WHERE page_id=?", pageId);
  await run("DELETE FROM publication_parked WHERE page_id=?", pageId);
  await dropLiveProjectionsOfRoot(pageId);
  await run("DELETE FROM share_links WHERE root_id=?", pageId);
  await run("DELETE FROM share_link_pages WHERE page_id=?", pageId);
  await revokeRecordSharesOfPage(pageId);
  await run("DELETE FROM collect_links WHERE page_id=?", pageId);
  await run("UPDATE pages SET public_token=NULL WHERE id=?", pageId);
  await run("UPDATE forms SET enabled=0 WHERE page_id=?", pageId);
  await run("DELETE FROM notifications WHERE page_id=?", pageId);
  await run("DELETE FROM presence WHERE page_id=?", pageId);
  forgetPagePresence(pageId);
}
// Only invoked inside the command transaction. File removal is queued until commit.
// `whole`: the workspace goes with them (purgeWorkspace), nothing is left
// that could still use a file.
export async function purgePages(workspaceId: string, pages: Page[], whole = false) {
  const ids = new Set(pages.map((page) => page.id));
  // Files of these pages that other pages still show (#944: an image moved
  // to another page by copying its address, a record or a board using it)
  // stay and belong to one of those pages from now on – its rights and its
  // workspace's storage, as for any file of that page (no longer an entry of
  // a folder, #1658). Only the others are
  // deleted. One scan of the workspace for the whole batch, and none when
  // the pages have no files.
  const files: string[] = [];
  for (const page of pages)
    for (const f of await all<{ id: string }>("SELECT id FROM files WHERE page_id=?", page.id)) files.push(f.id);
  const heirs = whole || !files.length ? new Map<string, string>() : await fileHeirs(workspaceId, files, ids);
  for (const [fileId, heir] of heirs) {
    await run("UPDATE files SET page_id=?,in_folder=0 WHERE id=?", heir, fileId);
    await run("INSERT INTO search_dirty(page_id,row_id) VALUES(?,?) ON CONFLICT DO NOTHING", heir, `f:${fileId}`);
  }
  // Sever pairs before deleting their endpoints. Remaining relation fields stay visible,
  // but their references to deleted records are removed as referential cleanup.
  for (const page of pages)
    await run(
      "DELETE FROM two_way_relations WHERE left_page=? OR right_page=?",
      page.id,
      page.id,
    );
  for (const db of await all<{ page_id: string; fields: string }>(
    "SELECT d.* FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=?",
    workspaceId,
  )) {
    if (ids.has(db.page_id)) continue;
    const fields = (JSON.parse(db.fields) as Field[]).filter(
      (field) => field.type === "relation" && ids.has(field.relationPage || ""),
    );
    if (!fields.length) continue;
    for (const row of await all<{ id: string; cells: string }>(
      "SELECT id,cells FROM rows WHERE page_id=?",
      db.page_id,
    )) {
      const cells = JSON.parse(row.cells);
      let changed = false;
      for (const field of fields)
        if (Array.isArray(cells[field.id]) && cells[field.id].length) {
          cells[field.id] = [];
          changed = true;
        }
      if (changed)
        await run(
          "UPDATE rows SET cells=?,version=version+1,updated_at=? WHERE id=?",
          JSON.stringify(cells), nowText(),
          row.id,
        );
    }
  }
  for (const page of pages) {
    await revokePage(page.id);
    // What is left of the page's files (the ones still used moved above).
    await run(
      "INSERT INTO pending_file_deletions(id) SELECT id FROM files WHERE page_id=? ON CONFLICT DO NOTHING",
      page.id,
    );
    await run(
      "DELETE FROM form_submissions WHERE form_token IN (SELECT token FROM forms WHERE page_id=?)",
      page.id,
    );
    await run("DELETE FROM grants WHERE resource_id=?", page.id);
    await run(
      "UPDATE pages SET parent_id=NULL WHERE parent_id=? AND workspace_id=?",
      page.id,
      workspaceId,
    );
  }
  // What does not go with the page by itself (no foreign key): search and AI
  // entries, reminders, rules and logs naming the page or its records.
  for (const page of pages) {
    for (const table of ["automation_runs", "ticket_messages", "calendar_sync_items"])
      await run(`DELETE FROM ${table} WHERE row_id IN (SELECT id FROM rows WHERE page_id=?)`, page.id);
    for (const table of ["task_reminders", "ai_auto_dirty", "ai_embeddings", "offline_changes", "webhooks"])
      await run(`DELETE FROM ${table} WHERE page_id=?`, page.id);
    await run("DELETE FROM ai_access_rules WHERE target_id=? AND kind='page'", page.id);
    await run("DELETE FROM ai_blocks WHERE target_id=? AND kind='page'", page.id);
    await run("DELETE FROM invite_grants WHERE resource_id=?", page.id);
    await run("DELETE FROM time_rates WHERE kind='project' AND target_id=?", page.id);
    await run("UPDATE inbound_messages SET page_id=NULL,row_id=NULL WHERE page_id=?", page.id);
  }
  // The full-text index in one pass per batch (a scan, page_id is not indexed).
  await removePages([...ids]);
  await removeCellSearch([...ids]);
  for (const page of pages) await run("DELETE FROM pages WHERE id=?", page.id);
}
// A space in the trash with all its pages, for good. Inside a transaction.
// With its sub-spaces (#818), the deepest first; one already gone is skipped.
export async function purgeSpace(space: Space) {
  for (const sub of (await storedDescendants(space.id)).reverse()) await purgeOne(sub);
  await purgeOne(space);
}
async function purgeOne(space: Space) {
  await purgePages(
    space.workspace_id,
    await all<Page>("SELECT * FROM pages WHERE space_id=?", space.id),
  );
  await run("DELETE FROM grants WHERE resource_id=?", space.id);
  await keepSpaceTemplates(space.id);
  await run("DELETE FROM spaces WHERE id=?", space.id);
}
// The templates of a space deleted for good (#136) are not lost: they
// become private templates of their creators (nobody else could see the
// space's content before either).
export async function keepSpaceTemplates(spaceId: string) {
  await run(
    "UPDATE templates SET space_id=NULL,visibility=CASE WHEN visibility IN ('instance','public') THEN visibility ELSE 'private' END,version=version+1 WHERE space_id=?",
    spaceId,
  );
}
// Removes a workspace with everything in it. Inside a transaction.
export async function purgeWorkspace(wid: string) {
  // Booked appointments (#1655) are cancelled, their visitors told.
  await (await import("./appointments/lifecycle")).endAppointments({ workspaceId: wid });
  await purgePages(wid, await all<Page>("SELECT * FROM pages WHERE workspace_id=?", wid), true);
  await run(
    "DELETE FROM grants WHERE resource_id IN (SELECT id FROM spaces WHERE workspace_id=?) OR group_id IN (SELECT id FROM groups WHERE workspace_id=?)",
    wid,
    wid,
  );
  await run("DELETE FROM templates WHERE workspace_id=?", wid);
  await run("DELETE FROM invites WHERE workspace_id=?", wid);
  await run("DELETE FROM invite_links WHERE workspace_id=?", wid);
  await run("DELETE FROM workspaces WHERE id=?", wid);
}
// A space to the trash with its pages (kept in space_trash_pages for
// restoring); public pages, share links and forms are switched off.
async function trashSpace(space: Space, stamp: string) {
  await run("DELETE FROM space_trash_pages WHERE space_id=?", space.id);
  await run(
    "INSERT INTO space_trash_pages(space_id,page_id) SELECT ?,id FROM pages WHERE space_id=? AND deleted_at IS NULL",
    space.id,
    space.id,
  );
  for (const page of await all<Page>("SELECT * FROM pages WHERE space_id=?", space.id)) await revokePage(page.id);
  await run("UPDATE pages SET deleted_at=? WHERE space_id=? AND deleted_at IS NULL", stamp, space.id);
  await run("UPDATE spaces SET deleted_at=?,version=version+1 WHERE id=?", stamp, space.id);
}
async function restoreSpace(space: Space) {
  await run("UPDATE spaces SET deleted_at=NULL,version=version+1 WHERE id=?", space.id);
  await run(
    "UPDATE pages SET deleted_at=NULL WHERE space_id=? AND id IN (SELECT page_id FROM space_trash_pages WHERE space_id=?)",
    space.id,
    space.id,
  );
  // Prefixes taken meanwhile by another database: new ones (WEB2).
  for (const p of await all<{ page_id: string }>("SELECT page_id FROM space_trash_pages WHERE space_id=?", space.id))
    await claimTicketPrefix(p.page_id);
  await run("DELETE FROM space_trash_pages WHERE space_id=?", space.id);
}
export async function manageSpace(user: Identity, input: Record<string, unknown>) {
  const space = await requireSpaceManager(user, uuid.parse(input.spaceId));
  if (z.number().int().positive().parse(input.version) !== space.version)
    throw new HttpError(
      409,
      "Der Bereich wurde inzwischen geändert. Bitte neu laden.",
    );
  if (input.action === "space.delete") {
    // The last top-level space stays; sub-spaces (#818) do not count.
    if (
      !space.parent_id &&
      ((await one<{ n: number }>(
        "SELECT count(*) n FROM spaces WHERE workspace_id=? AND deleted_at IS NULL AND parent_id IS NULL",
        space.workspace_id,
      ))?.n || 0) <= 1
    )
      throw new HttpError(
        409,
        "Erstelle zuerst einen weiteren Bereich. Der letzte aktive Bereich muss erhalten bleiben.",
      );
    if (space.deleted_at)
      throw new HttpError(409, "Der Bereich liegt bereits im Papierkorb.");
    confirmName(input.confirmName, space.name);
    // A sub-space's pages and sub-spaces into the space it sits in (#818),
    // as chosen; otherwise everything below goes along to the trash.
    const pagesTo = z.enum(["trash", "parent"]).optional().parse(input.pagesTo) ?? "trash";
    if (pagesTo === "parent") {
      if (!space.parent_id) throw new HttpError(400, "Nur ein Unterbereich gibt seine Seiten an den übergeordneten Bereich.");
      await emptyIntoParent(user, space);
    }
    // Together: restoring brings back what went with it (same deleted_at).
    const stamp = nowText();
    const below = pagesTo === "parent" ? [] : (await storedDescendants(space.id)).filter((s) => !s.deleted_at);
    for (const s of [space, ...below]) await trashSpace(s, stamp);
  } else if (input.action === "space.restore") {
    if (!space.deleted_at)
      throw new HttpError(409, "Der Bereich ist nicht gelöscht.");
    // A sub-space whose parent is in the trash comes back with it.
    if ((await storedAncestors(space)).some((s) => s.deleted_at))
      throw new HttpError(409, "Stelle zuerst den übergeordneten Bereich wieder her.");
    const below = (await storedDescendants(space.id)).filter((s) => s.deleted_at === space.deleted_at);
    for (const s of [space, ...below]) await restoreSpace(s);
  } else if (input.action === "space.purge") {
    if (!space.deleted_at)
      throw new HttpError(
        409,
        "Den Bereich zuerst in den Papierkorb verschieben.",
      );
    confirmName(input.confirmName, space.name);
    // Its sub-spaces (#818) go with it (purgeSpace()).
    await purgeSpace(space);
  } else throw new HttpError(400, "Unbekannte Bereichsaktion.");
  return { ok: true };
}
export async function manageWorkspace(
  user: Identity,
  input: Record<string, unknown>,
) {
  const wid = uuid.parse(input.workspaceId);
  // Leaving checks that another owner remains, then removes: owners leaving
  // (or demoting each other) at once take turns (PostgreSQL).
  await lockMembership(wid);
  const role = await requireMember(user, wid);
  const workspace = (await one<{ name: string }>(
    "SELECT name FROM workspaces WHERE id=?",
    wid,
  ))!;
  // The first of the others in the person's own order (#991).
  const next =
    (await inWorkspaceOrder(user.id, await all<{ id: string }>(
      "SELECT w.id FROM workspaces w JOIN members m ON m.workspace_id=w.id WHERE m.user_id=? AND w.id!=? ORDER BY w.created_at,w.id",
      user.id,
      wid,
    )))[0]?.id || null;
  if (input.action === "workspace.delete") {
    await requireMember(user, wid, "owner");
    if (!next)
      throw new HttpError(
        409,
        "Erstelle zuerst einen weiteren Arbeitsbereich. Dein einziger Arbeitsbereich kann nicht gelöscht werden.",
      );
    confirmName(input.confirmName, workspace.name);
    await purgeWorkspace(wid);
  } else if (input.action === "workspace.leave") {
    confirmName(input.confirmName, workspace.name);
    const owners = await all<{ id: string }>(
      "SELECT u.id FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? AND m.role='owner' AND u.id!=? AND u.disabled=0",
      wid,
      user.id,
    );
    if (role === "owner" && !owners.length)
      throw new HttpError(
        409,
        "Übertrage zuerst die Eigentümerrolle an ein aktives Mitglied.",
      );
    const owned = await one(
      "SELECT id FROM spaces WHERE workspace_id=? AND owner_id=?",
      wid,
      user.id,
    );
    if (owned) {
      const target = uuid.parse(input.transferTo);
      if (!owners.some((owner) => owner.id === target))
        throw new HttpError(
          409,
          "Für die Bereichsübergabe ist ein aktiver verbleibender Eigentümer erforderlich.",
        );
      await run(
        "UPDATE spaces SET owner_id=?,version=version+1 WHERE workspace_id=? AND owner_id=?",
        target,
        wid,
        user.id,
      );
    }
    await removeFromWorkspace(user.id, wid);
  } else throw new HttpError(400, "Unbekannte Arbeitsbereichsaktion.");
  return { ok: true, nextWorkspaceId: next };
}

// Everything that ties a person to a workspace: membership, guest status,
// grants (pages, spaces, records), groups and personal traces. Used when
// someone leaves, is removed, or a guest loses the last shared page – so a
// later invitation starts from nothing instead of reviving old access.
// Spaces they own go to `spacesTo` (or stay, when none is given and they
// own none).
export async function removeFromWorkspace(userId: string, wid: string, spacesTo?: string) {
  await lockMembership(wid);
  if (spacesTo)
    await run("UPDATE spaces SET owner_id=?,version=version+1 WHERE workspace_id=? AND owner_id=?", spacesTo, wid, userId);
  await run(
    "DELETE FROM grants WHERE user_id=? AND resource_id IN (SELECT id FROM pages WHERE workspace_id=? UNION SELECT id FROM spaces WHERE workspace_id=?)",
    userId,
    wid,
    wid,
  );
  await run(
    "DELETE FROM row_grants WHERE user_id=? AND row_id IN (SELECT r.id FROM rows r JOIN pages p ON p.id=r.page_id WHERE p.workspace_id=?)",
    userId,
    wid,
  );
  await run("DELETE FROM group_members WHERE user_id=? AND group_id IN (SELECT id FROM groups WHERE workspace_id=?)", userId, wid);
  // Own collections of the workspace (#86) leave with the person.
  await run("DELETE FROM collections WHERE owner_id=? AND workspace_id=?", userId, wid);
  // Their calendars by iCal link there (#1924).
  await run("DELETE FROM ical_subscriptions WHERE user_id=? AND workspace_id=?", userId, wid);
  // Their tab sets there (#1961).
  await run("DELETE FROM tab_sets WHERE user_id=? AND workspace_id=?", userId, wid);
  // Their booking page (#1655): upcoming appointments are cancelled.
  await (await import("./appointments/lifecycle")).endAppointments({ userId, workspaceId: wid });
  // Invitations to the workspace's meetings (#953) leave with the person.
  await run("DELETE FROM sched_attendees WHERE user_id=? AND meeting_id IN (SELECT id FROM sched_meetings WHERE workspace_id=?)", userId, wid);
  for (const table of ["favorites", "today_favorites", "date_reminders", "page_reminders", "notifications", "presence", "page_follows", "page_view_prefs", "view_personal_filters", "search_visits", "study_prefs"])
    await run(`DELETE FROM ${table} WHERE user_id=? AND page_id IN (SELECT id FROM pages WHERE workspace_id=?)`, userId, wid);
  const email = (await one<{ email: string }>("SELECT email FROM users WHERE id=?", userId))?.email || "";
  await run("DELETE FROM invites WHERE workspace_id=? AND lower(email)=lower(?)", wid, email);
  await run("DELETE FROM invite_grants WHERE workspace_id=? AND lower(email)=lower(?)", wid, email);
  await run("DELETE FROM workspace_guests WHERE workspace_id=? AND user_id=?", wid, userId);
  await run("DELETE FROM sso_sources WHERE workspace_id=? AND user_id=?", wid, userId);
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, userId);
}

// The space to copy, when this person may.
async function copyableSpace(user: Identity, input: Record<string, unknown>) {
  const space = await requireSpaceManager(
    user,
    z.string().uuid().parse(input.spaceId),
  );
  await requireMember(user, space.workspace_id, "editor");
  if (space.deleted_at)
    throw new HttpError(409, "Den Bereich zuerst wiederherstellen.");
  if (!(await spaceRole(user, space)))
    throw new HttpError(
      403,
      "Zum Duplizieren ist Zugriff auf den Bereichsinhalt erforderlich.",
    );
  if (z.number().int().positive().parse(input.version) !== space.version)
    throw new HttpError(
      409,
      "Der Bereich wurde inzwischen geändert. Bitte neu laden.",
    );
  return space;
}
const copiedPages = async (space: Pick<Space, "id" | "workspace_id">) =>
  await all<Page>(
    // A template's open edits (lib/template-drafts.ts) are no page to copy.
    "SELECT * FROM pages WHERE space_id=? AND workspace_id=? AND deleted_at IS NULL AND template_draft IS NULL ORDER BY position,id",
    space.id,
    space.workspace_id,
  );
// The pages of each space duplicateSpace() copies, ahead of its transaction
// (lib/copy-ahead.ts); `copies`: the ids of the copied spaces so far.
export async function* spacesToCopy(user: Identity, input: Record<string, unknown>, copies: Map<string, string>) {
  const space = await copyableSpace(user, input);
  plannedId(copies, space.id);
  yield { space, pages: await copiedPages(space) };
  for (const sub of await storedDescendants(space.id)) {
    if (!copies.has(sub.parent_id!) || sub.deleted_at || !(await spaceRole(user, sub))) continue;
    plannedId(copies, sub.id);
    yield { space: sub, pages: await copiedPages(sub) };
  }
}
export async function duplicateSpace(user: Identity, input: Record<string, unknown>) {
  const space = await copyableSpace(user, input);
  const name = z.string().trim().min(1).max(500).parse(input.name);
  const visibility = z.enum(["team", "private"]).parse(input.visibility);
  const pages = await copiedPages(space);
  const copySpace = async (source: Space, parentId: string | null, name: string, visibility: string) => {
    const planned = copyPlans.getStore()?.spaces;
    const target = planned ? plannedId(planned, source.id) : id();
    await run(
      "INSERT INTO spaces(id,workspace_id,name,icon,icon_color,visibility,owner_id,library,parent_id,description,overview,page_mode) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      target,
      source.workspace_id,
      name,
      source.icon,
      source.icon_color || "none",
      visibility,
      user.id,
      source.library ? 1 : 0,
      parentId,
      source.description ?? "",
      source.overview ?? "wiki",
      // How its pages open (#938).
      spacePageModeOf(source.page_mode),
    );
    return target;
  };
  // The overview's pinned pages and page (#818), as their copies.
  const copyOverview = async (source: Space, target: string, pageIds: Map<string, string>) => {
    const pinned = pinnedIds(source.pinned).flatMap((p) => (pageIds.has(p) ? [pageIds.get(p)!] : []));
    const page = source.overview_page ? (pageIds.get(source.overview_page) ?? null) : null;
    await run(
      "UPDATE spaces SET pinned=?,overview_page=?,overview=?,card_fields=? WHERE id=?",
      JSON.stringify(pinned),
      page,
      source.overview === "page" && !page ? "wiki" : (source.overview ?? "wiki"),
      // What the cards show (#858): the same properties, in the same workspace.
      source.card_fields ?? null,
      target,
    );
  };
  const target = await copySpace(space, space.parent_id ?? null, name, visibility);
  // Right after the original in the sidebar.
  await placeAfter(target, space.id);
  const copied = await duplicatePages(user, pages, space.workspace_id, target, undefined, user, new Map([[space.id, target]]));
  await copyOverview(space, target, copied.pageIds);
  let count = copied.pages;
  // Its sub-spaces (#818) with their pages, as far as the person sees them
  // (one they cannot see stays out, with everything below it). Rights of
  // their own are not copied, as for the space itself: a copy with own
  // access is the copier's alone until shared.
  const copies = new Map([[space.id, target]]);
  for (const sub of await storedDescendants(space.id)) {
    const parent = copies.get(sub.parent_id!);
    if (!parent || sub.deleted_at || !(await spaceRole(user, sub))) continue;
    const copy = await copySpace(sub, parent, sub.name, sub.visibility);
    copies.set(sub.id, copy);
    const done = await duplicatePages(user, await copiedPages(sub), sub.workspace_id, copy, undefined, user, copies);
    await copyOverview(sub, copy, done.pageIds);
    count += done.pages;
  }
  return { id: target, pages: count };
}
