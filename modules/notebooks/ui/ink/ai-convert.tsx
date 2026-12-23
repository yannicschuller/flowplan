"use client";
// The lasso selection and the instance's AI (modules/editor-kit/ui/ai-picture.tsx):
//   – "Text erkennen": handwriting goes as a picture of its strokes alone
//     (modules/ai/handwriting.ts), a selection with pictures as it looks
//     (modules/ai/picture.ts, #1536); the text takes the strokes' place or goes
//     next to them,
//   – "Eigene Anweisung" (#1536): the whole selection as a picture with the
//     person's instruction; the answer goes next to the selection, or where
//     the surface puts it (`insert`): a drawing block below itself in the
//     document, a notebook a diagram as a picture on the sheet.
// Placing it is one undo step of the ink, saved like every other change.
import { useMemo, useState } from "react";
import { FlowArrow, TextAa, TextColumns } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { AiPictureDialog, type PictureAction } from "@/modules/editor-kit/ui/ai-picture";
import { fitPicture } from "@/modules/editor-kit/ui/ai-picture-image";
import { pictureData } from "@/modules/ui/picture-data";
import { recognizeHandwritingAi } from "@/modules/ui/ai-request";
import type { PictureAnswer, PictureMode } from "@/modules/shared/picture-shared";
import { answerTextItems, withAnswer } from "@/modules/notebooks/ink/answer-text";
import type { PageSize } from "@/modules/shared/ink/coords";
import { itemBounds, unionBox, type Box } from "@/modules/notebooks/ink/geometry";
import type { InkItem } from "@/modules/shared/ink/model";
import { firstRec } from "@/modules/notebooks/ink/audio-sync";
import { inkAreaPng } from "./ink-image";
import type { InkEditor } from "./use-ink-editor";

// How the surface takes an answer itself (`text`: also plain text, not only
// diagrams).
export type InkAiInsert = { label: string; text: boolean; run: (answer: PictureAnswer, box: Box) => void | string | Promise<void | string> };

// What the AI can do with a selection: `handwriting` and `images` are the
// features usable here (modules/shared/features.ts).
export function inkAiModes(items: InkItem[], usable: { handwriting: boolean; images: boolean }): PictureMode[] {
  const pens = items.some((i) => i.type === "pen" && !i.shape);
  const pictures = items.some((i) => i.type === "image" && i.file);
  return [...((pens && usable.handwriting) || ((pens || pictures) && usable.images) ? ["text" as const] : []), ...(usable.images ? ["prompt" as const] : [])];
}

export function AiConvertDialog({
  editor,
  page,
  size,
  pageId,
  items,
  usable,
  imageSrc,
  insert,
  onClose,
}: {
  editor: InkEditor;
  page: string;
  size: PageSize;
  pageId: string;
  items: InkItem[];
  usable: { handwriting: boolean; images: boolean };
  // The address of a picture's file.
  imageSrc: (file: string) => string;
  insert?: InkAiInsert;
  onClose: () => void;
}) {
  const t = useT();
  // The selection as it was when the dialog opened.
  const [chosen] = useState(items);
  const [modes] = useState(() => inkAiModes(items, usable));
  const pens = useMemo(() => chosen.filter((i) => i.type === "pen" && !i.shape), [chosen]);
  // Only handwriting: read by its own feature, from the strokes alone.
  const [handwriting] = useState(() => usable.handwriting && pens.length > 0 && !(usable.images && items.some((i) => i.type === "image" && i.file)));

  const picture = async (mode: PictureMode) => {
    const shown = mode === "text" && handwriting ? pens : chosen;
    // An SVG drawn as an image loads nothing: the files go inside as data.
    const files = [...new Set(shown.flatMap((i) => (i.type === "image" && i.file ? [i.file] : [])))];
    const data = new Map(await Promise.all(files.map(async (file) => [file, await pictureData(imageSrc(file))] as const)));
    const result = await inkAreaPng(shown, { background: "#ffffff", imageHref: (file) => data.get(file) ?? null });
    return result && (await fitPicture(result.blob));
  };

  const place = (answer: PictureAnswer, mode: "replace" | "beside") => {
    const replaced = mode === "replace" ? pens : chosen;
    const box = unionBox(replaced.map(itemBounds));
    const text = answer.kind === "text" ? answer.text.replace(/\s+$/, "") : "";
    if (!box || !text.trim()) return;
    const style = editor.textStyle;
    // Keeps when the handwriting was written (notebook audio).
    const look = { color: style.color, size: style.width, ...(!!style.font && { font: style.font }), ...firstRec(replaced) };
    const added = answerTextItems(text, look, box, size, mode === "beside");
    const ids = new Set(pens.map((p) => p.id));
    let placed = false;
    editor.change(page, (list) => {
      const next = withAnswer(list, added, mode === "replace" ? ids : undefined);
      placed = !!next;
      return next ?? list;
    });
    if (!placed) return t("Hier ist kein Platz für weitere Elemente. Kopiere den Text stattdessen.", "There is no room for more elements here. Copy the text instead.");
    // The new text stays selected: it can be moved at once.
    editor.setSelection({ page, ids: added.map((i) => i.id) });
  };
  const actions = (answer: PictureAnswer, mode: PictureMode): PictureAction[] => {
    const own: PictureAction[] =
      insert && (answer.kind === "diagram" || insert.text)
        ? [
            {
              key: "surface",
              label: insert.label,
              icon: <FlowArrow size={16} />,
              primary: answer.kind === "diagram",
              run: () => {
                const box = unionBox(chosen.map(itemBounds));
                return box ? insert.run(answer, box) : undefined;
              },
            },
          ]
        : [];
    if (answer.kind === "diagram") return own;
    const replace = mode === "text" && pens.length > 0;
    return [
      ...own,
      { key: "beside", label: replace ? t("Neben die Handschrift", "Next to the handwriting") : t("Neben die Auswahl", "Next to the selection"), icon: <TextColumns size={16} />, primary: !replace, run: () => place(answer, "beside") },
      ...(replace ? [{ key: "replace", label: t("Als Text einfügen", "Insert as text"), icon: <TextAa size={16} />, primary: true, run: () => place(answer, "replace") }] : []),
    ];
  };
  return (
    <AiPictureDialog
      title={modes.includes("prompt") ? t("Auswahl mit KI auswerten", "Use AI on this selection") : t("Handschrift in Text umwandeln", "Convert handwriting to text")}
      alt={modes.includes("prompt") ? t("Die Auswahl als Bild", "The selection as a picture") : t("Die markierte Handschrift", "The selected handwriting")}
      pageId={pageId}
      place="ink"
      modes={modes}
      picture={picture}
      recognize={handwriting ? (image, signal) => recognizeHandwritingAi({ pageId, image }, signal) : undefined}
      actions={actions}
      onClose={onClose}
    />
  );
}
