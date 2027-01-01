// Rights matrix, addresses everybody may call for the workspace: lists,
// searches, exports. Each holds what the caller may read, and nothing of a
// private space – no title, no id. A guest finds the one page shared with
// them.
import { hidden, open } from "./world";
import { ADMIN, OWNER, TEAM } from "./access-common";
import { EDITORS, EVERYONE, MEMBERS } from "./matrix";
import { today } from "./routes-content";
import { READERS, type ListCase, type Routes } from "./routes-common";

const members = (more: Partial<ListCase> = {}): ListCase => ({ list: MEMBERS, query: "workspace=[workspace]", ...more });
const everyone = (more: Partial<ListCase> = {}): ListCase => ({ list: EVERYONE, ...more });
const both = (name: string) => `${open[name]},${hidden[name]}`;

const block = (config: Record<string, unknown>) => `page=${open.shared}&config=${encodeURIComponent(JSON.stringify(config))}`;
const WIDGETS = [
  { id: "tasks", kind: "tasks", config: { filter: "open", max: 10 } },
  { id: "view", kind: "tasks", config: { source: "view", filter: "open", pageId: hidden.plan, viewId: "table" } },
  { id: "calendar", kind: "calendar" },
  { id: "database", kind: "database", config: { pageId: hidden.plan, viewId: "table" } },
  { id: "plan", kind: "database", config: { pageId: open.plan, viewId: "stages" } },
  { id: "pinned", kind: "pinned", config: { pageId: hidden.db, rowId: hidden.row } },
  { id: "journal", kind: "journal", config: { journalId: hidden.journal } },
  { id: "counter", kind: "counter", config: { pageId: hidden.plan } },
  ...["focus", "habits", "activity", "stats", "myActivity", "study"].map((kind) => ({ id: kind, kind })),
];

export const listRoutes: Routes = {
  "GET bootstrap": members({ list: ["owner", "editor", "viewer", "guest", "outsider"] }),
  "GET search": [
    ...["document", "record", "whiteboard"].map((q) => members({ name: `for ${q}`, query: `workspace=[workspace]&q=${q}` })),
    ...[["file", "picture"], ["comment", "comment"], ["row", "record"]].map(([kind, q]) => members({ name: `of kind ${kind}`, query: `workspace=[workspace]&q=${q}&kind=${kind}` })),
    members({ name: "archived too", query: "workspace=[workspace]&q=document&archived=1" }),
    members({ name: "in a private space", query: `workspace=[workspace]&q=document&space=${hidden.space}` }),
  ],
  "GET search/recent": members(),
  "GET graph": [
    members(),
    members({ name: "with days", query: "workspace=[workspace]&days=show" }),
    members({ name: "with relations", query: "workspace=[workspace]&days=show&relations=1" }),
    members({ name: "of chosen places", query: `workspace=[workspace]&days=show&relations=1&linked=1&spaces=${hidden.space}&databases=${open.plan},${hidden.plan},${hidden.db}` }),
  ],
  "GET tasks": members(),
  "GET tasks/all": members(),
  "GET tasks/targets": members({ list: EDITORS }),
  "GET records": members(),
  "GET collections": members(),
  "GET collections/preview": members({ query: "workspace=[workspace]&q=record" }),
  "GET library": members(),
  "GET library/search": members({ query: "workspace=[workspace]&q=document" }),
  "GET media": members(),
  "GET media/duplicates": members(),
  "GET templates": members(),
  "GET tags": members(),
  "GET tags/[tag]": members({ list: READERS }),
  "GET synced": members(),
  "GET blocks": members({ query: "workspace=[workspace]&q=words" }),
  "GET vocabulary": members(),
  "GET citations": members({ ownerSeesNothingPrivate: "references belong to the whole workspace" }),
  "GET trash/summary": members({ ownerSeesNothingPrivate: "numbers only" }),
  "GET trash/files": members(),
  "GET trash/rows": members(),
  "GET offline/changes": members(),
  "GET content": [members({ name: "without an owner", list: OWNER, query: "workspace=[workspace]&filter=unowned" }), members({ name: "of a private space", query: `workspace=[workspace]&filter=unowned&space=${hidden.space}`, list: OWNER })],
  "GET capture": members(),
  "GET capture/targets": everyone(),
  "GET capture/entries": everyone({ query: "q=record" }),
  "GET capture/fields": everyone({ query: "target=[plan]", list: EDITORS }),
  "GET export": members(),
  "GET study/due": everyone({ query: "workspace=[workspace]" }),
  "GET study/stats": members({ query: "workspace=[workspace]", ownerSeesNothingPrivate: "numbers only" }),
  "GET plugins": members({ ownerSeesNothingPrivate: "block extensions belong to the whole workspace" }),
  "GET notifications": everyone(),
  "GET notifications/inbox": everyone(),
  "GET home/options": ["calendar", "habits", "study", "time"].map((kind) =>
    members({ name: kind, query: `workspace=[workspace]&kind=${kind}&q=record`, ...(kind === "habits" ? { ownerSeesNothingPrivate: "no database keeps habits" } : {}) })),
  "GET live": members({ ownerSeesNothingPrivate: "a stream of what changes from now on" }),
  "GET link-targets": everyone({ query: `ids=${both("doc")},${both("db")},${both("row")}` }),
  "GET page-excerpts": everyone({ query: `ids=${both("text")}` }),
  "GET file-names": everyone({ query: `ids=${both("same")}` }),
  "GET files/placeholders": everyone({ query: `ids=${both("image")}`, ownerSeesNothingPrivate: "small pictures by file id" }),
  "GET related": members({ query: "workspace=[workspace]&title=document" }),
  "GET page-list": [
    { name: "recent", list: MEMBERS, query: () => `page=${open.shared}&kind=recent&config=${encodeURIComponent(JSON.stringify({ limit: 50, scope: "workspace" }))}` },
    { name: "backlinks", list: MEMBERS, query: () => `page=${open.shared}&kind=backlinks`, ownerSeesNothingPrivate: "nothing private links to it here (tests/discovery-lists.test.ts does)" },
    { name: "mentions", list: MEMBERS, query: () => `page=${open.shared}&kind=mentions`, ownerSeesNothingPrivate: "nothing private links to it here (tests/discovery-lists.test.ts does)" },
    { name: "library", list: MEMBERS, query: () => `page=${open.shared}&kind=library&config=%7B%22shelf%22%3A%22${hidden.space}%22%7D` },
  ],
  "GET query-block": [
    { name: "items", list: MEMBERS, query: () => block({ mode: "items", query: "record", limit: 50 }) },
    { name: "tasks", list: MEMBERS, query: () => block({ mode: "tasks", tasks: { assignee: "any", status: "any", scope: "workspace", sources: "all" } }) },
  ],
  "GET query-block/options": { list: MEMBERS, query: "page=[shared]" },
  "GET dashboard-sources": { list: MEMBERS, query: "page=[shared]" },
  "GET ticket-refs": { list: MEMBERS, query: "page=[shared]" },
  "GET chat/channels": members({ list: READERS }),
  "GET chat/search": members({ list: READERS, query: "workspace=[workspace]&q=message" }),
  "GET scheduling/meetings": members({ list: READERS, query: `workspace=[workspace]&from=${Date.UTC(2031, 0, 1)}&to=${Date.UTC(2031, 1, 1)}` }),
  "GET meetings/events": members({ query: `workspaceId=[workspace]&date=${today}` }),
  "GET calls/mine": everyone({ query: "workspace=[workspace]", ownerSeesNothingPrivate: "no call is on" }),
  "GET calls/call-log": everyone({ query: "workspace=[workspace]" }),
  "GET workflows": members({ query: "workspaceId=[workspace]" }),
  "GET sharing": [everyone(), everyone({ name: "of everybody", query: "scope=all", list: ADMIN, ownerSeesNothingPrivate: "refused", mayName: { who: ["admin"], why: "administrators end every share of the instance (docs: sharing)" } })],
  "GET displays": everyone({ ownerSeesNothingPrivate: "no display is paired" }),
  // Two hours ago may be last month: the days around now, not "this month".
  "GET time-reports": members({ query: `workspace=[workspace]&period=custom&from=${new Date(Date.now() - 864e5).toISOString().slice(0, 10)}&to=${new Date(Date.now() + 864e5).toISOString().slice(0, 10)}` }),
  "GET calendar-profile": everyone(),
  "GET settings": members({ list: OWNER, ownerSeesNothingPrivate: "members, groups and the rights given to them" }),
  "GET webhooks": members({ list: OWNER, ownerSeesNothingPrivate: "no webhook is set up" }),
  "GET inbound-mail": members({ list: OWNER, ownerSeesNothingPrivate: "no address is set up" }),
  "GET issue-sync": members({ list: EVERYONE, ownerSeesNothingPrivate: "no connection is set up" }),
  "GET rooms": members({ list: READERS, ownerSeesNothingPrivate: "rooms belong to the instance" }),
  "POST home/calendars": everyone({ list: MEMBERS, body: { workspaceId: "[workspace]", from: today, to: today, zone: "UTC" } }),
  "POST home/calendars/event": everyone({ list: [], body: { workspaceId: "[workspace]", calendar: "[journal]", key: "x", day: today }, ownerSeesNothingPrivate: "no iCal calendar holds the event" }),
  "POST home/data": everyone({ list: MEMBERS, body: { workspaceId: "[workspace]", widgets: WIDGETS } }),
};
