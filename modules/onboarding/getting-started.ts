// The checklist "Erste Schritte" (modules/onboarding/ui/getting-started.tsx): starts
// when a person finishes or skips the introduction, per person and
// workspace (table getting_started). Items tick from what the server sees
// happen (gettingStartedAfterCommand, noteGettingStarted after an import)
// or from the browser (the app, the search), and by hand. The list a person
// sees: modules/settings-kit/getting-started-items.ts.
import { isOneOf } from "@/modules/shared/is-one-of";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { db } from "@/modules/platform/db-driver";
import { orm } from "@/modules/platform/orm";
import { gettingStartedTable } from "@/modules/platform/db-schema/getting-started";
import { HttpError } from "@/modules/platform/http-error";
import { isGuest, memberRole, requireMember } from "@/modules/workspaces/permissions";
import {
  CHECKLIST_ITEMS,
  ONBOARDING_GOALS,
  ONBOARDING_SOURCES,
  checklistView,
  type ChecklistItem,
  type ChecklistState,
} from "@/modules/settings-kit/getting-started-items";
import type { Identity } from "@/modules/shared/types";

function parseDone(text: string): ChecklistState["done"] {
  try {
    const value: unknown = JSON.parse(text);
    const done: ChecklistState["done"] = {};
    if (!z.util.isObject(value)) return done;
    for (const [key, at] of Object.entries(value)) {
      if (isOneOf(CHECKLIST_ITEMS, key) && z.util.getParsedType(at) === "number") done[key] = Number(at);
    }
    return done;
  } catch {
    return {};
  }
}
const ROW = {
  started_at: gettingStartedTable.started_at,
  hidden_at: gettingStartedTable.hidden_at,
  goal: gettingStartedTable.goal,
  source: gettingStartedTable.source,
  done: gettingStartedTable.done,
};
type Row = { started_at: number; hidden_at: number | null; goal: string | null; source: string | null; done: string };
const theRow = (userId: string, workspaceId: string) => and(eq(gettingStartedTable.user_id, userId), eq(gettingStartedTable.workspace_id, workspaceId));
function stateOf(row: Row): ChecklistState {
  return {
    startedAt: row.started_at,
    hiddenAt: row.hidden_at,
    goal: isOneOf(ONBOARDING_GOALS, row.goal) ? row.goal : null,
    source: isOneOf(ONBOARDING_SOURCES, row.source) ? row.source : null,
    done: parseDone(row.done),
  };
}
const rowOf = async (userId: string, workspaceId: string): Promise<Row | undefined> =>
  (await orm.select(ROW).from(gettingStartedTable).where(theRow(userId, workspaceId)).limit(1))[0];

// For the bootstrap: null until the introduction ended once.
export async function gettingStarted(user: Identity, workspaceId: string) {
  if (user.demo) return null;
  const row = await rowOf(user.id, workspaceId);
  if (!row) return null;
  const role = await memberRole(user, workspaceId);
  if (!role) return null;
  return checklistView(stateOf(row), { owner: role === "owner", guest: await isGuest(user, workspaceId), canWrite: role !== "viewer" });
}

// Called inside the command or event transaction. All items share one JSON
// column, so hold the row lock until the updated object has been written.
async function setCompletion(userId: string, workspaceId: string, item: ChecklistItem, at: number | null) {
  const key = theRow(userId, workspaceId);
  const [row] = await orm.select({ done: gettingStartedTable.done }).from(gettingStartedTable).where(key).for("update");
  if (!row) return null;
  const done = parseDone(row.done);
  if (at === null) {
    if (done[item] === undefined) return false;
    delete done[item];
  } else {
    if (done[item] !== undefined) return false;
    done[item] = at;
  }
  await orm.update(gettingStartedTable).set({ done: JSON.stringify(done) }).where(key);
  return true;
}

// Without a checklist nothing happens: people who never saw the introduction get no list.
export async function noteGettingStarted(userId: string, workspaceId: string, item: ChecklistItem, at = Date.now()) {
  return db.tx(async () => (await setCompletion(userId, workspaceId, item, at)) === true);
}

const startSchema = z.object({
  workspaceId: z.uuid(),
  goal: z.enum(ONBOARDING_GOALS).nullish(),
  source: z.enum(ONBOARDING_SOURCES).nullish(),
  // Imported in the introduction: the item is not shown.
  imported: z.boolean().optional(),
});
const markSchema = z.object({ workspaceId: z.uuid(), item: z.enum(CHECKLIST_ITEMS), done: z.boolean() });
const hideSchema = z.object({ workspaceId: z.uuid(), hidden: z.boolean() });

export async function gettingStartedCommand(user: Identity, action: string, input: Parameters<CommandRunner>[1], now = Date.now()) {
  if (action === "gettingStarted.start") {
    const b = startSchema.parse(input);
    await requireMember(user, b.workspaceId);
    await orm.insert(gettingStartedTable).values({
      user_id: user.id,
      workspace_id: b.workspaceId,
      started_at: now,
      goal: b.goal ?? null,
      source: b.source ?? null,
      done: JSON.stringify(b.imported ? { import: now } : {}),
    }).onConflictDoUpdate({
      target: [gettingStartedTable.user_id, gettingStartedTable.workspace_id],
      set: {
        hidden_at: null,
        goal: sql`COALESCE(${b.goal ?? null}, ${gettingStartedTable.goal})`,
        source: sql`COALESCE(${b.source ?? null}, ${gettingStartedTable.source})`,
      },
    });
    if (b.imported) await setCompletion(user.id, b.workspaceId, "import", now);
    return await gettingStarted(user, b.workspaceId);
  }
  if (action === "gettingStarted.mark") {
    const b = markSchema.parse(input);
    await requireMember(user, b.workspaceId);
    const changed = await setCompletion(user.id, b.workspaceId, b.item, b.done ? now : null);
    if (changed === null) throw new HttpError(404, "Keine Checkliste „Erste Schritte“ in diesem Arbeitsbereich.");
    return await gettingStarted(user, b.workspaceId);
  }
  if (action === "gettingStarted.hide") {
    const b = hideSchema.parse(input);
    await requireMember(user, b.workspaceId);
    if (!(await rowOf(user.id, b.workspaceId))) throw new HttpError(404, "Keine Checkliste „Erste Schritte“ in diesem Arbeitsbereich.");
    await orm.update(gettingStartedTable).set({ hidden_at: b.hidden ? now : null }).where(theRow(user.id, b.workspaceId));
    return await gettingStarted(user, b.workspaceId);
  }
  throw new HttpError(400, "Unbekannte Aktion.");
}
