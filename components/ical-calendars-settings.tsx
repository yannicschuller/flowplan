"use client";
// Settings → Kalender & Issues → "Verbundene Kalender" (components/
// calendar-connections.tsx), the person's own calendars by iCal link
// (#1924, lib/ical-calendars.ts): name, the server it comes from, whether it
// answers, its colour, renaming and removing. The link itself never comes
// back from the server; a new one is a new calendar.
import { useState } from "react";
import { LinkBreak, Link as LinkIcon, PencilSimple } from "@phosphor-icons/react";
import { CalendarListRow, RowMenu } from "./calendar-connections";
import { CALENDAR_CHANGED_EVENT } from "./calendar-wizard-event";
import { confirmDanger, promptText } from "./confirm-dialog";
import { ColorField } from "./device-calendars-settings";
import { useT } from "./i18n";
import { showToast } from "./toast";
import { api } from "./ui";
import type { IcalSubscriptionView } from "@/lib/calendar-sync-view";

export function IcalCalendarRows({ subscriptions, load, onError }: { subscriptions: IcalSubscriptionView[]; load: () => Promise<unknown>; onError: (message: string) => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  if (!subscriptions.length) return null;
  const several = new Set(subscriptions.map((s) => s.workspaceId)).size > 1;
  const act = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      await api("/api/command", body);
      await load();
      // The calendars on the screen take the change at once.
      window.dispatchEvent(new Event(CALENDAR_CHANGED_EVENT));
      return true;
    } catch (e) {
      onError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const rename = async (s: IcalSubscriptionView) => {
    const name = await promptText(t("Name des Kalenders:", "Name of the calendar:"), { value: s.name, confirm: t("Speichern", "Save"), maxLength: 80 });
    if (name && name !== s.name) await act({ action: "icalCalendar.update", id: s.id, name });
  };
  const remove = async (s: IcalSubscriptionView) => {
    const question = t(`„${s.name}“ entfernen? Die Termine verschwinden aus deinen Kalendern in Flowplan. Im Kalender selbst ändert sich nichts.`, `Remove “${s.name}”? Its events disappear from your calendars in Flowplan. Nothing changes in the calendar itself.`);
    if ((await confirmDanger(question, t("Entfernen", "Remove"))) && (await act({ action: "icalCalendar.remove", id: s.id }))) showToast({ text: t("Kalender entfernt.", "Calendar removed.") });
  };
  return (
    <ul className="calendar-list" id="ical-calendars" aria-label={t("iCal-Kalender", "iCal calendars")}>
      {subscriptions.map((s) => (
        <CalendarListRow
          key={s.id}
          icon={<LinkIcon size={18} />}
          name={s.name}
          source={[s.host, several && s.workspace].filter(Boolean).join(" · ")}
          error={s.state === "failed"}
          status={s.state === "failed" ? t("Antwortet gerade nicht. Flowplan versucht es weiter.", "Not answering right now. Flowplan keeps trying.") : t("iCal-Link, nur lesen", "iCal link, read only")}
          menu={
            <>
              <ColorField label={t(`Farbe von ${s.name}`, `Colour of ${s.name}`)} value={s.color ?? "#868e96"} onChoose={(color) => act({ action: "icalCalendar.update", id: s.id, color })} />
              <RowMenu
                label={t(`Aktionen für ${s.name}`, `Actions for ${s.name}`)}
                disabled={busy}
                items={[
                  { icon: <PencilSimple size={16} />, label: t("Umbenennen", "Rename"), run: () => void rename(s) },
                  "separator",
                  { icon: <LinkBreak size={16} />, label: t("Entfernen", "Remove"), danger: true, run: () => void remove(s) },
                ]}
              />
            </>
          }
        />
      ))}
    </ul>
  );
}
