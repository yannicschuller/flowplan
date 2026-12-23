// The Marketplace packages an administrator blocked, kept beside the installed
// Flowlets: modules/marketplace/flowlet-marketplace.ts refuses to install one,
// modules/flowlets/flowlets.ts (blockFlowlet) blocks and unblocks them.
import { z } from "zod";
import { all, lockFor, one, run, transaction } from "@/modules/platform/db";
import { flowletOrigin } from "./flowlet-signature";

export const BLOCKED_KEY = "flowletBlockedPackages";
export async function blockedPackages(): Promise<string[]> {
  const row = await one<{ value: string }>("SELECT value FROM instance_settings WHERE key=?", BLOCKED_KEY);
  return row ? z.array(z.string()).parse(JSON.parse(row.value)) : [];
}
// An administrator blocks or unblocks a Flowlet (modules/flowlets/flowlets.ts
// blockFlowlet): one from the Marketplace everywhere at once.
export async function blockPackageOf(pluginId: string, blocked: boolean) {
  await transaction(async () => {
    await lockFor(BLOCKED_KEY);
    const origin = flowletOrigin((await one<{ marketplace: string | null }>("SELECT marketplace FROM plugins WHERE id=?", pluginId))?.marketplace);
    if (!origin) return;
    const list = new Set(await blockedPackages());
    if (blocked) list.add(origin.slug);
    else list.delete(origin.slug);
    await run("INSERT INTO instance_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", BLOCKED_KEY, JSON.stringify([...list].sort()));
    for (const other of await all<{ id: string; marketplace: string | null }>("SELECT id,marketplace FROM plugins WHERE kind='bundle' AND marketplace IS NOT NULL"))
      if (flowletOrigin(other.marketplace)?.slug === origin.slug) await run("UPDATE plugins SET blocked=? WHERE id=?", blocked ? 1 : 0, other.id);
  });
}
