"use client";
// A large dialog that goes through steps (first used by "Arbeitsbereich
// erstellen", components/workspace-wizard.tsx): a step bar on top – a list
// in a <nav>, the current step aria-current="step", the steps reached so
// far clickable – the step's heading ("Schritt 2 von 5" and its name, which
// takes the focus when the step changes), an optional aside beside the step
// (e.g. a live preview; hidden below 860 px), an optional note above the
// footer, and the footer: "← Zurück" (on the first step "Abbrechen"),
// "Überspringen" where a step allows it, "Weiter" and the primary action.
// On phones (≤ 600 px) the dialog fills the screen and the step bar shows
// the numbers with the current step's name. Escape, ✕ and a click outside
// ask before closing while something was changed (`dirty`).
//
// Two ways of finishing:
//   submitEverywhere  the primary button submits on every step ("Jetzt
//                     erstellen"); "Weiter" is a plain button beside it.
//   otherwise         the primary button is "Weiter" until the last step,
//                     where it submits.
// `quick` (step 1 only): the primary button submits at once ("Erstellen")
// and a second button goes on ("Weiter einrichten") – the quick path.
// Enter in a field submits the form: the primary button's action.
//
// The step is the dialog's own unless `step`/`onStepChange` are given
// (controlled, e.g. to jump back to a step with a missing value). `done`
// replaces the steps after success (e.g. a link to copy). No inline styles
// (strict CSP): app/step-dialog.css.
import { useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { ArrowLeft, CheckCircle } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { Modal } from "./ui";
import { confirmDanger } from "./confirm-dialog";

export type StepDialogStep = {
  // Stable id (data-step on the step's section).
  id: string;
  // Name in the step bar and in the heading.
  label: string;
  content: ReactNode;
  // Offers "Überspringen" (never on the last step): goes on without
  // checking `canContinue`.
  skippable?: boolean;
  // false: "Weiter" disabled; the quick path's "Weiter einrichten" puts the
  // caret into `firstFocus` instead, as the button beside it does.
  canContinue?: boolean;
  // The primary button's label on this step (else the dialog's).
  submitLabel?: string;
  // The "Weiter" label on this step (else "Weiter").
  nextLabel?: string;
};

export type StepDialogProps = {
  // The dialog's name (its heading and accessible name).
  title: string;
  steps: StepDialogStep[];
  // Called by the primary button when it submits, and by Enter.
  onSubmit: () => void | Promise<unknown>;
  // Closes the dialog (after the question when `dirty`).
  onClose: () => void;
  // The primary button's label where it submits (default "Fertig").
  submitLabel?: string;
  // The primary button submits on every step (see above).
  submitEverywhere?: boolean;
  // The quick path on the first step: `continueLabel` on the second button
  // (e.g. "Weiter einrichten"), `submitLabel` on the primary one (e.g.
  // "Erstellen").
  quick?: { continueLabel: string; submitLabel: string };
  // Something was changed: closing asks with `discardText` first; its
  // buttons `discardLabel` (closes) and `keepLabel` (stays, default
  // "Abbrechen").
  dirty?: boolean;
  discardText?: string;
  discardLabel?: string;
  keepLabel?: string;
  // While the work runs: every button is disabled, the primary one says
  // `busyLabel`.
  busy?: boolean;
  busyLabel?: string;
  // Closing while the work runs (it goes on without the dialog); without
  // it the dialog stays until the work is done.
  onCloseBusy?: () => void;
  // Submitting is not possible right now (e.g. a limit reached).
  submitDisabled?: boolean;
  // Beside the step on wide screens (a live preview); hidden on narrow ones.
  aside?: ReactNode;
  // Above the footer (e.g. what failed).
  note?: ReactNode;
  // Replaces the steps and the footer (e.g. after success).
  done?: ReactNode;
  // Controlled step (both or neither).
  step?: number;
  onStepChange?: (step: number) => void;
  // Takes the focus instead of the heading on the first step (a name field).
  firstFocus?: RefObject<HTMLElement | null>;
  // An extra class on the dialog (its own styles).
  className?: string;
};

export function StepDialog({
  title,
  steps,
  onSubmit,
  onClose,
  submitLabel,
  submitEverywhere = false,
  quick,
  dirty = false,
  discardText,
  discardLabel,
  keepLabel,
  busy = false,
  busyLabel,
  onCloseBusy,
  submitDisabled = false,
  aside,
  note,
  done,
  step: controlled,
  onStepChange,
  firstFocus,
  className = "",
}: StepDialogProps) {
  const t = useT();
  const [own, setOwn] = useState(0);
  const step = Math.min(controlled ?? own, steps.length - 1);
  const [reached, setReached] = useState(step);
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  const last = step === steps.length - 1;
  const current = steps[step];

  useEffect(() => setReached((r) => Math.max(r, step)), [step]);
  // A new step starts at its heading (the first one at `firstFocus`).
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (step === 0 && firstFocus?.current) firstFocus.current.focus();
    else heading.current?.focus();
  }, [step, firstFocus]);

  const go = (next: number) => {
    if (next < 0 || next >= steps.length) return;
    if (onStepChange) onStepChange(next);
    else setOwn(next);
  };
  const requestClose = async () => {
    if (busy) return onCloseBusy?.();
    if (done || !dirty) return onClose();
    const ok = await confirmDanger(discardText ?? t("Verwerfen? Was du eingestellt hast, geht verloren.", "Discard? What you set up will be lost."), discardLabel ?? t("Verwerfen", "Discard"), { dismiss: keepLabel });
    if (ok) onClose();
  };
  // What the primary button does here.
  const quickHere = !!quick && step === 0;
  const submits = submitEverywhere || last || quickHere;
  const primaryLabel = busy && busyLabel ? busyLabel : submits ? (quickHere ? quick!.submitLabel : (current.submitLabel ?? submitLabel ?? t("Fertig", "Done"))) : (current.nextLabel ?? t("Weiter", "Next"));
  const canGoOn = current.canContinue !== false;
  return (
    <Modal sheet={false}
      open
      title={title}
      className={`step-dialog ${className}`}
      onClose={() => void requestClose()}
      onEscapeKeyDown={(event) => {
        // A layer inside (a menu, a picker) closes on its own first.
        if (!dirty || done) return;
        event.preventDefault();
        void requestClose();
      }}
    >
      {done ?? (
        <form
          className="step-dialog-form"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (busy) return;
            if (submits) {
              if (!submitDisabled) void onSubmit();
            } else if (canGoOn) go(step + 1);
          }}
        >
          <nav className="step-dialog-nav" aria-label={t("Schritte", "Steps")}>
            <ol className="step-dialog-steps">
              {steps.map((s, i) => (
                <li key={s.id} aria-current={i === step ? "step" : undefined} data-done={i < step || undefined}>
                  <button type="button" disabled={i > reached || busy} onClick={() => go(i)}>
                    <span className="step-dialog-number" aria-hidden>
                      {i < step ? <CheckCircle size={18} weight="fill" /> : i + 1}
                    </span>
                    <span className="step-dialog-label">{s.label}</span>
                    <span className="sr-only">{i === step ? t(" (aktueller Schritt)", " (current step)") : i < step ? t(" (erledigt)", " (done)") : ""}</span>
                  </button>
                </li>
              ))}
            </ol>
          </nav>
          <div className={`step-dialog-body${aside ? " with-aside" : ""}`}>
            <section className="step-dialog-step" aria-labelledby="step-dialog-title" data-step={current.id}>
              <h3 id="step-dialog-title" tabIndex={-1} ref={heading} className="step-dialog-title">
                <span className="step-dialog-count">{t(`Schritt ${step + 1} von ${steps.length}`, `Step ${step + 1} of ${steps.length}`)}</span>
                {current.label}
              </h3>
              {current.content}
            </section>
            {aside}
          </div>
          {note}
          <div className="modal-actions step-dialog-actions">
            {step > 0 ? (
              <button type="button" className="button" disabled={busy} onClick={() => go(step - 1)}>
                <ArrowLeft size={15} aria-hidden /> {t("Zurück", "Back")}
              </button>
            ) : (
              <button type="button" className="button" disabled={busy} onClick={() => void requestClose()}>
                {t("Abbrechen", "Cancel")}
              </button>
            )}
            <span className="step-dialog-gap" />
            {!last && current.skippable && step > 0 && (
              <button type="button" className="button step-dialog-skip" disabled={busy} onClick={() => go(step + 1)}>
                {t("Überspringen", "Skip")}
              </button>
            )}
            {quickHere && (
              <button type="button" className="button" disabled={busy || submitDisabled} onClick={() => (canGoOn ? go(1) : firstFocus?.current?.focus())}>
                {quick!.continueLabel}
              </button>
            )}
            {!quickHere && !last && submitEverywhere && (
              <button type="button" className="button" disabled={busy || !canGoOn} onClick={() => go(step + 1)}>
                {current.nextLabel ?? t("Weiter", "Next")}
              </button>
            )}
            <button className="button primary" disabled={busy || (submits ? submitDisabled : !canGoOn)}>
              {primaryLabel}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
