// The person's "Textgröße" (#857, lib/text-size-pref.ts), kept in
// users.text_size (NULL: never chosen, the default – normal – applies).
import { one, run } from "./db";
import { DEFAULT_TEXT_SIZE, textSizeOf, textSizeSchema } from "./text-size-pref";
import type { Identity } from "./types";

export async function userTextSize(userId: string) {
  return textSizeOf((await one<{ text_size: string | null }>("SELECT text_size FROM users WHERE id=?", userId))?.text_size);
}
export async function setUserTextSize(user: Identity, input: unknown) {
  const textSize = textSizeSchema.parse(input);
  await run("UPDATE users SET text_size=? WHERE id=?", textSize === DEFAULT_TEXT_SIZE ? null : textSize, user.id);
  return { textSize };
}
