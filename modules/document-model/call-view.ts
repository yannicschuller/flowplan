import type { CallFeatures } from "@/modules/instance/media-config";
import type { CallMode } from "@/modules/shared/limits";

export type CallRight = "speak" | "listen";

// "meeting": a scheduled meeting's call (#953, modules/calls/call-context.ts).
export type CallContextKind = "page" | "channel" | "direct" | "meeting";

export type CallContext = { kind: CallContextKind; id: string };

export type BreakoutBoard = { pageId: string; frames: string[] };

export type BoardOptions = { context: boolean; create: boolean };

export type RecordingStatus = "consent" | "recording" | "stopping" | "processing" | "done" | "failed" | "declined" | "expired";

export type CallExtrasView = {
  // People a moderator made co-moderators of this call.
  coModerators: string[];
  polls: PollView[];
  pageShare: PageShareView | null;
  // "Send to a display" (#1518): this call can go to one.
  displays: boolean;
  // Live captions switched on (null: off), whether they could be, and how.
} & CaptionView;

export type CaptionsState = { by: string; at: number };

// What the call's view says about captions (modules/calls/captions-state.ts).
// An encrypted call says it in `captionInfo.encrypted` only: a tab from
// before device captions knows `captions` alone and would answer with its
// microphone's sound, which must never leave an encrypted space.
export type CaptionInfo = {
  // The server's own recognition can take a speaker's sound here.
  server: boolean;
  encrypted: { spaceId: string | null; captions: CaptionsState | null; available: boolean } | null;
};

export type CaptionView = { captions: CaptionsState | null; captionsAvailable: boolean; captionInfo: CaptionInfo };

export type PollOptionView = { text: string; votes: number; voters?: string[] };

export type PollView = {
  id: string;
  question: string;
  options: PollOptionView[];
  multiple: boolean;
  anonymous: boolean;
  closed: boolean;
  by: string | null;
  // How many voted (a person counts once, whatever they chose).
  voters: number;
  at: number;
};

export type PageShareView = {
  pageId: string;
  title: string;
  kind: string;
  role: PageShareRole;
  by: string | null;
  byId: string | null;
  at: number;
  // The call-scoped share link of guests (null: guests do not get it).
  token: string | null;
  // Renewed when a guest left: the guests fetch their unlock again.
  rev: number;
};

export const PAGE_SHARE_ROLES = ["viewer", "commenter", "editor"] as const;

export type PageShareRole = (typeof PAGE_SHARE_ROLES)[number];

// `screenAudio`: the shared screen sends its sound too.
// `pointers`: the sharer lets the others point and draw on the shared
// screen ("Andere dürfen zeigen", off unless switched on).
export type CallMedia = { mic: boolean; cam: boolean; screen: boolean; screenAudio?: boolean; blur?: boolean; pointers?: boolean; speech?: boolean; camStream?: string; screenStream?: string };

// A device a person added beside their main one: `peer` is the id the
// others' browsers address it by (signalling, LiveKit "<account>:<peer>").
export type DeviceView = { peer: string; media: CallMedia; hand: number | null; joinedAt: number };

// Sent to a display (#1518): the entry's id and who sent it.
export type SentBy = { id: string; by: string | null };

export type Participant = {
  id: string;
  name: string;
  // May send audio and video: by their right, or let speak in this call.
  speaker: boolean;
  // Let speak by someone (they listen otherwise).
  admitted: boolean;
  hand: number | null;
  media: CallMedia;
  joinedAt: number;
  // The breakout room they are in (0: the main room) and whether they moderate.
  room: number;
  moderator: boolean;
  // A guest without an account (#953, modules/calls/extras.ts).
  guest?: boolean;
  // A meeting room (#1475) or a person's own display (#1518): `guest` as
  // well – no account, never moderates.
  kind?: "room" | "display";
  // Sent there by somebody in the call (#1518): they and the moderators end it.
  sent?: SentBy;
  // The devices they added beside the main one (absent: just the one).
  devices?: DeviceView[];
};

// `board`: the whiteboard whose frames the rooms work in (modules/calls/
// breakout-board.ts), when the moderator opened them on one.
export type Breakout = { rooms: number; endsAt: number | null; message: string | null; at: number; board?: BreakoutBoard | null };

export type RecordingView = { id: string; kind: "av" | "audio"; status: RecordingStatus; by: string | null; transcript: boolean; agreed: string[]; requestedAt: number };

export type QuestionView = { id: string; by: string; byId: string; text: string; at: number; votes: number; answered: boolean };

export type CallView = {
  id: string;
  context: string;
  startedAt: number;
  startedBy: string | null;
  mode: CallMode;
  people: Participant[];
  // How the media travels and what this instance offers (#954).
  media: "mesh" | "livekit";
  features: CallFeatures;
  // Which whiteboard breakout rooms can get frames on (modules/calls/breakout-board.ts).
  boards: BoardOptions;
  webinar: boolean;
  breakout: Breakout | null;
  // A recording asked for, running or being stopped (null: none).
  recording: RecordingView | null;
  // A webinar's Q&A list (empty otherwise).
  questions: QuestionView[];
  // A tile a moderator put large for everyone (modules/calls/spotlight.ts):
  // a person's id or "screen:<peer>"; null: none.
  spotlight?: string | null;
} & CallExtrasView;

export type CallState = { right: CallRight; call: CallView | null };
