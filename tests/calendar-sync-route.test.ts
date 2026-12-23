// Wrong input to /api/calendar-sync/* is the sender's mistake: 400, not a
// server error (#1641).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-calendar-route-"));
process.env.APP_URL = "https://flowplan.example.test";
const { inRequestScope } = await import("./helpers/next-request");
const { run, id } = await import("../lib/db");
const { createSession, cookieName } = await import("../lib/auth");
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
    assert.equal(typeof (await answer.json()).error, "string");
  }
});
