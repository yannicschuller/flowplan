"use client";
// Editing a meeting (#953), one compact column like a calendar's event:
// the title; day, start – end and time zone; the repeat; who is invited
// (members, and addresses by e-mail when the instance sends mail) with
// "Zeit finden" below it – it asks for everyone's busy times (only blocks,
// never what they are), shows them in the scheduling grid
// (modules/scheduling/ui/scheduling-grid.tsx) and offers the free ones –;
// then, folded away under
// "Mehr Optionen", the reminder and the agenda. Planning a new meeting is
// the step dialog of modules/scheduling/ui/meeting-wizard.tsx.
import { useState } from "react";
import { ArrowsClockwise, CalendarBlank, CaretRight, MapPin, UsersThree } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, api, reportError } from "@/modules/ui/ui/ui";
import type { MeetingView } from "@/modules/calls/meetings";
import { MAX_DURATION_MIN, MEETING_LIMITS, MIN_DURATION_MIN } from "@/modules/shared/meeting-rules";
import { meetingRule } from "@/modules/scheduling/meeting-wizard";
import { AgendaField, FindTime, InviteeFields, PlanLine, ReminderField, RepeatFields, TimeFields, type Invitees, type MeetingDialogContext, type Repeat } from "./plan-fields";
import { useRooms, type RoomPick } from "@/modules/rooms/ui/room-data";
import { RoomPicker } from "@/modules/rooms/ui/room-picker";

export function MeetingDialog({ ctx, meeting, onClose, onSaved }: { ctx: MeetingDialogContext; meeting: MeetingView; onClose: () => void; onSaved: (id: string) => void }) {
  const t = useT();
  const [title, setTitle] = useState(meeting.title);
  const [time, setTime] = useState({ start: meeting.start, duration: meeting.duration, zone: meeting.timeZone });
  const [initialRepeat] = useState<Repeat>({ freq: meeting.rule?.freq ?? "", interval: meeting.rule?.interval ?? 1, until: meeting.rule?.until ?? "", count: meeting.rule?.count ?? "" });
  const [repeat, setRepeat] = useState(initialRepeat);
  const [invitees, setInvitees] = useState<Invitees>({
    members: meeting.attendees.filter((a) => a.userId).map((a) => a.userId!),
    emails: meeting.attendees.filter((a) => a.external && a.email).map((a) => (a.name && a.name !== a.email ? { email: a.email!, name: a.name } : { email: a.email! })),
  });
  const [agenda, setAgenda] = useState(meeting.agenda);
  const [remind, setRemind] = useState(meeting.remindMin);
  const rooms = useRooms(meeting.workspaceId);
  const [room, setRoom] = useState<RoomPick | null>(meeting.room ? { id: meeting.room.id, name: meeting.room.name, show: meeting.room.show, notes: meeting.room.notes, partly: false } : null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const poll = meeting.status === "poll";
  // The repeat fields do not include cancelled dates. Leave the stored rule
  // intact (including cancellations from other clients) unless it changed.
  const nextRule = meetingRule(repeat);
  const changed = JSON.stringify(nextRule) !== JSON.stringify(meetingRule(initialRepeat));
  const rule = changed ? nextRule : meeting.rule;

  async function save() {
    setBusy(true);
    try {
      await api("/api/command", {
        action: "scheduling.update",
        meetingId: meeting.id,
        title,
        agenda,
        timeZone: time.zone,
        duration: time.duration,
        ...invitees,
        remindMin: remind,
        ...(!poll && { start: time.start }),
        ...(!poll && changed && { rule }),
        ...(!poll && !!(room || meeting.room) && { room: room && { id: room.id, show: room.show, notes: room.notes, ...(room.partly && { skipTaken: true }) } }),
      });
      onSaved(meeting.id);
    } finally {
      setBusy(false);
    }
  }
  const valid = title.trim() && !!time.start && time.duration >= MIN_DURATION_MIN;

  return (
    <Modal
      open
      onClose={onClose}
      title={t("Meeting bearbeiten", "Edit meeting")}
      sheet
      className="meeting-dialog at-sheet:h-[min(100dvh,calc(100dvh-var(--safe-top)-0.5rem))] at-sheet:max-h-none"
    >
      <form
        className="flex flex-col gap-4 [--meeting-pad:var(--modal-pad,1.4375rem)] at-sheet:min-h-[calc(100%-4rem)] at-sheet:[--meeting-pad:1.25rem] at-sheet:[&>:not(:first-child)_:is(input,select,textarea)]:text-[1rem]"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !busy) save().catch(reportError);
        }}
      >
        <input
          className="input w-full text-[1.125rem] font-semibold"
          value={title}
          maxLength={MEETING_LIMITS.title}
          required
          autoFocus
          aria-label={t("Titel", "Title")}
          placeholder={t("Titel hinzufügen", "Add a title")}
          onChange={(e) => setTitle(e.target.value)}
        />

        {!poll && (
          <PlanLine icon={<CalendarBlank size={18} />} label={t("Wann", "When||time")}>
            <TimeFields value={time} onChange={(patch) => setTime((x) => ({ ...x, ...patch }))} />
          </PlanLine>
        )}

        {!poll && (
          <PlanLine icon={<ArrowsClockwise size={18} />} label={t("Wiederholen", "Repeat")}>
            <RepeatFields value={repeat} onChange={(patch) => setRepeat((r) => ({ ...r, ...patch }))} />
          </PlanLine>
        )}

        {!poll && (rooms.length > 0 || room) && (
          <PlanLine icon={<MapPin size={18} />} label={t("Raum", "Room")}>
            <RoomPicker
              query={{ workspaceId: meeting.workspaceId, meetingId: meeting.id, start: time.start, timeZone: time.zone, duration: Math.min(MAX_DURATION_MIN, Math.max(MIN_DURATION_MIN, time.duration)), rule }}
              zone={time.zone}
              value={room}
              onChange={setRoom}
              mayShow={meeting.room ? meeting.room.mayShow : meeting.me.organizer}
            />
          </PlanLine>
        )}

        <PlanLine icon={<UsersThree size={18} />} label={t("Eingeladen", "Invited")}>
          <InviteeFields ctx={ctx} value={invitees} onChange={(patch) => setInvitees((i) => ({ ...i, ...patch }))} />
          {!poll && <FindTime ctx={ctx} time={time} members={invitees.members} except={meeting.id} onPick={(start, duration) => setTime((x) => ({ ...x, start, duration }))} />}
        </PlanLine>

        <details className="border-t border-t-border pt-3" open={more} onToggle={(e) => setMore(e.currentTarget.open)}>
          <summary className="-ms-1 inline-flex min-h-8 cursor-pointer list-outside list-none items-center gap-2 rounded-control py-0 pr-2 pl-1 font-semibold text-secondary-text hover:bg-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
            <CaretRight
              size={14}
              weight="bold"
              className="[transition:transform_var(--motion-base)_var(--ease-out)] motion-reduce:[transition:none] [details[open]>summary>&]:[transform:rotate(90deg)]"
              aria-hidden="true"
            />
            {t("Mehr Optionen", "More options")}
          </summary>
          <div className="flex flex-col gap-4 pt-3 pr-0 pb-0 pl-8 at-sheet:ps-0">
            <ReminderField value={remind} onChange={setRemind} />
            <AgendaField value={agenda} onChange={setAgenda} />
          </div>
        </details>

        {/* Reaches down behind the button that hides the keyboard, so nothing scrolls past below it. */}
        <div className="modal-actions position-sticky bottom-[calc(var(--modal-edge,0rem)-var(--meeting-pad)-var(--modal-fab,0rem))] z-2 mx-[calc(-1*var(--meeting-pad))] mt-2 mb-[calc(var(--modal-edge,0rem)-var(--meeting-pad)-var(--modal-fab,0rem))] border-t border-t-border [background:var(--modal-bg,var(--bg))] px-(--meeting-pad) pt-3 pb-[calc(var(--meeting-pad)-var(--modal-edge,0rem)+var(--modal-fab,0rem))] at-sheet:bottom-[calc(-1.25rem-var(--safe-bottom,0rem)-var(--modal-fab,0rem))] at-sheet:ms-[calc(-1.25rem-var(--safe-left,0rem))] at-sheet:me-[calc(-1.25rem-var(--safe-right,0rem))] at-sheet:mt-auto at-sheet:mb-[calc(-1.25rem-var(--safe-bottom,0rem)-var(--modal-fab,0rem))] at-sheet:ps-[calc(1.25rem+var(--safe-left,0rem))] at-sheet:pe-[calc(1.25rem+var(--safe-right,0rem))] at-sheet:pt-3 at-sheet:pb-[calc(0.875rem+var(--safe-bottom,0rem)+var(--modal-fab,0rem))]">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          {/* Waiting for input: a quiet button, not a pale, see-through primary (like the chat's dialogs). */}
          <button type="submit" className="button primary disabled:border-border disabled:[background:var(--hover)] disabled:text-muted-foreground disabled:opacity-100" disabled={busy || !valid}>
            {t("Speichern", "Save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
