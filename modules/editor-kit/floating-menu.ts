// One floating menu per text at a time: the menu over a selection
// (modules/documents/ui/text-menu.tsx), a block's menu (modules/documents/ui/document-block-
// controls.tsx) and the "/" menu (modules/screens/ui/editor.tsx) are components of
// their own and open by mouse, keys and touch in any order. Whichever opens
// says so on the editor's element; the others close.
const FLOATING_MENU_EVENT = "flowplan:floating-menu";
export type FloatingMenu = "text" | "block" | "slash";

export function floatingMenuOpened(text: Element, menu: FloatingMenu) {
  text.dispatchEvent(new CustomEvent(FLOATING_MENU_EVENT, { detail: menu }));
}

// Calls `close` when another menu than `menu` opens; returns the way out.
export function onOtherFloatingMenu(text: Element, menu: FloatingMenu, close: () => void): () => void {
  const opened = (event: Event) => {
    if (event instanceof CustomEvent && event.detail !== menu) close();
  };
  text.addEventListener(FLOATING_MENU_EVENT, opened);
  return () => text.removeEventListener(FLOATING_MENU_EVENT, opened);
}
