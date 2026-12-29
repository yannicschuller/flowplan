"use client";
// An event of an iCal calendar, read only (#1924): title, time, calendar,
// place and description. What the calendar's entry already has shows at
// once; place and description come with POST /api/home/calendars/event
// (lib/ical-calendars.ts). Text only: nothing of the calendar is rendered
// as HTML.
import { useEffect, useState, type CSSProperties } from "react";
import { useT } from "./i18n";
import { LoadFailed } from "./load-state";
import type { ExternalEventItem } from "./external-event-open";
import { Modal, api } from "./ui";
import { clockOptions } from "@/lib/clock";
import { browserZone } from "@/lib/date-values";
import { linkedText, plainDescription } from "@/lib/external-event-text";
import { LOCALE_TAG } from "@/lib/locale-tag";
import "@/app/external-event.css";

type Details = { location: string; description: string };

export function eventWhen(item: Pick<ExternalEventItem, "start" | "end" | "timed">): string {
  const date: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "long", year: "numeric" };
  if (!item.timed) return new Intl.DateTimeFormat(LOCALE_TAG, { ...date, timeZone: "UTC" }).formatRange(new Date(`${item.start}T12:00:00Z`), new Date(`${item.end}T12:00:00Z`));
  return new Intl.DateTimeFormat(LOCALE_TAG, clockOptions({ ...date, hour: "numeric", minute: "2-digit" })).formatRange(new Date(item.start), new Date(item.end));
}
function Linked({ text }: { text: string }) {
  return (
    <>
      {linkedText(text).map((part, i) =>
        part.href ? (
          <a key={i} href={part.href} target="_blank" rel="noopener noreferrer">
            {part.text}
          </a>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

export default function ExternalEvent({ workspaceId, item, onClose }: { workspaceId: string; item: ExternalEventItem | null; onClose: () => void }) {
  const t = useT();
  const [found, setFound] = useState<{ item: ExternalEventItem; details?: Details; error?: unknown } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!item) return;
    let current = true;
    api<Details>("/api/home/calendars/event", { workspaceId, calendar: item.calendar, key: item.key, day: item.day, zone: browserZone() }).then(
      (details) => current && setFound({ item, details }),
      (error: unknown) => current && setFound({ item, error }),
    );
    return () => {
      current = false;
    };
  }, [item, workspaceId, tries]);
  const now = item && found?.item === item ? found : null;
  const location = now?.details?.location ?? "";
  const description = plainDescription(now?.details?.description ?? "");
  return (
    <Modal open={!!item} onClose={onClose} title={item?.title ?? ""} className="external-event">
      {item && (
        <>
          <dl>
            <dt>{t("Zeit", "Time")}</dt>
            <dd>{eventWhen(item)}</dd>
            <dt>{t("Kalender", "Calendar")}</dt>
            <dd className="external-event-calendar" style={{ "--swatch": item.swatch } as CSSProperties}>
              {item.name}
            </dd>
            {location && (
              <>
                <dt>{t("Ort", "Location")}</dt>
                <dd>
                  <Linked text={location} />
                </dd>
              </>
            )}
            {description && (
              <>
                <dt>{t("Beschreibung", "Description")}</dt>
                <dd className="external-event-text">
                  <Linked text={description} />
                </dd>
              </>
            )}
          </dl>
          {now?.error !== undefined && <LoadFailed size="sm" error={now.error} onRetry={() => setTries((n) => n + 1)} />}
          <p className="external-event-note" aria-busy={!now}>
            {t("Dieser Termin kommt aus einem iCal-Kalender. Ändern kannst du ihn dort.", "This event comes from an iCal calendar. Change it there.")}
          </p>
        </>
      )}
    </Modal>
  );
}
