"use client";
// Writing without distraction: sidebar and page chrome fade away, a small
// bar counts words towards an optional goal (kept per page on this device).
import { useT } from "./i18n";
import { NumberInput } from "./number-field";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "@phosphor-icons/react";
import { announce } from "@/lib/announce";
import { countWords, openWords } from "@/lib/word-count";

// Menus, popovers and dialogs that take Escape themselves: closing one of
// them leaves focus mode on (#709).
const LAYERS = '[role="menu"], [role="listbox"], [role="dialog"], [data-radix-popper-content-wrapper], .text-menu, .slash-menu, [data-layer]';
const layerOpen = () => [...document.querySelectorAll(LAYERS)].some((el) => el.getClientRects().length > 0);

export function FocusBar({
  pageId,
  html,
  onClose,
}: {
  pageId: string;
  html: () => string;
  onClose: () => void;
}) {
  const t = useT();
  const key = `flowplan:word-goal:${pageId}`;
  // The editor counts its own text; until it is there the page's is read.
  const count = useCallback(() => openWords(pageId) ?? countWords(html()), [pageId, html]);
  const [words, setWords] = useState(count);
  const [start] = useState(words);
  const [goal, setGoal] = useState<number>(() => {
    try {
      return Number(localStorage.getItem(key)) || 0;
    } catch {
      return 0;
    }
  });
  const bar = useRef<HTMLDivElement>(null);
  // Said once, when writing reaches the goal: the bar itself is no live
  // region, its numbers change with every pause.
  const counted = useRef(words);
  useEffect(() => {
    if (goal && counted.current < goal && words >= goal) announce(t("Ziel erreicht 🎉", "Goal reached 🎉"));
    counted.current = words;
  }, [words, goal, t]);
  // The bar goes with its focused button or field: the page has the focus then.
  const keepPlace = () => {
    if (bar.current?.contains(document.activeElement)) document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const timer = setInterval(() => setWords(count()), 800);
    // Whether a layer was open when Escape was pressed: seen first (window,
    // capture), before the layer closes and is gone from the page.
    let layered = false;
    const before = (event: KeyboardEvent) => {
      if (event.key === "Escape") layered = layerOpen();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as Element | null;
      // Not event.defaultPrevented: the editor takes every Escape (it
      // chooses the block, #237), and that one still ends the mode.
      if (layered || target?.closest?.(LAYERS)) return;
      keepPlace();
      onClose();
    };
    window.addEventListener("keydown", before, true);
    window.addEventListener("keydown", key);
    return () => {
      clearInterval(timer);
      window.removeEventListener("keydown", before, true);
      window.removeEventListener("keydown", key);
    };
  }, [count, onClose]);
  const saveGoal = (value: number) => {
    setGoal(value);
    try {
      if (value) localStorage.setItem(key, String(value));
      else localStorage.removeItem(key);
    } catch {}
  };
  const progress = goal ? Math.min(1, words / goal) : 0;
  return (
    <div ref={bar} className="focus-bar" role="region" aria-label={t("Fokusmodus", "Focus mode")}>
      <span className="focus-count">
        <strong>{words.toLocaleString(LOCALE_TAG)}</strong> {t("Wörter", "words")}
        {words - start > 0 && <small>+{(words - start).toLocaleString(LOCALE_TAG)} {t("in dieser Sitzung", "in this session")}</small>}
      </span>
      <label className="focus-goal">
        {t("Ziel", "Goal")}
        <NumberInput min={0} max={100000} step={50} aria-label={t("Wortziel", "Word goal")} value={goal || null} placeholder="—" empty onValue={(n) => saveGoal(n ?? 0)} />
      </label>
      {goal > 0 && (
        <span
          className={`focus-progress${progress >= 1 ? " done" : ""}`}
          role="progressbar"
          aria-label={t("Fortschritt zum Wortziel", "Progress towards the word goal")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          aria-valuetext={t(`${Math.round(progress * 100)} % des Ziels`, `${Math.round(progress * 100)} % of the goal`)}
        >
          <i style={{ width: `${progress * 100}%` }} />
        </span>
      )}
      {goal > 0 && progress >= 1 && <span className="focus-done">{t("Ziel erreicht 🎉", "Goal reached 🎉")}</span>}
      {/* The press itself must not take the focus from the text: with an
          on-screen keyboard the bar then drops to the window's end, away from
          under a mouse or trackpad, and the click went nowhere. */}
      <button
        type="button"
        className="icon-button"
        aria-label={t("Fokusmodus beenden", "Exit focus mode")}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
          onClose();
        }}
      >
        <X size={16} />
      </button>
    </div>
  );
}
