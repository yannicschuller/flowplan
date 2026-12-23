"use client";
// "Mit KI auswerten" for an image of a document (#1536,
// modules/documents/ui/image-tools.tsx): the answer goes below the image as normal
// content – recognised text as it is, an answer to an instruction with its
// headings and lists, a diagram as a diagram block.
import { useState } from "react";
import type { Editor } from "@tiptap/react";
import { ArrowBendDownLeft } from "@phosphor-icons/react";
import type { PictureAnswer, PictureMode } from "@/modules/shared/picture-shared";
import { diagramBlock, insertBelowNode, plainTextBlocks } from "@/modules/editor-kit/picture-insert";
import { aiMarkdownToHtml } from "@/modules/ai/insert";
import { viewOf } from "@/modules/shared/image-view";
import { beginUndoStep, nodeTargetPosition, openedNode } from "@/modules/editor-kit/node-target";
import { AiPictureDialog } from "@/modules/editor-kit/ui/ai-picture";
import { documentPicture } from "@/modules/editor-kit/ui/ai-picture-image";
import { blocksFromHtml } from "./ai-writer";
import { useT } from "@/modules/i18n/ui/i18n";

export default function DocumentPictureDialog({ editor, pageId, rowId, pos, onClose }: { editor: Editor; pageId: string; rowId?: string; pos: number; onClose: () => void }) {
  const t = useT();
  // The image as it was when the dialog opened, found again when inserting
  // (others may have written above it meanwhile, modules/editor-kit/node-target.ts).
  const [target] = useState(() => ({ getPos: () => pos }));
  const [opened] = useState(() => openedNode(editor.state, target));
  const src = String(opened?.node.attrs.src || "");
  const insert = (answer: PictureAnswer, mode: PictureMode) => {
    if (editor.isDestroyed || !editor.isEditable) return t("Das Dokument kann nicht bearbeitet werden.", "The document cannot be edited.");
    const at = nodeTargetPosition(editor.state, target, opened);
    const current = typeof at === "number" ? editor.state.doc.nodeAt(at) : null;
    if (typeof at !== "number" || current?.type.name !== "image" || current.attrs.src !== src)
      return t("Das Bild wurde inzwischen geändert. Bitte erneut öffnen.", "The image was changed in the meantime. Please open it again.");
    const { schema } = editor;
    const blocks =
      answer.kind === "diagram" ? diagramBlock(schema, answer.source) : mode === "text" ? plainTextBlocks(schema, answer.text) : blocksFromHtml(schema, aiMarkdownToHtml(answer.text));
    const tr = insertBelowNode(editor.state, at, blocks);
    if (!tr) return t("Das Ergebnis konnte hier nicht eingefügt werden. Kopiere es stattdessen.", "The result could not be inserted here. Copy it instead.");
    beginUndoStep(editor.state);
    editor.view.dispatch(tr);
    beginUndoStep(editor.state);
  };
  return (
    <AiPictureDialog
      title={t("Bild mit KI auswerten", "Use AI on this picture")}
      alt={String(opened?.node.attrs.alt || "") || t("Das ausgewählte Bild", "The selected picture")}
      pageId={pageId}
      rowId={rowId}
      place="document"
      modes={["text", "prompt"]}
      picture={() => documentPicture(src, viewOf(opened?.node.attrs))}
      actions={(answer, mode) => [{ key: "below", label: t("Unter dem Bild einfügen", "Insert below the picture"), icon: <ArrowBendDownLeft size={16} />, primary: true, run: () => insert(answer, mode) }]}
      onClose={onClose}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        if (!editor.isDestroyed) editor.view.focus();
      }}
    />
  );
}
