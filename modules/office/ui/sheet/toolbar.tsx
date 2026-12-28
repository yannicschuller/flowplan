"use client";
// The toolbar of spreadsheets (modules/office/ui/tools.tsx). The tools show
// what the chosen cell looks like and change the selection (actions.ts).
// Pressing one leaves the focus in the grid, so typing goes on.
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import {
  AlignBottom,
  AlignCenterVertical,
  AlignTop,
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowsMerge,
  ChartBar,
  Check,
  Columns,
  CurrencyEur,
  Database,
  Eraser,
  Funnel,
  Hash,
  ListChecks,
  MagnifyingGlass,
  PaintBrush,
  PaintBucket,
  Percent,
  Rows,
  Sigma,
  Snowflake,
  SortAscending,
  SortDescending,
  Table,
  TextAa,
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
import { BorderStyle, BorderType } from "@ironcalc/wasm";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { showNotice } from "@/modules/ui/ui/ui";
import { menuHost } from "../menu-host";
import { Swatches, Tinted } from "../tool-colours";
import { IN_MORE, Item, Label, Line, Tool, ToolBar, ToolMenu, type ToolGroup } from "../tools";
import {
  align,
  changeDecimals,
  clear,
  dateFormat,
  fitColumns,
  fitRows,
  fontSize,
  formatted,
  freeze,
  frozen,
  functionName,
  insert,
  kindOf,
  merge,
  merged,
  money,
  quick,
  remove,
  toggle,
  wrap,
  type FormatKind,
  type Money,
  type Quick,
} from "./actions";
import { COLOURS, Colours, type Grid } from "./menu";
import { shortName, type Shown } from "./panel";
import { columnName } from "./refs";
import { sort, sorting, type Refusal, type Sorting } from "./sort";
import type { SheetView } from "./view";

type T = ReturnType<typeof useT>;
const MONEY: Money[] = ["€", "$", "£", "CHF"];
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72];
// The few for lines: greys and strong ones.
const LINE_COLOURS = [...COLOURS[0].slice(0, 6), ...COLOURS[1].slice(1, 9).filter((_, i) => i % 2 === 0)];

export function Toolbar({ view, grid, show, find }: { view: SheetView; grid: Grid; show: (what: Shown) => void; find: () => void }) {
  // The compiler would keep what is read from the workbook: it is always the same object.
  "use no memo";
  const t = useT();
  useSyncExternalStore(view.subscribe, view.snapshot, view.snapshot);
  const { r, c } = view.selection(),
    look = view.look(r, c),
    language = view.language,
    hex = (colour: Parameters<typeof view.live.resolveColor>[0]) => (colour ? view.live.resolveColor(colour) : "");
  const [line, setLine] = useState({ style: BorderStyle.Thin, colour: "#000000" });
  const tool = (label: string, icon: ReactNode, act: () => void, more: { pressed?: boolean; disabled?: boolean; shortcut?: string } = {}) => (
    <Tool label={label} keys={more.shortcut} icon={icon} pressed={more.pressed} disabled={more.disabled} onPress={act} />
  );
  const kind = kindOf(look.num_fmt);
  const kinds = {
    general: t("Standard", "General"),
    number: t("Zahl", "Number"),
    currency: t("Währung", "Currency"),
    percent: t("Prozent", "Percent"),
    date: t("Datum", "Date"),
    time: t("Uhrzeit", "Time"),
    text: t("Text", "Text"),
    other: t("Eigenes Format", "Custom format"),
  } satisfies Record<FormatKind, string>;
  const across = look.alignment?.horizontal ?? "general",
    down = look.alignment?.vertical ?? "bottom";
  const Across = across === "center" ? TextAlignCenter : across === "right" ? TextAlignRight : TextAlignLeft,
    Down = down === "top" ? AlignTop : down === "center" ? AlignCenterVertical : AlignBottom;
  const border = (type: keyof typeof BorderType) => view.border({ type: BorderType[type], item: { style: line.style, color: line.colour } });
  const acrossWays: [string, ReactNode, string][] = [
    ["general", <TextT key="i" />, t("Automatisch", "Automatic")],
    ["left", <TextAlignLeft key="i" />, t("Links", "Left")],
    ["center", <TextAlignCenter key="i" />, t("Zentriert", "Centred")],
    ["right", <TextAlignRight key="i" />, t("Rechts", "Right")],
  ];
  const downWays: [string, ReactNode, string][] = [
    ["top", <AlignTop key="i" />, t("Oben", "Top")],
    ["center", <AlignCenterVertical key="i" />, t("Mitte", "Middle")],
    ["bottom", <AlignBottom key="i" />, t("Unten", "Bottom")],
  ];
  const ice = frozen(view),
    joined = merged(view),
    modifier = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : t("Strg+", "Ctrl+");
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
  const groups: ToolGroup[] = [
    {
      id: "undo",
      rank: 1,
      tools: (
        <>
          {tool(t("Rückgängig", "Undo"), <ArrowCounterClockwise />, view.undo, { disabled: !view.session.canUndo, shortcut: `${modifier}Z` })}
          {tool(t("Wiederholen", "Redo"), <ArrowClockwise />, view.redo, { disabled: !view.session.canRedo, shortcut: `${modifier}Y` })}
        </>
      ),
    },
    {
      id: "number",
      rank: 4,
      tools: (
        <ToolMenu label={t("Zahlenformat", "Number format")} title={t(`Zahlenformat: ${kinds[kind]}`, `Number format: ${kinds[kind]}`)} text={kinds[kind]} icon={<Hash />}>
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
          {MONEY.map((sign) => (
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
        </ToolMenu>
      ),
    },
    {
      id: "size",
      rank: 8,
      tools: (
        <ToolMenu width="short" label={t("Schriftgröße", "Font size")} title={t(`Schriftgröße: ${look.font.sz}`, `Font size: ${look.font.sz}`)} text={String(look.font.sz)} icon={<TextAa />}>
          {SIZES.map((size) => (
            <Item key={size} checked={look.font.sz === size} onSelect={() => fontSize(view, size)}>
              {size}
            </Item>
          ))}
        </ToolMenu>
      ),
    },
    {
      id: "letters",
      rank: 2,
      tools: (
        <>
          {tool(t("Fett", "Bold"), <TextB />, () => toggle(view, "b"), { pressed: look.font.b, shortcut: `${modifier}B` })}
          {tool(t("Kursiv", "Italic"), <TextItalic />, () => toggle(view, "i"), { pressed: look.font.i, shortcut: `${modifier}I` })}
        </>
      ),
    },
    {
      id: "colours",
      rank: 5,
      tools: (
        <>
          <ToolMenu width="colours" label={t("Textfarbe", "Text colour")} icon={<Tinted colour={hex(look.font.color)} icon={<TextT />} />}>
            <Colours t={t} value={hex(look.font.color)} none={t("Automatisch", "Automatic")} onPick={(colour) => view.style("font.color", colour)} />
          </ToolMenu>
          <ToolMenu width="colours" label={t("Füllfarbe", "Fill colour")} icon={<Tinted colour={hex(look.fill.color)} icon={<PaintBucket />} />}>
            <Colours t={t} value={hex(look.fill.color)} none={t("Keine Füllung", "No fill")} onPick={(colour) => view.style("fill.color", colour)} />
          </ToolMenu>
          <ToolMenu label={t("Rahmen", "Borders")} icon={<Lines of="All" />}>
            <div className="display-grid grid-cols-4 gap-1 p-1" role="group" aria-label={t("Rahmen", "Borders")}>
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
                <Dropdown.Item asChild key={type} aria-label={label} title={label} onSelect={() => border(type)}>
                  <div className="display-grid h-(--control-lg) cursor-pointer place-items-center rounded-control text-secondary-text outline-none data-highlighted:bg-hover data-highlighted:text-foreground pointer-coarse:h-11 [&>svg]:size-5">
                    <Lines of={type} />
                  </div>
                </Dropdown.Item>
              ))}
            </div>
            <Line />
            <Label>{t("Linie", "Line")}</Label>
            {(
              [
                [BorderStyle.Thin, t("Dünn", "Thin")],
                [BorderStyle.Medium, t("Mittel", "Medium")],
                [BorderStyle.Thick, t("Dick", "Thick")],
                [BorderStyle.Double, t("Doppelt", "Double")],
                [BorderStyle.Dotted, t("Gepunktet", "Dotted")],
              ] as const
            ).map(([style, label]) => (
              <Item key={style} keep checked={line.style === style} onSelect={() => setLine({ ...line, style })}>
                {label}
              </Item>
            ))}
            <Label>{t("Farbe", "Colour")}</Label>
            <Swatches
              keep
              label={t("Farbe", "Colour")}
              colours={LINE_COLOURS.map((colour) => ({ colour, name: t(`Farbe ${colour}`, `Colour ${colour}`) }))}
              value={line.colour}
              onPick={(colour) => setLine({ ...line, colour })}
            />
          </ToolMenu>
        </>
      ),
    },
    {
      id: "align",
      rank: 7,
      tools: (
        <ToolMenu label={t("Ausrichtung waagerecht", "Horizontal alignment")} icon={<Across />}>
          {acrossWays.map(([value, icon, label]) => (
            <Item key={value} icon={icon} checked={across === value} onSelect={() => align(view, "horizontal", value)}>
              {label}
            </Item>
          ))}
        </ToolMenu>
      ),
    },
    {
      id: "cells",
      rank: 6,
      tools: (
        <ToolMenu label={t("Zeilen und Spalten", "Rows and columns")} icon={<Table />}>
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
        </ToolMenu>
      ),
    },
    {
      id: "data",
      rank: 3,
      tools: (
        <>
          <ToolMenu label={t("Funktionen", "Functions")} icon={<Sigma />}>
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
          </ToolMenu>
          <ToolMenu label={t("Daten", "Data")} icon={<Funnel />}>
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
              {t("K-Note-Datenbank einfügen …", "Insert K-Note database …")}
            </Item>
          </ToolMenu>
        </>
      ),
    },
    {
      id: "more-numbers",
      rank: IN_MORE,
      tools: (
        <>
          {tool(t("Als Währung", "As currency"), <CurrencyEur />, () => formatted(view, money("€", language)), { pressed: kind === "currency" })}
          {tool(t("Als Prozent", "As percent"), <Percent />, () => formatted(view, "0%"), { pressed: kind === "percent" })}
          {tool(t("Eine Nachkommastelle weniger", "One decimal place fewer"), <Digits text={language === "en" ? ".0" : ",0"} way="less" />, () => changeDecimals(view, -1))}
          {tool(t("Eine Nachkommastelle mehr", "One decimal place more"), <Digits text={language === "en" ? ".00" : ",00"} way="more" />, () => changeDecimals(view, 1))}
        </>
      ),
    },
    {
      id: "more-letters",
      rank: IN_MORE,
      tools: (
        <>
          {tool(t("Unterstrichen", "Underline"), <TextUnderline />, () => toggle(view, "u"), { pressed: look.font.u, shortcut: `${modifier}U` })}
          {tool(t("Durchgestrichen", "Strikethrough"), <TextStrikethrough />, () => toggle(view, "strike"), {
            pressed: look.font.strike,
            shortcut: `${modifier}5`,
          })}
          {tool(t("Formatierung entfernen", "Clear formatting"), <Eraser />, () => clear(view, "formatting"))}
        </>
      ),
    },
    {
      id: "more-cells",
      rank: IN_MORE,
      tools: (
        <>
          <ToolMenu label={t("Ausrichtung senkrecht", "Vertical alignment")} icon={<Down />}>
            {downWays.map(([value, icon, label]) => (
              <Item key={value} icon={icon} checked={down === value} onSelect={() => align(view, "vertical", value)}>
                {label}
              </Item>
            ))}
          </ToolMenu>
          {tool(t("Zeilenumbruch", "Wrap text"), <WrapText />, () => wrap(view, !look.alignment?.wrap_text), {
            pressed: !!look.alignment?.wrap_text,
          })}
          <ToolMenu label={t("Zellen verbinden", "Merge cells")} icon={<ArrowsMerge />}>
            <Item onSelect={() => merge(view, "center")}>{t("Verbinden und zentrieren", "Merge and centre")}</Item>
            <Item onSelect={() => merge(view, "cells")}>{t("Verbinden", "Merge")}</Item>
            <Item onSelect={() => merge(view, "across")}>{t("Zeilenweise verbinden", "Merge each row")}</Item>
            <Item disabled={!joined} onSelect={() => merge(view, "none")}>
              {t("Verbindung aufheben", "Unmerge")}
            </Item>
          </ToolMenu>
          <ToolMenu label={t("Fixieren", "Freeze")} icon={<Snowflake />}>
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
          </ToolMenu>
        </>
      ),
    },
    {
      id: "find",
      rank: 0,
      side: "end",
      tools: <Tool leaves icon={<MagnifyingGlass />} label={t("Suchen und ersetzen", "Find and replace")} keys={`${modifier}F`} onPress={find} />,
    },
  ];
  return <ToolBar label={t("Werkzeuge der Tabelle", "Spreadsheet tools")} way={{ press: grid.settle, back: grid.focus, container: menuHost() }} groups={groups} />;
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
        <span className="dropdown-item-label">{t("Erste Zeile ist Überschrift", "First row is a heading")}</span>
        {now.header && <Check size={14} className="dropdown-check" aria-hidden />}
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
    <svg viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeWidth="16" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <text x="128" y="128" textAnchor="middle" fontSize="136" fontWeight="600" fill="currentColor" stroke="none">
        {text}
      </text>
      <path d={way === "less" ? "M224 200H32M72 160l-40 40 40 40" : "M32 200h192M184 160l40 40-40 40"} />
    </svg>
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
// A cell and which of its lines are meant.
const LINES = {
  All: "M40 40h176v176H40zM128 40v176M40 128h176",
  Outer: "M40 40h176v176H40z",
  Inner: "M128 40v176M40 128h176",
  None: "",
  Top: "M40 40h176",
  Bottom: "M40 216h176",
  Left: "M40 40v176",
  Right: "M216 40v176",
};
function Lines({ of }: { of: keyof typeof LINES }) {
  return (
    <svg viewBox="0 0 256 256" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M40 40h176v176H40zM128 40v176M40 128h176" strokeWidth="12" strokeDasharray="1 28" opacity="0.7" />
      <path d={LINES[of]} strokeWidth="18" />
    </svg>
  );
}
