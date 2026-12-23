// Meeting rooms (#1472, docs/specs/displays.md §4 and §5): the shapes a
// paired display reads (modules/displays/types.ts) and those of the web app. Pure types and constants – the browser imports them.

export const EQUIPMENT = ["screen", "camera", "whiteboard", "phone", "microphone", "accessible"] as const;
export const SPONTANEOUS_MINUTES = [15, 30, 60] as const;
export const EXTEND_MINUTES = [15, 30] as const;
export const DEFAULT_CHECKIN_MIN = 10;

export type RoomStatus = "free" | "busy" | "checkin";
export type GuestQr = { id: string; title: string; text: string; qr: string };
export type RoomBooking = {
  id: string;
  start: number;
  end: number;
  private: boolean;
  // Absent for a private booking.
  title?: string;
  organizer?: string;
  checkin: { required: boolean; done: boolean; by: number } | null;
  join: { kind: "flowplan" | "external"; available: boolean; reason?: "not_started" | "no_media_server" | "listeners_only" } | null;
  canEnd: boolean;
  canExtend: number[];
};
export type Room = {
  id: string;
  name: string;
  capacity: number | null;
  equipment: string[];
  status: RoomStatus;
  statusUntil: number | null;
  current: RoomBooking | null;
  next: RoomBooking[];
  book: { minutes: number[]; maxMinutes: number };
  guestQr: GuestQr[];
  source: "flowplan" | "external";
};
export type RoomPlanEntry = { id: string; name: string; capacity: number | null; status: RoomStatus; statusUntil: number | null; label?: string };

// What members see of a room when they book one (GET /api/rooms, never who
// has it or what for). `external`: another calendar holds the room as well;
// `staleSince`: it has not answered since then, its times may be out of date.
export type RoomChoice = { id: string; name: string; capacity: number; equipment: string[]; building: string; floor: string; checkinMin: number | null; external: { staleSince: number | null } | null };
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
  guestQr: { title: string; text: string; qr: string }[];
  source: "flowplan" | "external";
  calendar: AdminRoomCalendar | null;
  upcoming: number;
};
// The external calendar of a room, never its address or credentials.
export type AdminRoomCalendar = {
  kind: "ics" | "caldav";
  label: string;
  host: string;
  // Title and organizer from there on the room's display.
  showDetails: boolean;
  // Flowplan's bookings are written there (CalDAV).
  writes: boolean;
  syncedAt: number | null;
  staleSince: number | null;
  error: "auth" | "unreachable" | "not_calendar" | "too_large" | "address" | "gone" | "forbidden" | "write" | null;
  // Events that could not be read, bookings that could not be written.
  skipped: number;
  unwritten: number;
  // Bookings of Flowplan's at a time that calendar has the room: without it,
  // or running beside it.
  conflicts: { start: number; end: number; organizer: string | null; running: boolean }[];
};
