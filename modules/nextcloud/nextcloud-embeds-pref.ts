import { z } from "zod";

// "Nextcloud-Einbettungen immer laden" (#1274, Settings → Appearance &
// language → Editor, or the checkbox on an embed's card): whether Nextcloud
// embeds (modules/nextcloud/nextcloud.ts) load right away instead of showing their card
// first. Off by default: loading makes this server fetch the file from the
// Nextcloud server. Stored per person on the server (users.nextcloud_embeds:
// NULL = the default, 0 = off, 1 = on), so the choice follows the person to
// every device. Published pages, exports and print never load on their own,
// nor does a share that asks for a password.
export const DEFAULT_NEXTCLOUD_EMBEDS_AUTO = false;
export const nextcloudEmbedsAutoSchema = z.boolean();

// What a stored value means: only an explicit "on" loads right away.
export function nextcloudEmbedsAutoOf(value: boolean | number | string | null | undefined): boolean {
  return value === true || value === 1 || value === "1";
}
