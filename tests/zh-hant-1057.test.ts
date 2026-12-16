// Traditional Chinese (zh-Hant) as an interface language of its own (#1057):
// browser matching (only once translated), its own texts (not Simplified), English for what is not
// translated yet, dates in zh-Hant-TW.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { LANGUAGES, aiLocale, docsLanguage, isLocale, localeTag, pickLocale, textLanguage, textLocale, translate, weekStart } from "../modules/i18n/i18n";
import { registerCatalog, registeredCatalog } from "../modules/i18n/i18n-catalogs";
import { ensureCatalog } from "../modules/i18n/i18n-catalogs-server";
import { noteText } from "../modules/shared/update-notes-pref";
import { ZH_HANT_AUTO_SHARE, zhHantCatalogComplete } from "../modules/i18n/zh-hant-auto";

process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES = "de,fr,zh,zh-Hant";

const TRADITIONAL_HEADERS = ["zh-TW", "zh-HK", "zh-MO", "zh-Hant", "zh-Hant-TW", "zh-hant-hk", "zh_TW", "zh-TW,zh;q=0.9,en;q=0.8", "fr;q=0.5,zh-HK"];

// The build's answer of modules/i18n/zh-hant-auto.ts, as vite.config.ts bakes it in.
function withAutoDetect<T>(on: boolean, run: () => T): T {
  const before = process.env.FLOWPLAN_ZH_HANT_AUTO;
  process.env.FLOWPLAN_ZH_HANT_AUTO = on ? "1" : "";
  try {
    return run();
  } finally {
    if (before === undefined) delete process.env.FLOWPLAN_ZH_HANT_AUTO;
    else process.env.FLOWPLAN_ZH_HANT_AUTO = before;
  }
}

test("until zh-Hant is translated, Taiwan, Hong Kong and Macau get Simplified Chinese; zh-Hant only by choice", () => {
  withAutoDetect(false, () => {
    for (const header of TRADITIONAL_HEADERS) assert.equal(pickLocale(undefined, header), "zh", header);
    // An explicit choice (cookie or profile) still gets Traditional Chinese.
    assert.equal(pickLocale("zh-Hant", "zh-TW"), "zh-Hant");
    assert.equal(pickLocale("zh-Hant", "de-DE"), "zh-Hant");
  });
  // Outside a Vite build the variable is unset: the same.
  assert.equal(process.env.FLOWPLAN_ZH_HANT_AUTO ?? "", "");
  assert.equal(pickLocale(undefined, "zh-TW"), "zh");
});

test("once zh-Hant is translated, browsers in Taiwan, Hong Kong and Macau or with zh-Hant get Traditional Chinese", () => {
  withAutoDetect(true, () => {
    for (const header of TRADITIONAL_HEADERS) assert.equal(pickLocale(undefined, header), "zh-Hant", header);
    assert.equal(pickLocale(undefined, "zh-CN,zh-TW;q=0.9"), "zh");
    assert.equal(pickLocale("zh", "zh-TW"), "zh");
  });
});

test("browser detection respects the fork's enabled languages", () => {
  const before = process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES;
  try {
    process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES = "";
    withAutoDetect(true, () => {
      assert.equal(pickLocale("zh-Hant", "zh-TW"), "ja");
      assert.equal(pickLocale(undefined, "zh-TW,en;q=0.8"), "en");
    });
    process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES = "zh";
    withAutoDetect(true, () => assert.equal(pickLocale(undefined, "zh-TW"), "zh"));
    process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES = "zh-Hant";
    withAutoDetect(false, () => {
      assert.equal(pickLocale(undefined, "zh-TW"), "ja");
      assert.equal(pickLocale("zh-Hant", "zh-TW"), "zh-Hant");
    });
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES;
    else process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES = before;
  }
});

test("the build switches detection on only for a complete catalogue, and vite.config.ts bakes it in", () => {
  const catalog = (share: number) => Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`Text ${i}`, i < share ? `文字 ${i}` : ""]));
  assert.equal(zhHantCatalogComplete({}), false);
  assert.equal(zhHantCatalogComplete(catalog(0)), false);
  assert.equal(zhHantCatalogComplete(catalog(Math.ceil(ZH_HANT_AUTO_SHARE * 100) - 1)), false);
  assert.equal(zhHantCatalogComplete(catalog(Math.ceil(ZH_HANT_AUTO_SHARE * 100))), true);
  assert.equal(zhHantCatalogComplete(catalog(100)), true);
  assert.equal(zhHantCatalogComplete({ a: "  ", b: "" }), false);
  // The real catalogue decides the build's answer.
  const current = zhHantCatalogComplete(JSON.parse(readFileSync("locales/zh-Hant.json", "utf8")));
  const flag = execFileSync(process.execPath, [
    "--import", "tsx", "--input-type=module", "-e",
    'const c = (await import("./vite.config.ts")).default; process.stdout.write((c.default ?? c).define["process.env.FLOWPLAN_ZH_HANT_AUTO"]);',
  ], { encoding: "utf8", env: { ...process.env, GIT_COMMIT: "test" } });
  assert.equal(JSON.parse(flag), current ? "1" : "");
});

test("Simplified Chinese stays for zh, zh-CN, zh-SG and zh-Hans", () => {
  for (const header of ["zh", "zh-CN", "zh-SG", "zh-Hans", "zh-Hans-CN", "zh-Hans-TW", "zh-CN,zh-TW;q=0.9"])
    assert.equal(pickLocale(undefined, header), "zh", header);
});

test("other languages and choices are unchanged", () => {
  assert.equal(pickLocale(undefined, "en-US"), "en-US");
  assert.equal(pickLocale(undefined, "en-GB"), "en");
  assert.equal(pickLocale(undefined, "de-DE,zh-TW;q=0.8"), "de");
  // A choice (cookie or profile) wins over the browser.
  assert.equal(pickLocale("zh", "zh-TW"), "zh");
  assert.ok(isLocale("zh-Hant"));
  assert.ok(!isLocale("zh-hant") && !isLocale("zh-TW"));
});

test("zh-Hant is a language of its own, regional variants share their base", () => {
  assert.equal(textLocale("zh-Hant"), "zh-Hant");
  assert.equal(textLocale("zh"), "zh");
  assert.equal(textLocale("en-US"), "en");
  assert.equal(textLanguage("zh-Hant-TW"), "zh-Hant");
  assert.equal(textLanguage("zh-hant"), "zh-Hant");
  assert.equal(textLanguage("zh-TW"), "zh");
  assert.equal(textLanguage("fr-CA"), "fr");
  assert.equal(LANGUAGES["zh-Hant"].name, "繁體中文");
  assert.equal(localeTag("zh-Hant"), "zh-Hant-TW");
  assert.equal(weekStart("zh-Hant"), "monday");
  // Dates and numbers in Traditional script.
  const day = new Date(Date.UTC(2026, 11, 11, 12));
  assert.match(day.toLocaleDateString(localeTag("zh-Hant"), { weekday: "long", timeZone: "UTC" }), /星期五/);
  // The docs, release notes and AI features have no Traditional Chinese yet: English, never Simplified.
  assert.equal(docsLanguage("zh-Hant"), "en");
  assert.equal(aiLocale("zh-Hant"), "en");
  assert.equal(aiLocale("zh"), "zh");
  assert.equal(aiLocale("en-US"), "en");
  const item = { de: "Neu", en: "New", zh: "新" };
  assert.equal(noteText(item, "zh-Hant"), "New");
  assert.equal(noteText(item, "zh"), "新");
});

test("its catalogue lists every text; missing translations show in English, never Simplified", async () => {
  const english = Object.keys(JSON.parse(readFileSync("locales/en.json", "utf8")));
  const catalog = z.record(z.string(), z.string()).parse(JSON.parse(readFileSync("locales/zh-Hant.json", "utf8")));
  assert.deepEqual(Object.keys(catalog), english, "pnpm run i18n keeps locales/zh-Hant.json in step");
  // Its own catalogue, loaded under its own name – not the Simplified one.
  const loaded = await ensureCatalog("zh-Hant");
  assert.ok(loaded && registeredCatalog("zh-Hant") === loaded);
  assert.notEqual(loaded, await ensureCatalog("zh"));
  assert.equal(await ensureCatalog("zh-Hant-TW"), loaded);
  const simplified = translate("zh")("Anmelden", "Sign in");
  assert.notEqual(simplified, "Sign in");
  // Untranslated: English.
  registerCatalog("zh-Hant", { ...loaded, "Sign in": "", "Open||status": "" });
  const t = translate("zh-Hant");
  assert.equal(t("Anmelden", "Sign in"), "Sign in");
  assert.equal(t("Offen", "Open||status"), "Open");
  // Translated: its own text.
  registerCatalog("zh-Hant", { ...loaded, "Sign in": "登入", "Group {0}": "群組 {0}" });
  assert.equal(translate("zh-Hant")("Anmelden", "Sign in"), "登入");
  assert.equal(translate("zh-Hant")("Gruppe Rot", "Group Rot"), "群組 Rot");
  assert.equal(translate("zh")("Anmelden", "Sign in"), simplified);
  // Server messages follow the same fallback.
  registerCatalog("zh-Hant", loaded);
  const { localizedMessage } = await import("../modules/i18n/i18n-errors");
  assert.equal(localizedMessage("Seite nicht gefunden.", "zh-Hant"), catalog["Page not found."] || "Page not found.");
});
