// The person's sidebar (modules/shared/sidebar-layout.ts) in the browser:
// the layout the server last confirmed, set from the bootstrap
// (modules/app-shell/ui/preferences/use-shell-preferences.ts), and the
// changes on their way, each a named operation – a pure function of the
// layout it is made on. What shows is the confirmed layout with every
// pending change made on it again, at once.
//
// The changes go to the server one after the other, in the order they
// were made, each made on the layout confirmed by then and sent with it as
// `base`. Refused as made on an older layout (409, changed in another tab
// or on another device): the layout is loaded again, the change made once
// more on it after a short wait, up to STALE_ATTEMPTS times. Still refused,
// the queue stops and the transport hears of the 409 (`stalled`): that
// change and every later one stay pending and shown, none sent or settled
// out of turn. An edit settles only when its change leaves the queue –
// saved, nothing left to change, or refused (`refused`) on a later run. The next edit, the next layout from the server or – whichever
// comes first – a retry after STALL_RETRY_MS starts it again, from the
// stalled change on, in the same order. Any other failure drops
// that change only; the later ones follow. A bootstrap arriving while
// changes are on their way is older than what shows and is ignored.
import { z } from "zod";
import { useSyncExternalStore } from "react";
import { parsedJson, type JsonValue } from "@/modules/shared/json-value";
import { defaultSidebarLayout, sameSidebarLayout, sidebarLayoutOf,
  sidebarLayoutProblem, tabIdOfStored, type SidebarLayout, type SidebarLayoutOp,
  type SidebarLayoutProblem } from "@/modules/shared/sidebar-layout";

export type SidebarLayoutTransport<Answer> = {
  // Sends the layout with the base it was made on (profile.sidebarLayout).
  save: (layout: SidebarLayout, base: SidebarLayout) => Promise<Answer>;
  // The layout as the server has it now (profile.sidebarLayoutState).
  reload: () => Promise<Answer>;
  // The change stalled (refused as stale STALE_ATTEMPTS times): it stays
  // queued and its edit unsettled; told for a notice.
  stalled?: (cause: Error | JsonValue | undefined) => void;
};
const answerSchema = z.object({ sidebarLayout: parsedJson.optional() });
const statusSchema = z.object({ status: z.number().optional() });
const isStale = (cause: Error | JsonValue | undefined) => statusSchema.safeParse(cause).data?.status === 409;
export const STALE_ATTEMPTS = 4;
// A change refused before it is queued: made on what shows, it would break
// a cap (too many rows, too large) – the server would refuse it (400), so
// nothing is shown or sent. `problem` names the cap for the message.
export class SidebarLayoutRefusedError extends Error {
  constructor(
    readonly op: string,
    readonly problem: SidebarLayoutProblem,
  ) {
    super(`The sidebar change "${op}" was refused: ${problem}`);
    this.name = "SidebarLayoutRefusedError";
  }
}
const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

type Pending = {
  op: SidebarLayoutOp;
  send: (layout: SidebarLayout, base: SidebarLayout) => Promise<JsonValue | undefined>;
  reload: () => Promise<JsonValue | undefined>;
  // Settles the edit: when saved (or nothing to save), or when it failed.
  saved: () => void;
  failed: (cause: Error | JsonValue | undefined) => void;
  stalled: (cause: Error | JsonValue | undefined) => void;
};

// After a stall the queue starts again by itself, a little later each time
// it stalls in a row – so a change is never left unsent while the tab
// stays open and nothing else happens.
export const STALL_RETRY_MS = [2000, 5000, 15000, 30000];
const timer = (ms: number, run: () => void) => {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
};

export function createSidebarLayoutStore({
  wait = pause,
  later = timer,
}: {
  wait?: (ms: number) => Promise<void>;
  // Runs `run` once after `ms`; answers what cancels it.
  later?: (ms: number, run: () => void) => () => void;
} = {}) {
  let confirmed = defaultSidebarLayout();
  let shown = confirmed;
  const pending: Pending[] = [];
  const listeners = new Set<() => void>();
  // The queue is being worked through now / stopped at a change refused
  // as stale STALE_ATTEMPTS times.
  let running = false;
  let stalled = false;
  // Stalls in a row, and the retry waiting after the last one.
  let stalls = 0;
  let cancelRetry: (() => void) | null = null;
  const show = () => {
    const next = pending.reduce((layout, entry) => entry.op.apply(layout), confirmed);
    if (sameSidebarLayout(next, shown)) return;
    shown = next;
    listeners.forEach((listener) => listener());
  };
  const stated = (answer: JsonValue | undefined) => answerSchema.safeParse(answer).data?.sidebarLayout;
  // The change made on the confirmed layout and sent; nothing to send when
  // it changes nothing there.
  // A change that no longer fits the confirmed layout is refused (dropped,
  // the queue goes on).
  const send = async (entry: Pending) => {
    const refused = entry.op.refused?.(confirmed);
    if (refused) throw refused;
    const base = confirmed;
    const next = entry.op.apply(base);
    if (sameSidebarLayout(next, base)) return;
    const layout = stated(await entry.send(next, base));
    confirmed = layout === undefined ? next : sidebarLayoutOf(layout);
    entry.op.saved?.(base);
  };
  // Sends the change; answers the 409 that stalls it after STALE_ATTEMPTS
  // refusals, throws any other failure.
  const run = async (entry: Pending): Promise<Error | JsonValue | undefined> => {
    for (let attempt = 1; ; attempt++) {
      try {
        await send(entry);
        return undefined;
      } catch (e) {
        const cause = e instanceof Error ? e : parsedJson.safeParse(e).data;
        if (!isStale(cause)) throw e;
        const fresh = stated(await entry.reload());
        if (fresh !== undefined) confirmed = sidebarLayoutOf(fresh);
        show();
        if (attempt >= STALE_ATTEMPTS) return cause;
        await wait(100 * 2 ** (attempt - 1));
      }
    }
  };
  // Works through the pending changes from the first, in order, until none
  // are left or one stalls.
  const drain = async () => {
    if (running) return;
    running = true;
    stalled = false;
    try {
      while (pending.length && !stalled) {
        const entry = pending[0];
        try {
          const stale = await run(entry);
          if (stale !== undefined) {
            stalled = true;
            entry.stalled(stale);
          } else {
            pending.shift();
            entry.saved();
          }
        } catch (e) {
          pending.shift();
          entry.failed(e instanceof Error ? e : parsedJson.safeParse(e).data);
        }
        show();
      }
    } finally {
      running = false;
    }
    if (!stalled) stalls = 0;
    else {
      stalls++;
      cancelRetry = later(STALL_RETRY_MS[Math.min(stalls, STALL_RETRY_MS.length) - 1], () => {
        cancelRetry = null;
        resume();
      });
    }
  };
  // drain settles every edit itself; anything thrown past it is a bug and
  // is raised where it shows (the console, the error reporter).
  // An edit, a bootstrap or the retry's timer: whichever comes first
  // starts the queue, the others then find it running.
  const resume = () => {
    cancelRetry?.();
    cancelRetry = null;
    drain().catch((e) => {
      queueMicrotask(() => {
        throw e;
      });
    });
  };
  return {
    layout: () => shown,
    confirmed: () => confirmed,
    pendingCount: () => pending.length,
    stalled: () => stalled,
    fromServer(value: JsonValue | undefined) {
      if (pending.length && !stalled) return;
      confirmed = sidebarLayoutOf(value);
      show();
      if (pending.length) resume();
    },
    edit<Answer>(op: SidebarLayoutOp, transport: SidebarLayoutTransport<Answer>): Promise<void> {
      const refused = op.refused?.(shown);
      if (refused) return Promise.reject(refused);
      const next = op.apply(shown);
      const problem = sameSidebarLayout(next, shown) ? null : sidebarLayoutProblem(next);
      if (problem) return Promise.reject(new SidebarLayoutRefusedError(op.name, problem));
      return new Promise<void>((resolve, reject) => {
        pending.push({
          op,
          send: async (layout, base) => parsedJson.safeParse(await transport.save(layout, base)).data,
          reload: async () => parsedJson.safeParse(await transport.reload()).data,
          saved: resolve,
          failed: reject,
          stalled: (cause) => transport.stalled?.(cause),
        });
        show();
        resume();
      });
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
