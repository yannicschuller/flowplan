"use client";
// The placeholder picker's list (#413): a search field and a list box –
// arrows, Enter, Esc – shared by the workflow editor (modules/workflows/ui/
// template-input.tsx) and the database rules (modules/workflows/ui/rule-text-
// input.tsx), in Tailwind classes (PICKER, OPTION). Inside
// a dialog it is a layer (data-layer): Escape closes the list, not the
// dialog (modules/ui/ui/layer-host.ts).
import { useId, useState, type KeyboardEvent } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";

export type PickerItem = {
  id: string;
  group: string;
  label: string;
  // What it puts into the text.
  stored: string;
  // Small text after the label (a type), a sample in monospace, and the
  // indent below a parent (0–2).
  detail?: string;
  example?: string;
  depth?: number;
};

// The picker below its field (in a rule it stays in the flow: className).
const PICKER = cn("absolute inset-x-0 top-full z-20 mt-1 flex flex-col gap-1.5 rounded-md border border-border bg-background p-2 shadow-raised");
const OPTION = cn("flex cursor-pointer items-baseline gap-2 rounded-control py-1.25 pr-2 pl-2.5 text-md");

function focusSearch(input: HTMLInputElement | null) {
  input?.focus();
}

function scrollToOption(option: HTMLDivElement | null) {
  option?.scrollIntoView({ block: "nearest" });
}

export function PickerList({
  items,
  query,
  onQuery,
  onPick,
  onClose,
  empty,
  hint,
  className = "",
}: {
  items: PickerItem[];
  query: string;
  onQuery: (query: string) => void;
  onPick: (stored: string) => void;
  onClose: () => void;
  empty: string;
  hint?: string;
  className?: string;
}) {
  const t = useT();
  const [active, setActive] = useState(0);
  const list = useId();
  const [lastQuery, setLastQuery] = useState(query);
  if (query !== lastQuery) {
    setLastQuery(query);
    setActive(0);
  }
  const key = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") setActive((a) => Math.min(items.length - 1, a + 1));
    else if (e.key === "ArrowUp") setActive((a) => Math.max(0, a - 1));
    else if (e.key === "Enter" && items[active]) onPick(items[active].stored);
    else if (e.key === "Escape") onClose();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div className={cn(PICKER, className)} role="dialog" aria-label={t("Platzhalter wählen", "Choose a placeholder")} data-layer="">
      <input
        ref={focusSearch}
        type="search"
        role="combobox"
        aria-expanded="true"
        aria-controls={list}
        aria-activedescendant={items[active] ? `${list}-${active}` : undefined}
        aria-label={t("Platzhalter suchen", "Search placeholders")}
        placeholder={t("Suchen …", "Search …")}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={key}
        className="rounded-control border border-border bg-background px-2.25 py-1.5"
      />
      <div id={list} role="listbox" aria-label={t("Platzhalter", "Placeholders")} className="m-0 max-h-65 list-none overflow-y-auto p-0">
        {items.map((item, i) => {
          const head = item.group !== (items[i - 1]?.group ?? "");
          const depth = Math.min(2, item.depth || 0);
          return (
            <div key={item.id} role="presentation">
              {head && (
                <div className="px-1.5 pt-2 pb-0.75 text-xs-plus font-demibold text-muted-foreground" aria-hidden>
                  {item.group}
                </div>
              )}
              <div
                id={`${list}-${i}`}
                ref={i === active ? scrollToOption : undefined}
                role="option"
                aria-selected={i === active}
                className={cn(OPTION, depth === 1 && "pl-6", depth === 2 && "pl-9.5", i === active && "[background:var(--blue-light)]")}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => onPick(item.stored)}
              >
                <span className="min-w-0 flex-1">{item.label}</span>
                {item.detail && <span className="text-xs text-muted-foreground">{item.detail}</span>}
                {item.example && <span className="max-w-[40%] overflow-hidden text-xs-plus text-ellipsis whitespace-nowrap text-secondary-text [font-family:var(--font-mono)]">{item.example}</span>}
                <span className="sr-only">{` – ${item.group}`}</span>
              </div>
            </div>
          );
        })}
        {!items.length && (
          <div role="presentation" className="muted p-2 text-md">
            {empty}
          </div>
        )}
      </div>
      {hint && <p className="muted m-0 text-xs-plus [.modal_&]:text-md">{hint}</p>}
    </div>
  );
}
