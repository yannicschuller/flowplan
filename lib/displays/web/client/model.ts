// The state document of a display (docs/specs/displays.md §3) as the page
// reads it. Types only.
import type { DisplayNotes } from "../../notes";
import type { Present } from "../../present";
import type { Slide } from "../../render/slides";
import type { DisplayItemType, RenderedContent, Room } from "../../types";

export type { Present, Slide };
export type Notes = DisplayNotes;

export type PlaylistItem = { id: string; type: DisplayItemType; title: string; rev: string; seconds: number | null };
export type Message = { id: string; text: string; level: "info" | "urgent"; until: number | null };
export type State = {
  version: number;
  at: number;
  zone: string;
  lang: string;
  hour12: boolean;
  display: { id: string; name: string; kind: "room" | "door" | "wall" };
  brand: { name: string; accent: string; logoUrl: string | null };
  appearance: "dark" | "light" | "auto";
  power: { on: boolean; until: number | null };
  message: Message | null;
  room: Room | null;
  playlist: { rotateSeconds: number; items: PlaylistItem[]; until: number | null };
  // §7.
  present: Present | null;
  // §8: not shown by this page yet.
  call: unknown;
  share: unknown;
  features: { book: boolean; checkin: boolean; notes?: boolean };
};
export type Content = RenderedContent & { id: string };

// What stands on the stage. `layout` runs once it is in the document (sizes
// are known) and says how many pages it has; `page` turns to one; `tick`
// runs every second while it is shown. A view holds no timers of its own.
export type View = { el: HTMLElement; layout?: () => number; page?: (index: number) => void; tick?: (now: number) => void };
