// Where a person's start page layout comes from and where it is stored
// (table home_layouts, schema 62 in modules/platform/db.ts). The layout of a workspace
// is, in this order: the one the person set up for this workspace, their
// own default for all workspaces, the default the workspace's owners chose
// for their members, the built-in default (modules/shared/home-layout-schema.ts).
// Sent with the bootstrap, so every device shows the same start page;
// changed with the commands home.save, home.reset, home.note, home.config,
// home.default.
import type { HomeState } from "@/modules/shared/home-layout-types";
export type { HomeSource, HomeState } from "@/modules/shared/home-layout-types";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { homeDefaultsTable } from "@/modules/platform/db-schema/home-defaults";
import { homeLayoutsTable } from "@/modules/platform/db-schema/home-layouts";
import { HttpError } from "@/modules/platform/http-error";
import { requireMember } from "@/modules/workspaces/permissions";
import {
  defaultLayout,
  inlineConfigs,
  layoutBytes,
  layoutSchema,
  MAX_LAYOUT_BYTES,
  MAX_NOTE_LENGTH,
  parseLayout,
  saveSchema,
  type HomeWidget,
  type InlineKind,
} from "@/modules/shared/home-layout-schema";
import type { Identity } from "@/modules/shared/types";

const own = (userId: string, workspaceId: string) => and(eq(homeLayoutsTable.user_id, userId), eq(homeLayoutsTable.workspace_id, workspaceId));
const stored = async (userId: string, workspaceId: string) =>
  (await orm.select({ layout: homeLayoutsTable.layout, updated_at: homeLayoutsTable.updated_at }).from(homeLayoutsTable).where(own(userId, workspaceId)).limit(1))[0];
const teamStored = async (workspaceId: string) =>
  (await orm
    .select({ layout: homeDefaultsTable.layout, updated_at: homeDefaultsTable.updated_at })
    .from(homeDefaultsTable)
    .where(eq(homeDefaultsTable.workspace_id, workspaceId))
    .limit(1))[0];
// The layout stored for the person in a workspace ('' = their default) goes.
const remove = async (userId: string, workspaceId: string) => {
  await orm.delete(homeLayoutsTable).where(own(userId, workspaceId));
};

export async function homeLayout(user: Pick<Identity, "id">, workspaceId: string): Promise<HomeState> {
  const own = await stored(user.id, workspaceId);
  const personal = await stored(user.id, "");
  const team = await teamStored(workspaceId);
  const defaults = [
    personal && { source: "personal" as const, row: personal },
    team && { source: "team" as const, row: team },
  ].filter((entry) => !!entry);
  const current = own ? { source: "workspace" as const, row: own } : defaults.shift();
  const fallback = defaults[0];
  const fallbackLayout = fallback ? parseLayout(fallback.row.layout) : defaultLayout();
  return {
    layout: current ? parseLayout(current.row.layout) : fallbackLayout,
    source: current?.source ?? "builtin",
    fallback: fallbackLayout,
    fallbackSource: fallback?.source ?? "builtin",
    teamDefault: !!team,
    updatedAt: current?.row.updated_at ?? null,
  };
}

function checkedJson(layout: z.output<typeof layoutSchema>) {
  // Stored as parsed: unknown keys never reach the database.
  const clean = parseLayout(layout);
  if (layoutBytes(clean) > MAX_LAYOUT_BYTES) throw new HttpError(413, "Die Startseite ist zu groß – bitte weniger Inhalte.");
  return JSON.stringify(clean);
}
async function write(userId: string, workspaceId: string, json: string) {
  await orm
    .insert(homeLayoutsTable)
    .values({ user_id: userId, workspace_id: workspaceId, layout: json, updated_at: Date.now() })
    .onConflictDoUpdate({
      target: [homeLayoutsTable.user_id, homeLayoutsTable.workspace_id],
      set: { layout: sql`excluded.layout`, updated_at: sql`excluded.updated_at` },
    });
}

// Saves the edited layout for this workspace, or as the person's default
// (then this workspace follows that default again).
export async function saveHomeLayout(user: Identity, body: Parameters<typeof saveSchema.parse>[0]): Promise<HomeState> {
  const input = saveSchema.parse(body);
  await requireMember(user, input.workspaceId);
  const json = checkedJson(input.layout);
  if (input.scope === "personal") {
    await write(user.id, "", json);
    await remove(user.id, input.workspaceId);
  } else await write(user.id, input.workspaceId, json);
  return await homeLayout(user, input.workspaceId);
}

const resetSchema = z.object({ workspaceId: z.uuid(), scope: z.enum(["workspace", "personal"]).default("workspace") });

// Back one step: the workspace's own layout goes (then the personal or the
// team default shows); with scope "personal" the personal default goes too.
export async function resetHomeLayout(user: Identity, body: Parameters<typeof resetSchema.parse>[0]): Promise<HomeState> {
  const input = resetSchema.parse(body);
  await requireMember(user, input.workspaceId);
  const own = await stored(user.id, input.workspaceId);
  if (own) await remove(user.id, input.workspaceId);
  if (input.scope === "personal" || !own) await remove(user.id, "");
  return await homeLayout(user, input.workspaceId);
}

const noteSchema = z.object({ workspaceId: z.uuid(), widgetId: z.string().regex(/^[a-z0-9-]{1,40}$/i), text: z.string().max(MAX_NOTE_LENGTH) });

// The text of a note widget, saved while typing: only that widget changes,
// so a layout edited on another device meanwhile stays as it is.
export async function saveHomeNote(user: Identity, body: Parameters<typeof noteSchema.parse>[0]): Promise<{ ok: true; updatedAt: number }> {
  const input = noteSchema.parse(body);
  await requireMember(user, input.workspaceId);
  const state = await homeLayout(user, input.workspaceId);
  const widget = state.layout.widgets.find((w) => w.id === input.widgetId && w.kind === "notes");
  if (widget?.kind !== "notes") throw new HttpError(404, "Dieses Widget gibt es nicht mehr.");
  widget.config.text = input.text;
  const json = checkedJson(state.layout);
  // Stored where the shown layout comes from; a team or built-in layout
  // becomes the person's own for this workspace.
  await write(user.id, state.source === "personal" ? "" : input.workspaceId, json);
  return { ok: true, updatedAt: Date.now() };
}

const configSchema = z.object({ workspaceId: z.uuid(), widgetId: z.string().regex(/^[a-z0-9-]{1,40}$/i), config: z.record(z.string(), z.unknown()) });

// A setting changed on the widget itself (the period of "My activity", a
// Flowlet's state and bindings):
// like a note, only that widget changes, and only the keys of inlineConfigs.
export async function saveHomeConfig(user: Identity, body: Parameters<typeof configSchema.parse>[0]): Promise<{ ok: true; updatedAt: number }> {
  const input = configSchema.parse(body);
  await requireMember(user, input.workspaceId);
  const state = await homeLayout(user, input.workspaceId);
  const widget = state.layout.widgets.find((w): w is Extract<HomeWidget, { kind: InlineKind }> => w.id === input.widgetId && w.kind in inlineConfigs);
  if (!widget) throw new HttpError(404, "Dieses Widget gibt es nicht mehr.");
  Object.assign(widget.config, inlineConfigs[widget.kind].parse(input.config));
  await write(user.id, state.source === "personal" ? "" : input.workspaceId, checkedJson(state.layout));
  return { ok: true, updatedAt: Date.now() };
}

const teamDefaultSchema = z.object({ workspaceId: z.uuid(), layout: z.unknown().nullable() });

// Owners: the layout new members (and everyone without an own one) see;
// null removes it.
export async function setTeamDefault(user: Identity, body: Parameters<typeof teamDefaultSchema.parse>[0]): Promise<HomeState> {
  const input = teamDefaultSchema.parse(body);
  await requireMember(user, input.workspaceId, "owner");
  if (input.layout === null) await orm.delete(homeDefaultsTable).where(eq(homeDefaultsTable.workspace_id, input.workspaceId));
  else {
    const layout = layoutSchema.parse(input.layout);
    // Personal notes stay personal, and so does a Flowlet widget's state
    // (#1496); its Flowlet and bindings are the default's to give.
    for (const w of layout.widgets) {
      if (w.kind === "notes") w.config.text = "";
      if (w.kind === "flowlet") w.config.data = "null";
    }
    await orm
      .insert(homeDefaultsTable)
      .values({ workspace_id: input.workspaceId, layout: checkedJson(layout), updated_by: user.id, updated_at: Date.now() })
      .onConflictDoUpdate({
        target: homeDefaultsTable.workspace_id,
        set: { layout: sql`excluded.layout`, updated_by: sql`excluded.updated_by`, updated_at: sql`excluded.updated_at` },
      });
  }
  return await homeLayout(user, input.workspaceId);
}
