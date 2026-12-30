// Public demo from the start page: a throwaway account with its own
// workspace and example content. It ends after 45 minutes without activity
// (at most three hours) or with "Demo beenden"; then account, workspace and
// files are deleted. Demo accounts cannot publish, share, invite or create
// further workspaces, and new demos are limited per address and in total.
import { createHash, randomUUID } from "node:crypto";
import { all, one, run, transaction, inSavepoint } from "./db";
import { HttpError } from "./auth";
import { createWorkspace } from "./seed";
import { ct } from "./content-locale";
import { instanceSettings } from "./instance-settings";
import { purgeWorkspace } from "./workspace-lifecycle";
import { seedDemoShowcase } from "./demo-content";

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
export function demoAllows(action: string, input: Record<string, unknown>) {
  // AI settings (and AI itself) are not part of the demo.
  if (BLOCKED.has(action) || action.startsWith("admin.") || action.startsWith("ai.")) return false;
  // Forms can be built, not opened to the public.
  if (action === "form.update" && input.config && typeof input.config === "object") {
    const config = input.config as Record<string, unknown>;
    if (config.enabled === true || config.anonymous === true) return false;
  }
  if (action === "form.update" && (input.enabled === true || input.anonymous === true))
    return false;
  // Confirmation e-mails would reach addresses outside the demo.
  const settings = (action === "form.update" ? input.config : action === "survey.save" ? input.form : null) as { confirmation?: { enabled?: unknown } } | null;
  if (settings && typeof settings === "object" && settings.confirmation?.enabled === true) return false;
  // Meetings (#953): no invitations to addresses outside the demo, no guest
  // links into it.
  if (action.startsWith("scheduling.") && ((Array.isArray(input.emails) && input.emails.length > 0) || input.guestLink === true || (action === "scheduling.guestLink" && input.mode !== "off"))) return false;
  return true;
}

let cleanupTimer: ReturnType<typeof setInterval> | undefined;
function scheduleCleanup() {
  const g = globalThis as unknown as { flowplanDemoCleanup?: boolean };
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
export async function demoEnabled() {
  return (await instanceSettings()).publicDemo;
}

export async function startDemo(address: string) {
  if (!(await demoEnabled())) throw new HttpError(403, "Die Demo ist auf dieser Instanz ausgeschaltet.");
  scheduleCleanup();
  await cleanupDemos();
  const now = Date.now();
  const key = createHash("sha256").update(`demo:${address}`).digest("hex");
  await run("DELETE FROM demo_starts WHERE at<?", now - 3600_000);
  // An unknown address (no proxy header) is not counted against everyone;
  // the cap on running demos below still holds.
  const recent = address ? Number((await one<{ n: number }>("SELECT COUNT(*) n FROM demo_starts WHERE address=?", key))?.n || 0) : 0;
  if (recent >= MAX_PER_ADDRESS_PER_HOUR)
    throw new HttpError(429, "Zu viele Demos von dieser Adresse. Bitte später erneut versuchen.");
  const active = Number(
    (await one<{ n: number }>("SELECT COUNT(*) n FROM users WHERE demo_until IS NOT NULL"))?.n || 0,
  );
  if (active >= MAX_ACTIVE)
    throw new HttpError(503, "Gerade laufen zu viele Demos. Bitte in ein paar Minuten erneut versuchen.");
  await run("INSERT INTO demo_starts(address,at) VALUES(?,?)", key, now);
  await run(
    "INSERT INTO counters(name,value) VALUES('demos_started',1) ON CONFLICT(name) DO UPDATE SET value=counters.value+1",
  );
  const uid = randomUUID();
  await run(
    // Every feature shown: the demo's pages are there to show them (new
    // accounts start calmer, CALM_START_HIDDEN in lib/feature-modules.ts).
    "INSERT INTO users(id,subject,name,email,demo_until,modules) VALUES(?,?,?,?,?,'[]')",
    uid,
    `demo:${uid}`,
    ct("Demo-Gast", "Demo guest"),
    "",
    now + DEMO_MAX_MS,
  );
  const workspace = await createWorkspace(uid, ct("Demo-Arbeitsbereich", "Demo workspace"));
  // Instead of the plain welcome page: pages that show every feature.
  await transaction(async () => {
    const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", workspace))!.id;
    for (const page of await all<{ id: string }>("SELECT id FROM pages WHERE workspace_id=?", workspace)) {
      await run("DELETE FROM documents WHERE page_id=?", page.id);
      await run("DELETE FROM pages WHERE id=?", page.id);
    }
    await seedDemoShowcase(workspace, space, uid);
  });
  await run("UPDATE workspaces SET quota_mb=? WHERE id=?", DEMO_QUOTA_MB, workspace);
  return uid;
}

// Session length of a demo: idle timeout, never beyond its end.
export function demoSessionExpiry(demoUntil: number) {
  return Math.min(Date.now() + DEMO_IDLE_MS, demoUntil);
}

// Removes one demo account with everything it created.
export async function endDemo(userId: string) {
  const user = await one<{ demo_until: number | null }>("SELECT demo_until FROM users WHERE id=?", userId);
  if (!user?.demo_until) return false;
  await transaction(async () => {
    for (const w of await all<{ id: string }>(
      "SELECT workspace_id id FROM members WHERE user_id=? AND role='owner'",
      userId,
    ))
      await purgeWorkspace(w.id);
    for (const table of ["notifications", "favorites", "row_favorites", "today_favorites", "push_subscriptions", "saved_searches", "collection_order", "notification_prefs", "tab_sets"])
      try {
        await inSavepoint(async () => await run(`DELETE FROM ${table} WHERE user_id=?`, userId));
      } catch {}
    await run("DELETE FROM collections WHERE owner_id=?", userId);
    // What the demo did is no activity of the instance.
    await run("DELETE FROM audit WHERE actor_id=?", userId);
    await run("DELETE FROM sessions WHERE user_id=?", userId);
    await run("DELETE FROM members WHERE user_id=?", userId);
    try {
      await run("DELETE FROM users WHERE id=?", userId);
    } catch {
      // Still referenced somewhere: lock it for good instead.
      await run("UPDATE users SET disabled=1,disabled_reason='admin',demo_until=NULL,name='Demo (beendet)' WHERE id=?", userId);
    }
  });
  return true;
}

// Running demos (a valid session, not past their end) and all demos ever
// started on this instance.
export async function demoCounts() {
  const now = Date.now();
  const active = Number(
    (await one<{ n: number }>(
      `SELECT COUNT(*) n FROM users u WHERE u.demo_until>? AND EXISTS
         (SELECT 1 FROM sessions s WHERE s.user_id=u.id AND s.expires>?)`,
      now,
      now,
    ))?.n || 0,
  );
  const started = Number(
    (await one<{ value: number }>("SELECT value FROM counters WHERE name='demos_started'"))?.value || 0,
  );
  return { active, started };
}

// Demos past their end, or without an active session, are deleted.
export async function cleanupDemos() {
  const now = Date.now();
  const stale = await all<{ id: string }>(
    `SELECT u.id FROM users u WHERE u.demo_until IS NOT NULL AND (
       u.demo_until<? OR NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=u.id AND s.expires>?))`,
    now,
    now,
  );
  for (const u of stale) await endDemo(u.id);
  return stale.length;
}
