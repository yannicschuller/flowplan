"use client";
// The node palette (docs/specs/workflows.md §10.2): categories, a search,
// and the node types – dragged onto the canvas or clicked (appended behind
// the selected node and connected). The same list serves as the command
// list of "A" (append) and of "+" on a connection.
import { useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { NODE_CATEGORIES, isTrigger } from "@/modules/workflows/catalog";
import { CATEGORY_TEXT, PALETTE, useStableT } from "./model";
import { NodeIcon } from "./node-icon";
import { cn } from "@/modules/ui/cn";

// The node to add: hovered or chosen by the keys; the chosen one keeps its
// ring only while the palette has the focus (wf-palette marks it).
const ITEM = cn("flex cursor-grab items-center gap-2 rounded-control px-2 py-1.5 text-md-plus select-none hover-any:[background:var(--hover)]");
const ITEM_ACTIVE = cn("[background:var(--hover)] shadow-wf-ring-inset [.wf-palette:not(:focus-within)_&:not(:hover)]:[background:none] [.wf-palette:not(:focus-within)_&:not(:hover)]:shadow-off");

export const DRAG_TYPE = "application/x-flowplan-node";

export function Palette({ onPick, autoFocus = false, triggers = true }: { onPick: (type: string) => void; autoFocus?: boolean; triggers?: boolean; compact?: boolean }) {
  const t = useStableT();
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const list = useId();
  const [active, setActive] = useState(0);
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return NODE_CATEGORIES.map((c) => ({
      category: c,
      items: PALETTE.filter((s) => s.category === c && (triggers || !isTrigger(s.type))).filter(
        (s) => !q || `${t(s.name[0], s.name[1])} ${t(s.description[0], s.description[1])} ${s.name.join(" ")}`.toLowerCase().includes(q),
      ),
    })).filter((g) => g.items.length);
  }, [query, t, triggers]);
  const flat = groups.flatMap((g) => g.items);
  const key = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === "ArrowDown") setActive((a) => Math.min(flat.length - 1, a + 1));
    else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
    else if (e.key === "Enter" && flat[active]) onPick(flat[active].type);
    else return;
    e.preventDefault();
  });
  useSubscription(() => {
    const input = search.current;
    const onKey = (event: KeyboardEvent) => key(event);
    input?.addEventListener("keydown", onKey);
    if (autoFocus) input?.focus();
    return () => input?.removeEventListener("keydown", onKey);
  }, [autoFocus]);
  return (
    <div className="wf-palette flex min-h-0 flex-1 flex-col">
      <input
        ref={search}
        type="search"
        role="combobox"
        aria-expanded="true"
        aria-controls={list}
        aria-activedescendant={flat[active] ? `${list}-${flat[active].type}` : undefined}
        aria-label={t("Knoten suchen", "Search nodes")}
        placeholder={t("Knoten suchen …", "Search nodes …")}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        className="mx-2.5 mt-0 mb-2 min-w-0 rounded-control border border-border bg-background px-2.25 py-1.5 [.modal_&]:mx-0 [.wf-dialog_&]:mx-0"
      />
      <div id={list} role="listbox" aria-label={t("Knoten", "Nodes")} className="max-h-[60vh] min-h-0 flex-1 overflow-y-auto px-1.5 pt-0 pb-3 [.wf-dialog_&]:max-h-half-screen [.wf-side_&]:max-h-none">
        {groups.map((g) => (
          <div role="group" key={g.category} aria-label={t(CATEGORY_TEXT[g.category][0], CATEGORY_TEXT[g.category][1])}>
            <div className="px-1.5 pt-2.5 pb-1 text-xs-plus font-demibold tracking-label text-muted-foreground uppercase" aria-hidden>
              {t(CATEGORY_TEXT[g.category][0], CATEGORY_TEXT[g.category][1])}
            </div>
            {g.items.map((s) => {
              const i = flat.indexOf(s);
              return (
                <div
                  key={s.type}
                  id={`${list}-${s.type}`}
                  role="option"
                  aria-selected={i === active}
                  className={cn(ITEM, i === active && ITEM_ACTIVE)}
                  title={t(s.description[0], s.description[1])}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DRAG_TYPE, s.type);
                    e.dataTransfer.effectAllowed = "copy";
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onPick(s.type)}
                  onMouseEnter={() => setActive(i)}
                >
                  <NodeIcon type={s.type} size={16} />
                  <span>{t(s.name[0], s.name[1])}</span>
                </div>
              );
            })}
          </div>
        ))}
        {!flat.length && <p className="muted p-2 text-md">{t("Kein Knoten passt.", "No node matches.")}</p>}
      </div>
    </div>
  );
}
