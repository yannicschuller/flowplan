"use client";
// The properties of a database record, foldable (#186; the rules in
// modules/databases/record-properties.ts). Open: a labelled chevron "Eigenschaften" above
// the list. Folded: one line – a few values as small chips and "+N
// Eigenschaften" – a button that opens them again. The list stays in the
// page, shrunk to no height and inert, so nothing about the values changes,
// the fold can glide and printing shows everything (app/page-properties.css).
import { reportBackgroundError } from "./database-action";
import type { DatabaseData } from "@/modules/database-model/database-data";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { CaretRight } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api } from "@/modules/ui/ui/ui";
import { appCache, pageKey } from "@/modules/shared/swr-cache";
import { propertyCountLabel } from "@/modules/document-model/page-properties";
import { isRecordFolded, PHONE_MEDIA, type RecordDevice } from "@/modules/databases/record-properties";
import type { RecordPropertiesChoice } from "@/modules/document-model/page-view-prefs";

// Choices made in this tab, per database and kind of device, ahead of
// database data that may still be cached from before.
const sessionChoices = new Map<string, boolean>();
const choiceListeners = new Set<() => void>();
const subscribeChoices = (listener: () => void) => {
  choiceListeners.add(listener);
  return () => {
    choiceListeners.delete(listener);
  };
};
let saveChoice: Promise<unknown> = Promise.resolve();

export function useRecordDevice(): RecordDevice {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia?.(PHONE_MEDIA);
      query?.addEventListener("change", onChange);
      return () => query?.removeEventListener("change", onChange);
    },
    () => (window.matchMedia?.(PHONE_MEDIA).matches ? "phone" : "desktop"),
    () => "desktop",
  );
}

export function RecordPropertiesFold({
  databaseId,
  rowId,
  count,
  choice,
  device,
  fresh = false,
  defaultOpen = false,
  summary,
  children,
}: {
  databaseId: string;
  rowId: string;
  // How many properties the record shows (the default and "+N").
  count: number;
  // The person's stored choices for this database (null: none).
  choice?: RecordPropertiesChoice | null;
  device: RecordDevice;
  // A record just created opens with its properties shown: they are what
  // one fills in first.
  fresh?: boolean;
  // Shown unless the person chose otherwise: the full-screen record of the
  // cards on phones (#992), whose properties are its large rows.
  defaultOpen?: boolean;
  // The chips of the folded line ("+N" for the properties they leave out).
  summary: ReactNode[];
  children: ReactNode;
}) {
  const t = useT();
  const bodyId = useId();
  // The snapshot is the value itself: the compiler caches a plain read of the map.
  const session = useSyncExternalStore(subscribeChoices, () => sessionChoices.get(`${databaseId}:${device}`), () => undefined);
  const stored = session ?? choice?.[device] ?? null;
  // Decided once when a record opens; `moved` only after a toggle (opening
  // never animates); `choice`: the stored choice it was decided from – a
  // fresh one (the kept copy of the data may be older) decides again unless
  // the person toggled meanwhile.
  const decide = () => !fresh && (defaultOpen && stored !== true && stored !== false ? false : isRecordFolded(stored, count, device));
  const [fold, setFold] = useState(() => ({ rowId, device, collapsed: decide(), moved: false, choice: stored }));
  if (fold.rowId !== rowId || fold.device !== device) setFold({ rowId, device, collapsed: decide(), moved: false, choice: stored });
  else if (!fold.moved && fold.choice !== stored) setFold({ ...fold, collapsed: decide(), choice: stored });
  const summaryRef = useRef<HTMLButtonElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const focusAfter = useRef<"summary" | "toggle" | null>(null);
  useLayoutSync(() => {
    const target = fold.collapsed
      ? (focusAfter.current === "summary" ? summaryRef.current : null)
      : (focusAfter.current === "toggle" ? toggleRef.current : null);
    focusAfter.current = null;
    target?.focus();
  }, [fold.collapsed]);
  const collapsed = fold.collapsed;
  const toggle = () => {
    const next = !collapsed;
    sessionChoices.set(`${databaseId}:${device}`, next);
    choiceListeners.forEach((l) => l());
    focusAfter.current = next ? "summary" : "toggle";
    setFold({ rowId, device, collapsed: next, moved: true, choice: next });
    // The kept copy of the database opens records the same way next time.
    const cache = appCache();
    const kept = cache.get<DatabaseData>(pageKey(databaseId));
    if (kept) {
      const before = kept.value.recordPropertiesCollapsed ?? { phone: null, desktop: null };
      cache.set(
        pageKey(databaseId),
        { ...kept.value, recordPropertiesCollapsed: { ...before, [device]: next } },
        { version: kept.version, policy: kept.persist ? "persist" : "memory" },
      );
    }
    // Stored in the account; a failure (offline) keeps it for this tab.
    saveChoice = saveChoice
      .then(() => api("/api/command", { action: "database.collapseRecordProperties", pageId: databaseId, device, collapsed: next }))
      .catch(reportBackgroundError);
  };
  const label = t("Eigenschaften", "Properties");
  // Nothing to fold (all properties empty and hidden, or none).
  if (count === 0) return <>{children}</>;
  const more = count - summary.length;
  return (
    <div className={`record-properties${collapsed ? " collapsed" : ""}${fold.moved ? " animated" : ""}`} role="group" aria-label={label}>
      {collapsed ? (
        <button
          ref={summaryRef}
          type="button"
          className="record-properties-summary"
          aria-expanded={false}
          aria-controls={bodyId}
          title={t("Eigenschaften ausklappen", "Expand properties")}
          onClick={toggle}
        >
          <CaretRight size={13} weight="bold" className="page-properties-caret" aria-hidden />
          <span className="sr-only">{t("Eigenschaften ausklappen:", "Expand properties:")} </span>
          {summary.length === 0 && <span className="record-properties-label [font-weight:500]">{label}</span>}
          {summary}
          {more > 0 && (
            <span className="page-properties-count">
              {summary.length > 0 ? (more === 1 ? t("+1 Eigenschaft", "+1 property") : t(`+${more} Eigenschaften`, `+${more} properties`)) : propertyCountLabel(more, t)}
            </span>
          )}
        </button>
      ) : (
        <button
          ref={toggleRef}
          type="button"
          className="record-properties-toggle"
          aria-expanded
          aria-controls={bodyId}
          title={t("Eigenschaften einklappen", "Collapse properties")}
          onClick={toggle}
        >
          <CaretRight size={13} weight="bold" className="page-properties-caret" aria-hidden />
          <span className="record-properties-label [font-weight:500]">{label}</span>
        </button>
      )}
      <div className="record-properties-body display-grid" id={bodyId} inert={collapsed}>
        <div className="record-properties-inner min-h-[0] min-w-[0]">{children}</div>
      </div>
    </div>
  );
}
