"use client";
// The sheets of a workbook under the grid, and what the selected cells add
// up to.
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { ArrowLeft, ArrowRight, CaretDown, Copy, EyeSlash, List, Palette, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { useRef, useState, useSyncExternalStore } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { IconButton } from "@/modules/ui/ui/ui-kit";
import { badName, freeName, totals } from "./actions";
import { menuHost } from "../menu-host";
import { ink } from "../tool-colours";
import { Item, Line } from "../tools";
import { Colours, Menu, placeAt, type Grid } from "./menu";
import type { SheetView } from "./view";

export function Tabs({ view, grid, readOnly }: { view: SheetView; grid: Grid; readOnly: boolean }) {
  // The compiler would keep what is read from the workbook: it is always the same object.
  "use no memo";
  const t = useT();
  useSyncExternalStore(view.subscribe, view.snapshot, view.snapshot);
  const sheets = view.book.sheets(),
    shown = sheets.filter((sheet) => !sheet.hidden),
    count = sheets.length,
    here = view.sheet;
  const [naming, setNaming] = useState<string | null>(null),
    [menu, setMenu] = useState<{ id: string; x: number; y: number; colours?: boolean } | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  useLayoutSync(() => {
    if (count) strip.current?.querySelector(`[role="tab"][data-sheet="${CSS.escape(here)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [here, count]);
  // Only once the selection rests: it may be large.
  const [sum, setSum] = useState<ReturnType<typeof totals>>(null);
  useSubscription(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          setSum(totals(view));
        } catch {
          setSum(null);
        }
      }, 150);
    };
    soon();
    const stop = view.subscribe(soon);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [view]);
  const add = () => {
    grid.settle();
    const s = crypto.randomUUID().slice(0, 8);
    view.run([{ k: "add", s, name: freeName(view, t("Tabelle", "Sheet||table")) }]);
    view.go(s, null);
    grid.focus();
  };
  const open = (id: string) => {
    grid.settle();
    view.go(id, null);
    grid.focus();
  };
  const number = (n: number) => new Intl.NumberFormat(view.language, { maximumFractionDigits: 4 }).format(n);
  const chosen = menu && sheets.find((sheet) => sheet.id === menu.id),
    at = chosen ? sheets.indexOf(chosen) : 0;
  return (
    <div className="flex min-h-(--control-lg) flex-none items-center gap-1 border-t border-border bg-background ps-2 pe-3 max-phone:pe-2 tasks-field-touch:min-h-12">
      {!readOnly && <IconButton size="sm" className="tasks-field-touch:size-11" label={t("Neues Blatt", "New sheet")} icon={<Plus />} onClick={add} />}
      <Menu grid={grid} label={t("Alle Blätter", "All sheets")} trigger={<IconButton size="sm" className="tasks-field-touch:size-11" label={t("Alle Blätter", "All sheets")} icon={<List />} />}>
        {sheets.map((sheet) => (
          <Item
            key={sheet.id}
            checked={sheet.id === here}
            hint={sheet.hidden ? t("ausgeblendet", "hidden") : undefined}
            disabled={sheet.hidden && readOnly}
            onSelect={() => {
              if (sheet.hidden) view.run([{ k: "show", s: sheet.id, on: true }]);
              view.go(sheet.id, null);
            }}
          >
            {sheet.name}
          </Item>
        ))}
      </Menu>
      <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label={t("Blätter", "Sheets||table")} ref={strip}>
        {shown.map((sheet, i) =>
          naming === sheet.id ? (
            <Naming
              key={sheet.id}
              name={sheet.name}
              label={t("Name des Blatts", "Sheet name")}
              problem={(name) => (badName(name) ? t("Bis zu 31 Zeichen, ohne \\ / ? * [ ] :", "Up to 31 characters, without \\ / ? * [ ] :") : sheets.some((other) => other.id !== sheet.id && other.name.toLowerCase() === name.trim().toLowerCase()) ? t("So heißt schon ein anderes Blatt", "Another sheet has this name") : null)}
              done={(name) => {
                setNaming(null);
                if (name && name !== sheet.name) view.run([{ k: "name", s: sheet.id, from: sheet.name, to: name }]);
                grid.focus();
              }}
            />
          ) : (
            <button
              key={sheet.id}
              type="button"
              role="tab"
              className="relative h-(--control-sm) flex-none gap-1 px-3 text-md whitespace-nowrap text-secondary-text after:absolute after:inset-x-2 after:bottom-px after:h-0.75 after:rounded-full after:bg-(--office-ink) after:content-[''] hover:text-foreground focus-visible:-outline-offset-2 aria-selected:bg-blue-light aria-selected:font-semibold aria-selected:text-primary tasks-field-touch:h-11 tasks-field-touch:min-w-11"
              data-sheet={sheet.id}
              aria-selected={sheet.id === here}
              tabIndex={sheet.id === here ? 0 : -1}
              ref={ink(sheet.color && view.live.resolveColor(sheet.color))}
              onClick={() => open(sheet.id)}
              onDoubleClick={() => !readOnly && setNaming(sheet.id)}
              onContextMenu={(event) => {
                event.preventDefault();
                if (readOnly) return;
                open(sheet.id);
                setMenu({ id: sheet.id, x: event.clientX, y: event.clientY });
              }}
              onKeyDown={(event) => {
                const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
                if (event.key === "F2" && !readOnly) return setNaming(sheet.id);
                const next = step && shown[i + step];
                if (!next) return;
                event.preventDefault();
                view.go(next.id, null);
                requestAnimationFrame(() => strip.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
              }}
            >
              <span>{sheet.name}</span>
              {sheet.id === here && !readOnly && (
                <CaretDown
                  className="-me-2 box-content size-2.5 px-1 py-2 tasks-field-touch:-ms-2 tasks-field-touch:-me-3 tasks-field-touch:p-4.25"
                  aria-hidden
                  onClick={(event) => {
                    event.stopPropagation();
                    const box = event.currentTarget.getBoundingClientRect();
                    setMenu({ id: sheet.id, x: box.left, y: box.top });
                  }}
                />
              )}
            </button>
          ),
        )}
      </div>
      {sum && sum.count > 0 && (
        <p className="m-0 flex flex-none gap-4 text-sm text-secondary-text tabular-nums max-phone:*:not-first:hidden [&_b]:font-semibold [&_b]:text-foreground" aria-live="off">
          {sum.numbers > 1 && (
            <>
              <span>
                {t("Summe", "Sum")} <b>{number(sum.sum)}</b>
              </span>
              <span>
                {t("Mittelwert", "Average")} <b>{number(sum.sum / sum.numbers)}</b>
              </span>
            </>
          )}
          <span>
            {t("Anzahl", "Count")} <b>{number(sum.count)}</b>
          </span>
        </p>
      )}
      {menu && chosen && (
        <Dropdown.Root key={`${menu.x}:${menu.y}`} open modal={false} onOpenChange={(isOpen) => !isOpen && setMenu(null)}>
          <Dropdown.Trigger asChild>
            <span className="context-anchor" ref={(el) => placeAt(el, menu)} aria-hidden="true" />
          </Dropdown.Trigger>
          <Dropdown.Portal container={menuHost()}>
            <MenuContent
              className={menu.colours ? "dropdown w-72 max-phone:w-auto" : "dropdown min-w-50"}
              side="top"
              align="start"
              sideOffset={4}
              collisionPadding={safeCollisionPadding()}
              aria-label={menu.colours ? t("Farbe des Blatts", "Sheet colour") : t(`Aktionen für ${chosen.name}`, `Actions for ${chosen.name}`)}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                if (!naming) grid.focus();
              }}
            >
              {menu.colours ? (
                <Colours t={t} value={chosen.color ? view.live.resolveColor(chosen.color) : ""} none={t("Keine Farbe", "No colour")} onPick={(v) => view.run([{ k: "colour", s: chosen.id, v }])} />
              ) : (
                <>
                  <Item icon={<PencilSimple />} onSelect={() => setNaming(chosen.id)}>
                    {t("Umbenennen", "Rename")}
                  </Item>
                  <Item
                    icon={<Copy />}
                    onSelect={() => {
                      const s = crypto.randomUUID().slice(0, 8);
                      view.run([{ k: "copy", s, of: chosen.id }]);
                      view.go(s, null);
                    }}
                  >
                    {t("Duplizieren", "Duplicate")}
                  </Item>
                  <Item icon={<Palette />} keep onSelect={() => setMenu({ ...menu, colours: true })}>
                    {t("Farbe …", "Colour …")}
                  </Item>
                  <Line />
                  <Item icon={<ArrowLeft />} disabled={at === 0} onSelect={() => view.run([{ k: "move", s: chosen.id, to: at - 1 }])}>
                    {t("Nach links", "Move left")}
                  </Item>
                  <Item icon={<ArrowRight />} disabled={at === sheets.length - 1} onSelect={() => view.run([{ k: "move", s: chosen.id, to: at + 1 }])}>
                    {t("Nach rechts", "Move right")}
                  </Item>
                  <Item icon={<EyeSlash />} disabled={shown.length < 2} onSelect={() => view.run([{ k: "show", s: chosen.id, on: false }])}>
                    {t("Ausblenden", "Hide")}
                  </Item>
                  <Line />
                  <Item danger icon={<Trash />} disabled={shown.length < 2} onSelect={() => view.run([{ k: "drop", s: chosen.id }])}>
                    {t("Löschen", "Delete")}
                  </Item>
                </>
              )}
            </MenuContent>
          </Dropdown.Portal>
        </Dropdown.Root>
      )}
    </div>
  );
}
function Naming({ name, label, problem, done }: { name: string; label: string; problem: (name: string) => string | null; done: (name: string | null) => void }) {
  const [text, setText] = useState(name);
  const wrong = problem(text),
    field = useRef<HTMLInputElement>(null),
    over = useRef(false);
  const finish = (value: string | null) => {
    if (over.current) return;
    over.current = true;
    done(value);
  };
  useSubscription(() => {
    // The menu that opened it gives the focus back first.
    const timer = setTimeout(() => {
      field.current?.focus();
      field.current?.select();
    });
    return () => clearTimeout(timer);
  }, []);
  return (
    <input
      ref={field}
      className="h-(--control-sm) flex-none px-2 py-0 text-md aria-invalid:border-danger tasks-field-touch:h-11 tasks-field-touch:text-field"
      aria-label={label}
      aria-invalid={!!wrong}
      title={wrong ?? undefined}
      value={text}
      size={Math.max(6, text.length)}
      maxLength={31}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => finish(wrong ? null : text.trim())}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter" && !wrong) finish(text.trim());
        if (event.key === "Escape") finish(null);
      }}
    />
  );
}
