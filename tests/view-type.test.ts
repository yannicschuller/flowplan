import { test } from "node:test";
import assert from "node:assert/strict";
import { viewTypePatch } from "../modules/database-model/view-type";
import { NEW_TIMELINE } from "../modules/database-model/database-timeline";
import { newGallery } from "../modules/shared/database-gallery";
import type { View } from "../modules/shared/types";

const gallery: View = {
  id: "v",
  name: "Offene Punkte",
  type: "gallery",
  gallery: { cover: "document", fit: "contain", size: "large" },
  filters: [{ field: "status", op: "is", value: "Offen" }] as unknown as View["filters"],
  sorts: [{ field: "title", direction: "asc" }],
  groupBy: "status",
  hiddenFields: ["notes"],
  fieldOrder: ["title", "status", "notes"],
};
const names = (next: string) => ({ old: ["Galerie", "Gallery"], next });

test("another layout keeps what the layouts share, and the old layout's settings (#1818)", () => {
  const table = { ...gallery, ...viewTypePatch(gallery, "table", names("Tabelle")) };
  assert.deepEqual(table, { ...gallery, type: "table" });
  // Back again: the picture settings are still the chosen ones.
  assert.deepEqual({ ...table, ...viewTypePatch(table, "gallery", { old: ["Tabelle", "Table"], next: "Galerie" }) }, gallery);
});
test("a layout the view has not had starts like a new view of it", () => {
  assert.deepEqual(viewTypePatch(gallery, "timeline", names("Zeitleiste")), { type: "timeline", timeline: NEW_TIMELINE });
  const table: View = { id: "t", name: "Alle", type: "table", filters: [], sorts: [] };
  assert.deepEqual(viewTypePatch(table, "gallery", { old: ["Tabelle", "Table"], next: "Galerie" }), { type: "gallery", gallery: newGallery });
});
test("the name follows only while it is the old layout's", () => {
  assert.equal(viewTypePatch({ ...gallery, name: "Gallery" }, "list", names("Liste")).name, "Liste");
  assert.equal("name" in viewTypePatch(gallery, "list", names("Liste")), false);
});
