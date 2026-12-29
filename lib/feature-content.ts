// What exists of each building block (#836, lib/feature-blocks.ts), for the
// warning before switching one off: "Du hast 3 Stapel – trotzdem
// ausblenden?" (Settings → Funktionen), "Dieser Arbeitsbereich hat 12
// Whiteboards …" (workspace) and the same for the instance. Only counts –
// no titles, no names. Command features.counts:
//
//   scope "me"         what the person made, in every workspace
//   scope "workspace"  what exists in one workspace (its owners)
//   scope "instance"   everything (administrators)
//
// Blocks without anything countable (draw.io diagrams live inside
// documents, the AI makes nothing of its own) are left out; the warning
// then just does not show. Pages in the trash do not count.
import { z } from "zod";
import { all, one } from "./db";
import { HttpError } from "./auth";
import { requireAdmin, requireMember } from "./permissions";
import { FEATURE_MODULES, PAGE_KIND_MODULE, VIEW_MODULE, type FeatureModule } from "./feature-modules";
import type { Identity, PageKind } from "./types";
import type { Param } from "./db-driver/types";

export const featureCountsInput = z.object({ scope: z.enum(["me", "workspace", "instance"]), workspaceId: z.uuid().optional() });
export type FeatureCounts = Partial<Record<FeatureModule, number>>;

// A filter on pages (alias p) for the scope, with its parameters.
type Scope = { kind: "me"; userId: string } | { kind: "workspace"; workspaceId: string } | { kind: "instance" };
const pageFilter = (s: Scope): [string, Param[]] =>
  s.kind === "me" ? ["COALESCE(p.owner_id,p.created_by)=?", [s.userId]] : s.kind === "workspace" ? ["p.workspace_id=?", [s.workspaceId]] : ["1=1", []];
// The same for rows that name their author in `column` and sit on a page.
const authored = (s: Scope, column: string): [string, Param[]] =>
  s.kind === "me" ? [`${column}=?`, [s.userId]] : s.kind === "workspace" ? ["p.workspace_id=?", [s.workspaceId]] : ["1=1", []];
const count = async (sql: string, params: Param[]) => Number((await one<{ n: number | string }>(sql, ...params))?.n || 0);

export async function countFeatureContent(s: Scope): Promise<FeatureCounts> {
  const out: FeatureCounts = {};
  const [where, params] = pageFilter(s);
  // Pages of a kind (journal days are pages of their journal, not counted).
  const kinds = await all<{ kind: string; n: number | string }>(
    `SELECT p.kind,COUNT(*) n FROM pages p WHERE p.deleted_at IS NULL AND p.journal_date IS NULL AND ${where} GROUP BY p.kind`,
    ...params,
  );
  for (const k of kinds) {
    const module = PAGE_KIND_MODULE[k.kind as PageKind];
    if (module) out[module] = (out[module] || 0) + Number(k.n);
  }
  // Databases with a view of a block's type, once per database and block.
  const dbs = await all<{ views: string }>(`SELECT d.views FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.deleted_at IS NULL AND ${where}`, ...params);
  for (const d of dbs) {
    let types: string[] = [];
    try {
      types = (JSON.parse(d.views) as { type: string }[]).map((v) => v.type);
    } catch {}
    for (const module of new Set(types.map((t) => VIEW_MODULE[t as keyof typeof VIEW_MODULE]).filter(Boolean) as FeatureModule[])) out[module] = (out[module] || 0) + 1;
  }
  const [cw, cp] = authored(s, "c.author_id");
  const [tw, tp] = authored(s, "t.author_id");
  out.comments =
    (await count(`SELECT COUNT(*) n FROM comments c JOIN pages p ON p.id=c.page_id WHERE p.deleted_at IS NULL AND ${cw}`, cp)) +
    (await count(`SELECT COUNT(*) n FROM inline_threads t JOIN pages p ON p.id=t.page_id WHERE p.deleted_at IS NULL AND ${tw}`, tp));
  const [mw, mp] = authored(s, "m.created_by");
  out.meetings = await count(`SELECT COUNT(*) n FROM meetings m JOIN pages p ON p.id=m.page_id WHERE ${mw}`, mp);
  const [iw, ip] = authored(s, "i.updated_by");
  out.pdf = await count(`SELECT COUNT(*) n FROM file_ink i JOIN files f ON f.id=i.file_id JOIN pages p ON p.id=f.page_id WHERE f.deleted_at IS NULL AND ${iw}`, ip);
  const [fw, fp] = authored(s, "x.user_id");
  out.calendar =
    (await count(`SELECT COUNT(*) n FROM calendar_feeds x JOIN pages p ON p.id=x.page_id WHERE ${fw}`, fp)) +
    (await count(`SELECT COUNT(*) n FROM caldav_accesses x JOIN pages p ON p.id=x.page_id WHERE ${fw}`, fp)) +
    (await count(`SELECT COUNT(*) n FROM calendar_sync_mappings x JOIN pages p ON p.id=x.page_id WHERE ${fw}`, fp));
  out.timetracking = await count(`SELECT COUNT(*) n FROM time_entries x JOIN pages p ON p.id=x.page_id WHERE ${fw}`, fp);
  const [sw, sp] = authored(s, "x.created_by");
  out.publishing =
    (await count(`SELECT COUNT(*) n FROM share_links x JOIN pages p ON p.id=x.root_id WHERE ${sw}`, sp)) +
    (await count(`SELECT COUNT(*) n FROM collect_links x JOIN pages p ON p.id=x.page_id WHERE ${sw}`, sp)) +
    (await count(`SELECT COUNT(*) n FROM record_shares x JOIN pages p ON p.id=x.page_id WHERE x.kind IN ('link','publication') AND ${sw}`, sp)) +
    (await count(`SELECT COUNT(*) n FROM pages p WHERE p.public_token IS NOT NULL AND p.deleted_at IS NULL AND ${where}`, params));
  // Planned meetings and open polls (#953).
  const live = "status<>'cancelled'";
  out.scheduling =
    s.kind === "me"
      ? await count(`SELECT COUNT(*) n FROM sched_meetings WHERE organizer_id=? AND ${live}`, [s.userId])
      : s.kind === "workspace"
        ? await count(`SELECT COUNT(*) n FROM sched_meetings WHERE workspace_id=? AND ${live}`, [s.workspaceId])
        : await count(`SELECT COUNT(*) n FROM sched_meetings WHERE ${live}`, []);
  // Chat messages (#951): the channels' workspace stands in for the page's.
  const [chw, chp] = authored(s, "m.author_id");
  out.chat = await count(`SELECT COUNT(*) n FROM chat_messages m JOIN chat_channels p ON p.id=m.channel_id WHERE m.deleted_at IS NULL AND ${chw}`, chp);
  // A Flowlet nobody but its author sees yet (#1318) only counts for them.
  const published = "(kind<>'bundle' OR active_version IS NOT NULL)";
  out.marketplace =
    s.kind === "me"
      ? await count("SELECT COUNT(*) n FROM plugins WHERE created_by=?", [s.userId])
      : s.kind === "workspace"
        ? await count(`SELECT COUNT(*) n FROM plugins WHERE workspace_id=? AND ${published}`, [s.workspaceId])
        : await count(`SELECT COUNT(*) n FROM plugins WHERE ${published}`, []);
  return Object.fromEntries(FEATURE_MODULES.filter((m) => out[m] !== undefined).map((m) => [m, out[m]!])) as FeatureCounts;
}

export async function featureContentCounts(user: Identity, input: unknown): Promise<{ counts: FeatureCounts }> {
  const b = featureCountsInput.parse(input);
  if (b.scope === "instance") {
    // Like admin.*: never with an API token.
    if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
    requireAdmin(user);
    return { counts: await countFeatureContent({ kind: "instance" }) };
  }
  if (b.scope === "workspace") {
    if (!b.workspaceId) throw new HttpError(400, "Arbeitsbereich fehlt.");
    await requireMember(user, b.workspaceId, "owner");
    return { counts: await countFeatureContent({ kind: "workspace", workspaceId: b.workspaceId }) };
  }
  return { counts: await countFeatureContent({ kind: "me", userId: user.id }) };
}
