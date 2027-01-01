"use client";
// "Größe …" of an element (#2026): what its handles change by dragging, as
// number fields. Shared by whiteboards (whiteboard/element-menu.tsx) and
// ink (ink/). Mounted while it is open; the surface applies what comes back
// the way its handles do.
import { useRef, useState } from "react";
import { useT } from "./i18n";
import { Modal } from "./ui";

// Width, height and rotation (degrees); a field that is missing cannot be
// changed on this element and is not shown.
export type SizeValues = { w?: number; h?: number; rotation?: number };

export function SizeDialog({
  values,
  keepRatio = false,
  line = false,
  min = 20,
  max = 10000,
  unit = "px",
  onSave,
  onClose,
  returnFocus,
}: {
  values: SizeValues;
  // Width and height follow each other, as at the element's handles.
  keepRatio?: boolean;
  // A line: its one measure is its length.
  line?: boolean;
  // The limits of width and height.
  min?: number;
  max?: number;
  unit?: string;
  // Only the fields that changed, within the limits, the rotation 0–359.
  onSave: (changed: SizeValues) => void;
  onClose: () => void;
  // Where the focus goes once it has closed: the surface with the element.
  returnFocus: () => void;
}) {
  const t = useT();
  const first = useRef<HTMLInputElement>(null);
  const [start] = useState<SizeValues>(() => Object.fromEntries(Object.entries(values).flatMap(([key, value]) => (value === undefined ? [] : [[key, Math.round(value)]]))));
  const [draft, setDraft] = useState<Partial<Record<keyof SizeValues, string>>>(() => Object.fromEntries(Object.entries(start).map(([key, value]) => [key, String(value)])));
  const ratio = keepRatio && values.w && values.h ? values.w / values.h : 0;
  const type = (key: keyof SizeValues, text: string) => {
    const next = { ...draft, [key]: text };
    const n = Number(text);
    // Emptied: both as they were.
    if (ratio && key === "w") next.h = String(text.trim() ? Math.round(n / ratio) : start.h);
    if (ratio && key === "h") next.w = String(text.trim() ? Math.round(n * ratio) : start.w);
    setDraft(next);
  };
  const save = () => {
    const changed: SizeValues = {};
    for (const key of Object.keys(start) as (keyof SizeValues)[]) {
      const text = draft[key]?.trim(),
        n = Math.round(Number(text));
      const value = key === "rotation" ? ((n % 360) + 360) % 360 : ratio ? n : Math.max(min, Math.min(max, n));
      // Left empty: as it was.
      if (!text || !Number.isFinite(n) || n === start[key] || value === start[key]) continue;
      changed[key] = value;
    }
    // Beyond a limit the proportions stay too.
    if (ratio && [changed.w, changed.h].some((n) => n !== undefined && (n < min || n > max))) {
      const w = Math.max(min, min * ratio, Math.min(max, max * ratio, changed.w ?? start.w!));
      changed.w = Math.round(w);
      changed.h = Math.round(w / ratio);
    }
    if (Object.keys(changed).length) onSave(changed);
    onClose();
  };
  const fields: [keyof SizeValues, string, string][] = [
    ["w", line ? t("Länge", "Length") : t("Breite", "Width"), unit],
    ["h", t("Höhe", "Height"), unit],
    ["rotation", t("Drehung", "Rotation||angle"), "°"],
  ];
  const shown = fields.filter(([key]) => start[key] !== undefined);
  return (
    <Modal
      open
      onClose={onClose}
      title={t("Größe", "Size")}
      className="size-dialog"
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        first.current?.focus({ preventScroll: true });
        first.current?.select();
      }}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        returnFocus();
      }}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        {shown.map(([key, label, suffix], i) => (
          <label key={key}>
            {label}
            <span className="number-unit-input">
              <input
                ref={i ? undefined : first}
                type="number"
                inputMode="numeric"
                min={key === "rotation" ? undefined : min}
                max={key === "rotation" ? undefined : max}
                value={draft[key] ?? ""}
                onChange={(event) => type(key, event.target.value)}
              />
              <span className="number-unit">{suffix}</span>
            </span>
          </label>
        ))}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary">{t("Speichern", "Save")}</button>
        </div>
      </form>
    </Modal>
  );
}
