// A notification's text for one reader outside the inbox – push, the
// desktop app's feed, chat apps, e-mail. The stored German `body`, in the
// reader's language (modules/i18n/i18n-errors.ts localizedMessage); a date
// property's reminder (#1157) is written anew from its params, so its date
// reads in the reader's language and clock ("Dec 16, 2026, 8:00 AM" in
// English with 12 hours) instead of the server's German. Notifications
// stored before the raw date was kept (params without `value`) keep their
// text. A property with its own time format (#1276, params `clock`) keeps
// it.
import { formatDateValueFor } from "@/modules/shared/date-values-for";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { localeTag, translate, type Locale } from "@/modules/i18n/i18n";
import { notificationParams } from "./notification-display";
import { warningLine } from "@/modules/shared/ops-warnings";
import type { ClockHours } from "@/modules/shared/clock-pref";

type Stored = { body: string | null; subtype?: string | null; params?: string | null };

// A date property's own time format (#1276, params `clock`): it wins over
// the reader's clock.
export const ownClock = (clock: string | undefined): ClockHours => (clock === "12" ? 12 : clock === "24" ? 24 : null);
// The German text of a date reminder with its date in `tag` and `hours`;
// null where the notification is none or carries no raw date.
export function dateReminderText(n: Pick<Stored, "subtype" | "params">, tag: string, hours: ClockHours): string | null {
  if (n.subtype !== "date_reminder") return null;
  const p = notificationParams({ params: n.params ?? null });
  if (!p.value || !p.zone) return null;
  return `Erinnerung: „${p.record || "Ohne Titel"}“ – ${p.field}: ${formatDateValueFor(p.value, p.zone, tag, ownClock(p.clock) ?? hours)}`;
}

export function notificationBody(n: Stored, locale: Locale, hours: ClockHours): string {
  // A warning about the server (#1558): written from its numbers.
  if (n.subtype === "server_warning") {
    const text = warningLine(notificationParams({ params: n.params ?? null }), translate(locale), localeTag(locale));
    if (text) return text;
  }
  return localizedMessage(dateReminderText(n, localeTag(locale), hours) ?? (n.body || ""), locale);
}
