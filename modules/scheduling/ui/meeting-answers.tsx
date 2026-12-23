"use client";
// What an invited person answers (#953), in the app (meeting-view.tsx) and
// through the link of an invitation by e-mail (invitation-answer.tsx): coming
// or not, and a vote on each proposed time of a poll.
import { useT } from "@/modules/i18n/ui/i18n";
import type { Response as MeetingResponse } from "@/modules/calls/meetings";
import { VOTES, type Vote } from "@/modules/shared/meeting-rules";

export const ANSWERS = ["accepted", "tentative", "declined"] as const satisfies readonly MeetingResponse[];

export function answerText(t: ReturnType<typeof useT>, answer: (typeof ANSWERS)[number]) {
  return answer === "accepted" ? t("Zusagen", "Accept") : answer === "tentative" ? t("Vielleicht", "Maybe") : t("Absagen", "Decline");
}

const voteText = (t: ReturnType<typeof useT>, vote: Vote) => (vote === "yes" ? t("Ja", "Yes") : vote === "maybe" ? t("Vielleicht", "Maybe") : t("Nein", "No"));

export function VoteSelect({ value, onChange }: { value: string | null; onChange: (vote: string) => void }) {
  const t = useT();
  return (
    <select className="input" aria-label={t("Deine Stimme", "Your vote")} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
      <option value="" disabled>
        –
      </option>
      {VOTES.map((vote) => (
        <option key={vote} value={vote}>
          {voteText(t, vote)}
        </option>
      ))}
    </select>
  );
}
