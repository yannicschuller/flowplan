import type { Dispatch, SetStateAction } from "react";
import type { useT } from "@/modules/i18n/ui/i18n";
import type { usePageSelection } from "./use-page-selection";
import { PAGES_BULK_MAX } from "@/modules/shared/bulk-limits";
import { runWorkspaceAction } from "../background-tasks";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent } from "@/modules/ui/ui/menu-sheet";
import { DotsThree } from "@phosphor-icons/react";
import type { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
export function PageSelectionBar({
  safePadding,
  selecting,
  selectedPages,
  t,
  clearSelection,
  tooManyPages,
  bulkBusy,
  setBulkTarget,
  setBulkAsRecords,
  setBulkDialog,
  bulkPages,
  selectionMenuItems,
}: {
  safePadding: ReturnType<typeof safeCollisionPadding>;
  selecting: boolean;
  selectedPages: string[];
  t: ReturnType<typeof useT>;
  clearSelection: ReturnType<typeof usePageSelection>["clearSelection"];
  tooManyPages: boolean;
  bulkBusy: boolean;
  setBulkTarget: Dispatch<SetStateAction<string>>;
  setBulkAsRecords: Dispatch<SetStateAction<boolean>>;
  setBulkDialog: Dispatch<SetStateAction<"move" | "delete" | null>>;
  bulkPages: ReturnType<typeof usePageSelection>["bulkPages"];
  selectionMenuItems: ReturnType<typeof usePageSelection>["selectionMenuItems"];
}) {
  return (
    <>
    {(selecting || selectedPages.length > 0) && (
      <div
        className="page-selection-bar position-sticky top-fixed-40 z-3 [box-shadow:theme(--selection-bar-shadow)] flex flex-wrap items-center gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-10)] m-[theme(--spacing-fixed-4)_theme(--spacing-fixed-12)_theme(--spacing-fixed-8)] p-[theme(--spacing-fixed-6)_theme(--spacing-fixed-10)] rounded-[theme(--spacing-fixed-8)] [background:var(--surface)] [font-size:var(--text-sm)]"
        role="toolbar"
        aria-label={t("Seitenauswahl", "Page selection")}
      >
        <span>{selectedPages.length} {t("ausgewählt", "selected")}</span>
        {/* Two lines: the count and "Fertig", the actions below – in the
            narrow sidebar they wrapped into three uneven ones. */}
        <button className="text-button page-selection-done" onClick={clearSelection}>
          {t("Fertig", "Done")}
        </button>
        {tooManyPages && (
          <p className="page-selection-limit basis-full m-[0] text-muted-foreground [font-size:var(--text-xs)]" role="status">
            {t(
              `Höchstens ${PAGES_BULK_MAX} Seiten auf einmal. Wähle weniger Seiten aus, um sie zu verschieben, zu duplizieren oder in den Papierkorb zu legen.`,
              `At most ${PAGES_BULK_MAX} pages at a time. Select fewer pages to move, duplicate or trash them.`,
            )}
          </p>
        )}
        <div className="page-selection-actions basis-full flex flex-wrap items-center gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-10)]">
          <button
            className="text-button"
            disabled={!selectedPages.length || bulkBusy || tooManyPages}
            onClick={() => {
              setBulkTarget("");
              setBulkAsRecords(true);
              setBulkDialog("move");
            }}
          >
            {t("Verschieben", "Move")}
          </button>
          <button
            className="text-button"
            disabled={!selectedPages.length || bulkBusy || tooManyPages}
            onClick={() => runWorkspaceAction(bulkPages("duplicate"))}
          >
            {t("Duplizieren", "Duplicate")}
          </button>
          <button
            className="text-button danger"
            disabled={!selectedPages.length || bulkBusy || tooManyPages}
            onClick={() => setBulkDialog("delete")}
          >
            {t("Papierkorb", "Trash")}
          </button>
          <Dropdown.Root modal={false}>
            <Dropdown.Trigger asChild>
              <button
                className="text-button"
                disabled={!selectedPages.length || bulkBusy}
                aria-label={t("Weitere Aktionen für die Auswahl", "More actions for the selection")}
                title={t("Weitere Aktionen", "More actions")}
              >
                <DotsThree size={16} />
              </button>
            </Dropdown.Trigger>
            <Dropdown.Portal>
              <MenuContent
                className="dropdown"
                align="end"
                sideOffset={4}
                collisionPadding={safePadding}
                aria-label={t("Weitere Aktionen für die Auswahl", "More actions for the selection")}
              >
                {selectionMenuItems()}
              </MenuContent>
            </Dropdown.Portal>
          </Dropdown.Root>
        </div>
      </div>
    )}
    </>
  );
}
