// The person's "Symbole unten in der Seitenleiste" (#589,
// lib/sidebar-tools-pref.ts), kept in users.sidebar_tools as JSON (NULL:
// never chosen or every symbol shown again).
import { z } from "zod";
import { one, run, sql } from "./db";
import { applyListDelta } from "./list-delta";
import { hiddenSidebarToolsOf, hiddenSidebarToolsSchema, SIDEBAR_TOOL_IDS } from "./sidebar-tools-pref";
import type { Identity } from "./types";

export async function userHiddenSidebarTools(userId: string) {
  return hiddenSidebarToolsOf((await one<{ sidebar_tools: string | null }>("SELECT sidebar_tools FROM users WHERE id=?", userId))?.sidebar_tools);
}
// `hidden`: the whole list (older clients); `hide` / `show`: only what
// changed (#945), merged into the list as it is stored now – a tab no
// longer writes back a list another tab or app changed meanwhile.
const toolIds = z.array(z.enum(SIDEBAR_TOOL_IDS)).max(SIDEBAR_TOOL_IDS.length * 2);
export const sidebarToolsDeltaSchema = z.object({ hide: toolIds.optional(), show: toolIds.optional() });
export async function setUserHiddenSidebarTools(user: Identity, input: { hidden?: unknown; hide?: unknown; show?: unknown }) {
  let hidden;
  if (input.hide !== undefined || input.show !== undefined) {
    const delta = sidebarToolsDeltaSchema.parse({ hide: input.hide, show: input.show });
    const now = (await one<{ sidebar_tools: string | null }>(`SELECT sidebar_tools FROM users WHERE id=?${sql.forUpdate()}`, user.id))?.sidebar_tools;
    hidden = hiddenSidebarToolsOf(applyListDelta(hiddenSidebarToolsOf(now), delta));
  } else hidden = hiddenSidebarToolsOf(hiddenSidebarToolsSchema.parse(input.hidden));
  await run("UPDATE users SET sidebar_tools=? WHERE id=?", hidden.length ? JSON.stringify(hidden) : null, user.id);
  return { hidden };
}
