// The page editor (components/editor.tsx) as people have it open, without a
// browser (happy-dom): its requests and live streams go to a server the test
// plays, and this device keeps the text in a small IndexedDB in memory.
import { after } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Editor } from "@tiptap/core";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-editor-page-"));
process.env.APP_URL = "https://flowplan.example.test";
const { act, mount, pass, until, win } = await import("./react-page");
export { act, mount, pass, until, win };
const g = globalThis as Record<string, unknown>;
for (const key of ["ClipboardEvent", "Range", "getSelection", "addEventListener", "removeEventListener", "dispatchEvent"]) g[key] ??= (win as unknown as Record<string, unknown>)[key];
Object.defineProperty(globalThis, "navigator", { value: win.navigator, configurable: true });

export type Asked = { path: string; url: string; headers: Headers; body: Record<string, unknown> | null };
export type Stream = { url: string; readyState: number; closed: boolean; onopen: (() => void) | null; onmessage: ((e: { data: string }) => void) | null; onerror: (() => void) | null; close: () => void };
// What the server answers: an object, a Response, or undefined for an empty one.
export type Answer = (asked: Asked) => unknown;
export const server = { asked: [] as Asked[], streams: [] as Stream[], answer: (() => undefined) as Answer };

let hidden = false;
Object.defineProperty(win.document, "visibilityState", { get: () => (hidden ? "hidden" : "visible") });
Object.defineProperty(win.document, "hidden", { get: () => hidden });
export const setHidden = (value: boolean) =>
  act(async () => {
    hidden = value;
    win.document.dispatchEvent(new win.Event("visibilitychange"));
  });
// As much of IndexedDB as y-indexeddb and the notes of unsent texts use.
const databases = new Map<string, Map<string, Map<unknown, unknown>>>();
function request<T>(result: () => T) {
  const r: { result?: T; onsuccess?: (e: unknown) => void } = {};
  setTimeout(() => {
    r.result = result();
    r.onsuccess?.({ target: r });
  }, 0);
  return r;
}
function database(name: string) {
  const stores = databases.get(name) ?? databases.set(name, new Map()).get(name)!;
  const store = (key: string) => {
    const rows = stores.get(key) ?? stores.set(key, new Map()).get(key)!;
    return {
      get: (k: unknown) => request(() => rows.get(k)),
      getAll: () => request(() => [...rows.values()]),
      getAllKeys: () => request(() => [...rows.keys()]),
      count: () => request(() => rows.size),
      add: (v: unknown) => request(() => (rows.set(rows.size + 1, v), rows.size)),
      put: (v: unknown, k: unknown) => request(() => (rows.set(k, v), k)),
      delete: (k: unknown) => request(() => void rows.delete(k)),
      openCursor: () => request(() => null),
      openKeyCursor: () => request(() => null),
    };
  };
  return { objectStoreNames: { contains: (key: string) => stores.has(key) }, createObjectStore: store, transaction: () => ({ objectStore: store }), close: () => {} };
}
Object.assign(g, {
  IDBKeyRange: { lowerBound: () => null, upperBound: () => null },
  indexedDB: {
    open: (name: string) => request(() => database(name)),
    databases: async () => [...databases.keys()].map((name) => ({ name })),
    deleteDatabase: (name: string) => request(() => void databases.delete(name)),
  },
  EventSource: class implements Stream {
    readyState = 0;
    closed = false;
    onopen = null;
    onmessage = null;
    onerror = null;
    constructor(public url: string) {
      server.streams.push(this);
    }
    close() {
      this.closed = true;
      this.readyState = 2;
    }
  },
  fetch: async (url: string, init?: RequestInit) => {
    const asked: Asked = { url, path: url.split("?")[0], headers: new Headers(init?.headers), body: typeof init?.body === "string" ? JSON.parse(init.body) : null };
    server.asked.push(asked);
    const answer = (await server.answer(asked)) ?? (asked.path === "/api/threads" ? [] : {});
    return answer instanceof Response ? answer : new Response(JSON.stringify(answer), { headers: { "Content-Type": "application/json" } });
  },
});

const { createElement } = await import("react");
const DocumentEditor = (await import("../../components/editor")).default;
const { htmlState } = await import("../../lib/document-server");
export const stateOf = (html: string) => Buffer.from(htmlState(html)).toString("base64");

// A failed test leaves its editor open: its timers would keep the run alive.
const left = new Set<() => Promise<void>>();
after(async () => {
  for (const end of left) await end();
});
export async function openEditor(props: { html: string; state?: string; generation?: string; pageId?: string; rowId?: string; embedded?: boolean; editable?: boolean; draft?: { ensure: () => Promise<boolean>; journal?: boolean } }) {
  const { html, pageId = "p1", generation = "g1", editable = true } = props;
  const statuses: string[] = [],
    errors: string[] = [];
  const page = mount();
  const end = async () => {
    if (left.delete(end)) await page.end();
  };
  left.add(end);
  await page.draw(
    createElement(DocumentEditor, {
      members: [],
      pages: [],
      userId: "u1",
      ...props,
      place: { id: pageId } as never,
      pageId,
      generation,
      editable,
      state: props.state ?? stateOf(html),
      onStatus: (s) => void statuses.push(s),
      onError: (e) => void errors.push(e),
      onHtml: () => {},
    }),
  );
  await until(() => {
    if (!statuses.length) throw new Error("the editor has not started");
  });
  const editor = (page.host.querySelector(".ProseMirror") as unknown as { editor: Editor }).editor;
  return { ...page, end, editor, statuses, errors };
}
