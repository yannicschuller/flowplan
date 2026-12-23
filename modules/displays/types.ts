// The shapes a display receives (docs/specs/displays.md, #1480): rooms
// (§4), content (§5) and render models (§6). Types only – the server's
// parts (modules/displays, modules/rooms) and the browser display share them; the
// tvOS app is built against the same contract.
import type { Locale } from "@/modules/i18n/i18n";
import type { Identity } from "@/modules/shared/types";

export type DisplayItemType = "dashboard" | "board" | "calendar" | "announcements" | "roomPlan" | "welcome" | "qr" | "page" | "picture";

// What an item of a display's playlist points to, by its type.
export type DisplayItemConfig = {
  dashboard: { pageId: string };
  page: { pageId: string };
  picture: { pageId: string };
  board: { pageId: string; viewId: string };
  calendar: { pageId: string; viewId: string };
  announcements: { pageId: string; viewId: string };
  roomPlan: { roomIds: string[] };
  // `text`: Markdown.
  welcome: { headline: string; guests: string[]; text: string; imageFileId?: string };
  qr: { items: { title: string; text: string; qr: string }[] };
};

// Whose rights the content is read with, and how it is written out.
export type RenderContext = { sharer: Identity; workspaceId: string; lang: Locale; zone: string; hour12: boolean; now: number };

// ---- §6 Render models ----

export type PaletteColor = "gray" | "brown" | "orange" | "yellow" | "green" | "blue" | "purple" | "pink" | "red";

export type Span = { text: string; bold?: true; italic?: true; strike?: true; code?: true; color?: PaletteColor };
// `ordered`: only of a nested list that differs from the list it lies in.
export type ListItem = { spans: Span[]; depth: number; ordered?: boolean; checked?: boolean };
export type Block =
  | { type: "heading"; level: 1 | 2 | 3; spans: Span[] }
  | { type: "paragraph"; spans: Span[] }
  // `start`: the number an ordered list begins with, when it is not 1.
  | { type: "list"; ordered: boolean; start?: number; items: ListItem[] }
  | { type: "quote"; blocks: Block[] }
  | { type: "callout"; color: PaletteColor; icon?: string; blocks: Block[] }
  | { type: "code"; text: string; language?: string }
  | { type: "image"; imageUrl: string; width: number; height: number; alt?: string }
  | { type: "table"; header: boolean; rows: Span[][][] }
  | { type: "divider" }
  | { type: "unsupported"; label: string };

export type CardField = { name: string; text: string; color?: PaletteColor };
export type Card = { id: string; title: string; due?: string; overdue?: true; people?: string[]; fields?: CardField[] };
export type BoardColumn = { id: string; name: string; color: PaletteColor | null; count: number; cards: Card[] };
export type CalendarEvent = {
  id: string;
  day: string;
  endDay: string;
  // null: all day.
  start: number | null;
  end: number | null;
  title: string;
  color: PaletteColor | null;
  location?: string;
};

export type ChartPoint = { label: string; value: number; text: string; color: PaletteColor | null };
export type TableCell = { text: string; color?: PaletteColor; done?: boolean };
export type TileData =
  | { type: "number"; text: string; value: number | null; target?: number; progress?: number; caption?: string }
  | { type: "chart"; kind: "bar" | "horizontal" | "line" | "donut"; unit: string; points: ChartPoint[] }
  | { type: "table"; columns: { id: string; name: string; align: "start" | "end" }[]; rows: { id: string; cells: TableCell[] }[]; more: number }
  | ({ type: "board" } & BoardBody)
  | ({ type: "calendar" } & CalendarBody)
  | { type: "text"; blocks: Block[] }
  | { type: "unavailable" };
export type Tile = { id: string; size: "small" | "medium" | "large" | "full"; title: string } & TileData;

// ---- §5 Content ----

export type BoardBody = { columns: BoardColumn[] };
export type CalendarBody = { from: string; days: number; events: CalendarEvent[] };
export type Announcement = { id: string; title: string; blocks: Block[]; imageUrl?: string; author?: string; at: number };
export type RoomPlanEntry = { id: string; name: string; capacity: number | null; status: RoomStatus; statusUntil: number | null; label?: string };
export type DisplayBodies = {
  dashboard: { tiles: Tile[] };
  board: BoardBody;
  calendar: CalendarBody;
  announcements: { items: Announcement[] };
  roomPlan: { rooms: RoomPlanEntry[] };
  welcome: { headline: string; guests: string[]; text: Block[]; imageUrl?: string };
  qr: { items: GuestQr[] };
  page: { blocks: Block[] };
  picture: { imageUrl: string; width: number; height: number };
};
export type RenderedContent = {
  [T in DisplayItemType]: { type: T; title: string; rev: string; updatedAt: number; body: DisplayBodies[T] };
}[DisplayItemType];

export type MediaWidth = 480 | 960 | 1920 | 3840;

// ---- §4 Room ----

export type RoomStatus = "free" | "busy" | "checkin";
export type GuestQr = { id: string; title: string; text: string; qr: string };
export type Booking = {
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
  current: Booking | null;
  next: Booking[];
  book: { minutes: number[]; maxMinutes: number };
  guestQr: GuestQr[];
  source: "flowplan" | "external";
};
