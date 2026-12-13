// The weekly digest e-mail (opt-in under Settings → Notifications): every
// Monday at 07:00 in the person's time zone, what changed in pages they
// follow during the last seven days, their open and overdue tasks and –
// only when AI is usable for them ("summarize") and they opted in – a short
// AI summary of the changes. Without AI (or when it fails) the mail is the
// plain list.
//
// The AI summary reads only what the AI may read for that person (aiFilter:
// permissions, "Für KI gesperrt", personal rules, PIN journals) and runs
// with the person's own provider resolution and rate limit, like any other
// AI request of theirs. Mails go through the ordinary mail queue
// (modules/notifications/mail.ts); the worker checks every minute which digests are due.
import type { WeeklyDigest } from "@/modules/notifications/digest-types";
export type { WeeklyDigest } from "@/modules/notifications/digest-types";
import type { WeeklyDigestPrefs } from "@/modules/shared/notification-kinds-types";
export type { WeeklyDigestPrefs } from "@/modules/shared/notification-kinds-types";
import { z } from "zod";
import { and, desc, eq, gt, isNull, like, ne, sql } from "drizzle-orm";
import { all, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { groupMembersTable } from "@/modules/platform/db-schema/group-members";
import { pageEditsTable } from "@/modules/platform/db-schema/page-edits";
import { usersTable } from "@/modules/platform/db-schema/users";
import { weeklyDigestsTable } from "./db-schema/weekly-digests";
import { pageRole } from "@/modules/workspaces/permissions";
import { journalLocked } from "@/modules/workspaces/page-lock-check";
import { notificationHooks } from "./notification-hooks";
import { translate, type Locale } from "@/modules/i18n/i18n";
import { userLocale } from "@/modules/platform/user-locale";
import { mailAppUrl, mailConfig, mailEscape, mailLayout, queueMail } from "./mail";
import type { CommandRunner } from "@/modules/platform/command-runner";
import type { Identity, Page } from "@/modules/shared/types";
import { filterAsync, mapAsync } from "@/modules/shared/each-async";

const wd = weeklyDigestsTable;
const validZone = (zone: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

export async function weeklyDigestPrefs(user: Pick<Identity, "id">): Promise<WeeklyDigestPrefs> {
  const [row] = await orm.select({ enabled: wd.enabled, ai_summary: wd.ai_summary, time_zone: wd.time_zone }).from(wd).where(eq(wd.user_id, user.id)).limit(1);
  return { enabled: !!row?.enabled, aiSummary: !!row?.ai_summary, timeZone: row?.time_zone || "UTC" };
}

export async function setWeeklyDigest(user: Identity, input: Parameters<CommandRunner>[1]) {
  const b = z
    .object({
      enabled: z.boolean(),
      aiSummary: z.boolean().optional(),
      timeZone: z.string().max(100).refine(validZone, "Ungültige Zeitzone.").optional(),
    })
    .parse(input);
  const current = await weeklyDigestPrefs(user);
  await orm
    .insert(wd)
    .values({
      user_id: user.id,
      enabled: b.enabled ? 1 : 0,
      ai_summary: (b.aiSummary ?? current.aiSummary) ? 1 : 0,
      time_zone: b.timeZone || current.timeZone,
      updated_at: Date.now(),
    })
    .onConflictDoUpdate({
      target: wd.user_id,
      set: { enabled: sql`excluded.enabled`, ai_summary: sql`excluded.ai_summary`, time_zone: sql`excluded.time_zone`, updated_at: sql`excluded.updated_at` },
    });
  return await weeklyDigestPrefs(user);
}

// The local weekday, hour and date of a moment in a time zone.
export function localTime(now: number, zone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: validZone(zone) ? zone : "UTC", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { weekday: parts.weekday, hour: Number(parts.hour), date: `${parts.year}-${parts.month}-${parts.day}` };
}
// Due on Monday from 07:00 local time, once per Monday.
export function digestDue(now: number, zone: string, lastWeek: string | null) {
  const local = localTime(now, zone);
  return local.weekday === "Mon" && local.hour >= 7 && lastWeek !== local.date ? local.date : null;
}

const asIdentity = async (userId: string): Promise<Identity | null> => {
  // The whole user row becomes the Identity other modules get: raw, so no column is left out.
  const person = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0 AND demo_until IS NULL", userId);
  if (!person) return null;
  const groups = (await orm.select({ group_id: groupMembersTable.group_id }).from(groupMembersTable).where(eq(groupMembersTable.user_id, userId))).map((g) => g.group_id);
  return { ...person, groups, isAdmin: false };
};

// What the digest lists for this person (only what they may read).
export async function buildWeeklyDigest(user: Identity, now = Date.now(), today?: string): Promise<WeeklyDigest> {
  if (today === undefined) today = localTime(now, (await weeklyDigestPrefs(user)).timeZone).date;
  const since = now - 7 * 86_400_000;
  // Whole page rows go to pageRole and journalLocked: raw, so no column is left out.
  const pages = await filterAsync(await all<Page & { at: number; workspace: string }>(
    `SELECT p.*,MAX(e.at) at,MAX(w.name) workspace FROM page_follows f
     JOIN pages p ON p.id=f.page_id JOIN page_edits e ON e.page_id=p.id JOIN workspaces w ON w.id=p.workspace_id
     JOIN members m ON m.workspace_id=p.workspace_id AND m.user_id=f.user_id
     WHERE f.user_id=? AND e.user_id<>? AND e.at>? AND p.deleted_at IS NULL
     GROUP BY p.id ORDER BY at DESC LIMIT 60`,
    user.id,
    user.id,
    since,
  ), async (p) => await pageRole(user, p) && !(await journalLocked(user, p)));
  const changed = await mapAsync(pages.slice(0, 30), async (p) => ({
    pageId: p.id,
    title: p.title,
    workspaceId: p.workspace_id,
    workspace: p.workspace,
    at: Number(p.at),
    editors: (await orm
      .select({ name: usersTable.name })
      .from(pageEditsTable)
      .innerJoin(usersTable, eq(usersTable.id, pageEditsTable.user_id))
      .where(and(eq(pageEditsTable.page_id, p.id), ne(pageEditsTable.user_id, user.id), gt(pageEditsTable.at, since)))
      .orderBy(desc(pageEditsTable.at))
      .limit(5)).map((e) => e.name),
  }));
  const tasks = (await notificationHooks().tasks.openTasksEverywhere(user)).map((t) => ({ text: t.text, due: t.due, pageId: t.pageId, title: t.title }));
  return {
    changed,
    overdue: tasks.filter((t) => t.due && t.due < today).slice(0, 20),
    open: tasks.filter((t) => !t.due || t.due >= today).slice(0, 20),
  };
}

// The AI summary of the changed pages, or null (AI off for the person, not
// opted in, nothing readable, or the provider failed). The AI part is
// modules/ai/digest-summary.ts, which registers it with the notification hooks.
export async function digestSummary(user: Identity, digest: WeeklyDigest, locale: Locale): Promise<string | null> {
  return await notificationHooks().ai.weeklyDigestSummary(user, digest, locale);
}

// The mail: subject, text and HTML.
export async function weeklyDigestMail(name: string, digest: WeeklyDigest, summary: string | null, locale: Locale) {
  const t = translate(locale);
  const url = mailAppUrl();
  const link = (pageId: string) => `${url}/#page=${pageId}`;
  const e = mailEscape;
  const textSections: string[] = [];
  const htmlSections: string[] = [t(`Hallo ${e(name)}, das war deine Woche in K-Note:`, `Hello ${e(name)}, this was your week in K-Note:`)];
  if (summary) {
    textSections.push(`${t("Zusammenfassung (KI)", "Summary (AI)")}\n${summary}`);
    htmlSections.push(`<strong>${t("Zusammenfassung (KI)", "Summary (AI)")}</strong><br>${e(summary).replace(/\n/g, "<br>")}`);
  }
  const list = (items: { label: string; href: string; note?: string }[]) =>
    `<ul style="padding-left:18px;margin:0">${items
      .map((i) => `<li style="margin:0 0 6px"><a href="${e(i.href)}" style="color:#3b3fd8">${e(i.label)}</a>${i.note ? ` <span style="color:#8a8691">${e(i.note)}</span>` : ""}</li>`)
      .join("")}</ul>`;
  const section = (title: string, items: { label: string; href: string; note?: string }[]) => {
    if (!items.length) return;
    textSections.push(`${title}\n${items.map((i) => `• ${i.label}${i.note ? ` (${i.note})` : ""}\n  ${i.href}`).join("\n")}`);
    htmlSections.push(`<strong>${e(title)}</strong></p>${list(items)}<p style="margin:0">`);
  };
  section(
    t("Geändert in Seiten, denen du folgst", "Changed in pages you follow"),
    digest.changed.map((c) => ({ label: c.title || t("Ohne Titel", "Untitled"), href: link(c.pageId), note: [c.workspace, c.editors.join(", ")].filter(Boolean).join(" · ") })),
  );
  section(
    t("Überfällige Aufgaben", "Overdue tasks"),
    digest.overdue.map((task) => ({ label: task.text, href: link(task.pageId), note: [task.due, task.title].filter(Boolean).join(" · ") })),
  );
  section(
    t("Offene Aufgaben", "Open tasks"),
    digest.open.map((task) => ({ label: task.text, href: link(task.pageId), note: [task.due, task.title].filter(Boolean).join(" · ") })),
  );
  const subject = t("Deine Woche in K-Note", "Your week in K-Note");
  const text = `${t("Hallo", "Hello")} ${name},\n\n${textSections.join("\n\n")}\n\n${t("Wöchentliche Zusammenfassung abbestellen: Einstellungen → Benachrichtigungen", "Unsubscribe from the weekly digest: Settings → Notifications")}\n`;
  const html = await mailLayout(subject, htmlSections, { label: t("K-Note öffnen", "Open K-Note"), url }, locale);
  return { subject, text, html };
}

const runtime: typeof globalThis & { flowplanWeeklyDigestRun?: Promise<number> } = globalThis;

// Queues the digests that are due now; returns how many. One run at a time.
export function queueWeeklyDigests(now = Date.now()): Promise<number> {
  runtime.flowplanWeeklyDigestRun ??= (async () => {
    if (!mailConfig()) return 0;
    let queued = 0;
    const u = usersTable;
    const people = await orm
      .select({ user_id: wd.user_id, ai_summary: wd.ai_summary, time_zone: wd.time_zone, last_week: wd.last_week, email: u.email, name: u.name })
      .from(wd)
      .innerJoin(u, eq(u.id, wd.user_id))
      .where(and(eq(wd.enabled, 1), eq(u.disabled, 0), isNull(u.demo_until), like(u.email, "%@%")));
    for (const person of people) {
      const week = digestDue(now, person.time_zone, person.last_week);
      if (!week) continue;
      // Marked first: a slow AI answer must not lead to a second mail.
      await orm.update(wd).set({ last_week: week }).where(eq(wd.user_id, person.user_id));
      const user = await asIdentity(person.user_id);
      if (!user) continue;
      const locale = await userLocale(user.id);
      const digest = await buildWeeklyDigest(user, now, week);
      if (!digest.changed.length && !digest.open.length && !digest.overdue.length) continue;
      const summary = person.ai_summary && digest.changed.length ? await digestSummary(user, digest, locale) : null;
      const mail = await weeklyDigestMail(person.name, digest, summary, locale);
      if (await queueMail(person.email, mail.subject, mail.text, mail.html)) queued++;
    }
    return queued;
  })().finally(() => {
    runtime.flowplanWeeklyDigestRun = undefined;
  });
  return runtime.flowplanWeeklyDigestRun;
}
