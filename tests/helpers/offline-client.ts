import assert from "node:assert/strict";
import { Window } from "happy-dom";
import type { useOfflineQueue } from "../../modules/offline/ui/offline-queue";
import type { applyQueue } from "../../modules/offline/offline-queue";
import type { Field, Row } from "../../modules/shared/types";
import type { WorkerCaches } from "./offline-worker";

type Hook = typeof useOfflineQueue<void>;
type Queue = ReturnType<Hook>;
type Command = { action: string; pageId: string; rowId: string; version?: number; cells?: Row["cells"]; base?: Row["cells"] };
export type Client = { useOfflineQueue: Hook; applyQueue: typeof applyQueue };

const win = new Window({ url: "https://flowplan.test/", settings: { disableCSSFileLoading: true } });
let online = true;
Object.defineProperty(win.navigator, "onLine", { get: () => online });

type StoreRequest<Result> = { result: Result; onsuccess?: (event: { target: { result: Result } }) => void };
function answered<Result>(result: Result) {
  const request: StoreRequest<Result> = { result };
  queueMicrotask(() => request.onsuccess?.({ target: request }));
  return request;
}
const emptyStore = { getAll: () => answered([]), openKeyCursor: () => answered(null), count: () => answered(0), add: () => answered(1) };
const emptyDatabase = { transaction: () => ({ objectStore: () => emptyStore }), close: () => {} };
const indexedDB = { open: () => answered(emptyDatabase), deleteDatabase: () => answered(null) };

export const setOnline = (value: boolean) => {
  online = value;
};
export function installBrowser(send: (request: Request) => Promise<Response>, caches?: WorkerCaches) {
  Object.defineProperties(win, { isSecureContext: { value: true }, caches: { value: caches } });
  Object.defineProperty(win.navigator, "serviceWorker", { value: {} });
  const browser = {
    caches,
    window: win, document: win.document, navigator: win.navigator, location: win.location, localStorage: win.localStorage,
    indexedDB, IDBKeyRange: { lowerBound: () => null },
    Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, Event: win.Event, CustomEvent: win.CustomEvent,
    fetch: (url: string, init?: RequestInit) => send(new Request(new URL(url, "https://flowplan.test/"), init)),
  };
  for (const [key, value] of Object.entries(browser)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  return () => win.happyDOM.close();
}

export async function openClient(client: Client, userId: string, pageId: string) {
  const [{ act: commit, createElement, useEffect }, { createRoot }, { api, isTransient }, { createRowChanges }, { patchBase }] = await Promise.all([
    import("react"),
    import("react-dom/client"),
    import("../../modules/ui/ui/ui"),
    import("../../modules/databases/row-queue"),
    import("../../modules/databases/row-patch"),
  ]);
  const notices: string[] = [];
  let shown: Queue | null = null;
  let loaded: Row[] = [];
  let fields: Field[] = [];
  let synced = Promise.resolve();
  let layers: ((rows: Row[]) => Row[])[] = [];
  let left = false;
  let leaving = false;
  const data = () => (left ? [] : layers.reduce((rows, layer) => layer(rows), loaded));
  const load = async () => {
    const page = await api<{ rows: Row[]; database: { fields: Field[] } }>(`/api/pages/${pageId}?rows=slim`);
    loaded = page.rows;
    fields = page.database.fields;
  };
  const onSynced = () => (synced = load());
  const notify = (message: string) => {
    notices.push(message);
  };
  let committed = Promise.withResolvers<void>();
  const Shell = () => {
    useEffect(() => {
      committed.resolve();
      committed = Promise.withResolvers<void>();
    });
    shown = client.useOfflineQueue({ userId, onSynced, notify });
    return null;
  };
  const root = createRoot(document.createElement("div"));
  const rowChanges = createRowChanges();
  const queue = () => {
    assert.ok(shown);
    return shown;
  };
  const rows = () => client.applyQueue(data(), queue().queue, pageId, { fields, creator: userId });
  const rendered = async (work: () => Promise<void>) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    await commit(work);
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  };
  const settle = async (work: () => Promise<void>) => {
    await rendered(work);
    do {
      while (queue().syncing) await committed.promise;
      await rendered(async () => await synced);
    } while (queue().syncing);
  };
  const mutate = async (body: Command) => {
    const render = queue();
    const rowsNow = () => client.applyQueue(data(), render.queue, pageId);
    if (!online) return render.enqueue(body, rowsNow());
    const layer = (list: Row[]) =>
      body.action === "row.delete" ? list.filter((row) => row.id !== body.rowId) : list.map((row) => (row.id === body.rowId ? { ...row, cells: { ...row.cells, ...body.cells } } : row));
    layers = [...layers, layer];
    try {
      let result;
      try {
        result = await api("/api/command", body);
      } catch (error) {
        left ||= leaving;
        if (isTransient(error)) return render.enqueue(body, rowsNow());
        throw error;
      }
      await load();
      return result;
    } finally {
      layers = layers.filter((other) => other !== layer);
    }
  };
  const act = async (command: Command, page: "open" | "left" | "never loaded" = "open") => {
    const row = rows().find((r) => r.id === command.rowId);
    leaving = page === "left";
    left = page === "never loaded";
    const body = command.action === "row.update" ? { ...command, version: row?.version, base: patchBase(left ? undefined : row?.cells, command.cells ?? {}) } : command;
    await settle(async () => {
      await rowChanges.run(body, () => rows().find((r) => r.id === command.rowId)?.version, (sent) => mutate({ ...command, ...sent })).catch((error: Error) => {
        notices.push(error.message);
      });
      left = false;
    });
  };
  await settle(async () => root.render(createElement(Shell)));
  await load();
  return {
    rows,
    load,
    act,
    notices,
    queue,
    flush: () => settle(() => queue().flush()),
    close: () => root.unmount(),
  };
}
