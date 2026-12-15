import type { Dispatch, SetStateAction, RefObject } from "react";
import type { useT } from "@/modules/i18n/ui/i18n";
import type { useWorkspaceLayout } from "../use-workspace-layout";
import { FunnelSimple, Tray, NotePencil, SidebarSimple } from "@phosphor-icons/react";
import { isPhoneLayout } from "@/modules/ui/phone-media";
export function SidebarToolbar({
  filterToggle,
  t,
  filterOpen,
  setTreeFilter,
  setFilterOpen,
  inboxAction,
  canCreate,
  newPageFromNavigation,
  setMobile,
  chooseCollapsed,
}: {
  filterToggle: RefObject<HTMLButtonElement | null>;
  t: ReturnType<typeof useT>;
  filterOpen: boolean;
  setTreeFilter: Dispatch<SetStateAction<string>>;
  setFilterOpen: Dispatch<SetStateAction<boolean>>;
  inboxAction: { "data-open-place": string; onClick: (e: React.MouseEvent) => void; onAuxClick: (e: React.MouseEvent) => boolean };
  canCreate: boolean;
  newPageFromNavigation: () => void;
  setMobile: ReturnType<typeof useWorkspaceLayout>["setMobile"];
  chooseCollapsed: ReturnType<typeof useWorkspaceLayout>["chooseCollapsed"];
}) {
  return (
    <>
    <div className="sidebar-toolbar flex items-center flex-none gap-(--action-gap)">
      <button
        ref={filterToggle}
        type="button"
        className="icon-button tree-filter-toggle"
        aria-label={t("Seiten filtern", "Filter pages")}
        title={t("Seiten filtern", "Filter pages")}
        aria-expanded={filterOpen}
        aria-controls={filterOpen ? "sidebar-filter" : undefined}
        onClick={() => {
          if (filterOpen) setTreeFilter("");
          setFilterOpen(!filterOpen);
        }}
      >
        <FunnelSimple size={17} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="icon-button sidebar-inbox"
        aria-label={t("Posteingang öffnen", "Open inbox")}
        title={t("Posteingang öffnen", "Open inbox")}
        {...inboxAction}
      >
        <Tray size={19} aria-hidden="true" />
      </button>
      {canCreate && (
        <button
          type="button"
          className="icon-button sidebar-new-page"
          aria-label={t("Neue Seite", "New page")}
          title={t("Neue Seite", "New page")}
          onClick={newPageFromNavigation}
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
    </>
  );
}
