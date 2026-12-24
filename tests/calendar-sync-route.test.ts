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
const { run, id } = await import("../modules/platform/db");
const { createSession, cookieName } = await import("../modules/auth/auth");
const route = await import("../app/api/calendar-sync/[...path]/handler");

const APP = process.env.APP_URL;
const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ada", "ada@example.test");
const { token } = await createSession(uid, [], undefined, {}, new Headers());
async function call(method: "GET" | "POST", path: string, body?: string) {
  const req = new Request(`${APP}/api/calendar-sync/${path}`, { method, headers: { cookie: `${cookieName}=${token}`, origin: APP, "content-type": "application/json" }, body });
  const params = Promise.resolve({ path: path.split("?")[0].split("/") });
  return (await inRequestScope(req, () => route[method](req as never, { params }))).value as Response;
}

test("missing or wrong fields and broken JSON answer 400", async () => {
  for (const answer of [await call("GET", "calendars"), await call("GET", "status?page=nope"), await call("POST", "run", "{}"), await call("POST", "run", "{")]) {
    assert.equal(answer.status, 400);
    assert.match((await answer.json()).error, /./);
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
