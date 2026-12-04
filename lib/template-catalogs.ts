// The template catalog in the reader's language (same keys in both). The
// options of the templates' databases come with their colours (#868), as
// options created by hand do.
import type { Locale } from "./i18n";
import { colorOptions } from "./option-colors";
import { templateCatalog, type CatalogTemplate } from "./template-catalog";
import { templateCatalogEn } from "./template-catalog-en";

const colored = new Map<Locale, Record<string, CatalogTemplate>>();
const withColors = (catalog: Record<string, CatalogTemplate>) =>
  Object.fromEntries(Object.entries(catalog).map(([key, t]) => [key, t.fields ? { ...t, fields: colorOptions(structuredClone(t.fields)) } : t]));

export const catalogFor = (locale: Locale): Record<string, CatalogTemplate> => {
  let catalog = colored.get(locale);
  if (!catalog) colored.set(locale, (catalog = withColors(locale === "de" ? templateCatalog : templateCatalogEn)));
  return catalog;
};
