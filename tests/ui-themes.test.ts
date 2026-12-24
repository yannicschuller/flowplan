// Themes (docs/specs/themes.md, lib/ui-theme.ts, lib/ui-themes-server.ts):
// the strict file format and its contrast check, the CSS a theme becomes,
// the layout switches as data attributes and in the components, who sees
// which theme (a person's choice over the workspace's default over
// Flowplan's), permissions of the instance's, a workspace's and one's own
// themes, and the export/import round trip.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-ui-themes-"));
const win = new Window({ url: "https://flowplan.test/" });
const g = globalThis as Record<string, unknown>;
for (const key of ["window", "document", "navigator", "HTMLElement", "Element"]) {
  if (!(key in g)) g[key] = key === "window" ? win : (win as unknown as Record<string, unknown>)[key];
}
after(async () => {
  await win.happyDOM.close();
});
const { run, id, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const T = await import("../lib/ui-theme");
const client = await import("../lib/ui-theme-client");
const { contrast } = await import("../lib/workspace-theme");

async function account(name: string, isAdmin = false) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin, disabled: 0, created_at: "" } as Identity;
}
const status = async (fn: () => Promise<unknown>, code: number) => await assert.rejects(fn, (e: unknown) => (e as { status?: number }).status === code);
const clone = <V>(v: V): V => JSON.parse(JSON.stringify(v));

test("the built-in themes are valid and readable; Flowplan has no tokens", () => {
  assert.deepEqual(T.BUILTIN_THEME_IDS, ["flowplan", "clear", "lagoon", "atelier"]);
  assert.equal(T.BUILTIN_THEMES[0].theme, null);
  for (const e of T.BUILTIN_THEMES.filter((x) => x.theme)) {
    assert.doesNotThrow(() => T.validateTheme(clone(e.theme)), e.id);
    assert.deepEqual(T.contrastProblems(e.theme!.tokens), [], e.id);
    for (const mode of ["light", "dark"] as const) {
      const v = T.colorVariables(e.theme!.tokens.colors[mode], mode);
      assert.ok(contrast(v.vars["--blue"], v.vars["--on-accent"]) >= 4.5, `${e.id} ${mode}: text on the accent`);
      for (const on of ["--bg", "--surface", "--sidebar", "--hover"]) assert.ok(contrast(v.vars["--blue"], v.vars[on]) >= 4.5, `${e.id} ${mode}: accent on ${on}`);
    }
  }
  assert.doesNotThrow(() => T.validateTheme(clone(T.FLOWPLAN_THEME)));
  assert.equal(T.uiThemeCss(null), "");
  // The Notion-style theme as briefed.
  const clear = T.CLEAR_THEME.tokens;
  assert.deepEqual(clear.colors.light.bg, "#ffffff");
  assert.equal(clear.colors.light.accent, "#0069c4");
  assert.equal(clear.colors.dark.accent, "#62aef0");
  assert.deepEqual(clear.type, { base: 16, sidebar: 14, section: 18, doc: 16, docLeading: 1.5, title: 40, titleWeight: 700, titleTracking: -0.025 });
  assert.deepEqual(clear.radius, { panel: 10, control: 7 });
  assert.equal(clear.density?.sidebarRow, 30);
});

test("validation is strict: known keys, hex or oklch colours, fonts from the list, ranges, size", () => {
  const base = () => clone(T.CLEAR_THEME) as Record<string, any>;
  const bad = (change: (t: Record<string, any>) => void, code: string) => {
    const t = base();
    change(t);
    assert.throws(() => T.validateTheme(t), (e: unknown) => e instanceof T.ThemeError && e.code === code);
  };
  bad((t) => (t.css = "body{}"), "invalid");
  bad((t) => (t.tokens.colors.light.extra = "#ffffff"), "invalid");
  bad((t) => (t.tokens.colors.light.bg = "red"), "invalid");
  bad((t) => (t.tokens.colors.light.bg = "url(x)"), "invalid");
  bad((t) => (t.tokens.colors.light.bg = "#fff"), "invalid");
  bad((t) => (t.tokens.colors.light.bg = "oklch(2 0.1 20)"), "invalid");
  bad((t) => (t.tokens.fonts = { ui: "Comic Sans" }), "invalid");
  bad((t) => (t.tokens.fonts = { ui: `custom:${"a".repeat(8)}-aaaa-aaaa-aaaa-${"a".repeat(12)}` }), "invalid");
  bad((t) => (t.tokens.type.base = 30), "invalid");
  bad((t) => (t.tokens.type.titleWeight = 675), "invalid");
  bad((t) => (t.switches.sidebarLayout = "floating"), "invalid");
  bad((t) => (t.switches.custom = true), "invalid");
  bad((t) => (t.format = "flowplan.workspace-look"), "format");
  bad((t) => (t.version = 2), "invalid");
  bad((t) => (t.name = { de: "Ohne Englisch" }), "invalid");
  bad((t) => (t.description = { en: "x".repeat(20_000) }), "too-large");
  assert.throws(() => T.validateTheme("{nope"), (e: unknown) => e instanceof T.ThemeError && e.code === "json");
  // oklch is accepted and stored as hex.
  const ok = base();
  ok.tokens.colors.light.border = "oklch(92% 0 0)";
  assert.match(T.validateTheme(ok).tokens.colors.light.border, /^#[0-9a-f]{6}$/);
  assert.equal(T.parseColor("oklch(0.5 0.1 120deg)")?.length, 7);
  assert.equal(T.parseColor("#ABCDEF"), "#abcdef");
  // A workspace's own theme may name its uploaded faces.
  const custom = base();
  custom.tokens.fonts = { ui: "custom:0f0e0d0c-0b0a-4908-8706-050403020100" };
  assert.doesNotThrow(() => T.validateTheme(custom, { customFonts: true }));
  assert.equal(T.portableTheme(T.validateTheme(custom, { customFonts: true })).tokens.fonts, undefined, "uploaded faces stay in the workspace");
});

test("unreadable text is refused in either mode; the accent is fitted instead", () => {
  const t = clone(T.CLEAR_THEME);
  t.tokens.colors.dark.muted = "#3a3a3a";
  assert.throws(
    () => T.validateTheme(t),
    (e: unknown) => e instanceof T.ThemeError && e.code === "contrast" && e.problems.some((p) => p.mode === "dark" && p.role === "muted"),
  );
  // The hover colour of a row must not swallow its text.
  const hover = clone(T.CLEAR_THEME);
  hover.tokens.colors.light.hover = "#252522";
  assert.ok(T.contrastProblems(hover.tokens).some((p) => p.mode === "light" && p.role === "text" && p.on === "hover"));
  assert.throws(() => T.validateTheme(hover), (e: unknown) => e instanceof T.ThemeError && e.code === "contrast");
  // Light and dark swapped: every pair has its contrast, but what a theme
  // does not set (warnings, tags, native fields) would be unreadable.
  const swapped = clone(T.CLEAR_THEME);
  swapped.tokens.colors = { light: swapped.tokens.colors.dark, dark: swapped.tokens.colors.light };
  assert.ok(T.contrastProblems(swapped.tokens).every((p) => p.reversed) && T.contrastProblems(swapped.tokens).length > 0);
  assert.throws(() => T.validateTheme(swapped), (e: unknown) => e instanceof T.ThemeError && e.code === "contrast");
  const pale = clone(T.CLEAR_THEME);
  pale.tokens.colors.light.accent = "#9fe8ff";
  const v = T.colorVariables(T.validateTheme(pale).tokens.colors.light, "light");
  assert.equal(v.adjusted, true);
  assert.ok(contrast(v.vars["--blue"], "#ffffff") >= 4.5);
});

test("a theme becomes variables on the root, corners only without the person's own", () => {
  const css = T.uiThemeCss(T.CLEAR_THEME);
  assert.match(css, /^@media screen\{html:root\{--bg:#ffffff;/);
  // The colours are the screen's: print keeps the print palette of
  // app/globals.css (dark text on white, also from the dark theme).
  assert.doesNotMatch(css.slice(css.indexOf("\n")), /--(bg|text|surface|muted|blue):/);
  assert.match(css, /html:root\[data-theme="dark"\]\{--bg:#202020;/);
  assert.match(css, /--text-base:16px/);
  assert.match(css, /--sidebar-text-size:14px/);
  assert.match(css, /--page-title-base:40px/);
  assert.match(css, /--page-title-weight:700/);
  assert.match(css, /--page-title-tracking:-0.025em/);
  assert.match(css, /--sidebar-row:30px/);
  assert.match(css, /html:root:not\(\[data-corners\]\)\{--radius-xs:5px;--radius-sm:7px;--radius-lg:10px;--radius-md:9px\}/);
  assert.match(css, /@media \(pointer: coarse\) and \(max-width: 767.98px\)\{html:root\{--text-xs:14px;--text-sm:14px;--text-md:15px;--text-base:16px\}\}/, "phones keep their minimum sizes");
  assert.doesNotMatch(css, /[<>{}]\s*script/i);
  // Only the bundled faces' files, nothing from elsewhere.
  assert.deepEqual([...css.matchAll(/url\(([^)]*)\)/g)].map((m) => m[1]).filter((u) => !u.startsWith('"/fonts/theme/')), []);
  // Clear's greeting and entrances in its sans display face, set bold; the
  // Flowplan look keeps its serif at the regular weight (app/globals.css).
  assert.match(css, /--font-display:system-ui, -apple-system/);
  assert.match(css, /--font-display-weight:700/);
  assert.doesNotMatch(T.uiThemeCss(T.LAGOON_THEME), /--font-display/);
  assert.match(readFileSync("app/globals.css", "utf8"), /\n  --font-display-weight: 400;/);
  // Flowplan's own look keeps its sizes to the pixel: text the body hands
  // down is 14 px on phones too, the title 31 px in narrower windows; its
  // copy in the editor starts with the same values.
  const root = readFileSync("app/globals.css", "utf8");
  for (const own of ["--body-text-size: 14px;", "--page-title-narrow: 31px;", `--section-title-size: ${T.FLOWPLAN_THEME.tokens.type!.section}px;`, `--doc-text-size: ${T.FLOWPLAN_THEME.tokens.type!.doc}px;`, `--page-title-base: ${T.FLOWPLAN_THEME.tokens.type!.title}px;`]) assert.ok(root.includes(own), own);
  // The bundled faces a theme uses come along.
  assert.match(T.uiThemeCss(T.ATELIER_THEME), /@font-face\{font-family:"Inter"/);
  // Every variable a theme writes is a token of app/globals.css.
  const globals = readFileSync("app/globals.css", "utf8");
  for (const name of new Set([...css.matchAll(/(--[\w-]+):/g)].map((m) => m[1])))
    if (!["--accent", "--accent-soft", "--accent-ink", "--accent-hover", "--avatar-bg", "--avatar-ink", "--logo-from", "--logo-to", "--logo-ink", "--logo-glow"].includes(name))
      assert.ok(globals.includes(`${name}:`), `${name} is defined in app/globals.css`);
});

test("switches: data attributes only off Flowplan's layout, mirrored on <html>", () => {
  assert.deepEqual(T.switchAttributes({}), {});
  assert.deepEqual(T.switchAttributes(T.FLOWPLAN_THEME.switches), {});
  assert.deepEqual(T.switchAttributes(T.CLEAR_THEME.switches), {
    "data-ui-sidebar": "plain",
    "data-ui-sidebar-footer": "",
    "data-ui-active-row": "quiet",
    "data-ui-property-row": "hover",
    "data-ui-view-tools": "icons",
    "data-ui-topbar": "quiet",
    "data-ui-starters": "bottom",
    "data-ui-default-icon": "hidden",
    "data-ui-tree": "quiet",
  });
  const root = document.documentElement;
  client.setUiSwitchesLocal(T.CLEAR_THEME.switches, T.themeBackground(T.CLEAR_THEME));
  assert.equal(root.getAttribute("data-ui-sidebar"), "plain");
  assert.equal(root.dataset.themeBgLight, "#ffffff");
  assert.equal(root.dataset.themeBgDark, "#202020");
  assert.equal(client.uiSwitches().formattingToolbar, "on-demand");
  client.setUiSwitchesLocal(null, null);
  for (const name of T.SWITCH_ATTRIBUTES) assert.equal(root.hasAttribute(name), false, name);
  assert.equal(root.dataset.themeBgLight, undefined);
});

test("every switch is a real option of the components and the style sheet", () => {
  const app = readFileSync("components/workspace-app.tsx", "utf8");
  const view = readFileSync("components/database-view.tsx", "utf8");
  const css = readFileSync("app/ui-theme.css", "utf8");
  // sidebarLayout "plain": the head row with inbox and new page, the tabs, no brand, no button.
  assert.match(app, /plainNav && \(\s*<span className="sidebar-top-tools">/);
  assert.match(app, /\{!plainNav && \(\s*<a\s+href="#home"\s+className="brand"/);
  assert.match(app, /newPageHere && !plainNav && \(\s*<Button/);
  assert.match(app, /<div className="main-nav-tabs"/);
  assert.match(css, /\[data-ui-sidebar="plain"\] \.sidebar-top \{/);
  // sidebarFooter: the workspace menu moves, nothing is lost.
  assert.match(app, /\{!\(ui\.sidebarFooter && !touchPhone\) && workspaceMenu\}/);
  assert.match(app, /<div className="sidebar-footer-row">\s*\{workspaceMenu\}/);
  // quietActiveRow, propertyRow, viewTools, topbar, emptyPageStarters.
  assert.match(css, /\[data-ui-active-row="quiet"\] \.sidebar/);
  assert.match(css, /\[data-ui-property-row="hover"\] \.page-properties\.empty \{\s*opacity: 0;/);
  assert.match(view, /const iconTools = useUiSwitches\(\)\.viewTools === "icons" && !quiet;/);
  assert.match(view, /\{!quiet && \(!iconTools \|\| toolsOpen \|\| viewShaped\) && \(/);
  assert.match(app, /quietTopbar && !recordFull && <TopbarEdited/);
  assert.match(css, /\[data-ui-topbar="quiet"\] \.breadcrumb-workspace/);
  assert.match(app, /ui\.emptyPageStarters && data\.page\.kind === "document"/);
  assert.match(css, /article:has\(\.document-editor \.is-editor-empty\) \.page-starters/);
  // pageStartersPlace, documentListButton, defaultPageIcon, subpageButton (#1699):
  // an open list keeps its button, a page without an icon offers one.
  assert.match(css, /\[data-ui-starters="bottom"\] article/);
  assert.match(app, /\(ui\.documentListButton \|\| docList\) && <button/);
  assert.match(app, /editable && ui\.subpageButton \?/);
  assert.equal(app.split("hideDefaultIcon={!ui.defaultPageIcon}").length - 1, 2);
  assert.match(readFileSync("components/page-chrome.tsx", "utf8"), /noIcon && onIcon && \(/);
  // quietTree (#1704): no folder at a space, the arrow over the icon with a mouse only.
  assert.match(app, /\(!ui\.quietTree \|\| hasOwnSpaceIcon\(space\)\) && <SpaceIcon/);
  assert.match(css, /not \(any-pointer: coarse\)\) \{\s*\[data-ui-tree="quiet"\]/);
  // Each switch id is documented.
  const spec = readFileSync("docs/specs/themes.md", "utf8");
  for (const s of T.SWITCH_IDS) assert.ok(spec.includes(`\`${s}\``), `${s} in docs/specs/themes.md`);
});

test("a person's choice over the workspace's default over Flowplan's; owners, admins and permissions", async () => {
  const owner = await account("theme-owner"),
    editor = await account("theme-editor"),
    admin = await account("theme-admin", true);
  const wid = await createWorkspace(owner.id, "Themes");
  const other = await createWorkspace(editor.id, "Other");
  await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
  await run("INSERT INTO members VALUES(?,?,?)", wid, admin.id, "editor");
  let boot = await bootstrap(editor, wid);
  assert.equal(boot.uiTheme?.id, "flowplan");
  assert.equal(boot.uiTheme?.source, "default");
  assert.equal(boot.formattingToolbar, "hide", "a new account's default");

  // The workspace's default (owners only).
  await status(() => command(editor, { action: "workspace.uiTheme", workspaceId: wid, themeId: "clear" }), 403);
  await command(owner, { action: "workspace.uiTheme", workspaceId: wid, themeId: "clear" });
  boot = await bootstrap(editor, wid);
  assert.equal(boot.uiTheme?.id, "clear");
  assert.equal(boot.uiTheme?.source, "workspace");
  assert.deepEqual(boot.uiTheme?.background, { light: "#ffffff", dark: "#202020" });
  assert.equal(boot.formattingToolbar, "hide", "the theme's default for someone who never chose");
  await command(editor, { action: "profile.formattingToolbar", formattingToolbar: "show" });
  assert.equal((await bootstrap(editor, wid)).formattingToolbar, "show", "the person's own choice stays");

  // A person's own choice wins, in every workspace.
  await command(editor, { action: "theme.choose", workspaceId: wid, themeId: "atelier" });
  assert.equal((await bootstrap(editor, wid)).uiTheme?.id, "atelier");
  assert.equal((await bootstrap(editor, other)).uiTheme?.id, "atelier");
  assert.equal((await bootstrap(owner, wid)).uiTheme?.id, "clear", "only for that person");
  await command(editor, { action: "theme.choose", workspaceId: wid, themeId: null });
  assert.equal((await bootstrap(editor, wid)).uiTheme?.id, "clear");
  await status(() => command(editor, { action: "theme.choose", workspaceId: wid, themeId: "nope" }), 404);
  // Only in a workspace one belongs to: the answer carries its theme.
  await assert.rejects(() => command(owner, { action: "theme.choose", workspaceId: other, themeId: "clear" }), (e: unknown) => [403, 404].includes((e as { status?: number }).status ?? 0));

  // Own themes: anyone; a workspace's: owners; the instance's: administrators.
  const mine = await command(editor, { action: "theme.save", workspaceId: wid, scope: "user", theme: clone(T.LAGOON_THEME) }) as { id: string };
  await command(editor, { action: "theme.choose", workspaceId: wid, themeId: mine.id });
  assert.equal((await bootstrap(editor, wid)).uiTheme?.id, mine.id);
  await status(() => command(editor, { action: "theme.save", workspaceId: wid, scope: "workspace", theme: clone(T.LAGOON_THEME) }), 403);
  await status(() => command(owner, { action: "theme.save", workspaceId: wid, scope: "instance", theme: clone(T.LAGOON_THEME) }), 403);
  const team = await command(owner, { action: "theme.save", workspaceId: wid, scope: "workspace", theme: clone(T.ATELIER_THEME) }) as { id: string };
  const inst = await command(admin, { action: "theme.save", workspaceId: wid, scope: "instance", theme: clone(T.CLEAR_THEME) }) as { id: string };
  const list = await command(editor, { action: "theme.list", workspaceId: wid }) as { themes: { id: string; scope: string; editable: boolean }[] };
  const byId = new Map(list.themes.map((e) => [e.id, e]));
  assert.equal(byId.get(mine.id)?.editable, true);
  assert.equal(byId.get(team.id)?.editable, false);
  assert.equal(byId.get(inst.id)?.editable, false);
  assert.equal(byId.get("clear")?.editable, false);
  // Others don't see someone's own theme; a workspace's theme stays in it.
  const ownerList = await command(owner, { action: "theme.list", workspaceId: wid }) as { themes: { id: string }[] };
  assert.ok(!ownerList.themes.some((e) => e.id === mine.id));
  const otherList = await command(editor, { action: "theme.list", workspaceId: other }) as { themes: { id: string }[] };
  assert.ok(!otherList.themes.some((e) => e.id === team.id));
  assert.ok(otherList.themes.some((e) => e.id === inst.id), "the instance's themes are everywhere");
  // A workspace's default may not be someone's own theme.
  await status(() => command(owner, { action: "workspace.uiTheme", workspaceId: wid, themeId: mine.id }), 400);
  await command(owner, { action: "workspace.uiTheme", workspaceId: wid, themeId: team.id });
  // Unreadable or invalid themes are refused; nothing changes.
  const unreadable = clone(T.CLEAR_THEME);
  unreadable.tokens.colors.light.text = "#eeeeee";
  await status(() => command(editor, { action: "theme.save", workspaceId: wid, id: mine.id, theme: unreadable }), 400);
  await status(() => command(editor, { action: "theme.save", workspaceId: wid, scope: "user", theme: { ...clone(T.CLEAR_THEME), css: "x" } }), 400);
  // Changing and deleting: only who may.
  await status(() => command(owner, { action: "theme.delete", id: mine.id }), 404);
  await status(() => command(editor, { action: "theme.delete", id: team.id }), 403);
  await command(owner, { action: "theme.delete", id: team.id });
  assert.equal((await one<{ ui_theme: string | null }>("SELECT ui_theme FROM workspaces WHERE id=?", wid))?.ui_theme, null, "the default goes back to Flowplan's");
  // A stored theme that no longer passes is left out, never shown half.
  await run("UPDATE ui_themes SET data=? WHERE id=?", JSON.stringify({ format: "flowplan.theme" }), mine.id);
  assert.equal((await bootstrap(editor, wid)).uiTheme?.id, "flowplan");
});

test("export and import: the file round-trips, without uploaded faces", () => {
  for (const e of T.BUILTIN_THEMES.filter((x) => x.theme)) {
    const text = T.serializeTheme(e.theme!);
    assert.ok(text.length < T.THEME_LIMITS.bytes);
    assert.deepEqual(T.readThemeFile(text), T.validateTheme(clone(e.theme)));
  }
  assert.match(T.themeFileName(T.CLEAR_THEME), /^Clear\.flowplan-theme\.json$/);
  const copy = T.editableCopy(T.BUILTIN_THEMES[0]);
  assert.equal(copy.name.en, "Flowplan (copy)");
  assert.equal(copy.name.de, "Flowplan (Kopie)");
  assert.doesNotThrow(() => T.validateTheme(copy));
});

test("resolveTheme falls through what is not available", () => {
  const all = T.BUILTIN_THEMES;
  assert.equal(T.resolveTheme("lagoon", "clear", all).entry.id, "lagoon");
  assert.equal(T.resolveTheme("gone", "clear", all).entry.id, "clear");
  assert.equal(T.resolveTheme("gone", "gone", all).source, "default");
  assert.equal(T.resolveTheme(null, null, []).entry.id, "flowplan");
});
