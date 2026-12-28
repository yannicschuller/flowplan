// Several tags at once (#1874): tag.usage, tag.mergeMany, tag.deleteMany and
// tag.scopeMany – in the settings (components/settings/user/tag-bulk.tsx) and
// through MCP (lib/mcp-tags.ts). What happens to a tag is what the command
// for one does, with the same rights for every tag; the answer has a result
// per tag. Tags that cannot be changed (gone, somebody else's space, a
// name taken) are left out and named; when none is left, the first refusal
// is the answer, as from the command for one.
//
// Records are rewritten once for all tags together, not once per tag: one
// pass over each tag-backed database and one version of it kept.
import { z } from "zod";
import { HttpError } from "./auth";
import { all, audit, inSavepoint, run, sql } from "./db";
import { changeScope, type ScopeBatch } from "./meta-scope-server";
import { MAX_TAGS } from "./page-properties";
import { canManageScope, canManageTaxonomy, requireManage, workspaceTags, type TagRow } from "./page-properties-server";
import { requireMember } from "./permissions";
import { rewriteTagNames, syncTagFieldOptions, type TagChange } from "./tag-fields";
import { isUnused, tagUsage, type TagUsage } from "./tag-usage-server";
import type { Identity } from "./types";

const uuid = z.string().uuid();
export const MAX_SCOPE_TAGS = 200;
export type TagResult = {
  tagId: string;
  // Left out for a tag the person may not manage.
  name?: string;
  result: "merged" | "deleted" | "changed" | "in_use" | "refused";
  // Why it was refused.
  error?: string;
} & Partial<TagUsage>;

const NOT_FOUND = "Schlagwort (Tag) nicht gefunden.";
const refusal = (tagId: string, e: HttpError, name?: string): TagResult => ({ tagId, ...(name ? { name } : {}), result: "refused", error: e.message });

// The tags named and, for those that cannot be managed, why. The rights are
// asked once per scope.
async function chosenTags(user: Identity, workspaceId: string, ids: string[]) {
  await requireMember(user, workspaceId, "editor");
  const wanted = [...new Set(ids)];
  const rows = new Map(
    (await all<TagRow>(`SELECT * FROM page_tags WHERE workspace_id=? AND id IN ${sql.jsonValues()}`, workspaceId, JSON.stringify(wanted))).map((t) => [t.id, t]),
  );
  const scopes = new Map<string | null, HttpError | null>();
  const tags: TagRow[] = [];
  const results = new Map<string, TagResult>();
  let first: HttpError | undefined;
  const refuse = (tagId: string, e: HttpError, name?: string) => {
    first ??= e;
    results.set(tagId, refusal(tagId, e, name));
  };
  for (const tagId of wanted) {
    const tag = rows.get(tagId);
    if (!tag) {
      refuse(tagId, new HttpError(404, NOT_FOUND));
      continue;
    }
    const scope = tag.space_id ?? null;
    if (!scopes.has(scope))
      scopes.set(
        scope,
        await requireManage(user, workspaceId, scope).then(
          () => null,
          (e) => {
            if (e instanceof HttpError) return e;
            throw e;
          },
        ),
      );
    const denied = scopes.get(scope);
    if (denied) refuse(tagId, denied);
    else tags.push(tag);
  }
  return {
    tags,
    results,
    refuse,
    // None left that may be changed: the first refusal is the answer.
    require: () => {
      if (first && !tags.length) throw first;
    },
    // In the order asked for; nothing done at all is a refusal.
    answer: (kind: TagResult["result"]) => {
      const out = wanted.map((tagId) => results.get(tagId)!);
      if (first && out.every((r) => r.result === "refused")) throw first;
      return { ok: true as const, changed: out.filter((r) => r.result === kind).length, results: out };
    },
  };
}

export async function tagBulkCommand(user: Identity, action: string, input: Record<string, unknown>): Promise<unknown> {
  switch (action) {
    // { workspaceId, tagIds? }: how much each tag is used – of those named, or
    // of all, the ones the person manages. Changes nothing.
    case "tag.usage": {
      const b = z.object({ workspaceId: uuid, tagIds: z.array(uuid).max(MAX_TAGS).optional() }).parse(input);
      let ids: Set<string>;
      const tags = await workspaceTags(b.workspaceId);
      if (b.tagIds) {
        const chosen = await chosenTags(user, b.workspaceId, b.tagIds);
        chosen.require();
        ids = new Set(chosen.tags.map((t) => t.id));
      } else {
        await requireMember(user, b.workspaceId, "editor");
        ids = await managedTags(user, b.workspaceId, tags);
        if (!ids.size && !(await canManageTaxonomy(user, b.workspaceId))) await requireManage(user, b.workspaceId);
      }
      const usage = await tagUsage(b.workspaceId, tags);
      return { tags: tags.filter((t) => ids.has(t.id)).map((t) => ({ id: t.id, name: t.name, spaceId: t.spaceId ?? null, ...usage.get(t.id)!, unused: isUnused(usage.get(t.id)!) })) };
    }
    // { workspaceId, tagIds, used? }: a tag in use is only deleted with
    // `used: true`, else it stays and the answer says where it is used.
    case "tag.deleteMany": {
      const b = z.object({ workspaceId: uuid, tagIds: z.array(uuid).min(1).max(MAX_TAGS), used: z.boolean().default(false) }).parse(input);
      const { tags, results, answer } = await chosenTags(user, b.workspaceId, b.tagIds);
      const usage = b.used || !tags.length ? null : await tagUsage(b.workspaceId);
      const gone: TagRow[] = [];
      for (const tag of tags) {
        const uses = usage?.get(tag.id);
        if (uses && !isUnused(uses)) results.set(tag.id, { tagId: tag.id, name: tag.name, result: "in_use", ...uses });
        else {
          gone.push(tag);
          results.set(tag.id, { tagId: tag.id, name: tag.name, result: "deleted" });
        }
      }
      if (gone.length) {
        await run(`DELETE FROM page_tags WHERE id IN ${sql.jsonValues()}`, JSON.stringify(gone.map((t) => t.id)));
        await rewriteTagNames(user, b.workspaceId, gone.map((t): TagChange => ({ from: t.name, to: null, spaceId: t.space_id })));
        await syncTagFieldOptions(b.workspaceId);
        for (const tag of gone) await audit(user.id, "tag.delete", tag.id, tag.name);
      }
      return answer("deleted");
    }
    // { workspaceId, tagIds, into }: what carries one of them carries `into`,
    // they go. `into` among them stays as it is.
    case "tag.mergeMany": {
      const b = z.object({ workspaceId: uuid, tagIds: z.array(uuid).min(1).max(MAX_TAGS), into: uuid }).parse(input);
      const target = await chosenTags(user, b.workspaceId, [b.into]);
      target.require();
      const into = target.tags[0];
      const sources = b.tagIds.filter((tagId) => tagId !== into.id);
      if (!sources.length) throw new HttpError(400, "Einen Tag mit sich selbst zusammenführen geht nicht.");
      const { tags, results, refuse, answer } = await chosenTags(user, b.workspaceId, sources);
      const merged: TagRow[] = [];
      for (const tag of tags)
        if (into.space_id && into.space_id !== tag.space_id)
          refuse(tag.id, new HttpError(409, "Nur in einen Tag des ganzen Arbeitsbereichs oder desselben Bereichs zusammenführen."), tag.name);
        else {
          merged.push(tag);
          results.set(tag.id, { tagId: tag.id, name: tag.name, result: "merged" });
        }
      if (merged.length) {
        const ids = JSON.stringify(merged.map((t) => t.id));
        await run(
          `INSERT INTO page_tag_links(page_id,tag_id,position) SELECT page_id,?,MIN(position) FROM page_tag_links WHERE tag_id IN ${sql.jsonValues()} GROUP BY page_id ON CONFLICT(page_id,tag_id) DO NOTHING`,
          into.id,
          ids,
        );
        await run(`DELETE FROM page_tags WHERE id IN ${sql.jsonValues()}`, ids);
        await rewriteTagNames(user, b.workspaceId, merged.map((t): TagChange => ({ from: t.name, to: into.name, spaceId: t.space_id })));
        await syncTagFieldOptions(b.workspaceId);
        for (const tag of merged) await audit(user.id, "tag.merge", into.id, `${tag.name} → ${into.name}`);
      }
      return answer("merged");
    }
    // { workspaceId, tagIds, spaceId, resolve?, mergeSameName? }: tag.scope
    // for each of them, one after the other.
    case "tag.scopeMany": {
      const { tagIds, workspaceId, ...rest } = z
        .object({ workspaceId: uuid, tagIds: z.array(uuid).min(1).max(MAX_SCOPE_TAGS), spaceId: uuid.nullable(), resolve: z.enum(["block", "copy", "remove"]).optional(), mergeSameName: z.boolean().optional() })
        .parse(input);
      const { tags, results, refuse, answer } = await chosenTags(user, workspaceId, tagIds);
      const batch: ScopeBatch = { changes: [], folded: new Set() };
      for (const tag of tags) {
        // Folded into a same-named one of this call (`mergeSameName`).
        if (batch.folded.has(tag.id)) {
          results.set(tag.id, { tagId: tag.id, name: tag.name, result: "merged" });
          continue;
        }
        try {
          await inSavepoint(() => changeScope(user, "tag", { ...rest, workspaceId, tagId: tag.id }, batch));
          results.set(tag.id, { tagId: tag.id, name: tag.name, result: "changed" });
        } catch (e) {
          if (!(e instanceof HttpError)) throw e;
          refuse(tag.id, e, tag.name);
        }
      }
      const done = answer("changed");
      if (batch.changes.length) await rewriteTagNames(user, workspaceId, batch.changes);
      await syncTagFieldOptions(workspaceId);
      return done;
    }
  }
  throw new HttpError(400, "Unbekannte Aktion.");
}

// Which of these tags the person manages (asked once per scope).
export async function managedTags(user: Identity, workspaceId: string, tags: { id: string; spaceId?: string | null }[]): Promise<Set<string>> {
  const scopes = new Map<string | null, boolean>();
  const out = new Set<string>();
  for (const t of tags) {
    const scope = t.spaceId ?? null;
    if (!scopes.has(scope)) scopes.set(scope, await canManageScope(user, workspaceId, scope));
    if (scopes.get(scope)) out.add(t.id);
  }
  return out;
}
