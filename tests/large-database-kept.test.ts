// A large database loads what its view shows (components/row-window.ts).
// Another search, filter or sort of a table keeps what it showed, marked
// busy, until the new records are there; the first time the view's shape
// stands there, with the share of the records that have come for a view
// that loads them all – and back on such a view only what changed is loaded.
import { test } from "node:test";
import assert from "node:assert/strict";
import { act, pass, until } from "./helpers/react-page";
import { DATABASE_ID, mountDatabase } from "./helpers/mount-database";
import type { Field, View } from "../lib/types";

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "amount", name: "Betrag", type: "number" },
  { id: "state", name: "Status", type: "select", options: ["Offen", "Fertig"] },
];
const id = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const record = (i: number) => ({ id: id(i), position: i, number: i, version: 1, created_at: "2026-12-01 10:00:00", created_by: "anna", cells: { title: `Nr. ${i}`, amount: i, state: i % 2 ? "Offen" : "Fertig" } });
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => record(from + i));
const PRINT = "abcdefghijklmnop";
const total = 25_000;

// The server: every request waits until the test answers it.
type Request = { url: URL; answer: (body: unknown, status?: number) => Promise<void> };
const asked: Request[] = [];
globalThis.fetch = ((url: string, init?: RequestInit) =>
  new Promise((done, fail) => {
    init?.signal?.addEventListener("abort", () => fail(new DOMException("aborted", "AbortError")));
    asked.push({
      url: new URL(url, "https://flowplan.test"),
      answer: (body, status = 200) => act(async () => done(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }))),
    });
  })) as never;
const next = async (matches: (params: URLSearchParams) => boolean) => {
  let found = -1;
  await until(() => assert.notEqual((found = asked.findIndex((r) => r.url.pathname.includes(DATABASE_ID) && matches(r.url.searchParams))), -1));
  return asked.splice(found, 1)[0];
};
const window = (p: URLSearchParams) => p.has("offset");
const sums = (p: URLSearchParams) => p.has("summaries");
const every = (p: URLSearchParams) => p.has("all");
const table = { id: "view", name: "Tabelle", type: "table", filters: [], sorts: [], calculations: { amount: "sum" } } as unknown as View;
const open = { ...table, filters: [{ field: "state", op: "eq", value: "Offen" }] } as View;
const board = { id: "board", name: "Board", type: "board", groupBy: "state", filters: [], sorts: [] } as unknown as View;
const text = (host: Element) => host.textContent!.replace(/\s+/g, " ");
async function large(view: View, views?: View[]) {
  asked.length = 0;
  const page = await mountDatabase({ fields, rows: [], view, data: { rowsPaged: { total }, rowsCursor: `1.${PRINT}` } });
  if (views) await page.draw({ views });
  return {
    ...page,
    titles: () => [...page.host.querySelectorAll<HTMLElement>("tbody tr[data-row-id]")].map((tr) => `Nr. ${Number(tr.dataset.rowId!.slice(-12))}`),
    tab: async (name: string) => act(async () => [...page.host.querySelectorAll<HTMLElement>(".database-tabs button")].find((b) => b.textContent!.trim() === name)!.click()),
  };
}

test("a changed filter keeps the table, its number and its sum until the new records are there", async () => {
  const page = await large(table);
  // Nothing to keep yet: the view's shape, no empty table.
  assert.equal(page.host.querySelector("table"), null);
  assert.ok(page.host.querySelector(".skeleton-view"));
  assert.equal(page.host.querySelector("[role=progressbar]"), null, "the share of a window says nothing");
  await (await next(window)).answer({ total, offset: 0, rows: range(0, 200), cursor: `1.${PRINT}` });
  await (await next(sums)).answer({ total, summaries: { amount: { calculation: "sum", value: 4711, errors: 0, overflow: false } }, cursor: `1.${PRINT}` });
  await pass(60);
  const before = page.titles();
  assert.ok(before.length > 5 && before.includes("Nr. 2"));
  const grid = () => page.host.querySelector("table")!;
  const shown = grid();
  const count = shown.getAttribute("aria-rowcount");
  assert.match(text(page.host), /4[.,]?711/);

  await page.draw({ views: [open] });
  await pass(60);
  // The same table with the same records – not the few matches among them.
  assert.equal(grid(), shown);
  assert.deepEqual(page.titles(), before);
  assert.equal(grid().getAttribute("aria-busy"), "true");
  assert.equal(grid().getAttribute("aria-rowcount"), count);
  assert.match(text(page.host), /4[.,]?711/);
  assert.equal(page.host.querySelector(".skeleton-view"), null);

  const answer = range(0, 400).filter((r) => r.cells.state === "Offen");
  await (await next((p) => window(p))).answer({ total: 12_500, offset: 0, rows: answer, cursor: `1.${PRINT}` });
  await pass(60);
  assert.equal(grid(), shown);
  assert.equal(grid().getAttribute("aria-busy"), null);
  assert.ok(page.titles().length && page.titles().every((title) => Number(title.slice(4)) % 2));
  // The sum of the other filter is not shown for these.
  assert.doesNotMatch(text(page.host), /4[.,]?711/);

  // Another filter whose records do not come: said, with the way to try again.
  await page.draw({ views: [table] });
  await (await next(window)).answer({ error: "Kaputt." }, 500);
  await until(() => assert.ok(page.host.querySelector(".load-failed")));
  assert.deepEqual(page.titles(), []);
  await page.end();
});

test("a record moved by hand stands where it was put while its window loads", async () => {
  const page = await large(table);
  await (await next(window)).answer({ total, offset: 0, rows: range(0, 200), cursor: `1.${PRINT}` });
  await pass(60);
  await page.draw({ views: [{ ...table, rowOrder: [id(3), id(0), id(1), id(2), ...range(4, 200).map((r) => r.id)] } as View] });
  assert.equal(page.host.querySelector("table")!.getAttribute("aria-busy"), "true");
  assert.deepEqual(page.titles().slice(0, 4), ["Nr. 3", "Nr. 0", "Nr. 1", "Nr. 2"]);
  await page.end();
});

test("a board loads every record in parts, says how many have come, and only the changes the second time", async () => {
  const page = await large(table, [table, board]);
  await (await next(window)).answer({ total, offset: 0, rows: range(0, 200), cursor: `1.${PRINT}` });
  await pass(60);
  await page.tab("Board");
  const first = await next(every);
  assert.equal(first.url.searchParams.get("after"), null);
  assert.equal(page.host.querySelector(".board"), null);
  const bar = () => page.host.querySelector("[role=progressbar]")!;
  assert.equal(bar().getAttribute("aria-valuenow"), "0");
  await first.answer({ total, offset: 0, rows: range(0, 10_000), cursor: `1.${PRINT}`, next: `9999~${id(9999)}` });
  assert.equal(bar().getAttribute("aria-valuenow"), "40");
  assert.match(text(page.host), /10[.,]000 (von|of) 25[.,]000/);
  const second = await next(every);
  // A change elsewhere does not start it over.
  await page.draw({ data: { ...page.now().data, rowsCursor: `2.${PRINT}` } });
  assert.equal(bar().getAttribute("aria-valuenow"), "40");
  assert.equal(asked.filter((r) => every(r.url.searchParams)).length, 0);
  assert.equal(second.url.searchParams.get("after"), `9999~${id(9999)}`);
  // Nr. 5 moved between the two parts: it is there once, as it is now.
  await second.answer({ total, offset: 0, rows: [...range(10_000, total), { ...record(5), version: 2, position: total, cells: { title: "Nr. 5 neu", amount: 5, state: "Fertig" } }], cursor: `2.${PRINT}` });
  await until(() => assert.equal(bar(), null));
  const rows = page.now().rows;
  assert.equal(rows.length, total);
  assert.equal(rows.filter((r) => r.id === id(5)).length, 1);
  assert.equal(rows.find((r) => r.id === id(5))!.cells.title, "Nr. 5 neu");
  assert.ok(page.host.querySelector(".board"));
  // The page's records are as of the last part: the changes since the first.
  const since = await next((p) => p.has("rowsSince"));
  assert.equal(since.url.searchParams.get("rowsSince"), `1.${PRINT}`);
  await since.answer({ rowsDelta: { changed: [], removed: [] }, rowsCursor: `2.${PRINT}` });

  // The table and back: shown at once, nothing loaded whole.
  await page.tab("Tabelle");
  await (await next(window)).answer({ total, offset: 0, rows: range(0, 200), cursor: `2.${PRINT}` });
  await pass(60);
  assert.equal(page.now().rows.length, 200);
  await page.draw({ data: { ...page.now().data, rowsCursor: `3.${PRINT}` } });
  await (await next(window)).answer({ total: total - 1, offset: 0, rows: range(1, 201), cursor: `3.${PRINT}` });
  asked.length = 0;
  await page.tab("Board");
  assert.ok(page.host.querySelector(".board"));
  assert.equal(page.now().rows.length, total);
  await (await next((p) => p.get("rowsSince") === `2.${PRINT}`)).answer({ rowsDelta: { changed: [], removed: [id(0)] }, rowsCursor: `3.${PRINT}` });
  assert.equal(page.now().rows.length, total - 1);
  assert.equal(asked.filter((r) => every(r.url.searchParams)).length, 0);

  // Other rights meanwhile: nothing of what was kept is shown.
  await page.tab("Tabelle");
  await (await next(window)).answer({ total: 3, offset: 0, rows: range(1, 4), cursor: `3.${PRINT}` });
  await page.draw({ data: { ...page.now().data, rowsCursor: "4.zzzzzzzzzzzzzzzz" } });
  await page.tab("Board");
  assert.equal(page.host.querySelector(".board"), null);
  await next(every);
  await page.end();
});

test("a record picked among the old ones is not picked any more once the new ones are there", async () => {
  const page = await large(table);
  await (await next(window)).answer({ total, offset: 0, rows: range(0, 200), cursor: `1.${PRINT}` });
  await pass(60);
  const pick = (box: string) => act(async () => page.host.querySelector<HTMLInputElement>(box)!.click());
  const bar = () => page.host.querySelector(".bulk-toolbar");
  const all = () => [...bar()!.querySelectorAll("button")].find((b) => /25[.,]000/.test(b.textContent!))!;
  // "Select all" of the records without a filter, answered too late.
  await pick("thead .selection-cell input");
  await act(async () => all().click());
  const late = await next((p) => p.has("select"));
  await page.draw({ views: [open] });
  await pass(60);
  assert.equal(bar(), null);
  // Nr. 0 is none of the records asked for now.
  await pick(`tr[data-row-id="${id(0)}"] .selection-cell input`);
  assert.match(text(bar()!), /1 (ausgewählt|selected)/);
  await pick("thead .selection-cell input");
  assert.equal(all().disabled, true, "every record: of the ones not there yet");
  await (await next(window)).answer({ total: 12_500, offset: 0, rows: range(0, 400).filter((r) => r.cells.state === "Offen"), cursor: `1.${PRINT}` });
  await pass(60);
  assert.equal(bar(), null);
  await late.answer({ ids: [{ id: id(0), version: 1 }] });
  await pass(60);
  assert.equal(bar(), null);
  await page.end();
});

test("back on the table before every record has come: it stays, and they are given up", async () => {
  const page = await large(table, [table, board]);
  await (await next(window)).answer({ total, offset: 0, rows: range(0, 200), cursor: `1.${PRINT}` });
  await pass(60);
  await page.tab("Board");
  await (await next(every)).answer({ total, offset: 0, rows: range(0, 10_000), cursor: `1.${PRINT}`, next: `9999~${id(9999)}` });
  const second = await next(every);
  await page.tab("Tabelle");
  await pass(60);
  assert.ok(page.titles().includes("Nr. 2"));
  await second.answer({ total, offset: 0, rows: range(10_000, total), cursor: `1.${PRINT}` });
  await pass(60);
  assert.equal(page.now().rows.length, 200);
  assert.ok(page.titles().includes("Nr. 2"));
  // The board starts again.
  await page.tab("Board");
  assert.equal((await next(every)).url.searchParams.get("after"), null);
  await page.end();
});

test("back on the board, a record changed in the table is there as it was changed", async () => {
  const page = await large(board, [table, board]);
  await page.tab("Board");
  await (await next(every)).answer({ total, offset: 0, rows: range(0, total), cursor: `1.${PRINT}` });
  await until(() => assert.equal(page.now().rows.length, total));
  await page.tab("Tabelle");
  await (await next(window)).answer({ total, offset: 0, rows: range(0, 200), cursor: `1.${PRINT}` });
  await pass(60);
  await page.draw({
    data: { ...page.now().data, rowsCursor: `2.${PRINT}` },
    rows: page.now().rows.map((r) => (r.id === id(2) ? { ...r, version: 2, cells: { ...r.cells, title: "Neu benannt" } } : r)),
  });
  await page.tab("Board");
  const rows = page.now().rows;
  assert.equal(rows.length, total);
  assert.equal(rows[2].cells.title, "Neu benannt");
  assert.match(text(page.host.querySelector(".board")!), /Neu benannt/);
  await page.end();
});

test("after a failure the table still has the records it had while it asks again", async () => {
  const page = await large(table, [table, board]);
  await (await next(window)).answer({ total, offset: 0, rows: range(0, 200), cursor: `1.${PRINT}` });
  await pass(60);
  const before = page.titles();
  const picked = `tr[data-row-id="${id(2)}"] .selection-cell input`;
  await page.draw({ views: [open, board] });
  await act(async () => page.host.querySelector<HTMLInputElement>(picked)!.click());
  await (await next(window)).answer({ error: "Kaputt." }, 500);
  const again = () => page.host.querySelector<HTMLElement>(".load-failed button");
  await until(() => assert.ok(again()));
  assert.equal(page.host.querySelector(".bulk-toolbar"), null, "nothing picked without a record in sight");
  await act(async () => again()!.click());
  await pass(60);
  // All of them, not the few of the window the new filter would leave.
  assert.deepEqual(page.titles(), before);
  await (await next(window)).answer({ total, offset: 0, rows: range(0, 200).filter((r) => r.cells.state === "Offen"), cursor: `1.${PRINT}` });
  await pass(60);

  // A board or a filter that could not be loaded, and back: the next filter
  // keeps them too, the one that failed before as well.
  const odd = page.titles();
  let gone = 0;
  const watch = new MutationObserver((changes) => void (gone += changes.flatMap((c) => [...c.removedNodes]).filter((n) => (n as Element).matches?.("tr[data-row-id]")).length));
  const filter = async () => {
    watch.observe(page.host, { childList: true, subtree: true });
    await page.draw({ views: [table, board] });
    await pass(60);
    watch.disconnect();
    assert.deepEqual([page.titles(), gone], [odd, 0]);
  };
  await page.tab("Board");
  await (await next(every)).answer({ error: "Kaputt." }, 500);
  await until(() => assert.ok(again()));
  await page.tab("Tabelle");
  assert.deepEqual(page.titles(), odd);
  await filter();
  await (await next(window)).answer({ error: "Kaputt." }, 500);
  await until(() => assert.ok(again()));
  await page.draw({ views: [open, board] });
  assert.deepEqual(page.titles(), odd);
  await filter();
  await page.end();
});

test("further records that do not come leave the table and what is picked as they are", async () => {
  const page = await large(table);
  await (await next(window)).answer({ total: 500, offset: 0, rows: range(0, 200), cursor: `1.${PRINT}` });
  await pass(60);
  const before = page.titles();
  const button = () => page.host.querySelector<HTMLElement>(".more-rows")!;
  await act(async () => page.host.querySelector<HTMLInputElement>(`tr[data-row-id="${id(2)}"] .selection-cell input`)!.click());
  await act(async () => button().click());
  const further = (p: URLSearchParams) => p.get("offset") === "200";
  await (await next(further)).answer({ error: "Kaputt." }, 500);
  await pass(60);
  assert.ok(page.host.querySelector(".bulk-toolbar"), "still picked");
  // Asked for once more, they come.
  await act(async () => button().click());
  await (await next(further)).answer({ total: 500, offset: 200, rows: range(200, 400), cursor: `1.${PRINT}` });
  await until(() => assert.equal(page.titles().length, 400));
  assert.ok(page.host.querySelector(".bulk-toolbar"));
  // And the failure does not stand in the way of another filter.
  await act(async () => button().click());
  await (await next((p) => p.get("offset") === "400")).answer({ error: "Kaputt." }, 500);
  await pass(60);
  let gone = 0;
  const watch = new MutationObserver((changes) => void (gone += changes.flatMap((c) => [...c.removedNodes]).filter((n) => (n as Element).matches?.("tr[data-row-id]")).length));
  watch.observe(page.host, { childList: true, subtree: true });
  await page.draw({ views: [open] });
  await pass(60);
  watch.disconnect();
  assert.equal(gone, 0);
  assert.deepEqual(page.titles().slice(0, before.length), before);
  await page.end();
});
