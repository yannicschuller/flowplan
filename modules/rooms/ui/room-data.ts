// The rooms' interface (#1472): the workspace's bookable rooms, asked for
// once per page load (an instance without rooms shows nothing of them), and
// what their equipment is called.
import { useCallback, useState } from "react";
import type { RoomChoice } from "@/modules/rooms/types";
import { api } from "@/modules/ui/ui/ui";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";

type T = (de: string, en: string) => string;
export type RoomPick = { id: string; name: string; show: boolean; notes: boolean; partly: boolean };

const KEEP_MS = 5 * 60_000;
const NONE: RoomChoice[] = [];
const known = new Map<string, { at: number; rooms: Promise<RoomChoice[]> }>();
export function loadRooms(workspaceId: string) {
  const entry = known.get(workspaceId);
  if (entry && Date.now() - entry.at < KEEP_MS) return entry.rooms;
  const rooms = api<{ rooms: RoomChoice[] }>(`/api/rooms?workspace=${encodeURIComponent(workspaceId)}`).then((r) => r.rooms);
  known.set(workspaceId, { at: Date.now(), rooms });
  // Offline, or nothing for guests: asked again next time.
  rooms.catch(() => known.delete(workspaceId));
  return rooms;
}
export function useRooms(workspaceId: string | null | undefined): RoomChoice[] {
  const [rooms, setRooms] = useState(NONE);
  const load = useCallback(async () => (workspaceId ? await loadRooms(workspaceId) : NONE), [workspaceId]);
  useAbortableTask(load, { onSuccess: setRooms, onError: () => setRooms(NONE) });
  return rooms;
}

export function equipmentLabel(t: T, key: string) {
  switch (key) {
    case "screen":
      return t("Bildschirm", "Screen||equipment");
    case "camera":
      return t("Kamera", "Camera");
    case "whiteboard":
      return t("Whiteboard", "Whiteboard");
    case "phone":
      return t("Telefon", "Phone||equipment");
    case "microphone":
      return t("Mikrofon", "Microphone");
    case "accessible":
      return t("Barrierefrei", "Step-free access");
    default:
      return key;
  }
}
// "Haus 1, 3. OG · Bildschirm, Kamera"
export const roomDetails = (t: T, room: Pick<RoomChoice, "building" | "floor" | "equipment">) =>
  [[room.building, room.floor].filter(Boolean).join(", "), room.equipment.map((e) => equipmentLabel(t, e)).join(", ")].filter(Boolean).join(" · ");
export const seats = (t: T, n: number) => (n === 1 ? t("1 Platz", "1 seat") : t(`${n} Plätze`, `${n} seats`));
