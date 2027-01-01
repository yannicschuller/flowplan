"use client";
// The sheets of a workbook under the grid, and what the selected cells add
// up to.
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { ArrowLeft, ArrowRight, CaretDown, Copy, EyeSlash, List, Palette, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useT } from "../../i18n";
import { MenuContent } from "../../menu-sheet";
import { safeCollisionPadding } from "../../safe-area";
import { IconButton } from "../../ui-kit";
import { badName, freeName, totals } from "./actions";
import { Colours, Item, Line, Menu, menuHost, type Grid } from "./toolbar";
import type { SheetView } from "./view";

export function Tabs({ view, grid, readOnly }: { view: SheetView; grid: Grid; readOnly: boolean }) {
  const t = useT();
  const version = useSyncExternalStore(view.subscribe, view.snapshot, view.snapshot);
  const sheets = view.book.sheets(),
    shown = sheets.filter((sheet) => !sheet.hidden),
    here = view.sheet;
  const [naming, setNaming] = useState<string | null>(null),
    [menu, setMenu] = useState<{ id: string; x: number; y: number; colours?: boolean; keys?: boolean } | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [here, sheets.length]);
  // Only once the selection rests: it may be large.
  const [sum, setSum] = useState<ReturnType<typeof totals>>(null);
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        setSum(totals(view));
      } catch {
        setSum(null);
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [version, view]);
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
    <div className="sheet-foot">
      {!readOnly && <IconButton size="sm" label={t("Neues Blatt", "New sheet")} icon={<Plus />} onClick={add} />}
      <Menu grid={grid} label={t("Alle Blätter", "All sheets")} trigger={<IconButton size="sm" label={t("Alle Blätter", "All sheets")} icon={<List />} />}>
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
      <div className="sheet-tabs" role="tablist" aria-label={t("Blätter", "Sheets||table")} ref={strip}>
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
              className="sheet-tab"
              aria-selected={sheet.id === here}
              aria-haspopup={readOnly ? undefined : "menu"}
              tabIndex={sheet.id === here ? 0 : -1}
              ref={(el) => el?.style.setProperty("--sheet-swatch", sheet.color ? view.live.resolveColor(sheet.color) : "transparent")}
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
                // A Mac has no key for the context menu.
                if (!readOnly && ((event.shiftKey && event.key === "F10") || (event.altKey && event.key === "ArrowDown"))) {
                  event.preventDefault();
                  grid.settle();
                  const box = event.currentTarget.getBoundingClientRect();
                  return setMenu({ id: sheet.id, x: box.left, y: box.top, keys: true });
                }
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
                  className="sheet-tab-more"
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
        <p className="sheet-sum" aria-live="off">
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
            <span className="context-anchor" ref={(el) => void (el && ((el.style.left = `${menu.x}px`), (el.style.top = `${menu.y}px`)))} aria-hidden="true" />
          </Dropdown.Trigger>
          <Dropdown.Portal container={menuHost()}>
            <MenuContent
              className={`dropdown sheet-menu${menu.colours ? " sheet-menu-colours" : ""}`}
              side="top"
              align="start"
              sideOffset={4}
              collisionPadding={safeCollisionPadding()}
              aria-label={menu.colours ? t("Farbe des Blatts", "Sheet colour") : t(`Aktionen für ${chosen.name}`, `Actions for ${chosen.name}`)}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                if (naming) return;
                const tab = menu.keys && strip.current?.querySelector<HTMLElement>('[aria-selected="true"]');
                if (tab) tab.focus();
                else grid.focus();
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
  useEffect(() => {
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
      className="sheet-naming"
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
