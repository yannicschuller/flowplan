// Vocabularies (#1799): a database becomes one through a switch in its
// settings (`settings.vocabulary`, modules/database-model/database-settings-schema.ts). Each
// of its records is a term: the title and its aliases (modules/shared/aliases.ts); the
// record's content explains it – where it is empty, its first text
// property. Wherever a term stands in a document, a record's content or on
// a whiteboard it is marked, and hovering or tapping it shows the
// explanation.
//
// The marks are display only: decorations of the editor
// (modules/vocabulary/ui/vocabulary-plugin.ts), spans around text in read-only documents
// (modules/vocabulary/ui/vocabulary-dom.ts) and in the text of whiteboard elements
// (modules/whiteboards/ui/rich-text.tsx). Nothing is ever written into a
// document or board, so collaboration, history, search and exports know
// nothing of them.
//
// Client-safe: the settings; the shape of GET /api/vocabulary and the class
// names are in modules/shared/vocabulary-mark.ts. What a person may see: modules/vocabulary/vocabulary-server.ts.
import { z } from "zod";
import { mentionColorField, mentionColorOf } from "./mention-colors";
import type { Field } from "@/modules/shared/types";
import { vocabularySchema, type VocabularySettings } from "@/modules/shared/vocabulary-schema";

export * from "@/modules/shared/vocabulary-mark";
export { vocabularySchema, type VocabularySettings } from "@/modules/shared/vocabulary-schema";

// The property terms are coloured by, or undefined: none chosen, or the
// chosen one is gone or no longer a select.
export const vocabularyColorField = (fields: readonly Field[], settings: Pick<VocabularySettings, "colorField"> | undefined) =>
  mentionColorField(fields, { mentionColor: settings?.colorField });
export const vocabularyColorOf = mentionColorOf;

// The settings a template brings, for the properties it is applied to:
// undefined when they are none, without a colour property that is gone.
export function fittingVocabulary(raw: Parameters<typeof vocabularySchema.safeParse>[0], fields: readonly Field[]): VocabularySettings | undefined {
  const parsed = vocabularySchema.safeParse(raw);
  if (raw === undefined || !parsed.success) return undefined;
  const { colorField, ...rest } = parsed.data;
  return colorField && vocabularyColorField(fields, parsed.data) ? { ...rest, colorField } : rest;
}

// ---- The personal switch ----
// "Vokabular markieren" (Settings → Appearance & language): stored per
// person (users.vocabulary_marks: NULL = on, 0 = off, 1 = on).
export const vocabularyMarksSchema = z.boolean();
export const vocabularyMarksOf = (value: Parameters<typeof vocabularyMarksSchema.safeParse>[0]) => !(value === false || value === 0 || value === "0");
