"use client";
// The record templates at "New" (#2004): an empty record or one from a
// template, and which template "New" uses in this view. A menu; on phones a
// sheet (components/menu-sheet.tsx). The arrow beside "New" opens it, and
// the "Template" row of quick add on phones (components/database-phone.tsx).
import { useRef, useState, type ReactNode } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { File, FileText, MagnifyingGlass, PushPin, PushPinSlash } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { MenuContent } from "./menu-sheet";
import { safeCollisionPadding } from "./safe-area";
import { useMedia } from "./use-media";
import { SHEET_MEDIA } from "@/lib/sheet-media";
import { fold } from "@/lib/aliases";
import { ownTemplate, TEMPLATE_SEARCH_MIN, viewTemplate, type RecordTemplate } from "@/lib/view-template";
import type { View } from "@/lib/types";

export function RecordTemplateMenu({
  templates,
  view,
  onPick,
  onDefault,
  children,
}: {
  templates: RecordTemplate[];
  view: Pick<View, "template">;
  // null: an empty record.
  onPick: (templateId: string | null) => void;
  // Sets (or with undefined removes) the view's default; missing for whoever
  // may not change the view.
  onDefault?: (templateId: string | undefined) => void;
  // The button that opens it.
  children: ReactNode;
}) {
  const t = useT();
  const phone = useMedia(SHEET_MEDIA);
  const [query, setQuery] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const own = ownTemplate(view, templates)?.id,
    used = viewTemplate(view, templates)?.id;
  const words = fold(query.trim()).split(/\s+/);
  const found = templates.filter((template) => words.every((word) => fold(template.name).includes(word)));
  const title = t("Neu aus Vorlage", "New from a template");
  return (
    <Dropdown.Root modal={false} onOpenChange={(open) => open && setQuery("")}>
      <Dropdown.Trigger asChild>{children}</Dropdown.Trigger>
      <Dropdown.Portal>
        <MenuContent className="dropdown record-template-menu" align="end" sideOffset={5} collisionPadding={safeCollisionPadding()} sheetTitle={title}>
          {templates.length >= TEMPLATE_SEARCH_MIN && (
            <div className="block-menu-search">
              <MagnifyingGlass size={14} aria-hidden />
              <input
                type="search"
                value={query}
                // On phones the keyboard would cover the list.
                autoFocus={!phone}
                placeholder={t("Vorlagen suchen …", "Search templates …")}
                aria-label={t("Vorlagen suchen", "Search templates")}
                enterKeyHint="go"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  // Letters belong to the field, not to the menu's typeahead.
                  if (e.key !== "Escape" || query) e.stopPropagation();
                  if (e.key === "Escape" && query) {
                    e.preventDefault();
                    setQuery("");
                  } else if (e.key === "ArrowDown" || (e.key === "Enter" && query.trim())) {
                    e.preventDefault();
                    const first = list.current?.querySelector<HTMLElement>('[role="menuitem"]');
                    if (e.key === "Enter") first?.click();
                    else first?.focus();
                  }
                }}
              />
            </div>
          )}
          <div ref={list} role="none">
            {!query.trim() && (
              <Dropdown.Item className="dropdown-item" onSelect={() => onPick(null)}>
                <File aria-hidden />
                <span>{t("Leerer Eintrag", "Empty record")}</span>
              </Dropdown.Item>
            )}
            {found.map((template) => {
              const isOwn = template.id === own;
              const change = isOwn
                ? t(`${template.name}: nicht mehr Standard dieser Ansicht`, `${template.name}: stop using it as this view's default`)
                : t(`${template.name}: als Standard dieser Ansicht festlegen`, `${template.name}: set as this view's default`);
              return (
                <div key={template.id} role="none" className="workspace-menu-split">
                  <Dropdown.Item className="dropdown-item record-template-entry" textValue={template.name} onSelect={() => onPick(template.id)}>
                    <FileText aria-hidden />
                    <span className="record-template-text">
                      <span className="record-template-name">{template.name}</span>
                      {template.id === used && <small>{isOwn ? t("Standard dieser Ansicht", "This view's default") : t("Standard der Datenbank", "The database's default")}</small>}
                    </span>
                  </Dropdown.Item>
                  {onDefault && (
                    <Dropdown.Item
                      className="dropdown-item workspace-menu-icon-only"
                      aria-label={change}
                      title={change}
                      onSelect={(e) => {
                        // The list stays open and shows the new default.
                        e.preventDefault();
                        onDefault(isOwn ? undefined : template.id);
                      }}
                    >
                      {isOwn ? <PushPinSlash aria-hidden /> : <PushPin aria-hidden />}
                    </Dropdown.Item>
                  )}
                </div>
              );
            })}
            {!found.length && (
              <p className="block-menu-note" role="status">
                {t("Keine passende Vorlage.", "No matching template.")}
              </p>
            )}
          </div>
        </MenuContent>
      </Dropdown.Portal>
    </Dropdown.Root>
  );
}
