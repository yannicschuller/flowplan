// Where the tab layouts of components/frame-tabs.tsx are kept (localStorage
// and the browser tab's sessionStorage), and forgetting them. Without imports:
// app/error.tsx uses it, and it loads on every page.

export const TABS_STORE_PREFIX = "flowplan-tabs:";
export const tabsStoreKey = (userId: string, workspaceId: string) => `${TABS_STORE_PREFIX}${userId}:${workspaceId}`;

// Forgets every kept tab layout of this device and browser tab, so the
// next start opens only the address – the way out of an error screen that
// a restored tab would bring back on every start (#950: the desktop app
// reopens its last layout).
export function forgetTabLayouts() {
  for (const storage of [() => sessionStorage, () => localStorage]) {
    try {
      const store = storage();
      const keys: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (key?.startsWith(TABS_STORE_PREFIX)) keys.push(key);
      }
      for (const key of keys) store.removeItem(key);
    } catch {}
  }
}
