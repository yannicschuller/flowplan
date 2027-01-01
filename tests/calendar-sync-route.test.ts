// Wrong input to /api/calendar-sync/* is the sender's mistake: 400, not a
// server error (#1641).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calendar-route-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.GOOGLE_CALENDAR_CLIENT_ID = "google-client";
process.env.GOOGLE_CALENDAR_CLIENT_SECRET = "google-secret";
const { inRequestScope } = await import("./helpers/next-request");
const { run, id } = await import("../lib/db");
const { createSession, cookieName } = await import("../lib/auth");
const { command, database, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { sealSecret } = await import("../lib/secret-box");
const { calendarSyncTesting } = await import("../lib/calendar-sync");
const { personJobs } = await import("../lib/background-jobs");
const route = await import("../app/api/calendar-sync/[...path]/handler");

const APP = process.env.APP_URL;
const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ada", "ada@example.test");
const { token } = await createSession(uid, [], undefined, {}, new Headers());
async function call(method: "GET" | "POST", path: string, body?: string) {
  const req = new Request(`${APP}/api/calendar-sync/${path}`, { method, headers: { cookie: `${cookieName}=${token}`, origin: APP, "content-type": "application/json" }, body });
  const params = Promise.resolve({ path: path.split("?")[0].split("/") });
  const { value, settled } = await inRequestScope(req, () => route[method](req as never, { params }));
  after = settled;
  return value as Response;
}
// What the last request left to do after its answer.
let after: Promise<unknown> = Promise.resolve();

test("missing or wrong fields and broken JSON answer 400", async () => {
  for (const answer of [await call("GET", "calendars"), await call("GET", "status?page=nope"), await call("POST", "run", "{}"), await call("POST", "run", "{")]) {
    assert.equal(answer.status, 400);
    assert.equal(typeof (await answer.json()).error, "string");
  }
});

test("connecting asks for what the account is for (#1666)", async () => {
  const scopes = async (query: string) => new URL((await call("GET", `connect/google${query}`)).headers.get("location") ?? "none:").searchParams.get("scope")?.split(" ").filter((s) => s.includes("calendar")).map((s) => s.replace(/^.*\/auth\//, ""));
  assert.deepEqual(await scopes(""), ["calendar"]);
  assert.deepEqual(await scopes("?for=busy"), ["calendar.calendarlist.readonly", "calendar.events.freebusy"]);
  assert.deepEqual(await scopes("?for=enter"), ["calendar.calendarlist.readonly", "calendar.events.freebusy", "calendar.events.owned"]);
  assert.equal(await scopes("?for=everything"), undefined);
  // Somebody else's or an unknown account.
  assert.equal(await scopes(`?for=enter&connection=${id()}`), undefined);
  assert.equal((await call("GET", `account?connection=${id()}`)).status, 404);
});

test("a sync is answered at once and runs on by itself; the status tells how it ended", async () => {
  const ada = { id: uid, name: "Ada", email: "ada@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const wid = await createWorkspace(uid, "Sync");
  const pageId = ((await command(ada, { action: "page.create", workspaceId: wid, spaceId: (await bootstrap(ada, wid)).spaces[0].id, kind: "database", title: "Termine" })) as { id: string }).id;
  await command(ada, {
    action: "database.update",
    pageId,
    version: (await database(pageId)).version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "start", name: "Start", type: "date" },
    ],
    views: [{ id: "cal", name: "Kalender", type: "calendar", dateField: "start", filters: [], sorts: [] }],
  });
  const cid = id();
  await run(
    "INSERT INTO calendar_connections(id,user_id,provider,account,scope,refresh_token,access_token,access_expires,created_at) VALUES(?,?,'google','ada','https://www.googleapis.com/auth/calendar',?,?,?,?)",
    cid,
    uid,
    sealSecret("refresh", `calendar-sync:${cid}`),
    sealSecret("access", `calendar-sync-access:${cid}`),
    Date.now() + 3_600_000,
    Date.now(),
  );
  const mapping = ((await command(ada, { action: "calendarSync.map", connectionId: cid, pageId, viewId: "cal", calendarId: "primary", calendarName: "Arbeit" })) as { id: string }).id;
  const state = async () => (await (await call("GET", `status?page=${pageId}`)).json()).mappings[0];
  const start = async () => await (await call("POST", "run", JSON.stringify({ id: mapping }))).json();

  // The calendar does not answer yet.
  let release = () => {};
  let status = 200;
  const waiting = new Promise<void>((resolve) => (release = resolve));
  calendarSyncTesting({ transport: async () => (await waiting, { status, body: JSON.stringify({ items: [], nextSyncToken: "t1" }) }), sleep: async () => {} });
  try {
    assert.deepEqual(await start(), { lastSyncAt: null, failures: 0 });
    const running = after;
    assert.deepEqual((await state()).syncing, { done: null, total: null });
    assert.deepEqual((await personJobs(ada)).map((j) => [j.kind, j.label, j.status]), [["calendar", "Arbeit", "running"]]);
    release();
    await running;
    const done = await state();
    assert.deepEqual([done.syncing, done.failures, done.lastError, typeof done.lastSyncAt], [null, 0, null, "number"]);
    // "Jetzt synchronisieren" with a calendar that refuses.
    status = 400;
    assert.deepEqual(await start(), { lastSyncAt: done.lastSyncAt, failures: 0 });
    await after;
    const failed = await state();
    assert.deepEqual([failed.syncing, failed.failures, failed.lastSyncAt], [null, 1, done.lastSyncAt]);
    assert.ok(failed.lastError);
    assert.deepEqual((await personJobs(ada)).map((j) => j.status), ["done"]);
  } finally {
    calendarSyncTesting({ transport: null, sleep: null });
  }
});
