// The app widgets' server part of #1158: the administrators' cockpit, unread
// chats, the next call, "on this day" and today's task progress – each with
// the permission, PIN and end-to-end encryption rules of the other widgets.
import { createdResult } from "./helpers/created-result";
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, View } from "../modules/shared/types";
import type { JsonValue } from "../modules/shared/json-value";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-widgets-1158-"));
process.env.APP_URL = "https://flowplan.example.test";
delete process.env.MEETING_HOSTS;
const { id, run } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { withContentLocale } = await import("../modules/platform/content-locale");
const W = await import("../modules/mobile/mobile-widgets");

const NOW = Date.now();
const TODAY = new Date(NOW).toISOString().slice(0, 10);
const DAY = 86_400_000;
const day = (offset: number) => new Date(Date.parse(`${TODAY}T12:00:00Z`) + offset * DAY).toISOString().slice(0, 10);
const yearsAgo = (n: number) => `${Number(TODAY.slice(0, 4)) - n}${TODAY.slice(4)}`;
const at = (ms: number) => new Date(ms).toISOString().slice(0, 16);

async function account(name: string, groups: string[] = []) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups, isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
}
const cockpitData = z.looseObject({ state: z.string(), series: z.array(z.number()), backup: z.looseObject({ enabled: z.boolean() }), quota: z.looseObject({ workspaces: z.number() }), server: z.looseObject({}), restarts: z.looseObject({}) });
const chatData = z.looseObject({ items: z.array(z.looseObject({ id: z.string(), preview: z.string().nullable() })) });
const callData = z.looseObject({ next: z.looseObject({ url: z.string(), start: z.string() }).nullable(), after: z.looseObject({}).nullable() });
const onthisdayData = z.looseObject({ items: z.array(z.looseObject({ kind: z.string(), yearsAgo: z.number(), url: z.string() })) });
const progressData = z.looseObject({});
const widgetResult = z.looseObject({ ok: z.boolean(), status: z.number().optional(), error: z.string().optional(), theme: z.looseObject({}) });
async function widgets(user: Identity, list: { kind: string; config?: Record<string, JsonValue | undefined> }[]) {
  return z.array(widgetResult).parse((await withContentLocale("en", async () => await W.widgetsData(user, { today: TODAY, zone: "UTC", widgets: list }, NOW))).widgets);
}
const one_ = async <S extends z.ZodType>(user: Identity, kind: string, schema: S, config: Record<string, JsonValue | undefined> = {}) => {
  const [result] = await widgets(user, [{ kind, config }]);
  assert.equal(result.ok, true, `${kind}: ${result.error}`);
  return schema.parse(result.data);
};
const act = async (user: Identity, input: Record<string, JsonValue | undefined>) => await command(user, input);
const bytes = <Value,>(value: Value) => Buffer.byteLength(JSON.stringify(value));

const owner = await account("w58-owner"),
  editor = await account("w58-editor"),
  stranger = await account("w58-stranger"),
  admin = await account("w58-admin", ["flowplan-admins"]);
const wid = await createWorkspace(owner.id, "SecretCorp Workspace");
const sid = (await bootstrap(owner, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const elsewhere = await createWorkspace(stranger.id, "Elsewhere");

test("kinds: the five new kinds come last; options for each", async () => {
  assert.deepEqual(W.widgetKinds.slice(-5), ["cockpit", "chat", "call", "onthisday", "progress"]);
  assert.equal(z.looseObject({ max: z.number() }).parse(await W.widgetOptions(owner, "chat")).max, 10);
  assert.deepEqual(z.looseObject({ include: z.array(z.looseObject({ id: z.string() })) }).parse(await W.widgetOptions(owner, "onthisday")).include.map((i) => i.id), ["both", "journal", "pages"]);
  assert.ok(Array.isArray(z.looseObject({ calendars: z.array(z.unknown()) }).parse(await W.widgetOptions(owner, "call")).calendars));
  assert.equal(z.looseObject({ kind: z.string() }).parse(await W.widgetOptions(owner, "progress")).kind, "progress");
  assert.equal((await widgets(owner, [{ kind: "chat", config: { max: 11 } }]))[0].status, 400);
  assert.equal((await widgets(owner, [{ kind: "onthisday", config: { include: "everything" } }]))[0].status, 400);
});

test("cockpit: administrators only, decided on every refresh; numbers and codes, never names", async () => {
  const refused = (await widgets(owner, [{ kind: "cockpit" }]))[0];
  assert.equal(refused.ok, false);
  assert.equal(refused.status, 403);
  assert.equal(z.looseObject({ available: z.boolean() }).parse(await W.widgetOptions(owner, "cockpit")).available, false);
  assert.equal(z.looseObject({ available: z.boolean() }).parse(await W.widgetOptions(admin, "cockpit")).available, true);
  // Something with names to leave out: a security incident, an open report.
  await run("INSERT INTO security_incidents(id,rule,key,severity,actor_id,first_at,last_at) VALUES(?,?,?,?,?,?,?)", id(), "probe", "k", "warn", owner.id, NOW, NOW);
  await run("INSERT INTO security_events(at,kind,severity,actor_id,subject) VALUES(?,?,?,?,?)", NOW - 60_000, "login.failure", "warn", owner.id, "w58-owner@example.test");

  const data = await one_(admin, "cockpit", cockpitData);
  for (const key of ["state", "problems", "notices", "metrics", "activeNow", "signinsToday", "requestsPerMinute", "errorRate", "errorsHour", "series", "disk", "database", "uploads", "s3", "backup", "quota", "version", "update", "mail", "push", "ai", "security", "server", "restarts"])
    assert.ok(key in data, key);
  assert.ok(["ok", "notice", "problem"].includes(data.state));
  assert.ok(Array.isArray(data.series) && data.series.length <= 24 && data.series.every((n: number) => Number.isFinite(n)));
  if (!data.metrics) assert.deepEqual([data.activeNow, data.series.length], [null, 0]);
  assert.ok(Number.isFinite(data.database));
  assert.ok([true, false].includes(data.backup.enabled));
  assert.deepEqual(Object.keys(data.quota).sort(), ["nearlyFull", "share", "workspaces"]);
  assert.ok(data.quota.workspaces >= 2);
  assert.deepEqual(data.security, { failedSignins: 1, openIncidents: 1, reports: 0 });
  assert.deepEqual(Object.keys(data.server).sort(), ["cpu", "memory"]);
  assert.deepEqual(Object.keys(data.restarts).sort(), ["crashes", "total"]);
  assert.equal(data.s3, null);
  assert.ok(bytes(data) <= W.MAX_WIDGET_BYTES);
  const text = JSON.stringify(data);
  for (const name of ["SecretCorp", "Elsewhere", "w58-", "@example.test"]) assert.ok(!text.includes(name), name);
  // Leaving the admin group ends it on the next refresh.
  assert.equal((await widgets({ ...admin, groups: [] }, [{ kind: "cockpit" }]))[0].status, 403);
});

test("chat: conversations with unread messages that notify, newest first; no preview end-to-end encrypted", async () => {
  await act(owner, { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
  const { listChannels } = await import("../modules/chat/chat");
  const general = (await listChannels(owner, wid)).channels.find((c) => c.general)!;
  const dm = z.string().parse(createdResult(await act(editor, { action: "chat.dm.open", workspaceId: wid, userIds: [owner.id] })).id);
  const send = async (as: Identity, channelId: string, input: Record<string, JsonValue | undefined>) => await act(as, { action: "chat.send", channelId, ...input });
  // A channel message without a mention does not notify ("mentions" level).
  await send(editor, general.id, { text: "Lunch anyone?" });
  await send(editor, general.id, { text: `Hey <@${owner.id}>, look at this` });
  await send(editor, dm, { text: "First" });
  await send(editor, dm, { text: `Second ${"long ".repeat(60)}` });
  // An end-to-end encrypted space's channel: ciphertext only.
  const vault = createdResult(await act(owner, { action: "space.create", workspaceId: wid, name: "Vault" })).id;
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  const secret = (await listChannels(editor, wid)).channels.find((c) => c.general && c.spaceId === vault)!;
  await send(editor, secret.id, { cipher: JSON.stringify({ v: 1, d: Buffer.from("geheim").toString("base64") }), mentions: [owner.id] });

  const data = await one_(owner, "chat", chatData);
  assert.equal(data.title, "Chat");
  assert.equal(data.unread, 1 + 2 + 1);
  assert.deepEqual(data.items.map((i: { id: string }) => i.id), [secret.id, dm, general.id]);
  const [enc, direct, channel] = data.items;
  assert.equal(enc.preview, null);
  assert.equal(enc.encrypted, true);
  assert.equal(enc.unread, 1);
  assert.equal(direct.title, "w58-editor");
  assert.equal(direct.sender, "w58-editor");
  assert.equal(direct.unread, 2);
  assert.ok(direct.preview && direct.preview.startsWith("Second") && [...direct.preview].length <= 120);
  assert.equal(direct.url, `/#chat/${dm}`);
  assert.equal(channel.title, "General");
  assert.equal(channel.unread, 1);
  assert.equal(channel.preview, "Hey @w58-owner, look at this");
  assert.ok(Number.isFinite(channel.at));
  assert.ok(bytes(data) <= W.MAX_WIDGET_BYTES);
  // max, muted and read conversations.
  assert.equal((await one_(owner, "chat", chatData, { max: 1 })).items.length, 1);
  await act(owner, { action: "chat.notify", channelId: secret.id, level: "muted" });
  await act(owner, { action: "chat.read", channelId: dm, seq: 99 });
  const after = await one_(owner, "chat", chatData);
  assert.deepEqual(after.items.map((i: { id: string }) => i.id), [general.id]);
  // Someone outside the workspace sees none of it.
  assert.deepEqual((await one_(stranger, "chat", chatData)).items, []);
});

test("call: the next appointment with a join link or Flowplan meeting within 7 days", async () => {
  const fields: Field[] = [
    { id: "title", name: "Title", type: "text" },
    { id: "when", name: "When", type: "date" },
    { id: "until", name: "Until", type: "date" },
    { id: "link", name: "Link", type: "url" },
  ];
  const views: View[] = [{ id: "cal", name: "Calendar", type: "calendar", filters: [], sorts: [], dateField: "when", endDateField: "until" } satisfies View];
  const cal = z.string().parse((createdResult(await act(owner, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title: "Calendar" })).id));
  const current = await database(cal);
  await act(owner, { action: "database.update", pageId: cal, version: current.version, fields, views });
  const row = async (cells: Record<string, JsonValue | undefined>) => await act(owner, { action: "row.create", pageId: cal, cells });
  await row({ title: "Lunch", when: at(NOW + 30 * 60_000), until: at(NOW + 90 * 60_000) });
  await row({ title: "Over", when: at(NOW - 3 * 3_600_000), until: at(NOW - 2 * 3_600_000), link: "https://zoom.us/j/1" });
  await row({ title: "Standup", when: at(NOW + 2 * 3_600_000), until: at(NOW + 3 * 3_600_000), link: "https://zoom.us/j/555" });
  await row({ title: "Review", when: at(NOW + 4 * 3_600_000), until: at(NOW + 5 * 3_600_000), link: "https://meet.google.com/abc-defg-hij" });
  await row({ title: "Next month", when: at(NOW + 20 * DAY), until: at(NOW + 20 * DAY + 3_600_000), link: "https://zoom.us/j/9" });
  const sources = [{ pageId: cal, viewId: "cal" }];

  const data = await one_(owner, "call", callData, { sources });
  assert.equal(data.title, "Next call");
  assert.ok(data.next && data.after);
  assert.equal(data.next.title, "Standup");
  assert.equal(data.next.joinUrl, "https://zoom.us/j/555");
  assert.ok(data.next.url.includes(cal));
  assert.equal(Date.parse(data.next.start) > NOW, true);
  assert.deepEqual(Object.keys(data.after).sort(), ["start", "title"]);
  assert.equal(data.after.title, "Review");

  // A Flowplan meeting with a call comes first when it is sooner.
  await act(owner, { action: "workspace.modules", workspaceId: wid, turnOn: ["scheduling", "calls"] });
  const start = new Date(NOW + 60 * 60_000);
  const local = `${start.toISOString().slice(0, 16)}`;
  const meeting = createdResult(await act(owner, { action: "scheduling.create", workspaceId: wid, title: "Planning", start: local, timeZone: "UTC", duration: 30 }));
  const withMeeting = await one_(owner, "call", callData, { sources });
  assert.ok(withMeeting.next && withMeeting.after);
  assert.equal(withMeeting.next.title, "Planning");
  assert.equal(withMeeting.next.joinUrl, `https://flowplan.example.test/#meeting/${meeting.id}`);
  assert.equal(withMeeting.next.url, `/#meeting/${meeting.id}`);
  assert.equal(withMeeting.after.title, "Standup");
  // A moderator who is not invited (an editor of the workspace) does not get it.
  assert.equal((await one_(editor, "call", callData, { sources })).next?.title, "Standup");
  // Nothing for someone who reads neither.
  assert.deepEqual(await one_(stranger, "call", callData), { title: "Next call", next: null, after: null });
});

test("onthisday: journal days and pages of earlier years, readable only", async () => {
  const doc = async (workspaceId: string, spaceId: string, by: Identity, title: string, created: string, html: string | null) => {
    const pageId = await createPage(workspaceId, spaceId, by.id, title, "document");
    await run("UPDATE pages SET created_at=? WHERE id=?", `${created} 09:00:00`, pageId);
    // An encrypted space's document holds no plaintext (the database refuses it).
    if (html !== null) await run("INSERT INTO documents(page_id,html) VALUES(?,?) ON CONFLICT(page_id) DO UPDATE SET html=excluded.html", pageId, html);
    return pageId;
  };
  const journal = await createPage(wid, sid, owner.id, "Diary", "journal");
  const entry = await createPage(wid, sid, owner.id, "", "document");
  await run("UPDATE pages SET parent_id=?,journal_date=? WHERE id=?", journal, yearsAgo(1), entry);
  await run("INSERT INTO documents(page_id,html) VALUES(?,?) ON CONFLICT(page_id) DO UPDATE SET html=excluded.html", entry, "<p>Went to the lake.</p>");
  const old = await doc(wid, sid, owner, "Old plan", yearsAgo(2), "<p>Plan for the year</p>");
  await doc(wid, sid, owner, "Not a chosen year", yearsAgo(3), "<p>x</p>");
  // Behind a protection, in an encrypted space, someone else's workspace: nothing.
  const guarded = await doc(wid, sid, owner, "Guarded", yearsAgo(1), "<p>secret</p>");
  await run("UPDATE pages SET protected_at=? WHERE id=?", "2020-01-01 00:00:00", guarded);
  const vault = createdResult(await act(owner, { action: "space.create", workspaceId: wid, name: "Vault 2" })).id;
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  await doc(wid, vault, owner, "Encrypted", yearsAgo(1), null);
  const strangerSpace = (await bootstrap(stranger, elsewhere)).spaces[0].id;
  await doc(elsewhere, strangerSpace, stranger, "Theirs", yearsAgo(1), "<p>theirs</p>");

  const data = await one_(owner, "onthisday", onthisdayData);
  assert.equal(data.date, TODAY.slice(5));
  assert.deepEqual(
    data.items.map((i: { kind: string; yearsAgo: number }) => [i.kind, i.yearsAgo]),
    [
      ["journal", 1],
      ["page", 2],
    ],
  );
  assert.equal(data.items[0].excerpt, "Went to the lake.");
  assert.equal(data.items[0].title, yearsAgo(1));
  assert.equal(data.items[1].title, "Old plan");
  assert.equal(data.items[1].excerpt, "Plan for the year");
  assert.ok(data.items[1].url.includes(old));
  const text = JSON.stringify(data);
  for (const word of ["Guarded", "Encrypted", "Theirs", "secret", "theirs"]) assert.ok(!text.includes(word), word);
  assert.deepEqual((await one_(owner, "onthisday", onthisdayData, { include: "pages" })).items.map((i: { kind: string }) => i.kind), ["page"]);
  assert.deepEqual((await one_(owner, "onthisday", onthisdayData, { include: "journal", years: [3] })).items, []);
  // Someone who may not read the workspace sees nothing of it.
  assert.deepEqual((await one_(editor, "onthisday", onthisdayData, { include: "journal" })).items, []);
});

test("progress: today's tasks done of planned and the streak of complete days", async () => {
  const page = await createPage(wid, sid, owner.id, "Tasks", "document");
  const task = async (idx: number, due: string | null, checked: boolean, updatedAt: number) =>
    await run(
      "INSERT INTO doc_tasks(id,page_id,row_id,idx,text,checked,assignee,due,workspace_id,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
      id(),
      page,
      "",
      idx,
      `Task ${idx}`,
      checked ? 1 : 0,
      owner.id,
      due,
      wid,
      updatedAt,
    );
  await task(0, day(0), false, NOW); // due today, open
  await task(1, day(0), true, NOW); // due today, done
  await task(2, null, true, NOW); // done today without a date
  await task(3, day(-1), true, NOW - DAY); // yesterday: complete
  await task(4, day(-2), true, NOW - 2 * DAY); // the day before: complete
  await task(5, day(-3), false, NOW - 3 * DAY); // three days ago: still open
  await task(6, day(-10), true, NOW - 10 * DAY);
  await task(7, day(-9), true, NOW - 9 * DAY);
  await task(8, day(-8), true, NOW - 8 * DAY);

  const data = await one_(owner, "progress", progressData);
  assert.deepEqual({ done: data.done, planned: data.planned, streak: data.streak, best: data.best }, { done: 2, planned: 3, streak: 2, best: 3 });
  // All of today done: today counts too.
  await run("UPDATE doc_tasks SET checked=1,updated_at=? WHERE page_id=? AND idx=0", NOW, page);
  const done = await one_(owner, "progress", progressData);
  assert.deepEqual([done.done, done.planned, done.streak, done.best], [3, 3, 3, 3]);
  // Nothing of someone else's tasks.
  assert.deepEqual([(await one_(editor, "progress", progressData)).planned, (await one_(stranger, "progress", progressData)).streak], [0, 0]);
});
