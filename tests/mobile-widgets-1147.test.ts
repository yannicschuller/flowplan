// The app widgets' server part of #1147: the instance branding's accent in
// every widget theme (also when a refresh is refused), Flowplan's one blue,
// the inbox and instance status kinds, "deadline.done" and the row counts.
import { createdResult } from "./helpers/created-result";
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Field, Identity } from "../modules/shared/types";
import type { JsonValue } from "../modules/shared/json-value";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-widgets-1147-"));
// A domain profile may only name one of the app's hosts.
process.env.APP_ALIASES = "https://team.example.test";
const { id, one, run } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { htmlState } = await import("../modules/document-model/document-server");
const { registerMobileDevice } = await import("../modules/mobile/mobile-devices");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { derivePalette } = await import("../modules/appearance/workspace-theme");
const { FLOWPLAN_THEME, closedTheme } = await import("../modules/mobile/mobile-widget-theme");
const { widgetAction } = await import("../modules/mobile/mobile-widget-actions");
const { taskKey } = await import("../modules/tasks/doc-tasks");
const W = await import("../modules/mobile/mobile-widgets");
const route = await import("../app/api/mobile/widgets/[action]/handler");
const summaryRoute = await import("../app/api/mobile/[action]/handler");

const TODAY = new Date().toISOString().slice(0, 10);

async function account(name: string, groups: string[] = []) {
  const uid = id(),
    token = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", token, uid, JSON.stringify(groups), Date.now() + 3600000);
  return { user: { id: uid, name, email: `${name}@example.test`, groups, isAdmin: false, disabled: 0, created_at: "" } satisfies Identity, token };
}
async function phone(acc: { user: Identity; token: string }) {
  const { deviceToken } = await registerMobileDevice(acc.user, acc.token, { installationId: randomUUID(), platform: "ios" });
  return { deviceToken, device: (await W.widgetUser(`Bearer ${deviceToken}`))! };
}
const inboxData = z.looseObject({ items: z.array(z.looseObject({ id: z.string(), link: z.string().optional() })) });
const statusData = z.looseObject({ state: z.string(), url: z.string() });
const deadlineData = z.looseObject({});
const widgetResult = z.looseObject({ ok: z.boolean(), status: z.number().optional(), error: z.string().optional(), theme: z.looseObject({}) });
async function widgets(user: Identity, list: { kind: string; config?: Record<string, JsonValue | undefined> }[], host: string | null = null) {
  return z.array(widgetResult).parse((await withContentLocale("en", async () => await W.widgetsData(user, { today: TODAY, zone: "UTC", widgets: list }, Date.now(), host))).widgets);
}
const one_ = async <S extends z.ZodType>(user: Identity, kind: string, schema: S, config: Record<string, JsonValue | undefined> = {}) => {
  const [result] = await widgets(user, [{ kind, config }]);
  assert.equal(result.ok, true, `${kind}: ${result.error}`);
  return schema.parse(result.data);
};
const act = async (user: Identity, input: Record<string, JsonValue | undefined>) => await withContentLocale("en", async () => await widgetAction(user, input));
const colours = (accent: string) => {
  const light = derivePalette(accent, "light"),
    dark = derivePalette(accent, "dark");
  return { accent: light.blue, accentDark: dark.blue, onAccent: light.onAccent, onAccentDark: dark.onAccent };
};

const owner = await account("w47-owner"),
  admin = await account("w47-admin", ["flowplan-admins"]);
const wid = await createWorkspace(owner.user.id, "Team");
const sid = (await bootstrap(owner.user, wid)).spaces[0].id;
const O = await phone(owner),
  A = await phone(admin);

test("theme: Flowplan's one blue, the instance branding's accent as theme.instance, also on refused refreshes and the summary", async () => {
  assert.deepEqual(FLOWPLAN_THEME, { accent: "#0069c4", accentDark: "#62aef0", onAccent: "#ffffff", onAccentDark: "#202020" });
  // No branding accent: instance null.
  assert.equal((await widgets(O.device, [{ kind: "time" }]))[0].theme.instance, null);
  await run("INSERT INTO brandings(id,kind,settings,updated_at) VALUES('instance','instance',?,?)", JSON.stringify({ accent: "#0a7f5a" }), Date.now());
  const [ok, broken] = await widgets(O.device, [{ kind: "time" }, { kind: "counter", config: { pageId: randomUUID() } }]);
  assert.deepEqual(ok.theme, { workspaceId: wid, ...FLOWPLAN_THEME, instance: colours("#0a7f5a") });
  assert.equal(broken.ok, false);
  assert.deepEqual(broken.theme.instance, colours("#0a7f5a"));
  // A domain profile's accent on its host wins.
  await run("INSERT INTO brandings(id,kind,host,settings,updated_at) VALUES(?,?,?,?,?)", id(), "host", "team.example.test", JSON.stringify({ accent: "#b03060" }), Date.now());
  assert.deepEqual((await widgets(O.device, [{ kind: "time" }], "team.example.test"))[0].theme.instance, colours("#b03060"));
  // Signed out: Flowplan's colours with the instance's accent.
  const ctx = (action: string) => ({ params: Promise.resolve({ action }) });
  const closed = await route.POST(new Request("http://localhost/api/mobile/widgets/data", { method: "POST", body: JSON.stringify({ widgets: [{ kind: "time" }] }) }), ctx("data"));
  assert.equal(closed.status, 401);
  const body = z.looseObject({ error: z.string(), theme: z.record(z.string(), z.unknown()) }).parse(await closed.json());
  assert.ok(body.error);
  assert.deepEqual(body.theme, await closedTheme(null));
  assert.deepEqual(body.theme, { workspaceId: null, ...FLOWPLAN_THEME, instance: colours("#0a7f5a") });
  // A malformed refresh of a signed-in device: the person's colours.
  const bad = await route.POST(
    new Request("http://localhost/api/mobile/widgets/data", { method: "POST", headers: { authorization: `Bearer ${O.deviceToken}` }, body: JSON.stringify({ widgets: [] }) }),
    ctx("data"),
  );
  assert.equal(bad.status, 400);
  assert.equal(z.looseObject({ theme: z.looseObject({ workspaceId: z.string() }) }).parse(await bad.json()).theme.workspaceId, wid);
  // The summary carries it too.
  const summary = await summaryRoute.GET(new Request("http://localhost/api/mobile/summary", { headers: { authorization: `Bearer ${O.deviceToken}` } }), ctx("summary"));
  assert.deepEqual(z.looseObject({ theme: z.record(z.string(), z.unknown()) }).parse(await summary.json()).theme.instance, colours("#0a7f5a"));
  await run("DELETE FROM brandings");
});

test("inbox: unread notifications (all or mentions), newest first, readable only; read one or all", async () => {
  const doc = createdResult(await command(owner.user, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "document", title: "Roadmap" })).id;
  const notify = async (kind: string, body: string, pageId: string | null, minutesAgo: number) => {
    const nid = id();
    const at = new Date(Date.now() - minutesAgo * 60_000).toISOString().replace("T", " ").slice(0, 19);
    await run("INSERT INTO notifications(id,user_id,kind,body,page_id,created_at) VALUES(?,?,?,?,?,?)", nid, owner.user.id, kind, body, pageId, at);
    return nid;
  };
  const mention = await notify("mention", "Ben mentioned you", doc, 1);
  const change = await notify("change", "Roadmap changed", doc, 5);
  const plain = await notify("system", "Welcome to Flowplan", null, 10);
  await notify("mention", "Gone page", randomUUID(), 0);
  const read = await notify("mention", "Old news", doc, 20);
  await run("UPDATE notifications SET read_at='2026-01-01 00:00:00' WHERE id=?", read);

  const all = await one_(O.device, "inbox", inboxData);
  assert.equal(all.title, "Inbox");
  assert.equal(all.unread, 4);
  assert.deepEqual(all.items.map((i: { id: string }) => i.id), [mention, change, plain]);
  const first = all.items[0];
  assert.deepEqual(Object.keys(first).sort(), ["at", "id", "link", "text", "title"]);
  assert.equal(first.title, "Roadmap");
  assert.equal(first.text, "Ben mentioned you");
  assert.ok(Number.isFinite(first.at));
  assert.ok(first.link?.startsWith("/#page="));
  // No page: the line is the title.
  assert.deepEqual({ title: all.items[2].title, text: all.items[2].text }, { title: "Welcome to Flowplan", text: undefined });
  const mentions = await one_(O.device, "inbox", inboxData, { filter: "mentions", max: 1 });
  assert.equal(mentions.unread, 2);
  assert.deepEqual(mentions.items.map((i: { id: string }) => i.id), [mention]);
  assert.equal((await widgets(O.device, [{ kind: "inbox", config: { max: 11 } }]))[0].status, 400);

  // Actions: one read, then all mentions, then everything.
  assert.deepEqual(await act(O.device, { action: "inbox.read", id: change }), { ok: true, action: "inbox.read", read: true });
  assert.ok(await one("SELECT 1 FROM notifications WHERE id=? AND read_at IS NOT NULL", change));
  await assert.rejects(act(admin.user, { action: "inbox.read", id: mention }), /not found/i);
  assert.equal((await act(O.device, { action: "inbox.readAll", filter: "mentions" })).changed, 2);
  assert.ok(await one("SELECT 1 FROM notifications WHERE id=? AND read_at IS NULL", plain));
  assert.equal((await act(O.device, { action: "inbox.readAll" })).changed, 1);
  assert.equal((await one_(O.device, "inbox", inboxData)).unread, 0);
  assert.equal((await act(O.device, { action: "inbox.readAll" })).changed, 0);
  const options = z.looseObject({ filters: z.array(z.looseObject({ id: z.string() })), max: z.number() }).parse(await W.widgetOptions(O.device, "inbox"));
  assert.deepEqual(options.filters.map((f) => f.id), ["all", "mentions"]);
  assert.equal(options.max, 10);
});

test("status: administrators only; each view compact and within the size limit", async () => {
  const refused = (await widgets(O.device, [{ kind: "status" }]))[0];
  assert.equal(refused.ok, false);
  assert.equal(refused.status, 403);
  assert.equal(refused.theme.workspaceId, wid);
  assert.equal(z.looseObject({ available: z.boolean() }).parse(await W.widgetOptions(O.device, "status")).available, false);
  assert.equal(z.looseObject({ available: z.boolean() }).parse(await W.widgetOptions(A.device, "status")).available, true);
  for (const show of ["health", "backup", "disk", "database", "quota", "errors", "live"]) {
    const data = await one_(A.device, "status", statusData, { show, metric: "requestsPerMinute" });
    assert.equal(data.show, show);
    assert.ok(["ok", "notice", "problem"].includes(data.state), show);
    assert.ok(data.url.startsWith("/#settings/instance"), show);
    assert.ok(Buffer.byteLength(JSON.stringify(data)) <= W.MAX_WIDGET_BYTES, show);
  }
  const health = await one_(A.device, "status", statusData);
  assert.equal(health.show, "health");
  assert.ok(Array.isArray(health.problems) && Array.isArray(health.notices));
  assert.ok([true, false].includes(z.object({ enabled: z.boolean() }).parse(health.backup).enabled));
  const quota = await one_(A.device, "status", statusData, { show: "quota" });
  assert.deepEqual([quota.unit, quota.total], ["share", 1]);
  const live = await one_(A.device, "status", statusData, { show: "live", metric: "nonsense" });
  assert.equal(live.metric, "activeNow");
  if (live.metrics) assert.ok(Array.isArray(live.series) && live.series.length <= 24);
  assert.equal((await widgets(A.device, [{ kind: "status", config: { show: "weather" } }]))[0].status, 400);
});

test("deadline.done: a record and a document task, as the widget names them; completable", async () => {
  const projects = createdResult(await command(owner.user, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title: "Projects" })).id;
  const current = await database(projects);
  const fields: Field[] = [
    { id: "title", name: "Title", type: "text" },
    { id: "due", name: "Due", type: "date" },
    { id: "done", name: "Done", type: "checkbox" },
  ];
  await command(owner.user, { action: "database.update", pageId: projects, version: current.version, fields, views: current.views });
  const launch = createdResult(await command(owner.user, { action: "row.create", pageId: projects, cells: { title: "Launch", due: TODAY } })).id;
  assert.equal((await one_(O.device, "deadline", deadlineData, { pageId: projects, rowId: launch })).completable, true);
  assert.deepEqual(await act(O.device, { action: "deadline.done", pageId: projects, rowId: launch }), { ok: true, action: "deadline.done", done: true });
  assert.equal((await one_(O.device, "deadline", deadlineData, { pageId: projects, rowId: launch })).done, true);
  await act(O.device, { action: "deadline.done", pageId: projects, rowId: launch, done: false });
  assert.equal((await one_(O.device, "deadline", deadlineData, { pageId: projects, rowId: launch })).done, false);
  await assert.rejects(act(O.device, { action: "deadline.done", pageId: projects }), /rowId or taskKey|Invalid/);

  const plan = createdResult(await command(owner.user, { action: "page.create", workspaceId: wid, spaceId: sid, title: "Plan", kind: "document" })).id;
  const html = `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="${TODAY}"><p>Send invoice</p></li></ul>`;
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", plan))!.generation);
  await command(owner.user, { action: "document.sync", workspaceId: wid, pageId: plan, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  const config = { pageId: plan, taskKey: taskKey("Send invoice") };
  assert.equal((await one_(O.device, "deadline", deadlineData, config)).completable, true);
  // The configuration without an index: the first task with that key.
  assert.equal((await act(O.device, { action: "deadline.done", ...config })).done, true);
  assert.equal((await one_(O.device, "deadline", deadlineData, config)).done, true);
  await assert.rejects(act(O.device, { action: "deadline.done", pageId: plan, taskKey: taskKey("Nope") }), /not found/i);
  // Someone without access: nothing.
  await assert.rejects(act(admin.user, { action: "deadline.done", ...config }));
});

test("row counts: tasks and pinned take max 1–10, pinned at most 3 properties; options say so", async () => {
  assert.equal((await widgets(O.device, [{ kind: "tasks", config: { max: 10 } }]))[0].ok, true);
  assert.equal((await widgets(O.device, [{ kind: "tasks", config: { max: 0 } }]))[0].status, 400);
  assert.equal((await widgets(O.device, [{ kind: "pinned", config: { max: 10 } }]))[0].ok, true);
  assert.equal((await widgets(O.device, [{ kind: "pinned", config: { max: 11 } }]))[0].status, 400);
  assert.equal((await widgets(O.device, [{ kind: "pinned", config: { mode: "page", pageId: randomUUID(), properties: ["a", "b", "c", "d"] } }]))[0].status, 400);
  const options = z.looseObject({ modes: z.array(z.looseObject({ id: z.string() })), max: z.number(), maxProperties: z.number() }).parse(await W.widgetOptions(O.device, "pinned"));
  assert.deepEqual(options.modes.map((m) => m.id), ["favorites", "page", "recent"]);
  assert.deepEqual([options.max, options.maxProperties], [10, 3]);
  assert.equal(z.looseObject({ max: z.number() }).parse(await W.widgetOptions(O.device, "tasks")).max, 10);
});
