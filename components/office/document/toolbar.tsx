"use client";
// The toolbar of text documents, made of Flowplan's parts. Every button
// shows what the library says about the caret's place (`commands`).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import {
  ArrowCounterClockwise,
  ArrowClockwise,
  ArrowsInLineVertical,
  CaretDown,
  ChatCircle,
  Chats,
  Check,
  FilePlus,
  HighlighterCircle,
  Image as ImageIcon,
  LinkSimple,
  ListBullets,
  ListNumbers,
  MagnifyingGlass,
  PencilLine,
  Plus,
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
  TextStrikethrough,
  TextTSlash,
  TextUnderline,
  Trash,
} from "@phosphor-icons/react";
import { useLocale, useT } from "../../i18n";
import { MenuContent } from "../../menu-sheet";
import { Select } from "../../select";
import { safeCollisionPadding } from "../../safe-area";
import { Button, IconButton } from "../../ui-kit";
import { showNotice } from "../../ui";
import { FONT_SIZES, FONTS, HIGHLIGHTS, LINE_SPACINGS, orderedStyles, styleName, TEXT_COLORS } from "@/lib/office-doc-format";
import type { Commands } from "./shell";
import { linkAround } from "./link";
import type { DocView } from "./view";
import { shortcutLabel } from "./keys";
import { pictureFor } from "./picture";

export type ToolbarAsk = "link";
type Run = (act: (view: DocView) => unknown, focus?: boolean) => void;
type Id = Parameters<DocView["ui"]["toolbar"]["execute"]>[0];
const execute = (view: DocView, id: Id, payload?: unknown) => (view.ui.toolbar.execute as (id: Id, payload?: unknown) => boolean)(id, payload);
const COLS = 8,
  ROWS = 6;

export function Toolbar({
  view,
  commands,
  readOnly,
  run,
  asked,
  review,
  find,
  comment,
}: {
  view: DocView | null;
  commands: Commands;
  readOnly: boolean;
  run: Run;
  asked: { what: ToolbarAsk; at: number } | null;
  review: { open: boolean; total: number; toggle: () => void };
  find: () => void;
  comment: () => void;
}) {
  const t = useT();
  const ctrl = t("Strg", "Ctrl");
  const keyed = (name: string, key: string) => shortcutLabel(name, key, ctrl);
  const off = (id: Id) => !view || !!commands[id]?.disabled;
  const tool = (id: Id, label: string, icon: ReactNode, toggle = false) => (
    <IconButton key={id} icon={icon} label={label} disabled={off(id)} pressed={toggle ? !!commands[id]?.active : undefined} onMouseDown={keepCaret} onClick={() => run((v) => execute(v, id))} />
  );
  const end = (
    <div className="office-doc-group office-doc-tools-end">
      <IconButton icon={<MagnifyingGlass />} label={keyed(readOnly ? t("Suchen", "Find") : t("Suchen und ersetzen", "Find and replace"), "F")} disabled={!view} onClick={find} />
      <span className="office-doc-review-toggle" data-count={review.total || undefined}>
        <IconButton icon={<Chats />} label={t("Kommentare und Änderungen", "Comments and changes")} disabled={!view} pressed={review.open} onClick={review.toggle} />
        {review.total > 0 && <span className="office-doc-badge" aria-hidden>{review.total > 99 ? "99+" : review.total}</span>}
      </span>
    </div>
  );
  if (readOnly)
    return (
      <div className="office-doc-tools" role="toolbar" aria-label={t("Werkzeuge", "Tools")}>
        {end}
      </div>
    );
  const suggesting = commands["document-mode"]?.value === "suggesting";
  return (
    <div className="office-doc-tools" role="toolbar" aria-label={t("Formatierung", "Formatting")}>
      <div className="office-doc-tools-scroll">
        <div className="office-doc-group">
          {tool("undo", keyed(t("Rückgängig", "Undo"), "Z"), <ArrowCounterClockwise />)}
          {tool("redo", keyed(t("Wiederholen", "Redo"), t("Umschalt+Z", "Shift+Z")), <ArrowClockwise />)}
        </div>
        <div className="office-doc-group">
          <StyleSelect view={view} value={commands["linked-style"]?.value} disabled={off("linked-style")} run={run} />
          <FontSelects view={view} commands={commands} disabled={off("font-family")} run={run} />
        </div>
        <div className="office-doc-group">
          {tool("bold", keyed(t("Fett", "Bold"), "B"), <TextB />, true)}
          {tool("italic", keyed(t("Kursiv", "Italic"), "I"), <TextItalic />, true)}
          {tool("underline", keyed(t("Unterstrichen", "Underline"), "U"), <TextUnderline />, true)}
          {tool("strikethrough", t("Durchgestrichen", "Strikethrough"), <TextStrikethrough />, true)}
          <Colors id="text-color" label={t("Textfarbe", "Text colour")} none={t("Automatisch", "Automatic")} colors={TEXT_COLORS} icon={<TextAUnderline />} value={commands["text-color"]?.value} disabled={off("text-color")} run={run} />
          <Colors id="highlight-color" label={t("Hervorheben", "Highlight")} none={t("Keine Farbe", "No colour")} colors={HIGHLIGHTS} icon={<HighlighterCircle />} value={commands["highlight-color"]?.value} disabled={off("highlight-color")} run={run} />
          {tool("clear-formatting", t("Formatierung löschen", "Clear formatting"), <TextTSlash />)}
        </div>
        <div className="office-doc-group">
          <Align value={String(commands["text-align"]?.value ?? "left")} disabled={off("text-align")} run={run} />
          {tool("bullet-list", t("Aufzählung", "Bulleted list"), <ListBullets />, true)}
          {tool("numbered-list", t("Nummerierte Liste", "Numbered list"), <ListNumbers />, true)}
          {tool("indent-decrease", t("Einzug verkleinern", "Decrease indent"), <TextOutdent />)}
          {tool("indent-increase", t("Einzug vergrößern", "Increase indent"), <TextIndent />)}
          <Spacing value={Number(commands["line-height"]?.value)} disabled={off("line-height")} run={run} />
        </div>
        <div className="office-doc-group">
          <Link view={view} href={commands.link?.value} disabled={off("link")} run={run} asked={asked?.what === "link" ? asked.at : 0} label={keyed(t("Link", "Link"), "K")} />
          <Picture view={view} disabled={off("image")} run={run} />
          <Tables commands={commands} disabled={off("table-insert") && off("table-delete")} run={run} />
          <IconButton icon={<FilePlus />} label={keyed(t("Seitenumbruch", "Page break"), "↵")} disabled={!view} onMouseDown={keepCaret} onClick={() => run((v) => v.core().commands.insertPageBreak())} />
        </div>
        <div className="office-doc-group">
          <IconButton icon={<ChatCircle />} label={t("Auswahl kommentieren", "Comment on the selection")} disabled={!view} onMouseDown={keepCaret} onClick={comment} />
          <IconButton
            icon={<PencilLine />}
            label={t("Änderungen verfolgen", "Track changes")}
            disabled={!view}
            pressed={suggesting}
            onMouseDown={keepCaret}
            onClick={() => {
              view?.ui.document.setMode(suggesting ? "editing" : "suggesting");
              view?.core().view.focus();
            }}
          />
        </div>
      </div>
      {end}
    </div>
  );
}

// The caret (and on phones the keyboard) stays where it is.
const keepCaret = (event: { preventDefault: () => void }) => event.preventDefault();

function Menu({ label, icon, disabled, active, children, wide, open, onOpenChange }: { label: string; icon: ReactNode; disabled: boolean; active?: boolean; children: ReactNode; wide?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void }) {
  return (
    <Dropdown.Root modal={false} open={open} onOpenChange={onOpenChange}>
      <Dropdown.Trigger asChild disabled={disabled}>
        <button type="button" className="ui-icon-button ui-size-md office-doc-menu" aria-label={label} title={label} data-active={active || undefined}>
          {icon}
          <CaretDown className="office-doc-caret" aria-hidden />
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        {/* The focus goes back to the text, not to the button (run()). */}
        <MenuContent className={`dropdown office-doc-dropdown${wide ? " office-doc-dropdown-wide" : ""}`} aria-label={label} align="start" sideOffset={4} collisionPadding={safeCollisionPadding()} onCloseAutoFocus={(event) => event.preventDefault()}>
          {children}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
const Item = ({ icon, children, checked, disabled, danger, onSelect }: { icon?: ReactNode; children: ReactNode; checked?: boolean; disabled?: boolean; danger?: boolean; onSelect: () => void }) => (
  <Dropdown.Item className={`dropdown-item${danger ? " danger" : ""}`} disabled={disabled} onSelect={onSelect}>
    {icon}
    <span>{children}</span>
    {checked && <Check className="office-doc-check" aria-hidden />}
  </Dropdown.Item>
);

function StyleSelect({ view, value, disabled, run }: { view: DocView | null; value: unknown; disabled: boolean; run: Run }) {
  const t = useT();
  const styles = useMemo(() => orderedStyles(view?.core().converter?.linkedStyles ?? []), [view]);
  const known = styles.some((style) => style.id === value) ? String(value) : (styles.find((style) => style.id === "Normal")?.id ?? "");
  return (
    <Select
      className="office-doc-select office-doc-style"
      aria-label={t("Absatzformat", "Paragraph style")}
      title={t("Absatzformat", "Paragraph style")}
      disabled={disabled || !styles.length}
      value={known}
      onChange={(event) => {
        const style = styles.find((s) => s.id === event.target.value);
        if (style) run((v) => execute(v, "linked-style", style));
      }}
    >
      {styles.map((style) => (
        <option key={style.id} value={style.id}>
          {styleName(style, t)}
        </option>
      ))}
    </Select>
  );
}

function FontSelects({ view, commands, disabled, run }: { view: DocView | null; commands: Commands; disabled: boolean; run: Run }) {
  const t = useT();
  const locale = useLocale();
  const family = String(commands["font-family"]?.value ?? "").split(",")[0].replace(/["']/g, "").trim();
  const fonts = useMemo(() => [...new Set([...FONTS, ...(view?.ui.fonts.getOptions().map((f) => f.label) ?? []), ...(family ? [family] : [])])].sort((a, b) => a.localeCompare(b)), [view, family]);
  const size = parseFloat(String(commands["font-size"]?.value ?? "")) || 0;
  const sizes = FONT_SIZES.includes(size) || !size ? FONT_SIZES : [...FONT_SIZES, size].sort((a, b) => a - b);
  return (
    <>
      <Select className="office-doc-select office-doc-font" aria-label={t("Schriftart", "Font")} title={t("Schriftart", "Font")} disabled={disabled} value={family} onChange={(event) => run((v) => execute(v, "font-family", event.target.value))}>
        {!family && <option value="">{t("Verschieden", "Mixed")}</option>}
        {fonts.map((font) => (
          <option key={font} value={font} data-font={font}>
            {font}
          </option>
        ))}
      </Select>
      <Select className="office-doc-select office-doc-size" aria-label={t("Schriftgröße", "Font size")} title={t("Schriftgröße", "Font size")} disabled={disabled} value={size ? String(size) : ""} onChange={(event) => run((v) => execute(v, "font-size", `${event.target.value}pt`))}>
        {!size && <option value="">–</option>}
        {sizes.map((n) => (
          <option key={n} value={String(n)}>
            {n.toLocaleString(locale)}
          </option>
        ))}
      </Select>
    </>
  );
}

function Colors({ id, label, none, colors, icon, value, disabled, run }: { id: "text-color" | "highlight-color"; label: string; none: string; colors: { color: string; de: string; en: string }[]; icon: ReactNode; value: unknown; disabled: boolean; run: Run }) {
  const t = useT();
  const current = typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
  return (
    <span className="office-doc-color" ref={(el) => {
        if (current) el?.style.setProperty("--picked", current);
        else el?.style.removeProperty("--picked");
      }}
    >
      <Menu label={label} icon={icon} disabled={disabled} wide>
        <Item onSelect={() => run((v) => execute(v, id, "none"))} checked={!current}>
          {none}
        </Item>
        <div className="office-doc-swatches">
          {colors.map((c) => (
            <Dropdown.Item key={c.color} asChild onSelect={() => run((v) => execute(v, id, c.color))}>
              <button type="button" className="office-doc-swatch" aria-label={t(c.de, c.en)} title={t(c.de, c.en)} data-active={current === c.color || undefined} ref={(el) => el?.style.setProperty("--swatch", c.color)} />
            </Dropdown.Item>
          ))}
        </div>
      </Menu>
    </span>
  );
}

function Align({ value, disabled, run }: { value: string; disabled: boolean; run: Run }) {
  const t = useT();
  const all = [
    ["left", t("Linksbündig", "Align left"), <TextAlignLeft key="l" />],
    ["center", t("Zentriert", "Centre"), <TextAlignCenter key="c" />],
    ["right", t("Rechtsbündig", "Align right"), <TextAlignRight key="r" />],
    ["justify", t("Blocksatz", "Justify"), <TextAlignJustify key="j" />],
  ] as const;
  return (
    <Menu label={t("Ausrichtung", "Alignment")} icon={(all.find(([id]) => id === value) ?? all[0])[2]} disabled={disabled}>
      {all.map(([id, name, icon]) => (
        <Item key={id} icon={icon} checked={id === value} onSelect={() => run((v) => execute(v, "text-align", id))}>
          {name}
        </Item>
      ))}
    </Menu>
  );
}

function Spacing({ value, disabled, run }: { value: number; disabled: boolean; run: Run }) {
  const t = useT();
  const locale = useLocale();
  return (
    <Menu label={t("Zeilenabstand", "Line spacing")} icon={<ArrowsInLineVertical />} disabled={disabled}>
      {LINE_SPACINGS.map((n) => (
        <Item key={n} checked={Math.abs(value - n) < 0.02} onSelect={() => run((v) => execute(v, "line-height", n))}>
          {n.toLocaleString(locale, { minimumFractionDigits: 1 })}
        </Item>
      ))}
    </Menu>
  );
}

function Link({ view, href, disabled, run, asked, label }: { view: DocView | null; href: unknown; disabled: boolean; run: Run; asked: number; label: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [found, setFound] = useState("");
  const before = open ? found : typeof href === "string" ? href : "";
  const look = useCallback(() => {
    const link = (view && linkAround(view)?.href) || "";
    setFound(link);
    setText(link);
  }, [view]);
  // The whole link is meant when the caret only stands in it.
  const change = (v: DocView, target: string | null) => {
    const link = v.core().state.selection.empty ? linkAround(v) : null;
    if (link) v.core().commands.setTextSelection({ from: link.from, to: link.to });
    execute(v, "link", { href: target });
  };
  const input = useRef<HTMLInputElement>(null);
  const show = (next: boolean) => {
    if (next) look();
    setOpen(next);
  };
  const seen = useRef(asked);
  useEffect(() => {
    if (!asked || asked === seen.current) return;
    seen.current = asked;
    look();
    setOpen(true);
  }, [asked, look]);
  const apply = () => {
    const typed = text.trim();
    setOpen(false);
    if (!typed) return;
    const target = /^(https?:|mailto:|tel:|#)/i.test(typed) ? typed : /^[^\s/@]+@[^\s/@]+$/.test(typed) ? `mailto:${typed}` : `https://${typed}`;
    run((v) => {
      const { selection } = v.core().state;
      // Nothing selected: the address itself is the text.
      if (selection.empty && !before) v.core().commands.toggleLink({ href: target, text: typed });
      else change(v, target);
    });
  };
  return (
    <Menu label={label} icon={<LinkSimple />} disabled={disabled} active={!!before} wide open={open} onOpenChange={show}>
      <form
        className="office-doc-link"
        // Typing here is not the menu's quick search.
        onKeyDown={(event) => event.key !== "Escape" && event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          apply();
        }}
      >
        <input ref={input} autoFocus type="text" inputMode="url" value={text} onChange={(event) => setText(event.target.value)} placeholder="https://" aria-label={t("Adresse des Links", "Link address")} />
        <div>
          {before && (
            <>
              {/^(https?:|mailto:|tel:)/i.test(before) && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setOpen(false);
                    window.open(before, "_blank", "noopener,noreferrer");
                  }}
                >
                  {t("Öffnen", "Open")}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setOpen(false);
                  run((v) => change(v, null));
                }}
              >
                {t("Link entfernen", "Remove link")}
              </Button>
            </>
          )}
          <Button size="sm" variant="primary" type="submit" disabled={!view || !text.trim()}>
            {t("Übernehmen", "Apply")}
          </Button>
        </div>
      </form>
    </Menu>
  );
}

function Picture({ view, disabled, run }: { view: DocView | null; disabled: boolean; run: Run }) {
  const t = useT();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <IconButton icon={<ImageIcon />} label={t("Bild einfügen", "Insert a picture")} disabled={disabled} onMouseDown={keepCaret} onClick={() => input.current?.click()} />
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/avif"
        hidden
        aria-hidden
        tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file || !view) return;
          pictureFor(file)
            .then((picture) => run((v) => v.core().commands.setImage(picture)))
            .catch(() => showNotice(t("Dieses Bild lässt sich nicht einfügen.", "This picture cannot be inserted.")));
        }}
      />
    </>
  );
}

function Tables({ commands, disabled, run }: { commands: Commands; disabled: boolean; run: Run }) {
  const t = useT();
  const [size, setSize] = useState({ rows: 0, cols: 0 });
  const inside = commands["table-delete"] && !commands["table-delete"].disabled;
  const item = (id: Id, name: string, icon?: ReactNode, danger = false) => (
    <Item icon={icon} disabled={!!commands[id]?.disabled} danger={danger} onSelect={() => run((v) => execute(v, id))}>
      {name}
    </Item>
  );
  if (inside)
    return (
      <Menu label={t("Tabelle", "Table")} icon={<Table />} active disabled={false}>
        {item("table-add-row-before", t("Zeile darüber", "Row above"), <Plus />)}
        {item("table-add-row-after", t("Zeile darunter", "Row below"), <Plus />)}
        {item("table-add-column-before", t("Spalte links", "Column left"), <Plus />)}
        {item("table-add-column-after", t("Spalte rechts", "Column right"), <Plus />)}
        <Dropdown.Separator className="office-doc-line" />
        {item("table-merge-cells", t("Zellen verbinden", "Merge cells"))}
        {item("table-split-cell", t("Zelle teilen", "Split cell"))}
        {item("table-remove-borders", t("Rahmen entfernen", "Remove borders"))}
        <Dropdown.Separator className="office-doc-line" />
        {item("table-delete-row", t("Zeile löschen", "Delete row"), <Trash />)}
        {item("table-delete-column", t("Spalte löschen", "Delete column"), <Trash />)}
        {item("table-delete", t("Tabelle löschen", "Delete table"), <Trash />, true)}
      </Menu>
    );
  return (
    <Menu label={t("Tabelle einfügen", "Insert a table")} icon={<Table />} disabled={disabled} wide onOpenChange={() => setSize({ rows: 0, cols: 0 })}>
      <div className="office-doc-grid">
        {Array.from({ length: ROWS * COLS }, (_, i) => {
          const rows = Math.floor(i / COLS) + 1,
            cols = (i % COLS) + 1;
          return (
            <Dropdown.Item
              key={i}
              asChild
              onFocus={() => setSize({ rows, cols })}
              onPointerEnter={() => setSize({ rows, cols })}
              onSelect={() => run((v) => execute(v, "table-insert", { rows, cols }))}
            >
              <button type="button" aria-label={t(`${rows} Zeilen, ${cols} Spalten`, `${rows} rows, ${cols} columns`)} data-on={(rows <= size.rows && cols <= size.cols) || undefined} />
            </Dropdown.Item>
          );
        })}
      </div>
      <p className="office-doc-grid-size">{size.rows ? `${size.rows} × ${size.cols}` : t("Größe wählen", "Choose a size")}</p>
    </Menu>
  );
}
