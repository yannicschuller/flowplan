// Workflow approvals on the Apple Watch (#1471, docs/specs/watch.md §5
// approval.answer): the snapshot lists the open approvals of the person;
// approving needs the confirmation whose hash the watch registered with its
// token, declining needs none; only approvers decide, once.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-watch-approvals-"));
const { run, one, id } = await import("../modules/platform/db");
const { drainWorkflows } = await import("../modules/workflows/queue");
const { issueWatchToken, watchCaller } = await import("../modules/mobile/watch-tokens");
const { watchSnapshot } = await import("../modules/mobile/watch-snapshot");
const { watchActions } = await import("../modules/mobile/watch-actions");
const S = await import("./helpers/workflow-setup");
const { owner, editor, viewer, node, edge, workflow, runsOf, manual } = S;

// A watch of `who`, with a confirmation key unless `confirm` is false.
async function watchOf(who: Identity, confirm = true) {
  const session = id();
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", session, who.id, "[]", Date.now() + 3600_000);
  const secret = randomBytes(32).toString("base64url");
  const issued = await issueWatchToken(
    { user: who, sessionToken: session },
    { watchId: randomUUID(), name: "Watch", ...(confirm ? { approvalKey: createHash("sha256").update(secret).digest("base64url") } : {}) },
  );
  assert.equal(issued.approvals, confirm);
  return { secret, caller: (await watchCaller(`Bearer ${issued.token}`))! };
}
const viewerWatch = await watchOf(viewer);
const editorWatch = await watchOf(editor, false);
const ownerWatch = await watchOf(owner);

const t = node("trigger.manual", { inputs: [] }, "Start");
async function asking(title: string) {
  const ask = node("logic.approval", { approvers: [editor.id, viewer.id], message: "Pay the invoice?" }, "Approval");
  const yes = node("logic.set", { values: [{ name: "x", value: "yes", type: "text" }] }, "Yes");
  const no = node("logic.set", { values: [{ name: "x", value: "no", type: "text" }] }, "No");
  const { pageId } = await workflow(title, { nodes: [t, ask, yes, no], edges: [edge(t, ask), edge(ask, yes, "approved"), edge(ask, no, "rejected")] });
  await manual(pageId);
  await drainWorkflows();
  const r = (await runsOf(pageId)).at(-1)!;
  return (await one<{ id: string }>("SELECT id FROM workflow_approvals WHERE run_id=?", r.id))!.id;
}
const decision = async (approvalId: string) => (await one<{ decision: string | null; decided_by: string | null }>("SELECT decision,decided_by FROM workflow_approvals WHERE id=?", approvalId))!;
const answer = async (w: { caller: NonNullable<Awaited<ReturnType<typeof watchCaller>>> }, body: Record<string, unknown>) =>
  (await watchActions(w.caller, { actions: [{ clientId: `a-${randomUUID()}`, type: "approval.answer", ...body }] })).results[0];

test("the snapshot lists the person's open approvals, only theirs", async () => {
  const approvalId = await asking("Listed");
  const mine = (await watchSnapshot(viewerWatch.caller, {})).body.approvals as { id: string; message: string }[];
  assert.ok(mine.some((a) => a.id === approvalId && a.message === "Pay the invoice?"));
  const owners = (await watchSnapshot(ownerWatch.caller, {})).body.approvals as { id: string }[];
  assert.ok(!owners.some((a) => a.id === approvalId), "the owner is no approver");
});

test("approve needs the watch's confirmation; decline needs none; not an approver: 404", async () => {
  const approvalId = await asking("Decide");
  const missing = await answer(viewerWatch, { id: approvalId, approve: true });
  assert.deepEqual([missing.ok, missing.status], [false, 403]);
  const wrong = await answer(viewerWatch, { id: approvalId, approve: true, confirmation: "guess" });
  assert.deepEqual([wrong.ok, wrong.status], [false, 403]);
  assert.equal((await decision(approvalId)).decision, null);
  const owners = await answer(ownerWatch, { id: approvalId, approve: true, confirmation: ownerWatch.secret });
  assert.deepEqual([owners.ok, owners.status], [false, 404]);
  // A watch without a confirmation key never approves.
  const noKey = await answer(editorWatch, { id: approvalId, approve: true, confirmation: "x" });
  assert.equal(noKey.status, 403);
  const ok = await answer(viewerWatch, { id: approvalId, approve: true, confirmation: viewerWatch.secret });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.decision, "approved");
  assert.deepEqual(await decision(approvalId), { decision: "approved", decided_by: viewer.id });
  // Declining another one works without a key.
  const second = await asking("Decline");
  const declined = await answer(editorWatch, { id: second, approve: false });
  assert.equal(declined.ok, true, JSON.stringify(declined));
  assert.equal((await decision(second)).decision, "rejected");
});
