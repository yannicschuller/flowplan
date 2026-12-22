// The captions state of a call: who switched them on, and whether and how
// they can run here at all (the server's recognition, or a speaker's own
// device: modules/calls/device-captions.ts, #1481). Moved out of modules/calls/captions.ts so the
// call's view (modules/calls/call-features.ts) can read them without
// importing the caption pipeline.
import { z } from "zod";
import { and, eq, gt } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { chatChannelsTable } from "@/modules/platform/db-schema/chat-channels";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { schedMeetingsTable } from "@/modules/platform/db-schema/sched-meetings";
import { callTranscriber } from "@/modules/shared/call-transcription";
import { contextOf } from "./row-context";
import { callMembersTable } from "@/modules/platform/db-schema/call-members";
import type { CaptionsState, CaptionView } from "@/modules/document-model/call-view";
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
export async function encryptedContext(row: CallRow) {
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
// The space whose key the captions of an encrypted call use.
export async function captionSpace(row: CallRow) {
  const { encryptedSpace } = await import("@/modules/auth/e2ee-server");
  const context = contextOf(row);
  const ofPage = async (id: string | null | undefined) => (id ? await encryptedSpace(await pageSpace(id)) : null);
  if (context.kind === "page") return await ofPage(context.id);
  if (context.kind === "meeting") {
    const [m] = await orm.select({ space_id: schedMeetingsTable.space_id, page_id: schedMeetingsTable.page_id }).from(schedMeetingsTable).where(eq(schedMeetingsTable.id, context.id)).limit(1);
    return (await encryptedSpace(m?.space_id)) ?? (await ofPage(m?.page_id));
  }
  const [channel] = await orm.select({ space_id: chatChannelsTable.space_id }).from(chatChannelsTable).where(eq(chatChannelsTable.id, context.id)).limit(1);
  return await encryptedSpace(channel?.space_id);
}
// Whether the server may recognise a speaker's sound in this call.
export async function serverCaptions(row: CallRow) {
  const { liveEnabled } = await import("@/modules/transcription/transcription-quota");
  const { moduleOffIn } = await import("@/modules/feature-modules/workspace-modules");
  if (!liveEnabled() || !(await localCaptioner())) return false;
  if (await moduleOffIn("ai", row.workspace_id)) return false;
  return !(await encryptedContext(row));
}

const recognises = z.object({ speech: z.literal(true) });
// Whether someone who may speak has a device that recognises speech.
async function anyDevice(row: CallRow) {
  const speaks = (media: string | null) => {
    try {
      return recognises.safeParse(JSON.parse(media || "{}")).success;
    } catch {
      return false;
    }
  };
  const members = await orm.select({ media: callMembersTable.media }).from(callMembersTable).where(and(eq(callMembersTable.call_id, row.id), gt(callMembersTable.speaker, 0)));
  if (members.some((m) => speaks(m.media))) return true;
  const { extraParticipants } = await import("./extras");
  return (await extraParticipants(row.id)).some((p) => p.media.speech === true);
}
export const captionsAiOff = async (row: CallRow) => await (await import("@/modules/feature-modules/workspace-modules")).moduleOffIn("ai", row.workspace_id);

// Whether captions can be switched on in this call at all.
export async function captionsAvailable(row: CallRow) {
  if (await serverCaptions(row)) return true;
  return !(await captionsAiOff(row)) && (await anyDevice(row));
}

// What the call's view says about captions (modules/calls/call-features.ts).
export async function captionView(row: CallRow): Promise<CaptionView> {
  if (await encryptedContext(row)) {
    const encrypted = { spaceId: (await captionSpace(row))?.id ?? null, captions: captionsOf(row), available: await captionsAvailable(row) };
    return { captions: null, captionsAvailable: false, captionInfo: { server: false, encrypted } };
  }
  const server = await serverCaptions(row);
  return { captions: captionsOf(row), captionsAvailable: server || (await captionsAvailable(row)), captionInfo: { server, encrypted: null } };
}
