"use client";
// Ticket numbers set by people (#1087), in the property dialog of a
// database (modules/screens/ui/database-view.tsx) and the import's mapping step
// (modules/databases/ui/import-mapping.tsx):
// - "Vorhandene Nummern übernehmen?": when a text or number property becomes
//   the ticket number, or a column of a file goes into it – with the preview
//   of what happens (ticket.numbers, modules/database-model/ticket-numbers.ts) and the option to
//   keep the old values in a copy "<Name> (alt)".
// - "Nächste Nummer": the number the next new record gets, at least the
//   highest number + 1 (ticket.next checks it again).
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { databaseError, useDatabaseAction } from "./database-action";
import { useCallback, useState } from "react";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";

export type TicketPreview = { taken: number; invalid: number; duplicates: number; highest: number; prefix: string | null };
export type TakeoverChoice = { keep: boolean; keepOld: boolean };
type Numbers = { next: number; highest: number; preview?: TicketPreview };

const count = (n: number) => n.toLocaleString(LOCALE_TAG);

// The preview from the server: of a property (`fieldId`) or of the values
// of an import (`numbers`). Null while it loads, "error" when it failed.
export function useTicketPreview(pageId: string, source: { fieldId: string } | { numbers: (number | string | null)[] } | null) {
  const key = source ? ("fieldId" in source ? `f:${source.fieldId}` : `n:${source.numbers.length}:${source.numbers.slice(0, 50).join(",")}`) : "";
  const [request, setRequest] = useState({ pageId, key, source });
  if (request.pageId !== pageId || request.key !== key) setRequest({ pageId, key, source });
  const [answer, setAnswer] = useState<Numbers | "error" | null>(null);
  const preview = useCallback(async (signal: AbortSignal) => {
    if (!request.source) return;
    return api<Numbers>("/api/command", { action: "ticket.numbers", pageId: request.pageId, ...request.source }, {}, signal);
  }, [request.pageId, request.source]);
  useAbortableTask(preview, {
    onStart: () => { if (request.source) setAnswer(null); },
    onSuccess: (numbers) => { if (numbers !== undefined) setAnswer(numbers); },
    onError: () => setAnswer("error"),
  });
  return answer;
}

// The question with the preview and the choices.
export function TicketTakeover({
  answer,
  choice,
  onChoice,
  copyName,
  prefix,
  onPrefix,
  disabled,
  fixed,
}: {
  answer: Numbers | "error" | null;
  choice: TakeoverChoice;
  onChoice: (choice: TakeoverChoice) => void;
  // The name of the copy of the old values.
  copyName: string;
  // The property's prefix now; the prefix all values share is offered.
  prefix?: string;
  onPrefix?: (prefix: string) => void;
  disabled?: boolean;
  // The numbers are taken over in any case (a column chosen for the
  // ticket number): no question, only the preview and the copy.
  fixed?: boolean;
}) {
  const t = useT();
  const preview = answer && answer !== "error" ? answer.preview : undefined;
  return (
    <fieldset className="ticket-takeover">
      <legend>{t("Vorhandene Nummern übernehmen?", "Keep the existing numbers?")}</legend>
      {answer === null && <p className="muted small">{t("Werte werden geprüft …", "Checking the values …")}</p>}
      {answer === "error" && (
        <p className="muted small" role="alert">
          {t("Die Vorschau konnte nicht geladen werden.", "The preview could not be loaded.")}
        </p>
      )}
      {preview && !preview.taken && (
        <p className="muted small" role="status">
          {fixed
            ? t(
                "In der Spalte steht keine Nummer wie 17 oder PRJ-17 – die Einträge bekommen neue Nummern.",
                "The column holds no number like 17 or PRJ-17 – the records get new numbers.",
              )
            : t(
                "In den Werten steht keine Nummer wie 17 oder PRJ-17 – die Einträge behalten ihre Nummern.",
                "The values hold no number like 17 or PRJ-17 – the records keep their numbers.",
              )}
        </p>
      )}
      {preview && (preview.taken > 0 || fixed) && (
        <>
          <p className="ticket-takeover-counts" role="status">
            <span>
              {preview.taken === 1
                ? t("1 Nummer wird übernommen", "1 number will be kept")
                : t(`${count(preview.taken)} Nummern werden übernommen`, `${count(preview.taken)} numbers will be kept`)}
            </span>
            <span>
              {preview.invalid === 1
                ? t("1 Eintrag ohne gültige Nummer", "1 record without a valid number")
                : t(`${count(preview.invalid)} Einträge ohne gültige Nummer`, `${count(preview.invalid)} records without a valid number`)}
            </span>
            <span>{t(`${count(preview.duplicates)} doppelt`, `${count(preview.duplicates)} duplicates`)}</span>
          </p>
          {!fixed && (
            <label className="checkbox-label">
              <input type="checkbox" checked={choice.keep} disabled={disabled} onChange={(e) => onChoice({ ...choice, keep: e.target.checked })} />
              {t("Werte als Ticketnummern übernehmen", "Use the values as ticket numbers")}
            </label>
          )}
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={choice.keep && choice.keepOld}
              disabled={disabled || !choice.keep}
              onChange={(e) => onChoice({ ...choice, keepOld: e.target.checked })}
            />
            {t(`Alte Werte in „${copyName}“ behalten`, `Keep the old values in “${copyName}”`)}
          </label>
          {choice.keep && preview.prefix && onPrefix && preview.prefix !== prefix && (
            <button type="button" className="button compact" disabled={disabled} onClick={() => onPrefix(preview.prefix!)}>
              {t(`${preview.prefix} als Präfix verwenden`, `Use ${preview.prefix} as the prefix`)}
            </button>
          )}
          {fixed && onPrefix && prefix && (
            <small className="muted">{t(`Präfix der neuen Ticketnummer: ${prefix}`, `Prefix of the new ticket number: ${prefix}`)}</small>
          )}
          <small className="muted">
            {choice.keep
              ? t(
                  `Leere und ungültige Werte und jede weitere gleiche Nummer bekommen neue Nummern nach ${count(preview.highest)}; neue Einträge zählen danach weiter. Verweise wie ${prefix || "WEB"}-17 in Texten zeigen auf den Eintrag, der die Nummer danach hat.`,
                  `Empty and invalid values and every further copy of a number get new numbers after ${count(preview.highest)}; new records continue after them. References like ${prefix || "WEB"}-17 in text point at the record that has the number afterwards.`,
                )
              : t("Die Einträge behalten ihre Nummern.", "The records keep their numbers.")}
          </small>
        </>
      )}
    </fieldset>
  );
}

// "Nächste Nummer" of an existing ticket number property.
export function NextTicketNumber({ pageId, disabled, onError }: { pageId: string; disabled?: boolean; onError: (message: string) => void }) {
  return <TicketNumberEditor key={pageId} pageId={pageId} disabled={disabled} onError={onError} />;
}

function TicketNumberEditor({ pageId, disabled, onError }: Parameters<typeof NextTicketNumber>[0]) {
  const t = useT();
  const [numbers, setNumbers] = useState<Numbers | null>(null);
  const [text, setText] = useState("");
  const { busy, run } = useDatabaseAction(onError);
  const [saved, setSaved] = useState(false);
  const load = useCallback((signal: AbortSignal) => api<Numbers>("/api/command", { action: "ticket.numbers", pageId }, {}, signal), [pageId]);
  useAbortableTask(load, {
    onSuccess: (answer) => {
      setNumbers(answer);
      setText(String(answer.next));
    },
    onError: (error) => onError(databaseError(error)),
  });
  if (!numbers) return null;
  const value = Number(text);
  const min = numbers.highest + 1;
  const valid = Number.isInteger(value) && value >= min && value <= 9_999_999;
  return (
    <div className="ticket-next">
      <label>
        {t("Nächste Nummer", "Next number")}
        <input
          type="number"
          inputMode="numeric"
          min={min}
          max={9_999_999}
          step={1}
          aria-describedby="ticket-next-hint"
          value={text}
          disabled={disabled || busy}
          onChange={(e) => {
            setText(e.target.value);
            setSaved(false);
          }}
        />
      </label>
      <button
        type="button"
        className="button compact"
        disabled={disabled || busy || !valid || value === numbers.next}
        onClick={() => run(async () => {
          const r = await api<{ next: number; highest: number }>("/api/command", { action: "ticket.next", pageId, next: value });
          setNumbers({ next: r.next, highest: r.highest });
          setSaved(true);
        })}
      >
        {t("Festlegen", "Set")}
      </button>
      <small id="ticket-next-hint" className="muted" role={saved ? "status" : undefined}>
        {saved
          ? t(`Der nächste neue Eintrag bekommt die Nummer ${count(numbers.next)}.`, `The next new record gets number ${count(numbers.next)}.`)
          : valid || !text
            ? t(`Mindestens ${count(min)} – die höchste Nummer ist ${count(numbers.highest)}.`, `At least ${count(min)} – the highest number is ${count(numbers.highest)}.`)
            : t(`Gib eine ganze Zahl ab ${count(min)} ein.`, `Enter a whole number from ${count(min)}.`)}
      </small>
    </div>
  );
}
