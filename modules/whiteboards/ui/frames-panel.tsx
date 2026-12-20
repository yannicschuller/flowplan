"use client";
// The frames panel: every frame with a small picture, in presentation order.
// A click flies there; dragging (or Alt+arrow keys on the grip) changes the
// order of the presentation; the title can be renamed in place; the eye
// leaves a frame out of the presentation; each frame has speaker notes for
// the presenter view. On phones the panel is a sheet at the bottom.
import { memo, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  CaretDown,
  CaretRight,
  DotsSixVertical,
  DownloadSimple,
  Eye,
  EyeSlash,
  LinkSimple,
  Notepad,
  PresentationChart,
  X,
} from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { SHEET_HANDLE } from "@/modules/ui/ui/sheet-drag-shared";
import { WhiteboardDefs, WhiteboardItemView, type PageRef, type RowCard } from "./render";
import { useBoardColors } from "./board-colors";
import { connectorPoint, type WhiteboardItem } from "@/modules/whiteboards/whiteboard-model";
import { frameMembers } from "@/modules/whiteboards/whiteboard-frames";
import type { FrameFolding } from "./frame-collapse";
import { pastThreshold, TOUCH_SLOP, towards } from "@/modules/ui/pointer-drag";

const FRAME_NAME = "wb-frame-name w-full min-w-0 truncate rounded-control border border-transparent bg-transparent px-1.5 py-0.75 text-[0.8125rem] font-semibold text-foreground";
const ACTION = "inline-flex rounded-control px-1.25 py-1 pointer-coarse:p-2 hover-any:bg-hover";
const ACTION_DEFAULT = `${ACTION} text-secondary-text hover-any:text-foreground`;
const NOTES = "font-inherit box-border block w-full resize-y whitespace-pre-wrap rounded-control border border-border bg-background px-2 py-1.5 mt-1.5 mb-0.5 mx-0";

const FrameThumb = memo(function FrameThumb({
  frame,
  items,
  byId,
  pages,
  cards,
}: {
  frame: WhiteboardItem;
  items: WhiteboardItem[];
  byId: Map<string, WhiteboardItem>;
  pages: PageRef[];
  cards: Map<string, RowCard>;
}) {
  const members = frameMembers(frame, items, (end) => connectorPoint(end, byId));
  const shown = items.filter((i) => members.has(i.id) && i.type !== "comment" && i.type !== "frame").slice(0, 300);
  const colors = useBoardColors();
  return (
    <svg className="wb-frame-thumb pointer-events-none block h-full w-full group-data-hidden:opacity-40" viewBox={`${frame.x} ${frame.y} ${Math.max(1, frame.w)} ${Math.max(1, frame.h)}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <WhiteboardDefs />
      <rect x={frame.x} y={frame.y} width={frame.w} height={frame.h} fill={colors.fill(frame.fill && frame.fill !== "transparent" ? frame.fill : "#ffffff")} />
      {shown.map((item) => (
        <g key={item.id} className={`wb-${item.type}`}>
          <WhiteboardItemView item={item} items={byId} pages={pages} cards={cards} />
        </g>
      ))}
    </svg>
  );
});

export function FramesPanel({
  frames,
  items,
  byId,
  pages,
  cards,
  editable,
  current,
  onFly,
  onRename,
  onToggleHidden,
  folding,
  onMove,
  onStep,
  onNotes,
  onCopyLink,
  onExport,
  onPresent,
  onClose,
}: {
  frames: WhiteboardItem[];
  items: WhiteboardItem[];
  byId: Map<string, WhiteboardItem>;
  pages: PageRef[];
  cards: Map<string, RowCard>;
  editable: boolean;
  current: string | null;
  onFly: (frame: WhiteboardItem) => void;
  onRename: (id: string, text: string) => void;
  onToggleHidden: (id: string) => void;
  // Collapsed frames (#455): fold and unfold; their pictures show what they hide.
  folding?: FrameFolding;
  onMove: (from: number, to: number) => void;
  // One place up or down from where the frame is now – not from where the
  // last drawing put it: a key pressed twice before the panel redraws moves
  // the frame twice.
  onStep: (id: string, step: -1 | 1) => void;
  onNotes: (id: string, notes: string) => void;
  onCopyLink: (id: string) => void;
  onExport: (id: string) => void;
  onPresent: (frameId?: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [notesOpen, setNotesOpen] = useState<string | null>(null);
  // `y`: where the grip was pressed; `roamed`: the pointer has left it since.
  const [drag, setDrag] = useState<{ from: number; to: number; y: number; roamed: boolean } | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const shownCount = frames.filter((f) => !f.presentHidden).length;
  const allItems = folding?.all;
  const allById = useMemo(() => (allItems ? new Map(allItems.map((i) => [i.id, i])) : null), [allItems]);
  // Dragging a row by its grip: the gap follows the pointer.
  const target = (clientY: number) => {
    const rows = [...(list.current?.querySelectorAll<HTMLElement>(":scope > li") || [])];
    let index = rows.length - 1;
    for (let i = 0; i < rows.length; i++) {
      const box = rows[i].getBoundingClientRect();
      if (clientY < box.top + box.height / 2) {
        index = i;
        break;
      }
    }
    return index;
  };
  const gripDown = (e: ReactPointerEvent, index: number) => {
    if (!editable) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ from: index, to: index, y: e.clientY, roamed: false });
  };
  const gripMove = (e: ReactPointerEvent) => {
    if (!drag) return;
    // A grip pressed and let go is no drag (#1100): nothing moves – neither
    // the order nor the list – before the pointer has left it.
    const roamed = drag.roamed || pastThreshold(0, e.clientY - drag.y, TOUCH_SLOP);
    if (!roamed) return;
    const to = target(e.clientY);
    if (to !== drag.to || !drag.roamed) setDrag({ ...drag, to, roamed });
    // Long lists scroll while dragging near their edges – only the way the
    // pointer went: a grip near the top does not scroll up on its own.
    const box = list.current?.getBoundingClientRect();
    if (box && list.current) {
      const step = e.clientY < box.top + 24 ? -12 : e.clientY > box.bottom - 24 ? 12 : 0;
      if (step && towards(step, e.clientY - drag.y)) list.current.scrollTop += step;
    }
  };
  const gripUp = () => {
    if (drag && drag.from !== drag.to) onMove(drag.from, drag.to);
    setDrag(null);
  };
  return (
    <aside className="wb-side-panel wb-frames-panel" aria-label={t("Rahmen", "Frames")} onPointerDown={(e) => e.stopPropagation()}>
      <div className={SHEET_HANDLE} aria-hidden />
      <header>
        <strong>{t("Rahmen", "Frames")}</strong>
        <small className="muted">
          {t(`${shownCount} von ${frames.length} in der Präsentation`, `${shownCount} of ${frames.length} in the presentation`)}
        </small>
        {shownCount > 0 && (
          <button type="button" className="text-button" onClick={() => onPresent()} title={t("Präsentieren", "Present")}>
            <PresentationChart size={15} /> {t("Präsentieren", "Present")}
          </button>
        )}
        <button type="button" className="icon-button" aria-label={t("Rahmen-Leiste schließen", "Close frames panel")} onClick={onClose}>
          <X size={16} />
        </button>
      </header>
      {!frames.length ? (
        <p className="muted wb-side-empty">
          {t("Noch keine Rahmen. Mit dem Rahmen-Werkzeug (F) Bereiche erstellen – sie werden zu Folien.", "No frames yet. Create areas with the frame tool (F) – they become slides.")}
        </p>
      ) : (
        <ol ref={list} className="m-0 flex-1 list-none display-grid content-start gap-1 overflow-y-auto p-1.5" onPointerMove={gripMove} onPointerUp={gripUp} onPointerCancel={() => setDrag(null)}>
          {frames.map((frame, index) => {
            const gapBefore = drag && drag.to === index && drag.from > index;
            const gapAfter = drag && drag.to === index && drag.from < index;
            return (
              <li
                key={frame.id}
                data-hidden={frame.presentHidden || undefined}
                className={`wb-frame-row group rounded-control border p-1 ${current === frame.id ? "border-primary bg-blue-light" : "border-transparent hover-any:bg-hover"} ${drag?.from === index ? "opacity-50" : ""} ${gapBefore ? "shadow-wb-frame-before" : gapAfter ? "shadow-wb-frame-after" : ""}`}
              >
                <div className="flex items-center gap-1.5">
                  {editable && (
                    <button
                      type="button"
                      className="touch-none cursor-grab rounded-control px-0.5 py-1 text-muted-foreground active:cursor-grabbing pointer-coarse:px-1 pointer-coarse:py-2"
                      aria-label={t(`„${frame.text || t("Rahmen", "Frame")}“ verschieben (Alt+Pfeiltasten)`, `Move “${frame.text || t("Rahmen", "Frame")}” (Alt+arrow keys)`)}
                      title={t("Ziehen, um die Reihenfolge zu ändern", "Drag to change the order")}
                      onPointerDown={(e) => gripDown(e, index)}
                      onKeyDown={(e) => {
                        if (!e.altKey && !e.metaKey && !e.ctrlKey) return;
                        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                          e.preventDefault();
                          onStep(frame.id, e.key === "ArrowUp" ? -1 : 1);
                        }
                      }}
                    >
                      <DotsSixVertical size={16} weight="bold" />
                    </button>
                  )}
                  <button type="button" className="relative h-16 w-24 flex-none cursor-pointer overflow-hidden rounded-control border border-border bg-white p-0 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-primary focus-visible:outline-offset-1" onClick={() => onFly(frame)} aria-label={t(`Zu „${frame.text || t("Rahmen", "Frame")}“`, `Go to “${frame.text || t("Rahmen", "Frame")}”`)}>
                    <span className="absolute top-0.75 left-0.75 z-1 min-w-4.5 rounded-[0.375rem] bg-wb-frame-number px-1 py-0 text-center text-[0.6875rem] leading-4.25 font-semibold text-white">{frame.presentHidden ? "–" : frames.slice(0, index + 1).filter((f) => !f.presentHidden).length}</span>
                    {folding?.folded(frame.id) && allItems && allById ? (
                      <FrameThumb frame={allById.get(frame.id) ?? frame} items={allItems} byId={allById} pages={pages} cards={cards} />
                    ) : (
                      <FrameThumb frame={frame} items={items} byId={byId} pages={pages} cards={cards} />
                    )}
                  </button>
                  <div className="display-grid min-w-0 flex-1 gap-0.5">
                    {editable ? (
                      <input
                        key={`${frame.id}:${frame.text}`}
                        className={`${FRAME_NAME} hover-any:border-border hover-any:bg-background focus:border-border focus:bg-background`}
                        defaultValue={frame.text || ""}
                        placeholder={t("Rahmen", "Frame")}
                        aria-label={t("Name des Rahmens", "Frame name")}
                        maxLength={200}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === "Enter") e.currentTarget.blur();
                          if (e.key === "Escape") {
                            e.currentTarget.value = frame.text || "";
                            e.currentTarget.blur();
                          }
                        }}
                        onBlur={(e) => e.currentTarget.value !== (frame.text || "") && onRename(frame.id, e.currentTarget.value)}
                      />
                    ) : (
                      <span className={FRAME_NAME}>{frame.text || t("Rahmen", "Frame")}</span>
                    )}
                    <span className="no-select flex gap-0">
                      {folding && (
                        <button
                          type="button"
                          className={ACTION_DEFAULT}
                          aria-expanded={!folding.folded(frame.id)}
                          aria-label={folding.folded(frame.id) ? t("Rahmen aufklappen", "Expand frame") : t("Rahmen einklappen", "Collapse frame")}
                          title={folding.folded(frame.id) ? t("Rahmen aufklappen", "Expand frame") : t("Rahmen einklappen", "Collapse frame")}
                          onClick={() => folding.toggle(frame.id)}
                        >
                          {folding.folded(frame.id) ? <CaretRight size={15} /> : <CaretDown size={15} />}
                        </button>
                      )}
                      {editable && (
                        <button
                          type="button"
                          className={ACTION_DEFAULT}
                          aria-pressed={!frame.presentHidden}
                          aria-label={frame.presentHidden ? t("In der Präsentation zeigen", "Show in the presentation") : t("In der Präsentation ausblenden", "Hide from the presentation")}
                          title={frame.presentHidden ? t("In der Präsentation zeigen", "Show in the presentation") : t("In der Präsentation ausblenden", "Hide from the presentation")}
                          onClick={() => onToggleHidden(frame.id)}
                        >
                          {frame.presentHidden ? <EyeSlash size={15} /> : <Eye size={15} />}
                        </button>
                      )}
                      <button
                        type="button"
                        aria-expanded={notesOpen === frame.id}
                        className={frame.notes ? `${ACTION} text-primary` : ACTION_DEFAULT}
                        aria-label={t("Sprechernotizen", "Speaker notes")}
                        title={t("Sprechernotizen", "Speaker notes")}
                        onClick={() => setNotesOpen(notesOpen === frame.id ? null : frame.id)}
                      >
                        <Notepad size={15} />
                      </button>
                      <button type="button" className={ACTION_DEFAULT} aria-label={t("Link zu diesem Element kopieren", "Copy link to this element")} title={t("Link zu diesem Element kopieren", "Copy link to this element")} onClick={() => onCopyLink(frame.id)}>
                        <LinkSimple size={15} />
                      </button>
                      <button type="button" className={ACTION_DEFAULT} aria-label={t("Rahmen exportieren", "Export frame")} title={t("Rahmen exportieren", "Export frame")} onClick={() => onExport(frame.id)}>
                        <DownloadSimple size={15} />
                      </button>
                      {!frame.presentHidden && (
                        <button type="button" className={ACTION_DEFAULT} aria-label={t("Ab hier präsentieren", "Present from here")} title={t("Ab hier präsentieren", "Present from here")} onClick={() => onPresent(frame.id)}>
                          <PresentationChart size={15} />
                        </button>
                      )}
                    </span>
                  </div>
                </div>
                {notesOpen === frame.id &&
                  (editable ? (
                    <textarea
                      className={`${NOTES} min-h-18 text-foreground`}
                      defaultValue={frame.notes || ""}
                      maxLength={20000}
                      placeholder={t("Notizen für die Referentenansicht …", "Notes for the presenter view …")}
                      aria-label={t(`Sprechernotizen zu „${frame.text || t("Rahmen", "Frame")}“`, `Speaker notes for “${frame.text || t("Rahmen", "Frame")}”`)}
                      onKeyDown={(e) => e.stopPropagation()}
                      onChange={(e) => onNotes(frame.id, e.target.value)}
                    />
                  ) : (
                    <p className={`${NOTES} min-h-0 text-secondary-text`}>{frame.notes || t("Keine Notizen.", "No notes.")}</p>
                  ))}
              </li>
            );
          })}
        </ol>
      )}
    </aside>
  );
}
