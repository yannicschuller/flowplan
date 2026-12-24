"use client";
// Links for a single booking (#1667, modules/appointments/one-time.ts) in the
// member's settings: make one, see what became of it, withdraw it. Its
// address is there right after making it only – the server keeps a hash.
import { useId, useState } from "react";
import { Copy, LinkSimple } from "@phosphor-icons/react";
import type { OwnAppointments } from "@/modules/appointments/manage";
import { APPOINTMENT_LIMITS, type OneTimeLink } from "@/modules/appointments/shared";
import { displayDate } from "@/modules/shared/display-date";
import { copyToClipboard } from "@/modules/ui/ui/clipboard-fallback";
import { confirmDanger } from "@/modules/ui/ui/confirm-dialog";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { SettingGroup } from "@/modules/settings-kit/ui/settings-ui";
import { NumberField, SaveState, StatusBadge, useSaveState } from "@/modules/ui/ui/form-primitives";
import { showToast } from "@/modules/ui/ui/toast";
import { api } from "@/modules/ui/ui/ui";

const dayText = (ms: number) => displayDate(ms);
export function OneTimeLinks({ data, team = false, onChanged }: { data: Pick<OwnAppointments, "types" | "links"> & { page: { enabled: boolean } }; team?: boolean; onChanged: () => Promise<void> }) {
  const t = useT();
  const id = useId();
  const [typeId, setTypeId] = useState("");
  const [days, setDays] = useState(30);
  const [note, setNote] = useState("");
  const [made, setMade] = useState<{ id: string; url: string } | null>(null);
  const [status, run] = useSaveState();
  const type = data.types.find((x) => x.id === typeId) ?? data.types[0];
  if (!type) return null;
  const create = () =>
    run(async () => {
      setMade(await api<{ id: string; url: string }>("/api/command", { action: "appointments.link", typeId: type.id, days, note: note.trim() }));
      setNote("");
      await onChanged();
    });
  const withdraw = async (link: OneTimeLink) => {
    if (link.state !== "over" && link.state !== "used" && !(await confirmDanger(t("Link zurückziehen? Damit lässt sich dann nichts mehr buchen.", "Withdraw the link? Nothing can be booked with it any more."), t("Zurückziehen", "Withdraw")))) return;
    await run(async () => {
      await api("/api/command", { action: "appointments.linkDelete", linkId: link.id });
      if (made?.id === link.id) setMade(null);
      await onChanged();
    });
  };
  const copy = (url: string) => void copyToClipboard(url).then((ok) => ok && showToast({ text: t("Adresse kopiert.", "Address copied.") }));
  return (
    <SettingGroup
      id="appointment-links"
      title={t("Einmal-Links", "One-time links")}
      description={t("Für genau eine Buchung. Nach einer Absage gilt der Link wieder, bis er abläuft.", "For exactly one booking. After a cancellation the link works again until it ends.")}
      actions={<SaveState status={status} />}
    >
      <form
        className="booking-link-form"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <div className="booking-field">
          <label htmlFor={`${id}-type`}>{t("Terminart", "Appointment type")}</label>
          <Select id={`${id}-type`} value={type.id} onChange={(e) => setTypeId(e.target.value)}>
            {data.types.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="booking-field">
          <label htmlFor={`${id}-days`}>{t("Gültig", "Valid for||duration")}</label>
          <NumberField id={`${id}-days`} label={t("Gültig", "Valid for||duration")} unit={t("Tage", "days")} min={1} max={APPOINTMENT_LIMITS.linkDays} required value={days} onChange={(n) => n !== null && setDays(n)} />
        </div>
        <div className="booking-field">
          <label htmlFor={`${id}-note`}>{team ? t("Notiz, nur für euch", "Note, only for your team") : t("Notiz, nur für dich", "Note, only for you")}</label>
          <input id={`${id}-note`} maxLength={120} autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <button type="submit" className="button" disabled={status.state === "saving"}>
          <LinkSimple size={16} aria-hidden /> {t("Link erstellen", "Create link")}
        </button>
      </form>
      {(!data.page.enabled || !type.enabled) && <p className="booking-link-note booking-warning">{t("Der Link geht erst, wenn die Buchungsseite an und die Terminart nicht aus ist.", "The link only works once the booking page is on and the type is not off.")}</p>}
      {made && (
        <div className="booking-link-made" role="status">
          <p>{t("Kopiere den Link jetzt, später zeigt K-Note ihn nicht mehr an.", "Copy the link now, K-Note won't show it again.")}</p>
          <p className="booking-url">{made.url}</p>
          <button type="button" className="button primary" onClick={() => copy(made.url)}>
            <Copy size={16} aria-hidden /> {t("Link kopieren", "Copy link")}
          </button>
        </div>
      )}
      {data.links.length > 0 && (
        <ul className="booking-upcoming">
          {data.links.map((l) => (
            <li key={l.id}>
              <span>
                <strong>{l.note || data.types.find((x) => x.id === l.typeId)?.name}</strong>
                <small>
                  {l.note && `${data.types.find((x) => x.id === l.typeId)?.name ?? ""} · `}
                  {l.state === "over" ? t(`Abgelaufen am ${dayText(l.expires)}`, `Ended on ${dayText(l.expires)}`) : t(`Gültig bis ${dayText(l.expires)}`, `Valid until ${dayText(l.expires)}`)}
                </small>
              </span>
              <span className="booking-actions">
                <StatusBadge tone={l.state === "open" ? "ok" : l.state === "held" ? "warn" : "off"}>
                  {{ open: t("Offen", "Open||link"), held: t("Wird gerade gebucht", "Being booked"), used: t("Benutzt", "Used||link"), over: t("Abgelaufen", "Ended||link") }[l.state]}
                </StatusBadge>
                <button type="button" className="button compact" disabled={status.state === "saving"} onClick={() => void withdraw(l)}>
                  {l.state === "over" || l.state === "used" ? t("Entfernen", "Remove") : t("Zurückziehen", "Withdraw")}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </SettingGroup>
  );
}
