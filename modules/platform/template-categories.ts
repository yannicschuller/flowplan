// Fixed categories for the template gallery ("" = uncategorised).
export const templateCategories = {
  projects: "Projekte",
  meetings: "Meetings",
  knowledge: "Wissen & Dokumentation",
  planning: "Planung & Ziele",
  personal: "Persönlich",
  other: "Sonstiges",
} as const;
export type TemplateCategory = keyof typeof templateCategories | "";
type CategoryId = keyof typeof templateCategories;
function categoryIds(): [CategoryId, ...CategoryId[]] {
  const ids = Object.keys(templateCategories).filter((key): key is CategoryId => Object.hasOwn(templateCategories, key));
  if (!ids.length) throw new Error("Missing template categories");
  return [ids[0], ...ids.slice(1)];
}
export const templateCategoryIds = categoryIds();
// The categories in the reader's language: pass the component's t (or
// translate(locale) on the server).
type T = (de: string, en: string) => string;
export const templateCategoryLabels = (t: T) => ({
  projects: t("Projekte", "Projects"),
  meetings: t("Meetings", "Meetings"),
  knowledge: t("Wissen & Dokumentation", "Knowledge & documentation"),
  planning: t("Planung & Ziele", "Planning & goals"),
  personal: t("Persönlich", "Personal"),
  other: t("Sonstiges", "Other"),
} satisfies Record<CategoryId, string>);
// What a built-in template makes, for its card: a database, a document, or
// a start page with linked databases below it (#1064, #1065).
export const templateKindLabel = (t: T, template: { kind: string; pages?: readonly unknown[] }): string =>
  template.pages?.length
    ? t(`Startseite und ${template.pages.length} Datenbanken`, `Start page and ${template.pages.length} databases`)
    : template.kind === "database"
      ? t("Datenbank", "Database")
      : t("Dokument", "Document");
