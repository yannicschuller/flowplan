// A tag's colour and icon (#948, modules/document-model/tag-look.ts): colour names in the
// interface languages, the icon values, chosen colours that stay, imports,
// archives, the backfill of existing tags (data step tag-colors-166) and
// the chip's icon.
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-tag-look-"));
const { one, run, id, tableColumns } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { tagColorForName, cleanTagIcon, tagIconName, newTagColor } = await import("../modules/document-model/tag-look");
const { writeImport } = await import("../modules/import-export/importers/write");
const { exportArchive, importArchive } = await import("../modules/import-export/archive");
const { dataSteps, TAG_COLORS_STEP } = await import("../modules/api/data-steps");
const { TagSymbol } = await import("../modules/document-model/ui/tag-symbol");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("Olga"),
  editor = await account("Emil"),
  viewer = await account("Vera");
const wid = await createWorkspace(owner.id, "Farben");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(input: Input, as = owner) => await command(as, input);
type Row = { id: string; name: string; color: string; color_auto: number; icon: string | null };
const tag = async (name: string, workspace = wid) => (await one<Row>("SELECT id,name,color,color_auto,icon FROM page_tags WHERE workspace_id=? AND name=?", workspace, name))!;
const page = async (title: string) => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, title, kind: "document" })).id;

test("colour names: languages, case, accents and modifiers", () => {
  const cases: [string, string | null][] = [
    ["blue", "blue"],
    ["Blau", "blue"],
    ["BLEU", "blue"],
    ["#azul", "blue"],
    ["синий", "blue"],
    ["蓝色", "blue"],
    ["rot", "red"],
    ["Rouge", "red"],
    ["czerwony", "red"],
    ["Grün", "green"],
    ["GRUEN", "green"],
    ["grun", "green"],
    ["Зелёный", "green"],
    ["зеленый", "green"],
    ["gelb", "yellow"],
    ["Żółty", "yellow"],
    ["zolty", "yellow"],
    ["orange", "orange"],
    ["Pomarańczowy", "orange"],
    ["lila", "purple"],
    ["Violett", "purple"],
    ["violet", "purple"],
    ["Rosa", "pink"],
    ["pink", "pink"],
    ["grey", "gray"],
    ["Grau", "gray"],
    ["灰色", "gray"],
    ["braun", "orange"],
    ["brown", "orange"],
    ["Türkis", "teal"],
    ["teal", "teal"],
    ["Hellblau", "blue"],
    ["light blue", "blue"],
    ["Dark-Red", "red"],
    ["bleu foncé", "blue"],
    ["  Blau  ", "blue"],
    ["Bluetooth", null],
    ["Rotation", null],
    ["Projekt", null],
    ["blue sky", null],
    ["", null],
  ];
  for (const [name, color] of cases) assert.equal(tagColorForName(name), color, name);
});

test("icons: emoji or a library symbol, stored without the symbol's colour", () => {
  assert.equal(cleanTagIcon("🚀"), "🚀");
  assert.equal(cleanTagIcon("👩🏽‍💻"), "👩🏽‍💻");
  assert.equal(cleanTagIcon("icon:Star"), "icon:Star");
  assert.equal(cleanTagIcon("icon:Star:#337ea9"), "icon:Star");
  assert.equal(cleanTagIcon(""), "");
  assert.equal(cleanTagIcon("  "), "");
  assert.equal(cleanTagIcon("icon:NoSuchIcon"), null);
  assert.equal(cleanTagIcon("abc"), null);
  assert.equal(cleanTagIcon("12"), null);
  assert.equal(cleanTagIcon("data:image/png;base64,AAAA"), null);
  assert.equal(cleanTagIcon("<b>x</b>"), null);
  assert.equal(cleanTagIcon(42), null);
  assert.equal(tagIconName("icon:Star"), "Star");
  assert.equal(tagIconName("🚀"), null);
  assert.equal(tagIconName("icon:Nope"), null);
});

test("a new tag's colour: given, then the name's, then the next", () => {
  assert.deepEqual(newTagColor("Blau", undefined, "pink"), { color: "blue", auto: true });
  assert.deepEqual(newTagColor("Projekt", undefined, "pink"), { color: "pink", auto: true });
  assert.deepEqual(newTagColor("Blau", "red", "pink"), { color: "red", auto: false });
  // Imports: grey or an unknown colour is "no colour" – the name wins.
  assert.deepEqual(newTagColor("Blau", "gray", "pink", { imported: true }), { color: "blue", auto: true });
  assert.deepEqual(newTagColor("Blau", "default", "pink", { imported: true }), { color: "blue", auto: true });
  assert.deepEqual(newTagColor("Blau", "var(--affine-tag-red)", "pink", { imported: true }), { color: "red", auto: false });
  assert.deepEqual(newTagColor("Projekt", "gray", "pink", { imported: true }), { color: "gray", auto: false });
  // Archives say whether it was automatic.
  assert.deepEqual(newTagColor("Projekt", "teal", "pink", { auto: true }), { color: "teal", auto: true });
});

test("tags named like a colour get it; a chosen colour stays", async () => {
  const p = await page("Palette");
  await act({ action: "page.properties", pageId: p, addTags: ["Blau", "Projekt", "grün"] }, editor);
  assert.equal((await tag("Blau")).color, "blue");
  assert.equal((await tag("Blau")).color_auto, 1);
  assert.equal((await tag("grün")).color, "green");
  assert.notEqual((await tag("Projekt")).color, "gray");
  // Created with a colour: chosen, even against the name.
  const red = createdResult(await act({ action: "tag.save", workspaceId: wid, name: "Gelb", color: "red" })).id;
  assert.deepEqual([(await tag("Gelb")).color, (await tag("Gelb")).color_auto], ["red", 0]);
  // Renamed with the automatic colour: the new name's colour.
  const projekt = (await tag("Projekt")).id;
  await act({ action: "tag.save", workspaceId: wid, tagId: projekt, name: "Purple" });
  assert.equal((await tag("Purple")).color, "purple");
  // Renamed with a chosen colour: it stays.
  await act({ action: "tag.save", workspaceId: wid, tagId: red, name: "Orange" });
  assert.equal((await tag("Orange")).color, "red");
  // Recolouring makes it chosen; a later rename keeps it.
  const blau = (await tag("Blau")).id;
  await act({ action: "tag.save", workspaceId: wid, tagId: blau, name: "Blau", color: "teal" });
  await act({ action: "tag.save", workspaceId: wid, tagId: blau, name: "Rot" });
  assert.deepEqual([(await tag("Rot")).color, (await tag("Rot")).color_auto], ["teal", 0]);
});

test("icons through tag.save: the same rights as editing tags", async () => {
  const made = createdResult(await act({ action: "tag.save", workspaceId: wid, name: "Rakete", spaceId: team, icon: "🚀" }, editor)).id;
  assert.equal((await tag("Rakete")).icon, "🚀");
  // Changing a tag: owners (and the space's managers), not editors or viewers.
  await assert.rejects(async () => await act({ action: "tag.save", workspaceId: wid, tagId: made, name: "Rakete", icon: "icon:Star" }, editor), /Eigentümer|Berechtigung/);
  await assert.rejects(async () => await act({ action: "tag.save", workspaceId: wid, tagId: made, name: "Rakete", icon: "icon:Star" }, viewer), /Berechtigung|Rechte/);
  await act({ action: "tag.save", workspaceId: wid, tagId: made, name: "Rakete", icon: "icon:Star:#337ea9" });
  assert.equal((await tag("Rakete")).icon, "icon:Star");
  // Without `icon` it stays; "" or null removes it.
  await act({ action: "tag.save", workspaceId: wid, tagId: made, name: "Rakete", color: "orange" });
  assert.equal((await tag("Rakete")).icon, "icon:Star");
  const listed = (await bootstrap(owner, wid)).taxonomy!.tags.find((t) => t.id === made)!;
  assert.deepEqual([listed.icon, listed.color], ["icon:Star", "orange"]);
  await assert.rejects(async () => await act({ action: "tag.save", workspaceId: wid, tagId: made, name: "Rakete", icon: "<svg/>" }), /Emoji|Symbol|Invalid/);
  await act({ action: "tag.save", workspaceId: wid, tagId: made, name: "Rakete", icon: null });
  assert.equal((await tag("Rakete")).icon, null);
  assert.equal((await bootstrap(owner, wid)).taxonomy!.tags.find((t) => t.id === made)!.icon, undefined);
  // Read-only API tokens may not.
  await assert.rejects(async () => await act({ action: "tag.save", workspaceId: wid, tagId: made, name: "Rakete", icon: "🚀" }, { ...owner, apiScope: "read" }), /nur lesen/);
});

test("imports: a tag named like a colour gets it unless the source chose one", async () => {
  const space = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Import" })).id;
  await writeImport(owner, wid, space, {
    source: "obsidian",
    title: "Vault",
    pages: [
      { key: "a", parent: null, title: "Notiz", html: "<p>Hallo</p>", tags: ["blue", "Vert", "Wichtig", "Pink"] },
    ],
    files: new Map(),
    warnings: [],
    // Pink brings its own colour; Vert grey (no colour) – the name wins.
    tagColors: { Pink: "#3b82f6", Vert: "gray" },
  });
  const ws = await import("../modules/platform/db");
  const color = async (name: string) => (await ws.one<{ color: string; color_auto: number }>("SELECT color,color_auto FROM page_tags WHERE workspace_id=? AND space_id=? AND name=?", wid, space, name))!;
  assert.deepEqual(await color("blue"), { color: "blue", color_auto: 1 });
  assert.deepEqual(await color("Vert"), { color: "green", color_auto: 1 });
  assert.deepEqual(await color("Pink"), { color: "blue", color_auto: 0 });
  assert.equal((await color("Wichtig")).color_auto, 1);
});

test("archives keep icons and whether a colour was chosen", async () => {
  await act({ action: "tag.save", workspaceId: wid, tagId: (await tag("Rot")).id, name: "Rot", icon: "icon:Heart" });
  const bytes = await exportArchive(owner, wid);
  const target = await createWorkspace(owner.id, "Kopie");
  await importArchive(owner, target, Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes));
  const rot = await tag("Rot", target);
  assert.deepEqual([rot.color, rot.color_auto, rot.icon], ["teal", 0, "icon:Heart"]);
  const purple = await tag("Purple", target);
  assert.deepEqual([purple.color, purple.color_auto], ["purple", 1]);
});

test("data step tag-colors-166: existing tags named like a colour, never a chosen one", async () => {
  assert.ok((await tableColumns("page_tags")).includes("color_auto"));
  assert.ok((await tableColumns("page_tags")).includes("icon"));
  const ws = await createWorkspace(owner.id, "Alt");
  const insert = async (name: string, color: string, auto: number) => {
    const tid = id();
    await run("INSERT INTO page_tags(id,workspace_id,name,color,color_auto,position,created_at) VALUES(?,?,?,?,?,1,?)", tid, ws, name, color, auto, Date.now());
    return tid;
  };
  await insert("blue", "pink", 1);
  await insert("Grün", "orange", 1);
  await insert("Kunde", "teal", 1);
  await insert("Rot", "purple", 0);
  // Changed in the settings before the flag existed: counts as chosen.
  const recoloured = await insert("Gelb", "teal", 1);
  await run("INSERT INTO audit(id,actor_id,action,resource_id,detail) VALUES(?,?,?,?,?)", id(), owner.id, "tag.save", recoloured, "Gelb");
  const step = dataSteps().find((s) => s.name === TAG_COLORS_STEP)!;
  await step.run();
  const at = async (name: string) => (await one<{ color: string; color_auto: number }>("SELECT color,color_auto FROM page_tags WHERE workspace_id=? AND name=?", ws, name))!;
  assert.deepEqual(await at("blue"), { color: "blue", color_auto: 1 });
  assert.deepEqual(await at("Grün"), { color: "green", color_auto: 1 });
  assert.deepEqual(await at("Kunde"), { color: "teal", color_auto: 1 });
  assert.deepEqual(await at("Rot"), { color: "purple", color_auto: 0 });
  assert.deepEqual(await at("Gelb"), { color: "teal", color_auto: 0 });
  // Again: nothing changes.
  await step.run();
  assert.deepEqual(await at("Rot"), { color: "purple", color_auto: 0 });
});

test("the chip's icon: an emoji as text, a symbol in the chip's colour, nothing without one", () => {
  const html = (icon?: string) => renderToStaticMarkup(createElement(TagSymbol, { icon }));
  assert.equal(html(undefined), "");
  assert.equal(html(""), "");
  assert.equal(html("icon:Nope"), "");
  assert.match(html("🚀"), /^<span class="page-tag-icon page-tag-emoji" aria-hidden="true">🚀<\/span>$/);
  const svg = html("icon:Star");
  assert.match(svg, /^<svg[^>]*class="page-tag-icon"/);
  assert.match(svg, /fill="currentColor"/);
  assert.doesNotMatch(svg, /style=/);
});
