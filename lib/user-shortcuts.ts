// A person's own keyboard shortcuts (lib/keymap.ts): stored per user, only
// the actions that differ from the defaults. Sent along with the bootstrap,
// changed with the command `shortcuts.save`.
import { z } from "zod";
import { one, run, sql } from "./db";
import { HttpError } from "./auth";
import { ALL_SHORTCUTS, cleanOverrides, MAX_COMBOS, normalizeFor, type AnyShortcut, type KeymapOverrides } from "./keymap";
import type { Identity } from "./types";

export async function userShortcuts(user: Pick<Identity, "id">): Promise<KeymapOverrides> {
  const row = await one<{ bindings: string }>("SELECT bindings FROM user_shortcuts WHERE user_id=?", user.id);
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
  // A digit chord (lib/keymap.ts DIGIT_ACTIONS) needs Ctrl, ⌘ or Alt.
  for (const [action, list] of [...Object.entries(b.bindings ?? {}), ...Object.entries(b.set ?? {})])
    if (list?.some((c) => !normalizeFor(action as AnyShortcut, c))) throw new HttpError(400, "Ungültige Eingabe.");
  let whole: Record<string, unknown> | undefined = b.bindings;
  if (b.set) {
    // The person's row locked (PostgreSQL): two merges at once do not both
    // start from the same set.
    await one(`SELECT id FROM users WHERE id=?${sql.forUpdate()}`, user.id);
    const now: Record<string, unknown> = { ...(await userShortcuts(user)) };
    for (const [action, value] of Object.entries(b.set)) {
      if (value === null) delete now[action];
      else if (value) now[action] = value;
    }
    whole = now;
  }
  const bindings = cleanOverrides(whole);
  if (!Object.keys(bindings).length) await run("DELETE FROM user_shortcuts WHERE user_id=?", user.id);
  else
    await run(
      `INSERT INTO user_shortcuts(user_id,bindings,updated_at) VALUES(?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET bindings=excluded.bindings,updated_at=excluded.updated_at`,
      user.id,
      JSON.stringify(bindings),
      Date.now(),
    );
  return { bindings };
}
