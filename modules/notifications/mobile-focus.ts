// Focus filters of the iPhone and iPad app (iOS "Focus" → Flowplan filter):
// while a Focus with a Flowplan filter is on, the app may tell the instance
// to hold back the push notifications of the other workspaces on this
// device – or all of them, when the Focus belongs to another profile. The
// notifications stay in the inbox; only the push to this phone is left out
// (modules/notifications/push.ts asks focusSilences before sending). A Focus that is never
// switched off ends by itself after `hours` (default a day): the filter
// fails open. Only small, separate tables, so modules/notifications/push.ts can import this
// file without the rest of the mobile API.
import { createHash } from "node:crypto";
import { z } from "zod";
import { and, eq, gt, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { mobileDevicesTable } from "@/modules/platform/db-schema/mobile-devices";
import { mobileFocusTable } from "./db-schema/mobile-focus";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import type { Identity } from "@/modules/shared/types";


export const focusInput = z.object({
  // null: every workspace stays quiet (the Focus belongs to another profile).
  workspaceId: z.uuid().nullable().default(null),
  hide: z.boolean().default(false),
  hours: z.number().int().min(1).max(48).default(24),
});

// The device behind "Authorization: Bearer fpd_…" (the token itself is
// checked by identityFromDeviceToken before).
async function deviceOf(authorization: string | null): Promise<{ id: string; user_id: string } | null | undefined> {
  const token = authorization?.match(/^Bearer\s+(fpd_[A-Za-z0-9_-]{20,80})$/)?.[1];
  if (!token) return null;
  const d = mobileDevicesTable;
  const [device] = await orm
    .select({ id: d.id, user_id: d.user_id })
    .from(d)
    .where(eq(d.token_hash, createHash("sha256").update(token).digest("hex")))
    .limit(1);
  return device;
}

export async function setDeviceFocus(user: Identity, authorization: string | null, input: z.input<typeof focusInput>, now = Date.now()) {
  const b = focusInput.parse(input);
  const device = await deviceOf(authorization);
  if (!device || device.user_id !== user.id) throw new HttpError(401, "Bitte melde dich an.");
  const m = membersTable;
  if (b.workspaceId && !(await orm.select({ one: sql`1` }).from(m).where(and(eq(m.workspace_id, b.workspaceId), eq(m.user_id, user.id))).limit(1)).length)
    throw new HttpError(404, ct("Arbeitsbereich nicht gefunden.", "Workspace not found."));
  if (!b.hide) {
    await orm.delete(mobileFocusTable).where(eq(mobileFocusTable.device_id, device.id));
    return { ok: true, focus: null };
  }
  const until = now + b.hours * 3_600_000;
  await orm
    .insert(mobileFocusTable)
    .values({ device_id: device.id, workspace_id: b.workspaceId, until })
    .onConflictDoUpdate({ target: mobileFocusTable.device_id, set: { workspace_id: sql`excluded.workspace_id`, until: sql`excluded.until` } });
  return { ok: true, focus: { workspaceId: b.workspaceId, until } };
}

// Whether a push to this subscription is held back by the device's Focus:
// everything when the Focus is for another profile, otherwise what belongs
// to another workspace. Notifications without a page always come through.
export async function focusSilences(subscriptionId: string, workspaceId: string | null | undefined, now = Date.now()) {
  const f = mobileFocusTable,
    d = mobileDevicesTable;
  const [focus] = await orm
    .select({ workspace_id: f.workspace_id })
    .from(f)
    .innerJoin(d, eq(d.id, f.device_id))
    .where(and(eq(d.push_subscription_id, subscriptionId), gt(f.until, now)))
    .limit(1);
  if (!focus) return false;
  if (!focus.workspace_id) return true;
  return !!workspaceId && workspaceId !== focus.workspace_id;
}

// Whether a Focus with a Flowplan filter is on for this app installation
// right now (for the test notification in the settings, modules/notifications/push-test.ts).
export async function focusActive(deviceId: string, now = Date.now()) {
  const f = mobileFocusTable;
  return (await orm.select({ one: sql`1` }).from(f).where(and(eq(f.device_id, deviceId), gt(f.until, now))).limit(1)).length > 0;
}
