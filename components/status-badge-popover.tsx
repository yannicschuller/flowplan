"use client";
// The status badge's small popover (#807, components/page-blocks-node.tsx):
// its text and one of the option colours, or remove it. Loaded the first
// time a badge is edited; it sits right below the badge (CSS only).
import { useEffect, useRef, useState } from "react";
import { Trash } from "@phosphor-icons/react";
import { choiceKeys, tabStop } from "./choice-keys";
import { useT } from "./i18n";
import { colorLabel } from "./color-label";
import { STATUS_COLORS, statusText } from "@/lib/page-blocks";
import { useBackLayer } from "./use-back-layer";

export default function StatusBadgePopover({
  text,
  color,
  onChange,
  onRemove,
  onClose,
}: {
  text: string;
  color: string;
  onChange: (next: { text: string; color: string }) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const [value, setValue] = useState(text);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useBackLayer(true, onClose);
  const latest = useRef({ value, color });
  latest.current = { value, color };
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) {
        onChange({ text: statusText(latest.current.value), color: latest.current.color });
        onClose();
      }
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const done = () => {
    onChange({ text: statusText(value), color });
    onClose();
  };
  return (
    <div
      ref={box}
      className="status-popover"
      role="dialog"
      aria-label={t("Status bearbeiten", "Edit status")}
      contentEditable={false}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <input
        ref={input}
        type="text"
        value={value}
        maxLength={60}
        aria-label={t("Text", "Text")}
        placeholder={t("Status", "Status")}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            done();
          }
        }}
      />
      <div className="status-popover-colors" role="radiogroup" aria-label={t("Farbe", "Colour")} onKeyDown={choiceKeys}>
        {STATUS_COLORS.map((c, i) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c === color}
            tabIndex={tabStop(i, STATUS_COLORS.findIndex((x) => x === color))}
            className={`option-swatch opt-${c}`}
            title={colorLabel(c, t)}
            aria-label={colorLabel(c, t)}
            onClick={() => onChange({ text: statusText(value), color: c })}
          />
        ))}
      </div>
      <div className="status-popover-actions">
        <button type="button" className="icon-button" aria-label={t("Status entfernen", "Remove status")} title={t("Status entfernen", "Remove status")} onClick={onRemove}>
          <Trash size={14} />
        </button>
        <button type="button" className="button primary compact" onClick={done}>
          {t("Fertig", "Done")}
        </button>
      </div>
    </div>
  );
}
