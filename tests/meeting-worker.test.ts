// The meeting audio sweep (#896): a singleton duty – only the process that
// runs the host's duties sweeps, and not while the instance is read-only
// for a move or restore.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-meeting-worker-"));
const { run, one, id } = await import("../lib/db");
const { createWorkspace, createPage } = await import("../lib/seed");
const { startMeetingWorker } = await import("../lib/meetings");
const { MOVE_KEY } = await import("../lib/instance-read-only");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ada", "ada@example.test");
const wid = await createWorkspace(uid, "Team");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const pageId = await createPage(wid, space, uid, "Besprechung");
const meetingId = id();
await run("INSERT INTO meetings(id,workspace_id,page_id,created_by,audio,audio_until,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)", meetingId, wid, pageId, uid, "[]", 1, 1, 1);

const timers = globalThis as typeof globalThis & { flowplanMeetingTimer?: ReturnType<typeof setInterval> };
// One round of the worker, as instrumentation.ts starts it.
async function round() {
  clearInterval(timers.flowplanMeetingTimer);
  timers.flowplanMeetingTimer = undefined;
  await startMeetingWorker();
  clearInterval(timers.flowplanMeetingTimer);
}
const swept = async () => (await one<{ audio_until: number | null }>("SELECT audio_until FROM meetings WHERE id=?", meetingId))!.audio_until === null;

test("the sweep waits while the instance is read-only", async () => {
  await run("INSERT INTO instance_settings(key,value) VALUES(?,?)", MOVE_KEY, JSON.stringify({ readOnlyAt: Date.now() }));
  try {
    await round();
    assert.equal(await swept(), false);
  } finally {
    await run("DELETE FROM instance_settings WHERE key=?", MOVE_KEY);
  }
});

test("only the process that runs the host's duties sweeps", async () => {
  // Process 2 of 2 under the supervisor (lib/cluster/processes.ts).
  const env = { ...process.env };
  const send = process.send;
  Object.assign(process.env, { FLOWPLAN_PROCESSES_TOTAL: "2", FLOWPLAN_PROCESS_INDEX: "2", FLOWPLAN_PROCESS_ROLE: "" });
  process.send = (() => true) as typeof process.send;
  try {
    await round();
    assert.equal(await swept(), false);
  } finally {
    process.send = send;
    for (const key of ["FLOWPLAN_PROCESSES_TOTAL", "FLOWPLAN_PROCESS_INDEX", "FLOWPLAN_PROCESS_ROLE"]) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
  }
  await round();
  assert.equal(await swept(), true);
});
