"use client";
// Putting pictures and stickers on notebook sheets: the "Insert" menu of
// the notebook bar (picture from a file, a photo with the camera, a picture
// already attached to the page, stickers), pasting a picture (⌘V) and
// dropping files onto a sheet. A new picture lands in the middle of what
// is visible of the current sheet (dropped: where it was dropped), in its
// frame, ready to move, resize, turn or crop (modules/notebooks/ui/ink/ink-picture.tsx).
import type { NotebookInsert } from "@/modules/notebooks/ui/use-notebook-insert";
export { useNotebookInsert, type NotebookInsert } from "@/modules/notebooks/ui/use-notebook-insert";
import { useRef, useState } from "react";
import { useEventListener } from "@/modules/ui/ui/browser-effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { errorMessage } from "@/modules/platform/error-message";
import { Camera, Image as ImageIcon, Images, Plus, Sticker } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, reportError } from "@/modules/ui/ui/ui";
import { useMenuPlacement } from "./ink/menu-placement";
import type { InkEditor } from "./ink/use-ink-editor";
import { notebookPictures, PICTURE_TYPES, type NotebookPicture } from "./notebook-media";
import { StickerPanel } from "./sticker-panel";

// The "Insert" button of the notebook bar and what it opens.
export function NotebookInsertMenu({ pageId, editor, insert, current, onError }: { pageId: string; editor: InkEditor; insert: NotebookInsert; current: () => string; onError: (message: string) => void }) {
  const t = useT();
  const placeMenu = useMenuPlacement();
  const [open, setOpen] = useState(false);
  const [pictures, setPictures] = useState<NotebookPicture[] | null>(null);
  const [stickers, setStickers] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const activePageRef = useLiveRef(pageId);
  useEventListener(open ? globalThis.document : null, "pointerdown", (event) => {
    if (!(event.target instanceof Node) || !anchor.current?.contains(event.target)) setOpen(false);
  }, true);
  useEventListener(open ? globalThis.window : null, "keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    setOpen(false);
  }, true);
  const choose = (input: React.RefObject<HTMLInputElement | null>) => {
    setOpen(false);
    input.current?.click();
  };
  const openPictures = async () => {
    setOpen(false);
    try {
      const items = await notebookPictures(pageId);
      if (activePageRef.current === pageId) setPictures(items);
    } catch (e) {
      if (activePageRef.current === pageId) onError(errorMessage(e) || t("Anfrage fehlgeschlagen", "Request failed"));
    }
  };
  const onFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    if (files.length) insert.insertFiles(files).catch((cause) => reportError(cause));
  };
  return (
    <div className="notebook-menu-anchor" ref={anchor}>
      <button
        type="button"
        className="icon-button"
        aria-label={t("Bild oder Sticker einfügen", "Insert picture or sticker")}
        title={t("Bild oder Sticker einfügen", "Insert picture or sticker")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <ImageIcon size={18} />
      </button>
      {open && (
        <div ref={placeMenu} className="ink-menu notebook-menu" role="menu" aria-label={t("Einfügen", "Insert")}>
          <button type="button" role="menuitem" onClick={() => choose(fileInput)}>
            <Plus size={16} /> {t("Bild aus Datei …", "Picture from file …")}
          </button>
          <button type="button" role="menuitem" onClick={() => choose(cameraInput)}>
            <Camera size={16} /> {t("Foto aufnehmen …", "Take photo …")}
          </button>
          <button type="button" role="menuitem" onClick={openPictures}>
            <Images size={16} /> {t("Bild dieser Seite …", "Picture of this page …")}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setStickers(true);
            }}
          >
            <Sticker size={16} /> {t("Sticker …", "Stickers …")}
          </button>
        </div>
      )}
      <input ref={fileInput} type="file" accept={`${PICTURE_TYPES},application/pdf`} multiple hidden onChange={onFiles} />
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden onChange={onFiles} />
      <Modal open={!!pictures} onClose={() => setPictures(null)} title={t("Bild dieser Seite", "Picture of this page")} className="notebook-pictures-dialog" sheet>
        {pictures && !pictures.length && <p className="notebook-library-empty">{t("Diese Seite hat noch keine Bilder.", "This page has no pictures yet.")}</p>}
        <div className="notebook-library-grid display-grid gap-fixed-10 mt-fixed-10">
          {pictures?.map((picture) => (
            <button
              key={picture.id}
              type="button"
              className="notebook-library-tile display-grid justify-items-center content-center gap-fixed-6 min-h-fixed-72 p-fixed-8 [line-height:1.2]"
              title={picture.name}
              onClick={(e) => {
                const img = e.currentTarget.querySelector("img");
                setPictures(null);
                insert.insertPicture(picture, img?.naturalWidth ? { width: img.naturalWidth, height: img.naturalHeight } : undefined);
              }}
            >
              <img src={picture.url} alt="" loading="lazy" />
              <span>{picture.name}</span>
            </button>
          ))}
        </div>
      </Modal>
      <StickerPanel open={stickers} onClose={() => setStickers(false)} pageId={pageId} editor={editor} insert={insert} current={current} onError={onError} />
    </div>
  );
}
