"use client";
// Handing a team's booking to another member (#1656, lib/appointments/
// hosts.ts): to somebody by name, or to whoever is free and next. The
// server asks the calendars; if it does not work it does not say why.
import { useId, useState } from "react";
import type { TeamPerson } from "@/lib/appointments/team";
import { useT } from "../i18n";
import { useInlineForm } from "../focus-after";
import { Select } from "../select";
import { SaveState, useSaveState } from "../settings-ui";
import { showToast } from "../toast";
import { api } from "../ui";

export function HostChange({ bookingId, name, hosts, others, me, onChanged }: { bookingId: string; name: string; hosts: TeamPerson[]; others: TeamPerson[]; me: string; onChanged: (from: string) => Promise<void> | void }) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const { form, opener } = useInlineForm<HTMLFormElement>(open);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [status, run] = useSaveState();
  if (!others.length || !hosts.length) return null;
  const giver = hosts.find((h) => h.id === from) ?? hosts.find((h) => h.id === me) ?? hosts[0];
  const taker = others.some((o) => o.id === to) ? to : "";
  if (!open)
    return (
      <button ref={opener} type="button" className="button compact" aria-label={t(`Übergeben: ${name}`, `Hand over: ${name}`)} onClick={() => setOpen(true)}>
        {t("Übergeben", "Hand over")}
      </button>
    );
  const give = () =>
    run(async () => {
      const { host } = await api<{ host: TeamPerson }>("/api/command", { action: "appointments.host", bookingId, from: giver.id, to: taker || null });
      showToast({ text: t(`${host.name} übernimmt den Termin.`, `${host.name} takes over the appointment.`) });
      setOpen(false);
      await onChanged(giver.id);
    });
  return (
    <form
      ref={form}
      className="booking-handover"
      onSubmit={(e) => {
        e.preventDefault();
        void give();
      }}
    >
      {hosts.length > 1 && (
        <div className="booking-field">
          <label htmlFor={`${id}-from`}>{t("Wer gibt ab", "Who hands over")}</label>
          <Select id={`${id}-from`} value={giver.id} onChange={(e) => setFrom(e.target.value)}>
            {hosts.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </Select>
        </div>
      )}
      <div className="booking-field">
        <label htmlFor={`${id}-to`}>{t("Wer übernimmt", "Who takes over")}</label>
        <Select id={`${id}-to`} value={taker} onChange={(e) => setTo(e.target.value)}>
          <option value="">{t("Wer frei und an der Reihe ist", "Whoever is free and next in turn")}</option>
          {others.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </Select>
      </div>
      <div className="booking-actions">
        <button type="button" className="button" onClick={() => setOpen(false)}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button type="submit" className="button primary" disabled={status.state === "saving"}>
          {t("Übergeben", "Hand over")}
        </button>
      </div>
      {status.state !== "idle" && <SaveState status={status} />}
    </form>
  );
}
