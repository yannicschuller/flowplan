"use client";
// The bar above the slides: what is put on them on the left, showing them on
// the right, and below it what can be done with what is chosen.
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { type ReactNode, useMemo, useRef, useState } from "react";
import {
  AlignBottomSimple,
  AlignCenterHorizontalSimple,
  AlignCenterVerticalSimple,
  AlignLeftSimple,
  AlignRightSimple,
  AlignTopSimple,
  ArrowArcLeft,
  ArrowArcRight,
  ArrowsHorizontal,
  ArrowUpRight,
  CaretDown,
  Check,
  Columns,
  Copy,
  Eye,
  EyeSlash,
  Image as ImageIcon,
  LineSegment,
  ListBullets,
  ListNumbers,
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
import { useT } from "../../i18n";
import { colorName } from "@/lib/color-names";
import { menuGridKeys } from "../../menu-keys";
import { MenuContent } from "../../menu-sheet";
import { safeCollisionPadding } from "../../safe-area";
import { fadeAtEnd } from "../../scroll-fade";
import { ToolbarDropdown } from "../../format-menus";
import { Select } from "../../select";
import { useToolbarKeys } from "../../toolbar-keys";
import { Button, IconButton } from "../../ui-kit";
import type { Align, DeckTheme, Layout, Line, RunStyle } from "./model";
import { TRANSITIONS, type Transition } from "./transition";
import { type Frame, Miniature, css } from "./view";
import { SHAPES, outline } from "./shapes";

// Buttons that leave the marked text marked.
const keep = { onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault() };

export function Menu({ label, icon, text, children, className, wide, disabled, onClosed }: { label: string; icon: ReactNode; text?: string; children: ReactNode; className?: string; wide?: boolean; disabled?: boolean; onClosed?: () => void }) {
  return (
    <ToolbarDropdown
      trigger={
        <button type="button" className={`ui-button ui-button-ghost ui-size-md os-menu-button ${className ?? ""}`} title={label} aria-label={text && !label.includes(text) ? `${text} – ${label}` : label} disabled={disabled}>
          {icon}
          {text && <span className="ui-button-label">{text}</span>}
          <CaretDown className="os-caret" weight="bold" aria-hidden />
        </button>
      }
    >
      <Dropdown.Portal>
        <MenuContent
          className={`dropdown os-menu${wide ? " os-menu-wide" : ""}`}
          aria-label={label}
          align="start"
          sideOffset={6}
          collisionPadding={safeCollisionPadding()}
          onCloseAutoFocus={(event) => {
            if (!onClosed) return;
            event.preventDefault();
            onClosed();
          }}
        >
          {children}
        </MenuContent>
      </Dropdown.Portal>
    </ToolbarDropdown>
  );
}
// With `checked` (also false) one of several choices, with `toggle` a switch.
export const Item = ({ icon, children, onSelect, checked, toggle, danger, disabled, shortcut }: { icon?: ReactNode; children: ReactNode; onSelect: () => void; checked?: boolean; toggle?: boolean; danger?: boolean; disabled?: boolean; shortcut?: string }) => (
  <Dropdown.Item className={`dropdown-item${danger ? " danger" : ""}`} {...(checked === undefined ? {} : { role: toggle ? "menuitemcheckbox" : "menuitemradio", "aria-checked": checked })} onSelect={onSelect} disabled={disabled}>
    {icon}
    <span className="os-item-name">{children}</span>
    {shortcut && <kbd>{shortcut}</kbd>}
    {checked && <Check size={14} data-state="checked" aria-hidden />}
  </Dropdown.Item>
);

// ---- Colours ----
const STANDARD = ["#c00000", "#ff0000", "#ffc000", "#ffff00", "#92d050", "#00b050", "#00b0f0", "#0070c0", "#002060", "#7030a0"];
function mix(hex: string, to: number, share: number) {
  return `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - share) + to * share).toString(16).padStart(2, "0")).join("")}`;
}
export function ColourMenu({ label, icon, value, theme, none, onPick, onClosed, children }: { label: string; icon: ReactNode; value?: string; theme: DeckTheme; none?: string; onPick: (colour: string | null) => void; onClosed?: () => void; children?: ReactNode }) {
  const t = useT();
  const own = useRef<HTMLInputElement>(null);
  const names = [t("Hintergrund", "Background"), t("Text", "Text"), t("Hintergrund 2", "Background 2"), t("Text 2", "Text 2"), ...[1, 2, 3, 4, 5, 6].map((n) => t(`Akzent ${n}`, `Accent ${n}`))];
  const swatch = (colour: string, name: string) => (
    <Dropdown.Item key={name + colour} className="os-swatch" role="menuitemradio" aria-checked={value?.toLowerCase() === colour.toLowerCase()} aria-label={name} title={name} data-on={value?.toLowerCase() === colour.toLowerCase() || undefined} ref={css({ "--os-ink": colour })} onSelect={() => onPick(colour)} />
  );
  const tints = [0, 0.75, 0.5, -0.25];
  return (
    <Menu label={label} icon={<span className="os-colour-icon" ref={css({ "--os-ink": value && /^(#|rgb)/.test(value) ? value : "transparent" })}>{icon}</span>} onClosed={onClosed}>
      {none && <Item onSelect={() => onPick(null)}>{none}</Item>}
      <Dropdown.Label className="menu-label">{t("Farben der Präsentation", "Colours of the presentation")}</Dropdown.Label>
      <div className="os-swatches" onKeyDownCapture={menuGridKeys}>
        {tints.flatMap((tint) => theme.colours.map((c, i) => swatch(tint ? mix(c, tint > 0 ? 255 : 0, Math.abs(tint)) : c, tint ? `${names[i]}, ${tint > 0 ? t(`${tint * 100} % heller`, `${tint * 100}% lighter`) : t(`${-tint * 100} % dunkler`, `${-tint * 100}% darker`)}` : names[i])))}
      </div>
      <Dropdown.Label className="menu-label">{t("Standardfarben", "Standard colours")}</Dropdown.Label>
      <div className="os-swatches" onKeyDownCapture={menuGridKeys}>{STANDARD.map((c) => swatch(c, colorName(c, t)))}</div>
      <Dropdown.Item
        className="dropdown-item"
        onSelect={(event) => {
          event.preventDefault();
          own.current?.click();
        }}
      >
        <PaintBucket aria-hidden />
        <span className="os-item-name">{t("Eigene Farbe …", "Custom colour …")}</span>
        <input ref={own} type="color" className="os-own-colour" tabIndex={-1} aria-label={t("Eigene Farbe", "Custom colour")} defaultValue={value && /^#[0-9a-f]{6}$/i.test(value) ? value : theme.colours[4]} onChange={(event) => onPick(event.target.value)} onClick={(event) => event.stopPropagation()} />
      </Dropdown.Item>
      {children}
    </Menu>
  );
}

// ---- The first row ----
export function useLayoutName() {
  const t = useT();
  return (layout: Layout): string =>
    ({ title: t("Titel", "Title"), obj: t("Titel und Inhalt", "Title and content"), twoObj: t("Zwei Spalten", "Two columns"), secHead: t("Abschnitt", "Section"), blank: t("Leer", "Blank"), titleOnly: t("Nur Titel", "Title only"), twoTxTwoObj: t("Vergleich", "Comparison"), picTx: t("Bild mit Text", "Picture with text"), objTx: t("Inhalt mit Text", "Content with text") })[layout.type] ?? (layout.name || t("Ohne Namen", "Unnamed"));
}
// A table's size: the field under the pointer is its last cell.
function TableGrid({ onPick }: { onPick: (rows: number, cols: number) => void }) {
  const t = useT();
  const [to, setTo] = useState([0, 0]);
  return (
    <div className="os-grid" onKeyDownCapture={menuGridKeys}>
      {Array.from({ length: 30 }, (_, i) => [Math.floor(i / 6) + 1, (i % 6) + 1]).map(([r, c]) => (
        <Dropdown.Item key={`${r}.${c}`} className="os-grid-cell" data-in={(r <= to[0] && c <= to[1]) || undefined} aria-label={t(`${r} Zeilen, ${c} Spalten`, `${r} rows, ${c} columns`)} title={`${r} × ${c}`} onFocus={() => setTo([r, c])} onSelect={() => onPick(r, c)} />
      ))}
    </div>
  );
}
const FIRST = ["title", "obj", "twoObj", "secHead", "blank"];
export type Insert = {
  slide: (layout: Layout) => void;
  text: () => void;
  picture: (files: File[]) => void;
  shape: (prst: string) => void;
  line: (kind: "line" | "arrow" | "both") => void;
  table: (rows: number, cols: number) => void;
};
export function InsertBar({ insert, layouts, frame, undo, redo, zoom, percent, onZoom, onPresent, onPresenter, readOnly, back }: { insert: Insert; layouts: Layout[]; frame: Omit<Frame, "number">; undo: (() => void) | null; redo: (() => void) | null; zoom: number | "fit"; percent: number; onZoom: (zoom: number | "fit") => void; onPresent: () => void; onPresenter: (() => void) | null; readOnly: boolean; back: () => void }) {
  const t = useT();
  const nameOf = useLayoutName();
  const toolbarKeys = useToolbarKeys<HTMLDivElement>();
  const preview = useMemo(() => ({ ...frame, mode: "edit" as const }), [frame]);
  const files = useRef<HTMLInputElement>(null);
  const order = [...layouts].sort((a, b) => (FIRST.indexOf(a.type) + 1 || 99) - (FIRST.indexOf(b.type) + 1 || 99));
  const shapeNames: Record<string, string> = {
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
  };
  return (
    <div ref={toolbarKeys} className="os-bar" role="toolbar" aria-label={t("Einfügen und Ansicht", "Insert and view")}>
      {!readOnly && (
        <div className="os-bar-scroll" ref={fadeAtEnd}>
          {/* Not disabled without a step: after the last Undo the focus would go on to Redo. */}
          <IconButton label={t("Rückgängig", "Undo")} icon={<ArrowArcLeft />} aria-disabled={!undo || undefined} onClick={() => undo?.()} {...keep} />
          <IconButton label={t("Wiederholen", "Redo")} icon={<ArrowArcRight />} aria-disabled={!redo || undefined} onClick={() => redo?.()} {...keep} />
          <span className="os-gap" />
          <Menu label={t("Neue Folie", "New slide")} text={t("Folie", "Slide")} icon={<Plus aria-hidden />} wide onClosed={back}>
            <Dropdown.Label className="menu-label">{t("Layout wählen", "Choose a layout")}</Dropdown.Label>
            <div className="os-layouts" onKeyDownCapture={menuGridKeys}>
              {order.map((layout) => (
                <Dropdown.Item key={layout.id} className="os-layout" onSelect={() => insert.slide(layout)}>
                  <Miniature slide={{ id: layout.id, layout: layout.id, notes: "", els: layout.places }} layout={layout} frame={preview} width={128} />
                  <span>{nameOf(layout)}</span>
                </Dropdown.Item>
              ))}
            </div>
          </Menu>
          <span className="os-gap" />
          <Button variant="ghost" icon={<TextT />} onClick={insert.text} title={t("Textfeld", "Text box")} aria-label={t("Textfeld", "Text box")} className="os-insert">
            {t("Text", "Text")}
          </Button>
          <Button variant="ghost" icon={<ImageIcon />} onClick={() => files.current?.click()} title={t("Bild", "Picture")} aria-label={t("Bild", "Picture")} className="os-insert">
            {t("Bild", "Picture")}
          </Button>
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
          <Menu label={t("Form", "Shape")} text={t("Form", "Shape")} icon={<Shapes aria-hidden />} className="os-insert" onClosed={back}>
            <div className="os-shapes" onKeyDownCapture={menuGridKeys}>
              {SHAPES.map((prst) => (
                <Dropdown.Item key={prst} className="os-shape" aria-label={shapeNames[prst]} title={shapeNames[prst]} onSelect={() => insert.shape(prst)}>
                  <svg viewBox="-2 -2 32 32" aria-hidden>
                    <path d={/^(rect|roundRect|parallelogram|leftRightArrow|homePlate|wedge)/.test(prst) ? outline(prst, 28, 18)! : outline(prst, 28, 28)!} transform={/^(rect|roundRect|parallelogram|leftRightArrow|homePlate|wedge)/.test(prst) ? "translate(0 5)" : undefined} />
                  </svg>
                </Dropdown.Item>
              ))}
            </div>
          </Menu>
          <Menu label={t("Linie", "Line")} text={t("Linie", "Line")} icon={<LineSegment aria-hidden />} className="os-insert" onClosed={back}>
            <Item icon={<Minus />} onSelect={() => insert.line("line")}>
              {t("Linie", "Line")}
            </Item>
            <Item icon={<ArrowUpRight />} onSelect={() => insert.line("arrow")}>
              {t("Pfeil", "Arrow")}
            </Item>
            <Item icon={<ArrowsHorizontal />} onSelect={() => insert.line("both")}>
              {t("Pfeil an beiden Enden", "Arrow at both ends")}
            </Item>
          </Menu>
          <Menu label={t("Tabelle", "Table")} text={t("Tabelle", "Table")} icon={<Table aria-hidden />} className="os-insert" onClosed={back}>
            <Dropdown.Label className="menu-label">{t("Zeilen und Spalten", "Rows and columns")}</Dropdown.Label>
            <TableGrid onPick={insert.table} />
          </Menu>
        </div>
      )}
      <div className="os-bar-end">
        <Menu label={t("Zoom", "Zoom")} icon={null} text={`${Math.round(percent)} %`} className="os-zoom">
          <Item checked={zoom === "fit"} onSelect={() => onZoom("fit")}>
            {t("Einpassen", "Fit")}
          </Item>
          {[50, 75, 100, 150, 200].map((n) => (
            <Item key={n} checked={zoom !== "fit" && Math.round(percent) === n} onSelect={() => onZoom(n)}>
              {n} %
            </Item>
          ))}
        </Menu>
        <Button variant="primary" icon={<Play weight="fill" />} onClick={onPresent} className="os-present-button" title={t("Präsentieren", "Present")} aria-label={t("Präsentieren", "Present")}>
          {t("Präsentieren", "Present")}
        </Button>
        {onPresenter && <IconButton label={t("Mit Referentenansicht präsentieren", "Present with presenter view")} icon={<Notepad />} onClick={onPresenter} />}
      </div>
    </div>
  );
}

// ---- The second row ----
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
  line: { value: Line; set: (line: Line) => void } | null;
  arrange: ((to: "front" | "forward" | "backward" | "back") => void) | null;
  place: ((to: "left" | "centre" | "right" | "top" | "middle" | "bottom") => void) | null;
  table: { row: (at: "above" | "below" | "delete") => void; col: (at: "left" | "right" | "delete") => void; header: boolean; setHeader: (on: boolean) => void } | null;
  duplicate: () => void;
  remove: () => void;
  // Back to the text when a menu has closed.
  back: () => void;
};
export type SlideTools = { background?: string; setBackground: (colour: string | null) => void; hidden: boolean; setHidden: (hidden: boolean) => void; duplicate: () => void; remove: (() => void) | null; transition?: Transition; setTransition: (k: (typeof TRANSITIONS)[number]) => void; transitionForAll: (() => void) | null };
const SIZES = [8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 72, 96];

export function FormatBar({ format, slide, theme, fonts }: { format: Format | null; slide: SlideTools; theme: DeckTheme; fonts: string[] }) {
  const t = useT();
  const toolbarKeys = useToolbarKeys<HTMLDivElement>();
  if (!format)
    return (
      <div ref={toolbarKeys} className="os-bar os-bar-format" role="toolbar" aria-label={t("Folie", "Slide")}>
        <div className="os-bar-scroll" ref={fadeAtEnd}>
          <ColourMenu label={t("Hintergrund der Folie", "Slide background")} icon={<PaintRoller aria-hidden />} value={slide.background} theme={theme} none={t("Vom Layout", "From the layout")} onPick={slide.setBackground} />
          <Menu label={t("Übergang zu dieser Folie", "Transition to this slide")} text={t("Übergang", "Transition")} icon={<Slideshow aria-hidden />}>
            {slide.transition?.k === "other" && (
              <Item checked disabled onSelect={() => {}}>
                {t("Aus der Datei", "From the file")}
              </Item>
            )}
            {TRANSITIONS.map((k) => (
              <Item key={k} checked={(slide.transition?.k ?? "none") === k} onSelect={() => slide.setTransition(k)}>
                {{ none: t("Kein Übergang", "No transition"), fade: t("Überblenden", "Fade"), push: t("Schieben", "Push in"), wipe: t("Wischen", "Wipe") }[k]}
              </Item>
            ))}
            <Dropdown.Separator className="dropdown-separator" />
            <Item disabled={!slide.transitionForAll} onSelect={() => slide.transitionForAll?.()}>
              {t("Für alle Folien übernehmen", "Apply to all slides")}
            </Item>
          </Menu>
          <Button variant="ghost" icon={<Copy />} onClick={slide.duplicate}>
            {t("Folie duplizieren", "Duplicate slide")}
          </Button>
          <Button variant="ghost" icon={slide.hidden ? <Eye /> : <EyeSlash />} onClick={() => slide.setHidden(!slide.hidden)}>
            {slide.hidden ? t("Folie einblenden", "Show slide") : t("Folie ausblenden", "Hide slide")}
          </Button>
        </div>
        <Button variant="ghost" className="os-bar-delete" title={t("Folie löschen", "Delete slide")} aria-label={t("Folie löschen", "Delete slide")} icon={<Trash />} onClick={() => slide.remove?.()} disabled={!slide.remove}>
          {t("Folie löschen", "Delete slide")}
        </Button>
      </div>
    );
  const { text, fill, line, back } = format,
    run = text?.run ?? {};
  const aligned = { l: <TextAlignLeft />, ctr: <TextAlignCenter />, r: <TextAlignRight />, just: <TextAlignJustify /> };
  const size = run.s && Math.round(run.s * 10) / 10;
  return (
    <div ref={toolbarKeys} className="os-bar os-bar-format" role="toolbar" aria-label={t("Formatierung", "Formatting")}>
      <div className="os-bar-scroll" ref={fadeAtEnd}>
        {text && (
          <>
            <Select className="os-font" aria-label={t("Schriftart", "Font")} value={run.f ?? ""} onChange={(event) => { format.style({ f: event.target.value }); back(); }}>
              {[...new Set([...(run.f ? [run.f] : []), ...fonts])].map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </Select>
            <Select className="os-size" aria-label={t("Schriftgröße", "Font size")} value={String(size ?? 18)} onChange={(event) => { format.style({ s: Number(event.target.value) }); back(); }}>
              {[...new Set([...SIZES, size ?? 18])].sort((a, b) => a - b).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
            <IconButton label={t("Fett", "Bold")} icon={<TextB />} pressed={!!run.b} onClick={() => format.style({ b: !run.b })} {...keep} />
            <IconButton label={t("Kursiv", "Italic")} icon={<TextItalic />} pressed={!!run.i} onClick={() => format.style({ i: !run.i })} {...keep} />
            <IconButton label={t("Unterstrichen", "Underline")} icon={<TextUnderline />} pressed={!!run.u} onClick={() => format.style({ u: !run.u })} {...keep} />
            <ColourMenu label={t("Schriftfarbe", "Text colour")} icon={<TextAUnderline aria-hidden />} value={run.c} theme={theme} none={t("Standardfarbe", "Default colour")} onPick={(c) => format.style({ c: c ?? undefined })} onClosed={back} />
            <span className="os-gap" />
            <Menu label={t("Ausrichtung", "Alignment")} icon={aligned[text.al ?? "l"]} onClosed={back}>
              {(["l", "ctr", "r", "just"] as const).map((al) => (
                <Item key={al} icon={aligned[al]} checked={(text.al ?? "l") === al} onSelect={() => format.align(al)}>
                  {{ l: t("Linksbündig", "Align left"), ctr: t("Zentriert", "Centred"), r: t("Rechtsbündig", "Align right"), just: t("Blocksatz", "Justified") }[al]}
                </Item>
              ))}
              {format.anchor && (
                <>
                  <Dropdown.Separator className="dropdown-separator" />
                  {(["t", "ctr", "b"] as const).map((at) => (
                    <Item key={at} icon={{ t: <AlignTopSimple />, ctr: <AlignCenterVerticalSimple />, b: <AlignBottomSimple /> }[at]} checked={(format.anchored ?? "t") === at} onSelect={() => format.anchor!(at)}>
                      {{ t: t("Oben", "Top"), ctr: t("Mitte", "Middle"), b: t("Unten", "Bottom") }[at]}
                    </Item>
                  ))}
                </>
              )}
            </Menu>
            <IconButton label={t("Aufzählung", "Bulleted list")} icon={<ListBullets />} pressed={text.list === "char"} onClick={() => format.list("char")} {...keep} />
            <IconButton label={t("Nummerierte Liste", "Numbered list")} icon={<ListNumbers />} pressed={text.list === "num"} onClick={() => format.list("num")} {...keep} />
            {text.list && (
              <>
                <IconButton label={t("Einzug verkleinern", "Decrease indent")} icon={<TextOutdent />} onClick={() => format.indent(-1)} {...keep} />
                <IconButton label={t("Einzug vergrößern", "Increase indent")} icon={<TextIndent />} onClick={() => format.indent(1)} {...keep} />
              </>
            )}
            <span className="os-gap" />
          </>
        )}
        {fill && <ColourMenu label={t("Füllung", "Fill")} icon={<PaintBucket aria-hidden />} value={fill.value} theme={theme} none={t("Keine Füllung", "No fill")} onPick={(c) => fill.set(c ?? "none")} onClosed={back} />}
        {line && (
          <ColourMenu label={t("Linie und Rahmen", "Line and outline")} icon={<PencilSimpleLine aria-hidden />} value={line.value?.c} theme={theme} none={t("Keine Linie", "No line")} onPick={(c) => line.set(c ? { w: 4, ...line.value, c } : null)} onClosed={back}>
            {line.value && (
              <>
                <Dropdown.Separator className="dropdown-separator" />
                <Dropdown.Label className="menu-label">{t("Stärke", "Width||line")}</Dropdown.Label>
                <div className="os-widths" onKeyDownCapture={menuGridKeys}>
                  {[1, 2, 3, 4.5, 6].map((pt) => (
                    <Dropdown.Item key={pt} className="dropdown-item" role="menuitemradio" aria-checked={Math.abs((line.value?.w ?? 0) - pt * 2) < 0.3} data-on={Math.abs((line.value?.w ?? 0) - pt * 2) < 0.3 || undefined} onSelect={() => line.set({ ...line.value!, w: pt * 2 })}>
                      {pt} pt
                    </Dropdown.Item>
                  ))}
                </div>
                <div className="os-widths" onKeyDownCapture={menuGridKeys}>
                  {([["", t("Durchgezogen", "Solid")], ["dash", t("Gestrichelt", "Dashed")], ["sysDot", t("Gepunktet", "Dotted")]] as const).map(([d, name]) => (
                    <Dropdown.Item key={d} className="dropdown-item" role="menuitemradio" aria-checked={(line.value?.d ?? "") === d} data-on={(line.value?.d ?? "") === d || undefined} onSelect={() => { const { d: _d, ...rest } = line.value!; line.set(d ? { ...rest, d } : rest); }}>
                      {name}
                    </Dropdown.Item>
                  ))}
                </div>
              </>
            )}
          </ColourMenu>
        )}
        {format.table && (
          <>
            <Menu label={t("Zeilen", "Rows")} icon={<Rows aria-hidden />} onClosed={back}>
              <Item onSelect={() => format.table!.row("above")}>{t("Zeile darüber einfügen", "Insert row above")}</Item>
              <Item onSelect={() => format.table!.row("below")}>{t("Zeile darunter einfügen", "Insert row below")}</Item>
              <Item toggle checked={format.table.header} onSelect={() => format.table!.setHeader(!format.table!.header)}>
                {t("Kopfzeile", "Header row")}
              </Item>
              <Item danger onSelect={() => format.table!.row("delete")}>{t("Zeile löschen", "Delete row")}</Item>
            </Menu>
            <Menu label={t("Spalten", "Columns")} icon={<Columns aria-hidden />} onClosed={back}>
              <Item onSelect={() => format.table!.col("left")}>{t("Spalte links einfügen", "Insert column on the left")}</Item>
              <Item onSelect={() => format.table!.col("right")}>{t("Spalte rechts einfügen", "Insert column on the right")}</Item>
              <Item danger onSelect={() => format.table!.col("delete")}>{t("Spalte löschen", "Delete column")}</Item>
            </Menu>
          </>
        )}
        {(format.arrange || format.place) && (
          <Menu label={t("Anordnen", "Arrange")} icon={<StackSimple aria-hidden />} onClosed={back}>
            {format.arrange && (
              <>
                <Item onSelect={() => format.arrange!("front")}>{t("Ganz nach vorne", "Bring to front")}</Item>
                <Item onSelect={() => format.arrange!("forward")}>{t("Eine Ebene nach vorne", "Bring forward")}</Item>
                <Item onSelect={() => format.arrange!("backward")}>{t("Eine Ebene nach hinten", "Send backward")}</Item>
                <Item onSelect={() => format.arrange!("back")}>{t("Ganz nach hinten", "Send to back")}</Item>
                <Dropdown.Separator className="dropdown-separator" />
              </>
            )}
            <Item icon={<AlignLeftSimple />} onSelect={() => format.place!("left")}>{t("Links ausrichten", "Align left")}</Item>
            <Item icon={<AlignCenterHorizontalSimple />} onSelect={() => format.place!("centre")}>{t("Waagerecht zentrieren", "Centre horizontally")}</Item>
            <Item icon={<AlignRightSimple />} onSelect={() => format.place!("right")}>{t("Rechts ausrichten", "Align right")}</Item>
            <Item icon={<AlignTopSimple />} onSelect={() => format.place!("top")}>{t("Oben ausrichten", "Align top")}</Item>
            <Item icon={<AlignCenterVerticalSimple />} onSelect={() => format.place!("middle")}>{t("Senkrecht zentrieren", "Centre vertically")}</Item>
            <Item icon={<AlignBottomSimple />} onSelect={() => format.place!("bottom")}>{t("Unten ausrichten", "Align bottom")}</Item>
          </Menu>
        )}
        <IconButton label={t("Duplizieren", "Duplicate")} icon={<Copy />} onClick={format.duplicate} />
      </div>
      <IconButton className="os-bar-delete" label={t("Löschen", "Delete")} icon={<Trash />} onClick={format.remove} />
    </div>
  );
}
