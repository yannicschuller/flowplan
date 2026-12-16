"use client";
// The status badge's small popover (#807, modules/documents/ui/page-blocks-node.tsx):
// its text and one of the option colours, or remove it. Loaded the first
// time a badge is edited; it sits right below the badge (CSS only).
import { nodeOf } from "@/modules/ui/dom-target";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useEffectEvent, useRef, useState } from "react";
import { Trash } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { colorLabel } from "@/modules/document-model/ui/color-label";
import { STATUS_COLORS, statusText } from "@/modules/document-model/page-blocks";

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
  const done = () => {
    onChange({ text: statusText(value), color });
    onClose();
  };
  const commitOutside = useEffectEvent(done);
  useSubscription(() => {
    input.current?.focus();
    input.current?.select();
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(nodeOf(event.target))) commitOutside();
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, []);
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
      <div className="status-popover-colors" role="radiogroup" aria-label={t("Farbe", "Colour")}>
        {STATUS_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c === color}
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
