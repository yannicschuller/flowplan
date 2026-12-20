"use client";
// A tag as a coloured chip and the picker that adds one ("+ Tag"): the pieces
// the page property bar (modules/documents/ui/page-properties.tsx), a database
// record's tag cell (modules/databases/ui/tag-cell-input.tsx, through the cell
// editors in modules/databases/ui/cell-input.tsx) and the tag views share. A
// leaf of their own so the tag cell need not import the property bar, which
// edits its values with the cell editors: that was a cycle
// (cell-input -> tag-cell-input -> page-properties -> cell-input).
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useId, useRef, useState, type FocusEvent, type KeyboardEvent, useMemo } from "react";
import { Plus, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { ScopeBadge } from "./meta-scope";
import { TagSymbol } from "@/modules/document-model/ui/tag-symbol";
import { colorLabel } from "@/modules/document-model/ui/color-label";
import { tagLabel, tagPath } from "@/modules/shared/tag-paths";
import { rankTags } from "../tag-suggest";
import { foldName } from "@/modules/shared/fold-name";
import { PAGE_TAG_COLORS, type PageTag, type PageTagColor, type WorkspaceTaxonomy } from "@/modules/document-model/page-properties";
import type { CommandAnswer } from "@/modules/shared/command-answer";

// A tag as a coloured chip, with its icon (#948); with `onOpen` a button
// to its view. A deep path shows shortened ("…/Skin/Eczema", #1045), whole
// in the title; `path`: always whole (the lists to pick from).
export function TagChip({
  tag,
  onOpen,
  onRemove,
  path,
}: {
  tag: Pick<PageTag, "name" | "color" | "icon">;
  onOpen?: () => void;
  onRemove?: () => void;
  path?: boolean;
}) {
  const t = useT();
  const label = path ? tag.name : tagLabel(tag.name);
  return (
    <span className={`page-tag page-tag-${tag.color}`}>
      {onOpen ? (
        <button type="button" className="page-tag-name" onClick={onOpen} title={t(`Alle Seiten mit #${tag.name}`, `All pages with #${tag.name}`)}>
          <TagSymbol icon={tag.icon} />
          {label}
        </button>
      ) : (
        <span className="page-tag-name" title={label !== tag.name ? tag.name : undefined}>
          <TagSymbol icon={tag.icon} />
          {label}
        </span>
      )}
      {onRemove && (
        <button type="button" className="page-tag-remove" aria-label={t(`Tag ${tag.name} entfernen`, `Remove tag ${tag.name}`)} onClick={onRemove}>
          <X size={11} weight="bold" />
        </button>
      )}
    </span>
  );
}

// "+ Tag": an input that suggests the workspace's tags as one types; Enter
// picks the highlighted one or creates the typed tag (when allowed).
// With `createScopes` (pages, #136) a typed name is offered for this space
// and – for owners – for the whole workspace. With `chooseColor` (#948) a
// new tag's colour can be picked under the list ("Automatisch": a colour
// name's colour, else the next in turn).
export function TagPicker({
  taxonomy,
  exclude,
  onPick,
  onClose,
  createScopes,
  spaces = [],
  chooseColor,
}: {
  taxonomy: Pick<WorkspaceTaxonomy, "tags" | "createTags">;
  exclude: string[];
  onPick: (ref: string, scope?: "workspace", color?: PageTagColor) => CommandAnswer | Promise<CommandAnswer>;
  onClose: () => void;
  createScopes?: { spaceName?: string; workspace: boolean };
  spaces?: { id: string; name: string }[];
  chooseColor?: boolean;
}) {
  const t = useT();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(""),
    [active, setActive] = useState(0),
    [color, setColor] = useState<PageTagColor | null>(null);
  useLayoutSync(() => input.current?.focus(), []);
  const typed = query.replace(/^#+/, "").trim();
  // The best first (modules/document-model/tag-suggest.ts): "Health/" offers the tags below
  // Health, the nearest first (#1045).
  const matches = useMemo(() => rankTags(taxonomy.tags.filter((tag) => !exclude.includes(tag.id)), typed).slice(0, 8), [taxonomy.tags, exclude, typed]);
  const exact = taxonomy.tags.some((tag) => foldName(tag.name) === foldName(typed) || foldName(tag.name) === foldName(tagPath(typed)));
  const options: { key: string; label: string; ref: string; tag?: PageTag; scope?: "workspace" }[] = [
    ...matches.map((tag) => ({ key: tag.id, label: tag.name, ref: tag.id, tag })),
    ...(typed && !exact && taxonomy.createTags
      ? [
          {
            key: "new",
            label: createScopes
              ? t(`„${typed}“ in diesem Bereich erstellen`, `Create “${typed}” in this space`)
              : t(`„${typed}“ erstellen`, `Create “${typed}”`),
            ref: typed,
          },
        ]
      : []),
    ...(typed && !exact && createScopes?.workspace
      ? [{ key: "new-workspace", label: t(`„${typed}“ im ganzen Arbeitsbereich erstellen`, `Create “${typed}” for the whole workspace`), ref: typed, scope: "workspace" as const }]
      : []),
  ];
  const creating = options.some((option) => !option.tag);
  const pick = async (ref: string, scope?: "workspace", tag?: PageTag) => {
    setQuery("");
    setActive(0);
    setColor(null);
    await onPick(ref, scope, !tag && chooseColor && color ? color : undefined);
    input.current?.focus();
  };
  // Focus leaving the picker (not into its list or colours) closes it.
  const leave = (e: FocusEvent<HTMLElement>) => {
    if (!e.currentTarget.closest(".tag-picker")?.contains(e.relatedTarget)) setTimeout(onClose, 120);
  };
  const list = (
    <div className="tag-picker-list" role="listbox" id={listId} aria-label={t("Tags", "Tags")}>
      {options.map((option, i) => (
        <div
          key={option.key}
          id={`${listId}-${option.key}`}
          role="option"
          aria-selected={i === active}
          className={`tag-picker-option${i === active ? " active" : ""}`}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => setActive(i)}
          onClick={async () => { await pick(option.ref, option.scope, option.tag); }}
        >
          {option.tag ? (
            <>
              <TagChip tag={option.tag} path />
              {createScopes && option.tag.spaceId && <ScopeBadge spaceId={option.tag.spaceId} spaces={spaces} compact />}
            </>
          ) : (
            <span className="tag-picker-new">
              <Plus size={13} aria-hidden /> {option.label}
            </span>
          )}
        </div>
      ))}
    </div>
  );
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, options.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const option = options[active];
      if (option) {
        pick(option.ref, option.scope, option.tag).catch((error) => {
          throw error;
        });
      } else if (!typed) onClose();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === "Backspace" && !query) onClose();
  };
  return (
    <span className="tag-picker">
      <input
        ref={input}
        role="combobox"
        aria-expanded={options.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={options[active] ? `${listId}-${options[active].key}` : undefined}
        aria-label={t("Tag hinzufügen", "Add tag")}
        placeholder={taxonomy.createTags ? t("Tag suchen oder erstellen", "Find or create a tag") : t("Tag suchen", "Find a tag")}
        value={query}
        maxLength={60}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKey}
        // Clicks into the list keep it open (they come back to the input).
        onBlur={leave}
      />
      {options.length > 0 &&
        (chooseColor && creating ? (
          <div className="tag-picker-pop">
            {list}
            <div className="tag-picker-colors" role="radiogroup" aria-label={t("Farbe des neuen Tags", "Colour of the new tag")}>
              {[null, ...PAGE_TAG_COLORS].map((c) => (
                <button
                  key={c ?? "auto"}
                  type="button"
                  role="radio"
                  aria-checked={color === c}
                  aria-label={c ? colorLabel(c, t) : t("Automatisch", "Automatic")}
                  title={c ? colorLabel(c, t) : t("Automatisch: die Farbe eines Farbnamens, sonst die nächste", "Automatic: a colour name's colour, else the next one")}
                  className={`tag-color-swatch${c ? ` page-tag-${c}` : " tag-color-auto"}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setColor(c)}
                  onBlur={leave}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      onClose();
                    }
                  }}
                />
              ))}
            </div>
          </div>
        ) : (
          list
        ))}
    </span>
  );
}
