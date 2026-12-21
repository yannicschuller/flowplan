// The person's "Ecken" (#1374, modules/shared/corners-pref.ts), kept in users.corners
// (NULL: never chosen or the default – medium – applies).
import { one, run } from "@/modules/platform/db";
import { cornersOf, cornersSchema, DEFAULT_CORNERS } from "@/modules/shared/corners-pref";
import type { Identity } from "@/modules/shared/types";

export async function userCorners(userId: string) {
  return cornersOf((await one<{ corners: string | null }>("SELECT corners FROM users WHERE id=?", userId))?.corners);
}
export async function setUserCorners(user: Identity, input: unknown) {
  const corners = cornersSchema.parse(input);
  await run("UPDATE users SET corners=? WHERE id=?", corners === DEFAULT_CORNERS ? null : corners, user.id);
  return { corners };
}
