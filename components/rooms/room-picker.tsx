"use client";
// Choosing a meeting room for an event's times (#1472): every room the
// workspace may book, free or taken then – a series: at how many of its
// times –, with the times in the way but never whose they are; and whether
// the room's display may show the title and the organizer (off). Used by
// the meeting dialogs and by a calendar's record.
import { useEffect, useId, useRef, useState } from "react";
import type { RoomAvailability } from "@/lib/rooms/types";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useT } from "../i18n";
import { Select } from "../select";
import { LoadFailed } from "../load-state";
import { api } from "../ui";
import { formatMoment, formatWhen } from "../scheduling/meeting-format";
import { roomDetails, seats, type RoomPick } from "./room-data";
import "@/app/rooms.css";

export function RoomPicker({
  query,
  zone,
  value,
  onChange,
  mayShow,
  disabled = false,
}: {
  // The body of POST /api/rooms/available: the event's times.
  query: Record<string, unknown>;
  zone: string;
  value: RoomPick | null;
  onChange: (value: RoomPick | null) => void;
  // Only the organizer opens the title to the room.
  mayShow: boolean;
  disabled?: boolean;
}) {
  const t = useT();
  const id = useId();
  const key = JSON.stringify(query);
  const [rooms, setRooms] = useState<RoomAvailability[] | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [round, setRound] = useState(0);
  const change = useRef({ value, onChange });
  change.current = { value, onChange };
  useEffect(() => {
    let on = true;
    setFailed(null);
    // The time is still being typed.
    const timer = window.setTimeout(async () => {
      try {
        const next = (await api<{ rooms: RoomAvailability[] }>("/api/rooms/available", JSON.parse(key))).rooms;
        if (!on) return;
        setRooms(next);
        const chosen = change.current.value;
        const room = chosen && next.find((r) => r.id === chosen.id);
        const partly = !!room && room.taken > 0 && room.taken < room.times;
        if (chosen && partly !== chosen.partly) change.current.onChange({ ...chosen, partly });
      } catch (e) {
        if (!on) return;
        // What is free at another time says nothing about this one.
        setRooms(null);
        setFailed(e);
      }
    }, 250);
    return () => {
      on = false;
      window.clearTimeout(timer);
    };
  }, [key, round]);
  const chosen = value && rooms?.find((r) => r.id === value.id);
  const full = (r: RoomAvailability) => r.taken > 0 && r.taken === r.times;
  const state = (r: RoomAvailability) => (!r.taken ? t("frei", "free") : full(r) ? t("belegt", "taken") : t(`${r.taken} von ${r.times} Terminen belegt`, `taken at ${r.taken} of ${r.times} times`));
  const blocks = chosen?.conflicts.map((c) => formatWhen(c.start, Math.round((c.end - c.start) / 60_000), zone, LOCALE_TAG)).join("; ");
  // What of the event shows in the room: the organizer's choice, off at first.
  const shown = ({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (on: boolean) => void }) => (
    <label className="checkbox-label room-show">
      <input type="checkbox" checked={checked} disabled={disabled || (!mayShow && !checked)} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        <small>{mayShow ? hint : t("Einschalten kann das nur, wer den Termin organisiert.", "Only the event's organiser can switch this on.")}</small>
      </span>
    </label>
  );
  return (
    <div className="room-picker">
      <Select
        value={value?.id ?? ""}
        disabled={disabled || !rooms}
        aria-label={t("Raum", "Room")}
        aria-describedby={`${id}-note`}
        onChange={(e) => {
          const room = rooms?.find((r) => r.id === e.target.value);
          onChange(room ? { id: room.id, name: room.name, show: value?.show ?? false, notes: value?.notes ?? false, partly: room.taken > 0 && !full(room) } : null);
        }}
      >
        <option value="">{rooms || failed ? t("Kein Raum", "No room") : t("Wird geladen …", "Loading …")}</option>
        {value && (rooms || !!failed) && !chosen && <option value={value.id}>{value.name}</option>}
        {rooms?.map((r) => (
          <option key={r.id} value={r.id} disabled={full(r) && r.id !== value?.id}>
            {`${r.name} · ${seats(t, r.capacity)} · ${state(r)}`}
          </option>
        ))}
      </Select>
      {!!failed && <LoadFailed name={t("Räume", "Rooms")} error={failed} onRetry={() => setRound((n) => n + 1)} size="sm" />}
      <div id={`${id}-note`} className="room-picker-note" role="status">
        {chosen && roomDetails(t, chosen) && <p>{roomDetails(t, chosen)}</p>}
        {chosen && full(chosen) && <p className="room-taken">{t(`Dann schon belegt: ${blocks}. Wähle einen anderen Raum oder eine andere Zeit.`, `Already taken then: ${blocks}. Choose another room or another time.`)}</p>}
        {chosen && chosen.taken > 0 && !full(chosen) && (
          <p>{t(`Gebucht werden nur die freien Termine. Belegt sind zum Beispiel: ${blocks}.`, `Only the free times are booked. Taken, for example: ${blocks}.`)}</p>
        )}
        {chosen?.external && (
          <p>
            {chosen.external.staleSince
              ? t(
                  `Der externe Kalender dieses Raums antwortet seit ${formatMoment(chosen.external.staleSince, LOCALE_TAG, zone)} nicht. Neue Belegungen von dort fehlen vielleicht.`,
                  `This room's external calendar hasn't answered since ${formatMoment(chosen.external.staleSince, LOCALE_TAG, zone)}. New bookings from there may be missing.`,
                )
              : t("Dieser Raum hat auch einen externen Kalender. Wird er dort zur selben Zeit vergeben, verliert dein Termin den Raum und du bekommst eine Nachricht.", "This room also has an external calendar. If it is given out there for the same time, your event loses the room and you get a notification.")}
          </p>
        )}
        {chosen?.checkinMin && (
          <p>{t(`Wer nicht innerhalb von ${chosen.checkinMin} Minuten nach Beginn eincheckt, verliert den Raum.`, `Without a check-in within ${chosen.checkinMin} minutes after the start, the room is released.`)}</p>
        )}
      </div>
      {value && (
        <>
          {shown({
            label: t("Titel und Organisator am Raum-Display zeigen", "Show title and organiser on the room display"),
            hint: t("Sonst steht dort nur „Belegt“.", "Otherwise it only says “Busy”."),
            checked: value.show,
            onChange: (show) => onChange({ ...value, show }),
          })}
          {shown({
            label: t("Notizen im Raum zeigen", "Show the notes in the room"),
            hint: t("Agenda, Notizen, Aufgaben und Entscheidungen stehen live am Raum-Display, das Transkript nie.", "Agenda, notes, tasks and decisions show live on the room display, never the transcript."),
            checked: value.notes,
            onChange: (notes) => onChange({ ...value, notes }),
          })}
        </>
      )}
    </div>
  );
}
