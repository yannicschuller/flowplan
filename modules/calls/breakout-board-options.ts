// The board breakout rooms can work on, and the board stored in a call's
// breakout state: which board a call's context offers (for the moderators'
// breakout form, modules/calls/store.ts view) and the stored board, checked
// (it is JSON). Creating the rooms' frames on the board stays in
// modules/calls/breakout-board.ts (prepareBreakoutBoard).
import { z } from "zod";
import type { BreakoutBoard, BoardOptions } from "@/modules/document-model/call-view";
export type { BreakoutBoard, BoardOptions } from "@/modules/document-model/call-view";
import { and, eq, isNull } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { chatChannelsTable } from "@/modules/platform/db-schema/chat-channels";
import { pagesTable } from "@/modules/platform/db-schema/pages";

// A board kept in the call's breakout state, checked (it is JSON).
const storedBoard = z.custom<{ pageId?: unknown; frames?: unknown }>((value) => z.util.isObject(value) || Array.isArray(value));
const boardId = z.string();
export function boardOf(value: Parameters<typeof storedBoard.safeParse>[0]): BreakoutBoard | null {
  const board = storedBoard.safeParse(value).data;
  if (!board) return null;
  const { pageId, frames } = board;
  const id = boardId.safeParse(pageId);
  if (!id.success || !Array.isArray(frames)) return null;
  return { pageId: id.data, frames: frames.filter((frame): frame is string => boardId.safeParse(frame).success).slice(0, 20) };
}

// What the call's context offers (for the moderators' breakout form).
export async function boardOptions(context: { kind: string; id: string }): Promise<BoardOptions> {
  if (context.kind === "page") {
    const [page] = await orm.select({ kind: pagesTable.kind }).from(pagesTable).where(and(eq(pagesTable.id, context.id), isNull(pagesTable.deleted_at))).limit(1);
    return { context: page?.kind === "whiteboard", create: !!page };
  }
  if (context.kind === "channel") {
    const [channel] = await orm.select({ space_id: chatChannelsTable.space_id, private: chatChannelsTable.private, kind: chatChannelsTable.kind }).from(chatChannelsTable).where(eq(chatChannelsTable.id, context.id)).limit(1);
    return { context: false, create: !!channel?.space_id && !channel.private && channel.kind === "channel" };
  }
  return { context: false, create: false };
}
