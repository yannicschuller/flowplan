// Results from transcripts and texts (#1317, modules/meetings/results.ts): the
// meeting summary's tasks and decisions offered as they are, the rest from
// the (mock) model, relative dates against the meeting's day, unknown
// people unassigned, nothing written before "Accept", every item checked
// again, no duplicates on a re-run, remembered targets, the automatic mode
// that only prepares, and the plain helpers.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-ai-results-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_AI_REQUESTS_PER_HOUR = "100000";
delete process.env.FLOWPLAN_AI;
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { command } = await import("../modules/api/api");
const { htmlState, jsonHtml } = await import("../modules/document-model/document-server");
const { meetingHtml } = await import("../modules/document-model/meeting-schema");
const core = await import("../modules/meetings/meeting-core");
const meetings = await import("../modules/meetings/meetings");
const { proposeResults, runResults, prepareResults, resultHash } = await import("../modules/meetings/results");
const { resolveRelativeDate, guessFieldMap, lineSeconds, timestampLabel } = await import("../modules/ai/results-core");
const { indexPageTasks } = await import("../modules/tasks/doc-tasks");
const { notificationUrl, parsePageLocation } = await import("../modules/ui/page-location");
const { startOllamaMock } = await import("./helpers/ai.test-utils");
const { enterContentLocale } = await import("../modules/platform/content-locale");
enterContentLocale("de");
import type { Identity } from "../modules/shared/types";
import type { MeetingSegment } from "../modules/meetings/meeting-core";

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
const ada = { ...(await person("Ada")), isAdmin: true };
const ben = await person("Ben"),
  vic = await person("Vic");
const wid = await createWorkspace(ada.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vic.id, "viewer");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const db = await createPage(wid, space, ada.id, "Action Items", "database");
// Follow-up meetings need the workspace's meetings (off unless switched on).
await command(ada, { action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling"] });
const blockedDb = await createPage(wid, space, ada.id, "Gehälter", "database");
await command(ada, { action: "ai.block", targetId: blockedDb, kind: "page", blocked: true });

const mock = await startOllamaMock();
after(() => mock.close());
await command(ada, { action: "admin.ai", settings: { enabled: true, provider: { kind: "ollama", baseUrl: mock.base, model: "chat", embeddingModel: "" }, features: { actions: true } } });

// A page with a meeting block of 2026-11-11 (a Wednesday) that has a
// transcript and a summary with one task (for Ben) and one decision.
const segments: MeetingSegment[] = [
  { sid: "1m0", start: 12, end: 16, text: "Ben, du schickst das Angebot bis Freitag.", speaker: "Ada", track: "mixed", session: 1 },
  { sid: "1m1", start: 83, end: 90, text: "Wir starten im Mai, weil das Budget dann steht.", speaker: "Ada", track: "mixed", session: 1 },
  { sid: "1m2", start: 140, end: 150, text: "Nächsten Freitag treffen wir uns wieder.", speaker: "Ben", track: "mixed", session: 1 },
];
async function meetingPage(title: string) {
  const pageId = await createPage(wid, space, ada.id, title);
  const meetingId = id();
  const summary = core.meetingSummarySchema.parse({
    actions: [{ text: "Angebot an den Kunden schicken", owner: "Ben", due: "2026-11-13", sources: [1] }],
    decisions: [{ text: "Wir starten im Mai", reason: "Das Budget steht dann.", sources: [2] }],
  });
  const { nodes } = core.summaryNodes(summary, segments, { language: "de", members: [{ id: ben.id, name: "Ben" }] });
  const html = meetingHtml({ meetingId, title, date: "2026-11-11" })
    .replace('<div data-meeting-part="summary"><p></p></div>', `<div data-meeting-part="summary">${jsonHtml({ type: "doc", content: nodes })}</div>`)
    .replace('<div data-meeting-part="transcript"></div>', `<div data-meeting-part="transcript">${jsonHtml({ type: "doc", content: core.segmentNodes(segments) })}</div>`);
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
  await meetings.ensureMeeting(ada, { meetingId, pageId });
  // The summary's tasks in "My tasks", nobody told yet (as after processing).
  await indexPageTasks(pageId, false);
  await run("UPDATE meetings SET status='done',assignees_pending=? WHERE id=?", JSON.stringify([ben.id]), meetingId);
  return { pageId, meetingId };
}
const docHtml = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
const count = async (table: string) => Number((await one<{ n: number }>(`SELECT count(*) n FROM ${table}`))!.n);

test("relative dates resolve against the reference day; field guesses; transcript times", () => {
  const wednesday = "2026-11-11";
  assert.equal(resolveRelativeDate("2026-12-01", wednesday), "2026-12-01");
  assert.equal(resolveRelativeDate("morgen", wednesday), "2026-11-12");
  assert.equal(resolveRelativeDate("Übermorgen", wednesday), "2026-11-13");
  assert.equal(resolveRelativeDate("nächsten Freitag", wednesday), "2026-11-13");
  assert.equal(resolveRelativeDate("next Wednesday", wednesday), "2026-11-18");
  assert.equal(resolveRelativeDate("in 2 Wochen", wednesday), "2026-11-25");
  assert.equal(resolveRelativeDate("in three days", wednesday), "2026-11-14");
  assert.equal(resolveRelativeDate("next week", wednesday), "2026-11-16");
  assert.equal(resolveRelativeDate("Ende der Woche", wednesday), "2026-11-13");
  assert.equal(resolveRelativeDate("end of month", wednesday), "2026-11-30");
  assert.equal(resolveRelativeDate("20.11.", wednesday), "2026-11-20");
  assert.equal(resolveRelativeDate("3.1.", wednesday), "2027-01-03", "a day without a year that has passed is next year's");
  assert.equal(resolveRelativeDate("irgendwann", wednesday), undefined);
  assert.equal(resolveRelativeDate("2026-02-30", wednesday), undefined);
  const fields = [
    { id: "title", name: "Aufgabe", type: "text" },
    { id: "date", name: "Fällig am", type: "date" },
    { id: "assignee", name: "Verantwortlich", type: "person" },
    { id: "why", name: "Begründung", type: "text" },
  ];
  assert.deepEqual(guessFieldMap(fields, "tasks"), { title: "title", assignee: "assignee", due: "date" });
  assert.deepEqual(guessFieldMap(fields, "decisions"), { title: "title", reason: "why", date: "date" });
  assert.equal(lineSeconds("[03:21] Hallo"), 201);
  assert.equal(lineSeconds("[1:02:03] Hallo"), 3723);
  assert.equal(lineSeconds("Hallo"), null);
  assert.equal(timestampLabel(201), "03:21");
});

test("results from transcripts are off by default; the AI actions switch applies", async () => {
  const { meetingId } = await meetingPage("Aus");
  await assert.rejects(proposeResults(ben, { workspaceId: wid, source: { kind: "meeting", meetingId } }), /ausgeschaltet/);
  await meetings.saveMeetingSettings(ada, wid, { results: { mode: "button", types: ["task", "decision", "record", "followup", "page"], taskDatabaseId: null } });
  await command(ben, { action: "ai.settings", features: { actions: false } });
  await assert.rejects(proposeResults(ben, { workspaceId: wid, source: { kind: "meeting", meetingId } }), /ausgeschaltet/);
  await command(ben, { action: "ai.settings", features: { actions: true } });
});

test("a meeting's summary gives its tasks and decisions as they are; the model the rest, dated from the meeting; nothing is written", async () => {
  const { pageId, meetingId } = await meetingPage("Weekly");
  mock.answer = () =>
    JSON.stringify({
      results: [
        { type: "task", text: "Angebot an den Kunden schicken", assignee: "Ben", due: null, source: "S1" },
        { type: "followup", title: "Weekly 2", date: "nächsten Freitag", time: "09:30", duration: 45, attendees: ["Ben", "Zoe"], source: "S3" },
        { type: "record", databaseId: db, cells: { Aufgabe: "Kunden anrufen", Verantwortlich: "Ben" }, source: "02:20" },
        { type: "record", databaseId: blockedDb, cells: { Aufgabe: "Gehalt" } },
        { type: "delete_everything" },
      ],
    });
  const pagesBefore = await count("pages"),
    rowsBefore = await count("rows"),
    meetingsBefore = await count("sched_meetings");
  const before = mock.chats.length;
  const proposal = await proposeResults(ben, { workspaceId: wid, source: { kind: "meeting", meetingId } });
  const sent = mock.chats[before];
  assert.match(sent.prompt, /Reference date: 2026-11-11/);
  assert.match(sent.system, /2026-11-11, the day the meeting/);
  assert.match(sent.prompt, /S2 \[01:23\] Ada: Wir starten im Mai/);
  assert.ok(!sent.prompt.includes(blockedDb), "databases closed to the AI are not offered");
  assert.equal(mock.chats.length, before + 1, "one call");
  assert.equal(await count("pages"), pagesBefore);
  assert.equal(await count("rows"), rowsBefore);
  assert.equal(await count("sched_meetings"), meetingsBefore);

  const [task, decision, followup, record, ...rest] = proposal.items;
  assert.equal(rest.length, 0, "the repeated task, the blocked database and the unknown tool are dropped");
  assert.deepEqual({ type: task.type, text: task.text, assignee: task.assignee, due: task.due, fromSummary: task.fromSummary }, {
    type: "task",
    text: "Angebot an den Kunden schicken",
    assignee: ben.id,
    due: "2026-11-13",
    fromSummary: true,
  });
  assert.deepEqual(task.source, { sid: "1m0", start: 12 });
  assert.equal(decision.type, "decision");
  assert.equal(decision.reason, "Das Budget steht dann.");
  assert.equal(followup.start, "2026-11-13T09:30", "next Friday from the meeting's Wednesday");
  assert.deepEqual(followup.attendees, [ben.id], "unknown people are left out");
  assert.deepEqual(followup.source, { sid: "1m2", start: 140 });
  assert.equal(record.type, "record");
  assert.equal(record.cells!.assignee, ben.id);
  assert.deepEqual(record.source, { start: 140 });
  assert.deepEqual(proposal.targets, { tasks: { kind: "summary" }, decisions: { kind: "summary" } });
  assert.equal(proposal.source.summarized, true);
  assert.equal(proposal.source.pendingAssignees, true);
  assert.match(await docHtml(pageId), /Angebot an den Kunden schicken/);
});

test("only who may change the meeting gets results; the items are checked again when accepted", async () => {
  const { meetingId } = await meetingPage("Rechte");
  mock.answer = () => JSON.stringify({ results: [] });
  await assert.rejects(proposeResults(vic, { workspaceId: wid, source: { kind: "meeting", meetingId } }), (e: { status?: number }) => e.status === 403);
  const proposal = await proposeResults(ben, { workspaceId: wid, source: { kind: "meeting", meetingId } });
  const task = proposal.items.find((i) => i.type === "task")!;
  await assert.rejects(runResults(vic, { workspaceId: wid, source: { kind: "meeting", meetingId }, items: [task], targets: proposal.targets }), (e: { status?: number }) => e.status === 403);
  // A target the browser made up (a database closed to the AI) is no target.
  const tampered = await runResults(ben, {
    workspaceId: wid,
    source: { kind: "meeting", meetingId },
    items: [task, { id: resultHash("record", "Gehalt", blockedDb), type: "record", text: "Gehalt", databaseId: blockedDb, cells: { title: "Gehalt" } }],
    targets: { tasks: { kind: "database", databaseId: blockedDb, fields: { title: "title" } }, decisions: null },
  });
  assert.equal(tampered.results[0].ok, false);
  assert.match(tampered.results[0].error!, /Kein Ziel/);
  assert.equal(tampered.results[1].ok, false);
  assert.match(tampered.results[1].error!, /gesperrt/);
  assert.equal(Number((await one<{ n: number }>("SELECT count(*) n FROM rows WHERE page_id=?", blockedDb))!.n), 0);
});

test("tasks moved to a database leave the summary; a re-run adds nothing twice; the target is remembered", async () => {
  const { pageId, meetingId } = await meetingPage("Verschieben");
  mock.answer = () => JSON.stringify({ results: [] });
  const proposal = await proposeResults(ben, { workspaceId: wid, source: { kind: "meeting", meetingId } });
  const task = proposal.items.find((i) => i.type === "task")!;
  const target = { kind: "database", databaseId: db, fields: { title: "title", assignee: "assignee", due: "date" } };
  const { results } = await runResults(ben, {
    workspaceId: wid,
    source: { kind: "meeting", meetingId },
    // Changed in the panel: the summary's task still leaves the summary.
    items: [{ ...task, text: "Angebot an Contoso schicken" }],
    targets: { tasks: target, decisions: proposal.targets.decisions },
    remember: { tasks: true },
  });
  assert.equal(results[0].ok, true, JSON.stringify(results));
  assert.deepEqual(results[0].undo, { action: "row.delete", pageId: db, rowId: results[0].rowId });
  const cells = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", results[0].rowId!))!.cells);
  assert.equal(cells.title, "Angebot an Contoso schicken");
  assert.equal(cells.date, "2026-11-13");
  assert.ok(JSON.stringify(cells.assignee).includes(ben.id));
  // One list of tasks: the summary says where they are now.
  const html = await docHtml(pageId);
  assert.doesNotMatch(html, /data-type="taskItem"[^>]*>(?:(?!<\/li>).)*Angebot an den Kunden/);
  assert.match(html, /1 Aufgabe steht jetzt in „Action Items“/);
  assert.ok(await one("SELECT 1 FROM audit WHERE actor_id=? AND action='ai.results' AND resource_id=? AND detail='meeting:1/1'", ben.id, pageId));

  const again = await proposeResults(ben, { workspaceId: wid, source: { kind: "meeting", meetingId } });
  assert.equal(again.remembered.tasks, true);
  assert.deepEqual(again.targets.tasks, target);
  const repeat = await runResults(ben, { workspaceId: wid, source: { kind: "meeting", meetingId }, items: [task], targets: { tasks: target, decisions: null } });
  assert.equal(repeat.results[0].ok, false);
  assert.match(repeat.results[0].error!, /Schon aus dieser Quelle/);
  assert.equal(Number((await one<{ n: number }>("SELECT count(*) n FROM rows WHERE page_id=? AND cells LIKE ?", db, "%Angebot an Contoso%"))!.n), 1);
});

test("accepting the summary's tasks tells their people; decisions go to a page as a list", async () => {
  const { pageId, meetingId } = await meetingPage("Bestätigen");
  mock.answer = () => JSON.stringify({ results: [] });
  const proposal = await proposeResults(ada, { workspaceId: wid, source: { kind: "meeting", meetingId } });
  const { results, told } = await runResults(ada, {
    workspaceId: wid,
    source: { kind: "meeting", meetingId },
    items: proposal.items,
    targets: { tasks: { kind: "summary" }, decisions: { kind: "page", pageId } },
  });
  assert.ok(results.every((r) => r.ok), JSON.stringify(results));
  assert.equal(told, 1);
  assert.ok(await one("SELECT 1 FROM notifications WHERE user_id=? AND page_id=?", ben.id, pageId));
  assert.match(await docHtml(pageId), /Entscheidungen<\/h3><ul><li><p>Wir starten im Mai \(Das Budget steht dann\.\)/);
});

test("a page or text: dates from its day, unknown people unassigned, follow-ups scheduled with undo; pages closed to the AI refused", async () => {
  const doc = await createPage(wid, space, ada.id, "Notizen");
  await run("UPDATE documents SET html=? WHERE page_id=?", "<p>Ben kümmert sich morgen um das Angebot.</p>", doc);
  mock.answer = () =>
    JSON.stringify({
      results: [
        { type: "task", text: "Angebot vorbereiten", assignee: "Ben", due: "morgen" },
        { type: "task", text: "Raum buchen", assignee: "Zoe", due: "irgendwann" },
        { type: "followup", title: "Abstimmung", date: "2099-03-06", time: "14:00", attendees: ["Ben"] },
        { type: "page", title: "Konzept", markdown: "# Konzept\n\nText" },
      ],
    });
  const proposal = await proposeResults(ada, { workspaceId: wid, source: { kind: "page", pageId: doc, text: "Ben kümmert sich morgen um das Angebot.", date: "2026-11-02" } });
  const [a, b, meet, page] = proposal.items;
  assert.deepEqual([a.assignee, a.due], [ben.id, "2026-11-03"]);
  assert.deepEqual([b.assignee, b.due], [null, null]);
  assert.deepEqual(proposal.targets.tasks, { kind: "page", pageId: doc });
  const { results } = await runResults(ada, {
    workspaceId: wid,
    source: { kind: "page", pageId: doc },
    items: [a, b, meet, page],
    targets: proposal.targets,
    spaceId: space,
    timeZone: "Europe/Berlin",
    today: "2026-11-02",
  });
  assert.ok(results.every((r) => r.ok), JSON.stringify(results));
  assert.match(await docHtml(doc), /data-due="2026-11-03"/);
  const scheduled = results.find((r) => r.type === "followup")!;
  assert.equal(scheduled.undo?.action, "scheduling.cancel");
  const m = await one<{ title: string; start_local: string; time_zone: string }>("SELECT title,start_local,time_zone FROM sched_meetings WHERE organizer_id=? ORDER BY created_at DESC LIMIT 1", ada.id);
  assert.deepEqual(m, { title: "Abstimmung", start_local: "2099-03-06T14:00", time_zone: "Europe/Berlin" });
  const created = results.find((r) => r.type === "page")!;
  assert.equal((await one<{ parent_id: string }>("SELECT parent_id FROM pages WHERE id=?", created.pageId!))!.parent_id, doc, "below the source page");

  await command(ada, { action: "ai.block", targetId: doc, kind: "page", blocked: true });
  await assert.rejects(proposeResults(ada, { workspaceId: wid, source: { kind: "page", pageId: doc } }), /gesperrt/);
  await command(ada, { action: "ai.block", targetId: doc, kind: "page", blocked: false });
});

test("automatically after processing: prepared for the person and announced in the inbox, never written", async () => {
  const doc = await createPage(wid, space, ada.id, "Aufzeichnung");
  await run("UPDATE documents SET html=? WHERE page_id=?", "<p>[00:05] Ben schickt das Angebot.</p>", doc);
  await meetings.saveMeetingSettings(ada, wid, { results: { mode: "auto", types: ["task"], taskDatabaseId: db } });
  mock.answer = () => JSON.stringify({ results: [{ type: "task", text: "Angebot schicken", assignee: "Ben", source: "00:05" }, { type: "page", title: "Nicht erlaubt" }] });
  const rowsBefore = await count("rows");
  assert.equal(await prepareResults(ben, wid, { kind: "page", pageId: doc }), 1);
  assert.equal(await count("rows"), rowsBefore);
  const note = (await one<{ subtype: string; link: string; params: string }>("SELECT subtype,link,params FROM notifications WHERE user_id=? AND page_id=?", ben.id, doc))!;
  assert.equal(note.subtype, "results_ready");
  assert.equal(notificationUrl({ page_id: doc, link: note.link }), `/#page=${doc}&results=1`);
  assert.deepEqual(parsePageLocation(`#page=${doc}&results=1`), { pageId: doc, results: true });
  const calls = mock.chats.length;
  const prepared = await proposeResults(ben, { workspaceId: wid, source: { kind: "page", pageId: doc } });
  assert.equal(mock.chats.length, calls, "the prepared proposal, without asking the model again");
  assert.ok(prepared.prepared);
  assert.deepEqual(prepared.items.map((i) => [i.type, i.source]), [["task", { start: 5 }]]);
  assert.deepEqual(prepared.targets.tasks, { kind: "database", databaseId: db, fields: { title: "title", assignee: "assignee", due: "date" } }, "the workspace's task database");
  await runResults(ben, { workspaceId: wid, source: { kind: "page", pageId: doc }, items: prepared.items, targets: prepared.targets });
  assert.equal(await one("SELECT 1 FROM ai_result_sets WHERE user_id=?", ben.id), undefined, "gone once reviewed");
  await meetings.saveMeetingSettings(ada, wid, { results: { mode: "button", types: ["task", "decision", "record", "followup", "page", "database"], taskDatabaseId: null } });
});
