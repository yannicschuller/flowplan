// The daily study reminder (docs/specs/flashcards.md §10.3): a person sets a
// local time (study_prefs.remind_at of page_id '', "Lernerinnerung" in the
// screen #study, the command study.reminder) and gets one notification of
// the kind "study" ("Lernerinnerungen": push on, inbox and e-mail off by
// default) on study days when
// - the time has come in their zone (the zone their browser or app sent
//   last, study_prefs.time_zone),
// - they have not studied yet that study day (a rating in any deck),
// - cards are due (the counts of #study over all their workspaces,
//   modules/study/study-stats.ts studyDueEverywhere – new cards within the limits
//   count),
// - and it was not sent that day yet (study_prefs.reminded_day).
// No nagging: after 30 days without studying (and without touching the
// setting) one "Lernerinnerungen pausiert" goes out instead and nothing
// more until the person studies again (study_prefs.reminder_paused_at).
// The text names the deck with the most cards; the notification opens
// #study. With the inbox off it is a push-only row (notifications.push_only,
// modules/platform/db.ts migrateStudyReminders), which the inbox never lists.
// A leader duty every 5 minutes, like the date reminders.
import { and, eq, isNull, max, sql } from "drizzle-orm";
import { id, one, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { reminderPrefs } from "./study-indexes";
import { groupMembersTable } from "@/modules/platform/db-schema/group-members";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { reviewLogTable } from "@/modules/platform/db-schema/review-log";
import { usersTable } from "@/modules/platform/db-schema/users";
import { notificationOn } from "@/modules/platform/notification-kinds";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { moduleOff } from "@/modules/feature-modules/instance-modules";
import { DEFAULT_DAY_START, REMIND_AT, reminderMoment, studyDay, studyZone } from "./study-day";
import type { Identity } from "@/modules/shared/types";
import { studyPrefsTable } from "./db-schema/study-prefs";
import { studyDueEverywhere } from "./study-stats";

const REMINDER_PAUSE_DAYS = 30;
const PAUSE_MS = REMINDER_PAUSE_DAYS * 86_400_000;
const REMINDER_INTERVAL_MS = 5 * 60_000;

type ReminderState = {
  now: number;
  zone: string;
  dayStart: number;
  remindAt: string;
  remindedDay: string | null;
  pausedAt: number | null;
  // The person's last rating, and when they last touched their settings.
  lastReview: number | null;
  updatedAt: number;
};
// What is to do for one person now (pure): nothing yet, look at what is
// due and remind, or send the one pause notice. `day`: the study day.
type ReminderDecision = { step: "wait" | "check" | "pause" | "paused"; day: string };
export function reminderStep(s: ReminderState): ReminderDecision {
  const day = studyDay(s.now, s.zone, s.dayStart);
  if (!REMIND_AT.test(s.remindAt) || s.remindedDay === day || s.now < reminderMoment(day, s.remindAt, s.zone, s.dayStart)) return { step: "wait", day };
  const active = Math.max(s.lastReview ?? 0, s.updatedAt);
  if (s.now - active >= PAUSE_MS) return { step: s.pausedAt !== null && s.pausedAt >= active ? "paused" : "pause", day };
  return { step: "check", day };
}

// "12 Karten warten auf dich – „Spanisch A1“ und 2 weitere Stapel."
// (English in modules/i18n/i18n-errors.ts, by pattern.)
export function reminderText(decks: { title: string; due: number }[]) {
  const open = decks.filter((d) => d.due > 0).sort((a, b) => b.due - a.due);
  const total = open.reduce((n, d) => n + d.due, 0);
  const first = (open[0]?.title || "Ohne Titel").replace(/\s+/g, " ").trim().slice(0, 80);
  const cards = total === 1 ? "1 Karte wartet auf dich" : `${total} Karten warten auf dich`;
  const more = open.length - 1;
  return `${cards} – „${first}“${more === 1 ? " und ein weiterer Stapel" : more > 1 ? ` und ${more} weitere Stapel` : ""}.`;
}
export const PAUSED_TEXT = "Lernerinnerungen pausiert: Du hast seit 30 Tagen nicht gelernt. Sobald du wieder lernst, erinnert Flowplan dich wieder.";

const asIdentity = async (userId: string): Promise<Identity | null> => {
  const [person] = await orm
    .select()
    .from(usersTable)
    .where(and(eq(usersTable.id, userId), eq(usersTable.disabled, 0), isNull(usersTable.demo_until)))
    .limit(1);
  if (!person) return null;
  // The key columns of group_members are never null.
  const groups = (await orm.select({ group_id: groupMembersTable.group_id }).from(groupMembersTable).where(eq(groupMembersTable.user_id, userId))).map((g) => g.group_id);
  // The whole row, as SELECT * gave it (User types a few nullable columns as set).
  return { ...person, disabled: 0, created_at: person.created_at ?? "", groups, isAdmin: false };
};
// Whether a notification of this kind reaches the person anywhere.
async function channels(userId: string) {
  // Raw SQL: notificationOn() builds its test as text with ? placeholders.
  const on = await one<{ inbox: number; other: number }>(
    `SELECT CASE WHEN ${notificationOn("inbox", "?", "'study'")} THEN 1 ELSE 0 END inbox,
       CASE WHEN ${notificationOn("push", "?", "'study'")} OR ${notificationOn("email", "?", "'study'")} OR ${notificationOn("messenger", "?", "'study'")} THEN 1 ELSE 0 END other`,
    userId,
    userId,
    userId,
    userId,
  );
  return { inbox: !!Number(on?.inbox), other: !!Number(on?.other) };
}
// One notification, once per study day (claimed by the update of
// reminded_day, so two instances or ticks never send it twice).
async function send(userId: string, day: string, body: string, pause: boolean) {
  const reach = await channels(userId);
  return await transaction(async () => {
    const claimed = await changes(
      orm
        .update(studyPrefsTable)
        .set({ reminded_day: day, ...(pause && { reminder_paused_at: Date.now() }) })
        .where(and(eq(studyPrefsTable.user_id, userId), eq(studyPrefsTable.page_id, ""), sql`${studyPrefsTable.reminded_day} IS DISTINCT FROM ${day}`)),
    );
    if (!claimed || (!reach.inbox && !reach.other)) return false;
    await orm.insert(notificationsTable).values({
      id: id(),
      user_id: userId,
      body,
      page_id: null,
      kind: "study",
      link: "#study",
      push_only: reach.inbox ? null : 1,
    });
    return true;
  });
}
const markDay = async (userId: string, day: string) =>
  await orm
    .update(studyPrefsTable)
    .set({ reminded_day: day })
    .where(and(eq(studyPrefsTable.user_id, userId), eq(studyPrefsTable.page_id, "")));

// Everyone whose reminder is due now. Returns how many were sent.
export async function processStudyReminders(now = Date.now()) {
  const people = await orm
    .select({
      user_id: studyPrefsTable.user_id,
      // Never null here (the WHERE).
      remind_at: sql<string>`${studyPrefsTable.remind_at}`,
      time_zone: studyPrefsTable.time_zone,
      day_start: studyPrefsTable.day_start,
      reminded_day: studyPrefsTable.reminded_day,
      reminder_paused_at: studyPrefsTable.reminder_paused_at,
      updated_at: studyPrefsTable.updated_at,
    })
    .from(studyPrefsTable)
    .innerJoin(usersTable, eq(usersTable.id, studyPrefsTable.user_id))
    .where(and(reminderPrefs(), eq(usersTable.disabled, 0), isNull(usersTable.demo_until)));
  let sent = 0;
  for (const p of people) {
    const zone = studyZone(p.time_zone);
    const dayStart = p.day_start ?? DEFAULT_DAY_START;
    // Cheap first: the time of day, then the log.
    if (reminderStep({ now, zone, dayStart, remindAt: p.remind_at, remindedDay: p.reminded_day, pausedAt: null, lastReview: null, updatedAt: now }).step === "wait") continue;
    const [last] = await orm
      .select({ at: max(reviewLogTable.reviewed_at) })
      .from(reviewLogTable)
      .where(and(eq(reviewLogTable.user_id, p.user_id), isNull(reviewLogTable.undone_at)));
    const state = reminderStep({
      now,
      zone,
      dayStart,
      remindAt: p.remind_at,
      remindedDay: p.reminded_day,
      pausedAt: p.reminder_paused_at === null ? null : Number(p.reminder_paused_at),
      lastReview: last?.at === null || last?.at === undefined ? null : Number(last.at),
      updatedAt: Number(p.updated_at),
    });
    if (state.step === "paused") {
      await markDay(p.user_id, state.day);
      continue;
    }
    if (state.step === "pause") {
      if (await send(p.user_id, state.day, PAUSED_TEXT, true)) sent++;
      continue;
    }
    if (state.step !== "check") continue;
    const studied = await orm
      .select({ one: sql`1` })
      .from(reviewLogTable)
      .where(and(eq(reviewLogTable.user_id, p.user_id), eq(reviewLogTable.day, state.day), isNull(reviewLogTable.undone_at)))
      .limit(1);
    if (studied.length) {
      await markDay(p.user_id, state.day);
      continue;
    }
    const user = await asIdentity(p.user_id);
    if (!user) continue;
    const due = await studyDueEverywhere(user, zone);
    if (!due.due) {
      await markDay(p.user_id, state.day);
      continue;
    }
    if (await send(p.user_id, state.day, reminderText(due.decks.map((d) => ({ title: d.title, due: d.new + d.learning + d.review }))), false)) sent++;
  }
  return sent;
}

declare global {
  var flowplanStudyReminderTimer: ReturnType<typeof setInterval> | undefined;
}
// One round: the reminders sent, null when it did not run – while the
// instance moves or flashcards are switched off for it (#386).
export async function studyReminderRound(): Promise<number | null> {
  if ((await workersPaused()) || (await moduleOff("flashcards"))) return null;
  return await processStudyReminders();
}
export function startStudyReminderWorker(onSent: () => void) {
  if (globalThis.flowplanStudyReminderTimer) return;
  const tick = () => {
    leaderDuty("study-reminders", async () => {
      // Cluster mode: the leader only (modules/platform/cluster/leader.ts).
      if (await studyReminderRound()) onSent();
    }).catch((error) => console.error("Study reminders failed", error));
  };
  globalThis.flowplanStudyReminderTimer = setInterval(tick, REMINDER_INTERVAL_MS);
  globalThis.flowplanStudyReminderTimer.unref();
  tick();
}
