"use client";
// The themed question before a destructive action (#696): deleting,
// removing, discarding or ending something. Everything else asks the
// browser (window.confirm) as before.
//
//   if (!(await confirmDanger(t("Webhook löschen? …", "Delete the webhook? …"), t("Löschen", "Delete")))) return;
//
// An alert dialog in the app's look, rendered once by <ConfirmHost/> in the
// root layout: the focus starts on "Abbrechen" (the safe choice) and stays
// in the dialog, Escape and a click on the scrim cancel, the confirming
// button is styled as danger (.button.danger-solid), and the focus returns
// to where it was. Without a host (it is not mounted yet) the browser's
// confirm answers instead, so a question is never skipped.
import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useT } from "./i18n";

type Question = { id: number; text: string; confirm: string; resolve: (ok: boolean) => void; returnTo: HTMLElement | null };

let current: Question | null = null;
// Where the focus goes once the dialog has closed (Radix returns it only to
// a Dialog.Trigger, and this dialog has none).
let returnTo: HTMLElement | null = null;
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
  const active = document.activeElement as HTMLElement | null;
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
// stopping the event keeps every dialog below out of it.
function escape(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.isComposing || !current) return;
  event.preventDefault();
  event.stopPropagation();
  settle(false);
}

function settle(ok: boolean) {
  const question = current;
  if (!question) return;
  current = null;
  window.removeEventListener("keydown", escape, true);
  returnTo = question.returnTo;
  emit();
  question.resolve(ok);
}

// Resolves true when the action is confirmed. `confirm` names the action
// on its button ("Löschen", "Entfernen", "Beenden" …).
export function confirmDanger(text: string, confirm: string): Promise<boolean> {
  if (!hosts) return Promise.resolve(typeof window !== "undefined" && window.confirm(text));
  // A newer question replaces an open one, which counts as cancelled.
  settle(false);
  return new Promise<boolean>((resolve) => {
    current = { id: ++serial, text, confirm, resolve, returnTo: focusOrigin() };
    // Added while the Escape that asked is still on its way: listeners added
    // to the window then do not hear that one, only the next.
    window.addEventListener("keydown", escape, true);
    emit();
  });
}

export function ConfirmHost() {
  const t = useT();
  const question = useSyncExternalStore(subscribe, () => current, () => null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    hosts++;
    return () => {
      hosts--;
      if (!hosts) settle(false);
    };
  }, []);
  return (
    // A click beside it (Escape is taken by escape() above): cancelled once
    // the event is over – closed at once, a dialog below would take the
    // same event as its own.
    <Dialog.Root open={!!question} onOpenChange={(open) => {
        const asked = current;
        if (!open) setTimeout(() => current === asked && settle(false));
      }}>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay confirm-overlay" />
        <Dialog.Content
          role="alertdialog"
          className="modal confirm-dialog"
          aria-describedby={undefined}
          data-confirm-dialog
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            cancel.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const target = returnTo;
            returnTo = null;
            if (target?.isConnected) target.focus({ preventScroll: true });
          }}
        >
          <Dialog.Title asChild>
            <p className="confirm-dialog-text">{question?.text}</p>
          </Dialog.Title>
          <div className="modal-actions">
            <button ref={cancel} type="button" className="button" onClick={() => settle(false)}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button type="button" className="button danger-solid" onClick={() => settle(true)}>
              {question?.confirm}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
