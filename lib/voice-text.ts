// The words of a voice note below its recording (components/editor.tsx,
// #1481). Turning it into text takes seconds to minutes: meanwhile a
// placeholder keeps the place (lib/upload-placeholders.ts) and the person
// writes on – the words go there, and the caret stays where it is.
import type { Editor, JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Selection } from "@tiptap/pm/state";
import { beginUndoStep } from "./node-target";
import { transcriptHtml, transcriptText } from "./transcript";
import type { Transcript } from "./transcribe";
import { addPlaceholder, announce, placeholderPosition, removePlaceholder } from "./upload-placeholders";

type T = (de: string, en: string) => string;

// Right below the block of this file; null: it is not in the document.
export function belowFile(doc: PMNode, url: string | undefined): number | null {
  let end: number | null = null;
  if (url)
    doc.descendants((node, pos) => {
      if (end === null && node.attrs.src === url) end = pos + node.nodeSize;
      return end === null;
    });
  return end;
}

// The words as blocks (a toggle with times, else paragraphs) and as plain
// text; null: nothing was said.
export function voiceBlocks(data: Transcript, t: T): { content: string | JSONContent[]; text: string } | null {
  const speaker = (n: number) => t(`Sprecher ${n}`, `Speaker ${n}`);
  const block = transcriptHtml(data, { title: t("Transkript", "Transcript"), speaker });
  if (block) return { content: block, text: transcriptText(data, speaker) };
  const paragraphs = String(data.text || "")
    .split(/\n{2,}|(?<=[.!?])\s+(?=[A-ZÄÖÜ])/)
    .map((p) => p.trim())
    .filter(Boolean);
  return paragraphs.length ? { content: paragraphs.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })), text: paragraphs.join("\n\n") } : null;
}

// Puts the words in (where the placeholder is now, else below `url`, else
// below the selection) and answers where they end, in their last paragraph.
// The caret goes there only if it has not moved since the recording came.
export function insertVoiceText(editor: Editor, content: string | JSONContent[], where: { slot?: string; url?: string }): number {
  const { state } = editor;
  const at = (where.slot ? placeholderPosition(state, where.slot) : belowFile(state.doc, where.url)) ?? state.selection.to;
  let end = at;
  // A step of its own in the undo history, as a file (components/editor.tsx).
  beginUndoStep(editor.state);
  editor
    .chain()
    .insertContentAt(at, content, { updateSelection: state.selection.to === at })
    .command(({ tr }) => {
      end = tr.mapping.map(at, 1);
      if (where.slot) removePlaceholder(tr, where.slot);
      return true;
    })
    .run();
  beginUndoStep(editor.state);
  return Selection.near(editor.state.doc.resolve(end), -1).from;
}

// The words of `file` below its block `url`. `ready`: the device has
// recognised them already; else `transcribe` does, with a placeholder.
// Answers the words and where they end; "empty": nothing was said; null:
// cancelled, or the document is gone (`lost` then gets the words). When it
// fails, the placeholder says why and offers another try: the recording is
// still here, and the answer waits for it.
export async function voiceTextBelow(
  editor: Editor | null,
  { file, url, t, ready, begin, transcribe, lost }: {
    file: File;
    url?: string;
    t: T;
    ready: Transcript | null;
    // Holds the page while it takes (components/editor-work.ts).
    begin: (work: { cancel: () => void }) => () => void;
    transcribe: (options: { signal: AbortSignal; onProgress: (share: number) => void }) => Promise<Transcript>;
    lost: (text: string) => void;
  },
): Promise<{ text: string; at: number } | "empty" | null> {
  const stop = new AbortController();
  const cancel = () => stop.abort();
  const failed = t("Die Sprachnotiz wurde nicht in Text umgewandelt.", "The voice note was not turned into text.");
  const slot =
    !ready && editor && !editor.isDestroyed
      ? addPlaceholder(
          editor.view,
          t("Sprachnotiz wird in Text umgewandelt …", "Turning the voice note into text …"),
          file.size,
          {
            label: (name) => name,
            cancel: () => t("Umwandlung der Sprachnotiz in Text abbrechen", "Cancel turning the voice note into text"),
            of: (loaded, total) => t(`${loaded} von ${total}`, `${loaded} of ${total}`),
          },
          cancel,
          belowFile(editor.state.doc, url) ?? undefined,
        )
      : null;
  const attempt = async () => {
    slot?.working();
    const over = begin({ cancel });
    try {
      return await transcribe({
        signal: stop.signal,
        // Only a long recording goes up in parts and tells how far it is.
        onProgress: (share) => (share < 1 ? slot?.progress(share * file.size, file.size) : slot?.working()),
      });
    } finally {
      over();
    }
  };
  // Until somebody asks for another try (true) or closes the line (false).
  const again = (why: string) =>
    new Promise<boolean>((resolve) => {
      stop.signal.addEventListener("abort", () => resolve(false), { once: true });
      slot!.failed(failed, why, { label: t("Erneut versuchen", "Try again"), close: t("Hinweis schließen", "Close notice"), run: () => resolve(true) });
      announce(`${failed} ${why}`);
    });
  const words = async (): Promise<Transcript> => {
    for (;;)
      try {
        return await attempt();
      } catch (error) {
        // Nowhere to say it: the page does (components/editor.tsx).
        if (stop.signal.aborted || !slot || !editor || editor.isDestroyed || placeholderPosition(editor.state, slot.id) === null) throw error;
        if (!(await again(error instanceof TypeError ? t("Keine Verbindung.", "No connection.") : (error as Error).message))) throw error;
      }
  };
  try {
    const data = ready ?? (await words());
    if (stop.signal.aborted) return null;
    const said = voiceBlocks(data, t);
    if (!said) return "empty";
    if (!editor || editor.isDestroyed) {
      lost(said.text);
      return null;
    }
    const at = insertVoiceText(editor, said.content, { slot: slot?.id, url });
    if (slot) announce(t("Sprachnotiz in Text umgewandelt", "Voice note turned into text"));
    return { text: said.text, at };
  } catch (error) {
    if (stop.signal.aborted) return null;
    throw error;
  } finally {
    slot?.remove();
  }
}
