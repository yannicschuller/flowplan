// The captions state of a call: who switched them on, and whether they
// can run here at all. Moved out of modules/calls/captions.ts so the
// call's view (modules/calls/call-features.ts) can read them without
// importing the caption pipeline.
import { z } from "zod";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { chatChannelsTable } from "@/modules/platform/db-schema/chat-channels";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { schedMeetingsTable } from "@/modules/platform/db-schema/sched-meetings";
import { callTranscriber } from "@/modules/shared/call-transcription";
import { contextOf } from "./row-context";
import type { CaptionsState } from "@/modules/document-model/call-view";
import type { CallRow } from "@/modules/calls/call-row-types";

type Stored = { by: string; byId: string | null; at: number };
const captionState = z.object({
  by: z.string(),
  byId: z.string().nullable().catch(null),
  at: z.custom<number>((n) => z.util.getParsedType(n) === "number"),
});
export function stored(row: Pick<CallRow, "captions">): Stored | null {
  if (!row.captions) return null;
  try {
    return captionState.parse(JSON.parse(row.captions));
  } catch {
    return null;
  }
}
export const captionsOf = (row: Pick<CallRow, "captions">): CaptionsState | null => {
  const s = stored(row);
  return s ? { by: s.by, at: s.at } : null;
};

// The local Whisper for captions, or null (an external service never).
export async function localCaptioner() {
  const { instanceSettings } = await import("@/modules/instance/instance-settings");
  const transcriber = callTranscriber((await instanceSettings()).callTranscription);
  return transcriber?.kind === "local" ? transcriber : null;
}
// A missing page has no space to check.
const pageSpace = async (id: string) => (await orm.select({ space_id: pagesTable.space_id }).from(pagesTable).where(eq(pagesTable.id, id)).limit(1))[0]?.space_id;
// Whether the context is in an end-to-end encrypted space.
async function encryptedContext(row: CallRow) {
  const { encryptedSpace } = await import("@/modules/auth/e2ee-server");
  const context = contextOf(row);
  if (context.kind === "page") return !!(await encryptedSpace(await pageSpace(context.id)));
  if (context.kind === "channel" || context.kind === "direct") {
    const [channel] = await orm.select({ space_id: chatChannelsTable.space_id }).from(chatChannelsTable).where(eq(chatChannelsTable.id, context.id)).limit(1);
    return !!(await encryptedSpace(channel?.space_id));
  }
  if (context.kind === "meeting") {
    const [m] = await orm.select({ space_id: schedMeetingsTable.space_id, page_id: schedMeetingsTable.page_id }).from(schedMeetingsTable).where(eq(schedMeetingsTable.id, context.id)).limit(1);
    if (await encryptedSpace(m?.space_id)) return true;
    return m?.page_id ? !!(await encryptedSpace(await pageSpace(m.page_id))) : false;
  }
  return true;
}
// Whether captions are possible in this call at all.
export async function captionsAvailable(row: CallRow) {
  const { liveEnabled } = await import("@/modules/transcription/transcription-quota");
  const { moduleOffIn } = await import("@/modules/feature-modules/workspace-modules");
  if (!liveEnabled() || !(await localCaptioner())) return false;
  if (await moduleOffIn("ai", row.workspace_id)) return false;
  return !(await encryptedContext(row));
}
