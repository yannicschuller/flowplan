"use client";
// The toolbar of presentations (modules/office/ui/tools.tsx): what is put on
// the slides, what can be done with what is chosen (or with the slide), and at
// the end showing them.
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { type ReactNode, useMemo, useRef } from "react";
import {
  AlignBottomSimple,
  AlignCenterHorizontalSimple,
  AlignCenterVerticalSimple,
  AlignLeftSimple,
  AlignRightSimple,
  AlignTopSimple,
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowsHorizontal,
  ArrowUpRight,
  Columns,
  Copy,
  Eye,
  EyeSlash,
  Image as ImageIcon,
  LineSegment,
  ListBullets,
  ListNumbers,
  MagnifyingGlassPlus,
  Minus,
  Notepad,
  PaintBucket,
  PaintRoller,
  PencilSimpleLine,
  Play,
  Plus,
  Rows,
  Slideshow,
  Shapes,
  StackSimple,
  Table,
  TextAa,
  TextAlignCenter,
  TextAlignJustify,
  TextAlignLeft,
  TextAlignRight,
  TextAUnderline,
  TextB,
  TextIndent,
  TextItalic,
  TextOutdent,
  TextT,
  TextUnderline,
  Trash,
} from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Button } from "@/modules/ui/ui/ui-kit";
import { SizeGrid, Swatches, Tinted } from "../tool-colours";
import { IN_MORE, Item, Label, Line, Tool, ToolBar, ToolMenu, ToolSelect, type ToolGroup } from "../tools";
import type { Align, DeckTheme, Layout, Line as LineLook, RunStyle } from "./model";
import { TRANSITIONS, type Transition } from "./transition";
import { type Frame, Miniature } from "./view";
import { FIGURES, outline } from "./shapes";

// ---- Colours ----
const STANDARD = ["#c00000", "#ff0000", "#ffc000", "#ffff00", "#92d050", "#00b050", "#00b0f0", "#0070c0", "#002060", "#7030a0"];
function mix(hex: string, to: number, share: number) {
  return `#${[1, 3, 5]
    .map((i) =>
      Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - share) + to * share)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}
function ColourMenu({
  label,
  icon,
  value,
  theme,
  none,
  onPick,
  children,
}: {
  label: string;
  icon: ReactNode;
  value?: string;
  theme: DeckTheme;
  none: string;
  onPick: (colour: string | null) => void;
  children?: ReactNode;
}) {
  const t = useT();
  const own = useRef<HTMLInputElement>(null);
  const names = [t("Hintergrund", "Background"), t("Text", "Text"), t("Hintergrund 2", "Background 2"), t("Text 2", "Text 2"), ...[1, 2, 3, 4, 5, 6].map((n) => t(`Akzent ${n}`, `Accent ${n}`))];
  const tints = [0, 0.75, 0.5, -0.25].flatMap((tint) =>
    theme.colours.map((c, i) => ({
      colour: tint ? mix(c, tint > 0 ? 255 : 0, Math.abs(tint)) : c,
      name: tint ? `${names[i]}, ${tint > 0 ? t(`${tint * 100} % heller`, `${tint * 100}% lighter`) : t(`${-tint * 100} % dunkler`, `${-tint * 100}% darker`)}` : names[i],
    })),
  );
  return (
    <ToolMenu width="colours" label={label} icon={<Tinted colour={value && /^(#|rgb)/.test(value) ? value : null} icon={icon} />}>
      <Item onSelect={() => onPick(null)}>{none}</Item>
      <Label>{t("Farben der Präsentation", "Colours of the presentation")}</Label>
      <Swatches label={t("Farben der Präsentation", "Colours of the presentation")} colours={tints} value={value} onPick={onPick} />
      <Label>{t("Standardfarben", "Standard colours")}</Label>
      <Swatches label={t("Standardfarben", "Standard colours")} colours={STANDARD.map((colour) => ({ colour, name: colour }))} value={value} onPick={onPick} />
      <Item keep icon={<PaintBucket />} onSelect={() => own.current?.click()}>
        {t("Eigene Farbe …", "Custom colour …")}
        <input
          ref={own}
          type="color"
          className="pointer-events-none absolute size-px opacity-0"
          tabIndex={-1}
          aria-label={t("Eigene Farbe", "Custom colour")}
          defaultValue={value && /^#[0-9a-f]{6}$/i.test(value) ? value : theme.colours[4]}
          onChange={(event) => onPick(event.target.value)}
          onClick={(event) => event.stopPropagation()}
        />
      </Item>
      {children}
    </ToolMenu>
  );
}

export function useLayoutName() {
  const t = useT();
  return (layout: Layout): string =>
    ({
      title: t("Titel", "Title"),
      obj: t("Titel und Inhalt", "Title and content"),
      twoObj: t("Zwei Spalten", "Two columns"),
      secHead: t("Abschnitt", "Section"),
      blank: t("Leer", "Blank"),
      titleOnly: t("Nur Titel", "Title only"),
      twoTxTwoObj: t("Vergleich", "Comparison"),
      picTx: t("Bild mit Text", "Picture with text"),
      objTx: t("Inhalt mit Text", "Content with text"),
    })[layout.type] ??
    (layout.name || t("Ohne Namen", "Unnamed"));
}
const FIRST = ["title", "obj", "twoObj", "secHead", "blank"];
export type Insert = {
  slide: (layout: Layout) => void;
  text: () => void;
  picture: (files: File[]) => void;
  figure: (prst: string) => void;
  line: (kind: "line" | "arrow" | "both") => void;
  table: (rows: number, cols: number) => void;
};
export type Show = {
  zoom: number | "fit";
  percent: number;
  onZoom: (zoom: number | "fit") => void;
  present: () => void;
  presenter: (() => void) | null;
};

export function Toolbar({
  insert,
  layouts,
  frame,
  undo,
  redo,
  show,
  format,
  slide,
  theme,
  fonts,
  readOnly,
  back,
}: {
  insert: Insert;
  layouts: Layout[];
  frame: Omit<Frame, "number">;
  undo: (() => void) | null;
  redo: (() => void) | null;
  show: Show;
  format: Format | null;
  slide: SlideTools;
  theme: DeckTheme;
  fonts: string[];
  readOnly: boolean;
  back: () => void;
}) {
  const t = useT();
  const files = useRef<HTMLInputElement>(null);
  const showing: ToolGroup[] = [
    {
      id: "zoom",
      rank: 9,
      side: "end",
      tools: (
        <ToolMenu width="short" label={t("Zoom", "Zoom")} text={`${Math.round(show.percent)} %`} icon={<MagnifyingGlassPlus />}>
          <Item checked={show.zoom === "fit"} onSelect={() => show.onZoom("fit")}>
            {t("Einpassen", "Fit")}
          </Item>
          {[50, 75, 100, 150, 200].map((n) => (
            <Item key={n} checked={show.zoom !== "fit" && Math.round(show.percent) === n} onSelect={() => show.onZoom(n)}>
              {n} %
            </Item>
          ))}
        </ToolMenu>
      ),
    },
    ...(show.presenter
      ? [
          {
            id: "presenter",
            rank: 8,
            side: "end" as const,
            tools: <Tool leaves label={t("Mit Referentenansicht präsentieren", "Present with presenter view")} icon={<Notepad />} onPress={show.presenter} />,
          },
        ]
      : []),
    {
      id: "present",
      rank: 0,
      side: "end",
      tools: (
        <Button
          variant="primary"
          icon={<Play weight="fill" />}
          onClick={show.present}
          className="ms-1 pointer-coarse:h-11 max-phone:[&_.ui-button-label]:hidden"
          title={t("Präsentieren", "Present")}
          aria-label={t("Präsentieren", "Present")}
        >
          {t("Präsentieren", "Present")}
        </Button>
      ),
    },
  ];
  const groups: ToolGroup[] = readOnly
    ? showing
    : [
        {
          id: "undo",
          rank: 1,
          tools: (
            <>
              <Tool label={t("Rückgängig", "Undo")} icon={<ArrowCounterClockwise />} disabled={!undo} onPress={() => undo?.()} />
              <Tool label={t("Wiederholen", "Redo")} icon={<ArrowClockwise />} disabled={!redo} onPress={() => redo?.()} />
            </>
          ),
        },
        { id: "slide", rank: 3, tools: <NewSlide layouts={layouts} frame={frame} onPick={insert.slide} /> },
        { id: "insert", rank: format ? 7 : 5, tools: <InsertTools insert={insert} pickFiles={() => files.current?.click()} /> },
        ...(format ? formatGroups(t, format, theme, fonts) : slideGroups(t, slide, theme)),
        ...showing,
      ];
  return (
    <>
      <ToolBar label={t("Werkzeuge der Präsentation", "Presentation tools")} way={{ back, modal: true }} groups={groups} />
      <input
        ref={files}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          insert.picture([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
    </>
  );
}

// ---- What is put on the slides ----
function NewSlide({ layouts, frame, onPick }: { layouts: Layout[]; frame: Omit<Frame, "number">; onPick: (layout: Layout) => void }) {
  const t = useT();
  const nameOf = useLayoutName();
  const preview = useMemo(() => ({ ...frame, mode: "edit" as const }), [frame]);
  const order = [...layouts].sort((a, b) => (FIRST.indexOf(a.type) + 1 || 99) - (FIRST.indexOf(b.type) + 1 || 99));
  return (
    <ToolMenu width="content" both label={t("Neue Folie", "New slide")} text={t("Folie", "Slide")} icon={<Plus />}>
      <Label>{t("Layout wählen", "Choose a layout")}</Label>
      <div className="display-grid grid-cols-3 gap-1 p-1 max-phone:grid-cols-2">
        {order.map((layout) => (
          <Dropdown.Item asChild key={layout.id} onSelect={() => onPick(layout)}>
            <div className="display-grid cursor-pointer justify-items-start gap-1 rounded-(--radius-md) p-2 text-sm text-secondary-text outline-none data-highlighted:bg-hover data-highlighted:text-foreground">
              <Miniature slide={{ id: layout.id, layout: layout.id, notes: "", els: layout.places }} layout={layout} frame={preview} width={128} />
              <span className="max-w-32 wrap-anywhere">{nameOf(layout)}</span>
            </div>
          </Dropdown.Item>
        ))}
      </div>
    </ToolMenu>
  );
}
function InsertTools({ insert, pickFiles }: { insert: Insert; pickFiles: () => void }) {
  const t = useT();
  const figureNames = {
    rect: t("Rechteck", "Rectangle"),
    roundRect: t("Abgerundetes Rechteck", "Rounded rectangle"),
    ellipse: t("Ellipse", "Ellipse"),
    triangle: t("Dreieck", "Triangle"),
    diamond: t("Raute", "Diamond"),
    parallelogram: t("Parallelogramm", "Parallelogram"),
    hexagon: t("Sechseck", "Hexagon"),
    rightArrow: t("Pfeil nach rechts", "Right arrow"),
    leftArrow: t("Pfeil nach links", "Left arrow"),
    upArrow: t("Pfeil nach oben", "Up arrow"),
    downArrow: t("Pfeil nach unten", "Down arrow"),
    leftRightArrow: t("Pfeil in beide Richtungen", "Two-way arrow"),
    chevron: t("Winkel", "Chevron"),
    homePlate: t("Richtungspfeil", "Pentagon arrow"),
    star5: t("Stern", "Star"),
    wedgeRoundRectCallout: t("Sprechblase", "Speech bubble"),
  } satisfies Record<(typeof FIGURES)[number], string>;
  return (
    <>
      <Tool leaves label={t("Textfeld", "Text box")} icon={<TextT />} onPress={insert.text} />
      <Tool leaves label={t("Bild", "Picture")} icon={<ImageIcon />} onPress={pickFiles} />
      <ToolMenu width="content" label={t("Form", "Shape")} icon={<Shapes />}>
        <div className="display-grid grid-cols-4 gap-1 p-1">
          {FIGURES.map((prst) => (
            <Dropdown.Item asChild key={prst} aria-label={figureNames[prst]} title={figureNames[prst]} onSelect={() => insert.figure(prst)}>
              <div className="display-grid size-11 cursor-pointer place-items-center rounded-control text-secondary-text outline-none data-highlighted:bg-hover data-highlighted:text-foreground max-phone:w-auto [&>svg]:size-6.5 [&>svg]:overflow-visible">
                <svg viewBox="-2 -2 32 32" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden>
                  <path
                    d={/^(rect|roundRect|parallelogram|leftRightArrow|homePlate|wedge)/.test(prst) ? outline(prst, 28, 18)! : outline(prst, 28, 28)!}
                    transform={/^(rect|roundRect|parallelogram|leftRightArrow|homePlate|wedge)/.test(prst) ? "translate(0 5)" : undefined}
                  />
                </svg>
              </div>
            </Dropdown.Item>
          ))}
        </div>
      </ToolMenu>
      <ToolMenu label={t("Linie", "Line")} icon={<LineSegment />}>
        <Item icon={<Minus />} onSelect={() => insert.line("line")}>
          {t("Linie", "Line")}
        </Item>
        <Item icon={<ArrowUpRight />} onSelect={() => insert.line("arrow")}>
          {t("Pfeil", "Arrow")}
        </Item>
        <Item icon={<ArrowsHorizontal />} onSelect={() => insert.line("both")}>
          {t("Pfeil an beiden Enden", "Arrow at both ends")}
        </Item>
      </ToolMenu>
      <ToolMenu width="content" label={t("Tabelle", "Table")} icon={<Table />}>
        <SizeGrid onPick={insert.table} />
      </ToolMenu>
    </>
  );
}

// ---- What can be done with the slide, or with what is chosen on it ----
const ALIGNMENTS = ["l", "ctr", "r", "just"] as const;
export type TextLook = { run: RunStyle; al?: Align; list?: "char" | "num" };
export type Format = {
  text: TextLook | null;
  style: (style: RunStyle) => void;
  align: (al: Align) => void;
  list: (kind: "char" | "num") => void;
  indent: (by: 1 | -1) => void;
  anchor: ((anchor: "t" | "ctr" | "b") => void) | null;
  anchored?: "t" | "ctr" | "b";
  fill: { value: string; set: (fill: string) => void } | null;
  line: { value: LineLook; set: (line: LineLook) => void } | null;
  arrange: ((to: "front" | "forward" | "backward" | "back") => void) | null;
  place: ((to: "left" | "centre" | "right" | "top" | "middle" | "bottom") => void) | null;
  table: {
    row: (at: "above" | "below" | "delete") => void;
    col: (at: "left" | "right" | "delete") => void;
    header: boolean;
    setHeader: (on: boolean) => void;
  } | null;
  duplicate: () => void;
  remove: () => void;
};
export type SlideTools = {
  background?: string;
  setBackground: (colour: string | null) => void;
  hidden: boolean;
  setHidden: (hidden: boolean) => void;
  duplicate: () => void;
  remove: (() => void) | null;
  transition?: Transition;
  setTransition: (k: (typeof TRANSITIONS)[number]) => void;
  transitionForAll: (() => void) | null;
};
const SIZES = [8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 72, 96];
type T = ReturnType<typeof useT>;

function slideGroups(t: T, slide: SlideTools, theme: DeckTheme): ToolGroup[] {
  return [
    {
      id: "look",
      rank: 4,
      tools: (
        <>
          <ColourMenu
            label={t("Hintergrund der Folie", "Slide background")}
            icon={<PaintRoller />}
            value={slide.background}
            theme={theme}
            none={t("Vom Layout", "From the layout")}
            onPick={slide.setBackground}
          />
          <ToolMenu label={t("Übergang zu dieser Folie", "Transition to this slide")} icon={<Slideshow />}>
            {slide.transition?.k === "other" && (
              <Item checked disabled onSelect={() => {}}>
                {t("Aus der Datei", "From the file")}
              </Item>
            )}
            {TRANSITIONS.map((k) => (
              <Item key={k} checked={(slide.transition?.k ?? "none") === k} onSelect={() => slide.setTransition(k)}>
                {
                  {
                    none: t("Kein Übergang", "No transition"),
                    fade: t("Überblenden", "Fade"),
                    push: t("Schieben", "Push in"),
                    wipe: t("Wischen", "Wipe"),
                  }[k]
                }
              </Item>
            ))}
            <Line />
            <Item disabled={!slide.transitionForAll} onSelect={() => slide.transitionForAll?.()}>
              {t("Für alle Folien übernehmen", "Apply to all slides")}
            </Item>
          </ToolMenu>
        </>
      ),
    },
    {
      id: "more-slide",
      rank: IN_MORE,
      tools: (
        <>
          <Item icon={<Copy />} onSelect={slide.duplicate}>
            {t("Folie duplizieren", "Duplicate slide")}
          </Item>
          <Item icon={slide.hidden ? <Eye /> : <EyeSlash />} onSelect={() => slide.setHidden(!slide.hidden)}>
            {slide.hidden ? t("Folie einblenden", "Show slide") : t("Folie ausblenden", "Hide slide")}
          </Item>
          <Item danger icon={<Trash />} disabled={!slide.remove} onSelect={() => slide.remove?.()}>
            {t("Folie löschen", "Delete slide")}
          </Item>
        </>
      ),
    },
  ];
}

function formatGroups(t: T, format: Format, theme: DeckTheme, fonts: string[]): ToolGroup[] {
  const { text, fill, line, table, arrange, place, anchor } = format,
    run = text?.run ?? {};
  const alignment = ALIGNMENTS.find((al) => al === (text?.al ?? "l")) ?? "l";
  const aligned = { l: <TextAlignLeft />, ctr: <TextAlignCenter />, r: <TextAlignRight />, just: <TextAlignJustify /> };
  const size = run.s ? Math.round(run.s * 10) / 10 : 18;
  const groups: ToolGroup[] = [];
  if (text)
    groups.push(
      {
        id: "font",
        rank: 11,
        tools: (
          <ToolSelect
            label={t("Schriftart", "Font")}
            icon={<TextT />}
            width="w-32"
            value={run.f ?? ""}
            choices={[...new Set([...(run.f ? [run.f] : []), ...fonts])].map((f) => ({ value: f, name: f }))}
            onChange={(f) => format.style({ f })}
          />
        ),
      },
      {
        id: "size",
        rank: 10,
        tools: (
          <ToolSelect
            label={t("Schriftgröße", "Font size")}
            icon={<TextAa />}
            width="w-16"
            value={String(size)}
            choices={[...new Set([...SIZES, size])].sort((a, b) => a - b).map((s) => ({ value: String(s), name: String(s) }))}
            onChange={(s) => format.style({ s: Number(s) })}
          />
        ),
      },
      {
        id: "letters",
        rank: 2,
        tools: (
          <>
            <Tool label={t("Fett", "Bold")} icon={<TextB />} pressed={!!run.b} onPress={() => format.style({ b: !run.b })} />
            <Tool label={t("Kursiv", "Italic")} icon={<TextItalic />} pressed={!!run.i} onPress={() => format.style({ i: !run.i })} />
            <Tool label={t("Unterstrichen", "Underline")} icon={<TextUnderline />} pressed={!!run.u} onPress={() => format.style({ u: !run.u })} />
          </>
        ),
      },
      {
        id: "text-colour",
        rank: 4,
        tools: (
          <ColourMenu
            label={t("Schriftfarbe", "Text colour")}
            icon={<TextAUnderline />}
            value={run.c}
            theme={theme}
            none={t("Standardfarbe", "Default colour")}
            onPick={(c) => format.style({ c: c ?? undefined })}
          />
        ),
      },
      {
        id: "paragraph",
        rank: 6,
        tools: (
          <>
            <ToolMenu label={t("Ausrichtung", "Alignment")} icon={aligned[alignment]}>
              {ALIGNMENTS.map((al) => (
                <Item key={al} icon={aligned[al]} checked={(text.al ?? "l") === al} onSelect={() => format.align(al)}>
                  {
                    {
                      l: t("Linksbündig", "Align left"),
                      ctr: t("Zentriert", "Centred"),
                      r: t("Rechtsbündig", "Align right"),
                      just: t("Blocksatz", "Justified"),
                    }[al]
                  }
                </Item>
              ))}
              {anchor && (
                <>
                  <Line />
                  {(["t", "ctr", "b"] as const).map((at) => (
                    <Item
                      key={at}
                      icon={{ t: <AlignTopSimple />, ctr: <AlignCenterVerticalSimple />, b: <AlignBottomSimple /> }[at]}
                      checked={(format.anchored ?? "t") === at}
                      onSelect={() => anchor(at)}
                    >
                      {{ t: t("Oben", "Top"), ctr: t("Mitte", "Middle"), b: t("Unten", "Bottom") }[at]}
                    </Item>
                  ))}
                </>
              )}
            </ToolMenu>
            <Tool label={t("Aufzählung", "Bulleted list")} icon={<ListBullets />} pressed={text.list === "char"} onPress={() => format.list("char")} />
            <Tool label={t("Nummerierte Liste", "Numbered list")} icon={<ListNumbers />} pressed={text.list === "num"} onPress={() => format.list("num")} />
          </>
        ),
      },
    );
  if (fill || line)
    groups.push({
      id: "surface",
      rank: 4,
      tools: (
        <>
          {fill && <ColourMenu label={t("Füllung", "Fill")} icon={<PaintBucket />} value={fill.value} theme={theme} none={t("Keine Füllung", "No fill")} onPick={(c) => fill.set(c ?? "none")} />}
          {line && (
            <ColourMenu
              label={t("Linie und Rahmen", "Line and outline")}
              icon={<PencilSimpleLine />}
              value={line.value?.c}
              theme={theme}
              none={t("Keine Linie", "No line")}
              onPick={(c) => line.set(c ? { w: 4, ...line.value, c } : null)}
            >
              {line.value && (
                <>
                  <Line />
                  <Label>{t("Stärke", "Width||line")}</Label>
                  <div className="flex flex-wrap gap-0.5">
                    {[1, 2, 3, 4.5, 6].map((pt) => (
                      <Dropdown.Item asChild key={pt} data-on={Math.abs((line.value?.w ?? 0) - pt * 2) < 0.3 || undefined} onSelect={() => line.set({ ...line.value!, w: pt * 2 })}>
                        <div className="cursor-pointer rounded-control px-2 py-1.5 text-md text-secondary-text outline-none data-highlighted:bg-hover data-highlighted:text-foreground data-on:bg-blue-light data-on:text-primary">
                          {pt} pt
                        </div>
                      </Dropdown.Item>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-0.5">
                    {(
                      [
                        ["", t("Durchgezogen", "Solid")],
                        ["dash", t("Gestrichelt", "Dashed")],
                        ["sysDot", t("Gepunktet", "Dotted")],
                      ] as const
                    ).map(([d, name]) => (
                      <Dropdown.Item
                        asChild
                        key={d}
                        data-on={(line.value?.d ?? "") === d || undefined}
                        onSelect={() => {
                          const { d: _d, ...rest } = line.value!;
                          line.set(d ? { ...rest, d } : rest);
                        }}
                      >
                        <div className="cursor-pointer rounded-control px-2 py-1.5 text-md text-secondary-text outline-none data-highlighted:bg-hover data-highlighted:text-foreground data-on:bg-blue-light data-on:text-primary">
                          {name}
                        </div>
                      </Dropdown.Item>
                    ))}
                  </div>
                </>
              )}
            </ColourMenu>
          )}
        </>
      ),
    });
  if (table)
    groups.push({
      id: "table",
      rank: 5,
      tools: (
        <>
          <ToolMenu label={t("Zeilen", "Rows")} icon={<Rows />}>
            <Item onSelect={() => table.row("above")}>{t("Zeile darüber einfügen", "Insert row above")}</Item>
            <Item onSelect={() => table.row("below")}>{t("Zeile darunter einfügen", "Insert row below")}</Item>
            <Item checked={table.header} onSelect={() => table.setHeader(!table.header)}>
              {t("Kopfzeile", "Header row")}
            </Item>
            <Item danger onSelect={() => table.row("delete")}>
              {t("Zeile löschen", "Delete row")}
            </Item>
          </ToolMenu>
          <ToolMenu label={t("Spalten", "Columns")} icon={<Columns />}>
            <Item onSelect={() => table.col("left")}>{t("Spalte links einfügen", "Insert column on the left")}</Item>
            <Item onSelect={() => table.col("right")}>{t("Spalte rechts einfügen", "Insert column on the right")}</Item>
            <Item danger onSelect={() => table.col("delete")}>
              {t("Spalte löschen", "Delete column")}
            </Item>
          </ToolMenu>
        </>
      ),
    });
  groups.push({
    id: "more-chosen",
    rank: IN_MORE,
    tools: (
      <>
        {text?.list && (
          <>
            <Tool label={t("Einzug verkleinern", "Decrease indent")} icon={<TextOutdent />} onPress={() => format.indent(-1)} />
            <Tool label={t("Einzug vergrößern", "Increase indent")} icon={<TextIndent />} onPress={() => format.indent(1)} />
          </>
        )}
        {(arrange || place) && (
          <ToolMenu label={t("Anordnen", "Arrange")} icon={<StackSimple />}>
            {arrange && (
              <>
                <Item onSelect={() => arrange("front")}>{t("Ganz nach vorne", "Bring to front")}</Item>
                <Item onSelect={() => arrange("forward")}>{t("Eine Ebene nach vorne", "Bring forward")}</Item>
                <Item onSelect={() => arrange("backward")}>{t("Eine Ebene nach hinten", "Send backward")}</Item>
                <Item onSelect={() => arrange("back")}>{t("Ganz nach hinten", "Send to back")}</Item>
                <Line />
              </>
            )}
            {place && (
              <>
                <Item icon={<AlignLeftSimple />} onSelect={() => place("left")}>
                  {t("Links ausrichten", "Align left")}
                </Item>
                <Item icon={<AlignCenterHorizontalSimple />} onSelect={() => place("centre")}>
                  {t("Waagerecht zentrieren", "Centre horizontally")}
                </Item>
                <Item icon={<AlignRightSimple />} onSelect={() => place("right")}>
                  {t("Rechts ausrichten", "Align right")}
                </Item>
                <Item icon={<AlignTopSimple />} onSelect={() => place("top")}>
                  {t("Oben ausrichten", "Align top")}
                </Item>
                <Item icon={<AlignCenterVerticalSimple />} onSelect={() => place("middle")}>
                  {t("Senkrecht zentrieren", "Centre vertically")}
                </Item>
                <Item icon={<AlignBottomSimple />} onSelect={() => place("bottom")}>
                  {t("Unten ausrichten", "Align bottom")}
                </Item>
              </>
            )}
          </ToolMenu>
        )}
        <Item icon={<Copy />} onSelect={format.duplicate}>
          {t("Duplizieren", "Duplicate")}
        </Item>
        <Item danger icon={<Trash />} onSelect={format.remove}>
          {t("Löschen", "Delete")}
        </Item>
      </>
    ),
  });
  return groups;
}
