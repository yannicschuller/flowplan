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
import { Button } from "@/modules/ui/ui/ui-kit";
import { FIELD, FIELD_INPUT, FIELD_LABEL, FIELD_LINE, ROW, ROW_ACTIONS, ROW_BUTTON, ROW_NOTE, ROW_TEXT, ROWS, SETTING_BLOCK } from "./styles";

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
  const copy = async (url: string) => {
    if (await copyToClipboard(url)) showToast({ text: t("Adresse kopiert.", "Address copied.") });
  };
  return (
    <SettingGroup
      id="appointment-links"
      title={t("Einmal-Links", "One-time links")}
      description={t("Für genau eine Buchung. Nach einer Absage gilt der Link wieder, bis er abläuft.", "For exactly one booking. After a cancellation the link works again until it ends.")}
      actions={<SaveState status={status} />}
    >
      <form
        className={`${SETTING_BLOCK} ${FIELD_LINE}`}
        onSubmit={async (e) => {
          e.preventDefault();
          await create();
        }}
      >
        <div className={FIELD}>
          <label className={FIELD_LABEL} htmlFor={`${id}-type`}>{t("Terminart", "Appointment type")}</label>
          <Select id={`${id}-type`} className={FIELD_INPUT} value={type.id} onChange={(e) => setTypeId(e.target.value)}>
            {data.types.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </div>
        <div className={`${FIELD} [&>.number-field]:box-border [&>.number-field]:h-11`}>
          <label className={FIELD_LABEL} htmlFor={`${id}-days`}>{t("Gültig", "Valid for||duration")}</label>
          <NumberField id={`${id}-days`} label={t("Gültig", "Valid for||duration")} unit={t("Tage", "days")} min={1} max={APPOINTMENT_LIMITS.linkDays} required value={days} onChange={(n) => n !== null && setDays(n)} />
        </div>
        <div className={FIELD}>
          <label className={FIELD_LABEL} htmlFor={`${id}-note`}>{team ? t("Notiz, nur für euch", "Note, only for your team") : t("Notiz, nur für dich", "Note, only for you")}</label>
          <input id={`${id}-note`} className={FIELD_INPUT} maxLength={120} autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <button type="submit" className="button h-11 justify-self-start" disabled={status.state === "saving"}>
          <LinkSimple size={16} aria-hidden /> {t("Link erstellen", "Create link")}
        </button>
      </form>
      {(!data.page.enabled || !type.enabled) && <p className={`${SETTING_BLOCK} m-0 text-md text-warn`}>{t("Der Link geht erst, wenn die Buchungsseite an und die Terminart nicht aus ist.", "The link only works once the booking page is on and the type is not off.")}</p>}
      {made && (
        <div className="booking-link-made mx-5.5 my-3 flex min-w-0 flex-col items-start gap-3 rounded-md bg-surface p-4 text-md [.settings-dialog-body_&]:mx-0" role="status">
          <p className="m-0">{t("Kopiere den Link jetzt, später zeigt K-Note ihn nicht mehr an.", "Copy the link now, K-Note won't show it again.")}</p>
          <p className="booking-url m-0 max-w-full wrap-anywhere">{made.url}</p>
          <button type="button" className="button primary" onClick={() => copy(made.url)}>
            <Copy size={16} aria-hidden /> {t("Link kopieren", "Copy link")}
          </button>
        </div>
      )}
      {data.links.length > 0 && (
        <ul className={ROWS}>
          {data.links.map((l) => (
            <li key={l.id} className={ROW}>
              <span className={ROW_TEXT}>
                <strong className="font-medium">{l.note || data.types.find((x) => x.id === l.typeId)?.name}</strong>
                <small className={ROW_NOTE}>
                  {l.note && `${data.types.find((x) => x.id === l.typeId)?.name ?? ""} · `}
                  {l.state === "over" ? t(`Abgelaufen am ${dayText(l.expires)}`, `Ended on ${dayText(l.expires)}`) : t(`Gültig bis ${dayText(l.expires)}`, `Valid until ${dayText(l.expires)}`)}
                </small>
              </span>
              <span className={ROW_ACTIONS}>
                <Button variant="ghost" size="sm" className={ROW_BUTTON} disabled={status.state === "saving"} onClick={() => withdraw(l)}>
                  {l.state === "over" || l.state === "used" ? t("Entfernen", "Remove") : t("Zurückziehen", "Withdraw")}
                </Button>
              </span>
              <StatusBadge tone={l.state === "open" ? "ok" : l.state === "held" ? "warn" : "off"}>
                {{ open: t("Offen", "Open||link"), held: t("Wird gerade gebucht", "Being booked"), used: t("Benutzt", "Used||link"), over: t("Abgelaufen", "Ended||link") }[l.state]}
              </StatusBadge>
            </li>
          ))}
        </ul>
      )}
    </SettingGroup>
  );
}
