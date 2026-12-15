"use client";
// "Mit KI zusammenfassen" in a journal's review (#170): the week or month
// the review shows as highlights, a chronological overview and open items.
// The server collects the days and checks everything (modules/ai/journal-summary.ts);
// the answer streams in here as a preview. Nothing is stored until "Als
// Seite speichern" – a sub page of the journal, one per period
// (modules/journal/journal-summary.ts saveAiSummary); asked again, the page there is
// offered: open it, or replace its content.
import { journalError } from "./journal-error";
import { useEffectEvent, useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { ArrowSquareOut, ArrowsClockwise, Copy, FloppyDisk, Info, Sparkle, Stop, Trash } from "@phosphor-icons/react";
import { aiLocale } from "@/modules/i18n/i18n";
import { streamAiFrom } from "@/modules/ai/client";
import { aiMarkdownToHtml } from "@/modules/ai/insert";
import { cleanAnswer } from "@/modules/ai/prompts";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { AiProviderFooter } from "@/modules/ui/ui/ai-context";
import { api } from "@/modules/ui/ui/ui";

type Phase = "ask" | "running" | "done" | "error" | "exists";

export function JournalAiSummary({
  pageId,
  from,
  to,
  label,
  editable,
  existingId,
  onSaved,
  onOpen,
  onDiscard,
}: {
  pageId: string;
  from: string;
  to: string;
  label: string;
  // May save the answer as a page below the journal.
  editable: boolean;
  // The period's saved AI summary, when there is one.
  existingId: string | null;
  onSaved: (id: string) => Promise<void> | void;
  onOpen: (id: string) => void;
  onDiscard: () => void;
}) {
  const t = useT();
  const locale = aiLocale(useLocale());
  const controller = useRef<AbortController | null>(null);
  // A saved summary first offers itself (open, or make a new one to replace it).
  const [phase, setPhase] = useState<Phase>(existingId ? "ask" : "running");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [known, setKnown] = useState(existingId);
  const [info, setInfo] = useState<{ included?: number; total?: number; parts: number; truncated: boolean }>({ parts: 1, truncated: false });
  const run = () => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    streamAiFrom(
      "/api/ai/journal-summary",
      { journalId: pageId, from, to, locale },
      {
        signal: abort.signal,
        onText: (_piece, all) => {
          if (!abort.signal.aborted) setAnswer(all);
        },
        onResponse: (response) => {
          if (abort.signal.aborted) return;
          const number = (name: string) => {
            const value = response.headers.get(name);
            return value === null ? undefined : Number(value);
          };
          setInfo({
            included: number("X-Flowplan-AI-Included"),
            total: number("X-Flowplan-AI-Total"),
            parts: number("X-Flowplan-AI-Parts") || 1,
            truncated: response.headers.get("X-Flowplan-AI-Truncated") === "1",
          });
        },
      },
    ).then((text) => {
      if (controller.current !== abort) return;
      if (!abort.signal.aborted) setAnswer(text);
      setPhase("done");
    }).catch((e) => {
      if (controller.current !== abort) return;
      if (abort.signal.aborted || (e instanceof Error && e.name === "AbortError")) return setPhase("done");
      setError(journalError(e));
      setPhase("error");
    });
  };
  const startPreview = useEffectEvent(() => {
    if (!existingId) run();
  });
  useSubscription(() => {
    // Once per period (the review gives each period its own panel).
    startPreview();
    return () => {
      controller.current?.abort();
      controller.current = null;
    };
  }, []);
  const retry = () => {
    setAnswer("");
    setError("");
    setStatus("");
    setInfo({ parts: 1, truncated: false });
    setPhase("running");
    run();
  };
  const preview = aiMarkdownToHtml(answer);
  const save = async (replace = false) => {
    const previewController = controller.current;
    setSaving(true);
    const work = async () => {
      try {
        const result = await api<{ id: string; existing: boolean; replaced?: boolean }>("/api/command", {
          action: "journal.aiSummary",
          pageId,
          from,
          to,
          markdown: cleanAnswer(answer),
          ...(replace && { replace: true }),
        });
        if (result.existing) {
          // Saved meanwhile (another tab, another person): open or replace.
          setKnown(result.id);
          setPhase("exists");
          return;
        }
        await onSaved(result.id);
        if (controller.current === previewController) onOpen(result.id);
      } catch (e) {
        setStatus(journalError(e));
      }
    };
    await work().finally(() => {
      setSaving(false);
    });
  };
  const discard = () => {
    controller.current?.abort();
    controller.current = null;
    onDiscard();
  };
  return (
    <section className="journal-ai-summary ai-summary" aria-label={t("KI-Zusammenfassung", "AI summary")}>
      <h3>
        <Sparkle size={16} weight="fill" aria-hidden /> {t(`KI-Zusammenfassung: ${label}`, `AI summary: ${label}`)}
      </h3>
      {phase === "ask" || phase === "exists" ? (
        <>
          <p className="journal-summary-exists flex flex-wrap items-center gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-10)] m-[0] text-secondary-text [font-size:var(--text-md)]" role="status">
            {t(`Für ${label} gibt es schon eine KI-Zusammenfassung.`, `There already is an AI summary for ${label}.`)}
          </p>
          <div className="ai-writer-buttons flex flex-wrap gap-fixed-6">
            <button type="button" className="button primary compact" onClick={() => known && onOpen(known)}>
              <ArrowSquareOut size={14} /> {t("Öffnen", "Open")}
            </button>
            {editable && (
              <button
                type="button"
                className="button compact"
                disabled={saving}
                onClick={() => (phase === "exists" && answer.trim() ? save(true) : retry())}
              >
                <ArrowsClockwise size={14} /> {phase === "exists" && answer.trim() ? t("Durch diese ersetzen", "Replace with this one") : t("Neu erstellen und ersetzen", "Create again and replace")}
              </button>
            )}
            <button type="button" className="button compact" onClick={discard}>
              <Trash size={14} /> {t("Verwerfen", "Discard")}
            </button>
          </div>
        </>
      ) : (
        <>
          {(info.parts > 1 || info.truncated || (info.included !== undefined && info.total !== undefined && info.included < info.total)) && (
            <p className="ai-summary-note flex gap-fixed-6 m-[0] [font-size:var(--text-sm)] text-secondary-text">
              <Info size={14} aria-hidden />
              <span>
                {info.included !== undefined &&
                  info.total !== undefined &&
                  info.included < info.total &&
                  t(`${info.included} von ${info.total} Tagen zusammengefasst (die übrigen sind für die KI gesperrt).`, `${info.included} of ${info.total} days summarised (the others are closed to the AI).`)}
                {info.parts > 1 && ` ${t(`Lang: in ${info.parts} Teilen zusammengefasst.`, `Long: summarised in ${info.parts} parts.`)}`}
                {info.truncated && ` ${t("Sehr lang: nur der Anfang wurde berücksichtigt.", "Very long: only the beginning was included.")}`}
              </span>
            </p>
          )}
          <div className={`ai-preview${phase === "running" ? " streaming" : ""}`} aria-live="polite" aria-busy={phase === "running"}>
            {answer ? (
              <div dangerouslySetInnerHTML={{ __html: preview }} />
            ) : phase === "running" ? (
              <p className="muted">{info.parts > 1 ? t("Lange Inhalte werden in Teilen gelesen …", "Long content is read in parts …") : t("Die KI liest …", "The AI is reading …")}</p>
            ) : null}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
          </div>
          <div className="ai-writer-buttons flex flex-wrap gap-fixed-6">
            {phase === "running" ? (
              <button type="button" className="button compact" onClick={() => controller.current?.abort()}>
                <Stop size={14} weight="fill" /> {t("Stopp", "Stop")}
              </button>
            ) : (
              <>
                {editable && answer.trim() && (
                  <button type="button" className="button primary compact" disabled={saving} onClick={() => save(!!known)}>
                    <FloppyDisk size={14} /> {saving ? t("Wird gespeichert …", "Saving …") : known ? t("Als Seite speichern (ersetzt die bisherige)", "Save as page (replaces the previous one)") : t("Als Seite speichern", "Save as page")}
                  </button>
                )}
                {answer.trim() && (
                  <button
                    type="button"
                    className="button compact"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(cleanAnswer(answer));
                        setStatus(t("Kopiert.", "Copied."));
                      } catch {
                        setStatus(t("Kopieren nicht möglich.", "Copying failed."));
                      }
                    }}
                  >
                    <Copy size={14} /> {t("Kopieren", "Copy")}
                  </button>
                )}
                <button type="button" className="button compact" onClick={retry}>
                  <ArrowsClockwise size={14} /> {t("Erneut", "Retry")}
                </button>
              </>
            )}
            <button type="button" className="button compact" onClick={discard}>
              <Trash size={14} /> {t("Verwerfen", "Discard")}
            </button>
          </div>
        </>
      )}
      {status && (
        <p className="ai-summary-status muted" role="status">
          {status}
        </p>
      )}
      {phase !== "ask" && phase !== "exists" && <AiProviderFooter />}
    </section>
  );
}
