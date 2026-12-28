// The settings of a vocabulary (#1799, modules/document-model/vocabulary.ts):
// here because the settings of a database hold them
// (modules/shared/database-settings-schema.ts).
import { z } from "zod";
import { OPTION_COLORS } from "./option-colors";
import { DEFAULT_VOCABULARY_STYLE, VOCABULARY_STYLES } from "./vocabulary-mark";

export const vocabularySchema = z.object({
  style: z.enum(VOCABULARY_STYLES).default(DEFAULT_VOCABULARY_STYLE),
  // One of the option colours; none: the quiet grey of secondary text.
  color: z.enum(OPTION_COLORS).optional(),
  // A select property whose option colour a term takes instead.
  colorField: z.string().min(1).max(500).optional(),
});
export type VocabularySettings = z.infer<typeof vocabularySchema>;
