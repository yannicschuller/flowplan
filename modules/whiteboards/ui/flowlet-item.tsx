"use client";
// A Flowlet on the board (#1318, modules/shared/flowlet-surfaces.ts): an embed element
// whose frame fills it (modules/flowlets/ui/flowlet-host.tsx). A frame swallows the
// pointer, so on the board it only shows: a press selects and moves the
// element, wheel and Pencil stay the board's. "Bedienen" (or a double
// click) hands one element's pointer to its frame, until Escape, a press
// anywhere else or another tool takes it back.
//
// Only the canvas itself runs frames. Thumbnails, exports, presenter
// pictures and visitors of a link (who get the name alone) draw the card
// below, in plain SVG.
import { useCallback, useState, useSyncExternalStore } from "react";
import { HandPointing, X } from "@phosphor-icons/react";
import { boardFlowlet, boardFlowletBindings, boardFlowletData, boardFlowletLabel, isBoardFlowlet, type FlowletPlacement } from "@/modules/shared/flowlet-surfaces";
import type { WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import { FlowletHost } from "@/modules/flowlets/ui/flowlet-host";
import { FlowletSelect, newPlacement, type SurfaceBlock } from "@/modules/flowlets/ui/flowlet-picker";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { useBoard } from "./board-context";

// The element whose frame has the pointer (one at a time, on this device).
let active: string | null = null;
const listeners = new Set<() => void>();
export const activeFlowlet = () => active;
export function setActiveFlowlet(id: string | null) {
  if (active === id) return;
  active = id;
  listeners.forEach((l) => l());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    // The board was left: the next one starts without a frame in use.
    if (!listeners.size) active = null;
  };
};
// Below this size on the screen a frame shows nothing worth loading.
const MIN_SHOWN = 60;

export function FlowletShape({ item, transform, live }: { item: WhiteboardItem; transform: string; live: boolean }) {
  const board = useBoard();
  const w = Math.max(1, item.w),
    h = Math.max(1, item.h);
  const flowlet = live && board && !board.guest ? boardFlowlet(item) : null;
  const large = !!board && Math.min(w, h) * board.zoom >= MIN_SHOWN;
  // Once it was large enough it stays: zooming out does not restart it.
  const [started, setStarted] = useState(large);
  if (large && !started) setStarted(true);
  const size = Math.max(10, Math.min(16, w / 12, h / 4));
  return (
    <g transform={transform}>
      <rect className="wb-flowlet-card" width={w} height={h} rx={8} filter="url(#wb-shadow)" />
      <text className="wb-flowlet-name" x={w / 2} y={h / 2} textAnchor="middle" dominantBaseline="central" fontSize={size}>
        {boardFlowletLabel(item)}
      </text>
      {flowlet && started && (
        <foreignObject width={w} height={h} data-ui>
          <LiveFlowlet item={item} placement={{ ...flowlet, bindings: boardFlowletBindings(item), data: boardFlowletData(item) }} />
        </foreignObject>
      )}
    </g>
  );
}
function LiveFlowlet({ item, placement }: { item: WhiteboardItem; placement: FlowletPlacement }) {
  const t = useT();
  const board = useBoard()!;
  const on = useSyncExternalStore(subscribe, activeFlowlet, () => null) === item.id;
  const { quiet, transact, setProps } = board;
  const id = item.id;
  // The state is not an undo step of the board: undo there must not turn
  // back what somebody did inside the frame. The data sources are.
  const onSave = useCallback(
    (patch: { data?: string; bindings?: string }) => {
      if (patch.data !== undefined) quiet(id, { flowletData: patch.data });
      if (patch.bindings !== undefined) transact(() => setProps(id, { flowletBindings: patch.bindings || undefined }));
    },
    [id, quiet, transact, setProps],
  );
  return (
    <div className={`wb-flowlet${on ? " is-active" : ""}`} data-wb-flowlet={on ? "active" : "idle"}>
      {on && (
        <div className="wb-flowlet-bar">
          <span>{placement.label || "Flowlet"}</span>
          <button type="button" className="icon-button" aria-label={t("Bedienen beenden", "Stop using")} title={t("Bedienen beenden (Esc)", "Stop using (Esc)")} onClick={() => setActiveFlowlet(null)}>
            <X size={14} />
          </button>
        </div>
      )}
      {/* Out of reach of pointer and Tab until it is used. Its keys are its
          own: Delete in a select must not delete the element. */}
      <div
        className="wb-flowlet-body"
        inert={!on}
        onKeyDown={(e) => {
          if (e.key !== "Escape") e.stopPropagation();
        }}
      >
        <FlowletHost pageId={board.pageId} blockId={id} placement={placement} surface="whiteboard" editable={board.editable} fill onSave={onSave} />
      </div>
      {!on && board.selecting && (
        <button type="button" className="wb-flowlet-use" data-wb-embed="flowlet" onClick={() => setActiveFlowlet(id)}>
          <HandPointing size={14} aria-hidden /> {t("Bedienen", "Use")}
        </button>
      )}
    </div>
  );
}

// Presses on the canvas (capture phase, board-extras.tsx): true when the
// press belongs to the frame in use. Any other press ends its use.
export function flowletPress(e: { target: EventTarget | null; stopPropagation: () => void }): boolean {
  const target = e.target as Element | null;
  if (active && target?.closest?.('[data-wb-flowlet="active"]')) {
    e.stopPropagation();
    return true;
  }
  if (active) setActiveFlowlet(null);
  return false;
}
export function openFlowlet(item: WhiteboardItem | undefined): boolean {
  if (!item || !isBoardFlowlet(item) || !boardFlowlet(item) || item.covered) return false;
  setActiveFlowlet(item.id);
  return true;
}

export function FlowletInsertDialog({ blocks, onClose, onInsert }: { blocks: SurfaceBlock[]; onClose: () => void; onInsert: (placement: FlowletPlacement) => void }) {
  const t = useT();
  const [chosen, setChosen] = useState<SurfaceBlock | undefined>(blocks[0]);
  return (
    <Modal open sheet onClose={onClose} title={t("Flowlet einfügen", "Insert Flowlet")}>
      <form
        className="wb-flowlet-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (chosen) onInsert(newPlacement(chosen));
        }}
      >
        <label>
          Flowlet
          <FlowletSelect blocks={blocks} value={chosen && newPlacement(chosen)} onChange={setChosen} />
        </label>
        {chosen?.block.description && <p className="muted">{chosen.block.description}</p>}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={!chosen}>
            {t("Einfügen", "Insert")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
