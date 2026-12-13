"use client";
// "Mehr" in the text formatting of the style bar (#1084): sizes of parts
// of the text, an emoji or a symbol of the icon library at the caret, the
// element's typeface, and a sticky note's cover picture. Sizes and symbols
// go into the text's markup (modules/whiteboards/whiteboard-richtext.ts); typeface and
// cover are properties of the element (modules/whiteboards/whiteboard-text-style.ts).
import { errorMessage } from "@/modules/platform/error-message";
import dynamic from "@/modules/ui/ui/lazy-view";
import { useRef, useState, type MutableRefObject } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal, api as request } from "@/modules/ui/ui/ui";
import { loadView } from "@/modules/ui/ui/view-fallback";
import { useBoard } from "./board-context";
import { MediaSearch } from "./media-search";
import { insertSymbol, setTextSize, type Edit, type TextSize } from "@/modules/whiteboards/whiteboard-richtext";
import type { BoardFont } from "@/modules/whiteboards/whiteboard-text-style";
import type { WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import type { BoardApi } from "@/modules/whiteboards/ui/board-api";

const IconChoice = dynamic(() => loadView(() => import("@/modules/ui/ui/icon-choice").then((m) => ({ default: m.IconChoice }))), { ssr: false });

export const TEXT_TYPES = ["sticky", "text", "shape"];

function CoverSearch(props: Omit<React.ComponentProps<typeof MediaSearch>, "canSearchImages">) {
  const board = useBoard();
  return <MediaSearch {...props} canSearchImages={!!board && !board.guest} />;
}

export function useTextStyle({
  ref,
  selected,
  editor,
  applyEdit,
}: {
  ref: MutableRefObject<BoardApi>;
  selected: WhiteboardItem[];
  editor: () => HTMLTextAreaElement | null;
  applyEdit: (field: HTMLTextAreaElement, id: string, edit: Edit) => void;
}) {
  const t = useT();
  // The symbol picker: where its choice goes (the element and the
  // selection while writing, else the end of the text). While it is open
  // the text field keeps its element in editing.
  const [symbolFor, setSymbolFor] = useState<{ id: string; start: number; end: number; editing: boolean } | null>(null);
  const holds = useRef(false);
  const caret = useRef<number | null>(null);
  const [coverFor, setCoverFor] = useState<string | null>(null);
  const writable = () => selected.filter((i) => !i.locked && TEXT_TYPES.includes(i.type));

  // A size on the selection while writing, else on the whole text.
  const onSize = (size: TextSize | null) => {
    const api = ref.current;
    const field = editor();
    if (field && api.editing) return applyEdit(field, api.editing, setTextSize(field.value, field.selectionStart, field.selectionEnd, size));
    api.change(() => {
      for (const item of writable()) {
        const text = item.text || "";
        if (text) api.setProps(item.id, { text: setTextSize(text, 0, text.length, size).text });
      }
    });
  };
  const onFont = (font: BoardFont | null) =>
    ref.current.change(() => writable().forEach((i) => ref.current.setProps(i.id, { font: font ?? undefined })));

  const openSymbols = () => {
    const api = ref.current;
    const field = editor();
    if (field && api.editing) {
      holds.current = true;
      caret.current = field.selectionEnd;
      setSymbolFor({ id: api.editing, start: field.selectionStart, end: field.selectionEnd, editing: true });
      return;
    }
    const item = writable()[0];
    if (!item) return;
    const end = (item.text || "").length;
    setSymbolFor({ id: item.id, start: end, end, editing: false });
  };
  const insert = async (value: string) => {
    const target = symbolFor;
    if (!target) return;
    const api = ref.current;
    const field = editor();
    if (target.editing && field && api.editing === target.id) {
      const edit = insertSymbol(field.value, target.start, target.end, value);
      applyEdit(field, target.id, edit);
      caret.current = edit.start;
    } else {
      const item = api.byId.get(target.id);
      if (item && !item.locked) {
        const text = item.text || "";
        const at = Math.min(target.start, text.length);
        const spaced = at && !/\s$/.test(text.slice(0, at)) ? " " : "";
        api.change(() => api.setProps(item.id, { text: (text.slice(0, at) + spaced + insertSymbol("", 0, 0, value).text + text.slice(at)).slice(0, 10000) }));
      }
    }
    setSymbolFor(null);
  };
  const closeSymbols = () => setSymbolFor(null);

  // ---- a sticky note's cover ----
  const setCover = (id: string, src: string | undefined) => ref.current.change(() => ref.current.setProps(id, { src }));
  const uploadCover = async (id: string, file: File) => {
    if (!file.type.startsWith("image/")) return ref.current.onError(t("Nur Bilder können Titelbild sein.", "Only images can be a cover."));
    try {
      const { url } = await ref.current.upload(file);
      setCover(id, url);
    } catch (e) {
      ref.current.onError(errorMessage(e) ?? "");
    }
  };

  const overlay = (
    <>
      <Modal
        sheet
        open={!!symbolFor}
        onClose={closeSymbols}
        title={t("Emoji oder Symbol einfügen", "Insert emoji or icon")}
        onCloseAutoFocus={(event) => {
          if (!holds.current) return;
          event.preventDefault();
          holds.current = false;
          const field = editor();
          if (!field) return;
          field.focus({ preventScroll: true });
          const to = caret.current ?? field.value.length;
          caret.current = null;
          field.setSelectionRange(to, to);
        }}
      >
        {symbolFor && <IconChoice current="" label={t("Art des Symbols", "Kind of icon")} onSelect={insert} />}
      </Modal>
      {coverFor && (
        <CoverSearch
          open
          title={t("Titelbild suchen", "Search a cover")}
          onClose={() => setCoverFor(null)}
          onImage={async (result) => {
            const id = coverFor;
            try {
              const saved = await request<{ url: string }>("/api/images/import", {
                pageId: ref.current.pageId,
                url: result.url,
                credit: result.credit,
                ...(result.gif && { gif: true }),
              });
              setCover(id, saved.url);
              setCoverFor(null);
            } catch (e) {
              ref.current.onError(errorMessage(e) ?? "");
            }
          }}
        />
      )}
    </>
  );
  return {
    onSize,
    onFont,
    openSymbols,
    uploadCover,
    searchCover: (id: string) => setCoverFor(id),
    removeCover: (id: string) => setCover(id, undefined),
    // Whether the text field keeps its element in editing on blur.
    holds: () => holds.current,
    overlay,
  };
}
