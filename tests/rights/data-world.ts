// What the data area needs beyond the shared content: a database to plan
// with (dates, relation, time, numbers), some of whose properties only its
// owners read, and a record in it only the owner may open. Everything of
// these carries the word SECRET, also in the open space.
import { as, extend, owner, rowVersion, SECRET, version, workspace } from "./world";
const { database } = await import("../../lib/api");

// Properties of `plan` only its owners read: an amount, a day, a stage, a
// relation and a note.
export const ownersOnly = { read: "owners", write: "owners" } as const;
const timeline = (more: Record<string, unknown> = {}) => ({ filters: [], sorts: [], type: "timeline", ...more });

await extend(async (side) => {
  const plan = (await as(owner, { action: "page.create", workspaceId: workspace, spaceId: side.space, title: `${side.word} plan`, kind: "database" })).id;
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
  const make = async (title: string, cells: Record<string, unknown>) => (await as(owner, { action: "row.create", pageId: plan, cells: { title, ...cells } })).id;
  const owners = { amount: 4711, day: "2027-05-17", stage: `${SECRET} early`, remark: `${SECRET} remark` };
  const first = await make(`${side.word} first`, { state: "Open", start: "2027-04-01", end: "2027-04-03", points: 3, link: "https://example.test/", ...owners });
  const second = await make(`${side.word} second`, { state: "Open", start: "2027-04-05", end: "2027-04-06", points: 5, ...owners, amount: 12, day: "2027-06-21" });
  const locked = await make(`${SECRET} locked record`, { state: "Open", start: "2027-04-08", end: "2027-04-09", points: 8, ...owners });
  await as(owner, { action: "row.access", pageId: plan, rowId: locked, access: "private", grants: [] });
  return { plan, first, second, locked };
});

// A record's id with its current version, as the interface sends both.
export const at = async (rowId: string) => ({ rowId, rowVersion: await rowVersion(rowId) });
