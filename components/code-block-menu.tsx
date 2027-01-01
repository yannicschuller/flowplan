"use client";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DotsThree } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { Select } from "./select";
import { escapeForLayer, layerHost } from "./layer-host";
import { scrollSnapshot, useFollowScroll, type ScrollSnapshot } from "@/lib/scroll-follow";
import {
  COLLAPSED_LINE_CHOICES,
  collapsedLines,
  formatLineRanges,
  normalizeLineRanges,
  parseLineRanges,
  startLine,
  type CodeBlockOptions,
} from "@/lib/code-block-options";
import { Modal, SHEET_MEDIA } from "./ui";
import { useBackLayer } from "./use-back-layer";
import { useMedia } from "./use-media";

// The options of a code block (#93, #94): line numbers with their start,
// highlighted lines and the collapsed height. A small dialog below the
// "…" button of the block's toolbar; Escape or a click elsewhere closes it.
// On phones the sheet of every dialog.
export function CodeBlockMenu({
  attrs,
  numbered,
  collapsed,
  collapsible,
  onChange,
}: {
  attrs: Partial<CodeBlockOptions>;
  // What the block shows now (its own setting or the personal default).
  numbered: boolean;
  collapsed: boolean;
  collapsible: boolean;
  onChange: (attrs: Partial<CodeBlockOptions>) => void;
}) {
  const t = useT();
  const id = useId();
  const button = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const sheet = useMedia(SHEET_MEDIA);
  const floating = open && !sheet;
  // `scroll`: the containers around the button when it was measured; the
  // panel moves with them from there in the same frame (#1189).
  const [place, setPlace] = useState<{ top: number; left: number; up: boolean; scroll: ScrollSnapshot } | null>(null);
  useFollowScroll(panel, floating ? place?.scroll : null);
  const start = startLine(attrs.startLine);
  // Highlighted lines as shown (from the start number), stored from 1.
  const shown = formatLineRanges(parseLineRanges(attrs.highlightLines || ""), start - 1);
  const [lines, setLines] = useState(shown);
  const [first, setFirst] = useState(String(start));
  useEffect(() => setLines(shown), [shown]);
  useEffect(() => setFirst(String(start)), [start]);

  const position = () => {
    const rect = button.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(280, window.innerWidth - 24);
    // Above the button when there is no room below.
    const below = window.innerHeight - rect.bottom;
    const up = below < 340 && rect.top > below;
    setPlace({
      top: up ? rect.top - 4 : rect.bottom + 4,
      left: Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)),
      up,
      scroll: scrollSnapshot(button.current),
    });
  };
  const close = (focus = true) => {
    setOpen(false);
    if (focus) button.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!floating) return;
    // Again: the phone turned with the sheet open.
    position();
    panel.current?.querySelector<HTMLElement>("input, select, button")?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => {
      const target = e.target as Element;
      if (!panel.current?.contains(target) && !button.current?.contains(target) && !target.closest?.(".fp-select-list")) close(false);
    };
    const reposition = (e: Event) => {
      if (!panel.current?.contains(e.target as Node)) position();
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", reposition, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", reposition, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [floating]);

  useBackLayer(floating, close);

  const saveLines = () => {
    const next = normalizeLineRanges(lines, start);
    if (next !== (attrs.highlightLines || "")) onChange({ highlightLines: next });
    else setLines(shown);
  };
  const saveStart = () => {
    const next = first.trim() === "" ? 1 : startLine(first);
    if (next !== start) onChange({ startLine: next });
    else setFirst(String(start));
  };
  const enter = (save: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      save();
    }
  };

  const fields = (
    <>
      <label className="code-option-check">
        <input type="checkbox" checked={numbered} onChange={(e) => onChange({ lineNumbers: e.target.checked })} />
        {t("Zeilennummern", "Line numbers")}
      </label>
      <label className="code-option-field">
        <span>{t("Erste Zeilennummer", "First line number")}</span>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={1000000}
          value={first}
          onChange={(e) => setFirst(e.target.value)}
          onBlur={saveStart}
          onKeyDown={enter(saveStart)}
        />
      </label>
      <label className="code-option-field">
        <span>{t("Zeilen hervorheben", "Highlight lines")}</span>
        <input
          type="text"
          inputMode="text"
          placeholder={t("z. B. 3-5, 8", "e.g. 3-5, 8")}
          value={lines}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setLines(e.target.value)}
          onBlur={saveLines}
          onKeyDown={enter(saveLines)}
        />
      </label>
      <hr />
      <label className="code-option-check">
        <input type="checkbox" checked={collapsed} disabled={!collapsible} onChange={(e) => onChange({ collapsed: e.target.checked })} />
        {t("Eingeklappt", "Collapsed")}
      </label>
      <label className="code-option-field">
        <span>{t("Höhe eingeklappt", "Collapsed height")}</span>
        <Select value={collapsedLines(attrs.collapsedLines)} onChange={(e) => onChange({ collapsedLines: Number(e.target.value) })}>
          {COLLAPSED_LINE_CHOICES.map((n) => (
            <option key={n} value={n}>
              {t(`${n} Zeilen`, `${n} lines`)}
            </option>
          ))}
        </Select>
      </label>
    </>
  );

  return (
    <>
      <button
        ref={button}
        type="button"
        className="code-block-more"
        aria-label={t("Codeblock-Optionen", "Code block options")}
        title={t("Codeblock-Optionen", "Code block options")}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={floating ? `${id}-panel` : undefined}
        onClick={() => {
          if (open) return close();
          position();
          setOpen(true);
        }}
      >
        <DotsThree size={16} weight="bold" aria-hidden="true" />
      </button>
      {sheet && (
        <Modal
          open={open}
          title={t("Codeblock-Optionen", "Code block options")}
          className="code-block-sheet"
          onClose={() => {
            // Swiped away, a field never loses the focus.
            saveStart();
            saveLines();
            setOpen(false);
          }}
        >
          {fields}
        </Modal>
      )}
      {floating &&
        place &&
        createPortal(
          <div
            ref={panel}
            data-layer=""
            id={`${id}-panel`}
            role="dialog"
            aria-label={t("Codeblock-Optionen", "Code block options")}
            className={`code-block-options${place.up ? " up" : ""}`}
            style={{ top: place.top, left: place.left }}
            onKeyDown={(e) => {
              // The open list of the select in here closes first.
              if (e.key !== "Escape" || (e.defaultPrevented && !escapeForLayer(e.nativeEvent))) return;
              e.preventDefault();
              e.stopPropagation();
              close();
            }}
          >
            {fields}
          </div>,
          // In a record's dialog the panel stays in the dialog (#232).
          layerHost(button.current),
        )}
    </>
  );
}
