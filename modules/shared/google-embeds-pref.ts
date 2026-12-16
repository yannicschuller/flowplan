import { z } from "zod";

// "Google-Einbettungen immer laden" (#1095, Settings → Appearance &
// language → Editor, or the checkbox on an embed's card): whether Google
// embeds (Drive, Docs, Sheets, Slides, Forms, Maps; modules/document-model/embed-providers.ts) load
// right away instead of showing their card first. Off by default: loading
// contacts Google. Stored per person on the server (users.google_embeds:
// NULL = the default, 0 = off, 1 = on), so the choice follows the person to
// every device. Published pages, exports and print never load on their own.
export const DEFAULT_GOOGLE_EMBEDS_AUTO = false;
export const googleEmbedsAutoSchema = z.boolean();

// What a stored value means: only an explicit "on" loads right away.
export function googleEmbedsAutoOf(value: z.JSONType | undefined): boolean {
  return value === true || value === 1 || value === "1";
}
