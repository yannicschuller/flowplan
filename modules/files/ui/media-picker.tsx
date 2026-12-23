"use client";
// "Aus der Mediathek" (#947): a file of the media library for a page – in
// the editor ("/mediathek", next to "Bild oder Datei"), the cover dialog
// and wherever a file is picked. Search by name, filter images or
// documents; only files the person may read (GET /api/media, modules/files/
// media-library.ts). The chosen file stays one file: media.use links it to
// the page (modules/files/file-links.ts) and answers with its address, which the
// caller writes into the page. Loaded only when opened.
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import "@/modules/files/ui/media-reuse.css";
import { useCallback, useId, useRef, useState } from "react";
import { File as FileIcon, FilePdf, Images, MagnifyingGlass, UploadSimple } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, api } from "@/modules/ui/ui/ui";
import { errorMessage } from "@/modules/platform/error-message";
import { serverMessage } from "@/modules/i18n/server-message";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import type { MediaItem, MediaKind } from "@/modules/files/media-library";

export type MediaPick = { id: string; url: string; name: string; mime: string; size: number };
// "images": pictures only (covers); "documents": everything but pictures,
// videos and audio; "all".
export type MediaFilter = "all" | "images" | "documents";

const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toLocaleString(LOCALE_TAG, { maximumFractionDigits: 1 })} MB`;

// The list and its search, without a dialog around it (the cover dialog
// shows it as a tab).
export function MediaPickerList({
  choose: chooseFile,
  workspaceId,
  pageId,
  filters = ["all", "images", "documents"],
  onPick,
  onBusy,
}: {
  workspaceId: string;
  // The page the file is for (media.use links it there).
  pageId: string;
  filters?: MediaFilter[];
  onPick: (file: MediaPick) => void;
  onBusy?: (busy: boolean) => void;
  // What choosing a file means (default: media.use links it to the page);
  // the chat attaches it to a message instead (#951).
  choose?: (item: MediaItem) => Promise<MediaPick>;
}) {
  const t = useT();
  const [filter, setFilter] = useState<MediaFilter>(filters[0]);
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<MediaItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [choosing, setChoosing] = useState("");
  const requested = useRef(0);
  const listId = useId();
  const kind: MediaKind = filter === "images" ? "image" : "all";
  const shown = filter === "documents" ? items.filter((i) => i.kind === "pdf" || i.kind === "other" || i.kind === "model") : items;

  const active = useRef<AbortSignal | null>(null);
  const load = useCallback(async (offset: number, signal: AbortSignal) => {
    const request = ++requested.current;
    setLoading(true);
    const fetchPage = async () => {
      const response = await fetch(`/api/media?${new URLSearchParams({ workspace: workspaceId, kind, q: query, offset: String(offset) })}`, {
        signal,
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(serverMessage(data.error));
      if (signal.aborted || request !== requested.current) return;
      setItems((current) => (offset ? [...current, ...data.items] : data.items));
      setTotal(data.total);
      setError("");
    };
    try {
      await fetchPage();
    } catch (e) {
      if (!signal.aborted && request === requested.current && e instanceof Error && e.name !== "AbortError") setError(e.message);
    }
    if (!signal.aborted && request === requested.current) setLoading(false);
  }, [workspaceId, kind, query]);
  const firstPage = useCallback((signal: AbortSignal) => {
    active.current = signal;
    return load(0, signal);
  }, [load]);
  useAbortableTask(firstPage, {
    delay: 200,
    onError: (error) => setError(error.message),
  });
  function loadMore() {
    const signal = active.current;
    if (signal && !signal.aborted) load(items.length, signal).catch(console.error);
  }

  async function choose(item: MediaItem) {
    if (choosing) return;
    setChoosing(item.id);
    onBusy?.(true);
    try {
      onPick(chooseFile ? await chooseFile(item) : await api<MediaPick>("/api/command", { action: "media.use", fileId: item.id, pageId }));
    } catch (e) {
      setError(serverMessage(errorMessage(e)) || t("Die Datei konnte nicht eingefügt werden.", "The file could not be inserted."));
    }
    setChoosing("");
    onBusy?.(false);
  }

  const labels = {
    all: t("Alle", "All"),
    images: t("Bilder", "Images"),
    documents: t("Dokumente", "Documents"),
  } satisfies Record<MediaFilter, string>;
  return (
    <div className="media-picker">
      <div className="media-picker-search flex flex-wrap items-center gap-fixed-8">
        {filters.length > 1 && (
          <div role="radiogroup" aria-label={t("Medientyp", "Media type")}>
            {filters.map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={filter === value}
                className={`chip${filter === value ? " active" : ""}`}
                onClick={() => setFilter(value)}
              >
                {labels[value]}
              </button>
            ))}
          </div>
        )}
        <label className="media-picker-query grow shrink basis-fixed-200 min-w-0 flex flex-row items-center gap-fixed-6 mb-0">
          <MagnifyingGlass size={15} aria-hidden="true" />
          <input
            type="search"
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("Dateiname suchen …", "Search file name …")}
            aria-label={t("In der Mediathek suchen", "Search the media library")}
            aria-controls={listId}
          />
        </label>
      </div>
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      <ul className="media-picker-grid list-none m-0 p-fixed-4 display-grid grid-cols-media gap-fixed-10 max-h-media overflow-y-auto overscroll-contain" id={listId} aria-label={t("Dateien der Mediathek", "Files of the media library")} aria-busy={loading}>
        {shown.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className="media-picker-pick flex flex-col gap-fixed-3 w-full min-w-0 p-0 text-left"
              disabled={!!choosing}
              onClick={() => choose(item).catch(console.error)}
              aria-label={t(`${item.name} einfügen (aus „${item.pageTitle}“)`, `Insert ${item.name} (from “${item.pageTitle}”)`)}
            >
              <span className="media-picker-thumb flex items-center justify-center aspect-4/3 bg-surface text-secondary-text overflow-hidden">
                {item.kind === "image" ? (
                  <img src={item.url} alt="" loading="lazy" />
                ) : item.kind === "pdf" ? (
                  <FilePdf size={34} weight="duotone" />
                ) : (
                  <FileIcon size={34} weight="duotone" />
                )}
              </span>
              <span className="media-picker-name text-md overflow-hidden text-ellipsis whitespace-nowrap" title={item.name}>
                {item.name}
              </span>
              <small className="muted">
                {size(item.size)} · {item.pageTitle || t("Ohne Titel", "Untitled")}
              </small>
            </button>
          </li>
        ))}
      </ul>
      {!loading && !shown.length && !error && (
        <p className="muted media-picker-empty flex items-center gap-fixed-6 m-0">
          <Images size={20} aria-hidden="true" />{" "}
          {query ? t("Keine Datei passt zu dieser Suche.", "No file matches this search.") : t("Die Mediathek ist noch leer.", "The media library is still empty.")}
        </p>
      )}
      {items.length < total && (
        <button type="button" className="button compact" disabled={loading} onClick={loadMore}>
          {t("Weitere laden", "Load more")}
        </button>
      )}
    </div>
  );
}

// The same as a dialog: "Aus der Mediathek" with "Vom Gerät hochladen …"
// as the other way in.
export default function MediaPickerDialog({
  open,
  workspaceId,
  pageId,
  filters,
  onPick,
  onClose,
  onUpload,
  choose,
  intro,
}: {
  choose?: (item: MediaItem) => Promise<MediaPick>;
  open: boolean;
  workspaceId: string;
  pageId: string;
  filters?: MediaFilter[];
  onPick: (file: MediaPick) => void;
  onClose: () => void;
  onUpload?: () => void;
  // Who sees the file where it goes (default: whoever reads the page).
  intro?: string;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  return (
    <Modal sheet
      open={open}
      onClose={() => !busy && onClose()}
      wide
      title={t("Aus der Mediathek", "From the media library")}
      actions={
        onUpload ? (
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => {
              onClose();
              onUpload();
            }}
          >
            <UploadSimple size={15} aria-hidden="true" />
            {t("Vom Gerät hochladen …", "Upload from device …")}
          </button>
        ) : undefined
      }
    >
      <p className="muted media-picker-intro">
        {intro ?? t(
          "Dateien aus allen Seiten, die du lesen kannst. Die Datei wird nicht kopiert: Wer diese Seite lesen kann, sieht sie hier.",
          "Files from all pages you can read. The file isn't copied: whoever can read this page sees it here.",
        )}
      </p>
      <MediaPickerList workspaceId={workspaceId} pageId={pageId} filters={filters} onPick={onPick} onBusy={setBusy} choose={choose} />
    </Modal>
  );
}
