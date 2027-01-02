"use client";
// A large database before its records are there (components/row-window.ts):
// the view's shape; above it, for a view that loads every record, how many
// have come. The line has its room from the start and shows after a moment,
// so a quick answer never flashes it and nothing moves.
import { LOCALE_TAG } from "@/lib/locale-tag";
import { useT } from "./i18n";
import { LoadState } from "./load-state";
import { ViewSkeleton, type ViewShape } from "./skeleton";
import { UploadBar } from "./upload-bar";

export function RecordsLoading({ type, progress, error, onRetry }: { type: ViewShape; progress: { loaded: number; total: number } | null; error: unknown; onRetry: () => void }) {
  const t = useT();
  const text = progress && t(`${progress.loaded.toLocaleString(LOCALE_TAG)} von ${progress.total.toLocaleString(LOCALE_TAG)} Einträgen`, `${progress.loaded.toLocaleString(LOCALE_TAG)} of ${progress.total.toLocaleString(LOCALE_TAG)} records`);
  return (
    <LoadState error={error} onRetry={onRetry}>
      {progress && text && (
        <p className="records-loading">
          <UploadBar share={progress.loaded / progress.total} label={t("Einträge werden geladen …", "Loading records …")} text={text} />
          <span aria-hidden="true">{text}</span>
        </p>
      )}
      <ViewSkeleton type={type} />
    </LoadState>
  );
}
