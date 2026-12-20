"use client";
// Below the text of an empty page: "Erste Schritte mit" and a few chips – a database
// (the page turns into one, as a table or any other view), the template
// gallery, the import – and a "…" menu with the view types. They go away with the
// first character (the editor shows them only while the page is empty).
import { useState } from "react";
import { DotsThree, DownloadSimple, SquaresFour } from "@phosphor-icons/react";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { viewIcons } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";

export type StartViewType = "table" | "board" | "list" | "timeline" | "calendar" | "gallery";
const VIEW_TYPES: StartViewType[] = ["table", "board", "list", "timeline", "calendar", "gallery"];

export function EmptyPageStart({
  onDatabase,
  onTemplates,
  onImport,
  busy,
}: {
  onDatabase?: (type: StartViewType, name: string) => void;
  onTemplates: () => void;
  onImport: () => void;
  busy?: boolean;
}) {
  const t = useT();
  const [more, setMore] = useState(false);
  const names = {
    table: t("Tabelle", "Table"),
    board: t("Board", "Board"),
    list: t("Liste", "List"),
    timeline: t("Zeitleiste", "Timeline"),
    calendar: t("Kalender", "Calendar"),
    gallery: t("Galerie", "Gallery"),
  } satisfies Record<StartViewType, string>;
  const Table = viewIcons.table;
  return (
    <div className="empty-start" role="group" aria-label={t("Erste Schritte", "Get started")}>
      <span className="empty-start-label" aria-hidden="true">
        {t("Erste Schritte mit", "Get started with")}
      </span>
      <div className="empty-start-chips">
        {onDatabase && (
          <button type="button" className="empty-start-chip" disabled={busy} onClick={() => onDatabase("table", names.table)}>
            <Table size={16} aria-hidden />
            {t("Datenbank", "Database")}
          </button>
        )}
        <button type="button" className="empty-start-chip" onClick={onTemplates}>
          <SquaresFour size={16} aria-hidden />
          {t("Vorlagen", "Templates")}
        </button>
        <button type="button" className="empty-start-chip" onClick={onImport}>
          <DownloadSimple size={16} aria-hidden />
          {t("Import", "Import")}
        </button>
        {onDatabase && <Dropdown.Root open={more} onOpenChange={setMore}>
          <Dropdown.Trigger asChild>
            <button type="button" className="empty-start-chip empty-start-more" disabled={busy} aria-label={t("Mehr", "More")} title={t("Mehr", "More")}>
              <DotsThree size={18} weight="bold" aria-hidden />
            </button>
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <MenuContent collisionPadding={safeCollisionPadding()} className="dropdown empty-start-menu" side="top" align="start" sideOffset={6} aria-label={t("Datenbank anlegen", "Create a database")}>
              {VIEW_TYPES.map((type) => {
                const Icon = viewIcons[type];
                return (
                  <Dropdown.Item key={type} className="dropdown-item" onSelect={() => onDatabase(type, names[type])}>
                    <Icon size={16} aria-hidden />
                    {names[type]}
                  </Dropdown.Item>
                );
              })}
              <Dropdown.Separator className="dropdown-separator" />
              <Dropdown.Item className="dropdown-item" onSelect={onImport}>
                <DownloadSimple size={16} aria-hidden />
                {t("Importieren …", "Import …")}
              </Dropdown.Item>
            </MenuContent>
          </Dropdown.Portal>
        </Dropdown.Root>}
      </div>
    </div>
  );
}
