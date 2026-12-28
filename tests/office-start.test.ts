// What new office files start with, in every language (modules/office/office-start/).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { LOCALES, type Locale } from "../modules/i18n/i18n";
import { OFFICE_START_IDS, OFFICE_STARTS } from "../modules/files/office-edit";
import { startedOfficeFile } from "../modules/office/office-start";
import { OFFICE_START_TEXTS, wordsOf } from "../modules/office/office-start/words";
import { Zip } from "../modules/office/ui/slides/zip";

const DAY = new Date("2027-02-10T00:00:00Z");
const sources = ["document", "sheet", "slides"].map((name) => readFileSync(`modules/office/office-start/${name}.ts`, "utf8"));
// word("German", "English") as it stands in the code.
const pairs = sources.flatMap((code) => [...code.matchAll(/\bword\(("(?:[^"\\]|\\.)*"), ("(?:[^"\\]|\\.)*")/g)].map(([, de, en]): [string, string] => [JSON.parse(de), JSON.parse(en)]));
const used = [...new Set(pairs.map(([, en]) => en))].sort();
const count = (text: string, sign: string) => text.split(sign).length - 1;
const numbers = (text: string) => text.match(/\{0\}|\d+(?::\d+)?/g) ?? [];

test("every text of the office files is there in every language, with its brackets, bar and numbers", () => {
  // Nothing written in a way the search above does not see.
  assert.equal(pairs.length, sources.reduce((sum, code) => sum + count(code, "word("), 0));
  assert.ok(used.length > 150);
  assert.deepEqual(readdirSync("modules/office/office-start/texts").sort(), Object.keys(OFFICE_START_TEXTS).map((l) => `${l}.json`).sort());
  const same = (text: string, en: string, where: string) => {
    assert.ok(text.trim(), where);
    for (const sign of ["[", "]", "|"]) assert.equal(count(text, sign), count(en, sign), `${where}: ${sign}`);
    assert.deepEqual(numbers(text), numbers(en), where);
  };
  for (const [de, en] of pairs) same(de, en, `de: ${en}`);
  for (const [locale, texts] of Object.entries(OFFICE_START_TEXTS)) {
    assert.deepEqual(Object.keys(texts).sort(), used, locale);
    for (const en of used) same(texts[en], en, `${locale}: ${en}`);
  }
  assert.equal(wordsOf("en-US")("[PLZ Ort]", "[Town, postcode]"), "[City, state, ZIP code]");
});

test("the hints in the spreadsheets call the fields by their names", () => {
  for (const locale of LOCALES) {
    const word = wordsOf(locale);
    const say = (en: string) => word(...pairs.find((p) => p[1] === en)!);
    const names = (hint: string, labels: string[]) => labels.forEach((label) => assert.ok(say(hint).includes(say(label)), `${locale}: ${say(label)}`));
    names("Sample figures: enter your own under Planned and Actual, the rest adds up.", ["Planned", "Actual"]);
    names("Enter start and end as 8:30. For another month, change the date at “Month starting”.", ["Month starting"]);
    names("Enter the rate that applies to you at “Tax rate”.", ["Tax rate"]);
  }
});

test("the files name their language and fonts that have its letters", async () => {
  const tags = { de: "de-DE", en: "en-GB", "en-US": "en-US", es: "es-ES", fr: "fr-FR", hi: "hi-IN", ja: "ja-JP", pl: "pl-PL", pt: "pt-PT", ru: "ru-RU", zh: "zh-CN", "zh-Hant": "zh-TW" };
  const fonts = new Map<Locale, string>([["hi", "Nirmala UI"], ["ja", "Yu Gothic"], ["zh", "Microsoft YaHei"], ["zh-Hant", "Microsoft JhengHei"]]);
  for (const locale of LOCALES) {
    const part = async (id: (typeof OFFICE_START_IDS)[number], name: string) => (await Zip.read(new Uint8Array(startedOfficeFile(id, locale, DAY))).text(name))!;
    const styles = await part("letter", "word/styles.xml"),
      theme = await part("pitch", "ppt/theme/theme1.xml"),
      cells = await part("invoice", "xl/styles.xml");
    assert.ok(styles.includes(`<w:lang w:val="${tags[locale]}"`), locale);
    assert.ok((await part("pitch", "ppt/slides/slide1.xml")).includes(`lang="${tags[locale]}"`), locale);
    const own = fonts.get(locale) ?? "Calibri";
    assert.deepEqual([...new Set([...cells.matchAll(/<name val="([^"]*)"/g)].map((m) => m[1]))], [own]);
    if (own !== "Calibri") {
      assert.match(styles, new RegExp(`w:${locale === "hi" ? "cs" : "eastAsia"}="${own}"`));
      assert.match(theme, new RegExp(`<a:${locale === "hi" ? "cs" : "ea"} typeface="${own}"/>`));
    }
    // A sheet's name Excel takes; the names of the days as they are said.
    for (const id of OFFICE_STARTS.sheet) assert.match(await part(id, "xl/workbook.xml"), /<sheet name="[^"[\]:*?/\\']{1,31}"/, `${locale} ${id}`);
    assert.equal(new Set(wordsOf(locale).form.weekdays).size, 7);
  }
  assert.deepEqual(wordsOf("fr").form.weekdays.slice(0, 2), ["dimanche", "lundi"]);
});
