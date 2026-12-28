// Themes on the server (docs/specs/themes.md, lib/ui-theme.ts): the
// instance's themes (installed by administrators for everyone), a
// workspace's (its owners'), a person's own; the workspace's default
// (workspaces.ui_theme, set by owners) and each person's choice
// (users.ui_theme, NULL: the workspace's). Every theme is stored as its
// flowplan.theme JSON and checked again whenever it is read.
import { z } from "zod";
import { all, audit, id, one, run } from "./db";
import { HttpError } from "./auth";
import { ct } from "./content-locale";
import { requireAdmin, requireMember } from "./permissions";
import { FONT_SLOTS, customFontId } from "./theme-fonts";
import { BUILTIN_THEMES, BUILTIN_THEME_IDS, DEFAULT_THEME_ID, THEME_LIMITS, ThemeError, resolveTheme, themeBackground, usesWorkspaceFonts, validateTheme, withWorkspaceFonts, type ThemeEntry, type ThemeFile, type ThemeScope } from "./ui-theme";
import { storedTheme, workspaceFonts } from "./workspace-fonts";
import type { ThemeFont } from "./workspace-theme";
import type { Identity } from "./types";

type Row = { id: string; scope: Exclude<ThemeScope, "builtin">; workspace_id: string | null; user_id: string | null; data: string; updated_at: number };

// A stored theme that no longer passes (a newer check, a hand-edited
// database) is left out, never shown half.
function entryOf(row: Row): ThemeEntry | null {
  try {
    return { id: row.id, scope: row.scope, theme: validateTheme(row.data, { customFonts: row.scope === "workspace" }), ownerId: row.workspace_id ?? row.user_id, updatedAt: Number(row.updated_at) };
  } catch {
    return null;
  }
}

// Every theme this person may use in this workspace.
export async function availableThemes(userId: string, workspaceId: string | null): Promise<ThemeEntry[]> {
  const rows = await all<Row>(
    "SELECT id,scope,workspace_id,user_id,data,updated_at FROM ui_themes WHERE scope='instance' OR (scope='workspace' AND workspace_id=?) OR (scope='user' AND user_id=?) ORDER BY created_at",
    workspaceId ?? "",
    userId,
  );
  return [...BUILTIN_THEMES, ...rows.map(entryOf).filter((e): e is ThemeEntry => !!e)];
}

// Only the themes the choices name, for the bootstrap: it must not read and
// check up to 150 themes on every load. The same conditions as above.
async function chosenThemes(userId: string, workspaceId: string, ids: (string | null)[]): Promise<ThemeEntry[]> {
  const stored = [...new Set(ids)].filter((x): x is string => !!x && !BUILTIN_THEME_IDS.includes(x));
  if (!stored.length) return BUILTIN_THEMES;
  const rows = await all<Row>(
    `SELECT id,scope,workspace_id,user_id,data,updated_at FROM ui_themes WHERE id IN (${stored.map(() => "?").join(",")}) AND (scope='instance' OR (scope='workspace' AND workspace_id=?) OR (scope='user' AND user_id=?))`,
    ...stored,
    workspaceId,
    userId,
  );
  return [...BUILTIN_THEMES, ...rows.map(entryOf).filter((e): e is ThemeEntry => !!e)];
}

export async function themeChoices(userId: string, workspaceId: string | null) {
  const [user, ws] = await Promise.all([
    one<{ ui_theme: string | null }>("SELECT ui_theme FROM users WHERE id=?", userId),
    workspaceId ? one<{ ui_theme: string | null }>("SELECT ui_theme FROM workspaces WHERE id=?", workspaceId) : Promise.resolve(undefined),
  ]);
  return { choice: user?.ui_theme ?? null, workspaceDefault: ws?.ui_theme ?? null };
}

// What the bootstrap carries: the theme that applies here, where it comes
// from, both choices, the page background in both modes (for the desktop
// and mobile apps' start screen) and the uploaded faces it uses. "Wie der
// Arbeitsbereich" (#1882) is already this workspace's face here, so the
// page, the capture screen and the offline copy need nothing else.
export type BootTheme = {
  id: string;
  source: "person" | "workspace" | "default";
  theme: ThemeFile | null;
  choice: string | null;
  workspaceDefault: string | null;
  background: { light: string; dark: string } | null;
  fonts: ThemeFont[];
};
export async function bootTheme(userId: string, workspaceId: string): Promise<BootTheme> {
  const choices = await themeChoices(userId, workspaceId);
  const available = await chosenThemes(userId, workspaceId, [choices.choice, choices.workspaceDefault]);
  const { entry, source } = resolveTheme(choices.choice, choices.workspaceDefault, available);
  const theme = entry.theme && usesWorkspaceFonts(entry.theme) ? withWorkspaceFonts(entry.theme, await storedTheme(workspaceId)) : entry.theme;
  const custom = new Set(FONT_SLOTS.map((s) => customFontId(theme?.tokens.fonts?.[s])).filter((x): x is string => !!x));
  const fonts = custom.size ? (await workspaceFonts(workspaceId)).filter((f) => custom.has(f.id)) : [];
  return { id: entry.id, source, theme, ...choices, background: themeBackground(theme), fonts };
}
// The theme's default for the formatting toolbar (lib/user-formatting-toolbar.ts),
// undefined where the theme leaves it to the account's own default.
export const themeToolbarDefault = (boot: Pick<BootTheme, "theme">) => boot.theme?.switches?.formattingToolbar;

// The settings' list: every theme with whether this person may change it.
export async function themesView(user: Identity, workspaceId: string) {
  const role = await requireMember(user, workspaceId);
  const owner = role === "owner";
  const available = await availableThemes(user.id, workspaceId);
  const choices = await themeChoices(user.id, workspaceId);
  const resolved = resolveTheme(choices.choice, choices.workspaceDefault, available);
  return {
    themes: available.map((e) => ({ ...e, editable: e.scope === "user" ? e.ownerId === user.id : e.scope === "workspace" ? owner : e.scope === "instance" ? !!user.isAdmin : false })),
    ...choices,
    active: resolved.entry.id,
    source: resolved.source,
    canSetDefault: owner,
    canInstall: !!user.isAdmin,
    fonts: owner ? await workspaceFonts(workspaceId) : [],
  };
}

const scopeSchema = z.enum(["instance", "workspace", "user"]);
const bad = (de: string, en: string, status = 400) => new HttpError(status, ct(de, en));
function themeOrFail(raw: unknown, customFonts: boolean): ThemeFile {
  try {
    return validateTheme(raw, { customFonts });
  } catch (e) {
    if (!(e instanceof ThemeError)) throw e;
    if (e.code === "contrast") throw bad("Der Text wäre nicht gut lesbar (Kontrast unter 4,5 : 1).", "The text would be hard to read (contrast below 4.5:1).");
    if (e.code === "too-large") throw bad("Das Theme ist größer als 16 KB.", "The theme is larger than 16 KB.", 413);
    throw bad("Das Theme ist ungültig.", "The theme is invalid.");
  }
}
async function requireScope(user: Identity, scope: z.infer<typeof scopeSchema>, workspaceId: string) {
  if (scope === "instance") requireAdmin(user);
  else if (scope === "workspace") await requireMember(user, workspaceId, "owner");
  else await requireMember(user, workspaceId);
  if (user.apiScope === "read") throw bad("Dieses API-Token darf nur lesen.", "This API token may only read.", 403);
}
async function requireEditable(user: Identity, themeId: string) {
  const row = await one<Row>("SELECT id,scope,workspace_id,user_id,data,updated_at FROM ui_themes WHERE id=?", themeId);
  if (!row) throw bad("Dieses Theme gibt es nicht.", "This theme does not exist.", 404);
  if (row.scope === "instance") requireAdmin(user);
  else if (row.scope === "workspace") await requireMember(user, row.workspace_id!, "owner");
  else if (row.user_id !== user.id) throw bad("Dieses Theme gibt es nicht.", "This theme does not exist.", 404);
  return row;
}

// Saves a new theme or changes one (`id`). A workspace's theme may use its
// uploaded faces; the instance's and a person's only bundled ones or the
// open workspace's ("workspace").
export async function saveTheme(user: Identity, input: { id?: unknown; scope?: unknown; workspaceId?: unknown; theme: unknown }) {
  const workspaceId = z.uuid().parse(input.workspaceId);
  if (typeof input.id === "string" && input.id) {
    const row = await requireEditable(user, input.id);
    const theme = themeOrFail(input.theme, row.scope === "workspace");
    if (row.scope === "workspace") await requireOwnFonts(theme, row.workspace_id!);
    await run("UPDATE ui_themes SET data=?,updated_at=? WHERE id=?", JSON.stringify(theme), Date.now(), row.id);
    await audit(user.id, "theme.save", row.workspace_id ?? workspaceId, row.id);
    return { id: row.id, scope: row.scope, theme };
  }
  const scope = scopeSchema.parse(input.scope);
  await requireScope(user, scope, workspaceId);
  const theme = themeOrFail(input.theme, scope === "workspace");
  if (scope === "workspace") await requireOwnFonts(theme, workspaceId);
  const count = await one<{ n: number }>(
    scope === "instance" ? "SELECT COUNT(*) n FROM ui_themes WHERE scope='instance'" : scope === "workspace" ? "SELECT COUNT(*) n FROM ui_themes WHERE scope='workspace' AND workspace_id=?" : "SELECT COUNT(*) n FROM ui_themes WHERE scope='user' AND user_id=?",
    ...(scope === "instance" ? [] : [scope === "workspace" ? workspaceId : user.id]),
  );
  if (Number(count?.n ?? 0) >= THEME_LIMITS.perOwner) throw bad("Höchstens 50 Themes.", "At most 50 themes.");
  const themeId = id();
  const now = Date.now();
  await run(
    "INSERT INTO ui_themes(id,scope,workspace_id,user_id,data,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
    themeId,
    scope,
    scope === "workspace" ? workspaceId : null,
    scope === "user" ? user.id : null,
    JSON.stringify(theme),
    user.id,
    now,
    now,
  );
  await audit(user.id, "theme.save", workspaceId, themeId);
  return { id: themeId, scope, theme };
}
async function requireOwnFonts(theme: ThemeFile, workspaceId: string) {
  const custom = FONT_SLOTS.map((s) => customFontId(theme.tokens.fonts?.[s])).filter((x): x is string => !!x);
  if (!custom.length) return;
  const own = new Set((await workspaceFonts(workspaceId)).map((f) => f.id.toLowerCase()));
  if (custom.some((f) => !own.has(f.toLowerCase()))) throw bad("Unbekannte Schrift.", "Unknown typeface.");
}

export async function deleteTheme(user: Identity, themeId: unknown) {
  const row = await requireEditable(user, z.string().max(64).parse(themeId));
  await run("DELETE FROM ui_themes WHERE id=?", row.id);
  // Choices of it fall through to the next one (resolveTheme); the
  // workspace's default goes back to Flowplan's explicitly.
  await run("UPDATE workspaces SET ui_theme=NULL WHERE ui_theme=?", row.id);
  await run("UPDATE users SET ui_theme=NULL WHERE ui_theme=?", row.id);
  await audit(user.id, "theme.delete", row.workspace_id ?? "", row.id);
  return { deleted: row.id };
}

// One theme as stored (the marketplace's package, lib/marketplace-package.ts).
export async function readTheme(user: Identity, themeId: string, workspaceId: string): Promise<ThemeEntry> {
  const entry = (await availableThemes(user.id, workspaceId)).find((e) => e.id === themeId);
  if (!entry || !entry.theme) throw bad("Dieses Theme gibt es nicht.", "This theme does not exist.", 404);
  return entry;
}

const choiceSchema = z.string().max(64).nullable();
// A person's own choice (null: the workspace's), in every workspace.
export async function chooseTheme(user: Identity, input: unknown, workspaceId: string) {
  // The answer carries this workspace's theme and typefaces.
  await requireMember(user, workspaceId);
  const choice = choiceSchema.parse(input ?? null);
  if (choice && !BUILTIN_THEME_IDS.includes(choice) && !(await availableThemes(user.id, workspaceId)).some((e) => e.id === choice))
    throw bad("Dieses Theme gibt es nicht.", "This theme does not exist.", 404);
  await run("UPDATE users SET ui_theme=? WHERE id=?", choice, user.id);
  return await bootTheme(user.id, workspaceId);
}
// The workspace's default (owners): a built-in, the instance's or its own.
export async function setWorkspaceTheme(user: Identity, workspaceId: string, input: unknown) {
  await requireMember(user, workspaceId, "owner");
  const choice = choiceSchema.parse(input ?? null);
  if (choice && choice !== DEFAULT_THEME_ID) {
    const entry = (await availableThemes(user.id, workspaceId)).find((e) => e.id === choice);
    if (!entry || entry.scope === "user") throw bad("Nur eingebaute, installierte oder Themes des Arbeitsbereichs.", "Only built-in, installed or the workspace's themes.");
  }
  await run("UPDATE workspaces SET ui_theme=? WHERE id=?", choice === DEFAULT_THEME_ID ? null : choice, workspaceId);
  await audit(user.id, "workspace.uiTheme", workspaceId, choice ?? DEFAULT_THEME_ID);
  return await bootTheme(user.id, workspaceId);
}
