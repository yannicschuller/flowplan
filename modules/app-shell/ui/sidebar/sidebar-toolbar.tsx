import type { useT } from "@/modules/i18n/ui/i18n";
import type { useWorkspaceLayout } from "../use-workspace-layout";
import { Bell, NotePencil, SidebarSimple } from "@phosphor-icons/react";
import { isPhoneLayout } from "@/modules/ui/phone-media";
// The pages filter is always shown above the tree: the toolbar holds the
// inbox (a panel beside the sidebar, with its unread count), "new page" and
// "close".
export function SidebarToolbar({
  t,
  canCreate,
  newPageFromNavigation,
  setMobile,
  chooseCollapsed,
  unread,
  inboxOpen,
  toggleInbox,
}: {
  t: ReturnType<typeof useT>;
  canCreate: boolean;
  newPageFromNavigation: () => void;
  setMobile: ReturnType<typeof useWorkspaceLayout>["setMobile"];
  chooseCollapsed: ReturnType<typeof useWorkspaceLayout>["chooseCollapsed"];
  unread: number;
  inboxOpen: boolean;
  toggleInbox: () => void;
}) {
  const inboxLabel = unread > 0 ? t(`Posteingang, ${unread} ungelesen`, `Inbox, ${unread} unread`) : t("Posteingang", "Inbox");
  return (
    <div className="sidebar-toolbar flex items-center justify-end flex-none gap-(--action-gap)">
      <button
        type="button"
        className={`icon-button sidebar-inbox relative${inboxOpen ? " selected" : ""}`}
        aria-label={inboxLabel}
        aria-expanded={inboxOpen}
        title={t("Posteingang", "Inbox")}
        data-shortcut="inbox-toolbar"
        onClick={toggleInbox}
      >
        <Bell size={19} aria-hidden="true" weight={inboxOpen ? "fill" : "regular"} />
        {unread > 0 && (
          <span data-notification-count="" className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-destructive px-0.5 text-fixed-2xs font-bold leading-none text-destructive-foreground" aria-hidden="true">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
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
  );
}
