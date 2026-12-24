"use client";
// Handing a team's booking to another member (#1656, modules/appointments/
// hosts.ts): to somebody by name, or to whoever is free and next. The
// server asks the calendars; if it does not work it does not say why.
import { useId, useState } from "react";
import type { TeamPerson } from "@/modules/appointments/team";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { SaveState, useSaveState } from "@/modules/ui/ui/form-primitives";
import { showToast } from "@/modules/ui/ui/toast";
import { api } from "@/modules/ui/ui/ui";
import { Button } from "@/modules/ui/ui/ui-kit";
import { ACTIONS, FIELD, FIELD_LABEL, FIELD_LINE, ROW_BUTTON } from "./styles";

export function HostChange({ bookingId, name, hosts, others, me, onChanged }: { bookingId: string; name: string; hosts: TeamPerson[]; others: TeamPerson[]; me: string; onChanged: (from: string) => Promise<void> | void }) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [status, run] = useSaveState();
  if (!others.length || !hosts.length) return null;
  const giver = hosts.find((h) => h.id === from) ?? hosts.find((h) => h.id === me) ?? hosts[0];
  const taker = others.some((o) => o.id === to) ? to : "";
  if (!open)
    return (
      <Button variant="ghost" size="sm" className={ROW_BUTTON} aria-label={t(`Übergeben: ${name}`, `Hand over: ${name}`)} onClick={() => setOpen(true)}>
        {t("Übergeben", "Hand over")}
      </Button>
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
      className={`${FIELD_LINE} w-full min-w-0 flex-[1_1_100%]`}
      onSubmit={async (e) => {
        e.preventDefault();
        await give();
      }}
    >
      {hosts.length > 1 && (
        <div className={FIELD}>
          <label className={FIELD_LABEL} htmlFor={`${id}-from`}>{t("Wer gibt ab", "Who hands over")}</label>
          <Select id={`${id}-from`} value={giver.id} onChange={(e) => setFrom(e.target.value)}>
            {hosts.map((h) => (
              <option key={h.id} value={h.id}>
                {h.name}
              </option>
            ))}
          </Select>
        </div>
      )}
      <div className={FIELD}>
        <label className={FIELD_LABEL} htmlFor={`${id}-to`}>{t("Wer übernimmt", "Who takes over")}</label>
        <Select id={`${id}-to`} value={taker} onChange={(e) => setTo(e.target.value)}>
          <option value="">{t("Wer frei und an der Reihe ist", "Whoever is free and next in turn")}</option>
          {others.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </Select>
      </div>
      <div className={ACTIONS}>
        <button type="submit" className="button primary" disabled={status.state === "saving"}>
          {t("Übergeben", "Hand over")}
        </button>
        <button type="button" className="button" onClick={() => setOpen(false)}>
          {t("Abbrechen", "Cancel")}
        </button>
      </div>
      {status.state !== "idle" && <SaveState status={status} />}
    </form>
  );
}
