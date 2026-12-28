// The person's "Vokabular markieren" (#1799, modules/document-model/vocabulary.ts), kept in
// users.vocabulary_marks (NULL: never chosen, the default – on – applies).
import { one, run } from "@/modules/platform/db";
import { vocabularyMarksOf, vocabularyMarksSchema } from "@/modules/document-model/vocabulary";
import type { Identity } from "@/modules/shared/types";

export async function userVocabularyMarks(userId: string) {
  return vocabularyMarksOf((await one<{ vocabulary_marks: number | null }>("SELECT vocabulary_marks FROM users WHERE id=?", userId))?.vocabulary_marks);
}
export async function setUserVocabularyMarks(user: Identity, input: Parameters<typeof vocabularyMarksSchema.parse>[0]) {
  const vocabularyMarks = vocabularyMarksSchema.parse(input);
  await run("UPDATE users SET vocabulary_marks=? WHERE id=?", vocabularyMarks ? 1 : 0, user.id);
  return { vocabularyMarks };
}
