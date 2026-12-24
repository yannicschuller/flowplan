"use client";
// What is over (#1667, modules/appointments/afterwards.ts): bookings of the last
// 30 days with "did not show up" and its undo, and the numbers per type and
// month – plain counts of one's own bookings.
import { useId, useState } from "react";
import type { OwnAppointments, PastBooking } from "@/modules/appointments/manage";
import type { BookingNumbers as Numbers } from "@/modules/appointments/shared";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { browserZone, formatTime, formatWhen } from "@/modules/ui/ui/meeting-format";
import { Select } from "@/modules/ui/ui/select";
import { SettingGroup } from "@/modules/settings-kit/ui/settings-ui";
import { SaveState, StatusBadge, useSaveState } from "@/modules/ui/ui/form-primitives";
import { api } from "@/modules/ui/ui/ui";

const FEW = 5;
export function PastBookings({ data, onChanged }: { data: OwnAppointments; onChanged: () => Promise<void> }) {
  const t = useT();
  const [all, setAll] = useState(false);
  const [status, run] = useSaveState();
  if (!data.past.length) return null;
  const mark = (b: PastBooking) =>
    run(async () => {
      await api("/api/command", { action: "appointments.noShow", bookingId: b.id, noShow: !b.noShow });
      await onChanged();
    });
  return (
    <SettingGroup id="appointment-past" title={t("Vergangene Buchungen", "Past bookings")} description={t("30 Tage lang, danach löscht K-Note die Angaben der Person.", "For 30 days, then K-Note deletes the person's details.")} actions={<SaveState status={status} />}>
      <ul className="booking-upcoming">
        {(all ? data.past : data.past.slice(0, FEW)).map((b) => (
          <li key={b.id}>
            <span>
              <strong>{b.name}</strong>
              <small>
                {b.type}
                {b.team && ` (${b.team})`} · {formatWhen(b.start, Math.round((b.end - b.start) / 60_000), browserZone(), LOCALE_TAG)}
              </small>
              {b.mailAt && <small role="status">{t(`Die E-Mail geht um ${formatTime(b.mailAt, LOCALE_TAG)} raus.`, `The e-mail goes out at ${formatTime(b.mailAt, LOCALE_TAG)}.`)}</small>}
            </span>
            <span className="booking-actions">
              {b.noShow && <StatusBadge tone="warn">{t("Nicht erschienen", "Did not show up")}</StatusBadge>}
              <button type="button" className="button compact" disabled={status.state === "saving"} aria-label={b.noShow ? t(`Rückgängig: ${b.name}`, `Undo: ${b.name}`) : t(`Nicht erschienen: ${b.name}`, `Did not show up: ${b.name}`)} onClick={() => void mark(b)}>
                {b.noShow ? t("Rückgängig", "Undo") : t("Nicht erschienen", "Did not show up")}
              </button>
            </span>
          </li>
        ))}
      </ul>
      {!all && data.past.length > FEW && (
        <div className="booking-connect">
          <button type="button" className="button" onClick={() => setAll(true)}>
            {t(`Alle ${data.past.length} zeigen`, `Show all ${data.past.length}`)}
          </button>
        </div>
      )}
    </SettingGroup>
  );
}

const monthText = (month: string) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString(LOCALE_TAG, { month: "long", year: "numeric", timeZone: "UTC" });
export function BookingNumbers({ numbers, team = false }: { numbers: Numbers[]; team?: boolean }) {
  const t = useT();
  const id = useId();
  const [chosen, setChosen] = useState("");
  const months = [...new Set(numbers.map((n) => n.month))].sort().reverse();
  if (!months.length) return null;
  const rows = new Map<string, Numbers>();
  for (const n of numbers) {
    if (chosen && n.month !== chosen) continue;
    const key = n.typeId ?? `:${n.type}`;
    const sum = rows.get(key);
    rows.set(key, sum ? { ...sum, bookings: sum.bookings + n.bookings, cancellations: sum.cancellations + n.cancellations, moves: sum.moves + n.moves, noShows: sum.noShows + n.noShows } : n);
  }
  return (
    <SettingGroup id="appointment-numbers" title={team ? t("Zahlen des Teams", "The team's numbers") : t("Deine Zahlen", "Your numbers")} description={team ? t("Zusammen für alle, nicht je Mitglied. Nach dem Monat des Termins.", "For everyone together, not per member. By the month of the appointment.") : t("Nach dem Monat des Termins. Aufrufe deiner Seite zählt K-Note nicht.", "By the month of the appointment. K-Note doesn't count visits to your page.")}>
      <div className="booking-numbers">
        <div className="booking-field">
          <label htmlFor={`${id}-month`}>{t("Zeitraum", "Period")}</label>
          <Select id={`${id}-month`} value={chosen} onChange={(e) => setChosen(e.target.value)}>
            <option value="">{t("Alle seit einem Jahr", "All since a year ago")}</option>
            {months.map((m) => (
              <option key={m} value={m}>
                {monthText(m)}
              </option>
            ))}
          </Select>
        </div>
        {[...rows].map(([key, n]) => (
          <section key={key} aria-label={n.type}>
            <h4>{n.type}</h4>
            <dl>
              {(
                [
                  [t("Buchungen", "Bookings"), n.bookings],
                  [t("Abgesagt", "Cancelled"), n.cancellations],
                  [t("Verschoben", "Moved||appointment"), n.moves],
                  [t("Nicht erschienen", "Did not show up"), n.noShows],
                ] as const
              ).map(([label, count]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{count.toLocaleString(LOCALE_TAG)}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </SettingGroup>
  );
}
