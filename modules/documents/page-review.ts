// Page owners and review dates: a page can name a member who looks after
// it and a date by which it should be checked again ("Prüfdatum"), either
// once or every N days. Once the date has passed, the page shows a hint and
// its owner gets one reminder per due date; "Geprüft" moves the date on by
// the interval (from today) or clears a one-off date. Marked by the owner,
// the review also verifies the page ("Geprüft bis …", #806,
// modules/documents/page-verification.ts). Archived pages (modules/document-model/page-archive.ts) are out
// of the upkeep: no hint in "waiting for review", no reminders.
import { z } from "zod";
import { and, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { id, one, transaction } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole, requirePage } from "@/modules/workspaces/permissions";
import { Temporal } from "@/modules/shared/date-values";
import type { Identity, Page } from "@/modules/shared/types";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => {
  try {
    Temporal.PlainDate.from(v);
    return true;
  } catch {
    return false;
  }
});
const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
const addDays = (date: string, days: number) => Temporal.PlainDate.from(date).add({ days }).toString();

// Who may own a page: a member (not a guest) of its workspace who can read it.
async function checkOwner(page: Page, ownerId: string) {
  // Raw: a whole user, it goes to pageRole as an Identity.
  const member = await one<Identity>(
    `SELECT u.* FROM users u JOIN members m ON m.user_id=u.id AND m.workspace_id=?
     WHERE u.id=? AND u.disabled=0 AND NOT EXISTS(SELECT 1 FROM workspace_guests g WHERE g.workspace_id=m.workspace_id AND g.user_id=u.id)`,
    page.workspace_id,
    ownerId,
  );
  if (!member) throw new HttpError(400, "Besitzer muss Mitglied des Arbeitsbereichs sein.");
  if (!(await pageRole({ ...member, groups: [], isAdmin: false }, page)))
    throw new HttpError(400, "Der Besitzer hat keinen Zugriff auf diese Seite.");
}

// Command "page.owner": { pageId, ownerId | null }.
export const pageOwnerInput = z.object({ pageId: z.string().uuid(), ownerId: z.string().min(1).max(60).nullable() });
export async function setPageOwner(user: Identity, b: z.output<typeof pageOwnerInput>) {
  const page = await requirePage(user, b.pageId, true);
  if (b.ownerId) await checkOwner(page, b.ownerId);
  // Another owner has not confirmed anything yet: the badge goes.
  const p = pagesTable;
  await orm
    .update(p)
    .set({
      owner_id: b.ownerId,
      review_notified: null,
      verified_at: sql`case when ${p.owner_id} is not distinct from ${b.ownerId} then ${p.verified_at} else null end`,
      verified_by: sql`case when ${p.owner_id} is not distinct from ${b.ownerId} then ${p.verified_by} else null end`,
    })
    .where(eq(p.id, page.id));
  return { ok: true };
}

// Command "page.review": { pageId, reviewAt?, everyDays?, done? }. An
// interval without a date starts from today; `done` marks the page as
// reviewed.
export const pageReviewInput = z.object({
  pageId: z.string().uuid(),
  reviewAt: day.nullable().optional(),
  everyDays: z.number().int().min(1).max(3650).nullable().optional(),
  done: z.literal(true).optional(),
});
export async function setPageReview(user: Identity, b: z.output<typeof pageReviewInput>) {
  const page = (await requirePage(user, b.pageId, true)) as Page & { review_at: string | null; review_every_days: number | null };
  // Not reviewed (nor verified) unseen: behind a journal PIN or a
  // protection this session has not opened (#950).
  const { requireUnlocked } = await import("@/modules/page-locks/page-locks");
  await requireUnlocked(user, page);
  const every = b.everyDays !== undefined ? b.everyDays : page.review_every_days;
  let at = b.reviewAt !== undefined ? b.reviewAt : page.review_at;
  if (b.done) {
    if (!page.review_at) throw new HttpError(400, "Für diese Seite ist keine Prüfung geplant.");
    at = every ? addDays(today(), every) : null;
  } else if (!at && every) at = addDays(today(), every);
  // Verified (#806): a review the owner marks confirms the page until the
  // next date. Marked by someone else, or a date changed by hand, it is
  // no longer confirmed by the owner.
  const verified = !!b.done && !!page.owner_id && page.owner_id === user.id;
  const p = pagesTable;
  const sameDate = sql`${p.review_at} is not distinct from ${at}`;
  await orm
    .update(p)
    .set({
      review_at: at,
      review_every_days: every,
      review_notified: sql`case when ${sameDate} then ${p.review_notified} else null end`,
      verified_at: verified ? today() : b.done ? null : sql`case when ${sameDate} then ${p.verified_at} else null end`,
      verified_by: verified ? user.id : b.done ? null : sql`case when ${sameDate} then ${p.verified_by} else null end`,
    })
    .where(eq(p.id, page.id));
  return { ok: true, reviewAt: at, everyDays: every, verified: verified ? today() : null };
}

type Due = { id: string; title: string; review_at: string; owner_id: string; review_notified: string | null };

// Pages whose review is due, owned by this person (the "waiting for review"
// list; bootstrap carries it for the start page).
export function reviewsDue(user: Identity, pages: (Page & { owner_id?: string | null; review_at?: string | null })[]) {
  const day = today();
  return pages
    .filter((p) => !p.deleted_at && !p.archived_at && p.owner_id === user.id && p.review_at && p.review_at <= day)
    .map((p) => ({ pageId: p.id, title: p.title, reviewAt: p.review_at! }))
    .sort((a, b) => a.reviewAt.localeCompare(b.reviewAt));
}

// Daily reminders (run by a background tick): one inbox notification per
// page and due date for its owner, while the owner can still read the page.
export async function processPageReviews(now = Date.now()) {
  let sent = 0;
  const p = pagesTable;
  const due = (await orm
    .select({ id: p.id, title: p.title, review_at: p.review_at, owner_id: p.owner_id, review_notified: p.review_notified })
    .from(p)
    .where(
      and(
        isNotNull(p.review_at),
        lte(p.review_at, today(now)),
        isNotNull(p.owner_id),
        isNull(p.deleted_at),
        isNull(p.archived_at),
        sql`${p.review_notified} is distinct from ${p.review_at}`,
      ),
    )) as Due[];
  for (const d of due) {
    // Raw: a whole user and page, they go to pageRole.
    const owner = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0", d.owner_id);
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", d.id);
    if (!owner || !page || !(await pageRole({ ...owner, groups: [], isAdmin: false }, page))) continue;
    await transaction(async () => {
      if (!(await changes(orm.update(p).set({ review_notified: d.review_at }).where(and(eq(p.id, d.id), sql`${p.review_notified} is distinct from ${d.review_at}`))))) return;
      await orm.insert(notificationsTable).values({
        id: id(),
        user_id: d.owner_id,
        body: `„${(d.title || "Ohne Titel").slice(0, 200)}“ wartet auf deine Prüfung`,
        page_id: d.id,
        kind: "reminder",
      });
      sent++;
    });
  }
  return sent;
}

const runtime: typeof globalThis & { flowplanReviewTimer?: ReturnType<typeof setInterval> } = globalThis;
export function startReviewWorker(onSent: () => void) {
  if (runtime.flowplanReviewTimer) return;
  const tick = () => leaderDuty("page-reviews", async () => {
    // Cluster mode: the leader only (modules/platform/cluster/leader.ts).
    if (await workersPaused()) return;
    try {
      if (await processPageReviews()) onSent();
    } catch (error) {
      console.error("Page reviews failed", error);
    }
  });
  runtime.flowplanReviewTimer = setInterval(tick, 60 * 60_000);
  runtime.flowplanReviewTimer.unref();
  setTimeout(tick, 30_000).unref();
}
