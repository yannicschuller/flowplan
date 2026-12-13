// Live cursors on whiteboards (and the presenter of a notebook): positions go through memory and are pushed to
// everyone on the same board (server-sent events), no database round trip.
// One hub per process; in cluster mode cursor moves and board signals also
// go to the other instances (modules/platform/cluster/bus.ts), whose hubs keep the same
// cursors and deliver them to their viewers.
import { z } from "zod";
import { onBus, publish } from "@/modules/platform/cluster/bus";
import { audienceEvent, boardRoom, joinAudience } from "@/modules/platform/live-audience";

export type BoardView = { x: number; y: number; w: number; h: number };
export type BoardCursor = {
  userId: string;
  name: string;
  x: number;
  y: number;
  at: number;
  // Laser pointer: the others draw a fading red trail.
  laser?: boolean;
  // The visible part of the board (sent while others follow this person).
  view?: BoardView;
  // Notebooks (modules/notebooks/ui/use-notebook-live.ts): the sheet the
  // point is on (x, y in its points) and, while presenting, since when.
  sheet?: string;
  present?: number;
  // The presenter's fading marker (drawn like the laser, as a highlighter).
  mark?: boolean;
};
type Listener = { userId: string; send: (event: string) => void };
type Board = { cursors: Map<string, BoardCursor>; listeners: Set<Listener> };

const STALE_MS = 15_000;
const hub: typeof globalThis & { flowplanBoards?: Map<string, Board>; flowplanBoardBus?: boolean } = globalThis;
const boards = (hub.flowplanBoards ??= new Map());

function board(pageId: string) {
  let b = boards.get(pageId);
  if (!b) {
    b = { cursors: new Map(), listeners: new Set() };
    boards.set(pageId, b);
  }
  return b;
}
type BoardSignal = { type: string; [key: string]: z.JSONType | undefined };
type BoardEvent = BoardSignal | { type: "leave"; userId: string } | ({ type: "cursor" } & BoardCursor);
function broadcast(b: Board, payload: BoardEvent, except?: string) {
  const event = `data: ${JSON.stringify(payload)}\n\n`;
  for (const listener of b.listeners)
    if (listener.userId !== except)
      try {
        listener.send(event);
      } catch {
        b.listeners.delete(listener);
      }
}
function sweep(pageId: string, b: Board) {
  const now = Date.now();
  for (const [id, cursor] of b.cursors)
    if (now - cursor.at > STALE_MS) {
      b.cursors.delete(id);
      broadcast(b, { type: "leave", userId: id });
    }
  if (!b.cursors.size && !b.listeners.size) boards.delete(pageId);
}

type Point = { x: number; y: number; laser?: boolean; view?: BoardView; sheet?: string; present?: number; mark?: boolean };
type BoardMessage =
  | { k: "move"; pageId: string; user: { id: string; name: string }; point: Point | null }
  | { k: "signal"; pageId: string; payload: BoardSignal; except?: string };
const boardMessage = z.custom<BoardMessage>((value) => z.util.isObject(value) && (value.k === "move" || value.k === "signal"));
if (!hub.flowplanBoardBus) {
  hub.flowplanBoardBus = true;
  onBus("board", (payload) => {
    const { data: message } = boardMessage.safeParse(payload);
    if (!message) return;
    if (message.k === "move") moveHere(message.pageId, message.user, message.point);
    else if (message.k === "signal") signalHere(message.pageId, message.payload, message.except);
  });
}

// A cursor position in board coordinates, or null when the pointer left.
export function moveCursor(pageId: string, user: { id: string; name: string }, point: Point | null) {
  moveHere(pageId, user, point);
  publish("board", { k: "move", pageId, user: { id: user.id, name: user.name }, point });
}
function moveHere(pageId: string, user: { id: string; name: string }, point: Point | null) {
  const b = board(pageId);
  if (!point) {
    if (b.cursors.delete(user.id))
      broadcast(b, { type: "leave", userId: user.id }, user.id);
  } else {
    const cursor = {
      userId: user.id,
      name: user.name,
      x: Math.round(point.x),
      y: Math.round(point.y),
      at: Date.now(),
      ...(!!point.laser && { laser: true }),
      ...(!!point.sheet && { sheet: point.sheet }),
      ...(!!point.present && { present: point.present }),
      ...(!!point.mark && { mark: true }),
      ...(!!point.view && {
        view: {
          x: Math.round(point.view.x),
          y: Math.round(point.view.y),
          w: Math.round(point.view.w),
          h: Math.round(point.view.h),
        },
      }),
    };
    b.cursors.set(user.id, cursor);
    broadcast(b, { type: "cursor", ...cursor }, user.id);
  }
  sweep(pageId, b);
}

export function boardCursors(pageId: string, exceptUser: string) {
  const b = boards.get(pageId);
  if (!b) return [];
  sweep(pageId, b);
  return [...b.cursors.values()].filter((c) => c.userId !== exceptUser);
}

// Registers a viewer; returns the function that removes it again.
export function watchBoard(
  pageId: string,
  userId: string,
  send: (event: string) => void,
) {
  const b = board(pageId);
  const listener = { userId, send };
  b.listeners.add(listener);
  send(`data: ${JSON.stringify({ type: "snapshot", cursors: boardCursors(pageId, userId) })}\n\n`);
  // Whether anyone else has the board open (modules/platform/live-audience.ts): alone,
  // the board keeps its pointer to itself (modules/whiteboards/ui).
  const leave = joinAudience(boardRoom(pageId), userId, (others) => {
    try {
      send(audienceEvent(others));
    } catch {}
  });
  return () => {
    leave();
    b.listeners.delete(listener);
    // The last tab of this person closed: their cursor goes too.
    if (![...b.listeners].some((l) => l.userId === userId) && b.cursors.delete(userId)) {
      broadcast(b, { type: "leave", userId });
      publish("board", { k: "move", pageId, user: { id: userId, name: "" }, point: null });
    }
    sweep(pageId, b);
  };
}
// Workshop facilitation (modules/whiteboards/whiteboard-facilitation.ts): a short signal to
// everyone on the board (or everyone but one person). It never carries
// private content: who reads the new state asks for their own view of it.
export function signalBoard(pageId: string, payload: BoardSignal, except?: string) {
  signalHere(pageId, payload, except);
  publish("board", { k: "signal", pageId, payload, except });
}
function signalHere(pageId: string, payload: BoardSignal, except?: string) {
  const b = boards.get(pageId);
  if (b) broadcast(b, payload, except);
}
