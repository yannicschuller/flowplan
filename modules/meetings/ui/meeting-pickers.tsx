"use client";
// The meeting block's pickers (#229 C, modules/meetings/ui/meeting-block.tsx):
// members and guests as attendees, the day's appointments as its event.
import { clockOptions } from "@/modules/ui/clock";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useId, useRef, useState, type ReactNode } from "react";
import { CaretDown, CaretRight, UserPlus } from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { localeTag } from "@/modules/i18n/i18n";
import type { MeetingAttendee } from "@/modules/meetings/meeting-core";
import { groupEvents, guestName, matchMembers } from "@/modules/meetings/meeting-ui";
import { Avatar } from "@/modules/ui/ui/ui";
import { cn } from "@/modules/ui/cn";
import type { MemberProfile } from "@/modules/shared/types";

type Attendee = MeetingAttendee;
export type DayEvent = {
  title: string;
  start: string;
  end?: string;
  timed: boolean;
  source?: string;
  calendar?: boolean;
  rowId?: string;
  pageId?: string;
  uid?: string;
  attendees?: { email: string; name: string }[];
};

// #229 C: a combobox – search on top, members with their picture, the
// typed text as a guest in the last row. Arrow keys move, Enter adds; the
// picker stays open for the next person.
export function AttendeePicker({ members, taken, onPick }: { members: MemberProfile[]; taken: Attendee[]; onPick: (a: Attendee) => void }) {
  const t = useT();
  const id = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const found = matchMembers(members, query, taken);
  const guest = guestName(query, members);
  const options: { key: string; attendee: Attendee; label: ReactNode }[] = [
    ...found.map((m) => ({
      key: m.id,
      attendee: { id: m.id, name: m.name },
      label: (
        <>
          <Avatar name={m.name} userId={m.id} small />
          <span className="display-grid min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
            <span>{m.name}</span>
            {m.email && <span className="muted overflow-hidden text-xs-plus font-normal text-ellipsis">{m.email}</span>}
          </span>
        </>
      ),
    })),
    ...(guest
      ? [
          {
            key: "guest",
            attendee: { name: guest },
            label: (
              <>
                <span className="inline-flex size-6 flex-none items-center justify-center rounded-[50%] border border-dashed border-border text-secondary-text" aria-hidden>
                  <UserPlus size={15} />
                </span>
                <span className="display-grid min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{t(`Gast „${guest}“ hinzufügen`, `Add guest “${guest}”`)}</span>
              </>
            ),
          },
        ]
      : []),
  ];
  const current = Math.min(active, options.length - 1);
  const pick = (index: number) => {
    const option = options[index];
    if (!option) return;
    onPick(option.attendee);
    setQuery("");
    setActive(0);
  };
  return (
    <div className="display-grid gap-0.5">
      <input
        className="mx-0 mt-0 mb-1 box-border h-8 w-full rounded-control border border-border focus:border-ring [background:var(--bg)] px-2.25 py-0 font-ui text-md [line-height:normal] font-normal text-foreground [font-feature-settings:normal] [font-variant-ligatures:normal] [.meeting-popover-sheet_&]:h-10 [.meeting-popover-sheet_&]:text-[1rem]"
        role="combobox"
        aria-expanded
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={current >= 0 ? `${id}-${current}` : undefined}
        aria-label={t("Person suchen oder Gast eingeben", "Search for a person or type a guest")}
        placeholder={t("Person suchen oder Gast eingeben …", "Search for a person or type a guest …")}
        value={query}
        autoFocus
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((current + 1) % Math.max(1, options.length));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((current - 1 + options.length) % Math.max(1, options.length));
          } else if (e.key === "Enter") {
            e.preventDefault();
            pick(current);
          }
        }}
      />
      <div className="display-grid gap-px" role="listbox" id={`${id}-list`} aria-label={t("Personen", "People")}>
        {options.map((option, index) => (
          <div
            key={option.key}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === current}
            className={cn("box-border flex min-h-8.5 w-full cursor-pointer items-center justify-start gap-2.25 rounded-control px-2 py-1 text-start font-ui text-md [line-height:normal] font-normal [font-feature-settings:normal] [font-variant-ligatures:normal] focus-visible:[background:var(--hover)] focus-visible:[outline:none] [.meeting-popover-sheet_&]:min-h-11.5 [.meeting-popover-sheet_&]:text-lg", index === current ? "[background:var(--hover)] [outline:none]" : "[background:none] hover:[background:var(--hover)] hover:[outline:none] touch-hover:[background:var(--hover)] touch-hover:[outline:none]", option.key === "guest" ? "text-secondary-text" : "text-foreground")}
            onMouseDown={(e) => e.preventDefault()}
            onMouseMove={() => index !== current && setActive(index)}
            onClick={() => pick(index)}
          >
            {option.label}
          </div>
        ))}
        {!options.length && <p className="muted mx-2 my-1.5 text-sm-plus [.modal_&]:text-md">{t("Alle Mitglieder sind schon dabei – tippe einen Namen für einen Gast.", "Every member is already in – type a name for a guest.")}</p>}
      </div>
    </div>
  );
}

// A row of the event picker (#229 C), as an attendee option.
const EVENT_OPTION = cn("box-border flex min-h-8.5 w-full cursor-pointer items-center justify-start gap-2.25 rounded-control px-2 py-1 text-start font-ui text-md [line-height:normal] font-normal [font-feature-settings:normal] [font-variant-ligatures:normal] focus-visible:[background:var(--hover)] focus-visible:[outline:none] [.meeting-popover-sheet_&]:min-h-11.5 [.meeting-popover-sheet_&]:text-lg text-foreground", "[background:none] hover:[background:var(--hover)] hover:[outline:none] touch-hover:[background:var(--hover)] touch-hover:[outline:none]");

// #229 C: the day's appointments – of calendars only, grouped by calendar,
// the time on the left; dated records of other databases under a closed
// "Weitere Einträge dieses Tages".
export function EventPicker({ events, dateLabel, onPick }: { events: DayEvent[] | null; dateLabel: string; onPick: (event: DayEvent) => void }) {
  const t = useT();
  const locale = useLocale();
  const [others, setOthers] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useLayoutSync(() => {
    if (events) list.current?.querySelector<HTMLElement>("[role=option], .meeting-more")?.focus({ preventScroll: true });
  }, [events]);
  if (!events) return <p className="muted mx-2 my-1.5 text-sm-plus [.modal_&]:text-md">{t("Wird geladen …", "Loading …")}</p>;
  const { calendars, others: rest } = groupEvents(events);
  const time = (e: DayEvent) => (e.timed ? new Date(e.start).toLocaleTimeString(localeTag(locale), clockOptions({ hour: "2-digit", minute: "2-digit" })) : t("Ganztägig", "All day"));
  const row = (e: DayEvent, i: number) => (
    <button key={`${e.start}-${e.title}-${i}`} type="button" role="option" aria-selected={false} className={EVENT_OPTION} onClick={() => onPick(e)}>
      <span className="w-14.5 flex-none text-sm text-secondary-text tabular-nums">{time(e)}</span>
      <strong className="display-grid min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{e.title || t("Ohne Titel", "Untitled")}</strong>
    </button>
  );
  return (
    <div
      ref={list}
      className="display-grid gap-0.5"
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        const all = [...(list.current?.querySelectorAll<HTMLElement>("[role=option], .meeting-more") || [])];
        const i = all.findIndex((item) => item === document.activeElement);
        e.preventDefault();
        all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length]?.focus();
      }}
    >
      <p className="mx-2 mt-1 mb-0.5 text-xs-plus font-semibold text-secondary-text">{t(`Termine am ${dateLabel}`, `Events on ${dateLabel}`)}</p>
      {!calendars.length && <p className="muted mx-2 my-1.5 text-sm-plus [.modal_&]:text-md">{t("An diesem Tag gibt es keine Termine.", "There are no events on this day.")}</p>}
      {calendars.map((group) => (
        <div key={group.source} role="listbox" aria-label={group.source || t("Kalender", "Calendar")} className="display-grid gap-px">
          {calendars.length > 1 || group.source ? <p className="mx-2 mt-1 mb-0.5 text-xs-plus font-semibold text-muted-foreground">{group.source || t("Kalender", "Calendar")}</p> : null}
          {group.events.map(row)}
        </div>
      ))}
      {rest.length > 0 && (
        <>
          <button type="button" className="meeting-more mt-1 box-border flex min-h-7.5 w-full cursor-pointer items-center justify-start gap-1.5 rounded-none border-t border-t-border [background:none] px-2 py-1 text-start font-ui text-sm-plus [line-height:normal] font-normal text-secondary-text [font-feature-settings:normal] [font-variant-ligatures:normal] hover:[background:var(--hover)] hover:text-foreground hover:[outline:none] touch-hover:[background:var(--hover)] touch-hover:text-foreground touch-hover:[outline:none] focus-visible:[background:var(--hover)] focus-visible:text-foreground focus-visible:[outline:none]" aria-expanded={others} onClick={() => setOthers(!others)}>
            {others ? <CaretDown size={12} aria-hidden /> : <CaretRight size={12} aria-hidden />}
            {t(`Weitere Einträge dieses Tages (${rest.length})`, `Other entries of this day (${rest.length})`)}
          </button>
          {others && (
            <div role="listbox" aria-label={t("Weitere Einträge dieses Tages", "Other entries of this day")} className="display-grid gap-px">
              {rest.map((e, i) => (
                <button key={`${e.start}-${e.title}-${i}`} type="button" role="option" aria-selected={false} className={EVENT_OPTION} onClick={() => onPick(e)}>
                  <span className="w-14.5 flex-none text-sm text-secondary-text tabular-nums">{time(e)}</span>
                  <span className="display-grid min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">
                    <strong>{e.title || t("Ohne Titel", "Untitled")}</strong>
                    {e.source && <span className="muted overflow-hidden text-xs-plus font-normal text-ellipsis">{e.source}</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

