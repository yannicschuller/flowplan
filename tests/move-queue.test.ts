// Records moved by hand one after the other (components/move-queue.ts): each
// shows where it was put at once, they are sent one after the other with the
// version the one before led to, and a refused one goes back with a message.
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, pass, until, win } from "./helpers/react-page";
import { mountDatabase, DATABASE_ID } from "./helpers/mount-database";
import type { Field, Row, View } from "../lib/types";

const { applyRowMove } = await import("../lib/optimistic-commands");
const { ApiError } = await import("../components/ui");

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "state", name: "Status", type: "select", options: ["Offen", "Aktiv", "Fertig"] },
];
// Every test has records of its own: the queue of a record's changes
// (lib/row-queue.ts) is one for the whole tab.
let made = 0;
const some = (names: string, state = "Offen") =>
  [...names].map((name, i) => {
    const id = `00000000-0000-4000-8000-${String(++made).padStart(12, "0")}`;
    return { id, page_id: DATABASE_ID, position: i, number: i, version: 1, created_at: "2026-12-01 10:00:00", updated_at: "2026-12-01 10:00:00", created_by: "anna", updated_by: "anna", cells: { title: name, state } } as unknown as Row;
  });
type Sent = Record<string, unknown> & { version: number; rowId: string; rowVersion: number; targetId?: string; group?: { from: string; to: string } };

// A database whose server answers a move when the test says so.
async function database(names: string, view: Partial<View>) {
  const sent: Sent[] = [];
  const messages: string[] = [];
  let answers: { resolve: (result: unknown) => void; reject: (error: Error) => void }[] = [];
  const page = await mountDatabase({
    fields,
    rows: some(names),
    view,
    props: {
      mutate: (body: Sent) => new Promise((resolve, reject) => (sent.push(body), answers.push({ resolve, reject }))),
      onError: (text: string) => messages.push(text),
      onRefresh: async () => {},
    },
  });
  await until(() => assert.ok(page.host.querySelector(".row-order-handle")));
  const id = (name: string) => page.now().rows.find((r) => r.cells.title === name)!.id;
  const nameOf = (rowId?: string) => page.now().rows.find((r) => r.id === rowId)?.cells.title;
  const handle = (name: string) => page.host.querySelector<HTMLElement>(`[data-row-id="${id(name)}"] .row-order-handle`)!;
  const press = (name: string, key: string, altKey = false) =>
    act(async () => {
      handle(name).focus();
      handle(name).dispatchEvent(new win.KeyboardEvent("keydown", { key, altKey, bubbles: true, cancelable: true }) as unknown as Event);
    });
  return {
    ...page,
    sent,
    messages,
    id,
    nameOf,
    handle,
    press,
    // Lifts a card, takes it to the next column and puts it down.
    async across(name: string, steps = 1) {
      await press(name, " ");
      for (let i = 0; i < steps; i++) await press(name, "ArrowRight");
      await press(name, "Enter");
    },
    // The names in every column (the last one is for records without a status).
    columns: () => [...page.host.querySelectorAll(".board-column")].slice(0, 3).map((c) => [...c.querySelectorAll<HTMLElement>("[data-row-id]")].map((el) => nameOf(el.dataset.rowId)).join("")),
    // The names in the table.
    order: () => [...page.host.querySelectorAll<HTMLElement>("tr[data-row-id]")].map((el) => nameOf(el.dataset.rowId)).join(""),
    // The server took the oldest move: the records as it has them now.
    async take(stored: (view: View) => View = (view) => view) {
      const body = sent[sent.length - answers.length];
      const now = page.now();
      const next = applyRowMove({ page: { id: DATABASE_ID }, database: { fields, views: now.views }, rows: now.rows } as never, body as never) as unknown as { database: { views: View[] }; rows: Row[] };
      await page.draw({ views: next.database.views.map(stored), version: now.version + 1, rows: next.rows.map((r) => (r.id === body.rowId && body.group ? { ...r, version: r.version + 1 } : r)) });
      await act(async () => answers.shift()!.resolve({ ok: true, version: now.version + 1, rowVersion: page.now().rows.find((r) => r.id === body.rowId)!.version }));
      await pass();
    },
    async refuse(error: Error) {
      await act(async () => answers.shift()!.reject(error));
      await pass();
    },
    async end() {
      answers = [];
      await page.end();
    },
  };
}
const board: Partial<View> = { type: "board", groupBy: "state" };

test("the next card moves while the one before is saved, and is sent after it", async () => {
  const page = await database("ABC", board);
  assert.deepEqual(page.columns(), ["ABC", "", ""]);
  await page.across("A");
  assert.deepEqual(page.columns(), ["BC", "A", ""]);
  assert.equal(page.sent.length, 1);
  // Its handle is there for the next one, and has the focus where it went.
  await until(() => assert.equal(document.activeElement, page.handle("A")));
  assert.equal(page.handle("B").matches(":disabled"), false);
  await page.across("B");
  await page.across("C", 2);
  assert.deepEqual(page.columns(), ["", "BA", "C"]);
  assert.equal(page.sent.length, 1, "the others wait for the first");
  await page.take();
  assert.deepEqual(page.columns(), ["", "BA", "C"]);
  assert.deepEqual(page.sent.map((b) => [page.nameOf(b.rowId), b.version]), [["A", 1], ["B", 2]]);
  await page.take();
  await page.take();
  assert.deepEqual(page.sent.map((b) => [page.nameOf(b.rowId), b.version, b.rowVersion]), [["A", 1, 1], ["B", 2, 1], ["C", 3, 1]]);
  assert.deepEqual(page.columns(), ["", "BA", "C"]);
  assert.deepEqual(page.messages, []);
  await page.end();
});

test("a refused move goes back with a message; the others are saved all the same", async () => {
  const page = await database("ABC", board);
  await page.across("A");
  await page.across("B");
  assert.deepEqual(page.columns(), ["C", "BA", ""]);
  await page.refuse(new ApiError("Abgelehnt", 403));
  assert.deepEqual(page.messages, ["Abgelehnt"]);
  assert.deepEqual(page.columns(), ["AC", "B", ""]);
  assert.equal(page.sent.length, 2);
  // The move that went back changed no version.
  assert.equal(page.sent[1].version, 1);
  await page.take();
  assert.deepEqual(page.columns(), ["AC", "B", ""]);
  await page.end();
});

test("what a record was to do after a refused move is not sent", async () => {
  const page = await database("AB", board);
  await page.across("A");
  await page.across("A");
  assert.deepEqual(page.columns(), ["B", "", "A"]);
  await page.refuse(new ApiError("Abgelehnt", 400));
  assert.deepEqual(page.columns(), ["AB", "", ""]);
  assert.equal(page.sent.length, 1);
  assert.deepEqual(page.messages, ["Abgelehnt"]);
  // And it can be moved again.
  await page.across("A");
  assert.equal(page.sent.length, 2);
  await page.end();
});

test("a record deleted while its move waits is not missed with a message", async () => {
  const page = await database("ABC", board);
  await page.across("A");
  await page.across("B");
  await page.draw({ rows: page.now().rows.filter((r) => r.id !== page.id("B")) });
  await page.take();
  assert.equal(page.sent.length, 2);
  await page.refuse(new ApiError("Eintrag fehlt.", 404));
  assert.deepEqual(page.messages, []);
  assert.deepEqual(page.columns(), ["C", "A", ""]);
  await page.end();
});

test("a held arrow key asks for one move more, not for thirty", async () => {
  const page = await database("ABCDEF", { type: "table" });
  for (let i = 0; i < 5; i++) await page.press("A", "ArrowDown", true);
  assert.equal(page.order(), "BCDEFA");
  assert.equal(page.sent.length, 1);
  await page.take();
  assert.equal(page.order(), "BCDEFA");
  assert.deepEqual(page.sent.map((b) => [page.nameOf(b.targetId), b.placement]), [["B", "after"], ["F", "after"]]);
  await page.take();
  assert.equal(page.sent.length, 2);
  assert.equal(page.order(), "BCDEFA");
  await page.end();
});

test("someone else's change in between: the waiting move goes once more with the new version", async () => {
  const page = await database("AB", board);
  await page.across("A");
  await page.across("B");
  await page.take();
  assert.equal(page.sent[1].version, 2);
  // Not shown here yet, so the server has to say so.
  await page.refuse(new ApiError("Veraltet", 409));
  await page.draw({ version: 5 });
  await until(() => assert.equal(page.sent.length, 3));
  assert.equal(page.sent[2].version, 5);
  assert.deepEqual(page.columns(), ["", "BA", ""]);
  await page.take();
  assert.deepEqual(page.messages, []);
  await page.end();
});

test("a setting of the view changed right after a move is saved after it", async () => {
  const page = await database("AB", board);
  await page.across("A");
  await act(async () => page.host.querySelector<HTMLElement>(".board-column .group-move button:last-child")!.click());
  await pass();
  assert.deepEqual(page.sent.map((b) => b.action), ["row.move"]);
  await page.take();
  assert.deepEqual(page.sent.map((b) => [b.action, b.version]), [["row.move", 1], ["database.update", 2]]);
  const [view] = page.sent[1].views as View[];
  assert.deepEqual(view.groupSettings?.order?.slice(0, 2), ['"Aktiv"', '"Offen"']);
  assert.deepEqual(view.groupRowOrder?.['"Aktiv"'], [page.id("A")], "with the card where it went");
  await page.end();
});

test("a setting changed right after a move leaves the order the server saved", async () => {
  // A record this person does not see has its place in it too.
  const hidden = "00000000-0000-4000-8000-00000000aaaa";
  const page = await database("AB", board);
  await page.across("A");
  await act(async () => page.host.querySelector<HTMLElement>(".board-column .group-move button:last-child")!.click());
  await page.take((view) => ({ ...view, rowOrder: [hidden, ...view.rowOrder!], groupRowOrder: { ...view.groupRowOrder, '"Aktiv"': [hidden, page.id("A")] } }));
  const [view] = page.sent[1].views as View[];
  assert.deepEqual(view.rowOrder, [hidden, page.id("B"), page.id("A")]);
  assert.deepEqual(view.groupRowOrder?.['"Aktiv"'], [hidden, page.id("A")]);
  await page.end();
});

test("a setting changed while a move is refused does not save its order", async () => {
  const page = await database("AB", board);
  await page.across("A");
  await act(async () => page.host.querySelector<HTMLElement>(".board-column .group-move button:last-child")!.click());
  await page.refuse(new ApiError("Abgelehnt", 403));
  await until(() => assert.equal(page.sent.length, 2));
  assert.deepEqual([page.sent[1].action, page.sent[1].version], ["database.update", 1]);
  const [view] = page.sent[1].views as View[];
  assert.deepEqual(view.groupSettings?.order?.slice(0, 2), ['"Aktiv"', '"Offen"']);
  assert.deepEqual([view.rowOrder, view.groupRowOrder], [undefined, undefined]);
  await page.end();
});

test("the browser asks before it leaves with a move that is not even sent", async () => {
  const page = await database("AB", board);
  const leave = () => {
    const event = new win.Event("beforeunload", { cancelable: true });
    win.dispatchEvent(event);
    return event.defaultPrevented;
  };
  await page.across("A");
  assert.equal(leave(), false);
  await page.across("B");
  assert.equal(leave(), true);
  await page.take();
  assert.equal(leave(), false);
  await page.end();
});

test("a move shown twice, by the page and by the view, stands where it stood once", () => {
  const rows = some("ABC");
  for (const view of [board, { type: "table" }] as Partial<View>[]) {
    const data = { page: { id: DATABASE_ID }, database: { fields, views: [{ id: "view", name: "", filters: [], sorts: [], ...view }] }, rows } as never;
    for (const move of [
      { viewId: "view", rowId: rows[0].id, targetId: rows[2].id, placement: "after" as const, ...(view === board ? { group: { from: '"Offen"', to: '"Offen"' } } : {}) },
      ...(view === board ? [{ viewId: "view", rowId: rows[0].id, placement: "end" as const, group: { from: '"Offen"', to: '"Fertig"' } }] : []),
    ]) {
      const once = applyRowMove(data, move);
      assert.notEqual(once, data);
      assert.deepEqual(applyRowMove(once, move), once);
    }
  }
});
