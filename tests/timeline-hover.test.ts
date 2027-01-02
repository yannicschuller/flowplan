// The pointer over a line of a timeline marks its days in the axis and brings
// its arrows to the front; the lines themselves are not drawn again, and what
// a drawing looks up grows with the records, not with their square.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { act, mount, pass, win } from "./helpers/react-page";
import type { Field, Row, View } from "../lib/types";

(globalThis as { CSS?: unknown }).CSS ??= { escape: String };
const { default: DatabaseTimeline } = await import("../components/database-timeline");

// Every bar is in sight: arrows are drawn between what can be seen.
Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
const sizes = HTMLElement.prototype.getBoundingClientRect;
HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
  return this.matches(".timeline-range") ? (new win.DOMRect(this.closest(".timeline-scroll")!.scrollLeft + 300, 0, 80, 20) as unknown as DOMRect) : sizes.call(this);
};

const PAGE = "db";
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "from", name: "Beginn", type: "date" },
  { id: "to", name: "Ende", type: "date" },
  { id: "state", name: "Status", type: "select", options: ["Offen", "Fertig"] },
  { id: "parent", name: "Teil von", type: "relation", relationPage: PAGE },
  { id: "after", name: "Wartet auf", type: "relation", relationPage: PAGE },
];
const day = (n: number) => new Date(Date.UTC(2026, 8, 1 + n)).toISOString().slice(0, 10);
async function timeline(count: number, config: Partial<View>, cells: (i: number) => Record<string, unknown> = () => ({})) {
  // How often a title is asked for, and how often a record is looked at.
  const read = { titles: 0, ids: 0 };
  const rows = Array.from({ length: count }, (_, i) => ({
    get id() {
      read.ids++;
      return `r${i}`;
    },
    page_id: PAGE, position: i, version: 1, created_at: "2026-09-01 10:00:00", updated_at: "2026-09-01 10:00:00", created_by: "anna", updated_by: "anna", role: "editor",
    cells: { title: `Nr. ${i}`, from: day(i % 20), to: day((i % 20) + 2), state: i % 2 ? "Offen" : "Fertig", ...cells(i) },
  })) as unknown as Row[];
  const page = mount();
  const view = { id: "v", name: "", type: "timeline", filters: [], sorts: [], dateField: "from", endDateField: "to", timeline: { scale: "week", showWeekends: true, dependencyField: "after", hierarchyField: "parent" }, ...config } as unknown as View;
  const same = { onOpen: () => {}, onSchedule: async () => null, onView: async () => null };
  const titleText = (row: Row) => (read.titles++, String(row.cells.title));
  const draw = (extra: Record<string, unknown> = {}) => page.draw(createElement(DatabaseTimeline, { pageId: PAGE, rows, fields, view, version: 1, editable: true, viewEditable: true, titleText, ...same, ...extra } as never));
  await draw();
  await pass();
  read.titles = read.ids = 0;
  const line = (id: string) => page.host.querySelector<HTMLElement>(`[data-line-id="${id}"]`)!;
  return {
    ...page,
    draw,
    read,
    line,
    async over(from: Element | null, to: Element | null) {
      const event = (type: string, target: Element, other: Element | null) => target.dispatchEvent(new win.MouseEvent(type, { bubbles: true, relatedTarget: other as never }) as unknown as Event);
      await act(async () => {
        if (from) event("pointerout", from, to);
        if (to) event("pointerover", to, from);
      });
    },
    days: () => [...page.host.querySelectorAll(".timeline-axis-highlight .timeline-axis-day")].map((d) => d.textContent),
  };
}

test("the pointer over a line marks its days without drawing the lines again", async () => {
  const page = await timeline(30, {});
  const bar = (id: string) => page.line(id).querySelector(".timeline-range")!;
  const name = (id: string) => page.line(id).querySelector(".timeline-name")!;
  assert.deepEqual(page.days(), []);
  await page.over(null, bar("r0"));
  assert.deepEqual(page.days(), ["1. Sept.", "3. Sept."]);
  await page.over(bar("r0"), name("r4"));
  assert.deepEqual(page.days(), ["5. Sept.", "7. Sept."]);
  await page.over(name("r4"), null);
  assert.deepEqual(page.days(), []);
  assert.equal(page.read.titles, 0);
  // Once every line is drawn again, each title is asked for.
  await page.draw({ version: 2 });
  assert.ok(page.read.titles >= 30);
  await page.end();
});

test("the pointer over a group marks the days of all its records", async () => {
  const page = await timeline(6, { groupBy: "state" });
  const group = [...page.host.querySelectorAll<HTMLElement>(".timeline-group")].find((g) => g.textContent!.includes("Fertig"))!;
  await page.over(null, group.querySelector(".timeline-range")!);
  // Nr. 0, 2 and 4.
  assert.deepEqual(page.days(), ["1. Sept.", "7. Sept."]);
  assert.equal(page.read.titles, 0);
  await page.end();
});

test("the arrows of the line under the pointer are in front", async () => {
  const page = await timeline(4, {}, (i) => (i === 1 ? { after: ["r0"] } : i === 3 ? { after: ["r2"] } : {}));
  const front = () => [...page.host.querySelectorAll(".timeline-dependencies path.is-focus")].map((p) => p.getAttribute("data-link"));
  const bar = page.line("r1").querySelector(".timeline-range")!;
  assert.equal(page.host.querySelectorAll(".timeline-dependencies [data-link]").length, 2);
  await page.over(null, bar);
  assert.deepEqual(front(), ["r0>r1"]);
  await page.over(bar, null);
  assert.deepEqual(front(), []);
  await page.end();
});

test("a short bar's title stands beside the arrow that ends on its side", async () => {
  // In the year's scale every title is right of its bar; arrows of the type
  // "end to end" arrive there.
  const names = async (timelineConfig: Record<string, unknown>) => {
    const page = await timeline(4, { timeline: { scale: "year", showWeekends: true, dependencyField: "after", ...timelineConfig } } as Partial<View>, (i) => (i === 1 ? { after: ["r0"] } : i === 2 ? { after: ["r3"] } : {}));
    const sides = ["r0", "r1", "r2"].map((id) => [...page.line(id).querySelector(".timeline-range")!.classList].filter((c) => c.startsWith("label-")).join(" "));
    await page.end();
    return sides;
  };
  assert.deepEqual(await names({ dependencyType: "ff" }), ["label-right", "label-right label-below", "label-right label-above"]);
  assert.deepEqual(await names({ dependencyType: "fs" }), ["label-right", "label-right", "label-right"]);
  // Only arrows that are drawn count: none, or those of the critical path.
  assert.deepEqual(await names({ dependencyType: "ff", arrowVisibility: "hidden" }), ["label-right", "label-right", "label-right"]);
  assert.deepEqual(await names({ dependencyType: "ff", arrowVisibility: "critical" }), ["label-right", "label-right", "label-right"]);
});

for (const [name, config, cells] of [
  ["in groups", { groupBy: "state" }, undefined],
  ["below one parent", {}, (i: number) => (i ? { parent: ["r0"] } : {})],
  ["each waiting for the one before", {}, (i: number) => (i ? { after: [`r${i - 1}`] } : {})],
] as [string, Partial<View>, ((i: number) => Record<string, unknown>) | undefined][])
  test(`records ${name}: a drawing looks each up a few times, not once per other record`, async () => {
    const looks = async (count: number) => {
      const page = await timeline(count, config, cells);
      await page.draw({ version: 2 });
      await page.end();
      return page.read.ids / count;
    };
    const few = await looks(20),
      many = await looks(120);
    assert.ok(many < few * 1.5, `${few} each for 20 records, ${many} each for 120`);
  });
