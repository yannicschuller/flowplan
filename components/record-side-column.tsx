"use client";
// The fold of the column of properties beside a record's text (#1070,
// lib/record-side-column.ts): a button at the top of the column. Folded,
// the column is a narrow strip with only this button; the properties stay
// the same list (components/record-property-list.tsx), only hidden. Shown
// only while the column stands beside the text (app/globals.css): above the
// text – a narrow record, phones, the side panel, printing – it has no use.
import { useCallback, useSyncExternalStore } from "react";
import { SidebarSimple } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { SIDE_COLUMN_KEY, sideColumnFolded, writeSideColumnFolded } from "@/lib/record-side-column";

const listeners = new Set<() => void>();
function subscribe(onChange: () => void) {
  listeners.add(onChange);
  // Another tab of this browser folded or opened it.
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === SIDE_COLUMN_KEY) onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useSideColumnFolded(databaseId: string): [boolean, (folded: boolean) => void] {
  const folded = useSyncExternalStore(
    subscribe,
    () => sideColumnFolded(databaseId),
    () => false,
  );
  const set = useCallback(
    (next: boolean) => {
      writeSideColumnFolded(databaseId, next);
      for (const listener of listeners) listener();
    },
    [databaseId],
  );
  return [folded, set];
}

export function RecordSideColumnToggle({ folded, onToggle }: { folded: boolean; onToggle: () => void }) {
  const t = useT();
  const label = folded ? t("Eigenschaften einblenden", "Show properties") : t("Eigenschaften-Spalte einklappen", "Collapse properties column");
  return (
    <button
      type="button"
      className="icon-button record-side-toggle"
      aria-expanded={!folded}
      aria-label={label}
      title={label}
      onClick={onToggle}
    >
      <SidebarSimple size={16} mirrored aria-hidden />
      {folded && <span className="record-side-toggle-label">{t("Eigenschaften", "Properties")}</span>}
    </button>
  );
}
