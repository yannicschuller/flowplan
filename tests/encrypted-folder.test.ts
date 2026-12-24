// What the browser does with the decrypted list of an encrypted folder
// (#1662, modules/encrypted-folders/encrypted-folder.ts): kinds, order, filter and search.
import { test } from "node:test";
import assert from "node:assert/strict";
import { arrangeFiles, drawable, readableText, secretKind, secretMime, type SecretFile } from "../modules/encrypted-folders/encrypted-folder";

const file = (name: string, size: number, createdAt: string, person = "a", mime = ""): SecretFile => ({
  id: name,
  version: 1,
  size,
  createdAt,
  createdBy: { id: person, name: person === "a" ? "Ana" : "Ben" },
  thumb: false,
  name,
  mime: secretMime(name, mime),
  kind: secretKind(name, mime),
});
const files = [file("Foto 10.png", 30, "2026-12-01 10:00:00"), file("Foto 2.png", 10, "2026-12-03 10:00:00", "b"), file("Übersicht.pdf", 20, "2026-12-02 10:00:00"), file("notiz.txt", 5, "2026-11-01 10:00:00", "b")];
const all = { kind: "all", person: "", query: "" } as const;
const names = (options: Partial<Parameters<typeof arrangeFiles>[1]>) => arrangeFiles(files, { sort: "name", dir: "asc", ...all, ...options }, "de").map((f) => f.name);

test("names sort by their numbers, both ways, without changing the list", () => {
  assert.deepEqual(names({}), ["Foto 2.png", "Foto 10.png", "notiz.txt", "Übersicht.pdf"]);
  assert.deepEqual(names({ dir: "desc" }), ["Übersicht.pdf", "notiz.txt", "Foto 10.png", "Foto 2.png"]);
  assert.equal(files[0].name, "Foto 10.png");
});
test("size, date and person sort too", () => {
  assert.deepEqual(names({ sort: "size" }), ["notiz.txt", "Foto 2.png", "Übersicht.pdf", "Foto 10.png"]);
  assert.deepEqual(names({ sort: "date", dir: "desc" }), ["Foto 2.png", "Übersicht.pdf", "Foto 10.png", "notiz.txt"]);
  assert.deepEqual(new Set(names({ sort: "person" }).slice(0, 2)), new Set(["Foto 10.png", "Übersicht.pdf"]));
});
test("kind, person and words narrow the list; accents and case do not matter", () => {
  assert.deepEqual(names({ kind: "image" }), ["Foto 2.png", "Foto 10.png"]);
  assert.deepEqual(names({ person: "b" }), ["Foto 2.png", "notiz.txt"]);
  assert.deepEqual(names({ query: "UBERSICHT" }), ["Übersicht.pdf"]);
  assert.deepEqual(names({ query: "foto 10" }), ["Foto 10.png"]);
  assert.deepEqual(names({ query: "fehlt" }), []);
});
test("only pictures are drawn and only plain text is shown", () => {
  assert.equal(secretMime("a.pdf", "application/octet-stream"), "application/pdf");
  assert.ok(drawable("image/png"));
  assert.ok(!drawable("text/html"));
  assert.ok(readableText("a.csv", "text/csv"));
  assert.ok(!readableText("a.html", "text/html"));
});
