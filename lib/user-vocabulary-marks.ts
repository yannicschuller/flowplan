// The person's "Vokabular markieren" (#1799, lib/vocabulary.ts), kept in
// users.vocabulary_marks (NULL: never chosen, the default – on – applies).
import { one, run } from "./db";
import { vocabularyMarksOf, vocabularyMarksSchema } from "./vocabulary";
import type { Identity } from "./types";

export async function userVocabularyMarks(userId: string) {
  return vocabularyMarksOf((await one<{ vocabulary_marks: number | null }>("SELECT vocabulary_marks FROM users WHERE id=?", userId))?.vocabulary_marks);
}
export async function setUserVocabularyMarks(user: Identity, input: unknown) {
  const vocabularyMarks = vocabularyMarksSchema.parse(input);
  await run("UPDATE users SET vocabulary_marks=? WHERE id=?", vocabularyMarks ? 1 : 0, user.id);
  return { vocabularyMarks };
}
