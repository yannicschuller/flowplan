"use client";
// "Erste Schritte" in the sidebar (modules/onboarding/getting-started.ts): after the
// introduction a short list of first things to do. Items tick themselves
// when the server sees them happen (a page, a task, an invitation, an
// import) or the browser does (the app, the search); every item can also be
// ticked by hand: only the box ticks, the line itself starts what it names.
// Folds to its one-line head once the first item is done, unless the person
// opened or closed it themselves. Folded or open is remembered in this browser; "Ausblenden"
// hides the list for good (the command palette shows it again). Loaded
// only when there is a list (modules/app-shell/ui/workspace-app.tsx).
import { useRef, useState } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { z } from "zod";
import type { setOwnSettingsLevel } from "@/modules/settings-kit/settings-level-client";
import { ArrowRight, CaretDown, CheckCircle, Confetti, X } from "@phosphor-icons/react";
import type { ChecklistItem, ChecklistView } from "@/modules/settings-kit/getting-started-items";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { useT } from "@/modules/i18n/ui/i18n";
import { reportError } from "@/modules/ui/ui/ui";

const FOLDED = "flowplan-getting-started-folded";

export default function GettingStarted({
  state,
  sample,
  mutate,
  onAction,
}: {
  state: ChecklistView;
  sample: { name: string } | null;
  mutate: Parameters<typeof setOwnSettingsLevel>[0];
  onAction: (item: ChecklistItem) => void;
}) {
  const t = useT();
  const searchKey = useKeyboardHints().action("search");
  // Until the person chooses: open while nothing is done yet.
  const [chosen, setChosen] = useState<boolean | null>(() => {
    try {
      const stored = localStorage.getItem(FOLDED);
      return stored ? stored === "0" : null;
    } catch {
      return null;
    }
  });
  const open = chosen ?? state.doneCount === 0;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  // A tick shows at once; the list from the server replaces it.
  const [pending, setPending] = useState<{ state: ChecklistView; ticked: Partial<Record<ChecklistItem, boolean>> }>({ state, ticked: {} });
  if (pending.state !== state) setPending({ state, ticked: {} });
  const { ticked } = pending;
  // The list folding away under the focus leaves it on the head.
  const toggle = useRef<HTMLButtonElement>(null);
  const focusInside = useRef(false);
  useLayoutSync(() => {
    if (!open && focusInside.current && document.activeElement === document.body) toggle.current?.focus({ preventScroll: true });
    if (!open) focusInside.current = false;
  }, [open]);
  const fold = (value: boolean) => {
    setChosen(value);
    try {
      localStorage.setItem(FOLDED, value ? "0" : "1");
    } catch {}
  };
  const text = {
    page: { label: t("Eine erste Seite schreiben", "Write a first page"), action: t("Neue Seite", "New page") },
    task: { label: t("Eine Aufgabe erstellen", "Create a task"), action: t("Meine Aufgaben öffnen", "Open My tasks") },
    invite: { label: t("Jemanden einladen", "Invite someone"), action: t("Mitglieder öffnen", "Open members") },
    app: { label: t("Die App installieren", "Install the app"), action: t("Apps und Geräte öffnen", "Open apps and devices") },
    search: { label: t("Suche und Befehle ausprobieren", "Try search and commands") + (searchKey ? ` (${searchKey})` : ""), action: t("Suche öffnen", "Open search") },
    import: { label: t("Inhalte importieren", "Import content"), action: t("Import öffnen", "Open import") },
    shortcuts: { label: t("Lerne K-Notes Tastenkürzel", "Learn K-Note's keyboard shortcuts"), action: t("Lernkarten erstellen", "Create the flashcards") },
  } satisfies Record<ChecklistItem, { label: string; action: string }>;
  const total = state.items.length;
  const all = total > 0 && state.doneCount === total;
  // A failed change is shown, and what was shown at once goes back (#741).
  const run = async (body: { action: "gettingStarted.hide"; hidden: boolean } | { action: "gettingStarted.mark"; item: ChecklistItem; done: boolean }, undo?: () => void) => {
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
      <div className="getting-started-head flex items-center gap-fixed-4">
        <button ref={toggle} type="button" className="getting-started-toggle flex flex-1 items-center gap-fixed-6 min-w-[0] p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-2)] text-left" aria-expanded={open} aria-controls="getting-started-list" onClick={() => fold(!open)}>
          <CaretDown size={13} aria-hidden data-open={open || undefined} />
          <span id="getting-started-title">{t("Erste Schritte", "Getting started")}</span>
          <span className="getting-started-count ml-auto text-secondary-text [font-weight:500] whitespace-nowrap">{t(`${state.doneCount} von ${total}`, `${state.doneCount} of ${total}`)}</span>
        </button>
        <button
          type="button"
          className="icon-button"
          title={t("Erste Schritte ausblenden", "Hide getting started")}
          aria-label={t("Erste Schritte ausblenden", "Hide getting started")}
          disabled={busy}
          onClick={() => run({ action: "gettingStarted.hide", hidden: true })}
        >
          <X size={14} />
        </button>
      </div>
      <progress className="getting-started-progress block w-full h-fixed-4 m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-6)] appearance-none" max={total || 1} value={state.doneCount} aria-hidden />
      {open && (
        <div
          id="getting-started-list"
          onFocus={() => (focusInside.current = true)}
          onBlur={(e) => {
            if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) focusInside.current = false;
          }}
        >
          {all && (
            <p className="getting-started-all flex gap-fixed-6 items-center m-[0_0_theme(--spacing-fixed-6)] text-primary [font-weight:600]">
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
                      setPending((current) => ({ state, ticked: { ...current.ticked, [item.id]: done } }));
                      return run({ action: "gettingStarted.mark", item: item.id, done }, () =>
                        setPending((current) => {
                          if (current.state !== state) return current;
                          const rest = { ...current.ticked };
                          delete rest[item.id];
                          return { state, ticked: rest };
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
            <p className="getting-started-sample m-[theme(--spacing-fixed-6)_0_0]">
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={async () => {
                  setNote("");
                  setBusy(true);
                  try {
                    const result = await mutate({ action: "sample.remove" });
                    const keptPages = z.util.isObject(result) && result.keptPages;
                    setNote(
                      keptPages
                        ? t(`Beispielseiten entfernt; ${String(keptPages)} eigene Seiten bleiben im Bereich.`, `Sample pages removed; ${String(keptPages)} pages of your own stay in the space.`)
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
            <button type="button" className="button compact getting-started-close" disabled={busy} onClick={() => run({ action: "gettingStarted.hide", hidden: true })}>
              <CheckCircle size={15} aria-hidden /> {t("Liste ausblenden", "Hide the list")}
            </button>
          )}
        </div>
      )}
      <p className="sr-only" role="status">
        {note}
      </p>
    </section>
  );
}
