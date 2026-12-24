// Public demo from the start page: a throwaway account with its own
// workspace and example content. It ends after 45 minutes without activity
// (at most three hours) or with "Demo beenden"; then account, workspace and
// files are deleted. Demo accounts cannot publish, share, invite or create
// further workspaces, and new demos are limited per address and in total.
import { z } from "zod";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { createHash, randomUUID } from "node:crypto";
import { and, eq, exists, gt, isNotNull, lt, notExists, or, sql } from "drizzle-orm";
import { run, transaction, inSavepoint } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { auditTable } from "@/modules/platform/db-schema/audit";
import { collectionsTable } from "@/modules/platform/db-schema/collections";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { membersTable } from "@/modules/platform/db-schema/members";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { countersTable } from "./db-schema/counters";
import { demoStartsTable } from "./db-schema/demo-starts";
import { HttpError } from "@/modules/platform/http-error";
import { createWorkspace } from "@/modules/workspaces/seed";
import { ct } from "@/modules/platform/content-locale";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { purgeWorkspace } from "@/modules/workspaces/workspace-lifecycle";
import { authHooks } from "./auth-hooks";

export const DEMO_IDLE_MS = 45 * 60_000;
export const DEMO_MAX_MS = 3 * 3600_000;
const MAX_ACTIVE = 40;
const MAX_PER_ADDRESS_PER_HOUR = 5;
const DEMO_QUOTA_MB = 25;

// Actions a demo account may not use: everything that reaches people
// outside the demo or the instance.
const BLOCKED = new Set([
  "workspace.create",
  "share.create",
  "collect.create",
  "collect.update",
  "collect.renew",
  "share.protect",
  "share.role",
  "page.publish",
  "space.publish",
  "publication.protect",
  "publication.copy",
  "member.invite",
  "page.share",
  "page.shareUpdate",
  "share.request",
  "share.request.decide",
  "invite.resend",
  "invite.cancel",
  "inviteLink.create",
  "inviteLink.revoke",
  "member.role",
  "member.guest",
  "member.changeName",
  "group.member",
  "calendar.feed",
  "token.create",
  "webdav.create",
  "webhook.delete",
  "sso.mapping.add",
  "sso.mapping.delete",
  // Would push content to a Git server outside the instance.
  "space.gitExport",
  // Would e-mail people outside the demo.
  "ticket.reply",
  // Would serve content under a domain outside the instance.
  "domain.add",
]);
const isFormSettings = (value: Parameters<CommandRunner>[1]["config"]): value is Parameters<CommandRunner>[1] =>
  z.util.isObject(value) || Array.isArray(value);
const hasConfirmationFields = (value: Parameters<CommandRunner>[1]["confirmation"]): value is { enabled?: unknown } =>
  Object(value) === value;
export function demoAllows(action: string, input: Parameters<CommandRunner>[1]) {
  // AI settings (and AI itself) are not part of the demo.
  if (BLOCKED.has(action) || action.startsWith("admin.") || action.startsWith("ai.")) return false;
  // Forms can be built, not opened to the public.
  if (action === "form.update" && input.config && isFormSettings(input.config)) {
    const config = input.config;
    if (config.enabled === true || config.anonymous === true) return false;
  }
  if (action === "form.update" && (input.enabled === true || input.anonymous === true))
    return false;
  // Confirmation e-mails would reach addresses outside the demo.
  const settings = action === "form.update" ? input.config : action === "survey.save" ? input.form : null;
  if (isFormSettings(settings)) {
    const confirmation = settings.confirmation;
    if (hasConfirmationFields(confirmation) && confirmation.enabled === true) return false;
  }
  // Meetings (#953): no invitations to addresses outside the demo, no guest
  // links into it.
  if (action.startsWith("scheduling.") && ((Array.isArray(input.emails) && input.emails.length > 0) || input.guestLink === true || (action === "scheduling.guestLink" && input.mode !== "off"))) return false;
  return true;
}

let cleanupTimer: ReturnType<typeof setInterval> | undefined;
function scheduleCleanup() {
  const g: typeof globalThis & { flowplanDemoCleanup?: boolean } = globalThis;
  if (g.flowplanDemoCleanup) return;
  g.flowplanDemoCleanup = true;
  cleanupTimer = setInterval(async () => {
    try {
      await cleanupDemos();
    } catch (error) {
      console.error("Demo-Aufräumen fehlgeschlagen", error);
    }
  }, 5 * 60_000);
  cleanupTimer.unref?.();
}

// A public demo: switched on in the administration.
const u = usersTable,
  ds = demoStartsTable;
const countOf = (rows: { n: number }[]) => Number(rows[0]?.n || 0);
// A session of the user still valid at `now`.
const liveSession = (now: number) =>
  orm.select({ one: sql`1` }).from(sessionsTable).where(and(eq(sessionsTable.user_id, u.id), gt(sessionsTable.expires, now)));

export async function demoEnabled() {
  return (await instanceSettings()).publicDemo;
}

export async function startDemo(address: string) {
  // Asked first: without the example content's step no demo account is made (auth-hooks.ts).
  const { seedDemoShowcase } = authHooks();
  if (!(await demoEnabled())) throw new HttpError(403, "Die Demo ist auf dieser Instanz ausgeschaltet.");
  scheduleCleanup();
  await cleanupDemos();
  const now = Date.now();
  const key = createHash("sha256").update(`demo:${address}`).digest("hex");
  await orm.delete(ds).where(lt(ds.at, now - 3600_000));
  // An unknown address (no proxy header) is not counted against everyone;
  // the cap on running demos below still holds.
  const recent = address ? countOf(await orm.select({ n: sql<number>`COUNT(*)` }).from(ds).where(eq(ds.address, key))) : 0;
  if (recent >= MAX_PER_ADDRESS_PER_HOUR)
    throw new HttpError(429, "Zu viele Demos von dieser Adresse. Bitte später erneut versuchen.");
  const active = countOf(await orm.select({ n: sql<number>`COUNT(*)` }).from(u).where(isNotNull(u.demo_until)));
  if (active >= MAX_ACTIVE)
    throw new HttpError(503, "Gerade laufen zu viele Demos. Bitte in ein paar Minuten erneut versuchen.");
  await orm.insert(ds).values({ address: key, at: now });
  await orm
    .insert(countersTable)
    .values({ name: "demos_started", value: 1 })
    .onConflictDoUpdate({ target: countersTable.name, set: { value: sql`${countersTable.value} + 1` } });
  const uid = randomUUID();
  // Every feature shown: the demo's pages are there to show them (new
  // accounts start calmer, CALM_START_HIDDEN in modules/instance/feature-modules.ts).
  await orm.insert(u).values({ id: uid, subject: `demo:${uid}`, name: ct("Demo-Gast", "Demo guest"), email: "", demo_until: now + DEMO_MAX_MS, modules: "[]" });
  const workspace = await createWorkspace(uid, ct("Demo-Arbeitsbereich", "Demo workspace"));
  // Instead of the plain welcome page: pages that show every feature.
  await transaction(async () => {
    const space = (await orm.select({ id: spacesTable.id }).from(spacesTable).where(eq(spacesTable.workspace_id, workspace)).limit(1))[0]!.id;
    for (const page of await orm.select({ id: pagesTable.id }).from(pagesTable).where(eq(pagesTable.workspace_id, workspace))) {
      await orm.delete(documentsTable).where(eq(documentsTable.page_id, page.id));
      await orm.delete(pagesTable).where(eq(pagesTable.id, page.id));
    }
    await seedDemoShowcase(workspace, space, uid);
  });
  await orm.update(workspacesTable).set({ quota_mb: DEMO_QUOTA_MB }).where(eq(workspacesTable.id, workspace));
  return uid;
}

// Session length of a demo: idle timeout, never beyond its end.
export function demoSessionExpiry(demoUntil: number) {
  return Math.min(Date.now() + DEMO_IDLE_MS, demoUntil);
}

// Removes one demo account with everything it created.
export async function endDemo(userId: string) {
  const [user] = await orm.select({ demo_until: u.demo_until }).from(u).where(eq(u.id, userId)).limit(1);
  if (!user?.demo_until) return false;
  await transaction(async () => {
    for (const w of await orm
      .select({ id: membersTable.workspace_id })
      .from(membersTable)
      .where(and(eq(membersTable.user_id, userId), eq(membersTable.role, "owner"))))
      await purgeWorkspace(w.id);
    for (const table of ["notifications", "favorites", "row_favorites", "today_favorites", "push_subscriptions", "saved_searches", "collection_order", "notification_prefs"])
      try {
        // Kept raw: a list of table names.
        await inSavepoint(async () => await run(`DELETE FROM ${table} WHERE user_id=?`, userId));
      } catch {}
    await orm.delete(collectionsTable).where(eq(collectionsTable.owner_id, userId));
    // What the demo did is no activity of the instance.
    await orm.delete(auditTable).where(eq(auditTable.actor_id, userId));
    await orm.delete(sessionsTable).where(eq(sessionsTable.user_id, userId));
    await orm.delete(membersTable).where(eq(membersTable.user_id, userId));
    try {
      await orm.delete(u).where(eq(u.id, userId));
    } catch {
      // Still referenced somewhere: lock it for good instead.
      await orm.update(u).set({ disabled: 1, disabled_reason: "admin", demo_until: null, name: "Demo (beendet)" }).where(eq(u.id, userId));
    }
  });
  return true;
}

// Running demos (a valid session, not past their end) and all demos ever
// started on this instance.
export async function demoCounts() {
  const now = Date.now();
  const active = countOf(await orm.select({ n: sql<number>`COUNT(*)` }).from(u).where(and(gt(u.demo_until, now), exists(liveSession(now)))));
  const started = Number(
    (await orm.select({ value: countersTable.value }).from(countersTable).where(eq(countersTable.name, "demos_started")).limit(1))[0]?.value || 0,
  );
  return { active, started };
}

// Demos past their end, or without an active session, are deleted.
export async function cleanupDemos() {
  const now = Date.now();
  const stale = await orm
    .select({ id: u.id })
    .from(u)
    .where(and(isNotNull(u.demo_until), or(lt(u.demo_until, now), notExists(liveSession(now)))));
  for (const demo of stale) await endDemo(demo.id);
  return stale.length;
}
