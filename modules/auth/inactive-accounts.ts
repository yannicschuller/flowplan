// Accounts that have not signed in (or used a session) for the configured number of days are
// disabled (Administration → Instanz) as dormant (users.disabled_reason
// 'inactive'). A dormant account loses its sessions and API tokens stop
// working; its owner wakes it up with a sign-in and the e-mail link that
// follows, SSO and LDAP at once, an admin by enabling it
// (modules/auth/dormant-accounts.ts).
//
// After a second, longer number of days without any use they are deleted
// (deleteInactiveAccounts): an e-mail 14 days and one 3 days before name the
// day and carry a "Konto behalten" link; signing in before it, the link (or
// an admin enabling a disabled account) keeps the account. Without e-mail
// delivery, an address or for administrators nothing is deleted.
import { displayDate } from "@/modules/shared/display-date";
import { and, eq, isNotNull } from "drizzle-orm";
import { all, run, transaction } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { sessionsTable } from "@/modules/platform/db-schema/sessions";
import { usersTable } from "@/modules/platform/db-schema/users";
import { instanceSettings } from "@/modules/instance/instance-settings";
import {
  mailConfig,
  mailEscape,
  mailLayout,
  queueMail,
} from "@/modules/notifications/mail";
import { deleteInactiveAccount } from "./account-deletion";
import { fireBeforeDeletion } from "./dead-man-switch";
import { userLocale } from "@/modules/platform/user-locale";
import { DORMANT, keepLink } from "./dormant-accounts";
import { db } from "@/modules/platform/db-driver";
import { type Locale } from "@/modules/i18n/i18n";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";

export async function disableInactiveAccounts(now = Date.now()) {
  const days = (await instanceSettings()).inactiveDays;
  if (!days) return [];
  const cutoff = now - days * 86400_000;
  // Long sessions (stay signed in, the apps) rarely sign in anew: their use
  // counts as activity too, in the browser and through the apps' widgets –
  // and being woken up or kept by a link, or enabled by an admin
  // (last_active_at), so the next check does not disable it again at once.
  // Raw: the dialect's greatest() and textMs().
  const stale = await all<{ id: string }>(
    `SELECT id FROM users u WHERE disabled=0 AND demo_until IS NULL
       AND ${db.dialect.greatest(`COALESCE(last_login_at, ${db.dialect.textMs("created_at")})`, "COALESCE(last_active_at,0)")} < ?
       AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=u.id AND s.last_seen>=?)
       AND NOT EXISTS (SELECT 1 FROM mobile_devices d WHERE d.user_id=u.id AND d.last_seen_at>=?)`,
    cutoff,
    cutoff,
    cutoff,
  );
  for (const u of stale) {
    await orm
      .update(usersTable)
      .set({ disabled: 1, disabled_reason: DORMANT })
      .where(and(eq(usersTable.id, u.id), eq(usersTable.disabled, 0)));
    await orm.delete(sessionsTable).where(eq(sessionsTable.user_id, u.id));
    // Raw: the dialect's randomHex() id.
    await run(
      `INSERT INTO audit(id,actor_id,action,resource_id,detail) VALUES(${db.dialect.randomHex()},NULL,'user.inactive',?,?)`,
      u.id,
      `${days} Tage ohne Anmeldung`,
    );
  }
  return stale.map((u) => u.id);
}

const DAY = 86400_000;
export const DELETION_NOTICE_DAYS = 14;
export const DELETION_REMINDER_DAYS = 3;

// The last sign of use: a sign-in, a session, the apps, the open app (or
// the account's creation).
// (A function: the dialect is known once the database is chosen.)
const LAST_USE = () =>
  db.dialect.greatest(
    "COALESCE(u.last_login_at,0)",
    "COALESCE(u.last_active_at,0)",
    "\n  COALESCE((SELECT max(s.last_seen) FROM sessions s WHERE s.user_id=u.id),0)",
    "\n  COALESCE((SELECT max(d.last_seen_at) FROM mobile_devices d WHERE d.user_id=u.id),0)",
    `\n  ${db.dialect.textMs("u.created_at")}`,
  );

// No deletion pending.
const NOT_PENDING = { deletion_notice_at: null, deletion_reminder_at: null, deletion_due_at: null };

type Candidate = {
  id: string;
  name: string;
  email: string;
  disabled: number;
  reason: string | null;
  last: number;
  notice: number | null;
  reminder: number | null;
  due: number | null;
  admin: number;
};

type InactiveDeletions = { noticed: string[]; reminded: string[]; deleted: string[]; kept: string[] };

export async function deleteInactiveAccounts(now = Date.now()) {
  const days = (await instanceSettings()).deleteInactiveDays;
  const done: InactiveDeletions = {
    noticed: [],
    reminded: [],
    deleted: [],
    kept: [],
  };
  if (!days) {
    // Switched off: nothing pending any more.
    await orm.update(usersTable).set(NOT_PENDING).where(isNotNull(usersTable.deletion_due_at));
    return done;
  }
  // Nobody is deleted without being told first.
  if (!mailConfig()) return done;
  // Raw: LAST_USE (the dialect's greatest() and textMs()).
  const people = await all<Candidate>(
    `SELECT u.id,u.name,u.email,u.disabled,u.disabled_reason reason,${LAST_USE()} last,u.deletion_notice_at notice,u.deletion_reminder_at reminder,u.deletion_due_at due,
       EXISTS (SELECT 1 FROM local_accounts a WHERE a.user_id=u.id AND a.is_admin=1) admin
     FROM users u WHERE u.demo_until IS NULL AND u.subject NOT LIKE 'deleted:%'`,
  );
  for (const p of people) {
    // Used since the notice: the account stays.
    if (p.notice && p.last > p.notice) {
      await orm.update(usersTable).set(NOT_PENDING).where(eq(usersTable.id, p.id));
      done.kept.push(p.id);
      continue;
    }
    if (p.admin || !/^[^\s@]+@[^\s@]+$/.test(p.email || "")) continue;
    if (!p.due) {
      const deleteAt = p.last + days * DAY;
      if (now < deleteAt - DELETION_NOTICE_DAYS * DAY) continue;
      // Never sooner than the notice promises.
      const due = Math.max(deleteAt, now + DELETION_NOTICE_DAYS * DAY);
      await orm.update(usersTable).set({ deletion_notice_at: now, deletion_due_at: due }).where(eq(usersTable.id, p.id));
      await deletionMail(p, due, days, now, false);
      done.noticed.push(p.id);
      continue;
    }
    if (now >= p.due) {
      await transaction(async () => {
        // Armed inactivity messages (#282) go out first: they would never
        // go out once the account is gone.
        await fireBeforeDeletion(p.id, now);
        const plan = await deleteInactiveAccount(p.id);
        // Raw: the dialect's randomHex() id.
        await run(
          `INSERT INTO audit(id,actor_id,action,resource_id,detail) VALUES(${db.dialect.randomHex()},NULL,'user.inactiveDeleted',?,?)`,
          p.id,
          `${plan.name} · ${days} Tage ohne Nutzung`,
        );
      });
      done.deleted.push(p.id);
      continue;
    }
    if (!p.reminder && now >= p.due - DELETION_REMINDER_DAYS * DAY) {
      await orm.update(usersTable).set({ deletion_reminder_at: now }).where(eq(usersTable.id, p.id));
      await deletionMail(p, p.due, days, now, true);
      done.reminded.push(p.id);
    }
  }
  return done;
}

// The e-mail before the deletion, in the person's language.
async function deletionMail(
  p: Candidate,
  due: number,
  days: number,
  now: number,
  reminder: boolean,
) {
  const locale: Locale = await userLocale(p.id);
  const de = locale === "de";
  const instance = (await instanceSettings()).name || "K-Note";
  const date = displayDate(due);
  const away = Math.max(1, Math.floor((now - p.last) / DAY));
  // Locked by an administrator: only they can keep it. Otherwise one click
  // on "Konto behalten" keeps it – and wakes it up if it rests.
  const locked = !!p.disabled && p.reason !== DORMANT;
  const subject = de
    ? `${reminder ? "Erinnerung: " : ""}Dein Konto bei ${instance} wird am ${date} gelöscht`
    : `${reminder ? "Reminder: " : ""}Your ${instance} account will be deleted on ${date}`;
  const title = de
    ? "Dein Konto wird bald gelöscht"
    : "Your account will be deleted soon";
  const lines = [
    de ? `Hallo ${p.name},` : `Hi ${p.name},`,
    de
      ? `du hast ${instance} seit ${away} Tagen nicht genutzt. Konten ohne Nutzung werden hier nach ${days} Tagen gelöscht – deines am ${date}.`
      : `you have not used ${instance} for ${away} days. Accounts without use are deleted here after ${days} days – yours on ${date}.`,
    locked
      ? de
        ? "Dein Konto ist gesperrt. Wenn du es behalten möchtest, wende dich vor diesem Tag an die Administration dieser K-Note-Instanz – sie kann es wieder freischalten."
        : "Your account is locked. If you want to keep it, contact the administrators of this K-Note instance before that day – they can enable it again."
      : p.disabled
        ? de
          ? "Dein Konto ruht, weil du dich länger nicht angemeldet hast. Wenn du es behalten möchtest, klicke vorher auf „Konto behalten“ – dann ist es sofort wieder aktiv, und alles bleibt, wie es ist."
          : "Your account is dormant because you have not signed in for a while. If you want to keep it, click “Keep account” before then – it is active again right away and everything stays as it is."
        : de
          ? "Wenn du dein Konto behalten möchtest, klicke vorher auf „Konto behalten“ oder melde dich vorher einfach einmal an. Dann bleibt alles, wie es ist. Vorher kannst du deine Inhalte auch exportieren."
          : "If you want to keep your account, click “Keep account” or simply sign in once before then and everything stays as it is. You can also export your content first.",
    de
      ? "Beim Löschen werden deine persönlichen Daten entfernt, ebenso Arbeitsbereiche und private Bereiche, die nur dir gehören. Was du in gemeinsamen Arbeitsbereichen geschrieben hast, bleibt dort unter „Gelöschtes Konto“ erhalten."
      : "Deleting removes your personal data and the workspaces and private spaces only you belong to. What you wrote in shared workspaces stays there under “Deleted account”.",
  ];
  const action = locked
    ? undefined
    : { label: de ? "Konto behalten" : "Keep account", url: await keepLink(p.id, due) };
  const text = `${lines.join("\n\n")}${action ? `\n\n${action.label}: ${action.url}` : ""}\n`;
  await queueMail(
    p.email,
    subject,
    text,
    await mailLayout(title, lines.map(mailEscape), action, locale),
  );
}

const runtime: typeof globalThis & {
  flowplanInactiveTimer?: ReturnType<typeof setInterval>;
} = globalThis;
export function startInactiveWorker() {
  if (runtime.flowplanInactiveTimer) return;
  runtime.flowplanInactiveTimer = setInterval(() => leaderDuty("inactive-accounts", async () => {
    // Cluster mode: the leader only (modules/platform/cluster/leader.ts).
    if (await workersPaused()) return;
    try {
      await disableInactiveAccounts();
      await deleteInactiveAccounts();
    } catch (error) {
      console.error("Prüfung inaktiver Konten fehlgeschlagen", error);
    }
  }), 6 * 3600_000);
  runtime.flowplanInactiveTimer.unref?.();
}
