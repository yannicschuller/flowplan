"use client";
// "Platzhalter einfügen" beside a record's content: the database's
// properties and the built-ins as "{{Name}}" at the cursor. Saved as a
// record template, they become the values of each record the template is
// applied to (modules/database-model/record-placeholders.ts). The draft of a saved page
// template offers the page's properties the same way (#653).
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { BracketsCurly } from "@phosphor-icons/react";
import type { Editor } from "@tiptap/core";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { BUILTINS, type Builtin } from "@/modules/database-model/record-placeholders";
import { readRestricted } from "@/modules/shared/field-access-rules";
import type { Field } from "@/modules/shared/types";

// The editor of a document inside `root` (Tiptap keeps it on its element).
export function editorIn(root: HTMLElement | null): Editor | null {
  const dom = root?.querySelector<HTMLElement & { editor?: Editor }>(".ProseMirror");
  return dom?.editor && !dom.editor.isDestroyed ? dom.editor : null;
}

export function PlaceholderMenu({
  fields,
  onInsert,
  builtins,
  labels: own,
  hint,
}: {
  fields: Field[];
  onInsert: (text: string) => void;
  // The built-ins offered (default: all) and labels other than a record's.
  builtins?: Builtin[];
  labels?: Partial<Record<Builtin, string>>;
  hint?: string;
}) {
  const t = useT();
  const locale = useLocale();
  // Properties only some people may read stay empty in templates.
  const shown = fields.filter((f) => !readRestricted(f.access));
  const labels = {
    title: t("Titel des Eintrags", "Title of the record"),
    today: t("Heutiges Datum", "Today's date"),
    now: t("Datum und Uhrzeit", "Date and time"),
    creator: t("Wer den Eintrag erstellt hat", "Who created the record"),
    me: t("Wer die Vorlage anwendet", "Who applies the template"),
    database: t("Name der Datenbank", "Name of the database"),
    space: t("Name des Bereichs", "Name of the space"),
    ...own,
  } satisfies Record<Builtin, string>;
  const insert = (token: string) => () => {
    // After the menu has closed and given focus back.
    setTimeout(() => onInsert(`{{${token}}}`), 0);
  };
  return (
    <Dropdown.Root>
      <Dropdown.Trigger asChild>
        <button
          type="button"
          className="icon-button placeholder-menu-button"
          aria-label={t("Platzhalter einfügen", "Insert placeholder")}
          title={hint ?? t("Platzhalter einfügen – für Datensatzvorlagen", "Insert placeholder – for record templates")}
        >
          <BracketsCurly size={18} />
        </button>
      </Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent
          collisionPadding={safeCollisionPadding()}
          className="dropdown"
          align="end"
          sideOffset={4}
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {shown.length > 0 && (
            <>
              <Dropdown.Label className="menu-label">{t("Eigenschaften", "Properties")}</Dropdown.Label>
              {shown.map((f) => (
                <Dropdown.Item key={f.id} className="dropdown-item" onSelect={insert(f.name)}>
                  <code className="text-sm text-foreground">{`{{${f.name}}}`}</code>
                </Dropdown.Item>
              ))}
              <Dropdown.Separator className="dropdown-separator" />
            </>
          )}
          <Dropdown.Label className="menu-label">{t("Allgemein", "General")}</Dropdown.Label>
          {BUILTINS.filter((b) => !builtins || builtins.includes(b.key)).map((b) => {
            const token = locale === "de" || locale === "fr" || locale === "ru" ? b.token[locale] || b.token.en : b.token.en;
            return (
              <Dropdown.Item key={b.key} className="dropdown-item" onSelect={insert(token)}>
                <code className="text-sm text-foreground">{`{{${token}}}`}</code>
                <span className="muted ml-auto pl-3 text-xs">{labels[b.key]}</span>
              </Dropdown.Item>
            );
          })}
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
