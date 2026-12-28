// Rights matrix, addresses of one page, record, file, whiteboard or journal:
// whoever opens it reads it, the others get no answer – and nobody learns
// more of it than they may read themselves.
import { OWNER } from "./access-common";
import { EDITORS } from "./matrix";
import { BLOCK, today } from "./routes-content";
import { READERS, WITH_GUEST, type RouteCase, type Routes } from "./routes-common";
import { as, hidden, owner, type Content } from "./world";

const read = (more: Partial<RouteCase> = {}): RouteCase => ({ as: READERS, ...more });
const write = (more: Partial<RouteCase> = {}): RouteCase => ({ as: EDITORS, ...more });
// The same with the page the guest may open, which is no key of `c.doc`.
const EMPTY = { as: OWNER, name: "a record of the owner's own" };

const noContext = { is: /^\{"failed":\["(backlinks",")?unlinked",[^\]]*\](,"backlinks":\[\])?\}$/, why: "each part is asked for with the caller's rights; none answers" };

// Tiles over the private side and over properties and records of the owner's.
const tiles = async (c: Content) =>
  await as(owner, {
    action: "dashboard.save",
    pageId: c.dash,
    tiles: [
      { id: "own", type: "number", size: "small", title: "Numbers", source: hidden.plan, aggregate: "count" },
      { id: "sum", type: "number", size: "small", title: "", source: c.plan, aggregate: "max", field: "amount" },
      { id: "chart", type: "chart", size: "medium", title: "", source: c.plan, groupBy: "stage", aggregate: "count" },
      { id: "view", type: "view", size: "large", title: "", source: c.plan, view: "stages" },
      { id: "private", type: "view", size: "large", title: "", source: hidden.plan, view: "table" },
      { id: "days", type: "journal", size: "medium", title: "", source: hidden.journal },
      { id: "tasks", type: "tasks", size: "medium", title: "" },
      { id: "recent", type: "recent", size: "medium", title: "", limit: 20 },
      { id: "links", type: "links", size: "medium", title: "", links: [{ page: hidden.doc }, { page: c.doc }] },
    ],
  });

export const pageRoutes: Routes = {
  "GET pages/[text]": read({ shows: "words of a text" }),
  "GET pages/[shared]": { as: WITH_GUEST, shows: "Shown to the guest" },
  "GET pages/[plan]": [
    // A view keeps the value it compares a property with, also for whoever
    // does not read that property (docs/content/docs/en/properties-and-formulas.md).
    read({ shows: "value kept in the view" }),
    read({ name: "slim", query: "rows=slim", shows: "Shown first" }),
    read({ name: "in windows", query: "rows=window" }),
    read({ name: "opened", headers: { "x-flowplan-visit": "1" }, shows: "Shown first" }),
  ],
  "GET pages/[board]": read(),
  "GET pages/[dash]": [
    read(),
    // The numbers of a tile are the reader's own. Its title and the id of
    // its source are the dashboard's, whoever may read the source.
    read({ name: "with tiles over what only the owner reads", before: tiles, shows: "Numbers", knows: { ids: ["plan", "journal"], why: "the sources of the tiles" } }),
  ],
  "GET pages/[journal]": read(),
  "GET pages/[day]": read(),
  "GET pages/[notebook]": read(),
  "GET pages/[folder]": read(),
  "GET pages/[flow]": read(),
  "GET pages/[text]/preview": [read({ shows: "words of a text" }), read({ name: "whole", query: "full=1", shows: "words of a text" })],
  [`GET pages/[text]/blocks/${BLOCK}`]: read({ shows: "words of a text" }),
  "GET pages/[notebook]/notebook": [read({ query: "part=peers" }), read({ name: "deleted sheets", query: "part=trash" })],
  "GET pages/[doc]/whiteboards": read(),
  "GET pages/[text]/unlinked": read(),
  // Everybody who opens the page sees whether they may ask for access.
  "GET pages/[doc]/shares": read(),
  "GET pages/[text]/to-record": write(),
  "GET pages/[db]/file-fields": read(),
  "GET pages/[folder]/folder": read({ shows: "placed.txt" }),
  "GET pages/[folder]/collect-links": write(),
  "GET pages/[folder]/zip": read({ shows: "placed" }),
  "GET pages/[text]/tasks-to-database": write(),
  "GET pages/[text]/snapshots/[textSnapshot]/changes": read(),

  "GET pages/[plan]/rows": [
    read({ query: "view=table", shows: "Shown first" }),
    read({ name: "as CSV", query: "format=csv&view=table&columns=title,state", shows: "Shown first" }),
    read({ name: "as CSV with every column", query: "format=csv&view=table&columns=title,amount,remark,stage&content=1", shows: "Shown first" }),
    read({ name: "all ids", query: "view=table&all=1&select=ids" }),
    read({ name: "searched", query: "view=table&q=SECRET" }),
    read({ name: "summaries", query: "view=table&summaries=1" }),
    read({ name: "sorted by a property only owners read", query: "view=sorted" }),
    read({ name: "filtered by a property only owners read", query: "view=filtered" }),
    read({ name: "grouped by a property only owners read", query: "view=stages" }),
  ],
  "GET pages/[plan]/rows/[first]": read(),
  "GET pages/[plan]/rows/[locked]": { as: OWNER },
  "GET pages/[plan]/rows/[first]/context": read({ empty: noContext }),
  "GET pages/[plan]/rows/[locked]/context": { ...EMPTY, empty: noContext },
  "GET pages/[plan]/rows/[first]/backlinks": read({ shows: "Shown second" }),
  "GET pages/[plan]/rows/[locked]/backlinks": { ...EMPTY, empty: { is: /^\[\]$/, why: "no backlinks one may read, like a record without any" } },
  "GET pages/[plan]/rows/[first]/activity": read(),
  "GET pages/[plan]/rows/[locked]/activity": EMPTY,
  "GET pages/[plan]/rows/[first]/unlinked": read(),
  "GET pages/[plan]/rows/[locked]/unlinked": EMPTY,
  "GET pages/[plan]/rows/[first]/whiteboards": read(),
  "GET pages/[plan]/rows/[locked]/whiteboards": EMPTY,
  "GET pages/[plan]/rows/[first]/requester": read(),
  "GET pages/[plan]/rows/[locked]/requester": EMPTY,
  "GET pages/[plan]/rows/[first]/sla": read(),
  "GET pages/[plan]/rows/[locked]/sla": EMPTY,
  "GET pages/[db]/rows/[row]/to-page": write(),
  "GET pages/[plan]/rows/[locked]/to-page": EMPTY,
  "GET pages/[db]/rows/[row]/snapshots/[rowSnapshot]/changes": read(),

  "GET files/[file]": read({ shows: "file content" }),
  "GET files/[file]/name": read({ shows: "attachment.txt" }),
  "GET files/[html]/html": read(),
  "GET files/[file]/versions": write(),
  "GET files/[pdf]/ink": read(),

  "GET threads": read({ query: "page=[text]", shows: "text comment" }),
  "GET threads/pages": read({ query: "page=[text]&q=Shown" }),
  "GET threads/mentions": read({ query: "page=[text]&q=" }),
  "GET document-authors": read({ query: "page=[text]" }),
  "GET page-embed": read({ query: "source=[text]", shows: "words of a text", empty: { is: /^\{"state":"(denied|missing)"\}$/, why: "the block says that one may not read it" } }),
  "GET navigation": read({ name: "below a page", query: "workspace=[workspace]&parent=[doc]", shows: "Shown sub-page" }),
  "GET navigation/ancestors": read({ query: "page=[child]", shows: "Shown document" }),
  "GET transfer-targets": read({ query: "page=[db]" }),
  "GET record-history": [read({ query: "page=[plan]&row=[first]" }), { ...EMPTY, query: "page=[plan]&row=[locked]" }],

  "GET whiteboards/[board]/templates": read(),
  "GET whiteboards/[board]/rack-templates": read(),
  "GET whiteboards/[board]/cards": read({ query: "rows=[plan]:[first],[plan]:[locked]" }),
  "GET whiteboards/[board]/relation-graph": read({ query: "page=[plan]&row=[first]" }),
  "GET whiteboards/[board]/cursors": read(),
  "GET whiteboards/[board]/comments": read({ query: "mentions=[doc]", shows: "Shown document" }),
  "GET whiteboards/[board]/facilitation": read(),

  "GET journals/[journal]/review": read({ query: `from=${today}&to=${today}` }),
  "GET journals/[journal]/empty": write({ query: `today=${today}` }),
  "GET journals/[day]/completed": read({ query: "mine=0" }),
  "GET journals/[journal]/event-sources": write(),
  "GET journals/[day]/events": read(),
};
