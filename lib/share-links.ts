import { assertMayPublish } from "./public-sharing";
import { privateRecordPageIds } from "./record-pages";
import { z } from "zod";
import { all, one, run, id, lockFor } from "./db";
import { requirePageSharer } from "./permissions";
import { inPinJournal, lockedPageIds, pinJournalPageIds, PIN_JOURNAL_NOT_SHARED, requireUnlocked } from "./journal-extras";
import { HttpError } from "./auth";
import { requireModule } from "./instance-modules";
import { protectionChanges } from "./share-access";
import type { Identity, Page } from "./types";
import { dropLiveProjections } from "./shared-live";
import { publicAppearanceJson } from "./public-appearance";
import { userPublicAppearance } from "./user-public-appearance";

export type ShareLink = {
  token: string;
  name: string;
  role: "viewer" | "commenter" | "editor";
  include_children: number;
  count: number;
  // Whether visitors enter a password; when the link ends (ms, or null).
  password: boolean;
  expires_at: number | null;
};
export async function listShareLinks(user: Identity, pageId: string): Promise<ShareLink[]> {
  await requirePageSharer(user, pageId);
  return (await all<Omit<ShareLink, "password"> & { password: number }>(
    `SELECT token,name,role,include_children,password_hash IS NOT NULL password,expires_at,
    (SELECT count(*) FROM share_link_pages p WHERE p.token=l.token) count
    FROM share_links l WHERE root_id=? AND call_id IS NULL ORDER BY created_at,token`,
    pageId,
  )).map((link) => ({ ...link, password: !!link.password }));
}
// The links in a page's own data: none for people who may not share it – a
// reader, a read-only API token, an editing right that only a call gives.
// They still open the page.
export async function shareLinksFor(user: Identity, pageId: string): Promise<ShareLink[]> {
  try {
    return await listShareLinks(user, pageId);
  } catch (e) {
    if (e instanceof HttpError && e.status === 403) return [];
    throw e;
  }
}
// Called inside the command transaction; the explicit page set never grows implicitly.
export async function manageShareLink(
  user: Identity,
  input: Record<string, unknown>,
) {
  const pageId = z.string().uuid().parse(input.pageId);
  const root = await requirePageSharer(user, pageId);
  // A journal behind a PIN is shared only by someone who has entered it.
  await requireUnlocked(user, root);
  if (input.action !== "share.revoke" && root.kind === "workflow") throw new HttpError(409, "Workflow-Seiten lassen sich nicht veröffentlichen oder per Link teilen.");
  if (input.action === "share.revoke") {
    const token = z.string().uuid().parse(input.token);
    if ((await run("DELETE FROM share_links WHERE token=? AND root_id=?", token, pageId)).changes) await dropLiveProjections([token]);
    return { ok: true };
  }
  // Password and end date of an existing link (lib/share-access.ts).
  if (input.action === "share.protect") {
    const token = z.string().uuid().parse(input.token);
    if (!(await one("SELECT 1 FROM share_links WHERE token=? AND root_id=?", token, pageId)))
      throw new HttpError(404, "Link nicht gefunden.");
    const changes = protectionChanges(input);
    if (changes.password_hash !== undefined)
      await run("UPDATE share_links SET password_hash=? WHERE token=?", changes.password_hash, token);
    if (changes.expires_at !== undefined)
      await run("UPDATE share_links SET expires_at=? WHERE token=?", changes.expires_at, token);
    return { ok: true };
  }
  // A journal with a PIN is never shared by link (setting the PIN revoked
  // its links, lib/journal-extras.ts).
  if (await inPinJournal(root)) throw new HttpError(423, PIN_JOURNAL_NOT_SHARED);
  // The right of an existing link (#1232, Settings → Freigaben): checked as
  // for a new link with that right – the comments module for "commenter",
  // who may share publicly, and an editing role on every page it opens.
  if (input.action === "share.role") {
    const token = z.string().uuid().parse(input.token);
    const role = z.enum(["viewer", "commenter", "editor"]).parse(input.role);
    if (!(await one("SELECT 1 FROM share_links WHERE token=? AND root_id=? AND call_id IS NULL", token, pageId)))
      throw new HttpError(404, "Link nicht gefunden.");
    if (role === "commenter") await requireModule("comments");
    await assertMayPublish(user, root.workspace_id);
    const locked = await lockedPageIds(user, root.workspace_id);
    for (const page of await all<{ id: string }>(
      "SELECT s.page_id id FROM share_link_pages s JOIN pages p ON p.id=s.page_id WHERE s.token=? AND p.deleted_at IS NULL",
      token,
    )) {
      await requirePageSharer(user, page.id);
      if (locked.has(page.id)) throw new HttpError(423, "Dieses Journal ist gesperrt.");
    }
    await run("UPDATE share_links SET role=? WHERE token=?", role, token);
    // Visitors on the link pick up the new right.
    await dropLiveProjections([token]);
    return { ok: true };
  }
  const protection = protectionChanges({ password: input.password, expiresAt: input.expiresAt });
  const role = z.enum(["viewer", "commenter", "editor"]).parse(input.role);
  // "Lesen und kommentieren" only while comments are on (#794).
  if (role === "commenter") await requireModule("comments");
  const name = z.string().trim().min(1).max(100).parse(input.name);
  const includeChildren = z.boolean().parse(input.includeChildren ?? false);
  // Links of one page are created one after the other (count, then insert).
  await lockFor(`share-links:${pageId}`);
  if (
    ((await one<{ n: number }>(
      "SELECT count(*) n FROM share_links WHERE root_id=?",
      pageId,
    ))?.n || 0) >= 50
  )
    throw new HttpError(400, "Maximal 50 aktive Links pro Seite.");
  // With sub-pages: a journal with a PIN below stays out, with all its days.
  const pinned = includeChildren ? (await pinJournalPageIds(root.workspace_id)) : new Set<string>();
  const pages = includeChildren
    ? (await all<Page>(
        `WITH RECURSIVE tree AS (
    SELECT * FROM pages WHERE id=? AND deleted_at IS NULL UNION ALL
    SELECT p.* FROM pages p JOIN tree t ON p.parent_id=t.id WHERE p.deleted_at IS NULL
  ) SELECT * FROM tree`,
        pageId,
      )).filter((page) => !pinned.has(page.id))
    : [root];
  // Not the pages below private records of a shared database (#231).
  const belowPrivate = includeChildren ? await privateRecordPageIds((pages as Page[]).filter((p) => p.id !== pageId)) : new Set<string>();
  if (belowPrivate.size) pages.splice(0, pages.length, ...pages.filter((p) => !belowPrivate.has(p.id)));
  const locked = await lockedPageIds(user, root.workspace_id);
  for (const page of pages) {
    await requirePageSharer(user, page.id);
    if (locked.has(page.id)) throw new HttpError(423, "Dieses Journal ist gesperrt.");
  }
  // Who may share publicly (#819, lib/public-sharing.ts).
  await assertMayPublish(user, root.workspace_id);
  const token = id();
  await run(
    "INSERT INTO share_links(token,root_id,name,role,include_children,created_by,password_hash,expires_at,appearance) VALUES(?,?,?,?,?,?,?,?,?)",
    token,
    pageId,
    name,
    role,
    includeChildren ? 1 : 0,
    user.id,
    protection.password_hash ?? null,
    protection.expires_at ?? null,
    // The creator's page icon, font and done tasks (#526, lib/public-appearance.ts).
    publicAppearanceJson(await userPublicAppearance(user.id)),
  );
  // Workflow pages are never shared by link (#168).
  for (const page of pages)
    if ((page as { kind?: string }).kind !== "workflow") await run("INSERT INTO share_link_pages VALUES(?,?)", token, page.id);
  return { token };
}
