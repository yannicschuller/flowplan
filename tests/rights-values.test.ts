// Properties and records only some people read: what an editor gets back,
// and what is stored where they can see it, does not depend on them. (Who
// may call the actions at all: tests/rights/.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { as, editor, open as c, owner, rowVersion, SECRET, version } from "./rights/world";
import { undone } from "./rights/matrix";
import { ownersOnly } from "./rights/data-world";
const { database, pageData } = await import("../lib/api");
const { sprintCharts } = await import("../lib/sprints");

const refused = async (body: Record<string, unknown>, status: number) =>
  await assert.rejects(as(editor, body), (e: { status?: number; message: string }) => {
    assert.equal(e.status, status, e.message);
    assert.ok(!e.message.includes(SECRET), e.message);
    return true;
  });
const viewsOf = async () => (await database(c.plan)).views;

test("a property nobody else reads cannot become the ticket number", () =>
  undone(async () => {
    assert.ok(await as(owner, { action: "ticket.numbers", pageId: c.plan, fieldId: "amount" }));
    await refused({ action: "ticket.numbers", pageId: c.plan, fieldId: "amount" }, 400);
  }));

test("the manual order after a sort comes from what the person sees", () =>
  undone(async () => {
    await as(editor, { action: "row.move", pageId: c.plan, viewId: "ownersOrder", version: await version(c.plan), rowId: c.first, rowVersion: await rowVersion(c.first), placement: "start", clearSorts: true });
    const first = (await viewsOf()).find((v) => v.id === "ownersOrder")!.rowOrder;
    // The same with other amounts gives the same order.
    await as(owner, { action: "row.update", pageId: c.plan, rowId: c.second, version: await rowVersion(c.second), cells: { amount: 99999 } });
    await as(owner, { action: "database.update", pageId: c.plan, version: await version(c.plan), fields: (await database(c.plan)).fields, views: (await viewsOf()).map((v) => (v.id === "ownersOrder" ? { ...v, rowOrder: undefined, sorts: [{ field: "amount", direction: "asc" }] } : v)) });
    await as(editor, { action: "row.move", pageId: c.plan, viewId: "ownersOrder", version: await version(c.plan), rowId: c.first, rowVersion: await rowVersion(c.first), placement: "start", clearSorts: true });
    assert.deepEqual((await viewsOf()).find((v) => v.id === "ownersOrder")!.rowOrder, first);
  }));

test("a repeat rule and an occurrence need a date the person reads", () =>
  undone(async () => {
    await refused({ action: "row.repeat", pageId: c.plan, rowId: c.first, version: await rowVersion(c.first), repeat: { field: "day", freq: "monthly" } }, 400);
    await as(owner, { action: "row.recurrence", pageId: c.plan, rowId: c.first, version: await rowVersion(c.first), recurrence: { freq: "weekly", interval: 1 } });
    for (const date of ["2027-05-24", "2027-05-25"])
      await refused({ action: "row.detachOccurrence", pageId: c.plan, rowId: c.first, version: await rowVersion(c.first), date, startField: "day" }, 400);
  }));

test("sprints without story points the person does not read", () =>
  undone(async () => {
    await as(owner, { action: "sprint.setup", pageId: c.plan });
    const field = (await database(c.plan)).fields.find((f) => f.type === "sprint")!.id;
    const sprint = (await database(c.plan)).settings!.sprints![0].id;
    for (const rowId of [c.first, c.second]) await as(owner, { action: "row.update", pageId: c.plan, rowId, version: await rowVersion(rowId), cells: { [field]: sprint } });
    await refused({ action: "sprint.points", pageId: c.plan, pointsField: "amount" }, 400);
    await as(owner, { action: "sprint.points", pageId: c.plan, pointsField: "amount" });
    assert.equal((await sprintCharts(owner, c.plan, sprint)).total, 4723);
    const chart = await sprintCharts(editor, c.plan, sprint);
    assert.equal(chart.total, 2);
    assert.equal(chart.unit, null);
    const answers = [await as(editor, { action: "sprint.complete", pageId: c.plan, sprintId: sprint, moveTo: "backlog" }), await pageData(editor, c.plan), await sprintCharts(editor, c.plan, sprint)];
    for (const answer of answers) assert.ok(!JSON.stringify(answer).includes("4723"));
    assert.equal((await sprintCharts(owner, c.plan, sprint)).velocity[0].committed, 4723);
  }));

test("cards and surveys leave such properties as they are", () =>
  undone(async () => {
    const side = (field: string) => ({ field });
    for (const field of ["amount", "remark"]) await refused({ action: "study.settings", pageId: c.plan, settings: { version: 1, front: side("title"), back: side(field) } }, 400);
    const before = (await database(c.plan)).fields.find((f) => f.id === "remark");
    await as(editor, {
      action: "survey.save", pageId: c.plan, version: await version(c.plan), form: {},
      survey: { enabled: true, items: [{ id: "q1", kind: "question", type: "short", field: "remark" }] },
      questions: { q1: { title: "Another name" } },
    });
    assert.deepEqual((await database(c.plan)).fields.find((f) => f.id === "remark"), before);
    assert.deepEqual(before!.access, ownersOnly);
  }));
