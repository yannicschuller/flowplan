import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-japanese-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, id, one } = await import("../modules/platform/db");
const { CATALOG_LOCALES, DEFAULT_LOCALE, LANGUAGES, LOCALES, docsLanguage, isLocale, localeTag, pickLocale, textLocale, translate } = await import("../modules/i18n/i18n");
const { userLocale, fixedLanguage, setFixedLanguage } = await import("../modules/platform/user-locale");
const { hookConfigSchema } = await import("../modules/notifications/notification-templates");
const { offeredLocalesOnly } = await import("./helpers/offered-locales");
const { ensureCatalog } = await import("../modules/i18n/i18n-catalogs-server");
const { localizedMessage } = await import("../modules/i18n/i18n-errors");
const mail = await import("../modules/notifications/mail");

// The fork's default language is Japanese: whoever names no language Flowplan
// speaks (no profile language, no cookie, no supported browser language, no
// stored preference) gets it; German stays the code's source language.

test("Japanese is offered: its catalogue, ja-JP dates, the English docs", () => {
  assert.equal(DEFAULT_LOCALE, "ja");
  assert.ok(LOCALES.includes("ja") && isLocale("ja"));
  assert.equal(LANGUAGES.ja.name, "日本語");
  assert.equal(localeTag("ja"), "ja-JP");
  assert.equal(textLocale("ja"), "ja");
  assert.equal(docsLanguage("ja"), "en");
});

test("only Japanese and English are offered; every catalogue stays for code and syncs", () =>
  offeredLocalesOnly(() => {
    assert.deepEqual(LOCALES, ["ja", "en", "en-US"]);
    for (const hidden of ["de", "fr", "pl", "pt", "ru", "zh", "zh-Hant"]) {
      assert.equal(isLocale(hidden), false, hidden);
      assert.ok(CATALOG_LOCALES.some((locale) => locale === hidden), `${hidden} keeps its catalogue`);
    }
    assert.equal(docsLanguage("en"), "en");
    for (const hidden of ["de", "fr", "zh"]) assert.equal(docsLanguage(hidden), "en", hidden);
    // German stays the source language of the code.
    assert.equal(translate("de")("Anmelden", "Sign in"), "Anmelden");
  }));

test("a language of the test switch keeps its docs (German browser specs)", () => {
  const saved = process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES;
  process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES = "de";
  try {
    assert.equal(docsLanguage("de"), "de");
    assert.equal(docsLanguage("fr"), "en");
    assert.equal(docsLanguage("ja"), "en");
  } finally {
    if (saved === undefined) delete process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES;
    else process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES = saved;
  }
});

test("no offered language from the reader: Japanese; an offered one is kept", () =>
  offeredLocalesOnly(() => {
    assert.equal(pickLocale(null, null), "ja");
    assert.equal(pickLocale(undefined, ""), "ja");
    assert.equal(pickLocale("xx", "es-ES,it;q=0.9"), "ja");
    assert.equal(pickLocale(undefined, "ja-JP,ja;q=0.9"), "ja");
    assert.equal(pickLocale(undefined, "en-US"), "en-US");
    assert.equal(pickLocale("en", "ja"), "en");
    // A hidden language in the browser or an old cookie counts as none.
    assert.equal(pickLocale(undefined, "de-DE,de;q=0.9"), "ja");
    assert.equal(pickLocale(undefined, "zh-CN,en;q=0.5"), "en");
    assert.equal(pickLocale("zh-Hant", "zh-TW"), "ja");
    assert.equal(pickLocale(undefined, "zh-Hant-HK,en;q=0.5"), "en");
    assert.equal(pickLocale("fr", "ja"), "ja");
    assert.equal(pickLocale("de", "en-GB"), "en");
  }));

test("a missing Japanese or English text shows in English, never German", async () => {
  await ensureCatalog("ja");
  assert.equal(translate("ja")("Ein Text ohne Übersetzung", "A text without a translation"), "A text without a translation");
  assert.equal(translate("en")("Ein Text ohne Übersetzung", "A text without a translation"), "A text without a translation");
  assert.equal(translate("en-US")("Offen", "Open||state"), "Open");
});

test("the Japanese catalogue translates every text, placeholders kept", () => {
  const en = z.record(z.string(), z.string()).parse(JSON.parse(readFileSync(new URL("../locales/en.json", import.meta.url), "utf8")));
  const ja = z.record(z.string(), z.string()).parse(JSON.parse(readFileSync(new URL("../locales/ja.json", import.meta.url), "utf8")));
  const placeholders = (text: string) => (text.match(/\{\d+\}/g) || []).sort().join();
  const missing = Object.keys(en).filter((key) => !ja[key]);
  assert.deepEqual(missing, []);
  const broken = Object.keys(en).filter((key) => placeholders(key) !== placeholders(ja[key]));
  assert.deepEqual(broken, []);
});

test("texts and server messages come out in Japanese", async () => {
  await ensureCatalog("ja");
  assert.equal(translate("ja")("Anmelden", "Sign in"), "ログイン");
  assert.equal(localizedMessage("Seite nicht gefunden.", "ja"), "ページが見つかりません。");
  assert.equal(localizedMessage("Eigenschaft „Status“ wurde nicht gefunden.", "ja"), "プロパティ「Status」が見つかりませんでした。");
});

const account = async (locale: string | null) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,locale) VALUES(?,?,?,?,?)", uid, `local:${uid}`, "Hana", `${uid}@example.test`, locale);
  return uid;
};

test("a person without a stored language gets Japanese; a stored offered one is kept, a hidden one ignored", () =>
  offeredLocalesOnly(async () => {
    assert.equal(await userLocale(await account(null)), "ja");
    assert.equal(await userLocale(await account("tlh")), "ja");
    assert.equal(await userLocale(await account("en")), "en");
    for (const hidden of ["de", "fr", "zh"]) assert.equal(await userLocale(await account(hidden)), "ja", hidden);
    // A profile language no longer offered counts as none (the browser decides) and is not written again.
    const uid = await account("de");
    await run("UPDATE users SET language='de' WHERE id=?", uid);
    assert.equal(await fixedLanguage(uid), null);
    assert.equal(await setFixedLanguage(uid, "fr"), null);
    assert.equal((await one<{ language: string | null }>("SELECT language FROM users WHERE id=?", uid))?.language, null);
    assert.equal(await setFixedLanguage(uid, "en"), "en");
  }));

test("a chat webhook with a stored hidden language speaks Japanese, its other settings kept", () =>
  offeredLocalesOnly(() => {
    const config = hookConfigSchema.parse({ language: "de", digestTime: "07:30" });
    assert.equal(config.language, "ja");
    assert.equal(config.digestTime, "07:30");
    assert.equal(hookConfigSchema.parse({ language: "en-US" }).language, "en-US");
  }));

test("an e-mail to a person without a stored language is in Japanese", async () => {
  process.env.SMTP_HOST = "smtp.example.test";
  process.env.SMTP_FROM = "Flowplan <flowplan@example.test>";
  const sent: { to: string; subject: string; text: string; html: string }[] = [];
  mail.setMailSender(async (m) => {
    sent.push(m);
    return undefined;
  });
  try {
    const uid = await account(null);
    assert.equal(await mail.queueShareMail({ userId: uid, inviter: "Ada", pageId: id(), page: "計画", workspace: "チーム" }), true);
    await mail.flushMailQueue();
    const message = sent.find((m) => m.to === `${uid}@example.test`);
    assert.ok(message, "sent");
    assert.equal(message.subject, "Adaが「計画」をあなたと共有しました");
    assert.match(message.text, /ワークスペース「チーム」/);
    assert.match(message.html, /<html lang="ja">/);
  } finally {
    mail.setMailSender(undefined);
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_FROM;
  }
});
