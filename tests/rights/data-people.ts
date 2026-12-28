// What people do with databases for themselves: studying, tasks, calendars –
// and what the workspace connects: PDF templates, mail inboxes, Git, issue
// trackers, the assistant's access.
import { z } from "zod";
import type { Area, Case } from "./matrix";
import { EDITORS, EVERYONE, MEMBERS, refused } from "./matrix";
import { as, made, owner, workspace, type Content, type Who } from "./world";
import type { Identity } from "../../modules/shared/types";
import { parsedJson, type JsonMembers, type JsonValue } from "../../modules/shared/json-value";
const { id, run } = await import("../../modules/platform/db");
const { tapeMasks } = await import("../../modules/notebooks/notebook-organize-model");

const OWNER: readonly Who[] = ["owner"];
// The guest is a member, but opens only the one page shared with them.
const READERS = MEMBERS.filter((w) => w !== "guest");
const zone = "UTC";

/* ---------- Studying: whoever reads the deck, for themselves ---------- */

const study = (body: (c: Content) => JsonMembers, before?: Case["before"]): Case => ({ as: READERS, before, body: (c) => ({ pageId: c.deck, zone, ...body(c) }) });
const cardOf = (c: Content, key: "card" | "lockedCard" = "card") => ({ rowId: c[key], sub: "" });
// A card of a record only the owner may open is not there for the others.
const ownCard = (body: (c: Content) => JsonMembers): Case => ({ name: "a record of the owner's own", as: OWNER, body: (c) => ({ pageId: c.deck, zone, ...body(c) }) });
let review = "";
let event = "";
const rate = async (c: Content, me: Identity) => {
  review = id();
  await as(owner, { action: "study.queue", pageId: c.deck, zone });
  await as(me, { action: "study.review", pageId: c.deck, zone, ...cardOf(c), rating: 3, id: review }).catch(refused);
};
const masks = tapeMasks([{ id: "t1", x: 72, y: 100, w: 200, h: 24 }], { width: 595, height: 842 });

const suspended = z.object({ action: z.object({ id: z.string().nullish() }).optional() }).nullable();
const studying: Area = {
  "study.settings": [
    { as: EDITORS, body: (c) => ({ pageId: c.db, settings: { version: 1, front: { field: "title" }, back: { field: "note" } } }) },
    { name: "by a property only owners read", as: OWNER, body: (c) => ({ pageId: c.plan, settings: { version: 1, front: { field: "title" }, back: { field: "remark" } } }), refusal: { status: 400, why: "a property that is not there for the person" } },
  ],
  "study.occlusion.create": { as: EDITORS, body: (c) => ({ pageId: c.deck, fileId: c.picture, title: "Sheet", masks }) },
  "study.queue": study(() => ({ limit: 10 })),
  "study.review": [study((c) => ({ ...cardOf(c), rating: 3, id: id() })), ownCard((c) => ({ ...cardOf(c, "lockedCard"), rating: 3, id: id() }))],
  // Ratings given offline: always answered, a card the person does not read
  // (any more) as "orphaned". That it is no other answer: tests/rights-values.test.ts.
  "study.reviews": { as: EVERYONE, hidden: EVERYONE, body: (c) => ({ reviews: [{ id: id(), pageId: c.deck, ...cardOf(c), rating: 3, reviewedAt: Date.now(), zone }] }), noMixed: "kept in the person's own log as orphaned, whatever the page" },
  "study.undo": study(() => ({ reviewId: review }), rate),
  "study.prefs": study(() => ({ newPerDay: 5 })),
  "study.history": study(() => ({ scope: "deck" })),
  "study.params": study(() => ({ weights: null })),
  // Fitting needs a thousand ratings; who may ask at all is the same as for
  // study.history, checked before (tests/rights-values.test.ts).
  "study.optimize": { as: [], body: (c) => ({ pageId: c.deck, zone }), refusal: { status: 409, why: "too few ratings to fit anything" } },
  "study.cards": study(() => ({})),
  "study.card": [study((c) => ({ op: "suspend", cards: [cardOf(c)] })), ownCard((c) => ({ op: "suspend", cards: [cardOf(c, "lockedCard")] }))],
  "study.card.undo": study(
    () => ({ id: event }),
    async (c, me) => {
      const done = suspended.parse(await as(me, { action: "study.card", pageId: c.deck, zone, op: "suspend", cards: [cardOf(c)] }).catch(refused));
      event = done?.action?.id ?? id();
    },
  ),
  "study.info": [study((c) => cardOf(c)), ownCard((c) => cardOf(c, "lockedCard"))],
  "study.custom": study(() => ({ mode: "ahead", days: 3 })),
  "study.stats": [study(() => ({})), { name: "of the workspace", as: MEMBERS, body: () => ({ workspaceId: workspace, zone }) }],
  // Everybody gets an answer: the decks of this workspace the person reads,
  // none for others.
  "study.due": { as: EVERYONE, body: () => ({ workspaceId: workspace, zone }) },
  // The person's own hour for being reminded.
  "study.reminder": { as: EVERYONE, body: () => ({ remindAt: "08:00", zone }) },
};

/* ---------- Tasks ---------- */

const task = (c: Content) => ({ pageId: c.todo, index: 0, text: `${c.word} task` });
const deleted = z.object({ removed: parsedJson });
const moving = z.object({ undo: z.record(z.string(), parsedJson.optional()) });
let taken: JsonValue = null;
let moved: JsonMembers = {};
const tasks: Area = {
  "task.update": { as: EDITORS, body: (c) => ({ ...task(c), checked: true }) },
  "task.delete": { as: EDITORS, body: task },
  "task.restore": {
    as: EDITORS,
    before: async (c) => { taken = deleted.parse(await as(owner, { action: "task.delete", ...task(c) })).removed; },
    body: (c) => ({ pageId: c.todo, removed: taken }),
  },
  "task.move": [
    { as: EDITORS, body: (c) => ({ source: { kind: "task", ...task(c) }, targetId: c.doc }) },
    { name: "a record", as: EDITORS, body: (c) => ({ source: { kind: "record", pageId: c.db, rowId: c.row }, targetId: c.doc }) },
    { name: "a record of the owner's own", as: OWNER, body: (c) => ({ source: { kind: "record", pageId: c.plan, rowId: c.locked }, targetId: c.doc }) },
  ],
  "task.move.undo": {
    as: EDITORS,
    before: async (c) => { moved = moving.parse(await as(owner, { action: "task.move", source: { kind: "task", ...task(c) }, targetId: c.doc })).undo; },
    body: () => ({ ...moved }),
  },
  "task.moveTargets": { as: MEMBERS, body: () => ({ workspaceId: workspace }) },
  "task.add": { as: EDITORS, body: () => ({ workspaceId: workspace, text: "Buy milk", today: "2027-03-01" }) },
  "task.target": { as: EDITORS, body: (c) => ({ workspaceId: workspace, databaseId: c.db }) },
  // Everybody gets an answer: what a person may not change is left out and
  // counted. That nothing of it changes: tests/rights-values.test.ts.
  "tasks.batch": { as: EVERYONE, hidden: EVERYONE, body: (c) => ({ items: [{ kind: "task", ...task(c) }, { kind: "record", pageId: c.db, rowId: c.row }], op: { kind: "done" } }) },
  "tasks.batch.undo": [
    { as: EDITORS, body: (c) => ({ undo: [{ kind: "task.update", ...task(c), due: "2027-03-05" }] }) },
    { name: "a record's values", as: EDITORS, body: (c) => ({ undo: [{ kind: "row.cells", pageId: c.db, rowId: c.row, cells: { state: "Done" } }] }) },
  ],
  "tasks.assignable": { as: READERS, body: (c) => ({ items: [{ kind: "task", pageId: c.todo, index: 0 }] }) },
  "tasks.properties": { as: READERS, body: (c) => ({ databaseId: c.db, fields: ["note"] }) },
  // How the person's own list shows.
  "tasks.folded": { as: EVERYONE, body: () => ({ folded: ["Überfällig"] }) },
  "tasks.unassigned": { as: EVERYONE, body: () => ({ unassigned: true }) },
  "tasks.seen": { as: EVERYONE, body: () => ({}) },
};

/* ---------- Calendars ---------- */

const SCOPES = "https://www.googleapis.com/auth/calendar";
let connection = "";
const connect = (whose?: Identity): Case["before"] => async (_c, me) => {
  connection = id();
  await run("INSERT INTO calendar_connections(id,user_id,provider,account,refresh_token,scope,created_at) VALUES(?,?,'google',?,'-',?,1)", connection, (whose ?? me).id, id(), SCOPES);
};
let mapping = "";
const mapped = (whose?: Identity): Case["before"] => async (c, me) => {
  await connect(whose)!(c, me);
  mapping = id();
  await run("INSERT INTO calendar_sync_mappings(id,connection_id,user_id,page_id,view_id,calendar_id,calendar_name,created_at) VALUES(?,?,?,?,'days','primary','',1)", mapping, connection, (whose ?? me).id, c.plan);
};
const days = (c: Content) => ({ pageId: c.plan, viewId: "days" });
const calendars: Area = {
  "calendar.feed": { as: READERS, body: days },
  "calendar.caldav": { as: READERS, body: days },
  // Takes back the person's own address, if there is one – also of a
  // calendar they do not open any more.
  "calendar.feed.revoke": { as: EVERYONE, hidden: EVERYONE, body: days },
  "calendar.caldav.revoke": { as: EVERYONE, hidden: EVERYONE, body: days },
  "calendarSync.map": [
    { as: EDITORS, before: connect(), body: (c) => ({ ...days(c), connectionId: connection, calendarId: "primary" }) },
    { name: "with somebody's connection", as: OWNER, before: connect(owner), body: (c) => ({ ...days(c), connectionId: connection, calendarId: "primary" }) },
  ],
  "calendarSync.unmap": [
    { name: "one's own", as: EVERYONE, before: mapped(), body: () => ({ id: mapping }) },
    { name: "somebody's", as: OWNER, before: mapped(owner), body: () => ({ id: mapping }) },
  ],
  "calendarSync.disconnect": [
    { name: "one's own", as: EVERYONE, before: connect(), body: () => ({ connectionId: connection }) },
    { name: "somebody's", as: OWNER, before: connect(owner), body: () => ({ connectionId: connection }) },
  ],
};

/* ---------- What the workspace connects ---------- */

let template = "";
const pdf = (more: (c: Content) => JsonMembers): Case["before"] => async (c) => {
  template = await made(owner, { action: "pdfTemplate.save", template: { name: `${c.word} template`, source: "= Text", ...more(c) } });
};
const ofWorkspace = pdf(() => ({ workspaceId: workspace }));
const ofDatabase = pdf((c) => ({ databaseId: c.db }));
let inbox = "";
let held = "";
const address: Case["before"] = async (c) => {
  inbox = await made(owner, { action: "inbound.save", workspaceId: workspace, pageId: c.doc, senders: ["example.test"] });
  held = id();
  await run("INSERT INTO inbound_review(id,address_id,row_id,reason,sender,subject,message_id,payload,received_at) VALUES(?,?,NULL,'unknown','a@example.test','','m1','{}',1)", held, inbox);
};
let tracker = "";
const track: Case["before"] = async () => {
  tracker = await made(owner, { action: "issueSync.connect", workspaceId: workspace, provider: "github", repo: "acme/web", token: "placeholder" });
};
const map = (c: Content) => ({ pageId: c.db, connectionId: tracker, repo: "acme/web", config: { title: "title" } });
const connections: Area = {
  "pdfTemplate.list": [
    { name: "of a database", as: READERS, before: ofDatabase, body: (c) => ({ databaseId: c.db, full: true }) },
    { name: "of the workspace", as: MEMBERS, before: ofWorkspace, body: () => ({ workspaceId: workspace, full: true }) },
  ],
  "pdfTemplate.get": [
    { name: "of a database", as: READERS, before: ofDatabase, body: (c) => ({ id: template, databaseId: c.db }) },
    { name: "of the workspace", as: MEMBERS, before: ofWorkspace, body: () => ({ id: template }) },
  ],
  "pdfTemplate.save": [
    { name: "of a database", as: EDITORS, body: (c) => ({ template: { databaseId: c.db, name: "New", source: "= Text" } }) },
    { name: "of a database, changed", as: EDITORS, before: ofDatabase, body: () => ({ template: { id: template, name: "New", source: "= Text" } }) },
    { name: "of the workspace", as: OWNER, body: () => ({ template: { workspaceId: workspace, name: "New", source: "= Text" } }) },
    { name: "of the workspace, changed", as: OWNER, before: ofWorkspace, body: () => ({ template: { id: template, name: "New", source: "= Text" } }) },
  ],
  "pdfTemplate.delete": [
    { name: "of a database", as: EDITORS, before: ofDatabase, body: () => ({ id: template }) },
    { name: "of the workspace", as: OWNER, before: ofWorkspace, body: () => ({ id: template }) },
  ],

  "inbound.save": { as: OWNER, body: (c) => ({ workspaceId: workspace, pageId: c.db, senders: ["example.test"] }) },
  "inbound.rotate": { as: OWNER, before: address, body: () => ({ workspaceId: workspace, id: inbox }) },
  "inbound.review": { as: OWNER, before: address, body: () => ({ workspaceId: workspace, id: inbox, review: held, decision: "reject" }) },
  "inbound.delete": { as: OWNER, before: address, body: () => ({ workspaceId: workspace, id: inbox }) },

  "git.setup": { as: EDITORS, body: (c) => ({ pageId: c.db }) },
  "git.disable": { as: EDITORS, before: async (c) => await as(owner, { action: "git.setup", pageId: c.db }), body: (c) => ({ pageId: c.db }) },
  "git.token": { as: EDITORS, before: async (c) => await as(owner, { action: "git.setup", pageId: c.db }), body: (c) => ({ pageId: c.db, provider: "github", baseUrl: "", token: "placeholder" }) },

  // Stored only: the connection is tried by the sync, not by the command.
  "issueSync.connect": { as: OWNER, body: () => ({ workspaceId: workspace, provider: "github", repo: "acme/web", token: "placeholder" }) },
  "issueSync.disconnect": { as: OWNER, before: track, body: () => ({ workspaceId: workspace, id: tracker }) },
  "issueSync.map": { as: OWNER, before: track, body: map },
  "issueSync.unmap": { as: OWNER, before: async (c, me) => { await track(c, me); await as(owner, { action: "issueSync.map", ...map(c) }); }, body: (c) => ({ pageId: c.db }) },

  // The person's own settings for the assistant; "ai.provider" without one
  // takes it back, which always works.
  "ai.settings": { as: EVERYONE, body: () => ({ enabled: false }) },
  "ai.provider": [
    { as: EVERYONE, body: () => ({ provider: null }) },
    { name: "one of one's own while the administration does not allow it", as: [], body: () => ({ provider: { kind: "openai", baseUrl: "https://ai.example.test/v1", model: "m", embeddingModel: "" }, apiKey: "placeholder" }) },
  ],
  "ai.rule": [
    { name: "a page", as: READERS, body: (c) => ({ targetId: c.doc, mode: "exclude" }) },
    { name: "a shared page", as: MEMBERS, body: (c) => ({ targetId: c.shared, mode: "exclude" }) },
    { name: "a space", as: READERS, body: (c) => ({ targetId: c.space, mode: "exclude" }) },
    { name: "the workspace", as: MEMBERS, body: () => ({ targetId: workspace, mode: "exclude" }) },
  ],
  // For everyone: only owners of the workspace or the space.
  "ai.block": [
    { name: "a page", as: OWNER, body: (c) => ({ targetId: c.doc, kind: "page", blocked: true }) },
    { name: "a space", as: OWNER, body: (c) => ({ targetId: c.space, kind: "space", blocked: true }) },
  ],
};

export const people: Area = { ...studying, ...tasks, ...calendars, ...connections };
