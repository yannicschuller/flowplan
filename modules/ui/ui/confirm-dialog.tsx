"use client";
// The themed question before a destructive action (#696): deleting,
// removing, discarding or ending something – and, in the same look, any
// other question (confirmAsk: the confirming button is the primary one)
// and a name or text asked for (promptText, in place of window.prompt).
//
//   if (!(await confirmDanger(t("Webhook löschen? …", "Delete the webhook? …"), t("Löschen", "Delete")))) return;
//   if (!(await confirmAsk(t("3 Änderungen übernehmen?", "Apply 3 changes?"), t("Übernehmen", "Apply")))) return;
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
import { htmlElementOf } from "@/modules/ui/dom-target";
import { useSubscription } from "@/modules/ui/ui/effects";
import { Dialog } from "@base-ui/react/dialog";
import { useRef, useState, useSyncExternalStore } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { keepKeysGoing, useOutsidePressArmed, useUnmountOnClose } from "@/modules/ui/ui/escape-layers";
import { useAboveModalMenus } from "@/modules/ui/ui/modal-menu";

// "danger": the confirming button red; "ask": the primary one; "prompt": a
// text field above the buttons, its value the answer (null: cancelled).
type Kind = "danger" | "ask" | "prompt";
// A prompt's `suffix`: fixed text after the field (a file's extension,
// #1138); `check`: what is wrong with the text, shown under the field
// (the confirming button waits until it is right).
// `choices`: a few ways to make what is named, the first one chosen; each
// with the name it suggests, taken over as long as nothing was typed.
type Choices = { label: string; list: { name: string; value: string }[]; onChoose: (index: number) => void };
type Question = { id: number; kind: Kind; text: string; confirm: string; dismiss?: string; value: string; maxLength?: number; suffix?: string; check?: (value: string) => string | null; choices?: Choices; resolve: (answer: string | null) => void; returnTo: HTMLElement | null };
// The safe button's label: the question's own, else "Abbrechen" – or
// "Zurück" when the confirming button is already called "Abbrechen".
export function dismissLabel(confirm: string, dismiss: string | undefined, t: (de: string, en: string) => string) {
  if (dismiss && dismiss !== confirm) return dismiss;
  const cancel = t("Abbrechen", "Cancel");
  return confirm === cancel ? t("Zurück", "Back") : cancel;
}

let current: Question | null = null;
// Where the focus goes once the dialog has closed (the dialog itself
// returns it nowhere, as Radix did without a Dialog.Trigger).
let returnTo: HTMLElement | null = null;
// Read and cleared outside the component: the React Compiler (oxc-transform-react
// 0.156) turns `const target = returnTo; returnTo = null;` inside a component
// into `returnTo = null;` and then reads null (tests/react-compiler-module-let.test.ts).
const takeReturnTo = () => {
  const target = returnTo;
  returnTo = null;
  return target;
};
let serial = 0;
let hosts = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// What had the focus when the question was asked – for an entry of a
// dropdown (which closes now), the dropdown's trigger.
function focusOrigin() {
  const active = htmlElementOf(document.activeElement);
  const menu = active?.closest<HTMLElement>("[role=menu]");
  if (menu) {
    const trigger = menu.getAttribute("aria-labelledby");
    return trigger ? document.getElementById(trigger) : null;
  }
  return active && active !== document.body ? active : null;
}

// Escape while a question is open cancels it, heard on the window before
// anyone else. Radix adds the question's layer only a render after the
// dialog is shown and "Abbrechen" has the focus: an Escape in between went
// to the dialog below (draw.io's editor), which asked again – the question
// stayed. Listening from the moment it is asked closes that gap, and
// stopping the event keeps every dialog below out of it (and the
// document's Escape layers, modules/ui/ui/escape-layers.ts).
function escape(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.isComposing || !current) return;
  event.preventDefault();
  event.stopPropagation();
  settle(false);
}

// `answer`: the text (a prompt) or "" (confirmed); null: cancelled.
function settle(ok: boolean, answer = "") {
  const question = current;
  if (!question) return;
  current = null;
  window.removeEventListener("keydown", escape, true);
  returnTo = question.returnTo;
  emit();
  question.resolve(ok ? answer : null);
}

// Cancels the open question once the event that closed it is over, unless
// another one was asked meanwhile. Outside the component for the React
// Compiler (see takeReturnTo): inside, `current === asked` became
// `current === current`.
function cancelAfterEvent() {
  const asked = current;
  setTimeout(() => current === asked && settle(false));
}

function ask(kind: Kind, text: string, confirm: string, value = "", maxLength?: number, dismiss?: string, extra: Pick<Question, "suffix" | "check" | "choices"> = {}): Promise<string | null> {
  // A newer question replaces an open one, which counts as cancelled.
  settle(false);
  return new Promise<string | null>((resolve) => {
    current = { id: ++serial, kind, text, confirm, dismiss, value, maxLength, ...extra, resolve, returnTo: focusOrigin() };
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
  const cancel = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // The prompt's text, started anew for every question.
  const [draft, setDraft] = useState({ id: 0, value: "", choice: 0 });
  const choice = question && draft.id === question.id ? draft.choice : 0;
  const value = question && draft.id === question.id ? draft.value : (question?.value ?? "");
  useSubscription(() => {
    hosts += 1;
    return () => {
      hosts -= 1;
      if (!hosts) settle(false);
    };
  }, []);
  const prompt = question?.kind === "prompt";
  const unmount = useUnmountOnClose(!!question);
  const outsidePressCounts = useOutsidePressArmed(!!question);
  useAboveModalMenus(!!question);
  // Base UI's initialFocus / finalFocus, doing what Radix's
  // onOpenAutoFocus / onCloseAutoFocus did here.
  const initialFocus = () => {
    // A prompt: the field, its text selected; a question: the safe choice.
    if (field.current) {
      field.current.focus({ preventScroll: true });
      field.current.select();
    } else cancel.current?.focus({ preventScroll: true });
    return false;
  };
  const finalFocus = () => {
    if (current) return false;
    const target = takeReturnTo();
    if (target?.isConnected) target.focus({ preventScroll: true });
    return false;
  };
  // Said only once something was typed: an empty start shows no error.
  const problem = prompt && question?.check && value !== question.value ? question.check(value) : null;
  const refused = prompt && (!value.trim() || !!question?.check?.(value));
  return (
    // A click beside it (Escape is taken by escape() above): cancelled once
    // the event is over – closed at once, a dialog below would take the
    // same event as its own.
    <Dialog.Root open={!!question} actionsRef={unmount} onOpenChange={(open, details) => {
        if (open) return;
        if (details.reason === "escape-key" || details.reason === "focus-out" || (details.reason === "outside-press" && !outsidePressCounts(details.event))) {
          details.cancel();
          details.allowPropagation();
          return;
        }
        cancelAfterEvent();
      }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="modal-overlay confirm-overlay" forceRender data-state={question ? "open" : "closed"} />
        {/* A question: role="alertdialog"; a prompt: role="dialog". */}
        <Dialog.Popup
          role={prompt ? "dialog" : "alertdialog"}
          className={`modal confirm-dialog${prompt ? " confirm-prompt" : ""}`}
          aria-describedby={undefined}
          tabIndex={-1}
          data-state={question ? "open" : "closed"}
          data-confirm-dialog
          initialFocus={initialFocus}
          finalFocus={finalFocus}
          onKeyDown={keepKeysGoing}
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
                <Dialog.Title render={<label className="confirm-dialog-text [line-height:1.5] whitespace-pre-line wrap-anywhere" htmlFor="confirm-prompt-field" />}>{question?.text}</Dialog.Title>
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
                  <fieldset className="confirm-prompt-choices m-0 mt-3.5 min-w-0 border-0 p-0">
                    <legend className="mb-1.5 p-0 text-sm text-secondary-text">{question.choices.label}</legend>
                    {/* Four do not fit in a row on a phone: two and two. */}
                    <div className={`segmented np-segmented${question.choices.list.length === 4 ? " max-phone:*:basis-2/5" : ""}`}>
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
              <Dialog.Title render={<p className="confirm-dialog-text [line-height:1.5] whitespace-pre-line wrap-anywhere" />}>{question?.text}</Dialog.Title>
            )}
            <div className="modal-actions">
              <button ref={cancel} type="button" className="button" onClick={() => settle(false)}>
                {dismissLabel(question?.confirm ?? "", question?.dismiss, t)}
              </button>
              <button type="submit" className={`button ${question?.kind === "danger" ? "danger-solid" : "primary"}`} disabled={refused}>
                {question?.confirm}
              </button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
