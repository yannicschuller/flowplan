// The template catalog in the reader's language (same keys in both). The
// options of the templates' databases come with their colours (#868), as
// options created by hand do.
import { americanEnglish } from "@/modules/i18n/american-english.mjs";
import type { Locale } from "@/modules/i18n/i18n";
import { colorOptions } from "@/modules/database-model/option-colors";
import { templateCatalog, type CatalogTemplate } from "./template-catalog";
import { templateCatalogEn } from "./template-catalog-en";

const colored = new Map<Locale, Record<string, CatalogTemplate>>();
const withColors = (catalog: Record<string, CatalogTemplate>) =>
  Object.fromEntries(
    Object.entries(catalog).map(([key, t]) => [
      key,
      {
        ...t,
        ...(!!t.fields && { fields: colorOptions(structuredClone(t.fields)) }),
        // The databases of a template of several pages too.
        ...(!!t.pages && { pages: t.pages.map((p) => ({ ...p, fields: colorOptions(structuredClone(p.fields)) })) }),
      },
    ]),
  );

// "English (US)": the same templates in American spelling. Every text goes
// through the same rule, so an option and the records that use it stay in
// step (optionColors is keyed by the option); ids (one word in lower case)
// stay as they are.
const americanText = (text: string) => (/^[a-z0-9_:@+-]*$/.test(text) ? text : americanEnglish(text));
// Every string of the catalog's JSON, the keys as well.
const american = (catalog: Record<string, CatalogTemplate>): Record<string, CatalogTemplate> =>
  JSON.parse(JSON.stringify(catalog).replace(/"(?:[^"\\]|\\.)*"/g, (quoted) => JSON.stringify(americanText(JSON.parse(quoted)))));

export const catalogFor = (locale: Locale): Record<string, CatalogTemplate> => {
  let catalog = colored.get(locale);
  if (!catalog) colored.set(locale, (catalog = withColors(locale === "de" ? templateCatalog : locale === "en-US" ? american(templateCatalogEn) : templateCatalogEn)));
  return catalog;
};
