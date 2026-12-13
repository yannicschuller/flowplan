import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-session-public-id-"));
const { run, id } = await import("../modules/platform/db");
const { hash } = await import("../modules/auth/auth");
const { mySessions, endMySessions } = await import("../modules/auth/my-sessions");
const { mySecurity } = await import("../modules/auth/my-security");

const DAY = 86_400_000;

// The public id both listings show for a session: derived from the stored
// token hash, so neither listing can be used to sign in or to recover it.
const publicIdOf = (token: string) =>
  createHash("sha256").update(`session:${createHash("sha256").update(token).digest("hex")}`).digest("hex").slice(0, 20);

test("the security check and the devices list name a session the same way", async () => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Mara", "mara@example.test");
  const me: Identity = { id: uid, name: "Mara", email: "mara@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const now = Date.now();
  const session = (token: string, created: number, lastSeen: number) =>
    run(
      "INSERT INTO sessions(token,user_id,groups_json,expires,created_at,remember,sso,app,last_seen,agent) VALUES(?,?,?,?,?,?,?,?,?,?)",
      hash(token),
      uid,
      "[]",
      now + DAY,
      created,
      0,
      0,
      0,
      lastSeen,
      "Mozilla/5.0 (iPhone) FlowplanMobile/1.0",
    );
  await session("laptop-now", now, now);
  await session("old-phone", now - 40 * DAY, now - 40 * DAY);

  const listed = (await mySessions(me, "laptop-now")).find((s) => !s.current)!;
  assert.equal(listed.id, publicIdOf("old-phone"));

  const security = await mySecurity(me, "laptop-now");
  assert.equal(security.sessions.stale.length, 1);
  assert.equal(security.sessions.stale[0].id, listed.id, "the stale session carries the devices-list id");

  // An unknown id ends nothing; the id from the security check ends the session.
  await assert.rejects(async () => await endMySessions(me, "laptop-now", { id: "0".repeat(20) }), /gibt es nicht mehr/);
  assert.deepEqual(await endMySessions(me, "laptop-now", { id: security.sessions.stale[0].id }), { ended: 1, current: false });
  assert.deepEqual((await mySessions(me, "laptop-now")).map((s) => s.current), [true]);
});
