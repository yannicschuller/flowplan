// Settings → Offline & devices → Displays (#1516): the displays a member
// paired themselves, such as the TV at home. The same core as the
// administration's (admin.ts manageDisplays), narrowed to `own`:
//
// - Signed in in the browser or the app: never an API token, never a demo
//   account; pairing and changing only in workspaces they are a member of,
//   not a guest.
// - Only displays they paired, only office screens: rooms, doors, the room
//   overview and opening one for everybody's presentations are the
//   administration's; whose display it is presents on it themselves. Any
//   other display answers 404.
// - Content with their own rights (checkContent), as for administrators.
// - Switched off (instance setting memberDisplays, or displays altogether)
//   they can still see and remove what they paired.
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import type { Identity } from "@/modules/shared/types";
import { displaysView, manageDisplays, type AdminDisplays, type DisplayScope } from "./admin";

function scopeOf(user: Identity): DisplayScope {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht möglich.");
  if (user.demo) throw new HttpError(403, ct("In der Demo lassen sich keine Displays koppeln.", "Displays can't be paired in the demo."));
  return { user, own: true };
}

export const memberDisplays = async (user: Identity, now = Date.now()): Promise<AdminDisplays> => await displaysView(scopeOf(user), now);
export const memberDisplayAction = async (user: Identity, headers: Headers | null, input: Parameters<typeof manageDisplays>[2], now = Date.now()) => await manageDisplays(scopeOf(user), headers, input, now);
