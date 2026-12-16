// "Verwandte Seiten" and "Verlinkt von" folded below pages (#1201,
// modules/shared/discovery-folds.ts) on the server: users.discovery_folds, changed by
// profile.discoveryFold one panel at a time, read with the bootstrap.
import { z } from "zod";
import { one, run } from "@/modules/platform/db";
import { discoveryFoldSchema, discoveryFoldsOf, NOTHING_FOLDED, sameFolds, type DiscoveryFolds } from "@/modules/shared/discovery-folds";
import type { Identity } from "@/modules/shared/types";

export async function userDiscoveryFolds(userId: string): Promise<DiscoveryFolds> {
  return discoveryFoldsOf((await one<{ discovery_folds: string | null }>("SELECT discovery_folds FROM users WHERE id=?", userId))?.discovery_folds);
}

const input = z.object({ panel: discoveryFoldSchema, collapsed: z.boolean() });

// profile.discoveryFold: { panel: "related" | "backlinks", collapsed } – the
// other panel keeps its choice. Nothing folded is stored as NULL.
export async function setUserDiscoveryFold(user: Identity, body: Parameters<typeof input.parse>[0]): Promise<{ discoveryFolds: DiscoveryFolds }> {
  const b = input.parse(body);
  const folds = { ...(await userDiscoveryFolds(user.id)), [b.panel]: b.collapsed };
  await run("UPDATE users SET discovery_folds=? WHERE id=?", sameFolds(folds, NOTHING_FOLDED) ? null : JSON.stringify(folds), user.id);
  return { discoveryFolds: folds };
}
