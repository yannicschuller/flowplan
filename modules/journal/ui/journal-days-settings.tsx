"use client";
// Journal settings → "Tage" (#49): when today's page is created
// (automatically or on the first write) and "Leere Tage entfernen" with a
// preview of what would go to the trash (modules/journal/journal-days.ts).
import { journalError } from "./journal-error";
import { displayWeekdayDate } from "@/modules/shared/display-date";
import { useId, useState, type ComponentProps } from "react";
import { Broom, Trash } from "@phosphor-icons/react";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, showNotice } from "@/modules/ui/ui/ui";
import { ChoiceCards, SettingsBlock, SettingsGroup, SettingsRow, type SettingsToggle } from "@/modules/settings-kit/ui/settings-dialog";

// The person's own date (a new day starts at local midnight).
function localDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
// The person's time zone: "An diesem Tag erledigt" keeps a day for the
// search as for the automatic tidying (#547, modules/journal/journal-days.ts).
function localZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return "";
  }
}
type EmptyDay = { id: string; date: string; title: string };
const longDate = (date: Date) => displayWeekdayDate(date, LOCALE_TAG, "short", "UTC");

type JournalSwitchProps = Pick<ComponentProps<typeof SettingsToggle>, "label" | "hint" | "checked" | "disabled" | "onChange">;

export function JournalSwitch({ label, hint, checked, disabled, onChange }: JournalSwitchProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <SettingsRow label={label} hint={hint} htmlFor={id} hintId={hintId} inline>
      <input
        id={id}
        type="checkbox"
        role="switch"
        className="sd-switch"
        checked={checked}
        aria-checked={checked}
        aria-describedby={hintId}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
    </SettingsRow>
  );
}

export function JournalDaysPanel({
  pageId,
  mode,
  keepCompleted,
  onKeepCompleted,
  busy,
  onMode,
  onChanged,
  onError,
}: {
  pageId: string;
  mode: "auto" | "write";
  // "Tage mit erledigten Aufgaben behalten" (#547): one rule for the
  // automatic tidying and the search below (modules/journal/journal-days.ts).
  keepCompleted: boolean;
  onKeepCompleted: (value: boolean) => void;
  busy: boolean;
  onMode: (mode: "auto" | "write") => void;
  onChanged: () => Promise<void> | void;
  // Failures only; confirmations go to showNotice().
  onError: (message: string) => void;
}) {
  const t = useT();
  const [preview, setPreview] = useState<EmptyDay[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [working, setWorking] = useState(false);
  const find = async () => {
    setWorking(true);
    try {
      const { days } = await api<{ days: EmptyDay[] }>(`/api/journals/${pageId}/empty?today=${localDay()}&zone=${encodeURIComponent(localZone())}`);
      setPreview(days);
      setChosen(new Set(days.map((d) => d.id)));
    } catch (e) {
      onError(journalError(e));
    } finally {
      setWorking(false);
    }
  };
  const remove = async () => {
    setWorking(true);
    try {
      const { removed } = await api<{ removed: number }>("/api/command", {
        action: "journal.removeEmpty",
        pageId,
        dayIds: [...chosen],
        today: localDay(),
        zone: localZone(),
      });
      showNotice(
        removed === 1
          ? t("1 leerer Tag liegt jetzt im Papierkorb.", "1 empty day is now in the trash.")
          : t(`${removed} leere Tage liegen jetzt im Papierkorb.`, `${removed} empty days are now in the trash.`),
      );
      setPreview(null);
      await onChanged();
    } catch (e) {
      onError(journalError(e));
    } finally {
      setWorking(false);
    }
  };
  const choices: ["auto" | "write", string, string][] = [
    [
      "auto",
      t("Automatisch", "Automatically"),
      t(
        "Die Seite für heute entsteht, sobald der Tag beginnt. Ein Tag, an dem nichts geschrieben wurde, verschwindet wieder, wenn der nächste erstellt wird.",
        "Today's page is created as soon as the day starts. A day without anything written disappears again when the next one is created.",
      ),
    ],
    [
      "write",
      t("Beim ersten Schreiben", "On the first write"),
      t(
        "Heute zeigt zuerst einen Entwurf mit Vorlage und übernommenen Aufgaben. Gespeichert wird er erst mit dem ersten Tastendruck, einer abgehakten Aufgabe, einem Wert oder einer Datei.",
        "Today first shows a draft with the template and carried-over tasks. It is saved only with the first keystroke, ticked task, value or file.",
      ),
    ],
  ];
  return (
    <>
      <SettingsGroup labelled title={t("Seite des Tages erstellen", "Create the day's page")}>
        <SettingsBlock>
          <ChoiceCards
            name="journal-create"
            label={t("Seite des Tages erstellen", "Create the day's page")}
            value={mode}
            disabled={busy}
            onPick={(value) => onMode(value)}
            options={choices.map(([value, label, hint]) => ({ value, title: label, hint }))}
          />
        </SettingsBlock>
        <JournalSwitch
          label={t("Tage mit erledigten Aufgaben behalten", "Keep days with completed tasks")}
          hint={t(
            "Ein Tag, unter dem nur „An diesem Tag erledigt“ etwas zeigt, bleibt dann als Protokoll stehen – sonst zählt er als leer.",
            "A day where only “Completed this day” shows something then stays as a log – otherwise it counts as empty.",
          )}
          checked={keepCompleted}
          disabled={busy}
          onChange={onKeepCompleted}
        />
      </SettingsGroup>
      <SettingsGroup title={t("Leere Tage entfernen", "Remove empty days")}>
        <SettingsBlock className="js-empty">
          <small className="muted">
            {t(
              "Tage ohne eigenen Inhalt: nur die Vorlage, keine Werte, Dateien, Kommentare, Unterseiten oder Links darauf, Titel und Symbol unverändert. Sie kommen in den Papierkorb und lassen sich von dort wiederherstellen. Heute bleibt immer.",
              "Days without content of their own: only the template, no values, files, comments, sub-pages or links to them, title and icon unchanged. They go to the trash and can be restored from there. Today always stays.",
            )}
          </small>
          {preview === null ? (
            <div>
              <button type="button" className="button" disabled={working} onClick={find}>
                <Broom size={16} /> {t("Leere Tage suchen", "Find empty days")}
              </button>
            </div>
          ) : preview.length === 0 ? (
            <p className="journal-template-empty text-muted-foreground [font-size:var(--text-md)] m-[0]" role="status">
              {t("Keine leeren Tage gefunden.", "No empty days found.")}
            </p>
          ) : (
            <>
              <p className="js-empty-count m-[0] [font-weight:550] [font-size:var(--text-md)]" role="status">
                {preview.length === 1 ? t("1 Tag ist leer:", "1 day is empty:") : t(`${preview.length} Tage sind leer:`, `${preview.length} days are empty:`)}
              </p>
              <ul className="js-empty-list" aria-label={t("Leere Tage", "Empty days")}>
                {preview.map((day) => (
                  <li key={day.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={chosen.has(day.id)}
                        onChange={(e) => {
                          const next = new Set(chosen);
                          if (e.target.checked) next.add(day.id);
                          else next.delete(day.id);
                          setChosen(next);
                        }}
                      />
                      <span>{day.title || longDate(new Date(`${day.date}T00:00:00Z`))}</span>
                      <small className="muted">{day.date}</small>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="js-footer flex justify-end items-center gap-fixed-10 mt-fixed-4">
                <button type="button" className="button" disabled={working} onClick={() => setPreview(null)}>
                  {t("Abbrechen", "Cancel")}
                </button>
                <button type="button" className="button danger-solid" disabled={working || !chosen.size} onClick={remove}>
                  <Trash size={16} />
                  {chosen.size === 1 ? t("1 Tag in den Papierkorb", "Move 1 day to the trash") : t(`${chosen.size} Tage in den Papierkorb`, `Move ${chosen.size} days to the trash`)}
                </button>
              </div>
            </>
          )}
        </SettingsBlock>
      </SettingsGroup>
    </>
  );
}
