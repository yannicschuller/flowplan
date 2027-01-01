"use client";
import { postUpload } from "@/lib/upload-progress";
import { serverMessage } from "@/lib/server-message";
import { useT } from "./i18n";
import { needsConnection } from "./ui";
import { useState } from "react";
import { FileButton } from "./file-button";
import { gridKeys, tabStop } from "./choice-keys";
import { imageAccept, type PageImage } from "@/lib/page-appearance";
import { compressImage } from "@/lib/image-compress";
import { idempotencyHeaders } from "@/lib/idempotency-key";

// Image icons are uploaded to (or chosen from) the images of a page; database
// records use the images of their database page.
export function IconImagePicker({
  pageId,
  current,
  images,
  onSelect,
}: {
  pageId: string;
  current: string;
  images: PageImage[];
  onSelect: (icon: string) => Promise<void>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [uploads, setUploads] = useState<PageImage[]>([]);
  const all = [
    ...new Map([...uploads, ...images].map((i) => [i.url, i])).values(),
  ];
  // One Tab stop (#771): the chosen image, else the first; the arrow keys
  // move in the grid, Enter and Space choose (the options are buttons).
  // Escape closes the dialog around it as before.
  const chosen = all.findIndex((i) => i.url === current);
  async function choose(url: string) {
    setBusy(true);
    setError("");
    try {
      await onSelect(url);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="icon-image-picker">
      <FileButton
        accept={imageAccept}
        disabled={busy}
        onFiles={async ([picked]) => {
          if (needsConnection()) return;
          const file = await compressImage(picked);
          if (file.size > 10 * 1024 * 1024) {
            setError(t("Maximal 10 MB pro Bild.", "At most 10 MB per image."));
            return;
          }
          setBusy(true);
          setError("");
          try {
            const body = new FormData();
            body.set("pageId", pageId);
            body.set("file", file);
            body.set("purpose", "cover");
            const response = await postUpload(body, { headers: idempotencyHeaders() });
            const result = await response.json();
            if (!response.ok)
              throw new Error(serverMessage(result.error) || t("Upload fehlgeschlagen. Versuche es noch einmal.", "Upload failed. Try again."));
            setUploads((prior) => [...prior, result]);
            await onSelect(result.url);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {t("Bild hochladen", "Upload image")}
      </FileButton>
      <p className="muted">
        {t("Quadratische Bilder wirken am besten · PNG, JPEG, GIF, WebP oder AVIF · maximal 10 MB", "Square images work best · PNG, JPEG, GIF, WebP or AVIF · at most 10 MB")}
      </p>
      {all.length > 0 && (
        <div
          className="icon-image-grid"
          role="listbox"
          aria-label={t("Bilder dieser Seite", "Images on this page")}
          onKeyDown={gridKeys}
        >
          {all.map((image, n) => (
            <button
              key={image.url}
              type="button"
              role="option"
              tabIndex={tabStop(n, chosen)}
              aria-selected={current === image.url}
              aria-label={t(`${image.name} als Seitensymbol`, `${image.name} as page icon`)}
              disabled={busy}
              onClick={() => void choose(image.url)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={image.url} alt="" />
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="lifecycle-error">
          {error}
        </p>
      )}
    </div>
  );
}
