"use client";
// The page behind the link of an invitation by e-mail (#953, /meet/r/<token>):
// the meeting – title, time, organiser, agenda – and the answer, or the
// poll's times to vote on. Nothing about the other people invited. An
// answer is sent only with a click (POST), never by opening the link.
import { useEffect, useState } from "react";
import { useT } from "../i18n";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { formatWhen, formatWholeDay, type MeetingResponse } from "./meeting-format";
import "@/app/scheduling.css";

type Invitation = {
  title: string;
  agenda: string;
  organizer: string;
  startsAt: number;
  timeZone: string;
  duration: number;
  allDay?: boolean;
  status: "scheduled" | "poll";
  response: MeetingResponse;
  poll: { id: string; startsAt: number; vote: string | null }[] | null;
  join: string | null;
};
async function ask<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { cache: "no-store" });
  const data = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

export function InvitationAnswer({ token }: { token: string }) {
  const t = useT();
  const [inv, setInv] = useState<Invitation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    ask<Invitation>(`/api/meet/invite?t=${encodeURIComponent(token)}`)
      .then(setInv)
      .catch((e) => setError((e as Error).message));
  }, [token]);
  // Each try starts afresh: an old error does not stay beside the new
  // confirmation, and the same confirmation is said again.
  const begin = () => {
    setError(null);
    setSaved(null);
  };
  const respond = async (response: MeetingResponse) => {
    begin();
    try {
      await ask("/api/meet/respond", { t: token, response });
      setInv((i) => (i ? { ...i, response } : i));
      setSaved(t("Deine Antwort ist gespeichert.", "Your answer is saved."));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const vote = async (slot: string, value: string) => {
    begin();
    try {
      const { poll } = await ask<{ poll: Invitation["poll"] }>("/api/meet/vote", { t: token, votes: { [slot]: value } });
      setInv((i) => (i ? { ...i, poll } : i));
      setSaved(t("Deine Stimme ist gespeichert.", "Your vote is saved."));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const slotTime = (at: number) => formatWhen(at, inv!.duration, inv!.timeZone, LOCALE_TAG);
  return (
    <main className="meet-public">
      <div className="meet-card">
        {!inv ? (
          <>
            <h1>{t("Einladung", "Invitation")}</h1>
            <p role={error ? "alert" : "status"}>{error ?? t("Lädt …", "Loading …")}</p>
          </>
        ) : (
          <>
            <h1>{inv.title}</h1>
            {inv.organizer && <p className="muted">{t(`Eingeladen von ${inv.organizer}`, `Invited by ${inv.organizer}`)}</p>}
            {inv.status === "scheduled" && (
              <p>
                {inv.allDay ? `${formatWholeDay(inv.startsAt, inv.timeZone, LOCALE_TAG)} · ${t("Ganztägig", "All day")}` : `${formatWhen(inv.startsAt, inv.duration, inv.timeZone, LOCALE_TAG)} · ${inv.timeZone}`}
              </p>
            )}
            {inv.agenda.trim() && <p className="meeting-agenda">{inv.agenda}</p>}
            {inv.status === "scheduled" && (
              <div className="meeting-row" role="group" aria-label={t("Deine Antwort", "Your answer")}>
                {(["accepted", "tentative", "declined"] as const).map((r) => (
                  <button key={r} type="button" className={`button${inv.response === r ? " primary" : ""}`} aria-pressed={inv.response === r} onClick={() => void respond(r)}>
                    {r === "accepted" ? t("Zusagen", "Accept") : r === "tentative" ? t("Vielleicht", "Maybe") : t("Absagen", "Decline")}
                  </button>
                ))}
              </div>
            )}
            {inv.poll && (
              <table className="meeting-poll">
                <tbody>
                  {inv.poll.map((s) => (
                    <tr key={s.id}>
                      <th scope="row">{slotTime(s.startsAt)}</th>
                      <td>
                        <select className="input" aria-label={t(`Deine Stimme: ${slotTime(s.startsAt)}`, `Your vote: ${slotTime(s.startsAt)}`)} value={s.vote ?? ""} onChange={(e) => void vote(s.id, e.target.value)}>
                          <option value="" disabled>
                            –
                          </option>
                          <option value="yes">{t("Ja", "Yes")}</option>
                          <option value="maybe">{t("Vielleicht", "Maybe")}</option>
                          <option value="no">{t("Nein", "No")}</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {inv.join && (
              <p>
                <a className="button" href={inv.join}>
                  {t("Zum Meeting (als Gast)", "Join the meeting (as a guest)")}
                </a>
              </p>
            )}
            <p role="status" className="meet-said">{saved}</p>
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </div>
    </main>
  );
}
