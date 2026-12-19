// Up to this width dialogs and menus are the one bottom sheet (#1354):
// the Modal (components/ui.tsx), the menus (components/menu-sheet.tsx) and
// the context menus (components/context-menu.tsx). Its own module, so the
// menus need not import the Modal for it.
export const SHEET_MEDIA = "(max-width: 600px)";
