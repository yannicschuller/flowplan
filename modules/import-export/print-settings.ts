// Print options on the server (#215, modules/shared/print-options.ts): a person's last
// choice and own print presets in users.print_settings, a workspace's
// presets and its default one in workspaces.print_presets (JSON, NULL =
// none). Workspace presets are delivered to every member and guest in the
// bootstrap and changed by owners only.
import type { JsonValue } from "@/modules/shared/json-value";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { audit, id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { HttpError } from "@/modules/platform/http-error";
import { requireMember } from "@/modules/workspaces/permissions";
import {
  PRINT_PRESET_LIMITS,
  normalizePreset,
  printOptionsOf,
  printOptionsSchema,
  printPresetSchema,
  printPresetsSchema,
  presetsOf,
  type PrintPreset,
  type UserPrintSettings,
  type WorkspacePrintPresets,
} from "@/modules/shared/print-options";
import type { Identity } from "@/modules/shared/types";

const printSettings = z.custom<{ last?: JsonValue; presets?: JsonValue; defaultId?: JsonValue }>(
  (value) => z.util.isObject(value) || Array.isArray(value),
);

const parse = (raw: string | null | undefined) => {
  if (!raw) return null;
  try {
    return printSettings.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
};

export async function userPrintSettings(userId: string): Promise<UserPrintSettings> {
  const [user] = await orm.select({ print_settings: usersTable.print_settings }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  const stored = parse(user?.print_settings);
  return { last: stored?.last ? printOptionsOf(stored.last) : null, presets: presetsOf(stored?.presets) };
}

export async function workspacePrintPresets(workspaceId: string): Promise<WorkspacePrintPresets> {
  const [workspace] = await orm.select({ print_presets: workspacesTable.print_presets }).from(workspacesTable).where(eq(workspacesTable.id, workspaceId)).limit(1);
  const stored = parse(workspace?.print_presets);
  const presets = presetsOf(stored?.presets);
  const defaultId = presets.find((p) => p.id === stored?.defaultId)?.id ?? null;
  return { presets, defaultId };
}

async function setWorkspacePresets(workspaceId: string, stored: string | null) {
  await orm.update(workspacesTable).set({ print_presets: stored }).where(eq(workspacesTable.id, workspaceId));
}

// A list as sent: every preset valid, unique ids (a repeated or missing one
// gets a new id).
function cleanPresets(input: Parameters<typeof printPresetsSchema.parse>[0]): PrintPreset[] {
  if (Array.isArray(input) && input.length > PRINT_PRESET_LIMITS.presets) throw new HttpError(400, "Höchstens 30 Druckvorlagen.");
  const presets = printPresetsSchema.parse(input).map(normalizePreset);
  const seen = new Set<string>();
  for (const preset of presets) {
    if (seen.has(preset.id)) preset.id = id();
    seen.add(preset.id);
  }
  return presets;
}

// The person's own: the last choice (`options`) and/or the whole list of
// their presets. Every signed-in person has their own, guests too; read
// tokens do not write.
export async function setUserPrintSettings(user: Identity, input: { options?: unknown; presets?: unknown }) {
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  const current = await userPrintSettings(user.id);
  const next: UserPrintSettings = {
    last: input.options === undefined ? current.last : input.options === null ? null : printOptionsSchema.parse(input.options),
    presets: input.presets === undefined ? current.presets : cleanPresets(input.presets),
  };
  await orm.update(usersTable).set({ print_settings: next.last || next.presets.length ? JSON.stringify(next) : null }).where(eq(usersTable.id, user.id));
  return next;
}

// Owners replace the workspace's list and its default.
export async function saveWorkspacePrintPresets(user: Identity, workspaceId: string, input: { presets: unknown; defaultId?: unknown }) {
  await requireMember(user, workspaceId, "owner");
  const presets = cleanPresets(input.presets);
  const defaultId = presets.find((p) => p.id === input.defaultId)?.id ?? null;
  await setWorkspacePresets(workspaceId, presets.length ? JSON.stringify({ presets, defaultId }) : null);
  await audit(user.id, "workspace.printPresets", workspaceId, String(presets.length));
  return { presets, defaultId };
}

// ---- Archives (modules/import-export/archive.ts) and the JSON backup ----

// An archive's presets in the workspace it is imported into: only by an
// owner, preset by preset – an invalid one is left out and counted
// (`dropped`). Added to the workspace's own: a name the workspace already
// has keeps the workspace's version; at most PRINT_PRESET_LIMITS.presets
// in all. The default comes along when the workspace has none.
export async function importPrintPresets(user: Identity, workspaceId: string, input: Parameters<typeof printSettings.safeParse>[0]) {
  if (input === undefined || input === null) return { added: 0, dropped: 0 };
  const m = membersTable;
  const [member] = await orm.select({ role: m.role }).from(m).where(and(eq(m.workspace_id, workspaceId), eq(m.user_id, user.id))).limit(1);
  if (member?.role !== "owner") return { added: 0, dropped: 0 };
  const stored = printSettings.safeParse(input).data;
  const list = stored?.presets;
  if (!Array.isArray(list)) return { added: 0, dropped: 1 };
  const current = await workspacePrintPresets(workspaceId);
  const names = new Set(current.presets.map((p) => p.name.toLowerCase()));
  const ids = new Set(current.presets.map((p) => p.id));
  const presets = [...current.presets];
  let defaultId = current.defaultId;
  const wantedDefault = stored?.defaultId;
  let added = 0,
    dropped = 0;
  for (const entry of list) {
    const parsed = printPresetSchema.safeParse(entry);
    if (!parsed.success) {
      dropped++;
      continue;
    }
    const preset = normalizePreset(parsed.data);
    if (names.has(preset.name.toLowerCase())) continue;
    if (presets.length >= PRINT_PRESET_LIMITS.presets) {
      dropped++;
      continue;
    }
    const original = preset.id;
    if (ids.has(preset.id)) preset.id = id();
    names.add(preset.name.toLowerCase());
    ids.add(preset.id);
    presets.push(preset);
    if (!defaultId && wantedDefault === original) defaultId = preset.id;
    added++;
  }
  if (added) await setWorkspacePresets(workspaceId, JSON.stringify({ presets, defaultId }));
  return { added, dropped };
}
