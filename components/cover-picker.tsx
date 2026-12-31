"use client";
import { postUpload } from "@/lib/upload-progress";
import { serverMessage } from "@/lib/server-message";
import { focusKeys } from "./choice-keys";
import { useT } from "./i18n";
import { colorName } from "@/lib/color-names";
import { useEffect, useId, useRef, useState } from "react";
import { loadView } from "./load-view";
import { ArrowClockwise, ArrowCounterClockwise, Crop, PencilSimple, Trash, UploadSimple } from "@phosphor-icons/react";
import dynamic from "next/dynamic";
import { CoverView } from "./cover-frame";
import { isPlainView, PLAIN_VIEW, rotateView, splitViewSource, viewSource, type ImageView } from "@/lib/image-view";

// Cropping (#804), loaded when opened.
const ImageCropDialog = dynamic(() => loadView(() => import("./image-crop").then((m) => m.ImageCropDialog)), { ssr: false });
// "Bildbibliothek" (#831), loaded when its tab opens.
const CoverLibrary = dynamic(() => loadView(() => import("./cover-library").then((m) => m.CoverLibrary)), { ssr: false });
// "Mediathek" (#947): images of other pages, loaded when its tab opens.
const MediaPickerList = dynamic(() => loadView(() => import("./media-picker").then((m) => m.MediaPickerList)), { ssr: false });
import { Modal, needsConnection } from "./ui";
import {
  imageAccept,
  imageFileId,
  pageAppearance,
  type PageAppearance,
  type PageImage,
} from "@/lib/page-appearance";
import type { Page } from "@/lib/types";
import type { MediaItem } from "@/lib/media-library";
import { compressImage } from "@/lib/image-compress";
import { idempotencyHeaders } from "@/lib/idempotency-key";
import { primePlaceholder } from "./image-placeholder";
import { COVER_DRAWING_NAME, inkFromPng, isCoverDrawing } from "@/lib/cover-drawing";
import { coverCredit } from "@/lib/cover-credit";
import { CoverCreditLine } from "./cover-credit";
import type { InkDoc } from "@/lib/ink/model";

// The drawing canvas, loaded only when "Zeichnen" is chosen.
const CoverDraw = dynamic(() => loadView(() => import("./cover-draw")), { ssr: false });

// Whether each of the page's images is used, from the media library
// (GET /api/media?page=…, lib/file-usage.ts): at most this many calls of 60.
const USAGE_CALLS = 10;
type Usage = Map<string, Pick<MediaItem, "unused" | "canDelete">>;

// Whether the image library is there (GET /api/image-library/status): asked
// once per minute at most, a refusal or no connection counts as "no".
let libraryKnown: { at: number; enabled: Promise<boolean> } | null = null;
function libraryEnabled() {
  if (!libraryKnown || Date.now() - libraryKnown.at > 60_000)
    libraryKnown = {
      at: Date.now(),
      enabled: fetch("/api/image-library/status", { cache: "no-store" })
        .then(async (response) => response.ok && !!((await response.json()) as { enabled?: boolean }).enabled)
        .catch(() => false),
    };
  return libraryKnown.enabled;
}

// The cover dialog. Existing images of the page that nothing refers to any
// more (a replaced or removed cover, #396) are marked "Nicht verwendet" and,
// for those who may delete the page's files, can be moved to the trash: the
// media library's file.delete (lib/file-trash.ts) with `unusedOnly`, so an
// image that is in use again meanwhile stays. Never in end-to-end encrypted
// spaces – the server cannot tell whether their files are used.
export function CoverPicker({
  page,
  images,
  onSave,
  onClose,
  removeImage,
  positioned = true,
  rowId,
  title,
}: {
  positioned?: boolean;
  // A record's cover: the record (its rights) and its title ("Zufällig").
  rowId?: string;
  title?: string;
  page: Page;
  images: PageImage[];
  onSave: (
    appearance: PageAppearance,
    base: PageAppearance,
  ) => Promise<boolean>;
  onClose: () => void;
  // Moves the file to the trash (file.delete with unusedOnly); throws on
  // failure. Without it the dialog offers no removal.
  removeImage?: (fileId: string) => Promise<unknown>;
}) {
  const t = useT();
  const [base, setBase] = useState(() => pageAppearance(page));
  const [cover, setCover] = useState(base.cover);
  const [position, setPosition] = useState(base.coverPosition);
  // Opened from the page's kept copy (shown while the fresh one loads, lib/
  // swr-cache.ts): the fresh cover arrives a moment later. Untouched, the
  // dialog follows it, so saving does not report the page as changed in
  // between; with a choice made, its base stays and saving says so.
  const live = pageAppearance(page);
  const touched = cover !== base.cover || position !== base.coverPosition;
  useEffect(() => {
    if (touched || (live.cover === base.cover && live.coverPosition === base.coverPosition)) return;
    setBase(live);
    setCover(live.cover);
    setPosition(live.coverPosition);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live.cover, live.coverPosition]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uploads, setUploads] = useState<PageImage[]>([]);
  const [fileName, setFileName] = useState("");
  const uploadId = useId();
  const image = !!imageFileId(cover);
  // The picture and its crop and turn (#804, kept in the fragment).
  const { src: coverSrc, view: coverView } = splitViewSource(cover);
  const [cropping, setCropping] = useState(false);
  const turnCover = (view: ImageView) => setCover(viewSource(coverSrc, view, "#"));
  const [usage, setUsage] = useState<Usage>(new Map()),
    [usageRound, setUsageRound] = useState(0),
    [removed, setRemoved] = useState<Set<string>>(new Set()),
    [confirm, setConfirm] = useState<PageImage | null>(null),
    [removing, setRemoving] = useState(false),
    [notice, setNotice] = useState(""),
    list = useRef<HTMLUListElement>(null),
    justRemoved = useRef(false),
    [drawing, setDrawing] = useState<{ ink: InkDoc | null } | null>(null),
    // "Eigene Bilder" or "Bildbibliothek" (#831), the latter only when the
    // instance has it.
    // "Mediathek": an image of any page this person reads (#947).
    [tab, setTab] = useState<"own" | "media" | "library">("own"),
    [library, setLibrary] = useState(false);
  useEffect(() => {
    let live = true;
    void libraryEnabled().then((enabled) => live && setLibrary(enabled));
    return () => {
      live = false;
    };
  }, []);
  const canRemove = !!removeImage;
  useEffect(() => {
    if (!canRemove) return;
    const controller = new AbortController();
    void (async () => {
      const found: Usage = new Map();
      for (let offset = 0, call = 0; call < USAGE_CALLS; call++) {
        const response = await fetch(
          `/api/media?${new URLSearchParams({ workspace: page.workspace_id, page: page.id, kind: "image", offset: String(offset) })}`,
          { signal: controller.signal, cache: "no-store" },
        );
        if (!response.ok) return;
        const data = (await response.json()) as { items: MediaItem[]; total: number };
        for (const item of data.items) found.set(item.id, { unused: item.unused, canDelete: item.canDelete });
        offset += data.items.length;
        if (!data.items.length || offset >= data.total) break;
      }
      if (!controller.signal.aborted) setUsage(found);
    })().catch(() => {
      // Offline or refused: no marks, nothing offered for removal.
    });
    return () => controller.abort();
  }, [canRemove, page.id, page.workspace_id, usageRound]);
  const existing = [
    ...new Map(
      [...uploads, ...images]
        .filter((item) => !removed.has(item.id))
        .map((item) => [item.url, item]),
    ).values(),
  ];
  async function remove(item: PageImage) {
    if (!removeImage || needsConnection()) return;
    setRemoving(true);
    setError("");
    setNotice("");
    try {
      await removeImage(item.id);
      justRemoved.current = true;
      setRemoved((prior) => new Set(prior).add(item.id));
      setNotice(
        t(
          `„${item.name}“ ist jetzt im Papierkorb. Von dort kannst du es wiederherstellen.`,
          `“${item.name}” is in the trash now. You can restore it from there.`,
        ),
      );
      setUsageRound((n) => n + 1);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setRemoving(false);
      setConfirm(null);
    }
  }
  // Uploads a cover image (a file or a drawing) and chooses it. A refusal
  // shows in this dialog, or – for a drawing – is thrown to the drawing's
  // own dialog.
  async function upload(file: File, { rethrow = false } = {}) {
    if (file.size > 10 * 1024 * 1024) {
      const message = t("Maximal 10 MB pro Bild.", "At most 10 MB per image.");
      if (rethrow) throw new Error(message);
      setError(message);
      return false;
    }
    setBusy(true);
    setError("");
    try {
      const body = new FormData();
      body.set("pageId", page.id);
      body.set("file", file);
      body.set("purpose", "cover");
      const response = await postUpload(body, { headers: idempotencyHeaders() });
      const result = await response.json();
      if (!response.ok)
        throw new Error(serverMessage(result.error) || t("Upload fehlgeschlagen. Versuche es noch einmal.", "Upload failed. Try again."));
      primePlaceholder(result.url, result.placeholder);
      setUploads((prior) => [...prior, result]);
      setCover(result.url);
      setPosition(50);
      return true;
    } catch (error) {
      if (rethrow) throw error;
      setError((error as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  // "Zeichnen": a new drawing, or the chosen drawn cover again with its ink
  // (kept inside its PNG, lib/cover-drawing.ts).
  const chosenItem = image ? existing.find((item) => item.url === coverSrc) : undefined;
  const chosenCredit = image ? coverCredit(cover, existing) : null;
  const redraw = isCoverDrawing(chosenItem?.name);
  async function startDrawing() {
    if (!redraw || !chosenItem) return setDrawing({ ink: null });
    setBusy(true);
    try {
      const response = await fetch(chosenItem.url, { cache: "no-store" });
      setDrawing({ ink: response.ok ? inkFromPng(new Uint8Array(await response.arrayBuffer())) : null });
    } catch {
      setDrawing({ ink: null });
    } finally {
      setBusy(false);
    }
  }
  async function save(value = cover) {
    setBusy(true);
    setError("");
    try {
      if (await onSave({ cover: value, coverPosition: position }, base))
        onClose();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      sheet
      className="cover-dialog"
      title={t("Cover auswählen", "Choose cover")}
      onClose={() => {
        if (!busy && !removing) onClose();
      }}
    >
      <div
        className="cover-preview"
        style={{ backgroundColor: cover.startsWith("#") ? cover : undefined }}
      >
        {chosenCredit && <CoverCreditLine credit={chosenCredit} t={t} />}
        {image ? (
          isPlainView(coverView) ? (
            <img
              src={coverSrc}
              alt={t("Cover-Vorschau", "Cover preview")}
              style={{ objectPosition: `50% ${position}%` }}
            />
          ) : (
            <CoverView src={coverSrc} view={coverView} position={`50% ${position}%`} alt={t("Cover-Vorschau", "Cover preview")} />
          )
        ) : (
          !cover && <span className="muted">{t("Kein Cover", "No cover")}</span>
        )}
      </div>
      {/* Crop and turn the picture (#804); the file stays as it is. */}
      {image && (
        <div className="cover-view-tools" role="group" aria-label={t("Bild bearbeiten", "Edit image")}>
          <button type="button" className="button" disabled={busy} onClick={() => setCropping(true)}>
            <Crop size={16} aria-hidden />
            {t("Zuschneiden", "Crop")}
          </button>
          <button
            type="button"
            className="icon-button"
            disabled={busy}
            aria-label={t("90° nach links drehen", "Rotate 90° left")}
            title={t("90° nach links drehen", "Rotate 90° left")}
            onClick={() => turnCover(rotateView(coverView, -1))}
          >
            <ArrowCounterClockwise size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="icon-button"
            disabled={busy}
            aria-label={t("90° nach rechts drehen", "Rotate 90° right")}
            title={t("90° nach rechts drehen", "Rotate 90° right")}
            onClick={() => turnCover(rotateView(coverView, 1))}
          >
            <ArrowClockwise size={16} aria-hidden />
          </button>
          {!isPlainView(coverView) && (
            <button type="button" className="text-button" disabled={busy} onClick={() => turnCover(PLAIN_VIEW)}>
              {t("Zurücksetzen", "Reset")}
            </button>
          )}
        </div>
      )}
      {cropping && image && (
        <ImageCropDialog
          src={coverSrc}
          view={coverView}
          onClose={() => setCropping(false)}
          onApply={(view) => {
            turnCover(view);
            setCropping(false);
          }}
        />
      )}
      <div className="cover-tabs" role="tablist" aria-label={t("Quelle des Covers", "Cover source")} onKeyDown={focusKeys}>
        {(
          [
            ["own", t("Farben & eigene Bilder", "Colours & own images")],
            ["media", t("Mediathek", "Media library")],
            ...(library ? ([["library", t("Bildbibliothek", "Image library")]] as const) : []),
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            id={`${uploadId}-tab-${value}`}
            aria-selected={tab === value}
            tabIndex={tab === value ? 0 : -1}
            aria-controls={`${uploadId}-panel`}
            className={tab === value ? "cover-tab active" : "cover-tab"}
            onClick={() => setTab(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <div id={`${uploadId}-panel`} role="tabpanel" aria-labelledby={`${uploadId}-tab-${tab}`}>
      <fieldset disabled={busy} className="cover-controls">
        {tab === "media" ? (
          <MediaPickerList
            workspaceId={page.workspace_id}
            pageId={page.id}
            filters={["images"]}
            onBusy={setBusy}
            onPick={(result) => {
              // The image stays one file of its page, linked to this one
              // (media.use), so it may be the cover here.
              setUploads((prior) => (prior.some((u) => u.id === result.id) ? prior : [...prior, { id: result.id, url: result.url, name: result.name }]));
              setCover(result.url);
              setPosition(50);
              setError("");
              setTab("own");
            }}
          />
        ) : library && tab === "library" ? (
          <CoverLibrary
            pageId={page.id}
            rowId={rowId}
            title={(title ?? page.title ?? "").trim()}
            onBusy={setBusy}
            onPick={(result) => {
              primePlaceholder(result.url, result.placeholder);
              setUploads((prior) => [...prior, { id: result.id, url: result.url, name: result.name, credit: result.credit }]);
              setCover(result.url);
              setPosition(50);
              setError("");
            }}
            onError={setError}
          />
        ) : (
        <>
        <h3 className="cover-group-title">{t("Farbe", "Colour")}</h3>
        <div className="cover-colors">
          {[
            "#dce7f5",
            "#cdded8",
            "#f1dfc8",
            "#e2dded",
            "#263b55",
            "#c4d4e6",
          ].map((color) => (
            <button
              type="button"
              aria-label={t(`Cover ${colorName(color, t)}`, `Cover ${colorName(color, t)}`)}
              aria-pressed={cover === color}
              key={color}
              style={{ background: color }}
              onClick={() => setCover(color)}
            />
          ))}
        </div>
        {/* The file field as one of Flowplan's buttons: the input stays
            focusable but hidden, its label is the button. */}
        <h3 className="cover-group-title">{t("Eigenes Bild", "Own image")}</h3>
        <div className="file-pick">
          <input
            id={uploadId}
            type="file"
            className="sr-only"
            accept={imageAccept}
            aria-describedby={`${uploadId}-name`}
            onChange={async (event) => {
              const picked = event.target.files?.[0];
              event.target.value = "";
              if (!picked || needsConnection()) return;
              setFileName(picked.name);
              await upload(await compressImage(picked));
            }}
          />
          <label htmlFor={uploadId} className="button">
            <UploadSimple size={16} aria-hidden />
            {t("Coverbild hochladen", "Upload cover image")}
          </label>
          <button type="button" className="button cover-draw-start" onClick={() => void startDrawing()}>
            <PencilSimple size={16} aria-hidden />
            {redraw ? t("Zeichnung bearbeiten", "Edit drawing") : t("Zeichnen", "Draw")}
          </button>
        </div>
        {/* The chosen file, or before one is chosen what may be uploaded. */}
        <p id={`${uploadId}-name`} className="file-pick-name muted">
          {fileName || t("PNG, JPEG, GIF, WebP oder AVIF · maximal 10 MB", "PNG, JPEG, GIF, WebP or AVIF · at most 10 MB")}
        </p>
        {/* The page's images as a list of pictures to pick (pressed: the
            chosen one); unused ones carry a mark and "Entfernen". */}
        {existing.length > 0 && (
          <fieldset className="cover-images">
            <legend className="cover-group-title">{t("Vorhandenes Bild", "Existing image")}</legend>
            <ul className="cover-image-list" ref={list} tabIndex={-1} aria-label={t("Vorhandene Bilder", "Existing images")}>
              {existing.map((item) => {
                const selected = image && coverSrc === item.url;
                const state = usage.get(item.id);
                // The image chosen right now is about to be used: no mark.
                const unused = !!state?.unused && !selected;
                const hint = `${uploadId}-unused-${item.id}`;
                return (
                  <li key={item.id} className="cover-image">
                    <button
                      type="button"
                      className="cover-image-pick"
                      aria-pressed={selected}
                      aria-describedby={unused ? hint : undefined}
                      onClick={() => {
                        setCover(item.url);
                        setPosition(50);
                      }}
                    >
                      <img src={item.url} alt="" loading="lazy" />
                      <span className="cover-image-name" title={item.name}>
                        {item.name}
                      </span>
                    </button>
                    {unused && (
                      <span className="cover-image-meta">
                        <span id={hint} className="cover-image-unused">
                          {t("Nicht verwendet", "Not used")}
                        </span>
                        {state.canDelete && (
                          <button
                            type="button"
                            className="text-button danger cover-image-remove"
                            disabled={removing}
                            aria-label={t(`„${item.name}“ entfernen`, `Remove “${item.name}”`)}
                            onClick={() => setConfirm(item)}
                          >
                            <Trash size={14} aria-hidden />
                            {t("Entfernen", "Remove")}
                          </button>
                        )}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </fieldset>
        )}
        {notice && (
          <p className="cover-image-notice" role="status">
            {notice}
          </p>
        )}
        </>
        )}
        {image && positioned && (
          <label>
            {t("Bildausschnitt ·", "Image crop ·")}{" "}{Math.round(position)} %
            <input
              type="range"
              aria-label={t("Vertikale Coverposition", "Vertical cover position")}
              min="0"
              max="100"
              value={position}
              onChange={(event) => setPosition(Number(event.target.value))}
            />
            <span className="cover-position-labels">
              <small>{t("Oben", "Top")}</small>
              <small>{t("Unten", "Bottom")}</small>
            </span>
          </label>
        )}
      </fieldset>
      </div>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      {/* Removing apart on the left (a row of its own on phones),
          Cancel and Save together on the right. */}
      <div className="sd-dialog-footer">
      <div className="modal-actions cover-actions">
        <button className="button cover-remove" disabled={busy} onClick={() => save("")}>
          {t("Cover entfernen", "Remove cover")}
        </button>
        <button className="button" disabled={busy} onClick={onClose}>
          {t("Abbrechen", "Cancel")}
        </button>
        <button
          className="button primary"
          disabled={busy}
          onClick={() => save()}
        >
          {busy ? t("Bitte warten …", "Please wait …") : t("Speichern", "Save")}
        </button>
      </div>
      </div>
      {drawing && (
        <CoverDraw
          initial={drawing.ink}
          onClose={() => setDrawing(null)}
          onSave={(png) => upload(new File([png], COVER_DRAWING_NAME, { type: "image/png" }), { rethrow: true })}
        />
      )}
      <Modal sheet
        open={!!confirm}
        title={t("Bild entfernen", "Remove image")}
        onClose={() => {
          if (!removing) setConfirm(null);
        }}
        onCloseAutoFocus={(event) => {
          // The image went with its button: focus goes to the list.
          if (!justRemoved.current) return;
          justRemoved.current = false;
          event.preventDefault();
          list.current?.focus();
        }}
      >
        <p>
          {confirm &&
            t(
              `„${confirm.name}“ wird auf keiner Seite, in keinem Eintrag, Whiteboard oder Kommentar mehr verwendet. In den Papierkorb verschieben? Bis es endgültig gelöscht ist, kannst du es von dort wiederherstellen.`,
              `No page, record, whiteboard or comment uses “${confirm.name}” any more. Move it to the trash? Until it is deleted for good, you can restore it from there.`,
            )}
        </p>
        <div className="modal-actions">
          <button className="button" disabled={removing} onClick={() => setConfirm(null)}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button danger" disabled={removing} onClick={() => confirm && void remove(confirm)}>
            {removing ? t("Bitte warten …", "Please wait …") : t("In den Papierkorb", "Move to trash")}
          </button>
        </div>
      </Modal>
    </Modal>
  );
}
