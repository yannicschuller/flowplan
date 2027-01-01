// The whiteboard in a page without a browser: drawn from a document, with a
// server that keeps what the board sends, and pointers to draw with.
import { act, mount, pass, win } from "./react-page";
import type { TestContext } from "node:test";
import * as Y from "yjs";
import type { WhiteboardItem } from "../../lib/whiteboard-model";
import { forgetPen } from "../../lib/stylus";

const g = globalThis as Record<string, unknown>;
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
Object.assign((win as unknown as { SVGElement: { prototype: object } }).SVGElement.prototype, { setPointerCapture() {}, releasePointerCapture() {} });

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
  const fire = (type: string, x: number, y: number, more: Record<string, unknown> = {}) => {
    const event = new (win as unknown as { Event: new (type: string, init: object) => Event }).Event(type, { bubbles: true, cancelable: true });
    canvas.dispatchEvent(Object.assign(event, { clientX: x, clientY: y, pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, pressure: 0.5, width: 1, height: 1, ...more }));
  };
  return {
    ...page,
    end,
    canvas,
    server: () => [...server.doc.getMap<Y.Map<unknown>>("items").entries()].map(([id, item]) => ({ ...(item.toJSON() as WhiteboardItem), id })),
    updates: () => server.updates,
    // One event, its effects included (`pointer` down, move, up, cancel).
    pointer: (type: string, x: number, y: number, more?: Record<string, unknown>) => act(async () => fire(`pointer${type}`, x, y, more)),
    fire,
    tool: (name: string) =>
      act(async () => [...page.host.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") || b.textContent) === name)!.click()),
  };
}
