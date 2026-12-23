// Whose rights and which language apply to what a display shows
// (docs/specs/displays.md §1): for its playlist (state.ts), a presentation
// (present.ts) and live notes (notes.ts).
import { languageHours } from "@/modules/shared/clock-pref";
import { isLocale, localeTag, pickLocale, type Locale } from "@/modules/i18n/i18n";
import type { Identity } from "@/modules/shared/types";
import { memberRole } from "@/modules/workspaces/permissions";
import { runnerIdentity } from "@/modules/workflows/runner";
import type { DisplayRow } from "./store";
import type { RenderContext } from "./types";

export function displayLocale(display: Pick<DisplayRow, "lang" | "device_lang">): Locale {
  return isLocale(display.lang) ? display.lang : pickLocale(null, display.device_lang || null);
}
// The person content is shown by, as the background sees them: no session
// (no unlocked journal), no administration, and read rights only – also none
// a running call lends them (modules/workspaces/permissions.ts callShareRole).
export async function sharerIdentity(userId: string | null): Promise<Identity | null> {
  const user = await runnerIdentity(userId);
  return user ? { ...user, apiScope: "read" } : null;
}
export async function renderContext(display: Pick<DisplayRow, "workspace_id" | "zone" | "lang" | "device_lang">, sharedBy: string | null, now: number): Promise<RenderContext | null> {
  const sharer = display.workspace_id ? await sharerIdentity(sharedBy) : null;
  // Whoever left the workspace shows nothing there any more, not even a greeting.
  if (!sharer || !display.workspace_id || !(await memberRole(sharer, display.workspace_id))) return null;
  const lang = displayLocale(display);
  return { sharer, workspaceId: display.workspace_id, lang, zone: display.zone, hour12: languageHours(localeTag(lang)) === 12, now };
}
