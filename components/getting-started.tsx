"use client";
// "Erste Schritte" in the sidebar (lib/getting-started.ts): after the
// introduction a short list of first things to do. Items tick themselves
// when the server sees them happen (a page, a task, an invitation, an
// import) or the browser does (the app, the search); every item can also be
// ticked by hand: only the box ticks, the line itself starts what it names.
// Folds to its one-line head once the first item is done, unless the person
// opened or closed it themselves. Folded or open is remembered in this browser; "Ausblenden"
// hides the list for good (the command palette shows it again). Loaded
// only when there is a list (components/workspace-app.tsx).
import { useEffect, useRef, useState } from "react";
import { ArrowRight, CaretDown, CheckCircle, Confetti, X } from "@phosphor-icons/react";
import type { ChecklistItem, ChecklistView } from "@/lib/getting-started-items";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { confirmDanger } from "./confirm-dialog";
import { useT } from "./i18n";
import { reportError, showNotice } from "./ui";

const FOLDED = "flowplan-getting-started-folded";

export default function GettingStarted({
  state,
  sample,
  mutate,
  onAction,
}: {
  state: ChecklistView;
  sample: { name: string } | null;
  mutate: (body: Record<string, unknown>) => Promise<unknown>;
  onAction: (item: ChecklistItem) => void;
}) {
  const t = useT();
  const searchKey = useKeyboardHints().action("search");
  // Until the person chooses: open while nothing is done yet.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? state.doneCount === 0;
  const [busy, setBusy] = useState(false);
  // A tick shows at once; the list from the server replaces it.
  const [ticked, setTicked] = useState<Partial<Record<ChecklistItem, boolean>>>({});
  useEffect(() => setTicked({}), [state]);
  useEffect(() => {
    try {
      const stored = localStorage.getItem(FOLDED);
      if (stored) setChosen(stored === "0");
    } catch {}
  }, []);
  // The list folding away under the focus leaves it on the head.
  const toggle = useRef<HTMLButtonElement>(null);
  const focusInside = useRef(false);
  useEffect(() => {
    if (!open && focusInside.current && document.activeElement === document.body) toggle.current?.focus({ preventScroll: true });
    if (!open) focusInside.current = false;
  }, [open]);
  const fold = (value: boolean) => {
    setChosen(value);
    try {
      localStorage.setItem(FOLDED, value ? "0" : "1");
    } catch {}
  };
  const text: Record<ChecklistItem, { label: string; action: string }> = {
    page: { label: t("Eine erste Seite schreiben", "Write a first page"), action: t("Neue Seite", "New page") },
    task: { label: t("Eine Aufgabe erstellen", "Create a task"), action: t("Meine Aufgaben öffnen", "Open My tasks") },
    invite: { label: t("Jemanden einladen", "Invite someone"), action: t("Mitglieder öffnen", "Open members") },
    app: { label: t("Die App installieren", "Install the app"), action: t("Apps und Geräte öffnen", "Open apps and devices") },
    search: { label: t("Suche und Befehle ausprobieren", "Try search and commands") + (searchKey ? ` (${searchKey})` : ""), action: t("Suche öffnen", "Open search") },
    import: { label: t("Inhalte importieren", "Import content"), action: t("Import öffnen", "Open import") },
    shortcuts: { label: t("Lerne Flowplans Tastenkürzel", "Learn Flowplan's keyboard shortcuts"), action: t("Lernkarten erstellen", "Create the flashcards") },
  };
  const total = state.items.length;
  const all = total > 0 && state.doneCount === total;
  // A failed change is shown, and what was shown at once goes back (#741).
  const run = async (body: Record<string, unknown>, undo?: () => void) => {
    setBusy(true);
    try {
      await mutate(body);
    } catch (e) {
      undo?.();
      reportError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="getting-started" aria-labelledby="getting-started-title">
      <div className="getting-started-head">
        <button ref={toggle} type="button" className="getting-started-toggle" aria-expanded={open} aria-controls="getting-started-list" onClick={() => fold(!open)}>
          <CaretDown size={13} aria-hidden data-open={open || undefined} />
          <span id="getting-started-title">{t("Erste Schritte", "Getting started")}</span>
          <span className="getting-started-count">{t(`${state.doneCount} von ${total}`, `${state.doneCount} of ${total}`)}</span>
        </button>
        <button
          type="button"
          className="icon-button"
          title={t("Erste Schritte ausblenden", "Hide getting started")}
          aria-label={t("Erste Schritte ausblenden", "Hide getting started")}
          disabled={busy}
          onClick={() => void run({ action: "gettingStarted.hide", hidden: true })}
        >
          <X size={14} />
        </button>
      </div>
      <progress className="getting-started-progress" max={total || 1} value={state.doneCount} aria-hidden />
      {open && (
        <div
          id="getting-started-list"
          onFocus={() => (focusInside.current = true)}
          onBlur={(e) => {
            if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) focusInside.current = false;
          }}
        >
          {all && (
            <p className="getting-started-all">
              <Confetti size={16} aria-hidden /> {t("Geschafft – du kennst dich aus!", "Done – you know your way around!")}
            </p>
          )}
          <ul>
            {state.items.map((item) => (
              <li key={item.id} data-done={(ticked[item.id] ?? item.done) || undefined}>
                <label className="getting-started-tick">
                  <input
                    type="checkbox"
                    aria-label={t(`„${text[item.id].label}“ abhaken`, `Tick off “${text[item.id].label}”`)}
                    checked={ticked[item.id] ?? item.done}
                    onChange={(e) => {
                      const done = e.target.checked;
                      setTicked((all) => ({ ...all, [item.id]: done }));
                      void run({ action: "gettingStarted.mark", item: item.id, done }, () =>
                        setTicked((all) => {
                          const rest = { ...all };
                          delete rest[item.id];
                          return rest;
                        }),
                      );
                    }}
                  />
                </label>
                <button type="button" className="getting-started-go" title={text[item.id].action} onClick={() => onAction(item.id)}>
                  <span>{text[item.id].label}</span>
                  {!item.done && <ArrowRight size={13} aria-hidden />}
                </button>
              </li>
            ))}
          </ul>
          {sample && (
            <p className="getting-started-sample">
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={async () => {
                  // Gone for good, not into the trash (lib/sample-space.ts).
                  const question = t(
                    `„${sample.name}“ entfernen? Die Beispielseiten werden endgültig gelöscht, auch was du darin geschrieben hast. Seiten, die du selbst angelegt hast, bleiben.`,
                    `Remove “${sample.name}”? The sample pages are deleted permanently, including what you wrote on them. Pages you created yourself stay.`,
                  );
                  if (!(await confirmDanger(question, t("Entfernen", "Remove")))) return;
                  setBusy(true);
                  try {
                    const result = (await mutate({ action: "sample.remove" })) as { keptPages?: number } | undefined;
                    showNotice(
                      result?.keptPages
                        ? result.keptPages === 1
                          ? t("Beispielseiten entfernt; 1 eigene Seite bleibt im Bereich.", "Sample pages removed; 1 page of your own stays in the space.")
                          : t(`Beispielseiten entfernt; ${result.keptPages} eigene Seiten bleiben im Bereich.`, `Sample pages removed; ${result.keptPages} pages of your own stay in the space.`)
                        : t("Beispielbereich entfernt.", "Sample space removed."),
                    );
                  } catch (e) {
                    reportError(e);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t(`„${sample.name}“ entfernen`, `Remove “${sample.name}”`)}
              </button>
            </p>
          )}
          {all && (
            <button type="button" className="button compact getting-started-close" disabled={busy} onClick={() => void run({ action: "gettingStarted.hide", hidden: true })}>
              <CheckCircle size={15} aria-hidden /> {t("Liste ausblenden", "Hide the list")}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
