// The person's "Kalenderwochen" (#1904, lib/week-numbers-pref.ts), kept in
// users.week_numbers (NULL: never chosen, the default, off, applies).
import { one, run } from "./db";
import type { Identity } from "./types";
import { weekNumbersOf, weekNumbersSchema } from "./week-numbers-pref";

export async function userWeekNumbers(userId: string) {
  return weekNumbersOf((await one<{ week_numbers: number | null }>("SELECT week_numbers FROM users WHERE id=?", userId))?.week_numbers);
}
export async function setUserWeekNumbers(user: Identity, input: unknown) {
  const weekNumbers = weekNumbersSchema.parse(input);
  await run("UPDATE users SET week_numbers=? WHERE id=?", weekNumbers ? 1 : 0, user.id);
  return { weekNumbers };
}
