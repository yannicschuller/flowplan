"use client";
// Who was in calls (lib/calls/history.ts):
//
//   MeetingAttendance  on a meeting's page, for its organiser and who may
//                      edit it: per call of the meeting, every person with
//                      join, leave and duration – guests by the name they
//                      entered.
//   CallLogButton      in the chat's header: the call log of conversations –
//                      who called, when, how long, missed or declined – with
//                      a badge for missed calls not yet seen on this device.
import { useCallback, useEffect, useState, type MouseEvent } from "react";
import { ArrowDownLeft, ArrowUpRight, PhoneDisconnect, PhoneSlash, PhoneCall, Phone } from "@phosphor-icons/react";
import type { AttendanceView, CallLogEntry } from "@/lib/calls/history";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { formatDateTime, formatTimeOfDay } from "@/lib/clock";
import { useT } from "../i18n";
import { api, Modal } from "../ui";
import { SettingsGroup } from "../settings-dialog";
import "@/app/call-features.css";

type T = ReturnType<typeof useT>;
const SEEN_KEY = "flowplan.calls.logSeen";

export function durationText(t: T, seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return t(`${s} s`, `${s} s`);
  const m = Math.round(s / 60);
  if (m < 60) return t(`${m} min`, `${m} min`);
  return t(`${Math.floor(m / 60)} h ${m % 60} min`, `${Math.floor(m / 60)} h ${m % 60} min`);
}
// In the person's clock (#1276).
const time = (ms: number) => formatTimeOfDay(ms, LOCALE_TAG);
const day = (ms: number) => formatDateTime(ms, LOCALE_TAG, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function MeetingAttendance({ meetingId }: { meetingId: string }) {
  const t = useT();
  const [calls, setCalls] = useState<AttendanceView[] | null>(null);
  useEffect(() => {
    let live = true;
    api<{ calls: AttendanceView[] }>(`/api/calls/attendance?meeting=${encodeURIComponent(meetingId)}`)
      .then((r) => live && setCalls(r.calls))
      .catch(() => live && setCalls([]));
    return () => {
      live = false;
    };
  }, [meetingId]);
  if (!calls?.length) return null;
  return (
    <SettingsGroup title={t("Anwesenheit", "Attendance")}>
      {calls.map((c) => (
        <section key={c.callId} className="call-attendance" aria-label={t(`Anruf am ${day(c.startedAt)}`, `Call on ${day(c.startedAt)}`)}>
          <p className="call-attendance-head">
            <strong>{day(c.startedAt)}</strong>
            <span className="subtle">{c.endedAt ? ` · ${durationText(t, (c.endedAt - c.startedAt) / 1000)}` : t(" · läuft", " · running")}</span>
          </p>
          <table className="call-attendance-table">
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
                    {p.guest && <small className="subtle"> · {p.room ? t("Raum", "Room||meeting room") : t("Gast", "Guest")}</small>}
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
      <p className="call-attendance-note">{t("Nur du und wer das Meeting bearbeiten darf, sehen diese Liste.", "Only you and whoever may edit the meeting see this list.")}</p>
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
  return <PhoneSlash size={16} aria-hidden className="call-log-missed" />;
}

// The call log of the workspace's conversations, or of one (`channelId`).
export function CallLog({ workspaceId, channelId, onOpen }: { workspaceId: string; channelId?: string; onOpen?: (channelId: string, event: MouseEvent) => void }) {
  const t = useT();
  const [entries, setEntries] = useState<CallLogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api<{ entries: CallLogEntry[] }>(`/api/calls/call-log?workspace=${encodeURIComponent(workspaceId)}${channelId ? `&channel=${encodeURIComponent(channelId)}` : ""}`)
      .then((r) => {
        if (!live) return;
        setEntries(r.entries);
        try {
          localStorage.setItem(SEEN_KEY, String(Date.now()));
        } catch {}
      })
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [workspaceId, channelId]);
  if (error) return <p className="call-hint warn">{error}</p>;
  if (!entries) return <p className="call-hint subtle">{t("Wird geladen …", "Loading …")}</p>;
  if (!entries.length) return <p className="call-hint subtle">{t("Noch keine Anrufe.", "No calls yet.")}</p>;
  return (
    <ul className="call-log" aria-label={t("Anrufliste", "Call log")}>
      {entries.map((e) => (
        <li key={e.callId} data-mine={e.mine}>
          <MineIcon e={e} />
          <div className="call-log-text">
            <button type="button" className="link-button" onClick={(event) => onOpen?.(e.channelId, event)} disabled={!onOpen}>
              {e.title || (e.kind === "direct" ? t("Direktnachricht", "Direct message") : t("Kanal", "Channel"))}
            </button>
            <small className="subtle">
              {[mineText(t, e), day(e.startedAt), e.endedAt ? durationText(t, (e.endedAt - e.startedAt) / 1000) : t("läuft", "running"), e.by ? t(`von ${e.by}`, `by ${e.by}`) : null].filter(Boolean).join(" · ")}
            </small>
            {e.people.length > 0 && <small className="subtle">{e.people.map((p) => p.name).join(", ")}</small>}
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
  const count = useCallback(async () => {
    try {
      const r = await api<{ entries: CallLogEntry[] }>(`/api/calls/call-log?workspace=${encodeURIComponent(workspaceId)}`);
      const seen = readSeen();
      setMissed(r.entries.filter((e) => e.mine === "missed" && e.endedAt && e.endedAt > seen).length);
    } catch {
      setMissed(0);
    }
  }, [workspaceId]);
  useEffect(() => {
    void count();
    const changed = () => void count();
    window.addEventListener("flowplan:calls-changed", changed);
    return () => window.removeEventListener("flowplan:calls-changed", changed);
  }, [count]);
  const label = missed ? t(`Anrufliste – ${missed} verpasst`, `Call log – ${missed} missed`) : t("Anrufliste", "Call log");
  return (
    <>
      <button
        type="button"
        className="icon-button call-log-button"
        aria-haspopup="dialog"
        title={label}
        aria-label={label}
        onClick={() => {
          setOpen(true);
          setMissed(0);
        }}
      >
        {missed ? <PhoneCall size={14} /> : <Phone size={14} />}
        {missed > 0 && <small className="call-log-badge">{missed > 9 ? "9+" : missed}</small>}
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
