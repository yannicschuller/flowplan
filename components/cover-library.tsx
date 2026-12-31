"use client";
// "Bildbibliothek" in the cover dialog (#831, #1128, lib/image-library.ts):
// pictures from the instance's provider (Pexels, Pixabay or Openverse) – search, "Zufällig" (one matching the title, else a random
// one) and pages of results. Everything through this server: thumbnails
// come from /api/image-library/thumb, a chosen photo is stored as a file of
// the page with its attribution, then chosen like an upload. Loaded only
// when the tab opens (components/cover-picker.tsx).
import "@/app/cover-library.css";
import { useEffect, useRef, useState } from "react";
import { ArrowClockwise, CaretLeft, CaretRight, ImageBroken, MagnifyingGlass, Shuffle } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { needsConnection } from "./ui";
import { serverMessage } from "@/lib/server-message";
import type { CoverCredit } from "@/lib/cover-credit";
import type { LibraryPhoto, ProviderId } from "@/lib/image-library";
import type { PlaceholderInfo } from "@/lib/image-placeholders";

export type LibraryPick = { id: string; url: string; name: string; mime: string; credit: CoverCredit; placeholder?: PlaceholderInfo };

async function json<T>(response: Response, fallback: string): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(serverMessage((body as { error?: string }).error) || fallback);
  return body as T;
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
  const [query, setQuery] = useState("");
  // What the results show: the query sent and the page of results.
  const [shown, setShown] = useState({ q: "", page: 1 });
  const [photos, setPhotos] = useState<LibraryPhoto[]>([]);
  // Thumbnails that did not load, by the picture's id: shown as such instead
  // of a broken image, and asked again on request (`tries` makes a new
  // address, or the browser would keep the failure).
  const [previews, setPreviews] = useState<Record<string, { failed: boolean; tries: number }>>({});
  const [more, setMore] = useState(false);
  const [provider, setProvider] = useState<ProviderId | null>(null);
  const [loading, setLoading] = useState(true);
  const [choosing, setChoosing] = useState<number | string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const failed = t("Die Bildbibliothek hat nicht geantwortet.", "The image library did not answer.");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void (async () => {
      try {
        const params = new URLSearchParams({ pageId, resultPage: String(shown.page) });
        if (shown.q) params.set("q", shown.q);
        const result = await json<{ photos: LibraryPhoto[]; more: boolean; provider?: ProviderId }>(
          await fetch(`/api/image-library/search?${params}`, { signal: controller.signal, cache: "no-store" }),
          failed,
        );
        setPreviews({});
        setPhotos(result.photos);
        setMore(result.more);
        if (result.provider) setProvider(result.provider);
        onError("");
      } catch (error) {
        if (controller.signal.aborted) return;
        setPhotos([]);
        setMore(false);
        onError((error as Error).message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageId, shown.q, shown.page]);

  // Downloads the photo into the page (POST /api/image-library/import).
  async function choose(photo: Pick<LibraryPhoto, "id">) {
    if (needsConnection()) return;
    setChoosing(photo.id);
    onBusy(true);
    onError("");
    try {
      const result = await json<LibraryPick>(
        await fetch("/api/image-library/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pageId, ...(rowId ? { rowId } : {}), photoId: photo.id }),
        }),
        failed,
      );
      onPick(result);
    } catch (error) {
      onError((error as Error).message);
    } finally {
      setChoosing(null);
      onBusy(false);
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
      await choose(photo);
    } catch (error) {
      onError((error as Error).message);
      onBusy(false);
    }
  }
  const go = (page: number) => {
    setShown((prior) => ({ ...prior, page }));
    list.current?.focus();
  };

  const incomplete = !loading && photos.some((photo) => previews[photo.id]?.failed);
  const reloadPreviews = () => {
    setPreviews((prior) => Object.fromEntries(Object.entries(prior).map(([id, p]) => [id, p.failed ? { failed: false, tries: p.tries + 1 } : p])));
    list.current?.focus();
  };

  return (
    <div className="cover-library">
      <form
        role="search"
        className="cover-library-search"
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
        <button type="button" className="button" onClick={() => void random()} title={t("Ein Foto passend zum Titel, sonst ein zufälliges", "A photo matching the title, else a random one")}>
          <Shuffle size={16} aria-hidden />
          {t("Zufällig", "Random")}
        </button>
      </form>
      <div className="cover-library-status">
        <p className="cover-library-caption muted" aria-live="polite">
          {loading
            ? t("Fotos werden geladen …", "Loading photos …")
            : photos.length
              ? shown.q
                ? t(`Fotos zu „${shown.q}“`, `Photos for “${shown.q}”`)
                : t("Ausgewählte Fotos", "Curated photos")
              : t("Keine Fotos gefunden.", "No photos found.")}
          {incomplete && <> · {t("Nicht alle Vorschaubilder konnten geladen werden.", "Not all previews could be loaded.")}</>}
        </p>
        {incomplete && (
          <button type="button" className="button" onClick={reloadPreviews}>
            <ArrowClockwise size={16} aria-hidden />
            {t("Vorschaubilder neu laden", "Reload previews")}
          </button>
        )}
      </div>
      <ul className="cover-library-grid" ref={list} tabIndex={-1} aria-label={t("Fotos", "Photos")} aria-busy={loading}>
        {photos.map((photo) => {
          // Openverse's works may have no known creator: their title instead.
          const byline = photo.credit.author || photo.credit.title || photo.credit.license || "";
          const preview = previews[photo.id];
          return (
            <li key={photo.id}>
              <button
                type="button"
                className="cover-library-pick"
                aria-label={photo.alt ? `${photo.alt} – ${byline}` : t(`Bild von ${byline}`, `Image by ${byline}`)}
                aria-busy={choosing === photo.id}
                onClick={() => void choose(photo)}
              >
                {preview?.failed ? (
                  // Still to be chosen: by its title, where it has one.
                  <span className="cover-library-missing">
                    <ImageBroken size={20} aria-hidden />
                    <span>{photo.alt || t("Keine Vorschau", "No preview")}</span>
                  </span>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={preview?.tries ? `${photo.thumbnail}&retry=${preview.tries}` : photo.thumbnail}
                    alt=""
                    loading="lazy"
                    onError={() => setPreviews((prior) => ({ ...prior, [photo.id]: { failed: true, tries: prior[photo.id]?.tries ?? 0 } }))}
                  />
                )}
                <span className="cover-library-author">{byline}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="cover-library-footer">
        <div className="cover-library-pages">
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
