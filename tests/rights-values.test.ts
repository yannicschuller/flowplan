// Properties and records only some people read: what an editor gets back,
// and what is stored where they can see it, does not depend on them. (Who
// may call the actions at all: tests/rights/.)
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { as, editor, guest, hidden, open as c, outsider, owner, rowVersion, SECRET, version, viewer } from "./rights/world";
import { undone } from "./rights/matrix";
import { graphOf, ownersOnly } from "./rights/data-world";
import type { JsonMembers } from "../modules/shared/json-value";
const { database, pageData } = await import("../modules/api/api");
const { id, one } = await import("../modules/platform/db");
const { exportWorkflow } = await import("../modules/workflows/portable");
const { sprintCharts } = await import("../modules/databases/sprints");

const refused = async (body: JsonMembers, status: number) =>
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

test("a workflow's file and its import know only properties the person reads", () =>
  undone(async () => {
    const graph = graphOf({ id: "n_start1", type: "trigger.record.created", config: { database: c.plan } }, { id: "n_step01", type: "action.record.update", config: { values: { points: "1" } } });
    await as(owner, { action: "workflow.draft", pageId: c.flow, graph });
    const names = async (user: typeof owner) => (await exportWorkflow(user, c.flow)).references[c.plan].fields!.map((f) => f.name);
    assert.ok((await names(owner)).some((n) => n.includes(SECRET)));
    const seen = await names(editor);
    assert.ok(seen.length && !seen.some((n) => n.includes(SECRET)));
    // Matched by its name, such a property is one that is not there.
    const { fields } = await database(c.plan);
    const old = "11111111-1111-4111-8111-111111111111";
    const file = (name: string) => ({
      format: "flowplan.workflow", version: 1, title: "Imported",
      graph: graphOf({ id: "n_start1", type: "trigger.record.changed", config: { database: old, fields: ["f1"] } }),
      references: { [old]: { kind: "database", title: "", fields: [{ id: "f1", name, type: "number" }] } },
    });
    const preview = async (user: typeof owner, name: string) => z.object({ unresolved: z.unknown() }).parse(await as(user, { action: "workflow.import", pageId: c.flow, preview: true, mapping: { [old]: c.plan }, data: file(name) })).unresolved;
    const amount = fields.find((f) => f.id === "amount")!.name;
    assert.notDeepEqual(await preview(owner, amount), await preview(owner, "No such property"));
    const [unseen, missing] = [await preview(editor, amount), await preview(editor, "No such property")];
    assert.deepEqual(JSON.parse(JSON.stringify(unseen).replaceAll(amount, "?")), JSON.parse(JSON.stringify(missing).replaceAll("No such property", "?")));
  }));

test("a selection of tasks changes only what the person may change", () =>
  undone(async () => {
    const stored = async () => JSON.stringify([await one("SELECT html FROM documents WHERE page_id=?", c.todo), await one("SELECT html FROM documents WHERE page_id=?", hidden.todo), await one("SELECT cells FROM rows WHERE id=?", c.row), await one("SELECT cells FROM rows WHERE id=?", hidden.row)]);
    const items = [c, hidden].flatMap((s) => [{ kind: "task", pageId: s.todo, index: 0, text: `${s.word} task` }, { kind: "record", pageId: s.db, rowId: s.row, due: "2027-07-01" }]);
    const before = await stored();
    for (const user of [viewer, guest, outsider])
      for (const op of [{ kind: "done" }, { kind: "due", due: "2027-07-01" }, { kind: "delete" }, { kind: "assign", people: [] }]) {
        const answer = JSON.stringify(await as(user, { action: "tasks.batch", items, op }));
        assert.ok(!answer.includes(SECRET), answer);
        assert.equal(await stored(), before);
      }
    await as(editor, { action: "tasks.batch", items, op: { kind: "due", due: "2027-07-01" } });
    const [, theirs, , record] = JSON.parse(await stored());
    assert.deepEqual([theirs, record], [JSON.parse(before)[1], JSON.parse(before)[3]]);
    assert.notEqual(await stored(), before);
  }));

test("fitting a deck's parameters is for those who read it", async () => {
  const optimize = (user: typeof owner, pageId: string) => as(user, { action: "study.optimize", pageId, zone: "UTC" });
  const status = (n: number) => (e: { status?: number }) => e.status === n;
  // Too few ratings: past the check of the page.
  await assert.rejects(optimize(viewer, c.deck), status(409));
  for (const [user, pageId] of [[guest, c.deck], [outsider, c.deck], [viewer, hidden.deck], [editor, hidden.deck]] as const) await assert.rejects(optimize(user, pageId), (e: { status?: number }) => status(404)(e) || status(403)(e));
});

test("a rating given offline says nothing about a card the person does not read", () =>
  undone(async () => {
    const rate = async (user: typeof owner, pageId: string, rowId: string) => {
      const answer = z.object({ results: z.array(z.looseObject({ id: z.string(), status: z.string() })) }).parse(await as(user, { action: "study.reviews", reviews: [{ id: id(), pageId, rowId, sub: "", rating: 3, reviewedAt: Date.now(), zone: "UTC" }] }));
      return answer.results.map((result) => ({ ...result, id: "" }));
    };
    assert.equal((await rate(viewer, c.deck, c.card))[0].status, "ok");
    for (const [user, pageId, rowId] of [[viewer, c.deck, c.lockedCard], [editor, hidden.deck, hidden.card], [guest, c.deck, c.card], [outsider, c.deck, c.card]] as const)
      assert.deepEqual(await rate(user, pageId, rowId), await rate(user, id(), id()));
  }));
