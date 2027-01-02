"use client";
// The themed question before a destructive action (#696): deleting,
// removing, discarding or ending something – and, in the same look, any
// other question (confirmAsk: the confirming button is the primary one)
// and a name or text asked for (promptText, in place of window.prompt).
//
//   if (!(await confirmDanger(t("Webhook löschen? …", "Delete the webhook? …"), t("Löschen", "Delete")))) return;
//   if (!(await confirmAsk(t("3 Änderungen übernehmen?", "Apply 3 changes?"), t("Übernehmen", "Apply")))) return;
//   const rest = await confirmEither(t("Nur den Rest …?", "Only the rest …?"), t("Nur den Rest", "Only the rest"), t("Alles", "Everything"));
//   const name = await promptText(t("Name des Geräts:", "Name of the device:"), { value: "Switch", confirm: t("Speichern", "Save") });
//
// An alert dialog in the app's look, rendered once by <ConfirmHost/> in the
// root layout: the focus starts on "Abbrechen" (the safe choice) and stays
// in the dialog, Escape and a click on the scrim cancel, the confirming
// button is styled as danger (.button.danger-solid), and the focus returns
// to where it was. Without a host (it is not mounted yet) the browser's
// confirm answers instead, so a question is never skipped.
//
// The safe button says "Abbrechen" unless the question names it
// (`{ dismiss }`, e.g. "Weiter importieren"); when the action itself is
// called "Abbrechen", the safe button says "Zurück" – never two buttons
// with the same name (#1088).
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { fullscreenElement, watchFullscreen } from "@/lib/fullscreen";
import { tr } from "@/lib/locale-tag";
import { useT } from "./i18n";
import { markFocus, returnFocus, type FocusMark } from "./dialog-focus";

// "danger": the confirming button red; "ask": the primary one; "prompt": a
// text field above the buttons, its value the answer (null: cancelled).
// "which": two values of which one counts – "" for one's own, null for the
// other; only its two buttons answer it.
type Kind = "danger" | "ask" | "prompt" | "which";
// A prompt's `suffix`: fixed text after the field (a file's extension,
// #1138); `check`: what is wrong with the text, shown under the field
// (the confirming button waits until it is right).
// `other`: a second way on, between the safe button and the confirming one.
// `choices`: a few ways to make what is named, the first one chosen; each
// with the name it suggests, taken over as long as nothing was typed.
type Choices = { label: string; list: { name: string; value: string }[]; onChoose: (index: number) => void };
type Question = { id: number; kind: Kind; text: string; confirm: string; dismiss?: string; other?: string; values?: { label: string; text: string }[]; value: string; maxLength?: number; suffix?: string; check?: (value: string) => string | null; choices?: Choices; resolve: (answer: string | null) => void; returnTo: FocusMark };
// The safe button's label: the question's own, else "Abbrechen" – or
// "Zurück" when the confirming button is already called "Abbrechen".
export function dismissLabel(confirm: string, dismiss: string | undefined, t: (de: string, en: string) => string) {
  if (dismiss && dismiss !== confirm) return dismiss;
  const cancel = t("Abbrechen", "Cancel");
  return confirm === cancel ? t("Zurück", "Back") : cancel;
}

let current: Question | null = null;
// Where the focus goes once the dialog has closed (./dialog-focus.ts).
let returnTo: FocusMark = [];
let serial = 0;
let hosts = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// Escape while a question is open cancels it, heard on the window before
// anyone else. Radix adds the question's layer only a render after the
// dialog is shown and "Abbrechen" has the focus: an Escape in between went
// to the dialog below (draw.io's editor), which asked again – the question
// stayed. Listening from the moment it is asked closes that gap, and
// stopping the event keeps every dialog below out of it.
function escape(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.isComposing || !current) return;
  event.preventDefault();
  event.stopPropagation();
  if (current.kind !== "which") settle(false);
}

// `answer`: the text (a prompt), "" (confirmed) or OTHER (the second way on);
// null: cancelled.
const OTHER = "other";
function settle(ok: boolean, answer = "") {
  const question = current;
  if (!question) return;
  current = null;
  window.removeEventListener("keydown", escape, true);
  returnTo = question.returnTo;
  emit();
  question.resolve(ok ? answer : null);
}

function ask(kind: Kind, text: string, confirm: string, value = "", maxLength?: number, dismiss?: string, extra: Pick<Question, "suffix" | "check" | "choices" | "values" | "other"> = {}): Promise<string | null> {
  // A newer question replaces an open one, which counts as cancelled – but
  // waits for one about two values: a text would go with it.
  if (current?.kind === "which") return which.then(() => ask(kind, text, confirm, value, maxLength, dismiss, extra));
  settle(false);
  return new Promise<string | null>((resolve) => {
    current = { id: ++serial, kind, text, confirm, dismiss, value, maxLength, ...extra, resolve, returnTo: markFocus() };
    // Added while the Escape that asked is still on its way: listeners added
    // to the window then do not hear that one, only the next.
    window.addEventListener("keydown", escape, true);
    emit();
  });
}

// Resolves true when the action is confirmed. `confirm` names the action
// on its button ("Löschen", "Entfernen", "Beenden" …); `dismiss` the safe
// one (default "Abbrechen").
export function confirmDanger(text: string, confirm: string, options: { dismiss?: string } = {}): Promise<boolean> {
  if (!hosts) return Promise.resolve(typeof window !== "undefined" && window.confirm(text));
  return ask("danger", text, confirm, "", undefined, options.dismiss).then((answer) => answer !== null);
}

// The same question for an action that destroys nothing ("Übernehmen",
// "Neu erzeugen" …): its button is the primary one.
export function confirmAsk(text: string, confirm: string, options: { dismiss?: string } = {}): Promise<boolean> {
  if (!hosts) return Promise.resolve(typeof window !== "undefined" && window.confirm(text));
  return ask("ask", text, confirm, "", undefined, options.dismiss).then((answer) => answer !== null);
}

// A question with two ways on: true for `confirm`, the main one, false for
// `other`, null when cancelled.
export function confirmEither(text: string, confirm: string, other: string): Promise<boolean | null> {
  if (!hosts) return Promise.resolve(typeof window !== "undefined" && window.confirm(text) ? true : null);
  return ask("ask", text, confirm, "", undefined, undefined, { other }).then((answer) => (answer === null ? null : answer !== OTHER));
}

// Closing something that still holds what was typed, drawn or recorded:
// true when it may go. `text` names what is lost where that says more.
export function confirmDiscard(text = tr("Verwerfen? Was du eingegeben hast, geht verloren.", "Discard? What you entered will be lost.")): Promise<boolean> {
  return confirmDanger(text, tr("Verwerfen", "Discard"), { dismiss: tr("Weiter bearbeiten", "Continue editing") });
}

// Somebody else changed a value while this person typed another: which one
// counts. True for their own. Neither Escape nor a click beside it answers,
// so what was typed never goes by accident.
let which: Promise<unknown> = Promise.resolve();
export function mineCounts(name: string, mine: string, theirs: string): Promise<boolean> {
  const empty = tr("leer", "empty");
  const text = tr(`„${name}“ wurde inzwischen geändert. Welcher Wert zählt?`, `“${name}” was changed meanwhile. Which value counts?`);
  const values = [
    { label: tr("Deine Änderung", "Your change"), text: mine || empty },
    { label: tr("Aktueller Wert", "Current value"), text: theirs || empty },
  ];
  if (!hosts) return Promise.resolve(typeof window !== "undefined" && window.confirm([text, ...values.map((v) => `${v.label}: ${v.text}`)].join("\n\n")));
  const answer = ask("which", text, tr("Meine Änderung übernehmen", "Apply my change"), "", undefined, tr("Aktuellen Wert behalten", "Keep current value"), { values });
  which = answer;
  return answer.then((mine) => mine !== null);
}

// A short text asked for (a name): resolves the trimmed text, or null when
// cancelled or left empty. The field starts with `value`, selected.
export function promptText(
  text: string,
  options: { value?: string; confirm: string; maxLength?: number; suffix?: string; check?: (value: string) => string | null; choices?: Choices },
): Promise<string | null> {
  if (!hosts) {
    const answer = typeof window !== "undefined" ? window.prompt(text, options.value ?? "") : null;
    return Promise.resolve(answer?.trim() || null);
  }
  return ask("prompt", text, options.confirm, options.value ?? "", options.maxLength, undefined, { suffix: options.suffix, check: options.check, choices: options.choices }).then(
    (answer) => answer?.trim() || null,
  );
}

export function ConfirmHost() {
  const t = useT();
  const question = useSyncExternalStore(subscribe, () => current, () => null);
  // In the browser's full screen (a call) the top layer covers everything
  // outside that element, as with the toast. Followed: a call that ends takes
  // the element with it, and the question must not go and leave the page locked.
  const within = useSyncExternalStore(watchFullscreen, fullscreenElement, () => null);
  const cancel = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // The prompt's text, started anew for every question.
  const [draft, setDraft] = useState({ id: 0, value: "", choice: 0 });
  const choice = question && draft.id === question.id ? draft.choice : 0;
  const value = question && draft.id === question.id ? draft.value : (question?.value ?? "");
  useEffect(() => {
    hosts++;
    return () => {
      hosts--;
      if (!hosts) settle(false);
    };
  }, []);
  const prompt = question?.kind === "prompt";
  // Said only once something was typed: an empty start shows no error.
  const problem = prompt && question?.check && value !== question.value ? question.check(value) : null;
  const refused = prompt && (!value.trim() || !!question?.check?.(value));
  return (
    // A click beside it (Escape is taken by escape() above): cancelled once
    // the event is over – closed at once, a dialog below would take the
    // same event as its own.
    <Dialog.Root open={!!question} onOpenChange={(open) => {
        const asked = current;
        if (!open && asked?.kind !== "which") setTimeout(() => current === asked && settle(false));
      }}>
      <Dialog.Portal container={within}>
        <Dialog.Overlay className="modal-overlay confirm-overlay" />
        {/* A question: role="alertdialog"; a prompt: role="dialog". */}
        <Dialog.Content
          role={prompt ? "dialog" : "alertdialog"}
          className={`modal confirm-dialog${prompt ? " confirm-prompt" : ""}`}
          aria-describedby={undefined}
          data-confirm-dialog
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            // A prompt: the field, its text selected; a question: the safe
            // choice.
            if (prompt) {
              field.current?.focus({ preventScroll: true });
              field.current?.select();
            } else if (question?.kind === "which") {
              // It may come while someone still types: neither choice has
              // the focus, so no key press decides (#1611).
              (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
            } else cancel.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocus(returnTo, event.target as Element | null);
            returnTo = [];
          }}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (refused) return;
              settle(true, prompt ? value : "");
            }}
          >
            {prompt ? (
              <>
                <Dialog.Title asChild>
                  <label className="confirm-dialog-text" htmlFor="confirm-prompt-field">
                    {question?.text}
                  </label>
                </Dialog.Title>
                <div className={question?.suffix ? "confirm-prompt-row" : undefined}>
                  <input
                    ref={field}
                    id="confirm-prompt-field"
                    className="confirm-prompt-field"
                    value={value}
                    maxLength={question?.maxLength}
                    autoComplete="off"
                    aria-invalid={problem ? true : undefined}
                    aria-describedby={problem ? "confirm-prompt-problem" : undefined}
                    onChange={(e) => question && setDraft({ id: question.id, value: e.target.value, choice })}
                  />
                  {question?.suffix && <span className="confirm-prompt-suffix">{question.suffix}</span>}
                </div>
                {question?.choices && (
                  <fieldset className="confirm-prompt-choices">
                    <legend>{question.choices.label}</legend>
                    <div className="segmented np-segmented">
                      {question.choices.list.map(({ name, value: suggested }, i) => (
                        <label key={name} data-active={i === choice}>
                          <input
                            type="radio"
                            name="confirm-prompt-choice"
                            checked={i === choice}
                            onChange={() => {
                              setDraft({ id: question.id, value: value === question.choices!.list[choice].value ? suggested : value, choice: i });
                              question.choices!.onChoose(i);
                            }}
                          />
                          {name}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
                {problem && (
                  <p id="confirm-prompt-problem" className="field-error confirm-prompt-problem" role="alert">
                    {problem}
                  </p>
                )}
              </>
            ) : (
              <>
                <Dialog.Title asChild>
                  <p className="confirm-dialog-text">{question?.text}</p>
                </Dialog.Title>
                {question?.values && (
                  <dl className="confirm-values">
                    {question.values.map(({ label, text }) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd tabIndex={text.length > 200 ? 0 : undefined}>{text}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </>
            )}
            <div className="modal-actions">
              <button ref={cancel} type="button" className="button" onClick={() => settle(false)}>
                {dismissLabel(question?.confirm ?? "", question?.dismiss, t)}
              </button>
              {question?.other && (
                <button type="button" className="button" onClick={() => settle(true, OTHER)}>
                  {question.other}
                </button>
              )}
              <button type="submit" className={`button ${question?.kind === "danger" ? "danger-solid" : "primary"}`} disabled={refused}>
                {question?.confirm}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
