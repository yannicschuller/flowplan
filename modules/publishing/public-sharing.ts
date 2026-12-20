// Who may make something public (#819): publishing a page or a record,
// share links (pages, records, whiteboards, notebooks …) and public forms.
// Two limits, set for the instance (Administration → Grenzen &
// Aufbewahrung) and overridable per account and group like the other
// limits (modules/admin/user-limits.ts: own value, else the most generous group,
// else the default); administrators are exempt:
//
// - publicMinAgeDays: an account may make something public only this many
//   days after it was created, and only with a confirmed e-mail address
//   (0 = no wait and no confirmation needed; hosted instances use 7).
// - publicDaily: at most this many new public links and publications per
//   person within 24 hours (0 = unlimited). Changing an existing
//   publication, a form that stays public or revoking never counts.
//
// Every way to make something public on the server passes assertMayPublish
// – the app, the API and MCP all reach the same commands. The share dialog
// asks publicSharingStatus first and explains when it is allowed.
import { and, eq, gt, lte } from "drizzle-orm";
import { id, lockFor, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { publicShareEventsTable } from "./db-schema/public-share-events";
import { db } from "@/modules/platform/db-driver";
import { HttpError } from "@/modules/platform/http-error";
import { effectiveUserLimits } from "@/modules/admin/user-limits";
import { requireModuleIn } from "@/modules/feature-modules/workspace-modules";
import type { Identity } from "@/modules/shared/types";

export const DAY_MS = 86_400_000;

export type PublicSharingStatus =
  | { allowed: true }
  // until: when it becomes allowed (ms), null when only confirming the
  // address helps.
  | { allowed: false; reason: "age"; until: number; days: number }
  | { allowed: false; reason: "email"; until: null }
  | { allowed: false; reason: "daily"; until: number; daily: number };

export type PublicSharingInput = {
  admin: boolean;
  createdAt: number;
  emailVerified: boolean;
  minAgeDays: number;
  daily: number;
  // When this person made something public within the last 24 hours.
  recent: number[];
  now: number;
};

// Pure: whether a person may make something public now, and if not, why
// and from when.
export function publicSharingVerdict(input: PublicSharingInput): PublicSharingStatus {
  if (input.admin) return { allowed: true };
  if (input.minAgeDays > 0) {
    const until = input.createdAt + input.minAgeDays * DAY_MS;
    if (input.now < until) return { allowed: false, reason: "age", until, days: input.minAgeDays };
    if (!input.emailVerified) return { allowed: false, reason: "email", until: null };
  }
  if (input.daily > 0) {
    const within = input.recent.filter((at) => at > input.now - DAY_MS).sort((a, b) => a - b);
    if (within.length >= input.daily) return { allowed: false, reason: "daily", until: within[within.length - input.daily] + DAY_MS, daily: input.daily };
  }
  return { allowed: true };
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const isoMinute = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ") + " UTC";
// German, as every server message (English in modules/i18n/i18n-errors.ts).
export function publicSharingMessage(status: PublicSharingStatus) {
  if (status.allowed) return "";
  if (status.reason === "age")
    return `Öffentliche Links und Veröffentlichungen sind erst ${status.days} Tage nach dem Erstellen des Kontos möglich – für dich ab ${isoDay(status.until)}.`;
  if (status.reason === "email") return "Bestätige zuerst deine E-Mail-Adresse, um Inhalte öffentlich zu teilen.";
  return `Du hast heute schon ${status.daily} öffentliche Links oder Veröffentlichungen erstellt. Der nächste ist ab ${isoMinute(status.until)} möglich.`;
}

async function inputFor(user: Pick<Identity, "id" | "isAdmin">, now: number): Promise<PublicSharingInput | null> {
  if (user.isAdmin) return null;
  const limits = await effectiveUserLimits(user.id);
  const minAgeDays = limits.publicMinAgeDays || 0,
    daily = limits.publicDaily || 0;
  if (!minAgeDays && !daily) return null;
  // Raw: the dialect's textMs() (a text date as ms) has no builder form.
  const account = minAgeDays
    ? await one<{ created: number | string | null; verified: number }>(
        `SELECT COALESCE(a.created_at,${db.dialect.textMs("u.created_at")}) created,u.email_verified verified
         FROM users u LEFT JOIN local_accounts a ON a.user_id=u.id WHERE u.id=?`,
        user.id,
      )
    : null;
  const recent = daily
    ? (
        await orm
          .select({ at: publicShareEventsTable.at })
          .from(publicShareEventsTable)
          .where(and(eq(publicShareEventsTable.user_id, user.id), gt(publicShareEventsTable.at, now - DAY_MS)))
      ).map((r) => Number(r.at))
    : [];
  return {
    admin: false,
    // An account without a known start counts as new.
    createdAt: account?.created === null || account?.created === undefined ? now : Number(account.created),
    emailVerified: !!account?.verified,
    minAgeDays,
    daily,
    recent,
    now,
  };
}

// For the share dialog: may this person make something public right now?
export async function publicSharingStatus(user: Pick<Identity, "id" | "isAdmin">, now = Date.now()): Promise<PublicSharingStatus> {
  const input = await inputFor(user, now);
  return input ? publicSharingVerdict(input) : { allowed: true };
}

// Before anything new becomes public, inside the command's transaction:
// one person's creations take turns until the commit (PostgreSQL), so
// parallel ones cannot all pass the daily count. Counts the new one.
// `workspaceId`: where it is made public – "Veröffentlichen & öffentliche
// Links" switched off for the instance or that workspace (#836,
// modules/feature-modules/workspace-modules.ts) refuses it, administrators included.
export async function assertMayPublish(user: Pick<Identity, "id" | "isAdmin">, workspaceId: string | null, now = Date.now()) {
  await requireModuleIn("publishing", workspaceId);
  if (user.isAdmin) return;
  await lockFor(`public-shares:${user.id}`);
  const input = await inputFor(user, now);
  if (input) {
    const status = publicSharingVerdict(input);
    if (!status.allowed) throw new HttpError(status.reason === "daily" ? 429 : 403, publicSharingMessage(status));
  }
  // Older than a day no longer counts for anything.
  await orm.delete(publicShareEventsTable).where(and(eq(publicShareEventsTable.user_id, user.id), lte(publicShareEventsTable.at, now - DAY_MS)));
  await orm.insert(publicShareEventsTable).values({ id: id(), user_id: user.id, at: now });
}
