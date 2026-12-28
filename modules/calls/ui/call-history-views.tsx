"use client";
// Who was in calls (modules/calls/history.ts):
//
//   MeetingAttendance  on a meeting's page, for its organiser and who may
//                      edit it: per call of the meeting, every person with
//                      join, leave and duration – guests by the name they
//                      entered.
//   CallLogButton      in the chat's header: the call log of conversations –
//                      who called, when, how long, missed or declined – with
//                      a badge for missed calls not yet seen on this device.
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import { displayDateTime, displayTime } from "@/modules/shared/display-date";
import { useState, type MouseEvent } from "react";
import { ArrowDownLeft, ArrowUpRight, PhoneDisconnect, PhoneSlash, PhoneCall, Phone } from "@phosphor-icons/react";
import type { AttendanceView, CallLogEntry } from "@/modules/calls/history";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { classifyError } from "@/modules/shared/error-kinds";
import { api, errorView, Modal } from "@/modules/ui/ui/ui";
import { SettingsGroup } from "@/modules/settings-kit/ui/settings-dialog";
import { hint, SUBTLE } from "./call-parts";

// A meeting's attendance: one line per person and stay.
// The name takes the room; the times stay compact beside it.
const ATTENDANCE = [
  "w-full border-collapse text-sm tabular-nums",
  "[&_td]:border-b [&_td]:border-b-border [&_td]:px-0 [&_td]:py-[0.4375rem] [&_td]:text-left [&_td]:whitespace-nowrap",
  "[&_th]:border-b [&_th]:border-b-border [&_th]:px-0 [&_th]:py-[0.4375rem] [&_th]:pt-0.5 [&_th]:text-left [&_th]:text-xs-plus [&_th]:font-medium [&_th]:whitespace-nowrap [&_th]:text-muted-foreground",
  "[&_th+th]:w-[1%] [&_th+th]:pl-6 [&_td+td]:w-[1%] [&_td+td]:pl-6 [&_th:last-child]:text-right [&_td:last-child]:text-right",
  "[&_tbody_tr:last-child_td]:border-b-0",
  "[&_td:first-child]:wrap-anywhere [&_td:first-child]:whitespace-normal",
].join(" ");

type T = ReturnType<typeof useT>;
const SEEN_KEY = "flowplan.calls.logSeen";

export function durationText(t: T, seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return t(`${s} s`, `${s} s`);
  const m = Math.round(s / 60);
  if (m < 60) return t(`${m} min`, `${m} min`);
  return t(`${Math.floor(m / 60)} h ${m % 60} min`, `${Math.floor(m / 60)} h ${m % 60} min`);
}
const time = (ms: number) => displayTime(ms);
const day = (ms: number) => displayDateTime(ms);

export function MeetingAttendance({ meetingId }: { meetingId: string }) {
  const t = useT();
  const { data } = usePanelQuery(["meeting-attendance", meetingId], (signal) =>
    api<{ calls: AttendanceView[] }>(`/api/calls/attendance?meeting=${encodeURIComponent(meetingId)}`, undefined, {}, signal),
  );
  const calls = data?.calls;
  if (!calls?.length) return null;
  return (
    <SettingsGroup title={t("Anwesenheit", "Attendance")}>
      {calls.map((c) => (
        <section key={c.callId} className="flex min-w-0 flex-col gap-1.5 overflow-x-auto px-4 pt-2 pb-1 [&+&]:pt-3" aria-label={t(`Anruf am ${day(c.startedAt)}`, `Call on ${day(c.startedAt)}`)}>
          <p className="m-0 text-sm">
            <strong className="font-semibold">{day(c.startedAt)}</strong>
            <span className={SUBTLE}>{c.endedAt ? ` · ${durationText(t, (c.endedAt - c.startedAt) / 1000)}` : t(" · läuft", " · running")}</span>
          </p>
          <table className={ATTENDANCE}>
            <thead>
              <tr>
                <th scope="col">{t("Name", "Name")}</th>
                <th scope="col">{t("Beigetreten", "Joined||time")}</th>
                <th scope="col">{t("Verlassen", "Left||call")}</th>
                <th scope="col">{t("Dauer", "Duration")}</th>
              </tr>
            </thead>
            <tbody>
              {c.people.map((p, i) => (
                <tr key={i}>
                  <td>
                    {p.name}
                    {p.guest && <small className={SUBTLE}> · {p.room ? t("Raum", "Room||meeting room") : t("Gast", "Guest")}</small>}
                  </td>
                  <td>{time(p.joinedAt)}</td>
                  <td>{p.leftAt ? time(p.leftAt) : "–"}</td>
                  <td>{durationText(t, p.seconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      <p className="m-0 px-4 pt-1 pb-3.5 text-xs-plus text-muted-foreground">{t("Nur du und wer das Meeting bearbeiten darf, sehen diese Liste.", "Only you and whoever may edit the meeting see this list.")}</p>
    </SettingsGroup>
  );
}

function readSeen() {
  try {
    return Number(localStorage.getItem(SEEN_KEY)) || 0;
  } catch {
    return 0;
  }
}
function mineText(t: T, e: CallLogEntry) {
  if (e.mine === "outgoing") return t("Ausgehend", "Outgoing");
  if (e.mine === "joined") return t("Teilgenommen", "Joined");
  if (e.mine === "declined") return t("Abgelehnt", "Declined");
  return t("Verpasst", "Missed");
}
function MineIcon({ e }: { e: CallLogEntry }) {
  if (e.mine === "outgoing") return <ArrowUpRight size={16} aria-hidden />;
  if (e.mine === "joined") return <ArrowDownLeft size={16} aria-hidden />;
  if (e.mine === "declined") return <PhoneDisconnect size={16} aria-hidden />;
  return <PhoneSlash size={16} aria-hidden className="[.call-log_&]:text-danger" />;
}

// The call log of the workspace's conversations, or of one (`channelId`).
export function CallLog({ workspaceId, channelId, onOpen }: { workspaceId: string; channelId?: string; onOpen?: (channelId: string, event: MouseEvent) => void }) {
  const t = useT();
  const query = usePanelQuery(["call-log", workspaceId, channelId], (signal) =>
    api<{ entries: CallLogEntry[] }>(`/api/calls/call-log?workspace=${encodeURIComponent(workspaceId)}${channelId ? `&channel=${encodeURIComponent(channelId)}` : ""}`, undefined, {}, signal),
  );
  const entries = query.data?.entries;
  const error = query.error && errorView(classifyError(query.error).kind).title;
  const markSeen = (node: HTMLElement | null) => {
    if (!node || !entries) return;
    try {
      localStorage.setItem(SEEN_KEY, String(Date.now()));
    } catch {
      console.warn("Call log read time could not be saved");
    }
  };
  if (error) return <p className={hint("warn")}>{error}</p>;
  if (!entries) return <p className={hint("subtle")}>{t("Lädt …", "Loading …")}</p>;
  if (!entries.length) return <p ref={markSeen} className={hint("subtle")}>{t("Noch keine Anrufe.", "No calls yet.")}</p>;
  return (
    <ul ref={markSeen} className="call-log m-0 flex list-none flex-col gap-0.5 p-0" aria-label={t("Anrufliste", "Call log")}>
      {entries.map((e) => (
        <li key={e.callId} className="flex items-start gap-2.5 border-b border-b-border px-1 py-2 [&>svg]:mt-0.5 [&>svg]:flex-none [&>svg]:text-muted-foreground" data-mine={e.mine}>
          <MineIcon e={e} />
          <div className="flex min-w-0 flex-col gap-0.5 [&_small]:wrap-anywhere">
            <button type="button" className="link-button underline cursor-pointer [border:0] [background:none] p-0 text-left font-call-bold wrap-anywhere text-foreground" onClick={(event) => onOpen?.(e.channelId, event)} disabled={!onOpen}>
              {e.title || (e.kind === "direct" ? t("Direktnachricht", "Direct message") : t("Kanal", "Channel"))}
            </button>
            <small className={SUBTLE}>
              {[mineText(t, e), day(e.startedAt), e.endedAt ? durationText(t, (e.endedAt - e.startedAt) / 1000) : t("läuft", "running"), e.by ? t(`von ${e.by}`, `by ${e.by}`) : null].filter(Boolean).join(" · ")}
            </small>
            {e.people.length > 0 && <small className={SUBTLE}>{e.people.map((p) => p.name).join(", ")}</small>}
          </div>
        </li>
      ))}
    </ul>
  );
}

// "Anrufliste" with the badge of missed calls since it was last opened here.
export function CallLogButton({ workspaceId, onOpen }: { workspaceId: string; onOpen: (channelId: string, event: MouseEvent) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [missed, setMissed] = useState(0);
  useSubscription(() => {
    let latest = 0;
    const count = () => {
      const request = ++latest;
      api<{ entries: CallLogEntry[] }>(`/api/calls/call-log?workspace=${encodeURIComponent(workspaceId)}`)
        .then(({ entries }) => {
          if (request !== latest) return;
          const seen = readSeen();
          setMissed(entries.filter((e) => e.mine === "missed" && e.endedAt && e.endedAt > seen).length);
        })
        .catch(() => {
          if (request === latest) setMissed(0);
        });
    };
    count();
    window.addEventListener("flowplan:calls-changed", count);
    return () => {
      latest++;
      window.removeEventListener("flowplan:calls-changed", count);
    };
  }, [workspaceId]);
  const label = missed ? t(`Anrufliste – ${missed} verpasst`, `Call log – ${missed} missed`) : t("Anrufliste", "Call log");
  return (
    <>
      <button
        type="button"
        className="icon-button call-log-button relative"
        aria-haspopup="dialog"
        title={label}
        aria-label={label}
        onClick={() => {
          setOpen(true);
          setMissed(0);
        }}
      >
        {missed ? <PhoneCall size={14} /> : <Phone size={14} />}
        {missed > 0 && <small className="absolute -top-1 -right-1 min-w-3.5 rounded-control bg-destructive px-0.75 text-center text-[0.625rem] leading-3.5 text-destructive-foreground">{missed > 9 ? "9+" : missed}</small>}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("Anrufliste", "Call log")} sheet>
        <CallLog
          workspaceId={workspaceId}
          onOpen={(id, event) => {
            setOpen(false);
            onOpen(id, event);
          }}
        />
      </Modal>
    </>
  );
}
