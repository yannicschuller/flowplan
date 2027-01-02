"use client";
// More buttons in the board's style bar: group, ungroup (one level or all
// levels at once, #985), italic and underline, a heading line (#1084),
// bullet and numbered lists, "Mehr" (sizes, an emoji or symbol, the
// typeface, a sticky note's cover, #1084, text-style-tools.tsx, and the
// element's size, #2026), a link
// (web address or an element of this board), tags on notes, "Link zu diesem Element kopieren", cropping pictures, exporting the selection
// and saving it as a template.
// While a text is being edited, headings, lists and links go into the text
// itself.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  Crop,
  DotsThree,
  DownloadSimple,
  LinkSimple,
  ListBullets,
  ListNumbers,
  SelectionAll,
  SelectionSlash,
  SquaresFour,
  Tag,
  TextH,
  TextItalic,
  TextUnderline,
  Copy,
} from "@phosphor-icons/react";
import { CopyButton } from "../confirm-button";
import { useT } from "../i18n";
import { safeHref } from "@/lib/whiteboard-links";
import { sizeOfText, startsWithHeading, type TextSize } from "@/lib/whiteboard-richtext";
import { boardFont, stickyCover, type BoardFont } from "@/lib/whiteboard-text-style";
import type { useTextStyle } from "./text-style-tools";
import { addTag, boardTags, itemTags, removeTag, tagColor } from "@/lib/whiteboard-tags";
import { frameSequence } from "@/lib/whiteboard-frames";
import { elementEntries } from "@/lib/whiteboard-element-menu";
import type { WhiteboardItem } from "@/lib/whiteboard-model";
import { useKeyboardHints } from "@/lib/keyboard-hints";
import { FOCUSABLE, opensKeyboard } from "../dialog-focus";
import { useMenuKeys } from "../menu-keys";
import { BarMenu, useBoardSheet } from "./board-sheet";

type Props = {
  selected: WhiteboardItem[];
  items: WhiteboardItem[];
  canGroup: boolean;
  canUngroup: boolean;
  canUngroupAll: boolean;
  editingText: boolean;
  onGroup: () => void;
  onUngroup: () => void;
  onUngroupAll: () => void;
  set: (props: Partial<WhiteboardItem>) => void;
  onList: (kind: "ul" | "ol") => void;
  onHeading: () => void;
  textStyle: ReturnType<typeof useTextStyle>;
  onTextLink: (href: string) => boolean;
  onTags: (id: string, tags: string[]) => void;
  linkTo: (id: string) => string;
  onCrop: (id: string) => void;
  onExport: () => void;
  onSaveTemplate: () => void;
  // "Größe …" (element-menu.tsx).
  onSize: (id: string) => void;
};
// The menus of the style bar's buttons (arrange, link, tags) open in view:
// below the bar, or above it where there is more room (the bar can sit low
// on the board, below the selection), and within the board's right edge –
// within what is visible of the board when it reaches past the window, as
// an embedded board does. Hung from the bar's edge, not from the button's
// row: a wrapped bar would cover a menu of its first row otherwise. While
// a text is edited, the menu opens on the side of the bar away from the
// text field where it fits there, so the text being formatted stays in
// view (#1084, "Mehr").
// Phones keep theirs below the bar at the top (.wb-layout-dock), unless the
// bar moved down, clear of the selection.
export function fitBarMenu(menu: HTMLElement | null) {
  const anchor = menu?.offsetParent;
  const board = menu?.closest(".whiteboard");
  const bar = menu?.closest(".wb-style-bar");
  if (!menu || !board || !bar || !(anchor instanceof HTMLElement) || (board.classList.contains("wb-layout-dock") && !bar.hasAttribute("data-moved"))) return;
  const margin = 8,
    gap = 6;
  const b = board.getBoundingClientRect(),
    r = bar.getBoundingClientRect(),
    a = anchor.getBoundingClientRect();
  const top = Math.max(b.top, 0) + margin,
    bottom = Math.min(b.bottom, innerHeight) - margin,
    right = Math.min(b.right, innerWidth) - margin;
  const below = bottom - (r.bottom + gap),
    above = r.top - gap - top;
  const field = board.querySelector("textarea.wb-editor")?.getBoundingClientRect();
  const fieldBelow = !!field && field.bottom > r.bottom && field.top >= r.top,
    fieldAbove = !!field && field.top < r.top && field.bottom <= r.bottom;
  const up =
    fieldBelow && menu.offsetHeight <= above
      ? true
      : fieldAbove && menu.offsetHeight <= below
        ? false
        : menu.offsetHeight > below && above > below;
  menu.style.maxHeight = `${Math.max(120, up ? above : below)}px`;
  menu.style.overflowY = "auto";
  if (up) {
    menu.style.top = "auto";
    menu.style.bottom = `${a.bottom - (r.top - gap)}px`;
  } else menu.style.top = `${r.bottom + gap - a.top}px`;
  const left = Math.max(Math.max(b.left, 0) + margin, Math.min(a.left, right - menu.offsetWidth));
  menu.style.left = `${left - a.left}px`;
}
// A popover of the bar (a field, choices): it takes the focus when it opens –
// while a text is being edited, the caret stays there (`takeFocus`) –, Escape
// closes it and goes back to its button, and its keys are not the board's.
// On phones it is a sheet, which looks after all that itself (BarMenu).
export function useBarPopover(shown: boolean, close: () => void, takeFocus = true) {
  const sheet = useBoardSheet();
  const open = shown && !sheet;
  const trigger = useRef<HTMLButtonElement>(null);
  const keys = useMenuKeys<HTMLElement>({ open, close, trigger, autoFocus: false, dismissOnOutside: false });
  const panel = keys.ref;
  const take = useRef(takeFocus);
  useEffect(() => {
    take.current = takeFocus;
  });
  useEffect(() => {
    if (!open || !take.current || panel.current?.contains(document.activeElement)) return;
    // Its first control; of a row of choices the one that is chosen.
    const first = panel.current?.querySelector<HTMLElement>(FOCUSABLE);
    (first?.closest("[role=group]")?.querySelector<HTMLElement>("[aria-pressed=true]") ?? first)?.focus({ preventScroll: true });
  }, [open, panel]);
  const ref = useCallback(
    (node: HTMLElement | null) => {
      panel.current = node;
      fitBarMenu(node);
    },
    [panel],
  );
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    // An open list in it (Select) took the key.
    if (e.defaultPrevented) return;
    keys.onKeyDown(e);
    if (e.key !== "Tab" && !e.ctrlKey && !e.metaKey) e.stopPropagation();
  };
  return { trigger, panel: { ref, onKeyDown } };
}
// Buttons that must not take the focus from the text being edited.
const keep = { onMouseDown: (e: React.MouseEvent) => e.preventDefault() };

export function ItemTools(props: Props) {
  const keyHints = useKeyboardHints();
  const t = useT();
  // These keys are for the text while it is written.
  const typingKey = (label: string, combo: string) => {
    const keys = keyHints.keys(combo);
    return keys ? t(`${label} (beim Schreiben: ${keys})`, `${label} (while typing: ${keys})`) : label;
  };
  const { selected, items } = props;
  const [open, setOpen] = useState<"link" | "tags" | "more" | null>(null);
  const shut = () => setOpen(null);
  const morePopover = useBarPopover(open === "more", shut, !props.editingText);
  const linkPopover = useBarPopover(open === "link", shut, !props.editingText);
  const tagsPopover = useBarPopover(open === "tags", shut);
  const [link, setLink] = useState("");
  const [tag, setTag] = useState("");
  const tagField = useRef<HTMLInputElement>(null);
  const first = selected[0];
  if (!first) return null;
  const single = selected.length === 1 ? first : null;
  const types = new Set(selected.map((i) => i.type));
  const textual = [...types].every((type) => type === "sticky" || type === "text" || type === "shape");
  const frames = frameSequence(items).filter((f) => f.id !== single?.id);
  const tags = single?.type === "sticky" ? itemTags(single) : [];
  const suggestions = boardTags(items)
    .map((e) => e.tag)
    .filter((x) => !tags.some((y) => y.toLocaleLowerCase("de") === x.toLocaleLowerCase("de")))
    .slice(0, 8);
  // The tag or suggestion pressed here goes with its press: the field has the
  // focus then (not after a tap, which would open the keyboard).
  const setTags = (id: string, next: string[]) => {
    props.onTags(id, next);
    if (tagField.current && !opensKeyboard(tagField.current)) tagField.current.focus({ preventScroll: true });
  };
  const applyLink = (value: string) => {
    if (!value.trim()) return;
    const href = safeHref(value.trim()) || safeHref(`https://${value.trim()}`);
    if (!href) return;
    if (!props.onTextLink(href)) props.set({ link: href });
    setOpen(null);
    setLink("");
  };
  return (
    <>
      <span className="wb-sep" />
      {props.canGroup && (
        <button aria-label={t("Gruppieren", "Group||action")} title={t("Gruppieren", "Group||action") + keyHints.suffix("Mod+G")} onClick={props.onGroup}>
          <SquaresFour size={16} />
        </button>
      )}
      {props.canUngroup && (
        <button aria-label={t("Gruppierung aufheben", "Ungroup")} title={t("Gruppierung aufheben", "Ungroup") + keyHints.suffix("Mod+Shift+G")} onClick={props.onUngroup}>
          <SelectionAll size={16} />
        </button>
      )}
      {props.canUngroupAll && (
        <button
          aria-label={t("Alle Gruppen auflösen", "Ungroup all")}
          title={t("Alle Gruppen auflösen – jedes Element einzeln, auch aus verschachtelten Gruppen", "Ungroup all – every element on its own, also from nested groups")}
          onClick={props.onUngroupAll}
        >
          <SelectionSlash size={16} />
        </button>
      )}
      {textual && (
        <>
          <button
            {...keep}
            className={first.italic ? "active" : ""}
            aria-pressed={!!first.italic}
            aria-label={t("Kursiv", "Italic")}
            title={typingKey(t("Kursiv", "Italic"), "Mod+I")}
            onClick={() => props.set({ italic: !first.italic })}
          >
            <TextItalic size={16} />
          </button>
          <button
            {...keep}
            className={first.underline ? "active" : ""}
            aria-pressed={!!first.underline}
            aria-label={t("Unterstrichen", "Underline")}
            title={typingKey(t("Unterstrichen", "Underline"), "Mod+U")}
            onClick={() => props.set({ underline: !first.underline })}
          >
            <TextUnderline size={16} />
          </button>
          <button
            {...keep}
            className={!props.editingText && startsWithHeading(first.text) ? "active" : ""}
            aria-pressed={props.editingText ? undefined : startsWithHeading(first.text)}
            aria-label={t("Überschrift", "Heading")}
            title={
              props.editingText
                ? t("Überschrift für diese Zeile (oder „# “ am Zeilenanfang)", "Heading for this line (or “# ” at the start of a line)")
                : t("Erste Zeile als Überschrift", "First line as heading")
            }
            onClick={props.onHeading}
          >
            <TextH size={16} />
          </button>
          <button {...keep} aria-label={t("Aufzählung", "Bulleted list")} title={t("Aufzählung", "Bulleted list")} onClick={() => props.onList("ul")}>
            <ListBullets size={16} />
          </button>
          <button {...keep} aria-label={t("Nummerierte Liste", "Numbered list")} title={t("Nummerierte Liste", "Numbered list")} onClick={() => props.onList("ol")}>
            <ListNumbers size={16} />
          </button>
          <span className="wb-arrange">
            <button
              {...keep}
              ref={morePopover.trigger}
              aria-label={t("Mehr", "More")}
              title={t("Mehr", "More")}
              aria-expanded={open === "more"}
              onClick={() => setOpen(open === "more" ? null : "more")}
            >
              <DotsThree size={16} weight="bold" />
            </button>
            {open === "more" && <MoreMenu {...props} panel={morePopover.panel} close={shut} />}
          </span>
        </>
      )}
      {single && single.type !== "comment" && (
        <span className="wb-arrange">
          <button
            {...keep}
            ref={linkPopover.trigger}
            className={single.link ? "active" : ""}
            aria-label={t("Link", "Link")}
            aria-expanded={open === "link"}
            title={props.editingText ? t("Link in den Text einfügen", "Insert a link into the text") : t("Link auf dem Element", "Link on the element")}
            onClick={() => {
              setLink(props.editingText ? "" : single.link || "");
              setOpen(open === "link" ? null : "link");
            }}
          >
            <LinkSimple size={16} />
          </button>
          {open === "link" && (
            <BarMenu panel={linkPopover.panel} className="wb-link-menu" label={t("Link", "Link")} keepFocus={props.editingText} onClose={shut}>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  applyLink(link);
                }}
              >
                <input
                  value={link}
                  autoFocus={!props.editingText}
                  onChange={(e) => setLink(e.target.value)}
                  onKeyDown={(e) => {
                    // Escape is the popover's.
                    if (e.key !== "Escape") e.stopPropagation();
                  }}
                  placeholder={t("https://… oder Element-Link", "https://… or element link")}
                  aria-label={t("Link-Adresse", "Link address")}
                />
                <button className="button compact primary">{t("Setzen", "Set")}</button>
              </form>
              {frames.length > 0 && (
                <>
                  <small>{t("Zu einem Rahmen springen", "Jump to a frame")}</small>
                  {frames.slice(0, 12).map((f) => (
                    <button key={f.id} {...keep} onClick={() => applyLink(`#item=${f.id}`)}>
                      {f.text || t("Rahmen", "Frame")}
                    </button>
                  ))}
                </>
              )}
              {single.link && !props.editingText && (
                <button
                  onClick={() => {
                    props.set({ link: undefined });
                    setOpen(null);
                  }}
                >
                  {t("Link entfernen", "Remove link")}
                </button>
              )}
            </BarMenu>
          )}
        </span>
      )}
      {single?.type === "sticky" && (
        <span className="wb-arrange">
          <button ref={tagsPopover.trigger} className={tags.length ? "active" : ""} aria-label={t("Tags", "Tags")} aria-expanded={open === "tags"} title={t("Tags", "Tags")} onClick={() => setOpen(open === "tags" ? null : "tags")}>
            <Tag size={16} />
          </button>
          {open === "tags" && (
            <BarMenu panel={tagsPopover.panel} className="wb-tags-menu" label={t("Tags", "Tags")} onClose={shut}>
              {tags.length > 0 && (
                <span className="wb-tags-edit">
                  {tags.map((x) => {
                    const [bg, fg] = tagColor(x);
                    return (
                      <button
                        key={x}
                        className="wb-tag"
                        style={{ background: bg, color: fg }}
                        aria-label={t(`Tag „${x}“ entfernen`, `Remove tag “${x}”`)}
                        onClick={() => setTags(single.id, removeTag(tags, x))}
                      >
                        {x} ×
                      </button>
                    );
                  })}
                </span>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (tag.trim()) props.onTags(single.id, addTag(tags, tag));
                  setTag("");
                }}
              >
                <input
                  ref={tagField}
                  value={tag}
                  autoFocus
                  maxLength={40}
                  onChange={(e) => setTag(e.target.value)}
                  onKeyDown={(e) => {
                    // Escape is the popover's.
                    if (e.key !== "Escape") e.stopPropagation();
                  }}
                  placeholder={t("Neuer Tag", "New tag")}
                  aria-label={t("Neuer Tag", "New tag")}
                />
                <button className="button compact primary">{t("Hinzufügen", "Add")}</button>
              </form>
              {suggestions.length > 0 && (
                <span className="wb-tags-edit">
                  {suggestions.map((x) => (
                    <button key={x} className="wb-tag suggestion" onClick={() => setTags(single.id, addTag(tags, x))}>
                      + {x}
                    </button>
                  ))}
                </span>
              )}
            </BarMenu>
          )}
        </span>
      )}
      {single && (
        <CopyButton key={single.id} label={t("Link zu diesem Element kopieren", "Copy link to this element")} icon={<Copy size={16} />} value={() => props.linkTo(single.id)} />
      )}
      {single?.type === "image" && (
        <button aria-label={t("Zuschneiden", "Crop")} title={t("Zuschneiden", "Crop")} className={single.crop ? "active" : ""} onClick={() => props.onCrop(single.id)}>
          <Crop size={16} />
        </button>
      )}
      <button aria-label={t("Auswahl exportieren", "Export selection")} title={t("Auswahl exportieren (PNG, SVG, PDF)", "Export selection (PNG, SVG, PDF)")} onClick={props.onExport}>
        <DownloadSimple size={16} />
      </button>
      <button aria-label={t("Auswahl als Vorlage speichern", "Save selection as template")} title={t("Auswahl als Vorlage speichern", "Save selection as template")} onClick={props.onSaveTemplate}>
        <SquaresFour size={16} weight="duotone" />
      </button>
    </>
  );
}

// "Mehr" (#1084): sizes, an emoji or symbol, the typeface, a note's cover,
// the element's size (#2026).
// Every choice closes it, as a menu does: left open, it stayed over the
// board – over the text being written – after a size or a typeface.
function MoreMenu(props: Props & { panel: ReturnType<typeof useBarPopover>["panel"]; close: () => void }) {
  const t = useT();
  const { textStyle, selected } = props;
  const first = selected[0];
  const single = selected.length === 1 ? first : null;
  const font = boardFont(first);
  // While writing, a size goes on the selected words: nothing to mark then.
  const textSize = props.editingText ? undefined : sizeOfText(first.text || "");
  const sizes: [TextSize | null, string][] = [
    ["s", t("Klein", "Small")],
    [null, t("Normal", "Normal")],
    ["l", t("Groß", "Large")],
    ["xl", t("Sehr groß", "Extra large")],
  ];
  const fonts: [BoardFont | null, string][] = [
    [null, t("Standard", "Standard")],
    ["serif", t("Serif", "Serif")],
    ["mono", t("Mono", "Mono")],
    ["patrick", t("Handschrift", "Handwriting")],
  ];
  const cover = single?.type === "sticky" && !single.locked ? single : null;
  const fileInput = useRef<HTMLInputElement>(null);
  return (
    <BarMenu panel={props.panel} className="wb-more-menu" label={t("Mehr", "More")} keepFocus={props.editingText} onClose={props.close}>
      <small>{props.editingText ? t("Größe der Auswahl", "Size of the selection") : t("Textgröße", "Text size")}</small>
      <span className="wb-arrange-row" role="group" aria-label={t("Textgröße", "Text size")}>
        {sizes.map(([size, label]) => (
          <button
            key={size || "m"}
            {...keep}
            className={`wb-size-choice wb-size-choice-${size || "m"}${textSize === size ? " active" : ""}`}
            aria-pressed={props.editingText ? undefined : textSize === size}
            onClick={() => {
              textStyle.onSize(size);
              props.close();
            }}
          >
            {label}
          </button>
        ))}
      </span>
      <small>{t("Schrift", "Font")}</small>
      <span className="wb-arrange-row" role="group" aria-label={t("Schrift", "Font")}>
        {fonts.map(([value, label]) => (
          <button
            key={value || "standard"}
            {...keep}
            className={`wb-font-choice${value ? ` wb-font-${value}` : ""}${font === value ? " active" : ""}`}
            aria-pressed={font === value}
            onClick={() => {
              textStyle.onFont(value);
              props.close();
            }}
          >
            {label}
          </button>
        ))}
      </span>
      <button
        {...keep}
        onClick={() => {
          props.close();
          textStyle.openSymbols();
        }}
      >
        {t("Emoji oder Symbol einfügen …", "Insert emoji or icon …")}
      </button>
      {cover && (
        <>
          <small>{t("Titelbild", "Cover")}</small>
          <button onClick={() => fileInput.current?.click()}>
            {stickyCover(cover) ? t("Titelbild ersetzen …", "Replace cover …") : t("Titelbild hochladen …", "Upload cover …")}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            hidden
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void textStyle.uploadCover(cover.id, file);
              props.close();
            }}
          />
          <button
            onClick={() => {
              props.close();
              textStyle.searchCover(cover.id);
            }}
          >
            {t("Titelbild suchen …", "Search a cover …")}
          </button>
          {stickyCover(cover) && (
            <button
              onClick={() => {
                textStyle.removeCover(cover.id);
                props.close();
              }}
            >
              {t("Titelbild entfernen", "Remove cover")}
            </button>
          )}
        </>
      )}
      {single && elementEntries(single).includes("size") && (
        <button
          {...keep}
          className="wb-element-entry"
          onClick={() => {
            props.close();
            props.onSize(single.id);
          }}
        >
          {t("Größe …", "Size …")}
        </button>
      )}
    </BarMenu>
  );
}
