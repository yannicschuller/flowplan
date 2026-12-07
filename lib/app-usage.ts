// Whether the signed-in person uses the iPhone/Android app or the desktop
// app (#972, lib/open-in-app.ts): the hint for "In der App öffnen" in the
// browser. Read from the account's own live sessions the apps signed in
// with (sessions.app, lib/app-devices.ts) and the user agent they name –
// nothing new is stored, and only the two yes/no answers leave.
import { all } from "./db";
import { appKindOfAgent, type AppUsage } from "./open-in-app";
import type { Identity } from "./types";

export async function appUsage(user: Pick<Identity, "id" | "apiScope">, now = Date.now()): Promise<AppUsage> {
  const usage: AppUsage = { mobile: false, desktop: false };
  if (user.apiScope) return usage;
  const rows = await all<{ agent: string }>("SELECT agent FROM sessions WHERE user_id=? AND app=1 AND expires>?", user.id, now);
  for (const row of rows) {
    const kind = appKindOfAgent(row.agent);
    if (kind) usage[kind] = true;
  }
  return usage;
}
