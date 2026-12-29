// What people do with databases for themselves: studying, tasks, calendars –
// and what the workspace connects: PDF templates, mail inboxes, Git, issue
// trackers, the assistant's access.
import type { Area, Case } from "./matrix";
import { EDITORS, EVERYONE, MEMBERS } from "./matrix";
import { as, editor, owner, workspace, type Content, type Who } from "./world";
import type { Identity } from "../../lib/types";
const { id, run } = await import("../../lib/db");
const { tapeMasks } = await import("../../lib/notebook-organize-model");

const OWNER: readonly Who[] = ["owner"];
// The guest is a member, but opens only the one page shared with them.
const READERS = MEMBERS.filter((w) => w !== "guest");
const zone = "UTC";

// Own AI providers allowed, and one that waits: of `userId`, null the instance's.
const aiProvider = { kind: "openai", baseUrl: "https://api.example.com/v1", model: "m", embeddingModel: "" };
const ownAi: NonNullable<Case["before"]> = async () => await run("INSERT INTO ai_instance(id,config) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET config=excluded.config", JSON.stringify({ userProviders: true }));
const savedAi = async (userId: string | null) =>
  await run("INSERT INTO ai_saved_providers(id,user_id,name,provider,key_hint,created_at,updated_at) VALUES('rights-ai',?,'',?,'',1,1)", userId, JSON.stringify({ ...aiProvider, kind: "ollama" }));
const otherAi: NonNullable<Case["before"]> = async (c, me) => {
  await ownAi(c, me);
  await savedAi(me.id === owner.id ? editor.id : owner.id);
};

/* ---------- Studying: whoever reads the deck, for themselves ---------- */

const study = (body: (c: Content) => Record<string, unknown>, before?: Case["before"]): Case => ({ as: READERS, before, body: (c) => ({ pageId: c.deck, zone, ...body(c) }) });
const cardOf = (c: Content, key: "card" | "lockedCard" = "card") => ({ rowId: c[key], sub: "" });
// A card of a record only the owner may open is not there for the others.
const ownCard = (body: (c: Content) => Record<string, unknown>): Case => ({ name: "a record of the owner's own", as: OWNER, body: (c) => ({ pageId: c.deck, zone, ...body(c) }) });
let review = "";
let event = "";
const rate = async (c: Content, me: Identity) => {
  review = id();
  await as(owner, { action: "study.queue", pageId: c.deck, zone });
  await as(me, { action: "study.review", pageId: c.deck, zone, ...cardOf(c), rating: 3, id: review }).catch(() => null);
};
const masks = tapeMasks([{ id: "t1", x: 72, y: 100, w: 200, h: 24 }], { width: 595, height: 842 });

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
      const done = (await as(me, { action: "study.card", pageId: c.deck, zone, op: "suspend", cards: [cardOf(c)] }).catch(() => null)) as { action?: { id?: string | null } } | null;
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
let taken: { removed?: unknown } = {};
let moved: { undo?: unknown } = {};
const tasks: Area = {
  "task.update": { as: EDITORS, body: (c) => ({ ...task(c), checked: true }) },
  "task.delete": { as: EDITORS, body: task },
  "task.restore": {
    as: EDITORS,
    before: async (c) => { taken = await as(owner, { action: "task.delete", ...task(c) }); },
    body: (c) => ({ pageId: c.todo, removed: taken.removed }),
  },
  "task.move": [
    { as: EDITORS, body: (c) => ({ source: { kind: "task", ...task(c) }, targetId: c.doc }) },
    { name: "a record", as: EDITORS, body: (c) => ({ source: { kind: "record", pageId: c.db, rowId: c.row }, targetId: c.doc }) },
    { name: "a record of the owner's own", as: OWNER, body: (c) => ({ source: { kind: "record", pageId: c.plan, rowId: c.locked }, targetId: c.doc }) },
  ],
  "task.move.undo": {
    as: EDITORS,
    before: async (c) => { moved = await as(owner, { action: "task.move", source: { kind: "task", ...task(c) }, targetId: c.doc }); },
    body: () => ({ ...(moved.undo as object) }),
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
// Calendars by iCal link (#1924): one's own, whoever is in the workspace.
const FEED = "https://calendar.example.test/rights.ics";
const feed: Case["before"] = async () => {
  (await import("../../lib/ical-feed")).keepFeed({ url: FEED, allowPrivate: false }, "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n");
};
let link = "";
const linked = (whose?: Identity): Case["before"] => async (_c, me) => {
  link = id();
  await run("INSERT INTO ical_subscriptions(id,user_id,workspace_id,secret,name,host,created_at) VALUES(?,?,?,'-','Work','calendar.example.test',1)", link, (whose ?? me).id, workspace);
};
const calendars: Area = {
  "icalCalendar.add": { as: MEMBERS, before: feed, body: () => ({ workspaceId: workspace, url: FEED }) },
  "icalCalendar.update": [
    { name: "one's own", as: EVERYONE, before: linked(), body: () => ({ id: link, name: "New", color: "#123456" }) },
    { name: "somebody's", as: OWNER, before: linked(owner), body: () => ({ id: link, name: "New" }) },
  ],
  "icalCalendar.remove": [
    { name: "one's own", as: EVERYONE, before: linked(), body: () => ({ id: link }) },
    { name: "somebody's", as: OWNER, before: linked(owner), body: () => ({ id: link }) },
  ],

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
const pdf = (more: (c: Content) => Record<string, unknown>): Case["before"] => async (c) => {
  template = (await as(owner, { action: "pdfTemplate.save", template: { name: `${c.word} template`, source: "= Text", ...more(c) } })).id;
};
const ofWorkspace = pdf(() => ({ workspaceId: workspace }));
const ofDatabase = pdf((c) => ({ databaseId: c.db }));
let inbox = "";
let held = "";
const address: Case["before"] = async (c) => {
  inbox = (await as(owner, { action: "inbound.save", workspaceId: workspace, pageId: c.doc, senders: ["example.test"] })).id;
  held = id();
  await run("INSERT INTO inbound_review(id,address_id,row_id,reason,sender,subject,message_id,payload,received_at) VALUES(?,?,NULL,'unknown','a@example.test','','m1','{}',1)", held, inbox);
};
let tracker = "";
const track: Case["before"] = async () => {
  tracker = (await as(owner, { action: "issueSync.connect", workspaceId: workspace, provider: "github", repo: "acme/web", token: "placeholder" })).id;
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
  // Several of them (#1912): only one's own, and only while they are
  // allowed – but deleting one always works.
  "ai.provider.save": [
    { as: EVERYONE, before: ownAi, body: () => ({ provider: aiProvider }) },
    { name: "while the administration does not allow it", as: [], body: () => ({ provider: aiProvider }) },
    { name: "somebody else's", as: [], before: otherAi, body: () => ({ id: "rights-ai", provider: aiProvider }) },
    { name: "the instance's", as: [], before: async (c, me) => { await ownAi(c, me); await savedAi(null); }, body: () => ({ id: "rights-ai", provider: aiProvider }) },
  ],
  "ai.provider.use": [
    { as: EVERYONE, before: async (c, me) => { await ownAi(c, me); await savedAi(me.id); }, body: () => ({ id: "rights-ai" }) },
    { name: "while the administration does not allow it", as: [], before: async (_, me) => await savedAi(me.id), body: () => ({ id: "rights-ai" }) },
    { name: "somebody else's", as: [], before: otherAi, body: () => ({ id: "rights-ai" }) },
  ],
  "ai.provider.delete": [
    { as: EVERYONE, before: async (_, me) => await savedAi(me.id), body: () => ({ id: "rights-ai" }) },
    { name: "somebody else's", as: [], before: otherAi, body: () => ({ id: "rights-ai" }) },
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
