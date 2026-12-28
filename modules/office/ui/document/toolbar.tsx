"use client";
// The toolbar of text documents (modules/office/ui/tools.tsx). Every button
// shows what the library says about the caret's place (`commands`).
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowCounterClockwise,
  ArrowClockwise,
  ArrowsInLineVertical,
  ChatCircle,
  Chats,
  HighlighterCircle,
  Image as ImageIcon,
  LinkSimple,
  ListBullets,
  ListNumbers,
  MagnifyingGlass,
  Paragraph,
  PencilLine,
  Plus,
  Ruler,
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
  TextStrikethrough,
  TextT,
  TextTSlash,
  TextUnderline,
  Trash,
  TreeStructure,
} from "@phosphor-icons/react";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { Button, CountBadge } from "@/modules/ui/ui/ui-kit";
import { showNotice } from "@/modules/ui/ui/ui";
import { FONT_SIZES, FONTS, HIGHLIGHTS, LINE_SPACINGS, orderedStyles, styleName, TEXT_COLORS } from "@/modules/office/office-doc-format";
import { SizeGrid, Swatches, Tinted } from "../tool-colours";
import { IN_MORE, Item, Line, Tool, ToolBar, ToolMenu, ToolSelect, type ToolGroup } from "../tools";
import type { Commands, DocView } from "./core";
import { InsertMenu, NoteDialog } from "./insert-menu";
import { insertNote } from "./notes";
import { linkAround } from "./link";
import type { Run } from "./run";
import { shortcut } from "./keys";
import { PageDialog } from "./page-dialog";
import { pictureFor } from "./picture";

export type ToolbarAsk = "link";
type Id = Parameters<DocView["ui"]["toolbar"]["execute"]>[0];
// Those that need nothing more said.
type Plain = Exclude<Id, "font-size" | "font-family" | "text-color" | "highlight-color" | "link" | "text-align" | "line-height" | "linked-style" | "zoom" | "document-mode" | "table-insert">;
const isText = <T,>(value: T): value is T & string => typeof value === "string";
// The tools bring the focus back to the text themselves (run()).
const WAY = {};

export function Toolbar({
  view,
  commands,
  readOnly,
  run,
  asked,
  review,
  outline,
  find,
  comment,
}: {
  view: DocView | null;
  commands: Commands;
  readOnly: boolean;
  run: Run;
  asked: { what: ToolbarAsk; at: number } | null;
  review: { open: boolean; total: number; toggle: () => void };
  outline: { open: boolean; toggle: () => void };
  find: () => void;
  comment: () => void;
}) {
  const t = useT();
  // What outlives the menu it was chosen in.
  const [paging, setPaging] = useState(false);
  const [noting, setNoting] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const ctrl = t("Strg", "Ctrl");
  const keys = (key: string) => shortcut(key, ctrl);
  const off = (id: Id) => !view || !!commands[id]?.disabled;
  const tool = (id: Plain, label: string, icon: ReactNode, more: { toggle?: boolean; keys?: string } = {}) => (
    <Tool icon={icon} label={label} keys={more.keys} disabled={off(id)} pressed={more.toggle ? !!commands[id]?.active : undefined} onPress={() => run((v) => v.ui.toolbar.execute(id))} />
  );
  const around: ToolGroup[] = [
    {
      id: "outline",
      rank: 3,
      side: "end",
      tools: <Tool icon={<TreeStructure />} label={t("Gliederung", "Outline")} disabled={!view} pressed={outline.open} onPress={outline.toggle} />,
    },
    {
      id: "find",
      rank: 4,
      side: "end",
      tools: <Tool icon={<MagnifyingGlass />} label={readOnly ? t("Suchen", "Find") : t("Suchen und ersetzen", "Find and replace")} keys={keys("F")} disabled={!view} onPress={find} />,
    },
    {
      id: "review",
      rank: 1,
      side: "end",
      tools: (
        <Tool
          icon={<Chats />}
          label={t("Kommentare und Änderungen", "Comments and changes")}
          badge={review.total > 0 && <CountBadge count={review.total} emphasis />}
          disabled={!view}
          pressed={review.open}
          onPress={review.toggle}
        />
      ),
    },
  ];
  if (readOnly) return <ToolBar label={t("Werkzeuge", "Tools")} way={WAY} groups={around} />;
  const suggesting = commands["document-mode"]?.value === "suggesting";
  const groups: ToolGroup[] = [
    {
      id: "undo",
      rank: 1,
      tools: (
        <>
          {tool("undo", t("Rückgängig", "Undo"), <ArrowCounterClockwise />, { keys: keys("Z") })}
          {tool("redo", t("Wiederholen", "Redo"), <ArrowClockwise />, { keys: keys(t("Umschalt+Z", "Shift+Z")) })}
        </>
      ),
    },
    { id: "style", rank: 2, tools: <Style view={view} value={commands["linked-style"]?.value} disabled={off("linked-style")} run={run} /> },
    { id: "font", rank: 10, tools: <Font view={view} value={commands["font-family"]?.value} disabled={off("font-family")} run={run} /> },
    { id: "size", rank: 8, tools: <Size value={commands["font-size"]?.value} disabled={off("font-size")} run={run} /> },
    // Ctrl+K opens the link, so this never leaves the bar.
    {
      id: "letters",
      rank: 0,
      tools: (
        <>
          {tool("bold", t("Fett", "Bold"), <TextB />, { toggle: true, keys: keys("B") })}
          {tool("italic", t("Kursiv", "Italic"), <TextItalic />, { toggle: true, keys: keys("I") })}
          {tool("underline", t("Unterstrichen", "Underline"), <TextUnderline />, { toggle: true, keys: keys("U") })}
          <Link view={view} href={commands.link?.value} disabled={off("link")} run={run} asked={asked?.what === "link" ? asked.at : 0} keys={keys("K")} />
        </>
      ),
    },
    {
      id: "colours",
      rank: 6,
      tools: (
        <>
          <Colours
            id="text-color"
            label={t("Textfarbe", "Text colour")}
            none={t("Automatisch", "Automatic")}
            colours={TEXT_COLORS}
            icon={<TextAUnderline />}
            value={commands["text-color"]?.value}
            disabled={off("text-color")}
            run={run}
          />
          <Colours
            id="highlight-color"
            label={t("Hervorheben", "Highlight")}
            none={t("Keine Farbe", "No colour")}
            colours={HIGHLIGHTS}
            icon={<HighlighterCircle />}
            value={commands["highlight-color"]?.value}
            disabled={off("highlight-color")}
            run={run}
          />
        </>
      ),
    },
    {
      id: "paragraph",
      rank: 5,
      tools: (
        <>
          <Align value={String(commands["text-align"]?.value ?? "left")} disabled={off("text-align")} run={run} />
          {tool("bullet-list", t("Aufzählung", "Bulleted list"), <ListBullets />, { toggle: true })}
          {tool("numbered-list", t("Nummerierte Liste", "Numbered list"), <ListNumbers />, { toggle: true })}
        </>
      ),
    },
    {
      id: "insert",
      rank: 7,
      tools: (
        <>
          <Tool icon={<ImageIcon />} label={t("Bild einfügen", "Insert a picture")} disabled={off("image")} onPress={() => files.current?.click()} />
          <Tables commands={commands} disabled={off("table-insert") && off("table-delete")} run={run} />
          <InsertMenu view={view} run={run} breakKeys={keys("↵")} write={() => setNoting(true)} />
        </>
      ),
    },
    {
      id: "more-letters",
      rank: IN_MORE,
      tools: (
        <>
          {tool("strikethrough", t("Durchgestrichen", "Strikethrough"), <TextStrikethrough />, { toggle: true })}
          {tool("clear-formatting", t("Formatierung löschen", "Clear formatting"), <TextTSlash />)}
        </>
      ),
    },
    {
      id: "more-paragraph",
      rank: IN_MORE,
      tools: (
        <>
          {tool("indent-decrease", t("Einzug verkleinern", "Decrease indent"), <TextOutdent />)}
          {tool("indent-increase", t("Einzug vergrößern", "Increase indent"), <TextIndent />)}
          <Spacing value={Number(commands["line-height"]?.value)} disabled={off("line-height")} run={run} />
        </>
      ),
    },
    {
      id: "more-document",
      rank: IN_MORE,
      tools: (
        <>
          <Tool icon={<Ruler />} label={t("Seite einrichten", "Page setup")} disabled={!view} onPress={() => setPaging(true)} />
          <Tool icon={<ChatCircle />} label={t("Auswahl kommentieren", "Comment on the selection")} disabled={!view} onPress={comment} />
          <Tool
            icon={<PencilLine />}
            label={t("Änderungen verfolgen", "Track changes")}
            disabled={!view}
            pressed={suggesting}
            onPress={() => {
              view?.ui.document.setMode(suggesting ? "editing" : "suggesting");
              view?.core().view.focus();
            }}
          />
        </>
      ),
    },
    ...around,
  ];
  return (
    <>
      <ToolBar label={t("Formatierung", "Formatting")} way={WAY} groups={groups} />
      <input
        ref={files}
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
      {view && paging && <PageDialog view={view} run={run} onClose={() => setPaging(false)} />}
      {view && noting && <NoteDialog view={view} onClose={() => setNoting(false)} insert={(text) => run((v) => insertNote(v, text), false)} />}
    </>
  );
}

function Style({ view, value, disabled, run }: { view: DocView | null; value: unknown; disabled: boolean; run: Run }) {
  const t = useT();
  const styles = useMemo(() => orderedStyles(view?.core().converter?.linkedStyles ?? []), [view]);
  const known = styles.some((style) => style.id === value) ? String(value) : (styles.find((style) => style.id === "Normal")?.id ?? "");
  return (
    <ToolSelect
      label={t("Absatzformat", "Paragraph style")}
      icon={<Paragraph />}
      width="w-32 max-phone:w-28"
      disabled={disabled || !styles.length}
      value={known}
      choices={styles.map((style) => ({ value: style.id, name: styleName(style, t) }))}
      onChange={(id) => {
        const style = styles.find((s) => s.id === id);
        if (style) run((v) => v.ui.toolbar.execute("linked-style", style));
      }}
    />
  );
}

function Font({ view, value, disabled, run }: { view: DocView | null; value: unknown; disabled: boolean; run: Run }) {
  const t = useT();
  const family = String(value ?? "")
    .split(",")[0]
    .replace(/["']/g, "")
    .trim();
  const fonts = useMemo(() => [...new Set([...FONTS, ...(view?.ui.fonts.getOptions().map((f) => f.label) ?? []), ...(family ? [family] : [])])].sort((a, b) => a.localeCompare(b)), [view, family]);
  return (
    <ToolSelect
      label={t("Schriftart", "Font")}
      icon={<TextT />}
      width="w-32"
      disabled={disabled}
      value={family}
      unset={t("Verschieden", "Mixed")}
      choices={fonts.map((font) => ({ value: font, name: font, font }))}
      onChange={(font) => run((v) => v.ui.toolbar.execute("font-family", font))}
    />
  );
}

function Size({ value, disabled, run }: { value: unknown; disabled: boolean; run: Run }) {
  const t = useT();
  const locale = useLocale();
  const size = parseFloat(String(value ?? "")) || 0;
  const sizes = FONT_SIZES.includes(size) || !size ? FONT_SIZES : [...FONT_SIZES, size].sort((a, b) => a - b);
  return (
    <ToolSelect
      label={t("Schriftgröße", "Font size")}
      icon={<TextAa />}
      width="w-16"
      disabled={disabled}
      value={size ? String(size) : ""}
      unset="–"
      choices={sizes.map((n) => ({ value: String(n), name: n.toLocaleString(locale) }))}
      onChange={(n) => run((v) => v.ui.toolbar.execute("font-size", `${n}pt`))}
    />
  );
}

function Colours({
  id,
  label,
  none,
  colours,
  icon,
  value,
  disabled,
  run,
}: {
  id: "text-color" | "highlight-color";
  label: string;
  none: string;
  colours: { color: string; de: string; en: string }[];
  icon: ReactNode;
  value: unknown;
  disabled: boolean;
  run: Run;
}) {
  const t = useT();
  const current = isText(value) && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
  return (
    <ToolMenu label={label} icon={<Tinted colour={current} icon={icon} />} disabled={disabled}>
      <Item onSelect={() => run((v) => v.ui.toolbar.execute(id, "none"))} checked={!current}>
        {none}
      </Item>
      <Swatches few label={label} colours={colours.map((c) => ({ colour: c.color, name: t(c.de, c.en) }))} value={current} onPick={(colour) => run((v) => v.ui.toolbar.execute(id, colour))} />
    </ToolMenu>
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
    <ToolMenu label={t("Ausrichtung", "Alignment")} icon={(all.find(([id]) => id === value) ?? all[0])[2]} disabled={disabled}>
      {all.map(([id, name, icon]) => (
        <Item key={id} icon={icon} checked={id === value} onSelect={() => run((v) => v.ui.toolbar.execute("text-align", id))}>
          {name}
        </Item>
      ))}
    </ToolMenu>
  );
}

function Spacing({ value, disabled, run }: { value: number; disabled: boolean; run: Run }) {
  const t = useT();
  const locale = useLocale();
  return (
    <ToolMenu label={t("Zeilenabstand", "Line spacing")} icon={<ArrowsInLineVertical />} disabled={disabled}>
      {LINE_SPACINGS.map((n) => (
        <Item key={n} checked={Math.abs(value - n) < 0.02} onSelect={() => run((v) => v.ui.toolbar.execute("line-height", n))}>
          {n.toLocaleString(locale, { minimumFractionDigits: 1 })}
        </Item>
      ))}
    </ToolMenu>
  );
}

function Link({ view, href, disabled, run, asked, keys }: { view: DocView | null; href: unknown; disabled: boolean; run: Run; asked: number; keys: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [found, setFound] = useState("");
  const before = open ? found : isText(href) ? href : "";
  const look = useCallback(() => {
    const link = (view && linkAround(view)?.href) || "";
    setFound(link);
    setText(link);
  }, [view]);
  // The whole link is meant when the caret only stands in it.
  const change = (v: DocView, target: string | null) => {
    const link = v.core().state.selection.empty ? linkAround(v) : null;
    if (link) v.core().commands.setTextSelection({ from: link.from, to: link.to });
    v.ui.toolbar.execute("link", { href: target });
  };
  const input = useRef<HTMLInputElement>(null);
  const show = (next: boolean) => {
    if (next) look();
    setOpen(next);
  };
  // Asked for with the keys.
  const [seen, setSeen] = useState(asked);
  if (asked && asked !== seen) {
    setSeen(asked);
    look();
    setOpen(true);
  }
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
    <ToolMenu label={t("Link", "Link")} keys={keys} icon={<LinkSimple />} caret={false} disabled={disabled} active={!!before} open={open} onOpenChange={show}>
      <form
        className="display-grid w-75 gap-2 p-2 max-phone:w-auto"
        // Typing here is not the menu's quick search.
        onKeyDown={(event) => event.key !== "Escape" && event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          apply();
        }}
      >
        <input
          ref={input}
          autoFocus
          type="text"
          inputMode="url"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="https://"
          aria-label={t("Adresse des Links", "Link address")}
        />
        <div className="flex justify-end gap-1">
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
    </ToolMenu>
  );
}

function Tables({ commands, disabled, run }: { commands: Commands; disabled: boolean; run: Run }) {
  const t = useT();
  const inside = commands["table-delete"] && !commands["table-delete"].disabled;
  const item = (id: Plain, name: string, icon?: ReactNode, danger = false) => (
    <Item icon={icon} disabled={!!commands[id]?.disabled} danger={danger} onSelect={() => run((v) => v.ui.toolbar.execute(id))}>
      {name}
    </Item>
  );
  if (inside)
    return (
      <ToolMenu label={t("Tabelle", "Table")} icon={<Table />} active>
        {item("table-add-row-before", t("Zeile darüber", "Row above"), <Plus />)}
        {item("table-add-row-after", t("Zeile darunter", "Row below"), <Plus />)}
        {item("table-add-column-before", t("Spalte links", "Column left"), <Plus />)}
        {item("table-add-column-after", t("Spalte rechts", "Column right"), <Plus />)}
        <Line />
        {item("table-merge-cells", t("Zellen verbinden", "Merge cells"))}
        {item("table-split-cell", t("Zelle teilen", "Split cell"))}
        {item("table-remove-borders", t("Rahmen entfernen", "Remove borders"))}
        <Line />
        {item("table-delete-row", t("Zeile löschen", "Delete row"), <Trash />)}
        {item("table-delete-column", t("Spalte löschen", "Delete column"), <Trash />)}
        {item("table-delete", t("Tabelle löschen", "Delete table"), <Trash />, true)}
      </ToolMenu>
    );
  return (
    <ToolMenu label={t("Tabelle einfügen", "Insert a table")} icon={<Table />} disabled={disabled}>
      <SizeGrid onPick={(rows, cols) => run((v) => v.ui.toolbar.execute("table-insert", { rows, cols }))} />
    </ToolMenu>
  );
}
