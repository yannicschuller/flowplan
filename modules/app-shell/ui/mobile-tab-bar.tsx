"use client";
// The bottom bar of the workspace on phones (≤ 767 px, CSS): Home, Search,
// New, Inbox and Menu (the drawer with the full page tree). It steps aside
// while the on-screen keyboard is open, so the formatting toolbar that docks
// at the bottom of a document never shares the space with it.
import { htmlElementOf, inputElementOf } from "@/modules/ui/dom-target";
import { Bell, House, List, MagnifyingGlass, Plus, X } from "@phosphor-icons/react";
import { useHydrated } from "@tanstack/react-router";
import { useState } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useT } from "@/modules/i18n/ui/i18n";
import { usePhoneNewAction } from "@/modules/ui/ui/phone-new-action";
import { useNavDrawerShown } from "@/modules/app-shell/nav-drawer";
import { coveredBelow } from "@/modules/documents/keyboard-caret";
import { keyboardViewport, softKeyboardOpen } from "@/modules/app-shell/soft-keyboard";
import { isMobileApp } from "@/modules/mobile/app-zoom";
import { isUndoSink } from "@/modules/ui/system-undo";
import { nextShellHeight, shellViewportApplies } from "@/modules/app-shell/shell-viewport";
import { keyboardMoved, scrollPane, setKeyboardMeasure } from "@/modules/ui/ui/keyboard-area";

const TEXT_INPUT = /^(text|search|email|url|tel|password|number|date|datetime-local|month|time|week)$/;
// Whether a text field has the focus (the on-screen keyboard is up for it).
export function typing() {
  const el = htmlElementOf(document.activeElement);
  if (!el || isUndoSink(el)) return false;
  if (el.isContentEditable || el.tagName === "TEXTAREA") return true;
  const input = inputElementOf(el);
  return !!input && TEXT_INPUT.test(input.type || "text");
}

// The tallest viewport seen at the current width (kept across remounts, so a
// shell that renders while the keyboard is up still knows the full height).
// Measured as soon as the module loads, before any field can have the focus.
const viewport =
  typeof window === "undefined"
    ? keyboardViewport(0, 0)
    : keyboardViewport(window.innerWidth, window.visualViewport?.height ?? window.innerHeight);

// Whether the on-screen keyboard is (very likely) open: on touch screens, the
// visual viewport got clearly shorter than it was at this size, or – where
// browsers do not always resize – a text field has the focus.
//
// While it is open, --keyboard-inset on <html> says how far the keyboard
// reaches into the layout viewport, so what docks at the bottom (the
// formatting toolbar, app/globals.css) sits right above it. Two ways a
// keyboard shows (#120):
// - Safari and the iOS app's WKWebView keep the layout viewport – the box
//   position: fixed refers to – at full height and only shrink the visual
//   viewport: bottom: 0 lies behind the keyboard, the inset lifts it out.
// - A web view the app resizes itself (Android) or a browser that resizes
//   the page: the layout viewport ends at the keyboard, the inset is 0.
// The pane the focused field scrolls in also gets --keyboard-cover on <html>:
// how far the keyboard reaches into that pane, measured against the pane
// itself (#181) – the inset above comes from innerHeight, which iOS 26
// shortens by what it moved the visible area down the page, so there it is
// often 0 while the keyboard covers the end of the pane.
// One shared listener for every component that asks.
let keyboardOpen = false;
const keyboardListeners = new Set<(open: boolean) => void>();
let stopKeyboardWatch: (() => void) | null = null;
function watchKeyboard() {
  const vv = window.visualViewport;
  const root = document.documentElement;
  const coarse = window.matchMedia("(pointer: coarse)");
  const anyCoarse = window.matchMedia("(any-pointer: coarse)");
  const app = isMobileApp(window, navigator.userAgent);
  if (viewport.width !== window.innerWidth) Object.assign(viewport, keyboardViewport(window.innerWidth, vv?.height ?? window.innerHeight));
  let frame = 0;
  let inset = -1;
  let cover = -1;
  let visibleEnd = -1;
  let visibleTop = -1;
  // Safari on iPhone and iPad: the shell's height from the visual viewport
  // instead of 100dvh (modules/app-shell/shell-viewport.ts, #777).
  const followShell =
    !!vv &&
    shellViewportApplies({
      userAgent: navigator.userAgent,
      maxTouchPoints: navigator.maxTouchPoints || 0,
      app,
      standalone: window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true,
    });
  let shell: number | null = null;
  const measure = () => {
    // A rotation or a resized window starts over; only a touch screen has
    // an on-screen keyboard (modules/app-shell/soft-keyboard.ts, #682).
    const open = softKeyboardOpen(viewport, {
      width: window.innerWidth,
      height: vv?.height ?? window.innerHeight,
      coarse: coarse.matches,
      typing: typing(),
      touchApp: app && anyCoarse.matches,
    });
    // What of the layout viewport lies below the visible area. Zoomed in,
    // the two do not line up with the keyboard; the toolbar stays put.
    const below = vv && open && vv.scale < 1.01 ? Math.round(window.innerHeight - vv.offsetTop - vv.height) : 0;
    const next = below > 0 ? below : 0;
    if (next !== inset) {
      inset = next;
      if (next) root.style.setProperty("--keyboard-inset", `${next}px`);
      else root.style.removeProperty("--keyboard-inset");
    }
    // Where the visible area ends, measured from the top. iOS 26 (Safari and
    // the app's web view) resolves bottom: for position: fixed against the
    // full height from before the keyboard while top: follows the visible
    // area – measured on an iPhone (#120): innerHeight 528, visual viewport
    // 384 at 186, a toolbar at bottom: 0 ended up 144 px under the keyboard.
    // So the docked toolbar is placed from the top (app/globals.css,
    // html.keyboard-docked); where both agree (Android, desktop browsers) it
    // lands at the same spot.
    const end = vv && open && vv.scale < 1.01 ? Math.round(vv.offsetTop + vv.height) : 0;
    const pane = vv && end ? scrollPane(document.activeElement) : null;
    const covered = pane ? coveredBelow(pane.getBoundingClientRect().bottom, vv!) : 0;
    let moved = false;
    if (covered !== cover) {
      moved = true;
      cover = covered;
      if (covered) root.style.setProperty("--keyboard-cover", `${covered}px`);
      else root.style.removeProperty("--keyboard-cover");
    }
    // Where the visible area starts in the same frame: what iOS moved it
    // down the page. Anything placed below the status bar while the
    // keyboard is open starts there, not at 0 – a sheet placed from 0 had
    // its top (heading, name) above the screen, under the status bar.
    const start = end ? Math.max(0, Math.round(vv!.offsetTop)) : 0;
    if (end !== visibleEnd || start !== visibleTop) {
      moved = true;
      visibleEnd = end;
      visibleTop = start;
      if (end) {
        root.style.setProperty("--keyboard-visible-top", `${start}px`);
        root.style.setProperty("--keyboard-visible-end", `${end}px`);
        root.classList.add("keyboard-docked");
      } else {
        root.style.removeProperty("--keyboard-visible-top");
        root.style.removeProperty("--keyboard-visible-end");
        root.classList.remove("keyboard-docked");
      }
    }
    if (followShell) {
      const next = nextShellHeight(shell, { height: vv!.height, scale: vv!.scale, keyboardOpen: open });
      if (next === "remove") {
        shell = null;
        root.style.removeProperty("--shell-height");
      } else if (next !== "keep") {
        shell = next.set;
        root.style.setProperty("--shell-height", `${next.set}px`);
      }
    }
    if (open !== keyboardOpen) {
      keyboardOpen = open;
      for (const listener of keyboardListeners) listener(open);
    }
    if (moved && end) keyboardMoved();
  };
  const update = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(measure);
  };
  // iOS reports the keyboard's size late, sometimes only once the animation
  // is over, sometimes not at all after moving the visible area: measure
  // again for about a second after focus and viewport changes.
  let followUps: ReturnType<typeof setTimeout>[] = [];
  const settle = () => {
    update();
    for (const t of followUps) clearTimeout(t);
    followUps = [80, 200, 400, 700, 1100].map((ms) => setTimeout(update, ms));
  };
  vv?.addEventListener("resize", settle);
  // iOS moves the visible area over the page to show the caret.
  vv?.addEventListener("scroll", settle);
  window.addEventListener("resize", update);
  window.addEventListener("orientationchange", update);
  document.addEventListener("focusin", settle);
  document.addEventListener("focusout", settle);
  measure();
  setKeyboardMeasure(measure);
  return () => {
    setKeyboardMeasure(null);
    cancelAnimationFrame(frame);
    for (const t of followUps) clearTimeout(t);
    vv?.removeEventListener("resize", settle);
    vv?.removeEventListener("scroll", settle);
    window.removeEventListener("resize", update);
    window.removeEventListener("orientationchange", update);
    document.removeEventListener("focusin", settle);
    document.removeEventListener("focusout", settle);
    root.style.removeProperty("--keyboard-inset");
    root.style.removeProperty("--keyboard-visible-top");
    root.style.removeProperty("--keyboard-visible-end");
    root.style.removeProperty("--keyboard-cover");
    root.style.removeProperty("--shell-height");
    root.classList.remove("keyboard-docked");
    keyboardOpen = false;
  };
}
export function useSoftKeyboard() {
  const [open, setOpen] = useState(false);
  useSubscription(() => {
    keyboardListeners.add(setOpen);
    if (!stopKeyboardWatch) stopKeyboardWatch = watchKeyboard();
    setOpen(keyboardOpen);
    return () => {
      keyboardListeners.delete(setOpen);
      if (!keyboardListeners.size && stopKeyboardWatch) {
        stopKeyboardWatch();
        stopKeyboardWatch = null;
      }
    };
  }, []);
  return open;
}

// The workspace scrolls its panes (.main-scroll, the sidebar, dialogs), never
// the document: html.shell-document (app/globals.css) turns the document's
// scrolling and rubber band off. iOS still moves the document for the
// keyboard and does not always move it back when the keyboard closes: the
// layout then sits too high, with empty space above the tab bar. Once no
// field has the focus any more, the document goes back to the top.
export function useShellDocument() {
  useSubscription(() => {
    const root = document.documentElement;
    root.classList.add("shell-document");
    let frame = 0;
    const settle = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // While typing, iOS keeps the caret above the keyboard this way.
        if (typing()) return;
        if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
      });
    };
    const vv = window.visualViewport;
    window.addEventListener("scroll", settle, { passive: true });
    vv?.addEventListener("resize", settle);
    document.addEventListener("focusout", settle);
    settle();
    return () => {
      cancelAnimationFrame(frame);
      root.classList.remove("shell-document");
      window.removeEventListener("scroll", settle);
      vv?.removeEventListener("resize", settle);
      document.removeEventListener("focusout", settle);
    };
  }, []);
}

const FIELD = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";
const SCROLLS = /^(auto|scroll|overlay)$/;
// Whether an element from `from` up to `stop` scrolls along the axis.
function scrollerAlong(from: Element | null, stop: Element, axis: "x" | "y") {
  for (let el = from; el; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (axis === "y" ? SCROLLS.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1 : SCROLLS.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1)
      return true;
    if (el === stop) break;
  }
  return false;
}
// Fixed chrome (the tab bar, the top bar): a swipe that starts on it moves
// nothing. Without this, iOS hands the swipe to the document, which
// rubber-bands under the fixed bars – the content slides up behind the
// status bar and leaves an empty gap above the tab bar – and touch-action
// alone is not honoured there in every iOS web view. A row inside the chrome
// that scrolls along the swipe keeps it, fields keep theirs (caret, text
// selection) and two fingers (zoom) are left alone. Used as a ref callback;
// React calls the returned cleanup when the element goes.
export function guardChromeTouches(el: HTMLElement | null) {
  if (!el) return;
  let start: { x: number; y: number } | null = null;
  let block: boolean | null = null;
  const down = (e: TouchEvent) => {
    const touch = e.touches.length === 1 ? e.touches[0] : null;
    start = touch && { x: touch.clientX, y: touch.clientY };
    block = null;
  };
  const move = (e: TouchEvent) => {
    if (!e.cancelable || !start || e.touches.length !== 1) return;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest(FIELD)) return;
    if (block === null) {
      const dx = e.touches[0].clientX - start.x;
      const dy = e.touches[0].clientY - start.y;
      if (!dx && !dy) return;
      block = !scrollerAlong(target, el, Math.abs(dx) > Math.abs(dy) ? "x" : "y");
    }
    if (block) e.preventDefault();
  };
  el.addEventListener("touchstart", down, { passive: true });
  el.addEventListener("touchmove", move, { passive: false });
  return () => {
    el.removeEventListener("touchstart", down);
    el.removeEventListener("touchmove", move);
  };
}

export function MobileTabBar({
  active,
  unread,
  hidden,
  onHome,
  onSearch,
  onNew,
  onInbox,
  onMenu,
  newTasks = 0,
  mailUnread = 0,
}: {
  active: "home" | "inbox" | null;
  unread: number;
  // Tasks given to the person since they last opened My tasks (#208): a
  // badge on "Navigation", where My tasks is.
  newTasks?: number;
  // Unread mail in the inboxes (docs/specs/mail.md): the Mail tab is in the
  // drawer too, so its count joins the badge on "Navigation".
  mailUnread?: number;
  hidden: boolean;
  onHome: () => void;
  onSearch: (restoreFocus: () => void) => void;
  // Missing when the reader may not create pages here.
  onNew?: () => void;
  onInbox: () => void;
  onMenu: () => void;
}) {
  const t = useT();
  const hydrated = useHydrated();
  // Taps need not focus the trigger. When the palette closes, the keyboard
  // can still be hiding the bar, so wait until the button can take focus.
  const [searchTrigger, setSearchTrigger] = useState<HTMLButtonElement | null>(null);
  useLayoutSync(() => {
    if (!searchTrigger || hidden) return;
    setSearchTrigger(null);
    if (document.activeElement === document.body) searchTrigger.focus({ preventScroll: true });
  }, [searchTrigger, hidden]);
  // "Navigation" turns into "×" with the drawer's first frame (#1314),
  // not once the whole app has rendered it open; open, no other tab is
  // the current one.
  const menuOpen = useNavDrawerShown();
  const current = menuOpen ? null : active;
  // On a database the "+" makes a record (#1606); with the navigation open
  // over it, a page as everywhere.
  const newRecord = usePhoneNewAction();
  const record = menuOpen ? null : newRecord;
  const unreadLabel =
    unread > 0
      ? t(`Posteingang, ${unread} ungelesen`, `Inbox, ${unread} unread`)
      : t("Posteingang", "Inbox");
  return (
    <nav
      className="mobile-tab-bar"
      ref={guardChromeTouches}
      aria-label={t("Schnellnavigation", "Quick navigation")}
      // Hidden, it slides down out of view (app/globals.css, #777) instead
      // of vanishing in one frame; meanwhile and after, nothing in it takes
      // a tap, the focus or the screen reader's attention.
      data-hidden={hidden ? "" : undefined}
      inert={hidden || !hydrated}
      aria-hidden={hidden || undefined}
    >
      <button
        type="button"
        className="mobile-tab"
        aria-current={current === "home" ? "page" : undefined}
        onClick={onHome}
      >
        <House size={22} weight={current === "home" ? "fill" : "regular"} aria-hidden="true" />
        <span>{t("Startseite", "Home")}</span>
      </button>
      <button
        type="button"
        className="mobile-tab"
        aria-haspopup="dialog"
        onClick={(event) => {
          const trigger = event.currentTarget;
          onSearch(() => setSearchTrigger(trigger));
        }}
      >
        <MagnifyingGlass size={22} aria-hidden="true" />
        <span>{t("Suchen", "Search")}</span>
      </button>
      <button
        type="button"
        className="mobile-tab mobile-tab-new"
        onClick={record ? record.run : onNew}
        disabled={!record && !onNew}
        // Only the round "+" shows (#297), so the name is given here.
        aria-label={record ? t("Neuer Eintrag", "New record") : t("Neue Seite", "New page")}
        title={record ? t("Neuer Eintrag", "New record") : onNew ? t("Neue Seite", "New page") : t("Du kannst hier keine Seiten erstellen.", "You cannot create pages here.")}
      >
        <span className="mobile-tab-new-icon" aria-hidden="true">
          <Plus size={24} weight="bold" />
        </span>
      </button>
      <button
        type="button"
        className="mobile-tab"
        aria-current={current === "inbox" ? "page" : undefined}
        onClick={onInbox}
      >
        {/* The name as text, not as an aria-label: the badge stands before
            the word, which no label could repeat in that order (WCAG 2.5.3). */}
        <span className="sr-only">{unreadLabel}</span>
        <span className="mobile-tab-icon" aria-hidden="true">
          <Bell size={22} weight={current === "inbox" ? "fill" : "regular"} />
          {unread > 0 && <span className="mobile-tab-badge">{unread > 99 ? "99+" : unread}</span>}
        </span>
        {/* One line of about 70 px: languages whose inbox has a long name
            use its short word here (#1574). */}
        <span aria-hidden="true">{t("Posteingang", "Inbox||tab bar")}</span>
      </button>
      <button
        type="button"
        className="mobile-tab"
        aria-expanded={menuOpen}
        onClick={onMenu}
      >
        <span className="sr-only">
          {menuOpen
            ? t("Navigation schließen", "Close navigation")
            : [
                t("Navigation öffnen", "Open navigation"),
                newTasks > 0 ? t(`${newTasks} neue Aufgaben`, `${newTasks} new tasks`) : "",
                mailUnread > 0 ? t(`${mailUnread} ungelesene Mails`, `${mailUnread} unread mails`) : "",
              ]
                .filter(Boolean)
                .join(", ")}
        </span>
        <span className="mobile-tab-icon" aria-hidden="true">
          {menuOpen ? <X size={22} /> : <List size={22} />}
          {newTasks + mailUnread > 0 && !menuOpen && <span className="mobile-tab-badge">{newTasks + mailUnread > 99 ? "99+" : newTasks + mailUnread}</span>}
        </span>
        <span aria-hidden="true">{t("Navigation", "Navigation")}</span>
      </button>
    </nav>
  );
}
