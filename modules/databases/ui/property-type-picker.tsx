"use client";
// "+" at the end of a table's header (and "Insert left / right" of a column's
// menu): a popover under the button with an optional name and the property
// types in two columns, searchable. One click on a type adds the property at
// once, named as typed or after the type (modules/screens/ui/database-view.tsx,
// addProperty). The full dialog stays behind the column menu's "Edit property".
import { MagnifyingGlass } from "@phosphor-icons/react";
import { useEffectEvent, useRef, useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { nodeOf } from "@/modules/ui/dom-target";
import { safeInsets } from "@/modules/ui/ui/safe-area";
import { useSubscription } from "@/modules/ui/ui/effects";
import { fieldTypeIcon } from "./field-type-icon";

export type PickableType = { type: string; label: string; disabled?: boolean; group: "common" | "automatic" | "other" };

const WIDTH = 304;
const HEIGHT = 440;

export default function PropertyTypePicker({
  x,
  y,
  types,
  onPick,
  onClose,
}: {
  x: number;
  y: number;
  types: PickableType[];
  onPick: (type: string, name: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const [name, setName] = useState("");
  const [search, setSearch] = useState("");
  const closeFromListener = useEffectEvent(onClose);
  useSubscription(() => {
    const shut = () => closeFromListener();
    const away = (e: Event) => !root.current?.contains(nodeOf(e.target)) && shut();
    const key = (e: KeyboardEvent) => e.key === "Escape" && shut();
    document.addEventListener("mousedown", away, true);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", shut);
    return () => {
      document.removeEventListener("mousedown", away, true);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", shut);
    };
  }, []);
  const safe = safeInsets();
  const wide = typeof window === "undefined" ? 1200 : window.innerWidth;
  const high = typeof window === "undefined" ? 800 : window.innerHeight;
  const left = Math.max(8 + safe.left, Math.min(x, wide - WIDTH - 8 - safe.right));
  const top = Math.max(8 + safe.top, Math.min(y, high - HEIGHT - 8 - safe.bottom));
  const needle = search.trim().toLowerCase();
  const shown = types.filter((type) => !needle || type.label.toLowerCase().includes(needle));
  const pick = (type: PickableType) => !type.disabled && onPick(type.type, name.trim());
  const groups = (["common", "automatic", "other"] as const).map((group) => shown.filter((type) => type.group === group)).filter((list) => list.length);
  return (
    <div
      ref={root}
      className="dropdown property-picker"
      role="dialog"
      aria-label={t("Eigenschaft hinzufügen", "Add property")}
      style={{ position: "fixed", left, top, width: WIDTH, maxHeight: Math.min(HEIGHT, high - 16) }}
    >
      <input
        className="property-picker-name"
        aria-label={t("Eigenschaftsname", "Property name")}
        placeholder={t("Name der Eigenschaft …", "Type property name…")}
        maxLength={100}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <div className="property-picker-search">
        <MagnifyingGlass size={14} aria-hidden />
        <input
          autoFocus
          aria-label={t("Typ suchen", "Search types")}
          placeholder={t("Typ wählen", "Select type")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            const first = shown.find((type) => !type.disabled);
            if (first) pick(first);
          }}
        />
      </div>
      <div className="property-picker-list" role="group" aria-label={t("Eigenschaftstypen", "Property types")}>
        {groups.map((list, index) => (
          <div key={list[0].group} className="property-picker-group">
            {index > 0 && <div className="dropdown-separator" />}
            <div className="property-picker-grid">
              {list.map((type) => {
                const Icon = fieldTypeIcon(type.type);
                return (
                  <button key={type.type} type="button" className="property-picker-item" disabled={type.disabled} onClick={() => pick(type)}>
                    <Icon size={16} aria-hidden />
                    <span>{type.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        {!groups.length && <p className="property-picker-empty">{t("Kein Typ gefunden.", "No type found.")}</p>}
      </div>
    </div>
  );
}
