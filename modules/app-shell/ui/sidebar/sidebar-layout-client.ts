// The person's sidebar (modules/shared/sidebar-layout.ts) in the browser:
// the layout the server last confirmed, set from the bootstrap
// (modules/app-shell/ui/preferences/use-shell-preferences.ts), and the
// changes on their way, each a named operation – a pure function of the
// layout it is made on. What shows is the confirmed layout with every
// pending change made on it again, at once.
//
// The changes go to the server one after the other, each made on the
// layout confirmed by then and sent with it as `base`. Refused as made on
// an older layout (409, changed in another tab or on another device): the
// layout is loaded again, the change made once more on it after a short
// wait, up to STALE_ATTEMPTS times. Still refused, the edit fails with the
// server's 409 and the change stays pending and shown; it is sent again
// with the next edit or the next layout from the server. Any other failure
// drops that change only; the later ones stay. A bootstrap arriving while
// changes are on their way is older than what shows and is ignored.
import { z } from "zod";
import { useSyncExternalStore } from "react";
import { parsedJson, type JsonValue } from "@/modules/shared/json-value";
import { defaultSidebarLayout, sameSidebarLayout, sidebarLayoutOf, tabIdOfStored, type SidebarLayout, type SidebarLayoutOp } from "@/modules/shared/sidebar-layout";

export type SidebarLayoutTransport<Answer> = {
  // Sends the layout with the base it was made on (profile.sidebarLayout).
  save: (layout: SidebarLayout, base: SidebarLayout) => Promise<Answer>;
  // The layout as the server has it now (profile.sidebarLayoutState).
  reload: () => Promise<Answer>;
};
const answerSchema = z.object({ sidebarLayout: parsedJson.optional() });
const statusSchema = z.object({ status: z.number().optional() });
const isStale = (cause: Error | JsonValue | undefined) => statusSchema.safeParse(cause).data?.status === 409;
export const STALE_ATTEMPTS = 4;
const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

type Pending = {
  op: SidebarLayoutOp;
  send: (layout: SidebarLayout, base: SidebarLayout) => Promise<JsonValue | undefined>;
  reload: () => Promise<JsonValue | undefined>;
  // Refused as stale STALE_ATTEMPTS times: shown, waiting to be sent again.
  stalled: boolean;
  // Why its last attempt failed (the edit that started it was told).
  failure?: unknown;
};

export function createSidebarLayoutStore({ wait = pause }: { wait?: (ms: number) => Promise<void> } = {}) {
  let confirmed = defaultSidebarLayout();
  let shown = confirmed;
  const pending: Pending[] = [];
  const listeners = new Set<() => void>();
  let queue: Promise<unknown> = Promise.resolve();
  const show = () => {
    const next = pending.reduce((layout, entry) => entry.op.apply(layout), confirmed);
    if (sameSidebarLayout(next, shown)) return;
    shown = next;
    listeners.forEach((listener) => listener());
  };
  const stated = (answer: JsonValue | undefined) => answerSchema.safeParse(answer).data?.sidebarLayout;
  // The change made on the confirmed layout and sent; nothing to send when
  // it changes nothing there.
  const send = async (entry: Pending) => {
    const next = entry.op.apply(confirmed);
    if (sameSidebarLayout(next, confirmed)) return;
    const layout = stated(await entry.send(next, confirmed));
    confirmed = layout === undefined ? next : sidebarLayoutOf(layout);
  };
  const run = async (entry: Pending) => {
    for (let attempt = 1; ; attempt++) {
      try {
        await send(entry);
        return;
      } catch (e) {
        if (!isStale(e instanceof Error ? e : parsedJson.safeParse(e).data)) throw e;
        const fresh = stated(await entry.reload());
        if (fresh !== undefined) confirmed = sidebarLayoutOf(fresh);
        show();
        if (attempt >= STALE_ATTEMPTS) {
          entry.stalled = true;
          entry.failure = e;
          throw e;
        }
        await wait(100 * 2 ** (attempt - 1));
      }
    }
  };
  // Through the queue; the entry leaves the pending changes when sent or
  // dropped, and stays (shown) when stalled.
  const enqueue = (entry: Pending) => {
    entry.stalled = false;
    const done = queue
      .then(() => run(entry))
      .finally(() => {
        if (!entry.stalled) pending.splice(pending.indexOf(entry), 1);
        show();
      });
    queue = Promise.allSettled([done]);
    return done;
  };
  // Stalled changes are sent again; their failure was reported when it
  // happened, so a new one is only kept (still stalled).
  const retryStalled = () => {
    for (const entry of pending.filter((p) => p.stalled))
      enqueue(entry).catch((e) => {
        entry.failure = e;
      });
  };
  return {
    layout: () => shown,
    confirmed: () => confirmed,
    pendingCount: () => pending.length,
    stalledCount: () => pending.filter((entry) => entry.stalled).length,
    fromServer(value: JsonValue | undefined) {
      if (pending.some((entry) => !entry.stalled)) return;
      confirmed = sidebarLayoutOf(value);
      show();
      retryStalled();
    },
    edit<Answer>(op: SidebarLayoutOp, transport: SidebarLayoutTransport<Answer>): Promise<void> {
      retryStalled();
      const entry: Pending = {
        op,
        send: async (layout, base) => parsedJson.safeParse(await transport.save(layout, base)).data,
        reload: async () => parsedJson.safeParse(await transport.reload()).data,
        stalled: false,
      };
      pending.push(entry);
      show();
      return enqueue(entry);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const store = createSidebarLayoutStore();
const fallback = defaultSidebarLayout();
export const sidebarLayoutNow = () => store.layout();
export const setSidebarLayoutFromServer = (value: JsonValue | undefined) => store.fromServer(value);
export const editSidebarLayout = <Answer>(op: SidebarLayoutOp, transport: SidebarLayoutTransport<Answer>) => store.edit(op, transport);
export function useSidebarLayout(): SidebarLayout {
  return useSyncExternalStore(store.subscribe, store.layout, () => fallback);
}

// The tab chosen on this device, by its id (null: never chosen here, or no
// storage). Before the layout the device kept the tab's name under another
// key ("pages", "calendar" …); that value is turned into an id once, on the
// first read, and the old key removed – so a custom tab may be called
// "pages" without being taken for Home.
const SIDEBAR_TAB_KEY = "flowplan.sidebar-tab-id";
const LEGACY_SIDEBAR_TAB_KEY = "flowplan.sidebar-tab";
type TabStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
export function storedSidebarTabId(storage: TabStorage | null = safeStorage()): string | null {
  try {
    const stored = storage?.getItem(SIDEBAR_TAB_KEY);
    if (stored) return stored;
    const legacy = storage?.getItem(LEGACY_SIDEBAR_TAB_KEY);
    if (!storage || !legacy) return null;
    const id = tabIdOfStored(legacy);
    storage.setItem(SIDEBAR_TAB_KEY, id);
    storage.removeItem(LEGACY_SIDEBAR_TAB_KEY);
    return id;
  } catch {
    return null;
  }
}
// Every tab chosen is kept, Home too: a missing entry means only that none
// was ever chosen here (the first tab shown then).
export function storeSidebarTabId(tab: string, storage: TabStorage | null = safeStorage()) {
  try {
    storage?.setItem(SIDEBAR_TAB_KEY, tab);
    storage?.removeItem(LEGACY_SIDEBAR_TAB_KEY);
  } catch {
    // Private mode or storage switched off: only for this visit.
  }
}
