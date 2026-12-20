"use client";
import { errorMessage } from "@/modules/platform/error-message";
import { postUpload } from "@/modules/ui/upload-progress";
import { serverMessage } from "@/modules/i18n/server-message";
import { useT } from "@/modules/i18n/ui/i18n";
import { needsConnection } from "./ui";
import { useRef, useState, type KeyboardEvent } from "react";
import { columnsFromTops, nextGridIndex } from "@/modules/ui/menu-keys";
import { imageAccept, type PageImage } from "@/modules/ui/page-appearance";
import { compressImage } from "@/modules/ui/image-compress";
import { idempotencyHeaders } from "@/modules/platform/idempotency-key";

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
  // Roving focus (#771): one option is in the tab order – the chosen
  // image, else the first; the arrow keys move in the grid (Up and Down by
  // a row), Home and End to the first and last, Enter and Space choose (the
  // options are buttons). Escape closes the dialog around it as before.
  const grid = useRef<HTMLDivElement | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const chosen = all.findIndex((i) => i.url === current);
  const at = Math.max(0, focused ? all.findIndex((i) => i.url === focused) : chosen);
  function move(event: KeyboardEvent<HTMLDivElement>) {
    const options = [...(grid.current?.querySelectorAll<HTMLButtonElement>("[role='option']") ?? [])];
    const from = options.findIndex((item) => item === document.activeElement);
    const columns = columnsFromTops(options.map((o) => o.offsetTop));
    const next = nextGridIndex(event.key, from < 0 ? at : from, options.length, columns);
    if (next === null) return;
    event.preventDefault();
    options[next]?.focus();
    setFocused(all[next]?.url ?? null);
  }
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
      <label className="button">
        {t("Bild hochladen", "Upload image")}
        <input
          type="file"
          accept={imageAccept}
          hidden
          disabled={busy}
          onChange={async (event) => {
            const picked = event.target.files?.[0];
            event.target.value = "";
            if (!picked || needsConnection()) return;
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
              setError(errorMessage(e) ?? "");
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      <p className="muted">
        {t("Quadratische Bilder wirken am besten · PNG, JPEG, GIF, WebP oder AVIF · maximal 10 MB", "Square images work best · PNG, JPEG, GIF, WebP or AVIF · at most 10 MB")}
      </p>
      {all.length > 0 && (
        <div
          className="icon-image-grid display-grid grid-cols-[repeat(auto-fill,_minmax(theme(--spacing-fixed-64),_1fr))] gap-fixed-8 w-full"
          ref={grid}
          role="listbox"
          aria-label={t("Bilder dieser Seite", "Images on this page")}
          onKeyDown={move}
        >
          {all.map((image, n) => (
            <button
              key={image.url}
              type="button"
              role="option"
              tabIndex={n === at ? 0 : -1}
              onFocus={() => setFocused(image.url)}
              aria-selected={current === image.url}
              aria-label={t(`${image.name} als Seitensymbol`, `${image.name} as page icon`)}
              disabled={busy}
              onClick={async () => { await choose(image.url); }}
            >
              <img src={image.url} alt="" />
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="lifecycle-error text-danger wrap-anywhere">
          {error}
        </p>
      )}
    </div>
  );
}
