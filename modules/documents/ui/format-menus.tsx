"use client";
// The alignment and block style menus of the formatting toolbar (#278): the
// button shows what the text at the caret is now (its alignment icon,
// "Aa" for text or "H1" …, #293), the menu the choices with their shortcuts. Radix menus
// as the toolbar's colour menu: arrow keys, Enter, Escape, screen readers
// hear "menu" and the checked entry. Used by the app's toolbar
// (modules/screens/ui/editor.tsx) and the one of shared pages
// (modules/publishing/ui/shared-editor.tsx).
import { z } from "zod";
import { Fragment, useRef, useState, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent, type ReactElement, type ReactNode } from "react";
import { turnIntoText } from "@/modules/documents/block-turn";
import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import {
  CaretDown,
  Check,
  CheckSquare,
  DotsThree,
  ListBullets,
  ListDashes,
  ListNumbers,
  TextAlignCenter,
  TextAlignJustify,
  TextAlignLeft,
  TextAlignRight,
  TextHFour,
  TextHOne,
  TextHThree,
  TextHTwo,
  TextT,
} from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { useKeyboardHints } from "@/modules/ui/keyboard-hints";
import { wasTap } from "@/modules/ui/touch-press";
import {
  ALIGNMENTS,
  ALIGN_SHORTCUTS,
  BLOCK_STYLES,
  LIST_KINDS,
  LIST_SHORTCUTS,
  alignmentAt,
  blockStyleAt,
  blockStyleShort,
  blockStyleShortcut,
  listKindAt,
  type Alignment,
  type BlockStyle,
  type ListKind,
} from "@/modules/documents/toolbar-format";

const ALIGN_ICONS = {
  left: <TextAlignLeft />,
  center: <TextAlignCenter />,
  right: <TextAlignRight />,
  justify: <TextAlignJustify />,
} satisfies Record<Alignment, ReactNode>;
const STYLE_ICONS = {
  paragraph: <TextT />,
  1: <TextHOne />,
  2: <TextHTwo />,
  3: <TextHThree />,
  4: <TextHFour />,
} satisfies Record<BlockStyle, ReactNode>;

// A menu of the toolbar that a finger opens with a tap only (#784). Radix
// opens its menus on pointerdown – for a mouse what a menu should do, for a
// finger it meant that a swipe through the toolbar that scrolls on a phone,
// started on the colour, alignment or text style button, opened that menu
// instead of scrolling. A touch or pen press now leaves the menu closed
// (its pointerdown default prevented, which Radix respects), and the click
// that follows a tap opens it – unless the finger moved or the bar scrolled
// under it (modules/ui/touch-press.ts `wasTap`); a swipe that scrolls gets no
// click at all. A mouse (pointerdown) and the keys (Enter, Space, ↓) open it
// as before; `onOpen` runs however it opens.
export function ToolbarDropdown({ trigger, onOpen, children }: { trigger: ReactElement; onOpen?: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const press = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const change = (next: boolean) => {
    if (next) onOpen?.();
    setOpen(next);
  };
  return (
    <Dropdown.Root open={open} onOpenChange={change}>
      <Dropdown.Trigger
        asChild
        onPointerDown={(event: ReactPointerEvent<HTMLElement>) => {
          press.current = null;
          if (event.pointerType === "mouse" || event.button !== 0) return;
          event.preventDefault();
          const box = event.currentTarget.getBoundingClientRect();
          press.current = { x: event.clientX, y: event.clientY, left: box.left, top: box.top };
        }}
        onPointerCancel={() => {
          press.current = null;
        }}
        onClick={(event: ReactMouseEvent<HTMLElement>) => {
          const p = press.current;
          press.current = null;
          // A mouse or the keys: Radix has opened it already.
          if (!p || open) return;
          const box = event.currentTarget.getBoundingClientRect();
          if (wasTap({ dx: event.clientX - p.x, dy: event.clientY - p.y }, { dx: box.left - p.left, dy: box.top - p.top })) change(true);
        }}
      >
        {trigger}
      </Dropdown.Trigger>
      {children}
    </Dropdown.Root>
  );
}

// One menu of the toolbar: a button with the current value and a caret,
// radio entries with icon, name and shortcut.
function FormatMenu<V extends string>({
  editor,
  label,
  current,
  trigger,
  className,
  entries,
  visibleText,
  onChoose,
  row,
}: {
  // Inside another menu ("Mehr" on phones): the choices as one row of icons.
  row?: boolean;
  editor: Editor | null;
  label: string;
  current: V | null;
  trigger: ReactNode;
  className: string;
  entries: { value: V; label: string; icon: ReactNode; shortcut?: string; disabled?: boolean }[];
  /** The text the button shows, if any (not an icon). */
  visibleText?: string;
  onChoose: (value: V, selection: { from: number; to: number } | null) => void;
}) {
  const hints = useKeyboardHints();
  // The menu takes the focus; the choice applies to the text that was
  // selected when it opened (on phones the selection may be gone by then).
  const selection = useRef<{ from: number; to: number } | null>(null);
  const currentEntry = entries.find((entry) => entry.value === current);
  const name = currentEntry ? `${label}: ${currentEntry.label}` : label;
  // A text on the button ("H2") must be part of its accessible name
  // (WCAG 2.5.3, label in name), so voice control finds it by what it shows.
  const accessible = visibleText && !name.includes(visibleText) ? `${visibleText} – ${name}` : name;
  if (row)
    return (
      <Dropdown.RadioGroup value={current ?? ""} className="toolbar-more-row" aria-label={label}>
        {entries.map((entry) => (
          <Dropdown.RadioItem
            key={entry.value}
            value={entry.value}
            disabled={entry.disabled}
            className="dropdown-item toolbar-more-choice"
            aria-label={entry.label}
            title={entry.label}
            onSelect={() => onChoose(entry.value, editor ? { from: editor.state.selection.from, to: editor.state.selection.to } : null)}
          >
            {entry.icon}
          </Dropdown.RadioItem>
        ))}
      </Dropdown.RadioGroup>
    );
  return (
    <ToolbarDropdown
      onOpen={() => {
        if (editor) {
          const { from, to } = editor.state.selection;
          selection.current = { from, to };
        }
      }}
      trigger={
        <button type="button" className={`toolbar-menu-button ${className}`} title={name} aria-label={accessible} disabled={!editor?.isEditable}>
          {trigger}
          <CaretDown className="toolbar-menu-caret" weight="bold" aria-hidden />
        </button>
      }
    >
      <Dropdown.Portal>
        <MenuContent
          collisionPadding={safeCollisionPadding()}
          className="dropdown toolbar-format-menu"
          sideOffset={6}
          align="start"
          aria-label={label}
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <Dropdown.RadioGroup value={current ?? ""}>
            {entries.map((entry) => {
              const keys = entry.shortcut ? hints.keys(entry.shortcut) : "";
              return (
                <Dropdown.RadioItem
                  key={entry.value}
                  value={entry.value}
                  disabled={entry.disabled}
                  className="dropdown-item toolbar-format-item"
                  aria-keyshortcuts={entry.shortcut ? entry.shortcut.replace(/Mod/g, hints.mac ? "Meta" : "Control") : undefined}
                  onSelect={() => onChoose(entry.value, selection.current)}
                >
                  {entry.icon}
                  <span>{entry.label}</span>
                  {keys && (
                    <kbd className="block-menu-shortcut flex-none ms-auto p-[0] [border:0] [background:none] text-muted-foreground whitespace-nowrap" aria-hidden>
                      {keys}
                    </kbd>
                  )}
                  <Dropdown.ItemIndicator className="toolbar-format-check">
                    <Check size={14} aria-hidden />
                  </Dropdown.ItemIndicator>
                </Dropdown.RadioItem>
              );
            })}
          </Dropdown.RadioGroup>
        </MenuContent>
      </Dropdown.Portal>
    </ToolbarDropdown>
  );
}

// Back to the text, the remembered selection restored.
const chainAt = (editor: Editor, selection: { from: number; to: number } | null) => {
  const chain = editor.chain().focus();
  if (!selection) return chain;
  const size = editor.state.doc.content.size;
  return chain.setTextSelection({ from: Math.min(selection.from, size), to: Math.min(selection.to, size) });
};

export function AlignMenu({ editor, row }: { editor: Editor | null; row?: boolean }) {
  const t = useT();
  const current = useEditorState({ editor, selector: ({ editor: e }) => (e ? alignmentAt(e.state) : null) }) ?? null;
  const names = {
    left: t("Linksbündig", "Align left"),
    center: t("Zentriert", "Centred"),
    right: t("Rechtsbündig", "Align right"),
    justify: t("Blocksatz", "Justified"),
  } satisfies Record<Alignment, string>;
  return (
    <FormatMenu<Alignment>
      row={row}
      editor={editor}
      label={t("Ausrichtung", "Alignment")}
      current={current}
      className="toolbar-align-menu"
      trigger={ALIGN_ICONS[current ?? "left"]}
      entries={ALIGNMENTS.map((value) => ({ value, label: names[value], icon: ALIGN_ICONS[value], shortcut: ALIGN_SHORTCUTS[value], disabled: current === null }))}
      onChoose={(value, selection) => {
        if (!editor) return;
        // Left is no alignment of its own: the default, also in RTL text.
        const chain = chainAt(editor, selection);
        (value === "left" ? chain.unsetTextAlign() : chain.setTextAlign(value)).run();
      }}
    />
  );
}

export function HeadingMenu({ editor, row }: { editor: Editor | null; row?: boolean }) {
  const t = useT();
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      e
        ? {
            current: blockStyleAt(e.state),
            // A list item's first line stays text: headings are not allowed there.
            heading: e.can().setHeading({ level: 1 }) || e.isActive("heading"),
          }
        : { current: null, heading: false },
    equalityFn: (a, b) => a?.current === b?.current && a?.heading === b?.heading,
  });
  const current = state?.current ?? null;
  // "Aa" or "H1" … "H4" (#293): as wide as the other buttons.
  const shown = blockStyleShort(current);
  const names = (style: BlockStyle) => (style === "paragraph" ? t("Text", "Text") : t(`Überschrift ${style}`, `Heading ${style}`));
  return (
    <FormatMenu<string>
      row={row}
      editor={editor}
      label={t("Textstil", "Text style")}
      current={current === null ? null : String(current)}
      className="toolbar-heading-menu"
      visibleText={shown}
      trigger={<span className="toolbar-menu-text [font-size:var(--text-fixed-sm-plus)] [font-weight:600] text-center">{shown}</span>}
      entries={BLOCK_STYLES.map((style) => ({
        value: String(style),
        label: names(style),
        icon: STYLE_ICONS[style],
        shortcut: blockStyleShortcut(style),
        disabled: style !== "paragraph" && !state?.heading,
      }))}
      onChoose={(value, selection) => {
        if (!editor) return;
        const chain = chainAt(editor, selection);
        if (value === "paragraph") chain.command(turnIntoText).run();
        else chain.setHeading({ level: z.literal([1, 2, 3, 4]).parse(Number(value)) }).run();
      }}
    />
  );
}

const LIST_ICONS = {
  bulletList: <ListBullets />,
  orderedList: <ListNumbers />,
  taskList: <CheckSquare />,
} satisfies Record<ListKind, ReactNode>;

// The lists (#785): one button for bulleted, numbered and task lists, its
// icon the list at the caret (else a plain list). Choosing the list the
// caret is in turns it back into text, another kind turns the list into
// that one – as the keys and "Turn into" do.
export function ListMenu({ editor, row }: { editor: Editor | null; row?: boolean }) {
  const t = useT();
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      e
        ? {
            current: listKindAt(e.state),
            can: `${e.can().toggleBulletList() ? "b" : ""}${e.can().toggleOrderedList() ? "o" : ""}${e.can().toggleTaskList() ? "t" : ""}`,
          }
        : { current: null, can: "" },
    equalityFn: (a, b) => a?.current === b?.current && a?.can === b?.can,
  });
  const current = state?.current ?? null;
  const names = {
    bulletList: t("Aufzählung", "Bulleted list"),
    orderedList: t("Nummerierte Liste", "Numbered list"),
    taskList: t("Aufgabenliste", "Task list"),
  } satisfies Record<ListKind, string>;
  const can = { bulletList: "b", orderedList: "o", taskList: "t" } satisfies Record<ListKind, string>;
  return (
    <FormatMenu<ListKind>
      row={row}
      editor={editor}
      label={t("Liste", "List")}
      current={current}
      className="toolbar-list-menu"
      trigger={current ? LIST_ICONS[current] : <ListDashes />}
      entries={LIST_KINDS.map((value) => ({ value, label: names[value], icon: LIST_ICONS[value], shortcut: LIST_SHORTCUTS[value], disabled: !state?.can.includes(can[value]) }))}
      onChoose={(value, selection) => {
        if (!editor) return;
        const chain = chainAt(editor, selection);
        if (value === "bulletList") chain.toggleBulletList().run();
        else if (value === "orderedList") chain.toggleOrderedList().run();
        else chain.toggleTaskList().run();
      }}
    />
  );
}

// A group of the toolbar (#292, modules/shared/toolbar-layout.ts): several buttons as
// one, showing the icon of the active one (else the first) with a caret,
// its menu the buttons with their names – toggles as checkbox entries.
// In the preview of the settings (`preview`) the menu opens without an
// editor to show what is in it; choosing does nothing.
function GroupItems({ entries, choose }: { entries: ToolbarGroupEntry[]; choose: (entry: ToolbarGroupEntry) => void }) {
  return entries.map((entry) =>
    entry.active === undefined ? (
      <Dropdown.Item key={entry.key} className="dropdown-item toolbar-format-item" disabled={entry.disabled} onSelect={() => choose(entry)} {...(entry.key === "outline" ? { "data-outline-toggle": "" } : {})}>
        {entry.icon}
        <span>{entry.label}</span>
      </Dropdown.Item>
    ) : (
      <Dropdown.CheckboxItem key={entry.key} checked={entry.active} className="dropdown-item toolbar-format-item" disabled={entry.disabled} onSelect={() => choose(entry)}>
        {entry.icon}
        <span>{entry.label}</span>
        <Dropdown.ItemIndicator className="toolbar-format-check">
          <Check size={14} aria-hidden />
        </Dropdown.ItemIndicator>
      </Dropdown.CheckboxItem>
    ),
  );
}

// "Mehr" at the end of the phone's toolbar (modules/shared/toolbar-layout.ts,
// phoneToolbar): everything that is not on the bar, as a sheet with
// headings. `node` is what brings a row of its own (styles, colours).
export type ToolbarMoreSection = { key: string; title: string; entries: ToolbarGroupEntry[]; nodes: { key: string; node: ReactNode }[] };
export function ToolbarMoreMenu({ sections, onOpen }: { sections: ToolbarMoreSection[]; onOpen?: () => void }) {
  const t = useT();
  const label = t("Mehr Formatierung", "More formatting");
  return (
    <ToolbarDropdown
      onOpen={onOpen}
      trigger={
        <button type="button" className="toolbar-more-button" title={label} aria-label={label}>
          <DotsThree weight="bold" />
        </button>
      }
    >
      <Dropdown.Portal>
        <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown toolbar-format-menu toolbar-more" sideOffset={6} aria-label={label} onCloseAutoFocus={(event) => event.preventDefault()}>
          {sections.map((section) => (
            <Dropdown.Group key={section.key} aria-label={section.title}>
              <Dropdown.Label className="toolbar-more-label">{section.title}</Dropdown.Label>
              {section.nodes.map((n) => (
                <Fragment key={n.key}>{n.node}</Fragment>
              ))}
              <div className="toolbar-more-items">
                <GroupItems entries={section.entries} choose={(entry) => entry.run()} />
              </div>
            </Dropdown.Group>
          ))}
        </MenuContent>
      </Dropdown.Portal>
    </ToolbarDropdown>
  );
}

export type ToolbarGroupEntry = { key: string; label: string; icon: ReactNode; run: () => void; active?: boolean; disabled?: boolean };
export function ToolbarGroupMenu({ editor, label, entries, preview = false }: { editor: Editor | null; label: string; entries: ToolbarGroupEntry[]; preview?: boolean }) {
  const selection = useRef<{ from: number; to: number } | null>(null);
  const shown = entries.find((entry) => entry.active) ?? entries[0];
  const name = shown?.active ? `${label}: ${shown.label}` : label;
  const choose = (entry: ToolbarGroupEntry) => {
    if (preview) return;
    // Back to the text that was selected when the menu opened.
    if (editor && !editor.isDestroyed && selection.current) {
      const size = editor.state.doc.content.size;
      editor.commands.setTextSelection({ from: Math.min(selection.current.from, size), to: Math.min(selection.current.to, size) });
    }
    entry.run();
  };
  return (
    <ToolbarDropdown
      onOpen={() => {
        if (editor) {
          const { from, to } = editor.state.selection;
          selection.current = { from, to };
        }
      }}
      trigger={
        <button type="button" className={`toolbar-menu-button toolbar-group-menu${shown?.active ? " active" : ""}`} title={name} aria-label={name} disabled={!preview && !editor?.isEditable}>
          {shown?.icon}
          <CaretDown className="toolbar-menu-caret" weight="bold" aria-hidden />
        </button>
      }
    >
      <Dropdown.Portal>
        <MenuContent
          collisionPadding={safeCollisionPadding()}
          className="dropdown toolbar-format-menu"
          sideOffset={6}
          align="start"
          aria-label={label}
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <GroupItems entries={entries} choose={choose} />
        </MenuContent>
      </Dropdown.Portal>
    </ToolbarDropdown>
  );
}
