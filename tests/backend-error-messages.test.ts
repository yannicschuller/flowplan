import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-backend-errors-"));
process.env.SMTP_HOST = "smtp.example.test";
const { id, run, one } = await import("../modules/platform/db");
const { bootstrap, command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { errorText } = await import("../modules/admin/scheduled-backup");
const { aiFailureKind } = await import("../modules/ai/run");
const { AI_MESSAGES } = await import("../modules/ai/transport");
const { syncIssues } = await import("../modules/issues/issue-sync");
const { setIssueSyncTransport } = await import("../modules/issues/provider-api");
const mail = await import("../modules/notifications/mail");
const { probeJson } = await import("../modules/notifications/push-status");
const { classifyError } = await import("../modules/notifications/messenger-send");
const { errorKind } = await import("../modules/workflows/engine");
const { InlineFailure } = await import("../modules/workflows/inline");
const { workflowNodeSchema } = await import("../modules/workflows/node-schema");
const { enterContentLocale } = await import("../modules/platform/content-locale");
const { StepError } = await import("../modules/workflows/nodes/types");
enterContentLocale("en");

test("backup failures preserve nested messages and codes without coercing private objects", () => {
  assert.equal(errorText(new Error("fetch failed", { cause: new Error("socket closed") })), "fetch failed: socket closed");
  assert.equal(errorText({ message: "fetch failed", cause: { code: "ECONNRESET" } }), "fetch failed: ECONNRESET");
  assert.equal(errorText({ message: "fetch failed: timeout", cause: { message: "timeout" } }), "fetch failed: timeout");
  assert.equal(errorText({ message: "offline", cause: { toString: () => "private" } }), "offline");
  assert.equal(errorText({ toString: () => "private" }), "Unknown error");
  assert.equal(errorText(""), "Unknown error");
  assert.equal(
    errorText({
      message: "offline",
      get cause() {
        throw new Error("private");
      },
    }),
    "offline",
  );
});

test("timeout, permission and retry classifications require matching evidence", () => {
  assert.equal(aiFailureKind({ name: "TimeoutError" }), "timeout");
  assert.equal(aiFailureKind({ status: 408 }), "timeout");
  assert.equal(aiFailureKind(new Error(AI_MESSAGES.timeout)), "timeout");
  assert.equal(aiFailureKind({ message: { toString: () => AI_MESSAGES.timeout } }), "error");
  assert.equal(aiFailureKind(null), "error");
  assert.equal(errorKind(new StepError("busy", "limit")), "limit");
  assert.equal(errorKind({ status: 423 }), "permission");
  assert.equal(errorKind({ status: 404 }), "validation");
  assert.equal(errorKind({ status: 502 }), "transient");
  assert.equal(errorKind(undefined), "transient");
  assert.deepEqual(classifyError("Nur https"), { ok: false, reason: "private" });
  assert.deepEqual(classifyError({ message: "Interne Adressen" }), { ok: false, reason: "private" });
  assert.deepEqual(classifyError({ toString: () => "Nur https" }), { ok: false, reason: "unreachable" });
});

test("push checks retain network codes without exposing or coercing rejected values", async (t) => {
  const base = "https://push.example.test";
  t.mock.method(globalThis, "fetch", async (url: string) => {
    switch (new URL(url).pathname) {
      case "/large":
        return new Response("too long");
      case "/dns":
        throw { cause: { code: "ENOTFOUND" } };
      case "/invalid-code":
        throw { code: { toString: () => "ENOTFOUND" } };
      case "/rejected":
        throw "too-large";
      default:
        return new Response("{}");
    }
  });
  const oversized = await probeJson(`${base}/large`, 3);
  assert.equal(oversized.probe.error, "too-large");
  assert.equal(oversized.probe.httpStatus, 200);
  assert.equal((await probeJson(`${base}/dns`, 3)).probe.error, "dns");
  assert.equal((await probeJson(`${base}/invalid-code`, 3)).probe.error, "network");
  assert.equal((await probeJson(`${base}/rejected`, 3)).probe.error, "network");
  const ok = await probeJson(`${base}/health`, 3);
  assert.equal(ok.probe.ok, true);
  assert.deepEqual(ok.json, {});
});

test("inline workflow failures preserve the original cause for classification and rethrow", () => {
  const node = workflowNodeSchema.parse({ id: "n_abcdef", type: "action.record.update", label: "Update" });
  const cause = { status: 403, message: "forbidden", code: "test-code" };
  const failure = new InlineFailure(node, cause, "trigger");
  assert.equal(failure.error, cause);
  assert.equal(failure.message, "forbidden");
  assert.equal(errorKind(failure.error), "permission");
  assert.equal(new InlineFailure(node, null, "trigger").message, "Unknown error");
  assert.equal(new InlineFailure(node, "private", "trigger").message, "Unknown error");
});

test("SMTP rejections keep the failure, retry count and message limit without exposing a raw rejection", async (t) => {
  t.after(() => mail.setMailSender(undefined));
  const recipient = "recipient@example.test";
  const delivery = () =>
    one<{ attempts: number; sent_at: number | null; error: string | null }>("SELECT attempts,sent_at,error FROM mail_queue WHERE recipient=?", recipient);
  mail.setMailSender(async () => {
    throw null;
  });
  await assert.rejects(mail.sendTestMail(recipient), { status: 502, message: /Unknown error/, upstream: { service: "smtp", host: "smtp.example.test" } });
  assert.ok(await mail.queueMail(recipient, "test", "body", "body"));
  await mail.flushMailQueue();
  assert.deepEqual(await delivery(), { attempts: 1, sent_at: null, error: "Unknown error" });
  mail.setMailSender(async () => {
    throw { toString: () => "private" };
  });
  await mail.flushMailQueue(Date.now() + 300_000);
  assert.deepEqual(await delivery(), { attempts: 2, sent_at: null, error: "Unknown error" });
  mail.setMailSender(async () => {
    throw new Error("x".repeat(501));
  });
  await mail.flushMailQueue(Date.now() + 600_000);
  assert.deepEqual(await delivery(), { attempts: 3, sent_at: null, error: "x".repeat(500) });
  mail.setMailSender(async () => undefined);
  await mail.flushMailQueue(Date.now() + 900_000);
  const sent = await delivery();
  assert.ok(sent?.sent_at);
  assert.equal(sent.error, null);
});

test("an issue pull with no readable error never reports success, and the next pull can succeed", async (t) => {
  t.after(() => setIssueSyncTransport());
  const owner = { id: id(), name: "Example", email: "owner@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", owner.id, owner.id, owner.name, owner.email);
  const workspaceId = await createWorkspace(owner.id, "Test");
  const spaceId = (await bootstrap(owner, workspaceId)).spaces[0].id;
  const pageId = createdResult(await command(owner, { action: "page.create", workspaceId, spaceId, kind: "database", title: "Issues" })).id;
  setIssueSyncTransport(async () => ({ status: 200, headers: {}, body: "[]" }));
  const connectionId = createdResult(
    await command(owner, { action: "issueSync.connect", workspaceId, provider: "github", repo: "example/test", token: "fake-token" }),
  ).id;
  await command(owner, { action: "issueSync.map", pageId, connectionId, config: { title: "", direction: "pull" } });
  for (const failure of [
    null,
    "",
    new Error(),
    { message: { secret: "private" } },
    "fake-token",
    {
      get message() {
        throw new Error("private");
      },
    },
  ]) {
    setIssueSyncTransport(async () => {
      throw failure;
    });
    const result = await syncIssues(pageId);
    assert.equal(result.ok, false);
    assert.equal(result.error, "Unknown error");
  }
  setIssueSyncTransport(async () => {
    throw new Error("offline");
  });
  assert.equal((await syncIssues(pageId)).error, "offline");
  setIssueSyncTransport(async () => ({ status: 200, headers: {}, body: "[]" }));
  const result = await syncIssues(pageId);
  assert.equal(result.ok, true);
  assert.equal(result.error, null);
});
