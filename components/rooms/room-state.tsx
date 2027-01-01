"use client";
// The room of a meeting or record as it stands (#1472): times that got no
// room, and checking in from here – for rooms that ask for it and have no
// display at the door.
import { useRef, useState } from "react";
import { MapPin } from "@phosphor-icons/react";
import type { EventRoom } from "@/lib/rooms/types";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useT } from "../i18n";
import { firstField, focusSoon } from "../focus-after";
import { showToast } from "../toast";
import { api, reportError } from "../ui";
import { formatTime, formatWhen } from "../scheduling/meeting-format";
import "@/app/rooms.css";

export function RoomState({ room, minutes, zone, name = true, onChanged }: { room: EventRoom; minutes: number; zone: string; name?: boolean; onChanged: () => Promise<unknown> | void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const checkIn = async () => {
    const place = root.current?.parentElement;
    setBusy(true);
    try {
      await api("/api/rooms/checkin", { id: room.checkin!.id });
      showToast({ text: t("Eingecheckt.", "Checked in.") });
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
      await onChanged();
      // Checked in: the button is gone, a record's whole note with it.
      focusSoon(() => root.current ?? firstField(place), document.body);
    }
  };
  return (
    <div className="room-state" ref={root}>
      {name && (
        <p className="room-state-name">
          <MapPin size={16} aria-hidden /> <span className="sr-only">{t("Raum", "Room")}: </span>
          {room.name}
        </p>
      )}
      {room.without.length > 0 && (
        <p className="room-taken">
          {t("Ohne Raum, weil er schon belegt war:", "Without the room, it was already taken:")} {room.without.map((ms) => formatWhen(ms, minutes, zone, LOCALE_TAG)).join("; ")}
        </p>
      )}
      {room.checkin && (
        <button type="button" className="button compact" disabled={busy} onClick={() => void checkIn()}>
          {t(`Einchecken (bis ${formatTime(room.checkin.by, LOCALE_TAG)})`, `Check in (until ${formatTime(room.checkin.by, LOCALE_TAG)})`)}
        </button>
      )}
    </div>
  );
}
