// "Collect files" (#1661): links through which people without an account
// send files into a folder (#1658). They see the title and the text the
// owner wrote and what they sent themselves during this visit – never the
// folder, what is in it or how much (app/collect/[token]/page.tsx,
// modules/collect/collect-visits.ts).
//
// A link is made by somebody who may share the folder publicly: the checks
// of a share link (modules/publishing/share-links.ts), with the switch "publishing" of the
// instance and the workspace and the limits for new public links. It works
// with that person's right and storage, so it is asked again with every
// request (stateOf): the link is closed when it is paused, has ended or is
// full, when the folder is archived, in the trash, locked, protected or
// encrypted, when public links or folders are switched off, and when its
// maker is gone or may no longer edit and share the folder. A visitor reads
// the same sentence in every case, also for an address that never existed.
//
// token: a random UUID, as for share links; "new address" replaces it and
// keeps everything else. The password is hashed and its unlock works as for
// share links (modules/publishing/share-access.ts), with a cookie valid only for this one
// link.
import { z } from "zod";
import { adminUserIds } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { COLLECT_DEFAULT_DAYS, COLLECT_DEFAULTS, COLLECT_LIMITS, COLLECT_TEXTS, collectOptions, readCollectOptions, type CollectLink, type CollectOptions, type CollectState } from "./collect-config";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { all, id, lockFor, one, run } from "@/modules/platform/db";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { NOT_A_FOLDER } from "@/modules/folders/folders";
import { requireUnlocked } from "@/modules/workspaces/page-lock-check";
import { inPinJournal, PIN_JOURNAL_NOT_SHARED } from "@/modules/workspaces/page-locks";
import { groupsOf } from "@/modules/document-model/page-activity";
import { requirePageSharer } from "@/modules/workspaces/permissions";
import { publicUrl } from "@/modules/publishing/public-pages";
import { assertMayPublish } from "@/modules/publishing/public-sharing";
import { protectionChanges, SHARE_COOKIE, validUnlock } from "@/modules/publishing/share-access";
import type { Identity, Page } from "@/modules/shared/types";
import { runnerIdentity } from "@/modules/workflows/runner";
import { moduleOffIn, requireModuleIn } from "@/modules/feature-modules/workspace-modules";

export type CollectRow = {
  id: string;
  token: string;
  page_id: string;
  created_by: string | null;
  title: string;
  intro: string;
  enabled: number;
  password_hash: string | null;
  expires_at: number | null;
  options: string;
  files: number;
  bytes: number;
  created_at: number;
  updated_at: number;
};
const LINK_GONE = "Link nicht gefunden.";
const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export { SHARE_COOKIE };

/* ---------- Whether a link is open ---------- */

export type OpenLink = {
  link: CollectRow;
  options: CollectOptions;
  page: Page;
  // The link's maker: whose storage and upload size count. Never the
  // rights of an administrator, except for those limits.
  owner: Identity;
};
// "full" is closed to new visitors; whoever is on the page already can still
// see and finish what they sent.
export type Standing = { state: "open" | "full"; open: OpenLink } | { state: Exclude<CollectState, "open" | "full"> };

export async function stateOf(link: CollectRow, now = Date.now()): Promise<Standing> {
  if (!link.enabled) return { state: "paused" };
  if (link.expires_at !== null && Number(link.expires_at) <= now) return { state: "ended" };
  const page = await one<Page & { archived_at: string | null }>("SELECT * FROM pages WHERE id=?", link.page_id);
  if (!page || page.kind !== "folder" || page.deleted_at || page.archived_at || page.locked || (await inPinJournal(page)) || (await isEncryptedPage(page))) return { state: "folder" };
  if ((await moduleOffIn("publishing", page.workspace_id)) || (await moduleOffIn("folders", page.workspace_id))) return { state: "off" };
  const who = await runnerIdentity(link.created_by);
  if (!who) return { state: "creator" };
  who.groups = await groupsOf(who.id);
  try {
    await requirePageSharer(who, page.id);
  } catch (e) {
    if (e instanceof HttpError) return { state: "creator" };
    throw e;
  }
  const options = readCollectOptions(link.options);
  const full = Number(link.files) >= options.files || Number(link.bytes) >= options.mb * 1024 * 1024;
  return { state: full ? "full" : "open", open: { link, options, page, owner: { ...who, isAdmin: (await adminUserIds()).includes(who.id) } } };
}

export const linkByToken = async (token: string | undefined) =>
  token !== undefined && TOKEN.test(token) ? ((await one<CollectRow>("SELECT * FROM collect_links WHERE token=?", token)) ?? null) : null;

// For a visitor: the open link, or the one refusal there is.
export const closed = () => new HttpError(410, COLLECT_TEXTS.closed);
export async function openLink(token: string | undefined, now = Date.now(), { full = false } = {}): Promise<OpenLink> {
  const link = await linkByToken(token);
  const standing = link && (await stateOf(link, now));
  if (!standing || !("open" in standing) || (standing.state === "full" && !full)) throw closed();
  return standing.open;
}
// With its password, when it has one: `unlock` is the request's cookie.
export const unlocked = (link: CollectRow, unlock: string | undefined, now = Date.now()) => !link.password_hash || validUnlock(link.token, link.password_hash, unlock, now);

// For modules/publishing/share-access.ts unlockShare: a closed link and none at all are the
// same (and take the same time there).
export async function collectProtection(token: string) {
  const link = await linkByToken(token);
  if (!link || (await stateOf(link)).state !== "open") return null;
  return { password_hash: link.password_hash, expires_at: link.expires_at === null ? null : Number(link.expires_at) };
}

/* ---------- The owner's side ---------- */

export const collectUrl = (token: string) => publicUrl(`/collect/${token}`);

// A folder this person may share (as for a share link), opened if it lies
// behind a lock.
const folderId = z.uuid();
async function sharedFolder(user: Identity, pageId: Parameters<typeof folderId.parse>[0]) {
  const page = await requirePageSharer(user, folderId.parse(pageId));
  await requireUnlocked(user, page);
  if (page.kind !== "folder") throw new HttpError(400, NOT_A_FOLDER);
  return page;
}

async function present(link: CollectRow): Promise<CollectLink> {
  const by = link.created_by ? await one<{ id: string; name: string }>("SELECT id,name FROM users WHERE id=?", link.created_by) : undefined;
  return {
    id: link.id,
    url: collectUrl(link.token),
    title: link.title,
    intro: link.intro,
    state: (await stateOf(link)).state,
    password: !!link.password_hash,
    expiresAt: link.expires_at === null ? null : Number(link.expires_at),
    options: readCollectOptions(link.options),
    files: Number(link.files),
    bytes: Number(link.bytes),
    visits: Number((await one<{ n: number }>("SELECT COUNT(*) n FROM collect_visits WHERE link_id=? AND files>0", link.id))?.n || 0),
    createdAt: Number(link.created_at),
    createdBy: by ?? null,
  };
}

// GET /api/pages/<id>/collect-links.
export async function listCollectLinks(user: Identity, pageId: string): Promise<{ links: CollectLink[] }> {
  const page = await sharedFolder(user, pageId);
  const links: CollectLink[] = [];
  for (const link of await all<CollectRow>("SELECT * FROM collect_links WHERE page_id=? ORDER BY created_at,id", page.id)) links.push(await present(link));
  return { links };
}

const line = z.string().trim().transform((s) => s.replace(/\s+/g, " "));
const content = {
  title: line.pipe(z.string().min(1, "Der Titel fehlt.").max(COLLECT_LIMITS.title)),
  intro: z.string().trim().max(COLLECT_LIMITS.intro),
  options: collectOptions.partial(),
};
const createInput = z.object({ title: content.title, intro: content.intro.default(""), options: content.options.default({}) });
const updateInput = z.object({ title: content.title.optional(), intro: content.intro.optional(), options: content.options.optional(), enabled: z.boolean().optional() });

// What the visit may add is never more than the whole link may.
const fitting = (options: CollectOptions): CollectOptions => ({ ...options, visitFiles: Math.min(options.visitFiles, options.files), visitMb: Math.min(options.visitMb, options.mb) });

// collect.create, collect.update, collect.renew, collect.delete – inside the
// command's transaction.
export async function collectCommand(user: Identity, action: string, b: Parameters<CommandRunner>[1]) {
  const page = await sharedFolder(user, b.pageId);
  const now = Date.now();
  if (action === "collect.create") {
    const input = createInput.parse(b);
    if (await isEncryptedPage(page)) throw new HttpError(409, "Für verschlüsselte Seiten nicht verfügbar.");
    if (await inPinJournal(page)) throw new HttpError(423, PIN_JOURNAL_NOT_SHARED);
    await requireModuleIn("folders", page.workspace_id);
    const protection = protectionChanges(b, now);
    await lockFor(`collect-links:${page.id}`);
    if (Number((await one<{ n: number }>("SELECT COUNT(*) n FROM collect_links WHERE page_id=?", page.id))?.n || 0) >= COLLECT_LIMITS.linksPerFolder)
      throw new HttpError(400, "Mehr Links zum Sammeln passen nicht an einen Ordner.");
    await assertMayPublish(user, page.workspace_id);
    const linkId = id();
    await run(
      "INSERT INTO collect_links(id,token,page_id,created_by,title,intro,password_hash,expires_at,options,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      linkId,
      id(),
      page.id,
      user.id,
      input.title,
      input.intro,
      protection.password_hash ?? null,
      // Not said: 30 days. null: without an end.
      protection.expires_at === undefined ? now + COLLECT_DEFAULT_DAYS * 86_400_000 : protection.expires_at,
      JSON.stringify(fitting({ ...COLLECT_DEFAULTS, ...input.options })),
      now,
      now,
    );
    return await present((await one<CollectRow>("SELECT * FROM collect_links WHERE id=?", linkId))!);
  }
  const link = await one<CollectRow>("SELECT * FROM collect_links WHERE id=? AND page_id=?", z.uuid().parse(b.id), page.id);
  if (!link) throw new HttpError(404, LINK_GONE);
  if (action === "collect.delete") {
    // What has arrived stays, with who sent it (collect_visits).
    await run("DELETE FROM collect_links WHERE id=?", link.id);
    return { ok: true };
  }
  if (action === "collect.renew") {
    // Another public address: as a new link. The old one is gone at once.
    await assertMayPublish(user, page.workspace_id);
    await run("UPDATE collect_links SET token=?,updated_at=? WHERE id=?", id(), now, link.id);
  } else {
    const input = updateInput.parse(b);
    if (input.enabled && !link.enabled) await requireModuleIn("publishing", page.workspace_id);
    const protection = protectionChanges(b, now);
    const next = {
      title: input.title ?? link.title,
      intro: input.intro ?? link.intro,
      enabled: input.enabled === undefined ? link.enabled : input.enabled ? 1 : 0,
      password: protection.password_hash === undefined ? link.password_hash : protection.password_hash,
      expires: protection.expires_at === undefined ? link.expires_at : protection.expires_at,
      options: input.options ? JSON.stringify(fitting({ ...readCollectOptions(link.options), ...input.options })) : link.options,
    };
    await run("UPDATE collect_links SET title=?,intro=?,enabled=?,password_hash=?,expires_at=?,options=?,updated_at=? WHERE id=?", next.title, next.intro, next.enabled, next.password, next.expires, next.options, now, link.id);
  }
  return await present((await one<CollectRow>("SELECT * FROM collect_links WHERE id=?", link.id))!);
}
