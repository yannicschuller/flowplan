// The database settings a version of a database keeps beside its
// properties, views and records: those that name options (the done rule,
// workflow, automations and the issue sync's status mapping). Restoring
// the version puts them back, so they match the restored options again –
// after a renamed or merged option (#173), as after any other change.
// Sprints, time tracking, the Git connection and the rest of the issue
// sync stay as they are.
import { z } from "zod";
import { one, run } from "@/modules/platform/db";
import { databaseSettings, stampAutomation } from "./database-settings-store";
import { settingsSchema, type DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import { issueSyncConfigSchema } from "@/modules/database-model/issue-sync-config";
import type { Identity } from "@/modules/shared/types";

const syncStatus = issueSyncConfigSchema.pick({ status: true });
const KEPT = ["done", "workflow", "automations"] as const;
type Kept = Pick<DatabaseSettings, (typeof KEPT)[number]>;
type VersionData = { settings?: unknown; issueSyncStatus?: unknown };
const hasSettings = (saved: VersionData["settings"]): saved is { done?: unknown; workflow?: unknown; automations?: unknown } =>
  z.util.isObject(saved) || Array.isArray(saved);

export async function versionSettings(pageId: string) {
  const current = await databaseSettings(pageId);
  const settings: Kept = {};
  for (const key of KEPT) if (current[key] !== undefined) Object.assign(settings, { [key]: current[key] });
  const sync = await one<{ config: string }>("SELECT config FROM issue_sync_maps WHERE page_id=?", pageId);
  // Without a sync, nothing is kept for it (and a restore leaves it alone).
  if (!sync) return { settings };
  try {
    const config: { status?: unknown } = JSON.parse(sync.config);
    return { settings, issueSyncStatus: config.status ?? null };
  } catch {
    return { settings, issueSyncStatus: null };
  }
}

// Versions from before (without `settings`) and imported ones leave the
// settings as they are. A rule that comes back changed acts for the person
// restoring it, as if they had saved it (modules/databases/database-settings.ts).
export async function restoreVersionSettings(user: Identity, pageId: string, data: VersionData) {
  const saved = data.settings;
  if (hasSettings(saved)) {
    const current = await databaseSettings(pageId);
    const next = { ...current };
    for (const key of KEPT) {
      const value = saved[key];
      if (value === undefined) delete next[key];
      else Object.assign(next, { [key]: value });
    }
    const parsed = settingsSchema.safeParse(next);
    if (parsed.success) {
      const previous = new Map((current.automations || []).map((a) => [a.id, a]));
      for (const a of parsed.data.automations || []) stampAutomation(user, a, previous.get(a.id));
      await run("UPDATE databases SET settings=? WHERE page_id=?", JSON.stringify(parsed.data), pageId);
    }
  }
  if (data.issueSyncStatus === undefined) return;
  const sync = await one<{ config: string }>("SELECT config FROM issue_sync_maps WHERE page_id=?", pageId);
  if (!sync) return;
  const status = syncStatus.safeParse({ status: data.issueSyncStatus }).data?.status;
  let config: { status?: { field: string } | null };
  try {
    config = JSON.parse(sync.config);
  } catch {
    return;
  }
  // Only the mapping of the same property: a sync set up on another
  // property since then keeps its own.
  if (!status || !config.status || config.status.field !== status.field) return;
  await run("UPDATE issue_sync_maps SET config=? WHERE page_id=?", JSON.stringify({ ...config, status }), pageId);
}
