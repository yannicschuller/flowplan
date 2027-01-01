"use client";
// The draft of stored settings: it follows them while untouched; once
// something was changed it stays, also when they change elsewhere meanwhile
// (`stale`, said by <DraftConflict>).
import { useLayoutEffect, useRef, useState } from "react";
import { useT } from "./i18n";

export function useStoredDraft<T>(stored: T) {
  const now = JSON.stringify(stored);
  const [draft, setDraft] = useState(stored),
    [base, setBase] = useState(now);
  const mine = JSON.stringify(draft),
    dirty = mine !== base;
  const reload = () => {
    setBase(now);
    setDraft(stored);
  };
  // While rendering, so the old values never show.
  if (now !== base && (!dirty || mine === now)) reload();
  return { draft, setDraft, dirty, stale: dirty && now !== base, reload };
}

// The form's word to the dialog around it (Modal's `dirty`): at once, a key
// pressed right after the typing already meets it.
export function useReportDirty(dirty: boolean, onDirty: ((dirty: boolean) => void) | undefined) {
  const report = useRef(onDirty);
  report.current = onDirty;
  useLayoutEffect(() => {
    report.current?.(dirty);
    return () => report.current?.(false);
  }, [dirty]);
}

export function DraftConflict({ onReload }: { onReload: () => void }) {
  const t = useT();
  return (
    <div className="filter-conflict" role="alert">
      <p>{t("Diese Einstellungen wurden inzwischen geändert. Dein Entwurf bleibt erhalten.", "These settings were changed in the meantime. Your draft is kept.")}</p>
      <button type="button" className="button compact" onClick={onReload}>
        {t("Entwurf verwerfen und neu laden", "Discard draft and reload")}
      </button>
    </div>
  );
}
