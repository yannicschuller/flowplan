import { type PageLocation } from "@/modules/ui/page-location";
import { useCallback, useRef, useState } from "react";
import { parseLibraryHash } from "@/modules/document-model/library";
import type { CollectionDraft } from "@/modules/database-model/ui/collection-editor";
import { type ChatPlace } from "@/modules/chat/chat-client";
import { type MailPlace } from "@/modules/shared/mail-app-route";
import { type PlanMeeting } from "@/modules/scheduling/ui/schedule-button";
import { type ConnectCalendar } from "@/modules/calendar/ui/calendar-wizard-event";
export function usePlaces() {
  "use no memo";
  // Collections (#86): the one shown and the editor's draft.
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [collectionDraft, setCollectionDraft] = useState<CollectionDraft | null>(null);
  // The library shown (#329): its space and the book opened, if any; null
  // on the library's start (#library).
  const [libraryPlace, setLibraryPlace] = useState<ReturnType<typeof parseLibraryHash>>(null);
  const [chatPlace, setChatPlace] = useState<ChatPlace | null>(null);
  // The mail client's place (#mail/…, modules/shared/mail-app-route.ts).
  const [mailPlace, setMailPlace] = useState<MailPlace | null>(null);
  const [meetingId, setMeetingId] = useState<string | null>(null);
  const [planning, setPlanning] = useState<PlanMeeting | null>(null);
  const [connectingCalendar, setConnectingCalendar] = useState<ConnectCalendar | null>(null);
  const [newChat, setNewChat] = useState<"channel" | "direct" | null>(null);
  // The sub-space whose overview is shown (#818) and the one a new
  // sub-space goes into ("Unterbereich hinzufügen").
  const [subspaceId, setSubspaceId] = useState<string | null>(null);
  const [newSubspace, setNewSubspace] = useState<{ id: string; name: string } | null>(null);
  // #office/<file>, and what the screen knows about it by now.
  const [officeFile, setOfficeFile] = useState<string | null>(null);
  const [officeShown, setOfficeShown] = useState<{ name: string; page: { id: string; title: string } } | null>(null);
  const officeTitle = useCallback((name: string | null, page: { id: string; title: string } | null) => setOfficeShown(name && page ? { name, page } : null), []);
  // For "Retry" on a page that failed to open.
  const openPageRef = useRef<(id: string, target?: PageLocation, keepNav?: boolean) => Promise<void>>(async () => {});
  return { collectionId, setCollectionId, collectionDraft, setCollectionDraft, libraryPlace, setLibraryPlace, chatPlace, setChatPlace, mailPlace, setMailPlace, meetingId, setMeetingId, planning, setPlanning, connectingCalendar, setConnectingCalendar, newChat, setNewChat, subspaceId, setSubspaceId, newSubspace, setNewSubspace, officeFile, setOfficeFile, officeShown, officeTitle, openPageRef };
}
export type Places = ReturnType<typeof usePlaces>;
