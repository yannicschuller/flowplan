// The colours of a widget answer (POST /api/mobile/widgets/data): the accent
// of the workspace the widget's content belongs to, for light and dark, with
// the text colour on it – derived exactly as the web app derives them
// (lib/workspace-theme.ts derivePalette: contrast-checked, WCAG AA). A
// workspace without its own accent, a person who chose Flowplan's own look
// (users.plain_look) or no workspace at all: Flowplan's accent
// (app/globals.css --blue / --on-accent). A person with their own accent
// (#796, users.personal_look): theirs, in every workspace. The app uses it when a widget's
// colour setting is "accent"; older apps ignore it.
//
// `instance` (#1147): the accent of the instance's branding (#1127,
// lib/branding.ts: the host profile's over the instance's), derived the same
// way; null without one. The widgets' default colour since #1147 (falling
// back to the workspace accent above). Flowplan's own colours are the app's
// (one Flowplan blue for app, server and Live Activities).
import { all, one } from "./db";
import { derivePalette, lookChoiceOf, parsePersonalLook, parseTheme, type PersonalLook } from "./workspace-theme";
import type { Identity } from "./types";

export type ThemeColours = { accent: string; accentDark: string; onAccent: string; onAccentDark: string };
export type WidgetTheme = { workspaceId: string | null } & ThemeColours & { instance?: ThemeColours | null };
export const FLOWPLAN_THEME = { accent: "#4146e6", accentDark: "#8f93ff", onAccent: "#ffffff", onAccentDark: "#121117" } as const;

const HEX = /^#[0-9a-f]{6}$/i;
// The colours of one accent for light and dark (contrast-checked).
export function accentColours(accent: string, background = "standard"): ThemeColours {
  const light = derivePalette(accent, "light", background),
    dark = derivePalette(accent, "dark", background);
  return { accent: light.blue, accentDark: dark.blue, onAccent: light.onAccent, onAccentDark: dark.onAccent };
}

// The instance branding's accent on this host (null: none set, or the
// branding cannot be read).
export async function instanceTheme(host: string | null = null): Promise<ThemeColours | null> {
  try {
    const { brandFor } = await import("./branding");
    const accent = (await brandFor(host)).accent;
    return accent && HEX.test(accent) ? accentColours(accent.toLowerCase()) : null;
  } catch {
    return null;
  }
}

// A theme without a person (signed out, a refused request): Flowplan's own
// with the instance's accent.
export async function closedTheme(host: string | null = null): Promise<WidgetTheme> {
  return { workspaceId: null, ...FLOWPLAN_THEME, instance: await instanceTheme(host) };
}

// `plain`: Flowplan's own look; a personal look (#796) replaces the workspace's.
export function themeOf(workspaceId: string | null, raw: unknown, plain: boolean, own: PersonalLook | null = null): WidgetTheme {
  const theme = own ?? (plain ? null : parseTheme(raw));
  if (!theme?.accent) return { workspaceId, ...FLOWPLAN_THEME };
  return { workspaceId, ...accentColours(theme.accent, theme.background ?? "standard") };
}

// Which page a widget's configuration is about (unparsed: a widget whose
// configuration does not parse still gets the person's colours).
function configPage(config: unknown): string | null {
  if (!config || typeof config !== "object") return null;
  const c = config as Record<string, unknown>;
  for (const key of ["pageId", "dashboardId", "targetId", "journalId", "habitsId"]) if (typeof c[key] === "string") return c[key] as string;
  const first = (list: unknown) => (Array.isArray(list) ? list[0] : undefined);
  const source = first(c.sources) as { pageId?: unknown } | undefined;
  if (typeof source?.pageId === "string") return source.pageId;
  const calendar = first(c.calendars);
  if (typeof calendar === "string") return calendar.split(":")[0];
  const deck = first(c.pageIds);
  return typeof deck === "string" ? deck : null;
}

// One per data request: the person's look, their workspaces, the
// workspace they used last (workspace_activity) and the instance's accent
// on the request's host, read once.
export async function widgetThemes(user: Identity, host: string | null = null) {
  const instance = await instanceTheme(host);
  const person = await one<{ plain_look: number | null; personal_look: string | null }>("SELECT plain_look,personal_look FROM users WHERE id=?", user.id);
  const choice = lookChoiceOf(person?.plain_look);
  const own = choice === "own" ? parsePersonalLook(person?.personal_look) : null;
  const plain = choice !== "workspace";
  const workspaces = new Map(
    (await all<{ id: string; theme: string | null }>(
      "SELECT w.id,w.theme FROM workspaces w JOIN members m ON m.workspace_id=w.id WHERE m.user_id=? ORDER BY w.created_at,w.id",
      user.id,
    )).map((w) => [w.id, w.theme]),
  );
  const last = (await all<{ workspace_id: string }>("SELECT workspace_id FROM workspace_activity WHERE user_id=? ORDER BY at DESC LIMIT 20", user.id)).find((w) =>
    workspaces.has(w.workspace_id),
  )?.workspace_id;
  const fallback = last ?? workspaces.keys().next().value ?? null;
  const pages = new Map<string, string | null>();
  return async (config: unknown): Promise<WidgetTheme> => {
    const pageId = configPage(config);
    let workspaceId: string | null = null;
    if (pageId) {
      if (!pages.has(pageId)) pages.set(pageId, (await one<{ workspace_id: string }>("SELECT workspace_id FROM pages WHERE id=? AND deleted_at IS NULL", pageId))?.workspace_id ?? null);
      workspaceId = pages.get(pageId)!;
    }
    // Only a workspace of the person's (no colours of others' pages).
    if (!workspaceId || !workspaces.has(workspaceId)) workspaceId = fallback;
    return { ...themeOf(workspaceId, workspaceId ? workspaces.get(workspaceId) : null, plain, own), instance };
  };
}
