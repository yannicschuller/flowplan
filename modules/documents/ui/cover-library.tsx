"use client";
// "Bildbibliothek" in the cover dialog (#831, #1128, modules/files/image-library.ts):
// pictures from the instance's provider (Pexels, Pixabay or Openverse) – search, "Zufällig" (one matching the title, else a random
// one) and pages of results. Everything through this server: thumbnails
// come from /api/image-library/thumb, a chosen photo is stored as a file of
// the page with its attribution, then chosen like an upload. Loaded only
// when the tab opens (modules/documents/ui/cover-picker.tsx).
import { documentError, documentFailed, useDocumentScope } from "./document-action";
import "@/modules/documents/ui/cover-library.css";
import { useEffect, useRef, useState } from "react";
import { CaretLeft, CaretRight, MagnifyingGlass, Shuffle } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { ApiError, needsConnection } from "@/modules/ui/ui/ui";
import { serverMessage } from "@/modules/i18n/server-message";
import type { CoverCredit } from "@/modules/ui/cover-credit";
import type { LibraryPhoto, ProviderId } from "@/modules/files/image-library";
import type { PlaceholderInfo } from "@/modules/files/image-placeholders";

export type LibraryPick = { id: string; url: string; name: string; mime: string; credit: CoverCredit; placeholder?: PlaceholderInfo };

async function json<T>(response: Response, fallback: string): Promise<T> {
  const body = await response.json();
  if (!response.ok) throw new ApiError(serverMessage(body?.error) || fallback, response.status);
  return body;
}

export function CoverLibrary({
  pageId,
  rowId,
  title,
  onPick,
  onBusy,
  onError,
}: {
  pageId: string;
  rowId?: string;
  // The page's or record's title, for "Zufällig".
  title: string;
  onPick: (result: LibraryPick) => void;
  onBusy: (busy: boolean) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const active = useDocumentScope(JSON.stringify([pageId, rowId]));
  const [query, setQuery] = useState("");
  // What the results show: the query sent and the page of results.
  const [shown, setShown] = useState({ q: "", page: 1 });
  const [photos, setPhotos] = useState<LibraryPhoto[]>([]);
  const [more, setMore] = useState(false);
  const [provider, setProvider] = useState<ProviderId | null>(null);
  const [loading, setLoading] = useState(true);
  const [choosing, setChoosing] = useState<number | string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const failed = t("Die Bildbibliothek hat nicht geantwortet.", "The image library did not answer.");

  const loadKey = JSON.stringify([pageId, shown.q, shown.page]);
  const [loadSeen, setLoadSeen] = useState(loadKey);
  if (loadSeen !== loadKey) {
    setLoadSeen(loadKey);
    setLoading(true);
  }
  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const params = new URLSearchParams({ pageId, resultPage: String(shown.page) });
        if (shown.q) params.set("q", shown.q);
        const result = await json<{ photos: LibraryPhoto[]; more: boolean; provider?: ProviderId }>(
          await fetch(`/api/image-library/search?${params}`, { signal: controller.signal, cache: "no-store" }),
          failed,
        );
        if (controller.signal.aborted) return;
        setPhotos(result.photos);
        setMore(result.more);
        if (result.provider) setProvider(result.provider);
        onError("");
      } catch (error) {
        if (controller.signal.aborted) return;
        setPhotos([]);
        setMore(false);
        onError(documentError(error, shown.q));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })().catch(documentFailed);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId, shown.q, shown.page]);

  // Downloads the photo into the page (POST /api/image-library/import).
  async function choose(photo: Pick<LibraryPhoto, "id">, fromRandom = false) {
    if (!fromRandom && needsConnection()) return;
    setChoosing(photo.id);
    if (!fromRandom) onBusy(true);
    onError("");
    try {
      const result = await json<LibraryPick>(
        await fetch("/api/image-library/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pageId, ...(!!rowId && { rowId }), photoId: photo.id }),
        }),
        failed,
      );
      if (active()) onPick(result);
    } catch (error) {
      if (active()) onError(documentError(error, query, title));
    } finally {
      if (active()) {
        setChoosing(null);
        if (!fromRandom) onBusy(false);
      }
    }
  }
  // "Zufällig": one photo for the title (else any), taken at once.
  async function random() {
    if (needsConnection()) return;
    onBusy(true);
    onError("");
    try {
      const params = new URLSearchParams({ pageId });
      const q = query.trim() || title;
      if (q) params.set("q", q.slice(0, 100));
      const { photo } = await json<{ photo: LibraryPhoto }>(await fetch(`/api/image-library/random?${params}`, { cache: "no-store" }), failed);
      if (active()) await choose(photo, true);
    } catch (error) {
      if (active()) onError(documentError(error, query, title));
    } finally {
      if (active()) onBusy(false);
    }
  }
  const go = (page: number) => {
    setShown((prior) => ({ ...prior, page }));
    list.current?.focus();
  };

  return (
    <div className="cover-library">
      <form
        role="search"
        className="cover-library-search flex flex-wrap gap-fixed-8"
        onSubmit={(event) => {
          event.preventDefault();
          setShown({ q: query.trim().slice(0, 100), page: 1 });
        }}
      >
        <input
          type="search"
          value={query}
          maxLength={100}
          placeholder={t("Fotos suchen, z. B. Berge", "Search photos, e.g. mountains")}
          aria-label={t("Fotos suchen", "Search photos")}
          onChange={(event) => setQuery(event.target.value)}
        />
        <button type="submit" className="button">
          <MagnifyingGlass size={16} aria-hidden />
          {t("Suchen", "Search")}
        </button>
        <button type="button" className="button" onClick={random} title={t("Ein Foto passend zum Titel, sonst ein zufälliges", "A photo matching the title, else a random one")}>
          <Shuffle size={16} aria-hidden />
          {t("Zufällig", "Random")}
        </button>
      </form>
      <p className="cover-library-caption muted" aria-live="polite">
        {loading
          ? t("Fotos werden geladen …", "Loading photos …")
          : photos.length
            ? shown.q
              ? t(`Fotos zu „${shown.q}“`, `Photos for “${shown.q}”`)
              : t("Ausgewählte Fotos", "Curated photos")
            : t("Keine Fotos gefunden.", "No photos found.")}
      </p>
      <ul className="cover-library-grid [list-style:none] m-[0] p-fixed-4 display-grid grid-cols-[repeat(auto-fill,_minmax(theme(--spacing-fixed-140),_1fr))] gap-fixed-10 max-h-fixed-320 overflow-y-auto overscroll-contain" ref={list} tabIndex={-1} aria-label={t("Fotos", "Photos")} aria-busy={loading}>
        {photos.map((photo) => {
          // Openverse's works may have no known creator: their title instead.
          const byline = photo.credit.author || photo.credit.title || photo.credit.license || "";
          return (
            <li key={photo.id}>
              <button
                type="button"
                className="cover-library-pick relative block w-full p-[0] overflow-hidden"
                aria-label={photo.alt ? `${photo.alt} – ${byline}` : t(`Bild von ${byline}`, `Image by ${byline}`)}
                aria-busy={choosing === photo.id}
                onClick={() => choose(photo)}
              >
                <img src={photo.thumbnail} alt="" loading="lazy" />
                <span className="cover-library-author absolute left-[0] right-[0] bottom-[0] p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-6)] [background:theme(--color-cover-credit)] text-cover-white [font-size:var(--text-sm)] text-left whitespace-nowrap overflow-hidden text-ellipsis">{byline}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="cover-library-footer flex flex-wrap items-center justify-between gap-fixed-8">
        <div className="cover-library-pages inline-flex items-center gap-fixed-6">
          <button type="button" className="icon-button" disabled={loading || shown.page <= 1} aria-label={t("Vorherige Seite", "Previous page")} title={t("Vorherige Seite", "Previous page")} onClick={() => go(shown.page - 1)}>
            <CaretLeft size={16} aria-hidden />
          </button>
          <span className="muted">{t(`Seite ${shown.page}`, `Page ${shown.page}`)}</span>
          <button type="button" className="icon-button" disabled={loading || !more} aria-label={t("Nächste Seite", "Next page")} title={t("Nächste Seite", "Next page")} onClick={() => go(shown.page + 1)}>
            <CaretRight size={16} aria-hidden />
          </button>
        </div>
        {provider && <ProviderNote provider={provider} t={t} />}
      </div>
    </div>
  );
}

// Where the pictures come from, as the providers ask to say.
function ProviderNote({ provider, t }: { provider: ProviderId; t: (de: string, en: string) => string }) {
  const link = (href: string, name: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {name}
    </a>
  );
  return (
    <p className="cover-library-source muted">
      {provider === "pexels" ? (
        <>
          {t("Fotos von", "Photos provided by")} {link("https://www.pexels.com", "Pexels")}
        </>
      ) : provider === "pixabay" ? (
        <>
          {t("Bilder von", "Images provided by")} {link("https://pixabay.com", "Pixabay")}
        </>
      ) : (
        <>
          {t("Frei lizenzierte Werke über", "Openly licensed works via")} {link("https://openverse.org", "Openverse")}
        </>
      )}
    </p>
  );
}
