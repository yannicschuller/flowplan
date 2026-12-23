"use client";
// "In Text umwandeln" of a lasso selection with the instance's AI
// (modules/ai/handwriting.ts): the selected pen strokes as a picture, shown
// with where it goes; on "Erkennen" the picture is sent, the text comes back
// to edit, then
//   – "Als Text einfügen": a text box in the strokes' place (the text
//     tool's colour, size and face), the strokes go,
//   – "Neben die Handschrift": the strokes stay, the text box goes next to them,
//   – "Kopieren": the text to the clipboard.
// Placing it is one undo step of the ink, saved like every other change.
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { z } from "zod";
import { useCallback, useRef, useState } from "react";
import { ClipboardText, Sparkle, TextAa, TextColumns } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { AiProviderFooter } from "@/modules/ui/ui/ai-context";
import { recognizeHandwritingAi } from "@/modules/ui/ai-request";
import { blobBase64 } from "@/modules/ui/picture-data";
import type { PageSize } from "@/modules/shared/ink/coords";
import { itemBounds, textBox, unionBox } from "@/modules/notebooks/ink/geometry";
import { inkId, INK_LIMITS, type InkItem, type InkText } from "@/modules/shared/ink/model";
import { besideBox } from "@/modules/notebooks/ink/selection";
import { firstRec } from "@/modules/notebooks/ink/audio-sync";
import { inkAreaPng } from "./ink-image";
import type { InkEditor } from "./use-ink-editor";

type State = { step: "ready" } | { step: "working" } | { step: "done"; text: string } | { step: "failed"; message: string };

export function AiConvertDialog({
  editor,
  page,
  size,
  pageId,
  items,
  onClose,
}: {
  editor: InkEditor;
  page: string;
  size: PageSize;
  pageId: string;
  items: InkItem[];
  onClose: () => void;
}) {
  const t = useT();
  // The strokes as they were when the dialog opened.
  const [pens] = useState(() => items.filter((i) => i.type === "pen" && !i.shape));
  const [png, setPng] = useState<{ blob: Blob; url: string } | null>(null);
  const [state, setState] = useState<State>({ step: "ready" });
  const abort = useRef<AbortController | null>(null);
  const renderPreview = useCallback(async (signal: AbortSignal) => {
    const result = await inkAreaPng(pens, { background: "#ffffff" });
    if (!result || signal.aborted) return null;
    const url = URL.createObjectURL(result.blob);
    signal.addEventListener("abort", () => {
      URL.revokeObjectURL(url);
      abort.current?.abort();
    }, { once: true });
    return { blob: result.blob, url };
  }, [pens]);
  useAbortableTask(renderPreview, {
    onSuccess: setPng,
    onError: () => setState({ step: "failed", message: t("Die Auswahl konnte nicht als Bild erstellt werden.", "The selection could not be turned into a picture.") }),
  });

  const recognize = async () => {
    if (!png) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setState({ step: "working" });
    try {
      const text = await recognizeHandwritingAi({ pageId, image: await blobBase64(png.blob) }, controller.signal);
      if (controller.signal.aborted) return;
      setState(text.trim() ? { step: "done", text } : { step: "failed", message: t("In der Auswahl wurde kein Text erkannt.", "No text was recognised in the selection.") });
    } catch (error) {
      if (controller.signal.aborted) return;
      setState({ step: "failed", message: z.object({ message: z.string() }).safeParse(error).data?.message || t("Die Handschrift konnte nicht erkannt werden.", "The handwriting could not be recognised.") });
    }
  };

  const box = unionBox(pens.map(itemBounds));
  // A text box with the text tool's style at (x, y).
  const textItem = (text: string, at: { x: number; y: number }): InkText => {
    const style = editor.textStyle;
    return {
      id: inkId(),
      type: "text",
      color: style.color,
      size: style.width,
      x: Math.round(at.x * 100) / 100,
      y: Math.round(at.y * 100) / 100,
      text: text.slice(0, INK_LIMITS.textLength),
      ...(!!style.font && { font: style.font }),
      // Keeps when the handwriting was written (notebook audio).
      ...firstRec(pens),
    };
  };
  const place = (mode: "replace" | "beside") => {
    if (state.step !== "done" || !box) return;
    const text = state.text.replace(/\s+$/, "");
    if (!text.trim()) return;
    const ids = new Set(pens.map((p) => p.id));
    let item = textItem(text, { x: box.x, y: box.y });
    if (mode === "beside") {
      const measured = textBox(item);
      item = { ...item, ...besideBox(box, size, { w: measured.w, h: measured.h }) };
    }
    editor.change(page, (list) => (mode === "replace" ? [...list.filter((i) => !ids.has(i.id)), item] : [...list, item]));
    // The new text stays selected: it can be moved at once.
    editor.setSelection({ page, ids: [item.id] });
    onClose();
  };
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (state.step !== "done") return;
    try {
      await navigator.clipboard.writeText(state.text);
      setCopied(true);
    } catch {
      // No clipboard access here: the text stays in the field to copy by hand.
    }
  };

  return (
    <Modal sheet open onClose={onClose} title={t("Handschrift in Text umwandeln", "Convert handwriting to text")} className="ink-ai-convert">
      {png && <img className="ink-ai-convert-preview block max-w-full max-h-fixed-180 m-[0_auto_theme(--spacing-fixed-12)] [background:theme(--color-white)] object-contain" src={png.url} alt={t("Die markierte Handschrift", "The selected handwriting")} />}
      {state.step === "done" ? (
        <>
          <label className="ink-ai-convert-label block mb-fixed-4 [font-weight:600]" htmlFor="ink-ai-convert-text">
            {t("Erkannter Text", "Recognised text")}
          </label>
          <textarea
            id="ink-ai-convert-text"
            className="ink-ai-convert-text"
            value={state.text}
            maxLength={INK_LIMITS.textLength}
            rows={Math.min(10, Math.max(3, state.text.split("\n").length + 1))}
            onChange={(e) => {
              setCopied(false);
              setState({ step: "done", text: e.target.value });
            }}
          />
          <div className="modal-actions ink-ai-convert-actions">
            <button type="button" className="button" onClick={copy}>
              <ClipboardText size={16} /> {copied ? t("Kopiert", "Copied") : t("Kopieren", "Copy")}
            </button>
            <button type="button" className="button" disabled={!state.text.trim()} onClick={() => place("beside")}>
              <TextColumns size={16} /> {t("Neben die Handschrift", "Next to the handwriting")}
            </button>
            <button type="button" className="button primary" disabled={!state.text.trim()} onClick={() => place("replace")}>
              <TextAa size={16} /> {t("Als Text einfügen", "Insert as text")}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="muted small ink-ai-convert-hint">
            {t(
              "Der markierte Ausschnitt geht als Bild an das eingerichtete KI-Modell; es muss Bilder verstehen. Gespeichert wird erst, was du einfügst.",
              "The selected snippet goes to the configured AI model as a picture; the model must understand images. Nothing is saved until you insert it.",
            )}
          </p>
          {state.step === "failed" && (
            <p className="error" role="alert">
              {state.message}
            </p>
          )}
          <div className="modal-actions">
            <button type="button" className="button" onClick={onClose}>
              {t("Abbrechen", "Cancel")}
            </button>
            <button type="button" className="button primary" disabled={!png || state.step === "working"} onClick={recognize}>
              <Sparkle size={16} /> {state.step === "working" ? t("Wird erkannt …", "Recognising …") : t("Erkennen", "Recognise")}
            </button>
          </div>
        </>
      )}
      <AiProviderFooter />
    </Modal>
  );
}
