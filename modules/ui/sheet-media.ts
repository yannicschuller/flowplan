// Up to this width dialogs and menus are the one bottom sheet (#1354):
// the Modal (modules/ui/ui/ui.tsx), the menus (modules/ui/ui/menu-sheet.tsx) and
// the context menus (modules/ui/ui/context-menu.tsx). Its own module, so the
// menus need not import the Modal for it.
export const SHEET_MEDIA = "(max-width: 600px)";
