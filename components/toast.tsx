"use client";
// The one toast of the app: confirmations, errors (with "Retry") and undo
// offers ("… gelöscht · Rückgängig"). Rendered once by the workspace shell
// (<Toaster/>); everything else calls showToast()/showUndo().
//
// - Undo offers stay about 6 s, longer while the pointer or the focus is on
//   the toast. Mod+Z (⌘Z on Apple devices, Ctrl+Z elsewhere) takes the change
//   back while the offer is visible – unless the focus is in a text field or
//   the editor, where Mod+Z keeps undoing typing.
// - Two live regions that always exist: polite for confirmations and undo,
//   assertive for errors, so screen readers announce every toast.
// - On phones the toast sits above the tab bar and the safe area
//   (app/globals.css, .toast).
// - Rendered into <body>, outside the workspace shell (#683): the shell is
//   inert while presenting or switching workspaces, and the toast stays
//   readable and clickable above the presentation and the viewers
//   (--z-toast); into the element shown full screen while there is one.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ArrowCounterClockwise, Check, CircleNotch, Copy, Info, WarningCircle, X } from "@phosphor-icons/react";
import { CopyByHand } from "./clipboard-fallback";
import { useT } from "./i18n";
import { safeInsets } from "./safe-area";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { eventMatches } from "@/lib/keymap";
import { tr } from "@/lib/locale-tag";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import { isUndoSink } from "@/lib/system-undo";

// "note": something to know that is no success (no tick). "busy": something
// still running, until its caller takes it away (components/busy-toast.ts).
export type ToastTone = "info" | "note" | "error" | "undo" | "busy";
export type ToastInput = {
  text: string;
  detail?: string;
  tone?: ToastTone;
  // A button in the toast ("Retry", "Undo"); with `keeps` the message stays
  // when it is pressed.
  action?: { label: string; run: () => void; keeps?: boolean };
  // Milliseconds until it goes (paused while hovered or focused).
  duration?: number;
  // A text to select and copy by hand (components/copy-refused.tsx).
  copy?: string;
  // Stands until it is dealt with ("Not saved"): another message covers it
  // only for as long as that one shows.
  stays?: boolean;
  // About the missing connection: goes once it is back.
  offline?: boolean;
};
type Shown = ToastInput & { id: number; tone: ToastTone };

export const UNDO_MS = 6000;
export const UNDO_COMBO = "Mod+Z";
let current: Shown | null = null;
// The messages that stay, while others cover them: the last one comes back first.
let covered: Shown[] = [];
let serial = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function showToast(input: ToastInput) {
  if (current?.stays) covered = [...covered, current];
  current = { ...input, tone: input.tone || "info", id: ++serial };
  emit();
  return current.id;
}
// Another text in a message that still shows (or is covered by another):
// how far something is. One that was closed stays closed.
export function updateToast(id: number, change: Partial<ToastInput>) {
  covered = covered.map((toast) => (toast.id === id ? { ...toast, ...change } : toast));
  if (current?.id === id) current = { ...current, ...change };
  emit();
}
export function dismissToast(id?: number) {
  covered = covered.filter((toast) => toast.id !== id);
  if (id !== undefined && current?.id !== id) return;
  current = covered.pop() ?? null;
  emit();
}
// "… gelöscht · Rückgängig": undo() takes the change back.
export function showUndo(message: string, undo: () => void | Promise<unknown>) {
  let used = false;
  return showToast({
    text: message,
    tone: "undo",
    duration: UNDO_MS,
    action: {
      label: tr("Rückgängig", "Undo"),
      run: () => {
        if (used) return;
        used = true;
        void undo();
      },
    },
  });
}
// The number of the last toast: callers that show their own confirmation
// only do so when no undo offer appeared meanwhile.
export const toastSerial = () => serial;
export const undoShownSince = (since: number) => serial > since && current?.tone === "undo";
export const currentToast = () => current;
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

// Typing somewhere: Mod+Z belongs to that field.
const typingIn = (el: Element | null) =>
  el instanceof HTMLElement && !isUndoSink(el) && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

// A wide button leaves a longer message a narrow column on phones: the button
// goes below it there (app/globals.css). "Undo" stays beside its message.
const stacks = (toast: Shown) => !!toast.action && toast.action.label.length > 12 && toast.text.length > 24;

// On phones the dialog or menu on top is a sheet at the screen's bottom edge
// (app/mobile-ux.css). One that is closing counts no more.
const openSheet = () =>
  window.matchMedia(SHEET_MEDIA).matches
    ? [...document.querySelectorAll<HTMLElement>(".modal-sheet, .menu-sheet")].filter((sheet) => sheet.offsetHeight && sheet.dataset.state !== "closed").pop()
    : undefined;
const GAP = 8;

export function Toaster() {
  const t = useT();
  const keyHints = useKeyboardHints();
  const toast = useSyncExternalStore(subscribe, currentToast, () => null);
  const ref = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  // Where it is rendered: <body>, or the element shown full screen (the
  // presentation) – the top layer covers everything outside it.
  const [host, setHost] = useState<Element | null>(null);
  useEffect(() => {
    const place = () => setHost(document.fullscreenElement ?? document.body);
    place();
    document.addEventListener("fullscreenchange", place);
    return () => document.removeEventListener("fullscreenchange", place);
  }, []);
  // Over a chat the toast stands above the message field, not on it: the
  // field grows with its text and moves with the keyboard. The same over a
  // sheet, whose last entries it would cover: above the sheet, or at the top
  // of the screen where a tall one leaves no room.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const docked = document.documentElement.classList.contains("keyboard-docked");
      const base = docked ? el.offsetTop : el.offsetTop + el.offsetHeight;
      const own = el.getBoundingClientRect();
      let lift = 0;
      for (const field of document.querySelectorAll("[data-toast-above]")) {
        const box = field.getBoundingClientRect();
        if (box.height && box.left < own.right && box.right > own.left && box.top < base && box.bottom > base - el.offsetHeight) lift = Math.max(lift, base - box.top + GAP);
      }
      const sheet = openSheet();
      if (sheet) {
        // Where it comes to rest while it still rises. offsetTop knows no
        // `translate`, which holds it above the keyboard: there it is placed
        // once more when it has risen (`risen` below).
        const top = docked ? sheet.getBoundingClientRect().top : sheet.offsetTop;
        const highest = (window.visualViewport?.offsetTop ?? 0) + safeInsets().top + GAP;
        lift = Math.max(lift, Math.min(base - top + GAP, base - el.offsetHeight - highest));
        if (!sheets.has(sheet)) {
          sheets.add(sheet);
          watch?.observe(sheet);
          layers?.observe(sheet, { attributes: true, attributeFilter: ["data-state"] });
        }
      }
      el.style.setProperty("--toast-lift", `${Math.round(lift)}px`);
    };
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    // Sheets open, close and change their height while the toast stands.
    const sheets = new Set<HTMLElement>();
    const layers = typeof MutationObserver === "undefined" ? null : new MutationObserver(place);
    layers?.observe(document.body, { childList: true });
    place();
    document.querySelectorAll("[data-toast-above]").forEach((field) => watch?.observe(field));
    const risen = (event: AnimationEvent) => void (sheets.has(event.target as HTMLElement) && place());
    document.addEventListener("animationend", risen);
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    return () => {
      document.removeEventListener("animationend", risen);
      watch?.disconnect();
      layers?.disconnect();
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
    };
  }, [toast, host]);
  // The timer: restarts for each toast, waits while paused.
  useEffect(() => {
    if (!toast || paused || toast.tone === "busy") return;
    const timer = setTimeout(() => dismissToast(toast.id), toast.duration ?? (toast.tone === "error" ? 8000 : 5000));
    return () => clearTimeout(timer);
  }, [toast, paused]);
  useEffect(() => setPaused(false), [toast?.id]);
  // Mod+Z while an undo offer is visible.
  useEffect(() => {
    if (toast?.tone !== "undo" || !toast.action) return;
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !eventMatches(e, UNDO_COMBO, keyHints.mac)) return;
      const focus = document.activeElement;
      if (typingIn(focus) && !ref.current?.contains(focus)) return;
      e.preventDefault();
      e.stopPropagation();
      run(toast);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [toast, keyHints.mac]);
  const run = (shown: Shown) => {
    if (!shown.action?.keeps) return close(shown, shown.action?.run);
    shown.action.run();
    // The button may go with the press: the focus stays in the message.
    ref.current?.querySelector<HTMLElement>(".icon-button")?.focus();
  };
  function close(shown: Shown, then?: () => void) {
    // The focus was on the toast: it goes back to the page instead of the body.
    const hadFocus = ref.current?.contains(document.activeElement);
    dismissToast(shown.id);
    then?.();
    if (hadFocus) document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
  }
  const combo = keyHints.keys(UNDO_COMBO);
  const body = toast && (
    <div
      ref={ref}
      key={toast.id}
      className={`toast toast-${toast.tone}${toast.tone === "error" ? " toast-error" : ""}${stacks(toast) ? " toast-stacks" : ""}`}
      // A finger does not hover: after a tap a phone still has the pointer
      // there, and the toast would stay.
      onPointerEnter={(e) => e.pointerType !== "touch" && window.matchMedia("(hover: hover)").matches && setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setPaused(false);
      }}
    >
      {toast.tone === "error" ? (
        <WarningCircle size={18} weight="fill" aria-hidden="true" />
      ) : toast.tone === "undo" ? (
        <ArrowCounterClockwise size={18} aria-hidden="true" />
      ) : toast.copy !== undefined ? (
        <Copy size={18} aria-hidden="true" />
      ) : toast.tone === "busy" ? (
        <CircleNotch size={18} className="spin" aria-hidden="true" />
      ) : toast.tone === "note" ? (
        <Info size={18} aria-hidden="true" />
      ) : (
        <Check size={18} aria-hidden="true" />
      )}
      {toast.copy !== undefined ? (
        <span className="toast-text">
          <span>{toast.text}</span>
          <CopyByHand text={toast.copy} />
        </span>
      ) : toast.detail ? (
        <span className="toast-text">
          <strong>{toast.text}</strong>
          {/* How far something is changes every second: not read out each time. */}
          <span aria-live={toast.tone === "busy" ? "off" : undefined}>{toast.detail}</span>
        </span>
      ) : (
        <span className="toast-message">{toast.text}</span>
      )}
      {toast.action && (
        <button
          type="button"
          className="toast-action"
          aria-keyshortcuts={toast.tone === "undo" ? (keyHints.mac ? "Meta+Z" : "Control+Z") : undefined}
          onClick={() => run(toast)}
        >
          {toast.action.label}
          {toast.tone === "undo" && combo && (
            <kbd className="toast-kbd" aria-hidden="true">
              {combo}
            </kbd>
          )}
        </button>
      )}
      <button
        type="button"
        className="icon-button"
        aria-label={t("Meldung schließen", "Close message")}
        onClick={() => close(toast)}
      >
        <X size={16} />
      </button>
    </div>
  );
  if (!host) return null;
  return createPortal(
    <>
      <div className="toast-live" role="status" aria-live="polite" aria-atomic="true">
        {toast && toast.tone !== "error" ? body : null}
      </div>
      <div className="toast-live" role="alert" aria-live="assertive" aria-atomic="true">
        {toast && toast.tone === "error" ? body : null}
      </div>
    </>,
    host,
  );
}
