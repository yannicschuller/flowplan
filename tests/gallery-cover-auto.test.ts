// Gallery cards with "Cover, sonst erstes Bild" (#982, modules/database-model/database-gallery.ts):
// the record's cover picture, else the first image in its content, else the
// cover's colour; new gallery views start with it, older views without a
// stored choice keep the first image in the content.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Row } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-gallery-auto-"));
const { defaultGallery, galleryColor, galleryImage, galleryShowsCovers, gallerySchema, newGallery } = await import("../modules/database-model/database-gallery");
const { databaseSetup, defaultViews } = await import("../modules/database-model/database-setup");
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database } = await import("../modules/api/api");
const { setView } = await import("../modules/mcp/mcp-structure");

const cover = "/api/files/cover.png",
  inside = "/api/files/inside.png";
const images = new Set([cover, inside]);
const row = (extra: Partial<Row>): Row =>
  ({ id: "r", page_id: "p", position: 0, version: 1, cells: {}, created_at: "", created_by: "", updated_at: "", updated_by: "",
    preview: { html: "", text: "", hasContent: true, image: inside }, ...extra });
const auto = { ...defaultGallery, cover: "auto" as const };

test("auto: the cover picture first, else the first image in the content", () => {
  assert.equal(galleryImage(row({ cover }), auto, [], images), cover);
  assert.equal(galleryImage(row({}), auto, [], images), inside);
  // A colour cover is no picture: the content's image shows.
  assert.equal(galleryImage(row({ cover: "#ff8800" }), auto, [], images), inside);
  // Only images the database may show.
  assert.equal(galleryImage(row({ cover: "https://elsewhere.example/x.png" }), auto, [], images), inside);
  assert.equal(galleryImage(row({ cover }), auto, [], new Set([inside])), inside);
  assert.equal(galleryImage(row({ preview: undefined }), auto, [], images), undefined);
});

test("auto: without a picture the cover's colour", () => {
  const plain = row({ cover: "#ff8800", preview: undefined });
  assert.equal(galleryImage(plain, auto, [], images), undefined);
  assert.equal(galleryColor(plain, auto), "#ff8800");
  assert.equal(galleryColor(plain, defaultGallery), undefined);
  assert.equal(galleryColor(plain, { ...defaultGallery, cover: "record" }), "#ff8800");
});

test("the other sources are unchanged", () => {
  assert.equal(galleryImage(row({ cover }), defaultGallery, [], images), inside);
  assert.equal(galleryImage(row({ cover }), { ...defaultGallery, cover: "record" }, [], images), cover);
  assert.equal(galleryImage(row({ cover }), { ...defaultGallery, cover: "none" }, [], images), undefined);
});

test("cover boxes only once a record has something to show", () => {
  const none = row({ preview: undefined });
  assert.equal(galleryShowsCovers([none], auto, [], images), false);
  assert.equal(galleryShowsCovers([none, row({ cover: "#112233", preview: undefined })], auto, [], images), true);
  assert.equal(galleryShowsCovers([none, row({})], auto, [], images), true);
  assert.equal(galleryShowsCovers([none], { ...defaultGallery, cover: "record" }, [], images), true);
  assert.equal(galleryShowsCovers([row({})], { ...defaultGallery, cover: "none" }, [], images), false);
});

test("the setting is valid; views without a stored one keep the content's image", () => {
  assert.ok(gallerySchema.safeParse(newGallery).success);
  assert.equal(newGallery.cover, "auto");
  assert.equal(defaultGallery.cover, "document");
});

test("new databases' gallery views start with auto", () => {
  const tr = (de: string) => de;
  const galleries = [defaultViews(tr), databaseSetup("documents", tr).views, databaseSetup("contacts", tr).views]
    .flat()
    .filter((v) => v.type === "gallery");
  assert.ok(galleries.length >= 3);
  for (const view of galleries) assert.equal(view.gallery?.cover, "auto");
});

test("a gallery view made through MCP starts with auto", async () => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Olga", "olga@example.test");
  const owner: Identity = { id: uid, name: "Olga", email: "olga@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const wid = await createWorkspace(owner.id, "Agentur");
  const team = (await bootstrap(owner, wid)).spaces[0].id;
  const db = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title: "Fotos", kind: "database", databaseKind: "empty" })).id;
  await setView(owner, { databaseId: db, name: "Karten", type: "gallery" });
  const views = (await database(db)).views;
  assert.equal(views.find((v) => v.name === "Karten")?.gallery?.cover, "auto");
  // A table turned into a gallery is new to the gallery as well.
  const table = views.find((v) => v.type !== "gallery")!;
  await setView(owner, { databaseId: db, view: table.id, type: "gallery" });
  assert.equal((await database(db)).views.find((v) => v.id === table.id)?.gallery?.cover, "auto");
});
