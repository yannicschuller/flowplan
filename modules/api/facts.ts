// Numbers about Flowplan that the website and the documentation quote –
// "ten views", "23 property types", "three languages". They are counted
// here from the code itself, so the texts never drift from what the app
// does. `pnpm run facts` writes them to facts.json in the repository root
// (scripts/facts.mjs); the two sites read that file at build time and
// tests/facts.test.ts fails when it is out of date.
import { field, view } from "@/modules/databases/database-schema";
import { surveyTypes } from "@/modules/database-model/survey";
import { LANGUAGES, LOCALES, textLocale } from "@/modules/i18n/i18n";
import { CALLOUT_TYPES } from "@/modules/document-model/document-schema";
import { templateKeys } from "@/modules/templates/template-catalog";
import { templateCategoryIds } from "@/modules/platform/template-categories";
import type { FieldType, View } from "@/modules/shared/types";
import type { MarkdownExportOptions } from "@/modules/import-export/markdown-export";

// `true` only when the list and the union name the same members, so a new
// member of either side fails the type check until both agree.
type Same<List extends readonly string[], Union extends string> = [
  Exclude<Union, List[number]>,
] extends [never]
  ? [Exclude<List[number], Union>] extends [never]
    ? true
    : never
  : never;

// The view and property types come from the validation schema, which the
// types in modules/shared/types.ts must match.
export const viewTypes = view.shape.type.options;
export const fieldTypes = field.shape.type.options;
// Formats of the export menu (modules/import-export/markdown-export.ts).
export const exportFormats = ["markdown", "zip"] as const;
[true, true, true] satisfies [
  Same<typeof viewTypes, View["type"]>,
  Same<typeof fieldTypes, FieldType>,
  Same<typeof exportFormats, MarkdownExportOptions["format"]>,
];

export type Facts = Awaited<ReturnType<typeof facts>>;
export function facts() {
  // The languages offered (English and Japanese), not every catalogue.
  const languages = LOCALES;
  const names: Partial<Record<keyof typeof LANGUAGES, string>> = Object.fromEntries(
    languages.map((code) => [code, LANGUAGES[code].name]),
  );
  return {
    views: viewTypes.length,
    fieldTypes: fieldTypes.length,
    questionTypes: surveyTypes.length,
    // Text languages: English (US) shares the English texts (#151).
    languages: new Set(languages.map((code) => textLocale(code))).size,
    calloutTypes: CALLOUT_TYPES.length,
    exportFormats: exportFormats.length,
    templates: templateKeys.length,
    templateCategories: templateCategoryIds.length,
    names: {
      views: [...viewTypes],
      fieldTypes: [...fieldTypes],
      questionTypes: [...surveyTypes],
      languages: names,
      calloutTypes: [...CALLOUT_TYPES],
      exportFormats: [...exportFormats],
      templateCategories: [...templateCategoryIds],
    },
  };
}
// The file content of facts.json: stable key order, two-space indent.
export const factsJson = () => JSON.stringify(facts(), null, 2) + "\n";
