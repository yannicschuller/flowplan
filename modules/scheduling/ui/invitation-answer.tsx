"use client";
// The page behind the link of an invitation by e-mail (#953, /meet/r/<token>):
// the meeting – title, time, organiser, agenda – and the answer, or the
// poll's times to vote on. Nothing about the other people invited. An
// answer is sent only with a click (POST), never by opening the link.
import { useCallback, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useT } from "@/modules/i18n/ui/i18n";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { cn } from "@/modules/ui/cn";
import type { Response as MeetingResponse } from "@/modules/calls/meetings";
import type { publicInvitation } from "@/modules/scheduling/public";
import { formatWhen } from "@/modules/ui/ui/meeting-format";
import { MEET_CARD, MEET_PUBLIC, MEET_TITLE, ask } from "./meet-page";
import { ANSWERS, VoteSelect, answerText } from "./meeting-answers";

type Invitation = Awaited<ReturnType<typeof publicInvitation>>;

// A cell of the poll's table: a line below each time.
const POLL_CELL = cn("border-b border-b-border px-2 py-1.5 text-left");

export function InvitationAnswer({ token }: { token: string }) {
  return <InvitationForm key={token} token={token} />;
}

function refusal(error: Error | undefined, fallback: string) {
  return error && "status" in error && error.message.trim() ? error.message : fallback;
}

function InvitationForm({ token }: { token: string }) {
  const t = useT();
  const [inv, setInv] = useState<Invitation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const fallback = t("Unbekannter Fehler.", "Unknown error.");
  const load = useCallback(async (signal: AbortSignal) => {
    try {
      return await ask<Invitation>(`/api/meet/invite?t=${encodeURIComponent(token)}`, undefined, signal);
    } catch (e) {
      throw new Error(refusal(e instanceof Error ? e : undefined, fallback));
    }
  }, [token, fallback]);
  useAbortableTask(load, { onSuccess: setInv, onError: (e) => setError(e.message) });
  const respond = (response: MeetingResponse) => {
    setError(null);
    setSaved(null);
    ask("/api/meet/respond", { t: token, response })
      .then(() => {
        setInv((i) => (i ? { ...i, response } : i));
        setSaved(t("Deine Antwort ist gespeichert.", "Your answer is saved."));
      })
      .catch((e) => setError(refusal(e instanceof Error ? e : undefined, fallback)));
  };
  const vote = (slot: string, value: string) => {
    setError(null);
    setSaved(null);
    ask<{ poll: Invitation["poll"] }>("/api/meet/vote", { t: token, votes: { [slot]: value } })
      .then(({ poll }) => {
        setInv((i) => (i ? { ...i, poll } : i));
        setSaved(t("Deine Stimme ist gespeichert.", "Your vote is saved."));
      })
      .catch((e) => setError(refusal(e instanceof Error ? e : undefined, fallback)));
  };
  return (
    <main className={MEET_PUBLIC}>
      <div className={MEET_CARD}>
        {!inv ? (
          <>
            <h1 className={MEET_TITLE}>{t("Einladung", "Invitation")}</h1>
            <p role={error ? "alert" : "status"}>{error ?? t("Lädt …", "Loading …")}</p>
          </>
        ) : (
          <>
            <h1 className={MEET_TITLE}>{inv.title}</h1>
            {inv.organizer && <p className="muted">{t(`Eingeladen von ${inv.organizer}`, `Invited by ${inv.organizer}`)}</p>}
            {inv.status === "scheduled" && (
              <p>
                {formatWhen(inv.startsAt, inv.duration, inv.timeZone, LOCALE_TAG)} · {inv.timeZone}
              </p>
            )}
            {inv.agenda.trim() && <p className="m-0 whitespace-pre-wrap">{inv.agenda}</p>}
            {inv.status === "scheduled" && (
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("Deine Antwort", "Your answer")}>
                {ANSWERS.map((r) => (
                  <button key={r} type="button" className={`button${inv.response === r ? " primary" : ""}`} aria-pressed={inv.response === r} onClick={() => respond(r)}>
                    {answerText(t, r)}
                  </button>
                ))}
              </div>
            )}
            {inv.poll && (
              <table className="w-full border-collapse">
                <tbody>
                  {inv.poll.map((s) => (
                    <tr key={s.id}>
                      <td className={POLL_CELL}>{formatWhen(s.startsAt, inv.duration, inv.timeZone, LOCALE_TAG)}</td>
                      <td className={POLL_CELL}>
                        <VoteSelect value={s.vote} onChange={(value) => vote(s.id, value)} />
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
            {saved && <p role="status">{saved}</p>}
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </div>
    </main>
  );
}
