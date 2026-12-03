"use client";
// Spam protection of an anonymous public form in its share settings (#847,
// lib/form-protection.ts): the two limits the owner may change and the
// answers refused in the last seven days, per reason.
import { useState } from "react";
import { useT } from "./i18n";
import type { FormConfig } from "@/lib/form-settings";

export type BlockedAnswers = { pow: number; honeypot: number; fast: number; rate: number; total: number };
type Limits = FormConfig["answerLimits"];

export function FormSpamSettings({
  limits,
  blocked,
  disabled,
  onSave,
}: {
  limits: Limits;
  blocked?: BlockedAnswers;
  disabled?: boolean;
  onSave: (limits: Limits) => Promise<unknown>;
}) {
  const t = useT();
  // Typed values; saved when a field is left with a valid number.
  const [draft, setDraft] = useState<{ perSender: string; perHour: string } | null>(null);
  const shown = draft ?? { perSender: String(limits.perSender), perHour: String(limits.perHour) };
  const bounds = { perSender: [1, 100], perHour: [1, 1000] } as const;
  const save = async () => {
    if (!draft) return;
    const next = { ...limits };
    for (const key of ["perSender", "perHour"] as const) {
      const n = Math.round(Number(draft[key]));
      if (draft[key].trim() && Number.isFinite(n)) next[key] = Math.max(bounds[key][0], Math.min(bounds[key][1], n));
    }
    setDraft(null);
    if (next.perSender !== limits.perSender || next.perHour !== limits.perHour) await onSave(next);
  };
  const field = (key: "perSender" | "perHour", label: string) => (
    <label>
      {label}
      <input
        type="number"
        inputMode="numeric"
        min={bounds[key][0]}
        max={bounds[key][1]}
        value={shown[key]}
        disabled={disabled}
        onChange={(e) => setDraft({ ...shown, [key]: e.target.value })}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void save();
          }
        }}
      />
    </label>
  );
  const reasons: [keyof Omit<BlockedAnswers, "total">, string][] = [
    ["pow", t("Sicherheitsprüfung nicht bestanden", "Failed security check")],
    ["honeypot", t("Verstecktes Feld", "Hidden field")],
    ["fast", t("Zu schnell", "Too fast")],
    ["rate", t("Limit erreicht", "Limit reached")],
  ];
  return (
    <fieldset className="form-spam">
      <legend>{t("Schutz vor Spam", "Spam protection")}</legend>
      <p className="muted">
        {t(
          "Bei anonymen Antworten löst der Browser unbemerkt eine kleine Rechenaufgabe; zu schnelle Antworten und ausgefüllte versteckte Felder werden abgewiesen.",
          "For anonymous answers, the browser quietly solves a small computing task; answers sent too fast and filled-in hidden fields are refused.",
        )}
      </p>
      <div className="form-spam-limits">
        {field("perSender", t("Antworten pro Person in 10 Minuten", "Answers per person in 10 minutes"))}
        {field("perHour", t("Antworten pro Stunde insgesamt", "Answers per hour in total"))}
      </div>
      {blocked && (
        <p className="form-spam-blocked" aria-live="polite">
          <strong>{t(`Blockierte Antworten (7 Tage): ${blocked.total}`, `Blocked answers (7 days): ${blocked.total}`)}</strong>
          {blocked.total > 0 && (
            <span className="muted">
              {reasons
                .filter(([key]) => blocked[key])
                .map(([key, label]) => `${label}: ${blocked[key]}`)
                .join(" · ")}
            </span>
          )}
        </p>
      )}
    </fieldset>
  );
}
