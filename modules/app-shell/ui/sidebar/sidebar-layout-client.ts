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
// layout is loaded again and the change made once more on it – the
// changes after it follow on top. Any other failure drops that change only;
// the later ones stay. A bootstrap arriving while changes are pending is
// older than what shows and is ignored.
import { z } from "zod";
import { useSyncExternalStore } from "react";
import { parsedJson, type JsonValue } from "@/modules/shared/json-value";
import { defaultSidebarLayout, sameSidebarLayout, sidebarLayoutOf, type SidebarLayout, type SidebarLayoutOp } from "@/modules/shared/sidebar-layout";

export type SidebarLayoutTransport<Answer> = {
  // Sends the layout with the base it was made on (profile.sidebarLayout).
  save: (layout: SidebarLayout, base: SidebarLayout) => Promise<Answer>;
  // The layout as the server has it now (profile.sidebarLayoutState).
  reload: () => Promise<Answer>;
};
const answerSchema = z.object({ sidebarLayout: parsedJson.optional() });
const statusSchema = z.object({ status: z.number().optional() });
const isStale = (cause: Error | JsonValue | undefined) => statusSchema.safeParse(cause).data?.status === 409;

type Pending = { op: SidebarLayoutOp; send: (layout: SidebarLayout, base: SidebarLayout) => Promise<JsonValue | undefined>; reload: () => Promise<JsonValue | undefined> };

export function createSidebarLayoutStore() {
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
    try {
      await send(entry);
    } catch (e) {
      if (!isStale(e instanceof Error ? e : parsedJson.safeParse(e).data)) throw e;
      const fresh = stated(await entry.reload());
      if (fresh !== undefined) confirmed = sidebarLayoutOf(fresh);
      show();
      await send(entry);
    }
  };
  return {
    layout: () => shown,
    confirmed: () => confirmed,
    pendingCount: () => pending.length,
    fromServer(value: JsonValue | undefined) {
      if (pending.length) return;
      confirmed = sidebarLayoutOf(value);
      show();
    },
    edit<Answer>(op: SidebarLayoutOp, transport: SidebarLayoutTransport<Answer>): Promise<void> {
      const entry: Pending = {
        op,
        send: async (layout, base) => parsedJson.safeParse(await transport.save(layout, base)).data,
        reload: async () => parsedJson.safeParse(await transport.reload()).data,
      };
      pending.push(entry);
      show();
      const done = queue
        .then(() => run(entry))
        .finally(() => {
          pending.splice(pending.indexOf(entry), 1);
          show();
        });
      queue = Promise.allSettled([done]);
      return done;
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

// The tab chosen on this device, by its id (null: none stored, or no
// storage). Before the layout it held "pages" or "calendar"
// (modules/shared/sidebar-layout.ts resolveSidebarTabId maps them).
const SIDEBAR_TAB_KEY = "flowplan.sidebar-tab";
function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}
export function storedSidebarTabId(storage: Pick<Storage, "getItem"> | null = safeStorage()): string | null {
  try {
    return storage?.getItem(SIDEBAR_TAB_KEY) ?? null;
  } catch {
    return null;
  }
}
export function storeSidebarTabId(tab: string, storage: Pick<Storage, "setItem" | "removeItem"> | null = safeStorage()) {
  try {
    if (tab === "home") storage?.removeItem(SIDEBAR_TAB_KEY);
    else storage?.setItem(SIDEBAR_TAB_KEY, tab);
  } catch {
    // Private mode or storage switched off: only for this visit.
  }
}
