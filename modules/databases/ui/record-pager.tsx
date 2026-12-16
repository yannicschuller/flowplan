"use client";
// The previous and next record at the top of an open record (#1200), on
// desktop in the side peek, the dialog and the full page of every view
// type: the record before or after it in the view's order (modules/databases/record-
// step.ts). Alt+↑ / Alt+↓ and K / J do the same while the focus is not in a
// field or the editor. Phones have their own pager (PhoneRecordPager).
// "Zurück zu …" (RecordCameFrom) names the place the record was opened
// from and goes back there.
import { useEffect, useRef } from "react";
import { ArrowLeft, CaretDown, CaretUp } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useDescribeStep } from "@/modules/settings-kit/ui/history-buttons";
import { goToStep, type Step } from "@/modules/settings-kit/history-nav";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { plainClick } from "@/modules/databases/related-record";
import { recordStepOf } from "@/modules/databases/record-step";

// Typing there: the keys stay with the text, the menu or the list.
const keepsKeys = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable ||
    /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) ||
    !!el.closest('[role="menu"],[role="menubar"],[role="listbox"],[role="combobox"],[role="grid"],[role="slider"]'));

export function RecordPager({
  onPrevious,
  onNext,
  also,
}: {
  // null: no record before or after it (the arrow is disabled).
  onPrevious: (() => void) | null;
  onNext: (() => void) | null;
  // Where else the keys count (the view beside a docked record).
  also?: () => Element | null;
}) {
  const t = useT();
  const keyHints = useKeyboardHints();
  const nav = useRef<HTMLElement>(null);
  const go = useRef({ onPrevious, onNext, also });
  go.current = { onPrevious, onNext, also };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const step = recordStepOf(e);
      if (!step || keepsKeys(e.target)) return;
      // Only for this record: the focus in it (or nowhere), not in a dialog
      // above it or another record in the split view.
      const own = nav.current?.closest(".modal, .record-page, .side-panel");
      const target = e.target instanceof Node ? e.target : null;
      const here = !target || target === document.body || target === document.documentElement || !!own?.contains(target) || !!go.current.also?.()?.contains(target);
      if (!here) return;
      const run = step < 0 ? go.current.onPrevious : go.current.onNext;
      e.preventDefault();
      run?.();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const hint = (combo: string, letter: string) => (keyHints.visible ? ` (${keyHints.keys(combo)}, ${letter})` : "");
  const previous = t("Vorheriger Eintrag", "Previous record");
  const next = t("Nächster Eintrag", "Next record");
  return (
    <nav ref={nav} className="record-pager" aria-label={t("Einträge der Ansicht", "Records of the view")}>
      <button type="button" className="icon-button" disabled={!onPrevious} aria-label={previous} title={previous + hint("Alt+ArrowUp", "K")} onClick={() => onPrevious?.()}>
        <CaretUp size={17} />
      </button>
      <button type="button" className="icon-button" disabled={!onNext} aria-label={next} title={next + hint("Alt+ArrowDown", "J")} onClick={() => onNext?.()}>
        <CaretDown size={17} />
      </button>
    </nav>
  );
}

// "Zurück zu „Projektplan“": the place before the record in the tab's
// history, when that is not its database (modules/databases/record-step.ts cameFrom).
export function RecordCameFrom({ step }: { step: Step }) {
  const t = useT();
  const describe = useDescribeStep();
  const look = describe?.(step.hash);
  const name = look?.title || "";
  return (
    <p className="record-came-from">
      <a
        href={`#${step.hash}`}
        title={look?.detail ? `${name} · ${look.detail}` : name || undefined}
        onClick={(e) => {
          if (!plainClick(e)) return;
          e.preventDefault();
          goToStep(step);
        }}
      >
        <ArrowLeft size={14} aria-hidden />
        <span>{name ? t(`Zurück zu „${name}“`, `Back to “${name}”`) : t("Zurück", "Back")}</span>
      </a>
    </p>
  );
}
