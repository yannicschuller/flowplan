"use client";
// The inbox as a panel (390px) at the left edge of the content area, over the
// page, beside the sidebar: the page behind stays where it is. The bell in
// the sidebar's head, the shortcut G I and #inbox open it; its close button
// and Escape (while the focus is in the panel) close it. The phone shows the
// inbox as a screen of its own (page-view/shell-screens.tsx).
import { useRef } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { Inbox } from "@/modules/notifications/ui/inbox";
import { runWorkspaceAction } from "./background-tasks";
import type { ShellModel } from "./shell-model";

export function InboxPanel({ shell }: { shell: ShellModel }) {
  "use no memo";
  const { core, dialogs, env, sidebarModel } = shell;
  const { act, boot } = core;
  const { inboxPanel, setInboxPanel } = dialogs;
  const { clock, locale, phone, t } = env;
  const { openAddedWorkspace, openNotification, unreadNotifications } = sidebarModel;
  const panel = useRef<HTMLElement>(null);
  const shownHere = inboxPanel && !phone;
  // The focus moves in, so Escape closes it at once; closing gives it back to
  // where it came from (the sidebar's bell when it came from nowhere).
  useLayoutSync(() => {
    if (!shownHere) return;
    const from = document.activeElement;
    const own = panel.current;
    own?.focus({ preventScroll: true });
    return () => {
      const now = document.activeElement;
      if (now && now !== document.body && !own?.contains(now)) return;
      const back = from instanceof HTMLElement && from !== document.body && from.isConnected ? from : document.querySelector<HTMLElement>('[data-shortcut="inbox-toolbar"]');
      back?.focus({ preventScroll: true });
    };
  }, [shownHere]);
  if (!shownHere) return null;
  return (
    // A zero-height anchor at the top of the main area: the panel hangs from
    // it, over the top bar, down to the bottom of the window.
    <div className="relative z-40 h-0 w-full flex-none">
      <aside
        ref={panel}
        tabIndex={-1}
        aria-label={t("Posteingang", "Inbox")}
        data-inbox-panel=""
        className="absolute top-0 left-0 flex w-97.5 max-w-full flex-col overflow-hidden border-r border-border bg-background shadow-md outline-none"
        style={{ height: "var(--shell-height, 100dvh)" }}
        onKeyDown={(e) => {
          // Escape of a menu opened from the panel belongs to the menu (its
          // content stands outside the panel in the document).
          if (e.key !== "Escape" || e.defaultPrevented || !(e.target instanceof Node) || !e.currentTarget.contains(e.target)) return;
          setInboxPanel(false);
        }}
      >
        <Inbox
          notifications={boot.notifications}
          more={!!boot.notificationsMore}
          unread={unreadNotifications}
          members={boot.members}
          workspaces={boot.workspaces}
          clock={clock}
          locale={locale}
          act={act}
          onOpen={openNotification}
          onWorkspace={(n, id, hash) => runWorkspaceAction(openAddedWorkspace(n, id, hash))}
          onClose={() => setInboxPanel(false)}
        />
      </aside>
    </div>
  );
}
