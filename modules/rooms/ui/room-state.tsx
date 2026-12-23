"use client";
// The room of a meeting or record as it stands (#1472): times that got no
// room, and checking in from here – for rooms that ask for it and have no
// display at the door.
import { useState } from "react";
import { MapPin } from "@phosphor-icons/react";
import type { EventRoom } from "@/modules/rooms/types";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { showToast } from "@/modules/ui/ui/toast";
import { api, reportError } from "@/modules/ui/ui/ui";
import { formatTime, formatWhen } from "@/modules/ui/ui/meeting-format";
import "@/modules/rooms/ui/rooms.css";

export function RoomState({ room, minutes, zone, name = true, onChanged }: { room: EventRoom; minutes: number; zone: string; name?: boolean; onChanged: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const checkIn = async () => {
    setBusy(true);
    try {
      await api("/api/rooms/checkin", { id: room.checkin!.id });
      showToast({ text: t("Eingecheckt.", "Checked in.") });
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  return (
    <div className="room-state">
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
