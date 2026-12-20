"use client";
// Next to an appointment of a journal day: "Besprechungsnotiz erstellen"
// creates a meeting note (modules/meetings/meeting-notes.ts) and opens it; once there is
// one, "Notiz öffnen".
import { journalError } from "./journal-error";
import { useState } from "react";
import { NotePencil } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { useHiddenModules } from "@/modules/feature-modules/feature-modules-client";

export type NoteEvent = {
  title: string;
  start: string;
  end: string;
  timed: boolean;
  pageId?: string;
  rowId?: string;
  uid?: string;
  attendees?: { email: string; name: string }[];
  noteId?: string;
};

export function MeetingNoteButton({ dayId, event, editable, onError }: { dayId: string; event: NoteEvent; editable: boolean; onError: (message: string) => void }) {
  const t = useT();
  const [noteId, setNoteId] = useState(event.noteId || "");
  const [busy, setBusy] = useState(false);
  const meetings = !useHiddenModules().includes("meetings");
  if (noteId)
    return (
      <a className="text-button meeting-note-link" href={`/#page=${noteId}`}>
        <NotePencil size={14} aria-hidden="true" /> {t("Notiz öffnen", "Open note")}
      </a>
    );
  // Meetings switched off (#378): no new note; one that exists still opens.
  if (!editable || !meetings) return null;
  const create = async () => {
    setBusy(true);
    try {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const data = { ...event };
      delete data.noteId;
      const created = await api<{ id: string }>("/api/command", { action: "meeting.note", pageId: dayId, zone, event: data });
      setNoteId(created.id);
      location.hash = `page=${created.id}`;
    } catch (e) {
      onError(journalError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="text-button meeting-note-link" disabled={busy} onClick={create}>
      <NotePencil size={14} aria-hidden="true" /> {t("Besprechungsnotiz erstellen", "Create meeting note")}
    </button>
  );
}
