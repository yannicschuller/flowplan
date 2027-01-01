// The whiteboard in a page without a browser: drawn from a document, with a
// server that keeps what the board sends, and pointers to draw with.
import { act, mount, pass, win } from "./react-page";
import type { TestContext } from "node:test";
import * as Y from "yjs";
import type { WhiteboardItem } from "../../lib/whiteboard-model";
import { forgetPen } from "../../lib/stylus";

const g = globalThis as Record<string, unknown>;
const { DOMRect } = win as unknown as { DOMRect: typeof globalThis.DOMRect };
const server = { doc: new Y.Doc(), updates: [] as number[] };
g.fetch = async (_url: string, init?: { body?: string }) => {
  const body = JSON.parse(init?.body || "null") as { action?: string; update?: string } | null;
  if (body?.update) {
    server.updates.push(body.update.length);
    Y.applyUpdate(server.doc, Buffer.from(body.update, "base64"));
  }
  const state = Buffer.from(Y.encodeStateAsUpdate(server.doc)).toString("base64");
  return new Response(JSON.stringify({ state, presence: [] }), { headers: { "content-type": "application/json" } });
};
// The board's live channel: what others do reaches it with signal().
type Channel = { onmessage?: (event: { data: string }) => void };
let channel: Channel | null = null;
g.EventSource = class implements Channel {
  onmessage?: (event: { data: string }) => void;
  readyState = 1;
  constructor(url: string) {
    if (url.includes("/cursors")) channel = this;
  }
  close() {}
};
Object.assign((win as unknown as { SVGElement: { prototype: object } }).SVGElement.prototype, { setPointerCapture() {}, releasePointerCapture() {}, getBoundingClientRect: () => new DOMRect(0, 0, 800, 600) });

const { createElement: h } = await import("react");
const { default: Whiteboard } = await import("../../components/whiteboard/whiteboard");

// `t`: the test it is open for.
export async function openBoard(t: TestContext, items: Partial<WhiteboardItem>[] = [], props: Record<string, unknown> = {}) {
  server.doc = new Y.Doc();
  server.updates = [];
  const map = server.doc.getMap<Y.Map<unknown>>("items");
  for (const { id, ...item } of items) map.set(id!, new Y.Map(Object.entries({ z: 0, ...item })));
  localStorage.clear();
  forgetPen();
  const page = mount();
  const pageId = crypto.randomUUID();
  localStorage.setItem(`flowplan-board-view:${pageId}`, JSON.stringify({ x: 0, y: 0, zoom: 1 }));
  const given = { pageId, generation: "g", state: Buffer.from(Y.encodeStateAsUpdate(server.doc)).toString("base64"), editable: true, pages: [], userId: "me", onReload() {}, onError() {}, onOpenPage() {}, ...props };
  let open = true;
  const end = async () => {
    if (open) await page.end();
    open = false;
  };
  t.after(end);
  await page.draw(h(Whiteboard as never, given as never));
  await pass(60);
  const canvas = page.host.querySelector<SVGSVGElement>("svg.wb-canvas")!;
  // `on`: pressed on this element of the board, not on its background.
  const fire = (type: string, x: number, y: number, { on = canvas, ...more }: Record<string, unknown> & { on?: Element } = {}) => {
    const event = new (win as unknown as { Event: new (type: string, init: object) => Event }).Event(type, { bubbles: true, cancelable: true });
    on.dispatchEvent(Object.assign(event, { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, pressure: 0.5, width: 1, height: 1, ...more }));
  };
  return {
    ...page,
    end,
    canvas,
    server: () => [...server.doc.getMap<Y.Map<unknown>>("items").entries()].map(([id, item]) => ({ ...(item.toJSON() as WhiteboardItem), id })),
    updates: () => server.updates,
    // One event, its effects included (`pointer` down, move, up, cancel).
    pointer: (type: string, x: number, y: number, more?: Parameters<typeof fire>[3]) => act(async () => fire(`pointer${type}`, x, y, more)),
    // A wheel turn (`ctrl`: zoom) and what comes over the live channel.
    wheel: (x: number, y: number, ctrl = false) => act(async () => fire("wheel", 300, 300, { deltaX: x, deltaY: y, ctrlKey: ctrl, metaKey: false })),
    // Somebody else changes the board: it is told and fetches the change.
    change: async (edit: (doc: Y.Doc) => void) => {
      edit(server.doc);
      await act(async () => channel?.onmessage?.({ data: JSON.stringify({ type: "changed", from: "other" }) }));
      await pass();
    },
    meta: (key: string) => server.doc.getMap("meta").get(key),
    signal: (...data: object[]) => act(async () => data.forEach((d) => channel?.onmessage?.({ data: JSON.stringify(d) }))),
    tool: (name: string) =>
      act(async () => [...page.host.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") || b.textContent) === name)!.click()),
  };
}
