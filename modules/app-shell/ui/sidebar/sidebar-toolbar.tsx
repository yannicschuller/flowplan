import type { useT } from "@/modules/i18n/ui/i18n";
import type { useWorkspaceLayout } from "../use-workspace-layout";
import { NotePencil, SidebarSimple } from "@phosphor-icons/react";
import { isPhoneLayout } from "@/modules/ui/phone-media";
// The pages filter is always shown above the tree and the inbox is in the
// navigation below, so the toolbar holds only "new page" and "close".
export function SidebarToolbar({
  t,
  canCreate,
  newPageFromNavigation,
  setMobile,
  chooseCollapsed,
}: {
  t: ReturnType<typeof useT>;
  canCreate: boolean;
  newPageFromNavigation: (choose?: boolean) => void;
  setMobile: ReturnType<typeof useWorkspaceLayout>["setMobile"];
  chooseCollapsed: ReturnType<typeof useWorkspaceLayout>["chooseCollapsed"];
}) {
  return (
    <div className="sidebar-toolbar flex items-center justify-end flex-none gap-(--action-gap)">
      {canCreate && (
        <button
          type="button"
          className="icon-button sidebar-new-page"
          aria-label={t("Neue Seite", "New page")}
          title={t("Neue Seite (Umschalt: mit Auswahl)", "New page (Shift: choose kind)")}
          onClick={(e) => newPageFromNavigation(e.shiftKey)}
        >
          <NotePencil size={19} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        className="icon-button sidebar-hide"
        aria-label={t("Navigation schließen", "Close navigation")}
        title={t("Navigation schließen", "Close navigation")}
        onClick={() => {
          setMobile(false);
          if (!isPhoneLayout()) chooseCollapsed(true);
        }}
      >
        <SidebarSimple size={19} />
      </button>
    </div>
  );
}
