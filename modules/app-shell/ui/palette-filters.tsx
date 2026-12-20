"use client";
// The filter row of the quick search (command-palette.tsx): "Title only", a
// person ("Created by"), a page ("In") and "+ Filter" (type, date, space).
// Person and page open a small panel with a search field; type, date and space are
// menus of the app, which show as a chip once they hold a value.
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { Buildings, CalendarBlank, CalendarX, Check, FileText, Plus, Shapes, TextAa, User, X } from "@phosphor-icons/react";
import type { SearchKind } from "@/modules/search/search-index";
import type { Page, Space } from "@/modules/shared/types";
import type { PathRecordParent } from "@/modules/document-model/page-path";
import { hitPath } from "@/modules/search/search-palette";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { useT } from "@/modules/i18n/ui/i18n";
import { Avatar, PageIcon } from "@/modules/ui/ui/ui";
import { ChipPopover } from "@/modules/ui/ui/chip-popover";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent, MenuSubContent } from "@/modules/ui/ui/menu-sheet";

// What narrows the search besides the words (sent as by, inpage, edited and title).
export type PaletteNarrow = {
  titleOnly: boolean;
  creator: { id: string; name: string } | null;
  inPage: { id: string; title: string } | null;
  // A date expression of the search language (modules/database-model/collection-query.ts): today, -7d, this-year …; "" for any time.
  edited: string;
};
export const NO_NARROW: PaletteNarrow = { titleOnly: false, creator: null, inPage: null, edited: "" };
export const narrowed = (n: PaletteNarrow) => !!(n.creator || n.inPage || n.edited);

// i18n-table: 2 – [value, German, English]
const EDITED: readonly [string, string, string][] = [
  ["today", "Heute", "Today"],
  ["-7d", "Letzte 7 Tage", "Past 7 days"],
  ["-30d", "Letzte 30 Tage", "Past 30 days"],
  ["-90d", "Letzte 90 Tage", "Past 90 days"],
  ["this-year", "Dieses Jahr", "This year"],
];
// i18n-table: 2 – [value, German, English]
export const KINDS: readonly [SearchKind, string, string][] = [
  ["all", "Alles", "Everything"],
  ["document", "Dokumente", "Documents"],
  ["database", "Datenbanken", "Databases"],
  ["whiteboard", "Whiteboards", "Whiteboards"],
  ["row", "Einträge", "Records"],
  ["comment", "Kommentare", "Comments"],
  ["file", "Dateien", "Files"],
];

const fold = (value: string) =>
  value
    .toLocaleLowerCase("de")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim();

// Arrow keys move over the entries of a panel (data-pick), from the search field too.
function pickKeys(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[data-pick]"));
  if (!items.length) return;
  event.preventDefault();
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = event.key === "ArrowDown" ? (at + 1) % items.length : at <= 0 ? items.length - 1 : at - 1;
  items[next].focus();
}

// A search field over a list; Enter takes the first entry.
function Picker({ label, query, setQuery, onFirst, children }: { label: string; query: string; setQuery: (q: string) => void; onFirst: () => void; children: ReactNode }) {
  return (
    <div className="palette-picker" onKeyDown={pickKeys}>
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={query}
        autoComplete="off"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onFirst();
          }
        }}
      />
      <div className="palette-picker-list">{children}</div>
    </div>
  );
}

function PeopleFilter({ members, userId, value, onChange }: { members: readonly { id: string; name: string; disabled?: number | boolean | null }[]; userId: string; value: PaletteNarrow["creator"]; onChange: (value: PaletteNarrow["creator"]) => void }) {
  const t = useT();
  const [query, setQuery] = useState("");
  const people = members
    .filter((m) => !m.disabled && fold(m.name).includes(fold(query)))
    .sort((a, b) => Number(b.id === userId) - Number(a.id === userId));
  return (
    <ChipPopover
      icon={<User size={15} aria-hidden="true" />}
      label={value ? value.name : t("Erstellt von", "Created by")}
      name={t("Erstellt von", "Created by")}
      panelLabel={t("Erstellt von", "Created by")}
      active={!!value}
      className="palette-chip"
      panelClassName="palette-chip-panel"
    >
      {(close) => {
        const pick = (person: { id: string; name: string } | undefined) => {
          if (!person) return;
          onChange(value?.id === person.id ? null : { id: person.id, name: person.name });
          setQuery("");
          close();
        };
        return (
          <Picker label={t("Personen suchen", "Search people")} query={query} setQuery={setQuery} onFirst={() => pick(people[0])}>
            {value && (
              <button type="button" data-pick className="palette-pick palette-pick-clear" onClick={() => { onChange(null); close(); }}>
                <X size={14} aria-hidden="true" /> {t("Filter entfernen", "Remove filter")}
              </button>
            )}
            {people.map((m) => (
              <button key={m.id} type="button" data-pick className="palette-pick" aria-pressed={value?.id === m.id} onClick={() => pick(m)}>
                <Avatar name={m.name} userId={m.id} small />
                <span className="palette-pick-name">
                  {m.name}
                  {m.id === userId && <span className="palette-pick-you"> {t("(Du)", "(You)")}</span>}
                </span>
                {value?.id === m.id && <Check size={14} aria-hidden="true" />}
              </button>
            ))}
            {!people.length && <p className="palette-pick-empty">{t("Niemand gefunden.", "No one found.")}</p>}
          </Picker>
        );
      }}
    </ChipPopover>
  );
}

function PageFilter({
  pages,
  spaces,
  recordParents,
  value,
  onChange,
}: {
  pages: readonly Page[];
  spaces: readonly Space[];
  recordParents: readonly PathRecordParent[];
  value: PaletteNarrow["inPage"];
  onChange: (value: PaletteNarrow["inPage"]) => void;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const needle = fold(query);
  // Newest first; journal days are too many to list.
  const choices = [...pages]
    .filter((p) => !p.journal_date && !p.synced && (!needle || fold(p.title).includes(needle)))
    .sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""))
    .slice(0, 40);
  return (
    <ChipPopover
      icon={<FileText size={15} aria-hidden="true" />}
      label={value ? value.title || t("Ohne Titel", "Untitled") : t("In", "In")}
      name={t("In Seite", "In page")}
      panelLabel={t("In Seite", "In page")}
      active={!!value}
      className="palette-chip"
      panelClassName="palette-chip-panel"
    >
      {(close) => {
        const pick = (page: Page | undefined) => {
          if (!page) return;
          onChange(value?.id === page.id ? null : { id: page.id, title: page.title });
          setQuery("");
          close();
        };
        return (
          <Picker label={t("Seiten suchen", "Search pages")} query={query} setQuery={setQuery} onFirst={() => pick(choices[0])}>
            {value && (
              <button type="button" data-pick className="palette-pick palette-pick-clear" onClick={() => { onChange(null); close(); }}>
                <X size={14} aria-hidden="true" /> {t("Filter entfernen", "Remove filter")}
              </button>
            )}
            {choices.map((p) => {
              const above = hitPath({ id: p.id, space_id: p.space_id }, pages, spaces, recordParents, 3);
              return (
                <button key={p.id} type="button" data-pick className="palette-pick" aria-pressed={value?.id === p.id} onClick={() => pick(p)}>
                  <PageIcon name={shownPageIcon(p.icon, p.kind === "database" || p.kind === "whiteboard" ? p.kind : "document")} size={16} />
                  <span className="palette-pick-name">
                    {p.title || t("Ohne Titel", "Untitled")}
                    {above.length > 0 && <small>{above.join(" / ")}</small>}
                  </span>
                  {value?.id === p.id && <Check size={14} aria-hidden="true" />}
                </button>
              );
            })}
            {!choices.length && <p className="palette-pick-empty">{t("Keine Seite gefunden.", "No page found.")}</p>}
          </Picker>
        );
      }}
    </ChipPopover>
  );
}

// The entries of one menu: type, date or space. The first one removes the filter.
const NONE = "__none";
function Choices({ value, onChange, items }: { value: string; onChange: (value: string) => void; items: readonly (readonly [string, string])[] }) {
  return (
    <Dropdown.RadioGroup value={value || NONE} onValueChange={(next) => onChange(next === NONE ? "" : next)}>
      {items.map(([choice, label]) => (
        <Dropdown.RadioItem key={choice} value={choice || NONE} className="dropdown-item">
          <span>{label}</span>
        </Dropdown.RadioItem>
      ))}
    </Dropdown.RadioGroup>
  );
}

export function PaletteFilterRow({
  kind,
  setKind,
  space,
  setSpace,
  spaces,
  pages,
  recordParents,
  narrow,
  setNarrow,
  members,
  userId,
  commentsHidden,
  noDays,
  toggleNoDays,
  journalInMenu,
  children,
}: {
  kind: SearchKind;
  setKind: (kind: SearchKind) => void;
  space: string;
  setSpace: (space: string) => void;
  spaces: readonly Space[];
  pages: readonly Page[];
  recordParents: readonly PathRecordParent[];
  narrow: PaletteNarrow;
  setNarrow: (next: Partial<PaletteNarrow>) => void;
  members: readonly { id: string; name: string; disabled?: number | boolean | null }[];
  userId: string;
  commentsHidden: boolean;
  noDays: boolean;
  toggleNoDays: () => void;
  // The phone has no footer with the search options: "Without journal days" is an entry of this menu there.
  journalInMenu: boolean;
  // What follows: tags, "Save as collection".
  children?: ReactNode;
}) {
  const t = useT();
  // Comments and files have no creator of their own: with "Created by" they cannot match, so they are not offered.
  const kinds = KINDS.filter(([value]) => (!commentsHidden || value !== "comment") && !(narrow.creator && (value === "comment" || value === "file"))).map(([value, de, en]): [string, string] => [value, t(de, en)]);
  const editedChoices: [string, string][] = [["", t("Beliebig", "Any time")], ...EDITED.map(([value, de, en]): [string, string] => [value, t(de, en)])];
  const spaceChoices: [string, string][] = [["", t("Alle Bereiche", "All spaces")], ...spaces.map((s): [string, string] => [s.id, s.name])];
  const kindLabel = kinds.find(([value]) => value === kind)?.[1] ?? "";
  const editedLabel = editedChoices.find(([value]) => value === narrow.edited)?.[1] ?? "";
  const spaceLabel = spaces.find((s) => s.id === space)?.name ?? "";
  // A chip for a menu that holds a value; its first entry removes the filter.
  const chip = (icon: ReactNode, label: string, name: string, menu: ReactNode) => (
    <Dropdown.Root modal={false}>
      <Dropdown.Trigger asChild>
        <button type="button" className="toolbar-chip active palette-chip-button" aria-label={name} title={name}>
          {icon}
          <span className="toolbar-chip-text">{label}</span>
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown palette-menu" align="start" sideOffset={4} aria-label={name}>
          {menu}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
  return (
    <>
      <button type="button" className={`toolbar-chip palette-chip-button${narrow.titleOnly ? " active" : ""}`} aria-pressed={narrow.titleOnly} onClick={() => setNarrow({ titleOnly: !narrow.titleOnly })}>
        <TextAa size={15} aria-hidden="true" />
        <span className="toolbar-chip-text">{t("Nur Titel", "Title only")}</span>
      </button>
      <PeopleFilter members={members} userId={userId} value={narrow.creator} onChange={(creator) => {
        if (creator && (kind === "comment" || kind === "file")) setKind("all");
        setNarrow({ creator });
      }} />
      <PageFilter pages={pages} spaces={spaces} recordParents={recordParents} value={narrow.inPage} onChange={(inPage) => setNarrow({ inPage })} />
      {kind !== "all" &&
        chip(<Shapes size={15} aria-hidden="true" />, `${t("Typ", "Type")}: ${kindLabel}`, t("Typ", "Type"), <Choices value={kind} onChange={(value) => setKind(KINDS.find(([k]) => k === value)?.[0] ?? "all")} items={kinds} />)}
      {narrow.edited &&
        chip(<CalendarBlank size={15} aria-hidden="true" />, editedLabel, t("Datum", "Date"), <Choices value={narrow.edited} onChange={(edited) => setNarrow({ edited })} items={editedChoices} />)}
      {space &&
        chip(<Buildings size={15} aria-hidden="true" />, `${t("Bereich", "Space")}: ${spaceLabel}`, t("Bereich", "Space"), <Choices value={space} onChange={setSpace} items={spaceChoices} />)}
      {noDays && (
        <button type="button" className="toolbar-chip active palette-chip-button" aria-pressed="true" onClick={toggleNoDays}>
          <CalendarX size={15} aria-hidden="true" />
          <span className="toolbar-chip-text">{t("Ohne Journaltage", "Without journal days")}</span>
          <X size={12} aria-hidden="true" />
        </button>
      )}
      <Dropdown.Root modal={false}>
        <Dropdown.Trigger asChild>
          <button type="button" className="toolbar-chip palette-chip-button palette-add-filter" title={t("Filter hinzufügen", "Add filter")} aria-label={t("Filter hinzufügen", "Add filter")}>
            <Plus size={14} aria-hidden="true" />
            <span className="toolbar-chip-text">{t("Filter", "Filter")}</span>
          </button>
        </Dropdown.Trigger>
        <Dropdown.Portal>
          <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown palette-menu" align="start" sideOffset={4} aria-label={t("Filter hinzufügen", "Add filter")}>
            <Dropdown.Sub>
              <Dropdown.SubTrigger className="dropdown-item">
                <Shapes size={16} aria-hidden="true" />
                <span>{t("Typ", "Type")}</span>
              </Dropdown.SubTrigger>
              <Dropdown.Portal>
                <MenuSubContent collisionPadding={safeCollisionPadding()} className="dropdown palette-menu">
                  <Choices value={kind} onChange={(value) => setKind(KINDS.find(([k]) => k === value)?.[0] ?? "all")} items={kinds} />
                </MenuSubContent>
              </Dropdown.Portal>
            </Dropdown.Sub>
            <Dropdown.Sub>
              <Dropdown.SubTrigger className="dropdown-item">
                <CalendarBlank size={16} aria-hidden="true" />
                <span>{t("Datum", "Date")}</span>
              </Dropdown.SubTrigger>
              <Dropdown.Portal>
                <MenuSubContent collisionPadding={safeCollisionPadding()} className="dropdown palette-menu">
                  <Choices value={narrow.edited} onChange={(edited) => setNarrow({ edited })} items={editedChoices} />
                </MenuSubContent>
              </Dropdown.Portal>
            </Dropdown.Sub>
            {spaces.length > 0 && (
              <Dropdown.Sub>
                <Dropdown.SubTrigger className="dropdown-item">
                  <Buildings size={16} aria-hidden="true" />
                  <span>{t("Bereich", "Space")}</span>
                </Dropdown.SubTrigger>
                <Dropdown.Portal>
                  <MenuSubContent collisionPadding={safeCollisionPadding()} className="dropdown palette-menu">
                    <Choices value={space} onChange={setSpace} items={spaceChoices} />
                  </MenuSubContent>
                </Dropdown.Portal>
              </Dropdown.Sub>
            )}
            {journalInMenu && (
              <Dropdown.CheckboxItem className="dropdown-item" checked={noDays} onCheckedChange={toggleNoDays}>
                <CalendarX size={16} aria-hidden="true" />
                <span>{t("Ohne Journaltage", "Without journal days")}</span>
                <Dropdown.ItemIndicator className="palette-menu-check">
                  <Check size={14} aria-hidden />
                </Dropdown.ItemIndicator>
              </Dropdown.CheckboxItem>
            )}
          </MenuContent>
        </Dropdown.Portal>
      </Dropdown.Root>
      {children}
    </>
  );
}
