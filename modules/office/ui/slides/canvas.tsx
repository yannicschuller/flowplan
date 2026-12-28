"use client";
// The slide that is being worked on: choosing, moving, resizing and turning
// its elements with mouse, finger or pen, and who else is where.
import { useCallback, useEffectEvent, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { cursorColor } from "@/modules/document-model/cursor-protocol";
import { type Deck, type El, type ElFields, type FigureEl, type Layout, type Slide, type TableEl, isEmptyText, patched, slideText, stacked, textIn } from "./model";
import { type EditSlot, EditContext, type Frame, SlideView, css } from "./view";
import { lineEnds } from "./shapes";

export type Peer = { client: string; user: { id: string; name: string }; slide?: string; els: string[] };
// start: the place in the text that was clicked, as parts of the slide (it may
// lie elsewhere once the text is open), or null for all of the text.
export type Editing = { id: string; cell?: string; start: { x: number; y: number } | null };
type Drafts = Record<string, ElFields>;
type Props = {
  slide: Slide;
  layout: Layout | undefined;
  frame: Frame;
  zoom: number | "fit";
  readOnly: boolean;
  chosen: string[];
  editing: Editing | null;
  slot: EditSlot;
  peers: Peer[];
  onChoose: (ids: string[]) => void;
  onEdit: (editing: Editing | null) => void;
  // Ends of gestures: the fields each element gets.
  onChange: (changes: Drafts) => void;
  onFiles: (files: File[], at: { x: number; y: number }) => void;
  // The scale at which all of the slide is seen, whenever the room changes.
  onFit: (scale: number) => void;
  onMenu?: (at: { x: number; y: number }) => void;
};
const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
const LINE_HANDLES = ["start", "end"] as const;
const PLACES = {
  nw: "top-0 left-0 cursor-nwse-resize",
  n: "top-0 left-1/2 cursor-ns-resize",
  ne: "top-0 left-full cursor-nesw-resize",
  e: "top-1/2 left-full cursor-ew-resize",
  se: "top-full left-full cursor-nwse-resize",
  s: "top-full left-1/2 cursor-ns-resize",
  sw: "top-full left-0 cursor-nesw-resize",
  w: "top-1/2 left-0 cursor-ew-resize",
  turn: "-top-6 left-1/2 cursor-grab pointer-coarse:-top-8",
  start: "cursor-crosshair",
  end: "cursor-crosshair",
};
function fitting(room: { w: number; h: number }, deck: Pick<Deck, "w" | "h">): number {
  const margin = room.w < 600 ? 12 : 32;
  return Math.max(0.05, Math.min((room.w - margin * 2) / deck.w, (room.h - margin * 2) / deck.h));
}
type Gesture = {
  slide: string;
  kind: "move" | "resize" | "turn" | "end" | "mark";
  handle: string;
  x: number;
  y: number;
  moved: boolean;
  // What happens when nothing moved: a click.
  tap?: () => void;
  els: El[];
  touch: boolean;
};
const rad = (deg: number) => (deg * Math.PI) / 180;
const spin = (x: number, y: number, deg: number): [number, number] => [x * Math.cos(rad(deg)) - y * Math.sin(rad(deg)), x * Math.sin(rad(deg)) + y * Math.cos(rad(deg))];
export const writable = (el: El): el is FigureEl | TableEl => el.kind === "shape" || el.kind === "table";

// A table that is made larger: its columns and rows with it.
export function sized(el: El, set: ElFields): ElFields {
  if (el.kind !== "table" || (set.w === undefined && set.h === undefined)) return set;
  const wide = (set.w ?? el.w) / (el.cols.reduce((a, b) => a + b, 0) || 1),
    high = (set.h ?? el.h) / (el.h || 1);
  const to = { ...set };
  if (set.w !== undefined) to.cols = el.cols.map((w) => +(w * wide).toFixed(1));
  if (set.h !== undefined && high !== 1) to.rows = el.rows.map((r) => ({ ...r, h: +(r.h * high).toFixed(1) }));
  return to;
}

export function useElementName() {
  const t = useT();
  return (el: El): string => {
    const text = el.kind === "shape" ? textIn(el.paras).trim().slice(0, 60) : "";
    const kind =
      el.kind === "shape"
        ? el.ph
          ? /title/i.test(el.ph.type) && el.ph.type !== "subTitle"
            ? t("Titel", "Title")
            : t("Text", "Text")
          : el.box
            ? t("Textfeld", "Text box")
            : t("Form", "Shape")
        : { image: t("Bild", "Picture"), line: t("Linie", "Line"), table: t("Tabelle", "Table"), group: t("Gruppe", "Group"), native: t("Diagramm", "Chart"), other: t("Objekt", "Object") }[el.kind];
    return text ? `${kind}: ${text}` : el.kind === "image" && el.alt ? `${kind}: ${el.alt}` : kind;
  };
}

export default function Canvas({ slide, layout, frame, zoom, readOnly, chosen, editing, slot, peers, onChoose, onEdit, onChange, onFiles, onFit }: Props) {
  const t = useT();
  const nameOf = useElementName();
  const room = useRef<HTMLDivElement>(null),
    sheet = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const measured = useEffectEvent((to: { w: number; h: number }) => {
    setSize(to);
    onFit(fitting(to, frame.deck));
  });
  useLayoutSync(() => {
    const el = room.current!;
    const measure = () => measured({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const scale = zoom === "fit" ? fitting(size, frame.deck) : zoom;

  // What a gesture shows before it is done.
  const [drafts, setDrafts] = useState<Drafts>({});
  const [guides, setGuides] = useState<{ x?: number; y?: number }[]>([]);
  const [mark, setMark] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const gesture = useRef<Gesture | null>(null);
  // A finger's tap waits for the end of the touch. The mouse events the
  // browser sends after it are held back: opening a text moves the slide on a
  // phone, they would land beside it and take the focus away.
  const tapped = useRef<(() => void) | null>(null);
  const latest = useRef<Drafts>({});
  const shown: Slide = Object.keys(drafts).length ? { ...slide, els: slide.els.map((el) => (drafts[el.id] ? patched(el, sized(el, drafts[el.id])) : el)) } : slide;
  const draft = (to: Drafts) => {
    latest.current = to;
    setDrafts(to);
  };
  const stop = useCallback(() => {
    gesture.current = null;
    latest.current = {};
    setDrafts({});
    setGuides([]);
    setMark(null);
  }, []);
  // Another slide: what was begun on this one ends.
  useSubscription(() => {
    const on = slide.id;
    return () => {
      if (gesture.current?.slide === on) stop();
    };
  }, [slide.id, stop]);
  useSubscription(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !gesture.current?.moved) return;
      event.preventDefault();
      event.stopPropagation();
      stop();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [stop]);

  // The element's text comes into view above the keyboard of a phone.
  useSubscription(() => {
    if (!editing || !size.h) return () => {};
    const timer = setTimeout(() => sheet.current?.querySelector(`[data-el="${CSS.escape(editing.id)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" }), 350);
    return () => clearTimeout(timer);
  }, [editing, size.h]);

  const point = (event: { clientX: number; clientY: number }) => {
    const box = sheet.current!.getBoundingClientRect();
    return { x: (event.clientX - box.left) / scale, y: (event.clientY - box.top) / scale };
  };
  const part = (event: { clientX: number; clientY: number }) => {
    const at = point(event);
    return { x: at.x / frame.deck.w, y: at.y / frame.deck.h };
  };
  // Which element is there, below the frames of the chosen ones.
  const under = (event: { clientX: number; clientY: number }) => {
    let id: string | undefined, cell: string | undefined;
    for (const node of document.elementsFromPoint(event.clientX, event.clientY)) {
      if (!sheet.current?.contains(node)) continue;
      cell ??= node.closest<HTMLElement>("[data-cell]")?.dataset.cell;
      let holder = node.closest<HTMLElement>(".os-el");
      if (!holder || holder.closest(".os-back")) continue;
      // In a group: the group.
      for (let outer = holder.parentElement?.closest<HTMLElement>(".os-el"); outer; outer = outer.parentElement?.closest<HTMLElement>(".os-el")) holder = outer;
      id = holder.dataset.el;
      break;
    }
    return { el: slide.els.find((e) => e.id === id), cell };
  };

  const down = (event: ReactPointerEvent<HTMLElement>) => {
    if (readOnly || event.button > 0 || gesture.current) return;
    tapped.current = null;
    const { target } = event;
    if (!(target instanceof Element) || target.closest(".os-writing")) return;
    const touch = event.pointerType === "touch";
    const handle = target.closest<HTMLElement>("[data-handle]")?.dataset.handle;
    const begin = (kind: Gesture["kind"], els: El[], tap?: () => void) => {
      gesture.current = { slide: slide.id, kind, handle: handle ?? "", x: event.clientX, y: event.clientY, moved: false, tap, els, touch };
    };
    const only = slide.els.find((e) => e.id === chosen[0]);
    if (handle && only) {
      event.preventDefault();
      room.current!.setPointerCapture(event.pointerId);
      begin(handle === "turn" ? "turn" : only.kind === "line" ? "end" : "resize", [only]);
      return;
    }
    const { el, cell } = under(event);
    const at = part(event);
    if (!el) {
      if (editing) onEdit(null);
      begin("mark", [], () => onChoose([]));
      if (!touch) {
        event.preventDefault();
        room.current!.setPointerCapture(event.pointerId);
        room.current!.focus({ preventScroll: true });
      }
      return;
    }
    if (editing?.id === el.id && editing.cell === cell) return;
    // A press on the page keeps the focus where it is needed.
    if (!touch) event.preventDefault();
    if (editing) onEdit(null);
    const was = chosen.includes(el.id);
    if (event.shiftKey || event.metaKey || event.ctrlKey) {
      onChoose(was ? chosen.filter((id) => id !== el.id) : [...chosen, el.id]);
      return;
    }
    const waiting = el.kind === "shape" && !!el.ph && isEmptyText(el.paras);
    const open = () => {
      if (writable(el) && (was || waiting) && chosen.length <= 1) onEdit({ id: el.id, cell: el.kind === "table" ? (cell ?? "0,0") : undefined, start: at });
      else onChoose([el.id]);
    };
    // A finger on something not chosen may want to scroll.
    if (touch && !was) {
      begin("mark", [], () => {
        onChoose([el.id]);
        open();
      });
      return;
    }
    const ids = was ? chosen : [el.id];
    if (!was) onChoose(ids);
    room.current!.setPointerCapture(event.pointerId);
    if (!touch) room.current!.focus({ preventScroll: true });
    begin("move", slide.els.filter((e) => ids.includes(e.id)), open);
  };

  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g) return;
    const sx = event.clientX - g.x,
      sy = event.clientY - g.y;
    if (!g.moved && Math.hypot(sx, sy) < (g.touch ? 8 : 4)) return;
    g.moved = true;
    const dx = sx / scale,
      dy = sy / scale,
      el = g.els[0];
    if (g.kind === "mark") {
      if (g.touch) return;
      const a = point({ clientX: g.x, clientY: g.y }),
        b = point(event);
      setMark({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
      return;
    }
    if (g.kind === "move") {
      let mx = event.shiftKey && Math.abs(dx) < Math.abs(dy) ? 0 : dx,
        my = event.shiftKey && Math.abs(dx) >= Math.abs(dy) ? 0 : dy;
      const box = boundsOf(g.els),
        found: { x?: number; y?: number }[] = [];
      if (!event.altKey) {
        const near = 6 / scale;
        const others = slide.els.filter((e) => !g.els.includes(e) && !e.rot && e.kind !== "other");
        const snap = (edges: number[], lines: number[]) => {
          let best: { by: number; line: number } | null = null;
          for (const edge of edges) for (const line of lines) if (Math.abs(line - edge) < Math.min(near, Math.abs(best?.by ?? Infinity))) best = { by: line - edge, line };
          return best;
        };
        const x = snap([box.x + mx, box.x + mx + box.w / 2, box.x + mx + box.w], [0, frame.deck.w / 2, frame.deck.w, ...others.flatMap((e) => [e.x, e.x + e.w / 2, e.x + e.w])]);
        const y = snap([box.y + my, box.y + my + box.h / 2, box.y + my + box.h], [0, frame.deck.h / 2, frame.deck.h, ...others.flatMap((e) => [e.y, e.y + e.h / 2, e.y + e.h])]);
        if (x) {
          mx += x.by;
          found.push({ x: x.line });
        }
        if (y) {
          my += y.by;
          found.push({ y: y.line });
        }
      }
      setGuides(found);
      draft(Object.fromEntries(g.els.map((e) => [e.id, { x: Math.round(e.x + mx), y: Math.round(e.y + my) }])));
      return;
    }
    if (g.kind === "turn") {
      const at = point(event);
      let angle = (Math.atan2(at.y - el.y - el.h / 2, at.x - el.x - el.w / 2) * 180) / Math.PI + 90;
      // Upright and every 15 degrees hold on; Alt turns freely.
      const near = Math.round(angle / 15) * 15;
      if (event.shiftKey || (!event.altKey && Math.abs(near - angle) < 3)) angle = near;
      draft({ [el.id]: { rot: Math.round(((angle % 360) + 360) % 360) || null } });
      return;
    }
    if (g.kind === "end" && el.kind === "line") {
      const ends = lineEnds(el).map(([x, y]) => [x + el.x, y + el.y]),
        at = point(event),
        i = g.handle === "end" ? 1 : 0,
        fixed = ends[1 - i];
      let [x, y] = [at.x, at.y];
      if (event.shiftKey) {
        const length = Math.hypot(x - fixed[0], y - fixed[1]),
          angle = Math.round(Math.atan2(y - fixed[1], x - fixed[0]) / (Math.PI / 4)) * (Math.PI / 4);
        [x, y] = [fixed[0] + Math.cos(angle) * length, fixed[1] + Math.sin(angle) * length];
      }
      const [a, b] = i ? [fixed, [x, y]] : [[x, y], fixed];
      draft({ [el.id]: lineFields(a[0], a[1], b[0], b[1]) });
      return;
    }
    // Resizing: in the element's own direction, the opposite side stays.
    const [lx, ly] = spin(dx, dy, -(el.rot ?? 0)),
      west = g.handle.includes("w"),
      north = g.handle.includes("n"),
      across = west || g.handle.includes("e"),
      down = north || g.handle.includes("s");
    let w = across ? Math.max(8, el.w + (west ? -lx : lx)) : el.w,
      h = down ? Math.max(8, el.h + (north ? -ly : ly)) : el.h;
    const keeps = across && down && (el.kind === "image" || el.kind === "group" ? !event.shiftKey : event.shiftKey);
    if (keeps && el.w && el.h) {
      const by = Math.max(w / el.w, h / el.h);
      [w, h] = [el.w * by, el.h * by];
    }
    const [cx, cy] = spin(across ? ((w - el.w) / 2) * (west ? -1 : 1) : 0, down ? ((h - el.h) / 2) * (north ? -1 : 1) : 0, el.rot ?? 0);
    draft({ [el.id]: { x: Math.round(el.x + el.w / 2 + cx - w / 2), y: Math.round(el.y + el.h / 2 + cy - h / 2), w: Math.round(w), h: Math.round(h) } });
  };
  const up = () => {
    const g = gesture.current,
      done = latest.current;
    if (!g) return;
    const marked = mark;
    stop();
    if (!g.moved) {
      if (g.touch) tapped.current = g.tap ?? null;
      else g.tap?.();
      return;
    }
    if (g.kind === "mark") {
      if (marked) onChoose(slide.els.filter((e) => e.kind !== "other" && e.x < marked.x + marked.w && e.x + e.w > marked.x && e.y < marked.y + marked.h && e.y + e.h > marked.y).map((e) => e.id));
      return;
    }
    const changes: Drafts = {};
    for (const [id, set] of Object.entries(done)) {
      const el = slide.els.find((e) => e.id === id);
      if (!el) continue;
      const was = new Map(Object.entries(el)),
        fields = { ...sized(el, set) };
      for (const [k, v] of Object.entries(fields)) if ((was.get(k) ?? null) === v) Reflect.deleteProperty(fields, k);
      if (Object.keys(fields).length) changes[id] = fields;
    }
    onChange(changes);
  };

  const els = shown.els.filter((e) => chosen.includes(e.id));
  const single = els.length === 1 ? els[0] : null;
  const others = peers.filter((p) => p.slide === slide.id && p.els.length);
  const handles = !readOnly && single && !editing;
  return (
    <div
      ref={room}
      className="os-room relative display-grid min-h-0 flex-1 touch-pan-x touch-pan-y place-content-center-safe overflow-auto bg-surface outline-none select-none"
      tabIndex={-1}
      data-busy={Object.keys(drafts).length > 0 || undefined}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={stop}
      onTouchEnd={(event) => {
        const tap = tapped.current;
        tapped.current = null;
        if (!tap) return;
        event.preventDefault();
        tap();
      }}
      onDoubleClick={(event) => {
        if (readOnly || editing || (event.target instanceof Element && event.target.closest("[data-handle]"))) return;
        const { el, cell } = under(event);
        if (el && writable(el)) onEdit({ id: el.id, cell: el.kind === "table" ? (cell ?? "0,0") : undefined, start: part(event) });
      }}
      onDragOver={(event) => {
        if (!readOnly && event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        const files = [...event.dataTransfer.files];
        if (readOnly || !files.length) return;
        event.preventDefault();
        onFiles(files, point(event));
      }}
    >
      <div ref={(el) => {
        sheet.current = el;
        css({ width: frame.deck.w * scale, height: frame.deck.h * scale })(el);
      }} className="os-sheet relative m-3 shadow-md ring-1 ring-border" role="group" aria-label={t(`Folie ${frame.number}`, `Slide ${frame.number}`)}>
        {/* What is on it, for screen readers and the keyboard. */}
        {readOnly ? (
          <p className="sr-only">{slideText(slide)}</p>
        ) : (
          <ul className="sr-only m-0" aria-label={t("Elemente der Folie", "Elements of the slide")}>
            {stacked(slide.els).map((el) =>
              el.kind === "other" && el.what === "hidden" ? null : (
                <li key={el.id}>
                  <button type="button" aria-pressed={chosen.includes(el.id)} onFocus={(event) => event.currentTarget.matches(":focus-visible") && !editing && onChoose([el.id])} onClick={() => (writable(el) ? onEdit({ id: el.id, cell: el.kind === "table" ? "0,0" : undefined, start: null }) : onChoose([el.id]))}>
                    {nameOf(el)}
                  </button>
                </li>
              ),
            )}
          </ul>
        )}
        <div className="absolute top-0 left-0 block origin-top-left" aria-hidden={!editing || undefined} ref={css({ transform: `scale(${scale})` })}>
          <EditContext.Provider value={slot}>
            <SlideView slide={shown} layout={layout} frame={frame} />
          </EditContext.Provider>
        </div>
        <div className="pointer-events-none absolute inset-0">
          {others.flatMap((p) =>
            p.els.map((id) => {
              const el = shown.els.find((e) => e.id === id);
              return el ? <Rim key={p.client + id} el={el} scale={scale} peer={p.user} /> : null;
            }),
          )}
          {els.map((el) => (
            <Rim key={el.id} el={el} scale={scale} editing={editing?.id === el.id} readOnly={readOnly}>
              {handles && el.kind !== "line" && (
                <>
                  {HANDLES.map((h) => (
                    <Handle key={h} at={h} />
                  ))}
                  {el.kind !== "table" && el.kind !== "native" && el.kind !== "other" && <Handle at="turn" />}
                </>
              )}
              {handles && el.kind === "line" && lineEnds(el).map(([x, y], i) => <Handle key={LINE_HANDLES[i]} at={LINE_HANDLES[i]} x={x * scale} y={y * scale} />)}
            </Rim>
          ))}
          {guides.map((g, i) => (
            <span key={i} className={`absolute bg-primary ${g.x === undefined ? "inset-x-0 h-px" : "inset-y-0 w-px"}`} data-way={g.x === undefined ? "across" : "down"} ref={css(g.x === undefined ? { top: g.y! * scale } : { left: g.x * scale })} />
          ))}
          {mark && <span className="absolute border border-primary bg-primary/12" ref={css({ left: mark.x * scale, top: mark.y * scale, width: mark.w * scale, height: mark.h * scale })} />}
        </div>
      </div>
    </div>
  );
}

// Easier to catch than it looks.
function Handle({ at, x, y }: { at: keyof typeof PLACES; x?: number; y?: number }) {
  return (
    <i
      data-handle={at}
      className={`absolute -m-1.25 size-2.5 touch-none border-[0.09375rem] border-primary bg-white after:absolute after:-inset-1.75 after:content-[''] pointer-coarse:-m-2 pointer-coarse:size-4 pointer-coarse:after:-inset-3.5 ${at === "turn" || at === "start" || at === "end" ? "rounded-full" : "rounded-(--radius-xs)"} ${PLACES[at]}`}
      ref={css({ left: x, top: y })}
    />
  );
}

function Rim({ el, scale, peer, editing, readOnly, children }: { el: El; scale: number; peer?: { id: string; name: string }; editing?: boolean; readOnly?: boolean; children?: React.ReactNode }) {
  return (
    <div className={peer ? "absolute outline-2 outline-offset-2 outline-(--peer)" : "pointer-events-auto absolute cursor-move touch-none outline-2 outline-primary data-[kind=line]:outline-none data-editing:pointer-events-none data-editing:outline-1 data-editing:outline-dashed data-fixed:pointer-events-none"} data-kind={el.kind} data-editing={editing || undefined} data-fixed={readOnly || undefined} ref={css({ left: el.x * scale, top: el.y * scale, width: el.w * scale, height: el.h * scale, transform: el.rot ? `rotate(${el.rot}deg)` : undefined, "--peer": peer && cursorColor(peer.id) })}>
      {peer && <span className="absolute bottom-full -left-1 mb-1 rounded-(--radius-xs) bg-(--peer) px-1.5 py-px text-xs font-semibold whitespace-nowrap text-white">{peer.name}</span>}
      {children}
    </div>
  );
}

export function boundsOf(els: { x: number; y: number; w: number; h: number }[]) {
  const x = Math.min(...els.map((e) => e.x)),
    y = Math.min(...els.map((e) => e.y));
  return { x, y, w: Math.max(...els.map((e) => e.x + e.w)) - x, h: Math.max(...els.map((e) => e.y + e.h)) - y };
}
// A line from one point to another as place, size and mirroring.
export const lineFields = (x1: number, y1: number, x2: number, y2: number) => ({ x: Math.round(Math.min(x1, x2)), y: Math.round(Math.min(y1, y2)), w: Math.round(Math.abs(x2 - x1)), h: Math.round(Math.abs(y2 - y1)), fh: x2 < x1 || null, fv: y2 < y1 || null });
