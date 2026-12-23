"use client";
// "Mit KI auswerten" for a whiteboard selection (#1536): the selected
// elements alone as a picture (modules/editor-kit/ui/ai-picture.tsx), the answer next
// to them – text as a text element, a diagram through the board's own
// Mermaid import as shapes that stay editable (modules/whiteboards/whiteboard-diagram-import.ts).
import { useState } from "react";
import { FlowArrow, TextT } from "@phosphor-icons/react";
import type { PictureAnswer } from "@/modules/shared/picture-shared";
import { freeSpot } from "@/modules/whiteboards/whiteboard-ai";
import { importDiagram } from "@/modules/whiteboards/whiteboard-diagram-import";
import { contentBounds } from "@/modules/whiteboards/whiteboard-geometry";
import type { WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import { NEW_TEXT_FIT } from "@/modules/whiteboards/whiteboard-text-fit";
import { AiPictureDialog } from "@/modules/editor-kit/ui/ai-picture";
import { fitPicture } from "@/modules/editor-kit/ui/ai-picture-image";
import { useT } from "@/modules/i18n/ui/i18n";
import type { BoardAiControl } from "./board-ai-control";
import { boardSvgSource, rasterize } from "./board-export";
import { diagramError, insertDiagram } from "./diagram-panels";

// Text elements hold this many characters (modules/ai/whiteboard.ts reads as many).
const TEXT_LENGTH = 5000;
const PAD = 16;
const GAP = 60;

export default function BoardPictureDialog({
  ctl,
  items,
  apply,
  onClose,
}: {
  ctl: BoardAiControl;
  // What the picture shows: the selection without what the AI may not see.
  items: WhiteboardItem[];
  apply: (fn: () => void, message: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [chosen] = useState(items);
  const bounds = () => contentBounds(chosen, new Map(ctl.read().map((i) => [i.id, i])));

  const picture = async () => {
    const node = ctl.svg();
    const box = bounds();
    if (!node || !box) return null;
    // On the dark canvas the copy draws the board light at once (flushSync),
    // which React refuses while it is still running the dialog's effects.
    await new Promise((resolve) => setTimeout(resolve));
    const area = { x: box.x - PAD, y: box.y - PAD, w: box.w + PAD * 2, h: box.h + PAD * 2 };
    const source = await boardSvgSource(node, area, { copy: ctl.lightCopy, only: new Set(chosen.map((i) => i.id)) });
    const { blob } = await rasterize(source, area, Math.min(2, 1600 / Math.max(area.w, area.h)));
    return fitPicture(blob);
  };
  // To the right of the selection, past what is already there.
  const spot = (w: number, h: number) => {
    const box = bounds() || { ...ctl.center(), w: 0, h: 0 };
    const at = { x: box.x + box.w + GAP, y: box.y, w, h };
    const others = ctl.read().filter((i) => i.type !== "connector" && i.type !== "pen" && i.type !== "frame");
    return { x: Math.round(at.x + freeSpot(at, others, GAP).dx), y: Math.round(at.y) };
  };
  const insert = (answer: PictureAnswer) => {
    if (!ctl.editable) return t("Das Whiteboard kann nicht bearbeitet werden.", "The whiteboard cannot be edited.");
    if (answer.kind === "diagram") {
      try {
        const { drafts } = importDiagram(answer.source, "mermaid");
        const size = contentBounds(
          drafts.map((d) => ({ ...d, z: 0 })),
          new Map(drafts.map((d) => [d.id, { ...d, z: 0 }])),
        ) || { w: 0, h: 0 };
        const at = spot(size.w, size.h);
        ctl.fit([...chosen, ...insertDiagram(ctl.board(), answer.source, t, "mermaid", { x: at.x + size.w / 2, y: at.y + size.h / 2 })]);
      } catch (e) {
        return diagramError(e, t);
      }
      return;
    }
    const text = answer.text.trim();
    if (text.length > TEXT_LENGTH)
      return t(`Ein Textelement fasst höchstens ${TEXT_LENGTH} Zeichen. Kürze den Text oder kopiere ihn.`, `A text element holds at most ${TEXT_LENGTH} characters. Shorten the text or copy it.`);
    const w = text.length > 400 ? 480 : 280;
    const at = spot(w, 40);
    let id = "";
    apply(
      () => {
        id = ctl.addItem({ type: "text", ...at, w, h: 40, text, fontSize: 16, align: "left", textFit: NEW_TEXT_FIT });
      },
      t("Text eingefügt", "Text inserted"),
    );
    ctl.setSelection(new Set([id]));
  };
  return (
    <AiPictureDialog
      title={t("Auswahl mit KI auswerten", "Use AI on this selection")}
      alt={t("Die Auswahl als Bild", "The selection as a picture")}
      pageId={ctl.pageId}
      place="board"
      modes={["text", "prompt"]}
      picture={picture}
      textLimit={TEXT_LENGTH}
      checkDiagram={(source) => {
        try {
          importDiagram(source, "mermaid");
          return null;
        } catch (e) {
          return diagramError(e, t);
        }
      }}
      actions={(answer) => [
        answer.kind === "diagram"
          ? { key: "board", label: t("Als Formen einfügen", "Insert as shapes"), icon: <FlowArrow size={16} />, primary: true, run: () => insert(answer) }
          : { key: "board", label: t("Neben die Auswahl", "Next to the selection"), icon: <TextT size={16} />, primary: true, run: () => insert(answer) },
      ]}
      onClose={onClose}
    />
  );
}
