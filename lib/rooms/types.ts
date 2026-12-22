// Meeting rooms (#1472, docs/specs/displays.md §4 and §5): the shapes a
// paired display reads. Pure types and constants – the browser imports them.

export const EQUIPMENT = ["screen", "camera", "whiteboard", "phone", "microphone", "accessible"] as const;
export const SPONTANEOUS_MINUTES = [15, 30, 60] as const;
export const EXTEND_MINUTES = [15, 30] as const;
export const DEFAULT_CHECKIN_MIN = 10;

export type RoomJoin = { kind: "flowplan" | "external"; available: boolean; reason?: "not_started" | "no_media_server" | "listeners_only" };
export type RoomBooking = {
  id: string;
  start: number;
  end: number;
  // Private: neither title nor organizer is in the answer.
  private: boolean;
  title?: string;
  organizer?: string;
  checkin: { required: boolean; done: boolean; by: number } | null;
  join: RoomJoin | null;
  canEnd: boolean;
  canExtend: number[];
};
export type RoomStatus = "free" | "busy" | "checkin";
export type Room = {
  id: string;
  name: string;
  capacity: number;
  equipment: string[];
  status: RoomStatus;
  statusUntil: number | null;
  current: RoomBooking | null;
  next: RoomBooking[];
  book: { minutes: number[]; maxMinutes: number };
  guestQr: { id: string; title: string; text: string; qr: string }[];
  source: "flowplan" | "external";
};
export type RoomPlanEntry = { id: string; name: string; capacity: number; status: RoomStatus; statusUntil: number | null; label?: string };

// What members see of a room when they book one (GET /api/rooms, never who
// has it or what for).
export type RoomChoice = { id: string; name: string; capacity: number; equipment: string[]; building: string; floor: string; checkinMin: number | null };
export type RoomAvailability = RoomChoice & {
  // Of the event's times: how many, how many of them the room is taken, and
  // the first of the blocks in the way.
  times: number;
  taken: number;
  conflicts: { start: number; end: number }[];
};
export type RoomDay = RoomChoice & { timeZone: string; busy: { start: number; end: number }[] };
// The room of a meeting or record, for who may see that.
export type EventRoom = {
  id: string;
  name: string;
  show: boolean;
  // The meeting's notes, live on the room's display (#1478).
  notes: boolean;
  // Whether this person may switch `show` and `notes` on (only the organizer).
  mayShow: boolean;
  // Times that got no room (somebody else had it), the first few.
  without: number[];
  // The time that waits for a check-in now (Flowplan offers it in the app too).
  checkin: { id: string; by: number } | null;
};

// Settings → Instance → Rooms.
export type AdminRoom = {
  id: string;
  name: string;
  capacity: number;
  equipment: string[];
  building: string;
  floor: string;
  allWorkspaces: boolean;
  workspaces: string[];
  timeZone: string;
  checkin: boolean;
  checkinMin: number;
  spontaneousMax: number;
  source: "flowplan" | "external";
  upcoming: number;
};
