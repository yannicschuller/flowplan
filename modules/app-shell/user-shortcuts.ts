// A person's own keyboard shortcuts (modules/ui/keymap.ts): stored per user, only
// the actions that differ from the defaults. Sent along with the bootstrap,
// changed with the command `shortcuts.save`.
import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { userShortcutsTable } from "@/modules/platform/db-schema/user-shortcuts";
import { HttpError } from "@/modules/platform/http-error";
import { ALL_SHORTCUTS, cleanOverrides, MAX_COMBOS, normalizeFor, type AnyShortcut, type KeymapOverrides } from "@/modules/ui/keymap";
import type { Identity } from "@/modules/shared/types";
import type { JsonValue } from "@/modules/shared/json-value";

export async function userShortcuts(user: Pick<Identity, "id">): Promise<KeymapOverrides> {
  const [row] = await orm.select({ bindings: userShortcutsTable.bindings }).from(userShortcutsTable).where(eq(userShortcutsTable.user_id, user.id)).limit(1);
  if (!row) return {};
  try {
    return cleanOverrides(JSON.parse(row.bindings));
  } catch {
    return {};
  }
}

const combos = z.array(z.string().max(40)).max(MAX_COMBOS);
const input = z
  .object({
    // The whole set of own shortcuts; {} resets everything to the defaults.
    bindings: z.partialRecord(z.enum(ALL_SHORTCUTS as [AnyShortcut, ...AnyShortcut[]]), combos).optional(),
    // Only what changed (#945): per action its combinations, null for its
    // default – merged into the set as it is stored now, so a tab does not
    // write back shortcuts another tab or app changed meanwhile.
    set: z.partialRecord(z.enum(ALL_SHORTCUTS as [AnyShortcut, ...AnyShortcut[]]), combos.nullable()).optional(),
  })
  .refine((b) => (b.bindings === undefined) !== (b.set === undefined), "Either bindings or set.");

export async function saveShortcuts(user: Identity, body: unknown): Promise<{ bindings: KeymapOverrides }> {
  const b = input.parse(body);
  // A digit chord (modules/ui/keymap.ts DIGIT_ACTIONS) needs Ctrl, ⌘ or Alt.
  for (const [action, list] of [...Object.entries(b.bindings ?? {}), ...Object.entries(b.set ?? {})])
    if (list?.some((c) => !normalizeFor(action as AnyShortcut, c))) throw new HttpError(400, "Ungültige Eingabe.");
  let whole: Record<string, JsonValue | undefined> | undefined = b.bindings;
  if (b.set) {
    // The person's row locked (PostgreSQL): two merges at once do not both
    // start from the same set.
    await orm.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, user.id)).for("update");
    const now: Record<string, JsonValue | undefined> = { ...(await userShortcuts(user)) };
    for (const [action, value] of Object.entries(b.set)) {
      if (value === null) delete now[action];
      else if (value) now[action] = value;
    }
    whole = now;
  }
  const bindings = cleanOverrides(whole);
  if (!Object.keys(bindings).length) await orm.delete(userShortcutsTable).where(eq(userShortcutsTable.user_id, user.id));
  else
    await orm
      .insert(userShortcutsTable)
      .values({ user_id: user.id, bindings: JSON.stringify(bindings), updated_at: Date.now() })
      .onConflictDoUpdate({ target: userShortcutsTable.user_id, set: { bindings: sql`excluded.bindings`, updated_at: sql`excluded.updated_at` } });
  return { bindings };
}
