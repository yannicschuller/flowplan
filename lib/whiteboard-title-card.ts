// The title card of a whiteboard page (#994, components/whiteboard/title-card.tsx):
// the board fills the page, title, icon, tags and properties float in a
// small card at its top left. Collapsed it shows only the title. Whether it
// is collapsed is kept per device (not per page): phones start collapsed,
// larger screens open, until the person chooses. Free of React and the DOM.

export const TITLE_CARD_KEY = "flowplan-whiteboard-title-card";
export type TitleCardChoice = "open" | "collapsed";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const storage = (): Store | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

// The stored choice, or null when there is none (or it is unreadable).
export function readTitleCard(store: Store | null = storage()): TitleCardChoice | null {
  try {
    const value = store?.getItem(TITLE_CARD_KEY);
    return value === "open" || value === "collapsed" ? value : null;
  } catch {
    return null;
  }
}

export function writeTitleCard(choice: TitleCardChoice, store: Store | null = storage()) {
  try {
    store?.setItem(TITLE_CARD_KEY, choice);
  } catch {}
}

// Collapsed: as chosen on this device, otherwise on phones only.
export function titleCardCollapsed(choice: TitleCardChoice | null, phone: boolean) {
  return choice ? choice === "collapsed" : phone;
}

// The whiteboard of a page fills the page with the title card over it
// unless something else stands in for the board – a lock screen, or a page
// whose board did not come – or a page made offline that still waits for
// the server, which keeps its notice above the board (#370).
export function boardFillsPage(page: { kind: string }, loaded: { whiteboard?: unknown; locked?: unknown; offlineNew?: boolean }) {
  return page.kind === "whiteboard" && !!loaded.whiteboard && !loaded.locked && !loaded.offlineNew;
}
