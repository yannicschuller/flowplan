// The largest parts of the bootstrap – the page list (the sidebar, the
// trash, the page pickers) and the members of the workspace – kept across
// requests, and the bootstrap's answer with a cheap ETag (#383).
//
// Kept under versions that triggers move (modules/platform/cache-versions.ts):
// - the stored pages of a workspace under "pages:<workspace>" (any change
//   of one of its pages), and what a person sees of them under that and
//   "roles" (everything storedPageRole() reads; a call's share is added
//   per request, withCallShares());
// - which of them a person may read under "roles" alone: a page saved,
//   renamed, restyled or put into the trash changes the list's content but
//   not who reads it – a page created, moved (workspace, space, parent,
//   record) or deleted, and every change of rights, moves "roles" (the
//   triggers of modules/platform/db.ts migrateCacheVersions()). After a save the list is
//   then the stored pages filtered by the kept ids, not pageRole() for each;
// - the members of a workspace under "roles" (memberships, guests) and
//   "people" (the names, addresses, avatars and the disabled state of
//   accounts).
// The rest of the bootstrap – settings, notifications, tasks due today, the
// state of the AI and some forty more sources, some of them changing with
// the clock – is built anew for every request, as before.
//
// The ETag is not a hash of the whole answer: it hashes the rest of the
// answer and names the kept parts by their versions. An unchanged refresh
// (modules/app-shell/ui/workspace-app.tsx) then answers 304 without serialising and
// hashing them again – and while nothing the last answer was read from was
// written, without building it at all (modules/platform/kept-answers.ts).
import { and, eq, exists, sql } from "drizzle-orm";
import { all, inTransaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { cacheVersion, VersionedCache } from "@/modules/platform/cache-versions";
import { contentTag, jsonWithTag, tagMatches } from "@/modules/platform/etag";
import { callSharedPages, storedPageRole, workspaceRoles } from "./permissions";
import type { Identity, Page, Role } from "@/modules/shared/types";

export type Member = { id: string; name: string; email: string; disabled: number; avatar: string | null; role: Role; guest: number };
type Kept<T> = { list: T[]; json?: string };
// Which pages a person reads, one bit per page: its place in the
// workspace's page index (one per workspace and "roles" version, shared by
// everyone) – a few hundred bytes per person instead of a set of ids.
type Readable = { index: ReadonlyMap<string, number>; bits: Uint8Array };
const store: typeof globalThis & {
  flowplanWorkspacePages?: VersionedCache<readonly Page[]>;
  flowplanPageLists?: VersionedCache<Kept<Page>>;
  flowplanReadablePages?: VersionedCache<Readable>;
  flowplanPageIndexes?: VersionedCache<ReadonlyMap<string, number>>;
  flowplanMemberLists?: VersionedCache<Kept<Member>>;
} = globalThis;
// Stored rows shared by everyone: frozen, so a caller that changed one
// would fail loudly instead of changing it for others.
const workspacePages = (store.flowplanWorkspacePages ??= new VersionedCache<readonly Page[]>(50));
// What one person sees of them (per workspace, person and guest state).
const pageLists = (store.flowplanPageLists ??= new VersionedCache<Kept<Page>>(500));
const readablePages = (store.flowplanReadablePages ??= new VersionedCache<Readable>(500));
const pageIndexes = (store.flowplanPageIndexes ??= new VersionedCache<ReadonlyMap<string, number>>(50));
const memberLists = (store.flowplanMemberLists ??= new VersionedCache<Kept<Member>>(50));
// A kept part of an answer: where it is kept, under which version.
type PartTag = { key: string; version: string };
type Part = "pages" | "members";
const isPart = (key: string): key is Part => key === "pages" || key === "members";
// The answers of bootstrap() with kept parts.
const answerTags = new WeakMap<object, Partial<Record<Part, PartTag>>>();

async function storedPages(workspaceId: string) {
  return (await all<Page>(
    // Synced blocks live inside the pages that show them, not in the tree.
    "SELECT * FROM pages WHERE workspace_id=? AND synced=0 ORDER BY position",
    workspaceId,
  )).map((p) => Object.freeze(p));
}
// Workflow pages are not for guests (#168).
const forGuest = (p: Page, guest: boolean) => !(guest && p.kind === "workflow");
// The pages with a stored role for the person (a guest's workflow pages
// too: the kept bits say who reads, not what a guest is shown). A call's
// share is not kept: it ends with the clock (withCallShares()).
async function readable(user: Identity, pages: readonly Page[], workspaceId: string) {
  await workspaceRoles(user, workspaceId);
  const out: Page[] = [];
  for (const p of pages) if (await storedPageRole(user, p)) out.push(p);
  return out;
}
function readableBits(pages: readonly Page[], index: ReadonlyMap<string, number>): Readable {
  const bits = new Uint8Array(Math.ceil(index.size / 8));
  for (const p of pages) {
    const i = index.get(p.id);
    if (i !== undefined) bits[i >> 3] |= 1 << (i & 7);
  }
  return { index, bits };
}
// The stored pages a person reads, by the kept bits. A page without a
// place in the index (none appears without moving "roles"; should one, it
// is not guessed) is asked about on its own.
async function fromBits(user: Identity, stored: readonly Page[], kept: Readable, guest: boolean) {
  const out: Page[] = [];
  for (const p of stored) {
    if (!forGuest(p, guest)) continue;
    const i = kept.index.get(p.id);
    if (i === undefined ? await storedPageRole(user, p) : kept.bits[i >> 3] & (1 << (i & 7))) out.push(p);
  }
  return out;
}

// The kept list with the pages a running call shares with a signed-in
// person (pageRole(); never for an API token), in the workspace's order,
// for this request only. The tag then names them, so the ETag changes when
// the share ends.
async function withCallShares(user: Identity, stored: readonly Page[], pages: Page[], guest: boolean, tag: PartTag | null) {
  if (user.apiScope) return { pages, tag };
  const shared = await callSharedPages(user);
  if (!shared.size) return { pages, tag };
  const have = new Set(pages.map((p) => p.id));
  const extra = stored.filter((p) => shared.has(p.id) && !have.has(p.id) && forGuest(p, guest));
  if (!extra.length) return { pages, tag };
  for (const p of extra) have.add(p.id);
  return {
    pages: stored.filter((p) => have.has(p.id)),
    tag: tag && { key: tag.key, version: `${tag.version}|call:${extra.map((p) => p.id).join(",")}` },
  };
}

// The pages of the workspace this person may read, in their order, and
// where they are kept (null: not kept, inside a transaction).
// `stored`: all stored pages of the workspace but synced blocks.
export async function sidebarPages(user: Identity, workspaceId: string, guest: boolean): Promise<{ pages: Page[]; stored: readonly Page[]; tag: PartTag | null }> {
  if (inTransaction()) {
    const stored = await storedPages(workspaceId);
    return { ...(await withCallShares(user, stored, (await readable(user, stored, workspaceId)).filter((p) => forGuest(p, guest)), guest, null)), stored };
  }
  // The versions before anything is read (modules/platform/cache-versions.ts).
  const pagesVersion = await cacheVersion(`pages:${workspaceId}`);
  const rolesVersion = await cacheVersion("roles");
  const version = `${pagesVersion}|${rolesVersion}`;
  const key = `${workspaceId}:${user.id}:${guest ? 1 : 0}`;
  let stored = workspacePages.get(workspaceId, pagesVersion);
  if (!stored) workspacePages.set(workspaceId, pagesVersion, (stored = await storedPages(workspaceId)));
  const kept = pageLists.get(key, version);
  if (kept) return { ...(await withCallShares(user, stored, kept.list, guest, { key, version })), stored };
  const bits = readablePages.get(key, rolesVersion);
  let pages: Page[];
  if (bits) pages = await fromBits(user, stored, bits, guest);
  else {
    const read = await readable(user, stored, workspaceId);
    pages = read.filter((p) => forGuest(p, guest));
    let index = pageIndexes.get(workspaceId, rolesVersion);
    if (!index) pageIndexes.set(workspaceId, rolesVersion, (index = new Map(stored.map((p, i) => [p.id, i]))));
    readablePages.set(key, rolesVersion, readableBits(read, index));
  }
  pageLists.set(key, version, { list: pages });
  return { ...(await withCallShares(user, stored, pages, guest, { key, version })), stored };
}

// The members of the workspace with their role and whether they are a
// guest; a guest sees only themselves.
export async function workspaceMembers(user: Identity, workspaceId: string, guest: boolean): Promise<{ members: Member[]; tag: PartTag | null }> {
  const load = async () =>
    (
      await orm
        .select({
          id: usersTable.id,
          name: usersTable.name,
          email: usersTable.email,
          disabled: sql<Member["disabled"]>`${usersTable.disabled}`,
          avatar: usersTable.avatar,
          role: sql<Role>`${membersTable.role}`,
          guest: sql<number>`${exists(
            orm
              .select({ one: sql`1` })
              .from(workspaceGuestsTable)
              .where(and(eq(workspaceGuestsTable.workspace_id, membersTable.workspace_id), eq(workspaceGuestsTable.user_id, usersTable.id))),
          )}`,
        })
        .from(usersTable)
        .innerJoin(membersTable, eq(membersTable.user_id, usersTable.id))
        .where(eq(membersTable.workspace_id, workspaceId))
    ).map((m) => Object.freeze(m));
  const only = (members: Member[]) => (guest ? members.filter((m) => m.id === user.id) : members);
  if (inTransaction()) return { members: only(await load()), tag: null };
  const version = `${await cacheVersion("roles")}|${await cacheVersion("people")}`;
  let list = memberLists.get(workspaceId, version)?.list;
  if (!list) memberLists.set(workspaceId, version, { list: (list = await load()) });
  // A guest's own list is not kept: it is one entry.
  return guest ? { members: only(list), tag: null } : { members: list, tag: { key: workspaceId, version } };
}

// Marks a bootstrap answer whose parts came from the functions above.
export function withKeptParts<T extends { pages: Page[]; members: Member[] }>(answer: T, tags: Partial<Record<Part, PartTag | null>>): T {
  const kept: Partial<Record<Part, PartTag>> = {};
  for (const part of Object.keys(tags).filter(isPart)) {
    const tag = tags[part];
    if (tag) kept[part] = tag;
  }
  if (Object.keys(kept).length) answerTags.set(answer, kept);
  return answer;
}

// The bootstrap as JSON with an ETag over the rest of the answer and the
// names of the kept parts; 304 when the browser has exactly that. An
// answer without kept parts is hashed whole (modules/platform/etag.ts).
export function bootstrapResponse(req: Request, answer: { pages?: Page[]; members?: Member[] }) {
  const tags = answerTags.get(answer);
  if (!tags) return jsonWithTag(req, answer);
  const parts = Object.keys(tags).filter(isPart);
  const rest = { ...answer };
  for (const part of parts) delete rest[part];
  const restJson = JSON.stringify(rest);
  // The kept parts by their names (the person is part of the page list's),
  // the rest by content.
  const etag = contentTag(`${parts.map((part) => `${part}:${tags[part]!.key}:${tags[part]!.version}`).join("\n")}\n${restJson}`);
  const headers = new Headers({ "Cache-Control": "no-store", ETag: etag });
  if (tagMatches(req.headers.get("if-none-match"), etag)) return new Response(null, { status: 304, headers });
  headers.set("Content-Type", "application/json");
  // The members' JSON is kept with them (one list per workspace); a page
  // list's is not – one per person would hold the whole tree per person.
  const json = parts.map((part) => {
    const value = answer[part];
    const kept = part === "members" ? memberLists.get(tags[part]!.key, tags[part]!.version) : undefined;
    return `${JSON.stringify(part)}:${kept && kept.list === value ? (kept.json ??= JSON.stringify(value)) : JSON.stringify(value)}`;
  });
  return new Response(`{${json.join(",")}${restJson === "{}" ? "" : `,${restJson.slice(1)}`}`, { status: 200, headers });
}
