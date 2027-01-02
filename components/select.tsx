"use client";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { safeInsets } from "./safe-area";
import { escapeForLayer, layerHost } from "./layer-host";
import { fullscreenElement } from "@/lib/fullscreen";
import { scrollSnapshot, useFollowScroll, type ScrollSnapshot } from "@/lib/scroll-follow";
import { typedIndex } from "@/lib/menu-keys";
import { CaretDown, Check } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { useBackLayer } from "./use-back-layer";

type Choice = {
  value: string;
  label: string;
  disabled: boolean;
  group?: string;
  // <option data-font="…">: shown in that typeface (the font choices of a
  // workspace's look, #196).
  font?: string;
};
// Whether `el` or a box around it is the containing block of its fixed
// children (transform, scale, filter … – CSS Positioned Layout, "fixed").
function holdsFixed(el: HTMLElement) {
  for (let node: HTMLElement | null = el; node && node !== document.documentElement; node = node.parentElement) {
    const s = getComputedStyle(node);
    if (
      (s.transform && s.transform !== "none") ||
      (s.translate && s.translate !== "none") ||
      (s.scale && s.scale !== "none") ||
      (s.rotate && s.rotate !== "none") ||
      (s.filter && s.filter !== "none") ||
      (s.backdropFilter && s.backdropFilter !== "none") ||
      (s.perspective && s.perspective !== "none") ||
      /transform|filter|perspective/.test(s.willChange || "") ||
      /paint|layout|strict|content/.test(s.contain || "") ||
      (s.containerType && s.containerType !== "normal")
    )
      return true;
  }
  return false;
}
// Where a list under (or above) `anchor` goes: the host it is rendered
// into and its position there (also components/option-picker.tsx).
export type ListPlacement = {
  host: HTMLElement;
  top: number;
  left: number;
  width: number;
  up: boolean;
  fixed: boolean;
  // The room on that side, to the edge of what is visible.
  room: number;
  // The containers around the anchor when it was measured: the list moves
  // with them from there in the same frame (#1189, lib/scroll-follow.ts);
  // the scroll listeners place it again.
  scroll: ScrollSnapshot;
};
// What of the window is visible, top to end, in client coordinates. On a
// touch screen the on-screen keyboard counts: iOS (Safari and the app's
// WKWebView) keeps the layout at full height and only shortens the visual
// viewport, which it may move down the page – and iOS 26 shortens
// innerHeight by that move as well (lib/keyboard-caret.ts, measured for
// #120), so innerHeight says neither where the visible area ends nor how
// much lies below a field (#625: a record's options opened above the
// search, out of the screen, with the room below left empty). With a mouse
// (or zoomed in) the window as before.
export function visibleArea(): { top: number; end: number } {
  const vv = window.visualViewport;
  if (vv && vv.scale < 1.01 && window.matchMedia("(pointer: coarse)").matches)
    return { top: Math.max(0, vv.offsetTop), end: vv.offsetTop + vv.height };
  return { top: 0, end: window.innerHeight };
}
export function listPlacement(el: HTMLElement): ListPlacement {
  const rect = el.getBoundingClientRect();
  // Inside dialogs the list stays in the dialog's DOM, so it remains
  // usable (focus trap, outside clicks). It is placed against the window
  // (position: fixed, .fp-select-list.fixed) and not inside the dialog's
  // scroll area: there a list reaching below the dialog's edge made the
  // dialog scroll and showed a scrollbar while it was open, and the list
  // was cut off at the dialog's bottom (#219). Where the dialog (or a box
  // around it) would hold fixed children itself – a transform, as in
  // popovers or while a dialog opens – it stays placed inside the host.
  // In the browser's full screen (a call) nothing outside of it shows.
  const layer = layerHost(el);
  const full = layer === document.body ? fullscreenElement() : null;
  const host = full instanceof HTMLElement && full !== document.documentElement && full.contains(el) ? full : layer;
  const fixed = host !== document.body && !holdsFixed(host);
  const base = fixed
    ? { top: 0, left: 0 }
    : host === document.body
      ? { top: -window.scrollY, left: -window.scrollX }
      : (() => {
          const r = host.getBoundingClientRect();
          return {
            top: r.top + host.clientTop - host.scrollTop,
            left: r.left + host.clientLeft - host.scrollLeft,
          };
        })();
  // The room above and below, without the status bar and home indicator.
  const safe = safeInsets();
  const view = visibleArea();
  const below = view.end - safe.bottom - rect.bottom;
  const above = rect.top - view.top - safe.top;
  const up = below < 240 && above > below;
  return {
    host,
    top: (up ? rect.top - 4 : rect.bottom + 4) - base.top,
    left: rect.left - base.left,
    width: rect.width,
    up,
    fixed,
    room: Math.max(0, (up ? above : below) - 8),
    scroll: scrollSnapshot(el),
  };
}
// A choice that a question refused goes back at once, not only after GRACE
// below. The event does not bubble: the shown label follows it (#745), the
// owner's onChange hears nothing.
export function putBack(select: HTMLSelectElement, value: string) {
  select.value = value;
  select.dispatchEvent(new Event("change"));
}
// Drop-in replacement for <select> with a styled list. The native element
// stays in place (invisible) as the form control: it keeps the value,
// labels, forms and keyboard focus; the list only sets its value and fires
// the usual change event.
//
// The native element itself is uncontrolled; a `value` is written to it
// here, but not while it has the focus. React writes a controlled value back
// on every render, and iOS hands over the choice from its picker only when
// the picker closes: a render in between (the picker shrinks the visible
// area, the app shell renders again) put the old value back, and the choice
// was lost – in record properties, filters, every select on the iPhone.
export function Select({
  className = "",
  style,
  ref,
  onKeyDown,
  value,
  defaultValue,
  onChange,
  autoOpen = false,
  ...props
}: ComponentProps<"select"> & {
  // Opens its list as soon as it is shown: a row just added (a date's
  // reminder in a record, #2080).
  autoOpen?: boolean;
}) {
  const t = useT();
  const native = useRef<HTMLSelectElement | null>(null),
    list = useRef<HTMLDivElement | null>(null),
    wrapper = useRef<HTMLSpanElement | null>(null);
  const [open, setOpen] = useState(false),
    [choices, setChoices] = useState<Choice[]>([]),
    [active, setActive] = useState(0),
    [label, setLabel] = useState(""),
    [labelFont, setLabelFont] = useState<string | undefined>(undefined),
    [place, setPlace] = useState<ListPlacement | null>(null);
  const setRefs = useCallback(
    (node: HTMLSelectElement | null) => {
      native.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );
  // Letters typed into the open list, until a pause (lib/menu-keys.ts).
  const typed = useRef({ text: "", at: 0 });
  // What screen readers hear while the list is open: the list is drawn and
  // the native element keeps its value until one chooses. One region for the
  // whole time, its text replaced, so quick key presses don't queue up.
  const spoken = useRef<HTMLSpanElement | null>(null),
    opened = useRef(false);
  // A mouse press the styled list handles, until its click (#1021).
  const mousePress = useRef(false);
  const latest = useRef(value);
  latest.current = value;
  const syncLabel = useCallback(() => {
    const el = native.current;
    const option = el?.options[el.selectedIndex];
    setLabel(option ? option.label || option.text : "");
    setLabelFont(option?.dataset.font || undefined);
  }, []);
  // When the person last chose: owners that save first (a request, then
  // the new value) get a moment before a choice they did not take goes back.
  const chosenAt = useRef(0);
  const GRACE = 2500;
  // The given value onto the native element (when there is one).
  const apply = useCallback(
    (force = false) => {
      const el = native.current;
      if (!el || latest.current === undefined || latest.current === null)
        return;
      if (!force && Date.now() - chosenAt.current < GRACE) return;
      const next = String(latest.current);
      if (el.value !== next) {
        el.value = next;
        syncLabel();
      }
    },
    [syncLabel],
  );
  // After every render – except while a choice is being made. A new value is
  // shown even then: saved after a question that was read for longer than
  // GRACE, it finds the old one back in place and the focus here again.
  const given = useRef(value);
  useLayoutEffect(() => {
    const changed = given.current !== value;
    given.current = value;
    if (changed || document.activeElement !== native.current) apply();
  });
  const graceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(graceTimer.current), []);
  const read = useCallback(() => {
    const el = native.current;
    if (!el) return [];
    return [...el.options].map((o) => ({
      value: o.value,
      label: o.label || o.text,
      disabled: o.disabled,
      font: o.dataset.font || undefined,
      group:
        o.parentElement instanceof HTMLOptGroupElement
          ? o.parentElement.label
          : undefined,
    }));
  }, []);
  // The shown text follows the native value (controlled or not).
  useLayoutEffect(() => {
    const el = native.current;
    if (!el) return;
    const sync = () => {
      const option = el.options[el.selectedIndex];
      setLabel(option ? option.label || option.text : "");
    setLabelFont(option?.dataset.font || undefined);
    };
    sync();
    el.addEventListener("change", sync);
    const observer = new MutationObserver(sync);
    observer.observe(el, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      el.removeEventListener("change", sync);
      observer.disconnect();
    };
  });
  useFollowScroll(list, open ? place?.scroll : null);
  const place_ = useCallback(() => {
    const el = wrapper.current;
    if (el) setPlace(listPlacement(el));
  }, []);
  const show = useCallback(() => {
    const el = native.current;
    if (!el || el.disabled) return;
    const next = read();
    setChoices(next);
    setActive(Math.max(0, el.selectedIndex));
    place_();
    opened.current = true;
    typed.current.text = "";
    setOpen(true);
    el.focus({ preventScroll: true });
  }, [read, place_]);
  // A frame later: the panel it was added from has closed by then.
  useEffect(() => {
    if (!autoOpen) return;
    const frame = requestAnimationFrame(show);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const choose = useCallback((index: number) => {
    const el = native.current,
      choice = el?.options[index];
    setOpen(false);
    if (!el || !choice || choice.disabled) return;
    el.focus({ preventScroll: true });
    if (el.selectedIndex === index) return;
    el.selectedIndex = index;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, []);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (
        !wrapper.current?.contains(e.target as Node) &&
        !list.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    const reposition = (e: Event) => {
      if (list.current?.contains(e.target as Node)) return;
      place_();
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", place_);
    window.addEventListener("scroll", reposition, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", place_);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open, place_]);
  useEffect(() => {
    if (open)
      list.current
        ?.querySelector<HTMLElement>(`[data-index="${active}"]`)
        ?.scrollIntoView({ block: "nearest" });
  }, [open, active]);
  useEffect(() => {
    const choice = open ? choices[active] : undefined;
    if (!choice) return;
    // After a moment: a region speaks only what changes once it is there.
    const timer = setTimeout(() => {
      if (!spoken.current) return;
      spoken.current.textContent = opened.current ? t(`${choice.label}, ${active + 1} von ${choices.length}`, `${choice.label}, ${active + 1} of ${choices.length}`) : choice.label;
      opened.current = false;
    }, 50);
    return () => clearTimeout(timer);
  }, [open, active, choices, t]);
  useBackLayer(open, () => setOpen(false));
  const step = (from: number, delta: number) => {
    const all = read();
    for (let i = from + delta; i >= 0 && i < all.length; i += delta)
      if (!all[i].disabled) return i;
    return from;
  };
  const keyDown = (e: KeyboardEvent<HTMLSelectElement>) => {
    onKeyDown?.(e);
    // Inside a dialog, Escape comes marked for the innermost layer: the
    // open list.
    const forList = open && e.key === "Escape" && escapeForLayer(e.nativeEvent);
    if (e.defaultPrevented && !forList) return;
    if (!open) {
      if ([" ", "Enter", "ArrowDown", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        show();
      }
      return;
    }
    const typing = !!typed.current.text && Date.now() - typed.current.at < 800;
    if (e.key === "Escape" || e.key === "Tab") {
      if (e.key === "Escape") e.preventDefault();
      if (forList) e.stopPropagation();
      setOpen(false);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      typed.current.text = "";
      setActive((a) => step(a, e.key === "ArrowDown" ? 1 : -1));
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      typed.current.text = "";
      setActive(e.key === "Home" ? step(-1, 1) : step(choices.length, -1));
    } else if (e.key === "Enter" || (e.key === " " && !typing)) {
      e.preventDefault();
      choose(active);
    } else if (e.key.length === 1 && (e.altKey || !(e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      typed.current = { text: (typing ? typed.current.text : "") + e.key, at: Date.now() };
      const next = typedIndex(typed.current.text, active, choices.map((c) => (c.disabled ? null : c.label)));
      if (next !== null) setActive(next);
    }
  };
  return (
    <span
      ref={wrapper}
      className={`fp-select${props.disabled ? " disabled" : ""}${open ? " open" : ""} ${className}`}
      style={style}
      aria-disabled={props.disabled || undefined}
      // Escape closes the open list, not the dialog around it
      // (components/layer-host.ts).
      data-layer={open ? "" : undefined}
      onPointerDown={(e) => {
        // Events from the list arrive here through the portal.
        if (e.button !== 0 || list.current?.contains(e.target as Node)) return;
        // Touch: the system picker opens anyway (iOS, Android); showing the
        // styled list as well would open two lists at once.
        if (e.pointerType === "touch" || e.pointerType === "pen") {
          // Phones tap the native select itself (see globals.css); on touch
          // screens with a mouse as main pointer it is not hit directly.
          const el = native.current;
          if (el && e.target !== el && !el.disabled)
            try {
              el.showPicker();
            } catch {
              el.focus();
            }
          return;
        }
        e.preventDefault();
        mousePress.current = true;
        if (open) setOpen(false);
        else show();
      }}
      // The rest of that mouse press must not reach the native select
      // (#1021): the wrapper sits in a <label> almost everywhere, and the
      // label passes the click on to the select (Chromium even after the
      // press was cancelled above) – a browser that opens its picker on
      // that click, or on the mouse down, showed both lists at once.
      onMouseDown={(e) => {
        if (mousePress.current && !list.current?.contains(e.target as Node)) e.preventDefault();
      }}
      onClick={(e) => {
        if (!mousePress.current) return;
        mousePress.current = false;
        if (!list.current?.contains(e.target as Node)) e.preventDefault();
      }}
    >
      <select
        {...props}
        defaultValue={value ?? defaultValue}
        ref={setRefs}
        className="fp-select-native"
        onKeyDown={keyDown}
        onChange={(e) => {
          chosenAt.current = Date.now();
          onChange?.(e);
          // A choice the owner did not take (its value stayed) goes back.
          clearTimeout(graceTimer.current);
          graceTimer.current = setTimeout(() => apply(true), GRACE);
        }}
        onBlur={(e) => {
          props.onBlur?.(e);
          apply();
          if (!list.current?.contains(e.relatedTarget as Node)) setOpen(false);
        }}
      />
      <span className="fp-select-value" aria-hidden="true" style={labelFont ? { fontFamily: labelFont } : undefined}>
        {label || " "}
      </span>
      <CaretDown className="fp-select-caret" size={13} aria-hidden="true" />
      {open &&
        place &&
        createPortal(
          <>
            <span ref={spoken} className="sr-only" aria-live="polite" />
            <div
              ref={list}
              className={`fp-select-list${place.up ? " up" : ""}${place.fixed ? " fixed" : ""}`}
              style={{
                top: place.top,
                left: place.left,
                minWidth: place.width,
                ["--select-room" as string]: `${Math.max(120, place.room)}px`,
              }}
              aria-hidden="true"
              onPointerDown={(e) => e.preventDefault()}
            >
              {choices.map((c, i) => (
                <div key={`${i}:${c.value}`}>
                  {c.group && c.group !== choices[i - 1]?.group && (
                    <div className="fp-select-group">{c.group}</div>
                  )}
                  <div
                    data-index={i}
                    className={`fp-select-option${i === active ? " active" : ""}${c.disabled ? " disabled" : ""}${native.current?.selectedIndex === i ? " selected" : ""}`}
                    // Moved, not only there: a list opened by key under the resting mouse keeps its entry.
                    onPointerMove={(e) => e.pointerType === "mouse" && !c.disabled && setActive(i)}
                    onClick={() => choose(i)}
                  >
                    <span style={c.font ? { fontFamily: c.font } : undefined}>{c.label || " "}</span>
                    {native.current?.selectedIndex === i && <Check size={14} />}
                  </div>
                </div>
              ))}
            </div>
          </>,
          place.host,
        )}
    </span>
  );
}
