// The marks of vocabulary terms (#1799, lib/vocabulary.ts) without the
// settings' schema: what the editor, whiteboards and read-only documents
// load. Client-safe and free of imports at run time.
import type { OptionColor } from "./option-colors";

export const VOCABULARY_LIMITS = {
  // Terms (records) a workspace's vocabularies mark, over all of them.
  terms: 5000,
  // Characters of a title or alias, at least and at most.
  min: 2,
  max: 100,
  // Marks in one document; the rest of a longer one stays plain.
  marks: 5000,
  // Top-level blocks of an explanation the card shows.
  blocks: 20,
  // Spaces chosen for one vocabulary.
  spaces: 200,
} as const;

export const VOCABULARY_STYLES = ["background", "solid", "dashed", "dotted", "wavy"] as const;
export type VocabularyStyle = (typeof VOCABULARY_STYLES)[number];
// Calm by default: a thin dotted line.
export const DEFAULT_VOCABULARY_STYLE: VocabularyStyle = "dotted";

// ---- GET /api/vocabulary ----
// `names`: the title, then the aliases. `untitled`: the title cannot be marked
// (too short, too long) and is left out, so all of them are aliases.
export type VocabularyTerm = { id: string; names: string[]; untitled?: true; color?: OptionColor };
export type VocabularyList = {
  id: string;
  title: string;
  style: VocabularyStyle;
  color?: OptionColor;
  // Every name is also marked with an "s" at the end (#1965).
  plural?: true;
  // The person may add terms.
  add?: true;
  // The title property new terms are written to.
  field: string;
  // The text property an explanation written while adding goes to: the
  // first one everyone may read and the person may write.
  text?: string;
  // Marked only in texts of these spaces (#1879), sub-spaces included:
  // those of them the person can see. Absent: in the whole workspace.
  spaces?: string[];
  terms: VocabularyTerm[];
};
export type VocabularyAnswer = { vocabularies: VocabularyList[]; truncated?: true };
// GET /api/vocabulary/{pageId}/{rowId}
export type VocabularyExplanation = {
  pageId: string;
  rowId: string;
  title: string;
  aliases: string[];
  vocabulary: string;
  // Sanitised read-only HTML of the record's content, else the first text
  // property (inline Markdown), else nothing.
  html?: string;
  text?: string;
  truncated?: true;
};

// ---- The mark ----
export const VOCABULARY_ATTRIBUTE = "data-vocabulary";
export const vocabularyKey = (pageId: string, rowId: string) => `${pageId}:${rowId}`;
export const vocabularyClass = (style: VocabularyStyle, color?: OptionColor) => `vocabulary-mark vocabulary-${style}${color ? ` opt-${color}` : ""}`;
// Text copied from a read-only page brings the marks along (and the browser
// writes their look into it as styles): pasting takes them out.
export function withoutVocabularyMarks(html: string): string {
  if (!html.includes(VOCABULARY_ATTRIBUTE) || typeof DOMParser === "undefined") return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const mark of doc.querySelectorAll(`[${VOCABULARY_ATTRIBUTE}]`)) mark.replaceWith(...mark.childNodes);
  return doc.body.innerHTML;
}
