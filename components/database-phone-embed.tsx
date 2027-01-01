"use client";
// The tools of a database inside a page or record on phones (#2063), on one
// row with its view tabs (components/database-view.tsx): Search, "Ansicht"
// (sort, filter, group, properties, each the sheet of a database opened as a
// page), "Neu" and the database's "…" with import and export.
import { useEffect, type ComponentProps, type ReactNode, type RefObject } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { ArrowsInLineVertical, ArrowsOutLineVertical, Columns, DotsThree, DownloadSimple, Funnel, MagnifyingGlass, Rows, SlidersHorizontal, SortAscending } from "@phosphor-icons/react";
import * as Menu from "./page-menu";
import { ContactsLevel, type ContactsMenu } from "./contacts";
import { useT } from "./i18n";
import { useDatabaseExport } from "./record-export";
import { safeCollisionPadding } from "./safe-area";
import type { ViewTool } from "@/lib/view-toolbar";

const TOOL_ICONS: Record<ViewTool, ReactNode> = { sort: <SortAscending />, filter: <Funnel />, group: <Rows />, properties: <Columns /> };

export function PhoneEmbedTools({
  query,
  onSearch,
  tools,
  onTool,
  folds,
  onConfigure,
  children,
}: {
  query: string;
  // Left out where a view is not searched (study).
  onSearch?: () => void;
  // What the view offers, with what is set ("1 Filter").
  tools: { id: ViewTool; set?: string }[];
  onTool: (tool: ViewTool) => void;
  // All groups of a grouped table at once.
  folds?: { busy: boolean; fold: (collapsed: boolean) => void };
  onConfigure?: () => void;
  // "Neu" and the "…".
  children: ReactNode;
}) {
  const t = useT();
  const names: Record<ViewTool, string> = {
    sort: t("Sortieren", "Sort"),
    filter: t("Filtern", "Filter"),
    group: t("Gruppieren", "Group||action"),
    properties: t("Eigenschaften", "Properties"),
  };
  // The button stands out while the view leaves records out or orders them.
  const shaped = tools.filter((tool) => (tool.id === "filter" || tool.id === "sort") && tool.set).map((tool) => tool.set);
  return (
    <div className="database-tab-tools phone-embed-tools" role="group" aria-label={t("Werkzeuge der Ansicht", "View tools")}>
      {onSearch && (
        <button type="button" className={`phone-tool${query ? " active" : ""}`} aria-haspopup="dialog" onClick={onSearch}>
          <MagnifyingGlass size={17} />
          <span>{query ? t(`„${query}“`, `“${query}”`) : t("Suchen", "Search")}</span>
        </button>
      )}
      <Dropdown.Root>
        <Dropdown.Trigger asChild>
          <button type="button" className={`phone-tool${shaped.length ? " active" : ""}`} aria-label={[t("Ansicht", "View"), ...shaped].join(" · ")}>
            <SlidersHorizontal size={17} />
            <span>{t("Ansicht", "View")}</span>
          </button>
        </Dropdown.Trigger>
        <Dropdown.Portal>
          <Menu.Content sheet aria-label={t("Ansicht", "View")} collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
            {tools.map((tool) => (
              <Dropdown.Item key={tool.id} className="dropdown-item" onSelect={() => onTool(tool.id)}>
                {TOOL_ICONS[tool.id]}
                <span>{names[tool.id]}</span>
                {tool.set && <small className="dropdown-hint">{tool.set}</small>}
              </Dropdown.Item>
            ))}
            {folds && (
              <>
                <Dropdown.Separator className="dropdown-separator" />
                <Dropdown.Item className="dropdown-item" disabled={folds.busy} onSelect={() => folds.fold(true)}>
                  <ArrowsInLineVertical />
                  <span>{t("Alle Gruppen einklappen", "Collapse all groups")}</span>
                </Dropdown.Item>
                <Dropdown.Item className="dropdown-item" disabled={folds.busy} onSelect={() => folds.fold(false)}>
                  <ArrowsOutLineVertical />
                  <span>{t("Alle Gruppen ausklappen", "Expand all groups")}</span>
                </Dropdown.Item>
              </>
            )}
            {onConfigure && (
              <>
                <Dropdown.Separator className="dropdown-separator" />
                <Dropdown.Item className="dropdown-item" onSelect={onConfigure}>
                  <SlidersHorizontal />
                  <span>{t("Ansicht und Eigenschaften", "View and properties")}</span>
                </Dropdown.Item>
              </>
            )}
          </Menu.Content>
        </Dropdown.Portal>
      </Dropdown.Root>
      {children}
    </div>
  );
}

// The "…" at the row's end: the database's own menu (`menu`, for whoever may
// edit it) with what else the toolbar holds; readers get that alone.
export function PhoneEmbedMore({
  menu,
  items,
  exports,
  contacts,
}: {
  menu: (extra: ReactNode) => ReactNode;
  // Entries before the export (AI summary, import …), for the first level.
  items?: ReactNode;
  exports: Parameters<typeof useDatabaseExport>[0];
  contacts?: ComponentProps<typeof ContactsMenu>;
}) {
  const t = useT();
  const { items: exportItems } = useDatabaseExport(exports);
  const button = (contactsLevel?: ReactNode) => {
    const extra = (
      <>
        <Menu.First>{items}</Menu.First>
        <Menu.Sub label={t("Exportieren", "Export")} icon={<DownloadSimple />}>
          {exportItems}
        </Menu.Sub>
        {contactsLevel}
      </>
    );
    return (
      menu(extra) ?? (
        <Dropdown.Root>
          <Dropdown.Trigger asChild>
            <button type="button" title={t("Weitere Werkzeuge", "More tools")} aria-label={t("Weitere Werkzeuge", "More tools")}>
              <DotsThree size={20} />
            </button>
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <Menu.Content sheet collisionPadding={safeCollisionPadding()} className="dropdown" align="end" sideOffset={4}>
              {extra}
            </Menu.Content>
          </Dropdown.Portal>
        </Dropdown.Root>
      )
    );
  };
  return contacts ? <ContactsLevel {...contacts}>{button}</ContactsLevel> : button();
}

// Little of the tabs fits beside the tools: the current one in sight, moving
// the strip only (scrollIntoView would move the page to the database).
export function useCurrentTab(root: RefObject<HTMLElement | null>, on: boolean, viewId: string) {
  useEffect(() => {
    const tab = on ? root.current?.querySelector<HTMLElement>('.database-tabs > [aria-current="true"]') : null;
    if (tab?.parentElement) tab.parentElement.scrollLeft = tab.offsetLeft - Math.max(0, (tab.parentElement.clientWidth - tab.offsetWidth) / 2);
  }, [root, on, viewId]);
}
