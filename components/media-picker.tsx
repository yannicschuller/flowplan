"use client";
// "Aus der Mediathek" (#947): a file of the media library for a page – in
// the editor ("/mediathek", next to "Bild oder Datei"), the cover dialog
// and wherever a file is picked. Search by name, filter images or
// documents; only files the person may read (GET /api/media, lib/
// media-library.ts). The chosen file stays one file: media.use links it to
// the page (lib/file-links.ts) and answers with its address, which the
// caller writes into the page. Loaded only when opened.
import "@/app/media-reuse.css";
import { useEffect, useId, useRef, useState } from "react";
import { File as FileIcon, FilePdf, Images, MagnifyingGlass, UploadSimple } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { choiceKeys, tabStop } from "./choice-keys";
import { Modal, api, deviceOffline } from "./ui";
import { serverMessage } from "@/lib/server-message";
import { LOCALE_TAG } from "@/lib/locale-tag";
import type { MediaFilterKind, MediaItem } from "@/lib/media-library";
import { loadFailure } from "@/lib/load-failure";
import { LoadFailed } from "./load-state";
import { smallPictureUrl } from "@/lib/small-picture-address";

// width, height: of a picture, when they are known.
export type MediaPick = { id: string; url: string; name: string; mime: string; size: number; width?: number; height?: number };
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
  // What did not load: the list itself (offset 0) or its next part.
  const [failed, setFailed] = useState<{ error: unknown; offset: number } | null>(null);
  const [choosing, setChoosing] = useState("");
  const requested = useRef(0);
  const listId = useId();
  const kind: MediaFilterKind = filter === "images" ? "image" : filter === "documents" ? "document" : "all";
  const moreFailed = failed?.offset ? loadFailure(failed.error, deviceOffline(), t) : null;

  async function load(offset: number, signal?: AbortSignal) {
    const request = ++requested.current;
    setLoading(true);
    setFailed(null);
    try {
      const data = await api<{ items: MediaItem[]; total: number }>(`/api/media?${new URLSearchParams({ workspace: workspaceId, kind, q: query, offset: String(offset) })}`, undefined, {}, signal);
      if (request !== requested.current) return;
      setItems((current) => (offset ? [...current, ...data.items] : data.items));
      setTotal(data.total);
    } catch (error) {
      if (request !== requested.current) return;
      // The files of another filter or search are not the answer to this one.
      if (!offset) {
        setItems([]);
        setTotal(0);
      }
      setFailed({ error, offset });
    } finally {
      if (request === requested.current) setLoading(false);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const timer = setTimeout(() => void load(0, controller.signal), 200);
    return () => {
      clearTimeout(timer);
      // What still runs is for another filter: neither its answer nor its error counts.
      requested.current++;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, kind, query]);

  async function choose(item: MediaItem) {
    if (choosing) return;
    setChoosing(item.id);
    setError("");
    onBusy?.(true);
    try {
      onPick(chooseFile ? await chooseFile(item) : await api<MediaPick>("/api/command", { action: "media.use", fileId: item.id, pageId }));
    } catch (e) {
      setError(serverMessage((e as Error).message) || t("Die Datei konnte nicht eingefügt werden.", "The file could not be inserted."));
    } finally {
      setChoosing("");
      onBusy?.(false);
    }
  }

  const labels: Record<MediaFilter, string> = {
    all: t("Alle", "All"),
    images: t("Bilder", "Images"),
    documents: t("Dokumente", "Documents"),
  };
  return (
    <div className="media-picker">
      <div className="media-picker-search">
        {filters.length > 1 && (
          <div role="radiogroup" aria-label={t("Medientyp", "Media type")} onKeyDown={choiceKeys}>
            {filters.map((value, i) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={filter === value}
                tabIndex={tabStop(i, filters.indexOf(filter))}
                className={`chip${filter === value ? " active" : ""}`}
                onClick={() => setFilter(value)}
              >
                {labels[value]}
              </button>
            ))}
          </div>
        )}
        <label className="media-picker-query">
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
      {failed?.offset === 0 && <LoadFailed error={failed.error} onRetry={() => void load(0)} size="sm" />}
      <ul className="media-picker-grid" id={listId} aria-label={t("Dateien der Mediathek", "Files of the media library")} aria-busy={loading}>
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className="media-picker-pick"
              disabled={!!choosing}
              onClick={() => void choose(item)}
            >
              <span className="media-picker-thumb">
                {item.kind === "image" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={smallPictureUrl(item.url, 480, item.name)} alt="" loading="lazy" decoding="async" />
                ) : item.kind === "pdf" ? (
                  <FilePdf size={34} weight="duotone" />
                ) : (
                  <FileIcon size={34} weight="duotone" />
                )}
              </span>
              <span className="media-picker-name" title={item.name}>
                {item.name}
              </span>{" "}
              <small className="muted">
                {size(item.size)} · {item.pageTitle || t("Ohne Titel", "Untitled")}
              </small>
            </button>
          </li>
        ))}
      </ul>
      {!loading && !items.length && !failed && (
        <p className="muted media-picker-empty">
          <Images size={20} aria-hidden="true" />{" "}
          {query
            ? t("Keine Datei passt zu dieser Suche.", "No file matches this search.")
            : filter === "documents"
              ? t("Noch keine Dokumente in der Mediathek.", "No documents in the media library yet.")
              : filter === "images"
                ? t("Noch keine Bilder in der Mediathek.", "No images in the media library yet.")
                : t("Die Mediathek ist noch leer.", "The media library is still empty.")}
        </p>
      )}
      {moreFailed && (
        <p role="alert" className="field-error">
          {moreFailed.headline} {moreFailed.advice}
        </p>
      )}
      {items.length < total && (
        <button type="button" className="button compact" disabled={loading} onClick={() => void load(items.length)}>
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
