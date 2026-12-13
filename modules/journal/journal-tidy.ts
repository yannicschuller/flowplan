// The daily tidying of empty journal days (#547). A journal judges its days
// of the last week when a new day's page is made (modules/journal/journal.ts
// rollJournal → sweepEmptyDays) – a journal nobody opens kept its empty
// days, for instance those a workflow made. Once a day the server runs the
// same sweep over every journal with days in that window: the one rule
// (modules/journal/journal-days.ts emptyJournalDay) with the same exceptions – a day a
// person took back out of the trash, "Tage mit erledigten Aufgaben
// behalten" – into the trash only (audit journal.dayTrashed, so opening the
// date brings it back), never deleted for good.
//
// Which days. A journal keeps no time zone of its own: the zone the
// journal's people send (journalZone) belongs to a request, and a journal
// nobody opens has none. So the run goes by the zone in which a day begins
// last (UTC−12): when a date has begun there, it has begun everywhere –
// the run is "after midnight" in whatever zone the journal is kept. Left
// alone are that date, which may still be today somewhere, and the day
// before it, which may be yesterday somewhere: a workflow may still append
// to yesterday (the step "An Journaltag anhängen" spares the day before as
// well, modules/journal/journal.ts ensureJournalDay). So the run passes the day before
// as `today` to the sweep, which judges only the days before that – days
// before yesterday in every time zone. "An diesem Tag erledigt" is read
// without a zone (in any time zone, so a day rather stays).
//
// Who acts: the journal's creator, as the background sees them (no
// session, no admin rights) and only while they may still edit it – the
// person whose opening the journal would tidy it in the same way, so the
// trash entry and the audit look like the journal's own tidying. Left out:
// journals behind a PIN (a background run has no unlocked session, like
// workflows) and journals in an encrypted space (the server cannot read
// their days).
import { sql } from "drizzle-orm";
import { all, one, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { instanceSettingsTable } from "@/modules/platform/db-schema/instance-settings";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { pageRole } from "@/modules/workspaces/permissions";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { behindJournalPin } from "@/modules/workspaces/lock-ancestors";
import { TIDY_DAYS, tidyJournalDays } from "./journal";
import type { Identity, Page, User } from "@/modules/shared/types";

const RUN_KEY = "journal-tidy-run";
// The zone in which a day begins last (UTC−12, no daylight saving).
const LAST_ZONE_MS = 12 * 3600e3;
const shiftDay = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
// The newest date that has begun in every time zone at `now`.
export const begunEverywhere = (now: number) => new Date(now - LAST_ZONE_MS).toISOString().slice(0, 10);
// The first day the run leaves alone: the day before begunEverywhere (it
// may be yesterday somewhere). The sweep judges only days before it.
export const tidyCutoff = (now: number) => shiftDay(begunEverywhere(now), -1);

// The creator of the journal, as the background sees them.
async function journalActor(journal: Page): Promise<Identity | null> {
  if (!journal.created_by) return null;
  // Raw SQL: the row is read as a User (modules/shared/types), a shape the table's schema does not give.
  const user = await one<User>("SELECT * FROM users WHERE id=? AND disabled=0", journal.created_by);
  if (!user || user.demo_until) return null;
  const actor: Identity = { ...user, groups: [], isAdmin: false };
  const role = await pageRole(actor, journal);
  return role === "editor" || role === "owner" ? actor : null;
}

// One sweep over every journal with days in the window (the sweep's own
// window: dated in the last week, or made in the last week). Each journal
// in a transaction of its own: one that fails leaves the others alone.
export async function tidyEmptyJournalDays(now = Date.now()) {
  const today = tidyCutoff(now);
  // Raw SQL: the rows are read as a Page (modules/shared/types), a shape the table's schema does not give.
  const journals = await all<Page>(
    `SELECT j.* FROM pages j WHERE j.kind='journal' AND j.deleted_at IS NULL AND EXISTS(
       SELECT 1 FROM pages p LEFT JOIN journal_day_meta m ON m.page_id=p.id
       WHERE p.parent_id=j.id AND p.journal_date IS NOT NULL AND p.journal_date<? AND p.deleted_at IS NULL
         AND (p.journal_date>=? OR m.created_at>=?))
     ORDER BY j.id`,
    today,
    shiftDay(today, -TIDY_DAYS),
    Date.now() - TIDY_DAYS * 86400e3,
  );
  const result = { journals: 0, trashed: 0 };
  for (const journal of journals) {
    try {
      if (await isEncryptedPage(journal)) continue;
      if (await behindJournalPin(journal)) continue;
      const actor = await journalActor(journal);
      if (!actor) continue;
      const trashed = await transaction(async () => {
        // Judged as it is now: the journal may have changed since the list.
        // Raw SQL: read as a Page.
        const current = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", journal.id);
        return current ? await tidyJournalDays(actor, current, today) : 0;
      }, actor);
      result.journals++;
      result.trashed += trashed;
    } catch (error) {
      console.error("Journal tidying failed", journal.id, error);
    }
  }
  return result;
}

// Whether the run for this date is still due – claimed at once, so one
// instance runs it, once a day.
export async function claimJournalTidy(now = Date.now()) {
  const value = JSON.stringify({ day: begunEverywhere(now) });
  const moved = await changes(
    orm
      .insert(instanceSettingsTable)
      .values({ key: RUN_KEY, value })
      .onConflictDoUpdate({
        target: instanceSettingsTable.key,
        set: { value: sql`excluded.value` },
        setWhere: sql`${instanceSettingsTable.value} <> excluded.value`,
      }),
  );
  return moved > 0;
}
// One round of the worker: nothing while the instance is read-only (a
// move, modules/instance/instance-read-only.ts) – the day stays unclaimed, so the run
// follows once the instance writes again.
export async function journalTidyRound(now = Date.now()) {
  if (await workersPaused()) return null;
  if (!(await claimJournalTidy(now))) return null;
  return await tidyEmptyJournalDays(now);
}

declare global {
  var flowplanJournalTidyTimer: ReturnType<typeof setInterval> | undefined;
}
// Hourly, the leader's duty (modules/platform/cluster/leader.ts); the run itself once a
// day (claimJournalTidy).
export function startJournalTidyWorker() {
  if (globalThis.flowplanJournalTidyTimer) return;
  const tick = () =>
    leaderDuty("journal-tidy", () => journalTidyRound()).catch((error) => console.error("Journal tidying failed", error));
  setTimeout(tick, 240_000).unref?.();
  globalThis.flowplanJournalTidyTimer = setInterval(tick, 3600_000);
  globalThis.flowplanJournalTidyTimer.unref?.();
}
