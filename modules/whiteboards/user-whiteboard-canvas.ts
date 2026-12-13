// The person's "Whiteboard-Fläche" (#399, modules/shared/whiteboard-canvas-pref.ts),
// kept in users.whiteboard_canvas (NULL: never chosen, the default – the
// canvas follows the colour scheme – applies).
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { usersTable } from "@/modules/platform/db-schema/users";
import { whiteboardCanvasOf, whiteboardCanvasSchema } from "@/modules/shared/whiteboard-canvas-pref";
import type { Identity } from "@/modules/shared/types";

export async function userWhiteboardCanvas(userId: string) {
  const [row] = await orm.select({ whiteboard_canvas: usersTable.whiteboard_canvas }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  return whiteboardCanvasOf(row?.whiteboard_canvas);
}
export async function setUserWhiteboardCanvas(user: Identity, input: Parameters<typeof whiteboardCanvasSchema.parse>[0]) {
  const whiteboardCanvas = whiteboardCanvasSchema.parse(input);
  await orm.update(usersTable).set({ whiteboard_canvas: whiteboardCanvas }).where(eq(usersTable.id, user.id));
  return { whiteboardCanvas };
}
