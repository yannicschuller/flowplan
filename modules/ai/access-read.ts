// What the AI may read, the deciding half (see the header of ./access.ts
// for the rules): the context that loads a person's pages, rules and
// blocks once and judges each page or record. Cut out of ./access.ts so
// the journal's completed list for the AI (./journal-completed.ts) checks
// with it without loading the rules and blocks administration (and the
// settings transport behind it); access imports the block back and
// re-exports it for its other callers. The scope is read through
// ./user-settings.ts here.
import { z } from "zod";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { HttpError } from "@/modules/platform/http-error";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { aiAccessRulesTable } from "@/modules/platform/db-schema/ai-access-rules";
import { aiBlocksTable } from "@/modules/platform/db-schema/ai-blocks";
import { journalSettingsTable } from "@/modules/platform/db-schema/journal-settings";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { pageRole, requirePage } from "@/modules/workspaces/permissions";
import { rowRoleResolver } from "@/modules/record-access/row-access";
import { withSubspaces } from "@/modules/workspaces/subspace-descendants";
import type { Identity, Page } from "@/modules/shared/types";
import { filterAsync } from "@/modules/shared/each-async";
import { userAiSettings } from "@/modules/instance/ai-user-settings";

export type AiTarget = { pageId: string; rowId?: string | null };
type PageLite = Pick<typeof pagesTable.$inferSelect, "id" | "workspace_id" | "space_id" | "parent_id" | "deleted_at" | "kind">;
const p = pagesTable;
const PAGE_LITE = { id: p.id, workspace_id: p.workspace_id, space_id: p.space_id, parent_id: p.parent_id, deleted_at: p.deleted_at, kind: p.kind };
const ar = aiAccessRulesTable;
export const aiRuleMode = z.enum(["include", "exclude"]);

export const AI_BLOCKED_MESSAGE = "Diese Seite ist für die KI gesperrt.";

// The targets of every block (a small table; by target, not by workspace).
// A blocked space blocks its sub-spaces too (#818).
export const allAiBlocks = async () => await withSubspaces(new Set((await orm.select({ target_id: aiBlocksTable.target_id }).from(aiBlocksTable)).map((r) => r.target_id)));

// Everything needed to judge many pages of one person at once.
class AccessContext {
  private pages = new Map<string, PageLite | null>();
  private workspaces = new Map<string, { spaces: Map<string, { deleted: boolean; encrypted: boolean }>; pinned: Set<string> }>();
  private roles = new Map<string, boolean>();
  private constructor(
    private user: Identity,
    // On-device AI: end-to-end encrypted spaces are readable.
    private device: boolean,
    private rules: Map<string, z.infer<typeof aiRuleMode>>,
    // Every block by its target, whatever workspace the row names: a block
    // follows a page that moves to another workspace.
    private blocks: Awaited<ReturnType<typeof allAiBlocks>>,
    private scope: "all" | "selected",
  ) {}
  // Read from the database once (a constructor cannot await).
  static async create(user: Identity, device = false) {
    const rules = new Map(
      (await orm.select({ target_id: ar.target_id, mode: ar.mode }).from(ar).where(eq(ar.user_id, user.id))).map((r) => [r.target_id, aiRuleMode.parse(r.mode)]),
    );
    return new AccessContext(user, device, rules, await allAiBlocks(), (await userAiSettings(user.id)).scope);
  }
  // `known`: the workspace's stored pages the caller has already (the
  // bootstrap's, without synced blocks – those are read when asked for).
  private async workspace(id: string, known?: readonly PageLite[]) {
    let entry = this.workspaces.get(id);
    if (entry) return entry;
    for (const page of known ?? (await orm.select(PAGE_LITE).from(p).where(eq(p.workspace_id, id)))) this.pages.set(page.id, page);
    entry = {
      spaces: new Map(
        (await orm.select({ id: spacesTable.id, deleted_at: spacesTable.deleted_at, encrypted: spacesTable.encrypted }).from(spacesTable).where(eq(spacesTable.workspace_id, id))).map((s) => [
          s.id,
          { deleted: !!s.deleted_at, encrypted: !!s.encrypted },
        ]),
      ),
      // Journals with a PIN and protected pages (#950): never for the AI,
      // not even while unlocked.
      pinned: new Set([
        ...(await orm
          .select({ page_id: journalSettingsTable.page_id })
          .from(journalSettingsTable)
          .innerJoin(p, eq(p.id, journalSettingsTable.page_id))
          .where(and(eq(p.workspace_id, id), isNotNull(journalSettingsTable.lock_hash)))).map((r) => r.page_id),
        ...(await orm.select({ id: p.id }).from(p).where(and(eq(p.workspace_id, id), isNotNull(p.protected_at)))).map((r) => r.id),
      ]),
    };
    this.workspaces.set(id, entry);
    return entry;
  }
  async page(id: string): Promise<PageLite | null> {
    if (!this.pages.has(id)) {
      const [page] = await orm.select(PAGE_LITE).from(p).where(eq(p.id, id)).limit(1);
      if (page?.workspace_id != null) await this.workspace(page.workspace_id);
      if (!this.pages.has(id)) this.pages.set(id, page || null);
    }
    return this.pages.get(id) || null;
  }
  private async visible(page: PageLite) {
    let known = this.roles.get(page.id);
    if (known === undefined) {
      // Raw: the whole page row, read as a Page for pageRole().
      const full = await one<Page>("SELECT * FROM pages WHERE id=?", page.id);
      known = !!full && !!(await pageRole(this.user, full));
      this.roles.set(page.id, known);
    }
    return known;
  }
  markVisible(ids: Iterable<string>) {
    for (const id of ids) this.roles.set(id, true);
  }
  async knownPages(workspaceId: string, pages: readonly PageLite[]) {
    await this.workspace(workspaceId, pages);
  }
  // Why a page is not readable for the AI, or null when it is.
  async pageVerdict(id: string): Promise<"missing" | "hidden" | "trash" | "pin" | "blocked" | "excluded" | null> {
    const page = await this.page(id);
    if (!page) return "missing";
    if (page.workspace_id === null || page.space_id === null) return "trash";
    const ws = await this.workspace(page.workspace_id);
    const space = ws.spaces.get(page.space_id);
    if (page.deleted_at || !space || space.deleted) return "trash";
    if (!(await this.visible(page))) return "hidden";
    // End-to-end encrypted: the server has no plaintext to give the AI.
    if (space.encrypted && !this.device) return "blocked";
    if (this.blocks.has(page.space_id)) return "blocked";
    // The page and everything above it.
    const chain: PageLite[] = [];
    const seen = new Set<string>();
    for (let current: PageLite | null = page; current; current = current.parent_id ? (await this.page(current.parent_id)) : null) {
      if (seen.has(current.id) || chain.length > 256) return "hidden";
      seen.add(current.id);
      chain.push(current);
    }
    for (const p of chain) {
      if (p.deleted_at) return "trash";
      if (ws.pinned.has(p.id)) return "pin";
      if (this.blocks.has(p.id)) return "blocked";
    }
    for (const level of [...chain.map((p) => p.id), page.space_id, page.workspace_id]) {
      const rule = this.rules.get(level);
      if (rule) return rule === "exclude" ? "excluded" : null;
    }
    return this.scope === "all" ? null : "excluded";
  }
  // A space as a place to create in (plans, #462): not in the trash, not
  // end-to-end encrypted, not closed to the AI, not excluded by the
  // person's rules (the space's or the workspace's).
  async spaceVerdict(spaceId: string, workspaceId: string): Promise<"trash" | "blocked" | "excluded" | null> {
    const space = (await this.workspace(workspaceId)).spaces.get(spaceId);
    if (!space || space.deleted) return "trash";
    if ((space.encrypted && !this.device) || this.blocks.has(spaceId)) return "blocked";
    for (const level of [spaceId, workspaceId]) {
      const rule = this.rules.get(level);
      if (rule) return rule === "exclude" ? "excluded" : null;
    }
    return this.scope === "all" ? null : "excluded";
  }
  // Records: the database page must be readable, and the record visible.
  async rowsReadable(pageId: string, rowIds: string[]): Promise<Set<string>> {
    if ((await this.pageVerdict(pageId)) !== null) return new Set();
    // Raw: the whole page row, read as a Page for rowRoleResolver().
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
    if (!page || page.kind !== "database") return new Set();
    const resolve = await rowRoleResolver(this.user, page);
    const ok = new Set<string>();
    for (let i = 0; i < rowIds.length; i += 500) {
      const chunk = rowIds.slice(i, i + 500);
      for (const row of await orm
        .select({ id: rowsTable.id, access: rowsTable.access, created_by: rowsTable.created_by })
        .from(rowsTable)
        .where(and(eq(rowsTable.page_id, pageId), inArray(rowsTable.id, chunk))))
        if (resolve(row)) ok.add(row.id);
    }
    return ok;
  }
}

// Whether the AI may read this page (or this record of it) for this person.
export async function aiMayRead(user: Identity, pageId: string, rowId?: string | null): Promise<boolean> {
  return (await aiFilter(user, [{ pageId, rowId }])).length === 1;
}

// The items the AI may read, in their order (many pages and records at once).
export async function aiFilter<T extends AiTarget>(user: Identity, items: T[]): Promise<T[]> {
  if (!items.length) return [];
  const context = await AccessContext.create(user);
  const rowsByPage = new Map<string, string[]>();
  for (const item of items) if (item.rowId) rowsByPage.set(item.pageId, [...(rowsByPage.get(item.pageId) || []), item.rowId]);
  const readableRows = new Map<string, Set<string>>();
  for (const [pageId, rowIds] of rowsByPage) readableRows.set(pageId, await context.rowsReadable(pageId, [...new Set(rowIds)]));
  const pageOk = new Map<string, boolean>();
  return await filterAsync(items, async (item) => {
    if (item.rowId) return !!readableRows.get(item.pageId)?.has(item.rowId);
    if (!pageOk.has(item.pageId)) pageOk.set(item.pageId, (await context.pageVerdict(item.pageId)) === null);
    return pageOk.get(item.pageId)!;
  });
}

// Page ids the AI may read.
export async function aiReadablePages(user: Identity, pageIds: string[]): Promise<Set<string>> {
  return new Set((await aiFilter(user, pageIds.map((pageId) => ({ pageId })))).map((i) => i.pageId));
}

// Whether the AI may create content in this space for this person.
export async function aiSpaceOpen(user: Identity, spaceId: string, workspaceId: string): Promise<boolean> {
  return (await (await AccessContext.create(user)).spaceVerdict(spaceId, workspaceId)) === null;
}

// For features: refuse before anything of the page reaches a prompt.
export async function requireAiRead(user: Identity, pageId: string, rowId?: string | null) {
  if (!(await aiMayRead(user, pageId, rowId))) throw new HttpError(403, AI_BLOCKED_MESSAGE);
}

// Pages of a workspace the person sees but the AI may not read (bootstrap:
// the interface shows "KI hat keinen Zugriff" and disables AI buttons).
// `stored`: the stored pages of the workspace (synced blocks may be left
// out), when the caller has them already.
export async function aiExcludedPages(user: Identity, visiblePages: { id: string }[], stored?: { workspaceId: string; pages: readonly PageLite[] }): Promise<string[]> {
  if (!visiblePages.length) return [];
  const context = await AccessContext.create(user);
  if (stored) await context.knownPages(stored.workspaceId, stored.pages);
  context.markVisible(visiblePages.map((p) => p.id));
  return (await filterAsync(visiblePages, async (p) => (await context.pageVerdict(p.id)) !== null)).map((p) => p.id);
}

// The same for the on-device model: only what is closed to it as well
// (encrypted spaces are not). Checks only the given pages again – those the
// server's AI may not read (device ⊆ server).
export async function aiDeviceExcludedPages(user: Identity, serverExcluded: string[]): Promise<string[]> {
  if (!serverExcluded.length) return [];
  const context = await AccessContext.create(user, true);
  context.markVisible(serverExcluded);
  return await filterAsync(serverExcluded, async (id) => (await context.pageVerdict(id)) !== null);
}

// Why the AI cannot read a page – for a hint in the interface.
export async function aiPageAccess(user: Identity, pageId: string, rowId?: string | null) {
  await requirePage(user, pageId);
  const verdict = await (await AccessContext.create(user)).pageVerdict(pageId);
  if (verdict) return { readable: false, reason: verdict };
  if (rowId && !(await aiMayRead(user, pageId, rowId))) return { readable: false, reason: "hidden" as const };
  return { readable: true, reason: null };
}
