// The person's "Nextcloud-Einbettungen immer laden" (#1274,
// modules/nextcloud/nextcloud-embeds-pref.ts), kept in users.nextcloud_embeds (NULL: never
// chosen, the default – show the card first – applies).
import { one, run } from "@/modules/platform/db";
import { nextcloudEmbedsAutoOf, nextcloudEmbedsAutoSchema } from "./nextcloud-embeds-pref";
import type { Identity } from "@/modules/shared/types";

export async function userNextcloudEmbedsAuto(userId: string) {
  return nextcloudEmbedsAutoOf((await one<{ nextcloud_embeds: number | null }>("SELECT nextcloud_embeds FROM users WHERE id=?", userId))?.nextcloud_embeds);
}
export async function setUserNextcloudEmbedsAuto(user: Identity, input: Parameters<typeof nextcloudEmbedsAutoSchema.parse>[0]) {
  const nextcloudEmbedsAuto = nextcloudEmbedsAutoSchema.parse(input);
  await run("UPDATE users SET nextcloud_embeds=? WHERE id=?", nextcloudEmbedsAuto ? 1 : 0, user.id);
  return { nextcloudEmbedsAuto };
}
