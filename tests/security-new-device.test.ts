import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-security-new-device-"));
const { all, id, run } = await import("../modules/platform/db");
const { foreignKeyViolation } = await import("../modules/platform/db-driver/dialect");
const { securityEvent, securityWritesSettled } = await import("../modules/auth/security-events");

test("a failed new-device notification is logged by the recorder without an unhandled rejection", async (t) => {
  const actorId = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", actorId, actorId, "Sam", "sam@example.test");
  securityEvent("login.success", { actorId, headers: new Headers({ "user-agent": "Mozilla/5.0 (Macintosh) Chrome/130.0" }) });
  await securityWritesSettled();

  // The account is gone when the recorder handles the next sign-in. Events
  // retain the actor ID, but the inbox requires an existing recipient.
  await run("DELETE FROM users WHERE id=?", actorId);
  const log = t.mock.method(console, "error", () => {});
  const unhandled: unknown[] = [];
  const onRejection: NodeJS.UnhandledRejectionListener = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onRejection);
  t.after(() => { process.off("unhandledRejection", onRejection); });
  securityEvent("login.success", { actorId, headers: new Headers({ "user-agent": "Mozilla/5.0 (iPhone) Safari/604.1" }) });
  await securityWritesSettled();
  await setImmediate();

  assert.deepEqual(unhandled, []);
  assert.equal((await all("SELECT 1 FROM security_events WHERE kind='login.success' AND actor_id=?", actorId)).length, 2);
  const failure = log.mock.calls.find(({ arguments: args }) => args[0] === "Security detection failed");
  assert.ok(failure, "the recorder should log the notification failure");
  assert.ok(foreignKeyViolation(failure.arguments[1]));
});
