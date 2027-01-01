// One floating menu per text at a time: the menu over a selection
// (components/text-menu.tsx), a block's menu (components/document-block-
// controls.tsx) and the "/" menu (components/editor.tsx) are components of
// their own and open by mouse, keys and touch in any order. Whichever opens
// says so on the editor's element; the others close. So do chosen blocks
// (⌘A twice, a handle), as "block".
const FLOATING_MENU_EVENT = "flowplan:floating-menu";
export type FloatingMenu = "text" | "block" | "slash";

export function floatingMenuOpened(text: Element, menu: FloatingMenu) {
  text.dispatchEvent(new CustomEvent(FLOATING_MENU_EVENT, { detail: menu }));
}

// Calls `close` when another menu than `menu` opens; returns the way out.
export function onOtherFloatingMenu(text: Element, menu: FloatingMenu, close: () => void): () => void {
  const opened = (event: Event) => {
    if ((event as CustomEvent<FloatingMenu>).detail !== menu) close();
  };
  text.addEventListener(FLOATING_MENU_EVENT, opened);
  return () => text.removeEventListener(FLOATING_MENU_EVENT, opened);
}
