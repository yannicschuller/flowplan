// "Folge mir" and breakout rooms on the same board: while the rooms are open
// each person's board is at their room's frame; when they close, who follows
// the presenter is back at the presenter's view – also when the presenter
// does not move then (components/whiteboard/whiteboard.tsx).
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as Y from "yjs";
import { act, mount, until } from "./helpers/react-page";
import { createElement as h } from "react";

// The call this tab is in, as the board reads it (components/calls/call-store.ts).
const call = { active: null as unknown, listeners: new Set<() => void>() };
Object.assign(globalThis, { callOfThisTab: call });
const store = `const call = globalThis.callOfThisTab;
export const activeCall = () => call.active;
export const serverActiveCall = () => null;
export const subscribeActiveCall = (told) => (call.listeners.add(told), () => void call.listeners.delete(told));`;
registerHooks({
  resolve: (name, context, next) => (name.endsWith("/calls/call-store") ? { url: `data:text/javascript,${encodeURIComponent(store)}`, shortCircuit: true } : next(name, context)),
});

const pageId = "55555555-5555-4555-8555-555555555555";
const board = new Y.Doc();
const frame = new Y.Map<unknown>();
board.getMap("items").set("room1", frame);
for (const [key, value] of Object.entries({ id: "room1", type: "frame", x: 5000, y: 5000, w: 720, h: 500, z: 1, text: "Raum 1" })) frame.set(key, value);
board.getMap("meta").set("presenter", { userId: "mara", name: "Mara", since: 1 });
const state = Buffer.from(Y.encodeStateAsUpdate(board)).toString("base64");
let view = { x: 0, y: 0, w: 800, h: 600 },
  asked = 0;
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  if (String(url).endsWith("/cursors") && ++asked) return Response.json([{ userId: "mara", name: "Mara", x: 0, y: 0, view }]);
  if (init?.body && JSON.parse(String(init.body)).action === "whiteboard.sync") return Response.json({ state, presence: [] });
  return Response.json({});
}) as typeof fetch;
const { default: Whiteboard } = await import("../components/whiteboard/whiteboard");

const rooms = (open: boolean) =>
  act(async () => {
    const snapshot = { status: "joined", room: open ? 1 : 0, self: { id: "ben", name: "Ben" }, call: { people: [], breakout: open ? { board: { pageId, frames: ["room1"] } } : null } };
    call.active = { session: { subscribe: () => () => {}, snapshot: () => snapshot } };
    call.listeners.forEach((told) => told());
  });

test("the rooms close: back to the presenter, who stood still meanwhile", async (t) => {
  const { host, draw, end } = mount();
  t.after(end);
  const props = { pageId, state, generation: "g", editable: true, pages: [], userId: "ben", userName: "Ben", onReload() {}, onError() {}, onOpenPage() {} };
  await draw(h(Whiteboard, props));
  // Where the board is: "scale(1) translate(0 0)".
  const at = () => [...host.querySelectorAll("g[transform^='scale(']")][0].getAttribute("transform")!.match(/-?[\d.]+/g)!.map(Number);
  view = { x: 1000, y: 200, w: 800, h: 600 };
  await until(() => assert.deepEqual(at(), [1, -1000, -200], "follows"));
  await rooms(true);
  // The whole frame with its margins (from 4960, 4940) fills the 800 x 600 of the board.
  const room = [1, -4960, -4940];
  await until(() => assert.deepEqual(at(), room, "at the room's frame"));
  view = { x: 2000, y: 300, w: 800, h: 600 };
  const before = asked;
  await until(() => assert.ok(asked > before + 1));
  assert.deepEqual(at(), room, "the room wins while it is open");
  await rooms(false);
  await until(() => assert.deepEqual(at(), [1, -2000, -300]));
});
