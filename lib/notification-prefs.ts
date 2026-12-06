import { z } from "zod";
import { all, one, run, sql } from "./db";
import { HttpError } from "./auth";
import { ct } from "./content-locale";
import type { Identity } from "./types";
import {
  adminOnlyKinds,
  inboxFreeKinds,
  incidentThresholds,
  notificationDefaults,
  notificationKinds,
  type IncidentThreshold,
  type NotificationKind,
  type NotificationPrefs,
} from "./notification-kinds";
export { notificationKinds, type NotificationKind, type NotificationPrefs };

const kindIds = Object.keys(notificationKinds) as [
  NotificationKind,
  ...NotificationKind[],
];

// Unset kinds follow notificationDefaults.
export async function notificationPrefs(user: Identity): Promise<NotificationPrefs> {
  const stored = new Map(
    (await all<{ kind: string; inbox: number; push: number; email: number; messenger: number | null }>(
      "SELECT kind,inbox,push,email,messenger FROM notification_prefs WHERE user_id=?",
      user.id,
    )).map((p) => [p.kind, p]),
  );
  return Object.fromEntries(
    kindIds.map((kind) => {
      const p = stored.get(kind);
      return [
        kind,
        {
          inbox: p ? !!p.inbox : notificationDefaults[kind].inbox,
          push: p ? !!p.push : notificationDefaults[kind].push,
          email: p ? !!p.email : notificationDefaults[kind].email,
          // NULL: saved before the chat apps existed – the default applies.
          messenger: p && p.messenger !== null ? !!p.messenger : notificationDefaults[kind].messenger,
        },
      ];
    }),
  ) as NotificationPrefs;
}
// The severity from which an administrator hears about incidents of the
// instance (Settings → Notifications); "all" when never chosen.
export async function incidentThreshold(userId: string): Promise<IncidentThreshold> {
  const value = (await one<{ min_severity: string | null }>(
    "SELECT min_severity FROM notification_prefs WHERE user_id=? AND kind='incident'",
    userId,
  ))?.min_severity;
  return (incidentThresholds as readonly string[]).includes(value || "") ? (value as IncidentThreshold) : "all";
}

export async function setNotificationPref(user: Identity, input: unknown) {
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
  await one(`SELECT id FROM users WHERE id=?${sql.forUpdate()}`, user.id);
  const current = (await notificationPrefs(user))[b.kind];
  const inbox = b.inbox ?? current.inbox;
  const push = b.push ?? current.push;
  const email = b.email ?? current.email;
  const messenger = b.messenger ?? current.messenger;
  // Push is only sent for notifications that reach the inbox – except for
  // the kinds that do without it (a study reminder, inboxFreeKinds).
  const carried = inbox || inboxFreeKinds.includes(b.kind);
  await run(
    `INSERT INTO notification_prefs(user_id,kind,inbox,push,email,messenger,min_severity) VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(user_id,kind) DO UPDATE SET inbox=excluded.inbox,push=excluded.push,email=excluded.email,messenger=excluded.messenger,
       min_severity=COALESCE(excluded.min_severity,notification_prefs.min_severity)`,
    user.id,
    b.kind,
    inbox ? 1 : 0,
    carried && push ? 1 : 0,
    // The e-mail summary is made of inbox notifications.
    carried && email ? 1 : 0,
    // So are the messages to chat apps (lib/messengers.ts).
    carried && messenger ? 1 : 0,
    b.threshold ?? null,
  );
  return await notificationPrefs(user);
}

// Back to the defaults for every kind.
export async function resetNotificationPrefs(user: Identity) {
  await run("DELETE FROM notification_prefs WHERE user_id=?", user.id);
  return await notificationPrefs(user);
}

// E-mail summaries on (as by default: what concerns the person directly)
// or off for every kind at once (the introduction).
export async function setEmailForAll(user: Identity, input: unknown) {
  const on = z.boolean().parse(input);
  const prefs = await notificationPrefs(user);
  // Every kind, so the answer is uniform; incidents only reach admins anyway.
  for (const kind of kindIds)
    await run(
      `INSERT INTO notification_prefs(user_id,kind,inbox,push,email) VALUES(?,?,?,?,?)
       ON CONFLICT(user_id,kind) DO UPDATE SET email=excluded.email`,
      user.id,
      kind,
      prefs[kind].inbox ? 1 : 0,
      prefs[kind].push ? 1 : 0,
      on && notificationDefaults[kind].email && prefs[kind].inbox ? 1 : 0,
    );
  return await notificationPrefs(user);
}
