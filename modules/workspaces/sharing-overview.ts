// Settings → Freigaben (#1232, modules/settings/ui/user/sharing.tsx): one row
// per page or database with every way it is shared – the web publication
// (with its own domain), share links (also of single records), people and
// groups with their own access, open invitations and public forms.
//
// "mine": the pages the person created or shared themselves (a link, a
// publication, a domain), across every workspace they belong to – each only
// while they may still see it, and with what the page's share dialog would
// show them: links for those who may edit, people's addresses, groups and
// invitations for those who may share the page (modules/workspaces/page-share.ts), guests
// see nobody else. "all": every share of the instance, for administrators
// only (what Administration → Sicherheit → Offene Zugänge lists).
//
// Nothing is changed here: the list's actions are the share dialog's
// commands (share.revoke, share.role, page.publish, page.shareUpdate,
// grant.set, form.update, record.share.revoke, record.publish, collect.delete), each with its
// own permission checks; `can` only says which of them would pass, so the
// list offers no button that is refused. Administrators closing someone
// else's link or publication in "all" use Offene Zugänge's own actions
// (modules/auth/security-admin.ts share.revoke / publication.end).
import { all } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { canSharePage } from "./page-share";
import { isGuest, memberRole, pageRole, requireAdmin } from "./permissions";
import type { Identity, Page, Role } from "@/modules/shared/types";

export type SharingScope = "mine" | "all";
export type ShareRole = "viewer" | "commenter" | "editor";
export type SharingItem =
  | {
      kind: "web";
      // A single record's publication (#231): its record, and Offene
      // Zugänge's id of it.
      rowId?: string;
      id?: string;
      // The page's own domain (modules/publishing/custom-domains.ts), verified.
      domain: string | null;
      password: boolean;
      expiresAt: number | null;
      since: number | null;
      by: string;
    }
  | {
      kind: "link";
      // The 12 first characters: Offene Zugänge's id of the link.
      id: string;
      token?: string;
      name: string;
      role: ShareRole;
      subpages: boolean;
      password: boolean;
      expiresAt: number | null;
      since: number | null;
      by: string;
      // A link to a single record (#231).
      rowId?: string;
    }
  | { kind: "person"; userId: string; name: string; email: string; role: "viewer" | "editor"; guest: boolean }
  | { kind: "group"; groupId: string; name: string; role: "viewer" | "editor" }
  | { kind: "invitation"; email: string; role: "viewer" | "editor"; since: number | null }
  | { kind: "form" }
  // A link to collect files in the folder (#1661, modules/collect/collect-links.ts);
  // `id`: for those who may delete it, and Offene Zugänge's of it.
  | { kind: "collect"; id: string; name: string; open: boolean; password: boolean; expiresAt: number | null; since: number | null; by: string; files: number };
export type SharingKind = SharingItem["kind"];
type LinkShare = Extract<SharingItem, { kind: "link" }>;

export type SharingRow = {
  pageId: string;
  title: string;
  pageKind: string;
  workspaceId: string;
  workspace: string;
  spaceId: string;
  space: string;
  // Who created the page (the "all" view names them).
  owner: string;
  mine: boolean;
  // The newest share's date (ms), null when none is known.
  sharedAt: number | null;
  // What the person looking may do here, as the commands check it.
  can: {
    // Open the page and its share dialog.
    open: boolean;
    // Links, the publication and forms (an editing role on the page).
    write: boolean;
    // People and invitations (workspace owner or the space's manager).
    share: boolean;
    // Groups (grant.set: workspace owners).
    owner: boolean;
  };
  shares: SharingItem[];
};
export type SharingOverview = { scope: SharingScope; admin: boolean; rows: SharingRow[]; truncated: boolean };

const MAX_PAGES = 500;
// Text dates (UTC, "YYYY-MM-DD HH:MM:SS") as ms; the INTEGER columns are ms already.
const textMs = (value: string | null | undefined): number | null => {
  if (!value) return null;
  const parsed = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value.replace(" ", "T")}Z`);
  return Number.isFinite(parsed) ? parsed : null;
};
const chunks = <T>(list: T[], size = 400) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));
async function inList<T>(sql: (marks: string) => string, ids: string[]): Promise<T[]> {
  const out: T[] = [];
  for (const part of chunks(ids)) out.push(...(await all<T>(sql(part.map(() => "?").join(",")), ...part)));
  return out;
}

// The pages that are shared in some way, for "mine" those the person created
// or shared themselves.
async function candidatePages(user: Identity, scope: SharingScope): Promise<string[]> {
  const shared = `(
    EXISTS(SELECT 1 FROM share_links l WHERE l.root_id=p.id AND l.call_id IS NULL)
    OR EXISTS(SELECT 1 FROM record_shares r WHERE r.page_id=p.id)
    OR EXISTS(SELECT 1 FROM collect_links c WHERE c.page_id=p.id)
    OR p.public_token IS NOT NULL
    OR EXISTS(SELECT 1 FROM grants g WHERE g.resource_id=p.id AND g.resource_kind='page' AND g.workspace_id=p.workspace_id AND (g.group_id<>'' OR g.user_id<>p.created_by))
    OR EXISTS(SELECT 1 FROM invite_grants i WHERE i.resource_id=p.id)
    OR EXISTS(SELECT 1 FROM forms f WHERE f.page_id=p.id AND f.enabled=1 AND f.internal=0)
  )`;
  if (scope === "all")
    return (await all<{ id: string }>(`SELECT p.id FROM pages p WHERE p.deleted_at IS NULL AND ${shared} ORDER BY p.updated_at DESC LIMIT ${MAX_PAGES + 1}`)).map((r) => r.id);
  return (await all<{ id: string }>(
    `SELECT p.id FROM pages p WHERE p.deleted_at IS NULL AND (
       (p.created_by=? AND ${shared})
       OR EXISTS(SELECT 1 FROM share_links l WHERE l.root_id=p.id AND l.created_by=? AND l.call_id IS NULL)
       OR EXISTS(SELECT 1 FROM record_shares r WHERE r.page_id=p.id AND r.created_by=?)
       OR EXISTS(SELECT 1 FROM collect_links c WHERE c.page_id=p.id AND c.created_by=?)
       OR (p.public_token IS NOT NULL AND EXISTS(SELECT 1 FROM publications u WHERE u.page_id=p.id AND u.published_by=?))
       OR EXISTS(SELECT 1 FROM custom_domains d WHERE d.page_id=p.id AND d.created_by=?)
     ) ORDER BY p.updated_at DESC LIMIT ${MAX_PAGES + 1}`,
    user.id,
    user.id,
    user.id,
    user.id,
    user.id,
    user.id,
  )).map((r) => r.id);
}

export async function sharingOverview(user: Identity, scope: SharingScope = "mine"): Promise<SharingOverview> {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht möglich.");
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar.");
  // Everyone's shares: administrators only, checked here – never by the client.
  if (scope === "all") requireAdmin(user);
  const found = await candidatePages(user, scope);
  const truncated = found.length > MAX_PAGES;
  const ids = found.slice(0, MAX_PAGES);
  if (!ids.length) return { scope, admin: !!user.isAdmin, rows: [], truncated: false };

  type PageRow = Page & { workspace: string; space: string; owner: string | null };
  const pages = await inList<PageRow>(
    (m) =>
      `SELECT p.*,w.name workspace,COALESCE(s.name,'') space,u.name owner FROM pages p JOIN workspaces w ON w.id=p.workspace_id LEFT JOIN spaces s ON s.id=p.space_id LEFT JOIN users u ON u.id=p.created_by WHERE p.id IN (${m})`,
    ids,
  );
  // What the person may do on each page, as the share dialog's commands
  // decide it; in "mine" a page they no longer see is left out.
  const access = new Map<string, { role: Role | null; manage: boolean; owner: boolean; guest: boolean }>();
  const memberships = new Map<string, { role: Role | null; guest: boolean }>();
  for (const page of pages) {
    let membership = memberships.get(page.workspace_id);
    if (!membership) {
      membership = { role: await memberRole(user, page.workspace_id), guest: await isGuest(user, page.workspace_id) };
      memberships.set(page.workspace_id, membership);
    }
    const role = membership.role ? await pageRole(user, page) : null;
    if (scope === "mine" && !role) continue;
    access.set(page.id, { role, manage: !!role && (await canSharePage(user, page)), owner: membership.role === "owner" && !membership.guest, guest: membership.guest });
  }
  const visible = pages.filter((p) => access.has(p.id)).map((p) => p.id);
  if (!visible.length) return { scope, admin: !!user.isAdmin, rows: [], truncated };

  const links = await inList<{ token: string; root_id: string; name: string; role: ShareRole; include_children: number; password: number; expires_at: number | null; created_at: string; creator: string | null }>(
    (m) =>
      `SELECT l.token,l.root_id,l.name,l.role,l.include_children,l.password_hash IS NOT NULL password,l.expires_at,l.created_at,u.name creator FROM share_links l LEFT JOIN users u ON u.id=l.created_by
       WHERE l.call_id IS NULL AND l.root_id IN (${m}) ORDER BY l.created_at,l.token`,
    visible,
  );
  const records = await inList<{ token: string; page_id: string; row_id: string; kind: "link" | "publication"; name: string; role: ShareRole; include_children: number; password: number; expires_at: number | null; created_at: number; creator: string | null }>(
    (m) =>
      `SELECT s.token,s.page_id,s.row_id,s.kind,s.name,s.role,s.include_children,s.password_hash IS NOT NULL password,s.expires_at,s.created_at,u.name creator
       FROM record_shares s LEFT JOIN users u ON u.id=s.created_by WHERE s.page_id IN (${m}) ORDER BY s.created_at,s.token`,
    visible,
  );
  const collects = await inList<{ id: string; page_id: string; title: string; enabled: number; password: number; expires_at: number | null; created_at: number; files: number; creator: string | null }>(
    (m) =>
      `SELECT c.id,c.page_id,c.title,c.enabled,c.password_hash IS NOT NULL password,c.expires_at,c.created_at,c.files,u.name creator FROM collect_links c LEFT JOIN users u ON u.id=c.created_by
       WHERE c.page_id IN (${m}) ORDER BY c.created_at,c.id`,
    visible,
  );
  const publications = await inList<{ page_id: string; password: number; expires_at: number | null; published_at: string | null; creator: string | null }>(
    (m) =>
      `SELECT u.page_id,u.password_hash IS NOT NULL password,u.expires_at,u.published_at,us.name creator FROM publications u LEFT JOIN users us ON us.id=u.published_by WHERE u.page_id IN (${m})`,
    visible,
  );
  const domains = await inList<{ page_id: string; host: string }>((m) => `SELECT page_id,host FROM custom_domains WHERE verified_at IS NOT NULL AND page_id IN (${m})`, visible);
  const grants = await inList<{ resource_id: string; user_id: string; group_id: string; role: "viewer" | "editor"; name: string | null; email: string | null; group_name: string | null; guest: number }>(
    (m) =>
      `SELECT g.resource_id,g.user_id,g.group_id,g.role,u.name,u.email,gr.name group_name,
         EXISTS(SELECT 1 FROM workspace_guests wg WHERE wg.workspace_id=g.workspace_id AND wg.user_id=g.user_id) guest
       FROM grants g LEFT JOIN users u ON u.id=g.user_id AND g.user_id<>'' LEFT JOIN groups gr ON gr.id=g.group_id AND g.group_id<>''
       WHERE g.resource_kind='page' AND g.resource_id IN (${m}) ORDER BY u.name,gr.name`,
    visible,
  );
  const invitations = await inList<{ resource_id: string; email: string; role: "viewer" | "editor"; created_at: number | null }>(
    (m) =>
      `SELECT i.resource_id,i.email,i.role,v.created_at FROM invite_grants i LEFT JOIN invites v ON v.workspace_id=i.workspace_id AND v.email=i.email WHERE i.resource_id IN (${m}) ORDER BY i.email`,
    visible,
  );
  const forms = new Set((await inList<{ page_id: string }>((m) => `SELECT page_id FROM forms WHERE enabled=1 AND internal=0 AND page_id IN (${m})`, visible)).map((f) => f.page_id));

  const byPage = <T, K extends keyof T>(list: T[], key: K) => {
    const map = new Map<string, T[]>();
    for (const item of list) {
      const k = String(item[key]);
      map.set(k, [...(map.get(k) || []), item]);
    }
    return map;
  };
  const linksOf = byPage(links, "root_id"),
    recordsOf = byPage(records, "page_id"),
    collectsOf = byPage(collects, "page_id"),
    grantsOf = byPage(grants, "resource_id"),
    invitesOf = byPage(invitations, "resource_id");
  const publicationOf = new Map(publications.map((p) => [p.page_id, p]));
  const domainOf = new Map(domains.map((d) => [d.page_id, d.host]));

  const rows: SharingRow[] = [];
  for (const page of pages) {
    const a = access.get(page.id);
    if (!a) continue;
    const everyone = scope === "all";
    const write = a.role === "editor" || a.role === "owner";
    // The dialog's rules (modules/publishing/share-links.ts listShareLinks, modules/workspaces/page-share.ts
    // pageShares): links for editors, addresses and invitations for those who
    // share the page, guests see nobody else.
    const seeLinks = everyone || write;
    const seePeople = everyone || a.manage || !a.guest;
    const seeAddresses = everyone || a.manage;
    const shares: SharingItem[] = [];
    if (page.public_token) {
      const p = publicationOf.get(page.id);
      shares.push({ kind: "web", domain: domainOf.get(page.id) || null, password: !!p?.password, expiresAt: p?.expires_at ?? null, since: textMs(p?.published_at), by: p?.creator || "" });
    }
    for (const r of recordsOf.get(page.id) || []) {
      if (r.kind === "publication")
        shares.push({ kind: "web", id: r.token.slice(0, 12), rowId: r.row_id, domain: null, password: !!r.password, expiresAt: r.expires_at, since: r.created_at, by: r.creator || "" });
    }
    if (seeLinks) {
      for (const l of linksOf.get(page.id) || []) {
        const link: LinkShare = { kind: "link", id: l.token.slice(0, 12), name: l.name, role: l.role, subpages: !!l.include_children, password: !!l.password, expiresAt: l.expires_at, since: textMs(l.created_at), by: l.creator || "" };
        if (write) link.token = l.token;
        shares.push(link);
      }
      for (const r of recordsOf.get(page.id) || [])
        if (r.kind === "link") {
          const link: LinkShare = { kind: "link", id: r.token.slice(0, 12), name: r.name, role: r.role, subpages: !!r.include_children, password: !!r.password, expiresAt: r.expires_at, since: r.created_at, by: r.creator || "", rowId: r.row_id };
          if (write) link.token = r.token;
          shares.push(link);
        }
    }
    if (seeLinks)
      for (const c of collectsOf.get(page.id) || [])
        shares.push({
          kind: "collect",
          id: write ? c.id : c.id.slice(0, 12),
          name: c.title,
          open: !!c.enabled && (c.expires_at === null || Number(c.expires_at) > Date.now()),
          password: !!c.password,
          expiresAt: c.expires_at === null ? null : Number(c.expires_at),
          since: Number(c.created_at) || null,
          by: c.creator || "",
          files: Number(c.files),
        });
    if (seePeople)
      for (const g of grantsOf.get(page.id) || []) {
        if (g.group_id) {
          if (seeAddresses && g.group_name !== null) shares.push({ kind: "group", groupId: g.group_id, name: g.group_name, role: g.role });
        } else if (g.user_id && g.name !== null && (everyone || g.user_id !== user.id))
          shares.push({ kind: "person", userId: g.user_id, name: g.name, email: seeAddresses ? g.email || "" : "", role: g.role, guest: !!g.guest });
      }
    if (seeAddresses) for (const i of invitesOf.get(page.id) || []) shares.push({ kind: "invitation", email: i.email, role: i.role, since: i.created_at });
    if (forms.has(page.id)) shares.push({ kind: "form" });
    if (!shares.length) continue;
    const dates = shares.map((s) => ("since" in s ? s.since : null)).filter((d): d is number => d !== null);
    rows.push({
      pageId: page.id,
      title: page.title,
      pageKind: page.kind || "document",
      workspaceId: page.workspace_id,
      workspace: page.workspace,
      spaceId: page.space_id || "",
      space: page.space,
      owner: page.owner || "",
      mine: page.created_by === user.id,
      sharedAt: dates.length ? Math.max(...dates) : null,
      can: { open: !!a.role, write, share: a.manage, owner: a.owner },
      shares,
    });
  }
  rows.sort((x, y) => (y.sharedAt ?? 0) - (x.sharedAt ?? 0) || x.title.localeCompare(y.title));
  return { scope, admin: !!user.isAdmin, rows, truncated };
}
