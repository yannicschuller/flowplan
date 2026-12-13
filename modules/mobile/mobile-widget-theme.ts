// The colours of a widget answer (POST /api/mobile/widgets/data): the accent
// of the workspace the widget's content belongs to, for light and dark, with
// the text colour on it – derived exactly as the web app derives them
// (modules/appearance/workspace-theme.ts derivePalette: contrast-checked, WCAG AA). A
// workspace without its own accent, a person who chose Flowplan's own look
// (users.plain_look) or no workspace at all: Flowplan's accent
// (app/globals.css --blue / --on-accent). A person with their own accent
// (#796, users.personal_look): theirs, in every workspace. The app uses it when a widget's
// colour setting is "accent" (the default); older apps ignore it.
import { z } from "zod";
import type { dataRequestSchema } from "./mobile-widget-schema";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceActivityTable } from "@/modules/platform/db-schema/workspace-activity";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { derivePalette, lookChoiceOf, parsePersonalLook, parseTheme, type PersonalLook } from "@/modules/appearance/workspace-theme";
import type { Identity } from "@/modules/shared/types";

export type WidgetTheme = { workspaceId: string | null; accent: string; accentDark: string; onAccent: string; onAccentDark: string };
export const FLOWPLAN_THEME = { accent: "#0069c4", accentDark: "#62aef0", onAccent: "#ffffff", onAccentDark: "#202020" } as const;

// `plain`: Flowplan's own look; a personal look (#796) replaces the workspace's.
export function themeOf(workspaceId: string | null, raw: Parameters<typeof parseTheme>[0], plain: boolean, own: PersonalLook | null = null): WidgetTheme {
  const theme = own ?? (plain ? null : parseTheme(raw));
  if (!theme?.accent) return { workspaceId, ...FLOWPLAN_THEME };
  const light = derivePalette(theme.accent, "light", theme.background ?? "standard"),
    dark = derivePalette(theme.accent, "dark", theme.background ?? "standard");
  return { workspaceId, accent: light.blue, accentDark: dark.blue, onAccent: light.onAccent, onAccentDark: dark.onAccent };
}

// Which page a widget's configuration is about (unparsed: a widget whose
// configuration does not parse still gets the person's colours).
type ThemeConfig = z.output<typeof dataRequestSchema>["widgets"][number]["config"];
const themeText = z.string();
const themeConfig = z.custom<ThemeConfig>((value) => z.util.isObject(value) || Array.isArray(value));
function configPage(raw: Parameters<typeof themeConfig.safeParse>[0]): string | null {
  const config = themeConfig.safeParse(raw).data;
  if (!config) return null;
  for (const key of ["pageId", "dashboardId", "targetId", "journalId", "habitsId"]) {
    const id = themeText.safeParse(config[key]);
    if (id.success) return id.data;
  }
  const first = (list: ThemeConfig[string]) => Array.isArray(list) ? list[0] : undefined;
  const source = first(config.sources);
  const page = themeText.safeParse(source?.pageId);
  if (page.success) return page.data;
  const calendar = themeText.safeParse(first(config.calendars));
  if (calendar.success) return calendar.data.split(":")[0];
  return themeText.safeParse(first(config.pageIds)).data ?? null;
}

// One per data request: the person's look, their workspaces and the
// workspace they used last (workspace_activity), read once.
export async function widgetThemes(user: Identity) {
  const u = usersTable;
  const [person] = await orm.select({ plain_look: u.plain_look, personal_look: u.personal_look }).from(u).where(eq(u.id, user.id)).limit(1);
  const choice = lookChoiceOf(person?.plain_look);
  const own = choice === "own" ? parsePersonalLook(person?.personal_look) : null;
  const plain = choice !== "workspace";
  const w = workspacesTable,
    m = membersTable,
    a = workspaceActivityTable;
  const workspaces = new Map(
    (await orm
      .select({ id: w.id, theme: w.theme })
      .from(w)
      .innerJoin(m, eq(m.workspace_id, w.id))
      .where(eq(m.user_id, user.id))
      .orderBy(asc(w.created_at), asc(w.id))).map((row) => [row.id, row.theme]),
  );
  const last = (await orm.select({ workspace_id: a.workspace_id }).from(a).where(eq(a.user_id, user.id)).orderBy(desc(a.at)).limit(20)).find((row) =>
    workspaces.has(row.workspace_id),
  )?.workspace_id;
  const fallback = last ?? workspaces.keys().next().value ?? null;
  const pages = new Map<string, string | null>();
  return async (config: Parameters<typeof configPage>[0]): Promise<WidgetTheme> => {
    const pageId = configPage(config);
    let workspaceId: string | null = null;
    if (pageId) {
      if (!pages.has(pageId)) {
        const p = pagesTable;
        const [page] = await orm.select({ workspace_id: p.workspace_id }).from(p).where(and(eq(p.id, pageId), isNull(p.deleted_at))).limit(1);
        pages.set(pageId, page?.workspace_id ?? null);
      }
      workspaceId = pages.get(pageId)!;
    }
    // Only a workspace of the person's (no colours of others' pages).
    if (!workspaceId || !workspaces.has(workspaceId)) workspaceId = fallback;
    return themeOf(workspaceId, workspaceId ? workspaces.get(workspaceId) : null, plain, own);
  };
}
