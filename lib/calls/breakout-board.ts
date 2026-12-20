// Breakout rooms with a whiteboard area each (lib/calls/media.ts
// openBreakouts): when the moderator opens the rooms on a whiteboard, every
// room gets a frame of its own on that board – named after the room,
// placed in a grid in a free area right of what is there – and the frame's
// id is kept in the call's breakout state (calls.breakout, JSON – no column
// of its own). Each participant's board follows them to their room's frame
// (components/whiteboard/breakout-follow.ts, like "Folge mir"), the board's
// cursors of people in other rooms are not shown there, and the call's chat
// and pointers stay in the room as before (lib/calls/store.ts relaySignal).
// "Alle zurückholen" ends the rooms; the frames stay on the board, the
// boards go back to where they were.
//
// Which board:
//   "context"  the call runs on a whiteboard page: that page.
//   "new"      "Whiteboard für die Räume erstellen": a new whiteboard with the
//              rights of the call's context – below the context page (it
//              inherits that page's rights), or in the space of a channel
//              that is open to its space. Elsewhere (private channels,
//              direct messages, meetings) no board can keep the same rights,
//              so none is offered.
//
// Rights: only moderators open breakout rooms, and only on a board they may
// edit (the frames are an edit of the board, saved like the board's own).
// Who draws in a frame is the board's business: whoever may edit the board;
// the others follow and watch.
import { HttpError } from "../auth";
import { one } from "../db";
import type { WhiteboardItem } from "../whiteboard-model";
import type { Identity } from "../types";

export type BreakoutBoard = { pageId: string; frames: string[] };
export type BoardChoice = "context" | "new";
export type BoardOptions = { context: boolean; create: boolean };

export const BREAKOUT_BOARD_TEXTS = {
  noBoard: "Für diesen Anruf gibt es kein Whiteboard mit denselben Rechten.",
  notBoard: "Der Anruf läuft nicht auf einem Whiteboard.",
  mayNotEdit: "Rahmen für die Räume erstellt, wer moderiert und das Whiteboard bearbeiten darf.",
} as const;

// The frames' size and the space between them (board pixels).
export const BREAKOUT_FRAME = { w: 1600, h: 1000, gap: 200 } as const;

// Where the rooms' frames go: a grid of about square shape, in a free area
// right of the board's content (or at the origin of an empty board). Pure.
export function breakoutFrameRects(count: number, items: Pick<WhiteboardItem, "type" | "x" | "y" | "w" | "h">[]) {
  const boxes = items.filter((i) => i.type !== "connector" && Number.isFinite(i.x) && Number.isFinite(i.y));
  const origin = boxes.length
    ? { x: Math.round(Math.max(...boxes.map((i) => i.x + (i.w || 0))) + BREAKOUT_FRAME.gap), y: Math.round(Math.min(...boxes.map((i) => i.y))) }
    : { x: 0, y: 0 };
  const columns = Math.max(1, Math.ceil(Math.sqrt(count)));
  return Array.from({ length: count }, (_, i) => ({
    x: origin.x + (i % columns) * (BREAKOUT_FRAME.w + BREAKOUT_FRAME.gap),
    y: origin.y + Math.floor(i / columns) * (BREAKOUT_FRAME.h + BREAKOUT_FRAME.gap),
    w: BREAKOUT_FRAME.w,
    h: BREAKOUT_FRAME.h,
  }));
}

// The frame of a room (1 … n); null in the main room or without a board.
export function roomFrame(board: BreakoutBoard | null | undefined, room: number) {
  return board && room > 0 ? (board.frames[room - 1] ?? null) : null;
}

// A board kept in the call's breakout state, checked (it is JSON).
export function boardOf(value: unknown): BreakoutBoard | null {
  if (!value || typeof value !== "object") return null;
  const { pageId, frames } = value as Record<string, unknown>;
  if (typeof pageId !== "string" || !Array.isArray(frames)) return null;
  return { pageId, frames: frames.filter((f): f is string => typeof f === "string").slice(0, 20) };
}

// What the call's context offers (for the moderators' breakout form).
export async function boardOptions(context: { kind: string; id: string }): Promise<BoardOptions> {
  if (context.kind === "page") {
    const page = await one<{ kind: string }>("SELECT kind FROM pages WHERE id=? AND deleted_at IS NULL", context.id);
    return { context: page?.kind === "whiteboard", create: !!page };
  }
  if (context.kind === "channel") {
    const channel = await one<{ space_id: string | null; private: number; kind: string }>("SELECT space_id,private,kind FROM chat_channels WHERE id=?", context.id);
    return { context: false, create: !!channel?.space_id && !channel.private && channel.kind === "channel" };
  }
  return { context: false, create: false };
}

// The board for the rooms: the context's whiteboard, or a new one with the
// context's rights. `existing`: the board of rooms open already (kept when
// the moderator reassigns).
async function roomsBoard(user: Identity, context: { kind: string; id: string }, choice: BoardChoice, existing: BreakoutBoard | null): Promise<string> {
  const options = await boardOptions(context);
  if (choice === "context") {
    if (!options.context) throw new HttpError(409, BREAKOUT_BOARD_TEXTS.notBoard);
    return context.id;
  }
  if (existing && existing.pageId !== context.id) return existing.pageId;
  if (!options.create) throw new HttpError(409, BREAKOUT_BOARD_TEXTS.noBoard);
  const { command } = await import("../api");
  const { ct } = await import("../content-locale");
  const title = ct("Breakout-Räume", "Breakout rooms");
  let target: { workspaceId: string; spaceId: string; parentId?: string };
  if (context.kind === "page") {
    const page = await one<{ workspace_id: string; space_id: string }>("SELECT workspace_id,space_id FROM pages WHERE id=?", context.id);
    if (!page) throw new HttpError(409, BREAKOUT_BOARD_TEXTS.noBoard);
    target = { workspaceId: page.workspace_id, spaceId: page.space_id, parentId: context.id };
  } else {
    const channel = await one<{ workspace_id: string; space_id: string }>("SELECT workspace_id,space_id FROM chat_channels WHERE id=?", context.id);
    if (!channel?.space_id) throw new HttpError(409, BREAKOUT_BOARD_TEXTS.noBoard);
    target = { workspaceId: channel.workspace_id, spaceId: channel.space_id };
  }
  const made = (await command(user, { action: "page.create", ...target, title, kind: "whiteboard" })) as { id: string };
  return made.id;
}

// The frames of `rooms` rooms on the board: frames of rooms open already
// stay (while they are still on the board), missing ones are added – one
// change of the board, by the moderator. Throws when they may not edit it.
export async function prepareBreakoutBoard(
  user: Identity,
  context: { kind: string; id: string },
  choice: BoardChoice,
  rooms: number,
  existing: BreakoutBoard | null,
): Promise<BreakoutBoard> {
  const pageId = await roomsBoard(user, context, choice, existing);
  const { board, changeBoard, setItem } = await import("../mcp-whiteboard");
  const { ct } = await import("../content-locale");
  let page: Awaited<ReturnType<typeof board>>;
  try {
    page = await board(user, pageId, true);
  } catch (e) {
    if (e instanceof HttpError && e.status === 403) throw new HttpError(403, BREAKOUT_BOARD_TEXTS.mayNotEdit);
    throw e;
  }
  const frames: string[] = [];
  await changeBoard(user, page, (items, current) => {
    const byId = new Map(current.map((i) => [i.id, i]));
    const kept = existing?.pageId === pageId ? existing.frames : [];
    const missing: number[] = [];
    for (let room = 1; room <= rooms; room++) {
      const id = kept[room - 1];
      if (id && byId.get(id)?.type === "frame") frames[room - 1] = id;
      else missing.push(room);
    }
    const rects = breakoutFrameRects(missing.length, current);
    const bottom = Math.min(0, ...current.map((i) => i.z || 0));
    missing.forEach((room, i) => {
      const id = crypto.randomUUID();
      frames[room - 1] = id;
      setItem(items, { id, type: "frame", ...rects[i], z: bottom - missing.length + i, text: ct(`Raum ${room}`, `Room ${room}`), fill: "#ffffff" });
    });
  });
  return { pageId, frames };
}
