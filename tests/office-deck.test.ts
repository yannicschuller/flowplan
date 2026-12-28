// Presenting and transitions of the presentation editor, and what new office
// files start with, without a page.
import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { deck as filled } from "./helpers/office-deck";
import { writePptx } from "../modules/office/ui/slides/export";
import { openPptx } from "../modules/office/ui/slides/import";
import init, { Model } from "@ironcalc/wasm";
import { openFile } from "../modules/office/ui/sheet/file";
import { startedOfficeFile } from "../modules/office/office-start";
import { LOCALES } from "../modules/i18n/i18n";
import { OFFICE_START_IDS, OFFICE_STARTS } from "../modules/files/office-edit";
import { DeckStore, type Deck, type Layout, type Slide } from "../modules/office/ui/slides/model";
import { played, readTransition, transitionOf } from "../modules/office/ui/slides/transition";
import { parseXml } from "../modules/office/ui/slides/xml";
import { Zip } from "../modules/office/ui/slides/zip";
import { picturesOf } from "../modules/office/ui/slides/presenter-link";

test("the presenter's window gets the pictures of what it shows, and no others", () => {
  const image = (src2: string) => ({ id: src2, kind: "image" as const, src2, z: 1, x: 0, y: 0, w: 1, h: 1 });
  const slide: Slide = { id: "s", layout: "l", notes: "", bg: "url(b:s.bg)", els: [image("m:1"), { id: "g", kind: "group", kids: [image("b:deep")], gx: 0, gy: 0, gw: 1, gh: 1, z: 2, x: 0, y: 0, w: 1, h: 1 }] };
  const look = { fill: "none", c: "#000000" };
  const layout: Layout = { id: "l", name: "", type: "blank", bg: "#ffffff", back: [image("b:logo")], places: [], theme: { colours: [], font: "Arial", heading: "Arial", table: { ...look, head: look, alt: "none", grid: "#000000" } } };
  const asked: string[] = [];
  const got = picturesOf([{ slide, layout, number: 1 }, null], (key) => (asked.push(key), key === "m:1" ? undefined : `blob:${key}`));
  assert.deepEqual(got, { "b:s.bg": "blob:b:s.bg", "b:deep": "blob:b:deep", "b:logo": "blob:b:logo" });
  assert.deepEqual(asked.sort(), ["b:deep", "b:logo", "b:s.bg", "m:1"]);
});

const PART = (n: number) => `ppt/slides/slide${n}.xml`;
// Three slides with what other programs write: none, a sound and a time with
// a wipe, and a new effect with a fade beside it for older programs.
const SOUND = '<p:sndAc><p:endSnd/></p:sndAc>';
const MORPH = '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main" Requires="p159"><p:transition spd="slow"><p159:morph option="byObject"/></p:transition></mc:Choice><mc:Fallback><p:transition spd="slow"><p:fade/></p:transition></mc:Fallback></mc:AlternateContent>';
async function moving(): Promise<Uint8Array> {
  const zip = Zip.read(await filled([{ title: "One", text: "" }, { title: "Two", body: ["a"] }, { title: "Three", body: ["b"] }]));
  for (const [n, xml] of [[2, `<p:transition spd="slow" advClick="0" advTm="4000"><p:wipe dir="u"/>${SOUND}</p:transition>`], [3, MORPH]] as const) zip.set(PART(n), (await zip.text(PART(n)))!.replace("</p:sld>", `${xml}</p:sld>`));
  return new Uint8Array(await (await zip.write()).arrayBuffer());
}
const written = async (file: Uint8Array, change: (deck: Deck) => Deck) => {
  const opened = await openPptx(file);
  const out = await (await writePptx(opened, change(opened.deck), () => null)).arrayBuffer();
  return { zip: Zip.read(out), deck: (await openPptx(out)).deck };
};
const set = (deck: Deck, n: number, fields: Partial<Slide>): Deck => ({ ...deck, slides: deck.slides.map((s, i) => (i === n ? { ...s, ...fields } : s)) });

test("transitions are read from the file, and one Flowplan does not know stays in it", async () => {
  const file = await moving();
  const { deck } = await openPptx(file);
  assert.deepEqual(deck.slides.map((s) => s.tr), [undefined, { k: "wipe", d: "u", ms: 750 }, { k: "other", ms: 750 }]);
  assert.deepEqual(deck.slides.map((s) => played(s.tr)?.k), [undefined, "wipe", "fade"]);
  // Another change on the slides: the transitions word for word.
  const { zip } = await written(file, (d) => set(set(d, 1, { bg: "#112233" }), 2, { bg: "#112233" }));
  assert.ok((await zip.text(PART(2)))!.includes(`<p:transition spd="slow" advClick="0" advTm="4000"><p:wipe dir="u"/>${SOUND}</p:transition>`));
  assert.ok((await zip.text(PART(3)))!.includes(MORPH));
  // A deck from before transitions were known takes none away.
  const old = await written(file, (d) => ({ ...d, slides: d.slides.map(({ tr: _tr, ...s }) => ({ ...s, bg: "#112233" })) }));
  assert.ok((await old.zip.text(PART(3)))!.includes(MORPH));
  assert.equal(old.deck.slides[1].tr?.k, "wipe");
  // Copies have theirs, too.
  const copied = await written(file, (d) => ({ ...d, slides: [...d.slides, { ...d.slides[2], id: "copy", src: undefined, from: d.slides[2].src }] }));
  assert.equal(copied.deck.slides[3].tr?.k, "other");
});

test("a chosen transition is written as PowerPoint reads it, in its place", async () => {
  const { zip, deck } = await written(await moving(), (d) => set(set(set(d, 0, { tr: transitionOf("push") }), 1, { tr: transitionOf("none") }), 2, { tr: transitionOf("fade") }));
  assert.deepEqual(deck.slides.map((s) => s.tr), [{ k: "push", d: "l", ms: 500 }, undefined, { k: "fade", ms: 500 }]);
  const [one, two, three] = await Promise.all([1, 2, 3].map(async (n) => (await zip.text(PART(n)))!));
  assert.match(one, /<\/p:clrMapOvr><p:transition spd="med"><p:push dir="l"\/><\/p:transition><\/p:sld>$/);
  // Going on by itself and the sound are no effect: they stay.
  assert.ok(two.includes(`<p:transition advClick="0" advTm="4000">${SOUND}</p:transition>`));
  assert.ok(!three.includes("AlternateContent") && three.includes('<p:transition spd="med"><p:fade/></p:transition>'));
  assert.equal(readTransition(parseXml('<p:sld><p:transition><p:fade thruBlk="1"/></p:transition></p:sld>').root)?.k, "other");
});

test("one transition for all slides is taken back in one step", async () => {
  const { deck } = await openPptx(await moving());
  const store = new DeckStore(deck, () => {});
  store.commit(deck.slides.map((s) => ({ o: "slide=", id: s.id, set: { tr: transitionOf("fade") } })));
  assert.deepEqual(store.view.slides.map((s) => s.tr?.k), ["fade", "fade", "fade"]);
  store.undo();
  assert.deepEqual(store.view.slides.map((s) => s.tr), deck.slides.map((s) => s.tr));
});

const DAY = new Date("2027-02-10T00:00:00Z");
test("the files to start from open without a formula whose value is wrong", async () => {
  await init({ module_or_path: readFileSync("node_modules/@ironcalc/wasm/wasm_bg.wasm") });
  for (const locale of LOCALES)
    for (const id of OFFICE_STARTS.sheet) {
      const file = new Uint8Array(startedOfficeFile(id, locale, DAY));
      const { bytes } = await openFile(file);
      const model = Model.fromBytes(bytes, "en");
      const xml = (await Zip.read(file).text("xl/worksheets/sheet1.xml"))!;
      let formulas = 0;
      for (const [, letter, row, text, value] of xml.matchAll(/<c r="([A-Z])(\d+)"[^>]*?( t="str")?><f>[^<]*<\/f><v>([^<]*)<\/v>/g)) {
        formulas++;
        model.setSelectedSheet(0);
        const [r, c] = [Number(row), letter.charCodeAt(0) - 64];
        model.updateRangeStyle({ sheet: 0, row: r, column: c, width: 1, height: 1 }, "num_fmt", "general");
        const calculated = model.getFormattedCellValue(0, r, c);
        if (text) assert.equal(calculated, value, `${locale} ${id} ${letter}${row}`);
        else assert.ok(Math.abs(Number(calculated) - Number(value)) < 1e-6, `${locale} ${id} ${letter}${row}: ${calculated} is not ${value}`);
      }
      assert.ok(formulas > 20, id);
      model.free();
    }
});

test("the slides to start from sit in the places of their layouts, in the person's language", async () => {
  for (const id of OFFICE_STARTS.slides) {
    const seen = new Set<string>();
    let slides = 0;
    for (const locale of LOCALES) {
      const { deck } = await openPptx(new Uint8Array(startedOfficeFile(id, locale, DAY)));
      assert.equal(deck.slides.length, (slides ||= deck.slides.length));
      // Only American English says the same as British English.
      if (locale !== "en-US") seen.add(JSON.stringify(deck.slides));
      for (const slide of deck.slides) assert.ok(slide.els.some((el) => el.kind === "shape" && el.ph && /title/i.test(el.ph.type ?? "")), `${id}: a slide without a title`);
    }
    assert.equal(seen.size, LOCALES.length - 1);
  }
  // Every id makes a file, and the same one twice is the same.
  for (const id of OFFICE_START_IDS) assert.ok(startedOfficeFile(id, "de", DAY).equals(startedOfficeFile(id, "de", DAY)));
});
