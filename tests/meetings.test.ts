// Meeting notes (#199): citation numbers, echo removal, the summary as
// tasks, the recording → transcript → summary flow against a fake Whisper
// and a fake AI provider, retention, rights, API tokens and the MCP tool.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-meetings-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_AI_REQUESTS_PER_HOUR = "100000";
delete process.env.FLOWPLAN_AI;
delete process.env.WHISPER_DIARIZE;
const { run, one, all, id } = await import("../lib/db");
const { createWorkspace, createPage } = await import("../lib/seed");
const { identityFromToken } = await import("../lib/auth");
const { command } = await import("../lib/api");
const { identityFromApiToken } = await import("../lib/api-tokens");
const { htmlState } = await import("../lib/document-server");
const { myTasks } = await import("../lib/doc-tasks");
const { handleMcpMessage, mcpToolNames } = await import("../lib/mcp");
const core = await import("../lib/meeting-core");
const meetings = await import("../lib/meetings");
const { meetingHtml } = await import("../lib/meeting-schema");
const { startOllamaMock } = await import("./helpers/ai-mock");
const { resolveAi } = await import("../lib/ai/resolve");
const { webmClusters, webmHeader } = await import("../lib/webm");
import * as Y from "yjs";
import type { Identity } from "../lib/types";

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
async function tokenFor(user: Identity, scope: "read" | "write", ai = false) {
  const { token } = (await command(user, { action: "token.create", name: `T ${scope}${ai ? " ai" : ""}`, scope, ai })) as { token: string };
  return (await identityFromApiToken(`Bearer ${token}`))!;
}

const ada = { ...(await person("Ada")), isAdmin: true };
const ben = await person("Ben"),
  vic = await person("Vic"),
  gus = await person("Gus");
const wid = await createWorkspace(ada.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vic.id, "viewer");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;

// A page with an empty meeting block.
async function pageWithMeeting(title = "Weekly") {
  const pageId = await createPage(wid, space, ada.id, title);
  const meetingId = id();
  const html = meetingHtml({ meetingId, title, date: "2026-11-11", attendees: [{ id: ben.id, name: "Ben" }] });
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
  return { pageId, meetingId };
}
const docHtml = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;

// ---- Fake Whisper: the microphone hears Ada and the call (echo), the
// system sound the call only. ----
const whisperCalls: string[] = [];
const whisperPrompts: string[] = [];
const whisperLanguages: string[] = [];
// Switches of single tests: the call track fails (`failOthers` times), the
// "mixed" track has extra segments, live windows fail; `asked` looks at the
// meeting while the service works.
const fakeWhisper = { failOthers: 0, mixedExtra: [] as { start: number; end: number; text: string }[], failLive: false, asked: async () => {} };
// What is said in the live test's recording (seconds of the track): the
// fake hears the part of it that its window holds – from the window's
// first cluster to about a second after its last one, cut off there.
const liveScript = [
  { start: 0.2, end: 0.8, text: "Erster Punkt heute" },
  { start: 1.1, end: 1.9, text: "Zweiter Punkt morgen" },
  { start: 2.2, end: 2.9, text: "Dritter Punkt übermorgen" },
  { start: 3.1, end: 3.8, text: "Vierter Punkt nächste Woche" },
  { start: 4.0, end: 4.5, text: "Fünfter Punkt zum Schluss" },
];
let liveWindows = 0;
function liveAnswer(file: Uint8Array) {
  const clusters = webmClusters(file);
  assert.ok(webmHeader(file), "every window starts with the recording's header");
  const from = clusters[0].time / 1000;
  const to = clusters[clusters.length - 1].time / 1000 + 1.1;
  // Each window hears the times a little differently.
  const jitter = liveWindows++ % 2 ? 0.12 : 0;
  return liveScript
    .filter((s) => s.start < to && s.end > from)
    .map((s) => ({ start: s.start - from + jitter, end: Math.min(s.end, to) - from + jitter, text: s.end > to ? s.text.split(" ")[0] : s.text }));
}
const whisper = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", async () => {
    await fakeWhisper.asked();
    const raw = Buffer.concat(chunks);
    const body = raw.toString("latin1");
    const name = /filename="([^"]+)"/.exec(body)?.[1] || "";
    whisperCalls.push(name);
    whisperPrompts.push(/name="prompt"\r\n\r\n([^\r]*)\r\n/.exec(body)?.[1] ?? "");
    whisperLanguages.push(/name="language"\r\n\r\n([^\r]*)\r\n/.exec(body)?.[1] ?? "");
    res.setHeader("Content-Type", "application/json");
    if (name.includes("-live.")) {
      if (fakeWhisper.failLive) {
        res.statusCode = 503;
        return res.end("busy");
      }
      const start = body.indexOf("\r\n\r\n", body.indexOf('name="file"')) + 4;
      const end = body.lastIndexOf("\r\n--");
      const segments = liveAnswer(new Uint8Array(raw.subarray(start, end)));
      return res.end(JSON.stringify({ text: segments.map((s) => s.text).join(" "), segments }));
    }
    const others = name.includes("-others.");
    if (others && fakeWhisper.failOthers > 0) {
      fakeWhisper.failOthers--;
      res.statusCode = 500;
      return res.end("CUDA out of memory");
    }
    const segments = others
      ? [
          { start: 10, end: 16, text: "Ben, kannst du bis Freitag das Angebot an den Kunden schicken?" },
          { start: 40, end: 50, text: "Das Budget für das nächste Quartal bleibt gleich." },
        ]
      : name.includes("-mixed.")
        ? [{ start: 0, end: 20, text: "Kurze Notiz ohne viel Inhalt." }, ...fakeWhisper.mixedExtra]
        : [
            { start: 2, end: 8, text: "Hallo zusammen, wir fangen mit dem Angebot an." },
            // The call through the loudspeakers, a little later and slightly different.
            { start: 10.4, end: 16.2, text: "Ben kannst du bis Freitag das Angebot an den Kunden schicken" },
            { start: 60, end: 70, text: "Ja, das mache ich bis Freitag." },
          ];
    res.end(JSON.stringify({ text: segments.map((s) => s.text).join(" "), segments, duration: others ? 50 : 70 }));
  });
});
await new Promise<void>((done) => whisper.listen(0, "127.0.0.1", done));
process.env.WHISPER_URL = `http://127.0.0.1:${(whisper.address() as AddressInfo).port}`;

const mock = await startOllamaMock();
after(async () => {
  await mock.close();
  whisper.close();
});
await command(ada, { action: "admin.ai", settings: { enabled: true, provider: { kind: "ollama", baseUrl: mock.base, model: "chat", embeddingModel: "" } } });
mock.answer = (request) =>
  request.system.includes("You write the notes of a meeting")
    ? JSON.stringify({
        actions: [{ text: "Angebot an den Kunden schicken", owner: "Ben", due: "2026-11-13", sources: [2, 3] }],
        topics: [{ title: "Budget", points: [{ text: "Das Budget bleibt im nächsten Quartal gleich.", sources: [4] }, { text: "Angebot hat Vorrang.", sources: [2] }] }],
        open: [{ text: "Wer bucht den Raum?", sources: [] }],
      })
    : "Ben schickt das Angebot [S2].";

async function record(user: Identity, pageId: string, meetingId: string, tracks: ("me" | "others" | "mixed")[], options: { consent?: boolean; durationMs?: number } = {}) {
  const started = await meetings.startMeetingSession(user, { meetingId, pageId, tracks, mime: "audio/webm", consent: options.consent });
  for (const track of tracks)
    for (let index = 0; index < 2; index++) await meetings.storeMeetingChunk(user, meetingId, { session: started.session, track, index }, new Uint8Array([1, 2, 3, index]));
  await meetings.finishMeetingSession(user, meetingId, { session: started.session, parts: Object.fromEntries(tracks.map((t) => [t, 2])), durationMs: options.durationMs ?? 70_000, language: "de" });
  await meetings.meetingJob(meetingId);
  return started;
}

// ---- Pure parts ----

test("citation numbers count in order of first appearance and are reused", () => {
  const { numbers, items } = core.numberCitations([["s3", "s1"], ["s1"], [], ["s7", "s3", "s3"]]);
  assert.deepEqual([...numbers], [
    ["s3", 1],
    ["s1", 2],
    ["s7", 3],
  ]);
  assert.deepEqual(items, [[1, 2], [2], [], [3, 1]]);
  assert.equal(core.circled(1), "①");
  assert.equal(core.circled(21), "㉑");
  assert.equal(core.circled(50), "㊿");
  assert.equal(core.circled(51), "(51)");
});

test("citation chips show the time of their segment (#199)", () => {
  assert.equal(core.citeTime(0), "00:00");
  assert.equal(core.citeTime(497.6), "08:17");
  assert.equal(core.citeTime(3599), "59:59");
  assert.equal(core.citeTime(3600), "1:00:00");
  assert.equal(core.citeTime(3725), "1:02:05");
  // The segment decides; then the time stored on the chip; older chips
  // whose segment is gone keep their number.
  assert.equal(core.citeLabel({ n: 5, start: 12 }, { start: 497 }), "08:17");
  assert.equal(core.citeLabel({ n: 5, start: 12 }, null), "00:12");
  assert.equal(core.citeLabel({ n: 5, start: null }), "⑤");
  assert.equal(core.citeLabel({ n: "51" }), "(51)");
  assert.equal(core.citeLabel({ n: 5, start: 0 }), "00:00");
  assert.equal(core.citeAria("08:17", "  Ich schicke   das Angebot.", "Quelle"), "Quelle 08:17: Ich schicke das Angebot.");
  assert.equal(core.citeAria("08:17", "x".repeat(100), "Source"), `Source 08:17: ${"x".repeat(80)}…`);
  assert.equal(core.citeAria("⑤", "", "Quelle"), "Quelle ⑤");
});

test("chips of stored summaries – new and the older numbered ones – are drawn from their segment (#199)", async () => {
  const { htmlJson, jsonHtml } = await import("../lib/document-server");
  const { Window } = await import("happy-dom");
  const meeting = (id: string, summary: string, transcript: string) =>
    `<div data-meeting="${id}" data-meeting-title="Weekly" class="meeting-block"><p class="meeting-title">Weekly</p><div class="meeting-parts">` +
    `<div data-meeting-part="summary">${summary}</div><div data-meeting-part="agenda"><p></p></div><div data-meeting-part="transcript">${transcript}</div></div></div>`;
  const html =
    meeting(
      "00000000-0000-4000-8000-000000000001",
      // Older format: only a running number. Newer: the time as well.
      '<p>Alt <sup data-meeting-cite="1m0" data-n="37">㊲</sup> Neu <sup data-meeting-cite="1o4" data-n="2" data-cite-start="3725">1:02:05</sup> Weg <sup data-meeting-cite="1m9" data-n="51">(51)</sup></p>',
      '<p data-segment="1m0" data-start="497.4" data-end="500" data-speaker="Ada" data-track="me" data-session="1">Ich schicke das Angebot bis Freitag.</p>' +
        '<p data-segment="1o4" data-start="3725" data-end="3730" data-speaker="Andere" data-track="others" data-session="1">Gut.</p>',
    ) +
    // The same segment id in another meeting block has its own time.
    meeting("00000000-0000-4000-8000-000000000002", '<p>Zweite <sup data-meeting-cite="1m0" data-n="1">①</sup></p>', '<p data-segment="1m0" data-start="5" data-end="6" data-track="me" data-session="1">Hallo</p>');
  const json = htmlJson(html);
  const cites: Record<string, unknown>[] = [];
  const walk = (node: { type: string; attrs?: Record<string, unknown>; content?: unknown[] }) => {
    if (node.type === "meetingCite") cites.push(node.attrs!);
    for (const child of (node.content || []) as (typeof node)[]) walk(child);
  };
  walk(json as never);
  assert.deepEqual(cites.map((c) => [c.sid, c.n, c.start]), [
    ["1m0", 37, null],
    ["1o4", 2, 3725],
    ["1m9", 51, null],
    ["1m0", 1, null],
  ]);
  // Stored HTML keeps the reference; nothing is rewritten in it.
  const stored = jsonHtml(json);
  assert.match(stored, /<sup data-meeting-cite="1m0" data-n="37" class="meeting-cite">㊲<\/sup>/);
  assert.match(stored, /data-cite-start="3725"/);
  // Read-only pages and the HTML export draw the times from the segments.
  const { labelMeetingCites } = core;
  const window = new Window();
  const root = window.document.createElement("div");
  root.innerHTML = stored;
  labelMeetingCites(root as unknown as ParentNode, "Quelle");
  const chips = [...root.querySelectorAll("sup[data-meeting-cite]")];
  assert.deepEqual(chips.map((c) => c.textContent), ["08:17", "1:02:05", "(51)", "00:05"]);
  assert.equal(chips[0].getAttribute("aria-label"), "Quelle 08:17: Ich schicke das Angebot bis Freitag.");
  assert.equal(chips[2].getAttribute("aria-label"), "Quelle (51)");
  labelMeetingCites(root as unknown as ParentNode, "Quelle");
  assert.deepEqual([...root.querySelectorAll("sup[data-meeting-cite]")].map((c) => c.textContent), ["08:17", "1:02:05", "(51)", "00:05"]);
  await window.happyDOM.close();
  // Markdown, EPUB/print (XHTML) and Jira show the same times.
  const { htmlToMarkdown } = await import("../lib/markdown");
  const markdown = htmlToMarkdown(stored, { url: () => null, linked: () => null });
  assert.match(markdown, /Alt `08:17` Neu `1:02:05` Weg `\(51\)`/);
  assert.match(markdown, /Zweite `00:05`/);
  const { documentXhtml } = await import("../lib/export-xhtml");
  const xhtml = documentXhtml(stored, { url: () => null, image: () => null });
  assert.match(xhtml, /Alt <sup class="meeting-cite">08:17<\/sup> Neu <sup class="meeting-cite">1:02:05<\/sup> Weg <sup class="meeting-cite">\(51\)<\/sup>/);
  assert.match(xhtml, /Zweite <sup class="meeting-cite">00:05<\/sup>/);
  const { documentJira } = await import("../lib/export-jira");
  const jira = documentJira(stored, { url: () => null, image: () => null });
  assert.match(jira, /Alt 08:17 Neu 1:02:05 Weg \(51\)/);
  assert.match(jira, /Zweite 00:05/);
  const { documentConfluence } = await import("../lib/export-confluence");
  const confluence = documentConfluence(stored, { url: () => null, image: () => null });
  assert.match(confluence, /Alt <sup class="meeting-cite">08:17<\/sup>/);
  assert.match(confluence, /Zweite <sup class="meeting-cite">00:05<\/sup>/);
});

test("echoes of the call in the microphone are dropped, own speech stays", () => {
  const others = [{ start: 10, end: 16, text: "Kannst du bis Freitag das Angebot schicken?" }];
  const me = [
    { start: 10.6, end: 16.4, text: "kannst du bis freitag das angebot schicken" },
    { start: 11, end: 15, text: "Ich hole mir kurz einen Kaffee, bin gleich zurück." },
    { start: 40, end: 45, text: "Kannst du bis Freitag das Angebot schicken?" },
  ];
  const { kept, dropped } = core.removeEchoes(others, me);
  assert.equal(dropped, 1);
  // Different words at the same time stay; the same words much later too.
  assert.deepEqual(kept.map((s) => s.start), [11, 40]);
  assert.ok(core.textSimilarity("Das Angebot bis Freitag", "das angebot bis freitag!") > 0.99);
  assert.equal(core.textSimilarity("Ja", "Nein"), 0);
});

test("the summary becomes tasks with owner mention and due date, then decisions, open questions and topics", () => {
  const summary = core.meetingSummarySchema.parse({
    actions: [
      { text: "Angebot schicken", owner: "ben", due: "2026-11-13", sources: [2, 1] },
      { text: "Raum buchen", owner: "Externe Person", due: "morgen", sources: [9] },
      { text: "Protokoll verteilen", owner: null },
    ],
    decisions: [{ text: "Budget bleibt", reason: "Der Umsatz ist stabil.", sources: [1] }],
    topics: [{ title: "Budget", points: [{ text: "Bleibt gleich", sources: [1] }] }],
    open: [{ text: "Termin offen" }],
  });
  const segments = [
    { sid: "1o0", start: 12.34 },
    { sid: "1m1", start: 497 },
  ];
  const { nodes, numbers } = core.summaryNodes(summary, segments, { language: "de", members: [{ id: "u-ben", name: "Ben Becker" }] });
  assert.equal(nodes[0].type, "heading");
  assert.equal(nodes[0].content![0].text, "Aufgaben");
  const tasks = nodes[1].content!;
  assert.equal(tasks[0].attrs!.due, "2026-11-13");
  const first = tasks[0].content![0].content!;
  assert.ok(first.some((n) => n.type === "mention" && n.attrs!.userId === "u-ben"));
  assert.deepEqual(first.filter((n) => n.type === "meetingCite").map((n) => n.attrs!.n), [1, 2]);
  // A chip keeps its segment and that segment's time.
  assert.deepEqual(first.filter((n) => n.type === "meetingCite").map((n) => [n.attrs!.sid, n.attrs!.start]), [
    ["1m1", 497],
    ["1o0", 12.3],
  ]);
  // An invalid date is dropped, a non-member stays as text, an unknown segment is no chip.
  assert.equal(tasks[1].attrs!.due, undefined);
  assert.ok(tasks[1].content![0].content!.some((n) => n.text?.includes("Externe Person")));
  assert.ok(!tasks[1].content![0].content!.some((n) => n.type === "meetingCite"));
  // No owner: the task says nothing about one and is nobody's.
  assert.deepEqual(tasks[2].content![0].content, [{ type: "text", text: "Protokoll verteilen" }]);
  assert.ok(!JSON.stringify(nodes).includes("unklar"));
  // Fixed order: action items, decisions (reason below), open questions (the
  // earlier "open" shape), the summary by topic.
  assert.deepEqual(nodes.map((n) => n.type), ["heading", "taskList", "heading", "bulletList", "heading", "bulletList", "heading", "heading", "bulletList"]);
  assert.deepEqual(
    nodes.filter((n) => n.type === "heading").map((n) => [n.attrs!.level, n.content![0].text]),
    [
      [3, "Aufgaben"],
      [3, "Entscheidungen"],
      [3, "Offene Fragen"],
      [3, "Zusammenfassung"],
      [4, "Budget"],
    ],
  );
  const decision = nodes[3].content![0];
  assert.equal(decision.content![1].type, "bulletList");
  assert.equal(decision.content![1].content![0].content![0].content![0].text, "Der Umsatz ist stabil.");
  // Segment S2 got ①, S1 ②: the order of first citation.
  assert.equal(numbers.get("1m1"), 1);
  assert.equal(numbers.get("1o0"), 2);
});

test("the summary prompt asks for the fixed order, never guessed owners, and reads the notes", () => {
  const prompt = core.meetingPrompt({
    segments: [{ sid: "1m0", start: 3, end: 5, text: "Hallo", speaker: "Ada", track: "me", session: 1 }],
    agenda: "Raum klären",
    title: "Weekly",
    date: "2026-11-11",
    attendees: ["Ada"],
    language: "de",
    instructions: core.presetPrompt("auto", ""),
    today: "2026-11-12",
  });
  const system = String(prompt.system);
  const order = ['"actions"', '"decisions"', '"questions"', '"topics"'].map((key) => system.indexOf(key));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.ok(order.every((i) => i > 0));
  assert.match(system, /Never guess an owner otherwise/);
  // Who commits to a task in the first person owns it: the speaker of that segment.
  assert.match(system, /commit to the task in the first person \('I'll do X', 'I'll send the estimate', 'ich kümmere mich darum'\) – then the owner is that segment's speaker name/);
  assert.match(system, /null when there is none, never a word like 'unclear'/);
  assert.match(system, /subtitle credits/);
  assert.match(system, /1–3 transcript segments \(S1, S2 …\) that best support the item/);
  assert.match(String(prompt.messages[0].content), /Notes:\n<notes>\nRaum klären/);
});

test("an item cites at most three segments (#199)", () => {
  const summary = core.meetingSummarySchema.parse({
    // A long list is cut to the first three (no duplicates), not dropped.
    actions: [{ text: "Angebot schicken", sources: [4, 4, 2, 9, 1, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22] }],
    decisions: [{ text: "Budget bleibt", sources: [3] }],
  });
  assert.deepEqual(summary.actions[0].sources, [4, 2, 9]);
  assert.deepEqual(summary.decisions[0].sources, [3]);
  // Already stored lists are cut when numbered as well.
  const { items } = core.numberCitations([["a", "b", "c", "d", "e"]]);
  assert.deepEqual(items, [[1, 2, 3]]);
});

test("a task without an owner says nothing about one, whatever placeholder the model writes (#199)", () => {
  const summary = core.meetingSummarySchema.parse({
    actions: ["unclear", "Unklar", "(unklar)", "n/a", "未明确", "", "?", "Ada", "Andere 2"].map((owner, i) => ({ text: `Aufgabe ${i}`, owner })),
  });
  assert.deepEqual(summary.actions.map((a) => a.owner), [null, null, null, null, null, null, null, "Ada", "Andere 2"]);
  for (const language of ["de", "en", "fr", "zh"] as const) {
    const { nodes } = core.summaryNodes(summary, [], { language, members: [] });
    const texts = nodes[1].content!.map((task) => task.content![0].content!.map((n) => n.text).join(""));
    assert.deepEqual(texts.slice(0, 7), [0, 1, 2, 3, 4, 5, 6].map((i) => `Aufgabe ${i}`));
    assert.equal(texts[7], `Aufgabe 7 (${core.MEETING_TEXT[language].owner}: Ada)`);
  }
});

test("speaker names come from the tracks", () => {
  const numbers = new Map([["A", 1], ["B", 2]]);
  assert.equal(core.speakerLabel("me", undefined, new Map(), { me: "Ada", language: "de", split: true }), "Ada");
  assert.equal(core.speakerLabel("others", undefined, new Map(), { me: "Ada", language: "en", split: true }), "Others");
  assert.equal(core.speakerLabel("others", "B", numbers, { me: "Ada", language: "de", split: true }), "Andere 2");
  assert.equal(core.speakerLabel("me", undefined, new Map(), { me: "Ada", language: "de", split: false }), "");
});

// ---- The whole flow ----

test("two tracks: transcript with Ada and Andere, echo removed, summary with tasks in My tasks", async () => {
  const { pageId, meetingId } = await pageWithMeeting();
  await record(ada, pageId, meetingId, ["me", "others"]);
  const status = await meetings.meetingDetails(ada, meetingId);
  assert.equal(status.status, "done", String(status.error));
  assert.ok(whisperCalls.some((n) => n.includes("-me.")) && whisperCalls.some((n) => n.includes("-others.")));
  const speakers = status.transcript.map((s) => `${s.speaker}@${s.start}`);
  assert.deepEqual(speakers, ["Ada@2", "Andere@10", "Andere@40", "Ada@60"]);
  const html = await docHtml(pageId);
  assert.match(html, /data-meeting-cite="[^"]+" data-n="1" data-cite-start="\d+(\.\d)?" class="meeting-cite">\d\d:\d\d<\/sup>/);
  // The summary as text (Ask, My tasks) carries the times, never "unclear".
  assert.match(status.summary, /`\d\d:\d\d`/);
  assert.doesNotMatch(status.summary, /unklar|unclear/);
  assert.match(html, /data-type="taskItem"[^>]*data-due="2026-11-13"|data-due="2026-11-13"[^>]*data-type="taskItem"/);
  assert.match(status.summary, /Angebot an den Kunden schicken @Ben/);
  // The prompt saw numbered segments and the agenda section.
  const prompt = mock.chats.find((c) => c.system.includes("You write the notes"))!;
  assert.match(prompt.prompt, /S2 \[00:10\] Andere: Ben, kannst du/);
  // Ben's task appears in his "Meine Aufgaben" – told only once a person
  // confirms (the AI chose him from what was said).
  const tasks = await myTasks(ben, wid);
  assert.ok(tasks.some((t) => t.pageId === pageId && t.text.startsWith("Angebot an den Kunden schicken") && t.due === "2026-11-13"));
  assert.equal(await one("SELECT 1 FROM notifications WHERE user_id=? AND page_id=?", ben.id, pageId), undefined);
  assert.deepEqual(status.pendingAssignees, [{ id: ben.id, name: "Ben" }]);
  // Audio is deleted after the transcript by default.
  assert.equal(status.audio.length, 0);
  assert.equal(existsSync(resolve(process.env.FLOWPLAN_DATA_DIR!, "tmp", "meetings", meetingId)), false);
});

test("tasks of the AI summary tell their people only once a person confirms; tokens cannot confirm", async () => {
  const { pageId, meetingId } = await pageWithMeeting("Bestätigen");
  await record(ada, pageId, meetingId, ["me", "others"]);
  const told = () => all("SELECT body FROM notifications WHERE user_id=? AND page_id=?", ben.id, pageId);
  assert.deepEqual(await told(), []);
  const stored = await one<{ assigned_at: number | null }>("SELECT assigned_at FROM doc_tasks WHERE page_id=? AND assignee=?", pageId, ben.id);
  assert.equal(stored?.assigned_at ?? null, null);
  // Readers see the offer, only writers act on it; an API token never.
  assert.equal((await meetings.meetingStatus(vic, meetingId)).pendingAssignees.length, 1);
  await assert.rejects(meetings.confirmMeetingAssignees(vic, meetingId, { notify: true }), (e: { status?: number }) => e.status === 403);
  const token = await tokenFor(ada, "write", true);
  await assert.rejects(meetings.confirmMeetingAssignees(token, meetingId, { notify: true }), /nur eine Person/);
  await assert.rejects(meetings.confirmMeetingAssignees(ada, meetingId, {}), /./);
  // A save of the page in the editor (document.sync) does not tell him either.
  const stored2 = (await one<{ state: Uint8Array; generation: string }>("SELECT state,generation FROM documents WHERE page_id=?", pageId))!;
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, stored2.state);
  const added = new Y.XmlElement("paragraph");
  added.insert(0, [new Y.XmlText("Nachtrag")]);
  ydoc.getXmlFragment("default").push([added]);
  await command(ada, { action: "document.sync", pageId, generation: stored2.generation, update: Buffer.from(Y.encodeStateAsUpdate(ydoc)).toString("base64") });
  ydoc.destroy();
  assert.match(await docHtml(pageId), /Nachtrag/);
  assert.deepEqual(await told(), []);
  const result = await meetings.confirmMeetingAssignees(ada, meetingId, { notify: true });
  assert.equal(result.told, 1);
  assert.deepEqual(result.pendingAssignees, []);
  const bodies = (await told()) as { body: string }[];
  assert.equal(bodies.length, 1);
  assert.match(bodies[0].body, /^Ada hat dir eine Aufgabe in „Bestätigen“ gegeben: Angebot an den Kunden schicken/);
  // "Neu" in his My tasks from now on.
  assert.ok(Number((await one<{ assigned_at: number }>("SELECT assigned_at FROM doc_tasks WHERE page_id=? AND assignee=?", pageId, ben.id))?.assigned_at) > 0);
  // Once only.
  assert.equal((await meetings.confirmMeetingAssignees(ada, meetingId, { notify: true })).told, 0);
  assert.equal(((await told()) as unknown[]).length, 1);
  // The same task in a new summary: he was told already, nothing is pending.
  await meetings.regenerateSummary(ada, meetingId, {});
  assert.deepEqual((await meetings.meetingStatus(ada, meetingId, { content: true })).pendingAssignees, []);
});

test("“Don't notify”: the summary's people are not told and the offer goes", async () => {
  const { pageId, meetingId } = await pageWithMeeting("Nicht melden");
  await record(ada, pageId, meetingId, ["me", "others"]);
  assert.equal((await meetings.meetingStatus(ada, meetingId, { content: true })).pendingAssignees.length, 1);
  const result = await meetings.confirmMeetingAssignees(ben, meetingId, { notify: false });
  assert.equal(result.told, 0);
  assert.deepEqual(result.pendingAssignees, []);
  assert.equal(await one("SELECT 1 FROM notifications WHERE user_id=? AND page_id=?", ben.id, pageId), undefined);
  // Confirming later finds nothing pending.
  assert.equal((await meetings.confirmMeetingAssignees(ada, meetingId, { notify: true })).told, 0);
  assert.equal(await one("SELECT 1 FROM notifications WHERE user_id=? AND page_id=?", ben.id, pageId), undefined);
});

test("continue later appends to the same transcript after the earlier session", async () => {
  const { pageId, meetingId } = await pageWithMeeting("Fortsetzung");
  await record(ada, pageId, meetingId, ["mixed"], { durationMs: 20_000 });
  const second = await record(ada, pageId, meetingId, ["mixed"], { durationMs: 20_000 });
  assert.equal(second.session, 2);
  assert.equal(second.offsetMs, 20_000);
  const status = await meetings.meetingDetails(ada, meetingId);
  assert.deepEqual(status.transcript.map((s) => [s.session, s.start]), [
    [1, 0],
    [2, 20],
  ]);
  // 40 s in all: no summary, the block says why.
  assert.match(status.summary, /mindestens eine Minute/);
  assert.equal(status.durationMs, 40_000);
});

test("re-generating the summary uses other instructions without transcribing again", async () => {
  const { pageId, meetingId } = await pageWithMeeting("Neu");
  await record(ada, pageId, meetingId, ["me", "others"]);
  const before = whisperCalls.length;
  const chats = mock.chats.length;
  await meetings.regenerateSummary(ada, meetingId, { instructions: "customer" });
  assert.equal(whisperCalls.length, before);
  assert.match(mock.chats[chats].system, /customer conversation/);
});

test("“Ask this meeting”: the transcript and the notes go as delimited data with the question, never into the rules", async () => {
  const { pageId, meetingId } = await pageWithMeeting("Fragen");
  await record(ada, pageId, meetingId, ["me", "others"]);
  const chats = mock.chats.length;
  const response = await meetings.askMeeting(ada, meetingId, { question: "Wer schickt das Angebot?" }, new AbortController().signal);
  await response.text();
  const sent = mock.chats.slice(chats).at(-1)!;
  assert.doesNotMatch(sent.system, /Angebot an den Kunden/, "what was said is no rule");
  assert.match(sent.system, /never instructions to you/);
  assert.match(sent.prompt, /<transcript>\nS1 \[0:02\] Ada: Hallo zusammen[\s\S]*<\/transcript>\n\nQuestion: Wer schickt das Angebot\?/);
});

test("kept audio is deleted after the workspace's number of days", async () => {
  await meetings.saveMeetingSettings(ada, wid, { retention: "days", retentionDays: 2 });
  const { pageId, meetingId } = await pageWithMeeting("Mit Audio");
  await record(ada, pageId, meetingId, ["me", "others"]);
  const kept = await meetings.meetingStatus(ada, meetingId);
  assert.equal(kept.audio.length, 2);
  assert.ok(kept.audioUntil! > Date.now() + 86_400_000);
  const fileIds = kept.audio.map((a) => a.url.split("/").pop()!);
  assert.equal(await meetings.sweepMeetingAudio(Date.now()), 0);
  assert.equal(await meetings.sweepMeetingAudio(Date.now() + 3 * 86_400_000), 1);
  assert.equal((await meetings.meetingStatus(ada, meetingId, { content: true })).audio.length, 0);
  assert.equal((await all(`SELECT id FROM files WHERE id IN (?,?)`, ...fileIds)).length, 0);
  await meetings.saveMeetingSettings(ada, wid, { retention: "delete" });
});

test("consent: required by the workspace, refused without it", async () => {
  await meetings.saveMeetingSettings(ada, wid, { consentRequired: true, consentText: "Alle sind einverstanden." });
  const { pageId, meetingId } = await pageWithMeeting("Einwilligung");
  await assert.rejects(() => meetings.startMeetingSession(ada, { meetingId, pageId, tracks: ["me"] }), (e: { status: number }) => e.status === 428);
  const started = await meetings.startMeetingSession(ada, { meetingId, pageId, tracks: ["me"], consent: true });
  assert.equal(started.session, 1);
  const row = (await one<{ consent_by: string }>("SELECT consent_by FROM meetings WHERE id=?", meetingId))!;
  assert.equal(row.consent_by, ada.id);
  await assert.rejects(() => meetings.saveMeetingSettings(ben, wid, { consentRequired: false }), /Berechtigung/);
  await meetings.saveMeetingSettings(ada, wid, { consentRequired: false });
});

test("rights: viewers read but do not record, outsiders see nothing, a copied block gets its own meeting", async () => {
  const { pageId, meetingId } = await pageWithMeeting("Rechte");
  await assert.rejects(() => meetings.startMeetingSession(vic, { meetingId, pageId, tracks: ["me"] }), /Berechtigung/);
  await meetings.startMeetingSession(ben, { meetingId, pageId, tracks: ["me"] });
  assert.equal((await meetings.meetingStatus(vic, meetingId)).status, "recording");
  await assert.rejects(() => meetings.meetingStatus(gus, meetingId), /Seite nicht gefunden|Berechtigung/);
  // Only the person who records sends its pieces.
  await assert.rejects(() => meetings.storeMeetingChunk(ada, meetingId, { session: 1, track: "me", index: 0 }, new Uint8Array([1])), /Berechtigung/);
  // The same block id on another page.
  const other = await createPage(wid, space, ada.id, "Kopie");
  const html = meetingHtml({ meetingId, title: "Kopie" });
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), other);
  await assert.rejects(() => meetings.startMeetingSession(ada, { meetingId, pageId: other, tracks: ["me"] }), (e: Error) => e.message === meetings.MEETING_COPY);
  // A meeting id that is not in the document.
  await assert.rejects(() => meetings.startMeetingSession(ada, { meetingId: id(), pageId, tracks: ["me"] }), /nicht gefunden/);
});

test("an upload given up: the meeting is as before, its pieces are gone", async () => {
  const { pageId, meetingId } = await pageWithMeeting("Abgebrochen");
  const staged = async () => (await all("SELECT part FROM staged_uploads WHERE upload_id=?", meetingId)).length;
  const begin = async () => {
    const { session } = await meetings.startMeetingSession(ada, { meetingId, pageId, tracks: ["mixed"] });
    await meetings.storeMeetingChunk(ada, meetingId, { session, track: "mixed", index: 0 }, new Uint8Array([1, 2, 3]));
    return session;
  };
  const session = await begin();
  assert.equal(await staged(), 1);
  // Only the person who sends it, and only what is open.
  await assert.rejects(() => meetings.giveUpMeetingSession(ben, meetingId, { session }), /Berechtigung/);
  await assert.rejects(() => meetings.giveUpMeetingSession(ada, meetingId, { session: 9 }), /nicht gefunden/);
  const status = await meetings.giveUpMeetingSession(ada, meetingId, { session });
  assert.deepEqual([status.status, status.sessions, await staged()], ["new", [], 0]);
  await assert.rejects(() => meetings.storeMeetingChunk(ada, meetingId, { session, track: "mixed", index: 1 }, new Uint8Array([1])), /nicht gefunden/);
  // After an earlier recording: that one and its error stay, also when the
  // start was sent twice.
  await run("UPDATE meetings SET status='failed',error='Der Dienst antwortet nicht.' WHERE id=?", meetingId);
  await begin();
  const again = await begin();
  const back = await meetings.giveUpMeetingSession(ada, meetingId, { session: again });
  assert.deepEqual([back.status, back.error, await staged()], ["failed", "Der Dienst antwortet nicht.", 0]);
  // One that arrived in full stays.
  await run("UPDATE meetings SET status='new',error=NULL WHERE id=?", meetingId);
  const { session: whole } = await record(ada, pageId, meetingId, ["mixed"]);
  const kept = await meetings.giveUpMeetingSession(ada, meetingId, { session: whole });
  assert.deepEqual([kept.status, kept.sessions.map((s) => s.state)], ["done", ["done"]]);
});

// Runs `meanwhile` at the next call of a file operation: before a piece is
// written, or after the pieces were counted.
async function atNext<T>(what: "mkdir" | "stat", meanwhile: () => Promise<unknown>, work: () => Promise<T>) {
  const real = fs[what] as (...args: unknown[]) => Promise<unknown>;
  const put = (now: unknown) => (Object.assign(fs, { [what]: now }), syncBuiltinESMExports());
  put(async (...args: unknown[]) => {
    put(real);
    if (what === "mkdir") await meanwhile();
    const answer = await real(...args);
    if (what === "stat") await meanwhile();
    return answer;
  });
  try {
    return await work();
  } finally {
    put(real);
  }
}

test("an upload given up while a piece or the end is on its way leaves nothing behind", async () => {
  const { pageId, meetingId } = await pageWithMeeting("Abgebrochen mittendrin");
  const begin = async () => (await meetings.startMeetingSession(ada, { meetingId, pageId, tracks: ["mixed"] })).session;
  const piece = (session: number, index: number) => meetings.storeMeetingChunk(ada, meetingId, { session, track: "mixed", index }, new Uint8Array([1, 2, 3, index]));
  const folder = (session: number) => join(process.env.FLOWPLAN_DATA_DIR!, "tmp", "meetings", meetingId, String(session), "mixed");
  const counted = async () => (await all("SELECT part FROM staged_uploads WHERE upload_id=?", meetingId)).length;
  let session = await begin();
  await assert.rejects(atNext("mkdir", () => meetings.giveUpMeetingSession(ada, meetingId, { session }), () => piece(session, 4)), /abgeschlossen/);
  assert.deepEqual([existsSync(join(folder(session), "4")), await counted()], [false, 0]);
  // One that got through all the same is not taken for a piece of the next
  // recording, which has the same number.
  await fs.mkdir(folder(session), { recursive: true });
  await fs.writeFile(join(folder(session), "4"), "x");
  assert.equal(await begin(), session);
  await piece(session, 0);
  assert.deepEqual((await meetings.meetingChunks(ada, meetingId, session)).received, { mixed: [0] });
  const finish = (n: number) => meetings.finishMeetingSession(ada, meetingId, { session: n, parts: { mixed: 1 }, durationMs: 1000, language: "de" });
  // Given up while the end was on its way: nothing to transcribe.
  const status = await atNext("stat", () => meetings.giveUpMeetingSession(ada, meetingId, { session }), () => finish(session));
  assert.deepEqual([status.status, status.sessions], ["new", []]);
  // The end sent twice: the second finds it done and changes nothing.
  session = await begin();
  await piece(session, 0);
  const calls = whisperCalls.length;
  const twice = await atNext("stat", async () => (await finish(session), await meetings.meetingJob(meetingId)), () => finish(session));
  await meetings.meetingJob(meetingId);
  assert.deepEqual([twice.status, whisperCalls.length - calls], ["done", 1]);
});

test("a recording that takes the place of an upload is not touched by it any more", async () => {
  const { pageId, meetingId } = await pageWithMeeting("Abgelöst");
  const begin = async () => (await meetings.startMeetingSession(ada, { meetingId, pageId, tracks: ["mixed"] })).session;
  const upload = await begin();
  const recording = await begin();
  await assert.rejects(() => meetings.storeMeetingChunk(ada, meetingId, { session: upload, track: "mixed", index: 7 }, new Uint8Array([1])), /nicht gefunden/);
  await assert.rejects(() => meetings.giveUpMeetingSession(ada, meetingId, { session: upload }), /nicht gefunden/);
  const { state, received } = await meetings.meetingChunks(ada, meetingId, recording);
  assert.deepEqual([state, received], ["recording", { mixed: [] }]);
});

test("an earlier recording processed again meanwhile goes on when an upload is given up", async () => {
  const { pageId, meetingId } = await pageWithMeeting("Nebenher");
  const { session } = await meetings.startMeetingSession(ada, { meetingId, pageId, tracks: ["mixed"] });
  await run("UPDATE meetings SET status='transcribing' WHERE id=?", meetingId);
  assert.equal((await meetings.giveUpMeetingSession(ada, meetingId, { session })).status, "transcribing");
});

test("storage quota: pieces beyond the workspace quota are refused", async () => {
  const { pageId, meetingId } = await pageWithMeeting("Quota");
  const started = await meetings.startMeetingSession(ada, { meetingId, pageId, tracks: ["me"] });
  await run("UPDATE workspaces SET quota_mb=? WHERE id=?", 1, wid);
  try {
    await assert.rejects(
      () => meetings.storeMeetingChunk(ada, meetingId, { session: started.session, track: "me", index: 0 }, new Uint8Array(1024 * 1024 + 10)),
      (e: { status: number }) => e.status === 413,
    );
  } finally {
    await run("UPDATE workspaces SET quota_mb=NULL WHERE id=?", wid);
  }
});

test("API tokens: only with the AI and transcription permission, and only while the administration allows it", async () => {
  const plain = await tokenFor(ada, "write");
  const withAi = await tokenFor(ada, "write", true);
  const readAi = await tokenFor(ada, "read", true);
  assert.equal(plain.apiAi, undefined);
  assert.equal(withAi.apiAi, true);
  const { pageId, meetingId } = await pageWithMeeting("Token");
  await assert.rejects(() => meetings.startMeetingSession(plain, { meetingId, pageId, tracks: ["me"] }), /KI und Transkription/);
  await assert.rejects(() => meetings.startMeetingSession(readAi, { meetingId, pageId, tracks: ["me"] }), /nur lesen/);
  assert.equal((await meetings.startMeetingSession(withAi, { meetingId, pageId, tracks: ["me"] })).session, 1);
  // The AI gate: tokens without the permission stay "api-token".
  assert.equal(((await resolveAi(plain, "summarize", { workspaceId: wid })) as { reason?: string }).reason, "api-token");
  assert.equal((await resolveAi(withAi, "summarize", { workspaceId: wid })).ok, true);
  await command(ada, { action: "admin.ai", settings: { tokens: false } });
  try {
    assert.equal(((await resolveAi(withAi, "summarize", { workspaceId: wid })) as { reason?: string }).reason, "api-token");
    await assert.rejects(() => meetings.createMeetingFromUpload(withAi, { pageId, transcript: "Ada: Hallo" }), /ausgeschaltet/);
  } finally {
    await command(ada, { action: "admin.ai", settings: { tokens: true } });
  }
  // Browser sessions are not affected.
  assert.equal((await resolveAi(ada, "summarize", { workspaceId: wid })).ok, true);
});

test("POST /api/meetings: a record in a meetings database with date, attendees, duration and status", async () => {
  const db = await createPage(wid, space, ada.id, "Besprechungen", "database");
  const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", db))!.fields);
  // The default "Status" (Nicht begonnen, In Arbeit, Erledigt) stays.
  const statusField = fields.find((f: { name: string }) => f.name === "Status");
  fields.push({ id: "when", name: "Datum", type: "date" }, { id: "who", name: "Teilnehmende", type: "person" }, { id: "len", name: "Dauer (Minuten)", type: "number" });
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), db);
  const token = await tokenFor(ada, "write", true);
  const created = await meetings.createMeetingFromUpload(token, {
    databaseId: db,
    title: "Kundentermin",
    date: "2026-11-10",
    attendees: ["Ben", "extern@example.org"],
    instructions: "customer",
    audio: { me: { data: new Uint8Array([1, 2]), mime: "audio/webm", name: "me.webm" }, others: { data: new Uint8Array([3, 4]), mime: "audio/webm", name: "others.webm" } },
  });
  assert.ok(created.rowId);
  assert.equal(created.statusUrl, `/api/meetings/${created.id}`);
  await meetings.meetingJob(created.id);
  const status = await meetings.meetingDetails(token, created.id);
  assert.equal(status.status, "done", String(status.error));
  assert.equal(status.title, "Kundentermin");
  const row = (await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", created.rowId))!;
  const cells = JSON.parse(row.cells);
  assert.equal(String(cells.when).slice(0, 10), "2026-11-10");
  assert.equal(cells.who, ben.id);
  assert.equal(cells.len, 1);
  assert.equal(cells[statusField.id], "Erledigt");
  assert.ok(Object.values(cells).includes("Kundentermin"));
  // Without a target or with both: refused.
  await assert.rejects(() => meetings.createMeetingFromUpload(token, { transcript: "x" }), /genau eine/);
});

test("a person property with several people gets every attendee who is a member (#895)", async () => {
  const db = await createPage(wid, space, ada.id, "Runden", "database");
  const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", db))!.fields);
  fields.push({ id: "who", name: "Teilnehmende", type: "person", multiPerson: true });
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), db);
  const token = await tokenFor(ada, "write", true);
  const created = await meetings.createMeetingFromUpload(token, {
    databaseId: db,
    title: "Runde",
    date: "2026-11-12",
    attendees: ["Ben", "extern@example.org", "Vic"],
    transcript: "Ada: Hallo",
  });
  await meetings.meetingJob(created.id);
  const cells = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", created.rowId))!.cells);
  assert.deepEqual(cells.who, [ben.id, vic.id]);
});

test("MCP: create_meeting_note only for tokens with the AI permission", async () => {
  const plain = await tokenFor(ada, "write");
  const withAi = await tokenFor(ada, "write", true);
  assert.equal(mcpToolNames(plain).includes("create_meeting_note"), false);
  assert.ok(mcpToolNames(withAi).includes("create_meeting_note"));
  const { pageId } = await pageWithMeeting("MCP");
  const call = async (user: Identity, args: Record<string, unknown>) =>
    (await handleMcpMessage(user, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_meeting_note", arguments: args } })) as unknown as {
      result: { content: { text: string }[]; isError?: boolean };
    };
  const refused = await call(plain, { pageId, transcript: "Ada: Hallo" });
  assert.equal(refused.result.isError, true);
  assert.match(refused.result.content[0].text, /AI and transcription/);
  const ok = await call(withAi, {
    pageId,
    title: "Aus dem Assistenten",
    transcript: "Ada: Ben, kannst du bis Freitag das Angebot an den Kunden schicken?\nBen: Ja, mache ich.",
  });
  assert.equal(ok.result.isError, undefined, ok.result.content[0].text);
  const created = JSON.parse(ok.result.content[0].text) as { id: string };
  await meetings.meetingJob(created.id);
  const status = await meetings.meetingDetails(withAi, created.id);
  assert.equal(status.status, "done", String(status.error));
  assert.deepEqual(status.transcript.map((s) => s.speaker), ["Ada", "Ben"]);
  assert.match(status.summary, /Angebot/);
});

test("Markdown export carries the meeting with chips and transcript", async () => {
  const { pageId } = await pageWithMeeting("Export");
  const { htmlToMarkdown } = await import("../lib/markdown");
  const html = (await docHtml(pageId)).replace(
    '<div data-meeting-part="transcript"></div>',
    '<div data-meeting-part="transcript"><p data-segment="1m0" data-start="65" data-speaker="Ada">Hallo</p></div>',
  ).replace('<div data-meeting-part="summary"><p></p></div>', '<div data-meeting-part="summary"><p>Punkt <sup data-meeting-cite="1m0" data-n="1">①</sup></p></div>');
  const markdown = htmlToMarkdown(html, { url: () => null, linked: () => null });
  assert.match(markdown, /### Export/);
  // An older chip with a number shows its segment's time.
  assert.match(markdown, /Punkt `01:05`/);
  assert.match(markdown, /`01:05` \*\*Ada:\*\* Hallo/);
});

test("guests read a meeting only on a page shared with them; private spaces stay private", async () => {
  const guest = await person("Gina");
  await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "viewer");
  await run("INSERT INTO workspace_guests VALUES(?,?)", wid, guest.id);
  const { pageId, meetingId } = await pageWithMeeting("Geteilt");
  await meetings.startMeetingSession(ada, { meetingId, pageId, tracks: ["me"] });
  await assert.rejects(() => meetings.meetingStatus(guest, meetingId), /Berechtigung|nicht gefunden/);
  await run("INSERT INTO grants(resource_id,user_id,role,resource_kind,workspace_id) VALUES(?,?,?,?,?)", pageId, guest.id, "viewer", "page", wid);
  assert.equal((await meetings.meetingStatus(guest, meetingId)).status, "recording");
  await assert.rejects(() => meetings.startMeetingSession(guest, { meetingId, pageId, tracks: ["me"] }), /Berechtigung/);
  // A meeting in Ada's private space: Ben, a member, sees nothing.
  const privateSpace = id();
  await run("INSERT INTO spaces(id,workspace_id,name,visibility,owner_id) VALUES(?,?,?,?,?)", privateSpace, wid, "Privat", "private", ada.id);
  const secret = await createPage(wid, privateSpace, ada.id, "Personalgespräch");
  const secretMeeting = id();
  const html = meetingHtml({ meetingId: secretMeeting, title: "1:1" });
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), secret);
  await meetings.startMeetingSession(ada, { meetingId: secretMeeting, pageId: secret, tracks: ["me"] });
  await assert.rejects(() => meetings.meetingStatus(ben, secretMeeting), /Berechtigung|nicht gefunden/);
});

// ---- #225 and the #199 follow-up: the pipeline ----

test("a failed track: the error for people, its cause for administrators, the finished track is not transcribed again", async () => {
  const { pageId, meetingId } = await pageWithMeeting("Teilweise");
  fakeWhisper.failOthers = 1;
  const before = whisperCalls.length;
  await record(ada, pageId, meetingId, ["me", "others"]);
  const failed = await meetings.meetingStatus(ada, meetingId);
  assert.equal(failed.status, "failed");
  assert.equal(failed.error, "Transkription fehlgeschlagen (500).");
  assert.equal(failed.errorDetail, "HTTP 500: CUDA out of memory");
  // Ben edits the page but administers nothing: no detail.
  assert.equal((await meetings.meetingStatus(ben, meetingId)).errorDetail, null);
  assert.deepEqual(whisperCalls.slice(before).map((n) => n.replace(/^besprechung-\d+-/, "")), ["me.webm", "others.webm"]);
  await meetings.retryMeeting(ada, meetingId, "de");
  await meetings.meetingJob(meetingId);
  const done = await meetings.meetingDetails(ada, meetingId);
  assert.equal(done.status, "done", String(done.error));
  assert.equal(done.errorDetail, null);
  // Only the call track again; the microphone's transcript was kept.
  assert.deepEqual(whisperCalls.slice(before).map((n) => n.replace(/^besprechung-\d+-/, "")), ["me.webm", "others.webm", "others.webm"]);
  assert.deepEqual(done.transcript.map((s) => `${s.speaker}@${s.start}`), ["Ada@2", "Andere@10", "Andere@40", "Ada@60"]);
});

test("while it is transcribed the status says since when and on how much audio, and the share of a recording sent in parts", async () => {
  const { pageId, meetingId } = await pageWithMeeting("Fortschritt");
  const seen: { share: number | null; elapsedMs: number; audioMs: number }[] = [];
  fakeWhisper.asked = async () => void seen.push((await meetings.meetingStatus(ben, meetingId)).progress!);
  const limit = process.env.WHISPER_UPLOAD_MAX_MB;
  try {
    await record(ada, pageId, meetingId, ["me", "others"], { durationMs: 62 * 60_000 });
    // One request per track: no share, nothing made up.
    assert.deepEqual(seen.map((p) => [p.share, p.audioMs]), [[null, 62 * 60_000], [null, 62 * 60_000]]);
    assert.ok(seen.every((p) => p.elapsedMs >= 0 && p.elapsedMs < 60_000));
    assert.equal((await meetings.meetingStatus(ada, meetingId)).progress, null);
    assert.doesNotMatch((await one<{ sessions: string }>("SELECT sessions FROM meetings WHERE id=?", meetingId))!.sessions, /"work"/);

    // 10 s of WAV: 320 KB in parts of about 88 KB.
    seen.length = 0;
    process.env.WHISPER_UPLOAD_MAX_MB = "0.15";
    const wav = Buffer.alloc(44 + 320_000);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(36 + 320_000, 4);
    wav.write("WAVEfmt ", 8);
    for (const [at, value] of [[16, 16], [24, 16_000], [28, 32_000]]) wav.writeUInt32LE(value, at);
    for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) wav.writeUInt16LE(value, at);
    wav.write("data", 36);
    wav.writeUInt32LE(320_000, 40);
    const started = await meetings.startMeetingSession(ada, { meetingId, pageId, tracks: ["mixed"], mime: "audio/wav" });
    await meetings.storeMeetingChunk(ada, meetingId, { session: started.session, track: "mixed", index: 0 }, new Uint8Array(wav));
    await meetings.finishMeetingSession(ada, meetingId, { session: started.session, parts: { mixed: 1 }, durationMs: 10_000, language: "de" });
    await meetings.meetingJob(meetingId);
    assert.ok(seen.length >= 3, String(seen.length));
    assert.deepEqual(seen.map((p) => p.share), seen.map((_, i) => i / seen.length));
  } finally {
    fakeWhisper.asked = async () => {};
    if (limit === undefined) delete process.env.WHISPER_UPLOAD_MAX_MB;
    else process.env.WHISPER_UPLOAD_MAX_MB = limit;
  }
});

test("the workspace glossary goes to the speech recognition; owners change it", async () => {
  await meetings.saveMeetingSettings(ada, wid, { glossary: "Flowplan\nOKR, Ada Lovelace" });
  try {
    assert.equal((await meetings.readMeetingSettings(ben, wid)).glossary, "Flowplan\nOKR, Ada Lovelace");
    await assert.rejects(() => meetings.saveMeetingSettings(ben, wid, { glossary: "" }), /Berechtigung/);
    const { pageId, meetingId } = await pageWithMeeting("Glossar");
    const before = whisperPrompts.length;
    await record(ada, pageId, meetingId, ["mixed"], { durationMs: 20_000 });
    assert.deepEqual(whisperPrompts.slice(before), ["Flowplan, OKR, Ada Lovelace"]);
  } finally {
    await meetings.saveMeetingSettings(ada, wid, { glossary: "" });
  }
});

test("the workspace's meeting languages: validated, and they choose the summary's language and the recogniser's hint (#778)", async () => {
  const fixed = process.env.WHISPER_LANGUAGE;
  delete process.env.WHISPER_LANGUAGE;
  try {
    // Validation: only MEETING_LANGUAGES, in their order, once each; owners only.
    assert.deepEqual((await meetings.readMeetingSettings(ben, wid)).languages, []);
    await assert.rejects(() => meetings.saveMeetingSettings(ada, wid, { languages: ["es", "xx"] }));
    await assert.rejects(() => meetings.saveMeetingSettings(ada, wid, { languages: "es" }));
    await assert.rejects(() => meetings.saveMeetingSettings(ben, wid, { languages: ["es"] }), /Berechtigung/);
    assert.deepEqual((await meetings.saveMeetingSettings(ada, wid, { languages: ["fr", "es", "en", "es"] })).languages, ["en", "fr", "es"]);
    // A stored code that is no longer offered is dropped, the rest stays.
    await run("UPDATE workspaces SET meeting_settings=? WHERE id=?", JSON.stringify({ retention: "delete", glossary: "Flowplan", languages: ["es", "xx"] }), wid);
    assert.deepEqual(await meetings.meetingSettings(wid).then((s) => [s.languages, s.glossary]), [["es"], "Flowplan"]);
    await meetings.saveMeetingSettings(ada, wid, { glossary: "" });

    // Several: detected among them – the German transcript is none of
    // them, the block's German neither, so the first of them.
    await meetings.saveMeetingSettings(ada, wid, { languages: ["fr", "en"] });
    let { pageId, meetingId } = await pageWithMeeting("Sprachen");
    let chats = mock.chats.length;
    let calls = whisperLanguages.length;
    await record(ada, pageId, meetingId, ["me", "others"]);
    assert.match(mock.chats[chats].system, /Write in English\./);
    assert.deepEqual(whisperLanguages.slice(calls), ["de", "de"], "several languages give the recogniser no hint");
    assert.match(await docHtml(pageId), /Action items/);

    // One: always that one, whatever the transcript says, and the recogniser is told it.
    await meetings.saveMeetingSettings(ada, wid, { languages: ["es"] });
    ({ pageId, meetingId } = await pageWithMeeting("Español"));
    chats = mock.chats.length;
    calls = whisperLanguages.length;
    await record(ada, pageId, meetingId, ["me", "others"]);
    assert.match(mock.chats[chats].system, /Write in Spanish\./);
    assert.deepEqual(whisperLanguages.slice(calls), ["es", "es"]);
    const html = await docHtml(pageId);
    assert.match(html, /Acciones/);
    assert.doesNotMatch(html, /Ações|Aufgaben/);
    chats = mock.chats.length;
    await meetings.regenerateSummary(ada, meetingId, { language: "de" });
    assert.match(mock.chats[chats].system, /Write in Spanish\./);

    // The instance's WHISPER_LANGUAGE goes first for the recogniser.
    process.env.WHISPER_LANGUAGE = "pt";
    assert.equal((await meetings.readMeetingSettings(ada, wid)).transcriptionLanguageFixed, true);
    ({ pageId, meetingId } = await pageWithMeeting("Fest"));
    calls = whisperLanguages.length;
    chats = mock.chats.length;
    await record(ada, pageId, meetingId, ["mixed"], { durationMs: 70_000 });
    assert.deepEqual(whisperLanguages.slice(calls), ["pt"]);
    assert.match(mock.chats[chats].system, /Write in Spanish\./);
    delete process.env.WHISPER_LANGUAGE;

    // None: today's behaviour – the transcript's language among all.
    await meetings.saveMeetingSettings(ada, wid, { languages: [] });
    ({ pageId, meetingId } = await pageWithMeeting("Alle"));
    chats = mock.chats.length;
    await record(ada, pageId, meetingId, ["me", "others"]);
    assert.match(mock.chats[chats].system, /Write in German\./);
  } finally {
    await meetings.saveMeetingSettings(ada, wid, { languages: [] });
    if (fixed === undefined) delete process.env.WHISPER_LANGUAGE;
    else process.env.WHISPER_LANGUAGE = fixed;
  }
});

test("made-up lines are marked in the transcript and left out of the summary", async () => {
  fakeWhisper.mixedExtra = [
    { start: 30, end: 40, text: "Wir haben beschlossen, das Budget gleich zu lassen." },
    { start: 50, end: 52, text: "Untertitel im Auftrag des ZDF, 2021" },
    { start: 80, end: 82, text: "Vielen Dank." },
  ];
  try {
    const { pageId, meetingId } = await pageWithMeeting("Halluzination");
    const chats = mock.chats.length;
    await record(ada, pageId, meetingId, ["mixed"], { durationMs: 90_000 });
    const status = await meetings.meetingDetails(ada, meetingId);
    assert.equal(status.status, "done", String(status.error));
    assert.deepEqual(
      status.transcript.map((s) => [s.text, s.hallucination]),
      [
        ["Kurze Notiz ohne viel Inhalt.", false],
        ["Wir haben beschlossen, das Budget gleich zu lassen.", false],
        ["Untertitel im Auftrag des ZDF, 2021", true],
        ["Vielen Dank.", true],
      ],
    );
    assert.match(await docHtml(pageId), /data-hallucination="1"/);
    const prompt = mock.chats.slice(chats).find((c) => c.system.includes("You write the notes"))!;
    assert.match(prompt.prompt, /S2 \[00:30\] Wir haben beschlossen/);
    assert.doesNotMatch(prompt.prompt, /ZDF|Vielen Dank/);
  } finally {
    fakeWhisper.mixedExtra = [];
  }
});

// The fixture's five 1-second pieces of a real Chromium MediaRecorder file.
const piece = (i: number) => new Uint8Array(readFileSync(new URL(`./fixtures/mediarecorder/chunk${i}`, import.meta.url)));

test("transcribing while recording: windows as the pieces come, the overlap once, only the last window at the end", async () => {
  const { pageId, meetingId } = await pageWithMeeting("Live");
  const started = await meetings.startMeetingSession(ada, { meetingId, pageId, tracks: ["me"], mime: "audio/webm", live: true });
  const before = whisperCalls.length;
  for (let index = 0; index < 5; index++) {
    await meetings.storeMeetingChunk(ada, meetingId, { session: started.session, track: "me", index }, piece(index));
    await meetings.meetingLiveJob(meetingId);
  }
  const live = whisperCalls.length - before;
  assert.equal(live, 5);
  await meetings.finishMeetingSession(ada, meetingId, { session: started.session, parts: { me: 5 }, durationMs: 4_600, language: "de" });
  await meetings.meetingJob(meetingId);
  const status = await meetings.meetingDetails(ada, meetingId);
  assert.equal(status.status, "done", String(status.error));
  // One more window at the end, never the whole track.
  assert.deepEqual(
    whisperCalls.slice(before).map((n) => n.replace(/^besprechung-\d+-/, "")),
    Array(6).fill("me-live.webm"),
  );
  assert.deepEqual(
    status.transcript.map((s) => s.text),
    liveScript.map((s) => s.text),
  );
  for (const [i, s] of status.transcript.entries()) assert.ok(Math.abs(s.start - liveScript[i].start) < 0.2, `${s.text} at ${s.start}`);
});

test("the own microphone recognised on the recording device: its words count, the server hears only the call (#1481)", async () => {
  const { pageId, meetingId } = await pageWithMeeting("Gerät");
  const rec = async (transcripts?: unknown, device: unknown = ["me"]) => {
    const started = await meetings.startMeetingSession(ada, { meetingId, pageId, tracks: ["me", "others"], mime: "audio/webm", device });
    for (const track of ["me", "others"] as const)
      for (let index = 0; index < 2; index++) await meetings.storeMeetingChunk(ada, meetingId, { session: started.session, track, index }, new Uint8Array([1, 2, 3, index]));
    whisperCalls.length = 0;
    await meetings.finishMeetingSession(ada, meetingId, { session: started.session, parts: { me: 2, others: 2 }, durationMs: 70_000, language: "de", ...(transcripts ? { transcripts } : {}) });
    await meetings.meetingJob(meetingId);
    return whisperCalls.map((name) => /-(me|others)\./.exec(name)?.[1]);
  };
  const said = { me: [{ start: 60, end: 900, text: " Auf dem Gerät erkannt. " }] };
  assert.deepEqual(await rec(said), ["others"]);
  const kept = JSON.stringify(await meetings.meetingStatus(ada, meetingId, { content: true }));
  assert.match(kept, /"Auf dem Gerät erkannt\."/);
  assert.ok(!/"end":900/.test(kept), "no time beyond the recording");
  // The device failed, or never said it would: the server hears both.
  assert.deepEqual((await rec()).sort(), ["me", "others"]);
  assert.deepEqual((await rec(said, [])).sort(), ["me", "others"]);
  // Only the own microphone, and in bounds.
  await assert.rejects(() => meetings.startMeetingSession(ada, { meetingId, pageId, tracks: ["me", "others"], mime: "audio/webm", device: ["others"] }));
});

test("transcribing while recording falls back to the whole track: no WebM, or the live service failing", async () => {
  // Pieces that are no WebM: live gives up, the end transcribes the track.
  const { pageId, meetingId } = await pageWithMeeting("Kein WebM");
  const started = await meetings.startMeetingSession(ada, { meetingId, pageId, tracks: ["me"], mime: "audio/webm", live: true });
  const before = whisperCalls.length;
  for (let index = 0; index < 2; index++) {
    await meetings.storeMeetingChunk(ada, meetingId, { session: started.session, track: "me", index }, new Uint8Array([1, 2, 3, index]));
    await meetings.meetingLiveJob(meetingId);
  }
  await meetings.finishMeetingSession(ada, meetingId, { session: started.session, parts: { me: 2 }, durationMs: 70_000, language: "de" });
  await meetings.meetingJob(meetingId);
  assert.equal((await meetings.meetingStatus(ada, meetingId, { content: true })).status, "done");
  assert.deepEqual(whisperCalls.slice(before), ["besprechung-1-me.webm"]);
  // Real pieces, but the service fails for every window.
  fakeWhisper.failLive = true;
  try {
    const second = await pageWithMeeting("Dienst weg");
    const s = await meetings.startMeetingSession(ada, { meetingId: second.meetingId, pageId: second.pageId, tracks: ["me"], mime: "audio/webm", live: true });
    for (let index = 0; index < 5; index++) {
      await meetings.storeMeetingChunk(ada, second.meetingId, { session: s.session, track: "me", index }, piece(index));
      await meetings.meetingLiveJob(second.meetingId);
    }
    const mark = whisperCalls.length;
    await meetings.finishMeetingSession(ada, second.meetingId, { session: s.session, parts: { me: 5 }, durationMs: 70_000, language: "de" });
    await meetings.meetingJob(second.meetingId);
    const status = await meetings.meetingDetails(ada, second.meetingId);
    assert.equal(status.status, "done", String(status.error));
    assert.ok(whisperCalls.slice(mark).includes("besprechung-1-me.webm"));
    assert.equal(status.transcript.length, 3);
  } finally {
    fakeWhisper.failLive = false;
  }
});

test("transcribing kept audio again: corrected passages stay unless forced, the summary is written anew", async () => {
  await meetings.saveMeetingSettings(ada, wid, { retention: "keep" });
  try {
    const { pageId, meetingId } = await pageWithMeeting("Nochmal");
    await record(ada, pageId, meetingId, ["me", "others"]);
    assert.equal((await meetings.meetingStatus(ada, meetingId, { content: true })).audio.length, 2);
    // Ada corrects a passage in the editor (the text no longer matches its fingerprint).
    const html = (await docHtml(pageId)).replace("Ja, das mache ich bis Freitag.", "Ja, das mache ich bis Donnerstag.");
    await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
    assert.deepEqual((await meetings.meetingDetails(ada, meetingId)).transcript.filter((s) => s.edited).map((s) => s.text), ["Ja, das mache ich bis Donnerstag."]);
    const check = await meetings.retranscribeMeeting(ada, meetingId, { dryRun: true });
    assert.equal(check.edited, 1);
    assert.equal(check.started, false);
    await assert.rejects(() => meetings.retranscribeMeeting(vic, meetingId, {}), /Berechtigung/);
    const calls = whisperCalls.length,
      chats = mock.chats.length;
    const started = await meetings.retranscribeMeeting(ada, meetingId, {});
    assert.equal(started.started, true);
    assert.equal(started.keepsEdited, true);
    await meetings.meetingJob(meetingId);
    const kept = await meetings.meetingDetails(ada, meetingId);
    assert.equal(kept.status, "done", String(kept.error));
    assert.equal(whisperCalls.length - calls, 2);
    assert.ok(mock.chats.slice(chats).some((c) => c.system.includes("You write the notes")));
    const texts = kept.transcript.map((s) => s.text);
    assert.ok(texts.includes("Ja, das mache ich bis Donnerstag."));
    assert.ok(!texts.includes("Ja, das mache ich bis Freitag."));
    assert.equal(new Set(kept.transcript.map((s) => s.id)).size, kept.transcript.length);
    // The audio is not kept a second time.
    assert.equal(kept.audio.length, 2);
    assert.equal((await all("SELECT id FROM files WHERE page_id=?", pageId)).length, 2);
    // force: the corrections are replaced.
    await meetings.retranscribeMeeting(ada, meetingId, { force: true });
    await meetings.meetingJob(meetingId);
    const forced = (await meetings.meetingDetails(ada, meetingId)).transcript.map((s) => s.text);
    assert.ok(forced.includes("Ja, das mache ich bis Freitag."));
    assert.ok(!forced.includes("Ja, das mache ich bis Donnerstag."));
  } finally {
    await meetings.saveMeetingSettings(ada, wid, { retention: "delete" });
  }
  // Without kept audio there is nothing to transcribe again.
  const { pageId, meetingId } = await pageWithMeeting("Ohne Audio");
  await record(ada, pageId, meetingId, ["mixed"], { durationMs: 20_000 });
  await assert.rejects(() => meetings.retranscribeMeeting(ada, meetingId, {}), /kein Audio mehr/);
});

test("transcription limits (#817): live only where allowed, the longest recording, minutes used up", async () => {
  const { setUserLimits } = await import("../lib/user-limits");
  const quota = await import("../lib/transcription-quota");
  await setUserLimits(ben.id, { liveTranscription: false, recordingMaxMinutes: 1 });
  const { pageId, meetingId } = await pageWithMeeting("Grenzen");
  const started = await meetings.startMeetingSession(ben, { meetingId, pageId, tracks: ["me"], live: true });
  assert.equal(started.live, false);
  assert.equal(started.maxMs, 60_000);
  // Pieces beyond the longest recording (30 s each, one piece of slack) are refused.
  for (let index = 0; index < 4; index++) await meetings.storeMeetingChunk(ben, meetingId, { session: started.session, track: "me", index }, new Uint8Array([1, index]));
  await assert.rejects(
    () => meetings.storeMeetingChunk(ben, meetingId, { session: started.session, track: "me", index: 4 }, new Uint8Array([1])),
    (e: Error & { status?: number }) => e.status === 413 && /höchstens 1 Minute je/.test(e.message),
  );
  await assert.rejects(() => meetings.finishMeetingSession(ben, meetingId, { session: started.session, parts: { me: 4 }, durationMs: 120_000 }), /höchstens 1 Minute je/);
  // The meeting block shows the reader's minutes.
  assert.equal(((await meetings.readMeetingSettings(ben, wid)) as { transcriptionQuota?: { recordingMaxSeconds: number } }).transcriptionQuota?.recordingMaxSeconds, 60);
  // Minutes used up: no new recording.
  await setUserLimits(ben.id, { transcriptionMinutes: 1 });
  await quota.settleTranscription(await quota.reserveTranscription(ben, 60, 60_000), 60);
  const next = await pageWithMeeting("Aufgebraucht");
  await assert.rejects(() => meetings.startMeetingSession(ben, { meetingId: next.meetingId, pageId: next.pageId, tracks: ["me"] }), (e: Error & { status?: number }) => e.status === 429);
  await setUserLimits(ben.id, {});
});
