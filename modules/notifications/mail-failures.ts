// Given-up e-mails (#1208): messages modules/notifications/mail.ts gave up after
// MAIL_ATTEMPTS attempts. They count as an incident (Administration → E-Mail,
// the instance's health) until an administrator
// - marks them as resolved: they stay in the history ("Erledigt", with when
//   and by whom) and are removed MAIL_RESOLVED_KEEP_DAYS later,
// - sends them again: back in the queue with fresh attempts, or
// - discards them: removed at once.
// A later e-mail that reaches the same address resolves earlier given-up
// ones to it by itself (modules/notifications/mail.ts flushMailQueue, acked_by NULL).
// New failures after an acknowledgement count again. Every action is an
// audit entry (admin.mail.*). Never the subject or the body: the address
// masked ("j•••@example.org"), the SMTP error and the times.
import { z } from "zod";
import { all, audit, run } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { maskEmail } from "@/modules/shared/mask-email";
import { MAIL_ATTEMPTS, dispatchMail } from "./mail";
import type { Identity } from "@/modules/shared/types";

const givenUp = (p = "") => `${p}sent_at IS NULL AND ${p}attempts>=${MAIL_ATTEMPTS}`;
// How many of each list the page shows.
const SHOWN = 50;

type Row = { id: string; recipient: string; error: string | null; attempts: number; failed_at: number | null; next_at: number; acked_at: number | null; acked_by: string | null; acked_name: string | null };

const item = (r: Row) => ({
  id: r.id,
  recipient: maskEmail(r.recipient),
  error: r.error || "",
  attempts: Number(r.attempts),
  // Before #1208 the time of the last attempt was not kept: the next one's.
  failedAt: Number(r.failed_at ?? r.next_at),
  resolvedAt: r.acked_at === null ? null : Number(r.acked_at),
  // null with resolvedAt: resolved by itself (a later e-mail went out).
  resolvedBy: r.acked_by ? r.acked_name || "" : null,
});
export type MailFailure = ReturnType<typeof item>;

const select = (where: string, order: string) =>
  all<Row>(
    `SELECT q.id,q.recipient,q.error,q.attempts,q.failed_at,q.next_at,q.acked_at,q.acked_by,u.name acked_name
     FROM mail_queue q LEFT JOIN users u ON u.id=q.acked_by WHERE ${givenUp("q.")} AND ${where} ORDER BY ${order} LIMIT ${SHOWN}`,
  );

// The open ones (newest first) and the history of resolved ones.
export async function mailFailures() {
  const counts = await all<{ open: number; done: number }>(
    `SELECT COALESCE(SUM(CASE WHEN acked_at IS NULL THEN 1 ELSE 0 END),0) open,COALESCE(SUM(CASE WHEN acked_at IS NULL THEN 0 ELSE 1 END),0) done FROM mail_queue WHERE ${givenUp()}`,
  );
  return {
    open: (await select("q.acked_at IS NULL", "COALESCE(q.failed_at,q.next_at) DESC,q.id")).map(item),
    resolved: (await select("q.acked_at IS NOT NULL", "q.acked_at DESC,q.id")).map(item),
    openTotal: Number(counts[0]?.open || 0),
    resolvedTotal: Number(counts[0]?.done || 0),
  };
}
export type MailFailures = Awaited<ReturnType<typeof mailFailures>>;

// One message (`id`, open or resolved) or, without `id`, every open one.
export const mailFailureActionSchema = z.object({
  action: z.enum(["mail.resolve", "mail.retry", "mail.discard"]),
  id: z.string().min(1).max(100).optional(),
});

export async function mailFailureAction(admin: Identity, input: Parameters<typeof mailFailureActionSchema.parse>[0], now = Date.now()) {
  const b = mailFailureActionSchema.parse(input);
  const which = b.id ? { sql: `id=? AND ${givenUp()}`, args: [b.id] } : { sql: `${givenUp()} AND acked_at IS NULL`, args: [] };
  let changed = 0;
  switch (b.action) {
    case "mail.resolve":
      changed = (await run(`UPDATE mail_queue SET acked_at=?,acked_by=? WHERE ${which.sql} AND acked_at IS NULL`, now, admin.id, ...which.args)).changes;
      break;
    case "mail.retry":
      // Fresh attempts, due now; the last error stays until the next try.
      changed = (await run(`UPDATE mail_queue SET attempts=0,next_at=?,queued_at=?,acked_at=NULL,acked_by=NULL WHERE ${which.sql}`, now, now, ...which.args)).changes;
      break;
    case "mail.discard":
      changed = (await run(`DELETE FROM mail_queue WHERE ${which.sql}`, ...which.args)).changes;
      break;
  }
  if (b.id && !changed && b.action !== "mail.resolve") throw new HttpError(404, "Diese E-Mail ist nicht mehr in der Liste.");
  if (changed) await audit(admin.id, `admin.${b.action}`, b.id || "instance", b.id ? "" : `${changed}`);
  if (b.action === "mail.retry" && changed) dispatchMail().catch((cause: unknown) => console.error("E-Mail-Versand fehlgeschlagen", cause));
  return { changed: Number(changed) };
}
