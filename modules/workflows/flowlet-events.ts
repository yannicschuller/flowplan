// A Flowlet's event starts workflows (#1318, POST /api/flowlets/events): the
// events half of modules/flowlets/flowlet-actions.ts, here because the
// workflows are built on the Flowlets (the step "Flowlet action") and not
// the other way round.
import { z } from "zod";
import { audit, one, transaction } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { isGuest } from "@/modules/workspaces/permissions";
import { requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import { requireUnlocked } from "@/modules/workspaces/page-lock-check";
import { requirePlaintext } from "@/modules/auth/e2ee-server";
import { personIds } from "@/modules/database-model/person-values";
import { activeFlowlet, hostSchema, requireHost } from "@/modules/flowlets/flowlets";
import { declaredValues, name, uuid } from "@/modules/flowlets/flowlet-actions";
import { noValue, own } from "@/modules/flowlets/flowlet-values";
import type { Identity } from "@/modules/shared/types";
import { emitWorkflowEvent } from "./events";

// Per person, Flowlet and page (or start page): 10 a minute, as in the
// frame (modules/flowlets/ui/flowlet-block.ts), counted here for every client.
export const EVENTS_PER_MINUTE = 10;
export const EVENT_BYTES = 10 * 1024;
const eventInput = z.object({ pluginId: uuid, version: z.string().max(64).optional(), event: name, values: z.record(name, z.unknown()).default({}) }).and(hostSchema);
export async function emitFlowletEvent(user: Identity, input: Parameters<typeof eventInput.parse>[0]) {
  const b = eventInput.parse(input);
  const { row, manifest, consent } = await activeFlowlet(b.pluginId, b.version);
  await requireModuleIn("marketplace", row.workspace_id);
  // As for its state: only where the person may edit (never viewers, read
  // tokens, the demo). Starting workflows is for members, not guests.
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar. Registriere dich, um das zu nutzen.");
  const page = await requireHost(user, b, row.workspace_id, true);
  if (await isGuest(user, row.workspace_id)) throw new HttpError(403, "Gäste können keine Workflows starten.");
  if (page) {
    await requireUnlocked(user, page);
    // Nothing of an encrypted space reaches a workflow.
    await requirePlaintext(page);
  }
  if (!consent.approved) throw new HttpError(403, "Dieses Flowlet wartet auf die Freigabe seiner Berechtigungen.");
  if (!consent.approved.includes("workflow.trigger")) throw new HttpError(403, "Dieses Flowlet hat die Berechtigung workflow.trigger nicht.");
  const event = own(manifest.events, b.event);
  if (!event) throw new HttpError(400, "Dieses Ereignis steht nicht im Manifest des Flowlets.");
  if (Buffer.byteLength(JSON.stringify(b.values)) > EVENT_BYTES) throw new HttpError(413, "Die Werte des Ereignisses sind zu groß.");
  const values = declaredValues(event.values, b.values);
  // People: members of the workspace only.
  for (const [key, spec] of Object.entries(event.values))
    if (spec.type === "person" && !noValue(values[key])) {
      const ids = personIds(values[key]);
      for (const person of ids)
        if (!(await one("SELECT 1 FROM members WHERE workspace_id=? AND user_id=?", row.workspace_id, person))) throw new HttpError(400, `${spec.name}: Diese Person ist kein Mitglied.`);
      values[key] = ids;
    }
  if (!allow(`flowlet-event:${user.id}:${row.id}:${page?.id ?? "home"}`, EVENTS_PER_MINUTE, 60_000)) throw new HttpError(429, "Zu viele Ereignisse in kurzer Zeit. Bitte kurz warten.");
  await transaction(async () => {
    const id = await emitWorkflowEvent("flowlet.event", {
      workspaceId: row.workspace_id,
      scopeId: row.id,
      pageId: page?.id ?? null,
      actorId: user.id,
      payload: { event: b.event, values, flowlet: manifest.name },
    });
    if (id) await audit(user.id, "flowlet.event", row.id, b.event);
  }, user);
  // Never whether a workflow listens: the Flowlet learns nothing about them.
  return { ok: true };
}
