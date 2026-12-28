// The tags of a workspace through MCP (#1874): list_tags with how much each
// is used, and manage_tags to merge, delete and rescope several at once. The
// changes are the commands of Settings → Tags & properties
// (lib/tag-bulk-server.ts), with the same rights. Tags of single pages:
// set_page_properties (lib/mcp-page-properties.ts).
import { z } from "zod";
import { command } from "./api";
import { all } from "./db";
import { englishMessage } from "./i18n-errors";
import { foldName, type PageTag } from "./page-properties";
import { tagListing } from "./page-properties-server";
import { spaceRole } from "./permissions";
import { managedTags, type TagResult } from "./tag-bulk-server";
import { isUnused, tagUsage } from "./tag-usage-server";
import type { Identity, Space } from "./types";

type TagTool = {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  write: boolean;
  destructive?: boolean;
  thirdParty?: boolean;
  run: (user: Identity, args: never) => unknown;
};
const id = (what: string) => z.uuid().describe(what);
const LIST_DEFAULT = 200,
  LIST_MAX = 500,
  MANAGE_MAX = 200;

async function listTags(user: Identity, args: { workspaceId: string; query?: string; spaceId?: string | null; unused?: boolean; offset?: number; limit?: number }) {
  // Only the tags this person sees, with the pages and records they may read …
  const { tags } = await tagListing(user, args.workspaceId);
  // … and for those they manage every use, as the settings show it before a
  // change. A read token changes nothing but may look.
  const managed = await managedTags({ ...user, apiScope: "write" } as Identity, args.workspaceId, tags);
  const usage = managed.size ? await tagUsage(args.workspaceId) : new Map();
  const words = foldName(args.query ?? "");
  const unused = (t: PageTag) => managed.has(t.id) && isUnused(usage.get(t.id)!);
  const found = tags
    .filter((t) => (!words || foldName(t.name).includes(words)) && (args.spaceId === undefined || (t.spaceId ?? null) === args.spaceId) && (!args.unused || unused(t)))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base", numeric: true }) || a.id.localeCompare(b.id));
  const offset = args.offset ?? 0,
    shown = found.slice(offset, offset + (args.limit ?? LIST_DEFAULT)),
    next = offset + shown.length;
  // A space's name only for who may open it.
  const names = new Map<string, string>();
  const scopes = new Set(shown.flatMap((t) => (t.spaceId ? [t.spaceId] : [])));
  if (scopes.size)
    for (const space of await all<Space>("SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL", args.workspaceId))
      if (scopes.has(space.id) && (await spaceRole(user, space))) names.set(space.id, space.name);
  return {
    total: tags.length,
    ...(found.length !== tags.length ? { matching: found.length } : {}),
    offset,
    ...(next < found.length ? { nextOffset: next } : {}),
    tags: shown.map((t) => {
      const all = usage.get(t.id);
      const mine = managed.has(t.id) && all;
      const uses = mine ? all : { pages: t.pages, records: t.records, elsewhere: 0, below: 0 };
      return {
        id: t.id,
        name: t.name,
        ...(t.spaceId ? { spaceId: t.spaceId, ...(names.has(t.spaceId) ? { space: names.get(t.spaceId) } : {}) } : {}),
        pages: uses.pages,
        records: uses.records,
        ...(uses.elsewhere ? { elsewhere: uses.elsewhere } : {}),
        ...(uses.below ? { usedTagsBelow: uses.below } : {}),
        ...(mine ? (unused(t) ? { unused: true } : {}) : { readOnly: true }),
      };
    }),
  };
}

async function manageTags(
  user: Identity,
  args: { workspaceId: string; action: "merge" | "delete" | "scope"; tagIds: string[]; into?: string; deleteUsed?: boolean; spaceId?: string | null; otherSpaces?: "refuse" | "copy" | "remove"; mergeSameName?: boolean },
) {
  const { workspaceId, tagIds } = args;
  const answer = (await command(
    user,
    args.action === "merge"
      ? { action: "tag.mergeMany", workspaceId, tagIds, into: args.into }
      : args.action === "delete"
        ? { action: "tag.deleteMany", workspaceId, tagIds, used: !!args.deleteUsed }
        : {
            action: "tag.scopeMany",
            workspaceId,
            tagIds,
            spaceId: args.spaceId,
            resolve: args.otherSpaces === "refuse" ? "block" : args.otherSpaces,
            mergeSameName: args.mergeSameName,
          },
  )) as { changed: number; results: TagResult[] };
  return {
    changed: answer.changed,
    unchanged: answer.results.filter((r) => r.result === "in_use" || r.result === "refused").length,
    results: answer.results.map(({ tagId, error, below, ...r }) => ({ id: tagId, ...r, ...(below ? { usedTagsBelow: below } : {}), ...(error ? { reason: englishMessage(error) } : {}) })),
  };
}

export const tagTools: TagTool[] = [
  {
    name: "list_tags",
    title: "List tags",
    description: `The tags of a workspace by name, ${LIST_DEFAULT} per call. A name with "/" is a path: "Health/Skin" lies below "Health". Without \`spaceId\` a tag is for the whole workspace, with it for that space only. \`pages\` and \`records\` (database records in properties with the workspace's tags as options) count every use, also in the trash's pages and where you cannot read; \`elsewhere\` counts places that name the tag without carrying it (text, filters, automations, saved searches, dashboards, workflows, templates); \`usedTagsBelow\` the used tags under it. \`unused\`: none of these. \`readOnly\`: this person may not manage the tag, and its counts cover only what they can read.`,
    input: z.object({
      workspaceId: id("Workspace ID"),
      query: z.string().max(200).optional().describe("Only names containing this text"),
      spaceId: id("Only this space's own tags; null: only tags for the whole workspace").nullable().optional(),
      unused: z.boolean().optional().describe("true: only unused tags you may delete"),
      offset: z.number().int().min(0).optional().describe("nextOffset of the call before"),
      limit: z.number().int().min(1).max(LIST_MAX).optional(),
    }),
    write: false,
    thirdParty: true,
    run: listTags as TagTool["run"],
  },
  {
    name: "manage_tags",
    title: "Merge, delete or rescope tags",
    description: `Cleans up a workspace's tags, up to ${MANAGE_MAX} per call: \`merge\` puts the tag \`into\` on everything that carries one of \`tagIds\` and deletes those; \`delete\` takes them off all pages and records; \`scope\` makes them valid in one space or the whole workspace. THIS CANNOT BE UNDONE: first show the person the full list of what will be merged, deleted or changed, with the counts of list_tags, and go on only after they agreed. Tags in use are not deleted without \`deleteUsed\`: set it only when the person agreed to that for these tags. Texts, automations, saved searches and workflows naming a merged or deleted tag are not rewritten. Tags below a merged or deleted one ("Health/Skin" below "Health") stay. Workspace owners manage all tags, a space's owner merges and deletes that space's tags. The answer has a result per tag; refused ones say why and stay as they are.`,
    input: z
      .object({
        workspaceId: id("Workspace ID"),
        action: z.enum(["merge", "delete", "scope"]),
        tagIds: z.array(z.uuid()).min(1).max(MANAGE_MAX).describe("Tag IDs from list_tags"),
        into: id("merge: the tag that stays; one of the whole workspace or of the same space").optional(),
        deleteUsed: z.boolean().optional().describe("delete: also tags that are in use (default false: they stay and are reported)"),
        spaceId: id("scope: the space; null: the whole workspace").nullable().optional(),
        otherSpaces: z.enum(["refuse", "copy", "remove"]).optional().describe("scope to a space: what happens where a tag is used outside it: refuse (default), copy (the other spaces get a tag of the same name) or remove"),
        mergeSameName: z.boolean().optional().describe("scope: merge tags of the same name that are already there (default false: refused)"),
      })
      .superRefine((v, ctx) => {
        if (v.action === "merge" && !v.into) ctx.addIssue({ code: "custom", path: ["into"], message: "needed to merge" });
        if (v.action === "scope" && v.spaceId === undefined) ctx.addIssue({ code: "custom", path: ["spaceId"], message: "needed to change the scope (null: the whole workspace)" });
      }),
    write: true,
    destructive: true,
    thirdParty: true,
    run: manageTags as TagTool["run"],
  },
];
