// Views from templates and new databases are called as in the view picker
// (#1590): no English type name where German has its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { templateCatalog } from "../lib/template-catalog";
import { databaseKinds, databaseSetup } from "../lib/database-setup";
import type { Locale } from "../lib/i18n";
import type { View } from "../lib/types";

// The picker's own table (components/database-view.tsx viewTypeNames).
const source = readFileSync(new URL("../components/database-view.tsx", import.meta.url), "utf8");
const table = /const viewTypeNames[^=]*= \{([\s\S]*?)\n\};/.exec(source)![1];
const picker = new Map([...table.matchAll(/^ {2}(\w+): \["([^"]+)", "([^"]+)"\]/gm)].map((m) => [m[1], { de: m[2], en: m[3] }]));

test("German templates name a view's type as the view picker does", () => {
  assert.equal(picker.get("timeline")?.de, "Zeitleiste");
  for (const [key, template] of Object.entries(templateCatalog)) {
    const views = [...(template.views ?? []), ...(template.pages ?? []).flatMap((p) => p.views ?? [])] as View[];
    for (const view of views) {
      const names = picker.get(view.type)!;
      if (view.name === names.en) assert.equal(view.name, names.de, `${key}: ${view.name}`);
    }
  }
});

test("a new database's views carry the picker's names in every language", () => {
  for (const locale of ["de", "en", "es", "fr", "pl", "pt", "pt-BR", "ru", "hi", "ko", "zh"] as Locale[]) {
    const catalog = locale === "de" || locale === "en" ? {} : (JSON.parse(readFileSync(new URL(`../locales/${locale}.json`, import.meta.url), "utf8")) as Record<string, string>);
    const t = (de: string, en: string) => (locale === "de" ? de : catalog[en] || en.split("||")[0]);
    for (const kind of databaseKinds)
      for (const view of databaseSetup(kind, t).views) {
        const names = picker.get(view.type)!;
        if (view.name === names.de || view.name === names.en) assert.equal(view.name, t(names.de, names.en), `${locale} ${kind}: ${view.name}`);
      }
  }
});
