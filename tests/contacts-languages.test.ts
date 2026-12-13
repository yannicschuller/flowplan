// The texts a contacts database writes in the reader's language – a new
// contact's title, the tag of an entry that left the directory – are known
// in every offered language, not only in German and English
// (modules/contacts/contacts.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-contacts-languages-"));
const { ensureCatalog } = await import("../modules/i18n/i18n-catalogs-server");
const { translate } = await import("../modules/i18n/i18n");
const { deriveContactCells, cellsToContact, missingTags } = await import("../modules/contacts/contacts");
await ensureCatalog("ja");

const fields: Field[] = ["title", "firstName", "lastName", "tags"].map<Field>((id) => ({ id, name: id, type: id === "tags" ? "multiselect" : "text" }));
const ja = translate("ja");

test("a new contact titled in Japanese takes the name typed into its names", () => {
  const placeholder = ja("Neuer Kontakt", "New contact");
  assert.notEqual(placeholder, "New contact");
  const before = { title: placeholder };
  const after = deriveContactCells(fields, before, { ...before, firstName: "Taro", lastName: "Yamada" }, ["firstName", "lastName"]);
  assert.equal(after.title, "Taro Yamada");
  const created = deriveContactCells(fields, {}, { title: placeholder, firstName: "Hanako", lastName: "Sato" }, ["title", "firstName", "lastName"]);
  assert.equal(created.title, "Hanako Sato");
});

test("the Japanese 'no longer in directory' tag is the sync's tag and stays out of vCards", () => {
  const tag = ja("Nicht mehr im Verzeichnis", "No longer in directory");
  assert.notEqual(tag, "No longer in directory");
  assert.ok(missingTags().includes(tag));
  assert.ok(missingTags().includes("Nicht mehr im Verzeichnis"));
  const card = cellsToContact("r1", { title: "Taro Yamada", tags: [tag, "Kunde"] }, fields);
  assert.deepEqual(card.categories, ["Kunde"]);
});
