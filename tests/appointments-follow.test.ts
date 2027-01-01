// Bookings outside the booking pages (#1657) with the database: workflows
// that follow them, visitors entered in a database, webhooks, the API and
// MCP. Above all who learns what about a visitor. The clock is given (a
// Monday in 2031), mail goes to a local sender, nothing to the network.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
import { solveChallenge } from "./helpers/form-proof";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-appt-follow-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_FROM = "Flowplan <flowplan@example.test>";
const MINUTE = 60_000,
  HOUR = 60 * MINUTE;
const NOW = Date.UTC(2031, 0, 13, 7); // Monday, 08:00 in Berlin
const at = (day: number, hour: number) => Date.UTC(2031, 0, day, hour - 1); // Berlin time, January
mock.timers.enable({ apis: ["Date"], now: NOW });
const errors = mock.method(console, "error", () => {});

const { id, run, one, all } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { setMailSender, flushMailQueue } = await import("../lib/mail");
const { issueChallenge } = await import("../lib/form-protection");
const book = await import("../lib/appointments/book");
const { withContentLocale } = await import("../lib/content-locale");
const { drainWorkflows } = await import("../lib/workflows/queue");
const { workflowGet } = await import("../lib/workflows/commands");
const { forgetVisitors } = await import("../lib/appointments/rounds");

type Mail = { to: string; subject: string; text: string };
const sent: Mail[] = [];
setMailSender(async (m) => void sent.push(m as Mail));
const mails = async () => {
  await flushMailQueue(Date.now() + 1000);
  // A booking sends its mails in the background as well: one that run has
  // claimed is not in `sent` yet (as in scheduling.test.ts).
  for (let i = 0; i < 200 && (await one("SELECT id FROM mail_queue WHERE sent_at IS NULL LIMIT 1")); i++) await new Promise((done) => setTimeout(done, 10));
  return sent.splice(0);
};
async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.com`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const act = async (who: Identity, body: Record<string, unknown>): Promise<any> => await command(who, body);
const fails = async (fn: () => unknown, status: number, text?: RegExp) =>
  assert.rejects(async () => fn(), (e: { status?: number; name?: string; message: string }) => (e.status === status || (status === 400 && e.name === "ZodError")) && (!text || text.test(e.message)));

const olga = await user("Olga"); // the owner
const [anna, ben, cem] = [await user("Anna"), await user("Ben"), await user("Cem")];
const wid = await createWorkspace(olga.id, "Company");
for (const u of [anna, ben, cem]) await run("INSERT INTO members VALUES(?,?,?)", wid, u.id, "editor");
await act(olga, { action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling", "appointments"] });
const space = (await bootstrap(olga, wid)).spaces[0].id as string;
const weekly = Object.fromEntries(["1", "2", "3", "4", "5"].map((d) => [d, [["09:00", "17:00"]]]));
const topic = { id: "topic", label: "What is it about?", kind: "short", required: false };
const basics = { timeZone: "Europe/Berlin", weekly, notice: 0, reminders: [], confirm: false, duration: 60, step: 60, place: { kind: "phone", value: "" }, questions: [topic] };
const page = async (who: Identity, slug: string) => await act(who, { action: "appointments.page", workspaceId: wid, slug, enabled: true });
const type = async (who: Identity, slug: string, over: Record<string, unknown> = {}) => await act(who, { action: "appointments.create", workspaceId: wid, name: slug, slug, ...basics, ...over });

let n = 0;
async function booked(where: { page: string; type: string }, typeId: string, start: number, over: Record<string, unknown> = {}) {
  const now = Date.now();
  const { challenge, difficulty } = issueChallenge(`book:${typeId}`, now - 5000);
  n++;
  const answer = await withContentLocale("en", async () => await book.requestBooking({ ...where, start, name: `Guest ${n}`, email: `guest${n}@example.org`, timeZone: "Europe/Berlin", answers: { "visitor-phone": "+49 30 123456", topic: `Secret ${n}` }, proof: { challenge, nonce: solveChallenge(challenge, difficulty) }, ...over }, "", now));
  const b = (await one<{ id: string; meeting_id: string; host_id: string }>("SELECT b.* FROM appt_bookings b JOIN appt_visitors v ON v.booking_id=b.id WHERE b.starts_at=? AND b.type_id=? AND b.state<>'cancelled'", start, typeId))!;
  return { ...b, answer };
}
const tokenIn = (list: Mail[], to: string) => decodeURIComponent(/\/book\/m\/([^\s"<]+)/.exec(list.find((m) => m.to === to)!.text)![1]);

let seq = 0;
const node = (kind: string, config: Record<string, unknown>) => ({ id: `n_t${String(++seq).padStart(5, "0")}`, type: kind, typeVersion: 1, label: `Step ${seq}`, note: "", position: { x: seq * 10, y: 0 }, disabled: false, config });
async function workflow(who: Identity, trigger: ReturnType<typeof node>, value = "") {
  const set = node("logic.set", { values: [{ name: "text", value: value.replaceAll("$t", trigger.id), type: "text" }] });
  const pageId = (await act(who, { action: "page.create", workspaceId: wid, spaceId: space, kind: "workflow", title: `Flow ${seq}` })).id as string;
  await act(who, { action: "workflow.draft", pageId, graph: { nodes: [trigger, set], edges: [{ id: "e_1", from: { node: trigger.id, port: "out" }, to: { node: set.id, port: "in" } }] } });
  return { pageId, trigger: trigger.id, activated: await act(who, { action: "workflow.activate", pageId }) };
}
const outputs = async (pageId: string) =>
  (await all<{ output: string }>("SELECT s.output FROM workflow_steps s JOIN workflow_runs r ON r.id=s.run_id WHERE r.page_id=? ORDER BY s.created_at,s.seq", pageId)).map((s) => JSON.parse(s.output)).filter((o) => "text" in o);

test("workflows: only one's own bookings, with the answers; moved and cancelled with the times and the reason", async () => {
  await page(anna, "anna-page");
  await page(ben, "ben-page");
  const talk = await type(anna, "talk"),
    other = await type(anna, "other"),
    bens = await type(ben, "talk");
  const made = await workflow(anna, node("trigger.booking.made", { team: "", types: [talk.id] }), '{{$t.visitor.name}} {{$t.visitor.email}} {{$t.visitor.phone}}: {{$t.answers["What is it about?"]}}');
  assert.equal(made.activated.ok, true, JSON.stringify(made.activated.issues));
  const moved = await workflow(anna, node("trigger.booking.moved", {}), "{{$t.booking.previousStart}} > {{$t.booking.start}}: {{$t.reason}}");
  const gone = await workflow(anna, node("trigger.booking.cancelled", {}), "{{$t.booking.type}}: {{$t.reason}}");
  // Everybody may write such a workflow; it follows their own page.
  const bensFlow = await workflow(ben, node("trigger.booking.made", {}), "{{$t.visitor.name}}");
  // A type of somebody else's page is none.
  const wrong = await workflow(ben, node("trigger.booking.made", { types: [talk.id] }));
  assert.deepEqual([wrong.activated.ok, wrong.activated.issues.map((i: { code: string }) => i.code)], [false, ["unknown_booking_type"]]);

  await booked({ page: "anna-page", type: "talk" }, talk.id, at(14, 9));
  const inbox = await mails();
  await booked({ page: "anna-page", type: "other" }, other.id, at(14, 11));
  // Nothing about the visitor in what is queued.
  assert.ok(!(await all<{ payload: string }>("SELECT payload FROM workflow_events WHERE kind LIKE 'booking.%'")).some((e) => /Guest|guest|Secret|30 123/.test(e.payload)));
  await drainWorkflows();
  assert.deepEqual((await outputs(made.pageId)).map((o) => o.text), ["Guest 1 guest1@example.org +49 30 123456: Secret 1"]);
  assert.deepEqual(await outputs(bensFlow.pageId), []);

  const token = tokenIn(inbox, "guest1@example.org");
  await book.moveBooking(token, at(15, 10), "Train is late", "", NOW);
  await drainWorkflows();
  assert.deepEqual((await outputs(moved.pageId)).map((o) => o.text), ["14.01.2031, 08:00 > 15.01.2031, 09:00: Train is late"]);
  await book.cancelBooking(tokenIn(await mails(), "guest1@example.org"), "Ill", "", NOW);
  await drainWorkflows();
  assert.deepEqual((await outputs(gone.pageId)).map((o) => o.text), ["talk: Ill"]);
  await booked({ page: "ben-page", type: "talk" }, bens.id, at(14, 9));
  await drainWorkflows();
  assert.deepEqual((await outputs(bensFlow.pageId)).map((o) => o.text), ["Guest 3"]);

  // What a workflow page keeps of the last event names no visitor, and a
  // colleague who may edit the page does not get them by testing with it.
  const kept = (await one<{ last_events: string }>("SELECT last_events FROM workflows WHERE page_id=?", made.pageId))!.last_events;
  assert.ok(kept.includes("booking") && !/Guest|guest|Secret/.test(kept), kept);
  await fails(() => act(ben, { action: "workflow.test", pageId: moved.pageId, data: { kind: "last" } }), 404, /Noch kein echtes Ereignis/);
  const again = await act(anna, { action: "workflow.test", pageId: moved.pageId, data: { kind: "last" } });
  assert.equal(again.ok, true);
  await drainWorkflows();
  assert.match((await outputs(moved.pageId)).at(-1).text, /^14.*08:00 > 15.*09:00/);
  // Nor in a run they look at.
  const runId = (await one<{ id: string }>("SELECT id FROM workflow_runs WHERE page_id=?", made.pageId))!.id;
  const url = new URL(`http://x/api/workflow-runs/${runId}`);
  assert.ok(!/Guest 1|guest1@/.test(JSON.stringify(await workflowGet(ben, ["workflow-runs", runId], url))));
});

test("workflows: a team page's bookings only for those who manage it, asked again at every booking", async () => {
  const sales = await act(olga, { action: "appointments.team", workspaceId: wid, title: "Sales" });
  await act(olga, { action: "appointments.teamMember", teamId: sales.id, userId: cem.id, hosts: true });
  await act(cem, { action: "appointments.teamAnswer", teamId: sales.id, agree: true });
  await act(olga, { action: "appointments.teamMember", teamId: sales.id, userId: ben.id, manages: true });
  await act(olga, { action: "appointments.team", teamId: sales.id, enabled: true });
  const demo = await type(olga, "demo", { teamId: sales.id });
  const where = { page: sales.slug, type: "demo" };
  const refused = await workflow(cem, node("trigger.booking.made", { team: sales.id }));
  assert.deepEqual(refused.activated.issues.map((i: { code: string }) => i.code), ["unknown_booking_page"]);
  // The member it is with: not through their own page's trigger either.
  const cems = await workflow(cem, node("trigger.booking.made", {}), "{{$t.visitor.name}}");
  const bens = await workflow(ben, node("trigger.booking.made", { team: sales.id }), "{{$t.booking.page}}: {{$t.visitor.name}} with {{$t.booking.hosts | join: \", \"}}");
  assert.equal(bens.activated.ok, true, JSON.stringify(bens.activated.issues));
  await booked(where, demo.id, at(16, 9));
  await drainWorkflows();
  assert.deepEqual((await outputs(bens.pageId)).map((o) => o.text), [`Sales: Guest ${n} with Cem`]);
  assert.deepEqual(await outputs(cems.pageId), []);
  // Ben no longer manages it: his workflow stays active and hears nothing.
  await act(olga, { action: "appointments.teamMember", teamId: sales.id, userId: ben.id, manages: false });
  await booked(where, demo.id, at(16, 11));
  await drainWorkflows();
  assert.equal((await outputs(bens.pageId)).length, 1);
  // The editor offers what one may follow.
  const offered = async (who: Identity, pageId: string) => ((await workflowGet(who, ["workflows", pageId, "resources"], new URL("http://x/"))) as { bookingPages: { id: string; types: { questions: string[] }[] }[] }).bookingPages;
  assert.deepEqual((await offered(olga, bens.pageId)).map((p) => p.id), [sales.id]);
  assert.deepEqual((await offered(cem, cems.pageId)).map((p) => p.id), []);
  assert.deepEqual((await offered(anna, cems.pageId))[0].types[0].questions, ["What is it about?"]);
});

// ---- Visitors as contacts ----

const { enterVisitors } = await import("../lib/appointments/entries");
const { ownAppointments } = await import("../lib/appointments/manage");
const cellsOf = async (pageId: string) => (await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=? ORDER BY created_at,id", pageId)).map((r) => JSON.parse(r.cells) as Record<string, any>);
const contacts = async (who: Identity, title: string) => {
  const pageId = (await act(who, { action: "page.create", workspaceId: wid, spaceId: space, kind: "database", databaseKind: "contacts", title })).id as string;
  for (const r of await all<{ id: string }>("SELECT id FROM rows WHERE page_id=?", pageId)) await act(who, { action: "row.delete", pageId, rowId: r.id });
  return pageId;
};
const confirmed = async (typeId: string, slug: string, start: number, over: Record<string, unknown> = {}) => {
  await mails();
  const b = await booked({ page: "anna-page", type: slug }, typeId, start, over);
  const answer = await book.confirmBooking(tokenIn(await mails(), String(over.email ?? `guest${n}@example.org`).toLowerCase()), "", Date.now());
  return { ...b, answer };
};

test("contacts: off by default; once per address, only what is empty is filled, the visitor sees no difference", async () => {
  const people = await contacts(anna, "People");
  const plainType = await type(anna, "plain", { confirm: true });
  assert.equal(plainType.config.contact, null);
  assert.equal((await book.bookingOffer("anna-page", "plain", NOW))!.kept, false);
  await confirmed(plainType.id, "plain", at(20, 9));
  await enterVisitors();
  assert.deepEqual(await cellsOf(people), []);

  const keep = await type(anna, "keep", { confirm: true, contact: { pageId: people } });
  assert.equal((await book.bookingOffer("anna-page", "keep", NOW))!.kept, true);
  // Only held: nobody is entered yet.
  await booked({ page: "anna-page", type: "keep" }, keep.id, at(20, 11));
  await enterVisitors();
  assert.deepEqual(await cellsOf(people), []);
  const first = await confirmed(keep.id, "keep", at(20, 13), { name: "Eva Maria Stone", email: "Eva@Example.org" });
  // Not within the visitor's request.
  assert.deepEqual(await cellsOf(people), []);
  await enterVisitors();
  const [eva] = await cellsOf(people);
  assert.deepEqual([eva.title, eva.firstName, eva.lastName, eva.email, eva.phone], ["Eva Maria Stone", "Eva Maria", "Stone", "eva@example.org", "+49 30 123456"]);
  assert.ok(!JSON.stringify(eva).includes("Secret"));

  // Somebody with a name but no number, the address written another way.
  await act(anna, { action: "row.create", pageId: people, cells: { title: "Dr. Known", firstName: "Dr.", lastName: "Known", email: "Known@Example.org" } });
  const second = await confirmed(keep.id, "keep", at(20, 15), { name: "Mallory", email: "known@example.org" });
  await enterVisitors();
  const known = (await cellsOf(people)).filter((c) => /known/i.test(c.email));
  assert.deepEqual(known.map((c) => [c.title, c.lastName, c.phone]), [["Dr. Known", "Known", "+49 30 123456"]]);
  // Again with another number: nothing is overwritten.
  await confirmed(keep.id, "keep", at(21, 9), { name: "Mallory", email: "known@example.org", answers: { "visitor-phone": "+1 555 0000" } });
  await enterVisitors();
  assert.equal((await cellsOf(people)).filter((c) => /known/i.test(c.email))[0].phone, "+49 30 123456");
  assert.equal((await cellsOf(people)).length, 2);
  const shape = (a: object) => JSON.stringify(a, (k, v) => (typeof v === "number" ? 0 : v));
  assert.equal(shape(first.answer), shape(second.answer));
  // Done once.
  assert.equal(await enterVisitors(), 0);
});

test("contacts: an address nobody confirmed adds people, but changes none", async () => {
  const people = await contacts(anna, "Unchecked");
  await act(anna, { action: "row.create", pageId: people, cells: { title: "", email: "known@example.org" } });
  const quick = await type(anna, "quick", { contact: { pageId: people } });
  await booked({ page: "anna-page", type: "quick" }, quick.id, at(22, 9), { name: "Mallory", email: "known@example.org" });
  await booked({ page: "anna-page", type: "quick" }, quick.id, at(22, 11), { name: "New One", email: "new@example.org" });
  await enterVisitors();
  const rows = await cellsOf(people);
  assert.equal(rows.length, 2);
  assert.ok(!rows.some((r) => /Mallory/.test(JSON.stringify(r))));
  assert.ok(rows.some((r) => r.email === "new@example.org"));
});

test("contacts: the rights of the moment count, and only fitting databases are offered", async () => {
  const people = await contacts(anna, "Private"),
    tasks = (await act(anna, { action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Tasks" })).id as string;
  const targets = (await ownAppointments(anna, wid)).targets.map((x) => x.id);
  assert.ok(targets.includes(people) && !targets.includes(tasks));
  await fails(() => type(anna, "bad", { contact: { pageId: tasks } }), 400, /E-Mail-Eigenschaft/);
  await fails(() => type(anna, "bad", { contact: { pageId: id() } }), 400);
  const strict = await type(anna, "strict", { confirm: true, contact: { pageId: people } });
  // Locked meanwhile: nothing is entered, the booking works all the same.
  await act(anna, { action: "page.update", pageId: people, patch: { locked: true } });
  assert.ok(!(await ownAppointments(anna, wid)).targets.some((x) => x.id === people));
  const b = await confirmed(strict.id, "strict", at(23, 9));
  assert.equal(b.answer.state, "confirmed");
  await enterVisitors();
  assert.deepEqual(await cellsOf(people), []);
  assert.equal((await one<{ entry: string | null }>("SELECT entry FROM appt_bookings WHERE id=?", b.id))!.entry, null);
  // Saving the type with the same target still works, a new one is checked.
  await act(anna, { action: "appointments.update", typeId: strict.id, name: "Strict", contact: { pageId: people } });
  await fails(() => act(anna, { action: "appointments.update", typeId: strict.id, contact: { pageId: tasks } }), 400);
  assert.equal((await act(anna, { action: "appointments.update", typeId: strict.id, contact: null })).config.contact, null);
  // As a viewer only.
  await act(anna, { action: "page.update", pageId: people, patch: { locked: false } });
  await run("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?", wid, anna.id);
  assert.deepEqual((await ownAppointments(anna, wid)).targets, []);
  await run("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?", wid, anna.id);
});

// ---- Webhooks, API and MCP ----

process.env.FLOWPLAN_WEBHOOK_ALLOW_PRIVATE = "true";
const { createWebhook, updateWebhook } = await import("../lib/webhooks");
const { listBookings, listTypes } = await import("../lib/appointments/bookings");
const { appointmentTools } = await import("../lib/mcp-appointments");
const { toolModule } = await import("../lib/instance-modules");
const deliveries = async (hookId: string) => (await all<{ body: string }>("SELECT body FROM webhook_deliveries WHERE webhook_id=? ORDER BY created_at,id", hookId)).map((d) => JSON.parse(d.body)).sort((a, b) => EVENTS.indexOf(a.event) - EVENTS.indexOf(b.event));
const EVENTS = ["booking.created", "booking.moved", "booking.cancelled"];

test("webhooks: a booking reaches only those who may see it, a team's managers without the visitor's details", async () => {
  await run("UPDATE members SET role='owner' WHERE workspace_id=? AND user_id=?", wid, anna.id);
  const hook = async (who: Identity, over: Record<string, unknown> = {}) => (await createWebhook(who, { workspaceId: wid, url: "http://127.0.0.1:9/hook", events: EVENTS, ...over })).id;
  const annas = await hook(anna),
    olgas = await hook(olga),
    chat = await hook(anna, { url: "http://127.0.0.1:9/chat", format: "slack", config: { language: "en", timeZone: "Europe/Berlin" } });
  const talk = (await ownAppointments(anna, wid)).types.find((x) => x.slug === "talk")!;
  await mails();
  await booked({ page: "anna-page", type: "talk" }, talk.id, at(27, 9));
  const visitor = `guest${n}@example.org`;
  await book.moveBooking(tokenIn(await mails(), visitor), at(27, 11), "Later", "", NOW);
  await book.cancelBooking(tokenIn(await mails(), visitor), "", "", NOW);
  const got = await deliveries(annas);
  assert.deepEqual(got.map((d) => d.event), EVENTS);
  assert.equal(got[0].data.visitor.email, visitor);
  assert.deepEqual([got[1].data.previousStart, got[1].data.start], [at(27, 9), at(27, 11)].map((x) => new Date(x).toISOString()));
  // The workspace's other owner learns nothing of Anna's own page …
  assert.deepEqual(await deliveries(olgas), []);
  // … and a chat only the type, the name and when.
  const notice = (await deliveries(chat))[0].notice;
  assert.match(notice.title, /^talk: Guest \d+$/);
  assert.match(notice.text, /27.*9:00/);
  assert.ok(!/@|Secret|\+49/.test(JSON.stringify(notice)));

  const sales = (await ownAppointments(olga, wid)).teams[0];
  const demo = (await listTypes(olga, wid)).teams[0].types[0];
  await booked({ page: sales.slug, type: "demo" }, demo.id, at(27, 14));
  const [team] = await deliveries(olgas);
  assert.deepEqual([team.data.team.name, team.data.hosts[0].name, team.data.visitor], ["Sales", "Cem", { name: `Guest ${n}` }]);

  // Nobody else turns somebody's webhook into a way to their visitors.
  await fails(() => updateWebhook(olga, { workspaceId: wid, id: annas, url: "http://127.0.0.1:9/mine", events: EVENTS }), 403);
  await updateWebhook(olga, { workspaceId: wid, id: annas, events: ["row.created"] });
  await fails(() => updateWebhook(olga, { workspaceId: wid, id: annas, events: ["booking.created"] }), 403);
});

test("the API and MCP: types and bookings with the rights of the interface, cancelling one", async () => {
  const from = at(27, 0),
    to = at(31, 0);
  const own = (await listBookings(cem, { workspaceId: wid, from, to })).bookings as any[];
  assert.equal(own.length, 1);
  assert.equal(own[0].visitor.answers["What is it about?"], `Secret ${n}`);
  // Who manages the page sees the name, others nothing.
  assert.deepEqual(((await listBookings(olga, { workspaceId: wid, from, to })).bookings as any[]).map((b) => b.visitor), [{ name: `Guest ${n}` }]);
  assert.deepEqual((await listBookings(ben, { workspaceId: wid, from, to })).bookings, []);
  assert.deepEqual(((await listBookings(anna, { workspaceId: wid, from, to })).bookings as any[]).filter((b) => !b.team).map((b) => b.state), ["cancelled"]);
  await fails(() => listBookings(anna, { workspaceId: wid, from: to, to: from }), 400);
  const stranger = await user("Eve");
  await fails(() => listBookings(stranger, { workspaceId: wid }), 403);

  await fails(() => act(ben, { action: "appointments.cancel", bookingId: own[0].bookingId }), 404);
  await fails(() => act({ ...cem, apiScope: "read" } as Identity, { action: "appointments.cancel", bookingId: own[0].bookingId }), 403);
  await mails();
  for (const tool of appointmentTools) assert.equal(toolModule(tool.name), "appointments", tool.name);
  await appointmentTools.find((x) => x.name === "cancel_booking")!.run(cem, { bookingId: own[0].bookingId } as never);
  assert.ok((await mails()).some((m) => m.to === `guest${n}@example.org`));
  await fails(() => act(cem, { action: "appointments.cancel", bookingId: own[0].bookingId }), 409);
  const types = (await listTypes(anna, wid)).page;
  assert.ok(types.types.some((x) => x.address === "https://flowplan.example.test/book/anna-page/talk"));
  assert.ok(!errors.mock.calls.length, String(errors.mock.calls[0]?.arguments));
});
void [forgetVisitors, HOUR];
