// Vocabularies (#1799): a database becomes one through a switch in its
// settings (`settings.vocabulary`, lib/database-settings-schema.ts). Each
// of its records is a term: the title and its aliases (lib/aliases.ts); the
// record's content explains it – where it is empty, its first text
// property. Wherever a term stands in a document, a record's content or on
// a whiteboard it is marked, and hovering or tapping it shows the
// explanation.
//
// The marks are display only: decorations of the editor
// (components/vocabulary-plugin.ts), spans around text in read-only documents
// (components/vocabulary-dom.ts) and in the text of whiteboard elements
// (components/whiteboard/rich-text.tsx). Nothing is ever written into a
// document or board, so collaboration, history, search and exports know
// nothing of them.
//
// Client-safe: the settings; the shape of GET /api/vocabulary and the class
// names are in lib/vocabulary-mark.ts. What a person may see: lib/vocabulary-server.ts.
import { z } from "zod";
import { mentionColorField, mentionColorOf } from "./mention-colors";
import { OPTION_COLORS } from "./option-colors";
import type { Field } from "./types";
import { DEFAULT_VOCABULARY_STYLE, VOCABULARY_STYLES } from "./vocabulary-mark";

export * from "./vocabulary-mark";

export const vocabularySchema = z.object({
  style: z.enum(VOCABULARY_STYLES).default(DEFAULT_VOCABULARY_STYLE),
  // One of the option colours; none: the quiet grey of secondary text.
  color: z.enum(OPTION_COLORS).optional(),
  // A select property whose option colour a term takes instead.
  colorField: z.string().min(1).max(500).optional(),
});
export type VocabularySettings = z.infer<typeof vocabularySchema>;

// The property terms are coloured by, or undefined: none chosen, or the
// chosen one is gone or no longer a select.
export const vocabularyColorField = (fields: readonly Field[], settings: Pick<VocabularySettings, "colorField"> | undefined) =>
  mentionColorField(fields, { mentionColor: settings?.colorField });
export const vocabularyColorOf = mentionColorOf;

// The settings a template brings, for the properties it is applied to:
// undefined when they are none, without a colour property that is gone.
export function fittingVocabulary(raw: unknown, fields: readonly Field[]): VocabularySettings | undefined {
  const parsed = vocabularySchema.safeParse(raw);
  if (raw === undefined || !parsed.success) return undefined;
  const { colorField, ...rest } = parsed.data;
  return colorField && vocabularyColorField(fields, parsed.data) ? { ...rest, colorField } : rest;
}

// ---- The personal switch ----
// "Vokabular markieren" (Settings → Appearance & language): stored per
// person (users.vocabulary_marks: NULL = on, 0 = off, 1 = on).
export const vocabularyMarksSchema = z.boolean();
export const vocabularyMarksOf = (value: unknown) => !(value === false || value === 0 || value === "0");
