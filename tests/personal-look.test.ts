// A person's own look (#796, lib/workspace-theme.ts shownLook,
// lib/workspace-fonts.ts): their own accent colour and background tint
// instead of the workspace's look, in every workspace – saved on the server,
// validated, delivered with the bootstrap, derived like a workspace's look
// (WCAG AA in light and dark) and only for that person. Precedence: own look
// (if chosen) > the workspace's > Flowplan's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-personal-look-"));
const { run, id, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const look = await import("../lib/workspace-theme");
const { widgetThemes, FLOWPLAN_THEME } = await import("../lib/mobile-widget-theme");
const { commandActions } = await import("../lib/openapi");
const { SETTINGS_SECTIONS } = await import("../lib/settings-sections");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const rejects = async (fn: () => Promise<unknown>) =>
  await assert.rejects(fn, (e: unknown) => (e as { status?: number }).status === 400 || (e as Error).name === "ZodError");

const workspaceLook = { theme: { accent: "#be123c", background: "sepia" as const, logoColor: "#15803d", fonts: { ui: "lora" } }, fonts: [] };

test("precedence: the own look (if chosen) over the workspace's over Flowplan's", () => {
  const own = { accent: "#0e7490", background: "cool" as const };
  assert.equal(look.shownLook({ look: workspaceLook }), workspaceLook, "nothing chosen: the workspace's");
  assert.equal(look.shownLook({ look: workspaceLook, plainLook: true }), null, "an older bootstrap: plainLook alone");
  assert.equal(look.shownLook({ look: workspaceLook, lookChoice: "workspace", personalLook: own }), workspaceLook, "kept colours do not apply");
  assert.equal(look.shownLook({ look: workspaceLook, lookChoice: "flowplan", plainLook: true, personalLook: own }), null);
  // The own look: accent and tint only – the workspace's typefaces and logo
  // colour do not come along; the mark follows the own accent.
  assert.deepEqual(look.shownLook({ look: workspaceLook, lookChoice: "own", personalLook: own }), { theme: { accent: "#0e7490", background: "cool" }, fonts: [] });
  assert.deepEqual(look.shownLook({ look: null, lookChoice: "own", personalLook: { accent: "#0E7490" } }), { theme: { accent: "#0e7490" }, fonts: [] }, "also where the workspace has none");
  assert.equal(look.logoColorOf(look.shownLook({ look: workspaceLook, lookChoice: "own", personalLook: own })?.theme), "#0e7490");
  assert.equal(look.shownLook({ look: workspaceLook, lookChoice: "own", personalLook: null }), null, "no colours: Flowplan's");

  assert.deepEqual(look.LOOK_CHOICES.map(look.lookChoiceValue), [0, 1, 2]);
  assert.deepEqual([0, 1, 2, null, "2", 7].map(look.lookChoiceOf), ["workspace", "flowplan", "own", "workspace", "own", "flowplan"]);
});

test("the own colours are derived like a workspace's: AA contrast in light and dark on every tint", () => {
  for (const accent of ["#ffeb3b", "#0e7490", "#111111", "#7c3aed", "#f0f0f0"])
    for (const background of look.BACKGROUND_IDS) {
      const css = look.themeCss(look.shownLook({ lookChoice: "own", personalLook: { accent, background } }), (x) => x);
      for (const mode of ["light", "dark"] as const) {
        const p = look.derivePalette(accent, mode, background);
        const s = look.backgroundPreset(background)[mode];
        for (const bg of [s.bg, s.surface, s.sidebar, p.blueLight]) assert.ok(look.contrast(p.blue, bg) >= look.MIN_CONTRAST, `${accent} ${background} ${mode} on ${bg}`);
        assert.ok(look.contrast(p.blue, p.onAccent) >= look.MIN_CONTRAST, `${accent} ${background} ${mode} text on the accent`);
        assert.ok(css.includes(`--blue:${p.blue}`), `${accent} ${background} ${mode} in the style sheet`);
      }
      assert.match(css, /--logo-from:#[0-9a-f]{6}/, "the mark follows the accent");
      assert.doesNotMatch(css, /--font-/, "no typefaces of its own");
    }
  for (const raw of [null, "", "{", "[]", JSON.stringify({ accent: "red" }), JSON.stringify({ accent: "#123456", background: "pink" }), JSON.stringify({ accent: "#123456", css: "x" })])
    assert.equal(look.parsePersonalLook(raw), null, String(raw));
  assert.deepEqual(look.parsePersonalLook(JSON.stringify({ accent: "#ABCDEF", background: "standard" })), { accent: "#abcdef" });
});

test("each person saves their own look; it is validated, delivered with the bootstrap and only theirs", async () => {
  const anna = await account("look-anna"),
    ben = await account("look-ben");
  const wid = await createWorkspace(anna.id, "Eigene Farben");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  await command(anna, { action: "workspace.theme", workspaceId: wid, theme: workspaceLook.theme });
  let boot = await bootstrap(ben, wid);
  assert.equal(boot.lookChoice, "workspace", "never chosen: the workspace's look");
  assert.equal(boot.personalLook, null);

  for (const bad of [{ accent: "red" }, { accent: "#12345" }, { accent: "#123456", background: "pink" }, { accent: "#123456", fonts: { ui: "lora" } }, { background: "cool" }, "#123456", 1, undefined])
    await rejects(() => command(ben, { action: "profile.personalLook", look: bad }));
  assert.equal((await bootstrap(ben, wid)).lookChoice, "workspace", "a rejected value changes nothing");

  assert.deepEqual(await command(ben, { action: "profile.personalLook", look: { accent: "#0E7490", background: "cool" } }), {
    lookChoice: "own",
    plainLook: false,
    personalLook: { accent: "#0e7490", background: "cool" },
  });
  boot = await bootstrap(ben, wid);
  assert.equal(boot.lookChoice, "own");
  assert.equal(boot.plainLook, false);
  assert.deepEqual(boot.personalLook, { accent: "#0e7490", background: "cool" });
  assert.deepEqual(boot.look?.theme, { ...workspaceLook.theme }, "the workspace's look is unchanged (its editor needs it)");
  assert.equal(look.shownLook(boot)?.theme?.accent, "#0e7490");
  // Anna (and everyone else) still sees the workspace's look.
  const annas = await bootstrap(anna, wid);
  assert.equal(annas.lookChoice, "workspace");
  assert.equal(look.shownLook(annas)?.theme?.accent, "#be123c");
  // In every workspace of Ben's.
  const own = await createWorkspace(ben.id, "Bens");
  assert.equal(look.shownLook(await bootstrap(ben, own))?.theme?.accent, "#0e7490");

  // Flowplan's own look and back to the workspace's keep the colours.
  await command(ben, { action: "profile.plainLook", plain: true });
  boot = await bootstrap(ben, wid);
  assert.deepEqual([boot.lookChoice, boot.plainLook, look.shownLook(boot)], ["flowplan", true, null]);
  assert.deepEqual(boot.personalLook, { accent: "#0e7490", background: "cool" });
  await command(ben, { action: "profile.plainLook", plain: false });
  assert.equal((await bootstrap(ben, wid)).lookChoice, "workspace");
  // A value written outside Flowplan: Flowplan's look rather than the workspace's.
  await run("UPDATE users SET plain_look=2,personal_look=? WHERE id=?", "nonsense", ben.id);
  boot = await bootstrap(ben, wid);
  assert.deepEqual([boot.lookChoice, boot.plainLook, boot.personalLook], ["flowplan", true, null]);
  // null forgets the colours and leaves an own look.
  await command(ben, { action: "profile.personalLook", look: { accent: "#7c3aed" } });
  assert.deepEqual(await command(ben, { action: "profile.personalLook", look: null }), { lookChoice: "workspace", plainLook: false, personalLook: null });
  assert.equal((await one<{ personal_look: string | null }>("SELECT personal_look FROM users WHERE id=?", ben.id))?.personal_look, null);
});

test("widgets of the apps use the own accent", async () => {
  const cara = await account("look-cara");
  const wid = await createWorkspace(cara.id, "Widgets");
  await command(cara, { action: "workspace.theme", workspaceId: wid, theme: { accent: "#be123c" } });
  const accent = async () => (await (await widgetThemes(cara))({})).accent;
  assert.equal(await accent(), look.derivePalette("#be123c", "light").blue);
  await command(cara, { action: "profile.personalLook", look: { accent: "#0e7490", background: "sepia" } });
  assert.equal(await accent(), look.derivePalette("#0e7490", "light", "sepia").blue);
  await command(cara, { action: "profile.plainLook", plain: true });
  assert.equal(await accent(), FLOWPLAN_THEME.accent);
});

test("the command is documented in the API; the setting is found and the app renders the shown look", () => {
  const doc = commandActions.find((a) => a.action === "profile.personalLook");
  assert.ok(doc);
  assert.equal(doc!.input.safeParse({ action: "profile.personalLook", look: { accent: "#0e7490", background: "cool" } }).success, true);
  assert.equal(doc!.input.safeParse({ action: "profile.personalLook", look: null }).success, true);
  assert.equal(doc!.input.safeParse({ action: "profile.personalLook", look: { accent: "teal" } }).success, false);
  const appearance = SETTINGS_SECTIONS.find((s) => s.id === "appearance");
  assert.ok(appearance?.entries?.some((e) => e.anchor === "workspace-look"));
  const app = readFileSync(new URL("../components/workspace-app.tsx", import.meta.url), "utf8");
  // A theme other than Flowplan (docs/specs/themes.md) brings its own colours instead.
  assert.match(app, /<WorkspaceThemeStyle look=\{boot\.uiTheme\?\.theme \? null : shownLook\} \/>/);
  // The tab follows the shown look (or the theme's accent); a workspace's own icon (#1127) goes first.
  assert.match(app, /<WorkspaceFavicon theme=\{boot\.uiTheme\?\.theme \? \{ accent: boot\.uiTheme\.theme\.tokens\.colors\.light\.accent \} : shownLook\?\.theme\} icon=\{boot\.branding\?\.icons\} \/>/);
  assert.match(readFileSync(new URL("../components/start-capture.tsx", import.meta.url), "utf8"), /<WorkspaceThemeStyle look=\{initial\.uiTheme\?\.theme \? null : shownLook\(initial\)\} \/>/);
});

test("why someone does not see the workspace's look, and that “Show it for me” brings it back (#1905)", async () => {
  const dora = await account("look-dora");
  const wid = await createWorkspace(dora.id, "Teal");
  await command(dora, { action: "workspace.theme", workspaceId: wid, theme: { accent: "#0e7490" } });
  const hidden = async () => look.lookHiddenBy(await bootstrap(dora, wid));
  assert.equal(await hidden(), null);
  await command(dora, { action: "profile.personalLook", look: { accent: "#be123c", background: "sepia" } });
  assert.equal(await hidden(), "ownColors");
  await command(dora, { action: "profile.plainLook", plain: true });
  assert.equal(await hidden(), "flowplan");
  // The workspace's default theme covers its own look too, for its owner as well.
  await command(dora, { action: "workspace.uiTheme", workspaceId: wid, themeId: "clear" });
  assert.equal(await hidden(), "workspaceTheme");
  await command(dora, { action: "theme.choose", workspaceId: wid, themeId: "lagoon" });
  assert.equal(await hidden(), "ownTheme");
  // What the button sends.
  await command(dora, { action: "theme.choose", workspaceId: wid, themeId: "flowplan" });
  assert.equal(await hidden(), "flowplan");
  await command(dora, { action: "profile.plainLook", plain: false });
  assert.equal(await hidden(), null);
  assert.equal(look.shownLook(await bootstrap(dora, wid))?.theme?.accent, "#0e7490");
});
