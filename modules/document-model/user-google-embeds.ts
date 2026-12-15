// The person's "Google-Einbettungen immer laden" (#1095,
// modules/shared/google-embeds-pref.ts), kept in users.google_embeds (NULL: never
// chosen, the default – show the card first – applies).
import { one, run } from "@/modules/platform/db";
import { googleEmbedsAutoOf, googleEmbedsAutoSchema } from "@/modules/shared/google-embeds-pref";
import type { Identity } from "@/modules/shared/types";

export async function userGoogleEmbedsAuto(userId: string) {
  return googleEmbedsAutoOf((await one<{ google_embeds: number | null }>("SELECT google_embeds FROM users WHERE id=?", userId))?.google_embeds);
}
export async function setUserGoogleEmbedsAuto(user: Identity, input: Parameters<typeof googleEmbedsAutoSchema.parse>[0]) {
  const googleEmbedsAuto = googleEmbedsAutoSchema.parse(input);
  await run("UPDATE users SET google_embeds=? WHERE id=?", googleEmbedsAuto ? 1 : 0, user.id);
  return { googleEmbedsAuto };
}
