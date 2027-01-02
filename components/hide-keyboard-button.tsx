"use client";
// "Tastatur ausblenden" for every text field on a touch phone (#120): titles
// of pages, databases and records, tags and properties, the new-page dialog,
// search fields, comments … A document's (or a record's) docked formatting
// toolbar has the same button at its end; while that one is on screen this
// one stays away, so there are never two. Rendered once, into <body>, above
// the dialogs; placed from the top like the docked toolbar (app/globals.css,
// .hide-keyboard-fab – iOS 26 places bottom: against the height from before
// the keyboard).
import { CaretDown, Keyboard } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "./i18n";
import { closeKeyboard } from "./close-keyboard";
import { typing, useSoftKeyboard } from "./mobile-tab-bar";
import { TOUCH_PHONE_MEDIA } from "@/lib/phone-media";
import { KEYBOARD_SHEETS, sheetReachesFab } from "@/lib/keyboard-fab";

const TOUCH_PHONE = TOUCH_PHONE_MEDIA;
// The strip a dialog or sheet keeps free for the button (app/globals.css,
// html.hide-keyboard-fab-shown .modal; app/mobile-ux.css and
// app/comment-margin.css for the other sheets).
const STRIP = 56;
// A keyboard that closes needs a moment, and iOS reports it late.
const STUCK_MS = 1500;

// Whether a docked toolbar's own "Hide keyboard" is on screen and not under
// a dialog (what lies on top at its centre, this button aside, is it).
function toolbarButtonShown(fab: Element | null) {
  for (const button of document.querySelectorAll<HTMLElement>(".editor-hide-keyboard")) {
    const box = button.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) continue;
    const top = document.elementsFromPoint(x, y).find((el) => !fab?.contains(el));
    if (top && button.contains(top)) return true;
  }
  return false;
}

// `stuck`: the keyboard is still there long after the last field lost the
// focus (#2133). No toolbar shows then, so this is the only way to close it.
function wanted(fab: Element | null, stuck: boolean) {
  if (!window.matchMedia(TOUCH_PHONE).matches) return false;
  // Zoomed in with two fingers the window is shorter too, without a keyboard.
  if (!typing()) return stuck && (window.visualViewport?.scale ?? 1) < 1.01 && !toolbarButtonShown(fab);
  const el = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
  if (el && "readOnly" in el && el.readOnly) return false;
  return !toolbarButtonShown(fab);
}

// Scrolls only the sheet's own scrolling part so the focused field's form
// ends above the strip: scrollIntoView would also scroll the page behind
// the sheet (the passage a comment's sheet keeps in sight).
function revealInSheet(active: HTMLElement) {
  const sheet = active.closest<HTMLElement>(KEYBOARD_SHEETS);
  if (!sheet) return;
  const form = active.closest("form");
  let scroller: HTMLElement | null = active.parentElement;
  while (scroller && scroller !== sheet && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
  if (!scroller) return;
  const box = scroller.getBoundingClientRect();
  const style = getComputedStyle(scroller);
  const start = box.top + (parseFloat(style.paddingTop) || 0);
  const end = box.bottom - (parseFloat(style.paddingBottom) || 0);
  // The whole form (a reply with its send button) when it fits; else only
  // the field – a long form (the new-page dialog) keeps its top in view.
  const formBox = form && scroller.contains(form) ? form.getBoundingClientRect() : null;
  const target = formBox && formBox.height <= end - start ? formBox : active.getBoundingClientRect();
  const over = target.bottom - end;
  if (over > 0) scroller.scrollTop += Math.min(over, Math.max(0, target.top - start));
}

export function HideKeyboardButton() {
  const t = useT();
  const keyboardOpen = useSoftKeyboard();
  const [shown, setShown] = useState(false);
  const [fab, setFab] = useState<HTMLButtonElement | null>(null);
  // When the focus last moved (kept while the button comes and goes).
  const moved = useRef(0);
  // The tap must not move the focus first (that would keep the keyboard up
  // or open it for another field), and an open dialog must not take it for
  // a tap outside and close (Radix listens on the document).
  useEffect(() => {
    if (!fab) return;
    const hold = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    fab.addEventListener("pointerdown", hold);
    fab.addEventListener("mousedown", hold);
    return () => {
      fab.removeEventListener("pointerdown", hold);
      fab.removeEventListener("mousedown", hold);
    };
  }, [fab]);
  useEffect(() => {
    if (keyboardOpen) moved.current = Date.now();
  }, [keyboardOpen]);
  useEffect(() => {
    if (!keyboardOpen) {
      setShown(false);
      return;
    }
    // Checked again after focus and viewport changes, once React has drawn
    // (or removed) a toolbar's button.
    let frame = 0;
    let timers: ReturnType<typeof setTimeout>[] = [];
    const check = () => setShown(wanted(fab, Date.now() - moved.current >= STUCK_MS));
    const later = () => {
      cancelAnimationFrame(frame);
      for (const timer of timers) clearTimeout(timer);
      frame = requestAnimationFrame(check);
      timers = [120, 400, STUCK_MS + 50].map((ms) => setTimeout(check, ms));
    };
    const focusMoved = () => {
      moved.current = Date.now();
      later();
    };
    const vv = window.visualViewport;
    document.addEventListener("focusin", focusMoved);
    document.addEventListener("focusout", focusMoved);
    vv?.addEventListener("resize", later);
    vv?.addEventListener("scroll", later);
    later();
    return () => {
      cancelAnimationFrame(frame);
      for (const timer of timers) clearTimeout(timer);
      document.removeEventListener("focusin", focusMoved);
      document.removeEventListener("focusout", focusMoved);
      vv?.removeEventListener("resize", later);
      vv?.removeEventListener("scroll", later);
    };
  }, [keyboardOpen, fab]);
  // While it shows, an open dialog that reaches down to it keeps a strip
  // free at its end: its buttons at the bottom right sat right where this
  // button is. A dialog well above it keeps its own height (design review:
  // the footnote dialog had a large empty strip at its end).
  const visible = keyboardOpen && shown;
  useEffect(() => {
    if (!visible || !fab) return;
    const root = document.documentElement;
    let frame = 0;
    let reveals: ReturnType<typeof setTimeout>[] = [];
    // `reveal`: after the viewport changed (the keyboard came up, the sheet
    // got shorter), the focused field's form comes back into view above
    // the strip – again a moment later, once the sheet has its new height.
    // Not on the periodic check, so scrolling the thread while typing stays.
    const check = (reveal = false) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Every sheet, not only dialogs (#1354): a comment's reply, a menu.
        const bottoms = [...document.querySelectorAll<HTMLElement>(KEYBOARD_SHEETS)].map((el) => {
          const box = el.getBoundingClientRect();
          return box.width && box.height ? box.bottom : null;
        });
        const top = fab.getBoundingClientRect().top;
        const before = root.classList.contains("hide-keyboard-fab-shown");
        const reaches = sheetReachesFab(bottoms, top, before, STRIP);
        root.classList.toggle("hide-keyboard-fab-shown", reaches);
        if (reaches && (reveal || !before)) {
          const active = document.activeElement;
          if (!(active instanceof HTMLElement) || active === document.body) return;
          for (const timer of reveals) clearTimeout(timer);
          requestAnimationFrame(() => revealInSheet(active));
          reveals = [150, 450].map((ms) => setTimeout(() => revealInSheet(active), ms));
        }
      });
    };
    const resized = () => check(true);
    check(true);
    const observer = new MutationObserver(() => check());
    observer.observe(document.body, { childList: true });
    const vv = window.visualViewport;
    vv?.addEventListener("resize", resized);
    window.addEventListener("resize", resized);
    const timer = setInterval(() => check(), 500);
    return () => {
      cancelAnimationFrame(frame);
      clearInterval(timer);
      for (const pending of reveals) clearTimeout(pending);
      observer.disconnect();
      vv?.removeEventListener("resize", resized);
      window.removeEventListener("resize", resized);
      root.classList.remove("hide-keyboard-fab-shown");
    };
  }, [visible, fab]);
  if (!visible || typeof document === "undefined") return null;
  const label = t("Tastatur ausblenden", "Hide keyboard");
  return createPortal(
    <button
      type="button"
      ref={setFab}
      className="hide-keyboard-fab"
      title={label}
      aria-label={label}
      onClick={() => {
        moved.current = Date.now();
        closeKeyboard();
        setShown(false);
      }}
    >
      <span className="editor-hide-keyboard-icon" aria-hidden="true">
        <Keyboard />
        <CaretDown weight="bold" />
      </span>
    </button>,
    document.body,
  );
}
