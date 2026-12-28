// What the data area needs beyond the shared content: a database to plan
// with (dates, relation, time, numbers), some of whose properties only its
// owners read, and a record in it only the owner may open. Everything of
// these carries the word SECRET, also in the open space.
import { as, made, extend, owner, rowVersion, SECRET, version, workspace } from "./world";
import type { JsonMembers } from "../../modules/shared/json-value";
const { id, one, run } = await import("../../modules/platform/db");
const { database } = await import("../../modules/api/api");
const { htmlState } = await import("../../modules/document-model/document-server");

// Properties of `plan` only its owners read: an amount, a day, a stage, a
// relation and a note.
export const ownersOnly = { read: "owners", write: "owners" } as const;
const timeline = (more: JsonMembers = {}) => ({ filters: [], sorts: [], type: "timeline", ...more });
// A document whose only content is one task.
export async function setTasks(pageId: string, text: string) {
  const { generation } = (await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!;
  const update = Buffer.from(htmlState(`<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>${text}</p></li></ul>`)).toString("base64");
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await as(owner, { action: "document.sync", pageId, generation, update });
}
// The graph of a workflow: a start by hand and one step.
type Node = { id: string; type: string; config: JsonMembers; label?: string };
export const graphOf = (...nodes: Node[]) => ({
  format: "flowplan.workflow", version: 1,
  nodes: nodes.map((n, i) => ({ typeVersion: 1, note: "", label: n.type.replaceAll(".", " "), position: { x: i * 10, y: 0 }, disabled: false, ...n })),
  edges: nodes.slice(1).map((n, i) => ({ id: `e_${i + 1}`, from: { node: nodes[i].id, port: "out" }, to: { node: n.id, port: "in" } })),
});
export const manual = (label: string, config: JsonMembers = {}) =>
  graphOf({ id: "n_start1", type: "trigger.manual", config }, { id: "n_step01", type: "logic.set", label, config: { values: [{ name: "x", value: "1", type: "text" }] } });

await extend(async (side) => {
  const plan = await made(owner, { action: "page.create", workspaceId: workspace, spaceId: side.space, title: `${side.word} plan`, kind: "database" });
  const table = (await database(plan)).views[0];
  await as(owner, {
    action: "database.update",
    pageId: plan,
    version: await version(plan),
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "state", name: "State", type: "select", options: ["Open", "Done"] },
      { id: "start", name: "Start", type: "date" },
      { id: "end", name: "End", type: "date" },
      { id: "points", name: "Points", type: "number" },
      { id: "link", name: "Link", type: "url" },
      { id: "after", name: "After", type: "relation", relationPage: plan },
      { id: "hours", name: "Hours", type: "time" },
      { id: "key", name: "Key", type: "id" },
      { id: "amount", name: `${SECRET} amount`, type: "number", access: ownersOnly },
      { id: "day", name: `${SECRET} day`, type: "date", access: ownersOnly },
      { id: "stage", name: `${SECRET} stage`, type: "select", options: [`${SECRET} early`, `${SECRET} late`], access: ownersOnly },
      { id: "chain", name: `${SECRET} chain`, type: "relation", relationPage: plan, access: ownersOnly },
      { id: "remark", name: `${SECRET} remark`, type: "text", access: ownersOnly },
    ],
    views: [
      { ...table, id: "table" },
      { id: "line", name: "Line", ...timeline({ dateField: "start", endDateField: "end", timeline: { scale: "month", showWeekends: true, dependencyField: "after" } }) },
      { id: "days", name: "Days", type: "calendar", filters: [], sorts: [], dateField: "start" },
      { id: "board", name: "Board", type: "board", filters: [], sorts: [], groupBy: "state" },
      { id: "ownersLine", name: "Owners", ...timeline({ dateField: "day", timeline: { scale: "month", showWeekends: true, dependencyField: "chain" } }) },
      { id: "ownersBoard", name: "Owners board", type: "board", filters: [], sorts: [], groupBy: "stage" },
      { id: "ownersOrder", name: "Owners order", type: "table", filters: [], sorts: [{ field: "amount", direction: "asc" }] },
    ],
  });
  const make = async (title: string, cells: JsonMembers) => await made(owner, { action: "row.create", pageId: plan, cells: { title, ...cells } });
  const owners = { amount: 4711, day: "2027-05-17", stage: `${SECRET} early`, remark: `${SECRET} remark` };
  const first = await make(`${side.word} first`, { state: "Open", start: "2027-04-01", end: "2027-04-03", points: 3, link: "https://example.test/", ...owners });
  const second = await make(`${side.word} second`, { state: "Open", start: "2027-04-05", end: "2027-04-06", points: 5, ...owners, amount: 12, day: "2027-06-21" });
  const locked = await make(`${SECRET} locked record`, { state: "Open", start: "2027-04-08", end: "2027-04-09", points: 8, ...owners });
  await as(owner, { action: "row.access", pageId: plan, rowId: locked, access: "private", grants: [] });
  const dash = await made(owner, { action: "page.create", workspaceId: workspace, spaceId: side.space, title: `${side.word} dashboard`, kind: "dashboard" });
  // A deck of cards: the sides are the record's name and note.
  const deck = await made(owner, { action: "page.create", workspaceId: workspace, spaceId: side.space, title: `${side.word} deck`, kind: "database" });
  await as(owner, {
    action: "database.update", pageId: deck, version: await version(deck), views: (await database(deck)).views,
    fields: [{ id: "title", name: "Front", type: "text" }, { id: "back", name: "Back", type: "text" }, { id: "kind", name: "Kind", type: "select", options: ["Basic", "Image occlusion"] }],
  });
  await as(owner, { action: "study.settings", pageId: deck, settings: { version: 1, type: { field: "kind" }, front: { field: "title" }, back: { field: "back" } } });
  const card = await made(owner, { action: "row.create", pageId: deck, cells: { title: `${side.word} front`, back: `${side.word} back`, kind: "Basic" } });
  const lockedCard = await made(owner, { action: "row.create", pageId: deck, cells: { title: `${SECRET} front`, back: `${SECRET} back`, kind: "Basic" } });
  await as(owner, { action: "row.access", pageId: deck, rowId: lockedCard, access: "private", grants: [] });
  const picture = id();
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", picture, deck, `${side.word} picture.png`, "image/png", 10, owner.id);
  // A document with a task.
  const todo = await made(owner, { action: "page.create", workspaceId: workspace, spaceId: side.space, title: `${side.word} to do`, kind: "document" });
  await setTasks(todo, `${side.word} task`);
  // A workflow somebody starts by hand, active.
  const flow = await made(owner, { action: "page.create", workspaceId: workspace, spaceId: side.space, title: `${side.word} workflow`, kind: "workflow" });
  await as(owner, { action: "workflow.draft", pageId: flow, graph: manual(`${side.word} step`) });
  await as(owner, { action: "workflow.activate", pageId: flow });
  const flowVersion = (await one<{ active_version_id: string }>("SELECT active_version_id FROM workflows WHERE page_id=?", flow))!.active_version_id;
  const flowGeneration = (await one<{ generation: string }>("SELECT generation FROM workflow_drafts WHERE page_id=?", flow))!.generation;
  return { plan, first, second, locked, dash, deck, card, lockedCard, picture, todo, flow, flowVersion, flowGeneration };
});

// A record's id with its current version, as the interface sends both.
export const at = async (rowId: string) => ({ rowId, rowVersion: await rowVersion(rowId) });
