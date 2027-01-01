// A linked database saves several changes at once (two entries of its
// calendar, one moved right after the other): one after the other, and an
// answer in between never puts one back to where it was.
// (components/linked-database.tsx)
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createElement } from "react";
import { act, mount, pass, until } from "./helpers/react-page";
import type { Field, Row, View } from "../lib/types";

registerHooks({
  resolve: (name, context, next) =>
    name === "next/error" ? { url: "data:text/javascript,export const catchError=()=>({children})=>children;export default ()=>null", shortCircuit: true } : next(name, context),
});
// happy-dom has none; the ids here need no escaping.
(globalThis as { CSS?: unknown }).CSS ??= { escape: String };
type Sent = { url: string; body: { mutation: { rowId: string } } | null; answer: (body: unknown) => Promise<void> };
const sent: Sent[] = [];
globalThis.fetch = ((url: string, init?: RequestInit) =>
  new Promise((done) =>
    sent.push({
      url,
      body: init?.body ? JSON.parse(String(init.body)) : null,
      answer: (body) => act(async () => done(new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }))),
    }),
  )) as never;
const { LinkedDatabaseView } = await import("../components/linked-database");

const HOST = "00000000-0000-4000-8000-00000000000a",
  BLOCK = "00000000-0000-4000-8000-00000000000b",
  SOURCE = "00000000-0000-4000-8000-00000000000c";
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "date", name: "Datum", type: "date" },
];
const view = { id: "v", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "date", calendar: { mode: "month", timeZone: "UTC", weekStart: "monday" } } as unknown as View;
const row = (id: string, version: number, date: string) => ({ id, page_id: SOURCE, position: 0, number: 1, version, created_at: "2026-10-01 10:00:00", updated_at: "2026-10-01 10:00:00", created_by: "anna", updated_by: "anna", cells: { title: id, date } }) as unknown as Row;
const data = (...rows: Row[]) => ({
  page: { id: SOURCE, title: "Termine", kind: "database", workspace_id: "w", space_id: "s", locked: 0 },
  database: { page_id: SOURCE, fields, views: [view], version: 1, settings: {} },
  rows, comments: [], related: {}, relatedSchemas: {}, rowTemplates: [], images: [], files: [], role: "editor", hostRole: "editor", hostLocked: false, sourceVersion: 1,
});

test("two entries moved right after each other both stay where they were put", async (t) => {
  const page = mount();
  // Also when it fails: the block asks again every few seconds.
  t.after(page.end);
  const context = () => ({ pageId: HOST, userId: "anna", pages: [], members: [{ id: "anna", name: "Anna Schmidt" }], generation: "1", update: () => "", receive() {} });
  await page.draw(
    createElement(LinkedDatabaseView as never, { node: { attrs: { id: BLOCK } }, extension: { options: { context } }, editor: { isEditable: true, on() {}, off() {} }, deleteNode() {}, updateAttributes() {} } as never),
  );
  const load = () => sent.findIndex((r) => r.url.endsWith(`/linked/${BLOCK}`));
  await until(() => assert.notEqual(load(), -1));
  const first = [row("A", 1, "2026-10-13"), row("B", 1, "2026-10-20")];
  await sent.splice(load(), 1)[0].answer(data(...first));
  await until(() => assert.ok(page.host.querySelector('.calendar-view input[type="date"]')));
  const date = page.host.querySelector<HTMLInputElement>('input[type="date"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(date, "2026-10-15");
    date.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const on = (id: string) => page.host.querySelector(`[data-entry="${id}"]`)?.closest<HTMLElement>("[data-day]")?.dataset.day;
  const move = (id: string) =>
    act(async () => void page.host.querySelector(`[data-entry="${id}"] .calendar-event`)!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true })));
  assert.deepEqual([on("A"), on("B")], ["2026-10-13", "2026-10-20"]);
  await move("A");
  await move("B");
  assert.deepEqual([on("A"), on("B")], ["2026-10-14", "2026-10-21"], "both stand where they were moved at once");
  const changes = () => sent.filter((r) => r.body);
  await until(() => assert.equal(changes().length, 1));
  await pass(40);
  assert.deepEqual(changes().map((r) => r.body!.mutation.rowId), ["A"], "B waits for the answer about A");
  // A's answer has B's records from before its move.
  const both = [row("A", 2, "2026-10-14"), row("B", 2, "2026-10-21")];
  await changes()[0].answer({ data: data(both[0], first[1]), state: "", result: { ok: true, rowVersion: 2 } });
  await until(() => assert.equal(changes().length, 2));
  assert.deepEqual([on("A"), on("B")], ["2026-10-14", "2026-10-21"]);
  await changes()[1].answer({ data: data(...both), state: "", result: { ok: true, rowVersion: 2 } });
  await pass(40);
  assert.deepEqual([on("A"), on("B")], ["2026-10-14", "2026-10-21"]);
});
