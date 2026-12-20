// "Add view to sidebar" in a database's view menu: the database view asks,
// the sidebar (modules/app-shell/ui/sidebar/use-sidebar-tabs.ts) puts the
// view into the chosen tab as a "database view" section. A browser event
// joins the two, as the database view sits below the shell.
const NAME = "flowplan:sidebar-view-shortcut";

export type SidebarViewShortcut = { workspaceId: string; pageId: string; viewId: string };

export function requestSidebarViewShortcut(detail: SidebarViewShortcut) {
  window.dispatchEvent(new CustomEvent<SidebarViewShortcut>(NAME, { detail }));
}

// Returns the function that stops listening.
export function watchSidebarViewShortcut(handler: (shortcut: SidebarViewShortcut) => void) {
  const listener = (e: Event) => {
    if (e instanceof CustomEvent) handler(e.detail);
  };
  window.addEventListener(NAME, listener);
  return () => window.removeEventListener(NAME, listener);
}
