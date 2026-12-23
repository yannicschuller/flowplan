"use client";
import { useCallback } from "react";
import { useEventListener } from "@/modules/ui/ui/browser-effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { errorMessage } from "@/modules/platform/error-message";
import { reportError } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import type { InkEditor } from "@/modules/notebooks/ui/ink/use-ink-editor";
import { clientToPage, type PageSize } from "@/modules/shared/ink/coords";
import { withAnswer } from "@/modules/notebooks/ink/answer-text";
import { placeImage } from "@/modules/notebooks/ink/image";
import { inkId, type InkImage } from "@/modules/shared/ink/model";
import { isPicture, preparePicture, uploadToPage, type NotebookPicture } from "@/modules/notebooks/ui/notebook-media";
import { CLIP_TYPE, getClip, type PdfClip } from "@/modules/ui/pdf-clip";

type XY = { x: number; y: number };

// Points per pixel of a picture (96 per inch).
const PX = 0.75;

export function useNotebookInsert({
  pageId,
  editor,
  sizeOf,
  current,
  canEdit,
  onError,
  onBusy,
  onPdf,
  onClip,
  refuse,
}: {
  // Said instead of uploading (guests of an edit link, #280).
  refuse?: string;
  pageId: string;
  editor: InkEditor;
  sizeOf: (sheetId: string) => PageSize | undefined;
  current: () => string;
  canEdit: boolean;
  onError: (message: string) => void;
  onBusy: (text: string) => void;
  // A PDF dropped or pasted: imported as sheets.
  onPdf?: (file: File) => void;
  // A region of a PDF dragged from the side panel (#392, modules/ui/pdf-clip.ts).
  onClip?: (clip: PdfClip, sheetId: string, at: XY | null) => void;
}) {
  const t = useT();
  const activeRef = useLiveRef({ pageId, canEdit, refuse, onBusy, onError });
  // The middle of what is visible of a sheet, in its page units.
  const visibleCentre = useCallback((sheetId: string): XY | null => {
    const layer = document.querySelector<HTMLElement>(`.notebook-sheet[data-sheet="${CSS.escape(sheetId)}"] .ink-layer`);
    const size = sizeOf(sheetId);
    if (!layer || !size) return null;
    const rect = layer.getBoundingClientRect();
    const top = Math.max(rect.top, 0),
      bottom = Math.min(rect.bottom, window.innerHeight);
    const left = Math.max(rect.left, 0),
      right = Math.min(rect.right, window.innerWidth);
    if (bottom <= top || right <= left) return null;
    return clientToPage((left + right) / 2, (top + bottom) / 2, rect, size);
  }, [sizeOf]);

  // False when the sheet holds no more elements (said through onError).
  const place = useCallback((sheetId: string, item: Omit<InkImage, "x" | "y" | "w" | "h" | "id" | "type">, natural: { width: number; height: number }, at?: XY | null, max = 0.6) => {
    const size = sizeOf(sheetId);
    if (!size) return false;
    const box = placeImage(natural, size, { at: at ?? visibleCentre(sheetId), max });
    const image: InkImage = { id: inkId(), type: "image", ...box, ...item };
    const next = withAnswer(editor.docRef.current.pages[sheetId] || [], [image]);
    if (!next) {
      onError(t("Hier ist kein Platz für weitere Elemente.", "There is no room for more elements here."));
      return false;
    }
    editor.change(sheetId, () => next);
    editor.pick({ page: sheetId, id: image.id });
    return true;
  }, [editor, onError, sizeOf, t, visibleCentre]);

  // Files from the picker, the camera, the clipboard or a drop.
  const insertFiles = useCallback(async (files: File[], sheetId = current(), at?: XY | null) => {
    const available = () => activeRef.current?.pageId === pageId && activeRef.current.canEdit && !activeRef.current.refuse;
    if (!canEdit || !sheetId || activeRef.current?.pageId !== pageId) return;
    if (refuse) return onError(refuse);
    const pdf = files.find((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name));
    if (pdf && onPdf) onPdf(pdf);
    const pictures = files.filter(isPicture);
    if (!pictures.length && !pdf) onError(t("Bitte ein Bild wählen (PNG, JPEG, WebP, GIF, HEIC).", "Please choose a picture (PNG, JPEG, WebP, GIF, HEIC)."));
    let offset = 0;
    for (const file of pictures.slice(0, 20)) {
      if (!available()) return;
      onBusy(t("Bild wird hochgeladen …", "Uploading picture …"));
      const upload = async () => {
        const ready = await preparePicture(file);
        if (!available()) return false;
        const uploaded = await uploadToPage(pageId, ready.file);
        if (!available()) return false;
        if (!uploaded.mime.startsWith("image/")) throw new Error(t("Dieses Bild kann K-Note nicht anzeigen.", "K-Note cannot show this picture."));
        const width = ready.width || uploaded.placeholder?.w || 400,
          height = ready.height || uploaded.placeholder?.h || 300;
        const spot = at ? { x: at.x + offset, y: at.y + offset } : null;
        place(sheetId, { file: uploaded.id }, { width: width * PX, height: height * PX }, spot);
        return true;
      };
      let stopped = false;
      try {
        stopped = !(await upload());
        if (!stopped) offset += 18;
      } catch (e) {
        if (available()) activeRef.current?.onError(errorMessage(e) || t("Das Bild konnte nicht hochgeladen werden. Versuche es noch einmal.", "The picture could not be uploaded. Try again."));
      }
      if (activeRef.current?.pageId === pageId) activeRef.current.onBusy("");
      if (stopped) return;
    }
  }, [activeRef, canEdit, current, onBusy, onError, onPdf, pageId, place, refuse, t]);

  // ⌘V with a picture on the clipboard (copied ink goes first, see useInkShortcuts).
  useEventListener(canEdit ? globalThis.window : null, "paste", (event) => {
    if (event.target instanceof Element && event.target.closest("input, textarea, [contenteditable=true], [role=dialog]")) return;
    if (!document.querySelector(".notebook-view")) return;
    const files = [...(event.clipboardData?.files || [])].filter((f) => isPicture(f) || f.type === "application/pdf");
    if (!files.length) return;
    event.preventDefault();
    insertFiles(files).catch((cause) => reportError(cause));
  });

  // Dropping files onto a sheet: where they land.
  const dropProps = canEdit
    ? {
        onDragOver: (e: React.DragEvent) => {
          const types = [...e.dataTransfer.types];
          if (!types.includes("Files") && !(onClip && types.includes(CLIP_TYPE))) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
        },
        onDrop: (e: React.DragEvent) => {
          const files = [...e.dataTransfer.files];
          const clip = onClip ? getClip(e.dataTransfer.getData(CLIP_TYPE)) : null;
          if (!files.length && !clip) return;
          e.preventDefault();
          const sheet = e.target instanceof Element ? e.target.closest<HTMLElement>(".notebook-sheet") : null;
          const sheetId = sheet?.dataset.sheet || current();
          const layer = sheet?.querySelector<HTMLElement>(".ink-layer");
          const size = sizeOf(sheetId);
          const at = layer && size ? clientToPage(e.clientX, e.clientY, layer.getBoundingClientRect(), size) : null;
          if (clip && onClip) {
            onClip(clip, sheetId, at);
            return;
          }
          insertFiles(files, sheetId, at).catch((cause) => reportError(cause));
        },
      }
    : {};

  const insertPicture = useCallback((picture: NotebookPicture, natural?: { width: number; height: number }) => {
    const sheetId = current();
    const w = picture.width || natural?.width || 400,
      h = picture.height || natural?.height || 300;
    place(sheetId, { file: picture.id }, { width: w * PX, height: h * PX });
  }, [current, place]);
  return { insertFiles, insertPicture, place, dropProps, visibleCentre };
}

export type NotebookInsert = ReturnType<typeof useNotebookInsert>;
