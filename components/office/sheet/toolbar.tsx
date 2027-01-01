"use client";
// The tools above a spreadsheet. They show what the chosen cell looks like
// and change the selection (actions.ts); in a narrow window they scroll
// sideways. Pressing one leaves the focus in the grid, so typing goes on.
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import {
  AlignBottom,
  AlignCenterVertical,
  AlignTop,
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowsMerge,
  CaretDown,
  ChartBar,
  Check,
  Columns,
  CurrencyEur,
  Database,
  Eraser,
  Eyedropper,
  PaintBucket,
  Percent,
  Rows,
  ListChecks,
  MagnifyingGlass,
  Sigma,
  SortAscending,
  SortDescending,
  Snowflake,
  Table,
  Funnel,
  PaintBrush,
  TextAlignCenter,
  TextAlignLeft,
  TextAlignRight,
  TextB,
  TextItalic,
  TextStrikethrough,
  TextT,
  TextUnderline,
  Trash,
} from "@phosphor-icons/react";
import type { BorderArea, BorderStyle, BorderType } from "@ironcalc/wasm";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { loadRecentColors, rememberColor } from "@/lib/ink/presets";
import { useT } from "../../i18n";
import { colorName } from "@/lib/color-names";
import { useMedia } from "../../use-media";
import { ColorPicker } from "../../ink/color-picker";
import { MenuShortcut } from "../../context-menu";
import { menuGridKeys } from "../../menu-keys";
import { MenuContent } from "../../menu-sheet";
import { safeCollisionPadding } from "../../safe-area";
import { fadeAtEnd } from "../../scroll-fade";
import { useToolbarKeys } from "../../toolbar-keys";
import { showNotice } from "../../ui";
import { Button, IconButton } from "../../ui-kit";
import { align, changeDecimals, clear, dateFormat, fitColumns, fitRows, fontSize, formatted, freeze, frozen, functionName, insert, kindOf, merge, merged, money, quick, remove, toggle, wrap, type Money, type Quick } from "./actions";
import { shortName, type Shown } from "./panel";
import { columnName } from "./ops";
import { sort, sorting, type Refusal, type Sorting } from "./sort";
import type { SheetView } from "./view";
import { menuHost } from "../menu-host";
export { menuHost };

type T = ReturnType<typeof useT>;
export type Grid = {
  // Finishes what is being written in a cell.
  settle: () => void;
  focus: () => void;
  // Starts writing in the chosen cell, once the menu gives the focus back.
  write: (text: string) => void;
};

const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];
// Rows: greys, strong, light, dark.
const COLOURS = [
  ["#000000", "#404040", "#595959", "#7F7F7F", "#A6A6A6", "#BFBFBF", "#D9D9D9", "#EDEDED", "#F7F7F7", "#FFFFFF"],
  ["#9C1C1C", "#D92D20", "#E8590C", "#F5B301", "#7CB518", "#2B8A3E", "#0C8599", "#1C6FD6", "#5F3DC4", "#C2255C"],
  ["#F4C7C3", "#FBD5D2", "#FFDFC8", "#FFF0C2", "#E3F3C4", "#CFEBD5", "#C8ECF1", "#D0E3FA", "#E0D8FA", "#F9D3E1"],
  ["#5C1010", "#7F1D17", "#8A3407", "#7A5A00", "#476A0C", "#1B5427", "#075260", "#12468A", "#3B2580", "#7A1739"],
];

export const swatch = (colour: string) => (el: HTMLElement | null) => el?.style.setProperty("--sheet-swatch", colour || "transparent");

export function Menu({ label, trigger, children, className = "", grid, align: side = "start", open, onOpen, title }: { label: string; title?: string; trigger: ReactNode; children: ReactNode; className?: string; grid?: Grid; align?: "start" | "end"; open?: boolean; onOpen?: (open: boolean) => void }) {
  return (
    <Dropdown.Root modal={false} open={open} onOpenChange={onOpen}>
      <Dropdown.Trigger asChild onPointerDown={grid?.settle}>
        {trigger}
      </Dropdown.Trigger>
      <Dropdown.Portal container={menuHost()}>
        <MenuContent
          className={`dropdown sheet-menu ${className}`}
          align={side}
          sideOffset={6}
          collisionPadding={safeCollisionPadding()}
          aria-label={label}
          sheetTitle={title}
          onCloseAutoFocus={(event) => {
            // In a panel the focus goes back to what opened it.
            if (!grid) return;
            event.preventDefault();
            grid.focus();
          }}
        >
          {children}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
// With `checked` (also false) one of several choices.
export function Item({ icon, children, hint, shortcut, checked, danger, disabled, onSelect, keep }: { icon?: ReactNode; children: ReactNode; hint?: string; shortcut?: string; checked?: boolean; danger?: boolean; disabled?: boolean; onSelect: () => void; keep?: boolean }) {
  return (
    <Dropdown.Item
      className={`dropdown-item${danger ? " danger" : ""}`}
      {...(checked === undefined ? {} : { role: "menuitemradio", "aria-checked": checked })}
      disabled={disabled}
      onSelect={(event) => {
        if (keep) event.preventDefault();
        onSelect();
      }}
    >
      {icon}
      <span>{children}</span>
      {hint && <span className="sheet-menu-hint">{hint}</span>}
      {shortcut && <MenuShortcut combo={shortcut} />}
      {checked && <Check className="sheet-menu-check" data-state="checked" aria-hidden />}
    </Dropdown.Item>
  );
}
export const Line = () => <Dropdown.Separator className="dropdown-separator" />;
export const Label = ({ children }: { children: ReactNode }) => <Dropdown.Label className="menu-label">{children}</Dropdown.Label>;

// Colours of the grid of swatches, the last own ones and any other.
export function Colours({ value, none, onPick, t }: { value: string; none: string; onPick: (colour: string) => void; t: T }) {
  const [own, setOwn] = useState(false),
    [recent, setRecent] = useState(loadRecentColors),
    [picked, setPicked] = useState(/^#[\da-f]{6}$/i.test(value) ? value.toLowerCase() : "#1c6fd6");
  // The palette by name, somebody's own colours by their code.
  const one = (colour: string, name: string) => (
    <Dropdown.Item key={colour} role="menuitemradio" aria-checked={colour.toLowerCase() === value.toLowerCase()} className="sheet-swatch" ref={swatch(colour)} aria-label={t(`Farbe ${name}`, `Colour ${name}`)} title={name} data-active={colour.toLowerCase() === value.toLowerCase() || undefined} onSelect={() => onPick(colour)} />
  );
  if (own)
    return (
      <div className="sheet-own-colour" onKeyDown={(event) => event.key !== "Escape" && event.key !== "Tab" && event.stopPropagation()}>
        <ColorPicker value={picked} onChange={setPicked} recent={recent} />
        <Dropdown.Item asChild onSelect={() => onPick(picked.toUpperCase())}>
          <Button variant="primary" onClick={() => setRecent(rememberColor(picked))}>
            {t("Übernehmen", "Apply")}
          </Button>
        </Dropdown.Item>
      </div>
    );
  return (
    <>
      <Item icon={<Eraser />} onSelect={() => onPick("")}>
        {none}
      </Item>
      <div className="sheet-swatches" onKeyDownCapture={menuGridKeys} role="group" aria-label={t("Farben", "Colours")}>
        {COLOURS.flat().map((colour) => one(colour, colorName(colour, t)))}
      </div>
      {recent.length > 0 && (
        <>
          <Label>{t("Zuletzt verwendet", "Recently used")}</Label>
          <div className="sheet-swatches" onKeyDownCapture={menuGridKeys} role="group" aria-label={t("Zuletzt verwendet", "Recently used")}>
            {recent.map((colour) => one(colour, colour))}
          </div>
        </>
      )}
      <Item icon={<Eyedropper />} keep onSelect={() => setOwn(true)}>
        {t("Eigene Farbe …", "Other colour …")}
      </Item>
    </>
  );
}

// In a panel: a colour with its name, which opens them.
export function ColourButton({ label, value, empty, pick }: { label: string; value: string; empty: string; pick: (colour: string) => void }) {
  const t = useT();
  return (
    <Menu
      className="sheet-menu-colours"
      label={label}
      trigger={
        <button type="button" className="sheet-color" aria-label={label}>
          <span ref={swatch(value)} data-none={!value || undefined} aria-hidden />
          <span>{label}</span>
          <CaretDown className="sheet-caret" aria-hidden />
        </button>
      }
    >
      <Colours t={t} value={value} none={empty} onPick={pick} />
    </Menu>
  );
}

export function Toolbar({ view, grid, show, find }: { view: SheetView; grid: Grid; show: (what: Shown) => void; find: () => void }) {
  const t = useT();
  useSyncExternalStore(view.subscribe, view.snapshot, view.snapshot);
  const { r, c } = view.selection(),
    look = view.look(r, c),
    language = view.language,
    hex = (colour: Parameters<typeof view.live.resolveColor>[0]) => (colour ? view.live.resolveColor(colour) : "");
  const [line, setLine] = useState<{ style: string; colour: string }>({ style: "thin", colour: "#000000" });
  const toolbarKeys = useToolbarKeys<HTMLDivElement>();
  // By touch these two stand outside what scrolls sideways, always in view.
  const pinned = useMedia("(pointer: coarse)");
  const stay = (event: { preventDefault: () => void }) => event.preventDefault();
  // A tool pressed: what is being written goes in first.
  const tool = (label: string, icon: ReactNode, act: () => void, more: { pressed?: boolean; disabled?: boolean; shortcut?: string } = {}) => (
    <IconButton
      label={label}
      shortcut={more.shortcut}
      icon={icon}
      size="sm"
      pressed={more.pressed}
      disabled={more.disabled}
      onPointerDown={stay}
      onClick={() => {
        grid.settle();
        act();
        grid.focus();
      }}
    />
  );
  const opener = (label: string, content: ReactNode, wide = false) => (
    <button type="button" className={`sheet-opener${wide ? " wide" : ""}`} aria-label={label} title={label}>
      {content}
      <CaretDown className="sheet-caret" aria-hidden />
    </button>
  );
  const kind = kindOf(look.num_fmt);
  const kinds: Record<string, string> = {
    general: t("Standard", "General"),
    number: t("Zahl", "Number"),
    currency: t("Währung", "Currency"),
    percent: t("Prozent", "Percent"),
    date: t("Datum", "Date"),
    time: t("Uhrzeit", "Time"),
    text: t("Text", "Text"),
    other: t("Eigenes Format", "Custom format"),
  };
  const across = look.alignment?.horizontal ?? "general",
    down = look.alignment?.vertical ?? "bottom";
  const Across = across === "center" ? TextAlignCenter : across === "right" ? TextAlignRight : TextAlignLeft,
    Down = down === "top" ? AlignTop : down === "center" ? AlignCenterVertical : AlignBottom;
  const border = (type: string) => view.border({ type: type as BorderType, item: { style: line.style as BorderStyle, color: line.colour } } as BorderArea);
  const ice = frozen(view),
    joined = merged(view);
  const functions: [Quick, string][] = [
    ["SUM", t("Summe", "Sum")],
    ["AVERAGE", t("Mittelwert", "Average")],
    ["COUNT", t("Anzahl", "Count")],
    ["MIN", t("Kleinster Wert", "Smallest value")],
    ["MAX", t("Größter Wert", "Largest value")],
  ];
  const others: [string, string][] = [
    ["IF", t("Wenn, dann, sonst", "If, then, else")],
    ["SUMIF", t("Summe mit Bedingung", "Sum with a condition")],
    ["COUNTIF", t("Zählen mit Bedingung", "Count with a condition")],
    ["XLOOKUP", t("In einer Tabelle nachschlagen", "Look up in a table")],
    ["ROUND", t("Runden", "Round||number")],
    ["TODAY", t("Heutiges Datum", "Today's date")],
  ];
  const data = (
    <Menu grid={grid} label={t("Daten", "Data")} trigger={opener(t("Daten", "Data"), <Funnel />)}>
      <SortItems view={view} t={t} />
      <Line />
      <Item icon={<PaintBrush />} onSelect={() => show("rules")}>
        {t("Bedingte Formatierung …", "Conditional formatting …")}
      </Item>
      <Item icon={<ListChecks />} onSelect={() => show("list")}>
        {t("Auswahlliste …", "Dropdown list …")}
      </Item>
      <Line />
      <Item icon={<ChartBar />} onSelect={() => show("chart")}>
        {t("Diagramm einfügen …", "Insert chart …")}
      </Item>
      <Item icon={<Database />} onSelect={() => show("database")}>
        {t("Flowplan-Datenbank einfügen …", "Insert Flowplan database …")}
      </Item>
    </Menu>
  );
  const search = (
    <IconButton
      size="sm"
      icon={<MagnifyingGlass />}
      label={t("Suchen und ersetzen", "Find and replace")}
      shortcut="Mod+F"
      onClick={() => {
        grid.settle();
        find();
      }}
    />
  );
  return (
    <div ref={toolbarKeys} className="sheet-toolbar" role="toolbar" aria-label={t("Werkzeuge der Tabelle", "Spreadsheet tools")}>
      <div className="sheet-tools-scroll" ref={fadeAtEnd}>
      {tool(t("Rückgängig", "Undo"), <ArrowCounterClockwise />, view.undo, { disabled: !view.session.canUndo, shortcut: "Mod+Z" })}
      {tool(t("Wiederholen", "Redo"), <ArrowClockwise />, view.redo, { disabled: !view.session.canRedo, shortcut: "Mod+Y" })}
      <span className="sheet-rule" aria-hidden />
      <Menu grid={grid} label={t("Zahlenformat", "Number format")} trigger={opener(t(`Zahlenformat: ${kinds[kind]}`, `Number format: ${kinds[kind]}`), <span>{kinds[kind]}</span>, true)}>
        <Item checked={kind === "general"} onSelect={() => formatted(view, "general")}>
          {kinds.general}
        </Item>
        <Item checked={kind === "number"} hint={view.number(1234.5).replace("1234", language === "en" ? "1,234" : "1.234") + "0"} onSelect={() => formatted(view, "#,##0.00")}>
          {kinds.number}
        </Item>
        <Item checked={kind === "percent"} hint="12 %" onSelect={() => formatted(view, "0%")}>
          {kinds.percent}
        </Item>
        <Label>{kinds.currency}</Label>
        {(["€", "$", "£", "CHF"] as Money[]).map((sign) => (
          <Item key={sign} checked={kind === "currency" && look.num_fmt.includes(sign)} hint={sign} onSelect={() => formatted(view, money(sign, language))}>
            {sign === "€" ? t("Euro", "Euro") : sign === "$" ? t("Dollar", "Dollar") : sign === "£" ? t("Pfund", "Pound") : t("Schweizer Franken", "Swiss franc")}
          </Item>
        ))}
        <Label>{t("Datum und Uhrzeit", "Date and time")}</Label>
        {(["short", "long", "time", "both"] as const).map((which) => (
          <Item key={which} checked={look.num_fmt === dateFormat(language, which)} onSelect={() => formatted(view, dateFormat(language, which))}>
            {example(which, language)}
          </Item>
        ))}
      </Menu>
      {tool(t("Als Währung", "As currency"), <CurrencyEur />, () => formatted(view, money("€", language)), { pressed: kind === "currency" })}
      {tool(t("Als Prozent", "As percent"), <Percent />, () => formatted(view, "0%"), { pressed: kind === "percent" })}
      {tool(t("Eine Nachkommastelle weniger", "One decimal place fewer"), <Digits text={language === "en" ? ".0" : ",0"} way="less" />, () => changeDecimals(view, -1))}
      {tool(t("Eine Nachkommastelle mehr", "One decimal place more"), <Digits text={language === "en" ? ".00" : ",00"} way="more" />, () => changeDecimals(view, 1))}
      <span className="sheet-rule" aria-hidden />
      <Menu grid={grid} className="sheet-menu-narrow" label={t("Schriftgröße", "Font size")} trigger={opener(t(`Schriftgröße: ${look.font.sz}`, `Font size: ${look.font.sz}`), <span>{look.font.sz}</span>)}>
        {SIZES.map((size) => (
          <Item key={size} checked={look.font.sz === size} onSelect={() => fontSize(view, size)}>
            {size}
          </Item>
        ))}
      </Menu>
      {tool(t("Fett", "Bold"), <TextB />, () => toggle(view, "b"), { pressed: look.font.b, shortcut: "Mod+B" })}
      {tool(t("Kursiv", "Italic"), <TextItalic />, () => toggle(view, "i"), { pressed: look.font.i, shortcut: "Mod+I" })}
      {tool(t("Unterstrichen", "Underline"), <TextUnderline />, () => toggle(view, "u"), { pressed: look.font.u, shortcut: "Mod+U" })}
      {tool(t("Durchgestrichen", "Strikethrough"), <TextStrikethrough />, () => toggle(view, "strike"), { pressed: look.font.strike, shortcut: "Mod+5" })}
      <Menu grid={grid} className="sheet-menu-colours" label={t("Textfarbe", "Text colour")} trigger={opener(t("Textfarbe", "Text colour"), <Tint colour={hex(look.font.color)} icon={<TextT />} />)}>
        <Colours t={t} value={hex(look.font.color)} none={t("Automatisch", "Automatic")} onPick={(colour) => view.style("font.color", colour)} />
      </Menu>
      <Menu grid={grid} className="sheet-menu-colours" label={t("Füllfarbe", "Fill colour")} trigger={opener(t("Füllfarbe", "Fill colour"), <Tint colour={hex(look.fill.color)} icon={<PaintBucket />} />)}>
        <Colours t={t} value={hex(look.fill.color)} none={t("Keine Füllung", "No fill")} onPick={(colour) => view.style("fill.color", colour)} />
      </Menu>
      <Menu grid={grid} label={t("Rahmen", "Borders")} trigger={opener(t("Rahmen", "Borders"), <Lines of="All" />)}>
        <div className="sheet-borders" onKeyDownCapture={menuGridKeys} role="group" aria-label={t("Rahmen", "Borders")}>
          {(
            [
              ["All", t("Alle Linien", "All lines")],
              ["Outer", t("Außen", "Outside||border")],
              ["Inner", t("Innen", "Inside")],
              ["None", t("Keine", "None")],
              ["Top", t("Oben", "Top")],
              ["Bottom", t("Unten", "Bottom")],
              ["Left", t("Links", "Left")],
              ["Right", t("Rechts", "Right")],
            ] as const
          ).map(([type, label]) => (
            <Dropdown.Item key={type} className="sheet-border" aria-label={label} title={label} onSelect={() => border(type)}>
              <Lines of={type} />
            </Dropdown.Item>
          ))}
        </div>
        <Line />
        <Label>{t("Linie", "Line")}</Label>
        {(
          [
            ["thin", t("Dünn", "Thin")],
            ["medium", t("Mittel", "Medium")],
            ["thick", t("Dick", "Thick")],
            ["double", t("Doppelt", "Double")],
            ["dotted", t("Gepunktet", "Dotted")],
          ] as const
        ).map(([style, label]) => (
          <Item key={style} keep checked={line.style === style} onSelect={() => setLine({ ...line, style })}>
            {label}
          </Item>
        ))}
        <Label>{t("Farbe", "Colour")}</Label>
        <div className="sheet-swatches" onKeyDownCapture={menuGridKeys} role="group" aria-label={t("Farbe", "Colour")}>
          {[...COLOURS[0].slice(0, 6), ...COLOURS[1].slice(1, 9).filter((_, i) => i % 2 === 0)].map((colour) => (
            <Dropdown.Item
              key={colour}
              role="menuitemradio"
              aria-checked={line.colour === colour}
              className="sheet-swatch"
              ref={swatch(colour)}
              aria-label={t(`Farbe ${colorName(colour, t)}`, `Colour ${colorName(colour, t)}`)}
              data-active={line.colour === colour || undefined}
              onSelect={(event) => {
                event.preventDefault();
                setLine({ ...line, colour });
              }}
            />
          ))}
        </div>
      </Menu>
      <span className="sheet-rule" aria-hidden />
      <Menu grid={grid} label={t("Ausrichtung waagerecht", "Horizontal alignment")} trigger={opener(t("Ausrichtung waagerecht", "Horizontal alignment"), <Across />)}>
        {(
          [
            ["general", <TextT key="i" />, t("Automatisch", "Automatic")],
            ["left", <TextAlignLeft key="i" />, t("Links", "Left")],
            ["center", <TextAlignCenter key="i" />, t("Zentriert", "Centred")],
            ["right", <TextAlignRight key="i" />, t("Rechts", "Right")],
          ] as [string, ReactNode, string][]
        ).map(([value, icon, label]) => (
          <Item key={value} icon={icon} checked={across === value} onSelect={() => align(view, "horizontal", value)}>
            {label}
          </Item>
        ))}
      </Menu>
      <Menu grid={grid} label={t("Ausrichtung senkrecht", "Vertical alignment")} trigger={opener(t("Ausrichtung senkrecht", "Vertical alignment"), <Down />)}>
        {(
          [
            ["top", <AlignTop key="i" />, t("Oben", "Top")],
            ["center", <AlignCenterVertical key="i" />, t("Mitte", "Middle")],
            ["bottom", <AlignBottom key="i" />, t("Unten", "Bottom")],
          ] as [string, ReactNode, string][]
        ).map(([value, icon, label]) => (
          <Item key={value} icon={icon} checked={down === value} onSelect={() => align(view, "vertical", value)}>
            {label}
          </Item>
        ))}
      </Menu>
      {tool(t("Zeilenumbruch", "Wrap text"), <WrapText />, () => wrap(view, !look.alignment?.wrap_text), { pressed: !!look.alignment?.wrap_text })}
      <Menu grid={grid} label={t("Zellen verbinden", "Merge cells")} trigger={opener(t("Zellen verbinden", "Merge cells"), <ArrowsMerge />)}>
        <Item onSelect={() => merge(view, "center")}>{t("Verbinden und zentrieren", "Merge and centre")}</Item>
        <Item onSelect={() => merge(view, "cells")}>{t("Verbinden", "Merge")}</Item>
        <Item onSelect={() => merge(view, "across")}>{t("Zeilenweise verbinden", "Merge each row")}</Item>
        <Item disabled={!joined} onSelect={() => merge(view, "none")}>
          {t("Verbindung aufheben", "Unmerge")}
        </Item>
      </Menu>
      <span className="sheet-rule" aria-hidden />
      <Menu grid={grid} label={t("Zeilen und Spalten", "Rows and columns")} trigger={opener(t("Zeilen und Spalten", "Rows and columns"), <Table />)}>
        <Item icon={<Rows />} onSelect={() => insert(view, "above")}>
          {t("Zeile darüber einfügen", "Insert row above")}
        </Item>
        <Item icon={<Rows />} onSelect={() => insert(view, "below")}>
          {t("Zeile darunter einfügen", "Insert row below")}
        </Item>
        <Item icon={<Columns />} onSelect={() => insert(view, "left")}>
          {t("Spalte links einfügen", "Insert column left")}
        </Item>
        <Item icon={<Columns />} onSelect={() => insert(view, "right")}>
          {t("Spalte rechts einfügen", "Insert column right")}
        </Item>
        <Line />
        <Item onSelect={() => fitColumns(view)}>{t("Spaltenbreite an Inhalt anpassen", "Fit column width")}</Item>
        <Item onSelect={() => fitRows(view)}>{t("Zeilenhöhe an Inhalt anpassen", "Fit row height")}</Item>
        <Line />
        <Item danger icon={<Trash />} onSelect={() => remove(view, "rows")}>
          {t("Zeilen löschen", "Delete rows")}
        </Item>
        <Item danger icon={<Trash />} onSelect={() => remove(view, "columns")}>
          {t("Spalten löschen", "Delete columns")}
        </Item>
      </Menu>
      <Menu grid={grid} label={t("Fixieren", "Freeze")} trigger={opener(t("Fixieren", "Freeze"), <Snowflake />)}>
        <Item checked={ice.rows === 1 && !ice.columns} onSelect={() => freeze(view, 1, 0)}>
          {t("Oberste Zeile", "Top row")}
        </Item>
        <Item checked={!ice.rows && ice.columns === 1} onSelect={() => freeze(view, 0, 1)}>
          {t("Erste Spalte", "First column")}
        </Item>
        <Item disabled={r === 1 && c === 1} onSelect={() => freeze(view, r - 1, c - 1)}>
          {t("Alles über und links der Zelle", "All above and left of the cell")}
        </Item>
        <Line />
        <Item disabled={!ice.rows && !ice.columns} onSelect={() => freeze(view, 0, 0)}>
          {t("Fixierung aufheben", "Unfreeze")}
        </Item>
      </Menu>
      <Menu grid={grid} label={t("Funktionen", "Functions")} trigger={opener(t("Funktionen", "Functions"), <Sigma />)}>
        {functions.map(([fn, label]) => (
          <Item key={fn} hint={functionName(fn, language)} onSelect={() => quick(view, fn) || grid.write(`=${functionName(fn, language)}(`)}>
            {label}
          </Item>
        ))}
        <Line />
        {others.map(([fn, label]) => (
          <Item key={fn} hint={functionName(fn, language)} onSelect={() => grid.write(`=${functionName(fn, language)}(${fn === "TODAY" ? ")" : ""}`)}>
            {label}
          </Item>
        ))}
      </Menu>
      {!pinned && data}
      {tool(t("Formatierung entfernen", "Clear formatting"), <Eraser />, () => clear(view, "formatting"))}
      {!pinned && search}
      </div>
      {pinned && (
        <div className="sheet-tools-end">
          {data}
          {search}
        </div>
      )}
    </div>
  );
}
// What would be sorted is worked out when the menu opens.
function SortItems({ view, t }: { view: SheetView; t: T }) {
  const [now, setNow] = useState<Sorting>(() => sorting(view));
  const go = (down: boolean) => {
    const refused = sort(view, now, down);
    if (refused) showNotice(refusal(refused, t));
  };
  return (
    <>
      <Label>{t(`${shortName(now.a)} nach Spalte ${columnName(now.column)}`, `${shortName(now.a)} by column ${columnName(now.column)}`)}</Label>
      <Item icon={<SortAscending />} onSelect={() => go(false)}>
        {t("Aufsteigend sortieren", "Sort ascending")}
      </Item>
      <Item icon={<SortDescending />} onSelect={() => go(true)}>
        {t("Absteigend sortieren", "Sort descending")}
      </Item>
      <Dropdown.CheckboxItem className="dropdown-item" checked={now.header} onCheckedChange={(header) => setNow({ ...now, header: header === true })} onSelect={(event) => event.preventDefault()}>
        <Heading />
        <span>{t("Erste Zeile ist Überschrift", "First row is a heading")}</span>
        {now.header && <Check className="sheet-menu-check" aria-hidden />}
      </Dropdown.CheckboxItem>
    </>
  );
}
const refusal = (why: Refusal, t: T) =>
  why === "merged"
    ? t("In diesem Bereich sind Zellen verbunden. Hebe die Verbindung auf, dann lässt er sich sortieren.", "This range has merged cells. Unmerge them to sort it.")
    : why === "filled"
      ? t("In diesem Bereich füllt eine Formel mehrere Zellen. So lässt er sich nicht sortieren.", "A formula in this range fills several cells, so it can't be sorted.")
      : why === "large"
        ? t("Das sind zu viele Zellen auf einmal. Wähle einen kleineren Bereich.", "These are too many cells at once. Choose a smaller range.")
        : t("Hier gibt es nichts zu sortieren.", "There is nothing to sort here.");
const example = (which: "short" | "long" | "time" | "both", language: string) => {
  const day = new Date(2027, 2, 14, 9, 30),
    p = (n: number) => String(n).padStart(2, "0");
  const short = language === "en" ? "2027-03-14" : language === "de" ? "14.03.2027" : "14/03/2027";
  return which === "short" ? short : which === "time" ? `${p(9)}:30` : which === "both" ? `${short} 09:30` : new Intl.DateTimeFormat(language, { dateStyle: "long" }).format(day);
};
function Digits({ text, way }: { text: string; way: "less" | "more" }) {
  return (
    <span className="sheet-digits" data-text={text} aria-hidden>
      <svg viewBox="0 0 12 6" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <path d={way === "less" ? "M11 3H1M3 1 1 3l2 2" : "M1 3h10M9 1l2 2-2 2"} />
      </svg>
    </span>
  );
}
function Heading() {
  return (
    <svg viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="16" strokeLinejoin="round" aria-hidden>
      <path d="M32 48h192v160H32zM32 100h192" />
      <path d="M32 48h192v52H32z" fill="currentColor" opacity="0.25" stroke="none" />
    </svg>
  );
}
function WrapText() {
  return (
    <svg viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M40 64h176M40 128h148a32 32 0 0 1 0 64h-60M40 192h40M148 168l-24 24 24 24" />
    </svg>
  );
}
function Tint({ colour, icon }: { colour: string; icon: ReactNode }) {
  return (
    <span className="sheet-tint" ref={swatch(colour)} data-none={!colour || undefined}>
      {icon}
    </span>
  );
}
// A cell and which of its lines are meant.
const LINES: Record<string, string> = { All: "M40 40h176v176H40zM128 40v176M40 128h176", Outer: "M40 40h176v176H40z", Inner: "M128 40v176M40 128h176", None: "", Top: "M40 40h176", Bottom: "M40 216h176", Left: "M40 40v176", Right: "M216 40v176" };
function Lines({ of }: { of: string }) {
  return (
    <svg viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M40 40h176v176H40zM128 40v176M40 128h176" strokeWidth="12" strokeDasharray="1 28" opacity="0.7" />
      <path d={LINES[of]} strokeWidth="18" />
    </svg>
  );
}
