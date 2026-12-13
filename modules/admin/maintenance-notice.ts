// The scheduled maintenance notice (modules/admin/admin-ops.ts
// Administration → Operations): cut verbatim out of admin-ops.ts so the
// settings file (modules/admin-console/settings-file.ts) need not load all of
// admin-ops; admin-ops.ts imports it back and re-exports it for its
// remaining callers.
import { z } from "zod";
import { audit } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { instanceNoticesChanged } from "@/modules/workspaces/workspace-live";
import { readSetting, writeSetting } from "@/modules/instance/ops-alerts";

/* ---------- Maintenance notice ---------- */

export type MaintenanceNotice = { message: string; start: number; end: number };
const MAINTENANCE_KEY = "maintenance";
export const maintenanceSchema = z
  .object({
    message: z.string().trim().min(1).max(300),
    start: z.number().int().positive(),
    end: z.number().int().positive(),
  })
  .nullable();

export async function storedMaintenance(): Promise<MaintenanceNotice | null> {
  return await readSetting<MaintenanceNotice>(MAINTENANCE_KEY);
}
// Shown to everyone from when it is saved until its end.
export async function maintenanceNotice(now = Date.now()): Promise<MaintenanceNotice | null> {
  const notice = await storedMaintenance();
  return notice && notice.end > now ? notice : null;
}
export async function saveMaintenance(actorId: string, input: Parameters<typeof maintenanceSchema.parse>[0], now = Date.now()) {
  const notice = maintenanceSchema.parse(input);
  if (notice) {
    if (notice.end <= notice.start) throw new HttpError(400, "Das Ende der Wartung muss nach dem Beginn liegen.");
    if (notice.end <= now) throw new HttpError(400, "Das Ende der Wartung liegt in der Vergangenheit.");
  }
  await writeSetting(MAINTENANCE_KEY, notice);
  // Open tabs show or hide the banner now (#515).
  instanceNoticesChanged();
  await audit(actorId, "admin.ops.maintenance", "instance", notice ? `${new Date(notice.start).toISOString()} – ${new Date(notice.end).toISOString()}` : "off");
  return await storedMaintenance();
}
