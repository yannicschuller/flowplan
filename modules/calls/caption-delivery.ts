// What captions.ts (the server's speech recognition) and device-captions.ts
// (a device's own) share: the texts of their refusals and handing a caption
// to the speaker's room.
import { and, eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { callMembersTable } from "@/modules/platform/db-schema/call-members";
import { deliver } from "./hub";
import type { CallRow } from "./call-row-types";

export const CAPTION_TEXTS = {
  unavailable: "Untertitel gibt es hier gerade nicht: Sie brauchen eingeschaltete KI und die eigene Spracherkennung des Servers oder ein Gerät im Anruf, das Sprache selbst erkennt.",
  off: "Die Untertitel sind aus.",
  notAllowed: "Live-Transkription ist für dich nicht freigeschaltet.",
  tooMany: "Zu viele Untertitel in kurzer Zeit.",
  tooLarge: "Dieser Abschnitt ist zu lang.",
  // Text from a device (modules/calls/device-captions.ts).
  cipherNeeded: "In verschlüsselten Bereichen sind Untertitel verschlüsselt.",
  plainNeeded: "Hier sind Untertitel nicht verschlüsselt.",
  oldKey: "Der Schlüssel des Bereichs hat sich geändert.",
} as const;

// What the others get of a caption: its text, or – in an encrypted space –
// the line as the speaker's browser encrypted it.
type CaptionEvent = { type: "caption"; from: string; name: string; at: number } & ({ text: string } | { id: string; cipher: string });
// A caption to everyone in the speaker's room.
export async function deliverCaption(row: CallRow, speaker: { room: number }, payload: CaptionEvent) {
  // Breakout rooms: only the speaker's room hears it (guests sit in the main room).
  if (row.breakout) {
    for (const m of await orm.select({ user_id: callMembersTable.user_id }).from(callMembersTable).where(and(eq(callMembersTable.call_id, row.id), eq(callMembersTable.room, speaker.room)))) deliver({ callId: row.id, to: m.user_id, payload });
    if (speaker.room === 0) {
      const { extraParticipants } = await import("./extras");
      for (const g of await extraParticipants(row.id)) deliver({ callId: row.id, to: g.id, payload });
    }
  } else deliver({ callId: row.id, payload });
}
