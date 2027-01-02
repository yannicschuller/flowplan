// Closing a record, or going to the next one, takes its text away before the
// address changes: a file still going up into it asks there as well
// (components/database-view.tsx, components/editor-work.ts).
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { act, mount, pass, until, win } from "./helpers/react-page";

// The record's text stands in for the editor: it only says what is on its way.
registerHooks({
  resolve: (name, context, next) =>
    name === "next/error"
      ? { url: "data:text/javascript,export const catchError=()=>({children})=>children;export default ()=>null", shortCircuit: true }
      : name === "./row-document"
        ? { url: "data:text/javascript,export default (props)=>globalThis.recordText(props)", shortCircuit: true }
        : next(name, context),
});
const g = globalThis as Record<string, unknown>;
Object.assign(g, { history: win.history, CSS: { escape: (text: string) => text }, EventSource: undefined });
g.fetch = async () => Response.json({ error: "not in this test" }, { status: 503 });
const { createElement, useEffect, useRef } = await import("react");
const { useEditorWork } = await import("../components/editor-work");
const { default: DatabaseView } = await import("../components/database-view");
const { SIDE_DOCK_ROOT } = await import("../components/side-panel");
const { evictDock } = await import("../lib/side-dock");
const { parsePageLocation } = await import("../lib/page-location");

const PAGE = "10000000-0000-4000-8000-000000000001",
  ROW = "10000000-0000-4000-8000-000000000003",
  NEXT = "10000000-0000-4000-8000-000000000004";
let asked: string[] = [],
  answer = false,
  cancelled = 0,
  sent: string[] = [];
(win as unknown as { confirm: (text: string) => boolean }).confirm = (text) => (asked.push(text), answer);
g.recordText = ({ rowId }: { rowId: string }) => {
  const el = useRef<HTMLDivElement>(null);
  const begin = useEditorWork(() => el.current);
  useEffect(() => {
    if (rowId === ROW) begin({ file: "a.mp4", cancel: () => void cancelled++ });
  }, []);
  return createElement("div", { ref: el }, "Text");
};

const row = (id: string, title: string, position: number) => ({ id, page_id: PAGE, cells: { title }, position, number: position, version: 1, created_at: "2026-12-01 10:00:00", updated_at: "2026-12-01 10:00:00", created_by: "anna", updated_by: "anna" });
const database = (view = {}, props = {}) =>
  createElement(DatabaseView as never, {
    data: {
      database: { page_id: PAGE, fields: [{ id: "title", name: "Name", type: "text" }], views: [{ id: "view", name: "Liste", type: "list", filters: [], sorts: [], ...view }], version: 1, settings: {} },
      rows: [row(ROW, "Erster", 1), row(NEXT, "Zweiter", 2)], comments: [], related: {}, relatedSchemas: {}, role: "editor", rowTemplates: [], images: [], files: [],
    },
    page: { id: PAGE, title: "Datenbank", kind: "database", workspace_id: "w", space_id: "s", locked: 0 },
    userId: "anna", members: [{ id: "anna", name: "Anna Schmidt" }], pages: [], editable: true, routeNavigation: true,
    mutate: async (command: { action: string }) => (sent.push(command.action), null), onRefresh: async () => {}, onError: () => {},
    ...props,
  } as never);
const dialog = () => win.document.querySelector("[role=dialog]");
const shown = () => dialog() ?? win.document.querySelector(".record-dock");
const press = (name: RegExp) => {
  const button = [...win.document.querySelectorAll("[role=dialog] button")].find((b) => name.test(`${b.getAttribute("aria-label") ?? ""} ${b.textContent}`));
  assert.ok(button, `no button ${name}`);
  return act(async () => (button as unknown as HTMLButtonElement).click());
};
const open = () => parsePageLocation(win.location.hash)?.rowId;
async function openRecord(view = {}) {
  win.location.hash = `#page=${PAGE}&row=${ROW}`;
  [asked, answer, cancelled, sent] = [[], false, 0, []];
  const page = mount();
  await page.draw(database(view));
  await until(() => assert.match(shown()?.textContent ?? "", /Text/));
  return page;
}

test("closing a record, or going to the next one, asks while a file goes up into it", async () => {
  const page = await openRecord();
  for (const way of [/Schließen/, /Nächster Eintrag/]) {
    await press(way);
    await pass();
    assert.ok(dialog(), "the record stays open");
    assert.equal(open(), ROW);
  }
  assert.equal(asked.length, 2);
  assert.match(asked[0], /a\.mp4/);
  assert.equal(cancelled, 0);
  answer = true;
  await press(/Schließen/);
  await until(() => assert.equal(dialog(), null));
  assert.equal(asked.length, 3);
  assert.equal(cancelled, 1);
  assert.equal(open(), undefined);
  await page.end();
});

test("a record moved to the trash closes without the question", async () => {
  const page = await openRecord();
  await press(/In den Papierkorb/);
  await until(() => assert.equal(dialog(), null));
  assert.deepEqual(asked, []);
  assert.deepEqual(sent, ["row.delete"]);
  await page.end();
});

test("a record beside the page gives way to another panel without the question", async () => {
  const column = win.document.createElement("div");
  column.id = SIDE_DOCK_ROOT;
  win.document.body.append(column);
  const page = await openRecord({ recordOpen: "side", sidePanel: "beside" });
  assert.equal(dialog(), null);
  await act(async () => evictDock());
  await until(() => assert.equal(shown(), null));
  assert.deepEqual(asked, []);
  assert.equal(open(), undefined);
  await page.end();
  column.remove();
});

test("a record shown over another page changes no address, and asks all the same", async () => {
  win.location.hash = "#home";
  [asked, answer, cancelled] = [[], false, 0];
  const page = mount();
  let closed = 0;
  await page.draw(database({}, { routeNavigation: false, record: { id: ROW, onClose: () => void closed++, onOpenInDatabase: () => {} } }));
  await until(() => assert.match(shown()?.textContent ?? "", /Text/));
  await press(/Schließen/);
  await pass();
  assert.ok(dialog(), "the record stays open");
  assert.deepEqual([asked.length, closed, cancelled], [1, 0, 0]);
  assert.match(asked[0], /a\.mp4/);
  answer = true;
  await press(/Schließen/);
  await until(() => assert.equal(closed, 1));
  assert.deepEqual([asked.length, cancelled], [2, 1]);
  assert.equal(win.location.hash, "#home");
  await page.end();
});
