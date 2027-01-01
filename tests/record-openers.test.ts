// The cards and lines of a database: the title is the button that opens the
// record, and the links of its properties stand beside it. A link in a button
// is announced as neither, and not every browser reaches it with Tab (#2081).
import { test } from "node:test";
import assert from "node:assert/strict";
import { until, win } from "./helpers/react-page";
import { mountDatabase, DATABASE_ID } from "./helpers/mount-database";
import type { Field, Row, View } from "../lib/types";

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "site", name: "Seite", type: "url" },
  { id: "done", name: "Erledigt", type: "checkbox" },
];
const rows = [{ title: "Alpha", site: "https://example.org/alpha" }, { title: "Beta" }].map(
  (cells, i) => ({ id: `00000000-0000-4000-8000-00000000000${i + 1}`, page_id: DATABASE_ID, position: i, number: i, version: 1, created_at: "2026-12-01 10:00:00", updated_at: "2026-12-01 10:00:00", created_by: "anna", updated_by: "anna", cells }) as unknown as Row,
);

// The tools of a phone's table look for the element that scrolls.
Object.assign(globalThis, { Window: win.Window });
const views: [string, Partial<View>][] = [
  ["a phone's table", { type: "table", phoneFields: ["site"] }],
  ["board", { type: "board", groupBy: "done" }],
  ["gallery", { type: "gallery" }],
  ["list", { type: "list" }],
  ["checklist", { type: "checklist", checklist: { property: "done", meta: ["site"] } } as unknown as Partial<View>],
];
for (const [name, view] of views)
  test(`${name}: the title is the button, a link stands beside it`, async () => {
    const phone = name.startsWith("a phone");
    win.happyDOM.setViewport({ width: phone ? 390 : 1024, height: 768 });
    const page = await mountDatabase({ fields, rows, view, props: { routeNavigation: phone } });
    const record = () => page.host.querySelector<HTMLElement>(`[data-row-id="${rows[0].id}"]`);
    await until(() => assert.ok(record()?.querySelector("a[href]")));
    assert.equal(page.host.querySelectorAll("button a, a button, button button, [role=button] a").length, 0);
    const link = record()!.querySelector("a[href]")!;
    const opener = record()!.querySelector<HTMLElement>(".card-opener")!;
    assert.equal(opener.tagName, "BUTTON");
    assert.equal(opener.textContent, "Alpha");
    // The properties are read with the title, as they were in the button.
    assert.ok(document.getElementById(opener.getAttribute("aria-describedby")!)?.contains(link));
    // Without any, nothing that is not there is named.
    for (const el of page.host.querySelectorAll(".card-opener[aria-describedby]")) for (const id of el.getAttribute("aria-describedby")!.split(" ")) assert.ok(document.getElementById(id), id);
    await page.end();
  });
