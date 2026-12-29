// Portuguese in two versions: "pt" is European (pt-PT), "pt-BR" Brazilian –
// a language of its own with its own catalogue, although its tag looks like
// a regional variant ("en-US").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LANGUAGES, LOCALES, aiLocale, docsLanguage, localeTag, pickLocale, shortWeekdays, textLanguage, textLocale, translate, weekStart } from "../lib/i18n";
import { registerCatalog } from "../lib/i18n-catalogs";
import { ensureCatalog } from "../lib/i18n-catalogs-server";
import { defaultTranslateTarget, summaryLanguage } from "../lib/ai/prompts";
import { deviceSpeaks } from "../lib/ai/device";
import { formatDate } from "../lib/workflows/placeholders";

test("Brazilian browsers get pt-BR, every other Portuguese one pt; a choice made before stays", () => {
  for (const header of ["pt-BR", "pt-br", "pt_BR", "pt-BR,pt;q=0.9,en;q=0.8", "en;q=0.5,pt-BR"]) assert.equal(pickLocale(undefined, header), "pt-BR", header);
  for (const header of ["pt", "pt-PT", "pt-AO", "pt-MZ", "pt_PT", "pt-PT,pt-BR;q=0.9"]) assert.equal(pickLocale(undefined, header), "pt", header);
  assert.equal(pickLocale("pt", "pt-BR"), "pt");
  assert.equal(pickLocale("pt-BR", "pt-PT"), "pt-BR");
});

test("pt-BR is a language of its own, next to pt in the list", () => {
  assert.equal(LANGUAGES.pt.name, "Português (Portugal)");
  assert.equal(LANGUAGES["pt-BR"].name, "Português (Brasil)");
  assert.equal(LOCALES.indexOf("pt-BR"), LOCALES.indexOf("pt") + 1);
  assert.equal(textLocale("pt-BR"), "pt-BR");
  assert.equal(textLocale("pt"), "pt");
  for (const [tag, language] of [["pt-br", "pt-BR"], ["pt_BR", "pt-BR"], ["pt-PT", "pt"], ["pt-AO", "pt"]]) assert.equal(textLanguage(tag), language, tag);
  assert.equal(docsLanguage("pt-BR"), "en");
});

test("dates, weekdays and the start of the week are Brazilian", () => {
  assert.equal(localeTag("pt-BR"), "pt-BR");
  assert.equal(weekStart("pt-BR"), "sunday");
  assert.equal(weekStart("pt"), "monday");
  assert.deepEqual(shortWeekdays("pt-BR"), ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"]);
  assert.equal((12345.6).toLocaleString(localeTag("pt-BR")), "12.345,6");
  assert.equal(formatDate("2026-12-11", "MMM", "pt-BR", "UTC"), new Intl.DateTimeFormat("pt-BR", { month: "short", timeZone: "UTC" }).format(Date.UTC(2026, 11, 11)));
});

test("AI features answer Brazilians in Brazilian Portuguese", () => {
  assert.equal(aiLocale("pt-BR"), "pt-BR");
  assert.equal(aiLocale("pt"), "pt");
  const text = "Amanhã nós encontramos a equipe e falamos do plano, mas ainda não está tudo pronto para o cliente.";
  assert.equal(summaryLanguage(text, "pt-BR"), "pt-BR");
  assert.equal(summaryLanguage(text, "de"), "pt");
  assert.equal(defaultTranslateTarget(text, "pt-BR"), "en");
  assert.equal(defaultTranslateTarget("The team meets tomorrow and we talk about the plan.", "pt-BR"), "pt-BR");
  assert.ok(deviceSpeaks({ available: true, languages: ["pt-BR"] }, "pt-BR"));
});

test("its own catalogue with the same texts as every other", async () => {
  const read = (code: string) => JSON.parse(readFileSync(new URL(`../locales/${code}.json`, import.meta.url), "utf8")) as Record<string, string>;
  assert.deepEqual(Object.keys(read("pt-BR")), Object.keys(read("en")));
  const loaded = await ensureCatalog("pt-BR");
  assert.ok(loaded);
  assert.equal(await ensureCatalog("pt-br"), loaded);
  assert.notEqual(loaded, await ensureCatalog("pt"));
  registerCatalog("pt-BR", { ...loaded, "Sign in": "Entrar (BR)" });
  assert.equal(translate("pt-BR")("Anmelden", "Sign in"), "Entrar (BR)");
  assert.notEqual(translate("pt")("Anmelden", "Sign in"), "Entrar (BR)");
  registerCatalog("pt-BR", loaded);
});

test("neither version uses the everyday words of the other", () => {
  const read = (code: string) => JSON.parse(readFileSync(new URL(`../locales/${code}.json`, import.meta.url), "utf8")) as Record<string, string>;
  // Not the search words of settings and commands (all in lower case, both
  // versions help there), nor the example that names a word of each.
  const texts = (code: string) => Object.entries(read(code)).filter(([key]) => key !== key.toLowerCase() && !key.includes("“ficheiro”, not “arquivo”"));
  const word = (words: string) => new RegExp(`(?<![\\p{L}-])(?:${words})(?!\\p{L})`, "iu");
  const mixed = (code: string, words: RegExp) => texts(code).filter(([, text]) => words.test(text)).map(([key, text]) => `${key} → ${text}`);
  assert.deepEqual(mixed("pt", word("usuári[oa]s?|celular(?:es)?|compartilh\\p{L}+|senhas?|equipes?|aplicativos?|gerenci\\p{L}+|você está")), []);
  assert.deepEqual(mixed("pt-BR", word("ficheiros?|utilizador(?:es)?|telemóve(?:l|is)|ecrãs?|palavras?-passe|partilh\\p{L}+|equipas?|encripta\\p{L}+|registos?")), []);
});
