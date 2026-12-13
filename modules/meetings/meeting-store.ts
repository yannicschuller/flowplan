// What the meeting block's server files share (#199): the block in a
// stored document's content (meetings.ts processes it, meeting-reminders.ts
// checks it is still there), the members who may become attendees or owners, and the
// refusal for a block copied to another page or record.
import { isOneOf } from "@/modules/shared/is-one-of";
import * as Y from "yjs";
import { Node as PMNode } from "@tiptap/pm/model";
import { yDocToProsemirrorJSON } from "y-prosemirror";
import { and, eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { htmlState } from "@/modules/document-model/document-server";
import { rewriteSchema } from "@/modules/document-model/document-rewrite";
import { MEETING_TRACKS, type MeetingSegment } from "./meeting-core";

// The route handler answers it with code "copy": the editor gives the
// block an id of its own and tries again.
export const MEETING_COPY = "Dieser Besprechungsblock ist eine Kopie und bekommt eine eigene Aufnahme.";

export const activeMembers = async (workspaceId: string) =>
  await orm
    .select({ id: usersTable.id, name: usersTable.name, email: usersTable.email })
    .from(membersTable)
    .innerJoin(usersTable, eq(usersTable.id, membersTable.user_id))
    .where(and(eq(membersTable.workspace_id, workspaceId), eq(usersTable.disabled, 0)));

export type StoredDocument = { state: Uint8Array | null; html: string };

// A page's stored document (a record's is rowDocumentsTable's), or none.
export async function storedPageDocument(pageId: string): Promise<StoredDocument | undefined> {
  const [stored] = await orm.select({ state: documentsTable.state, html: documentsTable.html }).from(documentsTable).where(eq(documentsTable.page_id, pageId)).limit(1);
  return stored && { state: stored.state, html: stored.html ?? "" };
}

export function documentNode(stored: StoredDocument) {
  const ydoc = new Y.Doc();
  try {
    Y.applyUpdate(ydoc, stored.state || htmlState(stored.html));
    return PMNode.fromJSON(rewriteSchema(), yDocToProsemirrorJSON(ydoc, "default"));
  } finally {
    ydoc.destroy();
  }
}

export function findMeeting(doc: PMNode, meetingId: string): { node: PMNode; pos: number } | null {
  let found: { node: PMNode; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === "meeting" && node.attrs.meetingId === meetingId) {
      found = { node, pos };
      return false;
    }
    return true;
  });
  return found;
}
export const partOf = (meeting: PMNode, name: string): { node: PMNode; offset: number } | null => {
  let found: { node: PMNode; offset: number } | null = null;
  meeting.forEach((node, offset) => {
    if (node.type.name === name) found = { node, offset };
  });
  return found;
};
export function segmentsOf(meeting: PMNode): MeetingSegment[] {
  const part = partOf(meeting, "meetingTranscript");
  const list: MeetingSegment[] = [];
  part?.node.forEach((s) =>
    list.push({
      sid: String(s.attrs.sid || ""),
      start: Number(s.attrs.start) || 0,
      end: Number(s.attrs.end) || 0,
      text: s.textContent,
      speaker: String(s.attrs.speaker || ""),
      track: isOneOf(MEETING_TRACKS, s.attrs.track) ? s.attrs.track : "mixed",
      session: Number(s.attrs.session) || 1,
      ...(!!s.attrs.hallucination && { hallucination: true }),
      ...(!!s.attrs.edited && { edited: true }),
      ...(!!s.attrs.hash && { hash: String(s.attrs.hash) }),
    }),
  );
  return list;
}
