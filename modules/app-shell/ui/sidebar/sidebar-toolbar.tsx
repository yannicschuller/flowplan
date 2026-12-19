import type { useT } from "@/modules/i18n/ui/i18n";
import type { useWorkspaceLayout } from "../use-workspace-layout";
import { Bell, NotePencil, SidebarSimple } from "@phosphor-icons/react";
import { isPhoneLayout } from "@/modules/ui/phone-media";
// The top row of the sidebar: "close" at the left; the inbox (with its unread
// count, not on the phone's compact drawer: the bottom bar has it) and "new
// page" at the right.
export function SidebarToolbar({
  t,
  canCreate,
  newPageFromNavigation,
  setMobile,
  chooseCollapsed,
  inbox,
}: {
  t: ReturnType<typeof useT>;
  canCreate: boolean;
  newPageFromNavigation: (choose?: boolean) => void;
  setMobile: ReturnType<typeof useWorkspaceLayout>["setMobile"];
  chooseCollapsed: ReturnType<typeof useWorkspaceLayout>["chooseCollapsed"];
  // The inbox button's props and the unread count; none: not shown.
  inbox?: { props: Record<string, unknown> & { onClick: (e: React.MouseEvent) => void }; unread: number; selected: boolean };
}) {
  return (
    <div className="sidebar-toolbar flex items-center justify-between flex-none gap-(--action-gap)">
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
      <div className="sidebar-toolbar-end flex items-center gap-(--action-gap)">
        {inbox && (
          <button
            type="button"
            className={`icon-button sidebar-inbox${inbox.selected ? " selected" : ""}`}
            aria-label={inbox.unread > 0 ? t(`Posteingang, ${inbox.unread} ungelesen`, `Inbox, ${inbox.unread} unread`) : t("Posteingang", "Inbox")}
            title={t("Posteingang", "Inbox")}
            aria-current={inbox.selected ? "page" : undefined}
            data-shortcut="inbox"
            {...inbox.props}
          >
            <Bell size={19} aria-hidden="true" />
            {inbox.unread > 0 && <span className="notification-count rounded-control sidebar-inbox-count">{inbox.unread > 99 ? "99+" : inbox.unread}</span>}
          </button>
        )}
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
      </div>
    </div>
  );
}
