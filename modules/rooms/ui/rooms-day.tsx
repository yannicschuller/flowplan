"use client";
// "Räume" on the meetings page (#1472): one day, each room with the times it
// is taken – not by whom or for what.
import { useCallback, useState } from "react";
import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import type { RoomDay } from "@/modules/rooms/types";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { addDays } from "@/modules/shared/date-grid";
import { useT } from "@/modules/i18n/ui/i18n";
import { ListSkeleton } from "@/modules/ui/ui/skeleton";
import { Modal, api, reportError } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { browserZone, formatDay, formatTime, localOf, zonedMs } from "@/modules/ui/ui/meeting-format";
import { roomDetails, seats } from "./room-data";
import "@/modules/rooms/ui/rooms.css";

// The bar shows the working day; the times beside it name all of them.
const FROM = 7,
  TO = 21;
const HOUR = 3_600_000;
const hoursOf = (day: string, zone: string) => ({ start: zonedMs(`${day}T00:00`, zone), end: zonedMs(`${addDays(day, 1)}T00:00`, zone) });

export function RoomsDay({ workspaceId, onClose }: { workspaceId: string; onClose: () => void }) {
  const t = useT();
  const [zone] = useState(browserZone);
  const today = localOf(Date.now(), zone).slice(0, 10);
  const [day, setDay] = useState(today);
  const [rooms, setRooms] = useState<RoomDay[] | null>(null);
  const { start, end } = hoursOf(day, zone);
  const load = useCallback(
    async (signal: AbortSignal) => {
      const { start: from, end: to } = hoursOf(day, zone);
      return (await api<{ rooms: RoomDay[] }>(`/api/rooms/day?${new URLSearchParams({ workspace: workspaceId, from: String(from), to: String(to) })}`, undefined, undefined, signal)).rooms;
    },
    [workspaceId, day, zone],
  );
  useAbortableTask(load, {
    onStart: () => setRooms(null),
    onSuccess: setRooms,
    onError: (e) => {
      setRooms([]);
      reportError(e);
    },
  });
  const open = zonedMs(`${day}T${String(FROM).padStart(2, "0")}:00`, zone);
  const share = (ms: number) => `${Math.min(100, Math.max(0, ((ms - open) / ((TO - FROM) * HOUR)) * 100))}%`;
  const time = (ms: number) => formatTime(ms, LOCALE_TAG);
  return (
    <Modal open onClose={onClose} title={t("Räume", "Rooms")} wide className="rooms-day">
      <div className="rooms-day-bar">
        <strong>{formatDay(start, LOCALE_TAG)}</strong>
        <input className="input" type="date" value={day} aria-label={t("Tag", "Day")} onChange={(e) => e.target.value && setDay(e.target.value)} />
        <span className="rooms-day-steps">
          <button type="button" className="icon-button" aria-label={t("Vorheriger Tag", "Previous day")} onClick={() => setDay(addDays(day, -1))}>
            <CaretLeft size={16} aria-hidden />
          </button>
          <button type="button" className="text-button" disabled={day === today} onClick={() => setDay(today)}>
            {t("Heute", "Today")}
          </button>
          <button type="button" className="icon-button" aria-label={t("Nächster Tag", "Next day")} onClick={() => setDay(addDays(day, 1))}>
            <CaretRight size={16} aria-hidden />
          </button>
        </span>
      </div>
      {!rooms ? (
        <ListSkeleton rows={3} />
      ) : (
        <ul className="rooms-day-list">
          {rooms.map((r) => (
            <li key={r.id}>
              <div className="rooms-day-name">
                <strong>{r.name}</strong>
                <small>{[seats(t, r.capacity), roomDetails(t, r)].filter(Boolean).join(" · ")}</small>
              </div>
              <div className="rooms-day-times">
                <div className="rooms-day-track" aria-hidden="true">
                  {r.busy.map((b) => (
                    <span key={b.start} style={{ insetInlineStart: share(b.start), insetInlineEnd: `calc(100% - ${share(b.end)})` }} />
                  ))}
                </div>
                <small>
                  {r.busy.length
                    ? `${t("Belegt", "Taken||room")}: ${r.busy.map((b) => `${time(Math.max(b.start, start))} – ${time(Math.min(b.end, end))}`).join(", ")}`
                    : t("Den ganzen Tag frei", "Free all day")}
                </small>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
