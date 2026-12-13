import { isOneOf } from "@/modules/shared/is-one-of";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { notificationPrefsTable } from "@/modules/platform/db-schema/notification-prefs";
import { usersTable } from "@/modules/platform/db-schema/users";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import type { CommandRunner } from "@/modules/platform/command-runner";
import type { Identity } from "@/modules/shared/types";
import {
  adminOnlyKinds,
  inboxFreeKinds,
  kindsFor,
  incidentThresholds,
  notificationDefaults,
  notificationKinds,
  type IncidentThreshold,
  type NotificationKind,
  type NotificationPrefs,
} from "@/modules/platform/notification-kinds";
export { notificationKinds, type NotificationKind, type NotificationPrefs };

const np = notificationPrefsTable;
const kindIds = kindsFor(true);

// Unset kinds follow notificationDefaults.
export async function notificationPrefs(user: Identity): Promise<NotificationPrefs> {
  const stored = new Map(
    (await orm
      .select({ kind: np.kind, inbox: np.inbox, push: np.push, email: np.email, messenger: np.messenger })
      .from(np)
      .where(eq(np.user_id, user.id))).map((p) => [p.kind, p]),
  );
  const prefs = { ...notificationDefaults };
  for (const kind of kindIds) {
    const p = stored.get(kind);
    prefs[kind] = {
      inbox: p ? !!p.inbox : notificationDefaults[kind].inbox,
      push: p ? !!p.push : notificationDefaults[kind].push,
      email: p ? !!p.email : notificationDefaults[kind].email,
      // NULL: saved before the chat apps existed – the default applies.
      messenger: p && p.messenger !== null ? !!p.messenger : notificationDefaults[kind].messenger,
    };
  }
  return prefs;
}
// The severity from which an administrator hears about incidents of the
// instance (Settings → Notifications); "all" when never chosen.
export async function incidentThreshold(userId: string): Promise<IncidentThreshold> {
  const value = (await orm
    .select({ min_severity: np.min_severity })
    .from(np)
    .where(and(eq(np.user_id, userId), eq(np.kind, "incident")))
    .limit(1))[0]?.min_severity;
  return isOneOf(incidentThresholds, value) ? value : "all";
}

export async function setNotificationPref(user: Identity, input: Parameters<CommandRunner>[1]) {
  const b = z
    .object({
      kind: z.enum(kindIds),
      // Each channel optional (#945): a channel left out keeps what is
      // stored now, so a tab sends only the switch it changed and does not
      // write back channels another tab or app changed meanwhile.
      inbox: z.boolean().optional(),
      push: z.boolean().optional(),
      email: z.boolean().optional(),
      messenger: z.boolean().optional(),
      // Only for "incident": from which severity on (incidentThresholds).
      threshold: z.enum(incidentThresholds).optional(),
    })
    .parse(input);
  // Incidents of the instance are for administrators only.
  if (adminOnlyKinds.includes(b.kind) && !user.isAdmin)
    throw new HttpError(403, ct("Nur Administratoren bekommen Sicherheitsvorfälle der Instanz.", "Only administrators get security incidents of the instance."));
  if (b.threshold && b.kind !== "incident") throw new HttpError(400, ct("Eine Schwelle gibt es nur für Sicherheitsvorfälle.", "Only security incidents have a threshold."));
  // The person's row locked (PostgreSQL): two changes of one kind at once
  // do not both start from the same channels.
  await orm.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, user.id)).limit(1).for("update");
  const current = (await notificationPrefs(user))[b.kind];
  const inbox = b.inbox ?? current.inbox;
  const push = b.push ?? current.push;
  const email = b.email ?? current.email;
  const messenger = b.messenger ?? current.messenger;
  // Push is only sent for notifications that reach the inbox – except for
  // the kinds that do without it (a study reminder, inboxFreeKinds).
  const carried = inbox || inboxFreeKinds.includes(b.kind);
  await orm
    .insert(np)
    .values({
      user_id: user.id,
      kind: b.kind,
      inbox: inbox ? 1 : 0,
      push: carried && push ? 1 : 0,
      // The e-mail summary is made of inbox notifications.
      email: carried && email ? 1 : 0,
      // So are the messages to chat apps (modules/notifications/messengers.ts).
      messenger: carried && messenger ? 1 : 0,
      min_severity: b.threshold ?? null,
    })
    .onConflictDoUpdate({
      target: [np.user_id, np.kind],
      set: {
        inbox: sql`excluded.inbox`,
        push: sql`excluded.push`,
        email: sql`excluded.email`,
        messenger: sql`excluded.messenger`,
        min_severity: sql`coalesce(excluded.min_severity, ${np.min_severity})`,
      },
    });
  return await notificationPrefs(user);
}

// Back to the defaults for every kind.
export async function resetNotificationPrefs(user: Identity) {
  await orm.delete(np).where(eq(np.user_id, user.id));
  return await notificationPrefs(user);
}

// E-mail summaries on (as by default: what concerns the person directly)
// or off for every kind at once (the introduction).
const emailPreference = z.boolean();
export async function setEmailForAll(user: Identity, input: Parameters<typeof emailPreference.parse>[0]) {
  const on = emailPreference.parse(input);
  const prefs = await notificationPrefs(user);
  // Every kind, so the answer is uniform; incidents only reach admins anyway.
  for (const kind of kindIds)
    await orm
      .insert(np)
      .values({
        user_id: user.id,
        kind,
        inbox: prefs[kind].inbox ? 1 : 0,
        push: prefs[kind].push ? 1 : 0,
        email: on && notificationDefaults[kind].email && prefs[kind].inbox ? 1 : 0,
      })
      .onConflictDoUpdate({ target: [np.user_id, np.kind], set: { email: sql`excluded.email` } });
  return await notificationPrefs(user);
}
