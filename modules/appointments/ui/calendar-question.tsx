"use client";
// A booking's event was deleted or moved in the member's own calendar
// (#1666, modules/appointments/calendar-events.ts): what should happen to the
// booking? In the meeting and among the bookings in the settings.
import { useState } from "react";
import type { CalendarQuestion } from "@/modules/appointments/shared";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { errorText } from "@/modules/platform/error-message";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { useT } from "@/modules/i18n/ui/i18n";
import { formatWhen } from "@/modules/ui/ui/meeting-format";
import { api } from "@/modules/ui/ui/ui";
import { ACTIONS, PROBLEM } from "./styles";

export function CalendarChanged({ bookingId, question: q, zone, onAnswered }: { bookingId: string; question: CalendarQuestion; zone: string; onAnswered: (cancelled: boolean) => Promise<void> }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const answer = async (choice: "cancel" | "move" | "keep") => {
    if (choice === "cancel" && !(await confirmDanger(t("Buchung absagen? Wer gebucht hat, bekommt eine E-Mail.", "Cancel the booking? Whoever booked gets an e-mail."), t("Buchung absagen", "Cancel booking")))) return;
    setBusy(true);
    setError("");
    let cancelled = false;
    try {
      await api("/api/command", { action: "appointments.calendarAnswer", bookingId, answer: choice, start: choice === "move" ? q.start : undefined });
      cancelled = choice === "cancel";
    } catch (e) {
      setError(errorText(e));
    }
    // Also after an error: the calendar may say something else by now.
    await onAnswered(cancelled);
    setBusy(false);
  };
  return (
    <div className="flex min-w-0 flex-[1_1_100%] flex-col gap-3 rounded-md bg-surface px-4 py-3 text-md" role="group" aria-label={t("Im Kalender geändert", "Changed in the calendar")}>
      <p className="m-0 leading-normal">
        {q.found === "deleted"
          ? t("Du hast diesen Termin in deinem Kalender gelöscht. Die Buchung gilt noch.", "You deleted this appointment in your calendar. The booking still stands.")
          : q.found === "day"
            ? t("In deinem Kalender ist dieser Termin jetzt ganztägig. Die Buchung gilt noch wie vorher.", "In your calendar this appointment now takes the whole day. The booking still stands as before.")
            : t(`Du hast diesen Termin in deinem Kalender verschoben: ${formatWhen(q.start, Math.round((q.end - q.start) / 60_000), zone, LOCALE_TAG)}. Die Buchung gilt noch zur alten Zeit.`, `You moved this appointment in your calendar: ${formatWhen(q.start, Math.round((q.end - q.start) / 60_000), zone, LOCALE_TAG)}. The booking still stands at the old time.`)}
      </p>
      <div className={ACTIONS}>
        {q.canMove && (
          <button type="button" className="button primary compact hover-none:min-h-11" disabled={busy} onClick={() => answer("move")}>
            {t("Buchung verschieben", "Move booking")}
          </button>
        )}
        <button type="button" className="button compact hover-none:min-h-11" disabled={busy} onClick={() => answer("keep")}>
          {q.found === "deleted" ? t("Wieder eintragen", "Enter it again") : t("Zur alten Zeit lassen", "Keep the old time")}
        </button>
        <button type="button" className="button danger compact hover-none:min-h-11" disabled={busy} onClick={() => answer("cancel")}>
          {t("Buchung absagen", "Cancel booking")}
        </button>
      </div>
      {error && (
        <p className={PROBLEM} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
