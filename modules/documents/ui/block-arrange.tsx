"use client";
// "Blöcke anordnen" (#1315): moving the blocks of a page on a phone without
// the text and its keyboard. Every block of the page's top level is one
// compact row – its kind and a line of its text – with ↑/↓ and a large grip
// on the right: held for a moment, the grip drags its row (the sheet scrolls
// at its edges); a tap on ↑/↓ moves the block one place. Every move is one
// transaction of the editor (modules/documents/ui/document-block-controls.tsx `move`),
// so it is one undo step and reaches everyone in a shared document like any
// other edit; the rows follow every change, also one made by someone else.
// The arithmetic is modules/documents/block-arrange.ts.
import { ArrowDown, ArrowUp, DotsSixVertical } from "@phosphor-icons/react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { touchHold } from "@/modules/ui/ui/pointer-drag";
import { autoScroll, scrollParent } from "./block-autoscroll";
import { arrangeGap, arrangeStep, arrangeTarget, blockPreview, type ArrangeBlock } from "@/modules/documents/block-arrange";
import { blockTypeName } from "@/modules/document-model/document-blocks";

type Row = ArrangeBlock & { node: Node };
// startY and scroll0: where the finger and the sheet's scrolling were when
// it went down – the lifted row follows the finger across both.
type Drag = { pointer: number; from: number; node: Node; startY: number; scroll0: number; y: number; held: boolean; gap: number | null };

// The page's top-level blocks, in order.
function topBlocks(editor: Editor): Row[] {
  const rows: Row[] = [];
  editor.state.doc.forEach((node, offset) => rows.push({ pos: offset, end: offset + node.nodeSize, node }));
  return rows;
}

export function BlockArrange({
  editor,
  move,
  onClose,
}: {
  editor: Editor;
  // Moves the block at `pos` to `target` (one transaction); false when it
  // could not go there (the reason is shown by the caller).
  move: (pos: number, target: number) => boolean;
  onClose: () => void;
}) {
  "use no memo";
  const t = useT();
  const [, setTick] = useState(0);
  const [error, setError] = useState("");
  const [drag, setDragState] = useState<(Drag & { shift: number; line: number | null }) | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const holding = useRef<(() => void) | null>(null);
  // The row to focus after a move with ↑/↓ (its new index and which button).
  const refocus = useRef<{ index: number; button: "up" | "down" } | null>(null);
  const setDrag = (next: Drag | null) => {
    dragRef.current = next;
    if (!next) return setDragState(null);
    const shift = next.y - next.startY + ((scrollParent(list.current)?.scrollTop ?? 0) - next.scroll0);
    // The drop line: at the top of the row below the gap, or the end of the last.
    const boxes = next.held && next.gap !== null && list.current ? [...list.current.querySelectorAll<HTMLElement>("[data-arrange-index]")] : [];
    const line =
      next.held && next.gap !== null && boxes.length && next.gap !== next.from && next.gap !== next.from + 1
        ? next.gap < boxes.length
          ? boxes[next.gap].offsetTop - 3
          : boxes[boxes.length - 1].offsetTop + boxes[boxes.length - 1].offsetHeight + 1
        : null;
    setDragState({ ...next, shift, line });
  };
  // Every change of the document (also someone else's) redraws the rows.
  useSubscription(() => {
    const changed = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (transaction.docChanged) setTick((n) => n + 1);
    };
    editor.on("transaction", changed);
    return () => {
      editor.off("transaction", changed);
      holding.current?.();
    };
  }, [editor]);
  const rows = topBlocks(editor);
  // After ↑/↓ the moved row stays in view, its button keeps the focus.
  useLayoutSync(() => {
    const next = refocus.current;
    if (!next || !rows[next.index]) return;
    refocus.current = null;
    const row = list.current?.querySelector<HTMLElement>(`[data-arrange-index="${next.index}"]`);
    row?.scrollIntoView({ block: "nearest" });
    const button = row?.querySelector<HTMLButtonElement>(`.block-arrange-${next.button}`);
    if (button && !button.disabled) button.focus({ preventScroll: true });
    else row?.querySelector<HTMLButtonElement>(".block-arrange-grip")?.focus({ preventScroll: true });
  }, [rows]);
  const moved = (pos: number, target: number | null) => {
    if (target === null) return false;
    const ok = move(pos, target);
    setError(ok ? "" : t("An dieser Position kann der Block nicht abgelegt werden.", "The block cannot be dropped at this position."));
    return ok;
  };
  function step(index: number, direction: -1 | 1) {
    const gap = arrangeStep(rows.length, index, direction);
    if (gap === null) return;
    if (moved(rows[index].pos, arrangeTarget(rows, index, gap))) refocus.current = { index: index + direction, button: direction < 0 ? "up" : "down" };
  }
  // The gap under the finger, from the rows as they are laid out now.
  function gapAt(y: number, from: number) {
    const boxes = [...(list.current?.querySelectorAll<HTMLElement>("[data-arrange-index]") ?? [])].map((el) => el.getBoundingClientRect());
    return boxes.length ? arrangeGap(boxes, from, y) : null;
  }
  // The page's sheet scrolls while a row is dragged near its top or bottom.
  useSubscription(() => {
    if (!drag?.held) return () => {};
    return autoScroll({
      pointer: () => (dragRef.current?.held ? dragRef.current.y : null),
      scroller: () => scrollParent(list.current),
      covered: false,
      window: false,
      scrolled: () => {
        const current = dragRef.current;
        if (current) setDrag({ ...current, gap: gapAt(current.y, current.from) });
      },
    });
  }, [drag?.held]);
  function down(event: ReactPointerEvent<HTMLButtonElement>, index: number) {
    if (event.button !== 0 || !editor.isEditable) return;
    event.preventDefault();
    const pointer = event.pointerId;
    const start: Drag = {
      pointer,
      from: index,
      node: rows[index].node,
      startY: event.clientY,
      scroll0: scrollParent(list.current)?.scrollTop ?? 0,
      y: event.clientY,
      held: event.pointerType === "mouse",
      gap: null,
    };
    setDrag(start);
    setError("");
    event.currentTarget.setPointerCapture(pointer);
    holding.current?.();
    holding.current =
      event.pointerType !== "mouse"
        ? touchHold(event, () => {
            const current = dragRef.current;
            if (current?.pointer === pointer) setDrag({ ...current, held: true, gap: gapAt(current.y, current.from) });
          })
        : null;
  }
  function moveTo(event: ReactPointerEvent<HTMLButtonElement>) {
    const current = dragRef.current;
    if (!current || current.pointer !== event.pointerId) return;
    if (!current.held) return;
    event.preventDefault();
    setDrag({ ...current, y: event.clientY, gap: gapAt(event.clientY, current.from) });
  }
  function up(event: ReactPointerEvent<HTMLButtonElement>) {
    const current = dragRef.current;
    if (!current || current.pointer !== event.pointerId) return;
    setDrag(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!current.held || current.gap === null) return;
    // Found again by its node: someone else may have changed the page
    // meanwhile, the place in the list is the one shown now.
    const now = topBlocks(editor);
    // (The block's id may have been added meanwhile, modules/document-model/block-ids-plugin.ts:
    // the same kind and text at the same place count as the same block.)
    const same = now[current.from]?.node;
    const from = now.findIndex((row) => row.node === current.node);
    const at = from >= 0 ? from : same && same.type === current.node.type && same.textContent === current.node.textContent ? current.from : -1;
    if (at < 0 || at !== current.from) {
      setError(t("Das Dokument wurde geändert. Bitte den Block erneut ziehen.", "The document has changed. Please drag the block again."));
      return;
    }
    moved(now[at].pos, arrangeTarget(now, at, current.gap));
  }
  const cancel = () => setDrag(null);
  const shift = drag?.shift ?? 0;
  const line = drag?.line ?? null;
  return (
    <Modal
      open
      sheet
      title={t("Blöcke anordnen", "Arrange blocks")}
      className="block-arrange-sheet"
      onClose={onClose}
      actions={
        <button type="button" className="button primary compact block-arrange-done" onClick={onClose}>
          {t("Fertig", "Done")}
        </button>
      }
    >
      <p className="block-arrange-hint muted">
        {t("Griff kurz halten und ziehen, oder die Pfeile antippen.", "Hold a grip and drag, or tap the arrows.")}
      </p>
      {error && (
        <p className="block-arrange-error" role="status">
          {error}
        </p>
      )}
      <ol ref={list} className={`block-arrange-list${drag?.held ? " dragging" : ""}`} data-sheet-no-drag="" aria-label={t("Blöcke der Seite", "Blocks of the page")}>
        {rows.map((row, index) => {
          const kind = blockTypeName(row.node, editor.state.doc);
          const text = blockPreview(row.node, 90);
          const name = text ? `${kind} · ${text}` : kind;
          const lifted = drag?.held && drag.from === index;
          return (
            <li
              key={`${index}-${row.pos}`}
              data-arrange-index={index}
              className={`block-arrange-row${lifted ? " lifted" : ""}`}
              style={lifted ? ({ "--arrange-shift": `${shift}px` } satisfies CSSProperties & { "--arrange-shift": string }) : undefined}
            >
              <span className="block-arrange-text">
                <span className="block-arrange-kind">{kind}</span>
                <span className={`block-arrange-preview${text ? "" : " empty"}`}>{text || t("Ohne Text", "No text")}</span>
              </span>
              <button
                type="button"
                className="icon-button block-arrange-up"
                disabled={index === 0}
                aria-label={t(`Nach oben: ${name}`, `Move up: ${name}`)}
                onClick={() => step(index, -1)}
              >
                <ArrowUp size={18} aria-hidden />
              </button>
              <button
                type="button"
                className="icon-button block-arrange-down"
                disabled={index === rows.length - 1}
                aria-label={t(`Nach unten: ${name}`, `Move down: ${name}`)}
                onClick={() => step(index, 1)}
              >
                <ArrowDown size={18} aria-hidden />
              </button>
              <button
                type="button"
                className="block-arrange-grip"
                aria-label={t(`Ziehen zum Verschieben: ${name}`, `Drag to move: ${name}`)}
                aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                data-no-edge-swipe=""
                onPointerDown={(event) => down(event, index)}
                onPointerMove={moveTo}
                onPointerUp={up}
                onPointerCancel={cancel}
                onLostPointerCapture={cancel}
                onKeyDown={(event) => {
                  if (!event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
                  event.preventDefault();
                  step(index, event.key === "ArrowUp" ? -1 : 1);
                }}
              >
                <DotsSixVertical size={22} weight="bold" aria-hidden />
              </button>
            </li>
          );
        })}
        {line !== null && <li className="block-arrange-drop" aria-hidden style={{ top: line }} />}
      </ol>
    </Modal>
  );
}
