"use client";
// "Raum" among the properties of a calendar's record (#1472): booked and
// given back at once, and the booking follows the record's date. Shown while
// the workspace has rooms and the record a time; a record that belongs to a
// planned meeting shows the meeting's room and leads there.
import { useCallback, useState } from "react";
import { MapPin } from "@phosphor-icons/react";
import type { EventRoom } from "@/modules/rooms/types";
import { isTimed } from "@/modules/shared/date-values";
import type { Field, Row, View } from "@/modules/shared/types";
import { scheduleFields } from "@/modules/database-model/database-timeline";
import { useT } from "@/modules/i18n/ui/i18n";
import { RecordPropertyValue } from "@/modules/databases/ui/record-property-value";
import { api, reportError } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { browserZone } from "@/modules/ui/ui/meeting-format";
import { meetingHash } from "@/modules/shared/meeting-rules";
import { useRooms, type RoomPick } from "./room-data";
import { RoomPicker } from "./room-picker";
import { RoomState } from "./room-state";

type Answer = { room: EventRoom | null; meetingId: string | null; canBook: boolean };

export function RecordRoom({ workspaceId, pageId, row, fields, views, view, editable }: { workspaceId: string; pageId: string; row: Row; fields: Field[]; views: View[]; view: View; editable: boolean }) {
  const t = useT();
  const rooms = useRooms(workspaceId);
  const dated = view.type === "calendar" || view.type === "timeline" ? view : views.find((v) => v.type === "calendar");
  const { start, end } = dated ? scheduleFields(fields, dated) : { start: undefined, end: undefined };
  const from = row.cells[start?.id ?? ""],
    to = row.cells[end?.id ?? ""];
  const timed = isTimed(from);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [checks, setChecks] = useState(0);
  const some = rooms.length > 0;
  const load = useCallback(
    async (signal: AbortSignal) => (some ? await api<Answer>(`/api/rooms/booking?page=${pageId}&row=${row.id}`, undefined, undefined, signal) : null),
    [some, pageId, row.id],
  );
  // The record's version: the date moved, the room may be taken then.
  useAbortableTask(load, { reload: row.version + checks, onSuccess: setAnswer, onError: () => setAnswer(null) });
  if (!some || !answer || !dated || (!answer.room && (!answer.canBook || !editable || !timed))) return null;
  const zone = dated.calendar?.timeZone || browserZone();
  const minutes = timed && isTimed(to) ? Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 60_000)) : 60;
  const save = (pick: RoomPick | null) => {
    api<Answer>("/api/rooms/booking", { pageId, rowId: row.id, viewId: dated.id, timeZone: zone, room: pick && { id: pick.id, show: pick.show, notes: pick.notes, ...(pick.partly && { skipTaken: true }) } })
      .then(setAnswer)
      .catch(reportError);
  };
  const room = answer.room;
  return (
    <div className="row-property [font-weight:400] record-room">
      <span className="row-property-name min-w-[0]">
        <MapPin size={13} aria-hidden />
        <span className="row-property-label min-w-[0]">{t("Raum", "Room")}</span>
      </span>
      <span className="row-property-value">
        {answer.canBook && editable ? (
          <RecordPropertyValue
            name={t("Raum", "Room")}
            text={room?.name ?? ""}
            emptyText={t("Kein Raum", "No room")}
            display={room?.name ?? null}
            wide
            editor={() => (
              <RoomPicker
                query={{ workspaceId, pageId, rowId: row.id, viewId: dated.id, timeZone: zone }}
                zone={zone}
                value={room && { id: room.id, name: room.name, show: room.show, notes: room.notes, partly: false }}
                mayShow={!room || room.mayShow}
                onChange={(pick) => {
                  // Only what the person chose, not the picker's own note of it.
                  if (pick?.id !== room?.id || pick?.show !== room?.show || pick?.notes !== room?.notes) save(pick);
                }}
              />
            )}
          />
        ) : (
          <span className="record-value box-border m-[0] [line-height:1.5] readonly">
            {room?.name}
            {answer.meetingId && (
              <>
                {" · "}
                <a href={meetingHash(answer.meetingId)}>{t("Zum Meeting", "Open the meeting")}</a>
              </>
            )}
          </span>
        )}
        {room && (room.without.length > 0 || room.checkin) && <RoomState room={room} minutes={minutes} zone={zone} name={false} onChanged={() => setChecks((n) => n + 1)} />}
      </span>
    </div>
  );
}
