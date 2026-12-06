// Page owners and review dates: a page can name a member who looks after
// it and a date by which it should be checked again ("Prüfdatum"), either
// once or every N days. Once the date has passed, the page shows a hint and
// its owner gets one reminder per due date; "Geprüft" moves the date on by
// the interval (from today) or clears a one-off date. Marked by the owner,
// the review also verifies the page ("Geprüft bis …", #806,
// lib/page-verification.ts). Archived pages (lib/page-archive.ts) are out
// of the upkeep: no hint in "waiting for review", no reminders.
import { z } from "zod";
import { all, id, one, run, transaction } from "./db";
import { HttpError } from "./auth";
import { pageRole, requirePage } from "./permissions";
import { Temporal } from "./date-values";
import type { Identity, Page } from "./types";
import { leaderDuty } from "./cluster/leader";
import { workersPaused } from "./instance-read-only";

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
export async function setPageOwner(user: Identity, input: unknown) {
  const b = z.object({ pageId: z.string().uuid(), ownerId: z.string().min(1).max(60).nullable() }).parse(input);
  const page = await requirePage(user, b.pageId, true);
  if (b.ownerId) await checkOwner(page, b.ownerId);
  // Another owner has not confirmed anything yet: the badge goes.
  await run(
    "UPDATE pages SET owner_id=?,review_notified=NULL,verified_at=CASE WHEN owner_id IS NOT DISTINCT FROM ? THEN verified_at ELSE NULL END,verified_by=CASE WHEN owner_id IS NOT DISTINCT FROM ? THEN verified_by ELSE NULL END WHERE id=?",
    b.ownerId,
    b.ownerId,
    b.ownerId,
    page.id,
  );
  return { ok: true };
}

// Command "page.review": { pageId, reviewAt?, everyDays?, done? }. An
// interval without a date starts from today; `done` marks the page as
// reviewed.
export async function setPageReview(user: Identity, input: unknown) {
  const b = z
    .object({
      pageId: z.string().uuid(),
      reviewAt: day.nullable().optional(),
      everyDays: z.number().int().min(1).max(3650).nullable().optional(),
      done: z.literal(true).optional(),
    })
    .parse(input);
  const page = (await requirePage(user, b.pageId, true)) as Page & { review_at: string | null; review_every_days: number | null };
  // Not reviewed (nor verified) unseen: behind a journal PIN or a
  // protection this session has not opened (#950).
  const { requireUnlocked } = await import("./journal-extras");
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
  await run(
    `UPDATE pages SET review_at=?,review_every_days=?,review_notified=CASE WHEN review_at IS NOT DISTINCT FROM ? THEN review_notified ELSE NULL END,
       verified_at=${verified ? "?" : b.done ? "NULL" : "CASE WHEN review_at IS NOT DISTINCT FROM ? THEN verified_at ELSE NULL END"},
       verified_by=${verified ? "?" : b.done ? "NULL" : "CASE WHEN review_at IS NOT DISTINCT FROM ? THEN verified_by ELSE NULL END"} WHERE id=?`,
    at,
    every,
    at,
    ...(verified ? [today(), user.id] : b.done ? [] : [at, at]),
    page.id,
  );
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
  const due = await all<Due>(
    `SELECT id,title,review_at,owner_id,review_notified FROM pages
     WHERE review_at IS NOT NULL AND review_at<=? AND owner_id IS NOT NULL AND deleted_at IS NULL AND archived_at IS NULL
       AND review_notified IS DISTINCT FROM review_at`,
    today(now),
  );
  for (const p of due) {
    const owner = await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0", p.owner_id);
    const page = await one<Page>("SELECT * FROM pages WHERE id=?", p.id);
    if (!owner || !page || !(await pageRole({ ...owner, groups: [], isAdmin: false }, page))) continue;
    await transaction(async () => {
      if (!(await run("UPDATE pages SET review_notified=? WHERE id=? AND review_notified IS DISTINCT FROM ?", p.review_at, p.id, p.review_at)).changes) return;
      await run(
        "INSERT INTO notifications(id,user_id,body,page_id,kind) VALUES(?,?,?,?,'reminder')",
        id(),
        p.owner_id,
        `„${(p.title || "Ohne Titel").slice(0, 200)}“ wartet auf deine Prüfung`,
        p.id,
      );
      sent++;
    });
  }
  return sent;
}

const runtime = globalThis as typeof globalThis & { flowplanReviewTimer?: ReturnType<typeof setInterval> };
export function startReviewWorker(onSent: () => void) {
  if (runtime.flowplanReviewTimer) return;
  const tick = () => leaderDuty("page-reviews", async () => {
    // Cluster mode: the leader only (lib/cluster/leader.ts).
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
