// "Textgröße" (#857, modules/shared/text-size-pref.ts, modules/appearance/user-text-size.ts): how
// large one person reads pages, records and comments – saved on the server,
// validated, delivered with the bootstrap and applied as --text-scale,
// which only the text rules of documents and comments use.
import { test } from "node:test";
import assert from "node:assert/strict";
import { statusOrZod } from "./helpers/rejection";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-text-size-"));
const { run, id, one, SCHEMA_VERSION } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const size = await import("../modules/shared/text-size-pref");
const { textSizeCss } = await import("../modules/appearance/text-size-css");
const client = await import("../modules/appearance/text-size-pref-client");
const { commandActions } = await import("../modules/api/openapi");
const { SETTINGS_SECTIONS } = await import("../modules/settings-kit/settings-sections");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const rejects = async (fn: () => ReturnType<typeof command>) =>
  await assert.rejects(fn, statusOrZod(400));

test("four sizes, normal by default; unknown values read as the default", () => {
  assert.deepEqual([...size.TEXT_SIZES], ["small", "normal", "large", "x-large"]);
  assert.equal(size.DEFAULT_TEXT_SIZE, "normal");
  for (const value of [null, undefined, "", "huge", "Large", "LARGE", 1.25, 0, true, {}, ["large"]]) assert.equal(size.textSizeOf(value), "normal", String(value));
  for (const value of size.TEXT_SIZES) assert.equal(size.textSizeOf(value), value);
  assert.deepEqual(
    size.TEXT_SIZES.map((s) => size.textScale(s)),
    [0.9, 1, 1.125, 1.25],
    "growing steps, normal exactly 1",
  );
  assert.equal(size.textScale("bogus"), 1);
  assert.equal(size.textSizeSchema.safeParse("x-large").success, true);
  for (const bad of ["xl", "", null, 1.25, "Normal"]) assert.equal(size.textSizeSchema.safeParse(bad).success, false, String(bad));
});

test("the style: nothing for normal, the factor on the root otherwise, print at today's size", () => {
  assert.equal(textSizeCss("normal"), "");
  assert.equal(textSizeCss(undefined), "");
  assert.equal(textSizeCss("<script>"), "", "unknown values are the default");
  assert.ok(textSizeCss("x-large").startsWith("html:root:root:root{--text-scale:min(1.5,1.25 * var(--app-text-scale,1))}@media print{html:root:root:root{--text-scale:1}}"));
  assert.match(textSizeCss("small"), /--text-scale:min\(1\.5,0\.9 \* var\(--app-text-scale,1\)\)\}/);
  assert.match(textSizeCss("large"), /--text-scale:min\(1\.5,1\.125 \* var\(--app-text-scale,1\)\)\}/);
});

test("the interface: Large and Extra large enlarge its type scale, on phones by one step at most, Small leaves it", () => {
  assert.doesNotMatch(textSizeCss("small"), /--text-sm|--ui-text-scale/);
  const css = textSizeCss("x-large");
  assert.match(css, /@media screen\{html:root:root:root\{--ui-text-scale:1\.25;--text-2xs:15px;--text-xs:15px;[^}]*--text-sm:15px;[^}]*--text-md:17\.5px;[^}]*--text-base:20px;--text-lg:22\.5px;--text-xl:25px;/);
  assert.match(css, /\(pointer: coarse\)[^{]*\{html:root:root:root\{--ui-text-scale:1\.125;[^}]*--text-xs:15\.8px;[^}]*--text-sm:15\.8px;[^}]*--text-md:18px;/);
  assert.match(css, /--sidebar-width:clamp\(225px,22vw,320px\)/, "the sidebar has room for the larger names");
  // The contents of boards and notebooks keep their sizes.
  assert.match(css, /foreignObject\{--text-2xs:12px;--text-xs:12px;[^}]*--text-sm:12px;[^}]*--text-md:14px;[^}]*--text-base:16px;--text-lg:18px;--text-xl:20px\}/);
  // From the sizes of the theme in use.
  const clear = textSizeCss("large", { base: 18, sidebar: 14 });
  assert.match(clear, /--text-base:20\.3px;/);
  assert.match(clear, /--sidebar-text-size:15\.8px/);
  assert.match(clear, /foreignObject\{--text-2xs:14px;--text-xs:14px;/);
});

test("the browser's copy: the bootstrap's until set, then the choice", () => {
  assert.equal(client.textSizePref(), "normal");
  client.setTextSizeLocal("large");
  assert.equal(client.textSizePref(), "large");
  client.setTextSizeLocal("nonsense");
  assert.equal(client.textSizePref(), "normal", "unknown values are the default");
  client.setTextSizeLocal(undefined);
  assert.equal(client.textSizePref(), "normal", "a bootstrap without the field means the default");
});

test("each person saves the choice; it comes with the bootstrap and is validated", async () => {
  assert.ok(SCHEMA_VERSION >= 160);
  assert.match(readFileSync("modules/platform/db-driver/postgres-schema.json", "utf8"), /text_size TEXT/, "also in the PostgreSQL schema");
  const anna = await account("size-anna"),
    ben = await account("size-ben");
  const wid = await createWorkspace(anna.id, "Lesen");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  assert.equal((await bootstrap(anna, wid)).textSize, "normal", "never chosen: the default");
  assert.deepEqual(await command(anna, { action: "profile.textSize", textSize: "x-large" }), { textSize: "x-large" });
  assert.equal((await one<{ text_size: string | null }>("SELECT text_size FROM users WHERE id=?", anna.id))?.text_size, "x-large");
  assert.equal((await bootstrap(anna, wid)).textSize, "x-large");
  assert.equal((await bootstrap(ben, wid)).textSize, "normal", "only for that person");
  for (const bad of ["huge", "", null, true, 1.25, undefined, { value: "large" }, "Large"])
    await rejects(() => command(anna, { action: "profile.textSize", textSize: bad }));
  assert.equal((await bootstrap(anna, wid)).textSize, "x-large", "a rejected value changes nothing");
  assert.deepEqual(await command(anna, { action: "profile.textSize", textSize: "normal" }), { textSize: "normal" });
  assert.equal((await one<{ text_size: string | null }>("SELECT text_size FROM users WHERE id=?", anna.id))?.text_size, null, "normal is stored as the default");
  assert.equal((await bootstrap(anna, wid)).textSize, "normal");
  await run("UPDATE users SET text_size=? WHERE id=?", "gigantic", ben.id);
  assert.equal((await bootstrap(ben, wid)).textSize, "normal", "a value written elsewhere reads as the default");
});

test("documented in the API and found by the settings search", () => {
  const doc = commandActions.find((a) => a.action === "profile.textSize");
  assert.ok(doc, "profile.textSize in modules/api/openapi.ts");
  assert.equal(doc!.input.safeParse({ action: "profile.textSize", textSize: "large" }).success, true);
  assert.equal(doc!.input.safeParse({ action: "profile.textSize", textSize: "huge" }).success, false);
  const entries = SETTINGS_SECTIONS.flatMap((s) => (s.entries || []).map((e) => ({ section: s.id, ...e })));
  const entry = entries.find((e) => e.anchor === "text-size");
  assert.ok(entry, "the row's anchor is in modules/settings-kit/settings-sections.ts");
  assert.equal(entry!.title.en, "Text size");
});

test("the stylesheet: document and comment text use the factor, falling back to today's sizes; menus do not", () => {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = (selector: string) => {
    const at = css.indexOf(`\n${selector} {`);
    assert.ok(at >= 0, selector);
    return css.slice(at, css.indexOf("}", at));
  };
  // The document's size is a theme's token (--doc-text-size, 16 px in K-Note's own, docs/specs/themes.md).
  assert.match(rule(".document-editor"), /font-size: calc\(var\(--doc-text-size\) \* var\(--text-scale, 1\)\);/);
  assert.match(css, /--doc-text-size: 16px;/);
  assert.match(css, /--doc-leading: 1\.5;/);
  for (const [heading, px] of [["h1", 30], ["h2", 24], ["h3", 19], ["h4", 16]] as const)
    assert.match(rule(`.document-editor ${heading}`), new RegExp(`font-size: calc\\(${px}px \\* var\\(--text-scale, 1\\)\\);`), heading);
  assert.match(rule(".document-editor pre"), /font-size: calc\(13px \* var\(--text-scale, 1\)\);/);
  assert.match(rule(".comment p"), /font-size: calc\(13px \* var\(--text-scale, 1\)\);/);
  assert.match(rule(".comment-rich-body"), /font-size: calc\(1em \/ var\(--ui-text-scale, 1\) \* var\(--text-scale, 1\)\);/);
  // Every use falls back to 1, so without a choice nothing changes.
  const uses = css.match(/var\(--text-scale[^)]*\)/g) || [];
  assert.ok(uses.length >= 15);
  for (const use of uses) assert.equal(use, "var(--text-scale, 1)");
  // The chrome keeps its sizes.
  for (const selector of [".dropdown-item", ".editor-toolbar button", "body"]) {
    const at = css.indexOf(`\n${selector} {`);
    if (at >= 0) assert.doesNotMatch(css.slice(at, css.indexOf("}", at)), /--text-scale/, selector);
  }
});
