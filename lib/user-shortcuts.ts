// A person's own keyboard shortcuts (lib/keymap.ts): stored per user, only
// the actions that differ from the defaults, and beside them whether the
// shortcuts of a single key are switched off (`singleKeys: false`, #2033).
// Sent along with the bootstrap, changed with the command `shortcuts.save`.
import { z } from "zod";
import { one, run, sql } from "./db";
import { HttpError } from "./auth";
import { ALL_SHORTCUTS, cleanOverrides, MAX_COMBOS, normalizeFor, type AnyShortcut, type KeymapOverrides } from "./keymap";
import type { Identity } from "./types";

export type UserShortcuts = { bindings: KeymapOverrides; singleKeys: boolean };
export async function userShortcuts(user: Pick<Identity, "id">): Promise<UserShortcuts> {
  const row = await one<{ bindings: string }>("SELECT bindings FROM user_shortcuts WHERE user_id=?", user.id);
  try {
    const stored = JSON.parse(row?.bindings ?? "{}");
    return { bindings: cleanOverrides(stored), singleKeys: stored?.singleKeys !== false };
  } catch {
    return { bindings: {}, singleKeys: true };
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
    // "Kürzel aus einer Taste": left as it is when missing, also by {}.
    singleKeys: z.boolean().optional(),
  })
  .refine((b) => (b.bindings === undefined ? b.set !== undefined || b.singleKeys !== undefined : b.set === undefined), "Either bindings or set.");

export async function saveShortcuts(user: Identity, body: unknown): Promise<UserShortcuts> {
  const b = input.parse(body);
  // A digit chord (lib/keymap.ts DIGIT_ACTIONS) needs Ctrl, ⌘ or Alt.
  for (const [action, list] of [...Object.entries(b.bindings ?? {}), ...Object.entries(b.set ?? {})])
    if (list?.some((c) => !normalizeFor(action as AnyShortcut, c))) throw new HttpError(400, "Ungültige Eingabe.");
  // The person's row locked (PostgreSQL): two merges at once do not both
  // start from the same set.
  await one(`SELECT id FROM users WHERE id=?${sql.forUpdate()}`, user.id);
  const now = await userShortcuts(user);
  const whole: Record<string, unknown> = { ...(b.bindings ?? now.bindings) };
  for (const [action, value] of Object.entries(b.set ?? {})) {
    if (value === null) delete whole[action];
    else if (value) whole[action] = value;
  }
  const bindings = cleanOverrides(whole),
    singleKeys = b.singleKeys ?? now.singleKeys;
  if (singleKeys && !Object.keys(bindings).length) await run("DELETE FROM user_shortcuts WHERE user_id=?", user.id);
  else
    await run(
      `INSERT INTO user_shortcuts(user_id,bindings,updated_at) VALUES(?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET bindings=excluded.bindings,updated_at=excluded.updated_at`,
      user.id,
      JSON.stringify(singleKeys ? bindings : { ...bindings, singleKeys }),
      Date.now(),
    );
  return { bindings, singleKeys };
}
