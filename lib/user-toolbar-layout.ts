// The person's "Formatierungsleiste anpassen" (#292, lib/toolbar-layout.ts),
// kept in users.toolbar_layout as JSON (NULL: never chosen or reset, the
// instance's default applies – toolbarLayoutDefault in
// lib/instance-settings.ts, else the built-in one).
import { HttpError } from "./auth";
import { ct } from "./content-locale";
import { one, run, sql } from "./db";
import { instanceSettings } from "./instance-settings";
import { defaultToolbarLayout, parsedToolbarLayout, sameToolbarLayout, toolbarLayoutOf, toolbarLayoutSchema, type ToolbarLayout } from "./toolbar-layout";
import type { Identity } from "./types";

// The instance's default: what applies to everyone without a layout of
// their own.
export async function instanceToolbarLayout(): Promise<ToolbarLayout> {
  return (await instanceSettings()).toolbarLayoutDefault ?? defaultToolbarLayout();
}
// What applies to the person, the default it would be without their own
// layout, and whether they have one (the settings say "Angepasst").
export async function userToolbarLayoutState(userId: string): Promise<{ layout: ToolbarLayout; standard: ToolbarLayout; custom: boolean }> {
  const standard = await instanceToolbarLayout();
  const stored = (await one<{ toolbar_layout: string | null }>("SELECT toolbar_layout FROM users WHERE id=?", userId))?.toolbar_layout;
  // A broken value reads as none.
  const own = stored ? parsedToolbarLayout(stored) : null;
  return own ? { layout: own, standard, custom: true } : { layout: standard, standard, custom: false };
}
// Validated strictly (only known buttons, each once, bounded); a layout
// that is the instance's default is stored as NULL, so later changes of
// that default reach it.
// `base` (#945): the layout the change was made on, as the client showed
// it. The layout is ordered and grouped – no list of single changes to
// merge – so a write made on an older layout than the stored one is
// refused (409, like views and spaces): the client loads the layout again
// and makes its change on that. Without `base` (older clients) the layout
// is written as before.
export const toolbarLayoutStale = () =>
  ct(
    "Die Formatierungsleiste wurde inzwischen auf einem anderen Gerät oder in einem anderen Tab geändert. Lade sie neu und ändere sie noch einmal.",
    "The formatting toolbar was changed meanwhile on another device or in another tab. Load it again and make your change once more.",
  );
export async function setUserToolbarLayout(user: Identity, input: unknown, base?: unknown) {
  const parsed = toolbarLayoutSchema.parse(input);
  if (base !== undefined) {
    const expected = toolbarLayoutSchema.parse(base);
    await one(`SELECT id FROM users WHERE id=?${sql.forUpdate()}`, user.id);
    const now = await userToolbarLayoutState(user.id);
    if (!sameToolbarLayout(toolbarLayoutOf(expected, now.standard), now.layout)) throw new HttpError(409, toolbarLayoutStale());
  }
  const standard = await instanceToolbarLayout();
  const layout = toolbarLayoutOf(parsed, standard);
  const custom = !!parsed && !sameToolbarLayout(layout, standard);
  await run("UPDATE users SET toolbar_layout=? WHERE id=?", custom ? JSON.stringify(layout) : null, user.id);
  return { toolbarLayout: layout, custom };
}
